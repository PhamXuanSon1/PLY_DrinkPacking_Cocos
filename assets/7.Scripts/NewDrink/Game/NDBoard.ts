import { _decorator, Color, Component, SpriteFrame, Vec3 } from 'cc';
import { DrinkDef, DrinkLevel, StationState, Tile } from './NDData';
import { NDConfig } from './NDConfig';
import { NDLanes, Unit } from './NDLanes';
import { NDTray } from './NDTray';
import { NDConveyor } from './NDConveyor';
import { NDMixStations } from './NDMixStations';
import { NDStation } from './NDStation';
import { NDFx } from './NDFx';
import { NDServe } from './NDServe';
import { NDCustomers } from './NDCustomers';
import { NDRecipeBubble } from './NDRecipeBubble';
import { px2world, sfx, FxType } from './NDKit';
const { ccclass, property } = _decorator;

interface Target { s: number; j: number; }

export const ND_BOARD_ACTION_EVENT = 'nd-board-action';

/**
 * DemoBoard (port DrinkBoard, chế độ lane): chạm khối đầu lane -> topping bay vào mọi ly cần nó, dư vào khay;
 * ly đủ -> giao khách / đỗ quầy, trạm nhận ly kế tiếp từ băng chuyền.
 * Pack (2–3 ô cùng khay): chỉ lấy được khi toàn bộ topping có chỗ (PackReady gốc), lấy cả khay một lần (TapPack).
 */
@ccclass('NDBoard')
export class NDBoard extends Component {
    @property(NDConfig) config: NDConfig | null = null;
    @property(NDLanes) lanes: NDLanes | null = null;
    @property(NDTray) tray: NDTray | null = null;
    @property(NDConveyor) conveyor: NDConveyor | null = null;
    @property(NDMixStations) mix: NDMixStations | null = null;
    @property(NDFx) fx: NDFx | null = null;
    @property(NDServe) serve: NDServe | null = null;
    @property(NDCustomers) customers: NDCustomers | null = null;
    @property({ type: NDRecipeBubble, tooltip: 'Bong bóng công thức khi chạm ly trên băng chuyền' }) recipeBubble: NDRecipeBubble | null = null;
    @property recipePopStagger = 0.06;
    @property recipePopDuration = 0.28;
    @property cardOutStagger = 0.04;
    @property cardOutDuration = 0.2;
    @property({ tooltip: 'bán kính bụi khi lấy một phần (px Board)' }) launchPuffRadius = 28;

    tapFilter: ((lane: number) => boolean) | null = null;
    onTapped: (lane: number) => void = () => { };
    checkMoves: () => void = () => { };
    leftEdge: () => number = () => -1e4;

    states: StationState[] = [];
    private trayFlights = 0;
    private draining = false;

    get stations(): NDStation[] { return this.mix ? this.mix.stations : []; }
    get ready() { return this.states.length > 0; }

    private icon(id: string): SpriteFrame | null { return this.config!.icon(id); }
    private tint(id: string): Color { return this.config!.tint(id); }

    build(level: DrinkLevel) {
        const cfg = this.config!;
        this.lanes!.init(level.grid, id => this.icon(id));
        this.tray!.init();
        this.conveyor!.pivotOf = c => { const d = cfg.cup(c); return d ? [d.plainPivot.x, d.plainPivot.y] : null; };
        this.conveyor!.init(level.cups, c => cfg.cup(c)?.plain ?? null);
        this.states = this.stations.map(() => new StationState());
        this.serve!.releaseHeld = () => this.releaseHeld();
        this.serve!.hasHeld = () => this.hasHeld;
    }

    fillStations() { for (let i = 0; i < this.stations.length; i++) this.refill(i, false); }

