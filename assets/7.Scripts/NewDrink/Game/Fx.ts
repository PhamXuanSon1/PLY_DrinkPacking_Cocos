import { _decorator, Camera, Color, Component, Material, MotionStreak, Node, SpriteFrame, Texture2D, tween, UITransform, Vec3, view } from 'cc';
import { backOut, clamp01, cubicOut, jump, kill, lerp, linear, punchScale, quadIn, quadOut, randRange, sineOut, tw } from './Tw';
import { makeSprite, newNode, setAlpha, sfx, FxType, spriteCenterWorld, U } from './Kit';
import { heartsFx, HitStop, puffFx, splashFx, starBurst, twinkleFx } from './FxPresets';
import { FxBounds, DoneWords } from './DoneWords';
import { ComboEdge } from './ComboEdge';
import { Cup } from './Cup';
const { ccclass, property } = _decorator;

/** Một vật đang bay có rải hạt lấp lánh theo quãng đường (ly giao khách). */
interface TwinkleTrail { node: Node; last: Vec3; acc: number; }

/**
 * DemoFx (port DrinkFx đầy đủ): topping bay có vệt màu, giọt bắn ở miệng ly, bụi khi lấy một phần ô, ly bay (DOJump),
 * ly hoàn thành bật lên + flash trắng + glow + 2 vòng sáng + sao nổ + hit-stop, chữ khen / combo + viền combo mép màn,
 * ly giao khách có vệt hồng lấp lánh, tim khi khách nhận đủ món.
 * Node này nằm dưới Board (cùng hệ px), vẽ trên bàn chơi. Hằng số khoảng cách = unit gốc × U (U = 100 px Board).
 *
 * Ai gọi: Board (topping bay vào ly / khay, bụi, giọt bắn, ly hoàn thành, ly từ băng chuyền bay vào trạm),
 * Serve (ly bay tới chỗ chờ / tới khách, vệt hồng), Customers (tim).
 * Gọi ra: FxPresets (các hệ hạt + HitStop), DoneWords (chữ khen / combo), ComboEdge (viền combo mép màn), Cup (đổi sang ly thành phẩm).
 * Mọi vật bay / hạt tạo mới làm con của node này rồi tự huỷ khi xong (không pool).
 */
@ccclass('Fx')
export class Fx extends Component {
    // ----- Tham chiếu: chữ khen, viền combo, camera, material -----
    @property({ type: DoneWords, tooltip: 'Component chữ khen / số combo hiện khi xong một ly' }) words: DoneWords | null = null;
    @property({ type: ComboEdge, tooltip: 'Component viền sáng mép màn khi có combo (chạy sau comboFxDelay)' }) combo: ComboEdge | null = null;
    @property({ type: Camera, tooltip: 'Camera vẽ bàn chơi (tính mép màn cho chữ khen / viền combo); trống thì dùng khung thiết kế' }) camera: Camera | null = null;
    @property({ type: Material, tooltip: 'SpriteSolid.mtl: vẽ flash trắng đặc theo alpha của ly thành phẩm; trống thì không có flash' }) solidMaterial: Material | null = null;

    // ----- Sprite dùng cho hiệu ứng (trống thì bỏ qua hiệu ứng tương ứng) -----
    @property({ type: SpriteFrame, tooltip: 'Texture dải vệt (MotionStreak) sau topping bay và ly giao khách' }) ribbon: SpriteFrame | null = null;
    @property({ type: SpriteFrame, tooltip: 'Giọt nước bắn lên ở miệng ly khi topping rơi vào (tô màu topping)' }) droplet: SpriteFrame | null = null;
    @property({ type: SpriteFrame, tooltip: 'Chấm tròn: sương trắng ở miệng ly và bụi khi lấy một phần ô lane' }) dot: SpriteFrame | null = null;
    @property({ type: SpriteFrame, tooltip: 'Hạt lấp lánh: rải theo vệt ly giao khách và trộn vào chùm sao nổ' }) sparkle: SpriteFrame | null = null;
    @property({ type: SpriteFrame, tooltip: 'Ngôi sao trong chùm sao nổ khi ly hoàn thành' }) star: SpriteFrame | null = null;
    @property({ type: SpriteFrame, tooltip: 'Vòng sáng phóng to quanh ly hoàn thành (2 vòng)' }) ring: SpriteFrame | null = null;
    @property({ type: SpriteFrame, tooltip: 'Quầng sáng phía sau ly hoàn thành' }) glow: SpriteFrame | null = null;
    @property({ type: [SpriteFrame], tooltip: 'Các sprite tim (đỏ / hồng); mỗi lượt chọn 1 sprite, không trùng lượt trước' }) heartFrames: SpriteFrame[] = [];

