import { _decorator, CCFloat, Component, instantiate, Node, Sprite, UIOpacity, view } from 'cc';
const { ccclass, property } = _decorator;

/** Một chiếc lá đang rơi. */
interface Leaf {
    node: Node;
    opacity: UIOpacity;
    age: number;
    life: number;
    vx: number;
    vy: number;
    spin: number;
    phase: number;
}

const rand = (a: number, b: number): number => a + Math.random() * (b - a);

/**
 * Không khí của nền (làm lại DemoAmbient của game gốc): lá rơi, cành cây đung đưa, mây trôi và các đợt
 * gió giật làm lá rơi nhiều hơn, cành lắc mạnh hơn. Chim bay là script riêng (BirdFx trên node Bird).
 * Nền được lặp sang hai bên cho màn ngang (Scenery/Cloud/Branch _L1.._R3), nên lá rơi trải theo bề
 * ngang đang hiển thị và mây quay vòng theo tổng bề ngang các bản lặp.
 * Đơn vị là px của prefab Background (1 unit Unity = 100 px). Chỉ chạy khi chơi, không chạy trong editor.
 *
 * Cấu trúc node (prefab Background):
 * Background (AmbientFx)
 * ├── Scenery, Scenery_L1.._R3   (ảnh cảnh, bản lẻ lật gương)
 * ├── Cloud_*                    (mây)
 * ├── Bird (BirdFx)
 * ├── Branch_*                   (cành cây, xoay quanh pivot của sprite)
 * ├── FxLeaves                   (lá sinh ra ở đây)
 * └── LeafTemplate               (mẫu lá, ẩn)
 */
@ccclass('AmbientFx')
export class AmbientFx extends Component {
    @property({ type: Node, tooltip: 'Node mẫu một chiếc lá (Sprite, ẩn sẵn)' })
    leafTemplate: Node | null = null;

    @property({ type: Node, tooltip: 'Node chứa lá đang rơi' })
    leafLayer: Node | null = null;

    @property({ type: [Node], tooltip: 'Các cành cây đung đưa (cả các bản lặp)' })
    branches: Node[] = [];

    @property({ type: [CCFloat], tooltip: 'Biên độ đung đưa (độ), lặp lại theo thứ tự cành: Branch_0, Branch_1' })
    branchAngle: number[] = [2, 3.2];

    @property({ type: [CCFloat], tooltip: 'Tốc độ đung đưa, lặp lại theo thứ tự cành: Branch_0, Branch_1' })
    branchSpeed: number[] = [0.8, 1.1];

    @property({ type: [Node], tooltip: 'Mây trôi ngang (cả các bản lặp)' })
    clouds: Node[] = [];

    @property({ type: CCFloat, tooltip: 'Mây trôi quá ±giá trị này (px) thì quay về phía bên kia: nửa tổng bề ngang các bản lặp' })
    cloudWrap = 2700;

    @property({ group: 'Lá', tooltip: 'Số lá mỗi giây khi lặng gió, tính cho bề ngang emitWidth' })
    leafRate = 0.9;

    @property({ group: 'Lá', tooltip: 'Số lá mỗi giây lúc gió giật, tính cho bề ngang emitWidth' })
    gustLeafRate = 3;

    @property({ group: 'Lá', tooltip: 'Tâm vùng sinh lá (px)' })
    emitY = 627;

    @property({ group: 'Lá', tooltip: 'Bề ngang vùng sinh lá ở màn dọc (px, game gốc 5.2 unit); màn rộng hơn thì vùng sinh và số lá tăng theo' })
    emitWidth = 520;

    @property({ group: 'Lá', tooltip: 'Cạnh lớn nhất của lá: nhỏ nhất / lớn nhất (px)' })
    leafSizeMin = 11;

    @property({ group: 'Lá' })
    leafSizeMax = 17;

    @property({ group: 'Gió', tooltip: 'Gió giật: cách nhau bao lâu, nhỏ nhất / lớn nhất (giây)' })
    gustEveryMin = 12;

    @property({ group: 'Gió' })
    gustEveryMax = 22;

    @property({ group: 'Gió', tooltip: 'Sức gió lúc mạnh nhất (px/giây cộng vào lá)' })
    gustWind = 120;

    private leaves: Leaf[] = [];
    private pool: Leaf[] = [];
    private time = 0;
    private emitAcc = 0;
    private wind = 0;
    private nextGust = 0;
    private gustStart = -100;
    private baseAngles: number[] = [];
    private cloudSpeeds: number[] = [];

    start(): void {
        if (this.leafTemplate) this.leafTemplate.active = false;
        this.baseAngles = this.branches.map(b => b?.angle ?? 0);
        this.cloudSpeeds = this.clouds.map(() => rand(5, 12));
        this.nextGust = rand(this.gustEveryMin, this.gustEveryMax);
        // prewarm: lá đã rơi sẵn trên màn ngay khi vào
        const n = Math.round(this.leafRate * this.widthFactor() * 5);
        for (let i = 0; i < n; i++) this.spawnLeaf(Math.random());
    }

    update(dt: number): void {
        this.time += dt;
        this.updateGust();
        this.updateLeaves(dt);
        this.updateBranches();
        this.updateClouds(dt);
    }

