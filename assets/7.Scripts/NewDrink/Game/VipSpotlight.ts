import { _decorator, Color, Component, Node, Sprite, SpriteFrame, Tween, tween, UIOpacity, UITransform, Vec3 } from 'cc';
import { backOut, quadIn, sineInOut } from './Tw';
import { opacityOf } from './Kit';
const { ccclass, property } = _decorator;

/**
 * Hào quang sau lưng khách VIP (port SpotlightFX của P_Spotlight): quầng sáng (Glow) đập nhẹ, tia sáng (Rays) xoay chậm,
 * vài ngôi sao (Sparkle) lấp lánh lần lượt, và 2 dòng hạt bay lên (GoldStars + GoldDust của bản gốc, tự phát bằng sprite
 * thay cho ParticleSystem: sinh trong hình chữ nhật thân khách, bay lên, phình 0→1 ở 25% đời rồi thu về 0).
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
    @property({ tooltip: 'Bề ngang quầng sáng = bề ngang khách × hệ số này (gốc 1.35); tia sáng lan thêm ~15%' }) glowSizeRatio = 1.3;
    @property({ tooltip: 'Thời gian hiện (giây)' }) showDuration = 0.3;
    @property({ tooltip: 'Thời gian tắt (giây)' }) hideDuration = 0.25;
    @property({ tooltip: 'Biên độ đập của quầng sáng (scale, gốc 1.06)' }) pulseScale = 1.06;
    @property({ tooltip: 'Một nhịp đập (giây, gốc 1.2)' }) pulseDuration = 1.2;
    @property({ tooltip: 'Một lần lấp lánh của ngôi sao (giây, gốc 0.9)' }) twinkleDuration = 0.9;
    @property({ tooltip: 'Trễ giữa các ngôi sao (giây, gốc 0.35)' }) twinkleInterval = 0.35;
    @property({ tooltip: 'Một vòng xoay của tia sáng (giây, gốc 8)' }) raysSpinDuration = 8;

    @property({ type: SpriteFrame, group: { name: 'Hạt bay', id: 'p' }, tooltip: 'Hình sao vàng to (GoldStars, gốc star_yellow)' }) starFrame: SpriteFrame | null = null;
    @property({ type: SpriteFrame, group: { name: 'Hạt bay', id: 'p' }, tooltip: 'Hình sao 4 cánh nhỏ (GoldDust, gốc sparkle)' }) dustFrame: SpriteFrame | null = null;
    @property({ group: { name: 'Hạt bay', id: 'p' }, tooltip: 'Số sao to mỗi giây (gốc 4)' }) starRate = 4;
    @property({ group: { name: 'Hạt bay', id: 'p' }, tooltip: 'Số sao nhỏ mỗi giây (gốc 12)' }) dustRate = 12;
    @property({ group: { name: 'Hạt bay', id: 'p' }, tooltip: 'Cỡ sao to nhỏ nhất / lớn nhất = bề ngang khách × hệ số' }) starSize = new Vec3(0.13, 0.22, 0);
    @property({ group: { name: 'Hạt bay', id: 'p' }, tooltip: 'Cỡ sao nhỏ nhỏ nhất / lớn nhất = bề ngang khách × hệ số' }) dustSize = new Vec3(0.09, 0.18, 0);
    @property({ group: { name: 'Hạt bay', id: 'p' }, tooltip: 'Đời hạt nhỏ nhất / lớn nhất (giây, gốc 1.1–1.7)' }) life = new Vec3(1.1, 1.7, 0);
    @property({ group: { name: 'Hạt bay', id: 'p' }, tooltip: 'Tốc độ bay lên nhỏ nhất / lớn nhất = bề ngang khách × hệ số mỗi giây (gốc 0.5–1 unit/s)' }) riseSpeed = new Vec3(0.25, 0.5, 0);
    @property({ group: { name: 'Hạt bay', id: 'p' }, tooltip: 'Vùng sinh hạt: rộng = bề ngang khách × hệ số (gốc 0.8)' }) areaWidthRatio = 0.7;
    @property({ group: { name: 'Hạt bay', id: 'p' }, tooltip: 'Vùng sinh hạt: cao = chiều cao thân × hệ số (gốc 0.9)' }) areaHeightRatio = 0.9;
    @property({ group: { name: 'Hạt bay', id: 'p' }, tooltip: 'Tâm vùng sinh hạt ở độ cao bấy nhiêu phần chiều cao thân (gốc 0.5 = giữa thân; cao hơn để sao quanh đầu, không bị khách che)' }) areaCenterRatio = 0.85;
    @property({ group: { name: 'Hạt bay', id: 'p' }, tooltip: 'Màu hạt ngẫu nhiên giữa 2 màu này (gốc vàng cam → vàng nhạt)' }) colorA = new Color(255, 217, 77, 255);
    @property({ group: { name: 'Hạt bay', id: 'p' } }) colorB = new Color(255, 255, 204, 255);
    @property({ group: { name: 'Hạt bay', id: 'p' }, tooltip: 'Tối đa bấy nhiêu hạt mỗi loại cùng lúc (gốc 40)' }) maxParticles = 40;

    private starScales: Vec3[] = [];
    // ---- hạt bay (pool sprite) ----
    private pLayer: Node | null = null;
    private parts: { node: Node; sp: Sprite; t: number; life: number; size: number; vy: number }[] = [];
    private free: { node: Node; sp: Sprite }[] = [];
    private emitting = false;
    private acc = [0, 0];
    private area = { cx: 0, cy: 0, w: 100, h: 100, width: 100 };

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
        this.clearParticles();
        this.area = { cx: 0, cy: bodyHeight * this.areaCenterRatio, w: width * this.areaWidthRatio, h: bodyHeight * this.areaHeightRatio, width };
        this.emitting = true;
        this.acc = [0, 0];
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
        this.emitting = false;
        for (const sp of [this.glow, this.rays]) {
            if (!sp) continue;
            tween(opacityOf(sp.node)).to(this.hideDuration, { opacity: 0 }).start();
        }
        for (const s of this.sparkles) tween(s).to(this.hideDuration, { scale: new Vec3(0, 0, 1) }).start();
        tween(this.node).delay(this.hideDuration).call(() => { this.node.active = false; this.clearParticles(); }).start();
    }

    // ---------------------------------------------------------------- hạt bay

    update(dt: number) {
        if (this.emitting) {
            const rates = [this.starRate, this.dustRate];
            for (let k = 0; k < 2; k++) {
                this.acc[k] += dt * rates[k];
                while (this.acc[k] >= 1) { this.acc[k] -= 1; this.spawn(k); }
            }
        }
        for (let i = this.parts.length - 1; i >= 0; i--) {
            const p = this.parts[i];
            p.t += dt;
            const u = p.t / p.life;
            if (u >= 1) {
                p.node.active = false;
                this.free.push(p);
                this.parts.splice(i, 1);
                continue;
            }
            // SizeOverLifetime gốc: 0 -> 1 tại 25% đời -> 0
            const k = u < 0.25 ? u / 0.25 : 1 - (u - 0.25) / 0.75;
            p.node.setScale(k, k, 1);
            const pos = p.node.position;
            p.node.setPosition(pos.x, pos.y + p.vy * dt, 0);
        }
    }

    private spawn(kind: number) {
        const frame = kind === 0 ? this.starFrame : this.dustFrame;
        if (!frame) return;
        let count = 0;
        for (const p of this.parts) if ((p.sp.spriteFrame === frame)) count++;
        if (count >= this.maxParticles) return;
        if (!this.pLayer || !this.pLayer.isValid) {
            this.pLayer = new Node('Particles');
            this.pLayer.layer = this.node.layer;
            this.pLayer.addComponent(UITransform);
            this.node.addChild(this.pLayer);
        }
        const r = (a: number, b: number) => a + Math.random() * (b - a);
        const a = this.area;
        const range = kind === 0 ? this.starSize : this.dustSize;
        const size = a.width * r(range.x, range.y);
        let slot = this.free.pop();
        if (!slot) {
            const node = new Node('P');
            node.layer = this.node.layer;
            node.addComponent(UITransform);
            const sp = node.addComponent(Sprite);
            sp.sizeMode = Sprite.SizeMode.CUSTOM;
            slot = { node, sp };
        }
        const { node, sp } = slot;
        node.parent = this.pLayer;
        sp.spriteFrame = frame;
        node.getComponent(UITransform)!.setContentSize(size, size);
        const t = Math.random();
        const c = this.colorA, d = this.colorB;
        sp.color = new Color(c.r + (d.r - c.r) * t, c.g + (d.g - c.g) * t, c.b + (d.b - c.b) * t, c.a + (d.a - c.a) * t);
        node.angle = Math.random() * 360;
        node.setPosition(a.cx + r(-0.5, 0.5) * a.w, a.cy + r(-0.5, 0.5) * a.h, 0);
        node.setScale(0, 0, 1);
        node.active = true;
        this.parts.push({ node, sp, t: 0, life: r(this.life.x, this.life.y), size, vy: a.width * r(this.riseSpeed.x, this.riseSpeed.y) });
    }

    private clearParticles() {
        for (const p of this.parts) { p.node.active = false; this.free.push(p); }
        this.parts.length = 0;
    }
}
