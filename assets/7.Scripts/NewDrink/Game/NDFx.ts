import { _decorator, Camera, Color, Component, Material, MotionStreak, Node, SpriteFrame, Texture2D, tween, UITransform, Vec3, view } from 'cc';
import { backOut, clamp01, cubicOut, jump, kill, lerp, punchScale, quadIn, quadOut, sineOut, tw } from './NDTw';
import { makeSprite, newNode, setAlpha, sfx, FxType, spriteCenterWorld, U } from './NDKit';
import { heartsFx, HitStop, puffFx, splashFx, starBurst, twinkleFx } from './NDFxPresets';
import { FxBounds, NDDoneWords } from './NDDoneWords';
import { NDComboEdge } from './NDComboEdge';
import { NDCup } from './NDCup';
const { ccclass, property } = _decorator;

interface TwinkleTrail { node: Node; last: Vec3; acc: number; }

/**
 * DemoFx (port DrinkFx đầy đủ): topping bay có vệt màu, giọt bắn ở miệng ly, bụi khi lấy một phần ô, ly bay (DOJump),
 * ly hoàn thành bật lên + flash trắng + glow + 2 vòng sáng + sao nổ + hit-stop, chữ khen / combo + viền combo mép màn,
 * ly giao khách có vệt hồng lấp lánh, tim khi khách nhận đủ món.
 * Node này nằm dưới Board (cùng hệ px), vẽ trên bàn chơi. Hằng số khoảng cách = unit gốc × U.
 */
@ccclass('NDFx')
export class NDFx extends Component {
    @property(NDDoneWords) words: NDDoneWords | null = null;
    @property(NDComboEdge) combo: NDComboEdge | null = null;
    @property({ type: Camera, tooltip: 'camera vẽ bàn chơi (tính mép màn cho chữ khen / viền combo)' }) camera: Camera | null = null;
    @property({ type: Material, tooltip: 'SpriteSolid.mtl (flash trắng theo alpha ly)' }) solidMaterial: Material | null = null;
    @property(SpriteFrame) ribbon: SpriteFrame | null = null;
    @property(SpriteFrame) droplet: SpriteFrame | null = null;
    @property(SpriteFrame) dot: SpriteFrame | null = null;
    @property(SpriteFrame) sparkle: SpriteFrame | null = null;
    @property(SpriteFrame) star: SpriteFrame | null = null;
    @property(SpriteFrame) ring: SpriteFrame | null = null;
    @property(SpriteFrame) glow: SpriteFrame | null = null;
    @property([SpriteFrame]) heartFrames: SpriteFrame[] = [];
    @property flyNearDuration = 0.28;
    @property flyFarDuration = 0.47;
    @property flyFarDistance = 9 * U;
    @property flyDistancePower = 0.5;
    @property jumpPowerRatio = 0.35;
    @property jumpPowerMin = 0.6 * U;
    @property jumpPowerMax = 1.8 * U;
    @property landPunch = 0.12;
    @property landDuration = 0.22;
    @property multiFlyStagger = 0.06;
    @property toppingFlySpin = 360;
    @property toppingFlyPop = 1.25;
    @property cupDropHeight = 0.5 * U;
    @property cupDropDuration = 0.1;
    @property comboSquashStep = 0.25;
    @property comboSquashMax = 4;
    @property({ tooltip: 'bề rộng vệt topping (unit gốc)' }) toppingTrailWidth = 0.3;
    @property({ tooltip: 'bề rộng vệt ly giao khách (unit gốc)' }) drinkTrailWidth = 0.25;
    @property drinkTrailColor = new Color(255, 217, 230, 255);
    @property arriveSquash = new Vec3(1.15, 0.85, 0);
    @property arriveSquashDuration = 0.08;
    @property arriveReleaseDuration = 0.22;
    @property hitStopDuration = 0.06;
    @property hitStopScale = 0.05;
    @property chainWindow = 0.3;
    @property chainBoost = 0.25;
    @property comboFxDelay = 0.3;
    @property revealHold = 0.1;
    @property squashScale = new Vec3(1.18, 0.8, 0);
    @property squashDuration = 0.1;
    @property hopHeight = 0.4 * U;
    @property stretchScale = new Vec3(0.85, 1.2, 0);
    @property swapScale = 1.2;
    @property hopDuration = 0.15;
    @property dropDuration = 0.15;
    @property dropPunch = 0.1;
    @property dropPunchDuration = 0.16;
    @property flashAlpha = 0.9;
    @property flashDuration = 0.2;
    @property ringColor = new Color(255, 255, 255, 204);
    @property ringScale = new Vec3(0.4, 1.7, 0);
    @property ringDuration = 0.35;
    @property ringDelay = 0.08;
    @property glowColor = new Color(255, 242, 179, 230);
    @property glowScale = new Vec3(1.4, 2.2, 0);
    @property glowDuration = 0.45;

