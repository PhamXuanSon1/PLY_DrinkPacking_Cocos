import { _decorator, Component, Enum, game, Node } from 'cc';
import { ui } from '../Manager/UI';
import { gc } from '../Tool/GameController';
import { Game } from '../NewDrink/Game/Game';
import { CUSTOMER_DONE_EVENT, DRINK_DELIVERED_EVENT, INGREDIENT_TAP_EVENT, LEVEL_LOSE_EVENT, LEVEL_START_EVENT, LEVEL_WIN_EVENT } from './GameEvents';
const { ccclass, property } = _decorator;

export enum StoreRedirectMode { ClickOrTime = 0, DeliveredDrinks = 1, CustomersDone = 2 }
Enum(StoreRedirectMode);

/**
 * Luật ra store trong màn chơi:
 * - Click khối nguyên liệu đủ `clickLimit` lần (khi bật `useClickLimit`), hoặc hết `timeLimit` giây (khi bật `useTimeLimit`):
 *   khoá bàn chơi (khối không bay, ly băng chuyền không phản hồi), rồi lần click tiếp theo ở BẤT KỲ ĐÂU mới ra store.
 *   Khối ở lần click thứ `clickLimit` vẫn bay bình thường.
 * - Thua: nếu `loseUsesEndcard` (mặc định) thì KHÔNG tự ra store, để endcard thua (LosePopup) hiện + chạy xong
 *   animation rồi người chơi chạm mới ra store. Tắt `loseUsesEndcard` (scene không có endcard thua) thì ra store sau `loseDelay` giây.
 * - CustomersDone: đủ `customerLimit` khách nhận đủ món (chỉ đếm khách VIP nếu bật `vipOnly`) thì khoá bàn chơi,
 *   click tiếp ở bất kỳ đâu mới ra store. Khách VIP (khi bật `vipAutoStore`): khoá ngay, bỏ qua click, đợi mưa tiền rơi
 *   xong rồi tự ra store. Hết giờ festival trước đó thì thua -> endcard thua như trên.
 * Sau khi đã ra store, mọi click tiếp theo đều mở lại store. Thắng thì tắt luật này (WinPopup tự lo CTA).
 *
 * Chỉ đếm click khối nguyên liệu bấm được (INGREDIENT_TAP_EVENT do Game phát lúc thả tay);
 * khối bị chặn, chỗ trống, ly không tính.
 * Store mở trong listener `pointerup` của canvas nên nằm trong thao tác người chơi (không bị chặn popup).
 */
@ccclass('StoreRedirect')
export class StoreRedirect extends Component {
    @property({ type: Game, tooltip: 'Component Game của màn chơi: phát sự kiện màn chơi (GameEvents) trên node của nó và bị khoá thao tác khi ra store' })
    game: Game | null = null;

    @property({ type: Enum(StoreRedirectMode), tooltip: 'ClickOrTime: luật click / thời gian. DeliveredDrinks: giao đủ tổng số cốc, click tiếp mới ra store. CustomersDone: đủ số khách nhận đủ món (hoặc chỉ khách VIP) thì click ở đâu cũng ra store; hết giờ thì endcard thua' })
    mode = StoreRedirectMode.ClickOrTime;

    @property({ min: 1, step: 1, tooltip: 'Tổng số cốc khách đã nhận thành công; có thể cho nhiều khách', visible(this: StoreRedirect) { return this.mode === StoreRedirectMode.DeliveredDrinks; } })
    deliveredDrinkLimit = 2;

    @property({ tooltip: 'Tính cả cốc đã giao trong tutorial; tắt để chỉ đếm level chính', visible(this: StoreRedirect) { return this.mode === StoreRedirectMode.DeliveredDrinks; } })
    countTutorialDrinks = true;

    @property({ min: 1, step: 1, tooltip: 'Số khách nhận đủ món thì khoá bàn chơi, click tiếp ở đâu cũng ra store (1 = xong một nhân vật là ra store)', visible(this: StoreRedirect) { return this.mode === StoreRedirectMode.CustomersDone; } })
    customerLimit = 1;

    @property({ tooltip: 'Chỉ đếm khách VIP: khách thường xong không tính, xong khách VIP mới khoá bàn chơi và chờ click ra store', visible(this: StoreRedirect) { return this.mode === StoreRedirectMode.CustomersDone; } })
    vipOnly = false;

    @property({ tooltip: 'Tính cả khách xong trong tutorial / lượt đầu (Lễ hội); tắt để chỉ đếm khách của level chính', visible(this: StoreRedirect) { return this.mode === StoreRedirectMode.CustomersDone; } })
    countTutorialCustomers = true;

