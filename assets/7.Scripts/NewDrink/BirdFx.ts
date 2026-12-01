import { _decorator, CCFloat, Component, Sprite, view } from 'cc';
const { ccclass, property } = _decorator;

const rand = (a: number, b: number): number => a + Math.random() * (b - a);

/**
 * Chim bay ngang trời như game gốc (DemoAmbient: birdEvery 25-50 s, birdHeight 4.3-4.8, birdSpeed 1.2,
 * birdFlap 3, birdBob 0.12). Sprite là một con đại bàng sải cánh nhìn sang phải: vỗ cánh = ép dẹt theo
 * chiều dọc theo nhịp, kèm nhấp nhô và nghiêng nhẹ theo hướng nhấp nhô. Bay từ ngoài mép màn hình này
 * sang ngoài mép kia (tính theo bề ngang thật đang hiển thị nên đúng cả màn ngang).
 * Đơn vị là px của node cha (prefab Background: 1 unit Unity = 100 px). Chỉ chạy khi chơi.
 *
 * Đặt trên node Bird (Sprite). Node luôn bật, sprite chỉ hiện trong lúc bay.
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

    @property({ type: CCFloat, tooltip: 'Độ cao bay: thấp nhất (px, game gốc 4.3 unit)' })
    heightMin = 430;

    @property({ type: CCFloat, tooltip: 'Độ cao bay: cao nhất (px, game gốc 4.8 unit)' })
    heightMax = 480;

    @property({ type: CCFloat, tooltip: 'Tốc độ bay (px/giây, game gốc 1.2 unit/s)' })
    speed = 120;

    @property({ type: CCFloat, tooltip: 'Số lần vỗ cánh mỗi giây (game gốc 3)' })
    flap = 3;

    @property({ type: CCFloat, tooltip: 'Cánh khép lại còn bao nhiêu khi vỗ (1 = không vỗ)' })
    flapSquash = 0.55;

    @property({ type: CCFloat, tooltip: 'Biên độ nhấp nhô (px, game gốc 0.12 unit)' })
    bob = 12;

    @property({ type: CCFloat, tooltip: 'Góc nghiêng tối đa theo nhịp nhấp nhô (độ)' })
    tilt = 6;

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
        const p = this.node.position;
        const x = p.x + this.speed * this.dir * dt;
        const phase = this.t * this.flap * Math.PI * 2;
        // nhấp nhô chậm hơn nhịp vỗ: bay lên khi vỗ, lượn xuống khi khép cánh
        const bobWave = Math.sin(phase * 0.5);
        this.node.setPosition(x, this.y + this.bob * bobWave, 0);
        // vỗ cánh: ép dẹt theo chiều dọc
        const wing = 1 - (1 - this.flapSquash) * (0.5 + 0.5 * Math.sin(phase));
        this.node.setScale(this.baseScale * this.dir, this.baseScale * wing, 1);
        this.node.angle = this.tilt * Math.cos(phase * 0.5) * this.dir;
        if ((this.dir > 0 && x > this.endX) || (this.dir < 0 && x < this.endX)) this.land();
    }

    private launch(): void {
        const half = this.visibleHalfWidth() + this.margin;
        this.dir = Math.random() < 0.5 ? 1 : -1;
        this.y = rand(this.heightMin, this.heightMax);
        this.endX = half * this.dir;
        this.t = 0;
        this.node.setPosition(-half * this.dir, this.y, 0);
        this.node.setScale(this.baseScale * this.dir, this.baseScale, 1);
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
