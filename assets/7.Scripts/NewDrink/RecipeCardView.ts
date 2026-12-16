import { _decorator, CCBoolean, CCFloat, CCInteger, Component, Node, Sprite, SpriteFrame, UITransform } from 'cc';
import { EDITOR_NOT_IN_PREVIEW } from 'cc/env';
const { ccclass, property, executeInEditMode } = _decorator;

/**
 * Thẻ công thức của một trạm pha: 1 → 4 icon topping xếp ngang, icon tự thu vừa ô.
 * Chỉ lo hiển thị; logic gọi `setRecipe` / `setDone` (script Station trên cùng node, trong prefab MixStations).
 * Chạy cả trong editor (executeInEditMode) để setup vị trí slot riêng cho từng `count`.
 *
 * Bố cục mặc định xếp các ô cách đều `spacing`, căn giữa thẻ; nếu thiếu chỗ thì co spacing và icon cùng tỉ lệ.
 * Có thể lưu vị trí kéo tay riêng cho từng số lượng slot trong prefab Station.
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

    @property({ type: Node, tooltip: 'Nền thẻ (Card/Bg) để đo bề rộng chỗ xếp icon' })
    cardBg: Node | null = null;
    @property({ type: [Node], tooltip: 'Các ô công thức Recipe/Slot_0..3 theo thứ tự' })
    slots: Node[] = [];
    @property({ type: [Sprite], tooltip: 'Sprite icon topping trong từng ô (Slot_i/Icon), cùng thứ tự với slots' })
    icons: Sprite[] = [];
    @property({ type: [Node], tooltip: 'Dấu tích trong từng ô (Slot_i/Check), cùng thứ tự với slots' })
    checks: Node[] = [];

    @property({ type: CCFloat, tooltip: 'Khoảng cách tâm 2 ô topping (px, gốc 0.307 unit)' })
    spacing = 30.7;

    @property({ type: CCFloat, tooltip: 'Bề rộng một ô khi tính chỗ (px, gốc 0.283 unit)' })
    badgeSize = 28.3;

    @property({ type: CCFloat, tooltip: 'Lề trái / phải trong thẻ (px, gốc 0.12 unit)' })
    cardPadding = 12;

    @property({ type: CCFloat, tooltip: 'Cạnh lớn nhất của icon khi thẻ có 3-4 topping (px, đo theo game gốc)' })
    iconFit = 30;

    @property({ type: CCFloat, tooltip: 'Cạnh lớn nhất của icon khi thẻ có 1-2 topping (px)' })
    iconFitLarge = 34;

    /** giá trị lưu của `count` (setter bên dưới kẹp 1–4 và xếp lại) */
    @property({ tooltip: 'Giá trị lưu của count (ẩn trong Inspector, sửa qua count)' })
    private _count = 3;

    @property({ type: CCInteger, range: [1, 4, 1], slide: true, tooltip: 'Số topping của công thức (1 → 4)' })
    get count(): number {
        return this._count;
    }
    set count(v: number) {
        this._count = Math.max(1, Math.min(4, Math.round(v)));
        this.layout();
    }

    @property({ type: CCBoolean, tooltip: 'Bật để kéo slot trong Scene và lưu vị trí riêng theo Count' })
    get editSlotPositions(): boolean {
        return this._editSlotPositions;
    }
    set editSlotPositions(v: boolean) {
        this._editSlotPositions = v;
        this.layout();
    }
    private _editSlotPositions = false;

    @property({ type: [CCFloat], visible: false })
    private _count1SlotPositions: number[] = [];
    @property({ type: [CCFloat], visible: false })
    private _count2SlotPositions: number[] = [];
    @property({ type: [CCFloat], visible: false })
    private _count3SlotPositions: number[] = [];
    @property({ type: [CCFloat], visible: false })
    private _count4SlotPositions: number[] = [];

    onLoad(): void {
        this.layout();
    }

    update(): void {
        if (EDITOR_NOT_IN_PREVIEW && this._editSlotPositions) this.saveSlotPositions();
    }

    /** Đổi icon theo thứ tự hiển thị (`pour`) và xếp lại thẻ. */
    setRecipe(icons: SpriteFrame[]): void {
        this.slots.forEach((slot, i) => {
            const sp = this.icons[i];
            if (sp && icons[i]) sp.spriteFrame = icons[i];
            this.setDone(i, false);
        });
        this.count = icons.length;
    }

    /** Bật / tắt dấu tích trên topping thứ `index`. */
    setDone(index: number, done: boolean): void {
        const check = this.checks[index];
        if (check) check.active = done;
    }

    /**
     * Dùng vị trí đã lưu theo count; nếu chưa có thì căn giữa theo `spacing` và tự co khi thiếu chỗ. Ô thừa bị ẩn.
     */
    layout(): void {
        const n = this._count;
        let spacing = this.spacing;
        let fit = n <= 2 ? this.iconFitLarge : this.iconFit;
        const avail = this.availWidth();
        const need = (n - 1) * spacing + this.badgeSize;
        const positions = this.positionsForCount(n);
        const hasSavedPositions = positions.length === n * 2;
        if (!hasSavedPositions && avail > 0 && need > avail) {
            const f = avail / need;
            spacing *= f;
            fit *= f;
        }
        if (n > 1) fit = Math.min(fit, spacing);
        this.slots.forEach((slot, i) => {
            if (!slot) return;
            slot.active = i < n;
            if (i >= n) return;
            if (hasSavedPositions) {
                slot.setPosition(positions[i * 2], positions[i * 2 + 1], 0);
            } else {
                slot.setPosition((i - (n - 1) / 2) * spacing, slot.position.y, 0);
            }
            const icon = this.icons[i];
            if (icon) this.fit(icon, fit);
        });
    }

    private positionsForCount(count: number): number[] {
        switch (count) {
            case 1: return this._count1SlotPositions;
            case 2: return this._count2SlotPositions;
            case 3: return this._count3SlotPositions;
            default: return this._count4SlotPositions;
        }
    }

    private saveSlotPositions(): void {
        const n = this._count;
        if (this.slots.length < n) return;
        for (let i = 0; i < n; i++) if (!this.slots[i]) return;
        const positions = this.positionsForCount(n);
        positions.length = n * 2;
        for (let i = 0; i < n; i++) {
            const slot = this.slots[i];
            positions[i * 2] = slot.position.x;
            positions[i * 2 + 1] = slot.position.y;
        }
    }

    /** Bề rộng dùng được trên thẻ, đổi về hệ toạ độ của node Recipe (px). 0 = không đo được. */
    private availWidth(): number {
        const bg = this.cardBg;
        const ut = bg?.getComponent(UITransform);
        if (!bg || !ut || !this.recipe) return 0;
        const rs = Math.abs(this.recipe.worldScale.x) || 1;
        const w = ut.width * Math.abs(bg.worldScale.x) / rs;
        return Math.max(0, w - 2 * this.cardPadding);
    }

    /** Icon căn giữa ô, thu vừa `fit` px theo cạnh lớn nhất. */
    private fit(sp: Sprite, fit: number): void {
        const icon = sp.node;
        const sf = sp.spriteFrame;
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
