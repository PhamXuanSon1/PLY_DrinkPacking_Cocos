import { _decorator, Animation, Component, EventHandler, Node, Vec3 } from 'cc';
import { IntroLogo } from '../../Intro/IntroLogo';
import { BOARD_ACTION_EVENT } from './Board';
import { SpotRight } from './Customers';
import { Game } from './Game';
import { LEVEL_START_EVENT } from '../../Gameplay/GameEvents';
const { ccclass, property } = _decorator;

/**
 * HandManager: tay hướng dẫn (tutorial hint) chỉ vào khối nên chạm khi người chơi đứng yên quá lâu.
 * - Chờ intro (IntroLogo) chạy xong mới hiện; lần đầu hiện ngay khi bàn chơi và khách bên phải sẵn sàng.
 * - Mỗi lần người chơi thao tác (Board phát BOARD_ACTION_EVENT): ẩn tay, đếm lại idleSeconds giây rồi mới hiện lại.
 * - Khối gợi ý lấy từ Board.getHintTile() theo món đầu tiên chưa phục vụ của khách đứng ở SpotRight.
 * - Tay bám theo khối mỗi frame (canh đầu ngón `fingertip` trùng tâm icon); khối không còn ở đầu lane thì ẩn và đếm lại.
 * Vị trí trong scene: node riêng chứa Animation tay; trỏ tới Game và IntroLogo.
 */
@ccclass('HandManager')
export class HandManager extends Component {
    @property({ type: Game, tooltip: 'Game (lấy Board, khách, trạng thái kết thúc)' }) game: Game | null = null;
    @property({ type: IntroLogo, tooltip: 'Intro logo đầu game; tay chỉ hiện sau khi intro chạy xong (trống = không chờ)' }) intro: IntroLogo | null = null;
    @property({ type: Animation, tooltip: 'Animation tay gợi ý; phát defaultClip khi hiện, node bị tắt khi ẩn' }) hand: Animation | null = null;
    @property({ type: Node, tooltip: 'Node đầu ngón tay (con của tay); tay được dời để điểm này trùng tâm khối gợi ý' }) fingertip: Node | null = null;
    @property({ min: 0.1, tooltip: 'Số giây đứng yên (không thao tác) trước khi hiện lại tay gợi ý (giây)' })
    idleSeconds = 4;

    private introFinished = false;
    /** Handler đăng ký vào IntroLogo.onIntroFinished, giữ lại để gỡ khi destroy. */
    private introHandler: EventHandler | null = null;
    /** Đếm ngược tới lúc hiện gợi ý (giây). Khởi đầu 0 = hiện ngay khi đủ điều kiện. */
    private secondsUntilHint = 0;
    /** Khối đang chỉ (lane + ô trong khối); null = tay đang ẩn. */
    private target: { lane: number; tile: number } | null = null;
    private readonly position = new Vec3();

    /** Đăng ký nghe intro kết thúc (qua EventHandler của IntroLogo, gọi onIntroFinished theo tên). */
    onLoad() {
        if (!this.intro) return;
        const handler = new EventHandler();
        handler.target = this.node;
        handler.component = 'HandManager';
        handler.handler = 'onIntroFinished';
        this.intro.onIntroFinished.push(handler);
        this.introHandler = handler;
    }

    onEnable() {
        this.hide();
        this.game?.node.on(LEVEL_START_EVENT, this.onLevelStart, this);
        this.game?.board?.node.on(BOARD_ACTION_EVENT, this.onBoardAction, this);
    }

    onDisable() {
        this.game?.node.off(LEVEL_START_EVENT, this.onLevelStart, this);
        this.game?.board?.node.off(BOARD_ACTION_EVENT, this.onBoardAction, this);
        this.hide();
    }

    /** Gỡ handler khỏi IntroLogo để không gọi vào component đã huỷ. */
    onDestroy() {
        const handlers = this.intro?.onIntroFinished;
        if (!handlers || !this.introHandler) return;
        const index = handlers.indexOf(this.introHandler);
        if (index >= 0) handlers.splice(index, 1);
    }

    /** IntroLogo gọi (qua EventHandler) khi intro chạy xong. */
    onIntroFinished() { this.introFinished = true; }

    /**
     * Mỗi frame: ẩn tay nếu game chưa sẵn sàng / đã kết thúc / intro đang chạy; đếm ngược idle rồi chọn khối gợi ý;
     * khi đang hiện thì dời tay bám theo khối. Chạy ở lateUpdate để đọc vị trí khối sau khi lane đã cập nhật.
     */
    lateUpdate(dt: number) {
        const game = this.game;
        const board = game?.board;
        const animation = this.hand;
        const clip = animation?.defaultClip;
        if (!game || game.ended || game.tutorialBlocking || !board?.ready || !board.lanes || !animation || !clip || !this.fingertip) {
            if (this.target) this.hide();
            return;
        }
        // Intro đang chạy, hoặc sẽ tự chạy (playOnStart) mà chưa xong -> chưa hiện tay.
        const intro = this.intro;
        if (intro?.enabledInHierarchy && (intro.IsPlaying || (intro.playOnStart && !this.introFinished))) {
            if (this.target) this.hide();
            return;
        }
        // Banner FESTIVAL! đang chờ / đang hiện (phủ nền tối lên bàn chơi) -> chưa hiện tay
        if (game.bannerBusy || game.rising) {
            if (this.target) this.hide();
            return;
        }

        if (!this.target) {
            this.secondsUntilHint = Math.max(0, this.secondsUntilHint - dt);
            // Gợi ý theo khách ở chỗ bên phải: chờ khách đó đứng yên, lấy món đầu tiên chưa phục vụ / chưa có ly nhận.
            const right = game.customers?.at(SpotRight);
            if (this.secondsUntilHint > 0 || (right && !right.ready)) return;
            const order = right?.orders.find((_, i) => !right.served[i] && !right.claimed[i]);
            this.target = board.getHintTile(order?.id);
            // Không có khối nào lấy được: thử lại sau idleSeconds.
            if (!this.target) {
                this.secondsUntilHint = Math.max(0.1, this.idleSeconds);
                return;
            }
            animation.node.active = true;
            animation.play(clip.name);
        }

        const { lane, tile } = this.target;
        board.lanes.iconCenterWorld(lane, tile, this.position);
        // Tâm icon không còn trúng lane đó (khối đã bị lấy / đang trượt) -> ẩn tay và đếm lại.
        if (board.toppingAt(this.position) !== lane) {
            this.secondsUntilHint = Math.max(0.1, this.idleSeconds);
            this.hide();
            return;
        }
        // Dời gốc tay một đoạn = (tâm khối − đầu ngón) để đầu ngón chạm đúng tâm khối, kể cả khi animation đang di chuyển ngón.
        const hand = animation.node;
        const tip = this.fingertip.worldPosition;
        const root = hand.worldPosition;
        hand.setWorldPosition(this.position.x + root.x - tip.x, this.position.y + root.y - tip.y, root.z);
    }

    /** Người chơi vừa thao tác: ẩn tay, đếm lại idleSeconds. */
    private onBoardAction() {
        this.secondsUntilHint = Math.max(0.1, this.idleSeconds);
        this.hide();
    }

    private onLevelStart() {
        this.secondsUntilHint = 0;
        this.hide();
    }

    /** Ẩn tay: bỏ khối đang chỉ, dừng animation, tắt node tay. */
    private hide() {
        this.target = null;
        if (!this.hand?.isValid) return;
        this.hand.stop();
        this.hand.node.active = false;
    }
}
