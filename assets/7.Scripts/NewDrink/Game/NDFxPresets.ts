import { Color, director, Node, SpriteFrame, TweenSystem, Vec3 } from 'cc';
import { burst, fadeCurve } from './NDParticles';
import { lerpColor, makeSprite, setAlpha } from './NDKit';
import { backIn, backOut, lerp, quadOut, randRange, tw } from './NDTw';

// Port FxPresets.ts: các hệ hạt / hit-stop của DemoFx (số liệu fx-audio.md §3, §6). NDFx gọi.
// `at` là toạ độ local của `parent` (px Board); số liệu hạt giữ theo unit Unity, burst tự nhân U.

/** P_ToppingSplash: giọt bắn lên ở miệng ly theo màu topping + sương trắng. */
export function splashFx(parent: Node, at: Vec3, tint: Color, droplet: SpriteFrame | null, dot: SpriteFrame | null) {
    const white = lerpColor(tint, Color.WHITE, 0.3);
    if (droplet) burst(parent, {
        frames: [droplet], count: Math.floor(randRange(10, 15)), at, shape: 'cone', angle: 38, radius: 0.18,
        speed: [2.4, 4.2], life: [0.35, 0.55], size: [0.09, 0.15], gravity: 9.81 * 1.1, colors: [tint, white],
        sizeCurve: t => t < 0.7 ? lerp(1, 0.85, t / 0.7) : lerp(0.85, 0.2, (t - 0.7) / 0.3),
        alpha: t => t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3, stretch: [0.035, 1.2],
    });
    if (dot) burst(parent, {
        frames: [dot], count: Math.floor(randRange(8, 13)), at, shape: 'cone', angle: 70, radius: 0.22,
        speed: [1.2, 2.4], life: [0.25, 0.45], size: [0.03, 0.06], gravity: 9.81 * 0.6,
        colors: [new Color(178, 230, 255, 242), Color.WHITE], sizeCurve: t => 1 - t, alpha: t => t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3,
    });
}

/** P_ToppingLaunch: bụi trắng khi lấy một phần ô. radius theo unit. */
export function puffFx(parent: Node, at: Vec3, radius: number, dot: SpriteFrame | null) {
    if (!dot) return;
    burst(parent, {
        frames: [dot], count: 10, at, radius, speed: [1.2, 2], limit: 0.2, dampen: 0.15,
        life: [0.25, 0.35], size: [0.08, 0.14], sizeCurve: t => 1 - t, alpha: fadeCurve(0.9, 0.6),
    });
}

/** DoneHearts: 8 tim cùng một sprite bay lên (cone 32°, hãm tốc). */
export function heartsFx(parent: Node, at: Vec3, frame: SpriteFrame) {
    burst(parent, {
        frames: [frame], count: 8, at, shape: 'cone', angle: 32, radius: 0.28, speed: [1.1, 2.1], limit: 0.6, dampen: 0.05,
        life: [0.8, 1.15], size: [0.2, 0.34], rot: [-20, 20], sizeCurve: t => t < 0.2 ? 0.6 + 2 * t : 1 - 0.3 * (t - 0.2),
        alpha: t => t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3,
    });
}

/** Twinkle của P_DrinkTrail: một hạt lấp lánh. */
export function twinkleFx(parent: Node, at: Vec3, sparkle: SpriteFrame) {
    burst(parent, {
        frames: [sparkle], count: 1, at, radius: 0.12, speed: [0, 0], life: [0.3, 0.45], size: [0.14, 0.2],
        colors: [new Color(255, 230, 102, 255), Color.WHITE], rot: [0, 360], spin: [-172, 172],
        sizeCurve: t => 1 - t, alpha: fadeCurve(0.9, 0.6),
    });
}

/**
 * UIBurstEffect (canvas 1080×1920): 10 sao / lấp lánh văng ra rồi rơi nhẹ.
 * px = số px của parent ứng với 1 px canvas gốc (Board: 1000 / 1920).
 */
export function starBurst(parent: Node, at: Vec3, frames: SpriteFrame[], px: number) {
    if (frames.length === 0) return;
    for (let i = 0; i < 10; i++) {
        const ang = (36 * i + randRange(-36, 36) * 0.4) * Math.PI / 180;
        const dist = randRange(150, 240) * px, size = randRange(30, 58) * px, dur = randRange(0.5, 0.8);
        const frame = frames[Math.floor(Math.random() * frames.length)];
        const sp = makeSprite(parent, frame, { pos: [at.x, at.y], size: [1, frame.originalSize.height / frame.originalSize.width] });
        const n = sp.node;
        n.angle = randRange(0, 360);
        n.setScale(0, 0, 1);
        const rot0 = n.angle, rot1 = rot0 + randRange(-360, 360);
        const to = new Vec3(at.x + Math.cos(ang) * dist, at.y + Math.sin(ang) * dist, 0);
        tw(n, dur, t => {
            const e = 1 - Math.pow(1 - t, 3);
            n.setPosition(lerp(at.x, to.x, e), lerp(at.y, to.y, e) - 120 * px * t * t, 0);
            n.angle = lerp(rot0, rot1, quadOut(t));
            let s = t < 0.3 ? backOut()(t / 0.3) : 1;
            if (t > 0.6) { const k = (t - 0.6) / 0.4; s = 1 - backIn()(k); setAlpha(sp, 1 - k); }
            n.setScale(size * Math.max(0, s), size * Math.max(0, s), 1);
        }).call(() => n.destroy()).start();
    }
}

/**
 * HitStop (Time.timeScale 0.05 trong 0.06 s thực của gốc): dừng tween của các node dưới `root` (Board)
 * và chậm scheduler (timer gameplay); tween ngoài root (UI base) vẫn chạy. Đếm thời gian thực bằng update(dt).
 */
export class HitStop {
    private paused: unknown[] | null = null;
    private left = 0;

    get active() { return !!this.paused; }

    start(root: Node, timeScale: number, duration: number) {
        if (this.paused) return;
        const am = TweenSystem.instance.ActionManager;
        const all = am.pauseAllRunningActions();
        const inGame = (t: unknown) => {
            const n = t instanceof Node ? t : (t && (t as { node?: unknown }).node instanceof Node ? (t as { node: Node }).node : null);
            return !!n && n.isValid && (n === root || n.isChildOf(root));
        };
        am.resumeTargets(all.filter(t => !inGame(t)));
        this.paused = all.filter(inGame);
        director.getScheduler().setTimeScale(timeScale);
        this.left = duration;
    }

    update(dt: number) {
        if (!this.paused) return;
        this.left -= dt;
        if (this.left <= 0) this.end();
    }

    end() {
        if (!this.paused) return;
        TweenSystem.instance.ActionManager.resumeTargets(this.paused);
        this.paused = null;
        director.getScheduler().setTimeScale(1);
    }
}
