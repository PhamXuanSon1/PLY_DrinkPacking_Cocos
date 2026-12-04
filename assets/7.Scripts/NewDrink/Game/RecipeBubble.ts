import { _decorator, CCFloat, Color, Component, Node, Sprite, SpriteFrame, tween, UITransform, Vec3 } from 'cc';
import { backIn, backOut, kill } from './Tw';
import { fitCentered, makeSprite, newNode, U } from './Kit';
const { ccclass, property } = _decorator;

/** Một ô trong bong bóng: node ô, đế tròn (null nếu không có badgeFrame), icon topping. */
interface Slot { node: Node; badge: Sprite | null; icon: Sprite; }

/**
 * RecipeBubble (port): chạm ly trên băng chuyền -> bong bóng công thức cạnh ly, tự ẩn sau holdTime, chạm lại ly đó thì đóng.
 * Đặt node này trong không gian Board (cùng cha / cùng tỉ lệ với băng chuyền). Số liệu theo port, đơn vị px (1 unit = 100 px).
 * Node con (Bg/gfx sliced, Slots/Slot_i: Badge + Icon) tự tạo khi chạy.
 * Board gọi show(ly, icon các topping) khi chạm ly và hide() khi cần đóng (hideRecipe).
 */
@ccclass('RecipeBubble')
export class RecipeBubble extends Component {
    @property({ type: SpriteFrame, tooltip: 'Nền bong bóng (BadgetUnder, sliced)' }) bgFrame: SpriteFrame | null = null;
    @property({ type: SpriteFrame, tooltip: 'Đế tròn dưới mỗi icon (BadgetSlot)' }) badgeFrame: SpriteFrame | null = null;
    @property({ tooltip: 'Pixel ảnh nền trên 1 unit (port 215): nền vẽ với scale U / bgPpu' }) bgPpu = 215;
    @property({ tooltip: 'Số ô tối đa (số topping nhiều nhất một ly); chỉ đọc lúc tạo node con khi chạy' }) maxSlots = 4;
    @property({ type: CCFloat, tooltip: 'Cạnh đế tròn (px)' }) badgeSize = 0.38 * U;
    @property({ type: CCFloat, tooltip: 'Cạnh lớn nhất của icon (px), x nextScale' }) iconSize = 0.28 * U;
    @property({ type: CCFloat, tooltip: 'Hệ số phóng icon khi trong bong bóng (SetFocus), 1.15 = to hơn 15%' }) nextScale = 1.15;
    @property({ type: CCFloat, tooltip: 'Khoảng cách tâm 2 ô (px)' }) spacing = 0.42 * U;
    @property({ type: CCFloat, tooltip: 'Độ cao các ô so với tâm bong bóng (px); dương = nhích lên' }) slotY = 0.015 * U;
    @property({ type: CCFloat, tooltip: 'Lề trái / phải trong nền (px)' }) paddingX = 0.07 * U;
    @property({ type: CCFloat, tooltip: 'Chiều cao nền (px)' }) bgHeight = 0.5 * U;
    @property({ tooltip: 'Lệch so với gốc ly (px trong cha của bong bóng)' }) offset = new Vec3(0.8 * U, 0.5 * U, 0);
    @property({ tooltip: 'Thời gian bong bóng bật ra từ scale 0.2 (giây, OutBack)' }) showDuration = 0.25;
    @property({ tooltip: 'Thời gian bong bóng thu lại rồi ẩn (giây, InBack)' }) hideDuration = 0.125;
    @property({ tooltip: 'Bong bóng tự đóng sau bao lâu kể từ lúc mở (giây)' }) holdTime = 2.5;

    private slots: Slot[] = [];
    private bg: Sprite | null = null;
    /** ly đang hiện công thức (null = đang đóng / đang thu lại) */
    private target: Node | null = null;
    private baseScale = new Vec3(1, 1, 1);
    private tmp = new Vec3();

    /** Đang mở cho một ly nào đó? */
    get isOpen() { return this.node.active && this.target !== null; }

