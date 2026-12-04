import { _decorator, Component } from 'cc';
import { DrinkLevel } from './Data';
import { Config } from './Config';
const { ccclass } = _decorator;

/**
 * Lớp nền của Game: những gì Lanes / Conveyor cần để xem trước level trong editor.
 * Lanes và Conveyor khai báo `@property(LevelSource) game` rồi kéo node Game vào Inspector, thay vì quét scene tìm Game.
 * Tách riêng file này để tránh import vòng Game -> Board -> Lanes/Conveyor -> Game.
 */
@ccclass('LevelSource')
export class LevelSource extends Component {
    /** Dựng DrinkLevel từ dữ liệu level hiện tại; null nếu thiếu dữ liệu. Game ghi đè. */
    makeLevel(): DrinkLevel | null { return null; }

    /** Config dùng cho icon / màu / ly khi xem trước. Game ghi đè. */
    get levelConfig(): Config | null { return null; }

    /** Số trạm pha: lúc vào game mỗi trạm lấy 1 ly đầu băng, nên băng chuyền bắt đầu từ ly thứ <số trạm>. Game ghi đè. */
    get stationCount(): number { return 4; }

    /** Các giá trị đầu vào của level (so tham chiếu): đổi một cái thì bản xem trước dựng lại. Game ghi đè. */
    previewDeps(): unknown[] { return []; }
}
