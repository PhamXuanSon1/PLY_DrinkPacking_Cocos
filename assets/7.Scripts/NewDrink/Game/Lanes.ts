import { _decorator, CCInteger, CCObject, Color, Component, director, instantiate, Label, Mask, Node, Prefab, Sprite, SpriteFrame, Tween, tween, UIOpacity, UITransform, Vec3 } from 'cc';
import { EDITOR_NOT_IN_PREVIEW, PREVIEW } from 'cc/env';
import { Tile } from './Data';
import { backOut, kill, punchPosition, quadIn, quadOut, sineInOut, sineOut, tw } from './Tw';
import { lerpColor, opacityOf, setFrame, spriteCenterWorld, tintSprite, U } from './Kit';
import { ToppingCell as Block } from './ToppingCell';
import { LevelSource } from './LevelSource';
const { ccclass, property, executeInEditMode } = _decorator;

// tag tween riêng từng loại (di chuyển / tint / nhấn) để dừng loại này mà không cắt loại kia trên cùng node
const TAG_MOVE = 7301, TAG_TINT = 7302;

/** Một khối trên lane: 1 ô đơn hoặc 1 pack (2–3 ô liền nhau cùng pack id, lấy trong 1 lần chạm). */
export class Unit {
    constructor(public tiles: Tile[]) { }
    /** Khối là pack (nhiều ô) chứ không phải ô đơn. */
    get isPack() { return this.tiles.length > 1; }
}


/**
 * ToppingColumns (ToppingGrid gốc) cho prefab ToppingLanes: 4 lane băng chuyền dọc, khối 0 = khối trước (trên cùng).
 * Toạ độ local của lane = px lane (lane scale 0.7184). Khối nối nhau: gốc khối sau = đáy khối trước − spaceY − đỉnh khối sau.
 * Hiện mọi khối có đỉnh còn trong Mask bọc lane (khối cuối lộ một phần vẫn hiện); không có Mask thì cắt ở −viewDepth.
 *
 * Khối không đặt sẵn trong scene: init() tạo đủ khối cho số khối tối đa cùng lúc nằm trong mask (theo từng kích thước),
 * lúc chơi chỉ xoay vòng qua pool (lấy khối trước -> vào pool -> khối mới ở đáy lấy từ pool). Ghost khi lấy khối cũng
 * dùng lại node, nên sau init không còn instantiate.
 *
 * Trong editor (không phải lúc chạy) lane hiện `editorPreview` khối đầu theo level trên Game để dễ nhìn. Các khối này
 * mang cờ DontSave/EditorOnly, ẩn khỏi Hierarchy và không chọn được: không vào scene, không vào bản build.
 *
 * Gắn trên node ToppingLanes (con của Board). Board gọi init() khi vào level, conceal() + rise() lúc mở màn, laneAt()
 * khi chạm, front()/frontCell() để biết khối trước, take()/consume() sau khi topping bay đi; HandManager đọc
 * iconCenterWorld() để đặt tay hướng dẫn. Dữ liệu lane (`lanes`) và khối đang hiện (`shown`) luôn khớp chỉ số:
 * phần tử 0 = khối trước.
 */
@ccclass('Lanes')
@executeInEditMode
export class Lanes extends Component {
    @property({ type: [Node], tooltip: 'Node gốc từng lane Lane_0..N (trái -> phải), dựng sẵn tối đa số lane cần; khối được tạo làm con các node này' }) laneRoots: Node[] = [];
    @property({ type: [Node], tooltip: 'Hoạ tiết băng chuyền belt_0..N của từng lane, cùng thứ tự laneRoots, cuộn theo khi khối dịch (thiếu = không cuộn)' }) belts: Node[] = [];

