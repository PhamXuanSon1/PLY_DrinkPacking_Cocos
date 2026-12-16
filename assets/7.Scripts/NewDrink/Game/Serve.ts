import { _decorator, Component, Node, Sprite, UITransform, Vec3 } from 'cc';
import { DrinkDef } from './Data';
import { ServeQueue } from './ServeQueue';
import { Claim, Customers, SpotLeft, SpotRight } from './Customers';
import { Fx } from './Fx';
import { Cup } from './Cup';
import { px2world, sfx, FxType } from './Kit';
const { ccclass, property } = _decorator;

/** Ly thành phẩm đang lơ lửng chờ (quầy đầy, chưa khách nhận): node bay, món, giá trị xu. */
interface Hold { fly: Node; drink: DrinkDef; value: number; }

/**
 * DemoServe (port DrinkServe): ly xong -> khách đang chờ đúng món; không ai nhận thì đỗ quầy; quầy đầy thì lơ lửng chờ.
 * Vị trí trong scene: component trong bàn chơi (Game.serve và Board.serve trỏ tới), trỏ tới ServeQueue (quầy), Customers, Fx.
 * Board gọi blocked() / leaving() / route() khi ly hoàn thành; Game nối callback ended / checkMoves; Board nối releaseHeld / hasHeld.
 * Mỗi frame: thử giải phóng ly bị giữ ở trạm (releaseHeld) và đưa ly lơ lửng tới khách / ô quầy vừa trống.
 */
@ccclass('Serve')
export class Serve extends Component {
    @property({ type: ServeQueue, tooltip: 'Quầy đỗ ly (ServeQueue): ly xong chưa có khách nhận thì đỗ ở đây' }) queue: ServeQueue | null = null;
    @property({ type: Customers, tooltip: 'Hàng khách nhận ly (trống = Game tự tìm)' }) customers: Customers | null = null;
    @property({ type: Fx, tooltip: 'Lớp hiệu ứng: ly bay, vệt ly, nảy khi đáp' }) fx: Fx | null = null;
    @property({ tooltip: 'Hệ số scale ly khi bay tới khách (nhân với cỡ ô món của khách); 1 = vừa khít' }) customerDrinkScale = 1;
    @property({ tooltip: 'Thời gian tối đa coi khách là "đang ổn định" khi kiểm tra kẹt (giây); quá thì vẫn xét thua' }) settleTimeout = 4;
    @property({ tooltip: 'Ly lơ lửng khi quầy đầy: nhấc lên bấy nhiêu (px Board)' }) overflowLift = 80;

    /** Game gán: game đã kết thúc chưa. */
    ended: () => boolean = () => false;
    /** Game gán: kiểm tra kẹt. */
    checkMoves: () => void = () => { };
    /** Board gán: cho ly bị giữ ở trạm đi tiếp nếu đã có chỗ. */
    releaseHeld: () => void = () => { };
    /** Board gán: còn trạm giữ ly không. */
    hasHeld: () => boolean = () => false;
    /** Game gán: đuổi khách hết giờ mà quầy không đủ chỗ trả ly (DemoLoseReason.ServeFull) -> thua. */
    onServeFull: () => void = () => { };

    /** Số ly đã rời trạm nhưng chưa tới route() (đang pop) — coi như đã chiếm trước 1 ô quầy. */
    private routing = 0;
    /** Thời gian khách liên tục ở trạng thái settling (giây), dùng để cắt bởi settleTimeout. */
    private settleTime = 0;
    private wasSettling = false;
    /** Ly đang lơ lửng chờ chỗ. */
    private holds: Hold[] = [];

    /** Khách đang di chuyển / nhận ly (chưa quá settleTimeout) — Game hoãn tính kẹt trong lúc này. */
    get settling() { return !!this.customers && this.customers.settling && this.settleTime < this.settleTimeout; }

    /** Nối Customers.onReady: khách mới sẵn sàng thì xét ly đang đỗ trên quầy. */
    init() { this.customers!.onReady = () => this.checkServeQueue(); }

