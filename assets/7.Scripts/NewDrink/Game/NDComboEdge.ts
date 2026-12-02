import { _decorator, Color, Component, Rect, SpriteFrame, Vec3 } from 'cc';
import { lerpColor, makeSprite, setAlpha, sfx, FxType, U } from './NDKit';
import { burst } from './NDParticles';
import { lerp, tw } from './NDTw';
import { FxBounds } from './NDDoneWords';
const { ccclass, property } = _decorator;

/**
 * Port ComboEdgeFx (DemoComboFX): viền sáng 2 mép màn màu topping cuối + chấm sáng; tier 2 thêm cánh hoa,
 * tier ≥ 3 thêm sao + chấm xanh. Node nằm dưới Board (px); mép màn lấy từ `bounds` (NDFx gán).
 */
@ccclass('NDComboEdge')
export class NDComboEdge extends Component {
    @property(SpriteFrame) edgeGlow: SpriteFrame | null = null;
    @property(SpriteFrame) dot: SpriteFrame | null = null;
    @property(SpriteFrame) petalSheet: SpriteFrame | null = null;
    @property(SpriteFrame) star: SpriteFrame | null = null;
    @property minBrightness = 0.85;
    @property glowLife = 1.5;
    /** unit Unity của 1 px canvas gốc 1080×1920 (10 unit cao / 1920 px) */
    @property({ tooltip: 'unit Unity / px canvas gốc' }) pxBase = 10 / 1920;

    bounds: (() => FxBounds) | null = null;

    private petals: SpriteFrame[] = [];

    onLoad() {
        // Sheet 4×4 cánh hoa: cắt từng ô.
        const sf = this.petalSheet;
        if (!sf) return;
        const w = sf.rect.width / 4, h = sf.rect.height / 4;
        for (let i = 0; i < 16; i++) {
            const f = new SpriteFrame();
            f.texture = sf.texture;
            f.rect = new Rect(sf.rect.x + (i % 4) * w, sf.rect.y + Math.floor(i / 4) * h, w, h);
            this.petals.push(f);
        }
    }

    private bright(c: Color): Color {
        const r = c.r / 255, g = c.g / 255, b = c.b / 255;
        const v = Math.max(r, g, b);
        if (v >= this.minBrightness || v <= 0) return c.clone();
        const k = this.minBrightness / v;
        return new Color(Math.min(255, c.r * k), Math.min(255, c.g * k), Math.min(255, c.b * k), 255);
    }

    play(combo: number, color: Color) {
        sfx(FxType.GemLanding);
        const c = this.bright(color);
        const b = this.bounds ? this.bounds() : { minX: -281, maxX: 281, minY: -500, maxY: 500 };
        const cy = (b.minY + b.maxY) / 2, halfH = (b.maxY - b.minY) / 2;
        const pu = this.pxBase;          // unit / px canvas (số liệu hạt, burst nhân U)
        const pp = this.pxBase * U;      // px Board / px canvas (vị trí)
        for (const side of [-1, 1]) {
            const x = side < 0 ? b.minX : b.maxX;
            this.glowStrip(x - side * 48 * pp, 100 * pp, cy, halfH, c, side);
            this.glowStrip(x - side * 50 * pp, 250 * pp, cy, halfH, c, side);
            if (this.dot) {
                for (let i = 0; i < 40; i++) {
                    burst(this.node, {
                        frames: [this.dot], count: 1, at: new Vec3(x - side * Math.random() * 20 * pp, cy + lerp(-halfH, halfH, Math.random()), 0),
                        speed: [0.05, 0.19], life: [0.8, 1.5], size: [5 * pu * 3, 25 * pu * 3], colors: [c, c],
                        alpha: t => t < 0.19 ? t / 0.19 : t < 0.56 ? 1 : 1 - (t - 0.56) / 0.44,
                        sizeCurve: t => Math.abs(Math.sin(t * Math.PI * 3)), forceX: -side * 0.4,
                    });
                }
            }
            if (this.petals.length > 0) {
                burst(this.node, {
                    frames: this.petals, count: 20, at: new Vec3(x, cy + 200 * pp, 0), speed: [1.2, 2.35], limit: 0.47, dampen: 0.07,
                    gravity: 0.3, life: [0.9, 1.2], size: [80 * pu, 120 * pu], rot: [-360, 360], spin: [-180, 180],
                    colors: [new Color(255, 230, 244, 255), new Color(255, 230, 244, 255)], alpha: t => t < 0.84 ? 1 : 1 - (t - 0.84) / 0.16,
                });
            }
            if (combo >= 3 && this.star) {
                burst(this.node, {
                    frames: [this.star], count: 6, at: new Vec3(x, cy, 0), speed: [1.4, 2.35], gravity: 0.9, forceX: -side * 1,
                    life: [1, 1.5], size: [100 * pu, 150 * pu], colors: [new Color(255, 234, 134, 255), Color.WHITE],
                    alpha: t => (0.6 + 0.4 * Math.abs(Math.sin(t * 12))) * (1 - t), rot: [0, 360],
                });
                if (this.dot) burst(this.node, {
                    frames: [this.dot], count: 10, at: new Vec3(x, cy, 0), speed: [1.2, 1.9], life: [0.3, 0.7], size: [20 * pu, 50 * pu],
                    colors: [new Color(144, 219, 51, 255), new Color(119, 255, 117, 255)], sizeCurve: t => 1 - t, alpha: t => 1 - t,
                });
            }
        }
    }

    /** Dải sáng dọc mép: alpha 0.12 -> 0.78 (23%) -> 0 trong 1.5 s. */
    private glowStrip(x: number, w: number, cy: number, halfH: number, c: Color, side: number) {
        if (!this.edgeGlow) return;
        const sp = makeSprite(this.node, this.edgeGlow, { size: [w, halfH * 2.4], color: lerpColor(c, c, 0) });
        sp.node.setPosition(x, cy, 0);
        sp.node.setScale(-side, 1, 1); // texture: đặc ở cạnh trái, mờ dần sang phải -> cạnh đặc nằm ở mép màn
        setAlpha(sp, 0.12);
        tw(sp.node, this.glowLife, t => setAlpha(sp, t < 0.23 ? lerp(0.12, 0.78, t / 0.23) : lerp(0.78, 0, (t - 0.23) / 0.77)))
            .call(() => sp.node.destroy()).start();
    }
}