    /** Gió giật: tăng trong 1.2 s, giữ 2.5 s, giảm trong 2 s (như DemoAmbient). */
    private updateGust(): void {
        if (this.time >= this.nextGust) {
            this.gustStart = this.time;
            this.nextGust = this.time + rand(this.gustEveryMin, this.gustEveryMax);
        }
        const t = this.time - this.gustStart;
        const rise = 1.2, hold = 2.5, fall = 2;
        if (t < 0) this.wind = 0;
        else if (t < rise) this.wind = t / rise;
        else if (t < rise + hold) this.wind = 1;
        else if (t < rise + hold + fall) this.wind = 1 - (t - rise - hold) / fall;
        else this.wind = 0;
    }

    /** Nửa bề ngang màn hình đang thấy, theo đơn vị của node này. */
    private visibleHalfWidth(): number {
        const s = Math.abs(this.node.worldScale.x) || 1;
        return view.getVisibleSize().width / 2 / s;
    }

    /** Màn rộng hơn màn dọc gốc bao nhiêu lần (để giữ mật độ lá). */
    private widthFactor(): number {
        return Math.max(1, (this.visibleHalfWidth() * 2 + 40) / this.emitWidth);
    }

    private updateLeaves(dt: number): void {
        const rate = (this.leafRate + (this.gustLeafRate - this.leafRate) * this.wind) * this.widthFactor();
        this.emitAcc += rate * dt;
        while (this.emitAcc >= 1) {
            this.emitAcc -= 1;
            this.spawnLeaf(0);
        }
        for (let i = this.leaves.length - 1; i >= 0; i--) {
            const l = this.leaves[i];
            l.age += dt;
            const k = l.age / l.life;
            if (k >= 1) {
                l.node.active = false;
                this.pool.push(l);
                this.leaves.splice(i, 1);
                continue;
            }
            // nhiễu nhẹ (noise 0.35, tần số 0.6 của game gốc) + gió
            const nx = 35 * Math.sin(this.time * 3.77 + l.phase);
            const ny = 35 * Math.sin(this.time * 3.1 + l.phase * 1.7) * 0.5;
            const p = l.node.position;
            l.node.setPosition(p.x + (l.vx + nx + this.wind * this.gustWind) * dt, p.y + (l.vy + ny) * dt, 0);
            l.node.angle += l.spin * dt;
            // hiện dần 10% đầu, mờ dần từ 80%
            l.opacity.opacity = 255 * (k < 0.1 ? k / 0.1 : k > 0.8 ? (1 - k) / 0.2 : 1);
        }
    }

    /** `progress` > 0: sinh lá đã rơi được một đoạn (dùng để prewarm). */
    private spawnLeaf(progress: number): void {
        if (!this.leafTemplate || !this.leafLayer) return;
        let l = this.pool.pop();
        if (!l) {
            const node = instantiate(this.leafTemplate);
            node.setParent(this.leafLayer);
            const opacity = node.getComponent(UIOpacity) ?? node.addComponent(UIOpacity);
            l = { node, opacity, age: 0, life: 0, vx: 0, vy: 0, spin: 0, phase: 0 };
        }
        l.life = rand(4.5, 5.5);
        l.age = progress * l.life;
        l.vx = rand(-5, 25);
        l.vy = rand(-65, -45);
        l.spin = rand(-92, 92);
        l.phase = rand(0, Math.PI * 2);
        const sf = l.node.getComponent(Sprite)?.spriteFrame;
        const big = sf ? Math.max(sf.originalSize.width, sf.originalSize.height) : 64;
        const s = rand(this.leafSizeMin, this.leafSizeMax) / big;
        l.node.setScale(s, s, 1);
        l.node.angle = rand(0, 360);
        const half = Math.max(this.emitWidth / 2, this.visibleHalfWidth() + 20);
        l.node.setPosition(rand(-half, half) + l.vx * l.age, this.emitY + l.vy * l.age, 0);
        l.node.active = true;
        this.leaves.push(l);
    }

    private updateBranches(): void {
        const na = this.branchAngle.length || 1;
        const ns = this.branchSpeed.length || 1;
        this.branches.forEach((b, i) => {
            if (!b) return;
            const kind = this.kindOf(b, i);
            const a = this.branchAngle[kind % na] ?? 2;
            const w = (this.branchSpeed[kind % ns] ?? 1) * 2;
            const ph = i * 1.3;
            const sway = a * Math.sin(this.time * w + ph) + a * 0.35 * Math.sin(this.time * w * 2.7 + ph);
            const gust = this.wind * (6 + 1.2 * Math.sin(this.time * 9 + i));
            b.angle = this.baseAngles[i] + sway - gust * Math.sign(b.scale.x || 1);
        });
    }

    /** Branch_0* dùng thông số thứ 0, Branch_1* thông số thứ 1... theo tên; không có số thì theo thứ tự. */
    private kindOf(b: Node, i: number): number {
        const m = /Branch_(\d+)/.exec(b.name);
        return m ? Number(m[1]) : i;
    }

    private updateClouds(dt: number): void {
        const wrap = this.cloudWrap;
        this.clouds.forEach((c, i) => {
            if (!c) return;
            let x = c.position.x + (this.cloudSpeeds[i] + this.wind * 20) * dt;
            if (x > wrap) x -= wrap * 2;
            c.setPosition(x, c.position.y, c.position.z);
        });
    }
}
