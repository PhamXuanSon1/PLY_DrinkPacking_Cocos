import { _decorator, Color, Component, instantiate, Node, Sprite, SpriteFrame, tween, UITransform, Vec3 } from 'cc';
import { DrinkDef } from './NDData';
import { kill, punchScale, quadOut, sineInOut, tw } from './NDTw';
import { lerpColor, opacityOf, setFrame, spriteAt, spriteCenterWorld, tintTree, U } from './NDKit';
const { ccclass, property } = _decorator;

interface Step { next: (DrinkDef | null)[]; onExit: ((world: Vec3) => void) | null; }

/** CupConveyor (port): băng chuyền dọc bên trái, hiện 4 ly trơn sắp tới (ô 0 trên cùng, gần trạm). */
@ccclass('NDConveyor')
export class NDConveyor extends Component {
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

    get isMoving() { return this.moving; }
    get remaining() { return this.queue.length + this.shown.filter(d => !!d).length; }

    onLoad() {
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
            ghost = instantiate(this.tiles[last]);
            ghost.active = true;
            this.node.addChild(ghost);
            ghost.setSiblingIndex(this.tiles[last].getSiblingIndex());
            const gc = spriteAt(ghost, this.cupPath);
            if (gc) { this.setCup(gc, nd.cup); gc.node.active = true; }
            tintTree(ghost, this.backTint);
            ghost.setPosition(this.tilePos[last].x, this.tilePos[last].y - stepY, 0);
            ghost.setScale(this.tileScale[last]);
            const op = opacityOf(ghost);
            op.opacity = 0;
            tween(ghost).to(d, { position: this.tilePos[last].clone() }, { easing: sineInOut }).start();
            tween(op).to(d * this.enterFade, { opacity: 255 }, { easing: quadOut }).start();
        }
        this.scheduleOnce(() => {
            if (ghost) ghost.destroy();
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
}
