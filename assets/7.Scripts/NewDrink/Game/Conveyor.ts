import { _decorator, CCObject, Color, Component, director, instantiate, Node, Sprite, SpriteFrame, Tween, tween, UITransform, Vec3 } from 'cc';
import { EDITOR_NOT_IN_PREVIEW } from 'cc/env';
import { DrinkDef } from './Data';
import { kill, punchScale, quadOut, sineInOut, tw } from './Tw';
import { lerpColor, opacityOf, setFrame, spriteAt, spriteCenterWorld, tintTree, U } from './Kit';
const { ccclass, property, executeInEditMode } = _decorator;

/** Một nấc dịch băng đang chờ chạy: next = nội dung các ô sau khi dịch, onExit = gọi khi ly đầu rời băng. */
interface Step { next: (DrinkDef | null)[]; onExit: ((world: Vec3) => void) | null; }

/**
 * CupConveyor (port): băng chuyền dọc bên trái, hiện 4 ly trơn sắp tới (ô 0 trên cùng, gần trạm).
 * Scene để Slot tắt, ly do init() đặt lúc chạy từ level; ghost ly mới vào cuối băng dựng một lần rồi dùng lại.
 * Trong editor (không phải lúc chạy) hiện bản xem trước 4 ly đầu theo level trên Game: bản sao Slot mang cờ
 * DontSave/EditorOnly, ẩn khỏi Hierarchy, không chọn được, nên không vào scene và không vào bản build.
 *
 * Gắn trên node CupConveyor của scene (con của Board). Board gọi init() khi vào level / nạp thêm ly, tryTake() khi trạm
 * cần ly mới, rise() lúc mở màn, indexAt() + bounce() khi người chơi chạm ly trên băng (mở bong bóng công thức);
 * Board cấp plainOf / pivotOf từ Config.
 * Ly thật nằm ở `queue` (chưa hiện) + `shown` (4 ô, cập nhật ngay khi lấy); `display` là thứ đang vẽ, chỉ đổi sau khi
 * animation dịch nấc chạy xong. Lấy nhiều ly liền nhau thì các nấc xếp hàng trong `steps` và chạy lần lượt.
 */
@ccclass('Conveyor')
@executeInEditMode
export class Conveyor extends Component {
    @property({ type: [Node], tooltip: 'Các bệ ly Slot_0..3 theo thứ tự, ô 0 trên cùng (gần trạm); số phần tử = số ly hiện trên băng' }) tiles: Node[] = [];
    @property({ tooltip: 'Đường dẫn tên tới sprite ly bên trong mỗi Slot (vd Tile/Cup); sai đường dẫn thì không hiện ly' }) cupPath = 'Tile/Cup';
    @property({ type: Node, tooltip: 'Node hoạ tiết băng chuyền, cuộn dọc mỗi lần băng dịch (để trống = không cuộn)' }) belt: Node | null = null;
    @property({ tooltip: 'Chu kỳ lặp hoạ tiết belt (px CupConveyor): cuộn quá giá trị này thì quay vòng, phải khớp ảnh belt' }) beltPeriod = 1.0115 * U;
    @property({ tooltip: 'Thời gian (giây) băng dịch một nấc khi lấy ly đầu' }) slideDuration = 0.4;
    @property({ tooltip: 'Lúc ly đầu rời băng, tỉ lệ 0–1 của slideDuration: tới lúc đó ly ẩn và bắt đầu bay vào trạm' }) exitDistance = 0.6;
    @property({ tooltip: 'Thời gian hiện dần ly mới ở cuối băng, tỉ lệ 0–1 của slideDuration' }) enterFade = 0.6;
    @property({ tooltip: 'Thời gian (giây) các bệ trồi lên từ dưới lúc mở màn / nạp thêm ly' }) riseDuration = 1.2;
    @property({ tooltip: 'Màu tint ly phía sau (ô 1 trở đi); ly ô 0 luôn trắng. Tối hơn = ly sau mờ hơn' }) backTint = new Color(153, 158, 179, 255);
    @property({ tooltip: 'Độ nảy khi chạm ly: x, y = tỉ lệ cộng vào scale (dương phình, âm bóp), z bỏ qua' }) tapSquash = new Vec3(0.12, -0.12, 0);
    @property({ tooltip: 'Thời gian (giây) hiệu ứng nảy khi chạm ly' }) tapDuration = 0.3;
    @property({ tooltip: 'Kích thước vùng chạm ly (px local node ly): x = rộng, y = cao, z bỏ qua' }) cupTapSize = new Vec3(1.7727 * U, 1.5068 * U, 0);
    @property({ tooltip: 'Tâm vùng chạm lệch so với gốc node ly (px local node ly), z bỏ qua' }) cupTapOffset = new Vec3(0, 0.7534 * U, 0);
    @property({ tooltip: 'Chỉ trong editor: hiện các ly sắp tới theo level trên Game. Không lưu vào scene, không ảnh hưởng game' })
    editorPreview = true;

