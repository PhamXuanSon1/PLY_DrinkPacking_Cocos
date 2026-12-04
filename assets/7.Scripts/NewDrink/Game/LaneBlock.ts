import { _decorator, Color, Component, Label, Node, Sprite, SpriteFrame, Tween, tween, UIOpacity, UITransform, Vec3 } from 'cc';
import { backOut, kill, punchPosition, quadOut, sineInOut, sineOut } from './Tw';
import { opacityOf, setFrame, spriteCenterWorld, tintSprite, U } from './Kit';
const { ccclass, property } = _decorator;

// tag tween nhấn / chạm sai của khối (riêng với tag di chuyển / tint của Lanes)
const TAG_PRESS = 7311;

/** Số liệu ToppingCell gốc: scale / thời gian (giây) hiệu ứng nhấn, góc lắc (độ) khi chạm sai, độ nảy icon (px Board). */
const CELL = {
    pressScale: 0.9, pressInDuration: 0.06, pressOutDuration: 0.18, pressOvershoot: 2,
    failShakeAngle: 10, failShakeDuration: 0.32, launchHop: 0.15 * U, launchHopDuration: 0.22,
};

/**
 * View một khối trên lane, gắn sẵn trên gốc prefab ToppingCell / ToppingPack2 / ToppingPack3 (ItemSetup).
 * Các node con (viền, khay, icon, badge số) được kéo vào Inspector, không tìm theo tên.
 * Lanes instantiate prefab, lấy LaneBlock trên gốc rồi gọi setup(size); khối nằm trong pool, dùng lại suốt ván.
 */
@ccclass('LaneBlock')
export class LaneBlock extends Component {
    @property({ type: Node, tooltip: 'Node chứa phần thân khối (pack: Body; ô đơn: chính gốc khối). Dùng để quy đổi toạ độ khay khi đo đỉnh/đáy' })
    body: Node | null = null;
    @property({ type: Node, tooltip: 'Viền trắng (Glow): chỉ bật cho khối đứng trước' })
    glow: Node | null = null;
    @property({ type: Sprite, tooltip: 'Sprite khay / nền (Tray hoặc Visual): dùng đo đỉnh-đáy khối và vùng chạm' })
    tray: Sprite | null = null;
    @property({ type: [Sprite], tooltip: 'Sprite icon topping theo thứ tự ô (ô đơn: 1 icon; pack: mỗi Slot_i một icon)' })
    icons: Sprite[] = [];
    @property({ type: Node, tooltip: 'Badge số phần còn lại (Count): chỉ hiện ở ô đơn đứng trước khi còn > 1 phần' })
    badge: Node | null = null;
    @property({ type: Label, tooltip: 'Label ghi số phần trên badge (Count/Text)' })
    label: Label | null = null;

    /** mọi sprite cần tint (trừ sprite con của badge số, giữ lại chính badge); gom trong setup() */
    sprites: Sprite[] = [];
    /** số ô của khối (1, 2 hoặc 3), Lanes gán qua setup() */
    size = 1;
    /** vị trí y đích trong lane (px lane) */
    targetY = 0;
    /** đang tween di chuyển (TAG_MOVE) */
    moving = false;
    isFront = false;
    /** mép trên / dưới khối so với gốc node (px lane), đo từ khay trong constructor */
    top = 50;
    bottom = -50;
    /** kích thước + scale gốc của từng icon trong prefab, để icon mới thu vừa đúng ô */
    private iconFit: { w: number; h: number; s: number }[] = [];
    private opacity: UIOpacity | null = null;
    private tmp = new Vec3();

