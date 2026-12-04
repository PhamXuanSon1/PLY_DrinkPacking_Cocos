import { _decorator, Camera, Component, EventTouch, Input, input, JsonAsset, Node, Vec3, view } from 'cc';
import { buildLevel, DrinkBookJson, DrinkLevel, LevelJson } from './Data';
import { Config } from './Config';
import { Board } from './Board';
import { Conveyor } from './Conveyor';
import { Lanes } from './Lanes';
import { MixStations } from './MixStations';
import { Serve } from './Serve';
import { ServeQueue } from './ServeQueue';
import { Tray } from './Tray';
import { Customers } from './Customers';
import { Space } from './Kit';
import { INGREDIENT_TAP_EVENT, LEVEL_LOSE_EVENT, LEVEL_START_EVENT, LEVEL_WIN_EVENT } from '../../Gameplay/GameEvents';
import { ui } from '../../Manager/UI';
import { gc } from '../../Tool/GameController';
const { ccclass, property } = _decorator;

/**
 * DemoGameController (port LevelController) cho scene có sẵn: mọi node bàn chơi đã được Map Composer "Áp dụng"
 * vào scene (khối lane, ly băng chuyền, ly trạm, khách, bong bóng) — runtime chỉ đọc dữ liệu level để chơi, không dựng màn.
 * Dữ liệu level: `levelData` (JSON do composer bake, ưu tiên) hoặc `level` (JsonAsset trong 9.Levels/NewDrink/Levels).
 * Thắng: phát LEVEL_WIN_EVENT trên node này (WinPopup nghe) + ui.onWin nếu có.
 * Thua: kẹt (không còn nước đi) quá Config.noMoveLoseDelay giây -> LEVEL_LOSE_EVENT (+ ui.onLose nếu bật useBaseEndcard).
 *
 * Vị trí trong scene: node điều khiển chính của PlayScene. Game nhận chạm toàn màn (input global) rồi chuyển cho Board,
 * nối callback giữa Board / Serve / Customers, và tự tìm bù các component con nếu liên kết bị rơi khi lưu scene.
 * Lưu ý: Lanes và Conveyor (xem trước trong editor) tìm Game theo "hình dạng" — component có hàm makeLevel() và trường
 * levelData — thay vì import Game, để tránh import vòng Game -> Board -> Lanes/Conveyor. Đổi tên makeLevel/levelData sẽ làm hỏng preview.
 * StoreRedirect khoá thao tác qua `inputLocked`; HandManager đọc `ended`, `board`, `customers` để hiện tay gợi ý.
 */
@ccclass('Game')
export class Game extends Component {
    @property({ type: JsonAsset, tooltip: 'File level_xxx.json, chỉ dùng khi levelData trống' }) level: JsonAsset | null = null;
    @property({ multiline: true, tooltip: 'JSON level do Map Composer bake (ưu tiên hơn `level`); sửa tay cũng được, lỗi JSON thì dùng `level`' }) levelData = '';
    @property({ type: JsonAsset, tooltip: 'Bảng đồ uống drinks.json (trống = lấy từ Config)' }) drinks: JsonAsset | null = null;
    @property({ type: Config, tooltip: 'Config dữ liệu chung: icon, prefab ly, xu mỗi topping, thời gian chờ thua' }) config: Config | null = null;
    @property({ type: Board, tooltip: 'Board điều phối bàn chơi (lane, khay, trạm, băng chuyền)' }) board: Board | null = null;
    @property({ type: Serve, tooltip: 'Bộ giao ly xong cho khách / quầy' }) serve: Serve | null = null;
    @property({ type: Customers, tooltip: 'Hàng khách gọi món; trống = tự tìm trong Board' }) customers: Customers | null = null;
    @property({ type: Node, tooltip: 'Node Board (gốc hệ px bàn chơi); dùng đổi px Board sang world và tìm component con' }) boardSpace: Node | null = null;
    @property({ type: Camera, tooltip: 'Camera vẽ bàn chơi, dùng đổi toạ độ chạm sang world và tính mép màn hình' }) camera: Camera | null = null;
    @property({ tooltip: 'Bật = không bao giờ thua khi kẹt (như tutorial gốc)' }) disableLose = false;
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

