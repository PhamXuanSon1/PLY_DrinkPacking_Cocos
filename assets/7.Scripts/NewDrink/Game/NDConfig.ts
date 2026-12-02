import { _decorator, Color, Component, JsonAsset, Prefab, SpriteFrame, Vec2 } from 'cc';
const { ccclass, property } = _decorator;

/** Một topping (DemoToppingDef): id khớp drinks.json `toppings`, icon, màu vệt bay. */
@ccclass('NDToppingDef')
export class NDToppingDef {
    @property id = '';
    @property(SpriteFrame) icon: SpriteFrame | null = null;
    @property trailColor: Color = new Color(255, 255, 255, 255);
}

/** Một loại ly (DemoCupDef): cup i của drinks.json. */
@ccclass('NDCupDef')
export class NDCupDef {
    @property({ tooltip: 'chỉ số cup trong drinks.json' }) cup = 0;
    @property({ type: SpriteFrame, tooltip: 'ly trơn (băng chuyền)' }) plain: SpriteFrame | null = null;
    @property({ tooltip: 'pivot ảnh ly trơn (x = tâm thân ly, y = đáy)' }) plainPivot = new Vec2(0.5, 0);
    @property({ type: SpriteFrame, tooltip: 'ly thành phẩm (bong bóng order, quầy)' }) full: SpriteFrame | null = null;
    @property({ type: Prefab, tooltip: 'prefab ly đang pha (Cup_drink_7X)' }) prefab: Prefab | null = null;
}

/**
 * DemoGameConfig: bảng topping / ly + drinks.json + các số cấu hình. Do extension Drink Item Setup / Map Composer
 * điền (bấm "Đồng bộ config"), sửa tay được.
 */
@ccclass('NDConfig')
export class NDConfig extends Component {
    @property({ type: JsonAsset, tooltip: 'drinks.json (bảng topping + công thức)' }) drinks: JsonAsset | null = null;
    @property([NDToppingDef]) toppings: NDToppingDef[] = [];
    @property([NDCupDef]) cups: NDCupDef[] = [];
    @property({ type: Prefab, tooltip: 'ô topping đơn (ToppingCell)' }) cellPrefab: Prefab | null = null;
    @property({ type: Prefab, tooltip: 'khay pack 2 ô (ToppingPack2)' }) pack2Prefab: Prefab | null = null;
    @property({ type: Prefab, tooltip: 'khay pack 3 ô (ToppingPack3)' }) pack3Prefab: Prefab | null = null;
    @property coinPerTopping = 2;
    @property noMoveLoseDelay = 1.5;

    topping(id: string): NDToppingDef | null { return this.toppings.find(t => t.id === id) ?? null; }
    cup(index: number): NDCupDef | null { return this.cups.find(c => c.cup === index) ?? null; }
    icon(id: string): SpriteFrame | null { return this.topping(id)?.icon ?? null; }
    tint(id: string): Color { return this.topping(id)?.trailColor ?? Color.WHITE; }
}
