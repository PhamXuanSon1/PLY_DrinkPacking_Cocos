import { _decorator, CCInteger, Color, Component, Label, Node, Sprite, SpriteFrame, Tween, tween, UIOpacity, UITransform, Vec3 } from 'cc';
import { EDITOR_NOT_IN_PREVIEW } from 'cc/env';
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
 * Một khối trên lane, dùng chung cho mọi số nguyên liệu: 1 ô đơn hoặc pack 2, 3, 4... ô ghép liền nhau.
 * Prefab ToppingCell dựng sẵn TĨNH đủ các phần: khay ô đơn (Visual + Inner), khay pack (Tray, sliced), các ô Slot_0..n
 * (mỗi ô một icon Topping), viền Glow, mép trước Front và badge số. setup(n) / layout(n) chỉ bật số ô cần dùng rồi
 * kéo giãn khay + viền và xếp lại vị trí theo các số đo bên dưới, không cần prefab riêng cho từng loại pack.
 * Mọi số đo tính theo px lane, toạ độ gốc khối (gốc = tâm ô đơn).
 * Trong editor: đổi `Editor Slots` để xem bố cục của n ô ngay trên prefab.
 */
@ccclass('ToppingCell')
export class ToppingCell extends Component {
    @property({ type: [Node], tooltip: 'Khay của ô đơn (Visual, Inner): chỉ bật khi khối có 1 ô' })
    singleLook: Node[] = [];
    @property({ type: Sprite, tooltip: 'Khay pack (Tray, sprite sliced): chỉ bật khi khối ≥ 2 ô, kéo giãn theo số ô' })
    tray: Sprite | null = null;
    @property({ type: Node, tooltip: 'Viền trắng (Glow, sprite sliced): chỉ bật cho khối đứng trước, kéo giãn theo số ô' })
    glow: Node | null = null;
    @property({ type: [Node], tooltip: 'Các ô nguyên liệu Slot_0..n theo thứ tự từ trên xuống; số ô tối đa của khối = số phần tử' })
    slots: Node[] = [];
    @property({ type: [Sprite], tooltip: 'Sprite icon topping của từng ô (Slot_i/Topping), cùng thứ tự với slots' })
    icons: Sprite[] = [];
    @property({ type: Node, tooltip: 'Mép trước khay (Front): luôn nằm sát đáy khối' })
    front: Node | null = null;
    @property({ type: Node, tooltip: 'Badge số phần còn lại (Count): chỉ hiện ở ô đơn đứng trước khi còn > 1 phần' })
    badge: Node | null = null;
    @property({ type: Label, tooltip: 'Label ghi số phần trên badge (Count/Text)' })
    label: Label | null = null;

    @property({ group: { name: 'Ô đơn' }, tooltip: 'Nửa chiều cao khay ô đơn (px lane): đỉnh = +giá trị, đáy = -giá trị' })
    singleHalf = 50;
    @property({ group: { name: 'Ô đơn' }, tooltip: 'Chiều cao viền Glow của ô đơn (px lane)' })
    singleGlowHeight = 104.2;
    @property({ group: { name: 'Ô đơn' }, tooltip: 'Vị trí y của Slot_0 khi là ô đơn (px lane)' })
    singleSlotY = 0;
    @property({ group: { name: 'Ô đơn' }, tooltip: 'Vị trí y của Front khi là ô đơn (px lane)' })
    singleFrontY = -41.5;

    @property({ group: { name: 'Pack' }, tooltip: 'Đỉnh khay pack (px lane): giữ cố định, khay dài thêm xuống dưới khi nhiều ô' })
    packTop = 56.3;
    @property({ group: { name: 'Pack' }, tooltip: 'Chiều cao khay pack 2 ô (px lane); mỗi ô thêm cộng slotStep' })
    packHeight2 = 197.8;
    @property({ group: { name: 'Pack' }, tooltip: 'Khoảng cách y giữa hai ô liền nhau (px lane)' })
    slotStep = 83.5;
    @property({ group: { name: 'Pack' }, tooltip: 'Khoảng từ đỉnh khay tới tâm Slot_0 (px lane)' })
    slotTopGap = 67.1;
    @property({ group: { name: 'Pack' }, tooltip: 'Viền Glow ngắn hơn khay bao nhiêu (px lane), tâm trùng tâm khay' })
    glowInset = 7.4;
    @property({ group: { name: 'Pack' }, tooltip: 'Front cao hơn đáy khay bao nhiêu (px lane)' })
    frontLift = 14;

