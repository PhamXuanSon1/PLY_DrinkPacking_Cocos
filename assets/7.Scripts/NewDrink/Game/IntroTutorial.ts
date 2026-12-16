import { _decorator, Component, EventHandler, EventTouch, Input, input, Label, Node, Tween, tween, Vec3 } from 'cc';
import type { Game } from './Game';
import type { Board } from './Board';
import type { Customers } from './Customers';
import { SpotRight } from './Customers';
import { FxType, Ply_SoundManager } from '../../MyScript/ScriptTemplate/Ply_SoundManager';
const { ccclass, property } = _decorator;

/** Hướng dẫn topping, chờ phục vụ 2 khách rồi nhường màn cho popup lễ hội. */
@ccclass('IntroTutorial')
export class IntroTutorial extends Component {
    @property({ type: Node, tooltip: 'Node GameManager có component Game' }) gameNode: Node | null = null;
    @property({ group: 'Dialogue', multiline: true, tooltip: 'Lời chào đầu tutorial' }) welcomeText = 'Welcome to your\ndrink shop!';
    @property({ group: 'Dialogue', multiline: true, tooltip: 'Lời mời mở cửa' }) openText = "Let's open up!\nWelcome, guests!";
    @property({ group: 'Dialogue', multiline: true, tooltip: 'Trước popup lễ hội' }) festivalText = "Festival time!\nLet's go!";
    @property({ group: 'Dialogue', tooltip: 'Thời gian hiện mỗi ký tự (giây); 0 = hiện ngay' }) characterInterval = 0.04;
    @property({ group: 'Dialogue', tooltip: 'Khoảng tối thiểu giữa các ký tự có tiếng Mess (giây); nên nhỏ hơn characterInterval' }) messMinInterval = 0.037;
    @property({ group: 'Dialogue', tooltip: 'Giữ câu cuối sau khi hiện hết (giây)' }) festivalTextHold = 1.2;
    @property({ group: 'Character Animation', tooltip: 'Khoảng cách nhân vật đi lên (tọa độ local)' }) entryDistance = 420;
    @property({ group: 'Character Animation', tooltip: 'Thời gian nhân vật đi lên (giây)' }) entryDuration = 0.45;
    @property({ group: 'Character Animation', tooltip: 'Thời gian giữ mỗi hình khi nói (giây)' }) talkFrameDuration = 0.16;
    @property({ group: 'Character Animation', tooltip: 'Thời gian một nhịp nhún khi nói (giây)' }) talkBounceDuration = 0.28;
    @property({ group: 'Character Animation', tooltip: 'Biên độ co giãn khi nói; 0.06 = 6%' }) talkScaleAmount = 0.06;
    @property({ group: 'Character Animation', tooltip: 'Thời gian một nhịp nhún khi idle (giây)' }) idleBounceDuration = 0.9;
    @property({ group: 'Character Animation', tooltip: 'Biên độ co giãn khi idle; 0.012 = 1.2%' }) idleScaleAmount = 0.012;
    @property({ group: 'Character Animation', tooltip: 'Thời gian chuyển mềm giữa nói và idle (giây)' }) motionTransitionDuration = 0.18;

    private game: Game | null = null;
    private bubble: Label | null = null;
    private prompt: Node | null = null;
    private dim: Node | null = null;
    private poses: Node[] = [];
    private posePositions: Vec3[] = [];
    private poseScales: Vec3[] = [];
    private bouncePhase = 0;
    private speakingBlend = 0;
    private entryPlaying = false;
    private talkTime = 0;
    private phase: 'dialog' | 'guided' | 'playing' | 'festivalLead' | 'done' = 'done';
    private page = 0;
    private waitingForLogo = false;
    private logoFinished = false;
    private logoHandler: EventHandler | null = null;
    private lane = -1;
    private board: Board | null = null;
    private customers: Customers | null = null;
    private previousTapped: ((lane: number) => void) | null = null;
    private previousFilter: ((lane: number) => boolean) | null = null;
    private previousCustomerDone: ((count: number) => void) | null = null;
    private previousDisableLose = false;

