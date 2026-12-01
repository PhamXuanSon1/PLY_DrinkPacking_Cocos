import { _decorator, CCFloat, CCInteger, Component, Node, Sprite, SpriteFrame, UITransform } from 'cc';
const { ccclass, property, executeInEditMode } = _decorator;

/**
 * Bong bóng đơn hàng cạnh khách: 1 → 4 món xếp dọc, bong bóng tự co theo số món.
 * Chỉ lo hiển thị; logic gọi `setOrder` / `setCount`.
 *
 * Cấu trúc node:
 * OrderPanel (OrderPanelView)
 * ├── Bubble   (Sprite sliced, anchor trái-giữa)
 * └── Items
 *     ├── Item_0..3 (Sprite món, con Check ẩn)
 */
@ccclass('OrderPanelView')
@executeInEditMode
export class OrderPanelView extends Component {
    @property({ type: Node, tooltip: 'Bong bóng nền (Sprite sliced, anchor trái-giữa)' })
    bubble: Node | null = null;

    @property({ type: Node, tooltip: 'Node chứa Item_0..Item_3' })
    items: Node | null = null;

    @property({ type: CCFloat, tooltip: 'Cạnh ô của một món (px, theo hệ toạ độ panel; đo theo game gốc)' })
    cell = 64;

    @property({ type: CCFloat, tooltip: 'Khoảng cách giữa hai món (px)' })
    gap = 21;

    @property({ type: CCFloat, tooltip: 'Lề trong bong bóng (px)' })
    padding = 16;

    @property({ type: CCFloat, tooltip: 'Dấu tích "đã giao" lệch về góc dưới phải bao nhiêu, tính theo cạnh ô' })
    checkOffset = 0.3;

    @property
    private _count = 1;

    @property({ type: CCInteger, range: [1, 4, 1], slide: true, tooltip: 'Số món trong đơn (1 → 4)' })
    get count(): number {
        return this._count;
    }
    set count(v: number) {
        this._count = Math.max(1, Math.min(4, Math.round(v)));
        this.layout();
    }

    onLoad(): void {
        this.layout();
    }

    /** Đổi hình các món (theo thứ tự trên xuống) và co bong bóng theo số món. */
    setOrder(frames: SpriteFrame[]): void {
        const list = this.itemNodes();
        frames.forEach((f, i) => {
            const sp = list[i]?.getComponent(Sprite);
            if (sp) sp.spriteFrame = f;
        });
        this.count = frames.length;
    }

    /** Đánh dấu món thứ `index` đã giao. */
    setServed(index: number, served: boolean): void {
        const check = this.itemNodes()[index]?.getChildByName('Check');
        if (check) check.active = served;
    }

    layout(): void {
        if (!this.bubble || !this.items) return;
        const n = this._count;
        const w = this.cell + this.padding * 2;
        const h = n * this.cell + (n - 1) * this.gap + this.padding * 2;
        const bs = this.bubble.scale;
        this.bubble.getComponent(UITransform)?.setContentSize(w / Math.abs(bs.x || 1), h / Math.abs(bs.y || 1));

        // Bong bóng anchor trái-giữa: tâm nằm ở bubble.x + w/2.
        const cx = this.bubble.position.x + w / 2;
        const top = this.bubble.position.y + h / 2 - this.padding - this.cell / 2;
        this.itemNodes().forEach((item, i) => {
            item.active = i < n;
            if (i >= n) return;
            item.setPosition(cx, top - i * (this.cell + this.gap), 0);
            this.fit(item);
        });
    }

    private itemNodes(): Node[] {
        return this.items ? this.items.children.filter(c => c.name.startsWith('Item_')) : [];
    }

    /** Thu hình món vừa ô `cell`, căn giữa ô (anchor 0.5, 0.5 như item của FoodiePop). */
    private fit(item: Node): void {
        const sf = item.getComponent(Sprite)?.spriteFrame;
        const ut = item.getComponent(UITransform);
        if (!sf || !ut) return;
        const size = sf.originalSize;
        const s = this.cell / Math.max(size.width, size.height, 1);
        ut.setContentSize(size.width, size.height);
        ut.setAnchorPoint(0.5, 0.5);
        item.setScale(s, s, 1);
        // dấu tích "đã giao": giữ cỡ thật (checkSize của game gốc) ở góc dưới phải, không bị thu theo món
        const check = item.getChildByName('Check');
        if (check) {
            check.setScale(1 / s, 1 / s, 1);
            check.setPosition((this.cell * this.checkOffset) / s, (-this.cell * this.checkOffset) / s, 0);
        }
    }
}