    @property({ visible: false }) private _laneCount = 0;
    /**
     * Số lane dùng (1 → số laneRoots). Lane / belt thừa bị tắt; có laneSpacing thì xếp lại các lane dùng cho đều,
     * căn giữa Mask, nới Mask và dời 2 thanh ray theo. 0 = dùng hết laneRoots.
     */
    @property({ type: CCInteger, min: 0, group: { name: 'Số lane', id: 'lanes' }, tooltip: 'Số lane topping dùng (0 = tất cả laneRoots). Đổi trong Inspector là tự bật/tắt lane và xếp lại theo Lane Spacing' })
    get laneCount() { return this._laneCount; }
    set laneCount(v: number) {
        this._laneCount = Math.max(0, Math.min(this.laneRoots.length, Math.round(v)));
        this.applyLaneCount();
    }
    @property({ visible: false }) private _laneSpacing = 0;
    @property({ group: { name: 'Số lane', id: 'lanes' }, tooltip: 'Khoảng cách tâm 2 lane liền nhau (px trong BeltMask; scene thường 92.6, MixBelt 96). 0 = giữ nguyên vị trí lane, chỉ bật/tắt' })
    get laneSpacing() { return this._laneSpacing; }
    set laneSpacing(v: number) { this._laneSpacing = Math.max(0, v); this.applyLaneCount(); }
    @property({ type: Node, group: { name: 'Số lane', id: 'lanes' }, tooltip: 'Thanh ray trái (node left) để dời theo bề rộng mới; trống = không dời' }) railLeft: Node | null = null;
    @property({ type: Node, group: { name: 'Số lane', id: 'lanes' }, tooltip: 'Thanh ray phải (node right)' }) railRight: Node | null = null;
    @property({ group: { name: 'Số lane', id: 'lanes' }, tooltip: 'Tâm thanh ray cách mép Mask bấy nhiêu px (scene thường ~11, MixBelt 13.6)' }) railGap = 13.6;
    @property({ type: Prefab, tooltip: 'Prefab khối topping ToppingCell (dựng sẵn khay ô đơn + khay pack + các ô): dùng cho mọi khối 1..n ô' }) cellPrefab: Prefab | null = null;
    @property({ type: CCInteger, min: 1, tooltip: 'Số ô tối đa ghép trong một khối pack (các ô liền nhau cùng pack id); không vượt quá số Slot dựng sẵn trong ToppingCell' }) maxPack = 3;
    @property({ type: Mask, tooltip: 'Mask bọc các lane (BeltMask): khối có đỉnh còn trong mép dưới Mask mới hiện; trống = cắt ở viewDepth' }) mask: Mask | null = null;
    @property({ tooltip: 'Khe hở dọc giữa hai khối liền nhau trong lane (px lane); tăng = khối thưa hơn' }) spaceY = 0.2388 * U;
    @property({ tooltip: 'Độ sâu hiện khối khi lane không nằm trong Mask (px lane); cũng là quãng trồi lên lúc mở màn' }) viewDepth = 4.208196 * U;
    @property({ tooltip: 'Màu tint các khối phía sau; khối trước luôn trắng. Tối hơn = khối sau mờ hơn' }) backTint = new Color(99, 100, 103, 255);
    @property({ tooltip: 'Thời gian (giây) lane cuộn lên sau khi lấy hết khối trước' }) scrollDuration = 0.4;
    @property({ tooltip: 'Thời gian khối mới ở đáy hiện dần, tỉ lệ 0–1 của scrollDuration' }) enterFade = 0.6;
    @property({ tooltip: 'Thời gian (giây) các khối trồi lên từ dưới lúc mở màn' }) riseDuration = 0.7;
    @property({ tooltip: 'Hệ số phóng to khay ghost khi lấy hết khối (1 = giữ nguyên cỡ)' }) takeScale = 1.25;
    @property({ tooltip: 'Thời gian (giây) khay ghost bay lên, phóng to và mờ hẳn' }) takeDuration = 0.3;
    @property({ tooltip: 'Quãng khay ghost bay lên khi lấy hết khối (px lane)' }) takeLift = 0.15 * U;
    @property({ tooltip: 'Chu kỳ lặp hoạ tiết belt (px ToppingLanes), phải khớp ảnh belt để cuộn liền mạch' }) beltPeriod = 0.444 * U;
    @property({ tooltip: 'Scale lane so với ToppingLanes, dùng đổi quãng cuộn px lane -> px belt' }) laneScale = 0.7184;
    @property({ type: LevelSource, tooltip: 'Chỉ trong editor: node Game để lấy level xem trước (kéo node Game vào). Không ảnh hưởng game' }) game: LevelSource | null = null;
    @property({ tooltip: 'Chỉ trong editor: hiện N khối đầu mỗi lane theo level trên Game (0 = tắt). Không lưu vào scene, không ảnh hưởng game' })
    editorPreview = 5;

    /** dữ liệu từng lane: mọi khối còn lại, 0 = khối trước */
    private lanes: Unit[][] = [];
    /** khối đang hiện từng lane (chỉ những khối còn lọt trong mask), cùng chỉ số với `lanes` */
    private shown: Block[][] = [];
    /** pool khối rảnh theo kích thước (1/2/3 ô) */
    private pools = new Map<number, Block[]>();
    /** đang ẩn khối (trước khi rise lúc mở màn) */
    private concealed = false;
    private iconOf: (id: string) => SpriteFrame | null = () => null;
    /** belt từng lane: đích cuộn cộng dồn / giá trị đang tween / y gốc trong scene */
    private beltOffset: number[] = [];
    private beltCur: number[] = [];
    private beltBase: number[] = [];

