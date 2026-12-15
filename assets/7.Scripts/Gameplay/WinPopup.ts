import { _decorator, Animation, BlockInputEvents, Color, Component, director, Enum, Graphics, Node, Sprite, SpriteFrame, Tween, tween, UIOpacity, UITransform, Vec3 } from 'cc';
import { gc } from '../Tool/GameController';
import { ui } from '../Manager/UI';
import { GameSession, LEVEL_LOSE_EVENT, LEVEL_WIN_EVENT } from './GameEvents';
import { FxType, Ply_SoundManager } from '../MyScript/ScriptTemplate/Ply_SoundManager';
const { ccclass, property } = _decorator;

/** Endcard hiện khi thắng hay khi thua. */
export enum PopupResult {
    Win,
    Lose,
}

/** Bấm nút chính của endcard thì làm gì. */
export enum PopupButton {
    /** Mở store. */
    Store,
    /** Chơi lại: tải lại scene, bỏ qua tutorial. */
    Replay,
}

/** Các nhóm thuộc tính trong Inspector, mỗi nhóm là một header gập / mở được. */
const GROUP = {
    refs: { id: 'refs', name: 'Tham chiếu', displayOrder: 0, style: 'section' },
    fx: { id: 'fx', name: 'Hiệu ứng', displayOrder: 1, style: 'section' },
    timing: { id: 'timing', name: 'Nhịp', displayOrder: 2, style: 'section' },
};

/** Màu tia lửa / pháo hoa (vàng cam như game gốc). */
const SPARK_COLORS = [new Color(255, 214, 90, 255), new Color(255, 170, 50, 255), new Color(255, 240, 160, 255)];

/**
 * Endcard khi thắng (thay cho End/Win cũ): ruy băng Level Complete, logo game và nút tải.
 * Đặt `result` = Lose để dùng làm endcard thua (LosePopup: ruy băng "YOU LOSE", logo, nút Replay)
 * — cùng animation nhưng không pháo hoa / tia lửa, phát sound thua.
 * Nền tối + tia sáng xoay sau logo → ruy băng bật ra → logo bật ra → nút bật ra rồi chạy anim
 * nhún có sẵn (Animation trên nút), pháo hoa hai bên logo, tia lửa bay lên.
 * Chạm bất kỳ đâu (hoặc nút) mở store, nhưng chỉ sau khi animation hiện endcard đã chạy xong (nút bật ra hết
 * + `clickDelay`); chạm trong lúc đang chạy animation bị bỏ qua.
 *
 * Cấu trúc node:
 * WinPopup (WinPopup, BlockInputEvents)
 * ├── Dim            (Graphics: nền tối toàn màn hình)
 * ├── Rays           (Sprite fx_shine, xoay chậm, đặt theo vị trí logo)
 * ├── Endcard
 * │   ├── LevelComplete (ruy băng)
 * │   ├── Logo          (Sprite logo game)
 * │   └── Button        (nút tải, Animation Scale)
 * └── Fx             (tia lửa, pháo hoa sinh tạm)
 */
@ccclass('WinPopup')
export class WinPopup extends Component {
    @property({ type: Enum(PopupResult), tooltip: 'Win: hiện khi thắng. Lose: hiện khi thua' })
    result = PopupResult.Win;

    @property({ type: Enum(PopupButton), tooltip: 'Nút chính: Store = mở store, Replay = chơi lại (bỏ qua tutorial). Chạm ngoài nút luôn mở store' })
    buttonAction = PopupButton.Store;

    @property({ tooltip: 'Pháo hoa + tia lửa bay lên (tắt cho endcard thua)' })
    celebrate = true;

    @property({ type: Node, tooltip: 'Node phát sự kiện thắng / thua (GameEvents) để hiện endcard', group: GROUP.refs })
    eventSource: Node | null = null;

    @property({ type: Node, tooltip: 'Nền tối (Graphics, tự vẽ)', group: GROUP.refs })
    dim: Node | null = null;

    @property({ type: Graphics, tooltip: 'Graphics trên node dim, dùng vẽ nền tối phủ màn hình', group: GROUP.refs })
    dimGraphics: Graphics | null = null;

    @property({ type: Node, tooltip: 'Tia sáng xoay sau logo', group: GROUP.refs })
    rays: Node | null = null;

    @property({ type: Node, tooltip: 'Ruy băng Level Complete', group: GROUP.refs })
    levelComplete: Node | null = null;

    @property({ type: Node, tooltip: 'Logo game', group: GROUP.refs })
    logo: Node | null = null;

    @property({ type: Node, tooltip: 'Nút tải (có Animation thì phát sau khi nút bật ra)', group: GROUP.refs })
    button: Node | null = null;

    @property({ type: Animation, tooltip: 'Animation nhún của nút tải (trên node button); trống = không nhún', group: GROUP.refs })
    buttonAnim: Animation | null = null;

    @property({ type: BlockInputEvents, tooltip: 'BlockInputEvents trên node popup: chặn chạm xuyên xuống game; trống = tự thêm lúc chạy', group: GROUP.refs })
    blocker: BlockInputEvents | null = null;

