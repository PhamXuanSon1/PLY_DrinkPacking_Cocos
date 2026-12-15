import { _decorator, Component, Node, Sprite, Tween, UITransform, Vec3 } from 'cc';
import { DrinkDef } from './Data';
import { newNode, px2world, U } from './Kit';
const { ccclass, property } = _decorator;

/**
 * ServeQueue (port): quầy gỗ 4 ô, ly xong chưa có khách nhận thì đỗ ở ô trống trái nhất.
 * Vị trí trong scene: node quầy trong bàn chơi (Game tự tìm nếu Serve.queue trống). Chỉ giữ dữ liệu + vị trí ô;
 * Serve quyết định khi nào đỗ (reserve -> place) và khi nào lấy ra (take) để bay sang khách.
 * Mỗi ô: items (món đã giữ chỗ), arrived (ly đã đáp), visuals (node ly), values (xu).
 */
@ccclass('ServeQueue')
export class ServeQueue extends Component {
    @property({ type: [Sprite], tooltip: 'Sprite ServeSlot của từng ô (Slot_0..3) theo thứ tự trái → phải; số ô = sức chứa quầy' }) slots: Sprite[] = [];
    @property({ type: Node, tooltip: 'Node chứa ly đang đỗ (vẽ trên ô); trống = tự tạo node "Park" lúc chạy' }) parkRoot: Node | null = null;
    @property({ tooltip: 'Chiều cao ly khi đỗ trên quầy (px Board); ly được scale cho vừa' }) drinkHeightPx = 0.7 * U;

    private items: (DrinkDef | null)[] = [];
    private values: number[] = [];
    private arrived: boolean[] = [];
    private visuals: (Node | null)[] = [];

    get capacity() { return this.slots.length; }
    /** Chiều cao ly đỗ đổi sang world. */
    get drinkHeight() { return px2world(this.drinkHeightPx); }

    /** Tạo node Park nếu chưa kéo trong Inspector, đưa lên trên cùng để ly đỗ vẽ đè lên ô; xoá dữ liệu các ô. */
    onLoad() {
        this.parkRoot ??= newNode(this.node, 'Park');
        this.parkRoot.setSiblingIndex(this.node.children.length - 1);
        this.items = this.slots.map(() => null);
        this.values = this.slots.map(() => 0);
        this.arrived = this.slots.map(() => false);
        this.visuals = this.slots.map(() => null);
    }

    /** Ô trống trái nhất (-1 = quầy đầy). Ô đã giữ chỗ tính là không trống. */
    freeIndex() { return this.items.indexOf(null); }
    freeCount() { return this.items.filter(i => i === null).length; }
    /** Còn ô đã giữ chỗ mà ly chưa đáp. */
    get hasIncoming() { return this.items.some((it, i) => it !== null && !this.arrived[i]); }

    /** Giữ chỗ ô i cho ly đang bay tới (chưa đáp). */
    reserve(i: number, drink: DrinkDef, value: number) {
        this.items[i] = drink;
        this.values[i] = value;
        this.arrived[i] = false;
    }

    /** Ly đã đáp ô i: đánh dấu arrived và gắn node ly vào Park (giữ nguyên vị trí/scale world). */
    place(i: number, visual: Node) {
        this.arrived[i] = true;
        this.visuals[i] = visual;
        Tween.stopAllByTarget(visual);
        const wp = visual.getWorldPosition(), ws = visual.getWorldScale();
        visual.setParent(this.parkRoot ?? this.node);
        visual.setWorldPosition(wp);
        visual.setWorldScale(ws);
    }

    /** Món ở ô i nếu ly đã đáp xong (đang bay tới thì null). */
    getArrived(i: number) { return this.arrived[i] ? this.items[i] : null; }
    getValue(i: number) { return this.values[i]; }

    /** "Ghế" của ô: tâm X, đáy bounds sprite ô (world). */
    seat(i: number, out = new Vec3()): Vec3 {
        const sp = this.slots[i];
        const ui = sp.node.getComponent(UITransform)!;
        const ws = sp.node.worldScale, wp = sp.node.getWorldPosition();
        return out.set(wp.x + (0.5 - ui.anchorX) * ui.width * ws.x, wp.y - ui.anchorY * ui.height * ws.y, wp.z);
    }

    /** Lấy ly khỏi ô i (để bay sang khách): xoá dữ liệu ô và trả về node ly (null nếu chưa đáp). */
    take(i: number): Node | null {
        const v = this.visuals[i];
        this.items[i] = null;
        this.arrived[i] = false;
        this.visuals[i] = null;
        this.values[i] = 0;
        return v;
    }
}
