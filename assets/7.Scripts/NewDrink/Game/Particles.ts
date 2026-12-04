import { Color, Node, Sprite, SpriteFrame, tween, UIOpacity, Vec3 } from 'cc';
import { lerpColor, makeSprite, newNode, setAlpha, U } from './Kit';
import { randRange } from './Tw';

// Port Particles.ts: hạt dựng bằng sprite + một tween điều khiển (thay ParticleSystem Unity, số liệu fx-audio.md §6).
// Mọi khoảng cách / tốc độ / kích thước trong BurstOpts là unit Unity; `unit` (mặc định U = 100) đổi sang px của parent.
// Ai dùng: FxPresets (giọt bắn, bụi, tim, lấp lánh), ComboEdge. Không pool: mỗi burst tạo node mới rồi tự huỷ.

/** Thông số một chùm hạt (tương ứng các module của ParticleSystem Unity). Cặp [a, b] = chọn ngẫu nhiên trong khoảng. */
export interface BurstOpts {
    /** sprite cho hạt, mỗi hạt chọn ngẫu nhiên một cái (không được rỗng) */
    frames: SpriteFrame[];
    /** số hạt phát ra một lần */
    count: number;
    /** vị trí phát (toạ độ parent, px) */
    at: Vec3;
    /** số px của parent ứng với 1 unit (mặc định U = 100) */
    unit?: number;
    /** 'circle' phát đều 360°; 'cone' hướng lên trong ±angle độ */
    shape?: 'circle' | 'cone';
    /** nửa góc mở của cone (độ, mặc định 30) */
    angle?: number;
    /** bán kính vùng phát (unit, phân bố đều trên hình tròn) */
    radius?: number;
    /** tốc độ ban đầu (unit/giây) */
    speed: [number, number];
    /** thời gian sống (giây) */
    life: [number, number];
    /** kích thước = bề ngang sprite (unit); bề cao theo tỉ lệ ảnh */
    size: [number, number];
    /** gia tốc rơi (unit/giây², dương = kéo xuống) */
    gravity?: number;
    /** Limit Velocity over Lifetime */
    limit?: number;
    /** mức hãm phần tốc độ vượt `limit` (0–1, mặc định 0.1; tính theo nhịp 30 fps như Unity) */
    dampen?: number;
    /** màu mỗi hạt = nội suy ngẫu nhiên giữa 2 màu (alpha màu nhân vào alpha theo đời) */
    colors?: [Color, Color];
    /** alpha theo đời (0..1) */
    alpha?: (t: number) => number;
    /** hệ số kích thước theo đời */
    sizeCurve?: (t: number) => number;
    /** góc xoay ban đầu (độ) */
    rot?: [number, number];
    /** tốc độ tự xoay (độ/giây) */
    spin?: [number, number];
    /** render Stretch: dài theo vận tốc (velocityScale, lengthScale) */
    stretch?: [number, number];
    /** lực ngang thêm (unit/s²) */
    forceX?: number;
}

/** Trạng thái một hạt: vận tốc (unit/giây), đời, kích thước gốc, tốc độ xoay, tuổi, alpha gốc của màu. */
interface P { n: Node; sp: Sprite; vx: number; vy: number; life: number; size: number; spin: number; age: number; a0: number; }

/** Đường alpha theo đời: từ `peak` giảm tuyến tính về `mid` ở giữa đời, rồi về 0 lúc hết đời. */
export function fadeCurve(peak = 0.9, mid = 0.6) {
    return (t: number) => t < 0.5 ? peak + (mid - peak) * (t / 0.5) : mid * (1 - (t - 0.5) / 0.5);
}

/**
 * Phát một chùm hạt: tạo node 'Burst' dưới `parent`, mỗi hạt là một Sprite con.
 * Một tween duy nhất trên root chạy hết đời dài nhất, mỗi frame bước mô phỏng cho mọi hạt, xong thì huỷ root.
 * Trả về node root (có thể huỷ sớm để dừng chùm hạt).
 */