    // ----- Mưa tiền: khách VIP nhận đủ món -----
    @property({ type: [SpriteFrame], group: 'Mưa tiền', tooltip: 'Sprite đồng xu / tiền rơi khi khách VIP nhận đủ món (mỗi đồng chọn ngẫu nhiên 1 sprite); trống = không có mưa tiền' }) coinFrames: SpriteFrame[] = [];
    @property({ group: 'Mưa tiền', tooltip: 'Số đồng xu rơi trong một lần mưa tiền' }) coinRainCount = 90;
    @property({ group: 'Mưa tiền', tooltip: 'Các đồng xu bắt đầu rơi rải rác trong khoảng thời gian này (giây)' }) coinRainSpread = 2.2;
    @property({ group: 'Mưa tiền', tooltip: 'Thời gian một đồng rơi từ mép trên xuống mép dưới màn hình (giây): x = nhanh nhất, y = chậm nhất' }) coinFallTime = new Vec3(1.43, 2.21, 0);
    @property({ group: 'Mưa tiền', tooltip: 'Bề ngang đồng xu (px Board): x = nhỏ nhất, y = lớn nhất' }) coinSize = new Vec3(34, 54, 0);
    @property({ group: 'Mưa tiền', tooltip: 'Số vòng lật (xoay quanh trục dọc) mỗi giây của đồng xu: x = chậm nhất, y = nhanh nhất' }) coinFlipRate = new Vec3(1.2, 2.6, 0);
    @property({ group: 'Mưa tiền', tooltip: 'Đồng xu lắc ngang tối đa bao nhiêu khi rơi (px Board)' }) coinSway = 22;

