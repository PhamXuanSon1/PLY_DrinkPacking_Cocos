import { _decorator, Camera, CCInteger, Component, Enum, EventTouch, Input, input, JsonAsset, Node, Vec3, view } from 'cc';
import { EDITOR } from 'cc/env';
import { buildLevel, DrinkBookJson, DrinkLevel, LevelJson, randomGrid, seededRandom, splitFirstOrder } from './Data';
import { Config } from './Config';
import { LevelSource } from './LevelSource';
import { Board } from './Board';
import { Serve } from './Serve';
import { Customers } from './Customers';
import { FestivalTimer } from './FestivalTimer';
import { FestivalBanner } from './FestivalBanner';
import { IntroLogo } from '../../Intro/IntroLogo';
import { AutoPlay, AutoPlayMode } from './AutoPlay';
import { Space } from './Kit';
import { CUSTOMER_DONE_EVENT, DRINK_DELIVERED_EVENT, INGREDIENT_TAP_EVENT, LEVEL_LOSE_EVENT, LEVEL_START_EVENT, LEVEL_WIN_EVENT } from '../../Gameplay/GameEvents';
import { ui } from '../../Manager/UI';
import { gc } from '../../Tool/GameController';
const { ccclass, property } = _decorator;

/** Cách mở đầu game: chọn trong Inspector của Game. */
export enum IntroMode {
    /** Không tutorial: vào thẳng level chính (banner lễ hội rồi đồng hồ như bình thường). */
    None = 0,
    /** Tutorial cũ: màn tutorialLevel riêng (2 khách) có nhân vật nói thoại, xong mới nạp level chính. */
    Tutorial = 1,
    /** Lễ hội thay tutorial: popup lễ hội ngay, lượt đầu chỉ 1 khách; trả xong mới mở hàng và đếm giờ. */
    FestivalFirstOrder = 2,
}
Enum(IntroMode);

/**
 * DemoGameController (port LevelController) cho scene có sẵn: mọi node bàn chơi đã được Map Composer "Áp dụng"
 * vào scene (khối lane, ly băng chuyền, ly trạm, khách, bong bóng) — runtime chỉ đọc dữ liệu level để chơi, không dựng màn.
 * Dữ liệu level: `levelData` (JSON do composer bake, ưu tiên) hoặc `level` (JsonAsset trong 9.Levels/NewDrink/Levels).
 * Thắng: phát LEVEL_WIN_EVENT trên node này (WinPopup nghe) + ui.onWin nếu có.
 * Thua: kẹt (không còn nước đi) quá Config.noMoveLoseDelay giây -> LEVEL_LOSE_EVENT (+ ui.onLose nếu bật useBaseEndcard).
 * Festival (level có `festival`, scene MixBelt): hết `festival.time` giây cũng thua; đuổi khách VIP hết giờ mà quầy
 * không đủ chỗ trả ly cũng thua. Board có `belt` thì chạy chế độ băng chuyền trạm pha (không cần Conveyor / MixStations).
 *
 * Vị trí trong scene: node điều khiển chính của PlayScene. Game nhận chạm toàn màn (input global) rồi chuyển cho Board,
 * nối callback giữa Board / Serve / Customers, và tự tìm bù các component con nếu liên kết bị rơi khi lưu scene.
 * Game kế thừa LevelSource: Lanes và Conveyor (xem trước trong editor) giữ tham chiếu `game: LevelSource` kéo trong Inspector,
 * không import Game để tránh import vòng Game -> Board -> Lanes/Conveyor.
 * StoreRedirect khoá thao tác qua `inputLocked`; HandManager đọc `ended`, `board`, `customers` để hiện tay gợi ý.
 */
