import { _decorator, CCObject, Color, Component, director, instantiate, Label, Mask, Node, Prefab, Sprite, SpriteFrame, Tween, tween, UIOpacity, UITransform, Vec3 } from 'cc';
import { EDITOR_NOT_IN_PREVIEW, PREVIEW } from 'cc/env';
import { Tile } from './Data';
import { backOut, kill, punchPosition, quadIn, quadOut, sineInOut, sineOut, tw } from './Tw';
import { child, lerpColor, opacityOf, setFrame, spriteAt, spriteCenterWorld, tintSprite, U } from './Kit';
const { ccclass, property, executeInEditMode } = _decorator;

const TAG_MOVE = 7301, TAG_TINT = 7302, TAG_PRESS = 7311;

/** Một khối trên lane: 1 ô đơn hoặc 1 pack (2–3 ô liền nhau cùng pack id, lấy trong 1 lần chạm). */
export class Unit {
    constructor(public tiles: Tile[]) { }
    get isPack() { return this.tiles.length > 1; }
}

/** Số liệu ToppingCell gốc. */
const CELL = {
    pressScale: 0.9, pressInDuration: 0.06, pressOutDuration: 0.18, pressOvershoot: 2,
    failShakeAngle: 10, failShakeDuration: 0.32, launchHop: 0.15 * U, launchHopDuration: 0.22,
};

/**
 * View một khối (instance prefab ToppingCell / ToppingPack2 / ToppingPack3 của ItemSetup), nối theo tên node.
 * Ô đơn: Glow, Visual, Inner, Topping, Front, Count/Text. Pack: Body/{Glow, Tray, Slot_i/Topping, Front}.
 */
export class Block {
    node: Node;
    glow: Node | null;
    icons: Sprite[] = [];
    sprites: Sprite[] = [];
    badge: Node | null;
    label: Label | null;
    tray: Sprite | null;
    targetY = 0;
    moving = false;
    isFront = false;
    top = 50;
    bottom = -50;
    private iconFit: { w: number; h: number; s: number }[] = [];
    private opacity: UIOpacity;
    private tmp = new Vec3();

    constructor(node: Node, public size: number) {
        this.node = node;
        const body = node.getChildByName('Body') ?? node;
        this.glow = body.getChildByName('Glow');
        this.tray = spriteAt(body, 'Tray') ?? spriteAt(body, 'Visual');
        if (size > 1) {
            for (const s of body.children) if (s.name.startsWith('Slot_')) { const sp = spriteAt(s, 'Topping'); if (sp) this.icons.push(sp); }
        } else {
            const sp = spriteAt(body, 'Topping');
            if (sp) this.icons.push(sp);
        }
        this.badge = child(node, 'Count');
        this.label = child(node, 'Count/Text')?.getComponent(Label) ?? null;
        // ô vừa với icon gốc trong prefab (box 110×104 px của lane): giữ cạnh hiển thị như prefab dựng sẵn
        this.iconFit = this.icons.map(ic => {
            const ui = ic.node.getComponent(UITransform)!;
            return { w: ui.width, h: ui.height, s: ic.node.scale.x };
        });
        this.sprites = node.getComponentsInChildren(Sprite).filter(sp => !this.badge || !sp.node.isChildOf(this.badge) || sp.node === this.badge);
        if (this.tray) {
            const ui = this.tray.node.getComponent(UITransform)!;
            const h = ui.height * Math.abs(this.tray.node.scale.y);
            const cy = (this.tray.node.parent === node ? 0 : body.position.y) + this.tray.node.position.y + (0.5 - ui.anchorY) * h;
            this.top = cy + h / 2;
            this.bottom = cy - h / 2;
        }
        this.opacity = opacityOf(node);
    }

    reset() {
        kill(this.node);
        this.moving = false;
        this.targetY = 0;
        for (const ic of this.icons) kill(ic.node);
        this.node.setScale(1, 1, 1);
        this.node.angle = 0;
        this.setAlpha(1);
        this.node.active = true;
    }

    /** Icon thu vừa ô như prefab (cạnh lớn bằng cạnh lớn của icon mẫu). */
    setIcons(frames: (SpriteFrame | null)[]) {
        this.icons.forEach((ic, i) => {
            const f = frames[i] ?? null;
            setFrame(ic, f);
            if (!f) return;
            const ref = this.iconFit[i];
            const ui = ic.node.getComponent(UITransform)!;
            const k = (Math.max(ref.w, ref.h) * ref.s) / Math.max(ui.width, ui.height);
            ic.node.setScale(k, k, 1);
        });
    }

