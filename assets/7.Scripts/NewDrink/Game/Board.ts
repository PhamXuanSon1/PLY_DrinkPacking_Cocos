import { _decorator, Color, Component, instantiate, Node, SpriteFrame, Vec3 } from 'cc';
import { DrinkDef, DrinkLevel, StationState, Tile } from './Data';
import { Config } from './Config';
import { Lanes, Unit } from './Lanes';
import { Tray } from './Tray';
import { Conveyor } from './Conveyor';
import { MixStations } from './MixStations';
import { MixBelt } from './MixBelt';
import { Station } from './Station';
import { Fx } from './Fx';
import { Serve } from './Serve';
import { Customers } from './Customers';
import { RecipeBubble } from './RecipeBubble';
import { px2world, sfx, FxType } from './Kit';
const { ccclass, property } = _decorator;

/** Ô công thức đích: trạm thứ `s`, ô topping thứ `j` trong công thức ly của trạm đó. */
interface Target { s: number; j: number; }

/** Event phát trên node Board mỗi khi người chơi thao tác thành công (chạm khối / chạm ly băng chuyền); HandManager nghe để ẩn tay gợi ý. */
export const BOARD_ACTION_EVENT = 'nd-board-action';

/**
 * DemoBoard (port DrinkBoard, chế độ lane): chạm khối đầu lane -> topping bay vào mọi ly cần nó, dư vào khay;
 * ly đủ -> giao khách / đỗ quầy, trạm nhận ly kế tiếp từ băng chuyền.
 * Pack (2–3 ô cùng khay): chỉ lấy được khi toàn bộ topping có chỗ (PackReady gốc), lấy cả khay một lần (TapPack).
 *
 * Vị trí trong scene: gắn trên node Board (gốc hệ px bàn chơi), trỏ tới Lanes, Tray, CupConveyor, MixStations, Fx, Serve, Customers.
 * Ai gọi: Game.start() gọi build() + fillStations() và nối các callback checkMoves / leftEdge; Game chuyển chạm vào
 * qua toppingAt() / press() / release() / tapTopping() / tapOther(). HandManager gọi getHintTile() để chọn khối gợi ý.
 * Board gọi xuống: Lanes (lấy khối), Tray (giữ chỗ/đổ khay), Conveyor (lấy ly kế), Station (hiển thị ly + thẻ),
 * Fx (topping bay, ly xong), Serve (giao ly).
 * Trạng thái logic của từng trạm nằm ở `states` (StationState), tách khỏi phần hiển thị (Station).
 */
@ccclass('Board')
export class Board extends Component {
    @property({ type: Config, tooltip: 'Config dữ liệu chung: icon/màu topping, prefab ly, thông số luật chơi' }) config: Config | null = null;
    @property({ type: Lanes, tooltip: 'Các lane khối topping; người chơi chạm khối đầu lane để lấy topping' }) lanes: Lanes | null = null;
    @property({ type: Tray, tooltip: 'Khay chờ chứa topping dư khi chưa có ly nào cần (trống = Game tự tìm)' }) tray: Tray | null = null;
    @property({ type: Conveyor, tooltip: 'Băng chuyền ly (CupConveyor): cấp ly kế tiếp cho trạm trống (trống = Game tự tìm)' }) conveyor: Conveyor | null = null;
    @property({ type: MixStations, tooltip: 'Dãy trạm pha Station_0..3 nơi ly nhận topping (scene thường; scene MixBelt để trống)' }) mix: MixStations | null = null;
    @property({ type: MixBelt, tooltip: 'Băng chuyền trạm pha (scene MixBelt): có thì Board chạy chế độ belt, không cần Conveyor / MixStations' }) belt: MixBelt | null = null;
    @property({ type: Fx, tooltip: 'Lớp hiệu ứng: topping bay, bụi, ly hoàn thành, combo' }) fx: Fx | null = null;
    @property({ type: Serve, tooltip: 'Bộ giao ly: ly xong bay tới khách hoặc đỗ lên quầy' }) serve: Serve | null = null;
    @property({ type: Customers, tooltip: 'Hàng khách; dùng để ưu tiên ly khách đang muốn (trống = Game tự tìm)' }) customers: Customers | null = null;
    @property({ type: RecipeBubble, tooltip: 'Bong bóng công thức hiện khi chạm ly trên băng chuyền' }) recipeBubble: RecipeBubble | null = null;
    @property({ tooltip: 'Độ trễ giữa từng ô công thức khi thẻ bật lên (giây); lớn = các ô bật lần lượt chậm hơn' }) recipePopStagger = 0.06;
    @property({ tooltip: 'Thời gian mỗi ô công thức phóng 0→1 khi thẻ bật lên (giây)' }) recipePopDuration = 0.28;
    @property({ tooltip: 'Độ trễ giữa từng ô khi thẻ công thức thu lại lúc ly xong (giây)' }) cardOutStagger = 0.04;
    @property({ tooltip: 'Thời gian mỗi ô phình rồi thu về 0 khi ly xong (giây)' }) cardOutDuration = 0.2;
    @property({ tooltip: 'Bán kính bụi tại khối khi chỉ lấy được một phần topping (px Board); lớn = bụi to hơn' }) launchPuffRadius = 28;