    private fullText = '';
    private letters: string[] = [];
    private revealed = 0;
    private typingTime = 0;
    private lastMessCharacterTime = -Infinity;
    private typing = false;
    private get lines() { return [this.welcomeText, this.openText]; }

    update(dt: number) {
        if (this.waitingForLogo && this.game) {
            const intro = this.game.introLogo;
            if (!intro?.enabledInHierarchy || (!intro.IsPlaying && (!intro.playOnStart || this.logoFinished))) {
                this.waitingForLogo = false;
                this.playEntry();
            }
        }
        if (!this.entryPlaying && (this.phase === 'dialog' || this.phase === 'festivalLead')) this.animateTalking(dt);
        if (!this.typing || !this.bubble) return;
        this.typingTime += dt;
        const interval = Math.max(0.001, this.characterInterval);
        const count = Math.floor(this.typingTime / interval);
        if (!count) return;
        this.typingTime -= count * interval;
        const previous = this.revealed;
        this.revealed = Math.min(this.letters.length, this.revealed + count);
        this.bubble.string = this.letters.slice(0, this.revealed).join('');
        for (let i = previous; i < this.revealed; i++) {
            // Dùng mốc hiện ký tự để nhịp 0.04s không bị bỏ cách chữ do sai lệch từng frame.
            const characterTime = (i + 1) * interval;
            if (/\s/u.test(this.letters[i]) || characterTime - this.lastMessCharacterTime + 1e-6 < Math.max(0, this.messMinInterval)) continue;
            Ply_SoundManager.Ins?.playFxOneShot(FxType.Mess);
            this.lastMessCharacterTime = characterTime;
        }
        if (this.revealed >= this.letters.length) this.completeText();
    }

    private showText(text: string) {
        this.unschedule(this.finishFestivalText);
        this.fullText = text;
        this.letters = Array.from(text);
        this.revealed = 0;
        this.typingTime = 0;
        this.lastMessCharacterTime = -Infinity;
        this.typing = this.characterInterval > 0 && this.letters.length > 0;
        this.bubble!.string = this.typing ? '' : text;
        this.prompt!.active = false;
        if (!this.typing) this.completeText();
    }

    private completeText() {
        this.typing = false;
        this.bubble!.string = this.fullText;
        if (this.phase === 'festivalLead') this.scheduleOnce(this.finishFestivalText, Math.max(0, this.festivalTextHold));
        else if (this.phase === 'dialog') {
            if (this.page === this.lines.length - 1) this.beginGuided();
            else this.prompt!.active = true;
        }
    }

    private finishFestivalText() { if (this.phase === 'festivalLead') this.finish(); }

    onLoad() {
        this.bubble = this.node.getChildByName('chat_1 (2)')?.getChildByName('Label')?.getComponent(Label) ?? null;
        if (this.bubble) this.bubble.overflow = Label.Overflow.SHRINK;
        this.prompt = this.node.getChildByName('Tap to continue');
        this.dim = this.node.getChildByName('Panel')?.getChildByName('Dim') ?? null;
        this.poses = [this.node.getChildByName('Intro_talk1'), this.node.getChildByName('IntroTalk2')].filter((n): n is Node => !!n);
        this.posePositions = this.poses.map(pose => pose.position.clone());
        this.poseScales = this.poses.map(pose => pose.scale.clone());
        this.resetPoses(false);
        if (this.bubble) this.bubble.node.parent!.active = false;
        if (this.prompt) this.prompt.active = false;
        if (this.dim) this.dim.active = false;
        const intro = (this.gameNode?.getComponent('Game') as Game | null)?.introLogo;
        if (intro) {
            const handler = new EventHandler();
            handler.target = this.node;
            handler.component = 'IntroTutorial';
            handler.handler = 'onLogoFinished';
            intro.onIntroFinished.push(handler);
            this.logoHandler = handler;
        }
    }