    @property({ tooltip: 'Khách VIP làm đủ điều kiện: khoá ngay, không nhận click, đợi mưa tiền rơi xong (Fx.coinRainDuration) rồi tự ra store. Tắt = như khách thường, chờ click', visible(this: StoreRedirect) { return this.mode === StoreRedirectMode.CustomersDone; } })
    vipAutoStore = true;

    @property({ tooltip: 'Đợi thêm bấy nhiêu giây sau khi mưa tiền rơi xong rồi mới ra store', visible(this: StoreRedirect) { return this.mode === StoreRedirectMode.CustomersDone && this.vipAutoStore; } })
    vipStoreDelay = 0;

    @property({ tooltip: 'Bật luật số click: click khối nguyên liệu đủ `clickLimit` lần thì khoá bàn chơi, click tiếp ở đâu cũng ra store' })
    useClickLimit = true;

    @property({ tooltip: 'Click khối nguyên liệu đủ số lần này thì khoá bàn chơi, click tiếp ở đâu cũng ra store (0 = tắt)', visible(this: StoreRedirect) { return this.useClickLimit; } })
    clickLimit = 25;

    @property({ tooltip: 'Bật luật thời gian: hết `timeLimit` giây thì khoá bàn chơi, click tiếp ở đâu cũng ra store' })
    useTimeLimit = true;

    @property({ tooltip: 'Sau bao nhiêu giây trong màn chơi thì khoá bàn chơi, click tiếp ở đâu cũng ra store', visible(this: StoreRedirect) { return this.useTimeLimit; } })
    timeLimit = 20;

    @property({ tooltip: 'Thua thì để endcard thua (LosePopup) lo: hiện endcard, chạy xong animation, chạm mới ra store. Tắt khi scene không có endcard thua' })
    loseUsesEndcard = true;

    @property({ tooltip: 'Thua thì tự ra store sau loseDelay giây (chỉ dùng khi tắt loseUsesEndcard)', visible(this: StoreRedirect) { return !this.loseUsesEndcard; } })
    redirectOnLose = true;

    @property({ tooltip: 'Chờ bao nhiêu giây sau khi thua rồi mới ra store', visible(this: StoreRedirect) { return !this.loseUsesEndcard && this.redirectOnLose; } })
    loseDelay = 1;

    /** Đang trong màn chơi: bắt đầu từ LEVEL_START, dừng khi thắng / thua / đã khoá. */
    private playing = false;
    private clicks = 0;
    private deliveredDrinks = 0;
    private doneCustomers = 0;
    /** Đang đợi mưa tiền của khách VIP rơi xong để tự ra store (thắng giữa chừng cũng không huỷ). */
    private storePending = false;
    /** Đã đủ điều kiện: bàn chơi bị khoá, click tiếp theo ở bất kỳ đâu sẽ mở store. */
    private armed = false;
    /** Đã ra store ít nhất một lần: từ đó mọi click đều mở store. */
    private redirected = false;
    /** Node đang nghe sự kiện (giữ lại để off đúng node ở onDisable). */
    private source: Node | null = null;
    private armTimer: ReturnType<typeof setTimeout> | null = null;

    // Gắn listener ở onEnable chứ không ở onLoad: onLoad vẫn chạy khi component bị bỏ tick,
    // nên tắt component trong Inspector phải tắt được toàn bộ luật ra store.
    onEnable(): void {
        const node = this.resolveSource();
        this.source = node;
        node.on(LEVEL_START_EVENT, this.onLevelStart, this);
        node.on(LEVEL_WIN_EVENT, this.onWin, this);
        node.on(LEVEL_LOSE_EVENT, this.onLose, this);
        node.on(INGREDIENT_TAP_EVENT, this.onIngredientTap, this);
        node.on(DRINK_DELIVERED_EVENT, this.onDrinkDelivered, this);
        node.on(CUSTOMER_DONE_EVENT, this.onCustomerDone, this);
        game.canvas?.addEventListener('pointerup', this.onAnyClick);
    }

    onDisable(): void {
        this.playing = false;
        this.unscheduleAllCallbacks();
        if (this.armTimer !== null) { clearTimeout(this.armTimer); this.armTimer = null; }
        const node = this.source;
        if (node && node.isValid) {
            node.off(LEVEL_START_EVENT, this.onLevelStart, this);
            node.off(LEVEL_WIN_EVENT, this.onWin, this);
            node.off(LEVEL_LOSE_EVENT, this.onLose, this);
            node.off(INGREDIENT_TAP_EVENT, this.onIngredientTap, this);
            node.off(DRINK_DELIVERED_EVENT, this.onDrinkDelivered, this);
            node.off(CUSTOMER_DONE_EVENT, this.onCustomerDone, this);
        }
        this.source = null;
        game.canvas?.removeEventListener('pointerup', this.onAnyClick);
    }