    /** Ghi scale gốc, tạo node con và ẩn bong bóng. */
    onLoad() {
        this.baseScale = this.node.scale.clone();
        this.build();
        if (!this.target) this.node.active = false;
    }

    /** Tạo một lần: xoá node con cũ (đặt trong editor), dựng Bg/gfx (sliced) và Slots/Slot_0..maxSlots-1 (Badge + Icon). */
    private build() {
        if (this.bg) return;
        this.node.removeAllChildren();
        const bgRoot = newNode(this.node, 'Bg');
        // nền vẽ ở scale k để viền 9-slice giữ đúng độ dày như game gốc (215 px ảnh = 1 unit)
        const k = U / this.bgPpu;
        this.bg = makeSprite(bgRoot, this.bgFrame, { name: 'gfx' });
        this.bg.type = Sprite.Type.SLICED;
        this.bg.node.setScale(k, k, 1);
        const root = newNode(this.node, 'Slots');
        for (let i = 0; i < this.maxSlots; i++) {
            const n = newNode(root, 'Slot_' + i);
            const badge = this.badgeFrame ? makeSprite(n, this.badgeFrame, { name: 'Badge' }) : null;
            const icon = makeSprite(n, null, { name: 'Icon' });
            this.slots.push({ node: n, badge, icon });
        }
    }

    /**
     * Mở bong bóng cạnh `cup` với các icon công thức; đang mở cho đúng ly này thì đóng.
     * Xếp n ô căn giữa, co nền theo n, đặt bong bóng lệch `offset` so với ly, pop ra và hẹn tự đóng sau holdTime.
     */
    show(cup: Node, icons: (SpriteFrame | null)[]) {
        this.build();
        if (this.isOpen && this.target === cup) { this.hide(); return; }
        this.target = cup;
        this.node.active = true;
        const n = Math.min(icons.length, this.slots.length);
        this.slots.forEach((s, i) => {
            s.node.active = i < n;
            if (i >= n) return;
            s.node.setPosition((i - (n - 1) / 2) * this.spacing, this.slotY, 0);
            const f = icons[i];
            s.icon.spriteFrame = f;
            s.icon.color = Color.WHITE;
            if (f) s.icon.node.getComponent(UITransform)!.setContentSize(f.originalSize.width, f.originalSize.height);
            fitCentered(s.icon, this.iconSize * this.nextScale);
            if (s.badge) fitCentered(s.badge, this.badgeSize);
        });
        // bề rộng nền ôm vừa n ô + lề; chia k vì nền đang vẽ ở scale k
        const w = (n - 1) * this.spacing + this.badgeSize + 2 * this.paddingX;
        const k = U / this.bgPpu;
        this.bg!.node.getComponent(UITransform)!.setContentSize(w / k, this.bgHeight / k);

        const parent = this.node.parent!;
        parent.inverseTransformPoint(this.tmp, cup.getWorldPosition());
        this.node.setPosition(this.tmp.x + this.offset.x, this.tmp.y + this.offset.y, 0);

        kill(this.node);
        this.unscheduleAllCallbacks();
        const b = this.baseScale;
        this.node.setScale(b.x * 0.2, b.y * 0.2, 1);
        tween(this.node).to(this.showDuration, { scale: b.clone() }, { easing: backOut() }).start();
        this.scheduleOnce(() => this.hide(), this.holdTime);
    }

    /** Thu bong bóng (InBack) rồi ẩn; nếu trong lúc thu lại được show cho ly khác thì giữ bật. */
    hide() {
        if (!this.node.active) return;
        this.target = null;
        this.unscheduleAllCallbacks();
        kill(this.node);
        const b = this.baseScale;
        tween(this.node).to(this.hideDuration, { scale: new Vec3(b.x * 0.2, b.y * 0.2, 1) }, { easing: backIn() })
            .call(() => { if (!this.target) this.node.active = false; }).start();
    }
}
