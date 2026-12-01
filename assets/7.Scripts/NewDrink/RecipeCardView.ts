import { _decorator, CCFloat, CCInteger, Component, Node, Sprite, SpriteFrame, UITransform } from 'cc';
const { ccclass, property, executeInEditMode } = _decorator;

/** Vị trí x của các ô topping trên thẻ công thức theo số topping (lấy từ game gốc, px của prefab). */
const SLOT_X: Record<number, number[]> = {
    1: [0],
    2: [-15.3, 15.3],
    3: [-30.7, 0, 30.7],
    4: [-40.3, -13.4, 13.4, 40.3],
};

/**
 * Thẻ công thức của một trạm pha: 1 → 4 icon topping xếp ngang, icon tự thu vừa ô.
 * Chỉ lo hiển thị; logic gọi `setRecipe` / `setDone`.
 *
 * Cấu trúc node (prefab Station):
 * Station (RecipeCardView)
 * ├── Recipe
 * │   └── Slot_0..3 (Icon, Check)
 * └── Card (Bg sliced)
 */
@ccclass('RecipeCardView')
@executeInEditMode
export class RecipeCardView extends Component {
    @property({ type: Node, tooltip: 'Node chứa Slot_0..Slot_3' })
    recipe: Node | null = null;

    @property({ type: CCFloat, tooltip: 'Cạnh lớn nhất của icon khi thẻ có 3-4 topping (px, đo theo game gốc)' })
    iconFit = 30;

    @property({ type: CCFloat, tooltip: 'Cạnh lớn nhất của icon khi thẻ có 1-2 topping (px)' })
    iconFitLarge = 34;

    @property
    private _count = 3;

    @property({ type: CCInteger, range: [1, 4, 1], slide: true, tooltip: 'Số topping của công thức (1 → 4)' })
    get count(): number {
        return this._count;
    }
    set count(v: number) {
        this._count = Math.max(1, Math.min(4, Math.round(v)));
        this.layout();
    }

    onLoad(): void {
        this.layout();
    }

    /** Đổi icon theo thứ tự hiển thị (`pour`) và xếp lại thẻ. */
    setRecipe(icons: SpriteFrame[]): void {
        this.slots().forEach((slot, i) => {
            const sp = slot.getChildByName('Icon')?.getComponent(Sprite);
            if (sp && icons[i]) sp.spriteFrame = icons[i];
            this.setDone(i, false);
        });
        this.count = icons.length;
    }

    /** Bật / tắt dấu tích trên topping thứ `index`. */
    setDone(index: number, done: boolean): void {
        const check = this.slots()[index]?.getChildByName('Check');
        if (check) check.active = done;
    }

    layout(): void {
        const xs = SLOT_X[this._count];
        const fit = this._count <= 2 ? this.iconFitLarge : this.iconFit;
        this.slots().forEach((slot, i) => {
            slot.active = i < this._count;
            if (i >= this._count) return;
            slot.setPosition(xs[i], slot.position.y, 0);
            const icon = slot.getChildByName('Icon');
            if (icon) this.fit(icon, fit);
        });
    }

    private slots(): Node[] {
        return this.recipe ? this.recipe.children.filter(c => c.name.startsWith('Slot_')) : [];
    }

    /** Icon căn giữa ô, thu vừa `fit` px theo cạnh lớn nhất. */
    private fit(icon: Node, fit: number): void {
        const sf = icon.getComponent(Sprite)?.spriteFrame;
        const ut = icon.getComponent(UITransform);
        if (!sf || !ut) return;
        const size = sf.originalSize;
        ut.setContentSize(size.width, size.height);
        ut.setAnchorPoint(0.5, 0.5);
        const s = fit / Math.max(size.width, size.height, 1);
        icon.setScale(s, s, 1);
        icon.setPosition(0, 0, 0);
    }
}
