import { _decorator, Component, Node, Sprite, Tween, tween, Vec3 } from 'cc';
import { backOut, kill, lerp, punchScale, quadOut, sineIn, sineInOut, sineOut, tw } from './Tw';
import { spriteAt } from './Kit';
const { ccclass, property } = _decorator;

/** Tag tween riêng cho lắc chờ và squash để dừng từng loại mà không đụng tween khác trên node ly. */
const TAG_ANTICIPATE = 7101, TAG_SQUASH = 7100;

/**
 * DemoCupView (port CupView) cho prefab ly Cup_drink_7X của project này. Tự nối theo tên node:
 * Base (ly trơn), Done (ly thành phẩm), Mouth (miệng ly), Toppings/T_<id> (lớp topping), Toppings/Deco.
 * Gắn lúc chạy (Station.show) nên không cần sửa prefab.
 * Station gọi resetToppings / showTopping / startAnticipate / stopAnticipate; Fx gọi showDone khi ly hoàn thành;
 * Serve dùng `done` để tính scale ly khi bay tới khách / quầy.
 */
@ccclass('Cup')
export class Cup extends Component {
    @property({ tooltip: 'Độ nảy (squash) của ly khi topping rơi vào (tỉ lệ scale, nhân thêm hệ số combo)' }) squash = 0.08;
    @property({ tooltip: 'Thời gian ly nảy khi nhận topping (giây)' }) squashDuration = 0.25;
    @property({ tooltip: 'Thời gian lớp topping phóng từ spawnScale lên 1 (giây, OutBack)' }) layerPopDuration = 0.3;
    @property({ tooltip: 'Scale ban đầu của lớp topping khi vừa hiện ở miệng ly (0–1)' }) spawnScale = 0.3;
    @property({ tooltip: 'Thời gian lớp topping bay từ miệng ly về chỗ (giây, OutQuad)' }) settleDuration = 0.28;
    @property({ tooltip: 'Góc lắc của ly khi chờ topping cuối (độ, lắc ±góc này)' }) anticipateAngle = 5;
    @property({ tooltip: 'Thời gian một nhịp lắc chờ (giây); nhỏ = lắc nhanh hơn' }) anticipatePeriod = 0.06;

    /** Sprite ly trơn (hiện khi đang pha). */
    base: Sprite | null = null;
    /** Sprite ly thành phẩm (hiện khi xong). */
    done: Sprite | null = null;
    /** Node đánh dấu miệng ly — đích bay của topping. */
    mouth: Node | null = null;
    /** Lớp topping theo id (từ tên node T_<id>) cùng vị trí gốc trong prefab. */
    private layers = new Map<string, { node: Node; home: Vec3 }>();
    private deco: { node: Node; home: Vec3 } | null = null;
    private inited = false;

    onLoad() { this.init(); }

    /** Nối các node con theo tên (chỉ chạy một lần; gọi được trước onLoad vì Station gắn Cup lúc chạy). */
    init() {
        if (this.inited) return;
        this.inited = true;
        this.base = spriteAt(this.node, 'Base');
        this.done = spriteAt(this.node, 'Done');
        this.mouth = this.node.getChildByName('Mouth');
        const tops = this.node.getChildByName('Toppings') ?? this.node;
        for (const c of tops.children) {
            if (c.name === 'Deco') this.deco = { node: c, home: c.position.clone() };
            else if (c.name.startsWith('T_')) this.layers.set(c.name.slice(2), { node: c, home: c.position.clone() });
        }
    }

    /** Về trạng thái ly trơn rỗng: hiện Base, ẩn Done, ẩn mọi lớp topping + Deco và đưa về vị trí gốc. */
    resetToppings() {
        this.init();
        this.stopAnticipate();
        if (this.base) this.base.node.active = true;
        if (this.done) this.done.node.active = false;
        for (const l of this.layers.values()) { kill(l.node); l.node.active = false; l.node.setPosition(l.home); l.node.setScale(1, 1, 1); }
        if (this.deco) { this.deco.node.active = false; this.deco.node.setPosition(this.deco.home); }
    }

    /** Topping tới: lớp hiện ở miệng ly, bay về chỗ (0.28 OutQuad), phóng 0.3→1 (0.3 OutBack); ly squash (k, −k). */
    showTopping(id: string, strength: number) {
        this.init();
        if (this.deco && !this.deco.node.active) this.deco.node.active = true;
        const l = this.layers.get(id);
        if (l) {
            const m = this.mouth ? this.mouth.position : l.home;
            const from = new Vec3(m.x, m.y, 0), to = l.home, n = l.node;
            kill(n);
            n.active = true;
            // Hai tween chạy song song với easing khác nhau: pt = tiến độ vị trí, st = tiến độ scale; upd() ghép cả hai.
            let pt = 0, st = 0;
            const upd = () => {
                n.setPosition(lerp(from.x, to.x, pt), lerp(from.y, to.y, pt), 0);
                const s = lerp(this.spawnScale, 1, st);
                n.setScale(s, s, 1);
            };
            upd();
            tw(n, this.settleDuration, e => { pt = e; upd(); }, quadOut).start();
            tw(n, this.layerPopDuration, e => { st = e; upd(); }, backOut()).start();
        }
        const k = this.squash * strength;
        Tween.stopAllByTag(TAG_SQUASH, this.node);
        this.node.setScale(1, 1, 1);
        punchScale(this.node, new Vec3(k, -k, 0), this.squashDuration, new Vec3(1, 1, 1)).tag(TAG_SQUASH).start();
    }

    /** Topping cuối đã giữ chỗ: lắc ±5° lặp tới khi nó tới. */
    startAnticipate() {
        this.stopAnticipate();
        const a = this.anticipateAngle, p = this.anticipatePeriod;
        tween(this.node)
            .to(p, { angle: a }, { easing: sineOut })
            .to(p * 2, { angle: -a }, { easing: sineInOut })
            .to(p, { angle: 0 }, { easing: sineIn })
            .union().repeatForever().tag(TAG_ANTICIPATE).start();
    }

    /** Dừng lắc chờ, trả góc ly về 0. */
    stopAnticipate() {
        Tween.stopAllByTag(TAG_ANTICIPATE, this.node);
        this.node.angle = 0;
    }

    /** Đổi sang ly thành phẩm: ẩn ly trơn + lớp topping + Deco, hiện Done. */
    showDone() {
        if (this.base) this.base.node.active = false;
        for (const l of this.layers.values()) l.node.active = false;
        if (this.deco) this.deco.node.active = false;
        if (this.done) this.done.node.active = true;
    }

    /** Vị trí world của miệng ly (không có Mouth thì lấy gốc ly). */
    mouthWorld(out = new Vec3()): Vec3 { return (this.mouth ?? this.node).getWorldPosition(out); }
}