@ccclass('Game')
export class Game extends LevelSource {
    @property({ type: JsonAsset, tooltip: 'File level_xxx.json, chỉ dùng khi levelData trống' }) level: JsonAsset | null = null;
    @property({ type: IntroMode, tooltip: 'Cách mở đầu game.\nNone: vào thẳng level chính.\nTutorial: màn tutorial riêng 2 khách có nhân vật nói thoại (logic cũ).\nFestivalFirstOrder: popup lễ hội ngay, lượt đầu chỉ 1 khách; trả xong order khách đó thì các khách khác mới xếp hàng đi vào và đồng hồ bắt đầu chạy.' }) introMode: IntroMode = IntroMode.Tutorial;
    @property({ type: JsonAsset, tooltip: 'Màn tutorial riêng: đúng 2 khách, mỗi khách 1 ly; xong mới nạp level chính', visible(this: Game) { return this.introMode === IntroMode.Tutorial; } }) tutorialLevel: JsonAsset | null = null;
    @property({ multiline: true, tooltip: 'JSON level do Map Composer bake (ưu tiên hơn `level`); sửa tay cũng được, lỗi JSON thì dùng `level`' }) levelData = '';
    @property({ type: JsonAsset, tooltip: 'Bảng đồ uống drinks.json (trống = lấy từ Config)' }) drinks: JsonAsset | null = null;
    @property({ type: Config, tooltip: 'Config dữ liệu chung: icon, prefab ly, xu mỗi topping, thời gian chờ thua' }) config: Config | null = null;
    @property({ type: Board, tooltip: 'Board điều phối bàn chơi (lane, khay, trạm, băng chuyền)' }) board: Board | null = null;
    @property({ type: Serve, tooltip: 'Bộ giao ly xong cho khách / quầy' }) serve: Serve | null = null;
    @property({ type: Customers, tooltip: 'Hàng khách gọi món; trống = tự tìm trong Board' }) customers: Customers | null = null;
    @property({ type: Node, tooltip: 'Node Board (gốc hệ px bàn chơi); dùng đổi px Board sang world và tìm component con' }) boardSpace: Node | null = null;
    @property({ type: Camera, tooltip: 'Camera vẽ bàn chơi, dùng đổi toạ độ chạm sang world và tính mép màn hình' }) camera: Camera | null = null;
    @property({ tooltip: 'Dùng đồng hồ festival (TimeBar): bật = đếm festival.time của level, hết giờ thì thua; tắt = ẩn TimeBar, chơi không giới hạn thời gian' }) useTimer = true;
    @property({ type: FestivalTimer, tooltip: 'Đồng hồ festival trên Canvas (level có festival.time); level không có hoặc tắt useTimer thì bị ẩn', visible(this: Game) { return this.useTimer; } }) timer: FestivalTimer | null = null;
    @property({ type: FestivalBanner, tooltip: 'Banner "FESTIVAL!" chạy lúc vào màn festival (trống = không có); đồng hồ chỉ bắt đầu đếm sau khi banner tắt' }) banner: FestivalBanner | null = null;
    @property({ type: IntroLogo, tooltip: 'Intro logo (LogoFlyIntro): banner đợi logo bay xong mới chạy; trống = chạy sau bannerDelay' }) introLogo: IntroLogo | null = null;
    @property({ tooltip: 'Banner chạy sớm nhất sau bấy nhiêu giây kể từ lúc vào màn (giây)', visible(this: Game) { return !!this.banner; } }) bannerDelay = 0.3;
    @property({ tooltip: 'Bật = không bao giờ thua khi kẹt / hết giờ (như tutorial gốc)' }) disableLose = false;

