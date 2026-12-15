import { _decorator, CCFloat, CCInteger, Color, Component, game, Material, Node, Sprite, SpriteFrame, Tween, tween, UITransform, Vec3, Vec4 } from 'cc';
import { backIn, backOut, kill, punchScale, quadOut, tw } from './Game/Tw';
import { lerpColor, spriteCenterWorld } from './Game/Kit';
import { EDITOR } from 'cc/env';
const { ccclass, property, executeInEditMode } = _decorator;

/**
 * Bong bóng đơn hàng cạnh khách (port DemoOrderPanel): 1 món = 1 ô; 2 món xếp dọc; 3-4 món thành 2 cột × 2 hàng.
 * Bong bóng 9-slice neo trái-giữa tự co theo số món. Dùng sẵn các node Item_0..3 trong prefab (không tạo node lúc chạy).
 *
 * Cấu trúc node:
 * OrderPanel (OrderPanelView)
 * ├── Bubble   (Sprite sliced, anchor trái-giữa)
 * │   └── TimerFrame (tuỳ chọn: đồng hồ chờ khách VIP = ảnh viền trắng cắt từ chính ảnh bong bóng, chồng khít lên bong bóng,
 * │                   tô màu theo thời gian, material RadialFill cắt theo cung từ 12 giờ)
 * └── Items
 *     ├── Item_0..3 (Sprite món, con Check ẩn)
 *
 * Số đo lấy theo game gốc (đơn vị Unity × 100): refHeight 174.429, padding 7.5, gap 5 → cell 77.2, check 26.
 * 1–2 món: 1 cột (xếp dọc); 3–4 món: 2 cột × 2 hàng (món 0,1 cột trái; 2,3 cột phải; cột lẻ căn giữa).
 *
 * Nằm trong CustomerArea (PanelRight / PanelLeft → OrderPanel). Customers điều khiển: open / close khi khách tới / đi,
 * markServed khi giao món, setSizeCount để 2 bong bóng bằng cỡ, itemCenter / itemSize làm đích bay của ly.
 * Chat thu / hiện node này (scale) khi khách nói. Chạy cả trong editor (executeInEditMode) để kéo `count` xem bố cục.
 */
@ccclass('OrderPanelView')
@executeInEditMode
export class OrderPanelView extends Component {
    @property({ type: Node, tooltip: 'Bong bóng nền (Sprite sliced, anchor trái-giữa)' })
    bubble: Node | null = null;

    @property({ type: Node, tooltip: 'Node chứa Item_0..Item_3' })
    items: Node | null = null;

    @property({ type: [Sprite], tooltip: 'Sprite hình món Item_0..Item_3 theo thứ tự (con của items)' })
    itemSprites: Sprite[] = [];

    @property({ type: [Node], tooltip: 'Dấu tích Check của từng món (Item_i/Check), cùng thứ tự với itemSprites' })
    itemChecks: Node[] = [];

    @property({ type: CCFloat, tooltip: 'Chiều cao bong bóng 2 hàng của game gốc (px) = bubble.size.y × scale. Cạnh ô = (refHeight − 2·padding − gap) / 2' })
    refHeight = 174.429;

    @property({ type: CCFloat, tooltip: 'Khoảng cách giữa hai món (px), gốc 0.05 unit = 5' })
    itemGap = 5;

    @property({ type: CCFloat, tooltip: 'Lề trong bong bóng (px), gốc 0.075 unit = 7.5' })
    itemPadding = 7.5;

    /** Cạnh ô một món (px), như port: (refHeight − 2·padding − gap) / 2 = 77.2 */
    get cell() { return (this.refHeight - 2 * this.itemPadding - this.itemGap) / 2; }
    get gap() { return this.itemGap; }
    /** Lề trong thực dùng: có đồng hồ chờ thì nới ra để viền đồng hồ (margin + border) không đè lên hình món. */
    get padding() { return this.timerOn ? Math.max(this.itemPadding, this.timerBorder + this.timerItemGap) : this.itemPadding; }

