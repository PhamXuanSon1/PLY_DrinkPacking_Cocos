import { _decorator, CCFloat, Color, Component, instantiate, JsonAsset, Node, Prefab, Sprite, SpriteFrame, Vec3 } from 'cc';
import { DrinkDef } from './Data';
import { Mood, CustomerView } from './CustomerView';
import { OrderPanelView } from '../OrderPanelView';
import { Fx } from './Fx';
import { quadOut, sineInOut, sineOut } from './Tw';
import { newNode, playHappyVoice, px2world } from './Kit';
const { ccclass, property } = _decorator;

/** Chỉ số chỗ đứng: 0 = trước quầy bên phải (Spot_Right), 1 = trước quầy bên trái (Spot_Left); 2, 3 = chỗ chờ Wait_1, Wait_2. */
export const SpotRight = 0, SpotLeft = 1;

/**
 * Một khách đang có mặt (đang đi / đứng / đi ra): node hiển thị + danh sách món order và trạng thái từng món.
 * Món i: claimed[i] = đã có ly đang bay tới (Serve giữ chỗ), served[i] = đã giao xong.
 */
export class Active {
    /** chỗ đứng hiện tại (SpotRight / SpotLeft / 2 / 3), -1 = chưa vào chỗ */
    spot = -1;
    /** đã đứng trước quầy và bong bóng order mở xong -> nhận món được */
    ready = false;
    /** số món đã giao */
    delivered = 0;
    /** đã nhận đủ món, đang chờ / đang đi ra */
    leaving = false;
    /** đã từng nói câu giận (Chat) -> nhận món xong quay về mặt giận thay vì mặt thường */
    angry = false;
    served: boolean[];
    claimed: boolean[];
    /** giá trị của từng ly lúc giao (Serve truyền vào deliver) */
    values: number[];
    constructor(public visual: CustomerView, public prefab: string, public orders: DrinkDef[]) {
        this.served = orders.map(() => false);
        this.claimed = orders.map(() => false);
        this.values = orders.map(() => 0);
    }
    /** Số món còn trống: chưa giao và chưa có ly nào giữ chỗ. */
    get openCount() { let n = 0; for (let i = 0; i < this.orders.length; i++) if (!this.served[i] && !this.claimed[i]) n++; return n; }
    /** Còn ly đang bay tới (đã giữ chỗ nhưng chưa giao)? */
    get hasIncoming() { return this.orders.some((_, i) => this.claimed[i] && !this.served[i]); }
    /** Tiến độ = số món đã giữ chỗ hoặc đã giao; Chat dùng để biết khách có "tiến triển" hay không. */
    get progress() { let n = 0; for (let i = 0; i < this.orders.length; i++) if (this.served[i] || this.claimed[i]) n++; return n; }
}

/** Kết quả giữ chỗ: ly `drink` sẽ giao cho món thứ `index` của khách `customer`. */
export interface Claim { customer: Active; index: number; drink: DrinkDef; }

/**
 * CustomerQueue (port DemoCustomerQueue) trên node CustomerArea của scene.
 * Vị trí / scale từng chỗ lấy từ chính các node chỗ đứng (Spot_Right, Queue/Spot_Left, Queue/Wait_1, Queue/Wait_2) mà
 * tool Drink Customer Frame đặt theo game gốc — sửa trong editor là runtime theo. Khách chạy trong node con "Crowd"
 * (vẽ dưới 2 bong bóng order). Khách đặt sẵn trong các chỗ đứng (Map Composer bake) được nhận làm khách đầu tiên,
 * thiếu mới instantiate prefab.
 *
 * Luồng: Game gọi init(danh sách order từng khách) -> khách lần lượt đi vào 4 chỗ (2 trước quầy + 2 chờ) ->
 * tới chỗ trước quầy thì mở bong bóng order (OrderPanelView) -> ready. Serve gọi tryClaim (giữ chỗ cho ly đầy),
 * targetOf / itemSize (đích bay của ly), rồi deliver (giao). Đủ món thì khách đi ra bên phải, các khách sau dồn lên.
 * Board / Serve hỏi frontWants (khách trước quầy có đang cần món này không). Chat đọc slots / gọi speak để khách "nói".
 * Node khách được pool theo tên prefab (không destroy) để tái dùng.
 */
