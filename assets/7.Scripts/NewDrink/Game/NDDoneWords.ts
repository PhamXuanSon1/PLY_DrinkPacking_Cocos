import { _decorator, CCFloat, Component, Enum, Node, SpriteFrame, tween, Vec3 } from 'cc';
import { makeSprite, setAlpha, sfx, FxType, U } from './NDKit';
import { backOut, kill, quadOut, sineOut, tw } from './NDTw';
const { ccclass, property } = _decorator;

/** Khung màn hình trong toạ độ local của node FX (px Board). */
export interface FxBounds { minX: number; maxX: number; minY: number; maxY: number; }

/**
 * Port DoneWords (DemoFx.TrackCombo + ShowDoneText): chữ khen bay lên trên ly vừa xong;
 * chuỗi ly xong cách nhau ≤ 1.5 s là combo (GOOD → GREAT → EXCELLENT → AMAZING → UNBELIEVABLE).
 * Node này nằm dưới Board (hệ px). Bề rộng chữ / khoảng cách: unit Unity × U.
 */
@ccclass('NDDoneWords')
export class NDDoneWords extends Component {
    @property([SpriteFrame]) doneWords: SpriteFrame[] = [];
    @property({ type: [CCFloat], tooltip: 'bề rộng (px Board) từng chữ doneWords' }) doneWidths: number[] = [1.3, 1.4, 2.2, 2.2, 2.0, 1.85, 2.1].map(v => v * U);
    @property([SpriteFrame]) comboWords: SpriteFrame[] = [];
    @property({ type: [CCFloat], tooltip: 'bề rộng (px Board) từng chữ comboWords' }) comboWidths: number[] = [1.3, 1.4, 2.1, 1.9, 2.6].map(v => v * U);
    @property({ type: [Enum(FxType)], tooltip: 'giọng đọc từng mức combo' }) comboSounds: FxType[] = [FxType.Good, FxType.Great, FxType.Excellent, FxType.Amazing, FxType.Unbelievable];
    @property comboFxMin = 2;
    @property comboWindow = 1.5;
    @property comboCooldown = 6;
    @property doneTextGap = 0.4;
    @property doneTextOffset = 0.5 * U;
    @property doneTextRise = 0.6 * U;
    @property doneTextPop = 0.22;
    @property doneTextDuration = 0.9;

    /** NDFx gán: khung màn hình (local node này) để giữ chữ trong màn. */
    bounds: (() => FxBounds) | null = null;

    private time = 0;
    private lastDone = -100;
    private chain = 0;
    private comboPlayed = 0;
    private comboReady = 0;
    private lastText = -100;
    private lastWord = -1;
    private current: Node | null = null;

    update(dt: number) { this.time += dt; }

    /** Gọi khi một ly xong. Trả về số combo (0 = không combo). */
    play(centerWorld: Vec3): number {
        const combo = this.track();
        this.show(centerWorld, combo);
        return combo;
    }

    private track(): number {
        const now = this.time;
        if (now - this.lastDone > this.comboWindow) { this.chain = 0; this.comboPlayed = 0; }
        this.lastDone = now;
        this.chain++;
        if (this.chain < this.comboFxMin) return 0;
        const top = this.comboFxMin + this.comboWords.length - 1;
        const upgrade = this.comboPlayed > 0 && this.comboPlayed < top;
        if (!upgrade && (this.comboPlayed > 0 || now < this.comboReady)) return 0;
        this.comboPlayed = this.chain;
        this.comboReady = now + this.comboCooldown;
        return this.chain;
    }

    private show(centerWorld: Vec3, combo: number) {
        let frame: SpriteFrame | null, width: number;
        if (combo > 0) {
            const i = Math.min(Math.max(combo - this.comboFxMin, 0), this.comboWords.length - 1);
            frame = this.comboWords[i]; width = this.comboWidths[i] ?? 1.5 * U;
            if (this.comboSounds[i] !== undefined) sfx(this.comboSounds[i]);
            if (this.current && this.current.isValid) { kill(this.current); this.current.destroy(); }
        } else {
            if (this.time - this.lastText < this.doneTextGap || this.doneWords.length === 0) return;
            let i = Math.floor(Math.random() * this.doneWords.length);
            if (i === this.lastWord && this.doneWords.length > 1) i = (i + 1) % this.doneWords.length;
            this.lastWord = i;
            frame = this.doneWords[i]; width = this.doneWidths[i] ?? 1.5 * U;
        }
        if (!frame) return;
        this.lastText = this.time;
        const c = this.node.inverseTransformPoint(new Vec3(), centerWorld);
        let x = c.x;
        if (this.bounds) {
            const b = this.bounds();
            const mid = (b.minX + b.maxX) / 2, lim = Math.max(0, (b.maxX - b.minX) / 2 - width / 2);
            x = Math.min(mid + lim, Math.max(mid - lim, x));
        }
        const y0 = c.y + this.doneTextOffset;
        const sp = makeSprite(this.node, frame, { name: 'DoneText', size: [1, frame.originalSize.height / frame.originalSize.width] });
        const n = sp.node;
        n.setPosition(x, y0, 0);
        this.current = n;
        n.setScale(0, 0, 1);
        tween(n).to(this.doneTextPop, { scale: new Vec3(width, width, 1) }, { easing: backOut() }).start();
        tw(n, this.doneTextDuration, e => n.setPosition(x, y0 + this.doneTextRise * e, 0), sineOut).call(() => {
            if (this.current === n) this.current = null;
            n.destroy();
        }).start();
        const fadeAt = this.doneTextDuration * 0.6;
        this.scheduleOnce(() => {
            if (!n.isValid) return;
            tw(sp.node, this.doneTextDuration - fadeAt, e => setAlpha(sp, 1 - e), quadOut).start();
        }, fadeAt);
    }
}