    @property({ type: CCFloat, tooltip: 'Phần mỏ nhọn bên trái bong bóng (px), gốc = 0' })
    pointerWidth = 0;

    @property({ type: CCFloat, tooltip: 'Dấu tích "đã giao" lệch về góc dưới phải bao nhiêu, tính theo cạnh ô' })
    checkOffset = 0.3;

    @property({ type: CCFloat, tooltip: 'Cạnh dấu tích (px)' })
    checkSize = 26;

    @property({ type: Sprite, group: 'Timer', tooltip: 'Viền đồng hồ chờ: node con của Bubble, Sprite SLICED ảnh chat_timer_ring (viền trắng cắt từ chat.png, cùng 9-slice), material RadialFill. Tự khớp cỡ bong bóng. Trống = không có đồng hồ' }) timerFrame: Sprite | null = null;
    @property({ type: CCFloat, group: 'Timer', tooltip: 'Độ dày viền trắng tính theo px local panel (ảnh viền dày 8 px × scale Bubble 0.795 ≈ 6.4); dùng để nới lề trong cho món' }) timerBorder = 6.4;
    @property({ type: [Color], group: 'Timer', tooltip: 'Màu viền theo phần còn lại 0 → 1 (chia đều khoảng; gốc đỏ, cam, vàng, xanh tại 0, 0.3, 0.55, 1)' })
    timerColors: Color[] = [new Color(235, 51, 38, 255), new Color(242, 140, 31, 255), new Color(250, 209, 46, 255), new Color(92, 204, 64, 255)];
    @property({ type: [CCFloat], group: 'Timer', tooltip: 'Mốc (0–1) của từng màu timerColors' }) timerStops: number[] = [0, 0.3, 0.55, 1];
    @property({ type: CCFloat, group: 'Timer', tooltip: 'Khe giữa mép trong viền đồng hồ và hình món (px). Có đồng hồ thì lề trong = max(itemPadding, timerBorder + khe này)' }) timerItemGap = 2;
    @property({ type: CCFloat, group: 'Timer', tooltip: 'Còn dưới phần này thì viền nháy trắng (gốc 0.3)' }) timerWarnAt = 0.3;
    @property({ group: 'Screen', tooltip: 'Giữ bong bóng trong màn hình: lố mép phải thì cả panel dịch sang trái (Customers gán mép màn hình lúc chạy)' }) keepOnScreen = true;
    @property({ type: CCFloat, group: 'Screen', tooltip: 'Chừa lại bấy nhiêu px (màn hình) giữa bong bóng và mép phải' }) screenMargin = 16;
    @property({ type: CCFloat, group: 'Screen', tooltip: 'Tốc độ panel trượt vào / về chỗ (càng lớn càng nhanh; 0 = dịch ngay)' }) screenShiftSpeed = 14;
    @property({ type: CCFloat, group: 'Timer', tooltip: 'Tốc độ nháy (rad / giây, gốc 6)' }) timerWarnPulse = 6;
    @property({ type: CCFloat, group: 'Timer', tooltip: 'Độ nháy trắng tối đa (0–1, gốc 0.35)' }) timerWarnFlash = 0.35;

