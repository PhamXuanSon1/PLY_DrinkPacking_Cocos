import { _decorator, Camera, Component, EventTouch, Input, input, JsonAsset, Node, Vec3, view } from 'cc';
import { buildLevel, DrinkBookJson, DrinkLevel, LevelJson } from './NDData';
import { NDConfig } from './NDConfig';
import { NDBoard } from './NDBoard';
import { NDConveyor } from './NDConveyor';
import { NDLanes } from './NDLanes';
import { NDMixStations } from './NDMixStations';
import { NDServe } from './NDServe';
import { NDServeQueue } from './NDServeQueue';
import { NDTray } from './NDTray';
import { NDCustomers } from './NDCustomers';
import { Space } from './NDKit';
import { INGREDIENT_TAP_EVENT, LEVEL_LOSE_EVENT, LEVEL_START_EVENT, LEVEL_WIN_EVENT } from '../../Gameplay/GameEvents';
import { ui } from '../../Manager/UI';
import { gc } from '../../Tool/GameController';
const { ccclass, property } = _decorator;

/**
 * DemoGameController (port LevelController) cho scene có sẵn: mọi node bàn chơi đã được Map Composer "Áp dụng"
 * vào scene (khối lane, ly băng chuyền, ly trạm, khách, bong bóng) — runtime chỉ đọc dữ liệu level để chơi, không dựng màn.
 * Dữ liệu level: `levelData` (JSON do composer bake, ưu tiên) hoặc `level` (JsonAsset trong 9.Levels/NewDrink/Levels).
 * Thắng: phát LEVEL_WIN_EVENT trên node này (WinPopup nghe) + ui.onWin nếu có.
 */
@ccclass('NDGame')
export class NDGame extends Component {
    @property({ type: JsonAsset, tooltip: 'level_xxx.json (dùng khi levelData trống)' }) level: JsonAsset | null = null;
    @property({ multiline: true, tooltip: 'JSON level do Map Composer bake (ưu tiên hơn `level`)' }) levelData = '';
    @property({ type: JsonAsset, tooltip: 'drinks.json (trống = lấy từ NDConfig)' }) drinks: JsonAsset | null = null;
    @property(NDConfig) config: NDConfig | null = null;
    @property(NDBoard) board: NDBoard | null = null;
    @property(NDServe) serve: NDServe | null = null;
    @property(NDCustomers) customers: NDCustomers | null = null;
    @property({ type: Node, tooltip: 'Board (hệ px bàn chơi)' }) boardSpace: Node | null = null;
    @property({ type: Camera, tooltip: 'camera vẽ bàn chơi (đổi toạ độ chạm sang world)' }) camera: Camera | null = null;
    @property({ tooltip: 'tắt thua khi kẹt (như tutorial gốc)' }) disableLose = false;
    @property winPopupDelay = 1;
    @property losePopupDelay = 0.6;
    @property({ tooltip: 'gọi ui.onWin / onLose của base (tắt nếu chỉ dùng WinPopup qua event)' }) useBaseEndcard = false;

    ended = false;
    stuck = false;
    private pressed = -1;
    private pressId = -1;
    private loseArmed = false;
    private tmp = new Vec3();

    makeLevel(): DrinkLevel | null {
        const book = (this.drinks ?? this.config?.drinks)?.json as DrinkBookJson | undefined;
        if (!book) return null;
        let json: LevelJson | null = null;
        if (this.levelData && this.levelData.trim()) {
            try { json = JSON.parse(this.levelData); } catch (e) { console.warn('[NDGame] levelData lỗi JSON', e); }
        }
        if (!json && this.level) json = this.level.json as LevelJson;
        if (!json) return null;
        return buildLevel(json, book, this.config!.coinPerTopping);
    }

