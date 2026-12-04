import { _decorator, Color, Component, instantiate, Node, Prefab, Sprite, SpriteFrame, Tween, tween, Vec3 } from 'cc';
import { Cup } from './Cup';
import { RecipeCardView } from '../RecipeCardView';
import { backIn, backOut, kill, punchScale, quadIn, quadOut, tw } from './Tw';
import { opacityOf, spriteCenterWorld } from './Kit';
const { ccclass, property } = _decorator;

/** Tag tween của ô công thức (punch/squash) để dừng riêng mà không đụng tween bật/thu thẻ. */
const TAG_SLOT = 7401;

/** Số liệu RecipeSlotView gốc (giống nhau ở trạm và RecipeBubble). */
const C = {
    markPunch: 0.3, markDuration: 0.28,
    doneSquash: 0.22, doneSquashDuration: 0.07, doneReleaseDuration: 0.25, doneOvershoot: 3,
    doneIconColor: new Color(128, 128, 128, 255),
    checkFrom: 2.4, checkDuration: 0.16,
};

/**
 * DrinkStationView (port DrinkStation) trên prefab Station của project: Base (đĩa), CupAnchor (ly), Card (thẻ),
 * Recipe/Slot_0..3 (Icon + Check). Bố cục thẻ do RecipeCardView lo; script này lo logic + hiệu ứng.
 *
 * Vị trí trong scene: mỗi Station_0..3 bên trong prefab MixStations. Chỉ là phần hiển thị — trạng thái logic
 * (ô nào đã giữ chỗ, còn thiếu mấy topping) nằm ở Board.states. Board gọi show/hide, markTopping, playToppingDone,
 * playCardIn/Out, detachCup...; Station gọi xuống Cup (ly) và RecipeCardView (bố cục thẻ).
 */
@ccclass('Station')
export class Station extends Component {
    @property({ tooltip: 'Thời gian thẻ công thức bật lên khi ly mới vào trạm (giây, OutBack)' }) cardShowDuration = 0.25;
    @property({ tooltip: 'Thời gian thẻ công thức gập lại khi ly xong (giây, InBack)' }) cardHideDuration = 0.15;

    @property({ type: RecipeCardView, tooltip: 'RecipeCardView trên cùng node: bố cục thẻ, giữ danh sách ô / icon / dấu tích' })
    view: RecipeCardView | null = null;
    @property({ type: Node, tooltip: 'Node CupAnchor: ly của trạm được đặt làm con node này' })
    holder: Node | null = null;
    @property({ type: Node, tooltip: 'Thẻ công thức (Card): bật lên khi ly mới vào, gập lại khi ly xong' })
    card: Node | null = null;
    @property({ type: Sprite, tooltip: 'Sprite đĩa của trạm (Base): dùng làm điểm đích khi ly bay vào trạm' })
    plate: Sprite | null = null;

    /** Component Cup của ly đang ở trạm (null = trạm trống hoặc ly đã tách đi giao). */
    cupView: Cup | null = null;
    /** ô công thức (lấy từ view.slots) */
    private slots: Node[] = [];
    private checkScale: number[] = [];
    private count = 0;
    private cardScale = new Vec3(1, 1, 1);
    private slotScale = new Vec3(1, 1, 1);

    onLoad() {
        this.slots = this.view ? this.view.slots.slice() : [];
        this.checkScale = this.slots.map((_, i) => this.check(i)?.scale.x ?? 1);
        if (this.card) this.cardScale = this.card.scale.clone();
        // Ly Map Composer bake cho level đang dựng (chỉ ly của level, không bake sẵn mọi loại ly trong prefab):
        // cất vào kho theo tên prefab (ẩn), show() dùng lại thay vì instantiate.
        if (this.holder) for (const c of this.holder.children.slice()) { c.active = false; this.cache.set(c.name, c); }
    }

    /** Kho ly ẩn theo tên prefab (ly bake sẵn / ly đã dùng / ly tạo trước), mỗi tên 1 ly; Board cho các trạm dùng chung. */
    private cache = new Map<string, Node>();

    /**
     * Dùng chung kho ly với các trạm khác (Board gọi lúc dựng màn): ly trong kho riêng chuyển sang kho chung,
     * trùng tên thì huỷ. show() lấy ly trong kho chung rồi chuyển vào CupAnchor của trạm này.
     */
    useCache(shared: Map<string, Node>) {
        if (shared === this.cache) return;
        this.cache.forEach((n, name) => { if (shared.has(name)) n.destroy(); else shared.set(name, n); });
        this.cache = shared;
    }

