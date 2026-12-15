import { director } from 'cc';
import type { Game } from './Game';

/**
 * Bot tự chơi cho Ply Preview (nút "Tự chơi"): cứ `interval` giây (thời gian game) chọn một lane bằng Board.autoPick()
 * rồi bấm khối như người chơi (nhấn -> nhả sau 0.08 s). Tốc độ ×1/×2/×4 = nhân dt ngay ở director.tick, nên mọi thứ
 * (update của component, schedule, tween, băng chuyền, khách) cùng nhanh lên; timeScale của scheduler không dùng vì
 * update(dt) của component không theo nó và FxPresets đặt lại về 1. Không phát INGREDIENT_TAP_EVENT nên không tính vào số click ra store.
 * Game tạo bot và đăng ký `window.__plyAutoPlay = { start({ speed }), stop(), state() }`; shim của Ply Preview gọi vào đó.
 */
export class AutoPlay {
    running = false;
    speed = 1;
    /** giây (thời gian game) giữa 2 lần bấm */
    interval = 0.45;
    private taps = 0;
    /** số lần liên tiếp bot không có gì đáng lấy; đủ lâu thì cho "đào" lane (lấy cả khối chưa cần) */
    private idle = 0;

    constructor(private game: Game) { }

    start(speed = 1) {
        this.speed = [1, 2, 4].indexOf(Number(speed)) >= 0 ? Number(speed) : 1;
        AutoPlay.setSpeed(this.speed);
        this.game.autoPlaying = true;
        this.game.inputLocked = false;
        if (this.running) return;
        this.running = true;
        this.game.schedule(this.step, this.interval);
    }

    stop() {
        if (!this.running) return;
        this.running = false;
        this.game.autoPlaying = false;
        this.game.unschedule(this.step);
        AutoPlay.setSpeed(1);
    }

    private static origTick: ((dt: number) => void) | null = null;
    private static mult = 1;
    /** Bọc director.tick một lần: dt * mult (bỏ bọc khi về 1). */
    private static setSpeed(n: number) {
        const d = director as unknown as { tick: (dt: number) => void };
        AutoPlay.mult = n;
        if (n !== 1 && !AutoPlay.origTick) {
            const orig = d.tick;
            AutoPlay.origTick = orig;
            d.tick = function (this: unknown, dt: number) { orig.call(this, dt * AutoPlay.mult); };
        } else if (n === 1 && AutoPlay.origTick) {
            d.tick = AutoPlay.origTick;
            AutoPlay.origTick = null;
        }
    }

    state() { return { running: this.running, speed: this.speed, taps: this.taps }; }

    private step = () => {
        const g = this.game, b = g.board;
        if (!b || !b.ready || g.ended || g.bannerBusy) return;
        const lane = b.autoPick(this.idle * this.interval >= 4);
        if (lane < 0 || !b.press(lane)) { this.idle++; return; }
        this.idle = 0;
        this.taps++;
        g.scheduleOnce(() => {
            b.release(lane);
            if (!g.ended) b.tapTopping(lane);
        }, 0.08);
    };
}