    /** Số lane đang dùng (laneCount, 0 = mọi laneRoots). */
    get columns() { return this._laneCount > 0 ? Math.min(this._laneCount, this.laneRoots.length) : this.laneRoots.length; }
    /** Các lane đang dùng (N lane đầu). */
    get roots(): Node[] { return this.laneRoots.slice(0, this.columns); }

    /**
     * Bật N lane / belt đầu, tắt phần còn lại; nếu laneSpacing > 0 thì xếp N lane cách đều, căn giữa BeltMask,
     * đặt bề rộng Mask = N × laneSpacing và dời 2 thanh ray ra mép Mask + railGap. Chạy trong editor khi đổi
     * laneCount / laneSpacing (các thay đổi là active + vị trí + cỡ node nên lưu được vào scene / prefab).
     */
    applyLaneCount() {
        const n = this.columns;
        this.laneRoots.forEach((r, i) => { if (r) r.active = i < n; });
        this.belts.forEach((b, i) => { if (b) b.active = i < n; });
        const sp = this._laneSpacing;
        if (sp <= 0 || n <= 0) return;
        for (let i = 0; i < n; i++) {
            const x = (i - (n - 1) / 2) * sp;
            for (const node of [this.laneRoots[i], this.belts[i]]) if (node) node.setPosition(x, node.position.y, node.position.z);
        }
        const m = this.mask?.node;
        const half = n * sp / 2;
        if (m) {
            m.getComponent(UITransform)?.setContentSize(n * sp, m.getComponent(UITransform)!.height);
            const mx = m.position.x;
            if (this.railLeft) this.railLeft.setPosition(mx - half - this.railGap, this.railLeft.position.y, this.railLeft.position.z);
            if (this.railRight) this.railRight.setPosition(mx + half + this.railGap, this.railRight.position.y, this.railRight.position.z);
        }
        this.previewRefresh(true);
    }

    /** Lúc chạy: nhớ y gốc của belt và dọn khối cũ trong lane. */
    onLoad() {
        // trong editor (không phải preview) chỉ chạy phần xem trước, không đụng tới trạng thái game
        if (EDITOR_NOT_IN_PREVIEW) return;
        // lane / belt thừa (prefab dựng sẵn nhiều hơn laneCount) có thể còn bật trong scene: tắt + xếp lại theo laneCount
        this.applyLaneCount();
        this.beltBase = this.belts.map(b => b.position.y);
        this.beltOffset = this.belts.map(() => 0);
        this.beltCur = this.belts.map(() => 0);
        // scene cũ còn khối do Map Composer bake sẵn: bỏ, khối giờ tạo lúc chạy
        for (const r of this.laneRoots) for (const c of r.children.slice()) c.destroy();
    }

    /** Gom các ô liền nhau cùng pack id (>0) thành 1 khối (tối đa maxPack ô / pack). */
    static units(tiles: Tile[], maxPack = 3): Unit[] {
        const out: Unit[] = [];
        for (let i = 0; i < tiles.length;) {
            const t = tiles[i];
            let n = 1;
            if (t.pack > 0) while (i + n < tiles.length && tiles[i + n].pack === t.pack && n < maxPack) n++;
            out.push(new Unit(tiles.slice(i, i + n).map(x => new Tile(x.topping, x.count, x.pack))));
            i += n;
        }
        return out;
    }

    /** Chia grid level vào `cols` lane; level có nhiều cột hơn số lane thì dồn khối thừa vào lane ngắn nhất. */
    static layout(grid: Tile[][], cols: number, maxPack = 3): Unit[][] {
        const lanes: Unit[][] = [];
        for (let i = 0; i < cols; i++) lanes.push(Lanes.units(grid[i] ?? [], maxPack));
        for (let c = cols; c < grid.length; c++) for (const u of Lanes.units(grid[c], maxPack)) {
            let best = 0;
            for (let l = 1; l < lanes.length; l++) if (lanes[l].length < lanes[best].length) best = l;
            lanes[best].push(u);
        }
        return lanes;
    }

    /**
     * Nạp level: trả khối đang hiện về pool, chia grid vào lane, tạo trước đủ khối (prewarm) rồi đặt khối lên lane.
     * iconOf(id) trả icon topping. Gọi lại được (vào lại level / nạp level mới).
     */
    init(grid: Tile[][], iconOf: (id: string) => SpriteFrame | null) {
        this.iconOf = iconOf;
        for (const lane of this.shown) for (const c of lane) this.despawn(c);
        this.shown = this.roots.map(() => []);
        this.lanes = Lanes.layout(grid, this.columns, this.packLimit);
        this.concealed = false;
        // warmed = false trong lúc dựng: instantiate lúc này là bình thường, không cảnh báo
        this.warmed = false;
        this.prewarm();
        for (let l = 0; l < this.columns; l++) this.sync(l, false);
        this.warmed = true;
    }