@ccclass('Customers')
export class Customers extends Component {
    @property({ type: [Prefab], tooltip: 'Các prefab khách (Customer_*) để random (Map Composer: Khách random)' }) prefabs: Prefab[] = [];
    @property({ type: [Prefab], tooltip: 'Khách level chỉ định nhưng không có trong danh sách random (Bake level tự điền, không random)' }) levelPrefabs: Prefab[] = [];
    @property({ type: [Node], tooltip: 'Node chỗ đứng theo thứ tự Right, Left, Wait_1, Wait_2; vị trí / scale khách lấy theo các node này' }) spots: Node[] = [];
    @property({ type: OrderPanelView, tooltip: 'Bong bóng order của khách đứng trước quầy bên phải (Spot_Right)' }) panelRight: OrderPanelView | null = null;
    @property({ type: OrderPanelView, tooltip: 'Bong bóng order của khách đứng trước quầy bên trái (Spot_Left)' }) panelLeft: OrderPanelView | null = null;
    @property({ type: Fx, tooltip: 'Fx để bắn tim trên đầu khách khi khách nhận đủ món' }) fx: Fx | null = null;
    @property({ type: JsonAsset, tooltip: 'customers.json (giới tính từng khách -> giọng vui / giận)' }) customerData: JsonAsset | null = null;
    @property({ type: [CCFloat], tooltip: 'Độ sáng từng chỗ đứng 0–1, theo thứ tự spots (game gốc: 1, 1, 0.82, 0.70); nhỏ = tối hơn' }) anchorTints: number[] = [1, 1, 0.82, 0.7];
    @property({ tooltip: 'Hệ số tối thêm cho 2 chỗ chờ Wait_1 / Wait_2, 0–1 (gốc 0.85); nhân với anchorTints' }) queueDarken = 0.85;
    @property({ tooltip: 'Khách mới bước vào từ bên trái, cách chỗ đứng bao xa (px Board)' }) enterOffset = 250;
    @property({ tooltip: 'Thời gian đi từ chỗ này sang chỗ kế (giây); khách đầu tiên lúc mở màn đi gấp đôi' }) walkDuration = 0.45;
    @property({ tooltip: 'Mở màn: độ trễ giữa các khách ở chỗ chờ khi lần lượt bước vào (giây)' }) introQueueStagger = 0.2;
    @property({ tooltip: 'Thời gian một bước chân khi đi (giây); nhỏ = bước nhanh, nhún nhiều nhịp hơn' }) stepDuration = 0.22;
    @property({ tooltip: 'Độ phình ngang mỗi bước chân (tỉ lệ scale, 0.1 = 10%); 0 = đi không nhún' }) stepSquash = 0.1;
    @property({ tooltip: 'Tốc độ khách đi ra khỏi màn hình (px Board / giây)' }) leaveSpeed = 220;
    @property({ tooltip: 'Độ sáng khi đi ra, 0–1; tint tối dần tới mức này trong 30% đầu quãng đi' }) leaveTint = 0.55;
    @property({ tooltip: 'Scale khi đi ra so với scale lúc bắt đầu đi (0.85 = nhỏ đi 15%)' }) leaveScale = 0.85;
    @property({ tooltip: 'Phần đầu quãng đi ra (0–1) trong đó scale co về leaveScale' }) leaveScaleAt = 0.3;
    @property({ tooltip: 'Chờ bao lâu sau khi nhận đủ món mới bắt đầu đi ra (giây)' }) leaveDelay = 0.35;
    @property({ tooltip: 'Số nhịp nhún khi khách nhận một món' }) receiveBeats = 1;
    @property({ tooltip: 'Độ phình mỗi nhịp nhún khi nhận món (tỉ lệ scale, 0.06 = 6%)' }) receiveSquash = 0.06;
    @property({ tooltip: 'Thời gian một nhịp nhún khi nhận món (giây)' }) receiveBeatDuration = 0.22;
    @property({ tooltip: 'Giữ mặt vui bao lâu sau khi nhận món rồi quay về mặt thường / giận (giây)' }) receiveHappyTime = 0.6;