    update(dt: number) {
        if (!this.customers || this.ended()) return;
        this.tryKick(SpotRight);
        this.tryKick(SpotLeft);
        this.settleTime = this.customers.settling ? this.settleTime + dt : 0;
        const s = this.settling;
        this.releaseHeld();
        // Vừa hết settling (hoặc còn ly bị giữ) thì kiểm tra kẹt lại, vì Game đã bỏ qua lúc khách đang di chuyển.
        if (this.hasHeld() || (this.wasSettling && !s)) this.checkMoves();
        this.wasSettling = s;
        // Ly lơ lửng: ưu tiên khách nhận, không thì đỗ vào ô quầy vừa trống.
        for (const h of this.holds.slice()) {
            const claim = this.customers.tryClaim(h.drink);
            if (claim) { this.holds.splice(this.holds.indexOf(h), 1); this.flyToCustomer(h.fly, claim, h.value); continue; }
            const slot = this.queue!.freeIndex();
            if (slot >= 0) { this.holds.splice(this.holds.indexOf(h), 1); this.park(h.fly, h.drink, h.value, slot); }
        }
    }

    /** Ly `drink` chưa giao được: quầy hết chỗ (trừ cả ly đang trên đường) và không khách nào đang muốn món này. */
    blocked(drink: DrinkDef) {
        return this.queue!.freeCount() - this.routing <= 0 && !this.customers!.frontWants(drink);
    }

    /** Board báo 1 ly bắt đầu rời trạm (giữ trước chỗ cho tới khi route()). */
    leaving() { this.routing++; }

    /**
     * Giao ly thành phẩm (node `fly`): có khách nhận thì bay tới khách; không thì đỗ ô quầy trống trái nhất;
     * quầy đầy thì nhấc lên lơ lửng (overflow) chờ trong update(). `value` = số xu của ly.
     */
    route(fly: Node, drink: DrinkDef, value: number) {
        this.routing = Math.max(0, this.routing - 1);
        if (this.ended()) return;
        const claim = this.customers!.tryClaim(drink);
        if (claim) { this.flyToCustomer(fly, claim, value); return; }
        const slot = this.queue!.freeIndex();
        if (slot < 0) { this.overflow(fly, drink, value); return; }
        this.park(fly, drink, value, slot);
    }

    /** Cùng một cách đo phần ảnh nhìn thấy cho prefab Cup và sprite FlyDrink trả về từ khách. */
    private drinkBounds(fly: Node): { center: Vec3; height: number } | null {
        const sprite = fly.getComponent(Cup)?.done ?? fly.getComponentInChildren(Sprite);
        const ui = sprite?.node.getComponent(UITransform);
        const frame = sprite?.spriteFrame;
        if (!sprite || !ui || !frame) return null;
        const raw = !sprite.trim;
        const original = frame.originalSize;
        const height = ui.height * (raw ? frame.rect.height / Math.max(1, original.height) : 1);
        const x = (0.5 - ui.anchorX) * ui.width + (raw ? frame.offset.x * ui.width / Math.max(1, original.width) : 0);
        const y = (0.5 - ui.anchorY) * ui.height + (raw ? frame.offset.y * ui.height / Math.max(1, original.height) : 0);
        return {
            center: ui.convertToWorldSpaceAR(new Vec3(x, y, 0)),
            height: height * Math.abs(sprite.node.worldScale.y),
        };
    }

    /** Scale cho node bay để phần hình ly nhìn thấy cao đúng height (world). */
    private fitScale(fly: Node, height: number): number {
        const bounds = this.drinkBounds(fly);
        return bounds ? fly.scale.x * height / Math.max(1e-4, bounds.height) : fly.scale.x;
    }

    /** Đưa node bay sang lớp Fx (giữ transform world) để vẽ trên mọi thứ khi bay. */
    private toFx(fly: Node) { if (fly.parent !== this.fx!.node) fly.setParent(this.fx!.node, true); }

    /** Quầy đầy: nhấc ly lên overflowLift px Board rồi đưa vào danh sách lơ lửng chờ. */
    private overflow(fly: Node, drink: DrinkDef, value: number) {
        const p = fly.getWorldPosition();
        this.fx!.flyTile(fly, new Vec3(p.x, p.y + px2world(this.overflowLift), p.z), fly.scale.clone(), true, () => this.holds.push({ fly, drink, value }));
    }