    /**
     * Tạo trước đủ khối cho cả level: với mỗi lane, giả lập lấy dần khối trước và đếm số khối mỗi kích thước cùng nằm
     * trong mask; cộng mức cao nhất của các lane. Lane lấy theo thứ tự nào thì số khối hiện cùng lúc cũng không vượt
     * tổng này, nên lúc chơi pool không cạn. Ghost: 2 cái mỗi kích thước có trong level.
     */
    private prewarm() {
        const need = new Map<number, number>();
        for (let l = 0; l < this.columns; l++) {
            const units = this.lanes[l];
            const depth = this.visibleDepth(l);
            const peak = new Map<number, number>();
            for (let t = 0; t < units.length; t++) {
                // trạng thái lane sau khi đã lấy t khối đầu
                const rest = units.slice(t);
                const n = this.rowY(rest, [], depth).length;
                const cnt = new Map<number, number>();
                for (let r = 0; r < n; r++) { const k = this.key(rest[r].tiles.length); cnt.set(k, (cnt.get(k) ?? 0) + 1); }
                cnt.forEach((v, k) => peak.set(k, Math.max(peak.get(k) ?? 0, v)));
            }
            peak.forEach((v, k) => need.set(k, (need.get(k) ?? 0) + v));
        }
        need.forEach((n, size) => {
            const pool = this.poolOf(size);
            while (pool.length < n) pool.push(this.create(size));
            const gp = this.ghostPool(size);
            while (gp.length < 2) gp.push(this.createGhost(size));
        });
    }

    /** Số ô tối đa một khối: maxPack, không quá số Slot dựng sẵn trong prefab ToppingCell. */
    get packLimit(): number {
        const cell = this.cellPrefab?.data?.getComponent(Block) as Block | null;
        return Math.max(1, Math.min(Math.floor(this.maxPack), cell ? cell.maxSlots : 3));
    }

    /** Khóa pool theo số ô của khối (1..packLimit). */
    private key(size: number) { return Math.min(this.packLimit, Math.max(1, size)); }

    /** Ẩn hết khối (trước màn mở đầu); rise() sẽ hiện lại. Khi đang ẩn, laneAt() luôn trả -1. */
    conceal() {
        this.concealed = true;
        for (const lane of this.shown) for (const c of lane) c.node.active = false;
    }

    /** Lane trồi lên từ dưới (0.7 s InOutSine, belt cuộn theo). Trả về thời lượng. */
    rise(): number {
        this.concealed = false;
        for (let l = 0; l < this.columns; l++) this.sync(l, false);
        const dist = this.viewDepth + U;
        for (let l = 0; l < this.columns; l++) {
            this.scrollBelt(l, dist * this.laneScale, this.riseDuration);
            for (const c of this.shown[l]) {
                // badge số tắt trong lúc trồi, sync() cuối animation bật lại
                if (c.badge) c.badge.active = false;
                const y = c.targetY;
                this.place(c, y - dist);
                this.moveTo(c, y, this.riseDuration);
            }
        }
        this.scheduleOnce(() => { for (let l = 0; l < this.columns; l++) this.sync(l, false); }, this.riseDuration);
        return this.riseDuration;
    }

    /** Dữ liệu khối trước của lane, null nếu lane hết khối. */
    front(lane: number): Unit | null { return this.lanes[lane]?.[0] ?? null; }
    /** View khối trước của lane, null nếu không có. */
    frontCell(lane: number): Block | null { return this.shown[lane]?.[0] ?? null; }
    /** Còn khối nào trên bất kỳ lane không. */
    hasTiles() { return this.lanes.some(l => l.length > 0); }

    /** Lane đầu tiên có khối trước là ô đơn topping `id`, -1 nếu không có. */
    slotOf(id: string): number {
        for (let l = 0; l < this.columns; l++) { const u = this.front(l); if (u && !u.isPack && u.tiles[0].topping === id) return l; }
        return -1;
    }

    /** LaneAt: chỉ khối front (đang hiện) có vùng chạm. */
    laneAt(world: Vec3): number {
        if (this.concealed) return -1;
        for (let l = 0; l < this.columns; l++) {
            const c = this.frontCell(l);
            if (c && c.node.activeInHierarchy && c.contains(world)) return l;
        }
        return -1;
    }