    /** Gọi mỗi khi có khách trước quầy vừa ready (Serve gán để xem các ly đang đỗ ở quầy có giao được chưa). */
    onReady: () => void = () => { };
    /** Gọi khi khách cuối cùng nhận đủ món (Game gán -> thắng). */
    onAllDone: () => void = () => { };
    /** Game gán: còn đang chơi không (hết game thì Chat ngừng đếm giờ). */
    running: () => boolean = () => true;
    /** Game gán: hình ly đầy của món (hiện trong bong bóng order). */
    fullOf: (d: DrinkDef) => SpriteFrame | null = () => null;
    /** mép phải màn hình (world x), Game gán theo camera */
    rightEdge: () => number = () => 1e4;

    /** Khách theo chỗ đứng: [Right, Left, Wait_1, Wait_2], null = trống. */
    slots: (Active | null)[] = [null, null, null, null];
    /** Số khách đã nhận đủ món. */
    doneCount = 0;
    private crowd: Node | null = null;
    /** order của từng khách theo thứ tự xuất hiện */
    private data: DrinkDef[][] = [];
    /** tên prefab chỉ định cho từng khách ('' = random) */
    private looks: string[] = [];
    /** chỉ số khách kế tiếp chưa vào màn */
    private nextData = 0;
    /** đang xếp khách lúc mở màn (init) -> dùng khách bake sẵn + đi kiểu intro */
    private intro = false;
    /** vị trí / scale (local Crowd) và tint của từng chỗ đứng, tính một lần ở onLoad */
    private pos: Vec3[] = [];
    private scales: number[] = [];
    private tints: Color[] = [];
    /** pool node khách theo tên prefab */
    private pools = new Map<string, Node[]>();
    /** mọi khách đang hiện (kể cả đang đi ra) */
    private busy: Active[] = [];
    /** khách bake sẵn trong chỗ đứng, chưa dùng tới */
    private baked: Node[] = [];

    /** Tổng số khách của level. */
    get total() { return this.data.length; }

    /**
     * Tìm / tạo node Crowd và đặt thứ tự vẽ, đo vị trí + scale + tint từng chỗ đứng,
     * gom khách bake sẵn trong các chỗ đứng vào Crowd (ẩn, chờ init dùng).
     */
    onLoad() {
        // Crowd: node chứa mọi khách đang dùng; chưa kéo trong Inspector thì tạo mới làm con CustomerArea
        this.crowd ??= newNode(this.node, 'Crowd');
        // Crowd vẽ ngay sau các chỗ đứng (Queue, Spot_Right), dưới bong bóng order + bong bóng chat.
        // Panel / chat nằm trong node con (PanelRight/OrderPanel...) nên so theo node con trực tiếp của CustomerArea.
        const top = (n: Node | null) => { while (n && n.parent && n.parent !== this.node) n = n.parent; return n && n.parent === this.node ? n : null; };
        let after = -1;
        for (const s of this.spots) { const t = top(s); if (t && t !== this.crowd) after = Math.max(after, t.getSiblingIndex()); }
        let before = this.node.children.length;
        for (const p of [this.panelRight?.node, this.panelLeft?.node]) { const t = top(p ?? null); if (t && t !== this.crowd) before = Math.min(before, t.getSiblingIndex()); }
        const want = Math.min(after + 1, before);
        // setSiblingIndex tính sau khi đã gỡ Crowd khỏi danh sách con, nên nếu dời ra sau thì phải trừ 1
        this.crowd.setSiblingIndex(Math.max(0, want > this.crowd.getSiblingIndex() ? want - 1 : want));
        const tmp = new Vec3();
        this.pos = this.spots.map(s => this.crowd!.inverseTransformPoint(new Vec3(), s.getWorldPosition(tmp)));
        const cs = Math.abs(this.crowd.worldScale.x) || 1;
        this.scales = this.spots.map(s => Math.abs(s.worldScale.x) / cs);
        // chỗ 2, 3 (chỗ chờ) tối thêm queueDarken như game gốc
        this.tints = this.anchorTints.map((t, i) => {
            const v = Math.round(255 * t * (i > 1 ? this.queueDarken : 1));
            return new Color(v, v, v, 255);
        });
        // khách đặt sẵn trong chỗ đứng: nhận làm khách đầu tiên theo đúng chỗ
        for (const s of this.spots) {
            for (const c of s.children.slice()) {
                // chỉ nhận instance prefab khách (có CustomerView gắn sẵn trên gốc prefab)
                if (!c.getComponent(CustomerView)) continue;
                for (const sp of c.getComponentsInChildren(Sprite)) sp.color = Color.WHITE; // bỏ tint editor, runtime tự tint
                c.setParent(this.crowd, false);
                c.active = false;
                this.baked.push(c);
            }
        }
    }