    @property({ group: { name: 'Random lane', id: 'rnd' }, tooltip: 'Bật = bỏ lưới lane của level, sinh lại từ chính các ly: random pack (nối 2–3 nguyên liệu) và nhân số lượng, tổng nguyên liệu đúng bằng số cần (không thừa, không thiếu)' }) randomLanes = false;
    @property({ group: { name: 'Random lane', id: 'rnd' }, slide: true, range: [0, 1, 0.05], tooltip: 'Xác suất một khối là pack (khay nối nhiều nguyên liệu khác loại)', visible(this: Game) { return this.randomLanes; } }) packChance = 0.3;
    @property({ group: { name: 'Random lane', id: 'rnd' }, type: CCInteger, range: [2, 3, 1], tooltip: 'Số nguyên liệu ít nhất trong một pack', visible(this: Game) { return this.randomLanes; } }) packMin = 2;
    @property({ group: { name: 'Random lane', id: 'rnd' }, type: CCInteger, range: [2, 3, 1], tooltip: 'Số nguyên liệu nhiều nhất trong một pack', visible(this: Game) { return this.randomLanes; } }) packMax = 3;
    @property({ group: { name: 'Random lane', id: 'rnd' }, slide: true, range: [0, 1, 0.05], tooltip: 'Xác suất một khối thường được nhân (×2, ×3…)', visible(this: Game) { return this.randomLanes; } }) multChance = 0.4;
    @property({ group: { name: 'Random lane', id: 'rnd' }, type: CCInteger, min: 1, tooltip: 'Hệ số nhân nhỏ nhất', visible(this: Game) { return this.randomLanes; } }) multMin = 2;
    @property({ group: { name: 'Random lane', id: 'rnd' }, type: CCInteger, min: 1, tooltip: 'Hệ số nhân lớn nhất', visible(this: Game) { return this.randomLanes; } }) multMax = 3;
    @property({ group: { name: 'Random lane', id: 'rnd' }, type: CCInteger, min: 1, tooltip: 'Chỉ gộp / nối nguyên liệu trong bấy nhiêu nguyên liệu kế tiếp theo thứ tự ly (nhỏ = giữ sát thứ tự cần dùng, dễ hơn)', visible(this: Game) { return this.randomLanes; } }) lookAhead = 8;
    @property({ group: { name: 'Random lane', id: 'rnd' }, type: CCInteger, min: 0, tooltip: 'Seed: 0 = mỗi lần chơi một kiểu khác; > 0 = luôn ra cùng một lưới (editor xem trước theo seed này, 0 thì dùng số level)', visible(this: Game) { return this.randomLanes; } }) randomSeed = 0;
    @property({ tooltip: 'Độ trễ từ lúc thắng tới khi phát event / mở popup thắng (giây)' }) winPopupDelay = 1;
    @property({ tooltip: 'Độ trễ từ lúc thua tới khi phát event / mở popup thua (giây)' }) losePopupDelay = 0.6;
    @property({ tooltip: 'Gọi thêm ui.onWin / onLose của base (tắt nếu chỉ dùng WinPopup qua event)' }) useBaseEndcard = false;

    /** Đã thắng/thua — chặn mọi thao tác và kiểm tra tiếp theo. */
    ended = false;
    /** Đang kẹt (còn ly nhưng không lấy được khối nào). */
    stuck = false;
    /** Lane đang được nhấn giữ (-1 = không) và id ngón tay đang nhấn — chỉ theo một ngón tại một thời điểm. */
    private pressed = -1;
    private pressId = -1;
    /** Đã hẹn giờ thua (playOutOfMove) chưa. */
    private loseArmed = false;
    private tmp = new Vec3();
    /** Festival: giây còn lại (< 0 = không đếm) và tổng giây. */
    private timeLeft = -1;
    private timeTotal = 0;
    /** Đồng hồ festival chưa đếm (đang chờ banner). */
    private timerHold = false;
    /** Giây còn phải chờ trước khi chạy banner (< 0 = không có banner chờ chạy). */
    private bannerWait = -1;
    private mainLevel: DrinkLevel | null = null;
    /** Tốc độ băng đã setup; tutorial cho băng đứng yên rồi trả lại khi vào màn chính. */
    private mainBeltSpeed = 0;

    /**
     * Dựng DrinkLevel từ levelData (ưu tiên) hoặc JsonAsset `level`, cùng bảng đồ uống.
     * Trả null nếu thiếu dữ liệu. Cũng được Lanes/Conveyor gọi trong editor để xem trước (qua LevelSource).
     */
    makeLevel(): DrinkLevel | null {
        const book = (this.drinks ?? this.config?.drinks)?.json as DrinkBookJson | undefined;
        if (!book) return null;
        let json: LevelJson | null = null;
        if (this.levelData && this.levelData.trim()) {
            try { json = JSON.parse(this.levelData); } catch (e) { console.warn('[Game] levelData lỗi JSON', e); }
        }
        if (!json && this.level) json = this.level.json as LevelJson;
        if (!json) return null;
        const lvl = buildLevel(json, book, this.config!.coinPerTopping);
        if (this.randomLanes) {
            const seed = this.randomSeed > 0 ? this.randomSeed : EDITOR ? lvl.number * 7919 + 17 : Math.floor(Math.random() * 1e9) + 1;
            lvl.grid = randomGrid(lvl.cups, {
                lanes: lvl.lanes || this.board?.lanes?.columns || Math.max(1, lvl.grid.length),
                packChance: this.packChance, packMin: this.packMin, packMax: this.packMax,
                multChance: this.multChance, multMin: this.multMin, multMax: this.multMax, lookAhead: this.lookAhead,
            }, seededRandom(seed));
        }
        return lvl;
    }

    /** Config cho bản xem trước trong editor (LevelSource). */
    get levelConfig(): Config | null { return this.config; }