    /** Tâm (world) icon thứ k của khối trước lane; lane trống thì gốc lane. */
    iconCenterWorld(lane: number, k = 0, out = new Vec3()): Vec3 {
        const c = this.frontCell(lane);
        return c ? c.iconCenter(k, out) : this.laneRoots[lane].getWorldPosition(out);
    }
    /** Scale world icon thứ k của khối trước lane (1 nếu lane trống). */
    iconWorldScale(lane: number, k = 0): number { const c = this.frontCell(lane); return c ? c.iconWorldScale(k) : 1; }

    /** Lấy hết khối front: ghost khay bay lên, khối về pool, lane cuộn lên và khối mới hiện ở đáy. */
    take(lane: number) {
        const cell = this.frontCell(lane);
        if (cell) this.playGhost(cell);
        this.lanes[lane].shift();
        if (cell) { this.shown[lane].shift(); this.despawn(cell); }
        this.sync(lane, true);
    }

    /** Lấy một phần ô đơn: giảm số, đổi chữ badge (không anim). */
    consume(lane: number, use: number) {
        const u = this.front(lane);
        if (!u) return;
        u.tiles[0].count -= use;
        this.sync(lane, false);
    }

    /** Độ sâu thấy được của lane (px lane, dương): đáy Mask bọc lane quy về toạ độ lane; không có Mask thì viewDepth. */
    visibleDepth(lane = 0): number {
        const root = this.laneRoots[lane];
        const ui = this.mask ? this.mask.node.getComponent(UITransform) : null;
        if (!root || !ui) return this.viewDepth;
        // điểm giữa mép dưới của Mask -> world -> toạ độ lane; y âm (dưới gốc lane) nên lấy -y
        const w = ui.convertToWorldSpaceAR(new Vec3(0, -ui.height * ui.anchorY, 0));
        const p = root.inverseTransformPoint(new Vec3(), w);
        return Math.max(0, -p.y);
    }

    /**
     * Vị trí gốc từng khối của lane theo kích thước khối (px lane, khối 0 tại y = 0, các khối sau đi xuống).
     * Chỉ trả các khối có đỉnh còn trên -depth (lọt vào vùng nhìn thấy), tối đa 18 khối; độ dài mảng = số khối cần hiện.
     * views (nếu có) dùng để lấy đỉnh/đáy thật của khối đang hiện thay cho số đo theo prefab.
     */
    private rowY(data: Unit[], views: Block[], depth: number): number[] {
        const ys: number[] = [];
        let prevBottom = 0;
        for (let r = 0; r < data.length; r++) {
            const ext = this.extents(data[r].tiles.length, views[r]);
            const y = r === 0 ? 0 : prevBottom - this.spaceY - ext.top;
            if (r > 0 && y + ext.top < -depth - 0.01) break;
            ys.push(y);
            prevBottom = y + ext.bottom;
            if (r > 16) break;
        }
        return ys;
    }

    /** cache đỉnh/đáy (px lane) theo kích thước khối, đo một lần từ prefab */
    private ext = new Map<number, { top: number; bottom: number }>();
    /** Đỉnh/đáy của khối `size` ô: lấy từ view nếu cùng kích thước, không thì mượn một khối trong pool để đo rồi trả lại. */
    private extents(size: number, view?: Block) {
        if (view && view.size === size) return { top: view.top, bottom: view.bottom };
        let e = this.ext.get(size);
        if (!e) {
            const b = this.make(size);
            e = { top: b.top, bottom: b.bottom };
            this.ext.set(size, e);
            this.release(b);
        }
        return e;
    }