    private lastComplete = -10;
    private completeChain = 0;
    private time = 0;
    private hit = new HitStop();
    private twinkles: TwinkleTrail[] = [];
    private lastHeart = -1;

    get stagger() { return this.multiFlyStagger; }
    comboSquash(order: number) { return 1 + Math.min(order, this.comboSquashMax) * this.comboSquashStep; }

    onLoad() {
        if (this.words) this.words.bounds = () => this.boundsIn(this.words!.node);
        if (this.combo) this.combo.bounds = () => this.boundsIn(this.combo!.node);
    }

    update(dt: number) {
        this.time += dt;
        this.hit.update(dt);
        const unitWorld = U * Math.abs(this.node.worldScale.x);
        for (let i = this.twinkles.length - 1; i >= 0; i--) {
            const t = this.twinkles[i];
            if (!t.node.isValid) { this.twinkles.splice(i, 1); continue; }
            const p = t.node.getWorldPosition();
            t.acc += Vec3.distance(p, t.last) / unitWorld * 10;
            t.last.set(p);
            while (t.acc >= 1) { t.acc -= 1; this.twinkle(p); }
        }
    }

    local(world: Vec3, out = new Vec3()) { return this.node.inverseTransformPoint(out, world); }
    /** đổi scale world sang scale local của node Fx */
    localScale(worldScale: number) { return worldScale / Math.max(1e-6, Math.abs(this.node.worldScale.x)); }