    /** Node nghe sự kiện: node của Game (Game phát sự kiện trên node của nó); chưa kéo Game thì nghe trên node này. */
    private resolveSource(): Node {
        if (!this.game) console.error('[StoreRedirect] chưa kéo Game trong Inspector');
        return this.game ? this.game.node : this.node;
    }

    private onLevelStart(): void {
        this.playing = true;
        this.clicks = 0;
        this.deliveredDrinks = 0;
        this.doneCustomers = 0;
        this.storePending = false;
        this.armed = false;
        this.redirected = false;
        if (this.armTimer !== null) { clearTimeout(this.armTimer); this.armTimer = null; }
        this.unscheduleAllCallbacks();
        if (this.mode === StoreRedirectMode.ClickOrTime && this.useTimeLimit && this.timeLimit > 0) this.scheduleOnce(() => this.arm(), this.timeLimit);
    }

    private onWin(): void {
        this.playing = false;
        // khách VIP cuối cùng: vẫn đợi mưa tiền xong rồi ra store như đã hẹn
        if (this.storePending) return;
        this.unscheduleAllCallbacks();
    }

    private onLose(): void {
        this.unscheduleAllCallbacks();
        this.playing = false;
        if (this.loseUsesEndcard || !this.redirectOnLose) return;
        this.playing = false;
        this.scheduleOnce(() => this.redirect(), this.loseDelay);
    }

    private onIngredientTap(): void {
        if (!this.playing || this.mode !== StoreRedirectMode.ClickOrTime) return;
        this.clicks++;
        if (this.useClickLimit && this.clickLimit > 0 && this.clicks >= this.clickLimit) this.arm();
    }

    private onDrinkDelivered(tutorial: boolean): void {
        if (!this.playing || this.mode !== StoreRedirectMode.DeliveredDrinks || (tutorial && !this.countTutorialDrinks)) return;
        this.deliveredDrinks++;
        if (this.deliveredDrinks >= Math.max(1, Math.floor(this.deliveredDrinkLimit))) this.arm();
    }

    private onCustomerDone(vip: boolean, tutorial: boolean, rain = 0): void {
        if (!this.playing || this.mode !== StoreRedirectMode.CustomersDone || (tutorial && !this.countTutorialCustomers)) return;
        if (this.vipOnly && !vip) return;
        this.doneCustomers++;
        if (this.doneCustomers < Math.max(1, Math.floor(this.customerLimit))) return;
        if (vip && this.vipAutoStore) this.autoStore(Math.max(0, rain) + Math.max(0, this.vipStoreDelay));
        else this.arm();
    }

    /** Khách VIP xong: khoá bàn chơi, không nhận click (armed = false), đợi `wait` giây (mưa tiền rơi xong) rồi tự ra store. */
    private autoStore(wait: number): void {
        if (!this.playing) return;
        // Ply Preview đang cho bot tự chơi: không ra store (thử lại khi bot tắt)
        if (this.game && this.game.autoPlaying) { this.scheduleOnce(() => this.autoStore(wait), 1); return; }
        this.playing = false;
        this.unscheduleAllCallbacks();
        if (this.game) this.game.inputLocked = true;
        this.storePending = true;
        this.scheduleOnce(() => { this.storePending = false; this.redirect(); }, wait);
    }

    /** Khoá bàn chơi; click tiếp theo ở bất kỳ đâu sẽ mở store. */
    private arm(): void {
        if (!this.playing) return;
        // Ply Preview đang cho bot tự chơi: không khoá màn để ra store (thử lại khi bot tắt)
        if (this.game && this.game.autoPlaying) { this.scheduleOnce(() => this.arm(), 1); return; }
        this.playing = false;
        this.unscheduleAllCallbacks();
        if (this.game) this.game.inputLocked = true;
        // Bật ở lượt sau: arm() có thể chạy ngay trong lần thả tay của click thứ `clickLimit`,
        // không để chính `pointerup` của lần click đó mở store luôn.
        this.armTimer = setTimeout(() => { this.armTimer = null; this.armed = true; }, 0);
    }

    /** Arrow function để add / remove listener DOM giữ đúng `this`. */
    private onAnyClick = (): void => {
        if (this.armed || this.redirected) this.redirect();
    };

    private redirect(): void {
        this.playing = false;
        this.armed = false;
        this.redirected = true;
        // Dừng game trước khi mở store: Game khoá thao tác, kể cả khi bấm Cancel ở hộp confirm của preview.
        gc?.stopGame();
        if (ui) ui.openStore();
        else gc?.redirectToStore();
    }
}
