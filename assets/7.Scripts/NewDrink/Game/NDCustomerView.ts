import { _decorator, Color, Component, Node, Sprite, Tween, tween, UITransform, Vec3 } from 'cc';
import { backOut, Ease, lerp, quadOut, sineIn, sineOut, tw } from './NDTw';
import { lerpColor, tintTree } from './NDKit';
const { ccclass, property } = _decorator;

export enum Mood { Normal, Happy, Angry }
const TAG_ANIM = 7201, TAG_WALK = 7202, TAG_TINT = 7203, TAG_MOOD = 7204;

/**
 * CustomerVisual (port CustomerView) cho prefab Customer_* của project: body + faceNormal/faceHappy/faceAngry
 * (nối theo tên nếu chưa gán). Tint, thở idle, nhún khi nhận món / nói, bước đi.
 */
@ccclass('NDCustomerView')
export class NDCustomerView extends Component {
    @property(Sprite) body: Sprite | null = null;
    @property(Node) faceNormal: Node | null = null;
    @property(Node) faceHappy: Node | null = null;
    @property(Node) faceAngry: Node | null = null;
    @property({ tooltip: 'giới tính cho giọng: 1 = nam, 2 = nữ, 0 = lấy theo customers.json của NDCustomers' }) gender = 0;
    @property({ tooltip: 'tint cả người khi giận nếu prefab không có mặt giận riêng (faceAngry trùng faceNormal)' }) angryTint = new Color(255, 160, 150, 255);
    @property({ tooltip: 'luôn tint đỏ khi giận, kể cả khi có mặt giận riêng' }) angryTintAlways = false;
    @property angryTintDuration = 0.2;
    @property idleScaleAmount = 0.02;
    @property idleScaleDuration = 0.3;

    baseScale = new Vec3(1, 1, 1);
    mood = Mood.Normal;
    animating = false;
    private tint = new Color(255, 255, 255, 255);
    private moodMul = new Color(255, 255, 255, 255);

    onLoad() { this.wire(); }

    wire() {
        const find = (name: string) => {
            let hit: Node | null = null;
            this.node.walk(n => { if (!hit && n.name === name) hit = n; });
            return hit as Node | null;
        };
        if (!this.body) this.body = find('body')?.getComponent(Sprite) ?? null;
        if (!this.faceNormal) this.faceNormal = find('faceNormal');
        if (!this.faceHappy) this.faceHappy = find('faceHappy');
        if (!this.faceAngry) this.faceAngry = find('faceAngry');
    }

    setMood(m: Mood) {
        this.mood = m;
        if (this.faceNormal) this.faceNormal.active = m === Mood.Normal;
        if (this.faceHappy) this.faceHappy.active = m === Mood.Happy;
        if (this.faceAngry) this.faceAngry.active = m === Mood.Angry;
        const want = m === Mood.Angry && (this.angryTintAlways || !this.hasArt(this.faceAngry)) ? this.angryTint : Color.WHITE;
        if (!want.equals(this.moodMul)) {
            const from = this.moodMul.clone(), to = want.clone();
            Tween.stopAllByTag(TAG_MOOD, this.node);
            tw(this.node, this.angryTintDuration, e => { this.moodMul = lerpColor(from, to, e); this.apply(); }, quadOut).tag(TAG_MOOD).start();
        }
    }

    /** Mặt cảm xúc có art riêng (khác faceNormal)? Lady / Gentlemen gốc không có. */
    private hasArt(face: Node | null): boolean {
        const a = face?.getComponent(Sprite)?.spriteFrame, n = this.faceNormal?.getComponent(Sprite)?.spriteFrame;
        return !!a && a !== n;
    }

    private apply() {
        const t = this.tint, m = this.moodMul;
        tintTree(this.node, new Color(t.r * m.r / 255, t.g * m.g / 255, t.b * m.b / 255, t.a));
    }

    setTint(c: Color) {
        Tween.stopAllByTag(TAG_TINT, this.node);
        this.tint = c.clone();
        this.apply();
    }