    @property({ group: 'Anim', tooltip: 'Thời gian panel bật từ 0 lên đủ cỡ khi mở (giây, OutBack); thực tế chia cho hệ số tăng tốc' }) openDuration = 0.25;
    @property({ group: 'Anim', tooltip: 'Thời gian bong bóng nở thêm khi hiện thêm một món / khi đổi cỡ (giây)' }) growDuration = 0.22;
    @property({ group: 'Anim', tooltip: 'Thời gian mỗi món pop 0 → 1.15 → 1 khi mở (giây)' }) itemPopDuration = 0.28;
    @property({ group: 'Anim', tooltip: 'Nghỉ giữa lúc món trước pop xong và lúc bong bóng nở cho món sau (giây)' }) itemInterval = 0.12;
    @property({ group: 'Anim', tooltip: 'Thời gian panel thu về 0 khi đóng (giây, InBack)' }) closeDuration = 0.18;
    @property({ group: 'Anim', tooltip: 'Tổng thời gian mở dần tối đa trước khi nhân openSpeedUp (giây); dài hơn thì tự tăng tốc cho vừa' }) maxOpenDuration = 1.2;
    @property({ group: 'Anim', tooltip: 'Hệ số tăng tốc cả anim mở (1 = như game gốc, 1.6 = nhanh gấp 1.6 lần)' }) openSpeedUp = 1.6;
    @property({ group: 'Anim', tooltip: 'Màu icon món đã giao (xám)' }) servedColor = new Color(158, 158, 158, 255);
    @property({ group: 'Anim', tooltip: 'Scale icon món đã giao so với cỡ vừa ô (0.88 = nhỏ đi 12%)' }) servedScale = 0.88;
    @property({ group: 'Anim', tooltip: 'Độ nảy icon khi ly bay tới giao (tỉ lệ scale, 0.3 = to thêm 30%)' }) landPunch = 0.3;
    @property({ group: 'Anim', tooltip: 'Thời gian nảy icon khi giao (giây)' }) landPunchDuration = 0.3;
    @property({ group: 'Anim', tooltip: 'Độ nảy cả bong bóng khi giao một món (tỉ lệ scale, 0.06 = to thêm 6%)' }) panelPunch = 0.06;
    @property({ group: 'Anim', tooltip: 'Thời gian nảy cả bong bóng khi giao (giây)' }) panelPunchDuration = 0.25;

    /** giá trị lưu của `count` (setter bên dưới kẹp 1–4 và xếp lại) */
    @property({ tooltip: 'Giá trị lưu của count (ẩn trong Inspector, sửa qua count)' })
    private _count = 1;

    @property({ type: CCInteger, range: [1, 4, 1], slide: true, tooltip: 'Số món trong đơn (1 → 4)' })
    get count(): number { return this._count; }
    set count(v: number) {
        this._count = Math.max(1, Math.min(4, Math.round(v)));
        this.layout();
    }

    /** Cỡ bong bóng tối thiểu theo số món (Customers đặt = số món lớn nhất của 2 khách để 2 panel bằng nhau). 0 = theo đơn của mình. */
    private sizeCount = 0;
    /** Số món đang xếp (khi mở dần tăng 1 → count). */
    private shown = 1;

    /** scale của từng item khi vừa ô (để pop/punch quanh giá trị này) */
    private fitScale: number[] = [];
    /** đang chạy anim mở dần */
    private opening = false;
    /** đã mở (close mới chạy anim thu; chưa mở thì chỉ clear) */
    private wasOpen = true;
    /** setSizeCount gọi lúc đang mở dần: mở xong thì co / giãn theo cỡ mới. */
    private sizeDirty = false;

    /** Phần còn lại của đồng hồ chờ (0–1). */
    private timerFill = 1;
    private timerMat: Material | null = null;
    private bubbleBase: Color | null = null;

    /** ItemSize (world): cạnh ô × scale world của panel. */
    get itemSize() { return this.cell * Math.abs(this.node.worldScale.x); }

    onLoad(): void { this.layout(); }

    // ---------- layout ----------

    /** Kích thước bong bóng (px, local panel) cho n món: số cột / hàng × cạnh ô + gap + padding (+ mỏ nhọn). */
    private bodySize(n: number): [number, number] {
        const c = this.cell;
        const cols = n <= 2 ? 1 : Math.ceil(n / 2), rows = n === 1 ? 1 : 2;
        return [cols * c + (cols - 1) * this.gap + 2 * this.padding + this.pointerWidth,
            rows * c + (rows - 1) * this.gap + 2 * this.padding];
    }