    /** Số trạm pha trong MixStations (LevelSource); chưa kéo Board/MixStations thì coi là 4. */
    get stationCount(): number { return this.board?.belt?.stations.length || this.board?.mix?.stations.length || 4; }

    /** Dữ liệu level đầu vào để Lanes/Conveyor biết khi nào dựng lại bản xem trước (LevelSource). */
    previewDeps(): unknown[] {
        return [this.levelData, this.level, this.drinks, this.config, this.config?.toppings, this.config?.cups,
            this.randomLanes, this.packChance, this.packMin, this.packMax, this.multChance, this.multMin, this.multMax, this.lookAhead, this.randomSeed];
    }

    /** Vào màn: đặt hệ px Board, dựng level, nối callback giữa Board/Serve/Customers, đổ ly vào trạm, bật nghe chạm. */
    start() {
        const { board, serve } = this;
        Space.board = this.boardSpace ?? board?.node ?? null;
        const main = this.makeLevel();
        if (!main) { console.warn('[Game] chưa có dữ liệu level'); return; }
        this.mainLevel = main;
        const book = (this.drinks ?? this.config?.drinks)?.json as DrinkBookJson | undefined;
        const tutorial = this.introMode === IntroMode.Tutorial && this.tutorialLevel && book
            ? buildLevel(this.tutorialLevel.json as LevelJson, book, this.config!.coinPerTopping) : null;
        if (tutorial && (tutorial.customers.length !== 2 || tutorial.customers.some(c => c.length !== 1) || tutorial.cups.length !== 2))
            console.warn('[Game] tutorialLevel cần đúng 2 khách, mỗi khách 1 ly và tổng 2 ly');
        let lvl = tutorial ?? main;
        this.tutorialInProgress = !!tutorial;
        this.tutorialBlocking = !!tutorial;
        const firstOrder = this.introMode === IntroMode.FestivalFirstOrder;
        this.firstOrder = firstOrder;
        if (!board || !serve) { console.error('[Game] Thiếu Board hoặc Serve trên Game'); return; }
        const cust = this.resolveBoardLinks(board, serve);
        if (!cust) return;
        board.checkMoves = () => this.checkMoves();
        board.leftEdge = () => this.edgeX(0);
        serve.checkMoves = () => this.checkMoves();
        serve.ended = () => this.ended;
        cust.fullOf = d => this.config!.cup(d.cup)?.full ?? null;
        cust.onAllDone = () => { if (!this.tutorialInProgress) this.win(); };
        cust.running = () => !this.ended && !this.tutorialBlocking;
        cust.onDrinkDelivered = () => this.node.emit(DRINK_DELIVERED_EVENT, this.tutorialInProgress || this.firstOrder);
        // tham số 3: khách VIP thì thời gian mưa tiền (giây) để StoreRedirect đợi xu rơi xong mới ra store
        cust.onCustomerServed = a => this.node.emit(CUSTOMER_DONE_EVENT, a.vip, this.tutorialInProgress || this.firstOrder,
            a.vip ? cust.fx?.coinRainDuration ?? 0 : 0);
        cust.onQueueOpened = () => this.endFirstOrder();
        cust.rightEdge = () => this.edgeX(1);
        serve.onServeFull = () => { if (!this.disableLose) this.lose(); };
        // Lượt đầu: băng / lane chỉ có ly và nguyên liệu của khách đầu; phần còn lại nạp khi mở hàng (endFirstOrder).
        this.firstOrderRest = null;
        if (firstOrder) {
            const k = Customers.soloIndex(main.customers, main.festival);
            const split = k >= 0 && main.customers.length > 1
                ? splitFirstOrder(main, main.customers[k], main.lanes || board.lanes!.columns) : 'không có khách thường cho lượt đầu';
            if (typeof split === 'string') console.warn('[Game] FestivalFirstOrder: ' + split + ' — dựng nguyên level');
            else { lvl = split.first; this.firstOrderRest = split.rest; }
        }
        if ((lvl.scene === 'mixbelt') !== !!board.belt)
            console.warn(`[Game] level ${lvl.number} scene="${lvl.scene}" nhưng Board ${board.belt ? 'có' : 'không có'} MixBelt — có thể sai scene`);
        if (board.belt) {
            this.mainBeltSpeed = board.belt.speed;
            // Lượt đầu (Lễ hội thay tutorial): băng đứng yên tới khi khách đầu nhận đủ món.
            if (firstOrder) board.belt.speed = 0;
            // Ly của khách đầu căn giữa màn hình (n ly dàn đều quanh tâm).
            if (this.firstOrderRest) board.belt.startXOverride = (lvl.cups.length - 1) * 0.5 * board.belt.spacing;
            if (tutorial) {
                // Hai ly tutorial đứng yên cạnh nhau: băng không chạy trong tutorial.
                board.belt.speed = 0;
                board.belt.startXOverride = board.belt.spacing * 0.5;
            }
            board.belt.edges = () => [this.edgeX(0), this.edgeX(1)];
            // Chỉ dừng khi thắng/thua; khoá thao tác / ra store (StoreRedirect) băng vẫn chạy.
            board.belt.canRun = () => !this.ended;
        }
        // Tạo trước khối / ly của phần còn lại để lúc mở hàng không phải instantiate.
        if (this.firstOrderRest) board.prewarm(this.firstOrderRest);
        board.build(lvl);
        board.fillStations();
        serve.init();
        const festivalBanner = !tutorial && !!main.festival && !!this.banner;
        if (firstOrder) {
            // Lượt đầu không thua; khách đầu đi vào lúc banner tắt dần (không có banner thì vào ngay).
            this.firstOrderDisableLose = this.disableLose;
            this.disableLose = true;
            if (!festivalBanner) cust.init(main.customers, main.looks, main.festival, true);
        } else cust.init(lvl.customers, lvl.looks, lvl.festival);
        this.startTimer(tutorial || firstOrder ? 0 : this.useTimer ? main.festival?.time ?? 0 : 0);
        this.timerHold = firstOrder;
        // Banner FESTIVAL!: chờ intro logo xong rồi chạy; đồng hồ giữ nguyên tới khi banner tắt
        if (festivalBanner) {
            this.bannerWait = this.bannerDelay;
            this.timerHold = true;
            this.node.emit('festival-banner-queued');
        }
        input.on(Input.EventType.TOUCH_START, this.onDown, this);
        input.on(Input.EventType.TOUCH_END, this.onUp, this);
        input.on(Input.EventType.TOUCH_CANCEL, this.onUp, this);
        this.node.emit(LEVEL_START_EVENT);
        // Ply Preview "Tự chơi": đăng ký bot cho shim gọi vào
        this.auto = new AutoPlay(this);
        const bot = this.auto;
        (globalThis as unknown as { __plyAutoPlay?: unknown }).__plyAutoPlay = {
            start: (o?: { speed?: number; mode?: AutoPlayMode }) => bot.start(o?.speed ?? 1, o?.mode ?? 'win'),
            stop: () => bot.stop(),
            state: () => bot.state(),
        };
    }