    /** Lanes gọi ngay sau instantiate: ghi số ô, gom sprite cần tint và đo đỉnh/đáy khối từ khay. */
    setup(size: number) {
        this.size = size;
        const node = this.node;
        const body = this.body ?? node;
        // ô vừa với icon gốc trong prefab (box 110×104 px của lane): giữ cạnh hiển thị như prefab dựng sẵn
        this.iconFit = this.icons.map(ic => {
            const ui = ic.node.getComponent(UITransform)!;
            return { w: ui.width, h: ui.height, s: ic.node.scale.x };
        });
        this.sprites = node.getComponentsInChildren(Sprite).filter(sp => !this.badge || !sp.node.isChildOf(this.badge) || sp.node === this.badge);
        if (this.tray) {
            // tâm khay quy về toạ độ node khối (cộng thêm y của Body nếu khay nằm trong Body), rồi lấy ± nửa chiều cao
            const ui = this.tray.node.getComponent(UITransform)!;
            const h = ui.height * Math.abs(this.tray.node.scale.y);
            const cy = (this.tray.node.parent === node ? 0 : body.position.y) + this.tray.node.position.y + (0.5 - ui.anchorY) * h;
            this.top = cy + h / 2;
            this.bottom = cy - h / 2;
        }
        this.opacity = opacityOf(node);
    }

    /** Đưa khối lấy từ pool về trạng thái sạch: dừng tween, scale 1, góc 0, hiện rõ, bật node. */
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

    /** Bật/tắt badge số phần và ghi số n lên badge khi hiện. */
    setCount(n: number, show: boolean) {
        if (this.badge) this.badge.active = show;
        if (show && this.label) this.label.string = String(n);
    }

    /** ToppingBlock.SetLook: ô trước có viền trắng (Glow). */
    setLook(front: boolean) {
        this.isFront = front;
        if (this.glow) this.glow.active = front;
    }

    /** Tint mọi sprite của khối (màu gốc × c). */
    setTint(c: Color) { for (const sp of this.sprites) tintSprite(sp, c); }
    /** Độ trong suốt cả khối, a = 0..1. */
    setAlpha(a: number) { (this.opacity ??= opacityOf(this.node)).opacity = Math.round(255 * a); }

    /** Điểm world có nằm trong vùng chạm của khối không (rộng cố định, cao từ bottom tới top). */
    contains(world: Vec3): boolean {
        if (!this.node.activeInHierarchy) return false;
        this.node.inverseTransformPoint(this.tmp, world);
        // nửa bề rộng vùng chạm (px lane), cố định cho mọi loại khối
        const hw = 58;
        return Math.abs(this.tmp.x) <= hw && this.tmp.y <= this.top && this.tmp.y >= this.bottom;
    }

    /** Tâm (world) của icon thứ k (thiếu thì icon 0, không có icon thì gốc khối): điểm xuất phát topping bay. */
    iconCenter(k: number, out = new Vec3()): Vec3 {
        const ic = this.icons[k] ?? this.icons[0];
        return ic ? spriteCenterWorld(ic, out) : this.node.getWorldPosition(out);
    }
    /** Scale world của icon thứ k, để topping bay bắt đầu đúng cỡ icon trên lane. */
    iconWorldScale(k: number) { const ic = this.icons[k] ?? this.icons[0]; return ic ? Math.abs(ic.node.worldScale.x) : 1; }

    /** Nhấn giữ: thu nhỏ về pressScale. */
    press() {
        Tween.stopAllByTag(TAG_PRESS, this.node);
        this.node.angle = 0;
        this.node.setScale(1, 1, 1);
        const s = CELL.pressScale;
        tween(this.node).to(CELL.pressInDuration, { scale: new Vec3(s, s, 1) }, { easing: quadOut }).tag(TAG_PRESS).start();
    }

    /** Thả tay: nảy về scale 1 (OutBack). */
    release() {
        Tween.stopAllByTag(TAG_PRESS, this.node);
        this.node.angle = 0;
        tween(this.node).to(CELL.pressOutDuration, { scale: new Vec3(1, 1, 1) }, { easing: backOut(CELL.pressOvershoot) }).tag(TAG_PRESS).start();
    }

    /** Chạm không lấy được (không trạm / khay nào nhận): nhún một nhịp và lắc góc tắt dần. */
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
