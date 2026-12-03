import { _decorator, CCFloat, Color, Component, instantiate, JsonAsset, Node, Prefab, Sprite, SpriteFrame, Vec3 } from 'cc';
import { DrinkDef } from './NDData';
import { Mood, NDCustomerView } from './NDCustomerView';
import { OrderPanelView } from '../OrderPanelView';
import { NDFx } from './NDFx';
import { quadOut, sineInOut, sineOut } from './NDTw';
import { newNode, playHappyVoice, px2world, sfx, FxType } from './NDKit';
const { ccclass, property } = _decorator;

export const SpotRight = 0, SpotLeft = 1;

export class Active {
    spot = -1;
    ready = false;
    delivered = 0;
    leaving = false;
    angry = false;
    served: boolean[];
    claimed: boolean[];
    values: number[];
    constructor(public visual: NDCustomerView, public prefab: string, public orders: DrinkDef[]) {
        this.served = orders.map(() => false);
        this.claimed = orders.map(() => false);
        this.values = orders.map(() => 0);
    }
    get openCount() { let n = 0; for (let i = 0; i < this.orders.length; i++) if (!this.served[i] && !this.claimed[i]) n++; return n; }
    get hasIncoming() { return this.orders.some((_, i) => this.claimed[i] && !this.served[i]); }
    get progress() { let n = 0; for (let i = 0; i < this.orders.length; i++) if (this.served[i] || this.claimed[i]) n++; return n; }
}

export interface Claim { customer: Active; index: number; drink: DrinkDef; }

/**
 * CustomerQueue (port DemoCustomerQueue) trên node CustomerArea của scene.
 * Vị trí / scale từng chỗ lấy từ chính các node chỗ đứng (Spot_Right, Queue/Spot_Left, Queue/Wait_1, Queue/Wait_2) mà
 * tool Drink Customer Frame đặt theo game gốc — sửa trong editor là runtime theo. Khách chạy trong node con "Crowd"
 * (vẽ dưới 2 bong bóng order). Khách đặt sẵn trong các chỗ đứng (Map Composer bake) được nhận làm khách đầu tiên,
 * thiếu mới instantiate prefab.
 */
@ccclass('NDCustomers')
export class NDCustomers extends Component {
    @property({ type: [Prefab], tooltip: 'các prefab khách (Customer_*) để random (Map Composer: Khách random)' }) prefabs: Prefab[] = [];
    @property({ type: [Prefab], tooltip: 'khách level chỉ định nhưng không có trong danh sách random (Bake level tự điền, không random)' }) levelPrefabs: Prefab[] = [];
    @property({ type: [Node], tooltip: 'chỗ đứng theo thứ tự Right, Left, Wait_1, Wait_2' }) spots: Node[] = [];
    @property(OrderPanelView) panelRight: OrderPanelView | null = null;
    @property(OrderPanelView) panelLeft: OrderPanelView | null = null;
    @property(NDFx) fx: NDFx | null = null;
    @property({ type: JsonAsset, tooltip: 'customers.json (giới tính từng khách -> giọng vui / giận)' }) customerData: JsonAsset | null = null;
    @property({ type: [CCFloat], tooltip: 'độ sáng từng chỗ (game gốc: 1, 1, 0.82, 0.70)' }) anchorTints: number[] = [1, 1, 0.82, 0.7];
    @property({ tooltip: 'chỗ chờ tối thêm (gốc 0.85)' }) queueDarken = 0.85;
    @property({ tooltip: 'khách mới bước vào từ bên trái bao xa (px Board)' }) enterOffset = 250;
    @property walkDuration = 0.45;
    @property introQueueStagger = 0.2;
    @property stepDuration = 0.22;
    @property stepSquash = 0.1;
    @property({ tooltip: 'tốc độ đi ra (px Board / s)' }) leaveSpeed = 220;
    @property leaveTint = 0.55;
    @property leaveScale = 0.85;
    @property leaveScaleAt = 0.3;
    @property leaveDelay = 0.35;
    @property receiveBeats = 1;
    @property receiveSquash = 0.06;
    @property receiveBeatDuration = 0.22;
    @property receiveHappyTime = 0.6;

