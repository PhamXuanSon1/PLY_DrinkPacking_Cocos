import { _decorator, Component, Node, Sprite, SpriteFrame, tween, Vec3 } from 'cc';
import { kill, punchScale, quadOut } from './NDTw';
import { makeSprite, setFrame, spriteCenterWorld, U } from './NDKit';
const { ccclass, property } = _decorator;

/** ToppingTray (port): khay chờ 6 ô, topping dư bay vào ô trống trái nhất, tự đổ vào ly cần nó (DrinkBoard.drainTray). */
@ccclass('NDTray')
export class NDTray extends Component {
    @property({ type: [Node], tooltip: 'Slot_0..5 (gốc icon, pivot đáy)' }) slots: Node[] = [];
    @property({ tooltip: 'cạnh lớn icon (px Board)' }) iconSize = 0.53323203 * U;
    @property landPunch = 0.25;
    @property landPunchDuration = 0.25;
    @property shiftDuration = 0.2;

    private items: (string | null)[] = [];
    private landed: boolean[] = [];
    private icons: Sprite[] = [];
    private frames: (SpriteFrame | null)[] = [];

    get capacity() { return this.slots.length; }

    onLoad() {
        // icon mẫu đặt sẵn trên ô (editor) bị tắt; icon chạy thật là node con "Icon"
        for (const s of this.slots) { const sp = s.getComponent(Sprite); if (sp) sp.enabled = false; }
        this.icons = this.slots.map(s => makeSprite(s, null, { name: 'Icon', pivot: [0.5, 0] }));
        this.init();
    }

    init() {
        this.items = this.slots.map(() => null);
        this.landed = this.slots.map(() => false);
        this.frames = this.slots.map(() => null);
        this.icons.forEach(ic => { kill(ic.node); ic.node.active = false; });
    }

    get freeCount() { return this.items.filter(i => i === null).length; }
    get hasIncoming() { return this.items.some((it, i) => it !== null && !this.landed[i]); }
    isLanded(i: number) { return this.items[i] !== null && this.landed[i]; }
    itemAt(i: number) { return this.items[i]; }

    reserve(topping: string): number {
        const i = this.items.indexOf(null);
        if (i < 0) return -1;
        this.items[i] = topping;
        this.landed[i] = false;
        return i;
    }

    position(i: number, out = new Vec3()): Vec3 { return this.slots[i].getWorldPosition(out); }
    iconCenter(i: number, out = new Vec3()): Vec3 { return spriteCenterWorld(this.icons[i], out); }
    iconWorldScale(i: number) { return Math.abs(this.icons[i].node.worldScale.x); }

    land(i: number, frame: SpriteFrame | null) {
        if (i < 0 || i >= this.capacity || this.items[i] === null) return;
        this.landed[i] = true;
        this.show(i, frame);
        const ic = this.icons[i].node;
        const s = ic.scale.clone();
        kill(ic);
        punchScale(ic, new Vec3(s.x * this.landPunch, s.y * this.landPunch, 0), this.landPunchDuration, s).start();
    }

    private show(i: number, frame: SpriteFrame | null) {
        this.frames[i] = frame;
        const sp = this.icons[i];
        setFrame(sp, frame);
        sp.node.active = !!frame;
        if (!frame) return;
        // cạnh lớn icon = iconSize px Board, bất kể scale của ô
        const board = this.node.parent ?? this.node;
        const rel = Math.abs(this.slots[i].worldScale.x / board.worldScale.x);
        const k = this.iconSize / (Math.max(frame.originalSize.width, frame.originalSize.height) * rel);
        sp.node.setScale(k, k, 1);
        sp.node.setPosition(0, 0, 0);
    }

    takeAt(i: number) {
        this.items[i] = null;
        this.landed[i] = false;
        this.frames[i] = null;
        kill(this.icons[i].node);
        this.icons[i].node.active = false;
    }

    /** Dồn trái (chỉ khi không còn topping đang bay tới khay). */
    compact() {
        if (this.hasIncoming) return;
        let w = 0;
        for (let i = 0; i < this.capacity; i++) {
            if (this.items[i] === null) continue;
            if (i !== w) {
                const item = this.items[i], frame = this.frames[i];
                const from = this.slots[i].getWorldPosition();
                this.takeAt(i);
                this.items[w] = item;
                this.landed[w] = true;
                this.show(w, frame);
                const ic = this.icons[w].node;
                ic.setPosition(this.slots[w].inverseTransformPoint(new Vec3(), from));
                tween(ic).to(this.shiftDuration, { position: Vec3.ZERO }, { easing: quadOut }).start();
            }
            w++;
        }
    }
}