    /**
     * Kiểm tra các liên kết kéo trong Inspector (Board.lanes/tray/conveyor/mix, Serve.queue, Customers); báo lỗi + trả null nếu thiếu.
     * Customers lấy từ Game, Board hoặc Serve (cái nào đã kéo) và gán chung cho cả ba.
     */
    private resolveBoardLinks(board: Board, serve: Serve): Customers | null {
        const root = this.boardSpace ?? board.node;
        const customers = this.customers ?? board.customers ?? serve.customers;
        this.customers ??= customers;
        board.customers ??= customers;
        serve.customers ??= customers;

        const need: Record<string, unknown> = { Customers: customers, Lanes: board.lanes, Tray: board.tray, ServeQueue: serve.queue };
        // scene MixBelt: trạm nằm trên băng (Board.belt), không có băng ly / dãy trạm đứng yên
        if (!board.belt) { need.Conveyor = board.conveyor; need.MixStations = board.mix; }
        const missing = Object.entries(need).filter(([, component]) => !component).map(([name]) => name);
        // khay / lane / trạm bị tắt trong scene thì component không onLoad, chơi sẽ lỗi: bật lại và báo
        for (const c of [board.tray, board.lanes, board.belt, board.mix]) {
            if (c && !c.node.activeInHierarchy) {
                console.warn('[Game] ' + c.node.name + ' đang bị tắt trong scene, tự bật lại (bàn chơi cần node này)');
                for (let n: Node | null = c.node; n && n !== root.parent; n = n.parent) n.active = true;
            }
        }
        if (missing.length) {
            console.error('[Game] Chưa kéo liên kết trong Inspector (' + root.name + '): ' + missing.join(', '));
            return null;
        }
        return customers;
    }