    start() {
        const game = this.gameNode?.getComponent('Game') as Game | null;
        if (!game?.board || !game.customers || !game.tutorialInProgress || !this.bubble || !this.prompt || !this.dim) {
            console.warn('[IntroTutorial] Thiếu tutorialLevel, Game hoặc node IntroCharacter');
            this.node.active = false;
            if (game?.tutorialInProgress) game.beginMainLevel();
            return;
        }
        this.game = game;
        this.board = game.board;
        this.customers = game.customers;
        this.previousFilter = game.board.tapFilter;
        this.previousTapped = game.board.onTapped;
        this.previousCustomerDone = game.customers.onCustomerDone;
        game.customers.onCustomerDone = count => {
            this.previousCustomerDone?.(count);
            this.onCustomerDone(count);
        };
        this.previousDisableLose = game.disableLose;
        game.disableLose = true;
        game.tutorialInProgress = true;
        game.tutorialBlocking = true;
        this.phase = 'dialog';
        this.page = 0;
        this.entryPlaying = true;
        this.waitingForLogo = true;
        input.on(Input.EventType.TOUCH_END, this.onTouchEnd, this);
    }

    onDestroy() {
        this.cleanup();
        if (this.phase !== 'done' && this.game) this.game.tutorialInProgress = false;
    }

    onLogoFinished() { this.logoFinished = true; }

    /** Bot preview vẫn đi qua từng trang thoại và tutorial hai khách. */
    advanceForAutoPlay() {
        if (this.phase === 'dialog' && !this.entryPlaying) this.onTouchEnd();
    }

    private onTouchEnd(_event?: EventTouch) {
        if (this.entryPlaying) return;
        if (this.typing && this.phase !== 'festivalLead') { this.completeText(); return; }
        if (this.phase === 'dialog') {
            if (++this.page < this.lines.length) this.showDialog();
            else this.beginGuided();
        }
    }

    private showDialog() {
        this.phase = 'dialog';
        this.bubble!.node.parent!.active = true;
        this.dim!.active = true;
        this.resetPoses(true);
        this.showText(this.lines[this.page]);
    }

    private playEntry() {
        this.entryPlaying = true;
        this.bubble!.node.parent!.active = false;
        this.prompt!.active = false;
        this.dim!.active = true;
        this.resetPoses(true);
        const pose = this.poses[0], position = this.posePositions[0];
        if (!pose || !position || this.entryDuration <= 0) { this.entryPlaying = false; this.showDialog(); return; }
        pose.setPosition(position.x, position.y - Math.max(0, this.entryDistance), position.z);
        tween(pose).to(this.entryDuration, { position: position.clone() }, { easing: 'backOut' }).call(() => {
            if (!this.isValid) return;
            this.entryPlaying = false;
            this.showDialog();
        }).start();
    }

    private animateTalking(dt: number) {
        this.talkTime += dt;
        const frame = this.typing && this.poses.length > 1 ? Math.floor(this.talkTime / Math.max(0.05, this.talkFrameDuration)) % this.poses.length : 0;
        const target = this.typing ? 1 : 0;
        const step = this.motionTransitionDuration > 0 ? dt / this.motionTransitionDuration : 1;
        this.speakingBlend += Math.max(-step, Math.min(step, target - this.speakingBlend));
        const blend = this.speakingBlend;
        const cycle = Math.max(0.1, this.idleBounceDuration + (this.talkBounceDuration - this.idleBounceDuration) * blend);
        this.bouncePhase = (this.bouncePhase + dt / cycle) % 1;
        const wave = Math.cos(2 * Math.PI * this.bouncePhase);
        const amount = Math.max(0, Math.min(0.3, this.idleScaleAmount + (this.talkScaleAmount - this.idleScaleAmount) * blend));
        this.poses.forEach((pose, i) => {
            const base = this.posePositions[i];
            const scale = this.poseScales[i];
            pose.active = i === frame;
            // Bottom-center anchors keep the feet planted while the body squashes and stretches.
            if (base) pose.setPosition(base);
            if (scale) pose.setScale(scale.x * (1 + amount * wave), scale.y * (1 - amount * wave), scale.z);
        });
    }

