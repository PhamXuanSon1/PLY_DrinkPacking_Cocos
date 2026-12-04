import { _decorator, Color, Component, JsonAsset, Prefab, SpriteFrame, Vec2 } from 'cc';
const { ccclass, property } = _decorator;

/** Một topping (DemoToppingDef): id khớp drinks.json `toppings`, icon, màu vệt bay. */
@ccclass('ToppingDef')
export class ToppingDef {
    @property({ tooltip: 'Id topping, phải khớp đúng chuỗi trong mảng `toppings` của drinks.json' }) id = '';
    @property({ type: SpriteFrame, tooltip: 'Ảnh icon topping hiện trên khối lane, khay và khi bay vào ly' }) icon: SpriteFrame | null = null;
    @property({ tooltip: 'Màu vệt sáng kéo theo khi topping bay từ lane vào ly / khay' }) trailColor: Color = new Color(255, 255, 255, 255);
}

/** Một loại ly (DemoCupDef): cup i của drinks.json. */
@ccclass('CupDef')
export class CupDef {
    @property({ tooltip: 'Chỉ số cup trong drinks.json (trường `cup` của mỗi món) mà dòng này mô tả' }) cup = 0;
    @property({ type: SpriteFrame, tooltip: 'Ảnh ly trơn (rỗng) hiện trên băng chuyền ly' }) plain: SpriteFrame | null = null;
    @property({ tooltip: 'Pivot ảnh ly trơn 0–1 (x = tâm thân ly, y = đáy); chỉnh khi ly có quai làm lệch tâm' }) plainPivot = new Vec2(0.5, 0);
    @property({ type: SpriteFrame, tooltip: 'Ảnh ly thành phẩm (bong bóng order của khách, quầy phục vụ)' }) full: SpriteFrame | null = null;
    @property({ type: Prefab, tooltip: 'Prefab ly đang pha ở trạm pha (Cup_drink_7X), topping rót vào đây' }) prefab: Prefab | null = null;
}

/**
 * DemoGameConfig: bảng topping / ly + drinks.json + các số cấu hình. Do extension Drink Item Setup / Map Composer
 * điền (bấm "Đồng bộ config"), sửa tay được.
 * Component nằm trên node cấu hình của scene, được Game tham chiếu (game.config): Game đọc drinks.json + coinPerTopping
 * để dựng level; Board (và Game cho khách) tra icon, màu vệt, ảnh ly qua cup() / icon() / tint() rồi truyền cho
 * Lanes / Conveyor / Station / hiệu ứng bay.
 * Bản xem trước trong editor của Lanes và Conveyor cũng đọc config này.
 */
@ccclass('Config')
export class Config extends Component {
    @property({ type: JsonAsset, tooltip: 'drinks.json: danh sách topping + công thức từng món (cup + topping)' }) drinks: JsonAsset | null = null;
    @property({ type: [ToppingDef], tooltip: 'Bảng topping: id khớp drinks.json, icon, màu vệt bay' }) toppings: ToppingDef[] = [];
    @property({ type: [CupDef], tooltip: 'Bảng loại ly: ảnh ly trơn, ly thành phẩm, prefab ly đang pha theo chỉ số cup' }) cups: CupDef[] = [];
    @property({ type: Prefab, tooltip: 'Prefab ô topping đơn trên lane (ToppingCell)' }) cellPrefab: Prefab | null = null;
    @property({ type: Prefab, tooltip: 'Prefab khay pack 2 ô trên lane (ToppingPack2)' }) pack2Prefab: Prefab | null = null;
    @property({ type: Prefab, tooltip: 'Prefab khay pack 3 ô trên lane (ToppingPack3)' }) pack3Prefab: Prefab | null = null;
    @property({ tooltip: 'Số xu mỗi topping trong món: giá món = số topping × giá trị này' }) coinPerTopping = 2;
    @property({ tooltip: 'Chờ bao lâu (giây) sau khi hết nước đi rồi mới hiện màn thua "Out of move"' }) noMoveLoseDelay = 1.5;

    /** Tra ToppingDef theo id chuỗi, null nếu chưa khai báo. */
    topping(id: string): ToppingDef | null { return this.toppings.find(t => t.id === id) ?? null; }
    /** Tra CupDef theo chỉ số cup của drinks.json (không phải vị trí trong mảng cups). */
    cup(index: number): CupDef | null { return this.cups.find(c => c.cup === index) ?? null; }
    /** Icon của topping, null nếu thiếu. */
    icon(id: string): SpriteFrame | null { return this.topping(id)?.icon ?? null; }
    /** Màu vệt bay của topping, mặc định trắng. */
    tint(id: string): Color { return this.topping(id)?.trailColor ?? Color.WHITE; }
}