    /**
     * Đỗ ly vào ô quầy `slot`: giữ chỗ ngay, bay tới "ghế" ô (đáy ô + nửa chiều cao ly) với scale vừa drinkHeight.
     * Đáp xong mà có khách vừa cần món này thì nhảy luôn sang khách sau landDuration.
     */
    private park(fly: Node, drink: DrinkDef, value: number, slot: number) {
        const q = this.queue!;
        q.reserve(slot, drink, value);
        this.toFx(fly);
        const scale = this.fitScale(fly, q.drinkHeight);
        const seat = q.seat(slot);
        const target = new Vec3(seat.x, seat.y + q.drinkHeight / 2, seat.z);
        // Sprite Done có thể lệch tâm trong prefab; bù cả offset và khoảng trong suốt để đáy ly nằm trên quầy.
        const bounds = this.drinkBounds(fly);
        if (bounds) {
            const ratio = scale / Math.max(1e-4, fly.scale.x);
            const origin = fly.worldPosition;
            target.x -= (bounds.center.x - origin.x) * ratio;
            target.y -= (bounds.center.y - origin.y) * ratio;
        }
        this.fx!.flyTile(fly, target, new Vec3(scale, scale, 1), false, () => {
            q.place(slot, fly);
            this.fx!.landPunchNode(fly);
            sfx(FxType.LandNormal);
            const late = this.customers!.tryClaim(drink);
            if (!late) return;
            const v = q.getValue(slot);
            const t = q.take(slot);
            this.scheduleOnce(() => { if (t) this.flyToCustomer(t, late, v, true); }, this.fx!.landDuration);
        });
    }

    /**
     * Bay ly tới ô món của khách đã nhận (claim) kèm vệt; tới nơi huỷ node bay và giao (deliver).
     * jump = true: ly nhảy từ quầy sang khách (thêm âm ItemJump).
     */
    private flyToCustomer(fly: Node, claim: Claim, value: number, jump = false) {
        if (jump) sfx(FxType.ItemJump);
        this.toFx(fly);
        const c = this.customers!;
        const fit = this.fitScale(fly, c.itemSize(claim)) * this.customerDrinkScale;
        const trail = this.fx!.attachDrinkTrail(fly);
        this.fx!.flyTile(fly, c.targetOf(claim), new Vec3(fit, fit, 1), false, () => {
            this.fx!.endDrinkTrail(trail, fly);
            fly.destroy();
            this.deliver(claim, value);
        });
    }

    /** Khách nhận ly: cộng xu, âm thanh (đủ món -> OrderComplete), rồi kiểm tra kẹt. */
    private deliver(claim: Claim, value: number) {
        if (this.ended()) return;
        const done = this.customers!.deliver(claim, value);
        sfx(done ? FxType.LandEnd : FxType.LandNormal);
        if (done) sfx(FxType.OrderComplete);
        this.checkMoves();
    }

    /**
     * TryKick (DemoServe): khách hết giờ chờ (VIP festival) và không còn ly bay tới thì bỏ đi, order xếp lại cuối hàng;
     * các ly khách đã nhận bay từ bong bóng order về ô quầy trống. Quầy không đủ chỗ: đợi ly đang về, không thì thua.
     */
    private tryKick(spot: number) {
        const c = this.customers!, q = this.queue!;
        const a = c.at(spot);
        if (!c.canKick(a)) return;
        const served = c.servedIndices(a);
        if (served.length > q.freeCount() - this.routing) {
            if (this.routing > 0 || q.hasIncoming) return;
            this.onServeFull();
            return;
        }
        const drops = served.map(i => {
            const claim: Claim = { customer: a, index: i, drink: a.orders[i] };
            return { drink: a.orders[i], value: a.values[i], from: c.targetOf(claim) };
        });
        c.kick(a);
        for (const d of drops) {
            const slot = q.freeIndex();
            if (slot < 0) break;
            const fly = this.fx!.makeDrinkFly(c.fullOf(d.drink), d.from, q.drinkHeight);
            this.park(fly, d.drink, d.value, slot);
        }
        this.checkMoves();
    }

    /** Khách mới sẵn sàng: ly đang đỗ mà khách muốn thì nhảy sang khách. */
    checkServeQueue() {
        if (this.ended()) return;
        const q = this.queue!;
        for (let i = 0; i < q.capacity; i++) {
            const drink = q.getArrived(i);
            if (!drink) continue;
            const claim = this.customers!.tryClaim(drink);
            if (!claim) continue;
            const v = q.getValue(i);
            const t = q.take(i);
            if (t) this.flyToCustomer(t, claim, v);
        }
    }
}