    /** Bộ lọc lane được phép chạm (tutorial); null = mọi lane. Do bên ngoài gán. */
    tapFilter: ((lane: number) => boolean) | null = null;
    /** Callback sau mỗi lần lấy khối thành công (tutorial / thống kê). */
    onTapped: (lane: number) => void = () => { };
    /** Game gán: kiểm tra còn nước đi không (kẹt -> thua). */
    checkMoves: () => void = () => { };
    /** Game gán: X world của mép trái màn hình (trạm trượt vào từ đây khi LoadMore). */
    leftEdge: () => number = () => -1e4;

    /** Trạng thái logic từng trạm (cùng chỉ số với `stations`). */
    states: StationState[] = [];
    /** Số topping đang bay vào khay (chưa đáp) — còn > 0 thì bàn chơi chưa "rảnh". */
    private trayFlights = 0;
    /** Cờ chống gọi lồng drainTray (fill -> checkMoves -> ... -> drainTray). */
    private draining = false;
    /** Chế độ belt: ly chưa lên băng, theo thứ tự level.cups (DemoBoard.feed). */
    private feed: DrinkDef[] = [];

    get stations(): Station[] { return this.belt ? this.belt.stations : this.mix ? this.mix.stations : []; }
    /** Đã build xong (có trạng thái trạm) thì mới nhận chạm. */
    get ready() { return this.states.length > 0; }

    private icon(id: string): SpriteFrame | null { return this.config!.icon(id); }
    private tint(id: string): Color { return this.config!.tint(id); }

    /** Dựng màn từ level: nạp lane, xoá khay, nạp băng chuyền, tạo trạng thái trống cho từng trạm, nối callback với Serve. */
    build(level: DrinkLevel) {
        const cfg = this.config!;
        // level chỉ định số line: bật / xếp đúng số lane đó (scene phải dựng sẵn đủ lane)
        if (level.lanes > 0 && level.lanes !== this.lanes!.columns) {
            if (level.lanes > this.lanes!.laneRoots.length) console.warn(`[Board] level cần ${level.lanes} line nhưng ToppingLanes chỉ có ${this.lanes!.laneRoots.length} lane dựng sẵn`);
            this.lanes!.laneCount = level.lanes;
        }
        this.lanes!.init(level.grid, id => this.icon(id));
        this.tray!.init();
        if (this.belt) {
            this.belt.build();
            this.belt.onExited = s => this.onBeltExit(s);
            this.belt.onStationsChanged = () => this.refreshBoard();
            // giữ ở exitX khi: còn topping bay tới, ly đang bay vào, hoặc ly vừa xong đang bật lên (closing, ly đã tách khỏi trạm)
            this.belt.holdAtExit = s => { const st = this.states[s]; return !!st && (st.pending > 0 || st.arriving || (st.closing && !st.drink)); };
            this.feed = level.cups.slice();
        } else {
            this.conveyor!.pivotOf = c => { const d = cfg.cup(c); return d ? [d.plainPivot.x, d.plainPivot.y] : null; };
            this.conveyor!.init(level.cups, c => cfg.cup(c)?.plain ?? null);
        }
        this.prewarmCups(level);
        if (this.belt) for (const st of this.stations) st.hide();
        this.states = this.stations.map(() => new StationState());
        this.serve!.releaseHeld = () => this.releaseHeld();
        this.serve!.hasHeld = () => this.hasHeld;
    }

    /** Tạo trước khối lane + ly cho một level sẽ nạp sau (gọi trước build của level hiện tại; build sau đó trả khối về pool). */
    prewarm(level: DrinkLevel) {
        this.lanes!.init(level.grid, id => this.icon(id));
        this.prewarmCups(level);
    }

    /** Kho ly ẩn dùng chung cho mọi trạm, theo tên prefab (mỗi loại 1 ly). */
    private cupCache = new Map<string, Node>();

    /**
     * Tạo trước (ẩn) đúng các loại ly có trong level, mỗi loại 1 ly trong kho chung của các trạm — không tạo mọi loại ly
     * của game, cũng không nhân theo số trạm. Loại đã có trong kho (hoặc đang ở trạm) thì bỏ qua.
     */
    private prewarmCups(level: DrinkLevel) {
        const cfg = this.config!;
        for (const st of this.stations) st.useCache(this.cupCache);
        const parent = this.stations[0]?.cupHolder;
        if (!parent) return;
        const inUse = new Set(this.stations.map(st => st.cupRoot?.name ?? ''));
        const seen = new Set<number>();
        for (const d of level.cups) {
            if (seen.has(d.cup)) continue;
            seen.add(d.cup);
            const p = cfg.cup(d.cup)?.prefab;
            const name = p?.data ? p.data.name : '';
            if (!p || inUse.has(name) || this.cupCache.get(name)?.isValid) continue;
            const n = instantiate(p);
            n.active = false;
            parent.addChild(n);
            this.cupCache.set(name, n);
        }
    }