    /** DOTint: đổi tint dần (OutQuad). */
    tintTo(c: Color, dur: number) {
        Tween.stopAllByTag(TAG_TINT, this.node);
        const from = this.tint.clone(), to = c.clone();
        tw(this.node, dur, e => { this.tint = lerpColor(from, to, e); this.apply(); }, quadOut).tag(TAG_TINT).start();
    }

    killTint() { Tween.stopAllByTag(TAG_TINT, this.node); }
    setBaseScale(s: Vec3) { this.baseScale = s.clone(); }

    stopAnim() {
        Tween.stopAllByTag(TAG_ANIM, this.node);
        this.animating = false;
        this.node.setScale(this.baseScale);
    }

    /** Thở: (1.02, 0.98) ↔ (0.98, 1.02), mỗi đoạn 0.3 s. */
    playIdle() {
        this.stopAnim();
        this.animating = true;
        const b = this.baseScale, a = this.idleScaleAmount, d = this.idleScaleDuration;
        tween(this.node)
            .to(d, { scale: new Vec3(b.x * (1 + a), b.y * (1 - a), 1) }, { easing: sineOut })
            .to(d, { scale: b.clone() }, { easing: sineIn })
            .to(d, { scale: new Vec3(b.x * (1 - a), b.y * (1 + a), 1) }, { easing: sineOut })
            .to(d, { scale: b.clone() }, { easing: sineIn })
            .union().repeatForever().tag(TAG_ANIM).start();
    }

    /** Nhún giục: mỗi nhịp phình ngang rồi dọc, cuối về base (OutBack), xong thì thở lại. */
    playUrge(beats: number, amount: number, duration: number) {
        this.stopAnim();
        this.animating = true;
        const b = this.baseScale, h = duration / 2;
        let t = tween(this.node);
        for (let i = 0; i < beats; i++) {
            t = t.to(h, { scale: new Vec3(b.x * (1 + amount), b.y * (1 - amount), 1) }, { easing: quadOut })
                .to(h, { scale: new Vec3(b.x * (1 - amount), b.y * (1 + amount), 1) }, { easing: quadOut });
        }
        t.to(h, { scale: b.clone() }, { easing: backOut() }).call(() => this.playIdle()).tag(TAG_ANIM).start();
    }

    /** Walk: vị trí theo ease, scale theo OutSine trong scaleAt đầu, mỗi bước phình ngang stepSquash. */
    walk(to: Vec3, scaleTo: Vec3, duration: number, ease: Ease, scaleAt: number, stepDuration: number, stepSquash: number, done?: () => void) {
        Tween.stopAllByTag(TAG_WALK, this.node);
        if (this.animating) this.stopAnim();
        const from = this.node.position.clone(), s0 = this.node.scale.clone();
        const steps = Math.max(1, Math.round(duration / stepDuration));
        const p = new Vec3();
        tw(this.node, duration, raw => {
            const e = ease(raw);
            p.set(lerp(from.x, to.x, e), lerp(from.y, to.y, e), 0);
            this.node.setPosition(p);
            const sk = sineOut(Math.min(1, raw / scaleAt));
            const bob = Math.sin(raw * steps * Math.PI), k = stepSquash * bob * bob;
            this.node.setScale(lerp(s0.x, scaleTo.x, sk) * (1 + k), lerp(s0.y, scaleTo.y, sk) * (1 - k), 1);
        }).call(() => done && done()).tag(TAG_WALK).start();
    }

    stopWalk() { Tween.stopAllByTag(TAG_WALK, this.node); }

    /** Bounds world của thân. */
    bodyBounds(): { cx: number; cy: number; w: number; h: number; minX: number; maxY: number } {
        const n = this.body ? this.body.node : this.node;
        const ui = n.getComponent(UITransform);
        const wm = n.worldScale;
        const w = (ui ? ui.width : 0) * Math.abs(wm.x), h = (ui ? ui.height : 0) * Math.abs(wm.y);
        const p = n.getWorldPosition();
        const minX = p.x - (ui ? ui.anchorX : 0.5) * w, minY = p.y - (ui ? ui.anchorY : 0) * h;
        return { cx: minX + w / 2, cy: minY + h / 2, w, h, minX, maxY: minY + h };
    }

    onDisable() { Tween.stopAllByTarget(this.node); this.moodMul.set(255, 255, 255, 255); }
}