    /** Số món dùng để tính cỡ bong bóng khi đang hiện n món (đang mở dần thì theo n; hiện đủ rồi thì không nhỏ hơn sizeCount). */
    private boxCount(n: number): number {
        return n >= this._count ? Math.max(n, Math.min(4, this.sizeCount)) : n;
    }

    /** Tâm ô món i (local panel, tính theo vị trí node Bubble) khi đang hiện n món. */
    private cellCenter(i: number, n: number, out = new Vec3()): Vec3 {
        const box = this.boxCount(n);
        const c = this.cell, rows = box === 1 ? 1 : 2;
        // bong bóng to hơn đơn (để bằng panel kia): món căn giữa theo chiều ngang
        const dx = (this.bodySize(box)[0] - this.bodySize(n)[0]) / 2;
        const col = Math.floor(i / 2), row = i % 2, inCol = Math.min(2, n - 2 * col);
        const x = dx + this.pointerWidth + this.padding + c / 2 + col * (c + this.gap);
        const y = (inCol === 1 || rows === 1 || n === 1) ? 0 : (row === 0 ? 1 : -1) * (c + this.gap) / 2;
        const a = this.bubble ? this.bubble.position : Vec3.ZERO;
        return out.set(x + a.x, y + a.y, 0);
    }

    /** Đặt cỡ bong bóng theo px local panel (chia scale của node Bubble để ra contentSize). */
    private setBubbleSize(w: number, h: number) {
        if (!this.bubble) return;
        const s = this.bubble.scale;
        this.bubble.getComponent(UITransform)?.setContentSize(w / Math.abs(s.x || 1), h / Math.abs(s.y || 1));
        this.layoutTimer();
    }

    /**
     * Viền đồng hồ là con của Bubble, cùng anchor / cỡ với bong bóng nên chồng khít lên ảnh bong bóng
     * (ảnh viền được cắt từ chính chat.png, cùng 9-slice) ở mọi cỡ, kể cả lúc bong bóng đang nở.
     */
    private layoutTimer() {
        const f = this.timerFrame, b = this.bubble;
        if (!f || !b) return;
        const bu = b.getComponent(UITransform), fu = f.node.getComponent(UITransform);
        if (!bu || !fu) return;
        if (f.node.position.lengthSqr() > 1e-6) f.node.setPosition(0, 0, 0);
        if (Math.abs(f.node.scale.x - 1) > 1e-6 || Math.abs(f.node.scale.y - 1) > 1e-6) f.node.setScale(1, 1, 1);
        if (fu.anchorX !== bu.anchorX || fu.anchorY !== bu.anchorY) fu.setAnchorPoint(bu.anchorX, bu.anchorY);
        if (fu.width !== bu.width || fu.height !== bu.height) fu.setContentSize(bu.width, bu.height);
    }

    /** Bật / tắt đồng hồ chờ (khách VIP có, khách thường không). */
    showTimer(on: boolean) {
        const changed = on !== this.timerOn;
        this.timerOn = on && !!this.timerFrame;
        if (this.timerFrame) this.timerFrame.node.active = on;
        if (on) { this.layoutTimer(); this.setTimer(this.timerFill); }
        // lề trong đổi -> xếp lại bong bóng + món (đang mở dần thì để anim mở tự xếp)
        if (changed && this.node.active && !this.opening) this.applyLayout(this.shown, false, 0);
    }

    /** Có đang hiện đồng hồ chờ không (ảnh hưởng lề trong của bong bóng). */
    private timerOn = false;
    /** Game / Customers gán: mép phải màn hình (world X). null = không giữ trong màn hình. */
    screenRight: (() => number) | null = null;
    /** Độ dịch hiện tại của panel (px local cha) để bong bóng không lố mép phải, và X gốc của panel. */
    private shiftX = 0;
    private baseX: number | null = null;