    // ----- Thời gian bay theo quãng đường (topping và ly) -----
    @property({ tooltip: 'Thời gian bay khi rất gần (giây); bay xa hơn thì nội suy dần lên flyFarDuration' }) flyNearDuration = 0.28;
    @property({ tooltip: 'Thời gian bay khi xa từ flyFarDistance trở lên (giây)' }) flyFarDuration = 0.47;
    @property({ tooltip: 'Quãng bay (px Board) đạt thời gian tối đa flyFarDuration; mặc định 9 unit = 900 px' }) flyFarDistance = 9 * U;
    @property({ tooltip: 'Số mũ đường cong thời gian theo quãng (<1: quãng ngắn đã tăng nhanh; 1: tuyến tính)' }) flyDistancePower = 0.5;
    // ----- Cung nhảy của ly bay (flyTile, DOJump) -----
    @property({ tooltip: 'Độ cao cung nhảy = quãng bay × hệ số này (rồi kẹp trong jumpPowerMin..Max)' }) jumpPowerRatio = 0.35;
    @property({ tooltip: 'Độ cao cung nhảy tối thiểu (px Board)' }) jumpPowerMin = 0.6 * U;
    @property({ tooltip: 'Độ cao cung nhảy tối đa (px Board)' }) jumpPowerMax = 1.8 * U;
    @property({ tooltip: 'Độ nảy scale khi ly đáp (tỉ lệ so với scale hiện tại, 0.12 = phồng thêm 12%)' }) landPunch = 0.12;
    @property({ tooltip: 'Thời gian nảy khi ly đáp (giây)' }) landDuration = 0.22;
    // ----- Topping bay vào ly / khay -----
    @property({ tooltip: 'Khoảng trễ giữa các topping bay ra từ cùng một lần chạm (giây)' }) multiFlyStagger = 0.06;
    @property({ tooltip: 'Góc xoay của topping trong lúc bay (độ); chiều xoay theo hướng bay trái / phải' }) toppingFlySpin = 360;
    @property({ tooltip: 'Topping phóng to tối đa giữa đường bay (lần so với scale lúc xuất phát)' }) toppingFlyPop = 1.25;
    @property({ tooltip: 'Đỉnh cung bay nằm cao hơn miệng ly bao nhiêu (px Board) trước khi rơi thẳng vào ly' }) cupDropHeight = 0.5 * U;
    @property({ tooltip: 'Thời gian topping rơi từ đỉnh cung xuống miệng ly (giây)' }) cupDropDuration = 0.1;
    @property({ tooltip: 'Mỗi topping sau trong cùng lượt làm ly bè mạnh thêm bao nhiêu (hệ số nhân cộng thêm)' }) comboSquashStep = 0.25;
    @property({ tooltip: 'Số bậc tối đa của comboSquashStep (độ bè ly không tăng quá 1 + max × step)' }) comboSquashMax = 4;
    // ----- Vệt bay -----
    @property({ tooltip: 'Bề rộng vệt topping (unit gốc, 1 unit = 100 px Board)' }) toppingTrailWidth = 0.3;
    @property({ tooltip: 'Bề rộng vệt ly giao khách (unit gốc, 1 unit = 100 px Board)' }) drinkTrailWidth = 0.25;
    @property({ tooltip: 'Màu vệt ly giao khách (alpha bị ép về 230 khi vẽ)' }) drinkTrailColor = new Color(255, 217, 230, 255);
    // ----- Ly từ băng chuyền đáp vào trạm pha chế (arriveSquashNode) -----
    @property({ tooltip: 'Tỉ lệ bè khi ly đáp vào trạm (x ngang, y dọc; z bỏ qua)' }) arriveSquash = new Vec3(1.15, 0.85, 0);
    @property({ tooltip: 'Thời gian bè xuống khi ly đáp vào trạm (giây)' }) arriveSquashDuration = 0.08;
    @property({ tooltip: 'Thời gian bật về scale gốc sau khi bè (giây, OutBack)' }) arriveReleaseDuration = 0.22;
    // ----- Hit-stop và chuỗi ly hoàn thành -----
    @property({ tooltip: 'Thời gian khựng hình khi ly hoàn thành (giây thực)' }) hitStopDuration = 0.06;
    @property({ tooltip: 'Tốc độ timer gameplay trong lúc khựng (0–1; 0.05 = chậm 20 lần)' }) hitStopScale = 0.05;
    @property({ tooltip: 'Hai ly xong cách nhau không quá bấy nhiêu giây thì tính là chuỗi (vòng sáng to dần)' }) chainWindow = 0.3;
    @property({ tooltip: 'Mỗi bậc chuỗi làm vòng sáng / quầng sáng to thêm bao nhiêu (0.25 = +25%)' }) chainBoost = 0.25;
    @property({ tooltip: 'Trễ từ lúc hiện chữ combo tới lúc chạy viền combo mép màn (giây)' }) comboFxDelay = 0.3;
    // ----- Ly hoàn thành bật lên (playCompletePop) -----
    @property({ tooltip: 'Thời gian giữ ly tại chỗ sau cú nảy, trước khi bay đi giao (giây)' }) revealHold = 0.1;
    @property({ tooltip: 'Scale khi ly nén xuống trước khi bật (x ngang, y dọc)' }) squashScale = new Vec3(1.18, 0.8, 0);
    @property({ tooltip: 'Thời gian nén xuống (giây)' }) squashDuration = 0.1;
    @property({ tooltip: 'Ly bật lên cao bao nhiêu (px Board)' }) hopHeight = 0.4 * U;
    @property({ tooltip: 'Scale kéo dài khi ly bật lên đỉnh (x ngang, y dọc)' }) stretchScale = new Vec3(0.85, 1.2, 0);
    @property({ tooltip: 'Scale ngay lúc đổi sang ly thành phẩm ở đỉnh, rồi rơi về 1' }) swapScale = 1.2;
    @property({ tooltip: 'Thời gian bật lên đỉnh (giây)' }) hopDuration = 0.15;
    @property({ tooltip: 'Thời gian rơi từ đỉnh về chỗ cũ (giây)' }) dropDuration = 0.15;
    @property({ tooltip: 'Độ nảy scale khi rơi xuống (cộng vào scale 1; 0.1 = phồng 10%)' }) dropPunch = 0.1;
    @property({ tooltip: 'Thời gian nảy khi rơi xuống (giây)' }) dropPunchDuration = 0.16;
    // ----- Flash / vòng sáng / quầng sáng -----
    @property({ tooltip: 'Độ đậm flash trắng lúc đầu (0–1), mờ dần về 0' }) flashAlpha = 0.9;
    @property({ tooltip: 'Thời gian flash trắng mờ hết (giây)' }) flashDuration = 0.2;
    @property({ tooltip: 'Màu vòng sáng; alpha là độ đậm lúc bắt đầu' }) ringColor = new Color(255, 255, 255, 204);
    @property({ tooltip: 'Bề rộng vòng sáng so với bề rộng ly: x = lúc đầu, y = lúc cuối (z bỏ qua)' }) ringScale = new Vec3(0.4, 1.7, 0);
    @property({ tooltip: 'Thời gian vòng sáng phóng to và mờ hết (giây)' }) ringDuration = 0.35;
    @property({ tooltip: 'Vòng sáng thứ 2 (nhỏ hơn) chạy trễ sau vòng 1 bao lâu (giây)' }) ringDelay = 0.08;
    @property({ tooltip: 'Màu quầng sáng; alpha là độ đậm lúc bắt đầu' }) glowColor = new Color(255, 242, 179, 230);
    @property({ tooltip: 'Bề rộng quầng sáng so với bề rộng ly: x = lúc đầu, y = lúc cuối (z bỏ qua)' }) glowScale = new Vec3(1.4, 2.2, 0);
    @property({ tooltip: 'Thời gian quầng sáng phóng to và mờ hết (giây)' }) glowDuration = 0.45;

    private lastComplete = -10;
    private completeChain = 0;
    private time = 0;
    private hit = new HitStop();
    private twinkles: TwinkleTrail[] = [];
    private lastHeart = -1;
    /** Node hiệu ứng đang bám theo một node khác (ly hoàn thành bật lên trên trạm đang chạy theo băng). */
    private follows: { node: Node; target: Node; offset: Vec3 }[] = [];

    /** Khoảng trễ giữa các topping bay ra từ cùng một lần chạm (Board nhân với thứ tự topping). */
    get stagger() { return this.multiFlyStagger; }
    /** Hệ số độ bè của ly cho topping thứ `order` trong lượt (1, 1.25, 1.5... tối đa 1 + max × step); Cup.showTopping dùng. */
    comboSquash(order: number) { return 1 + Math.min(order, this.comboSquashMax) * this.comboSquashStep; }

    onLoad() {
        // DoneWords / ComboEdge cần khung màn hình theo toạ độ của chính chúng để không vẽ tràn mép.
        if (this.words) this.words.bounds = () => this.boundsIn(this.words!.node);
        if (this.combo) this.combo.bounds = () => this.boundsIn(this.combo!.node);
    }