    private cups: Sprite[] = [];
    private queue: DrinkDef[] = [];
    private shown: (DrinkDef | null)[] = [];
    private display: (DrinkDef | null)[] = [];
    private steps: Step[] = [];
    private moving = false;
    private plainOf: (cup: number) => SpriteFrame | null = () => null;
    /** pivot riêng của ảnh ly trơn (ly có quai lệch tâm), null = giữ pivot của node */
    pivotOf: (cup: number) => [number, number] | null = () => null;
    private tilePos: Vec3[] = [];
    private tileScale: Vec3[] = [];
    private cupPos: Vec3[] = [];
    private cupScale: Vec3[] = [];
    private beltBase = 0;
    private beltOffset = 0;
    private tmp = new Vec3();
    private ghost: Node | null = null;

    /** Băng đang chạy animation dịch nấc. */
    get isMoving() { return this.moving; }
    /** Số ly còn lại (đang hiện trên băng + chưa lên băng). */
    get remaining() { return this.queue.length + this.shown.filter(d => !!d).length; }

    /** Lúc chạy: nhớ vị trí / scale gốc của bệ, ly và belt để mọi animation quay về đúng chỗ. */
    onLoad() {
        // trong editor (không phải preview) chỉ chạy phần xem trước, không đụng tới trạng thái game
        if (EDITOR_NOT_IN_PREVIEW) return;
        this.cups = this.tiles.map(t => spriteAt(t, this.cupPath)!);
        this.tilePos = this.tiles.map(t => t.position.clone());
        this.tileScale = this.tiles.map(t => t.scale.clone());
        this.cupPos = this.cups.map(c => c.node.position.clone());
        this.cupScale = this.cups.map(c => c.node.scale.clone());
        this.beltBase = this.belt ? this.belt.position.y : 0;
        this.display = this.tiles.map(() => null);
    }

    /**
     * Nạp danh sách ly theo thứ tự lên băng (4 ly đầu hiện ngay, còn lại chờ trong queue); huỷ các nấc dịch đang chờ.
     * plainOf(cup) trả ảnh ly trơn theo chỉ số cup. Gọi lại được khi nạp thêm ly.
     */
    init(cups: DrinkDef[], plainOf: (cup: number) => SpriteFrame | null) {
        this.plainOf = plainOf;
        this.steps = [];
        this.moving = false;
        this.queue = cups.slice();
        this.shown = this.tiles.map(() => this.queue.shift() ?? null);
        this.display = this.shown.slice();
        this.redraw();
        if (!this.ghost) this.ghost = this.makeGhost();
    }

    /** Bản sao bệ cuối dùng làm ly mới trượt vào; dựng lúc init để khi chơi không instantiate. */
    private makeGhost(): Node {
        const g = instantiate(this.tiles[this.tiles.length - 1]);
        g.name = 'Ghost';
        g.active = false;
        this.node.addChild(g);
        return g;
    }