    /** Node CupAnchor chứa ly. */
    get cupHolder() { return this.holder; }

    /**
     * Đặt ly mới vào trạm: lấy ly cùng tên prefab trong kho (nếu có) hoặc instantiate, reset transform + topping,
     * gắn Cup nếu prefab chưa có; rồi cập nhật icon công thức trên thẻ. prefab null = chỉ cập nhật thẻ.
     */
    show(prefab: Prefab | null, icons: (SpriteFrame | null)[]) {
        this.clearCup();
        if (prefab && this.holder) {
            const name = prefab.data ? prefab.data.name : '';
            let n = this.cache.get(name) ?? null;
            if (n && n.isValid) this.cache.delete(name); else n = instantiate(prefab);
            if (n.parent !== this.holder) this.holder.addChild(n);
            n.active = true;
            n.setScale(1, 1, 1);
            n.angle = 0;
            n.setPosition(0, 0, 0);
            // Cup gắn sẵn trên gốc prefab ly (refs kéo trong prefab)
            this.cupView = n.getComponent(Cup);
            if (this.cupView) this.cupView.resetToppings();
            else console.error('[Station] prefab ly thiếu component Cup: ' + n.name);
        }
        this.setRecipe(icons);
    }

    /** Gỡ ly hiện tại (nếu còn nằm trong CupAnchor): ẩn và cất vào kho; kho đã có ly cùng tên thì huỷ. */
    private clearCup() {
        const v = this.cupView;
        if (v && v.node.isValid && v.node.parent === this.holder) {
            Tween.stopAllByTarget(v.node);
            v.node.active = false;
            // Mỗi tên prefab chỉ giữ 1 ly trong kho.
            if (this.cache.has(v.node.name)) v.node.destroy(); else this.cache.set(v.node.name, v.node);
        }
        this.cupView = null;
    }

    /** Gán icon công thức (cắt theo số ô có sẵn) và bỏ trạng thái "xong" ở mọi ô. */
    private setRecipe(icons: (SpriteFrame | null)[]) {
        this.count = Math.min(icons.length, this.slots.length);
        this.view?.setRecipe(icons.slice(0, this.count) as SpriteFrame[]);
        for (let i = 0; i < this.slots.length; i++) this.setDone(i, false);
    }

    private icon(i: number) { return this.view?.icons[i] ?? null; }
    private check(i: number) { return this.view?.checks[i] ?? null; }

    /** Bật/tắt trạng thái "xong" của ô i ngay lập tức: icon xám + hiện dấu Check (không animation). */
    private setDone(i: number, on: boolean) {
        const ic = this.icon(i);
        if (ic) ic.color = on ? C.doneIconColor : Color.WHITE;
        const ck = this.check(i);
        if (!ck) return;
        kill(ck);
        ck.active = on;
        ck.setScale(this.checkScale[i], this.checkScale[i], 1);
        opacityOf(ck).opacity = 255;
    }

    /** Hiện thẻ công thức ngay (không animation) — dùng lúc vào màn. */
    showCard() {
        if (this.card) { kill(this.card); this.card.active = true; this.card.setScale(this.cardScale); }
        for (let i = 0; i < this.count; i++) { kill(this.slots[i]); this.slots[i].setScale(this.slotScale); }
    }

    /** Ẩn thẻ ngay; các ô thu về scale 0 để sẵn sàng cho playCardIn. */
    hideCard() {
        if (this.card) { kill(this.card); this.card.active = false; }
        for (const s of this.slots) { kill(s); s.setScale(0, 0, 1); }
    }

    /** Thẻ bật lên (0.25 OutBack), từng ô 0→1 bắt đầu từ 0.6·0.25, cách nhau `stagger`. */
    playCardIn(stagger: number, duration: number) {
        const c = this.card!;
        kill(c);
        c.active = true;
        c.setScale(this.cardScale.x, 0, 1);
        tween(c).to(this.cardShowDuration, { scale: this.cardScale.clone() }, { easing: backOut() }).start();
        for (let k = 0; k < this.count; k++) {
            const s = this.slots[k];
            kill(s);
            s.setScale(0, 0, 1);
            tween(s).delay(this.cardShowDuration * 0.6 + k * stagger).to(duration, { scale: this.slotScale.clone() }, { easing: backOut() }).start();
        }
    }