    @property({ type: CCInteger, min: 1, tooltip: 'Chỉ trong editor: số ô để xem bố cục trên prefab (lúc chạy Lanes gọi setup(n))' })
    get editorSlots() { return this._editorSlots; }
    set editorSlots(v: number) {
        this._editorSlots = Math.max(1, Math.floor(v));
        if (EDITOR_NOT_IN_PREVIEW) this.layout(this._editorSlots);
    }
    @property private _editorSlots = 1;

    /** mọi sprite cần tint (trừ sprite con của badge số, giữ lại chính badge); gom trong setup() */
    sprites: Sprite[] = [];
    /** số ô đang dùng của khối, gán trong setup() */
    size = 1;
    /** vị trí y đích trong lane (px lane) */
    targetY = 0;
    /** đang tween di chuyển (TAG_MOVE) */
    moving = false;
    isFront = false;
    /** mép trên / dưới khối so với gốc node (px lane), tính trong layout() */
    top = 50;
    bottom = -50;
    /** kích thước + scale gốc của từng icon trong prefab, để icon mới thu vừa đúng ô */
    private iconFit: { w: number; h: number; s: number }[] = [];
    private opacity: UIOpacity | null = null;
    private tmp = new Vec3();

    /** Số ô tối đa khối hiển thị được (= số Slot dựng sẵn trong prefab). */
    get maxSlots() { return Math.max(1, this.slots.length); }

    /** Lanes gọi ngay sau instantiate: xếp bố cục n ô, gom sprite cần tint, ghi cỡ icon mẫu. */
    setup(size: number) {
        if (!this.iconFit.length) {
            // ô vừa với icon gốc trong prefab (box 110×104 px của lane): giữ cạnh hiển thị như prefab dựng sẵn
            this.iconFit = this.icons.map(ic => {
                const ui = ic.node.getComponent(UITransform)!;
                return { w: ui.width, h: ui.height, s: ic.node.scale.x };
            });
        }
        this.layout(size);
        this.sprites = this.node.getComponentsInChildren(Sprite).filter(sp => !this.badge || !sp.node.isChildOf(this.badge) || sp.node === this.badge);
        this.opacity = opacityOf(this.node);
    }

    /**
     * Xếp khối n ô: n = 1 dùng khay ô đơn; n ≥ 2 dùng khay pack kéo dài xuống dưới, đỉnh giữ ở packTop.
     * Bật Slot_0..n-1, tắt các ô còn lại; cập nhật top / bottom cho Lanes xếp hàng và vùng chạm.
     */
    layout(size: number) {
        const n = Math.min(this.maxSlots, Math.max(1, Math.floor(size)));
        this.size = n;
        const single = n === 1;
        for (const s of this.singleLook) if (s) s.active = single;
        if (this.tray) this.tray.node.active = !single;
        this.slots.forEach((s, k) => { if (s) s.active = k < n; });

        let cy: number, h: number, glowH: number;
        if (single) {
            h = this.singleHalf * 2;
            cy = 0;
            glowH = this.singleGlowHeight;
            this.setY(this.slots[0], this.singleSlotY);
            this.setY(this.front, this.singleFrontY);
        } else {
            h = this.packHeight2 + (n - 2) * this.slotStep;
            cy = this.packTop - h / 2;
            glowH = h - this.glowInset;
            for (let k = 0; k < n; k++) this.setY(this.slots[k], this.packTop - this.slotTopGap - k * this.slotStep);
            this.setY(this.front, cy - h / 2 + this.frontLift);
            if (this.tray) this.fit(this.tray.node, cy, h);
        }
        if (this.glow) this.fit(this.glow, cy, glowH);
        this.top = cy + h / 2;
        this.bottom = cy - h / 2;
    }

    /** Đặt y của node (giữ x, z). */
    private setY(n: Node | null | undefined, y: number) {
        if (!n) return;
        const p = n.position;
        n.setPosition(p.x, y, p.z);
    }

    /** Kéo giãn sprite sliced cho cao h (px lane, đã tính scale node) và đặt tâm ở cy (tính cả anchor). */
    private fit(n: Node, cy: number, h: number) {
        const ui = n.getComponent(UITransform);
        if (!ui) return;
        const sy = Math.abs(n.scale.y) || 1;
        ui.height = h / sy;
        this.setY(n, cy - (0.5 - ui.anchorY) * h);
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
            const ref = this.iconFit[i] ?? this.iconFit[0];
            if (!ref) return;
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
