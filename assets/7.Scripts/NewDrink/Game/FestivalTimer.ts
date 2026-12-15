import { _decorator, Color, Component, Label, Node, Tween, tween, UIOpacity, Vec3 } from 'cc';
import { ClockBar } from '../../Gameplay/Effects/ClockBar';
const { ccclass, property } = _decorator;

/**
 * Đồng hồ festival (port TimeBar + DemoTimeWarnFx của DemoGameController): hiện số giây còn lại ("45S", "2:37"),
 * còn ≤ warnAt giây thì chữ đổi màu cảnh báo, nảy mỗi giây và lớp viền đỏ toàn màn hình nhấp nháy.
 * Chỉ là phần hiển thị: Game đếm giờ và gọi show(giây còn lại, tổng giây); level không có festival thì Game tắt node này.
 * Vị trí trong scene: node TimeBar trên Canvas (cạnh thanh trên), Game.timer trỏ tới.
 */
@ccclass('FestivalTimer')
export class FestivalTimer extends Component {
    @property({ type: Label, tooltip: 'Label số giây còn lại' }) text: Label | null = null;
    @property({ type: ClockBar, tooltip: 'Thanh thời gian (tuỳ chọn): co dần theo phần thời gian còn lại' }) bar: ClockBar | null = null;
    @property({ type: Node, tooltip: 'Lớp viền đỏ toàn màn hình nhấp nháy khi sắp hết giờ (tuỳ chọn, cần UIOpacity hoặc sẽ tự thêm)' }) warnFx: Node | null = null;
    @property({ tooltip: 'Còn bấy nhiêu giây thì cảnh báo (gốc 15)' }) warnAt = 15;
    @property({ tooltip: 'Màu chữ khi cảnh báo' }) warnColor = new Color(255, 80, 70, 255);
    @property({ tooltip: 'Độ nảy chữ mỗi giây khi cảnh báo (tỉ lệ scale)' }) warnPunch = 0.25;
    @property({ tooltip: 'Độ đậm thấp / cao của viền đỏ khi nhấp nháy (0–1, gốc 0.15 / 0.6)' }) warnLow = 0.15;
    @property({ tooltip: 'Độ đậm thấp / cao của viền đỏ khi nhấp nháy (0–1, gốc 0.15 / 0.6)' }) warnHigh = 0.6;
    @property({ tooltip: 'Chu kỳ nhấp nháy viền đỏ (giây, gốc 1.2)' }) warnPeriod = 1.2;
    @property({ tooltip: 'Tốc độ viền đỏ hiện / tắt dần (phần / giây, gốc 2.5)' }) warnFade = 2.5;

    private shown = -1;
    private baseColor = new Color(255, 255, 255, 255);
    private warn = false;
    private weight = 0;
    private phase = 0;
    private fxOpacity: UIOpacity | null = null;

    onLoad() {
        if (this.text) this.baseColor = this.text.color.clone();
        if (this.warnFx) {
            this.fxOpacity = this.warnFx.getComponent(UIOpacity) ?? this.warnFx.addComponent(UIOpacity);
            this.fxOpacity.opacity = 0;
            this.warnFx.active = false;
        }
    }

    /** Hiện thời gian: left = giây còn lại, total = tổng giây của level (cho thanh). */
    show(left: number, total: number) {
        const second = Math.max(0, Math.ceil(left));
        this.bar?.SetProgress(total > 0 ? left / total : 0);
        this.setWarn(second > 0 && second <= this.warnAt);
        if (second === this.shown) return;
        this.shown = second;
        if (this.text) {
            this.text.string = second < 60 ? `${second}S` : `${Math.floor(second / 60)}:${String(second % 60).padStart(2, '0')}`;
            if (this.warn) this.punch();
        }
    }

    /** Hết game: tắt cảnh báo. */
    stop() { this.setWarn(false); }

    private setWarn(on: boolean) {
        if (on === this.warn) return;
        this.warn = on;
        if (on && this.weight <= 0) this.phase = 0;
        if (this.text) this.text.color = on ? this.warnColor : this.baseColor;
    }

    private punch() {
        const n = this.text!.node;
        Tween.stopAllByTarget(n);
        n.setScale(1, 1, 1);
        const k = 1 + this.warnPunch;
        tween(n).to(0.1, { scale: new Vec3(k, k, 1) }).to(0.25, { scale: new Vec3(1, 1, 1) }).start();
    }

    update(dt: number) {
        const op = this.fxOpacity;
        if (!op) return;
        const target = this.warn ? 1 : 0;
        const step = this.warnFade * dt;
        this.weight = Math.abs(target - this.weight) <= step ? target : this.weight + Math.sign(target - this.weight) * step;
        this.phase += dt / Math.max(0.01, this.warnPeriod);
        const wave = 0.5 - 0.5 * Math.cos(this.phase * Math.PI * 2);
        const v = this.weight * (this.warnLow + (this.warnHigh - this.warnLow) * wave);
        this.warnFx!.active = v > 0;
        op.opacity = Math.round(255 * v);
    }
}
