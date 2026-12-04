import { _decorator, CCObject, Color, Component, director, instantiate, Node, Sprite, SpriteFrame, Tween, tween, UITransform, Vec3 } from 'cc';
import { EDITOR_NOT_IN_PREVIEW } from 'cc/env';
import { DrinkDef } from './Data';
import { kill, punchScale, quadOut, sineInOut, tw } from './Tw';
import { lerpColor, opacityOf, setFrame, spriteAt, spriteCenterWorld, tintTree, U } from './Kit';
const { ccclass, property, executeInEditMode } = _decorator;

interface Step { next: (DrinkDef | null)[]; onExit: ((world: Vec3) => void) | null; }

/**
 * CupConveyor (port): băng chuyền dọc bên trái, hiện 4 ly trơn sắp tới (ô 0 trên cùng, gần trạm).
 * Scene để Slot tắt, ly do init() đặt lúc chạy từ level; ghost ly mới vào cuối băng dựng một lần rồi dùng lại.
 * Trong editor (không phải lúc chạy) hiện bản xem trước 4 ly đầu theo level trên Game: bản sao Slot mang cờ
 * DontSave/EditorOnly, ẩn khỏi Hierarchy, không chọn được, nên không vào scene và không vào bản build.
 */
@ccclass('Conveyor')
@executeInEditMode
export class Conveyor extends Component {
    @property({ type: [Node], tooltip: 'Slot_0..3 (bệ ly di chuyển), ô 0 trên cùng' }) tiles: Node[] = [];
    @property({ tooltip: 'đường dẫn sprite ly trong bệ' }) cupPath = 'Tile/Cup';
    @property(Node) belt: Node | null = null;
    @property beltPeriod = 1.0115 * U;
    @property slideDuration = 0.4;
    @property exitDistance = 0.6;
    @property enterFade = 0.6;
    @property riseDuration = 1.2;
    @property backTint = new Color(153, 158, 179, 255);
    @property tapSquash = new Vec3(0.12, -0.12, 0);
    @property tapDuration = 0.3;
    @property cupTapSize = new Vec3(1.7727 * U, 1.5068 * U, 0);
    @property cupTapOffset = new Vec3(0, 0.7534 * U, 0);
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

    get isMoving() { return this.moving; }
    get remaining() { return this.queue.length + this.shown.filter(d => !!d).length; }

    onLoad() {
        if (EDITOR_NOT_IN_PREVIEW) return;
        this.cups = this.tiles.map(t => spriteAt(t, this.cupPath)!);
        this.tilePos = this.tiles.map(t => t.position.clone());
        this.tileScale = this.tiles.map(t => t.scale.clone());
        this.cupPos = this.cups.map(c => c.node.position.clone());
        this.cupScale = this.cups.map(c => c.node.scale.clone());
        this.beltBase = this.belt ? this.belt.position.y : 0;
        this.display = this.tiles.map(() => null);
    }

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

    getShown(i: number) { return this.display[i]; }
    getCup(i: number) { return this.cups[i]?.node ?? null; }

    /** Lấy ly đầu băng chuyền; animate = băng dịch một nấc rồi gọi onExit(tâm ly lúc rời băng, world). */
    tryTake(animate: boolean, onExit: ((world: Vec3) => void) | null): DrinkDef | null {
        const drink = this.shown[0];
        if (!drink) return null;
        for (let i = 0; i < this.shown.length - 1; i++) this.shown[i] = this.shown[i + 1];
        this.shown[this.shown.length - 1] = this.queue.shift() ?? null;
        if (!animate && !this.moving && this.steps.length === 0) {
            this.display = this.shown.slice();
            this.redraw();
            return drink;
        }
        this.steps.push({ next: this.shown.slice(), onExit });
        this.nextStep();
        return drink;
    }

    private nextStep() {
        if (this.moving || this.steps.length === 0) return;
        const step = this.steps.shift()!;
        this.moving = true;
        const d = this.slideDuration;
        const stepY = this.tilePos[0].y - this.tilePos[1].y;
        this.scrollBelt(stepY, d);
        const t0 = this.tiles[0];
        kill(t0);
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
        this.scheduleOnce(() => {
            if (ghost) ghost.active = false;
            this.display = step.next;
            this.redraw();
            this.moving = false;
            this.nextStep();
        }, Math.max(d, d * this.enterFade));
    }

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

    private setCup(sp: Sprite, cup: number) {
        setFrame(sp, this.plainOf(cup));
        const pv = this.pivotOf(cup);
        if (pv) sp.node.getComponent(UITransform)!.setAnchorPoint(pv[0], pv[1]);
    }

    /** LoadMore: bệ đang có ly trồi từ 4 nấc dưới lên (1.2 s InOutSine), belt cuộn cùng. */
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

    bounce(i: number) {
        if (this.moving) return;
        const c = this.cups[i].node;
        kill(c);
        const s = this.cupScale[i];
        c.setScale(s);
        punchScale(c, new Vec3(s.x * this.tapSquash.x, s.y * this.tapSquash.y, 0), this.tapDuration, s).start();
    }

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

    /** Dựng lại khi level / config / số trạm đổi (Map Composer áp dụng level mới, sửa levelData tay...). */
    previewRefresh(force: boolean) {
        if (!EDITOR_NOT_IN_PREVIEW) return;
        if (!this.pvGame || !this.pvGame.isValid) this.pvGame = this.findGame();
        const g = this.pvGame;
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

    private previewClear() {
        for (const n of this.pvNodes) if (n.isValid) { Conveyor.reId(n); n.removeFromParent(); n.destroy(); }
        this.pvNodes = [];
        this.restoreIds();
    }

    /** Trả uuid -> node gốc trong bảng node của editor (instantiate / xoá bản sao có thể đè hoặc gỡ khoá uuid gốc). */
    private restoreIds() {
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
        const id = () => 'pv' + Math.random().toString(36).slice(2) + Date.now().toString(36);
        (n as any)._prefab = null;
        (n as any)._id = id();
        for (const c of n.components) (c as any)._id = id();
        for (const k of n.children) Conveyor.reId(k);
    }

    private previewBuild() {
        this.previewClear();
        const g = this.pvGame;
        if (!this.editorPreview || !g) return;
        let lvl: { cups: { cup: number }[] } | null = null;
        try { lvl = g.makeLevel(); } catch (e) { console.warn('[Conveyor] preview: không dựng được level', e); }
        if (!lvl) return;
        const cfg = g.config;
        const skip = this.stationCount(g);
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
        this.restoreIds();
    }
}
