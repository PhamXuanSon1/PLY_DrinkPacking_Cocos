import { director } from 'cc';
import type { Game } from './Game';
import type { Board } from './Board';
import type { IntroTutorial } from './IntroTutorial';

export type AutoPlayMode = 'win' | 'lose';

/**
 * Bot tự chơi cho Ply Preview (nút "Tự chơi"): cứ `interval` giây (thời gian game) chọn một lane bằng Board.autoPick()
 * rồi bấm khối như người chơi (nhấn -> nhả sau 0.08 s). Tốc độ ×1…×10 = nhân dt ngay ở director.tick, nên mọi thứ
 * (update của component, schedule, tween, băng chuyền, khách) cùng nhanh lên; timeScale của scheduler không dùng vì
 * update(dt) của component không theo nó và FxPresets đặt lại về 1. Không phát INGREDIENT_TAP_EVENT nên không tính vào số click ra store.
 * Hai mục tiêu win / lose chọn topping có lợi / dư. Cả hai hoàn thành tutorial trước, không ép kết quả game.
 * Game tạo bot và đăng ký `window.__plyAutoPlay = { start({ speed, mode }), stop(), state() }`; shim của Ply Preview gọi vào đó.
 */
export class AutoPlay {
    running = false;
    speed = 1;
    mode: AutoPlayMode = 'win';
    /** giây (thời gian game) giữa 2 lần bấm */
    interval = 0.45;
    private taps = 0;
    /** số lần liên tiếp bot không có gì đáng lấy; đủ lâu thì cho "đào" lane (lấy cả khối chưa cần) */
    private idle = 0;
    private pending: { board: Board; lane: number } | null = null;

    constructor(private game: Game) { }

    start(speed = 1, mode: AutoPlayMode = 'win') {
        if (this.game.ended) return;
        const nextMode = mode === 'lose' ? 'lose' : 'win';
        if (nextMode !== this.mode) this.idle = 0;
        this.mode = nextMode;
        this.speed = Math.max(1, Math.min(10, Math.round(Number(speed)) || 1));
        AutoPlay.setSpeed(this.speed);
        this.game.autoPlaying = true;
        this.game.inputLocked = false;
        if (this.running) return;
        this.running = true;
        this.game.schedule(this.step, this.interval);
    }

    stop() {
        this.running = false;
        this.game.autoPlaying = false;
        this.game.unschedule(this.step);
        this.game.unschedule(this.releaseTap);
        if (this.pending) this.pending.board.release(this.pending.lane);
        this.pending = null;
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

    state() {
        return { running: this.running, speed: this.speed, mode: this.mode, taps: this.taps,
            finished: this.game.ended, waiting: this.idle * this.interval >= 4 };
    }

    private releaseTap = () => {
        const tap = this.pending;
        this.pending = null;
        if (!tap) return;
        tap.board.release(tap.lane);
        if (this.running && !this.game.ended && !this.game.tutorialBlocking && !this.game.bannerBusy)
            tap.board.tapTopping(tap.lane);
    };

    private step = () => {
        const g = this.game, b = g.board;
        if (!this.running) return;
        if (g.ended) { this.stop(); return; }
        if (g.tutorialBlocking) {
            const intros = director.getScene()?.getComponentsInChildren('IntroTutorial') ?? [];
            for (const intro of intros) if (intro.enabledInHierarchy)
                (intro as IntroTutorial).advanceForAutoPlay();
            return;
        }
        if (!b || !b.ready || g.bannerBusy || g.rising || this.pending) return;
        // Cả hai mode đều hoàn thành tutorial trước; chỉ cố tình chơi lỗi trong level chính.
        const lose = this.mode === 'lose' && !g.tutorialInProgress && !g.firstOrder;
        const lane = lose ? b.autoPickLose() : b.autoPick(this.idle * this.interval >= 4);
        if (lane < 0 || !b.press(lane)) { this.idle++; return; }
        this.idle = 0;
        this.taps++;
        this.pending = { board: b, lane };
        g.scheduleOnce(this.releaseTap, 0.08);
    };
}