export function burst(parent: Node, o: BurstOpts): Node {
    const root = newNode(parent, 'Burst');
    const u = o.unit ?? U;
    const ps: P[] = [];
    let maxLife = 0;
    for (let i = 0; i < o.count; i++) {
        const frame = o.frames[Math.floor(Math.random() * o.frames.length)];
        const dir = o.shape === 'cone' ? 90 + randRange(-(o.angle ?? 30), o.angle ?? 30) : Math.random() * 360;
        const rad = dir * Math.PI / 180;
        // sqrt(random) để điểm phát phân bố đều trên diện tích hình tròn, không dồn vào tâm
        const r = (o.radius ?? 0) * Math.sqrt(Math.random());
        const spd = randRange(o.speed[0], o.speed[1]);
        const size = randRange(o.size[0], o.size[1]);
        const c = o.colors ? lerpColor(o.colors[0], o.colors[1], Math.random()) : Color.WHITE.clone();
        // sprite size 1 × (tỉ lệ ảnh): scale chính là bề ngang px
        const sp = makeSprite(root, frame, {
            pos: [o.at.x + Math.cos(rad) * r * u, o.at.y + Math.sin(rad) * r * u],
            size: [1, frame.originalSize.height / frame.originalSize.width], color: c,
        });
        sp.node.angle = o.rot ? randRange(o.rot[0], o.rot[1]) : 0;
        const life = randRange(o.life[0], o.life[1]);
        maxLife = Math.max(maxLife, life);
        ps.push({ n: sp.node, sp, vx: Math.cos(rad) * spd, vy: Math.sin(rad) * spd, life, size, spin: o.spin ? randRange(o.spin[0], o.spin[1]) : 0, age: 0, a0: c.a / 255 });
        apply(ps[ps.length - 1], 0, o, u);
    }
    let last = 0;
    tween(root).to(maxLife, {}, {
        // tween chỉ dùng làm đồng hồ: đổi tỉ lệ r sang giây rồi lấy dt giữa hai lần cập nhật
        onUpdate: (_: unknown, r: number) => {
            const t = r * maxLife, dt = Math.max(0, t - last);
            last = t;
            for (const p of ps) step(p, dt, o, u);
        },
    }).call(() => root.destroy()).start();
    return root;
}

/** Bước mô phỏng một hạt thêm `dt` giây: hãm tốc, trọng lực, lực ngang, di chuyển, xoay, rồi cập nhật scale / alpha. Hết đời thì ẩn. */
function step(p: P, dt: number, o: BurstOpts, u: number) {
    p.age += dt;
    if (p.age >= p.life) { p.n.active = false; return; }
    if (o.limit !== undefined) {
        const s = Math.hypot(p.vx, p.vy);
        if (s > o.limit) {
            // Limit Velocity của Unity: phần vượt limit bị nhân (1 - dampen) mỗi 1/30 s
            const ns = o.limit + (s - o.limit) * Math.pow(1 - (o.dampen ?? 0.1), dt * 30);
            p.vx *= ns / s; p.vy *= ns / s;
        }
    }
    p.vy -= (o.gravity ?? 0) * dt;
    p.vx += (o.forceX ?? 0) * dt;
    const pos = p.n.position;
    p.n.setPosition(pos.x + p.vx * dt * u, pos.y + p.vy * dt * u, 0);
    p.n.angle += p.spin * dt;
    apply(p, p.age / p.life, o, u);
}

/** Áp scale / góc / alpha của hạt theo tỉ lệ đời `t` (0..1). */
function apply(p: P, t: number, o: BurstOpts, u: number) {
    const s = p.size * (o.sizeCurve ? o.sizeCurve(t) : 1) * u;
    if (o.stretch) {
        const v = Math.hypot(p.vx, p.vy);
        // Stretched Billboard: dài = size × lengthScale + vận tốc × velocityScale, quay theo hướng bay (ghi đè rot / spin)
        p.n.setScale(s, s * o.stretch[1] + v * o.stretch[0] * u, 1);
        p.n.angle = Math.atan2(p.vy, p.vx) * 180 / Math.PI - 90;
    } else p.n.setScale(s, s, 1);
    if (o.alpha) setAlpha(p.sp, o.alpha(t) * p.a0);
}

/** Làm mờ cả cây node bằng UIOpacity (alpha Cocos lan xuống con). to: alpha đích 0–1; dur: giây; done: gọi khi xong. Thêm UIOpacity nếu chưa có. */
export function fadeTree(node: Node, to: number, dur: number, done?: () => void) {
    const op = node.getComponent(UIOpacity) ?? node.addComponent(UIOpacity);
    tween(op).to(dur, { opacity: Math.round(255 * to) }).call(() => done && done()).start();
}