    @property({ type: Node, tooltip: 'Lớp chứa tia lửa / pháo hoa sinh tạm', group: GROUP.refs })
    fxRoot: Node | null = null;

    @property({ type: SpriteFrame, tooltip: 'Hạt lấp lánh (sparkle3)', group: GROUP.fx })
    sparkleFrame: SpriteFrame | null = null;

    @property({ type: SpriteFrame, tooltip: 'Hạt tròn mềm (glow1) cho tia lửa bay lên', group: GROUP.fx })
    glowFrame: SpriteFrame | null = null;

    @property({ tooltip: 'Chờ bao lâu sau khi thắng mới hiện endcard (giây), để animation khách cuối chạy xong', group: GROUP.timing })
    showDelay = 1;

    @property({ tooltip: 'Sau khi animation hiện endcard xong (nút bật ra hết) chờ thêm bao lâu mới nhận chạm (giây)', group: GROUP.timing })
    clickDelay = 0.1;

    @property({ slide: true, range: [0, 255, 1], tooltip: 'Độ tối của nền', group: GROUP.timing })
    dimAlpha = 190;

    private shown = false;
    /** Animation hiện endcard đã xong: từ lúc này chạm mới mở store / chơi lại. */
    private interactable = false;

    onLoad(): void {
        this.blocker ??= this.addComponent(BlockInputEvents);
        this.drawDim();
        // Endcard đã hiện thì chạm bất kỳ đâu cũng mở store: Dim phủ toàn màn hình nhận mọi chạm
        // ngoài nút; nút có listener riêng (Dim không phải cha của nút nên không gọi trùng).
        this.dim?.on(Node.EventType.TOUCH_END, this.onDownload, this);
        this.button?.on(Node.EventType.TOUCH_END, this.onButton, this);
        this.eventSource?.on(this.eventName, this.onWin, this);
        this.node.active = false;
    }

    onDestroy(): void {
        // Lúc đổi scene (Replay) node nguồn có thể đã bị hủy trước.
        if (this.eventSource?.isValid) this.eventSource.off(this.eventName, this.onWin, this);
    }

    private get eventName(): string {
        return this.result === PopupResult.Lose ? LEVEL_LOSE_EVENT : LEVEL_WIN_EVENT;
    }

    private onWin(): void {
        // Node đang tắt nên không dùng scheduleOnce của chính nó; tween trên object rỗng vẫn chạy.
        tween({}).delay(this.showDelay).call(() => this.isValid && this.show()).start();
    }

    /** Hiện endcard và chạy toàn bộ animation. */
    show(): void {
        if (this.shown) return;
        this.shown = true;
        this.interactable = false;
        // Endcard hiện thì tắt nhạc nền, chỉ còn sound thắng / thua.
        Ply_SoundManager.Ins?.stopBGM();
        if (this.result === PopupResult.Lose) Ply_SoundManager.Ins?.playFail();
        else Ply_SoundManager.Ins?.playFx(FxType.LevelWin);
        this.node.active = true;
        this.node.setSiblingIndex(this.node.parent ? this.node.parent.children.length - 1 : 0);
        // Logo + nút tải ở góc màn hình (UI.fisrtOn) trùng với endcard nên ẩn đi.
        ui?.hideFirstOn();

        // Nền tối + tia sáng sau logo.
        if (this.dim) this.fade(this.dim, 0, this.dimAlpha, 0.25);
        if (this.rays) {
            if (this.logo) this.rays.setWorldPosition(this.logo.worldPosition);
            this.fade(this.rays, 0, 200, 0.4);
            this.rays.setScale(0.6, 0.6, 1);
            tween(this.rays).to(0.4, { scale: Vec3.ONE }, { easing: 'backOut' }).start();
            tween(this.rays).repeatForever(tween(this.rays).by(6, { angle: -360 })).start();
        }

        // Ruy băng → logo → nút lần lượt bật ra. Anim nhún của nút cũng đổi scale nên tạm dừng,
        // chờ nút bật ra xong mới phát.
        const buttonAnim = this.buttonAnim;
        buttonAnim?.stop();
        this.popIn(this.levelComplete, 0.1);
        this.popIn(this.logo, 0.3);
        this.popIn(this.button, 0.5, () => buttonAnim?.play());
        // nút bật ra xong (0.5 + 0.25 + 0.12 s) là hết animation hiện endcard -> mới cho chạm
        this.scheduleOnce(() => { this.interactable = true; }, 0.5 + 0.25 + 0.12 + Math.max(0, this.clickDelay));

        if (!this.celebrate) return;
        this.scheduleOnce(() => this.fireworks(), 0.35);
        this.scheduleOnce(() => this.fireworks(), 0.75);
        this.scheduleOnce(() => this.fireworks(), 1.15);
        this.schedule(this.risingSpark, 0.06, 25, 0.1);
    }