    /** Món đang vẽ ở ô i (theo display, có thể trễ hơn dữ liệu khi băng đang dịch). */
    getShown(i: number) { return this.display[i]; }
    /** Node sprite ly ở ô i. */
    getCup(i: number) { return this.cups[i]?.node ?? null; }

    /**
     * Lấy ly đầu băng chuyền (null nếu hết); animate = băng dịch một nấc rồi gọi onExit(tâm ly lúc rời băng, world).
     * Dữ liệu (shown/queue) đổi ngay; phần hình được xếp hàng nên lấy liên tiếp vẫn chạy đủ từng nấc theo thứ tự.
     */
    tryTake(animate: boolean, onExit: ((world: Vec3) => void) | null): DrinkDef | null {
        const drink = this.shown[0];
        if (!drink) return null;
        for (let i = 0; i < this.shown.length - 1; i++) this.shown[i] = this.shown[i + 1];
        this.shown[this.shown.length - 1] = this.queue.shift() ?? null;
        // chỉ vẽ lại tức thì khi không có animation nào đang chạy / chờ; nếu có thì vẫn xếp hàng để giữ đúng thứ tự
        if (!animate && !this.moving && this.steps.length === 0) {
            this.display = this.shown.slice();
            this.redraw();
            return drink;
        }
        this.steps.push({ next: this.shown.slice(), onExit });
        this.nextStep();
        return drink;
    }

    /**
     * Chạy nấc dịch kế tiếp trong hàng chờ: ly đầu trượt lên khỏi băng, các ly sau lên một ô (ly ô 1 sáng dần thành
     * trắng), ghost đưa ly mới vào cuối băng; xong thì vẽ lại theo step.next và chạy nấc sau (nếu có).
     */
    private nextStep() {
        if (this.moving || this.steps.length === 0) return;
        const step = this.steps.shift()!;
        this.moving = true;
        const d = this.slideDuration;
        // khoảng cách một nấc = khoảng cách giữa ô 0 và ô 1 trong scene
        const stepY = this.tilePos[0].y - this.tilePos[1].y;
        this.scrollBelt(stepY, d);
        const t0 = this.tiles[0];
        kill(t0);
        // ly đầu đi tiếp lên một nấc (ra khỏi băng); tới mốc exitDistance thì ẩn và báo onExit để Board cho ly bay vào trạm
        tween(t0).to(d, { position: new Vec3(this.tilePos[0].x, this.tilePos[0].y + stepY, 0) }, { easing: sineInOut }).start();
        this.scheduleOnce(() => {
            const at = spriteCenterWorld(this.cups[0], new Vec3());
            t0.active = false;
            if (step.onExit) step.onExit(at);
        }, d * this.exitDistance);
        for (let i = 1; i < this.tiles.length; i++) {
            const t = this.tiles[i];
            if (!this.display[i]) continue;
            kill(t);
            tween(t).to(d, { position: this.tilePos[i - 1].clone() }, { easing: sineInOut }).start();
            if (i === 1) {
                const from = this.backTint.clone();
                tw(t, d, e => tintTree(t, lerpColor(from, Color.WHITE, e)), sineInOut).start();
            }
        }
        // ly mới vào cuối băng: bệ + ly bản sao đi lên từ một nấc dưới, mờ dần vào
        const last = this.tiles.length - 1;
        const nd = step.next[last];
        let ghost: Node | null = null;
        if (nd) {
            ghost = this.ghost ?? (this.ghost = this.makeGhost());
            kill(ghost);
            ghost.active = true;
            // vẽ ghost ngay dưới bệ cuối (thứ tự vẽ) để không đè lên các bệ khác
            ghost.setSiblingIndex(this.tiles[last].getSiblingIndex());
            const gc = spriteAt(ghost, this.cupPath);
            if (gc) { this.setCup(gc, nd.cup); gc.node.active = true; }
            tintTree(ghost, this.backTint);
            ghost.setPosition(this.tilePos[last].x, this.tilePos[last].y - stepY, 0);
            ghost.setScale(this.tileScale[last]);
            const op = opacityOf(ghost);
            Tween.stopAllByTarget(op);
            op.opacity = 0;
            tween(ghost).to(d, { position: this.tilePos[last].clone() }, { easing: sineInOut }).start();
            tween(op).to(d * this.enterFade, { opacity: 255 }, { easing: quadOut }).start();
        }
        // hết animation: tắt ghost, đưa các bệ thật về chỗ cũ và vẽ nội dung mới (nhìn như băng đã dịch một ô)
        this.scheduleOnce(() => {
            if (ghost) ghost.active = false;
            this.display = step.next;
            this.redraw();
            this.moving = false;
            this.nextStep();
        }, Math.max(d, d * this.enterFade));
    }

