/**
 * Sự kiện vòng đời màn chơi, phát trên node điều khiển gameplay (`node.emit(...)`).
 * Các script UI (WinPopup, StoreRedirect...) nghe các sự kiện này qua property `eventSource`.
 */
export const LEVEL_START_EVENT = 'level-start';
export const LEVEL_WIN_EVENT = 'level-win';
export const LEVEL_LOSE_EVENT = 'level-lose';
/** Người chơi click (thả tay) một khối nguyên liệu bấm được (khối bị chặn không tính). StoreRedirect đếm sự kiện này. */
export const INGREDIENT_TAP_EVENT = 'ingredient-tap';

/** Trạng thái giữ qua lần tải lại scene. */
export const GameSession = {
    /** Bật khi bấm Replay: lần vào scene kế tiếp bỏ qua intro / tutorial, vào thẳng màn chơi. */
    skipIntro: false,
};