    /** Node phóng từ 0 lên hơi to rồi về cỡ thường, kèm hiện dần. */
    private popIn(node: Node | null, delay: number, done?: () => void): void {
        if (!node) return;
        const base = node.scale.clone();
        node.setScale(0, 0, base.z);
        this.fade(node, 0, 0, 0);
        tween(node)
            .delay(delay)
            .call(() => this.fade(node, 0, 255, 0.15))
            .to(0.25, { scale: new Vec3(base.x * 1.12, base.y * 1.12, base.z) }, { easing: 'quadOut' })
            .to(0.12, { scale: base }, { easing: 'sineOut' })
            .call(() => done?.())
            .start();
    }

    private onDownload(): void {
        if (!this.interactable) return;
        gc?.redirectToStore();
    }

    private onButton(): void {
        if (!this.interactable) return;
        // Đã ra store thì không cho chơi lại: nút nào cũng mở store.
        if (this.buttonAction !== PopupButton.Replay || gc?.stopped) return this.onDownload();
        // Chơi lại: tải lại scene, lần này vào thẳng màn chơi.
        GameSession.skipIntro = true;
        Ply_SoundManager.Ins?.stopAll();
        const scene = director.getScene();
        if (scene) director.loadScene(scene.name);
    }

    /** Pháo hoa lấp lánh ở hai bên logo. */
    private fireworks(): void {
        const anchor = this.logo ?? this.node;
        const ut = anchor.getComponent(UITransform);
        const w = ut ? ut.width * 0.5 : 200;
        const h = ut ? ut.height * 0.5 : 200;
        for (const side of [-1, 1]) {
            const p = anchor.worldPosition.clone().add3f(side * (w * (0.9 + Math.random() * 0.3)), h * (Math.random() * 1.2 - 0.3), 0);
            this.burst(p, 14, 200);
        }
    }

    /** Một chùm hạt lấp lánh bung tròn từ `pos` (world). */
    private burst(pos: Vec3, count: number, radius: number): void {
        for (let i = 0; i < count; i++) {
            const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
            const dist = radius * (0.5 + Math.random() * 0.5);
            const size = 18 + Math.random() * 18;
            const n = this.spawn(this.sparkleFrame, pos, size, size, SPARK_COLORS[i % SPARK_COLORS.length]);
            if (!n) return;
            n.setScale(0.2, 0.2, 1);
            const to = n.position.clone().add3f(Math.cos(angle) * dist, Math.sin(angle) * dist, 0);
            tween(n).to(0.45, { position: to, scale: Vec3.ONE }, { easing: 'quadOut' }).start();
            this.fadeOutAndDestroy(n, 0.25, 0.35);
        }
    }

    /** Tia lửa vàng bay lên từ đáy màn hình. */
    private risingSpark(): void {
        const root = this.fxRoot ?? this.node;
        const rootUt = this.node.getComponent(UITransform);
        const halfW = rootUt ? rootUt.width * 0.45 : 480;
        const bottom = rootUt ? -rootUt.height * 0.5 : -1100;
        const start = new Vec3((Math.random() * 2 - 1) * halfW, bottom + Math.random() * 200, 0);
        const n = this.spawn(this.glowFrame, Vec3.ZERO, 8, 40 + Math.random() * 30, SPARK_COLORS[Math.floor(Math.random() * SPARK_COLORS.length)]);
        if (!n) return;
        n.setParent(root);
        n.setPosition(start);
        const life = 0.8 + Math.random() * 0.6;
        tween(n).by(life, { position: new Vec3(0, 500 + Math.random() * 400, 0) }, { easing: 'sineOut' }).start();
        this.fadeOutAndDestroy(n, life * 0.5, life * 0.5);
    }

    private spawn(frame: SpriteFrame | null, worldPos: Vec3, w: number, h: number, color: Color): Node | null {
        if (!frame) return null;
        const n = new Node('fx');
        n.layer = this.node.layer;
        (this.fxRoot ?? this.node).addChild(n);
        n.addComponent(UITransform).setContentSize(w, h);
        const sp = n.addComponent(Sprite);
        sp.sizeMode = Sprite.SizeMode.CUSTOM;
        sp.spriteFrame = frame;
        sp.color = color;
        n.addComponent(UIOpacity);
        n.setWorldPosition(worldPos);
        return n;
    }

    private fadeOutAndDestroy(n: Node, delay: number, duration: number): void {
        const op = n.getComponent(UIOpacity)!;
        tween(op).delay(delay).to(duration, { opacity: 0 }).call(() => n.isValid && n.destroy()).start();
    }

    private fade(n: Node, from: number, to: number, duration: number): void {
        const op = n.getComponent(UIOpacity) ?? n.addComponent(UIOpacity);
        Tween.stopAllByTarget(op);
        op.opacity = from;
        if (duration > 0) tween(op).to(duration, { opacity: to }).start();
        else op.opacity = to;
    }

    /** Nền tối phủ toàn màn hình. */
    private drawDim(): void {
        const g = this.dimGraphics;
        const ut = this.dim?.getComponent(UITransform);
        if (!g || !ut) return;
        g.clear();
        g.fillColor = new Color(20, 14, 10, 255);
        g.rect(-ut.width * ut.anchorX, -ut.height * ut.anchorY, ut.width, ut.height);
        g.fill();
    }
}