    /** Lúc vào màn: mọi trạm nhận ly đầu băng chuyền ngay (không animation). */
    fillStations() {
        if (this.belt) { this.fillBelt(); return; }
        for (let i = 0; i < this.stations.length; i++) this.refill(i, false);
    }

    /** Belt: xếp min(số trạm, số ly) trạm lên băng, mỗi trạm sống nhận một ly đầu hàng chờ (DemoBoard.FillBelt). */
    private fillBelt() {
        const belt = this.belt!;
        belt.layout(Math.min(this.stations.length, this.feed.length));
        for (let s = 0; s < this.stations.length; s++) {
            this.stations[s].hide();
            if (!belt.isAlive(s)) { this.states[s] = new StationState(); continue; }
            this.seat(s, this.feed.shift()!);
            this.stations[s].showCard();
        }
        this.refreshBoard();
    }

    /**
     * Belt: trạm s qua mép phải. Còn ly (đang pha / đang chốt) thì để MixBelt đưa về cuối hàng giữ nguyên ly;
     * trạm trống nhận ly kế tiếp, hết ly thì bỏ trạm khỏi băng (DemoBoard.OnBeltExit).
     */
    private onBeltExit(s: number) {
        const st = this.states[s];
        if (st && (st.drink || st.closing)) return;
        if (this.feed.length === 0) { this.stations[s].hide(); this.belt!.remove(s); return; }
        this.seat(s, this.feed.shift()!);
        this.stations[s].showCard();
    }

    /** Trạm s trong vùng nhận topping (không có belt thì luôn đúng). */
    private inZone(s: number) { return !this.belt || this.belt.inZone(s); }

    /**
     * Belt: topping `id` còn cần ở đâu đó — ô công thức chưa giữ chỗ của trạm trên băng (kể cả ngoài màn),
     * hoặc ly trong hàng chờ khi còn trạm trống để nhận ly (DemoBoard.StillNeeded).
     */
    private stillNeeded(id: string): boolean {
        for (const st of this.states) {
            if (!st || !st.drink || st.closing) continue;
            if (st.drink.toppings.some((t, j) => !st.reserved[j] && t === id)) return true;
        }
        if (!this.feedCanSeat()) return false;
        return this.feed.some(d => d.toppings.indexOf(id) >= 0);
    }

    /** Belt: còn trạm sống đang trống (sẽ nhận ly từ hàng chờ khi qua mép phải). */
    private feedCanSeat(): boolean {
        for (let s = 0; s < this.states.length; s++) {
            const st = this.states[s];
            if (this.belt!.isAlive(s) && (!st || !st.drink)) return true;
        }
        return false;
    }

    /**
     * LoadMore: lane / khay / băng mới; trạm trống nhận ly và trượt vào từ trái.
     * Trả về thời điểm (giây, tính từ bây giờ) mọi animation vào màn kết thúc: max(trạm trượt, lane trồi lên, băng trồi lên).
     */
    loadMore(more: DrinkLevel): number {
        const cfg = this.config!;
        this.lanes!.init(more.grid, id => this.icon(id));
        this.lanes!.conceal();
        this.tray!.init();
        this.conveyor!.init(more.cups, c => cfg.cup(c)?.plain ?? null);
        this.prewarmCups(more);
        let end = 0, order = 0;
        // Duyệt phải -> trái: trạm phải nhất trượt trước (order 0), các trạm sau trễ thêm slideStagger.
        for (let s = this.stations.length - 1; s >= 0; s--) {
            if (this.states[s].drink || this.states[s].closing) continue;
            this.refill(s, false);
            if (!this.states[s].drink) continue;
            end = this.mix!.slide(s, this.leftEdge(), order * this.mix!.slideStagger);
            order++;
        }
        this.refreshBoard();
        return Math.max(end, this.lanes!.rise(), this.conveyor!.rise());
    }

    /** Trạm s đang mở nhận topping (có ly, chưa chốt, không đang bay vào). */
    private live(s: number) { return !!this.states[s] && this.states[s].open && this.inZone(s); }