    /** Khung màn hình (world) theo camera; không có camera thì dùng khung thiết kế quanh node. */
    screenBounds(): FxBounds {
        if (!this.camera) {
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

    private flyDuration(d: number) {
        return lerp(this.flyNearDuration, this.flyFarDuration, Math.pow(clamp01(d / this.flyFarDistance), this.flyDistancePower));
    }

    // ---------------------------------------------------------------- trail
    private attachTrail(parent: Node, color: Color, widthUnits: number): MotionStreak {
        const n = newNode(parent, 'Trail');
        const ms = n.addComponent(MotionStreak);
        const unitWorld = U * Math.abs(this.node.worldScale.x);
        ms.fadeTime = 0.22;
        ms.minSeg = 0.02 * unitWorld;
        ms.stroke = widthUnits * unitWorld;
        ms.fastMode = false;
        if (this.ribbon) ms.texture = this.ribbon.texture as Texture2D;
        const c = color.clone(); c.a = 230;
        ms.color = c;
        return ms;
    }

    /** ReleaseTrail: tách vệt khỏi vật bay, để đuôi tự tan rồi huỷ. */
    private releaseTrail(ms: MotionStreak | null) {
        if (!ms || !ms.isValid) return;
        const n = ms.node;
        const wp = n.getWorldPosition();
        n.setParent(this.node);
        n.setWorldPosition(wp);
        this.scheduleOnce(() => { if (n.isValid) n.destroy(); }, 0.35);
    }

    // ---------------------------------------------------------------- topping bay
    /** FlyTopping: topping từ ô lane / khay bay vào miệng ly (hoặc vào ô khay), kèm vệt màu topping. */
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
            const apex = intoCup ? new Vec3(mouth.x, mouth.y + this.cupDropHeight, 0) : mouth.clone();
            const d = Vec3.distance(from, apex);
            const dur = this.flyDuration(d);
            const total = dur + (intoCup ? this.cupDropDuration : 0);
            const spin = -Math.sign(apex.x - from.x || 1) * this.toppingFlySpin;
            const p = new Vec3();
            let released = false;
            tw(fly, total, raw => {
                const t = raw * total;
                // gốc: trail ngừng phát khi tới đỉnh cung, chỉ còn đuôi tan dần lúc rơi vào ly
                if (!released && t > dur) { released = true; this.releaseTrail(trail); }
                if (t <= dur) {
                    const u = t / dur;
                    p.set(lerp(from.x, apex.x, sineOut(u)), lerp(from.y, apex.y, cubicOut(u)), 0);
                } else {
                    const u = (t - dur) / this.cupDropDuration;
                    p.set(apex.x, lerp(apex.y, mouth.y, quadIn(u)), 0);
                }
                fly.setPosition(p);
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
        const ratio = Math.abs(this.node.worldScale.y / parent.worldScale.y);
        const power = Math.min(this.jumpPowerMax, Math.max(this.jumpPowerMin, d * this.jumpPowerRatio)) * ratio;
        kill(node);
        jump(node, to, power, dur, quadOut).start();
        tween(node).to(dur, { scale: endScale.clone() }, { easing: quadOut }).call(() => {
            if (punchOnLand) this.landPunchNode(node);
            onLand();
        }).start();
    }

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

    /** Ly giao khách có vệt hồng + lấp lánh. */
    attachDrinkTrail(fly: Node): MotionStreak {
        const ms = this.attachTrail(fly, this.drinkTrailColor, this.drinkTrailWidth);
        this.twinkles.push({ node: fly, last: fly.getWorldPosition(), acc: 0 });
        return ms;
    }

    endDrinkTrail(ms: MotionStreak, fly: Node) {
        this.twinkles = this.twinkles.filter(t => t.node !== fly);
        this.releaseTrail(ms);
    }

    private twinkle(atWorld: Vec3) {
        if (this.sparkle) twinkleFx(this.node, this.local(atWorld), this.sparkle);
    }

    // ---------------------------------------------------------------- hạt (NDFxPresets)
    /** P_ToppingSplash ở miệng ly. */
    splash(atWorld: Vec3, tint: Color) { splashFx(this.node, this.local(atWorld), tint, this.droplet, this.dot); }

    /** P_ToppingLaunch: radiusWorld là bán kính world. */
    puff(atWorld: Vec3, radiusWorld: number) {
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

    /** SpawnFx (UIBurstEffect) */
    burst(atWorld: Vec3) { this.burstStars(atWorld); }

    /** UIBurstEffect trên canvas 1080×1920: 1 px canvas = 10/1920 unit = 1000/1920 px Board. */
    private burstStars(atWorld: Vec3) {
        const frames = [this.sparkle, this.star].filter(f => !!f) as SpriteFrame[];
        starBurst(this.node, this.local(atWorld), frames, (10 / 1920) * U);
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
    /** PlayCupDone: chữ khen + combo (NDDoneWords), viền combo sau 0.3 s. */
    playCupDone(centerWorld: Vec3, color: Color) {
        const c = this.words ? this.words.play(centerWorld) : 0;
        if (c > 0 && this.combo) this.scheduleOnce(() => this.combo!.play(c, color), this.comboFxDelay);
    }

    /** PlayCompletePop: ly đủ topping bật lên, đổi sang ly thành phẩm, flash/glow/ring/burst, rồi trả node Fly để giao. */
    playCompletePop(cup: NDCup, onCardOut: () => void, onDone: (fly: Node) => void) {
        const cn = cup.node;
        const pop = newNode(this.node, 'Pop');
        pop.setWorldPosition(cn.getWorldPosition());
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
                onDone(fly);
            })
            .start();
    }

    private reveal(cup: NDCup, pop: Node, onCardOut: () => void) {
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
        // Thứ tự vẽ như gốc: glow < ring < ly. Chèn cùng chỉ số: node chèn sau nằm dưới node chèn trước.
        if (this.ring) {
            this.grow(this.ring, center, w * this.ringScale.x, w * this.ringScale.y * boost, this.ringDuration, this.ringColor, idx, 0);
            this.grow(this.ring, center, w * this.ringScale.x, w * this.ringScale.y * 0.7 * boost, this.ringDuration, this.ringColor, idx, this.ringDelay);
        }
        if (this.glow) this.grow(this.glow, center, w * boost * this.glowScale.x, w * boost * this.glowScale.y, this.glowDuration, this.glowColor, idx, 0);
        this.burstStars(center);
        this.scheduleOnce(() => this.burstStars(center), 0.08);
        onCardOut();
        this.hitStop();
    }

    /** Glow / Ring: phóng từ w0 -> w1 (bề rộng px Fx), mờ dần (InQuad), vẽ dưới ly. */
    private grow(frame: SpriteFrame, centerWorld: Vec3, w0: number, w1: number, dur: number, color: Color, sibling: number, delay: number) {
        const sp = makeSprite(this.node, frame, { size: [1, 1], color: color.clone() });
        const n = sp.node;
        n.setPosition(this.local(centerWorld));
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

    onDisable() { this.hit.end(); }
}