    /**
     * Dựng DrinkLevel từ levelData (ưu tiên) hoặc JsonAsset `level`, cùng bảng đồ uống.
     * Trả null nếu thiếu dữ liệu. Cũng được Lanes/Conveyor gọi trong editor để xem trước (tìm theo duck typing).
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
        return buildLevel(json, book, this.config!.coinPerTopping);
    }

    /** Vào màn: đặt hệ px Board, dựng level, nối callback giữa Board/Serve/Customers, đổ ly vào trạm, bật nghe chạm. */
    start() {
        const { board, serve } = this;
        Space.board = this.boardSpace ?? board?.node ?? null;
        const lvl = this.makeLevel();
        if (!lvl) { console.warn('[Game] chưa có dữ liệu level'); return; }
        if (!board || !serve) { console.error('[Game] Thiếu Board hoặc Serve trên Game'); return; }
        const cust = this.resolveBoardLinks(board, serve);
        if (!cust) return;
        board.checkMoves = () => this.checkMoves();
        board.leftEdge = () => this.edgeX(0);
        serve.checkMoves = () => this.checkMoves();
        serve.ended = () => this.ended;
        cust.fullOf = d => this.config!.cup(d.cup)?.full ?? null;
        cust.onAllDone = () => this.win();
        cust.running = () => !this.ended;
        cust.rightEdge = () => this.edgeX(1);
        board.build(lvl);
        board.fillStations();
        serve.init();
        cust.init(lvl.customers, lvl.looks);
        input.on(Input.EventType.TOUCH_START, this.onDown, this);
        input.on(Input.EventType.TOUCH_END, this.onUp, this);
        input.on(Input.EventType.TOUCH_CANCEL, this.onUp, this);
        this.node.emit(LEVEL_START_EVENT);
    }

    /**
     * Bù liên kết còn trống bằng cách tìm component trong các node con của Board; báo lỗi + trả null nếu vẫn thiếu.
     * Trả về Customers đã xác định (dùng chung cho Game, Board, Serve).
     */
    private resolveBoardLinks(board: Board, serve: Serve): Customers | null {
        // Cocos có thể làm rơi liên kết từ Game tới prefab con khi lưu scene.
        const root = this.boardSpace ?? board.node.parent ?? board.node;
        const customers = this.customers ?? board.customers ?? serve.customers ?? root.getComponentInChildren(Customers);
        this.customers ??= customers;
        board.customers ??= customers;
        serve.customers ??= customers;
        board.lanes ??= root.getComponentInChildren(Lanes);
        board.tray ??= root.getComponentInChildren(Tray);
        board.conveyor ??= root.getComponentInChildren(Conveyor);
        board.mix ??= root.getComponentInChildren(MixStations);
        serve.queue ??= root.getComponentInChildren(ServeQueue);

        const missing = Object.entries({
            Customers: customers,
            Lanes: board.lanes,
            Tray: board.tray,
            Conveyor: board.conveyor,
            MixStations: board.mix,
            ServeQueue: serve.queue,
        }).filter(([, component]) => !component).map(([name]) => name);
        if (missing.length) {
            console.error('[Game] Thiếu component trong ' + root.name + ': ' + missing.join(', '));
            return null;
        }
        return customers;
    }

    onDestroy() {
        input.off(Input.EventType.TOUCH_START, this.onDown, this);
        input.off(Input.EventType.TOUCH_END, this.onUp, this);
        input.off(Input.EventType.TOUCH_CANCEL, this.onUp, this);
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

    /** Khoá thao tác bàn chơi từ ngoài (StoreRedirect khi đủ số click / hết giờ). */
    inputLocked = false;
    /** Khoá mọi thao tác trên bàn chơi (khối nguyên liệu, ly băng chuyền...): đã ra store (gc.stopGame) hoặc bị khoá từ ngoài. */
    private get locked(): boolean { return this.inputLocked || !!gc?.stopped; }

    /** Chạm xuống: trúng khối lane thì nhấn giữ khối đó (nhớ lane + id ngón); không trúng thì xử lý chạm khác (ly băng chuyền). */
    private onDown(e: EventTouch) {
        if (this.locked || this.ended || this.pressed >= 0 || !this.board || !this.board.ready) return;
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
        if (this.ended || this.locked) return;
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
        this.scheduleOnce(() => {
            this.node.emit(LEVEL_WIN_EVENT);
            if (this.useBaseEndcard) try { ui?.onWin(); } catch (e) { /* base không có UI */ }
        }, this.winPopupDelay);
    }

    /** Thua (kẹt quá lâu): khoá game, sau losePopupDelay giây phát LEVEL_LOSE_EVENT (+ ui.onLose nếu bật). */
    lose() {
        if (this.ended) return;
        this.ended = true;
        this.scheduleOnce(() => {
            this.node.emit(LEVEL_LOSE_EVENT);
            if (this.useBaseEndcard) try { ui?.onLose(); } catch (e) { /* base không có UI */ }
        }, this.losePopupDelay);
    }
}
