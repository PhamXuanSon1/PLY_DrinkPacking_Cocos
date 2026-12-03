import { _decorator, Animation, Component, EventHandler, Node, Vec3 } from 'cc';
import { IntroLogo } from '../../Intro/IntroLogo';
import { ND_BOARD_ACTION_EVENT } from './NDBoard';
import { SpotRight } from './NDCustomers';
import { NDGame } from './NDGame';
const { ccclass, property } = _decorator;

@ccclass('HandManager')
export class HandManager extends Component {
    @property(NDGame) game: NDGame | null = null;
    @property(IntroLogo) intro: IntroLogo | null = null;
    @property(Animation) hand: Animation | null = null;
    @property(Node) fingertip: Node | null = null;
    @property({ min: 0.1, tooltip: 'Số giây chờ hiện gợi ý sau khi game nhận chạm.' })
    idleSeconds = 4;

    private introFinished = false;
    private introHandler: EventHandler | null = null;
    private secondsUntilHint = 0;
    private target: { lane: number; tile: number } | null = null;
    private readonly position = new Vec3();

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
        this.game?.board?.node.on(ND_BOARD_ACTION_EVENT, this.onBoardAction, this);
    }

    onDisable() {
        this.game?.board?.node.off(ND_BOARD_ACTION_EVENT, this.onBoardAction, this);
        this.hide();
    }

    onDestroy() {
        const handlers = this.intro?.onIntroFinished;
        if (!handlers || !this.introHandler) return;
        const index = handlers.indexOf(this.introHandler);
        if (index >= 0) handlers.splice(index, 1);
    }

    onIntroFinished() { this.introFinished = true; }

    lateUpdate(dt: number) {
        const game = this.game;
        const board = game?.board;
        const animation = this.hand;
        const clip = animation?.defaultClip;
        if (!game || game.ended || !board?.ready || !board.lanes || !animation || !clip || !this.fingertip) {
            if (this.target) this.hide();
            return;
        }
        const intro = this.intro;
        if (intro?.enabledInHierarchy && (intro.IsPlaying || (intro.playOnStart && !this.introFinished))) {
            if (this.target) this.hide();
            return;
        }

        if (!this.target) {
            this.secondsUntilHint = Math.max(0, this.secondsUntilHint - dt);
            const right = game.customers?.at(SpotRight);
            if (this.secondsUntilHint > 0 || (right && !right.ready)) return;
            const order = right?.orders.find((_, i) => !right.served[i] && !right.claimed[i]);
            this.target = board.getHintTile(order?.id);
            if (!this.target) {
                this.secondsUntilHint = Math.max(0.1, this.idleSeconds);
                return;
            }
            animation.node.active = true;
            animation.play(clip.name);
        }

        const { lane, tile } = this.target;
        board.lanes.iconCenterWorld(lane, tile, this.position);
        if (board.toppingAt(this.position) !== lane) {
            this.secondsUntilHint = Math.max(0.1, this.idleSeconds);
            this.hide();
            return;
        }
        const hand = animation.node;
        const tip = this.fingertip.worldPosition;
        const root = hand.worldPosition;
        hand.setWorldPosition(this.position.x + root.x - tip.x, this.position.y + root.y - tip.y, root.z);
    }

    private onBoardAction() {
        this.secondsUntilHint = Math.max(0.1, this.idleSeconds);
        this.hide();
    }

    private hide() {
        this.target = null;
        if (!this.hand?.isValid) return;
        this.hand.stop();
        this.hand.node.active = false;
    }
}
