import { _decorator, Component, Node, Sprite, SpriteFrame, tween, Vec3 } from 'cc';
import { kill, punchScale, quadOut } from './Tw';
import { makeSprite, setFrame, spriteCenterWorld, U } from './Kit';
const { ccclass, property } = _decorator;

/**
 * ToppingTray (port): khay chờ 6 ô, topping dư bay vào ô trống trái nhất, tự đổ vào ly cần nó (DrinkBoard.drainTray).
 * Vị trí trong scene: node Tray con của Board (giả định cha là Board để tính cỡ icon theo px Board).
 * Board gọi reserve() khi topping bắt đầu bay, land() khi đáp, takeAt() khi đổ sang ly, compact() để dồn trái.
 * Mỗi ô có 2 trạng thái: đã giữ chỗ (items[i] ≠ null) và đã đáp (landed[i]).
 */
@ccclass('Tray')
export class Tray extends Component {
    @property({ type: [Node], tooltip: 'Các ô khay Slot_0..5 theo thứ tự trái → phải (gốc icon, pivot đáy); số ô = sức chứa khay' }) slots: Node[] = [];
    @property({ type: [Sprite], tooltip: 'Sprite icon mẫu đặt sẵn trên từng ô (chỉ để nhìn trong editor), bị tắt khi chạy' }) sampleIcons: Sprite[] = [];
    @property({ tooltip: 'Cạnh lớn của icon topping trong khay (px Board), không phụ thuộc scale ô' }) iconSize = 0.53323203 * U;
    @property({ tooltip: 'Độ phình khi topping đáp vào khay (tỉ lệ scale, 0.25 = phình 25%)' }) landPunch = 0.25;
    @property({ tooltip: 'Thời gian hiệu ứng phình khi đáp (giây)' }) landPunchDuration = 0.25;
    @property({ tooltip: 'Thời gian icon trượt sang trái khi khay dồn ô (giây)' }) shiftDuration = 0.2;

    /** Topping id của từng ô (null = trống). */
    private items: (string | null)[] = [];
    /** Ô đã có topping đáp xong (false = đang bay tới). */
    private landed: boolean[] = [];
    private icons: Sprite[] = [];
    private frames: (SpriteFrame | null)[] = [];

    get capacity() { return this.slots.length; }

    /** Tắt icon mẫu của editor, tạo node con "Icon" cho từng ô, xoá khay. */
    onLoad() { this.ensureIcons(); this.init(); }

    /**
     * Tắt icon mẫu của editor, tạo node con "Icon" cho từng ô (một lần). Gọi cả từ init(): nếu node khay bị tắt
     * lúc vào scene thì onLoad chưa chạy mà Board đã init() / land() -> trước đây lỗi `setting 'spriteFrame'` của undefined.
     */
    private ensureIcons() {
        if (this.icons.length === this.slots.length) return;
        // icon mẫu đặt sẵn trên ô (editor) bị tắt; icon chạy thật là node con "Icon"
        for (const sp of this.sampleIcons) if (sp) sp.enabled = false;
        this.icons = this.slots.map(s => makeSprite(s, null, { name: 'Icon', pivot: [0.5, 0] }));
    }

    /** Xoá sạch khay (vào màn / LoadMore). */
    init() {
        this.ensureIcons();
        this.items = this.slots.map(() => null);
        this.landed = this.slots.map(() => false);
        this.frames = this.slots.map(() => null);
        this.icons.forEach(ic => { kill(ic.node); ic.node.active = false; });
    }

    /** Số ô chưa giữ chỗ. */
    get freeCount() { return this.items.filter(i => i === null).length; }
    /** Còn topping đang bay tới khay (đã giữ chỗ, chưa đáp). */
    get hasIncoming() { return this.items.some((it, i) => it !== null && !this.landed[i]); }
    isLanded(i: number) { return this.items[i] !== null && this.landed[i]; }
    itemAt(i: number) { return this.items[i]; }

    /** Giữ chỗ ô trống trái nhất cho topping sắp bay tới; trả về chỉ số ô hoặc -1 nếu khay đầy. */
    reserve(topping: string): number {
        const i = this.items.indexOf(null);
        if (i < 0) return -1;
        this.items[i] = topping;
        this.landed[i] = false;
        return i;
    }

    /** Vị trí world của ô i (đích bay của topping vào khay). */
    position(i: number, out = new Vec3()): Vec3 { return this.slots[i].getWorldPosition(out); }
    /** Tâm world của icon trong ô i (điểm xuất phát khi topping bay từ khay sang ly). */
    iconCenter(i: number, out = new Vec3()): Vec3 { return spriteCenterWorld(this.icons[i], out); }
    iconWorldScale(i: number) { return Math.abs(this.icons[i].node.worldScale.x); }

    /** Topping đã đáp vào ô i: đánh dấu landed, hiện icon và phình nhẹ. Bỏ qua nếu ô không còn giữ chỗ. */
    land(i: number, frame: SpriteFrame | null) {
        if (i < 0 || i >= this.capacity || this.items[i] === null) return;
        this.landed[i] = true;
        this.show(i, frame);
        const ic = this.icons[i].node;
        const s = ic.scale.clone();
        kill(ic);
        punchScale(ic, new Vec3(s.x * this.landPunch, s.y * this.landPunch, 0), this.landPunchDuration, s).start();
    }

    /** Hiện icon `frame` ở ô i, scale sao cho cạnh lớn = iconSize px Board. */
    private show(i: number, frame: SpriteFrame | null) {
        this.frames[i] = frame;
        const sp = this.icons[i];
        setFrame(sp, frame);
        sp.node.active = !!frame;
        if (!frame) return;
        // cạnh lớn icon = iconSize px Board, bất kể scale của ô
        const board = this.node.parent ?? this.node;
        const rel = Math.abs(this.slots[i].worldScale.x / board.worldScale.x);
        const k = this.iconSize / (Math.max(frame.originalSize.width, frame.originalSize.height) * rel);
        sp.node.setScale(k, k, 1);
        sp.node.setPosition(0, 0, 0);
    }

    /** Lấy topping khỏi ô i (đổ sang ly hoặc dồn ô): xoá dữ liệu và ẩn icon. */
    takeAt(i: number) {
        this.items[i] = null;
        this.landed[i] = false;
        this.frames[i] = null;
        kill(this.icons[i].node);
        this.icons[i].node.active = false;
    }

    /** Dồn trái (chỉ khi không còn topping đang bay tới khay). */
    compact() {
        if (this.hasIncoming) return;
        let w = 0;
        for (let i = 0; i < this.capacity; i++) {
            if (this.items[i] === null) continue;
            if (i !== w) {
                const item = this.items[i], frame = this.frames[i];
                // Chuyển dữ liệu ô i sang ô w, icon ô w bắt đầu tại vị trí ô i rồi trượt về chỗ.
                const from = this.slots[i].getWorldPosition();
                this.takeAt(i);
                this.items[w] = item;
                this.landed[w] = true;
                this.show(w, frame);
                const ic = this.icons[w].node;
                ic.setPosition(this.slots[w].inverseTransformPoint(new Vec3(), from));
                tween(ic).to(this.shiftDuration, { position: Vec3.ZERO }, { easing: quadOut }).start();
            }
            w++;
        }
    }
}
