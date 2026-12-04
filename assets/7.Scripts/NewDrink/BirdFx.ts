import { _decorator, CCFloat, CCObject, Color, Component, Enum, Graphics, Node, Sprite, view } from 'cc';
import { EDITOR } from 'cc/env';
const { ccclass, property, executeInEditMode } = _decorator;

/** Tên node Graphics tạm vẽ gizmo trong editor (anh em với Bird, không lưu). */
const GIZMO_NAME = '__BirdPathGizmo';

/** Hướng bay mỗi lượt. */
export enum BirdDirection {
    LeftToRight = 0,
    RightToLeft = 1,
    Random = 2,
}
// đăng ký enum để Inspector hiện dropdown cho `direction`
Enum(BirdDirection);

/** Số ngẫu nhiên trong [a, b). */
const rand = (a: number, b: number): number => a + Math.random() * (b - a);

/**
 * Chim bay ngang trời, đo lại từ video MuMu của game gốc (2 lượt bay, 59 fps):
 * - Một sprite duy nhất (đại bàng sải cánh nhìn sang phải), không có animation clip.
 * - Bay ngang đều 1.2 unit/s (đo 192 px/s trên màn 900 px). Game gốc hướng ngẫu nhiên; mặc định ở đây trái -> phải
 *   (chỉnh bằng `direction`), bay sang trái thì lật sprite.
 * - Vỗ cánh = ép dẹt theo chiều dọc quanh tâm, dạng sin, 1 lần/giây: cao 100% -> 76% -> 100%. Bề ngang không đổi.
 * - Nhấp nhô dạng sin biên độ 0.12 unit, chu kỳ ~2.6 s, độc lập với nhịp vỗ (pha mỗi lượt khác nhau).
 * - Không nghiêng (góc đo được ~0°).
 * - Độ cao tâm 4.3-4.8 unit, mỗi lượt cách nhau 25-50 s (đo được 27-34 s).
 * Bay từ mép màn hình này - margin sang mép kia + margin (mặc định 500 px; tính theo bề ngang thật đang hiển thị nên đúng cả màn ngang).
 * Đơn vị là px của node cha (prefab Background: 1 unit Unity = 100 px). Chỉ chạy khi chơi.
 *
 * Đặt trên node Bird (Sprite, pivot ở tâm). Node luôn bật, sprite chỉ hiện trong lúc bay.
 *
 * Trong editor vẽ gizmo đường bay (không lưu vào scene/prefab): dải độ cao tâm, biên nhấp nhô,
 * đường sin mẫu, mép màn hình và điểm xuất phát/hạ cánh hai bên.
 *
 * Tự chạy trong update(), không ai gọi từ ngoài. Có @executeInEditMode chỉ để vẽ gizmo; logic bay bị chặn bằng EDITOR.
 */
@ccclass('BirdFx')
@executeInEditMode
export class BirdFx extends Component {
    @property({ type: CCFloat, tooltip: 'Lần bay đầu tiên sau khi vào màn: nhỏ nhất (giây). Game gốc 25 s, playable ngắn nên để sớm hơn' })
    firstDelayMin = 4;

    @property({ type: CCFloat, tooltip: 'Lần bay đầu tiên: lớn nhất (giây)' })
    firstDelayMax = 8;

    @property({ type: CCFloat, tooltip: 'Khoảng nghỉ giữa hai lần bay: nhỏ nhất (giây, game gốc 25)' })
    everyMin = 25;

    @property({ type: CCFloat, tooltip: 'Khoảng nghỉ giữa hai lần bay: lớn nhất (giây, game gốc 50)' })
    everyMax = 50;

    @property({ type: CCFloat, tooltip: 'Độ cao tâm đường bay: thấp nhất (px, game gốc 4.3 unit)' })
    heightMin = 430;

    @property({ type: CCFloat, tooltip: 'Độ cao tâm đường bay: cao nhất (px, game gốc 4.8 unit)' })
    heightMax = 480;

    @property({ type: CCFloat, tooltip: 'Tốc độ bay (px/giây; MuMu đo được 1.2 unit/s)' })
    speed = 120;

    @property({ type: CCFloat, tooltip: 'Số lần vỗ cánh mỗi giây (MuMu đo được 1.0)' })
    flap = 1;

    @property({ type: CCFloat, tooltip: 'Chiều cao còn lại khi cánh khép nhất, so với lúc sải hết (MuMu đo được 0.76; 1 = không vỗ)' })
    flapSquash = 0.76;

    @property({ type: CCFloat, tooltip: 'Biên độ nhấp nhô (px; MuMu đo được 0.12 unit)' })
    bob = 12;

    @property({ type: CCFloat, tooltip: 'Chu kỳ nhấp nhô (giây; MuMu đo được ~2.6 s, độc lập với nhịp vỗ)' })
    bobPeriod = 2.6;

    @property({ type: CCFloat, tooltip: 'Góc nghiêng tối đa theo nhịp nhấp nhô (độ). Game gốc không nghiêng: 0' })
    tilt = 0;