    /** Đếm giờ thực (cho chuỗi ly), đếm hit-stop, và rải hạt lấp lánh theo quãng đường của các ly đang giao. */
    update(dt: number) {
        this.time += dt;
        this.hit.update(dt);
        this.syncFollows();
        const unitWorld = U * Math.abs(this.node.worldScale.x);
        for (let i = this.twinkles.length - 1; i >= 0; i--) {
            const t = this.twinkles[i];
            if (!t.node.isValid) { this.twinkles.splice(i, 1); continue; }
            const p = t.node.getWorldPosition();
            // 10 hạt lấp lánh cho mỗi unit quãng đường đã bay (rải theo quãng, không theo thời gian)
            t.acc += Vec3.distance(p, t.last) / unitWorld * 10;
            t.last.set(p);
            while (t.acc >= 1) { t.acc -= 1; this.twinkle(p); }
        }
    }

    /** Đặt từng node bám theo đích của nó (giữ nguyên độ lệch world lúc bắt đầu); node / đích đã huỷ thì bỏ. */
    private syncFollows() {
        const p = new Vec3();
        for (let i = this.follows.length - 1; i >= 0; i--) {
            const f = this.follows[i];
            if (!f.node.isValid || !f.target.isValid) { this.follows.splice(i, 1); continue; }
            f.node.setWorldPosition(Vec3.add(p, f.target.worldPosition, f.offset));
        }
    }

    /** Đổi điểm world sang toạ độ local của node Fx (px Board). */
    local(world: Vec3, out = new Vec3()) { return this.node.inverseTransformPoint(out, world); }
    /** đổi scale world sang scale local của node Fx */
    localScale(worldScale: number) { return worldScale / Math.max(1e-6, Math.abs(this.node.worldScale.x)); }