    onDestroy() {
        this.auto?.stop();
        const w = globalThis as unknown as { __plyAutoPlay?: unknown };
        if (this.auto && w.__plyAutoPlay) delete w.__plyAutoPlay;
        input.off(Input.EventType.TOUCH_START, this.onDown, this);
        input.off(Input.EventType.TOUCH_END, this.onUp, this);
        input.off(Input.EventType.TOUCH_CANCEL, this.onUp, this);
    }

    /** Banner FESTIVAL! đang chờ chạy hoặc đang hiện (HandManager ẩn tay gợi ý trong lúc này). */
    get bannerBusy(): boolean { return (!this.tutorialInProgress && this.bannerWait >= 0) || !!this.banner?.isPlaying; }

    /** Bật đồng hồ festival `seconds` giây (0 = không giới hạn: ẩn đồng hồ). */
    private startTimer(seconds: number) {
        this.timeTotal = Math.max(0, seconds);
        this.timeLeft = this.timeTotal > 0 ? this.timeTotal : -1;
        if (this.timer) {
            this.timer.node.active = this.timeLeft > 0;
            if (this.timeLeft > 0) this.timer.show(this.timeLeft, this.timeTotal);
        }
    }

    /** Tutorial kết thúc: hiện lễ hội, khách màn chính đi vào trước khi banner fade hết. */
    beginMainLevel() {
        const main = this.mainLevel, board = this.board, serve = this.serve, customers = this.customers;
        if (!this.tutorialInProgress || !main || !board || !serve || !customers) return;
        this.unschedule(this.playOutOfMove);
        this.loseArmed = false;
        this.stuck = false;
        if (board.belt) {
            board.belt.speed = this.mainBeltSpeed;
            board.belt.startXOverride = null;
        }
        board.build(main);
        board.fillStations();
        serve.init();
        this.tutorialInProgress = false;
        this.startTimer(0);
        let customersStarted = false;
        const startCustomers = () => {
            if (customersStarted) return;
            customersStarted = true;
            customers.init(main.customers, main.looks, main.festival);
            this.node.emit(LEVEL_START_EVENT);
        };
        if (main.festival && this.banner) {
            this.timerHold = true;
            this.bannerWait = -1;
            this.node.emit('festival-banner-queued');
            const duration = this.banner.play(() => {
                this.unschedule(startCustomers);
                startCustomers();
                this.startTimer(this.useTimer ? main.festival?.time ?? 0 : 0);
                this.timerHold = false;
                this.node.emit('festival-banner-finished');
            });
            // Khách đầu đi trong 2 * walkDuration với sineOut: sau 1/3 thời gian
            // đã đi nửa đường. Canh mốc đó tại 90% fade-out của banner.
            if (!customersStarted) {
                const enterDelay = Math.max(0, duration - this.banner.closeDuration * 0.1 - customers.walkDuration * 2 / 3);
                if (enterDelay > 0) this.scheduleOnce(startCustomers, enterDelay);
                else startCustomers();
            }
        } else {
            startCustomers();
            this.startTimer(this.useTimer ? main.festival?.time ?? 0 : 0);
            this.timerHold = false;
        }
    }

    /**
     * Lễ hội thay tutorial: chạy banner, khách đầu đi vào canh lúc banner tắt dần (giống beginMainLevel).
     * Đồng hồ vẫn giữ tới khi khách đầu nhận đủ món (endFirstOrder).
     */
    private playFirstOrderBanner() {
        const main = this.mainLevel!, customers = this.customers!, banner = this.banner!;
        let customersStarted = false;
        const startCustomers = () => {
            if (customersStarted || this.ended) return;
            customersStarted = true;
            customers.init(main.customers, main.looks, main.festival, true);
        };
        const duration = banner.play(() => {
            this.unschedule(startCustomers);
            startCustomers();
            this.node.emit('festival-banner-finished');
        });
        if (customersStarted) return;
        const enterDelay = Math.max(0, duration - banner.closeDuration * 0.1 - customers.walkDuration * 2 / 3);
        if (enterDelay > 0) this.scheduleOnce(startCustomers, enterDelay);
        else startCustomers();
    }

