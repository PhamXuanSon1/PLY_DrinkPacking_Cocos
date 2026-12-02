import { Node, Tween, tween, Vec3 } from 'cc';

// Tiện ích tween mô phỏng DOTween (ease mặc định của DOTween = OutQuad, OutBack overshoot 1.70158).

export type Ease = (k: number) => number;

export const linear: Ease = k => k;
export const quadIn: Ease = k => k * k;
export const quadOut: Ease = k => k * (2 - k);
export const cubicIn: Ease = k => k * k * k;
export const cubicOut: Ease = k => { const m = k - 1; return m * m * m + 1; };
export const sineIn: Ease = k => 1 - Math.cos(k * Math.PI / 2);
export const sineOut: Ease = k => Math.sin(k * Math.PI / 2);
export const sineInOut: Ease = k => 0.5 * (1 - Math.cos(Math.PI * k));
export const backOut = (s = 1.70158): Ease => k => { const m = k - 1; return m * m * ((s + 1) * m + s) + 1; };
export const backIn = (s = 1.70158): Ease => k => k * k * ((s + 1) * k - s);
export const smoothStep = (a: number, b: number, t: number) => { t = Math.min(1, Math.max(0, t)); t = t * t * (3 - 2 * t); return a + (b - a) * t; };
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Tween một tỉ lệ 0..1 trong `dur` giây (gắn vào node để Tween.stopAllByTarget(node) dừng được). Gọi .call()/.start() sau. */
export function tw(target: Node, dur: number, cb: (e: number) => void, ease: Ease = linear, delay = 0): Tween<Node> {
    let t = tween(target);
    if (delay > 0) t = t.delay(delay);
    return t.to(Math.max(dur, 1e-4), {}, { onUpdate: (_: unknown, r: number) => cb(ease(r)) });
}

/** DOPunchScale/Position với vibrato·duration < 2: tới offset trong 1/3 thời gian, về trong 2/3 (mỗi đoạn OutQuad). */
export function punchScale(node: Node, offset: Vec3, dur: number, base?: Vec3): Tween<Node> {
    const b = (base ?? node.scale).clone();
    const peak = new Vec3(b.x + offset.x, b.y + offset.y, b.z + offset.z);
    return tween(node)
        .to(dur / 3, { scale: peak }, { easing: quadOut })
        .to(dur * 2 / 3, { scale: b }, { easing: quadOut });
}

export function punchPosition(node: Node, offset: Vec3, dur: number, base?: Vec3): Tween<Node> {
    const b = (base ?? node.position).clone();
    const peak = new Vec3(b.x + offset.x, b.y + offset.y, b.z + offset.z);
    return tween(node)
        .to(dur / 3, { position: peak }, { easing: quadOut })
        .to(dur * 2 / 3, { position: b }, { easing: quadOut });
}

/** DOJump(target, power, 1 lần nhảy, dur) với ease của sequence (OutQuad mặc định). Toạ độ local của node. */
export function jump(node: Node, to: Vec3, power: number, dur: number, ease: Ease = quadOut): Tween<Node> {
    const from = node.position.clone();
    const p = new Vec3();
    return tw(node, dur, u => {
        const hop = u < 0.5 ? quadOut(u * 2) : quadOut(2 - u * 2);
        p.set(lerp(from.x, to.x, u), lerp(from.y, to.y, u) + power * hop, lerp(from.z, to.z, u));
        node.setPosition(p);
    }, ease);
}

export function kill(node: Node | null) {
    if (node && node.isValid) Tween.stopAllByTarget(node);
}

export function randRange(a: number, b: number) { return a + Math.random() * (b - a); }