    /** Ly xong: từng ô phình 1.25 rồi thu về 0, thẻ gập (InBack). */
    playCardOut(stagger: number, duration: number) {
        for (let k = 0; k < this.count; k++) {
            const s = this.slots[k];
            kill(s);
            tween(s).delay(k * stagger)
                .to(duration * 0.4, { scale: new Vec3(1.25, 1.25, 1) }, { easing: quadOut })
                .to(duration * 0.6, { scale: new Vec3(0, 0, 1) }, { easing: backIn() }).start();
        }
        const c = this.card!;
        kill(c);
        tween(c).delay(Math.max(0, this.count - 1) * stagger + duration * 0.4)
            .to(this.cardHideDuration, { scale: new Vec3(this.cardScale.x, 0, 1) }, { easing: backIn() })
            .call(() => { c.active = false; }).start();
    }

    /** Topping được giữ chỗ: punch 0.3 trong 0.28 s (bỏ qua khi thẻ đang bật vào). */
    markTopping(j: number) {
        const s = this.slots[j];
        if (!s) return;
        Tween.stopAllByTag(TAG_SLOT, s);
        if (s.scale.x < 0.999) return;
        s.setScale(1, 1, 1);
        punchScale(s, new Vec3(C.markPunch, C.markPunch, 0), C.markDuration, new Vec3(1, 1, 1)).tag(TAG_SLOT).start();
    }

    /** Topping tới ly: icon xám + check pop, ô squash rồi bật lại. */
    playToppingDone(j: number) {
        const s = this.slots[j];
        if (!s) return;
        this.setDone(j, true);
        Tween.stopAllByTag(TAG_SLOT, s);
        if (s.scale.x >= 0.999) {
            tween(s)
                .to(C.doneSquashDuration, { scale: new Vec3(1 + C.doneSquash, 1 - C.doneSquash, 1) }, { easing: quadOut })
                .to(C.doneReleaseDuration, { scale: new Vec3(1, 1, 1) }, { easing: backOut(C.doneOvershoot) })
                .tag(TAG_SLOT).start();
        }
        const ck = this.check(j);
        if (!ck) return;
        const k = this.checkScale[j];
        ck.setScale(k * C.checkFrom, k * C.checkFrom, 1);
        tween(ck).to(C.checkDuration, { scale: new Vec3(k, k, 1) }, { easing: quadIn }).start();
        const op = opacityOf(ck);
        op.opacity = 0;
        tw(ck, C.checkDuration * 0.6, e => { op.opacity = Math.round(255 * e); }, quadOut).start();
    }

    /** Topping tới ly: hiện lớp topping trên ly, `strength` = hệ số squash (combo). */
    showTopping(id: string, strength: number) { this.cupView?.showTopping(id, strength); }

    /** Điểm world miệng ly — đích bay của topping (không có ly thì lấy vị trí trạm). */
    get cupMouth(): Vec3 { return this.cupView ? this.cupView.mouthWorld() : this.node.getWorldPosition(); }

    /** CupCenter = tâm hình ly trơn, không có ly thì sprite Done / đĩa. */
    get cupCenter(): Vec3 {
        const v = this.cupView;
        if (v && v.base && v.base.node.activeInHierarchy) return spriteCenterWorld(v.base);
        if (v && v.done) return spriteCenterWorld(v.done);
        return this.plate ? spriteCenterWorld(this.plate) : this.node.getWorldPosition();
    }
    /** Node gốc của ly đang ở trạm. */
    get cupRoot(): Node | null { return this.cupView ? this.cupView.node : null; }

    /** Tách ly khỏi trạm (giữ transform world), trả về cho hiệu ứng pop. Ly này không quay lại kho (bị huỷ khi giao xong). */
    detachCup(): Cup | null {
        const v = this.cupView;
        this.cupView = null;
        if (v) { Tween.stopAllByTarget(v.node); v.node.setScale(1, 1, 1); v.node.angle = 0; }
        return v;
    }

    /** Trạm trống: cất ly, ẩn thẻ, xoá số ô công thức. */
    hide() {
        this.clearCup();
        this.hideCard();
        this.count = 0;
    }
}
