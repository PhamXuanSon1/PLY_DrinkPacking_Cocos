import { _decorator, Component, Node, Sprite, UITransform, Vec3 } from 'cc';
import { DrinkDef } from './NDData';
import { NDServeQueue } from './NDServeQueue';
import { Claim, NDCustomers } from './NDCustomers';
import { NDFx } from './NDFx';
import { NDCup } from './NDCup';
import { px2world, sfx, FxType } from './NDKit';
const { ccclass, property } = _decorator;

interface Hold { fly: Node; drink: DrinkDef; value: number; }

/** DemoServe (port DrinkServe): ly xong -> khách đang chờ đúng món; không ai nhận thì đỗ quầy; quầy đầy thì lơ lửng chờ. */
@ccclass('NDServe')
export class NDServe extends Component {
    @property(NDServeQueue) queue: NDServeQueue | null = null;
    @property(NDCustomers) customers: NDCustomers | null = null;
    @property(NDFx) fx: NDFx | null = null;
    @property customerDrinkScale = 1;
    @property settleTimeout = 4;
    @property({ tooltip: 'ly lơ lửng khi quầy đầy: nhấc lên (px Board)' }) overflowLift = 80;

    ended: () => boolean = () => false;
    checkMoves: () => void = () => { };
    releaseHeld: () => void = () => { };
    hasHeld: () => boolean = () => false;

    private routing = 0;
    private settleTime = 0;
    private wasSettling = false;
    private holds: Hold[] = [];

    get settling() { return !!this.customers && this.customers.settling && this.settleTime < this.settleTimeout; }

    init() { this.customers!.onReady = () => this.checkServeQueue(); }

    update(dt: number) {
        if (!this.customers || this.ended()) return;
        this.settleTime = this.customers.settling ? this.settleTime + dt : 0;
        const s = this.settling;
        this.releaseHeld();
        if (this.hasHeld() || (this.wasSettling && !s)) this.checkMoves();
        this.wasSettling = s;
        for (const h of this.holds.slice()) {
            const claim = this.customers.tryClaim(h.drink);
            if (claim) { this.holds.splice(this.holds.indexOf(h), 1); this.flyToCustomer(h.fly, claim, h.value); continue; }
            const slot = this.queue!.freeIndex();
            if (slot >= 0) { this.holds.splice(this.holds.indexOf(h), 1); this.park(h.fly, h.drink, h.value, slot); }
        }
    }

    blocked(drink: DrinkDef) {
        return this.queue!.freeCount() - this.routing <= 0 && !this.customers!.frontWants(drink);
    }

    leaving() { this.routing++; }

    route(fly: Node, drink: DrinkDef, value: number) {
        this.routing = Math.max(0, this.routing - 1);
        if (this.ended()) return;
        const claim = this.customers!.tryClaim(drink);
        if (claim) { this.flyToCustomer(fly, claim, value); return; }
        const slot = this.queue!.freeIndex();
        if (slot < 0) { this.overflow(fly, drink, value); return; }
        this.park(fly, drink, value, slot);
    }

    /** scale để chiều cao (world) sprite Done của ly = height */
    private fitScale(fly: Node, height: number): number {
        const done = fly.getComponentInChildren(NDCup)?.done ?? fly.getComponentInChildren(Sprite);
        if (!done) return fly.scale.x;
        const ui = done.node.getComponent(UITransform)!;
        const h = ui.height * Math.abs(done.node.worldScale.y);
        return fly.scale.x * height / Math.max(1e-4, h);
    }

    private toFx(fly: Node) { if (fly.parent !== this.fx!.node) fly.setParent(this.fx!.node, true); }

    private overflow(fly: Node, drink: DrinkDef, value: number) {
        const p = fly.getWorldPosition();
        this.fx!.flyTile(fly, new Vec3(p.x, p.y + px2world(this.overflowLift), p.z), fly.scale.clone(), true, () => this.holds.push({ fly, drink, value }));
    }

    private park(fly: Node, drink: DrinkDef, value: number, slot: number) {
        const q = this.queue!;
        q.reserve(slot, drink, value);
        this.toFx(fly);
        const scale = this.fitScale(fly, q.drinkHeight);
        const seat = q.seat(slot);
        const target = new Vec3(seat.x, seat.y + q.drinkHeight / 2, seat.z);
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

    private deliver(claim: Claim, value: number) {
        if (this.ended()) return;
        const done = this.customers!.deliver(claim, value);
        sfx(done ? FxType.LandEnd : FxType.LandNormal);
        if (done) sfx(FxType.OrderComplete);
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