    /** Dịch panel sang trái đúng phần bong bóng lố mép phải (trượt mượt), không lố thì trượt về chỗ cũ. */
    private keepInside(dt: number) {
        if (!this.keepOnScreen || !this.screenRight || !this.bubble || !this.node.parent) return;
        if (this.baseX === null) this.baseX = this.node.position.x;
        const box = this.bubble.getComponent(UITransform)!.getBoundingBoxToWorld();
        const ps = Math.abs(this.node.parent.worldScale.x) || 1;
        // mép phải nếu panel ở chỗ gốc (bỏ phần đang dịch)
        const right = box.x + box.width - this.shiftX * ps;
        const want = Math.min(0, (this.screenRight() - this.screenMargin - right) / ps);
        const k = this.screenShiftSpeed > 0 ? Math.min(1, dt * this.screenShiftSpeed) : 1;
        this.shiftX += (want - this.shiftX) * k;
        if (Math.abs(want - this.shiftX) < 0.05) this.shiftX = want;
        const p = this.node.position;
        if (Math.abs(p.x - (this.baseX + this.shiftX)) > 1e-3) this.node.setPosition(this.baseX + this.shiftX, p.y, p.z);
    }

    /** Phần thời gian chờ còn lại (0–1): viền tròn còn lại theo chiều kim đồng hồ từ 12 giờ, màu đổi dần đỏ khi sắp hết. */
    setTimer(fill: number) {
        this.timerFill = Math.min(1, Math.max(0, fill));
        const f = this.timerFrame;
        if (!f) return;
        if (!this.timerMat && f.customMaterial) this.timerMat = f.getMaterialInstance(0);
        this.applyTimerMat();
        f.color = this.timerColor(this.timerFill, game.totalTime / 1000 * this.timerWarnPulse);
    }

    /** Đẩy fill + tâm cung (tâm thân bong bóng, world) vào material RadialFill của viền. */
    private applyTimerMat() {
        const m = this.timerMat, f = this.timerFrame;
        if (!m || !f) return;
        const box = f.node.getComponent(UITransform)!.getBoundingBoxToWorld();
        // tâm cung = tâm phần thân (bỏ mỏ nhọn bên trái nếu có)
        const px = this.pointerWidth * Math.abs(this.node.worldScale.x);
        m.setProperty('fill', this.timerFill);
        m.setProperty('center', new Vec4(box.x + px + (box.width - px) / 2, box.y + box.height / 2, 0, 0));
    }

    /** Màu viền theo phần còn lại (gradient timerColors / timerStops), dưới timerWarnAt thì nháy trắng. */
    private timerColor(fill: number, phase: number): Color {
        const cs = this.timerColors, st = this.timerStops;
        let c = cs.length ? cs[cs.length - 1].clone() : Color.WHITE.clone();
        for (let i = 1; i < cs.length; i++) {
            const a = st[i - 1] ?? (i - 1) / (cs.length - 1), b = st[i] ?? i / (cs.length - 1);
            if (fill > b) continue;
            c = lerpColor(cs[i - 1], cs[i], b > a ? (fill - a) / (b - a) : 1);
            break;
        }
        if (fill <= this.timerWarnAt) {
            const pulse = 0.5 + 0.5 * Math.sin(phase);
            c = lerpColor(c, Color.WHITE, pulse * this.timerWarnFlash * (1 - fill / Math.max(1e-4, this.timerWarnAt)));
        }
        return c;
    }

    lateUpdate(dt: number) {
        if (!EDITOR) this.keepInside(dt);
        // panel / khách di chuyển thì tâm cung phải theo (Unity LateUpdate ApplyTimerBlock)
        if (this.timerFrame && this.timerFrame.node.activeInHierarchy) this.applyTimerMat();
    }

