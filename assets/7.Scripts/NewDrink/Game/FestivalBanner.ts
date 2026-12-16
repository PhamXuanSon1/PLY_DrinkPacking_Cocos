import { _decorator, CCFloat, CCInteger, Color, Component, Label, Material, Node, Sprite, SpriteFrame, Tween, tween, UIOpacity, UITransform, Vec3 } from 'cc';
import { backOut, tw } from './Tw';
import { opacityOf } from './Kit';
const { ccclass, property } = _decorator;

/**
 * Banner "FESTIVAL!" lúc vào màn festival (port DemoHardBanner.PlayFestival của Unity):
 * nền tối mờ dần vào, dải băng Frame_Festival bung theo chiều dọc (OutBack), khói / lửa màu teal (material UIFire,
 * ramp Ramp_Festival) trồi lên từ mép trên dải, quầng sáng Glow_Band đập nhẹ, nhân vật trồi lên từ sau dải và đổi
 * 4 khung hình (0→1→2→3 rồi lặp 2↔3 theo số vòng cấu hình), giữ hold giây rồi mờ dần tắt.
 * Vị trí: node FestivalBanner trên Canvas (trên gameplay, dưới End/popup); Game.banner trỏ tới. Game gọi play()
 * khi level có festival, đồng hồ festival chỉ bắt đầu đếm sau khi banner xong (như timerStart của Unity).
 */
@ccclass('FestivalBanner')
export class FestivalBanner extends Component {
    @property({ type: Node, tooltip: 'Node Panel phủ toàn màn (con: Dim, Glow, Band); bật khi chạy, tắt khi xong' }) panel: Node | null = null;
    @property({ type: Node, tooltip: 'Dải băng (Band): bung scaleY 0 → 1' }) band: Node | null = null;
    @property({ type: Label, tooltip: 'Chữ trên dải băng' }) label: Label | null = null;
    @property({ type: Sprite, tooltip: 'Sprite lửa / khói (material UIFire) mọc từ mép trên dải; trống = không có' }) fire: Sprite | null = null;
    @property({ type: Sprite, tooltip: 'Quầng sáng Glow_Band sau dải; trống = không có' }) glow: Sprite | null = null;
    @property({ type: Sprite, tooltip: 'Nhân vật trồi lên từ sau dải (nằm trong node có Mask)' }) character: Sprite | null = null;
    @property({ type: [SpriteFrame], tooltip: 'Các khung hình nhân vật theo thứ tự (Char_Festival_0..3)' }) characterFrames: SpriteFrame[] = [];
    @property({ tooltip: 'Chữ hiện trên dải' }) text = 'FESTIVAL!';
    @property({ tooltip: 'Màu quầng sáng (gốc 0.35, 0.9, 0.85)' }) glowColor = new Color(89, 230, 217, 255);
    @property({ group: 'Character', tooltip: 'Chiều cao nhân vật (px), rộng theo tỉ lệ ảnh' }) characterHeight = 420;
    @property({ group: 'Character', tooltip: 'Nhân vật bắt đầu trồi sau bao lâu (giây)' }) characterDelay = 0.35;
    @property({ group: 'Character', tooltip: 'Thời gian trồi lên (giây, OutBack)' }) characterRise = 0.35;
    @property({ group: 'Character', tooltip: 'Nhân vật bắt đầu thấp hơn chỗ đứng bấy nhiêu px' }) characterDrop = 450;
    @property({ type: CCFloat, group: 'Character', tooltip: 'Mỗi khung hình giữ bao lâu (giây)' }) frameTime = 0.22;
    @property({ type: CCInteger, group: 'Character', tooltip: 'Hết lượt đầu thì lặp qua lại từ khung này tới khung cuối' }) loopFrom = 2;
    @property({ type: CCInteger, group: 'Character', tooltip: 'Số vòng lặp từ khung loopFrom tới khung cuối; 0 = không lặp' }) loopCount = 2;
    @property({ group: 'Glow', tooltip: 'Độ đậm quầng sáng (0–1, gốc 0.75)' }) glowAlpha = 0.75;
    @property({ group: 'Glow', tooltip: 'Biên độ đập dọc của quầng sáng (0.08 = 8%)' }) glowPulse = 0.08;
    @property({ group: 'Glow', tooltip: 'Nửa chu kỳ đập (giây)' }) glowPulseDuration = 0.7;
    @property({ group: 'Timing', tooltip: 'Nền mờ dần vào (giây)' }) fadeIn = 0.15;
    @property({ group: 'Timing', tooltip: 'Dải băng bung ra (giây)' }) openDuration = 0.35;
    @property({ group: 'Timing', tooltip: 'Lửa bắt đầu trồi sau (giây)' }) fireDelay = 0.15;
    @property({ group: 'Timing', tooltip: 'Lửa trồi lên hết (giây)' }) fireRise = 0.5;
    @property({ group: 'Timing', tooltip: 'Giữ banner (giây)' }) hold = 1.3;
    @property({ group: 'Timing', tooltip: 'Mờ dần tắt (giây)' }) closeDuration = 0.3;

    private fireMat: Material | null = null;
    private charPos = new Vec3();
    private playing = false;

