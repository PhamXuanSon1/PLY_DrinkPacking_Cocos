import { _decorator, Color, Component, Rect, SpriteFrame, Vec3 } from 'cc';
import { lerpColor, makeSprite, setAlpha, sfx, FxType, U } from './Kit';
import { burst } from './Particles';
import { lerp, tw } from './Tw';
import { FxBounds } from './DoneWords';
const { ccclass, property } = _decorator;

/**
 * Port ComboEdgeFx (DemoComboFX): viền sáng 2 mép màn màu topping cuối + chấm sáng; tier 2 thêm cánh hoa,
 * tier ≥ 3 thêm sao + chấm xanh. Node nằm dưới Board (px); mép màn lấy từ `bounds` (Fx gán).
 * Fx gọi play(combo, màu topping cuối của ly) sau comboFxDelay khi DoneWords báo có combo (combo luôn ≥ comboFxMin = 2,
 * nên thực tế cánh hoa luôn có, sao + chấm xanh từ combo 3).
 * Số liệu hạt port từ Unity: kích thước theo px canvas gốc × pxBase (unit), vị trí × pxBase × U (px Board).
 */
@ccclass('ComboEdge')
export class ComboEdge extends Component {
    @property({ type: SpriteFrame, tooltip: 'Ảnh dải sáng dọc mép màn (đặc cạnh trái, mờ dần sang phải)' }) edgeGlow: SpriteFrame | null = null;
    @property({ type: SpriteFrame, tooltip: 'Ảnh chấm sáng nhỏ (hạt dọc mép + chấm xanh khi combo ≥ 3); trống = bỏ các hạt này' }) dot: SpriteFrame | null = null;
    @property({ type: SpriteFrame, tooltip: 'Sheet cánh hoa 4×4 ô, tự cắt thành 16 hình khi chạy; trống = không có cánh hoa' }) petalSheet: SpriteFrame | null = null;
    @property({ type: SpriteFrame, tooltip: 'Ảnh ngôi sao bắn ra khi combo ≥ 3; trống = không có sao' }) star: SpriteFrame | null = null;
    @property({ tooltip: 'Độ sáng tối thiểu 0–1 của màu viền; màu topping tối hơn sẽ được nâng sáng lên mức này' }) minBrightness = 0.85;
    @property({ tooltip: 'Thời gian sống của dải sáng mép màn (giây)' }) glowLife = 1.5;
    /** unit Unity của 1 px canvas gốc 1080×1920 (10 unit cao / 1920 px) */
    @property({ tooltip: 'Unit Unity / px canvas gốc (10 / 1920); đổi sẽ làm to / nhỏ mọi hạt và lệch vị trí dải sáng' }) pxBase = 10 / 1920;

    /** Fx gán: khung màn hình (local node này, px Board); null thì dùng khung mặc định 562 × 1000. */
    bounds: (() => FxBounds) | null = null;

    /** 16 hình cánh hoa cắt từ petalSheet */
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

    /** Nâng màu lên đủ sáng: kênh lớn nhất < minBrightness thì nhân cả 3 kênh cho kênh lớn nhất = minBrightness (giữ sắc). */
    private bright(c: Color): Color {
        const r = c.r / 255, g = c.g / 255, b = c.b / 255;
        const v = Math.max(r, g, b);
        if (v >= this.minBrightness || v <= 0) return c.clone();
        const k = this.minBrightness / v;
        return new Color(Math.min(255, c.r * k), Math.min(255, c.g * k), Math.min(255, c.b * k), 255);
    }

    /**
     * Bắn hiệu ứng combo ở cả 2 mép màn: 2 dải sáng + 40 chấm sáng dọc mép, cánh hoa, và (combo ≥ 3) sao + chấm xanh.
     * combo = độ dài chuỗi (DoneWords), color = màu topping cuối của ly vừa xong.
     */
    play(combo: number, color: Color) {
        sfx(FxType.GemLanding);
        const c = this.bright(color);
        const b = this.bounds ? this.bounds() : { minX: -281, maxX: 281, minY: -500, maxY: 500 };
        const cy = (b.minY + b.maxY) / 2, halfH = (b.maxY - b.minY) / 2;
        const pu = this.pxBase;          // unit / px canvas (số liệu hạt, burst nhân U)
        const pp = this.pxBase * U;      // px Board / px canvas (vị trí)
        // side = -1 mép trái, 1 mép phải; độ lệch / lực đẩy (forceX) nhân -side để hướng vào giữa màn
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

    /** Dải sáng dọc mép: alpha 0.12 -> 0.78 (23%) -> 0 trong glowLife (mặc định 1.5 s), xong thì xoá node. x, w theo px Board. */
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