    /** Tô bong bóng (khách đôi màu hồng); Color.WHITE = màu gốc. */
    tintBubble(c: Color) {
        const sp = this.bubble?.getComponent(Sprite);
        if (!sp) return;
        this.bubbleBase ??= sp.color.clone();
        const b = this.bubbleBase;
        sp.color = new Color(b.r * c.r / 255, b.g * c.g / 255, b.b * c.b / 255, b.a * c.a / 255);
    }

    /** Cỡ bong bóng hiện tại (px local panel). */
    private bubbleSize(): [number, number] {
        const ui = this.bubble?.getComponent(UITransform);
        const s = this.bubble ? this.bubble.scale : Vec3.ONE;
        return ui ? [ui.width * Math.abs(s.x), ui.height * Math.abs(s.y)] : [0, 0];
    }

    /** Xếp tĩnh theo `count` (editor + lúc mở instant). */
    layout(): void {
        if (!this.bubble || !this.items) return;
        const n = this._count;
        this.shown = n;
        const [w, h] = this.bodySize(this.boxCount(n));
        this.setBubbleSize(w, h);
        this.itemNodes().forEach((item, i) => {
            item.active = i < n;
            if (i >= n) return;
            item.setPosition(this.cellCenter(i, n));
            this.fit(item, i);
        });
    }

    /** Xếp lại cho n món đang hiện: co / giãn bong bóng và dời các món về ô mới (animate = tween trong dur giây, OutBack). */
    private applyLayout(n: number, animate: boolean, dur: number) {
        this.shown = n;
        const [w, h] = this.bodySize(this.boxCount(n));
        if (!animate || !this.bubble) this.setBubbleSize(w, h);
        else {
            const [w0, h0] = this.bubbleSize();
            kill(this.bubble);
            tw(this.bubble, dur, e => this.setBubbleSize(w0 + (w - w0) * e, h0 + (h - h0) * e), backOut()).start();
        }
        const list = this.itemNodes();
        for (let i = 0; i < Math.min(n, list.length); i++) {
            const it = list[i], c = this.cellCenter(i, n);
            // món chưa pop (scale ~0) thì đặt thẳng vào ô, khỏi tween
            if (animate && it.scale.x > 0.01 * (this.fitScale[i] || 1)) {
                Tween.stopAllByTarget(it.position);
                tween(it).to(dur, { position: c }, { easing: backOut() }).start();
            } else it.setPosition(c);
        }
    }

    /** Các node món Item_* (node của itemSprites), theo thứ tự kéo trong Inspector. */
    itemNodes(): Node[] {
        return this.itemSprites.filter(s => !!s).map(s => s.node);
    }

    /** Thu hình món vừa ô `cell`, tâm hình nằm giữa ô; dấu tích giữ cỡ checkSize ở góc dưới phải. */
    private fit(item: Node, i: number): void {
        const sf = this.itemSprites[i]?.spriteFrame;
        const ut = item.getComponent(UITransform);
        if (!sf || !ut) return;
        const size = sf.originalSize;
        const s = this.cell / Math.max(size.width, size.height, 1);
        ut.setContentSize(size.width, size.height);
        ut.setAnchorPoint(0.5, 0.5);
        item.setScale(s, s, 1);
        this.fitScale[i] = s;
        const check = this.itemChecks[i];
        if (check) {
            const cu = check.getComponent(UITransform);
            const k = cu ? this.checkSize / Math.max(cu.width, cu.height, 1) : 1;
            // Check là con của item nên chia s để bù scale của item
            check.setScale(k / s, k / s, 1);
            check.setPosition((this.cell * this.checkOffset) / s, (-this.cell * this.checkOffset) / s, 0);
        }
    }

    /** Đặt cỡ bong bóng tối thiểu (số món); panel đang mở thì co / giãn theo (anim nếu animate). */
    setSizeCount(k: number, animate = true): void {
        k = Math.max(0, Math.min(4, Math.round(k)));
        if (k === this.sizeCount) return;
        this.sizeCount = k;
        if (!this.node.active || !this.bubble) return;
        if (this.opening) { this.sizeDirty = true; return; }
        this.applyLayout(this.shown, animate, this.growDuration);
    }

