import { _decorator, CCFloat, Color, Component, instantiate, JsonAsset, Node, Prefab, Sprite, SpriteFrame, Tween, tween, Vec3 } from 'cc';
import { DrinkDef } from './Data';
import { Mood, CustomerView } from './CustomerView';
import { OrderPanelView } from '../OrderPanelView';
import { Fx } from './Fx';
import { backIn, quadOut, sineInOut, sineOut } from './Tw';
import { VipSpotlight } from './VipSpotlight';
import { makeSprite, newNode, opacityOf, playAngryVoice, playHappyVoice, px2world } from './Kit';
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
    /** Festival: khách VIP (có đồng hồ chờ vipTime, hào quang) */
    vip = false;
    /** Festival: khách đôi (thêm một khách đi kèm `partner` + tim trên đầu) */
    couple = false;
    partner: CustomerView | null = null;
    heart: Node | null = null;
    /** Đồng hồ chờ (giây còn lại / tổng); patienceMax = 0 = không đếm */
    patience = 0;
    patienceMax = 0;
    /** Hết giờ chờ (DemoCustomerQueue.Expire): giận, không còn hào quang; Serve đuổi đi khi không còn ly bay tới */
    expired = false;
    light: VipSpotlight | null = null;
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

    @property({ type: Node, group: 'Lượt đầu', tooltip: 'Chỗ đứng của khách lượt đầu (Mode FestivalFirstOrder, chỉ 1 khách): con của CustomerArea, kéo X để chỉnh. Trống = điểm giữa Spot_Right và Spot_Left. Bong bóng order / chat bên phải dời theo trong lượt đầu.' }) soloSpot: Node | null = null;
    @property({ type: [Prefab], group: 'Festival', tooltip: 'Prefab khách VIP (Customer_<vùng>_5) cho khách VIP của festival' }) vipPrefabs: Prefab[] = [];
    @property({ group: 'Festival', displayName: 'Giữ VIP bên trái', tooltip: 'VIP giữ Spot_Left và khách thường kế tiếp đi sang Spot_Right. Nếu khách kế tiếp cũng là VIP thì dồn hàng như bình thường.' }) keepVipLeft = true;
    @property({ type: Prefab, group: 'Festival', tooltip: 'Prefab VipSpotlight (hào quang sau lưng khách VIP); trống = không có' }) spotlightPrefab: Prefab | null = null;
    @property({ tooltip: 'Hào quang rộng bằng bề ngang thân khách × hệ số này (gốc 1.5)', group: 'Festival' }) spotlightWidthRatio = 1.5;
    @property({ type: Node, group: 'Festival', tooltip: 'Node chứa hào quang dự phòng khi chưa dùng. Khi bật, hào quang chuyển vào Crowd, vẽ ngay sau VIP và che khách xếp hàng phía sau.' }) lightLayer: Node | null = null;
    @property({ type: [Prefab], group: 'Festival', tooltip: 'Prefab khách đôi (nam đứng trước + nữ đi kèm phía sau, theo CustomerView.gender / customers.json). Trống hoặc thiếu một giới thì lấy giới đó trong danh sách random (prefabs). Không ảnh hưởng khách thường.' }) couplePrefabs: Prefab[] = [];
    @property({ type: SpriteFrame, group: 'Festival', tooltip: 'Tim nhún trên đầu khách đôi (CoupleHeart)' }) coupleHeart: SpriteFrame | null = null;
    @property({ group: 'Festival', tooltip: 'Vị trí khách đi kèm so với khách chính (px local prefab khách; gốc −1.43, 0.07 unit)' }) partnerOffset = new Vec3(-143, 7, 0);
    @property({ group: 'Festival', tooltip: 'Scale khách đi kèm so với khách chính (gốc 0.96)' }) partnerScale = 0.96;
    @property({ group: 'Festival', tooltip: 'Khách đôi đứng lệch phải bấy nhiêu (px Board ở chỗ trái; gốc 0.21 unit)' }) coupleShift = 21;
    @property({ group: 'Festival', tooltip: 'Màu bong bóng order của khách đôi (gốc 1, 0.85, 0.9)' }) coupleBubble = new Color(255, 217, 230, 255);
    @property({ group: 'Festival', tooltip: 'Vị trí tim trên đầu khách đôi (px local prefab khách; gốc −0.72, 1.04 unit)' }) heartOffset = new Vec3(-72, 104, 0);
    @property({ group: 'Festival', tooltip: 'Scale tim (gốc 0.42)' }) heartScale = 0.42;
    @property({ group: 'Festival', tooltip: 'Biên độ nhún tim (px local khách; gốc 0.13 unit)' }) heartBob = 13;
    @property({ group: 'Festival', tooltip: 'Nửa chu kỳ nhún tim (giây)' }) heartBobDuration = 0.6;
    @property({ group: 'Festival', tooltip: 'Khách đôi đủ món: tim bay lên bấy nhiêu (px local khách; gốc 0.6 unit)' }) coupleHeartRise = 60;
    @property({ group: 'Festival', tooltip: 'Thời gian tim bay lên (giây)' }) coupleHeartRiseDuration = 0.5;
    @property({ group: 'Festival', tooltip: 'Tim phóng to khi bay lên (gốc 1.25)' }) coupleHeartPop = 1.25;

    /** Gọi mỗi khi có khách trước quầy vừa ready (Serve gán để xem các ly đang đỗ ở quầy có giao được chưa). */
    onReady: () => void = () => { };
    /** Gọi khi khách cuối cùng nhận đủ món (Game gán -> thắng). */
    onAllDone: () => void = () => { };
    /** Báo số khách đã nhận đủ món và rời quầy; tutorial dùng để chờ 2 khách đầu. */
    onCustomerDone: (count: number) => void = () => { };
    /** Lượt đầu (Lễ hội thay tutorial) xong: khách đầu đã đủ món, các khách sau bắt đầu xếp hàng đi vào. */
    onQueueOpened: () => void = () => { };
    /** Khách vừa nhận đủ món (gọi ngay lúc giao ly cuối, trước khi khách đi ra). Game phát CUSTOMER_DONE_EVENT. */
    onCustomerServed: (a: Active) => void = () => { };
    /** Serve đã giao thành công một ly cho khách. */
    onDrinkDelivered: () => void = () => { };
    /** Game gán: còn đang chơi không (hết game thì Chat ngừng đếm giờ). */
    running: () => boolean = () => true;
    /** Game gán: hình ly đầy của món (hiện trong bong bóng order). */
    fullOf: (d: DrinkDef) => SpriteFrame | null = () => null;
    /** mép phải màn hình (world x), Game gán theo camera */
    rightEdge: () => number = () => 1e4;
    /** Khách hết giờ chờ (VIP festival). */
    onExpired: (a: Active) => void = () => { };

    /** Khách theo chỗ đứng: [Right, Left, Wait_1, Wait_2], null = trống. */
    slots: (Active | null)[] = [null, null, null, null];
    /** Số khách đã nhận đủ món. */
    doneCount = 0;
    /** Lượt đầu: chỉ khách đầu tiên được vào, các khách sau chờ tới khi khách đầu nhận đủ món (openQueue). */
    get soloFirst() { return this.solo; }
    private solo = false;
    /** Khách lượt đầu (đứng ở soloSpot thay cho Spot_Right). */
    private soloActive: Active | null = null;
    /** Node UI bên phải đang bị dời theo khách lượt đầu, kèm vị trí local gốc để trả về. */
    private soloShifted: { node: Node; base: Vec3 }[] = [];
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
    /** Festival: danh sách order (đúng object trong data) của khách VIP / khách đôi */
    private vipLists = new Set<DrinkDef[]>();
    private coupleLists = new Set<DrinkDef[]>();
    private vipWait = 0;
    /** thời gian chờ riêng theo order của khách (level festival.waits), ghi đè vipWait */
    private waitOf = new Map<DrinkDef[], number>();
    /** khách đôi: tên prefab người đi kèm do level chọn (theo order của khách) */
    private partnerOf = new Map<DrinkDef[], string>();
    /** Hào quang VIP tạo sẵn (≤ 2 khách VIP cùng đứng trước quầy) */
    private lights: VipSpotlight[] = [];
    /** Hào quang -> node khách nó bám theo (giữ cả lúc đang tắt dần). */
    private lightOwner = new Map<VipSpotlight, Node>();
    /** prefab -> giới tính (đọc từ CustomerView.gender / customers.json), cho khách đôi */
    private prefabGender = new Map<string, number>();

    /** Tổng số khách của level (khách bị đuổi rồi xếp lại cuối hàng chỉ tính một lần — DemoCustomerQueue.Total). */
    get total() { return this.data.length - this.requeued; }
    /** Số order bị đuổi (kick) rồi xếp lại cuối hàng. */
    private requeued = 0;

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
        // bong bóng order bake sẵn trong scene: ẩn ngay, tới khi có khách đứng trước quầy mới mở
        this.panelRight?.clear();
        this.panelLeft?.clear();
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
    init(customers: DrinkDef[][], looks: string[] = [], fest: { vipTime: number; vips: Set<number>; couples: Set<number>; waits?: Map<number, number>; partners?: Map<number, string> } | null = null, soloFirst = false) {
        this.data = customers.map(c => c.slice());
        this.looks = looks.slice();
        this.vipLists.clear();
        this.coupleLists.clear();
        this.waitOf.clear();
        this.partnerOf.clear();
        this.vipWait = fest ? Math.max(0, fest.vipTime) : 0;
        if (fest) this.data.forEach((list, k) => {
            const w = fest.waits?.get(k);
            // 0 = level tắt đồng hồ của khách này (VIP không đếm giờ), không lấy vipWait
            if (w !== undefined && w >= 0) this.waitOf.set(list, w);
            if (fest.vips.has(k)) this.vipLists.add(list);
            else if (fest.couples.has(k)) {
                this.coupleLists.add(list);
                const pn = fest.partners?.get(k);
                if (pn) this.partnerOf.set(list, pn);
            }
        });
        this.prewarmFestival();
        this.nextData = 0;
        this.restoreSoloShift();
        this.soloActive = null;
        this.solo = soloFirst && this.data.length > 1;
        if (this.solo) this.promoteSoloCustomer();
        this.doneCount = 0;
        this.requeued = 0;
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

    /**
     * Festival: tạo sẵn 2 hào quang VIP (ẩn) và 1 khách VIP / 2 khách cho cặp đôi vào pool, để lúc chơi không instantiate.
     */
    private prewarmFestival() {
        if (this.vipLists.size && this.spotlightPrefab) {
            while (this.lights.length < 2) {
                const n = instantiate(this.spotlightPrefab);
                n.active = false;
                (this.lightLayer ?? this.crowd!).addChild(n);
                const l = n.getComponent(VipSpotlight);
                if (!l) { console.error('[Customers] spotlightPrefab thiếu VipSpotlight'); n.destroy(); break; }
                this.lights.push(l);
            }
        }
        const warm = (p: Prefab | undefined) => {
            if (!p) return;
            const pool = this.pool(p.data.name);
            if (pool.length) return;
            const n = instantiate(p);
            n.active = false;
            n.setParent(this.crowd);
            pool.push(n);
        };
        if (this.vipLists.size) for (const p of this.vipPrefabs) warm(p);
    }

    /** Giới tính theo tên prefab: CustomerView.gender trên prefab, không có thì customers.json. */
    private genderOfPrefab(p: Prefab): number {
        const name = p.data.name as string;
        let g = this.prefabGender.get(name);
        if (g !== undefined) return g;
        g = (p.data as Node).getComponent(CustomerView)?.gender ?? 0;
        if (!g) g = this.loadGenders().get(name.replace(/^Customer_/, '')) ?? 0;
        this.prefabGender.set(name, g);
        return g;
    }

    /** Lấy node khách theo prefab (pool trước, thiếu mới instantiate), gắn vào Crowd. */
    private take(p: Prefab): Node {
        const name = p.data.name as string;
        const node = this.pool(name).pop() ?? instantiate(p);
        node.setParent(this.crowd);
        return node;
    }

    /** Chọn ngẫu nhiên một prefab trong list, ưu tiên mặt chưa có trên màn. */
    private pick(list: Prefab[]): Prefab | null {
        const ok = list.filter(p => !!p);
        if (!ok.length) return null;
        const used = new Set(this.busy.map(a => a.prefab));
        const fresh = ok.filter(p => !used.has(p.data.name));
        const from = fresh.length ? fresh : ok;
        return from[Math.floor(Math.random() * from.length)];
    }

    /** Tạo Active từ node đã lấy (đảm bảo có CustomerView). */
    private activeOf(node: Node, orders: DrinkDef[]): Active {
        let v = node.getComponent(CustomerView);
        if (!v) { console.error('[Customers] prefab khách thiếu component CustomerView: ' + node.name); v = node.addComponent(CustomerView); }
        const a = new Active(v, node.name, orders);
        this.busy.push(a);
        return a;
    }

    /**
     * Khách VIP: level chọn mặt VIP (Customer_<vùng>_5, trong vipPrefabs / levelPrefabs) thì dùng đúng mặt đó,
     * không thì random trong vipPrefabs; không có VIP nào thì null (khách thường thay thế nhưng vẫn là VIP).
     */
    private spawnVip(orders: DrinkDef[], look = ''): Active | null {
        let named: Prefab | null = null;
        if (look) {
            named = /_5$/.test(look) ? this.prefabNamed(look) : null;
            if (!named) console.warn(`[Customers] Khách VIP: ${look} không phải prefab VIP (Customer_<vùng>_5) hoặc chưa bake -> random VIP`);
        }
        const p = named ?? this.pick(this.vipPrefabs);
        return p ? this.activeOf(this.take(p), orders) : null;
    }

    /** Prefab giới `g` cho khách đôi: ưu tiên couplePrefabs, không có giới đó thì lấy trong prefabs (random). */
    private coupleOf(g: number): Prefab[] {
        const own = this.couplePrefabs.filter(p => !!p && this.genderOfPrefab(p) === g);
        return own.length ? own : this.prefabs.filter(p => !!p && this.genderOfPrefab(p) === g);
    }

    /** Prefab khách theo tên trong mọi danh sách (prefabs, levelPrefabs, couplePrefabs, vipPrefabs); không có thì null. */
    private prefabNamed(name: string): Prefab | null {
        if (!name) return null;
        for (const list of [this.prefabs, this.levelPrefabs, this.couplePrefabs, this.vipPrefabs]) {
            const p = list.find(x => x && x.data.name === name);
            if (p) return p;
        }
        console.warn(`[Customers] Khách đôi: không có prefab ${name} trong prefabs / levelPrefabs / couplePrefabs (bake lại level) -> random`);
        return null;
    }

    /**
     * Khách đôi (SpawnCouple): khách đứng trước + người đi kèm phía sau. Level chọn mặt thì dùng đúng mặt đó
     * (`look` = khách đứng trước, `partner` = người đi kèm); không chọn thì random nam (đứng trước) / nữ (đi kèm) trong couplePrefabs
     * (thiếu giới nào thì lấy trong prefabs). Không đủ cả hai người thì null (thành khách thường).
     */
    private spawnCouple(orders: DrinkDef[], look = '', partner = ''): Active | null {
        // không cho cặp cùng giới: mặt level chọn sai giới (khách đứng trước phải nam, đi kèm phải nữ) thì random lại
        const ofGender = (name: string, g: number) => {
            const p = this.prefabNamed(name);
            if (p && this.genderOfPrefab(p) !== g) {
                console.warn(`[Customers] Khách đôi: ${name} không phải ${g === 2 ? 'nữ' : 'nam'} -> random người ${g === 1 ? 'đứng trước' : 'đi kèm'}`);
                return null;
            }
            return p;
        };
        const fp = ofGender(look, 1) ?? this.pick(this.coupleOf(1));
        const mp = ofGender(partner, 2) ?? this.pick(this.coupleOf(2));
        if (!fp || !mp) {
            console.warn(`[Customers] Khách đôi thiếu ${!fp ? 'khách nam (gender 1)' : 'khách nữ (gender 2)'} trong couplePrefabs / prefabs và level không chọn mặt -> thành khách thường`);
            return null;
        }
        const front = this.activeOf(this.take(fp), orders);
        const pn = this.take(mp);
        const pv = pn.getComponent(CustomerView);
        // khách đi kèm là con của khách chính, vẽ sau lưng (sibling 0), bám theo mọi bước đi / scale / tint
        pn.setParent(front.visual.node, false);
        pn.setSiblingIndex(0);
        pn.setPosition(this.partnerOffset);
        pn.setScale(this.partnerScale, this.partnerScale, 1);
        pn.angle = 0;
        pn.active = true;
        if (pv) { pv.stopAnim(); pv.setBaseScale(pn.scale); pv.setFaces(Mood.Normal); }
        front.couple = true;
        front.partner = pv;
        front.visual.partner = pv;
        this.addHeart(front);
        return front;
    }

    /** Tim nhún lặp trên đầu khách đôi. */
    private addHeart(a: Active) {
        if (!this.coupleHeart) return;
        const sp = makeSprite(a.visual.node, this.coupleHeart, { name: 'CoupleHeart' });
        const h = sp.node;
        h.setPosition(this.heartOffset);
        h.setScale(this.heartScale, this.heartScale, 1);
        const y = this.heartOffset.y;
        tween(h).to(this.heartBobDuration, { position: new Vec3(this.heartOffset.x, y + this.heartBob, 0) }, { easing: sineInOut })
            .to(this.heartBobDuration, { position: new Vec3(this.heartOffset.x, y, 0) }, { easing: sineInOut }).union().repeatForever().start();
        a.heart = h;
    }

    /** Khách đôi đủ món (FlyCoupleHeart): tim phồng, bay lên, mờ dần rồi nổ tim như khách thường. Trả false nếu không có tim. */
    private flyCoupleHeart(a: Active): boolean {
        const h = a.heart;
        if (!h || !h.isValid) return false;
        a.heart = null;
        Tween.stopAllByTarget(h);
        const d = this.coupleHeartRiseDuration, s = h.scale.x, p = h.position.clone();
        const op = opacityOf(h);
        tween(h).to(d * 0.3, { scale: new Vec3(s * this.coupleHeartPop, s * this.coupleHeartPop, 1) }, { easing: quadOut }).start();
        tween(h).to(d, { position: new Vec3(p.x, p.y + this.coupleHeartRise, 0) }, { easing: sineOut }).start();
        tween(h).delay(d * 0.6).to(d * 0.4, { scale: new Vec3(s * 0.6, s * 0.6, 1) }, { easing: backIn() }).start();
        tween(op).delay(d * 0.6).to(d * 0.4, { opacity: 0 }).start();
        tween(h).delay(d * 0.75).call(() => this.fx?.hearts(h.getWorldPosition())).delay(d * 0.25).call(() => h.destroy()).start();
        return true;
    }

    /** Vị trí chỗ đứng của khách (khách đôi lệch phải coupleShift, tỉ lệ theo scale chỗ). */
    private spotPos(a: Active, spot: number): Vec3 {
        if (a === this.soloActive && spot === SpotRight) return this.soloPos();
        const p = this.pos[spot].clone();
        if (!a.couple || !this.scales[SpotLeft]) return p;
        p.x += this.pxLocal(this.coupleShift * this.scales[spot] / this.scales[SpotLeft]);
        return p;
    }

    /** Bật hào quang ở chân khách VIP (còn hạn chờ). */
    private playLight(a: Active) {
        if (a.light || !a.vip || a.expired) return;
        const l = this.lights.find(x => !x.node.active);
        if (!l) return;
        const v = a.visual.node;
        // Cùng cây render với khách để chen hào quang giữa hàng chờ và VIP;
        // là sibling nên không nhận tint / animation scale cục bộ của thân khách.
        if (l.node.parent !== v.parent) l.node.setParent(v.parent, false);
        this.lightOwner.set(l, v);
        this.followLight(l, v);
        const b = a.visual.bodyBounds(), k = Math.abs(v.worldScale.x) || 1;
        l.play(b.h / k, b.w * this.spotlightWidthRatio / k);
        a.light = l;
        this.sortOrder();
    }

    /** Đặt hào quang ở chân khách, cùng scale world với khách. */
    private followLight(l: VipSpotlight, v: Node) {
        l.node.setWorldPosition(v.worldPosition);
        const s = v.worldScale;
        l.node.setWorldScale(Math.abs(s.x), Math.abs(s.y), 1);
    }

    lateUpdate() {
        this.lightOwner.forEach((v, l) => {
            if (!l.node.active || !v.isValid) { this.lightOwner.delete(l); return; }
            this.followLight(l, v);
        });
    }

    private hideLight(a: Active) {
        const l = a.light;
        if (!l) return;
        a.light = null;
        l.hide();
    }

    /** Đếm giờ chờ của khách trước quầy (DemoCustomerQueue.Update). */
    update(dt: number) {
        if (!this.running()) return;
        for (const s of [SpotRight, SpotLeft]) {
            const a = this.slots[s];
            if (!a || !a.ready || a.expired || a.leaving || a.patienceMax <= 0 || a.delivered >= a.orders.length) continue;
            a.patience -= dt;
            this.panelOf(a.spot)?.setTimer(a.patience / a.patienceMax);
            if (a.patience <= 0) this.expire(a);
        }
    }

    /** Hết giờ chờ: giận, tắt hào quang, giọng giận, báo onExpired (Serve sẽ đuổi khách khi không còn ly bay tới). */
    private expire(a: Active) {
        a.expired = true;
        a.angry = true;
        a.patience = 0;
        this.hideLight(a);
        a.visual.setMood(Mood.Angry);
        playAngryVoice(this.genderOf(a));
        this.panelOf(a.spot)?.setTimer(0);
        this.onExpired(a);
    }

    /** Đuổi được chưa (CanKick): đã hết giờ, đang đứng trước quầy, không còn ly bay tới. */
    canKick(a: Active | null): a is Active { return !!a && a.expired && !a.leaving && a.ready && !a.hasIncoming; }

    /** Chỉ số các món khách đã nhận (Serve trả ly về quầy khi đuổi). */
    servedIndices(a: Active): number[] { const r: number[] = []; a.served.forEach((v, i) => { if (v) r.push(i); }); return r; }

    /** Kick: khách bỏ đi (không tính xong), order của khách xếp lại cuối hàng như khách thường. */
    kick(a: Active) {
        a.leaving = true;
        this.data.push(a.orders.slice());
        this.looks.push('');
        this.requeued++;
        this.leave(a, false);
    }

    /** Pool node của prefab `name` (tạo mảng rỗng nếu chưa có). */
    private pool(name: string) {
        let p = this.pools.get(name);
        if (!p) { p = []; this.pools.set(name, p); }
        return p;
    }

    /** độ dài px Board -> độ dài local Crowd */
    private pxLocal(v: number) { return px2world(v) / (Math.abs(this.crowd!.worldScale.x) || 1); }

    /** Khách VIP không vào thẳng chỗ phải (SkipVip): đưa khách thường kế tiếp lên trước. */
    private skipVip() {
        if (!this.vipLists.has(this.data[this.nextData])) return;
        for (let k = this.nextData + 1; k < this.data.length; k++) {
            if (this.vipLists.has(this.data[k])) continue;
            const [normal] = this.data.splice(k, 1);
            this.data.splice(this.nextData, 0, normal);
            const [look] = this.looks.splice(k, 1);
            this.looks.splice(this.nextData, 0, look ?? '');
            return;
        }
    }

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
        this.hideLight(a);
        if (a.light) a.light = null;
        for (const l of this.lights) if (l.node.parent === a.visual.node) { l.node.setParent(this.crowd!, false); l.node.active = false; }
        if (a.heart && a.heart.isValid) { Tween.stopAllByTarget(a.heart); a.heart.destroy(); }
        a.heart = null;
        if (a.partner) {
            const pn = a.partner.node;
            a.visual.partner = null;
            pn.setParent(this.crowd!, false);
            pn.active = false;
            a.partner.setFaces(Mood.Normal);
            this.pool(pn.name).push(pn);
            a.partner = null;
        }
        a.visual.unscheduleAllCallbacks();
        a.visual.stopWalk();
        a.visual.stopAnim();
        a.visual.killTint();
        a.visual.node.active = false;
        this.pool(a.prefab).push(a.visual.node);
    }

    /** Chỉ số khách sẽ đi vào lượt đầu: khách thường đầu tiên (không VIP / khách đôi); -1 = không có. Game dùng để tách level. */
    static soloIndex(customers: DrinkDef[][], fest: { vips: Set<number>; couples: Set<number> } | null): number {
        if (!fest) return customers.length ? 0 : -1;
        for (let k = 0; k < customers.length; k++) if (!fest.vips.has(k) && !fest.couples.has(k)) return k;
        return -1;
    }

    /**
     * Lượt đầu: khách đầu phải là khách thường (không VIP / khách đôi) và không có đồng hồ chờ.
     * Khách số 0 là VIP / khách đôi thì đổi chỗ với khách thường đầu tiên.
     */
    private promoteSoloCustomer() {
        const special = (list: DrinkDef[]) => this.vipLists.has(list) || this.coupleLists.has(list);
        if (special(this.data[0])) {
            const k = this.data.findIndex(list => !special(list));
            if (k < 0) {
                console.warn('[Customers] Lượt đầu cần một khách thường, level toàn khách VIP / khách đôi');
                this.solo = false;
                return;
            }
            console.warn(`[Customers] Khách số 0 là VIP / khách đôi: đưa khách thường số ${k} lên đi vào lượt đầu`);
            const [list] = this.data.splice(k, 1);
            this.data.unshift(list);
            const [look] = this.looks.splice(k, 1);
            this.looks.unshift(look ?? '');
        }
        this.waitOf.delete(this.data[0]);
    }

    /** Chỗ đứng khách lượt đầu (local Crowd): soloSpot, trống thì giữa Spot_Right và Spot_Left. */
    private soloPos(): Vec3 {
        if (this.soloSpot?.isValid) return this.crowd!.inverseTransformPoint(new Vec3(), this.soloSpot.worldPosition);
        const r = this.pos[SpotRight], l = this.pos[SpotLeft];
        return new Vec3((r.x + l.x) / 2, r.y, r.z);
    }

    /** Node UI của chỗ phải dời theo khách lượt đầu: bong bóng order (PanelRight) và bong bóng chat (ChatRight). */
    private soloFollowNodes(): Node[] {
        const top = (n: Node | null) => { while (n && n.parent && n.parent !== this.node) n = n.parent; return n && n.parent === this.node ? n : null; };
        const list = [top(this.panelRight?.node ?? null), this.node.getChildByName('ChatRight')];
        return list.filter((n, i): n is Node => !!n && list.indexOf(n) === i);
    }

    /** Dời bong bóng order / chat bên phải theo khoảng lệch Spot_Right -> chỗ đứng lượt đầu. */
    private applySoloShift() {
        this.restoreSoloShift();
        const right = this.spots[SpotRight];
        if (!right || !this.crowd) return;
        const soloW = Vec3.transformMat4(new Vec3(), this.soloPos(), this.crowd.worldMatrix);
        const dxW = soloW.x - right.worldPosition.x;
        if (Math.abs(dxW) < 1e-4) return;
        for (const node of this.soloFollowNodes()) {
            this.soloShifted.push({ node, base: node.position.clone() });
            const w = node.worldPosition;
            node.setWorldPosition(w.x + dxW, w.y, w.z);
        }
    }

    /** Trả bong bóng order / chat bên phải về chỗ cũ. */
    private restoreSoloShift() {
        for (const { node, base } of this.soloShifted) if (node.isValid) node.setPosition(base);
        this.soloShifted = [];
    }

    /** Khách đầu nhận đủ món: mở hàng, các khách sau đi vào theo kiểu mở màn. */
    private openQueue() {
        if (!this.solo) return;
        this.solo = false;
        this.intro = true;
        this.fillTail();
        this.intro = false;
        this.onQueueOpened();
    }

    /** Lấp các chỗ trống bằng khách kế tiếp: khách mới xuất hiện lệch trái enterOffset rồi đi vào chỗ. */
    private fillTail() {
        for (let i = 0; i < this.slots.length; i++) {
            if (this.solo && this.nextData >= 1) break;
            if (this.slots[i] || this.nextData >= this.data.length || !this.spots[i]) continue;
            if (i === SpotRight) this.skipVip();
            const list = this.data[this.nextData];
            const vip = this.vipLists.has(list);
            const a = (vip ? this.spawnVip(list, this.looks[this.nextData] || '') : this.coupleLists.has(list) ? this.spawnCouple(list, this.looks[this.nextData] || '', this.partnerOf.get(list) || '') : null)
                ?? this.spawn(list, i, this.looks[this.nextData] || '');
            a.vip = vip;
            this.slots[i] = a;
            this.nextData++;
            if (this.solo && i === SpotRight) { this.soloActive = a; this.applySoloShift(); }
            const v = a.visual;
            v.node.active = true;
            v.stopAnim();
            v.setMood(Mood.Normal);
            const p = this.spotPos(a, i);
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
            const p = this.spotPos(a, SpotLeft);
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
        v.walk(this.spotPos(a, spot), new Vec3(sc, sc, 1), duration, ease, 1, this.stepDuration, this.stepSquash, () => {
            if (a.spot !== spot || a.leaving) return;
            v.setBaseScale(new Vec3(sc, sc, 1));
            v.playIdle();
            this.onArrived(a, from);
        });
    }

    /** Bong bóng order của chỗ `spot` (chỉ 2 chỗ trước quầy có; chỗ chờ trả null). */
    panelOf(spot: number) { return spot === SpotRight ? this.panelRight : spot === SpotLeft ? this.panelLeft : null; }

    /**
     * Khách tới chỗ: nếu là chỗ trước quầy thì mở bong bóng order (đi từ trái sang phải thì mở ngay, không anim),
     * mở xong mới ready và báo onReady.
     */
    private onArrived(a: Active, from: number) {
        const panel = this.panelOf(a.spot);
        if (!panel) return;
        // khách thường đầu tiên tới chỗ phải sau lượt đầu: bong bóng phải về lại chỗ cũ
        if (a.spot === SpotRight && a !== this.soloActive && this.soloShifted.length) {
            this.restoreSoloShift();
            this.soloActive = null;
        }
        const transfer = from === SpotLeft && a.spot === SpotRight;
        panel.tintBubble(a.couple ? this.coupleBubble : Color.WHITE);
        panel.screenRight ??= () => this.rightEdge();
        const wait = this.waitOf.get(a.orders) ?? (a.vip ? this.vipWait : 0);
        if (wait > 0 && a.patienceMax <= 0) { a.patienceMax = wait; a.patience = wait; }
        // bật / tắt đồng hồ TRƯỚC khi mở: lề trong của bong bóng phụ thuộc có đồng hồ hay không
        const timed = a.patienceMax > 0;
        panel.showTimer(timed);
        panel.open(a.orders.map(o => this.fullOf(o)), a.served, transfer, () => {
            if (this.slots[a.spot] === a && !a.ready && !a.leaving) { a.ready = true; this.onReady(); }
        });
        if (timed) panel.setTimer(a.expired ? 0 : a.patience / a.patienceMax);
        if (a.vip && !a.expired) this.playLight(a);
    }

    /** Thứ tự vẽ: đang đi ra < spot 3 < spot 2 < spot 1 < spot 0. */
    private sortOrder() {
        const order = (a: Active) => a.leaving ? 1 : 7 - a.spot;
        const list = this.busy.slice().sort((x, y) => order(x) - order(y));
        let index = 0;
        for (const a of list) {
            const node = a.visual.node;
            this.lightOwner.forEach((owner, light) => {
                if (owner === node && light.node.active && light.node.parent === node.parent) {
                    light.node.setSiblingIndex(index++);
                }
            });
            node.setSiblingIndex(index++);
        }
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
        this.onDrinkDelivered();
        if (a.delivered < a.orders.length) return false;
        a.leaving = true;
        this.hideLight(a);
        const b = v.bodyBounds();
        if (!this.flyCoupleHeart(a)) this.fx?.hearts(new Vec3(b.cx, b.maxY - b.h * 0.08, 0));
        // khách VIP nhận đủ món: mưa tiền khắp màn hình (Fx.coinFrames trống thì không có)
        if (a.vip) this.fx?.coinRain();
        this.onCustomerServed(a);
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
        this.hideLight(a);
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
        if (done) {
            this.doneCount++;
            this.onCustomerDone(this.doneCount);
            if (this.solo) this.openQueue();
        }
        if (done && this.doneCount >= this.total) this.onAllDone();
        this.compact();
    }

    /**
     * Dồn khách lên chỗ trống phía trước (Wait_2 -> Wait_1 -> Left -> Right), rồi lấp đuôi bằng khách mới.
     * Luật: khi không còn ai chờ, khách chỗ trái giữ nguyên chỗ, không dồn sang chỗ phải.
     * Giữ VIP bên trái khi khách kế tiếp là khách thường; VIP nối tiếp VIP vẫn dồn theo thứ tự cũ.
     */
    private compact() {
        // Hai khách trước quầy cùng rời đi: đưa VIP đầu hàng lên trái trước khi lấp chỗ phải.
        if (this.keepVipLeft && !this.slots[SpotRight] && !this.slots[SpotLeft]) {
            const first = this.nextCustomerSpot(SpotLeft);
            if (first < this.slots.length && this.slots[first]!.vip) {
                const next = this.nextCustomerSpot(first);
                const nextIsVip = next < this.slots.length
                    ? this.slots[next]!.vip
                    : this.vipLists.has(this.data[this.nextData]);
                if (!nextIsVip) {
                    const vip = this.slots[first]!;
                    this.slots[SpotLeft] = vip;
                    this.slots[first] = null;
                    this.moveTo(vip, SpotLeft);
                }
            }
        }
        for (let i = 0; i < this.slots.length; i++) {
            if (this.slots[i]) continue;
            let j = this.nextCustomerSpot(i);
            if (j >= this.slots.length) continue;
            if (this.keepVipLeft && i === SpotRight && j === SpotLeft && this.slots[j]!.vip) {
                const next = this.nextCustomerSpot(SpotLeft);
                if (next < this.slots.length) {
                    // Chỉ xét người kế ngay sau VIP, không vượt qua một VIP khác trong hàng.
                    if (!this.slots[next]!.vip) j = next;
                } else if (this.nextData < this.data.length && !this.vipLists.has(this.data[this.nextData])) {
                    // Không còn khách ở chỗ chờ: fillTail đưa khách thường mới vào thẳng bên phải.
                    continue;
                }
            }
            if (j <= SpotLeft && !this.hasWaiting()) break;
            const a = this.slots[j]!;
            this.slots[i] = a;
            this.slots[j] = null;
            this.moveTo(a, i);
        }
        this.fillTail();
    }

    /** Khách kế tiếp còn trong hàng; khách đã nhận đủ món đang chờ đi ra không được kéo sang chỗ khác. */
    private nextCustomerSpot(after: number): number {
        let next = after + 1;
        while (next < this.slots.length && (!this.slots[next] || this.slots[next]!.leaving)) next++;
        return next;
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
        const name = (a.prefab || a.visual.node.name).replace(/^Customer_/, '');
        return this.loadGenders().get(name) ?? 0;
    }

    /** Bảng giới tính theo tên prefab (bỏ tiền tố Customer_) từ customers.json, đọc lười. */
    private loadGenders(): Map<string, number> {
        if (this.genders) return this.genders;
        const map = new Map<string, number>();
        const regions = (this.customerData?.json as { regions?: { vip?: { prefab?: string; gender?: number }; customers?: { prefab?: string; gender?: number }[] }[] } | undefined)?.regions ?? [];
        for (const r of regions) for (const c of [...(r.customers ?? []), ...(r.vip ? [r.vip] : [])]) if (c.prefab) map.set(c.prefab, c.gender ?? 0);
        this.genders = map;
        return map;
    }
}