    @property({ type: CCFloat, tooltip: 'Điểm xuất phát / hạ cánh nằm ngoài mép màn hình bao xa (px). 500 = bay từ mép trái -500 đến mép phải +500' })
    margin = 500;

    @property({ type: Enum(BirdDirection), tooltip: 'Hướng bay: trái -> phải, phải -> trái, hoặc ngẫu nhiên mỗi lượt' })
    direction = BirdDirection.LeftToRight;

    @property({ tooltip: 'Vẽ gizmo đường bay trong editor (không ảnh hưởng khi chơi)' })
    showGizmo = true;

    private gizmoGfx: Graphics | null = null;

    private sprite: Sprite | null = null;
    private baseScale = 1;
    private flying = false;
    private wait = 0;
    private t = 0;
    private dir = 1;
    private y = 0;
    private endX = 0;
    private flapPhase = 0;
    private bobPhase = 0;

    /** Khi chơi: ẩn sprite, nhớ scale gốc, hẹn lượt bay đầu sau firstDelayMin..Max giây. */
    start(): void {
        if (EDITOR) return;
        this.sprite = this.getComponent(Sprite);
        this.baseScale = Math.abs(this.node.scale.x) || 1;
        if (this.sprite) this.sprite.enabled = false;
        this.wait = rand(this.firstDelayMin, this.firstDelayMax);
    }

    /** Trong editor: vẽ gizmo. Khi chơi: đếm ngược tới lượt bay, hoặc cho chim bay ngang + nhấp nhô + vỗ cánh, qua đích thì hạ cánh. */
    update(dt: number): void {
        if (EDITOR) {
            this.drawGizmo();
            return;
        }
        if (!this.flying) {
            this.wait -= dt;
            if (this.wait <= 0) this.launch();
            return;
        }
        this.t += dt;
        const x = this.node.position.x + this.speed * this.dir * dt;
        // nhấp nhô: sin chậm, độc lập với nhịp vỗ
        const bobAngle = (this.t / Math.max(0.01, this.bobPeriod)) * Math.PI * 2 + this.bobPhase;
        this.node.setPosition(x, this.y + this.bob * Math.sin(bobAngle), 0);
        // vỗ cánh: ép dẹt theo chiều dọc quanh tâm, dạng sin giữa 1 và flapSquash
        const flapAngle = this.t * this.flap * Math.PI * 2 + this.flapPhase;
        const wing = 1 - (1 - this.flapSquash) * (0.5 - 0.5 * Math.cos(flapAngle));
        this.node.setScale(this.baseScale * this.dir, this.baseScale * wing, 1);
        // nghiêng theo hướng đang lên / xuống (tắt khi tilt = 0, như game gốc)
        this.node.angle = this.tilt * Math.cos(bobAngle) * this.dir;
        if ((this.dir > 0 && x > this.endX) || (this.dir < 0 && x < this.endX)) this.land();
    }

    /** Bắt đầu một lượt: chọn hướng, độ cao, pha vỗ / nhấp nhô ngẫu nhiên, đặt chim ra ngoài mép màn và hiện sprite. */
    private launch(): void {
        const half = this.visibleHalfWidth() + this.margin;
        this.dir =
            this.direction === BirdDirection.LeftToRight ? 1
            : this.direction === BirdDirection.RightToLeft ? -1
            : Math.random() < 0.5 ? 1 : -1;
        this.y = rand(this.heightMin, this.heightMax);
        this.endX = half * this.dir;
        this.t = 0;
        this.flapPhase = rand(0, Math.PI * 2);
        this.bobPhase = rand(0, Math.PI * 2);
        this.node.setPosition(-half * this.dir, this.y + this.bob * Math.sin(this.bobPhase), 0);
        this.node.setScale(this.baseScale * this.dir, this.baseScale, 1);
        this.node.angle = 0;
        if (this.sprite) this.sprite.enabled = true;
        this.flying = true;
    }

    /** Hết lượt bay: ẩn sprite, hẹn lượt sau sau everyMin..Max giây. */
    private land(): void {
        this.flying = false;
        if (this.sprite) this.sprite.enabled = false;
        this.wait = rand(this.everyMin, this.everyMax);
    }

    /** Nửa bề ngang màn hình đang thấy, tính theo đơn vị của node cha. */
    private visibleHalfWidth(): number {
        const parent = this.node.parent;
        const s = parent ? Math.abs(parent.worldScale.x) || 1 : 1;
        return view.getVisibleSize().width / 2 / s;
    }

    onDisable(): void {
        if (EDITOR) this.clearGizmo();
    }

    onDestroy(): void {
        if (EDITOR) this.clearGizmo();
    }

    // ---------------- Gizmo (chỉ trong editor) ----------------

    /** Xoá node gizmo (tìm theo tên nếu mất tham chiếu, vd sau khi reload script). */
    private clearGizmo(): void {
        const parent = this.node.parent;
        const n = this.gizmoGfx?.node ?? parent?.getChildByName(GIZMO_NAME);
        if (n && n.isValid) n.destroy();
        this.gizmoGfx = null;
    }