    /** Vẽ lại băng theo `display`: dừng tween, trả bệ / ly về vị trí gốc, bật bệ có ly, ô 0 trắng, ô sau tint backTint. */
    redraw() {
        for (let i = 0; i < this.tiles.length; i++) {
            const t = this.tiles[i], c = this.cups[i];
            kill(t);
            kill(c.node);
            const d = this.display[i];
            t.active = !!d;
            t.setPosition(this.tilePos[i]);
            t.setScale(this.tileScale[i]);
            c.node.setPosition(this.cupPos[i]);
            c.node.setScale(this.cupScale[i]);
            c.node.active = true;
            if (d) this.setCup(c, d.cup);
            tintTree(t, i === 0 ? Color.WHITE : this.backTint);
        }
    }

    /** Đặt ảnh ly trơn cho sprite và pivot riêng của loại ly (nếu có). */
    private setCup(sp: Sprite, cup: number) {
        setFrame(sp, this.plainOf(cup));
        const pv = this.pivotOf(cup);
        if (pv) sp.node.getComponent(UITransform)!.setAnchorPoint(pv[0], pv[1]);
    }

    /** LoadMore: bệ đang có ly trồi từ 4 nấc dưới lên (riseDuration, mặc định 1.2 s InOutSine), belt cuộn cùng. Trả về thời lượng (0 nếu băng trống). */
    rise(): number {
        if (!this.tiles.some(t => t.active)) return 0;
        const stepY = this.tilePos[0].y - this.tilePos[1].y;
        const dist = stepY * this.tiles.length;
        this.scrollBelt(dist, this.riseDuration);
        for (let i = 0; i < this.tiles.length; i++) {
            const t = this.tiles[i];
            if (!t.active) continue;
            kill(t);
            t.setPosition(this.tilePos[i].x, this.tilePos[i].y - dist, 0);
            tween(t).to(this.riseDuration, { position: this.tilePos[i].clone() }, { easing: sineInOut }).start();
        }
        return this.riseDuration;
    }

    /** Hiệu ứng nảy (punch scale theo tapSquash) cho ly ô i khi bị chạm; bỏ qua khi băng đang dịch. */
    bounce(i: number) {
        if (this.moving) return;
        const c = this.cups[i].node;
        kill(c);
        const s = this.cupScale[i];
        c.setScale(s);
        punchScale(c, new Vec3(s.x * this.tapSquash.x, s.y * this.tapSquash.y, 0), this.tapDuration, s).start();
    }

    /** Ô ly bị chạm tại điểm world (vùng chạm cupTapSize quanh cupTapOffset, toạ độ local ly), -1 nếu không trúng. */
    indexAt(world: Vec3): number {
        for (let i = 0; i < this.cups.length; i++) {
            const c = this.cups[i].node;
            if (!this.display[i] || !c.activeInHierarchy) continue;
            c.inverseTransformPoint(this.tmp, world);
            if (Math.abs(this.tmp.x - this.cupTapOffset.x) <= this.cupTapSize.x / 2 &&
                Math.abs(this.tmp.y - this.cupTapOffset.y) <= this.cupTapSize.y / 2) return i;
        }
        return -1;
    }