    /**
     * Targets: ô công thức chưa giữ chỗ khớp topping ở trạm sống; ưu tiên ly khách đang muốn, rồi trạm trái, rồi ô.
     * Trả về tối đa `max` đích; không giữ chỗ (fill() mới giữ chỗ).
     */
    private targets(id: string, max: number): Target[] {
        const list: Target[] = [];
        for (let s = 0; s < this.states.length; s++) {
            if (!this.live(s)) continue;
            const st = this.states[s];
            st.drink!.toppings.forEach((t, j) => { if (!st.reserved[j] && t === id) list.push({ s, j }); });
        }
        // Hạng ưu tiên theo trạm: 0 = ly khách đang chờ muốn, 1 = chưa ai muốn.
        const wanted = new Map<number, number>();
        for (const t of list) if (!wanted.has(t.s)) wanted.set(t.s, this.customers!.frontWants(this.states[t.s].drink!) ? 0 : 1);
        const x = (s: number) => this.stations[s].node.getWorldPosition().x;
        list.sort((a, b) => (wanted.get(a.s)! - wanted.get(b.s)!) || (x(a.s) - x(b.s)) || (a.j - b.j));
        return list.slice(0, max);
    }

    /** Số ô công thức còn trống cần topping id (không giới hạn). */
    private openFor(id: string): number { return this.targets(id, 1e6).length; }

    /** Số ô trống của khay (ô đã giữ chỗ cho topping đang bay tính là đã dùng). */
    get trayFree() { return this.tray!.freeCount; }

    /** Lane dưới điểm chạm (world), -1 nếu không trúng khối nào. */
    toppingAt(world: Vec3) { return this.lanes!.laneAt(world); }

    /**
     * Chọn khối để HandManager chỉ tay gợi ý: chỉ xét khối đầu lane đang hiện, qua tapFilter và lấy được (canTake).
     * Ưu tiên ô topping khớp ô công thức sớm nhất (chưa giữ chỗ) của trạm đang pha `drinkId`; không khớp thì lấy lane hợp lệ đầu tiên.
     * Trả về { lane, tile: chỉ số ô trong khối } hoặc null nếu không có khối nào lấy được.
     */
    getHintTile(drinkId: string | undefined): { lane: number; tile: number } | null {
        const lanes = this.lanes;
        if (!lanes) return null;
        const station = this.states.find((state, s) => this.live(s) && state.drink?.id === drinkId);
        const recipe = station?.drink?.toppings ?? [];
        let best: { lane: number; tile: number } | null = null;
        let bestRank = recipe.length;
        for (let lane = 0; lane < lanes.columns; lane++) {
            const unit = lanes.front(lane);
            if (!unit || !lanes.frontCell(lane)?.node.activeInHierarchy ||
                (this.tapFilter && !this.tapFilter(lane)) || !this.canTake(unit)) continue;
            best ??= { lane, tile: 0 };
            for (let tile = 0; tile < unit.tiles.length; tile++) {
                const rank = recipe.findIndex((id, i) => id === unit.tiles[tile].topping && !station?.reserved[i]);
                if (rank < 0 || rank >= bestRank) continue;
                best = { lane, tile };
                bestRank = rank;
                if (rank === 0) return best;
            }
        }
        return best;
    }

    /** Chạm ngoài khối: trúng ly băng chuyền thì mở bong bóng công thức, chạm chỗ khác thì đóng bong bóng. */
    tapOther(world: Vec3) {
        if (!this.conveyor) return;
        const cup = this.conveyor.indexAt(world);
        if (cup >= 0) this.showRecipe(cup); else this.hideRecipe();
    }

    /** Đóng bong bóng công thức nếu đang mở. */
    hideRecipe() { if (this.recipeBubble && this.recipeBubble.isOpen) this.recipeBubble.hide(); }

    /** Chạm ly trên băng chuyền: nhún + mở bong bóng công thức cạnh ly (port DrinkBoard.ShowRecipe). */
    private showRecipe(cup: number) {
        const cv = this.conveyor!;
        if (cv.isMoving) return;
        const drink = cv.getShown(cup), target = cv.getCup(cup);
        if (!drink || !target) return;
        cv.bounce(cup);
        sfx(FxType.Click);
        this.recipeBubble?.show(target, drink.toppings.map(id => this.icon(id)));
        this.node.emit(BOARD_ACTION_EVENT);
    }

    /** PackReady: tổng phần không có ly nhận ≤ chỗ trống khay (gộp số lượng theo từng loại topping trong khay). */
    private packReady(u: Unit): boolean {
        const need = new Map<string, number>();
        for (const t of u.tiles) need.set(t.topping, (need.get(t.topping) ?? 0) + t.count);
        let overflow = 0;
        need.forEach((n, id) => { overflow += Math.max(0, n - Math.min(n, this.openFor(id))); });
        return overflow <= this.trayFree;
    }

    /**
     * Khối có lấy được không: pack phải đủ chỗ cho toàn bộ (PackReady); khối thường chỉ cần còn ≥ 1 chỗ
     * (ly cần hoặc khay trống) vì được phép lấy một phần.
     */
    private canTake(u: Unit | null): boolean {
        if (!u) return false;
        if (u.isPack) return this.packReady(u);
        return this.trayFree > 0 || this.openFor(u.tiles[0].topping) > 0;
    }