    /** Khách đang ở chỗ `spot` (null = trống). */
    at(spot: number) { return this.slots[spot]; }

    /**
     * Bắt đầu level (Game gọi): customers[i] = các món khách i order; looks[i] = tên prefab khách i (Map Composer), '' = ngẫu nhiên.
     * Trả hết khách cũ về pool, đóng 2 bong bóng order, cho khách mới đi vào theo kiểu mở màn.
     */
    init(customers: DrinkDef[][], looks: string[] = []) {
        this.data = customers.map(c => c.slice());
        this.looks = looks.slice();
        this.nextData = 0;
        this.doneCount = 0;
        // huỷ hẹn giờ của level trước (khách đi ra sau leaveDelay, khách chờ đi vào): chạy lại init khi còn hẹn giờ cũ
        // thì leave() sẽ release một Active đã về pool -> cùng node bị đẩy vào pool 2 lần, 2 khách dùng chung node
        this.unscheduleAllCallbacks();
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

    /** Pool node của prefab `name` (tạo mảng rỗng nếu chưa có). */
    private pool(name: string) {
        let p = this.pools.get(name);
        if (!p) { p = []; this.pools.set(name, p); }
        return p;
    }

    /** độ dài px Board -> độ dài local Crowd */
    private pxLocal(v: number) { return px2world(v) / (Math.abs(this.crowd!.worldScale.x) || 1); }

    /** Còn khách chưa vào màn hoặc đang đứng ở chỗ chờ? */
    private hasWaiting() { return this.nextData < this.data.length || !!this.slots[2] || !!this.slots[3]; }

    /** Không còn khách nào trên màn (mọi chỗ trống, không ai đang đi ra). */
    get allHome() { return this.slots.every(s => !s) && this.busy.length === 0; }

    /**
     * Hàng khách trước quầy đang "chưa ổn định": có chỗ trước quầy trống mà còn khách sẽ tới, có khách chưa ready,
     * hoặc có ly đang bay tới. Serve dùng để hoãn kiểm tra hết nước đi (thua) cho tới khi hàng khách ổn định.
     */
    get settling() {
        for (const s of [SpotRight, SpotLeft]) {
            const a = this.slots[s];
            if (!a || a.leaving) { if (this.hasWaiting()) return true; continue; }
            if (!a.ready || a.hasIncoming) return true;
        }
        return false;
    }

    /**
     * Lấy node cho một khách mới (khách bake sẵn -> pool -> instantiate prefab) và tạo Active.
     * `look` = tên prefab chỉ định ('' hoặc không có trong prefabs / levelPrefabs = random, ưu tiên prefab chưa ai dùng).
     */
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
            // random tránh trùng mặt với khách đang có trên màn; hết mặt mới thì cho trùng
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
        // CustomerView gắn sẵn trên gốc prefab khách; node rỗng dự phòng (thiếu prefab) thì gắn mới
        let v = node.getComponent(CustomerView);
        if (!v) { console.error('[Customers] prefab khách thiếu component CustomerView: ' + node.name); v = node.addComponent(CustomerView); }
        const a = new Active(v, node.name, orders);
        this.busy.push(a);
        return a;
    }

    /** Dừng mọi anim / hẹn giờ của khách, ẩn node và trả về pool theo tên prefab. */
    private release(a: Active) {
        const i = this.busy.indexOf(a);
        if (i < 0) return; // đã release rồi: không đẩy node vào pool lần nữa
        this.busy.splice(i, 1);
        a.visual.unscheduleAllCallbacks();
        a.visual.stopWalk();
        a.visual.stopAnim();
        a.visual.killTint();
        a.visual.node.active = false;
        this.pool(a.prefab).push(a.visual.node);
    }

    /** Lấp các chỗ trống bằng khách kế tiếp: khách mới xuất hiện lệch trái enterOffset rồi đi vào chỗ. */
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

    /**
     * Đi vào lúc mở màn như game gốc: khách chỗ phải xuất phát từ chỗ trái (đi gấp đôi thời gian, OutSine),
     * khách chỗ trái vào sau walkDuration, khách chỗ chờ vào sau 2 × walkDuration + stagger.
     */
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

