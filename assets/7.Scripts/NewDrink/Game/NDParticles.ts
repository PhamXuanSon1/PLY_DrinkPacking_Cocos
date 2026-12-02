import { Color, Node, Sprite, SpriteFrame, tween, UIOpacity, Vec3 } from 'cc';
import { lerpColor, makeSprite, newNode, setAlpha, U } from './NDKit';
import { randRange } from './NDTw';

// Port Particles.ts: hạt dựng bằng sprite + một tween điều khiển (thay ParticleSystem Unity, số liệu fx-audio.md §6).
// Mọi khoảng cách / tốc độ / kích thước trong BurstOpts là unit Unity; `unit` (mặc định U = 100) đổi sang px của parent.

export interface BurstOpts {
    frames: SpriteFrame[];
    count: number;
    /** vị trí phát (toạ độ parent, px) */
    at: Vec3;
    unit?: number;
    /** 'circle' phát đều 360°; 'cone' hướng lên trong ±angle độ */
    shape?: 'circle' | 'cone';
    angle?: number;
    radius?: number;
    speed: [number, number];
    life: [number, number];
    size: [number, number];
    gravity?: number;
    /** Limit Velocity over Lifetime */
    limit?: number;
    dampen?: number;
    colors?: [Color, Color];
    /** alpha theo đời (0..1) */
    alpha?: (t: number) => number;
    /** hệ số kích thước theo đời */
    sizeCurve?: (t: number) => number;
    rot?: [number, number];
    spin?: [number, number];
    /** render Stretch: dài theo vận tốc (velocityScale, lengthScale) */
    stretch?: [number, number];
    /** lực ngang thêm (unit/s²) */
    forceX?: number;
}

interface P { n: Node; sp: Sprite; vx: number; vy: number; life: number; size: number; spin: number; age: number; a0: number; }

export function fadeCurve(peak = 0.9, mid = 0.6) {
    return (t: number) => t < 0.5 ? peak + (mid - peak) * (t / 0.5) : mid * (1 - (t - 0.5) / 0.5);
}

export function burst(parent: Node, o: BurstOpts): Node {
    const root = newNode(parent, 'Burst');
    const u = o.unit ?? U;
    const ps: P[] = [];
    let maxLife = 0;
    for (let i = 0; i < o.count; i++) {
        const frame = o.frames[Math.floor(Math.random() * o.frames.length)];
        const dir = o.shape === 'cone' ? 90 + randRange(-(o.angle ?? 30), o.angle ?? 30) : Math.random() * 360;
        const rad = dir * Math.PI / 180;
        const r = (o.radius ?? 0) * Math.sqrt(Math.random());
        const spd = randRange(o.speed[0], o.speed[1]);
        const size = randRange(o.size[0], o.size[1]);
        const c = o.colors ? lerpColor(o.colors[0], o.colors[1], Math.random()) : Color.WHITE.clone();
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
        onUpdate: (_: unknown, r: number) => {
            const t = r * maxLife, dt = Math.max(0, t - last);
            last = t;
            for (const p of ps) step(p, dt, o, u);
        },
    }).call(() => root.destroy()).start();
    return root;
}

function step(p: P, dt: number, o: BurstOpts, u: number) {
    p.age += dt;
    if (p.age >= p.life) { p.n.active = false; return; }
    if (o.limit !== undefined) {
        const s = Math.hypot(p.vx, p.vy);
        if (s > o.limit) {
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

function apply(p: P, t: number, o: BurstOpts, u: number) {
    const s = p.size * (o.sizeCurve ? o.sizeCurve(t) : 1) * u;
    if (o.stretch) {
        const v = Math.hypot(p.vx, p.vy);
        p.n.setScale(s, s * o.stretch[1] + v * o.stretch[0] * u, 1);
        p.n.angle = Math.atan2(p.vy, p.vx) * 180 / Math.PI - 90;
    } else p.n.setScale(s, s, 1);
    if (o.alpha) setAlpha(p.sp, o.alpha(t) * p.a0);
}

/** Làm mờ cả cây node bằng UIOpacity (alpha Cocos lan xuống con). */
export function fadeTree(node: Node, to: number, dur: number, done?: () => void) {
    const op = node.getComponent(UIOpacity) ?? node.addComponent(UIOpacity);
    tween(op).to(dur, { opacity: Math.round(255 * to) }).call(() => done && done()).start();
}