    /**
     * Nhấn xuống khối đầu lane: hợp lệ (lane còn khối, qua tapFilter) thì khối lún xuống và trả true;
     * không thì rung + âm Blocked, trả false. Chưa lấy topping — việc đó ở tapTopping khi thả tay.
     */
    press(lane: number): boolean {
        const cell = this.lanes!.frontCell(lane);
        if (this.lanes!.front(lane) && (!this.tapFilter || this.tapFilter(lane))) {
            cell?.press();
            return true;
        }
        cell?.fail();
        sfx(FxType.Blocked);
        return false;
    }

    /** Thả tay: khối đầu lane bật lại hình dạng thường. */
    release(lane: number) { this.lanes!.frontCell(lane)?.release(); }

    /** Thả tay trên khối: lấy khối đầu lane (pack -> tapPack, khối thường -> tapLane). */
    tapTopping(lane: number) {
        if (this.tapFilter && !this.tapFilter(lane)) return;
        const u = this.lanes!.front(lane);
        if (u && u.isPack) this.tapPack(lane, u); else this.tapLane(lane);
    }

    /** TapPack: lấy cả khay; từng ô bay vào ly cần, phần dư vào khay. */
    private tapPack(lane: number, u: Unit) {
        const col = this.lanes!;
        const cell = col.frontCell(lane);
        if (!this.packReady(u)) { cell?.fail(); sfx(FxType.Blocked); return; }
        // Chụp lại dữ liệu ô + vị trí/scale icon trước col.take() vì take() đổi khối đầu lane.
        const tiles: Tile[] = u.tiles.map(t => new Tile(t.topping, t.count, t.pack));
        const from = tiles.map((_, k) => col.iconCenterWorld(lane, k));
        const scale = tiles.map((_, k) => col.iconWorldScale(lane, k));
        col.take(lane);
        let order = 0;
        tiles.forEach((t, k) => {
            const targets = this.targets(t.topping, t.count);
            for (const g of targets) this.fill(g.s, t.topping, order++, g.j, from[k], scale[k]);
            for (let i = targets.length; i < t.count; i++) this.sendToTray(t.topping, from[k], scale[k], order++);
        });
        sfx(FxType.TapTopping);
        this.refreshBoard();
        this.onTapped(lane);
        this.node.emit(BOARD_ACTION_EVENT);
    }

    /**
     * Lấy khối thường (1 loại topping, count phần): mỗi phần bay vào một ô công thức cần nó, phần dư vào khay.
     * Không đủ chỗ cho hết thì chỉ lấy một phần (`use`), khối ở lại lane với số còn lại + hiệu ứng bật + bụi.
     */
    private tapLane(lane: number) {
        const col = this.lanes!;
        const cell = col.frontCell(lane);
        const u = col.front(lane);
        const tile = u ? u.tiles[0] : null;
        const targets = tile ? this.targets(tile.topping, tile.count) : [];
        // Số phần lấy được = min(số phần của khối, số ly cần + số ô khay trống).
        const use = tile ? Math.min(tile.count, targets.length + this.trayFree) : 0;
        if (!tile || use <= 0) { cell?.fail(); sfx(FxType.Blocked); return; }
        const from = col.iconCenterWorld(lane);
        const scale = col.iconWorldScale(lane);
        const id = tile.topping;
        // taken = lấy hết khối (bỏ khỏi lane); ngược lại chỉ trừ bớt số phần.
        const taken = use >= tile.count;
        let puffAt: Vec3 | null = null;
        if (!taken && cell) puffAt = cell.node.getWorldPosition();
        if (taken) col.take(lane); else col.consume(lane, use);
        let order = 0;
        for (const t of targets) this.fill(t.s, id, order++, t.j, from, scale);
        for (let k = targets.length; k < use; k++) this.sendToTray(id, from, scale, order++);
        if (!taken && cell) {
            cell.launch();
            if (puffAt) this.fx!.puff(puffAt, px2world(this.launchPuffRadius));
        }
        sfx(FxType.TapTopping);
        this.refreshBoard();
        this.onTapped(lane);
        this.node.emit(BOARD_ACTION_EVENT);
    }

