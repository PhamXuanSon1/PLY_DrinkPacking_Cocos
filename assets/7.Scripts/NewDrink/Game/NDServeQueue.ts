import { _decorator, Component, Node, Sprite, Tween, UITransform, Vec3 } from 'cc';
import { DrinkDef } from './NDData';
import { newNode, px2world, U } from './NDKit';
const { ccclass, property } = _decorator;

/** ServeQueue (port): quầy gỗ 4 ô, ly xong chưa có khách nhận thì đỗ ở ô trống trái nhất. */
@ccclass('NDServeQueue')
export class NDServeQueue extends Component {
    @property({ type: [Sprite], tooltip: 'sprite ServeSlot của từng ô (Slot_0..3)' }) slots: Sprite[] = [];
    @property({ type: Node, tooltip: 'node chứa ly đang đỗ (vẽ trên ô); trống = tự tạo "Park"' }) parkRoot: Node | null = null;
    @property({ tooltip: 'chiều cao ly đỗ (px Board)' }) drinkHeightPx = 0.7 * U;

    private items: (DrinkDef | null)[] = [];
    private values: number[] = [];
    private arrived: boolean[] = [];
    private visuals: (Node | null)[] = [];

    get capacity() { return this.slots.length; }
    get drinkHeight() { return px2world(this.drinkHeightPx); }

    onLoad() {
        if (!this.parkRoot) this.parkRoot = this.node.getChildByName('Park') ?? newNode(this.node, 'Park');
        this.parkRoot.setSiblingIndex(this.node.children.length - 1);
        this.items = this.slots.map(() => null);
        this.values = this.slots.map(() => 0);
        this.arrived = this.slots.map(() => false);
        this.visuals = this.slots.map(() => null);
    }

    freeIndex() { return this.items.indexOf(null); }
    freeCount() { return this.items.filter(i => i === null).length; }

    reserve(i: number, drink: DrinkDef, value: number) {
        this.items[i] = drink;
        this.values[i] = value;
        this.arrived[i] = false;
    }

    place(i: number, visual: Node) {
        this.arrived[i] = true;
        this.visuals[i] = visual;
        Tween.stopAllByTarget(visual);
        const wp = visual.getWorldPosition(), ws = visual.getWorldScale();
        visual.setParent(this.parkRoot ?? this.node);
        visual.setWorldPosition(wp);
        visual.setWorldScale(ws);
    }

    getArrived(i: number) { return this.arrived[i] ? this.items[i] : null; }
    getValue(i: number) { return this.values[i]; }

    /** "Ghế" của ô: tâm X, đáy bounds sprite ô (world). */
    seat(i: number, out = new Vec3()): Vec3 {
        const sp = this.slots[i];
        const ui = sp.node.getComponent(UITransform)!;
        const ws = sp.node.worldScale, wp = sp.node.getWorldPosition();
        return out.set(wp.x + (0.5 - ui.anchorX) * ui.width * ws.x, wp.y - ui.anchorY * ui.height * ws.y, wp.z);
    }

    take(i: number): Node | null {
        const v = this.visuals[i];
        this.items[i] = null;
        this.arrived[i] = false;
        this.visuals[i] = null;
        this.values[i] = 0;
        return v;
    }
}
