import { Color, director, Node, SpriteFrame, TweenSystem, Vec3 } from 'cc';
import { burst, fadeCurve } from './Particles';
import { lerpColor, makeSprite, setAlpha } from './Kit';
import { backIn, backOut, lerp, quadOut, randRange, tw } from './Tw';

// Port FxPresets.ts: các hệ hạt / hit-stop của DemoFx (số liệu fx-audio.md §3, §6). Fx gọi.
// `at` là toạ độ local của `parent` (px Board); số liệu hạt giữ theo unit Unity, burst tự nhân U.
// Trong BurstOpts: speed unit/giây, life giây, size unit (cạnh ngang sprite), angle / rot độ, spin độ/giây,
// gravity unit/giây² (9.81 × hệ số Gravity Modifier của Unity), colors = khoảng màu chọn ngẫu nhiên mỗi hạt.
// Mỗi hàm tạo một node Burst tạm dưới `parent`, tự huỷ khi hạt cuối cùng hết đời.

/** P_ToppingSplash: giọt bắn lên ở miệng ly theo màu topping + sương trắng. */
export function splashFx(parent: Node, at: Vec3, tint: Color, droplet: SpriteFrame | null, dot: SpriteFrame | null) {
    const white = lerpColor(tint, Color.WHITE, 0.3);
    if (droplet) burst(parent, {
        // 10–14 giọt, cone ±38° hướng lên, rơi nhanh (gravity × 1.1), vẽ kéo dài theo vận tốc (stretch)
        frames: [droplet], count: Math.floor(randRange(10, 15)), at, shape: 'cone', angle: 38, radius: 0.18,
        speed: [2.4, 4.2], life: [0.35, 0.55], size: [0.09, 0.15], gravity: 9.81 * 1.1, colors: [tint, white],
        sizeCurve: t => t < 0.7 ? lerp(1, 0.85, t / 0.7) : lerp(0.85, 0.2, (t - 0.7) / 0.3),
        alpha: t => t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3, stretch: [0.035, 1.2],
    });
    if (dot) burst(parent, {
        // sương: 8–12 chấm nhỏ xanh nhạt / trắng, cone rộng hơn, rơi chậm hơn
        frames: [dot], count: Math.floor(randRange(8, 13)), at, shape: 'cone', angle: 70, radius: 0.22,
        speed: [1.2, 2.4], life: [0.25, 0.45], size: [0.03, 0.06], gravity: 9.81 * 0.6,
        colors: [new Color(178, 230, 255, 242), Color.WHITE], sizeCurve: t => 1 - t, alpha: t => t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3,
    });
}

/** P_ToppingLaunch: bụi trắng khi lấy một phần ô. radius theo unit. Tốc độ bị hãm dần về 0.2 unit/s (limit + dampen). */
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

/** Twinkle của P_DrinkTrail: một hạt lấp lánh đứng yên tại chỗ, xoay và nhỏ dần (Fx gọi theo quãng bay của ly giao). */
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
 * Mỗi hạt: góc chia đều 36° (lệch ngẫu nhiên ±14.4°), bay 150–240 px canvas (ease cubic out) trong 0.5–0.8 s,
 * phóng to OutBack trong 30% đầu, từ 60% thu nhỏ (BackIn) + mờ dần. Dùng tween riêng, không qua burst().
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
            // trừ 120 px canvas × t² để hạt rơi nhẹ xuống cuối đường bay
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
 * Fx sở hữu một HitStop: gọi start() khi ly hoàn thành, update(dt) mỗi frame, end() khi Fx bị tắt.
 * Lưu ý: tween tạo mới trong lúc đang khựng không bị dừng (chỉ dừng các tween đang chạy lúc start).
 */
export class HitStop {
    private paused: unknown[] | null = null;
    private left = 0;

    /** Đang trong lúc khựng hay không. */
    get active() { return !!this.paused; }

    /** Bắt đầu khựng: dừng tween của node thuộc `root`, đặt tốc độ scheduler = timeScale trong `duration` giây thực. Đang khựng thì bỏ qua. */
    start(root: Node, timeScale: number, duration: number) {
        if (this.paused) return;
        const am = TweenSystem.instance.ActionManager;
        // Cocos không có API dừng tween theo cây node: dừng hết, rồi chạy lại những tween không thuộc root.
        const all = am.pauseAllRunningActions();
        // target của tween có thể là Node hoặc Component (vd UIOpacity) -> lấy node để kiểm tra
        const inGame = (t: unknown) => {
            const n = t instanceof Node ? t : (t && (t as { node?: unknown }).node instanceof Node ? (t as { node: Node }).node : null);
            return !!n && n.isValid && (n === root || n.isChildOf(root));
        };
        am.resumeTargets(all.filter(t => !inGame(t)));
        this.paused = all.filter(inGame);
        // timeScale của scheduler chỉ ảnh hưởng schedule/scheduleOnce; update(dt) của component vẫn nhận dt thực
        director.getScheduler().setTimeScale(timeScale);
        this.left = duration;
    }

    /** Gọi mỗi frame với dt thực; hết thời gian thì end(). */
    update(dt: number) {
        if (!this.paused) return;
        this.left -= dt;
        if (this.left <= 0) this.end();
    }

    /** Kết thúc khựng: chạy lại các tween đã dừng và trả tốc độ scheduler về 1. */
    end() {
        if (!this.paused) return;
        TweenSystem.instance.ActionManager.resumeTargets(this.paused);
        this.paused = null;
        director.getScheduler().setTimeScale(1);
    }
}