    /**
     * Cho 1 phần topping `id` bay vào ô công thức j của trạm `station`.
     * Giữ chỗ ngay (reserved/remaining/pending) để lần chạm tiếp theo không nhắm trùng ô; topping cuối thì chốt trạm (closing)
     * và cho ly lắc chờ. Khi bay tới: splash + lớp topping + tick ô; nếu là topping cuối -> completeStation.
     * `order` = thứ tự trong lượt bay (dùng cho độ trễ stagger và độ nảy combo).
     */
    private fill(station: number, id: string, order: number, j: number, from: Vec3, scale: number) {
        const st = this.states[station];
        st.reserved[j] = true;
        st.remaining--;
        st.pending++;
        const completes = st.remaining === 0;
        if (completes) st.closing = true;
        const view = this.stations[station];
        view.markTopping(j);
        if (completes) view.cupView?.startAnticipate();
        const tint = this.tint(id);
        const land = () => {
            st.pending--;
            const cupReady = st.remaining === 0 && st.pending === 0;
            sfx(cupReady ? FxType.LandEnd : FxType.LandNormal);
            if (!cupReady) this.fx!.splash(view.cupMouth, tint);
            view.showTopping(id, this.fx!.comboSquash(order));
            view.playToppingDone(j);
            if (!cupReady) { this.checkMoves(); return; }
            view.cupView?.stopAnticipate();
            this.completeStation(station);
        };
        this.fx!.flyTopping(this.icon(id), from, scale, tint, () => view.cupMouth, order * this.fx!.stagger, true, land);
    }

    /**
     * Cho 1 phần topping dư bay vào ô trống trái nhất của khay (giữ chỗ ngay).
     * Khi đáp: hiện icon, thử đổ khay vào ly cần (drainTray), dồn khay sang trái, kiểm tra nước đi.
     */
    private sendToTray(id: string, from: Vec3, scale: number, order: number) {
        const tray = this.tray!;
        const slot = tray.reserve(id);
        if (slot < 0) return;
        this.trayFlights++;
        this.fx!.flyTopping(this.icon(id), from, scale, this.tint(id), () => tray.position(slot), order * this.fx!.stagger, false, () => {
            this.trayFlights = Math.max(0, this.trayFlights - 1);
            tray.land(slot, this.icon(id));
            sfx(FxType.LandNormal);
            this.drainTray();
            tray.compact();
            this.checkMoves();
        });
    }

    /**
     * DrainTray: topping đã đáp trong khay mà có ly cần (ô công thức trống) thì tự bay sang ly đó.
     * Topping đang bay tới khay (chưa đáp) không được lấy.
     */
    private drainTray() {
        const tray = this.tray!;
        if (this.draining || !this.ready) return;
        this.draining = true;
        let moved = false;
        for (let i = 0; i < tray.capacity; i++) {
            if (!tray.isLanded(i)) continue;
            const id = tray.itemAt(i)!;
            const t = this.targets(id, 1);
            if (t.length === 0) continue;
            const from = tray.iconCenter(i);
            const scale = tray.iconWorldScale(i);
            tray.takeAt(i);
            this.fill(t[0].s, id, 0, t[0].j, from, scale);
            moved = true;
        }
        if (moved) tray.compact();
        this.draining = false;
    }

    /** Sau mỗi thay đổi trạng thái: đổ khay vào ly cần rồi kiểm tra còn nước đi. */
    refreshBoard() { this.drainTray(); this.checkMoves(); }

    /**
     * Ly đủ topping nhưng bị giữ lại (held) vì quầy đầy và khách không cần: khi Serve báo đã có chỗ / khách cần thì cho đi tiếp.
     * Serve gọi mỗi frame qua callback releaseHeld.
     */
    releaseHeld() {
        for (let s = 0; s < this.states.length; s++) {
            const st = this.states[s];
            if (!st || !st.held || this.serve!.blocked(st.drink!)) continue;
            st.held = false;
            this.completeStation(s);
            this.checkMoves();
        }
    }

    /** Có trạm nào đang giữ ly xong chờ chỗ giao không. */
    get hasHeld() { return this.states.some(st => st && st.held); }
    /** Còn trạm nào có ly không. */
    get hasCups() { return this.states.some(st => st && !!st.drink); }
    /** Bàn chơi rảnh: không topping bay vào khay và không trạm nào bận (đang chốt, ly đang bay vào, topping đang bay tới). */
    get idle() { return this.trayFlights === 0 && this.states.every(st => !st || !st.busy); }

    /**
     * Dùng cho kiểm tra kẹt: active = còn trạm có ly; busy = còn animation đang chạy (khay/trạm).
     * Game chỉ tính kẹt khi active && !busy.
     */
    getActivity(): { active: boolean; busy: boolean } {
        let active = false, busy = this.trayFlights > 0;
        for (const st of this.states) {
            if (!st) continue;
            if (st.busy) busy = true;
            if (st.drink) active = true;
        }
        return { active, busy };
    }