    /** Cho khách đi tới chỗ `spot` (đổi tint + scale theo chỗ); tới nơi thì thở idle và gọi onArrived. */
    private moveTo(a: Active, spot: number, duration = this.walkDuration, ease = quadOut) {
        const from = a.spot;
        a.spot = spot;
        // từ trái sang phải: khách mất ready trong lúc đi, bong bóng trái đóng, tới nơi bong bóng phải mở lại (transfer)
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

    /** Bong bóng order của chỗ `spot` (chỉ 2 chỗ trước quầy có; chỗ chờ trả null). */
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

    /**
     * Khách tới chỗ: nếu là chỗ trước quầy thì mở bong bóng order (đi từ trái sang phải thì mở ngay, không anim),
     * mở xong mới ready và báo onReady.
     */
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

    /**
     * Serve gọi khi có ly đầy: tìm khách trước quầy (đã ready) còn món trống trùng ly này và giữ chỗ (claimed = true).
     * Nhiều khách cùng cần thì chọn khách còn ít món trống nhất (gần xong nhất). Trả null nếu không ai cần.
     */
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

    /** Có khách trước quầy (đã ready) còn món trống trùng ly này không? Chỉ hỏi, không giữ chỗ. */
    frontWants(drink: DrinkDef): boolean {
        for (const s of [SpotRight, SpotLeft]) {
            const a = this.slots[s];
            if (a && a.ready && a.orders.some((o, i) => !a.served[i] && !a.claimed[i] && o.id === drink.id)) return true;
        }
        return false;
    }

    /** Điểm world ly phải bay tới: tâm ô món trong bong bóng order, bong bóng đang ẩn thì tâm thân khách. */
    targetOf(c: Claim, out = new Vec3()): Vec3 {
        const panel = this.panelOf(c.customer.spot);
        if (panel && panel.node.active) return panel.itemCenter(c.index, out);
        const b = c.customer.visual.bodyBounds();
        return out.set(b.cx, b.cy, 0);
    }

    /** Cạnh ô món (world) để Serve thu ly bay tới cho vừa; bong bóng ẩn thì dùng 50 px Board. */
    itemSize(c: Claim): number {
        const panel = this.panelOf(c.customer.spot);
        return panel && panel.node.active ? panel.itemSize : px2world(50);
    }

    /**
     * Giao ly cho món đã giữ chỗ (Serve gọi khi ly bay tới nơi): đánh dấu đã giao, tích trong bong bóng, khách vui + nhún.
     * Trả true nếu khách đã đủ món -> bắn tim, giọng vui, sau leaveDelay thì đi ra.
     */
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
            // hết receiveHappyTime: chưa đủ món thì quay về mặt cũ (giận nếu đã từng nói câu giận)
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

    /**
     * Khách rời chỗ, đi sang phải tới quá mép màn (rightEdge) với tốc độ leaveSpeed, tối dần + nhỏ dần; ra khỏi màn thì về pool.
     * done = nhận đủ món (tăng doneCount, đủ hết khách thì onAllDone); false = bỏ đi vì giận (mặt Angry).
     * Giải phóng chỗ ngay để các khách sau dồn lên (compact).
     */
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
        // quãng đi (world) = tới khi mép trái thân qua khỏi mép phải màn hình thêm 10% bề rộng thân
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

    /**
     * Dồn khách lên chỗ trống phía trước (Wait_2 -> Wait_1 -> Left -> Right), rồi lấp đuôi bằng khách mới.
     * Luật: khi không còn ai chờ, khách chỗ trái giữ nguyên chỗ, không dồn sang chỗ phải.
     */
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

    /** Cho Chat: nhún giục + đổi mặt. */
    speak(a: Active, angry: boolean, beats: number, squash: number, beatDuration: number) {
        if (angry) a.visual.setMood(Mood.Angry);
        a.visual.playUrge(beats, squash, beatDuration);
    }

    /** tên prefab (bỏ tiền tố Customer_) -> giới tính, đọc lười từ customers.json lần đầu cần */
    private genders: Map<string, number> | null = null;

    /** Giới tính khách (1 nam, 2 nữ, 0 không rõ): CustomerView.gender, không có thì tra customers.json theo tên prefab. */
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
