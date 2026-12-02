import { _decorator, CCFloat, Component, Sprite, view } from 'cc';
const { ccclass, property } = _decorator;

const rand = (a: number, b: number): number => a + Math.random() * (b - a);

/**
 * Chim bay ngang trời, đo lại từ video MuMu của game gốc (2 lượt bay, 59 fps):
 * - Một sprite duy nhất (đại bàng sải cánh nhìn sang phải), không có animation clip.
 * - Bay ngang đều 1.2 unit/s (đo 192 px/s trên màn 900 px), hướng ngẫu nhiên, bay sang trái thì lật sprite.
 * - Vỗ cánh = ép dẹt theo chiều dọc quanh tâm, dạng sin, 1 lần/giây: cao 100% -> 76% -> 100%. Bề ngang không đổi.
 * - Nhấp nhô dạng sin biên độ 0.12 unit, chu kỳ ~2.6 s, độc lập với nhịp vỗ (pha mỗi lượt khác nhau).
 * - Không nghiêng (góc đo được ~0°).
 * - Độ cao tâm 4.3-4.8 unit, mỗi lượt cách nhau 25-50 s (đo được 27-34 s).
 * Bay từ ngoài mép màn hình này sang ngoài mép kia (tính theo bề ngang thật đang hiển thị nên đúng cả màn ngang).
 * Đơn vị là px của node cha (prefab Background: 1 unit Unity = 100 px). Chỉ chạy khi chơi.
 *
 * Đặt trên node Bird (Sprite, pivot ở tâm). Node luôn bật, sprite chỉ hiện trong lúc bay.
 */
@ccclass('BirdFx')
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

    @property({ type: CCFloat, tooltip: 'Bay ra ngoài mép màn hình bao xa mới quay vòng (px)' })
    margin = 80;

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

    start(): void {
        this.sprite = this.getComponent(Sprite);
        this.baseScale = Math.abs(this.node.scale.x) || 1;
        if (this.sprite) this.sprite.enabled = false;
        this.wait = rand(this.firstDelayMin, this.firstDelayMax);
    }

    update(dt: number): void {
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

    private launch(): void {
        const half = this.visibleHalfWidth() + this.margin;
        this.dir = Math.random() < 0.5 ? 1 : -1;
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
}