    /**
     * Chọn lane cho bot tự chơi (Ply Preview "Tự chơi"); -1 = nên chờ (ly đang bay / trạm sắp vào vùng nhận).
     * Chấm điểm từng khối đầu lane lấy được: topping vào thẳng ly đang cần +3, topping phải nằm khay +1 nếu vẫn còn cần
     * về sau, -3 nếu không. Luôn chừa ≥ 1 ô khay. Điểm ≤ 0 chỉ lấy khi `desperate` (chờ lâu không có gì đổi) — đào lane.
     */
    autoPick(desperate = false): number {
        const L = this.lanes;
        if (!L || !this.ready) return -1;
        const free = this.trayFree;
        // topping trạm đang có ly (trên băng) còn thiếu, theo số ô chưa giữ chỗ
        const onBelt = new Map<string, number>();
        for (const st of this.states) {
            if (!st || !st.drink || st.closing) continue;
            st.drink.toppings.forEach((t, j) => { if (!st.reserved[j]) onBelt.set(t, (onBelt.get(t) ?? 0) + 1); });
        }
        const inTray = (id: string) => { let c = 0; for (let i = 0; i < this.tray!.capacity; i++) if (this.tray!.itemAt(i) === id) c++; return c; };
        let best = -1, bestScore = -1e9;
        for (let l = 0; l < L.columns; l++) {
            const u = L.front(l);
            if (!u || (this.tapFilter && !this.tapFilter(l)) || !this.canTake(u)) continue;
            const per = new Map<string, number>();
            for (const t of u.tiles) per.set(t.topping, (per.get(t.topping) ?? 0) + t.count);
            let direct = 0, over = 0, score = 0;
            per.forEach((n, id) => {
                const d = Math.min(n, this.openFor(id));
                direct += d;
                over += n - d;
                const later = Math.max(0, (onBelt.get(id) ?? 0) - d - inTray(id));   // trạm trên băng sẽ cần
                const keep = Math.min(n - d, later);
                score += d * 3 + keep * 1 + (n - d - keep) * -3;
            });
            // khối thường được lấy một phần: phần thừa vượt khay chỉ là phần ở lại lane
            if (!u.isPack) over = Math.min(over, free);
            if (!u.isPack && over >= free && direct === 0) continue;
            if (desperate && direct > 0 && over >= free) score -= 50;   // lấp kín khay: chỉ khi không còn cách khác
            // khay đầy dễ thua: luôn chừa 1 ô, trừ khi đã chờ lâu (desperate) và khối có topping vào thẳng ly
            if (over > 0 && over > free - (desperate && direct > 0 ? 0 : 1)) continue;
            if (!desperate && over > 0 && free - over < 2) continue;
            score -= over * 0.5;
            if (score > bestScore) { bestScore = score; best = l; }
        }
        if (best >= 0 && bestScore <= 0 && !desperate) return -1;
        return best;
    }

    /** Bot thử thua: ưu tiên topping dư làm đầy khay, tránh topping giúp khách đang đợi. */
    autoPickLose(): number {
        const lanes = this.lanes;
        if (!lanes || !this.ready) return -1;
        let best = -1, bestScore = -Infinity;
        for (let lane = 0; lane < lanes.columns; lane++) {
            const unit = lanes.front(lane);
            if (!unit || (this.tapFilter && !this.tapFilter(lane)) || !this.canTake(unit)) continue;
            const per = new Map<string, number>();
            for (const tile of unit.tiles) per.set(tile.topping, (per.get(tile.topping) ?? 0) + tile.count);
            let direct = 0, overflow = 0;
            per.forEach((count, id) => {
                const needed = Math.min(count, this.openFor(id));
                direct += needed;
                overflow += count - needed;
            });
            if (!unit.isPack) overflow = Math.min(overflow, this.trayFree);
            const score = overflow * 10 - direct * 3;
            if (score > bestScore) { bestScore = score; best = lane; }
        }
        return best;
    }

    /** Còn ít nhất một lane có khối đầu lấy được (không xét tapFilter). */
    canMove(): boolean {
        if (this.belt) return this.canMoveBelt();
        for (let l = 0; l < this.lanes!.columns; l++) if (this.canTake(this.lanes!.front(l))) return true;
        return false;
    }

    /**
     * Belt (DemoBoard.CanMoveColumns khi có belt): khối thường lấy được nếu khay còn chỗ hoặc topping còn cần ở bất kỳ
     * trạm nào (trạm ngoài màn sẽ chạy vào); pack vẫn phải PackReady. Topping trong khay mà còn cần cũng là còn nước.
     */
    private canMoveBelt(): boolean {
        const lanes = this.lanes!, free = this.trayFree > 0;
        for (let l = 0; l < lanes.columns; l++) {
            const u = lanes.front(l);
            if (!u) continue;
            if (u.isPack) { if (this.packReady(u)) return true; continue; }
            if (free || this.stillNeeded(u.tiles[0].topping)) return true;
        }
        const tray = this.tray!;
        for (let i = 0; i < tray.capacity; i++) if (tray.isLanded(i) && this.stillNeeded(tray.itemAt(i)!)) return true;
        return false;
    }