    /** Khách đầu nhận đủ món: các khách sau xếp hàng đi vào, băng chạy lại, bật luật thua và bắt đầu đếm giờ. */
    private endFirstOrder() {
        if (!this.firstOrder) return;
        this.firstOrder = false;
        this.disableLose = this.firstOrderDisableLose;
        const board = this.board, rest = this.firstOrderRest;
        if (board?.belt) {
            board.belt.speed = this.mainBeltSpeed;
            board.belt.startXOverride = null;
        }
        if (board && rest) {
            // Nạp phần còn lại: băng xếp ly mới và chạy lại, nguyên liệu mới trồi từ dưới lên (chặn chạm tới khi trồi xong).
            this.firstOrderRest = null;
            board.build(rest);
            board.fillStations();
            this.serve?.init();
            board.lanes!.conceal();
            const rise = board.lanes!.rise();
            this.rising = true;
            this.scheduleOnce(() => { this.rising = false; this.checkMoves(); }, rise);
        }
        this.startTimer(this.useTimer ? this.mainLevel?.festival?.time ?? 0 : 0);
        this.timerHold = false;
        this.checkMoves();
    }

    /** Đếm giờ festival (TickTimer): dừng khi hết game / bị khoá; về 0 thì thua (trừ disableLose). */
    update(dt: number) {
        if (this.tutorialInProgress) return;
        if (this.bannerWait >= 0) {
            this.bannerWait = Math.max(0, this.bannerWait - dt);
            if (this.bannerWait <= 0 && !this.introLogo?.IsPlaying) {
                this.bannerWait = -1;
                if (this.firstOrder) this.playFirstOrderBanner();
                else this.banner!.play(() => {
                    this.startTimer(this.useTimer ? this.mainLevel?.festival?.time ?? 0 : 0);
                    this.timerHold = false;
                    this.node.emit('festival-banner-finished');
                });
            }
        }
        if (this.timerHold || this.timeLeft <= 0 || this.ended || this.locked) return;
        this.timeLeft = Math.max(0, this.timeLeft - dt);
        this.timer?.show(this.timeLeft, this.timeTotal);
        if (this.timeLeft > 0) return;
        if (this.disableLose) { this.timeLeft = -1; this.timer?.stop(); return; }
        this.lose();
    }

    /** Mép trái (0) / phải (1) màn hình, toạ độ world (không có camera thì trả ±1e4). */
    private edgeX(side: 0 | 1): number {
        if (!this.camera) return side ? 1e4 : -1e4;
        const vs = view.getVisibleSizeInPixel();
        const w = this.camera.screenToWorld(new Vec3(side ? vs.width : 0, vs.height / 2, 0), new Vec3());
        return w.x;
    }

    /** Đổi điểm chạm (pixel màn hình) sang world qua camera; trả về vector tạm dùng chung (`tmp`), đừng giữ lại. */
    private world(e: EventTouch): Vec3 {
        const loc = e.getLocation();
        if (!this.camera) return this.tmp.set(loc.x, loc.y, 0);
        return this.camera.screenToWorld(new Vec3(loc.x, loc.y, 0), this.tmp);
    }

    /** Khoá thao tác bàn chơi từ ngoài (StoreRedirect khi đủ số click / hết giờ / đủ số ly). */
    inputLocked = false;
    /** IntroTutorial đang hiện thoại: chặn chạm bàn chơi nhưng vẫn nhận chạm để chuyển thoại. */
    tutorialBlocking = false;
    /** Giữ banner lễ hội và đồng hồ cho tới khi tutorial hai khách kết thúc. */
    tutorialInProgress = false;
    /** Lễ hội thay tutorial: đang ở lượt đầu (chỉ 1 khách, chưa đếm giờ, không thua). */
    firstOrder = false;
    private firstOrderDisableLose = false;
    /** Phần level còn lại sau lượt đầu (null = không tách, dựng nguyên level). */
    private firstOrderRest: DrinkLevel | null = null;
    /** Nguyên liệu đang trồi lên lúc mở hàng: chưa cho chạm bàn chơi. */
    rising = false;
    /** Bot tự chơi của Ply Preview đang chạy: StoreRedirect không khoá màn để ra store. */
    autoPlaying = false;
    /** Bot tự chơi (window.__plyAutoPlay cho Ply Preview). */
    private auto: AutoPlay | null = null;
    /** Khoá mọi thao tác trên bàn chơi (khối nguyên liệu, ly băng chuyền...): đã ra store (gc.stopGame) hoặc bị khoá từ ngoài. */
    private get locked(): boolean { return this.inputLocked || !!gc?.stopped; }

