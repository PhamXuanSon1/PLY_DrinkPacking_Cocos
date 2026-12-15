import { _decorator, Component, Node, Sprite, Tween, tween, UIOpacity, UITransform, Vec3 } from 'cc';
import { backOut, quadIn, sineInOut } from './Tw';
import { opacityOf } from './Kit';
const { ccclass, property } = _decorator;

/**
 * Hào quang sau lưng khách VIP (port SpotlightFX của P_Spotlight): quầng sáng (Glow) đập nhẹ, tia sáng (Rays) xoay chậm,
 * vài ngôi sao (Sparkle) lấp lánh lần lượt. Bỏ phần particle bụi vàng của bản gốc.
 * Vị trí: prefab VipSpotlight; Customers tạo sẵn 2 cái (mỗi chỗ trước quầy 1) trong Crowd, đặt ở chân khách VIP và vẽ dưới khách.
 * Kích thước tính theo px local của node này (Customers đặt node cùng scale world với Crowd).
 */
@ccclass('VipSpotlight')
export class VipSpotlight extends Component {
    @property({ type: Node, tooltip: 'Node Halo chứa Glow / Rays / Sparkle; đặt ở độ cao centerHeightRatio × chiều cao thân' }) halo: Node | null = null;
    @property({ type: Sprite, tooltip: 'Quầng sáng tròn (Glow)' }) glow: Sprite | null = null;
    @property({ type: Sprite, tooltip: 'Tia sáng (Rays), xoay chậm' }) rays: Sprite | null = null;
    @property({ type: [Node], tooltip: 'Các ngôi sao lấp lánh (Sparkle1..4)' }) sparkles: Node[] = [];
    @property({ tooltip: 'Tâm hào quang ở độ cao bấy nhiêu phần chiều cao thân (gốc 0.68)' }) centerHeightRatio = 0.68;
    @property({ tooltip: 'Bề ngang quầng sáng = bề ngang khách × hệ số này (gốc 1.35)' }) glowSizeRatio = 1.35;
    @property({ tooltip: 'Thời gian hiện (giây)' }) showDuration = 0.3;
    @property({ tooltip: 'Thời gian tắt (giây)' }) hideDuration = 0.25;
    @property({ tooltip: 'Biên độ đập của quầng sáng (scale, gốc 1.06)' }) pulseScale = 1.06;
    @property({ tooltip: 'Một nhịp đập (giây, gốc 1.2)' }) pulseDuration = 1.2;
    @property({ tooltip: 'Một lần lấp lánh của ngôi sao (giây, gốc 0.9)' }) twinkleDuration = 0.9;
    @property({ tooltip: 'Trễ giữa các ngôi sao (giây, gốc 0.35)' }) twinkleInterval = 0.35;
    @property({ tooltip: 'Một vòng xoay của tia sáng (giây, gốc 8)' }) raysSpinDuration = 8;

    private starScales: Vec3[] = [];

    onLoad() { this.starScales = this.sparkles.map(s => s.scale.clone()); }

    private all(): Node[] {
        return [this.node, this.halo, this.glow?.node, this.rays?.node, ...this.sparkles].filter(n => !!n) as Node[];
    }

    private kill() {
        for (const n of this.all()) { Tween.stopAllByTarget(n); const op = n.getComponent(UIOpacity); if (op) Tween.stopAllByTarget(op); }
    }

    /** Hiện ở chân khách: bodyHeight / width = chiều cao / bề ngang thân khách (px local node này). */
    play(bodyHeight: number, width: number) {
        this.kill();
        this.node.active = true;
        const halo = this.halo;
        if (!halo) return;
        const glowUi = this.glow?.node.getComponent(UITransform);
        const glowSize = glowUi ? glowUi.width * Math.abs(this.glow!.node.scale.x) : 100;
        const scale = width * this.glowSizeRatio / Math.max(1, glowSize);
        halo.setPosition(0, bodyHeight * this.centerHeightRatio, 0);
        halo.setScale(scale * 0.6, scale * 0.6, 1);
        tween(halo).to(this.showDuration, { scale: new Vec3(scale, scale, 1) }, { easing: backOut() }).start();
        const fadeIn = (sp: Sprite | null, a: number) => {
            if (!sp) return;
            const op = opacityOf(sp.node);
            op.opacity = 0;
            tween(op).to(this.showDuration, { opacity: a }).start();
        };
        fadeIn(this.glow, 255);
        fadeIn(this.rays, 255);
        if (this.glow) {
            const g = this.glow.node, k = this.pulseScale;
            g.setScale(1, 1, 1);
            tween(g).delay(this.showDuration)
                .then(tween(g).to(this.pulseDuration, { scale: new Vec3(k, k, 1) }, { easing: sineInOut })
                    .to(this.pulseDuration, { scale: new Vec3(1, 1, 1) }, { easing: sineInOut }).union().repeatForever())
                .start();
        }
        if (this.rays) {
            const r = this.rays.node;
            r.angle = 0;
            tween(r).by(this.raysSpinDuration, { angle: -360 }).repeatForever().start();
        }
        const n = this.sparkles.length;
        this.sparkles.forEach((s, i) => {
            const full = this.starScales[i] ?? new Vec3(1, 1, 1);
            s.setScale(0, 0, 1);
            s.angle = 0;
            const half = this.twinkleDuration * 0.5;
            tween(s).delay(this.showDuration * 0.5 + i * this.twinkleInterval)
                .then(tween(s)
                    .call(() => { s.angle = 0; })
                    .to(half, { scale: full.clone(), angle: 22.5 }, { easing: backOut() })
                    .to(half, { scale: new Vec3(0, 0, 1), angle: 45 }, { easing: quadIn })
                    .delay(this.twinkleInterval * n).union().repeatForever())
                .start();
        });
    }

    /** Tắt dần rồi ẩn. */
    hide() {
        if (!this.node.active) return;
        this.kill();
        for (const sp of [this.glow, this.rays]) {
            if (!sp) continue;
            tween(opacityOf(sp.node)).to(this.hideDuration, { opacity: 0 }).start();
        }
        for (const s of this.sparkles) tween(s).to(this.hideDuration, { scale: new Vec3(0, 0, 1) }).start();
        tween(this.node).delay(this.hideDuration).call(() => { this.node.active = false; }).start();
    }
}