    setCount(n: number, show: boolean) {
        if (this.badge) this.badge.active = show;
        if (show && this.label) this.label.string = String(n);
    }

    /** ToppingBlock.SetLook: ô trước có viền trắng (Glow). */
    setLook(front: boolean) {
        this.isFront = front;
        if (this.glow) this.glow.active = front;
    }

    setTint(c: Color) { for (const sp of this.sprites) tintSprite(sp, c); }
    setAlpha(a: number) { this.opacity.opacity = Math.round(255 * a); }

    contains(world: Vec3): boolean {
        if (!this.node.activeInHierarchy) return false;
        this.node.inverseTransformPoint(this.tmp, world);
        const hw = 58;
        return Math.abs(this.tmp.x) <= hw && this.tmp.y <= this.top && this.tmp.y >= this.bottom;
    }

    iconCenter(k: number, out = new Vec3()): Vec3 {
        const ic = this.icons[k] ?? this.icons[0];
        return ic ? spriteCenterWorld(ic, out) : this.node.getWorldPosition(out);
    }
    iconWorldScale(k: number) { const ic = this.icons[k] ?? this.icons[0]; return ic ? Math.abs(ic.node.worldScale.x) : 1; }

    press() {
        Tween.stopAllByTag(TAG_PRESS, this.node);
        this.node.angle = 0;
        this.node.setScale(1, 1, 1);
        const s = CELL.pressScale;
        tween(this.node).to(CELL.pressInDuration, { scale: new Vec3(s, s, 1) }, { easing: quadOut }).tag(TAG_PRESS).start();
    }

    release() {
        Tween.stopAllByTag(TAG_PRESS, this.node);
        this.node.angle = 0;
        tween(this.node).to(CELL.pressOutDuration, { scale: new Vec3(1, 1, 1) }, { easing: backOut(CELL.pressOvershoot) }).tag(TAG_PRESS).start();
    }

    fail() {
        Tween.stopAllByTag(TAG_PRESS, this.node);
        this.node.angle = 0;
        this.node.setScale(1, 1, 1);
        const s = CELL.pressScale;
        tween(this.node)
            .to(CELL.pressInDuration, { scale: new Vec3(s, s, 1) }, { easing: quadOut })
            .to(CELL.pressOutDuration, { scale: new Vec3(1, 1, 1) }, { easing: backOut(CELL.pressOvershoot) })
            .tag(TAG_PRESS).start();
        const step = CELL.failShakeDuration / 5, a = CELL.failShakeAngle;
        tween(this.node)
            .to(step, { angle: a }, { easing: sineInOut })
            .to(step, { angle: -a * 0.75 }, { easing: sineInOut })
            .to(step, { angle: a * 0.5 }, { easing: sineInOut })
            .to(step, { angle: -a * 0.25 }, { easing: sineInOut })
            .to(step, { angle: 0 }, { easing: sineOut })
            .tag(TAG_PRESS).start();
    }

    /** Lấy một phần: icon nảy lên launchHop (world gốc ×U) rồi về. */
    launch() {
        const ic = this.icons[0]?.node;
        if (!ic) return;
        kill(ic);
        const home = new Vec3(ic.position.x, ic.position.y, 0);
        // launchHop tính theo px Board; icon nằm trong lane (scale 0.7184) nên đổi sang px lane
        const hop = CELL.launchHop / Math.max(1e-4, this.node.parent ? Math.abs(this.node.parent.scale.y) : 1);
        punchPosition(ic, new Vec3(0, hop, 0), CELL.launchHopDuration, home).start();
    }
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
 */
@ccclass('Lanes')
@executeInEditMode
export class Lanes extends Component {
    @property({ type: [Node], tooltip: 'Lane_0..3 (gốc khối)' }) laneRoots: Node[] = [];
    @property({ type: [Node], tooltip: 'belt_0..3 (hoạ tiết băng chuyền cuộn theo)' }) belts: Node[] = [];
    @property(Prefab) cellPrefab: Prefab | null = null;
    @property(Prefab) pack2Prefab: Prefab | null = null;
    @property(Prefab) pack3Prefab: Prefab | null = null;
    @property spaceY = 0.2388 * U;
    @property({ tooltip: 'độ sâu hiện khối khi lane không nằm trong Mask (px lane)' }) viewDepth = 4.208196 * U;
    @property backTint = new Color(99, 100, 103, 255);
    @property scrollDuration = 0.4;
    @property enterFade = 0.6;
    @property riseDuration = 0.7;
    @property takeScale = 1.25;
    @property takeDuration = 0.3;
    @property takeLift = 0.15 * U;
    @property({ tooltip: 'chu kỳ hoạ tiết belt (px ToppingLanes)' }) beltPeriod = 0.444 * U;
    @property({ tooltip: 'scale lane so với ToppingLanes' }) laneScale = 0.7184;
    @property({ tooltip: 'Chỉ trong editor: hiện N khối đầu mỗi lane theo level trên Game (0 = tắt). Không lưu vào scene, không ảnh hưởng game' })
    editorPreview = 5;