    onReady: () => void = () => { };
    onAllDone: () => void = () => { };
    running: () => boolean = () => true;
    fullOf: (d: DrinkDef) => SpriteFrame | null = () => null;
    /** mép phải màn hình (world x), NDGame gán theo camera */
    rightEdge: () => number = () => 1e4;

    slots: (Active | null)[] = [null, null, null, null];
    doneCount = 0;
    private crowd: Node | null = null;
    private data: DrinkDef[][] = [];
    private looks: string[] = [];
    private nextData = 0;
    private intro = false;
    private pos: Vec3[] = [];
    private scales: number[] = [];
    private tints: Color[] = [];
    private pools = new Map<string, Node[]>();
    private busy: Active[] = [];
    private baked: Node[] = [];

    get total() { return this.data.length; }

    onLoad() {
        this.crowd = this.node.getChildByName('Crowd') ?? newNode(this.node, 'Crowd');
        // Crowd vẽ ngay sau các chỗ đứng (Queue, Spot_Right), dưới bong bóng order + bong bóng chat.
        // Panel / chat nằm trong node con (PanelRight/OrderPanel...) nên so theo node con trực tiếp của CustomerArea.
        const top = (n: Node | null) => { while (n && n.parent && n.parent !== this.node) n = n.parent; return n && n.parent === this.node ? n : null; };
        let after = -1;
        for (const s of this.spots) { const t = top(s); if (t && t !== this.crowd) after = Math.max(after, t.getSiblingIndex()); }
        let before = this.node.children.length;
        for (const p of [this.panelRight?.node, this.panelLeft?.node]) { const t = top(p ?? null); if (t && t !== this.crowd) before = Math.min(before, t.getSiblingIndex()); }
        const want = Math.min(after + 1, before);
        this.crowd.setSiblingIndex(Math.max(0, want > this.crowd.getSiblingIndex() ? want - 1 : want));
        const tmp = new Vec3();
        this.pos = this.spots.map(s => this.crowd!.inverseTransformPoint(new Vec3(), s.getWorldPosition(tmp)));
        const cs = Math.abs(this.crowd.worldScale.x) || 1;
        this.scales = this.spots.map(s => Math.abs(s.worldScale.x) / cs);
        this.tints = this.anchorTints.map((t, i) => {
            const v = Math.round(255 * t * (i > 1 ? this.queueDarken : 1));
            return new Color(v, v, v, 255);
        });
        // khách đặt sẵn trong chỗ đứng: nhận làm khách đầu tiên theo đúng chỗ
        for (const s of this.spots) {
            for (const c of s.children.slice()) {
                if (!c.getComponent(NDCustomerView) && !c.getComponentInChildren(Sprite)) continue;
                for (const sp of c.getComponentsInChildren(Sprite)) sp.color = Color.WHITE; // bỏ tint editor, runtime tự tint
                if (!c.getComponent(NDCustomerView)) c.addComponent(NDCustomerView);
                c.setParent(this.crowd, false);
                c.active = false;
                this.baked.push(c);
            }
        }
    }

    at(spot: number) { return this.slots[spot]; }

    /** looks[i] = tên prefab khách i (Map Composer), '' = ngẫu nhiên. */
    init(customers: DrinkDef[][], looks: string[] = []) {
        this.data = customers.map(c => c.slice());
        this.looks = looks.slice();
        this.nextData = 0;
        this.doneCount = 0;
        for (const a of this.busy.slice()) this.release(a);
        this.slots = [null, null, null, null];
        this.panelRight?.clear();
        this.panelLeft?.clear();
        this.intro = true;
        this.fillTail();
        this.intro = false;
        // khách bake dư -> pool; khách ngoài danh sách (vd. còn sót từ map cũ) thì bỏ hẳn
        const known = this.prefabs.concat(this.levelPrefabs).filter(p => !!p).map(p => p.data.name as string);
        for (const n of this.baked) {
            if (!known.length || known.indexOf(n.name) >= 0) this.pool(n.name).push(n);
            else n.destroy();
        }
        this.baked = [];
    }

