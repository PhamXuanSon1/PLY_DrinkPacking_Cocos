import { _decorator, CCFloat, CCInteger, Color, Component, Node, Sprite, SpriteFrame, Tween, tween, UITransform, Vec3 } from 'cc';
import { backIn, backOut, kill, punchScale, quadOut, tw } from './Game/NDTw';
import { lerpColor, spriteCenterWorld } from './Game/NDKit';
const { ccclass, property, executeInEditMode } = _decorator;

/**
 * Bong bóng đơn hàng cạnh khách (port DemoOrderPanel): 1 món = 1 ô; 2 món xếp dọc; 3-4 món thành 2 cột × 2 hàng.
 * Bong bóng 9-slice neo trái-giữa tự co theo số món. Dùng sẵn các node Item_0..3 trong prefab (không tạo node lúc chạy).
 *
 * Cấu trúc node:
 * OrderPanel (OrderPanelView)
 * ├── Bubble   (Sprite sliced, anchor trái-giữa)
 * └── Items
 *     ├── Item_0..3 (Sprite món, con Check ẩn)
 *
 * Số đo lấy theo game gốc (đơn vị Unity × 100): refHeight 174.429, padding 7.5, gap 5 → cell 77.2, check 26.
 * 1–2 món: 1 cột (xếp dọc); 3–4 món: 2 cột × 2 hàng (món 0,1 cột trái; 2,3 cột phải; cột lẻ căn giữa).
 */
@ccclass('OrderPanelView')
@executeInEditMode
export class OrderPanelView extends Component {
    @property({ type: Node, tooltip: 'Bong bóng nền (Sprite sliced, anchor trái-giữa)' })
    bubble: Node | null = null;

    @property({ type: Node, tooltip: 'Node chứa Item_0..Item_3' })
    items: Node | null = null;

    @property({ type: CCFloat, tooltip: 'Chiều cao bong bóng 2 hàng của game gốc (px) = bubble.size.y × scale. Cạnh ô = (refHeight − 2·padding − gap) / 2' })
    refHeight = 174.429;

    @property({ type: CCFloat, tooltip: 'Khoảng cách giữa hai món (px), gốc 0.05 unit = 5' })
    itemGap = 5;

    @property({ type: CCFloat, tooltip: 'Lề trong bong bóng (px), gốc 0.075 unit = 7.5' })
    itemPadding = 7.5;

    /** Cạnh ô một món (px), như port: (refHeight − 2·padding − gap) / 2 = 77.2 */
    get cell() { return (this.refHeight - 2 * this.itemPadding - this.itemGap) / 2; }
    get gap() { return this.itemGap; }
    get padding() { return this.itemPadding; }

    @property({ type: CCFloat, tooltip: 'Phần mỏ nhọn bên trái bong bóng (px), gốc = 0' })
    pointerWidth = 0;

    @property({ type: CCFloat, tooltip: 'Dấu tích "đã giao" lệch về góc dưới phải bao nhiêu, tính theo cạnh ô' })
    checkOffset = 0.3;

    @property({ type: CCFloat, tooltip: 'Cạnh dấu tích (px)' })
    checkSize = 26;

    @property({ group: 'Anim' }) openDuration = 0.25;
    @property({ group: 'Anim' }) growDuration = 0.22;
    @property({ group: 'Anim' }) itemPopDuration = 0.28;
    @property({ group: 'Anim' }) itemInterval = 0.12;
    @property({ group: 'Anim' }) closeDuration = 0.18;
    @property({ group: 'Anim' }) maxOpenDuration = 1.2;
    @property({ group: 'Anim' }) openSpeedUp = 1.6;
    @property({ group: 'Anim' }) servedColor = new Color(158, 158, 158, 255);
    @property({ group: 'Anim' }) servedScale = 0.88;
    @property({ group: 'Anim' }) landPunch = 0.3;
    @property({ group: 'Anim' }) landPunchDuration = 0.3;
    @property({ group: 'Anim' }) panelPunch = 0.06;
    @property({ group: 'Anim' }) panelPunchDuration = 0.25;

    @property
    private _count = 1;

    @property({ type: CCInteger, range: [1, 4, 1], slide: true, tooltip: 'Số món trong đơn (1 → 4)' })
    get count(): number { return this._count; }
    set count(v: number) {
        this._count = Math.max(1, Math.min(4, Math.round(v)));
        this.layout();
    }

    /** Cỡ bong bóng tối thiểu theo số món (NDCustomers đặt = số món lớn nhất của 2 khách để 2 panel bằng nhau). 0 = theo đơn của mình. */
    private sizeCount = 0;
    /** Số món đang xếp (khi mở dần tăng 1 → count). */
    private shown = 1;

    /** scale của từng item khi vừa ô (để pop/punch quanh giá trị này) */
    private fitScale: number[] = [];
    private opening = false;
    private wasOpen = true;
    /** setSizeCount gọi lúc đang mở dần: mở xong thì co / giãn theo cỡ mới. */
    private sizeDirty = false;

    /** ItemSize (world): cạnh ô × scale world của panel. */
    get itemSize() { return this.cell * Math.abs(this.node.worldScale.x); }

    onLoad(): void { this.layout(); }

    // ---------- layout ----------

    private bodySize(n: number): [number, number] {
        const c = this.cell;
        const cols = n <= 2 ? 1 : Math.ceil(n / 2), rows = n === 1 ? 1 : 2;
        return [cols * c + (cols - 1) * this.gap + 2 * this.padding + this.pointerWidth,
            rows * c + (rows - 1) * this.gap + 2 * this.padding];
    }