    private lanes: Unit[][] = [];
    private shown: Block[][] = [];
    private pools = new Map<number, Block[]>();
    private concealed = false;
    private iconOf: (id: string) => SpriteFrame | null = () => null;
    private beltOffset: number[] = [];
    private beltCur: number[] = [];
    private beltBase: number[] = [];

    get columns() { return this.laneRoots.length; }

    onLoad() {
        if (EDITOR_NOT_IN_PREVIEW) return;
        this.beltBase = this.belts.map(b => b.position.y);
        this.beltOffset = this.belts.map(() => 0);
        this.beltCur = this.belts.map(() => 0);
        // scene cũ còn khối do Map Composer bake sẵn: bỏ, khối giờ tạo lúc chạy
        for (const r of this.laneRoots) for (const c of r.children.slice()) c.destroy();
    }

    /** Gom các ô liền nhau cùng pack id (>0) thành 1 khối (tối đa 3 ô / pack). */
    static units(tiles: Tile[]): Unit[] {
        const out: Unit[] = [];
        for (let i = 0; i < tiles.length;) {
            const t = tiles[i];
            let n = 1;
            if (t.pack > 0) while (i + n < tiles.length && tiles[i + n].pack === t.pack && n < 3) n++;
            out.push(new Unit(tiles.slice(i, i + n).map(x => new Tile(x.topping, x.count, x.pack))));
            i += n;
        }
        return out;
    }

    /** Chia grid level vào `cols` lane; level có nhiều cột hơn số lane thì dồn khối thừa vào lane ngắn nhất. */
    static layout(grid: Tile[][], cols: number): Unit[][] {
        const lanes: Unit[][] = [];
        for (let i = 0; i < cols; i++) lanes.push(Lanes.units(grid[i] ?? []));
        for (let c = cols; c < grid.length; c++) for (const u of Lanes.units(grid[c])) {
            let best = 0;
            for (let l = 1; l < lanes.length; l++) if (lanes[l].length < lanes[best].length) best = l;
            lanes[best].push(u);
        }
        return lanes;
    }