    start() {
        const { board, serve } = this;
        Space.board = this.boardSpace ?? board?.node ?? null;
        const lvl = this.makeLevel();
        if (!lvl) { console.warn('[NDGame] chưa có dữ liệu level'); return; }
        if (!board || !serve) { console.error('[NDGame] Thiếu NDBoard hoặc NDServe trên Game'); return; }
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

    private resolveBoardLinks(board: NDBoard, serve: NDServe): NDCustomers | null {
        // Cocos có thể làm rơi liên kết từ Game tới prefab con khi lưu scene.
        const root = this.boardSpace ?? board.node.parent ?? board.node;
        const customers = this.customers ?? board.customers ?? serve.customers ?? root.getComponentInChildren(NDCustomers);
        this.customers ??= customers;
        board.customers ??= customers;
        serve.customers ??= customers;
        board.lanes ??= root.getComponentInChildren(NDLanes);
        board.tray ??= root.getComponentInChildren(NDTray);
        board.conveyor ??= root.getComponentInChildren(NDConveyor);
        board.mix ??= root.getComponentInChildren(NDMixStations);
        serve.queue ??= root.getComponentInChildren(NDServeQueue);

        const missing = Object.entries({
            NDCustomers: customers,
            NDLanes: board.lanes,
            NDTray: board.tray,
            NDConveyor: board.conveyor,
            NDMixStations: board.mix,
            NDServeQueue: serve.queue,
        }).filter(([, component]) => !component).map(([name]) => name);
        if (missing.length) {
            console.error('[NDGame] Thiếu component trong ' + root.name + ': ' + missing.join(', '));
            return null;
        }
        return customers;
    }

    onDestroy() {
        input.off(Input.EventType.TOUCH_START, this.onDown, this);
        input.off(Input.EventType.TOUCH_END, this.onUp, this);
        input.off(Input.EventType.TOUCH_CANCEL, this.onUp, this);
    }

    /** mép trái (0) / phải (1) màn hình, toạ độ world */
    private edgeX(side: 0 | 1): number {
        if (!this.camera) return side ? 1e4 : -1e4;
        const vs = view.getVisibleSizeInPixel();
        const w = this.camera.screenToWorld(new Vec3(side ? vs.width : 0, vs.height / 2, 0), new Vec3());
        return w.x;
    }

    private world(e: EventTouch): Vec3 {
        const loc = e.getLocation();
        if (!this.camera) return this.tmp.set(loc.x, loc.y, 0);
        return this.camera.screenToWorld(new Vec3(loc.x, loc.y, 0), this.tmp);
    }

    /** Khoá thao tác bàn chơi từ ngoài (StoreRedirect khi đủ số click / hết giờ). */
    inputLocked = false;
    /** Khoá mọi thao tác trên bàn chơi (khối nguyên liệu, ly băng chuyền...): đã ra store (gc.stopGame) hoặc bị khoá từ ngoài. */
    private get locked(): boolean { return this.inputLocked || !!gc?.stopped; }

    private onDown(e: EventTouch) {
        if (this.locked || this.ended || this.pressed >= 0 || !this.board || !this.board.ready) return;
        const w = this.world(e);
        const lane = this.board.toppingAt(w);
        if (lane >= 0) {
            if (this.board.press(lane)) { this.pressed = lane; this.pressId = e.getID(); }
        } else this.board.tapOther(w);
    }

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

    checkMoves() {
        if (this.ended || !this.board!.ready) return;
        const a = this.board!.getActivity();
        this.setStuck(a.active && !a.busy && !this.serve!.settling && !this.board!.canMove());
    }

    private setStuck(v: boolean) {
        this.stuck = v;
        if (this.disableLose) return;
        if (!v) { this.unschedule(this.playOutOfMove); this.loseArmed = false; return; }
        if (this.loseArmed) return;
        this.loseArmed = true;
        this.scheduleOnce(this.playOutOfMove, this.config!.noMoveLoseDelay);
    }

    private playOutOfMove() {
        this.loseArmed = false;
        if (this.ended || !this.stuck) return;
        this.checkMoves();
        if (!this.stuck) return;
        if (this.customers!.settling) {
            this.loseArmed = true;
            this.scheduleOnce(this.playOutOfMove, this.config!.noMoveLoseDelay);
            return;
        }
        this.lose();
    }

    win() {
        if (this.ended) return;
        this.ended = true;
        this.scheduleOnce(() => {
            this.node.emit(LEVEL_WIN_EVENT);
            if (this.useBaseEndcard) try { ui?.onWin(); } catch (e) { /* base không có UI */ }
        }, this.winPopupDelay);
    }

    lose() {
        if (this.ended) return;
        this.ended = true;
        this.scheduleOnce(() => {
            this.node.emit(LEVEL_LOSE_EVENT);
            if (this.useBaseEndcard) try { ui?.onLose(); } catch (e) { /* base không có UI */ }
        }, this.losePopupDelay);
    }
}