    private pool(name: string) {
        let p = this.pools.get(name);
        if (!p) { p = []; this.pools.set(name, p); }
        return p;
    }

    /** độ dài px Board -> độ dài local Crowd */
    private pxLocal(v: number) { return px2world(v) / (Math.abs(this.crowd!.worldScale.x) || 1); }

    private hasWaiting() { return this.nextData < this.data.length || !!this.slots[2] || !!this.slots[3]; }

    get allHome() { return this.slots.every(s => !s) && this.busy.length === 0; }

    get settling() {
        for (const s of [SpotRight, SpotLeft]) {
            const a = this.slots[s];
            if (!a || a.leaving) { if (this.hasWaiting()) return true; continue; }
            if (!a.ready || a.hasIncoming) return true;
        }
        return false;
    }

    private spawn(orders: DrinkDef[], spot: number, look = ''): Active {
        let node: Node | null = null;
        const names = this.prefabs.filter(p => !!p).map(p => p.data.name as string);
        const known = names.concat(this.levelPrefabs.filter(p => !!p).map(p => p.data.name as string));
        const want = look && known.indexOf(look) >= 0 ? look : '';
        // ưu tiên khách bake sẵn ở đúng chỗ (theo thứ tự chỗ đứng; level chọn khách thì phải đúng prefab), rồi pool, rồi prefab
        if (this.intro && this.baked.length) {
            // khách đặt sẵn chỉ được dùng khi nằm trong danh sách random (prefabs) hoặc đúng khách level chỉ định
            const k = want ? this.baked.findIndex(n => n.name === want)
                : names.length ? this.baked.findIndex(n => names.indexOf(n.name) >= 0) : 0;
            if (k >= 0) node = this.baked.splice(k, 1)[0];
        }
        if (!node) {
            const used = new Set(this.busy.map(a => a.prefab));
            const fresh = names.filter(n => !used.has(n));
            const list = fresh.length ? fresh : names;
            const name = want || list[Math.floor(Math.random() * list.length)];
            node = this.pool(name).pop() ?? null;
            if (!node) {
                const pf = this.prefabs.find(p => p && p.data.name === name) ?? this.levelPrefabs.find(p => p && p.data.name === name);
                node = pf ? instantiate(pf) : new Node('Customer');
            }
        }
        node.setParent(this.crowd);
        const v = node.getComponent(NDCustomerView) ?? node.addComponent(NDCustomerView);
        const a = new Active(v, node.name, orders);
        this.busy.push(a);
        return a;
    }

    private release(a: Active) {
        const i = this.busy.indexOf(a);
        if (i >= 0) this.busy.splice(i, 1);
        a.visual.unscheduleAllCallbacks();
        a.visual.stopWalk();
        a.visual.stopAnim();
        a.visual.killTint();
        a.visual.node.active = false;
        this.pool(a.prefab).push(a.visual.node);
    }

    private fillTail() {
        for (let i = 0; i < this.slots.length; i++) {
            if (this.slots[i] || this.nextData >= this.data.length || !this.spots[i]) continue;
            const a = this.spawn(this.data[this.nextData], i, this.looks[this.nextData] || '');
            this.slots[i] = a;
            this.nextData++;
            const v = a.visual;
            v.node.active = true;
            v.stopAnim();
            v.setMood(Mood.Normal);
            const p = this.pos[i];
            v.node.setPosition(p.x - this.pxLocal(this.enterOffset), p.y, 0);
            v.node.setScale(this.scales[i], this.scales[i], 1);
            v.setBaseScale(v.node.scale);
            v.setTint(this.tints[i]);
            if (this.intro) this.introWalk(a, i); else this.moveTo(a, i);
        }
        this.sortOrder();
    }