    /** Tổng thời gian banner (giây): bung + giữ + tắt, như DemoHardBanner.Duration. */
    get duration() { return this.openDuration + this.hold + this.closeDuration; }
    get isPlaying() { return this.playing; }

    onLoad() {
        if (this.character) this.charPos = this.character.node.position.clone();
        if (this.panel) this.panel.active = false;
    }

    /** Chạy banner; onDone gọi khi đã tắt hẳn. Trả về thời gian (giây). */
    play(onDone?: () => void): number {
        const panel = this.panel, band = this.band;
        if (!panel || !band) { onDone && onDone(); return 0; }
        this.stop();
        this.playing = true;
        panel.active = true;
        if (this.label) this.label.string = this.text;
        const op = opacityOf(panel);
        op.opacity = 0;
        band.setScale(1, 0, 1);
        tween(op).to(this.fadeIn, { opacity: 255 }).start();
        tween(band).to(this.openDuration, { scale: new Vec3(1, 1, 1) }, { easing: backOut(2) }).start();

        // lửa: fill 0 -> 1 (OutBack) sau fireDelay
        const f = this.fire;
        if (f) {
            if (!this.fireMat && f.customMaterial) this.fireMat = f.getMaterialInstance(0);
            const ui = f.node.getComponent(UITransform);
            if (this.fireMat && ui) this.fireMat.setProperty('aspect', ui.width / Math.max(1, ui.height));
            this.setFill(0);
            tw(f.node, this.fireRise, e => this.setFill(e), backOut(), this.fireDelay).start();
        }
        // quầng sáng: alpha 0 -> glowAlpha, đập scaleY lặp
        const g = this.glow;
        if (g) {
            const c = this.glowColor;
            g.color = new Color(c.r, c.g, c.b, 0);
            g.node.setScale(1, 1, 1);
            const a = Math.round(255 * this.glowAlpha);
            tw(g.node, this.fireRise, e => { g.color = new Color(c.r, c.g, c.b, Math.round(a * e)); }, undefined, this.fireDelay).start();
            tween(g.node).to(this.glowPulseDuration, { scale: new Vec3(1, 1 + this.glowPulse, 1) }, { easing: 'sineInOut' })
                .to(this.glowPulseDuration, { scale: new Vec3(1, 1, 1) }, { easing: 'sineInOut' }).union().repeatForever().start();
        }
        this.playCharacter();

        // giữ rồi tắt: nền mờ đi + lửa rút xuống
        const end = this.openDuration + this.hold;
        tween(op).delay(end).to(this.closeDuration, { opacity: 0 }).start();
        if (f) tw(f.node, this.closeDuration, e => this.setFill(1 - e), undefined, end).start();
        this.scheduleOnce(() => { this.stop(); onDone && onDone(); }, end + this.closeDuration);
        return this.duration;
    }

    /** Dừng và ẩn ngay. */
    stop() {
        this.unscheduleAllCallbacks();
        for (const n of [this.panel, this.band, this.fire?.node, this.glow?.node, this.character?.node]) if (n) Tween.stopAllByTarget(n);
        if (this.panel) { const op = this.panel.getComponent(UIOpacity); if (op) Tween.stopAllByTarget(op); this.panel.active = false; }
        this.playing = false;
    }

    /** Nhân vật trồi lên từ dưới dải (OutBack), đổi khung 0..n-1 rồi lặp loopCount vòng từ loopFrom tới cuối. */
    private playCharacter() {
        const ch = this.character, frames = this.characterFrames.filter(f => !!f);
        if (!ch) return;
        ch.node.active = frames.length > 0;
        if (!frames.length) return;
        this.setCharacter(frames[0]);
        const p = this.charPos;
        ch.node.setPosition(p.x, p.y - this.characterDrop, p.z);
        tween(ch.node).delay(this.characterDelay).to(this.characterRise, { position: p.clone() }, { easing: backOut() }).start();
        let t = this.characterDelay;
        for (let i = 1; i < frames.length; i++) {
            t += this.frameTime;
            const sf = frames[i];
            this.scheduleOnce(() => this.setCharacter(sf), t);
        }
        const from = Math.max(0, Math.min(this.loopFrom, frames.length - 1));
        if (from >= frames.length - 1) return;
        const end = this.openDuration + this.hold;
        let k = frames.length - 1, dir = -1, completed = 0;
        const count = Math.max(0, Math.floor(this.loopCount));
        const step = Math.max(0.01, this.frameTime);
        while (completed < count && (t += step) < end) {
            k += dir;
            if (k <= from || k >= frames.length - 1) dir = -dir;
            const sf = frames[k];
            this.scheduleOnce(() => this.setCharacter(sf), t);
            if (k === frames.length - 1) completed++;
        }
    }

    private setCharacter(sf: SpriteFrame) {
        const ch = this.character!;
        ch.spriteFrame = sf;
        const ui = ch.node.getComponent(UITransform);
        if (ui) ui.setContentSize(this.characterHeight * sf.originalSize.width / Math.max(1, sf.originalSize.height), this.characterHeight);
    }

    private setFill(v: number) { this.fireMat?.setProperty('fill', v); }
}