    /**
     * Sync gốc: snap hoặc scroll (sau khi lấy hết khối). Khớp khối đang hiện với dữ liệu lane: trả khối thừa về pool,
     * lấy khối mới từ pool cho phần mới lọt vào mask, cập nhật icon / badge / tint / viền.
     * scroll = true: khối cũ tween tới chỗ mới, khối mới mọc ở đáy và hiện dần, khối vừa lên trước sáng dần, belt cuộn theo.
     * scroll = false: đặt thẳng vào chỗ (vào level, rise, consume).
     */
    private sync(lane: number, scroll: boolean) {
        const data = this.lanes[lane];
        const views = this.shown[lane];
        // khối đã hiện mà khác kích thước dữ liệu (không xảy ra khi chỉ shift) thì làm lại
        for (let r = 0; r < views.length; r++) if (!data[r] || views[r].size !== data[r].tiles.length) { while (views.length > r) this.despawn(views.pop()!); break; }
        const ys = this.rowY(data, views, this.visibleDepth(lane));
        const n = Math.min(data.length, ys.length);
        while (views.length > n) this.despawn(views.pop()!);
        const had = views.length;
        // delta = quãng cuộn lớn nhất của khối cũ (= chiều cao khối vừa lấy + spaceY); khối mới xuất phát thấp hơn đích
        // đúng delta để cả lane trông như cùng trượt một khoảng
        let delta = 0;
        const last: number[] = [];
        for (let r = 0; r < had; r++) { last[r] = views[r].targetY; delta = Math.max(delta, ys[r] - views[r].targetY); }
        for (let r = 0; r < n; r++) {
            const fresh = r >= had;
            if (fresh) views[r] = this.spawn(lane, data[r].tiles.length);
            const c = views[r];
            const wasFront = !fresh && c.isFront;
            const unit = data[r];
            const front = r === 0;
            const y = ys[r];
            c.setIcons(unit.tiles.map(t => this.iconOf(t.topping)));
            const cnt = unit.tiles[0].count;
            // badge số chỉ hiện ở ô đơn đứng trước còn > 1 phần (pack không có số)
            c.setCount(cnt, !unit.isPack && front && cnt > 1 && !this.concealed);
            c.node.active = !this.concealed;
            const changed = !fresh && Math.abs(last[r] - y) > 1e-3;
            c.targetY = y;
            if (fresh) {
                if (!scroll) this.place(c, y);
                else {
                    this.place(c, y - (delta > 0 ? delta : c.top - c.bottom + this.spaceY));
                    this.moveTo(c, y, this.scrollDuration);
                }
            } else if (changed) {
                if (!scroll) this.place(c, y); else this.moveTo(c, y, this.scrollDuration);
            } else if (!c.moving && Math.abs(c.node.position.y - y) > 1e-3) this.place(c, y);
            // tint: khối mới khi cuộn thì hiện dần; khối vừa thành khối trước thì chuyển dần backTint -> trắng
            Tween.stopAllByTag(TAG_TINT, c.node);
            const tint = front ? Color.WHITE : this.backTint;
            c.setLook(front);
            if (fresh && scroll) {
                c.setTint(tint);
                c.setAlpha(0);
                tw(c.node, this.scrollDuration * this.enterFade, e => c.setAlpha(e), quadOut).tag(TAG_TINT).start();
            } else if (front && !wasFront && scroll) {
                c.setAlpha(1);
                const from = this.backTint.clone();
                c.setTint(from);
                tw(c.node, this.scrollDuration, e => c.setTint(lerpColor(from, Color.WHITE, e)), sineInOut).tag(TAG_TINT).start();
            } else {
                c.setAlpha(1);
                c.setTint(tint);
            }
        }
        // khối front vẽ trên cùng (pack cao đè lên khối sau)
        for (let r = views.length - 1; r >= 0; r--) views[r].node.setSiblingIndex(views.length - 1 - r);
        if (scroll && delta > 0) this.scrollBelt(lane, delta * this.laneScale, this.scrollDuration);
    }

    /** Đặt khối thẳng tới y (px lane), huỷ tween di chuyển đang chạy. */
    private place(c: Block, y: number) {
        Tween.stopAllByTag(TAG_MOVE, c.node);
        c.moving = false;
        c.node.setPosition(0, y, 0);
    }

    /** Tween khối tới y (px lane) trong dur giây (InOutSine); c.moving = true cho tới khi xong. */
    private moveTo(c: Block, y: number, dur: number) {
        Tween.stopAllByTag(TAG_MOVE, c.node);
        c.moving = true;
        tween(c.node).to(dur, { position: new Vec3(0, y, 0) }, { easing: sineInOut }).call(() => { c.moving = false; }).tag(TAG_MOVE).start();
    }

    /** ScrollBelt gốc: đích cộng dồn theo bội chu kỳ, tween từ offset hiện tại. dist tính theo px ToppingLanes. */
    private scrollBelt(lane: number, dist: number, dur: number) {
        const b = this.belts[lane];
        if (!b) return;
        const p = this.beltPeriod;
        // làm tròn quãng cuộn thành bội số chu kỳ (ít nhất 1) như bản gốc, để belt dừng lại đúng pha hoạ tiết
        this.beltOffset[lane] += Math.max(1, Math.round(dist / p)) * p;
        const from = this.beltCur[lane] ?? 0, to = this.beltOffset[lane];
        kill(b);
        tw(b, dur, e => {
            const v = from + (to - from) * e;
            this.beltCur[lane] = v;
            b.setPosition(b.position.x, this.beltBase[lane] + (v % p), 0);
        }, sineInOut).start();
    }

    /** Pool khối rảnh của kích thước `size` (tạo mảng rỗng nếu chưa có). */
    private poolOf(size: number): Block[] {
        const k = this.key(size);
        let pool = this.pools.get(k);
        if (!pool) { pool = []; this.pools.set(k, pool); }
        return pool;
    }

    /** Số lần phải instantiate sau init (đáng ra = 0); preview in cảnh báo để biết prewarm tính thiếu. */
    static lateMade = 0;
    private warmed = false;