    private resetPoses(show: boolean) {
        this.poses.forEach((pose, i) => {
            const base = this.posePositions[i];
            if (base) pose.setPosition(base);
            const scale = this.poseScales[i];
            if (scale) pose.setScale(scale);
            pose.active = show && i === 0;
        });
    }

    private beginGuided() {
        const game = this.game!, board = this.board!;
        // Chờ banner festival đang chạy kết thúc trước khi cho chạm bàn chơi.
        if (game.bannerBusy) {
            this.scheduleOnce(() => this.beginGuided(), 0.1);
            return;
        }
        const right = game.customers?.at(SpotRight);
        const order = right?.orders.find((_, i) => !right.served[i] && !right.claimed[i]);
        const hint = board.getHintTile(order?.id) ?? board.getHintTile(undefined);
        if (!hint) {
            console.warn('[IntroTutorial] Không tìm được topping hợp lệ để hướng dẫn');
            this.finish();
            return;
        }
        this.lane = hint.lane;
        this.phase = 'guided';
        this.typing = false;
        this.bubble!.node.parent!.active = false;
        this.dim!.active = false;
        this.prompt!.active = false;
        this.resetPoses(false);
        board.tapFilter = lane => lane === this.lane && (!this.previousFilter || this.previousFilter(lane));
        board.onTapped = lane => {
            this.previousTapped?.(lane);
            if (this.phase !== 'guided' || lane !== this.lane) return;
            board.tapFilter = this.previousFilter;
            board.onTapped = this.previousTapped ?? (() => { });
            this.resumePlaying();
        };
        game.tutorialBlocking = false;
    }

    private onCustomerDone(count: number) {
        if (count >= 2) this.showFestivalLead();
    }

    private showFestivalLead() {
        if (this.phase === 'festivalLead' || this.phase === 'done') return;
        this.phase = 'festivalLead';
        this.showOverlay(this.festivalText);
    }

    private showOverlay(message: string) {
        this.game!.tutorialBlocking = true;
        this.bubble!.node.parent!.active = true;
        this.dim!.active = true;
        if (this.poses[0]) this.poses[0].active = true;
        this.showText(message);
    }

    private resumePlaying() {
        this.phase = 'playing';
        this.typing = false;
        this.dim!.active = false;
        this.prompt!.active = false;
        this.bubble!.node.parent!.active = false;
        this.resetPoses(false);
        this.game!.tutorialBlocking = false;
    }

    private finish() {
        this.phase = 'done';
        const game = this.game;
        this.cleanup();
        this.node.active = false;
        game?.beginMainLevel();
    }

    private cleanup() {
        this.typing = false;
        this.unscheduleAllCallbacks();
        this.poses.forEach(pose => Tween.stopAllByTarget(pose));
        this.resetPoses(false);
        input.off(Input.EventType.TOUCH_END, this.onTouchEnd, this);
        const intro = (this.gameNode?.getComponent('Game') as Game | null)?.introLogo;
        if (intro && this.logoHandler) {
            const index = intro.onIntroFinished.indexOf(this.logoHandler);
            if (index >= 0) intro.onIntroFinished.splice(index, 1);
            this.logoHandler = null;
        }
        if (this.board && this.previousTapped) this.board.onTapped = this.previousTapped;
        if (this.board) this.board.tapFilter = this.previousFilter;
        if (this.customers && this.previousCustomerDone) this.customers.onCustomerDone = this.previousCustomerDone;
        if (this.game) {
            this.game.tutorialBlocking = false;
            this.game.disableLose = this.previousDisableLose;
        }
    }
}