    /** Cuộn hoạ tiết belt thêm `dist` px trong `dur` giây; vị trí = gốc + (offset cộng dồn mod beltPeriod) nên lặp liền mạch. */
    private scrollBelt(dist: number, dur: number) {
        const b = this.belt;
        if (!b) return;
        const p = this.beltPeriod;
        const start = this.beltOffset;
        this.beltOffset += dist;
        kill(b);
        tw(b, dur, e => b.setPosition(b.position.x, this.beltBase + ((start + dist * e) % p), 0), sineInOut).start();
    }

    // ---------- editor: xem trước ly trên băng (không lưu, không chạy trong game) ----------
    // Mọi hàm dưới đây chỉ làm việc khi EDITOR_NOT_IN_PREVIEW (đang mở scene trong editor, không phải bấm Preview);
    // lúc chạy game / bản build chúng return ngay.

    /** bản sao Slot đang hiện làm xem trước */
    private pvNodes: Node[] = [];
    /** component Game tìm được trong scene (cache) */
    private pvGame: any = null;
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

    /** Dừng timer dò thay đổi và xoá bản xem trước (khi tắt / xoá component). */
    private previewStop() {
        if (this.pvTimer) clearInterval(this.pvTimer);
        this.pvTimer = null;
        this.previewClear();
    }

    /** Dựng lại khi level / config / số trạm đổi (Map Composer áp dụng level mới, sửa levelData tay...). */
    previewRefresh(force: boolean) {
        if (!EDITOR_NOT_IN_PREVIEW) return;
        if (!this.pvGame || !this.pvGame.isValid) this.pvGame = this.findGame();
        const g = this.pvGame;
        // so tham chiếu (===): đổi asset / mảng mới thì dựng lại; sửa giá trị bên trong cùng một object thì không nhận ra
        const seen = [this.editorPreview, g, g?.levelData, g?.level, g?.drinks, g?.config, g?.config?.cups,
            this.tiles.length, this.cupPath, this.stationCount(g)];
        if (!force && seen.length === this.pvSeen.length && seen.every((v, i) => v === this.pvSeen[i])) return;
        this.pvSeen = seen;
        this.previewBuild();
    }

    /** Game có levelData + makeLevel() (tìm theo hình dạng để không import vòng Game -> Board -> Conveyor). */
    private findGame(): any {
        const scene = director.getScene();
        if (!scene) return null;
        return scene.getComponentsInChildren(Component).find(c => typeof (c as any).makeLevel === 'function' && 'levelData' in c) ?? null;
    }

    /** Lúc vào game mỗi trạm lấy 1 ly đầu băng (Board.fillStations), nên băng bắt đầu từ ly thứ <số trạm>. */
    private stationCount(g: any): number {
        const mix = g?.board?.mix;
        if (!mix) return 4;
        if (mix.stations?.length) return mix.stations.length;
        return (mix.node.children as Node[]).filter(c => !!c.getComponent('Station')).length || 4;
    }

    /** Xoá các bản sao xem trước rồi đăng ký lại uuid của Slot thật trong editor. */
    private previewClear() {
        // cấp uuid mới trước khi destroy: editor gỡ node khỏi bảng uuid theo uuid, nếu bản sao còn trùng uuid Slot thật
        // thì destroy bản sao sẽ gỡ luôn Slot thật khỏi bảng
        for (const n of this.pvNodes) if (n.isValid) { Conveyor.reId(n); n.removeFromParent(); n.destroy(); }
        this.pvNodes = [];
        this.restoreIds();
    }