    /** Ghi nhận một lần instantiate ngoài lúc init (đếm vào lateMade, preview in cảnh báo). */
    private noteMade(what: string) {
        if (!this.warmed) return;
        Lanes.lateMade++;
        if (PREVIEW) console.warn(`[Lanes] instantiate ${what} khi đang chơi: prewarm tính thiếu`);
    }

    /** Instantiate một khối mới từ prefab (node tắt, chưa có cha); thiếu prefab thì tạo node rỗng. */
    private create(size: number): Block {
        const node = this.cellPrefab ? instantiate(this.cellPrefab) : new Node('Block');
        node.active = false;
        // ToppingCell gắn sẵn trên gốc prefab khối (refs kéo trong prefab); node rỗng dự phòng thì gắn mới
        const b = node.getComponent(Block) ?? node.addComponent(Block);
        b.setup(this.key(size));
        return b;
    }

    /** Lấy khối từ pool; pool cạn thì instantiate (và cảnh báo nếu đang chơi). */
    private make(size: number): Block {
        const pool = this.poolOf(size);
        if (pool.length) return pool.pop()!;
        this.noteMade('khối ' + size + ' ô');
        return this.create(size);
    }

    /** Trả khối về pool: dừng tween, gỡ khỏi lane, tắt node (không destroy). */
    private release(b: Block) {
        kill(b.node);
        b.node.removeFromParent();
        b.node.active = false;
        this.poolOf(b.size).push(b);
    }

    /** Lấy khối từ pool, gắn vào lane và reset trạng thái. */
    private spawn(lane: number, size: number): Block {
        const b = this.make(size);
        b.node.setParent(this.laneRoots[lane]);
        b.reset();
        return b;
    }

    private despawn(c: Block) { this.release(c); }

    // ---------- ghost: bản sao khay (không icon) bay lên, mờ dần khi lấy hết ô ----------

    /** pool ghost rảnh theo kích thước khối */
    private ghosts = new Map<number, Node[]>();

    /** Pool ghost của kích thước `size` (tạo mảng rỗng nếu chưa có). */
    private ghostPool(size: number): Node[] {
        const k = this.key(size);
        let pool = this.ghosts.get(k);
        if (!pool) { pool = []; this.ghosts.set(k, pool); }
        return pool;
    }

    /** Khay rỗng dựng một lần từ prefab: tắt icon, viền và số. */
    private createGhost(size: number): Node {
        const g = this.cellPrefab ? instantiate(this.cellPrefab) : new Node('Ghost');
        g.name = 'Ghost';
        const v = g.getComponent(Block);
        if (v) {
            v.layout(this.key(size));
            for (const ic of v.icons) ic.node.active = false;
            if (v.glow) v.glow.active = false;
            if (v.badge) v.badge.active = false;
        }
        g.active = false;
        return g;
    }

    /** ToppingColumns.Ghost: khay bay lên takeLift, phóng takeScale, mờ dần trong takeDuration rồi về pool. */
    private playGhost(cell: Block) {
        const pool = this.ghostPool(cell.size);
        let g = pool.pop();
        if (!g) { this.noteMade('ghost ' + cell.size + ' ô'); g = this.createGhost(cell.size); }
        const node = g;
        kill(node);
        node.setParent(cell.node.parent);
        node.active = true;
        node.angle = 0;
        node.setPosition(cell.node.position);
        const s0 = cell.node.scale.clone();
        node.setScale(s0);
        const op = opacityOf(node);
        Tween.stopAllByTarget(op);
        op.opacity = 255;
        const dur = this.takeDuration, up = this.takeScale;
        tween(node).to(dur, { scale: new Vec3(s0.x * up, s0.y * up, 1), position: new Vec3(node.position.x, node.position.y + this.takeLift, 0) }, { easing: quadOut }).start();
        tween(op).to(dur, { opacity: 0 }, { easing: quadIn }).call(() => {
            node.removeFromParent();
            node.active = false;
            pool.push(node);
        }).start();
    }

    // ---------- editor: xem trước khối đầu mỗi lane (không lưu, không chạy trong game) ----------

    // Mọi hàm dưới đây chỉ làm việc khi EDITOR_NOT_IN_PREVIEW (đang mở scene trong editor, không phải bấm Preview);
    // lúc chạy game / bản build chúng return ngay. Khối xem trước được instantiate thẳng từ prefab asset (không clone
    // node scene) nên không dính vấn đề trùng uuid như Conveyor.

    /** node khối xem trước đang hiện */
    private pvNodes: Node[] = [];
    /** ảnh chụp các giá trị đầu vào lần dựng trước, để biết khi nào cần dựng lại */
    private pvSeen: unknown[] = [];
    /** id của setInterval dò thay đổi */
    private pvTimer: any = null;