    /** Khung màn hình (world) theo camera; không có camera thì dùng khung thiết kế quanh node. */
    screenBounds(): FxBounds {
        if (!this.camera) {
            // khung thiết kế 562 × 1000 px quanh node, nhân scale world
            const p = this.node.getWorldPosition(), s = Math.abs(this.node.worldScale.x) || 1;
            return { minX: p.x - 281 * s, maxX: p.x + 281 * s, minY: p.y - 500 * s, maxY: p.y + 500 * s };
        }
        const vs = view.getVisibleSizeInPixel();
        const a = this.camera.screenToWorld(new Vec3(0, 0, 0), new Vec3());
        const b = this.camera.screenToWorld(new Vec3(vs.width, vs.height, 0), new Vec3());
        return { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) };
    }

    /** Khung màn hình trong toạ độ local của `n`. */
    boundsIn(n: Node): FxBounds {
        const w = this.screenBounds();
        const a = n.inverseTransformPoint(new Vec3(), new Vec3(w.minX, w.minY, 0));
        const b = n.inverseTransformPoint(new Vec3(), new Vec3(w.maxX, w.maxY, 0));
        return { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) };
    }

    /** Thời gian bay theo quãng `d` (px Board): nội suy flyNear..flyFar theo (d / flyFarDistance)^flyDistancePower. */
    private flyDuration(d: number) {
        return lerp(this.flyNearDuration, this.flyFarDuration, Math.pow(clamp01(d / this.flyFarDistance), this.flyDistancePower));
    }

    // ---------------------------------------------------------------- trail
    /** Gắn MotionStreak (vệt màu) làm con của vật bay; bề rộng tính theo unit gốc, đuôi tan trong 0.22 s. */
    private attachTrail(parent: Node, color: Color, widthUnits: number): MotionStreak {
        const n = newNode(parent, 'Trail');
        const ms = n.addComponent(MotionStreak);
        // MotionStreak đo theo world, nên đổi unit gốc sang px world theo scale hiện tại của Fx
        const unitWorld = U * Math.abs(this.node.worldScale.x);
        ms.fadeTime = 0.22;
        ms.minSeg = 0.02 * unitWorld;
        ms.stroke = widthUnits * unitWorld;
        ms.fastMode = false;
        if (this.ribbon) ms.texture = this.ribbon.texture as Texture2D;
        // alpha vệt luôn 230 (≈ 0.9), bỏ qua alpha của màu truyền vào
        const c = color.clone(); c.a = 230;
        ms.color = c;
        return ms;
    }

    /** ReleaseTrail: tách vệt khỏi vật bay, để đuôi tự tan rồi huỷ. */
    private releaseTrail(ms: MotionStreak | null) {
        if (!ms || !ms.isValid) return;
        const n = ms.node;
        const wp = n.getWorldPosition();
        // chuyển vệt sang làm con của Fx, giữ nguyên vị trí world, để vật bay bị huỷ không kéo vệt theo
        n.setParent(this.node);
        n.setWorldPosition(wp);
        // 0.35 s > fadeTime 0.22 s: đủ cho đuôi tan hết rồi mới huỷ
        this.scheduleOnce(() => { if (n.isValid) n.destroy(); }, 0.35);
    }

    // ---------------------------------------------------------------- topping bay
    /**
     * FlyTopping: topping từ ô lane / khay bay vào miệng ly (hoặc vào ô khay), kèm vệt màu topping.
     * @param frame sprite topping; fromWorld điểm xuất phát (world); worldScale scale world lúc xuất phát
     * @param tint màu vệt; target hàm trả điểm đích (world), được cập nhật trong lúc bay vào ly
     * @param delay trễ trước khi bay (giây); intoCup true = bay lên đỉnh trên miệng ly rồi rơi thẳng xuống
     * @param onLand gọi khi tới đích (node bay đã bị huỷ)
     */
    flyTopping(frame: SpriteFrame | null, fromWorld: Vec3, worldScale: number, tint: Color, target: () => Vec3, delay: number,
        intoCup: boolean, onLand: () => void) {
        const fly = newNode(this.node, 'FlyTopping');
        fly.setPosition(this.local(fromWorld));
        const s0 = this.localScale(worldScale);
        fly.setScale(s0, s0, 1);
        makeSprite(fly, frame, {});
        fly.active = false;
        const start = () => {
            fly.active = true;
            const trail = this.attachTrail(fly, tint, this.toppingTrailWidth);
            const from = fly.position.clone();
            const mouth = this.local(target());
            const dropHeight = intoCup ? this.cupDropHeight : 0;
            const apex = new Vec3(mouth.x, mouth.y + dropHeight, 0);
            const d = Vec3.distance(from, apex);
            const dur = this.flyDuration(d);
            const total = dur + (intoCup ? this.cupDropDuration : 0);
            // chiều xoay theo hướng bay ngang: sang phải thì xoay theo chiều kim đồng hồ (angle âm), sang trái thì ngược lại
            const spin = -Math.sign(apex.x - from.x || 1) * this.toppingFlySpin;
            const p = new Vec3();
            let released = false;
            tw(fly, total, raw => {
                if (intoCup) {
                    this.local(target(), mouth);
                    apex.set(mouth.x, mouth.y + dropHeight, 0);
                }
                const t = raw * total;
                // gốc: trail ngừng phát khi tới đỉnh cung, chỉ còn đuôi tan dần lúc rơi vào ly
                if (!released && t > dur) { released = true; this.releaseTrail(trail); }
                if (t <= dur) {
                    // ease khác nhau cho x (sineOut) và y (cubicOut) tạo thành đường cong
                    const u = t / dur;
                    p.set(lerp(from.x, apex.x, sineOut(u)), lerp(from.y, apex.y, cubicOut(u)), 0);
                } else {
                    const u = (t - dur) / this.cupDropDuration;
                    p.set(apex.x, lerp(apex.y, mouth.y, quadIn(u)), 0);
                }
                fly.setPosition(p);
                // scale: phồng tới toppingFlyPop trong 40% đầu của đoạn bay, sau đó thu về 0.6 lần lúc chạm đích
                const sa = 0.4 * dur;
                const s = t < sa ? lerp(s0, s0 * this.toppingFlyPop, quadOut(t / sa)) : lerp(s0 * this.toppingFlyPop, s0 * 0.6, quadIn((t - sa) / Math.max(1e-4, total - sa)));
                fly.setScale(s, s, 1);
                fly.angle = spin * cubicOut(raw);
            }).call(() => {
                if (!released) this.releaseTrail(trail);
                fly.destroy();
                onLand();
            }).start();
        };
        if (delay > 0) this.scheduleOnce(start, delay); else start();
    }

    // ---------------------------------------------------------------- ly bay (DOJump)
    /** FlyTile: node bay theo cung nhảy tới điểm world, scale -> endScale (local cha hiện tại); punch khi đáp nếu cần. */
    flyTile(node: Node, targetWorld: Vec3, endScale: Vec3, punchOnLand: boolean, onLand: () => void) {
        const parent = node.parent!;
        const to = parent.inverseTransformPoint(new Vec3(), targetWorld);
        const d = Vec3.distance(this.local(node.getWorldPosition()), this.local(targetWorld));
        const dur = this.flyDuration(d);
        // độ cao cung tính theo px Board, nhân ratio để đổi sang hệ toạ độ của node cha (node có thể không nằm dưới Fx)
        const ratio = Math.abs(this.node.worldScale.y / parent.worldScale.y);
        const power = Math.min(this.jumpPowerMax, Math.max(this.jumpPowerMin, d * this.jumpPowerRatio)) * ratio;
        kill(node);
        jump(node, to, power, dur, quadOut).start();
        tween(node).to(dur, { scale: endScale.clone() }, { easing: quadOut }).call(() => {
            if (punchOnLand) this.landPunchNode(node);
            onLand();
        }).start();
    }

    /** Nảy scale một lần khi đáp (landPunch × scale hiện tại, trong landDuration); dừng mọi tween đang chạy trên node. */
    landPunchNode(node: Node) {
        kill(node);
        const s = node.scale.clone();
        punchScale(node, new Vec3(s.x * this.landPunch, s.y * this.landPunch, 0), this.landDuration, s).start();
    }

    /** ArriveSquash: bè (1.15, 0.85) 0.08 s rồi bật về (OutBack 3). */
    arriveSquashNode(n: Node) {
        kill(n);
        const s = n.scale.clone();
        tween(n)
            .to(this.arriveSquashDuration, { scale: new Vec3(s.x * this.arriveSquash.x, s.y * this.arriveSquash.y, 1) }, { easing: quadOut })
            .to(this.arriveReleaseDuration, { scale: s }, { easing: backOut(3) }).start();
    }

    /** Ly giao khách có vệt hồng + lấp lánh. Trả về MotionStreak để endDrinkTrail tách ra khi tới nơi. */
    attachDrinkTrail(fly: Node): MotionStreak {
        const ms = this.attachTrail(fly, this.drinkTrailColor, this.drinkTrailWidth);
        this.twinkles.push({ node: fly, last: fly.getWorldPosition(), acc: 0 });
        return ms;
    }

    /** Ly giao tới nơi: ngừng rải lấp lánh và để vệt tự tan. */
    endDrinkTrail(ms: MotionStreak, fly: Node) {
        this.twinkles = this.twinkles.filter(t => t.node !== fly);
        this.releaseTrail(ms);
    }

    /** Một hạt lấp lánh tại điểm world (cần sprite sparkle). */
    private twinkle(atWorld: Vec3) {
        if (this.sparkle) twinkleFx(this.node, this.local(atWorld), this.sparkle);
    }

    // ---------------------------------------------------------------- hạt (FxPresets)
    /** P_ToppingSplash ở miệng ly. */
    splash(atWorld: Vec3, tint: Color) { splashFx(this.node, this.local(atWorld), tint, this.droplet, this.dot); }

    /** P_ToppingLaunch: radiusWorld là bán kính world. */
    puff(atWorld: Vec3, radiusWorld: number) {
        // puffFx nhận bán kính theo unit gốc, nên chia cho px world của 1 unit
        puffFx(this.node, this.local(atWorld), radiusWorld / Math.max(1e-6, U * Math.abs(this.node.worldScale.x)), this.dot);
    }

    /** DoneHearts: một sprite (đỏ / hồng) cho cả lượt 8 tim, không lặp màu của lượt trước. */
    hearts(atWorld: Vec3) {
        if (this.heartFrames.length === 0) return;
        let h = Math.floor(Math.random() * this.heartFrames.length);
        if (h === this.lastHeart && this.heartFrames.length > 1) h = (h + 1) % this.heartFrames.length;
        this.lastHeart = h;
        heartsFx(this.node, this.local(atWorld), this.heartFrames[h]);
    }

    /**
     * Mưa tiền (khách VIP nhận đủ món): coinRainCount đồng xu rơi từ trên mép màn hình xuống khắp bề ngang,
     * mỗi đồng xuất phát lệch giờ trong coinRainSpread giây, rơi nhanh dần, lật (scale X theo cos), lắc ngang,
     * mờ dần ở 15% cuối quãng rơi rồi tự huỷ. Vẽ trên bàn chơi (con của node Fx).
     */
    /** Thời gian một lần mưa tiền từ lúc gọi tới khi đồng xu cuối rơi khỏi màn (giây); 0 = không có mưa tiền. */
    get coinRainDuration(): number {
        if (!this.coinFrames.some(f => !!f) || this.coinRainCount <= 0) return 0;
        return Math.max(0, this.coinRainSpread) + Math.max(this.coinFallTime.x, this.coinFallTime.y);
    }

    coinRain() {
        const frames = this.coinFrames.filter(f => !!f);
        if (!frames.length || this.coinRainCount <= 0) return;
        const b = this.boundsIn(this.node);
        const layer = newNode(this.node, 'CoinRain');
        let left = this.coinRainCount;
        for (let i = 0; i < this.coinRainCount; i++) {
            const f = frames[Math.floor(Math.random() * frames.length)];
            const w = randRange(this.coinSize.x, this.coinSize.y);
            const h = w * f.originalSize.height / Math.max(1, f.originalSize.width);
            const sp = makeSprite(layer, f, { name: 'Coin', size: [w, h] });
            const n = sp.node;
            // rải đều theo bề ngang (chia ô + lệch ngẫu nhiên) để mưa phủ khắp màn, không dồn một chỗ
            const cell = (b.maxX - b.minX) / this.coinRainCount;
            const x0 = b.minX + cell * (i + Math.random());
            const y0 = b.maxY + h * randRange(0.6, 2.5), y1 = b.minY - h;
            const dur = randRange(this.coinFallTime.x, this.coinFallTime.y);
            const flip = randRange(this.coinFlipRate.x, this.coinFlipRate.y), phase = Math.random() * Math.PI * 2;
            const sway = randRange(-1, 1) * this.coinSway, swayRate = randRange(0.8, 1.6);
            const rot0 = randRange(-25, 25), spin = randRange(-90, 90);
            // chờ tới lượt rơi: đứng ngoài mép trên màn hình (không tắt node để tween vẫn chạy)
            n.setPosition(x0, y0, 0);
            tw(n, dur, e => {
                const t = e * dur;
                // rơi nhanh dần (quadIn nhẹ: nửa tuyến tính nửa bình phương)
                const k = 0.45 * e + 0.55 * e * e;
                n.setPosition(x0 + Math.sin(t * swayRate * Math.PI * 2 + phase) * sway, lerp(y0, y1, k), 0);
                // lật đồng xu quanh trục dọc: scale X theo |cos|, không về hẳn 0 để vẫn thấy cạnh xu
                n.setScale(Math.max(0.12, Math.abs(Math.cos(t * flip * Math.PI * 2 + phase))), 1, 1);
                n.angle = rot0 + spin * t;
                setAlpha(sp, e < 0.85 ? 1 : 1 - (e - 0.85) / 0.15);
            }, linear, randRange(0, this.coinRainSpread)).call(() => {
                n.destroy();
                if (--left <= 0 && layer.isValid) layer.destroy();
            }).start();
        }
    }

    /** SpawnFx (UIBurstEffect): chùm sao nổ tại điểm world (Board gọi khi trạm không có prefab ly, thay cho playCompletePop). */
    burst(atWorld: Vec3) { this.burstStars(atWorld); }

    /** UIBurstEffect trên canvas 1080×1920: 1 px canvas = 10/1920 unit = 1000/1920 px Board. */
    private burstStars(atWorld: Vec3, parent: Node = this.node) {
        const frames = [this.sparkle, this.star].filter(f => !!f) as SpriteFrame[];
        starBurst(parent, parent.inverseTransformPoint(new Vec3(), atWorld), frames, (10 / 1920) * U);
    }

    /** CreateFly: ly thành phẩm dạng sprite, cao `heightWorld`, tâm tại atWorld. */
    makeDrinkFly(frame: SpriteFrame | null, atWorld: Vec3, heightWorld: number): Node {
        const fly = newNode(this.node, 'FlyDrink');
        fly.setWorldPosition(atWorld);
        makeSprite(fly, frame, {});
        const h = (frame ? frame.originalSize.height : 1) * Math.abs(this.node.worldScale.y);
        const k = heightWorld / Math.max(1e-4, h);
        fly.setScale(k, k, 1);
        return fly;
    }

    // ---------------------------------------------------------------- ly hoàn thành
    /** PlayCupDone: chữ khen + combo (DoneWords), viền combo sau 0.3 s. */
    playCupDone(centerWorld: Vec3, color: Color) {
        const c = this.words ? this.words.play(centerWorld) : 0;
        if (c > 0 && this.combo) this.scheduleOnce(() => this.combo!.play(c, color), this.comboFxDelay);
    }

    /**
     * PlayCompletePop: ly đủ topping bật lên, đổi sang ly thành phẩm, flash/glow/ring/burst, rồi trả node Fly để giao.
     * Trình tự: nén (squash) -> bật lên + kéo dài (hop) -> reveal ở đỉnh -> rơi về (drop) + nảy -> giữ revealHold
     * -> chuyển node ly sang node FlyDrink mới và gọi onDone(fly). onCardOut gọi lúc reveal (Board cho thẻ món bay ra).
     * follow (tuỳ chọn, vd CupAnchor của trạm trên băng MixBelt): cả cú bật + vòng sáng / quầng sáng / sao bám theo node
     * này cho tới lúc ly bay đi, không bị bỏ lại khi trạm chạy tiếp.
     * Side effect: node ly bị đổi cha (sang PopAnchor/Pop rồi FlyDrink, giữ nguyên vị trí world).
     */
    playCompletePop(cup: Cup, onCardOut: () => void, onDone: (fly: Node) => void, follow: Node | null = null) {
        const cn = cup.node;
        // PopAnchor: gốc bám theo trạm (syncFollows); Pop bên trong lo nén / bật / rơi tương đối với gốc
        const anchor = newNode(this.node, 'PopAnchor');
        anchor.setWorldPosition(cn.getWorldPosition());
        if (follow) this.follows.push({ node: anchor, target: follow, offset: Vec3.subtract(new Vec3(), anchor.worldPosition, follow.worldPosition) });
        const pop = newNode(anchor, 'Pop');
        cn.setParent(pop, true);
        const p0 = pop.position.clone();
        const sq = this.squashScale, st = this.stretchScale;
        tween(pop)
            .to(this.squashDuration, { scale: new Vec3(sq.x, sq.y, 1) }, { easing: quadOut })
            .call(() => sfx(FxType.ItemJump))
            .to(this.hopDuration, { scale: new Vec3(st.x, st.y, 1), position: new Vec3(p0.x, p0.y + this.hopHeight, 0) }, { easing: quadOut })
            .call(() => this.reveal(cup, pop, onCardOut))
            .to(this.dropDuration, { position: p0.clone(), scale: new Vec3(1, 1, 1) }, { easing: quadIn })
            .then(punchScale(pop, new Vec3(this.dropPunch, this.dropPunch, 0), this.dropPunchDuration, new Vec3(1, 1, 1)))
            .delay(this.revealHold)
            .call(() => {
                const center = cup.done ? spriteCenterWorld(cup.done) : cn.getWorldPosition();
                const fly = newNode(this.node, 'FlyDrink');
                fly.setWorldPosition(center);
                cn.setParent(fly, true);
                pop.destroy();
                // vòng sáng / quầng sáng còn đang mờ dần trong PopAnchor: để chạy nốt rồi mới huỷ
                this.scheduleOnce(() => { if (anchor.isValid) anchor.destroy(); }, Math.max(this.glowDuration, this.ringDuration + this.ringDelay) + 0.1);
                onDone(fly);
            })
            .start();
    }

    /** Khoảnh khắc ở đỉnh cú bật: đổi sang ly thành phẩm, flash trắng, 2 vòng sáng + quầng sáng, 2 chùm sao, hit-stop. */
    private reveal(cup: Cup, pop: Node, onCardOut: () => void) {
        cup.showDone();
        const now = this.time;
        // NextChain: cộng dồn khi ly xong cách ly trước ≤ chainWindow, ngược lại về 0.
        this.completeChain = now - this.lastComplete <= this.chainWindow ? this.completeChain + 1 : 0;
        this.lastComplete = now;
        const boost = 1 + this.completeChain * this.chainBoost;
        sfx(FxType.ToggleTab);
        pop.setScale(this.swapScale, this.swapScale, 1);
        const done = cup.done;
        const center = done ? spriteCenterWorld(done) : cup.node.getWorldPosition();
        // w = bề rộng ly thành phẩm theo px Fx (không có sprite Done thì mặc định 1.2 unit)
        let w = 1.2 * U;
        if (done) {
            const dui = done.node.getComponent(UITransform)!;
            w = dui.width * Math.abs(done.node.worldScale.x) / Math.max(1e-6, Math.abs(this.node.worldScale.x));
            // Flash: bóng trắng đặc theo alpha của ly thành phẩm (M_SpriteFlash)
            if (this.solidMaterial && done.spriteFrame) {
                const f = makeSprite(done.node, done.spriteFrame, { name: 'Flash', size: [dui.width, dui.height], pivot: [dui.anchorX, dui.anchorY], material: this.solidMaterial });
                setAlpha(f, this.flashAlpha);
                tw(f.node, this.flashDuration, e => setAlpha(f, this.flashAlpha * (1 - e)), quadIn).call(() => f.node.destroy()).start();
            }
        }
        const idx = pop.getSiblingIndex();
        // vẽ trong cùng cha với Pop (PopAnchor) để bám theo trạm; anchor bị huỷ thì sao thứ 2 vẽ ở lớp Fx
        const parent = pop.parent ?? this.node;
        // Thứ tự vẽ như gốc: glow < ring < ly. Chèn cùng chỉ số: node chèn sau nằm dưới node chèn trước.
        if (this.ring) {
            this.grow(this.ring, center, w * this.ringScale.x, w * this.ringScale.y * boost, this.ringDuration, this.ringColor, idx, 0, parent);
            this.grow(this.ring, center, w * this.ringScale.x, w * this.ringScale.y * 0.7 * boost, this.ringDuration, this.ringColor, idx, this.ringDelay, parent);
        }
        if (this.glow) this.grow(this.glow, center, w * boost * this.glowScale.x, w * boost * this.glowScale.y, this.glowDuration, this.glowColor, idx, 0, parent);
        this.burstStars(center, parent);
        // chùm sao thứ 2 sau 0.08 s: cùng chỗ so với PopAnchor (trạm đã chạy tiếp một đoạn)
        const lc = parent.inverseTransformPoint(new Vec3(), center);
        this.scheduleOnce(() => {
            if (parent.isValid) this.burstStars(Vec3.transformMat4(new Vec3(), lc, parent.worldMatrix), parent);
        }, 0.08);
        onCardOut();
        // gọi cuối cùng: các tween vừa tạo ở trên (nằm dưới Board) cũng bị khựng theo
        this.hitStop();
    }

    /** Glow / Ring: phóng từ w0 -> w1 (bề rộng px Fx), mờ dần (InQuad), vẽ dưới ly. */
    private grow(frame: SpriteFrame, centerWorld: Vec3, w0: number, w1: number, dur: number, color: Color, sibling: number, delay: number, parent: Node = this.node) {
        // sprite kích thước 1×1 nên scale chính là bề rộng px (parent cùng scale với lớp Fx)
        const sp = makeSprite(parent, frame, { size: [1, 1], color: color.clone() });
        const n = sp.node;
        n.setPosition(parent.inverseTransformPoint(new Vec3(), centerWorld));
        n.setSiblingIndex(Math.max(0, sibling));
        n.setScale(w0, w0, 1);
        n.active = delay <= 0;
        const a0 = color.a / 255;
        const run = () => {
            n.active = true;
            tw(n, dur, raw => {
                const s = lerp(w0, w1, quadOut(raw));
                n.setScale(s, s, 1);
                setAlpha(sp, a0 * (1 - quadIn(raw)));
            }).call(() => n.destroy()).start();
        };
        if (delay > 0) this.scheduleOnce(run, delay); else run();
    }

    /** HitStop: dừng tween gameplay (dưới Board) + chậm scheduler trong 0.06 s thực. */
    hitStop() { this.hit.start(this.node.parent ?? this.node, this.hitStopScale, this.hitStopDuration); }

    /** Tắt node giữa lúc khựng thì trả tween và tốc độ scheduler về bình thường. */
    onDisable() { this.hit.end(); }
}