    /** LoadMore: lane / khay / băng mới; trạm trống nhận ly và trượt vào từ trái. */
    loadMore(more: DrinkLevel): number {
        const cfg = this.config!;
        this.lanes!.init(more.grid, id => this.icon(id));
        this.lanes!.conceal();
        this.tray!.init();
        this.conveyor!.init(more.cups, c => cfg.cup(c)?.plain ?? null);
        let end = 0, order = 0;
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

    private live(s: number) { return !!this.states[s] && this.states[s].open; }

    /** Targets: ô công thức chưa giữ chỗ khớp topping ở trạm sống; ưu tiên ly khách đang muốn, rồi trạm trái, rồi ô. */
    private targets(id: string, max: number): Target[] {
        const list: Target[] = [];
        for (let s = 0; s < this.states.length; s++) {
            if (!this.live(s)) continue;
            const st = this.states[s];
            st.drink!.toppings.forEach((t, j) => { if (!st.reserved[j] && t === id) list.push({ s, j }); });
        }
        const wanted = new Map<number, number>();
        for (const t of list) if (!wanted.has(t.s)) wanted.set(t.s, this.customers!.frontWants(this.states[t.s].drink!) ? 0 : 1);
        const x = (s: number) => this.stations[s].node.getWorldPosition().x;
        list.sort((a, b) => (wanted.get(a.s)! - wanted.get(b.s)!) || (x(a.s) - x(b.s)) || (a.j - b.j));
        return list.slice(0, max);
    }

    /** số ô công thức còn trống cần topping id (không giới hạn) */
    private openFor(id: string): number { return this.targets(id, 1e6).length; }

    get trayFree() { return this.tray!.freeCount; }

    toppingAt(world: Vec3) { return this.lanes!.laneAt(world); }

    getHintTile(drinkId: string | undefined): { lane: number; tile: number } | null {
        const lanes = this.lanes;
        if (!lanes) return null;
        const station = this.states.find(state => state.open && state.drink?.id === drinkId);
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

    tapOther(world: Vec3) {
        const cup = this.conveyor!.indexAt(world);
        if (cup >= 0) this.showRecipe(cup); else this.hideRecipe();
    }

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
        this.node.emit(ND_BOARD_ACTION_EVENT);
    }

    /** PackReady: tổng phần không có ly nhận ≤ chỗ trống khay. */
    private packReady(u: Unit): boolean {
        const need = new Map<string, number>();
        for (const t of u.tiles) need.set(t.topping, (need.get(t.topping) ?? 0) + t.count);
        let overflow = 0;
        need.forEach((n, id) => { overflow += Math.max(0, n - Math.min(n, this.openFor(id))); });
        return overflow <= this.trayFree;
    }

    private canTake(u: Unit | null): boolean {
        if (!u) return false;
        if (u.isPack) return this.packReady(u);
        return this.trayFree > 0 || this.openFor(u.tiles[0].topping) > 0;
    }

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

    release(lane: number) { this.lanes!.frontCell(lane)?.release(); }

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
        this.node.emit(ND_BOARD_ACTION_EVENT);
    }

    private tapLane(lane: number) {
        const col = this.lanes!;
        const cell = col.frontCell(lane);
        const u = col.front(lane);
        const tile = u ? u.tiles[0] : null;
        const targets = tile ? this.targets(tile.topping, tile.count) : [];
        const use = tile ? Math.min(tile.count, targets.length + this.trayFree) : 0;
        if (!tile || use <= 0) { cell?.fail(); sfx(FxType.Blocked); return; }
        const from = col.iconCenterWorld(lane);
        const scale = col.iconWorldScale(lane);
        const id = tile.topping;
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
        this.node.emit(ND_BOARD_ACTION_EVENT);
    }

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
            sfx(completes ? FxType.LandEnd : FxType.LandNormal);
            if (!completes) this.fx!.splash(view.cupMouth, tint);
            view.showTopping(id, this.fx!.comboSquash(order));
            view.playToppingDone(j);
            if (!completes) { this.checkMoves(); return; }
            view.cupView?.stopAnticipate();
            this.completeStation(station);
        };
        this.fx!.flyTopping(this.icon(id), from, scale, tint, () => view.cupMouth, order * this.fx!.stagger, true, land);
    }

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

    refreshBoard() { this.drainTray(); this.checkMoves(); }

    releaseHeld() {
        for (let s = 0; s < this.states.length; s++) {
            const st = this.states[s];
            if (!st || !st.held || this.serve!.blocked(st.drink!)) continue;
            st.held = false;
            this.completeStation(s);
            this.checkMoves();
        }
    }

    get hasHeld() { return this.states.some(st => st && st.held); }
    get hasCups() { return this.states.some(st => st && !!st.drink); }
    get idle() { return this.trayFlights === 0 && this.states.every(st => !st || !st.busy); }

    getActivity(): { active: boolean; busy: boolean } {
        let active = false, busy = this.trayFlights > 0;
        for (const st of this.states) {
            if (!st) continue;
            if (st.busy) busy = true;
            if (st.drink) active = true;
        }
        return { active, busy };
    }

    canMove(): boolean {
        for (let l = 0; l < this.lanes!.columns; l++) if (this.canTake(this.lanes!.front(l))) return true;
        return false;
    }

    private completeStation(s: number) {
        const drink = this.states[s].drink!;
        const serve = this.serve!;
        if (serve.blocked(drink)) { this.states[s].held = true; this.checkMoves(); return; }
        serve.leaving();
        const value = drink.price;
        const view = this.stations[s];
        this.fx!.playCupDone(view.cupCenter, this.tint(drink.toppings[drink.toppings.length - 1]));
        const center = view.cupCenter;
        const cup = view.detachCup();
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
        this.fx!.playCompletePop(cup, () => view.playCardOut(this.cardOutStagger, this.cardOutDuration), fly => {
            if (!this.states[s].drink) view.hide();
            this.refill(s, true);
            serve.route(fly, drink, value);
        });
    }

    /** Refill: ly kế tiếp từ đầu băng chuyền bay vào trạm, thẻ công thức bật lên. */
    private refill(s: number, animate: boolean) {
        let onExit: ((p: Vec3) => void) | null = null;
        this.hideRecipe();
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
        st.arriving = true;
        this.refreshBoard();
        const holder = view.cupHolder!;
        cup.active = false;
        onExit = from => {
            if (this.states[s] !== st || !cup.isValid) return;
            cup.active = true;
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

    private seat(s: number, drink: DrinkDef): StationState {
        const st = StationState.seat(drink);
        this.states[s] = st;
        this.stations[s].show(this.config!.cup(drink.cup)?.prefab ?? null, drink.toppings.map(id => this.icon(id)));
        return st;
    }
}