    /** Node Graphics tạm, anh em với Bird (cùng hệ toạ độ node cha), không lưu và không chọn được. */
    private ensureGizmo(): Graphics | null {
        const parent = this.node.parent;
        if (!parent) return null;
        if (this.gizmoGfx && this.gizmoGfx.isValid && this.gizmoGfx.node.parent === parent) return this.gizmoGfx;
        let n = parent.getChildByName(GIZMO_NAME);
        if (!n) {
            n = new Node(GIZMO_NAME);
            // DontSave: không ghi vào scene/prefab; HideInHierarchy + LockedInEditor: không thấy, không chọn được
            n.hideFlags |= CCObject.Flags.DontSave | CCObject.Flags.HideInHierarchy | CCObject.Flags.LockedInEditor;
            n.layer = this.node.layer;
            parent.addChild(n);
        }
        this.gizmoGfx = n.getComponent(Graphics) ?? n.addComponent(Graphics);
        return this.gizmoGfx;
    }

    /** Vẽ lại gizmo đường bay mỗi frame trong editor (tắt showGizmo hoặc component thì xoá). */
    private drawGizmo(): void {
        if (!this.showGizmo || !this.enabledInHierarchy) {
            this.clearGizmo();
            return;
        }
        const g = this.ensureGizmo();
        if (!g) return;
        const n = g.node;
        n.setPosition(0, 0, 0);
        n.setScale(1, 1, 1);
        n.layer = this.node.layer;
        // luôn đưa lên cuối để gizmo vẽ trên cùng
        n.setSiblingIndex(n.parent!.children.length - 1);

        const s = Math.abs(n.parent!.worldScale.x) || 1;
        // chia cho scale world của cha để nét vẽ / kích thước giữ cố định trên màn hình
        const lw = 5 / s;
        const screen = view.getVisibleSize().width / 2 / s;
        const half = screen + this.margin;
        const lo = Math.min(this.heightMin, this.heightMax);
        const hi = Math.max(this.heightMin, this.heightMax);
        const mid = (lo + hi) / 2;
        const bob = Math.abs(this.bob);

        g.clear();
        g.lineWidth = lw;

        // dải toàn bộ chỗ chim có thể đi qua (độ cao tâm ± nhấp nhô)
        g.fillColor = new Color(255, 200, 0, 70);
        g.rect(-half, lo - bob, half * 2, hi - lo + bob * 2);
        g.fill();

        // biên độ cao tâm thấp nhất / cao nhất (nét đứt)
        g.strokeColor = new Color(255, 200, 0, 255);
        this.dashLine(g, -half, lo, half, lo, 24 / s);
        this.dashLine(g, -half, hi, half, hi, 24 / s);

        // đường bay mẫu ở độ cao giữa, nhấp nhô đúng chu kỳ theo tốc độ bay
        g.strokeColor = new Color(0, 230, 255, 255);
        const wave = Math.max(1, this.speed * Math.max(0.01, this.bobPeriod)); // px cho một chu kỳ nhấp nhô
        const step = Math.max(4 / s, wave / 48);
        for (let x = -half; x <= half; x += step) {
            const y = mid + bob * Math.sin(((x + half) / wave) * Math.PI * 2);
            if (x === -half) g.moveTo(x, y);
            else g.lineTo(x, y);
        }
        g.stroke();

        // mép màn hình đang thấy (trắng) và điểm xuất phát / hạ cánh (đỏ)
        const top = hi + bob + 60 / s;
        const bot = lo - bob - 60 / s;
        g.strokeColor = new Color(255, 255, 255, 220);
        g.moveTo(-screen, bot); g.lineTo(-screen, top);
        g.moveTo(screen, bot); g.lineTo(screen, top);
        g.stroke();
        g.strokeColor = new Color(255, 60, 60, 255);
        g.moveTo(-half, bot); g.lineTo(-half, top);
        g.moveTo(half, bot); g.lineTo(half, top);
        g.stroke();

        // mũi tên ở đầu hạ cánh theo hướng bay (Random thì hai đầu)
        const a = 22 / s;
        g.strokeColor = new Color(0, 230, 255, 255);
        if (this.direction !== BirdDirection.RightToLeft) {
            g.moveTo(half - a, mid + a * 0.6); g.lineTo(half, mid); g.lineTo(half - a, mid - a * 0.6);
        }
        if (this.direction !== BirdDirection.LeftToRight) {
            g.moveTo(-half + a, mid + a * 0.6); g.lineTo(-half, mid); g.lineTo(-half + a, mid - a * 0.6);
        }
        g.stroke();
    }

    /** Vẽ đoạn thẳng nét đứt từ (x0, y0) tới (x1, y1), mỗi nét dài `dash`, khoảng trống bằng nét. */
    private dashLine(g: Graphics, x0: number, y0: number, x1: number, y1: number, dash: number): void {
        const len = Math.hypot(x1 - x0, y1 - y0);
        if (len <= 0) return;
        const dx = (x1 - x0) / len;
        const dy = (y1 - y0) / len;
        for (let d = 0; d < len; d += dash * 2) {
            const e = Math.min(len, d + dash);
            g.moveTo(x0 + dx * d, y0 + dy * d);
            g.lineTo(x0 + dx * e, y0 + dy * e);
        }
        g.stroke();
    }
}