    // ---------- API giữ tương thích ----------

    /** Đổi hình các món và co bong bóng theo số món (không anim). */
    setOrder(frames: (SpriteFrame | null)[]): void {
        frames.forEach((f, i) => {
            const sp = this.itemSprites[i];
            if (sp) { sp.spriteFrame = f; sp.color = Color.WHITE; }
            const ck = this.itemChecks[i];
            if (ck) ck.active = false;
        });
        this.count = Math.max(1, frames.length);
    }

    /** Đánh dấu món `index` đã giao (không anim). */
    setServed(index: number, served: boolean): void {
        const item = this.itemNodes()[index];
        const check = this.itemChecks[index];
        if (check) check.active = served;
        const sp = this.itemSprites[index];
        if (sp) sp.color = served ? this.servedColor : Color.WHITE;
        const s = this.fitScale[index];
        if (item && s) item.setScale(s * (served ? this.servedScale : 1), s * (served ? this.servedScale : 1), 1);
    }

    // ---------- runtime (DemoOrderPanel) ----------

    /**
     * Mở panel: bật từ 0 (OutBack), từng món pop 1.15→1, bong bóng nở dần theo số món.
     * frames = hình ly đầy từng món, served = món nào đã giao (hiện xám + tích), instant = hiện ngay không anim
     * (khách chuyển từ chỗ trái sang phải). onShown gọi khi mở xong. Tổng thời gian bị giới hạn bởi maxOpenDuration / openSpeedUp.
     */
    open(frames: (SpriteFrame | null)[], served: boolean[], instant: boolean, onShown?: () => void) {
        this.clear();
        this.node.active = true;
        this.wasOpen = true;
        const n = Math.min(frames.length, this.itemNodes().length);
        this.setOrder(frames.slice(0, n));
        const list = this.itemNodes();
        for (let i = 0; i < n; i++) if (served[i]) this.setServed(i, true);
        kill(this.node);
        if (instant || n === 0) {
            this.node.setScale(1, 1, 1);
            onShown && onShown();
            return;
        }
        for (let i = 0; i < n; i++) list[i].setScale(0, 0, 1);
        this.applyLayout(1, false, 0);
        this.node.setScale(0, 0, 1);
        // thời lượng tự nhiên của chuỗi pop; k = hệ số thời gian (< 1 = nhanh hơn) áp cho mọi bước bên dưới
        const natural = this.itemPopDuration + (n - 1) * (this.itemInterval + this.growDuration * 0.6 + this.itemPopDuration);
        const speed = (natural > this.maxOpenDuration ? natural / this.maxOpenDuration : 1) * this.openSpeedUp;
        const k = 1 / speed;
        this.opening = true;
        tween(this.node).to(this.openDuration * k, { scale: new Vec3(1, 1, 1) }, { easing: backOut() }).start();
        this.popItem(0, 0, k, !!served[0]);
        let t = this.itemPopDuration;
        for (let i = 1; i < n; i++) {
            const at = t + this.itemInterval;
            this.scheduleOnce(() => this.applyLayout(i + 1, true, this.growDuration / speed), at * k);
            const pop = at + this.growDuration * 0.6;
            this.popItem(i, pop * k, k, !!served[i]);
            t = pop + this.itemPopDuration;
        }
        this.sizeDirty = false;
        this.scheduleOnce(() => {
            this.opening = false;
            if (this.sizeDirty) { this.sizeDirty = false; this.applyLayout(this.shown, true, this.growDuration); }
            onShown && onShown();
        }, Math.max(t, this.openDuration) * k);
    }