    init(grid: Tile[][], iconOf: (id: string) => SpriteFrame | null) {
        this.iconOf = iconOf;
        for (const lane of this.shown) for (const c of lane) this.despawn(c);
        this.shown = this.laneRoots.map(() => []);
        this.lanes = Lanes.layout(grid, this.columns);
        this.concealed = false;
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
                const rest = units.slice(t);
                const n = this.rowY(rest, [], depth).length;
                const cnt = new Map<number, number>();
                for (let r = 0; r < n; r++) { const k = Lanes.key(rest[r].tiles.length); cnt.set(k, (cnt.get(k) ?? 0) + 1); }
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

    /** Khóa pool theo prefab thực dùng (khối > 3 ô dùng ToppingPack3). */
    private static key(size: number) { return Math.min(3, Math.max(1, size)); }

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
                if (c.badge) c.badge.active = false;
                const y = c.targetY;
                this.place(c, y - dist);
                this.moveTo(c, y, this.riseDuration);
            }
        }
        this.scheduleOnce(() => { for (let l = 0; l < this.columns; l++) this.sync(l, false); }, this.riseDuration);
        return this.riseDuration;
    }

    front(lane: number): Unit | null { return this.lanes[lane]?.[0] ?? null; }
    frontCell(lane: number): Block | null { return this.shown[lane]?.[0] ?? null; }
    hasTiles() { return this.lanes.some(l => l.length > 0); }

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

    iconCenterWorld(lane: number, k = 0, out = new Vec3()): Vec3 {
        const c = this.frontCell(lane);
        return c ? c.iconCenter(k, out) : this.laneRoots[lane].getWorldPosition(out);
    }
    iconWorldScale(lane: number, k = 0): number { const c = this.frontCell(lane); return c ? c.iconWorldScale(k) : 1; }

    /** Lấy hết khối front: ghost khay, lane cuộn lên. */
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

    private prefabFor(size: number): Prefab | null {
        return size >= 3 ? (this.pack3Prefab ?? this.pack2Prefab) : size === 2 ? (this.pack2Prefab ?? this.cellPrefab) : this.cellPrefab;
    }

    /** Độ sâu thấy được của lane (px lane, dương): đáy Mask bọc lane quy về toạ độ lane; không có Mask thì viewDepth. */
    visibleDepth(lane = 0): number {
        const root = this.laneRoots[lane];
        let m = root?.parent ?? null;
        while (m && !m.getComponent(Mask)) m = m.parent;
        const ui = m?.getComponent(UITransform);
        if (!root || !ui) return this.viewDepth;
        const w = ui.convertToWorldSpaceAR(new Vec3(0, -ui.height * ui.anchorY, 0));
        const p = root.inverseTransformPoint(new Vec3(), w);
        return Math.max(0, -p.y);
    }

    /** Vị trí gốc từng khối của lane theo kích thước khối. */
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

    private ext = new Map<number, { top: number; bottom: number }>();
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

    /** Sync gốc: snap hoặc scroll (sau khi lấy hết khối). */
    private sync(lane: number, scroll: boolean) {
        const data = this.lanes[lane];
        const views = this.shown[lane];
        // khối đã hiện mà khác kích thước dữ liệu (không xảy ra khi chỉ shift) thì làm lại
        for (let r = 0; r < views.length; r++) if (!data[r] || views[r].size !== data[r].tiles.length) { while (views.length > r) this.despawn(views.pop()!); break; }
        const ys = this.rowY(data, views, this.visibleDepth(lane));
        const n = Math.min(data.length, ys.length);
        while (views.length > n) this.despawn(views.pop()!);
        const had = views.length;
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

    private place(c: Block, y: number) {
        Tween.stopAllByTag(TAG_MOVE, c.node);
        c.moving = false;
        c.node.setPosition(0, y, 0);
    }

    private moveTo(c: Block, y: number, dur: number) {
        Tween.stopAllByTag(TAG_MOVE, c.node);
        c.moving = true;
        tween(c.node).to(dur, { position: new Vec3(0, y, 0) }, { easing: sineInOut }).call(() => { c.moving = false; }).tag(TAG_MOVE).start();
    }

    /** ScrollBelt gốc: đích cộng dồn theo bội chu kỳ, tween từ offset hiện tại. */
    private scrollBelt(lane: number, dist: number, dur: number) {
        const b = this.belts[lane];
        if (!b) return;
        const p = this.beltPeriod;
        this.beltOffset[lane] += Math.max(1, Math.round(dist / p)) * p;
        const from = this.beltCur[lane] ?? 0, to = this.beltOffset[lane];
        kill(b);
        tw(b, dur, e => {
            const v = from + (to - from) * e;
            this.beltCur[lane] = v;
            b.setPosition(b.position.x, this.beltBase[lane] + (v % p), 0);
        }, sineInOut).start();
    }

    private poolOf(size: number): Block[] {
        const k = Lanes.key(size);
        let pool = this.pools.get(k);
        if (!pool) { pool = []; this.pools.set(k, pool); }
        return pool;
    }

    /** Số lần phải instantiate sau init (đáng ra = 0); preview in cảnh báo để biết prewarm tính thiếu. */
    static lateMade = 0;
    private warmed = false;

    private noteMade(what: string) {
        if (!this.warmed) return;
        Lanes.lateMade++;
        if (PREVIEW) console.warn(`[Lanes] instantiate ${what} khi đang chơi: prewarm tính thiếu`);
    }

    private create(size: number): Block {
        const prefab = this.prefabFor(size);
        const node = prefab ? instantiate(prefab) : new Node('Block');
        node.active = false;
        return new Block(node, Lanes.key(size));
    }

    private make(size: number): Block {
        const pool = this.poolOf(size);
        if (pool.length) return pool.pop()!;
        this.noteMade('khối ' + size + ' ô');
        return this.create(size);
    }

    private release(b: Block) {
        kill(b.node);
        b.node.removeFromParent();
        b.node.active = false;
        this.poolOf(b.size).push(b);
    }

    private spawn(lane: number, size: number): Block {
        const b = this.make(size);
        b.node.setParent(this.laneRoots[lane]);
        b.reset();
        return b;
    }

    private despawn(c: Block) { this.release(c); }

    // ---------- ghost: bản sao khay (không icon) bay lên, mờ dần khi lấy hết ô ----------

    private ghosts = new Map<number, Node[]>();

    private ghostPool(size: number): Node[] {
        const k = Lanes.key(size);
        let pool = this.ghosts.get(k);
        if (!pool) { pool = []; this.ghosts.set(k, pool); }
        return pool;
    }

    /** Khay rỗng dựng một lần từ prefab: tắt icon, viền và số. */
    private createGhost(size: number): Node {
        const prefab = this.prefabFor(size);
        const g = prefab ? instantiate(prefab) : new Node('Ghost');
        g.name = 'Ghost';
        for (const sp of g.getComponentsInChildren(Sprite)) if (sp.node.name === 'Topping' || sp.node.name === 'Glow') sp.node.active = false;
        const cnt = g.getChildByName('Count');
        if (cnt) cnt.active = false;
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

    private pvNodes: Node[] = [];
    private pvGame: any = null;
    private pvSeen: unknown[] = [];
    private pvTimer: any = null;

    // editor không tick update khi Scene view đứng yên: dò thay đổi bằng timer (chỉ so tham chiếu, rẻ)
    onEnable() {
        if (!EDITOR_NOT_IN_PREVIEW) return;
        this.previewRefresh(true);
        this.pvTimer = setInterval(() => { if (this.isValid) this.previewRefresh(false); }, 500);
    }
    onDisable() { if (EDITOR_NOT_IN_PREVIEW) this.previewStop(); }
    onDestroy() { if (EDITOR_NOT_IN_PREVIEW) this.previewStop(); }

    private previewStop() {
        if (this.pvTimer) clearInterval(this.pvTimer);
        this.pvTimer = null;
        this.previewClear();
    }

    /** Dựng lại khi level / config / số khối đổi (Map Composer áp dụng level mới, sửa levelData tay...). */
    previewRefresh(force: boolean) {
        if (!EDITOR_NOT_IN_PREVIEW) return;
        if (!this.pvGame || !this.pvGame.isValid) this.pvGame = this.findGame();
        const g = this.pvGame;
        const seen = [this.editorPreview, g, g?.levelData, g?.level, g?.drinks, g?.config, g?.config?.toppings,
            this.cellPrefab, this.pack2Prefab, this.pack3Prefab, this.laneRoots.length];
        if (!force && seen.length === this.pvSeen.length && seen.every((v, i) => v === this.pvSeen[i])) return;
        this.pvSeen = seen;
        this.previewBuild();
    }

    /** Game có levelData + makeLevel() (tìm theo hình dạng để không import vòng Game -> Board -> Lanes). */
    private findGame(): any {
        const scene = director.getScene();
        if (!scene) return null;
        return scene.getComponentsInChildren(Component).find(c => typeof (c as any).makeLevel === 'function' && 'levelData' in c) ?? null;
    }

    private previewClear() {
        for (const n of this.pvNodes) if (n.isValid) { n.removeFromParent(); n.destroy(); }
        this.pvNodes = [];
    }

    private previewBuild() {
        this.previewClear();
        const n = Math.max(0, Math.floor(this.editorPreview));
        const g = this.pvGame;
        if (!n || !g) return;
        let lvl: { grid: Tile[][] } | null = null;
        try { lvl = g.makeLevel(); } catch (e) { console.warn('[Lanes] preview: không dựng được level', e); }
        if (!lvl) return;
        const cfg = g.config;
        const icon = (id: string): SpriteFrame | null => (cfg && cfg.icon ? cfg.icon(id) : null);
        const flags = CCObject.Flags.DontSave | CCObject.Flags.EditorOnly | CCObject.Flags.HideInHierarchy | CCObject.Flags.LockedInEditor;
        const mark = (node: Node) => { node.hideFlags |= flags; for (const c of node.children) mark(c); };
        const lanes = Lanes.layout(lvl.grid, this.columns);
        for (let l = 0; l < this.columns; l++) {
            const root = this.laneRoots[l];
            if (!root) continue;
            const units = lanes[l].slice(0, n);
            const views = units.map(u => this.create(u.tiles.length));
            const ys = this.rowY(units, views, Infinity);
            for (let r = 0; r < views.length; r++) {
                const b = views[r], u = units[r];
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