    private introWalk(a: Active, spot: number) {
        const v = a.visual;
        let delay = 0;
        if (spot === SpotRight) {
            const p = this.pos[SpotLeft];
            v.node.setPosition(p.x - this.pxLocal(this.enterOffset), p.y, 0);
            v.node.setScale(this.scales[SpotLeft], this.scales[SpotLeft], 1);
            v.setTint(this.tints[SpotLeft]);
        } else if (spot === SpotLeft) delay = this.walkDuration;
        else delay = this.walkDuration * 2 + (spot - 2) * this.introQueueStagger;
        const go = () => {
            if (this.slots[spot] !== a) return;
            v.node.active = true;
            if (spot === SpotRight) this.moveTo(a, spot, this.walkDuration * 2, sineOut);
            else this.moveTo(a, spot);
        };
        if (delay <= 0) { go(); return; }
        v.node.active = false;
        this.scheduleOnce(go, delay);
    }

    private moveTo(a: Active, spot: number, duration = this.walkDuration, ease = quadOut) {
        const from = a.spot;
        a.spot = spot;
        if (from === SpotLeft && spot === SpotRight) { a.ready = false; this.panelLeft?.close(); }
        const v = a.visual;
        this.sortOrder();
        v.tintTo(this.tints[spot], duration);
        const sc = this.scales[spot];
        v.walk(this.pos[spot].clone(), new Vec3(sc, sc, 1), duration, ease, 1, this.stepDuration, this.stepSquash, () => {
            if (a.spot !== spot || a.leaving) return;
            v.setBaseScale(new Vec3(sc, sc, 1));
            v.playIdle();
            this.onArrived(a, from);
        });
    }

    panelOf(spot: number) { return spot === SpotRight ? this.panelRight : spot === SpotLeft ? this.panelLeft : null; }

    /** 2 bong bóng order luôn cùng cỡ: theo số món lớn nhất của khách đang đứng ở 2 chỗ trước quầy. */
    private syncPanels() {
        let k = 1;
        for (const s of [SpotRight, SpotLeft]) {
            const a = this.slots[s];
            if (a && !a.leaving) k = Math.max(k, Math.min(4, a.orders.length));
        }
        this.panelRight?.setSizeCount(k);
        this.panelLeft?.setSizeCount(k);
    }

    private onArrived(a: Active, from: number) {
        const panel = this.panelOf(a.spot);
        if (!panel) return;
        const transfer = from === SpotLeft && a.spot === SpotRight;
        this.syncPanels();
        panel.open(a.orders.map(o => this.fullOf(o)), a.served, transfer, () => {
            if (this.slots[a.spot] === a && !a.ready && !a.leaving) { a.ready = true; this.onReady(); }
        });
    }

    /** Thứ tự vẽ: đang đi ra < spot 3 < spot 2 < spot 1 < spot 0. */
    private sortOrder() {
        const order = (a: Active) => a.leaving ? 1 : 7 - a.spot;
        const list = this.busy.slice().sort((x, y) => order(x) - order(y));
        list.forEach((a, i) => a.visual.node.setSiblingIndex(i));
    }

    tryClaim(drink: DrinkDef): Claim | null {
        let best: Claim | null = null, bestOpen = Infinity;
        for (const s of [SpotLeft, SpotRight]) {
            const a = this.slots[s];
            if (!a || !a.ready) continue;
            const idx = a.orders.findIndex((o, i) => !a.served[i] && !a.claimed[i] && o.id === drink.id);
            if (idx < 0) continue;
            if (a.openCount < bestOpen) { bestOpen = a.openCount; best = { customer: a, index: idx, drink }; }
        }
        if (best) best.customer.claimed[best.index] = true;
        return best;
    }

    frontWants(drink: DrinkDef): boolean {
        for (const s of [SpotRight, SpotLeft]) {
            const a = this.slots[s];
            if (a && a.ready && a.orders.some((o, i) => !a.served[i] && !a.claimed[i] && o.id === drink.id)) return true;
        }
        return false;
    }

    targetOf(c: Claim, out = new Vec3()): Vec3 {
        const panel = this.panelOf(c.customer.spot);
        if (panel && panel.node.active) return panel.itemCenter(c.index, out);
        const b = c.customer.visual.bodyBounds();
        return out.set(b.cx, b.cy, 0);
    }

    itemSize(c: Claim): number {
        const panel = this.panelOf(c.customer.spot);
        return panel && panel.node.active ? panel.itemSize : px2world(50);
    }