    /** Chạm xuống: trúng khối lane thì nhấn giữ khối đó (nhớ lane + id ngón); không trúng thì xử lý chạm khác (ly băng chuyền). */
    private onDown(e: EventTouch) {
        // banner FESTIVAL! (kể cả lúc chờ intro logo xong để bật banner) đang che màn: chưa cho chạm bàn chơi
        if (this.locked || this.tutorialBlocking || this.rising || this.ended || this.bannerBusy || this.pressed >= 0 || !this.board || !this.board.ready) return;
        const w = this.world(e);
        const lane = this.board.toppingAt(w);
        if (lane >= 0) {
            if (this.board.press(lane)) { this.pressed = lane; this.pressId = e.getID(); }
        } else this.board.tapOther(w);
    }

    /** Thả tay (đúng ngón đã nhấn): khối bật lại, rồi lấy khối nếu game chưa kết thúc / chưa bị khoá. */
    private onUp(e: EventTouch) {
        if (this.pressed < 0 || (e && e.getID() !== this.pressId)) return;
        const lane = this.pressed;
        this.pressed = -1;
        this.board!.release(lane);
        if (this.ended || this.locked || this.tutorialBlocking || this.rising || this.bannerBusy) return;
        this.board!.tapTopping(lane);
        // Đếm click khối (chỉ khối bấm được, khối bị chặn không tính). Phát sau tapTopping để khối vừa bấm vẫn bay,
        // và phát ngay trong lúc thả tay để lần mở store nằm trong thao tác người chơi (không bị chặn popup).
        this.node.emit(INGREDIENT_TAP_EVENT);
    }

    /**
     * Kiểm tra kẹt: còn ly ở trạm, không còn animation, khách không đang ổn định chỗ và không lane nào lấy được -> stuck.
     * Board và Serve gọi sau mỗi thay đổi trạng thái.
     */
    checkMoves() {
        if (this.ended || !this.board!.ready) return;
        const a = this.board!.getActivity();
        this.setStuck(a.active && !a.busy && !this.serve!.settling && !this.board!.canMove());
    }

    /** Cập nhật cờ kẹt: hết kẹt thì huỷ hẹn thua; mới kẹt thì hẹn playOutOfMove sau noMoveLoseDelay giây. */
    private setStuck(v: boolean) {
        this.stuck = v;
        if (this.disableLose) return;
        if (!v) { this.unschedule(this.playOutOfMove); this.loseArmed = false; return; }
        if (this.loseArmed) return;
        this.loseArmed = true;
        this.scheduleOnce(this.playOutOfMove, this.config!.noMoveLoseDelay);
    }

    /** Hết giờ chờ khi kẹt: kiểm tra lại; khách còn đang di chuyển / nhận ly thì hẹn thêm một lượt, không thì thua. */
    private playOutOfMove() {
        this.loseArmed = false;
        if (this.ended || !this.stuck) return;
        this.checkMoves();
        if (!this.stuck) return;
        // Khách đang vào chỗ / đang nhận ly có thể giải phóng quầy và ly bị giữ, mở thêm nước đi — chờ thêm thay vì thua ngay.
        if (this.customers!.settling) {
            this.loseArmed = true;
            this.scheduleOnce(this.playOutOfMove, this.config!.noMoveLoseDelay);
            return;
        }
        this.lose();
    }

    /** Thắng (Customers.onAllDone gọi): khoá game, sau winPopupDelay giây phát LEVEL_WIN_EVENT (+ ui.onWin nếu bật). */
    win() {
        if (this.ended) return;
        this.ended = true;
        this.timer?.stop();
        this.scheduleOnce(() => {
            this.node.emit(LEVEL_WIN_EVENT);
            if (this.useBaseEndcard) try { ui?.onWin(); } catch (e) { /* base không có UI */ }
        }, this.winPopupDelay);
    }

    /** Thua (kẹt quá lâu): khoá game, sau losePopupDelay giây phát LEVEL_LOSE_EVENT (+ ui.onLose nếu bật). */
    lose() {
        if (this.ended) return;
        this.ended = true;
        this.timer?.stop();
        this.scheduleOnce(() => {
            this.node.emit(LEVEL_LOSE_EVENT);
            if (this.useBaseEndcard) try { ui?.onLose(); } catch (e) { /* base không có UI */ }
        }, this.losePopupDelay);
    }
}