    // editor không tick update khi Scene view đứng yên: dò thay đổi bằng timer (chỉ so tham chiếu, rẻ)
    onEnable() {
        if (!EDITOR_NOT_IN_PREVIEW) return;
        this.previewRefresh(true);
        this.pvTimer = setInterval(() => { if (this.isValid) this.previewRefresh(false); }, 500);
    }
    onDisable() { if (EDITOR_NOT_IN_PREVIEW) this.previewStop(); }
    onDestroy() { if (EDITOR_NOT_IN_PREVIEW) this.previewStop(); }

    /** Dừng timer dò thay đổi và xoá khối xem trước (khi tắt / xoá component). */
    private previewStop() {
        if (this.pvTimer) clearInterval(this.pvTimer);
        this.pvTimer = null;
        this.previewClear(false);
    }

    /** Dựng lại khi level / config / số khối đổi (Map Composer áp dụng level mới, sửa levelData tay...). */
    previewRefresh(force: boolean) {
        if (!EDITOR_NOT_IN_PREVIEW) return;
        const g = this.game;
        // so tham chiếu (===): đổi asset / mảng mới thì dựng lại; sửa giá trị bên trong cùng một object thì không nhận ra
        const seen = ([this.editorPreview, g] as unknown[]).concat(g ? g.previewDeps() : [],
            [this.cellPrefab, this.maxPack, this.columns]);
        if (!force && seen.length === this.pvSeen.length && seen.every((v, i) => v === this.pvSeen[i])) return;
        this.pvSeen = seen;
        this.previewBuild();
    }

    /** Xoá hết khối xem trước. */
    /** detach = false khi đang tắt / xoá component: Cocos cấm đổi cây node lúc đang kích hoạt / tắt node cha, chỉ destroy. */
    private previewClear(detach = true) {
        for (const n of this.pvNodes) if (n.isValid) { if (detach) n.removeFromParent(); n.destroy(); }
        this.pvNodes = [];
    }

    /**
     * Dựng khối xem trước: lấy level từ Game.makeLevel(), chia lane như lúc chạy, mỗi lane tạo `editorPreview` khối đầu
     * (không cắt theo Mask), đặt icon / badge / viền / tint như sync() lúc chạy. Không dùng pool.
     */
    private previewBuild() {
        this.previewClear();
        const n = Math.max(0, Math.floor(this.editorPreview));
        const g = this.game;
        if (!n || !g) return;
        let lvl: { grid: Tile[][] } | null = null;
        try { lvl = g.makeLevel(); } catch (e) { console.warn('[Lanes] preview: không dựng được level', e); }
        if (!lvl) return;
        const cfg = g.levelConfig;
        const icon = (id: string): SpriteFrame | null => (cfg && cfg.icon ? cfg.icon(id) : null);
        // DontSave: không ghi vào file scene; EditorOnly: không vào bản build; HideInHierarchy + LockedInEditor:
        // không hiện trong Hierarchy, không click chọn được trong Scene view. Phải gắn cho cả cây con (mark đệ quy)
        const flags = CCObject.Flags.DontSave | CCObject.Flags.EditorOnly | CCObject.Flags.HideInHierarchy | CCObject.Flags.LockedInEditor;
        const mark = (node: Node) => { node.hideFlags |= flags; for (const c of node.children) mark(c); };
        const lanes = Lanes.layout(lvl.grid, this.columns, this.packLimit);
        for (let l = 0; l < this.columns; l++) {
            const root = this.laneRoots[l];
            if (!root) continue;
            const units = lanes[l].slice(0, n);
            const views = units.map(u => this.create(u.tiles.length));
            const ys = this.rowY(units, views, Infinity);
            for (let r = 0; r < views.length; r++) {
                const b = views[r], u = units[r];
                // tiền tố [preview]: Map Composer nhận ra và bỏ qua các node này khi bake lane
                b.node.name = `[preview] ${u.tiles.map(t => t.topping).join('+')}`;
                mark(b.node);
                b.node.setParent(root);
                b.node.setPosition(0, ys[r] ?? 0, 0);
                b.setIcons(u.tiles.map(t => icon(t.topping)));
                const cnt = u.tiles[0].count;
                b.setCount(cnt, !u.isPack && r === 0 && cnt > 1);
                b.setLook(r === 0);
                b.setTint(r === 0 ? Color.WHITE : this.backTint);
                b.node.active = true;
                this.pvNodes.push(b.node);
            }
            for (let r = views.length - 1; r >= 0; r--) views[r].node.setSiblingIndex(views.length - 1 - r);
        }
    }
}
