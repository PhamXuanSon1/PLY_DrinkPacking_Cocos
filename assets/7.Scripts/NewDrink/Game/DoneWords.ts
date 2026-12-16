import { _decorator, CCFloat, Component, Enum, Node, SpriteFrame, tween, Vec3 } from 'cc';
import { makeSprite, setAlpha, sfx, FxType, U } from './Kit';
import { backOut, kill, quadOut, sineOut, tw } from './Tw';
const { ccclass, property } = _decorator;

/** Khung màn hình trong toạ độ local của node FX (px Board). */
export interface FxBounds { minX: number; maxX: number; minY: number; maxY: number; }

/**
 * Port DoneWords (DemoFx.TrackCombo + ShowDoneText): chữ khen bay lên trên ly vừa xong;
 * chuỗi ly xong cách nhau ≤ 1.5 s là combo (GOOD → GREAT → EXCELLENT → AMAZING → UNBELIEVABLE).
 * Node này nằm dưới Board (hệ px). Bề rộng chữ / khoảng cách: unit Unity × U.
 * Fx.playCupDone gọi play(); số combo trả về được Fx dùng để bật viền ComboEdge.
 */
@ccclass('DoneWords')
export class DoneWords extends Component {
    @property({ type: [SpriteFrame], tooltip: 'Ảnh chữ khen thường khi xong một ly (chọn ngẫu nhiên, không lặp chữ vừa hiện)' }) doneWords: SpriteFrame[] = [];
    @property({ type: [CCFloat], tooltip: 'Bề rộng (px Board) từng chữ doneWords, cùng thứ tự' }) doneWidths: number[] = [1.3, 1.4, 2.2, 2.2, 2.0, 1.85, 2.1].map(v => v * U);
    @property({ type: [SpriteFrame], tooltip: 'Ảnh chữ combo theo cấp: GOOD → GREAT → EXCELLENT → AMAZING → UNBELIEVABLE' }) comboWords: SpriteFrame[] = [];
    @property({ type: [CCFloat], tooltip: 'Bề rộng (px Board) từng chữ comboWords, cùng thứ tự' }) comboWidths: number[] = [1.3, 1.4, 2.1, 1.9, 2.6].map(v => v * U);
    @property({ type: [Enum(FxType)], tooltip: 'Giọng đọc từng cấp combo, cùng thứ tự comboWords' }) comboSounds: FxType[] = [FxType.Good, FxType.Great, FxType.Excellent, FxType.Amazing, FxType.Unbelievable];
    @property({ tooltip: 'Số ly xong liên tiếp tối thiểu để thành combo (2 = ly thứ 2 trong chuỗi đã là combo cấp 1)' }) comboFxMin = 2;
    @property({ tooltip: 'Hai ly xong cách nhau tối đa bao lâu thì vẫn tính cùng chuỗi combo (giây)' }) comboWindow = 1.5;
    @property({ tooltip: 'Sau lần combo gần nhất, chờ bao lâu mới cho bắt đầu chuỗi combo mới (giây); chuỗi đang chạy vẫn lên cấp' }) comboCooldown = 6;
    @property({ tooltip: 'Khoảng cách tối thiểu giữa 2 chữ khen thường (giây); ly xong sát hơn thì không hiện chữ' }) doneTextGap = 0.4;
    @property({ tooltip: 'Chữ xuất hiện cao hơn tâm ly bao nhiêu (px Board)' }) doneTextOffset = 0.5 * U;
    @property({ tooltip: 'Chữ bay lên thêm bao nhiêu trong suốt doneTextDuration (px Board)' }) doneTextRise = 0.6 * U;
    @property({ tooltip: 'Thời gian chữ bật từ 0 lên đủ cỡ (giây, OutBack)' }) doneTextPop = 0.22;
    @property({ tooltip: 'Tổng thời gian chữ hiện (giây); mờ dần trong 40% cuối rồi bị xoá' }) doneTextDuration = 0.9;

    /** Fx gán: khung màn hình (local node này) để giữ chữ trong màn. */
    bounds: (() => FxBounds) | null = null;

    /** đồng hồ riêng (giây) */
    private time = 0;
    /** lúc ly xong gần nhất */
    private lastDone = -100;
    /** số ly xong liên tiếp trong chuỗi hiện tại */
    private chain = 0;
    /** chuỗi hiện tại đã hiện combo ở mức chain nào (0 = chưa) */
    private comboPlayed = 0;
    /** trước thời điểm này không bắt đầu chuỗi combo mới (cooldown) */
    private comboReady = 0;
    /** lúc hiện chữ gần nhất */
    private lastText = -100;
    /** chỉ số doneWords vừa hiện (tránh lặp) */
    private lastWord = -1;
    /** chữ đang bay (chữ combo mới thì xoá chữ này ngay) */
    private current: Node | null = null;

    update(dt: number) { this.time += dt; }

    /** Ly / hiệu ứng được thêm vào Fx trong lúc chơi; chữ khen luôn vẽ sau chúng. */
    lateUpdate() {
        const parent = this.node.parent;
        if (parent && this.node.getSiblingIndex() !== parent.children.length - 1)
            this.node.setSiblingIndex(parent.children.length - 1);
    }

    /** Gọi khi một ly xong (centerWorld = tâm ly, world). Trả về số combo (0 = không combo). */
    play(centerWorld: Vec3): number {
        this.lateUpdate();
        const combo = this.track();
        this.show(centerWorld, combo);
        return combo;
    }

    /**
     * DemoFx.TrackCombo: cập nhật chuỗi và quyết định có hiện combo không.
     * Chuỗi đủ comboFxMin -> combo (nếu hết cooldown); combo đã chạy thì mỗi ly tiếp theo trong chuỗi lên một cấp
     * cho tới cấp cao nhất (hết comboWords) thì thôi. Trả về độ dài chuỗi, 0 = không hiện combo.
     */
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

    /**
     * ShowDoneText: hiện chữ combo (thay ngay chữ đang bay, kèm giọng đọc) hoặc chữ khen thường ngẫu nhiên;
     * chữ pop lên, bay lên doneTextRise, mờ dần rồi bị xoá. Kẹp x để chữ không tràn khỏi mép màn.
     */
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
        // sprite cỡ 1 × (cao/rộng ảnh) rồi scale = width -> bề rộng chữ đúng width px, giữ tỉ lệ ảnh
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