    deliver(c: Claim, value: number): boolean {
        const a = c.customer;
        a.served[c.index] = true;
        a.values[c.index] = value;
        a.delivered++;
        if (a.ready) this.panelOf(a.spot)?.markServed(c.index);
        const v = a.visual;
        if (a.ready) {
            v.setMood(Mood.Happy);
            v.playUrge(this.receiveBeats, this.receiveSquash, this.receiveBeatDuration);
            v.unscheduleAllCallbacks();
            v.scheduleOnce(() => {
                if (a.ready && a.delivered < a.orders.length) v.setMood(a.angry ? Mood.Angry : Mood.Normal);
            }, this.receiveHappyTime);
        }
        if (a.delivered < a.orders.length) return false;
        a.leaving = true;
        const b = v.bodyBounds();
        this.fx?.hearts(new Vec3(b.cx, b.maxY - b.h * 0.08, 0));
        playHappyVoice(this.genderOf(a));
        this.scheduleOnce(() => this.leave(a, true), this.leaveDelay);
        return true;
    }

    private leave(a: Active, done: boolean) {
        a.ready = false;
        a.leaving = true;
        if (a.spot >= 0 && this.slots[a.spot] === a) this.slots[a.spot] = null;
        this.panelOf(a.spot)?.close();
        const v = a.visual;
        v.setMood(done ? Mood.Happy : Mood.Angry);
        v.killTint();
        v.stopAnim();
        v.stopWalk();
        this.sortOrder();
        const b = v.bodyBounds();
        const distW = Math.max(px2world(10), this.rightEdge() - b.minX + b.w * 0.1);
        const duration = distW / px2world(this.leaveSpeed);
        const t = Math.round(255 * this.leaveTint);
        v.tintTo(new Color(t, t, t, 255), duration * 0.3);
        const p = v.node.position, s = v.node.scale;
        const dx = distW / (Math.abs(this.crowd!.worldScale.x) || 1);
        v.walk(new Vec3(p.x + dx, p.y, 0), new Vec3(s.x * this.leaveScale, s.y * this.leaveScale, 1), duration, sineInOut, this.leaveScaleAt, this.stepDuration, this.stepSquash, () => {
            v.setMood(Mood.Normal);
            this.release(a);
            this.fillTail();
        });
        if (done) this.doneCount++;
        if (done && this.doneCount >= this.total) this.onAllDone();
        this.compact();
    }

    private compact() {
        for (let i = 0; i < this.slots.length; i++) {
            if (this.slots[i]) continue;
            let j = i + 1;
            while (j < this.slots.length && !this.slots[j]) j++;
            if (j >= this.slots.length) continue;
            if (j <= SpotLeft && !this.hasWaiting()) break;
            const a = this.slots[j]!;
            this.slots[i] = a;
            this.slots[j] = null;
            this.moveTo(a, i);
        }
        this.fillTail();
    }

    /** Cho NDChat: nhún giục + đổi mặt. */
    speak(a: Active, angry: boolean, beats: number, squash: number, beatDuration: number) {
        if (angry) a.visual.setMood(Mood.Angry);
        a.visual.playUrge(beats, squash, beatDuration);
    }

    private genders: Map<string, number> | null = null;

    /** Giới tính khách (1 nam, 2 nữ, 0 không rõ): NDCustomerView.gender, không có thì tra customers.json theo tên prefab. */
    genderOf(a: Active): number {
        if (a.visual.gender > 0) return a.visual.gender;
        if (!this.genders) {
            this.genders = new Map();
            const regions = (this.customerData?.json as { regions?: { vip?: { prefab?: string; gender?: number }; customers?: { prefab?: string; gender?: number }[] }[] } | undefined)?.regions ?? [];
            for (const r of regions) for (const c of [...(r.customers ?? []), ...(r.vip ? [r.vip] : [])]) if (c.prefab) this.genders.set(c.prefab, c.gender ?? 0);
        }
        const name = (a.prefab || a.visual.node.name).replace(/^Customer_/, '');
        return this.genders.get(name) ?? 0;
    }
}