    /** Trả uuid -> node gốc trong bảng node của editor (instantiate / xoá bản sao có thể đè hoặc gỡ khoá uuid gốc). */
    private restoreIds() {
        // EditorExtends.Node/Component._map = bảng uuid -> object nội bộ của editor (API không công khai);
        // không có (lúc chạy game / editor đổi phiên bản) thì bỏ qua
        const ext = (globalThis as any).EditorExtends;
        const N = ext?.Node, C = ext?.Component;
        if (!N?._map || !C?._map) return;
        const reg = (n: Node) => {
            if (N._map[n.uuid] !== n) N.add(n.uuid, n);
            for (const c of n.components) if (C._map[c.uuid] !== c) C.add(c.uuid, c);
            for (const k of n.children) reg(k);
        };
        for (const t of this.tiles) if (t && t.isValid) reg(t);
    }

    /**
     * Slot nằm trong prefab instance: bản sao giữ liên kết prefab nên editor tính lại uuid theo prefab, trùng Slot thật
     * (chọn Slot ra bản sao, đổi tên / bật tắt bản sao bị ghi thành override của Slot). Gỡ liên kết prefab và cấp uuid
     * riêng cho cả cây trước khi gắn vào scene.
     */
    private static reId(n: Node) {
        // tiền tố 'pv' để dễ nhận ra uuid của node xem trước khi debug
        const id = () => 'pv' + Math.random().toString(36).slice(2) + Date.now().toString(36);
        (n as any)._prefab = null;
        (n as any)._id = id();
        for (const c of n.components) (c as any)._id = id();
        for (const k of n.children) Conveyor.reId(k);
    }

    /**
     * Dựng bản xem trước: với mỗi Slot, clone Slot (đã reId), gắn cạnh Slot thật, đặt ảnh ly của ly thứ (số trạm + i)
     * trong level và tint như lúc chạy. Slot thật bị tắt để giống scene lúc mới vào game.
     */
    private previewBuild() {
        this.previewClear();
        const g = this.pvGame;
        if (!this.editorPreview || !g) return;
        let lvl: { cups: { cup: number }[] } | null = null;
        try { lvl = g.makeLevel(); } catch (e) { console.warn('[Conveyor] preview: không dựng được level', e); }
        if (!lvl) return;
        const cfg = g.config;
        const skip = this.stationCount(g);
        // DontSave: không ghi vào file scene; EditorOnly: không vào bản build; HideInHierarchy + LockedInEditor:
        // không hiện trong Hierarchy, không click chọn được trong Scene view (tránh sửa nhầm node tạm)
        const flags = CCObject.Flags.DontSave | CCObject.Flags.EditorOnly | CCObject.Flags.HideInHierarchy | CCObject.Flags.LockedInEditor;
        const mark = (node: Node) => { node.hideFlags |= flags; for (const c of node.children) mark(c); };
        for (let i = 0; i < this.tiles.length; i++) {
            const t = this.tiles[i];
            if (!t || !t.parent) continue;
            // Slot gốc để tắt như scene trống: lúc chạy redraw() tự bật theo level
            t.active = false;
            const d = lvl.cups[skip + i];
            if (!d) continue;
            const c = instantiate(t);
            Conveyor.reId(c);
            c.name = `[preview] ${t.name}`;
            mark(c);
            c.setParent(t.parent);
            c.setSiblingIndex(t.getSiblingIndex() + 1);
            c.active = true;
            const sp = spriteAt(c, this.cupPath);
            const def = cfg && cfg.cup ? cfg.cup(d.cup) : null;
            if (sp) {
                setFrame(sp, def?.plain ?? null);
                if (def?.plainPivot) sp.node.getComponent(UITransform)!.setAnchorPoint(def.plainPivot.x, def.plainPivot.y);
                sp.node.active = true;
            }
            tintTree(c, i === 0 ? Color.WHITE : this.backTint);
            this.pvNodes.push(c);
        }
        // instantiate trong editor có thể đè uuid gốc trong bảng của editor: đăng ký lại Slot thật cho chắc
        this.restoreIds();
    }
}