    /** Số món dùng để tính cỡ bong bóng khi đang hiện n món. */
    private boxCount(n: number): number {
        return n >= this._count ? Math.max(n, Math.min(4, this.sizeCount)) : n;
    }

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

    private setBubbleSize(w: number, h: number) {
        if (!this.bubble) return;
        const s = this.bubble.scale;
        this.bubble.getComponent(UITransform)?.setContentSize(w / Math.abs(s.x || 1), h / Math.abs(s.y || 1));
    }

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
            if (animate && it.scale.x > 0.01 * (this.fitScale[i] || 1)) {
                Tween.stopAllByTarget(it.position);
                tween(it).to(dur, { position: c }, { easing: backOut() }).start();
            } else it.setPosition(c);
        }
    }

    itemNodes(): Node[] {
        return this.items ? this.items.children.filter(c => c.name.startsWith('Item_')) : [];
    }

    /** Thu hình món vừa ô `cell`, tâm hình nằm giữa ô; dấu tích giữ cỡ checkSize ở góc dưới phải. */
    private fit(item: Node, i: number): void {
        const sf = item.getComponent(Sprite)?.spriteFrame;
        const ut = item.getComponent(UITransform);
        if (!sf || !ut) return;
        const size = sf.originalSize;
        const s = this.cell / Math.max(size.width, size.height, 1);
        ut.setContentSize(size.width, size.height);
        ut.setAnchorPoint(0.5, 0.5);
        item.setScale(s, s, 1);
        this.fitScale[i] = s;
        const check = item.getChildByName('Check');
        if (check) {
            const cu = check.getComponent(UITransform);
            const k = cu ? this.checkSize / Math.max(cu.width, cu.height, 1) : 1;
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
        const list = this.itemNodes();
        frames.forEach((f, i) => {
            const sp = list[i]?.getComponent(Sprite);
            if (sp) { sp.spriteFrame = f; sp.color = Color.WHITE; }
            const ck = list[i]?.getChildByName('Check');
            if (ck) ck.active = false;
        });
        this.count = Math.max(1, frames.length);
    }

    /** Đánh dấu món `index` đã giao (không anim). */
    setServed(index: number, served: boolean): void {
        const item = this.itemNodes()[index];
        const check = item?.getChildByName('Check');
        if (check) check.active = served;
        const sp = item?.getComponent(Sprite);
        if (sp) sp.color = served ? this.servedColor : Color.WHITE;
        const s = this.fitScale[index];
        if (item && s) item.setScale(s * (served ? this.servedScale : 1), s * (served ? this.servedScale : 1), 1);
    }

    // ---------- runtime (DemoOrderPanel) ----------

    /** Mở panel: bật từ 0 (OutBack), từng món pop 1.15→1, bong bóng nở dần theo số món. */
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
        const sp = it.getComponent(Sprite);
        const ck = it.getChildByName('Check');
        if (ck) {
            const cs = ck.scale.clone();
            Tween.stopAllByTarget(ck);
            if (!ck.active || cs.x < 1e-4) {
                const cu = ck.getComponent(UITransform);
                const kk = cu ? this.checkSize / Math.max(cu.width, cu.height, 1) : 1;
                cs.set(kk / s, kk / s, 1);
            }
            ck.active = true;
            ck.setScale(0, 0, 1);
            tween(ck).to(0.3, { scale: cs }, { easing: backOut() }).start();
        }
        if (sp) {
            const from = sp.color.clone();
            tw(it, 0.3, e => { sp.color = lerpColor(from, this.servedColor, e); }, quadOut, this.landPunchDuration * 0.5).start();
        }
        Tween.stopAllByTarget(it);
        const base = new Vec3(s, s, 1);
        it.setScale(base);
        punchScale(it, new Vec3(this.landPunch * s, this.landPunch * s, 0), this.landPunchDuration, base)
            .to(0.15, { scale: new Vec3(s * this.servedScale, s * this.servedScale, 1) }, { easing: quadOut }).start();
        if (!this.opening) {
            kill(this.node);
            this.node.setScale(1, 1, 1);
            punchScale(this.node, new Vec3(this.panelPunch, this.panelPunch, 0), this.panelPunchDuration, new Vec3(1, 1, 1)).start();
        }
    }

    /** Thu panel về 0 (InBack) rồi ẩn. */
    close(cb?: () => void) {
        this.unscheduleAllCallbacks();
        this.opening = false;
        kill(this.node);
        if (!this.node.active || !this.wasOpen) { this.clear(); cb && cb(); return; }
        tween(this.node).to(this.closeDuration, { scale: new Vec3(0, 0, 1) }, { easing: backIn() })
            .call(() => { this.clear(); cb && cb(); }).start();
    }

    /** Ẩn ngay (không xoá node). */
    clear() {
        this.unscheduleAllCallbacks();
        this.opening = false;
        this.wasOpen = false;
        kill(this.node);
        for (const it of this.itemNodes()) Tween.stopAllByTarget(it);
        if (this.bubble) kill(this.bubble);
        this.node.active = false;
    }

    /** GetItemCenter (world). */
    itemCenter(i: number, out = new Vec3()): Vec3 {
        const sp = this.itemNodes()[i]?.getComponent(Sprite);
        if (!sp) return this.node.getWorldPosition(out);
        return spriteCenterWorld(sp, out);
    }
}