    /** Pop món i sau `delay` giây: 0 → 1.15 → 1 lần cỡ vừa ô (món đã giao thì × servedScale); k = hệ số thời gian. */
    private popItem(i: number, delay: number, k: number, served: boolean) {
        const r = this.itemNodes()[i], s = (this.fitScale[i] || 1) * (served ? this.servedScale : 1);
        tween(r).delay(delay)
            .to(this.itemPopDuration * 0.6 * k, { scale: new Vec3(1.15 * s, 1.15 * s, 1) }, { easing: backOut() })
            .to(this.itemPopDuration * 0.4 * k, { scale: new Vec3(s, s, 1) }, { easing: quadOut }).start();
    }

    /** Món i đã giao: check pop, icon xám dần, item punch rồi thu 0.88, panel punch. */
    markServed(i: number) {
        const it = this.itemNodes()[i];
        const s = this.fitScale[i];
        if (!it || !s) return;
        const sp = this.itemSprites[i];
        const ck = this.itemChecks[i];
        if (ck) {
            const cs = ck.scale.clone();
            Tween.stopAllByTarget(ck);
            // check đang ẩn / scale 0 (anim trước bị cắt) thì tính lại scale đích theo checkSize
            if (!ck.active || cs.x < 1e-4) {
                const cu = ck.getComponent(UITransform);
                const kk = cu ? this.checkSize / Math.max(cu.width, cu.height, 1) : 1;
                cs.set(kk / s, kk / s, 1);
            }
            ck.active = true;
            ck.setScale(0, 0, 1);
            tween(ck).to(0.3, { scale: cs }, { easing: backOut() }).start();
        }
        Tween.stopAllByTarget(it);
        const base = new Vec3(s, s, 1);
        it.setScale(base);
        punchScale(it, new Vec3(this.landPunch * s, this.landPunch * s, 0), this.landPunchDuration, base)
            .to(0.15, { scale: new Vec3(s * this.servedScale, s * this.servedScale, 1) }, { easing: quadOut }).start();
        // tween xám dần phải tạo SAU stopAllByTarget(it) ở trên, nếu không sẽ bị dừng ngay (icon không bao giờ xám)
        if (sp) {
            const from = sp.color.clone();
            tw(it, 0.3, e => { sp.color = lerpColor(from, this.servedColor, e); }, quadOut, this.landPunchDuration * 0.5).start();
        }
        // đang mở dần thì không punch cả panel (tránh cắt tween bật lên)
        if (!this.opening) {
            kill(this.node);
            this.node.setScale(1, 1, 1);
            punchScale(this.node, new Vec3(this.panelPunch, this.panelPunch, 0), this.panelPunchDuration, new Vec3(1, 1, 1)).start();
        }
    }

    /** Thu panel về 0 (InBack) rồi ẩn; chưa mở thì ẩn ngay. cb gọi khi xong. */
    close(cb?: () => void) {
        this.unscheduleAllCallbacks();
        this.opening = false;
        kill(this.node);
        if (!this.node.active || !this.wasOpen) { this.clear(); cb && cb(); return; }
        tween(this.node).to(this.closeDuration, { scale: new Vec3(0, 0, 1) }, { easing: backIn() })
            .call(() => { this.clear(); cb && cb(); }).start();
    }

    /** Ẩn ngay (không xoá node): huỷ hẹn giờ + mọi tween của panel, bong bóng và các món. */
    clear() {
        this.unscheduleAllCallbacks();
        this.opening = false;
        this.wasOpen = false;
        kill(this.node);
        for (const it of this.itemNodes()) Tween.stopAllByTarget(it);
        if (this.bubble) kill(this.bubble);
        this.node.active = false;
    }

    /** GetItemCenter (world): tâm hình món i, đích bay của ly giao; không có món thì trả vị trí panel. */
    itemCenter(i: number, out = new Vec3()): Vec3 {
        const sp = this.itemSprites[i];
        if (!sp) return this.node.getWorldPosition(out);
        return spriteCenterWorld(sp, out);
    }
}