    /**
     * Ly ở trạm s đã đủ topping: nếu không còn chỗ giao (quầy đầy, khách không cần) thì giữ lại (held) chờ releaseHeld.
     * Ngược lại: chữ khen/combo, tách ly khỏi trạm, pop thành ly thành phẩm, thu thẻ, trạm nhận ly mới, rồi Serve.route giao ly.
     */
    private completeStation(s: number) {
        const drink = this.states[s].drink!;
        const serve = this.serve!;
        if (serve.blocked(drink)) { this.states[s].held = true; this.checkMoves(); return; }
        // Báo Serve có 1 ly đang trên đường (giữ trước 1 chỗ quầy) để blocked() của trạm khác tính đúng.
        serve.leaving();
        const value = drink.price;
        const view = this.stations[s];
        this.fx!.playCupDone(view.cupCenter, this.tint(drink.toppings[drink.toppings.length - 1]));
        const center = view.cupCenter;
        const cup = view.detachCup();
        // Trạng thái trống nhưng closing = true: trạm chưa nhận topping cho tới khi refill() đặt ly mới.
        this.states[s] = new StationState();
        this.states[s].closing = true;
        if (!cup) {
            // Trạm không có prefab ly: burst + ly thành phẩm xuất hiện tại tâm, giữ revealHold rồi giao.
            this.fx!.burst(center);
            view.hide();
            const fly = this.fx!.makeDrinkFly(this.config!.cup(drink.cup)?.full ?? null, center, serve.queue!.drinkHeight);
            this.scheduleOnce(() => { this.refill(s, true); serve.route(fly, drink, value); }, this.fx!.revealHold);
            return;
        }
        // trên băng MixBelt trạm vẫn chạy trong lúc ly bật: cho cú bật bám theo CupAnchor của trạm
        this.fx!.playCompletePop(cup, () => view.playCardOut(this.cardOutStagger, this.cardOutDuration), fly => {
            // Chỉ ẩn trạm nếu chưa có ly mới được đặt vào trong lúc pop.
            if (!this.states[s].drink) view.hide();
            this.refill(s, true);
            serve.route(fly, drink, value);
        }, this.belt ? view.cupHolder : null);
    }

    /**
     * Refill: ly kế tiếp từ đầu băng chuyền bay vào trạm, thẻ công thức bật lên.
     * animate = false: đặt ly + thẻ ngay (lúc vào màn). Hết ly trên băng: trạm về trạng thái trống.
     */
    private refill(s: number, animate: boolean) {
        // onExit được gán sau (bên dưới); Conveyor gọi callback khi ly rời đầu băng (bất đồng bộ), lúc đó onExit đã có.
        let onExit: ((p: Vec3) => void) | null = null;
        this.hideRecipe();
        if (this.belt) {
            // Belt: trạm vừa giao ly thành ô trống chạy tiếp, qua mép phải mới nhận ly mới (onBeltExit).
            this.stations[s].hide();
            this.states[s] = new StationState();
            this.refreshBoard();
            return;
        }
        const drink = this.conveyor!.tryTake(animate, p => onExit && onExit(p));
        if (!drink) {
            this.states[s] = new StationState();
            if (!animate) this.stations[s].hide();
            this.refreshBoard();
            return;
        }
        const st = this.seat(s, drink);
        const view = this.stations[s];
        const cup = view.cupRoot;
        if (!animate || !cup) { view.showCard(); this.refreshBoard(); return; }
        view.hideCard();
        // arriving = true: trạm chưa nhận topping cho tới khi ly bay vào xong.
        st.arriving = true;
        this.refreshBoard();
        const holder = view.cupHolder!;
        cup.active = false;
        onExit = from => {
            // Trạm đã đổi trạng thái (vd level mới) hoặc ly đã bị huỷ thì bỏ animation.
            if (this.states[s] !== st || !cup.isValid) return;
            cup.active = true;
            // Tạm đưa ly sang lớp Fx để bay từ băng chuyền tới trạm, tới nơi thì gắn lại vào CupAnchor.
            const ws = holder.getWorldScale();
            cup.setParent(this.fx!.node);
            cup.setWorldPosition(from);
            cup.setWorldScale(ws);
            this.fx!.flyTile(cup, holder.getWorldPosition(), cup.scale.clone(), false, () => {
                if (!cup.isValid) return;
                cup.setParent(holder);
                cup.setPosition(0, 0, 0);
                cup.setScale(1, 1, 1);
                if (this.states[s] !== st) return;
                this.fx!.arriveSquashNode(holder);
                st.arriving = false;
                view.playCardIn(this.recipePopStagger, this.recipePopDuration);
                this.refreshBoard();
            });
        };
    }

    /** Đặt ly `drink` vào trạm s: tạo StationState mới + hiển thị prefab ly và icon công thức trên thẻ. */
    private seat(s: number, drink: DrinkDef): StationState {
        const st = StationState.seat(drink);
        this.states[s] = st;
        this.stations[s].show(this.config!.cup(drink.cup)?.prefab ?? null, drink.toppings.map(id => this.icon(id)));
        return st;
    }
}
