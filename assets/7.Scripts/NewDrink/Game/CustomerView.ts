import { _decorator, Color, Component, Node, Sprite, Tween, tween, UITransform, Vec3 } from 'cc';
import { backOut, Ease, lerp, quadOut, sineIn, sineOut, tw } from './Tw';
import { lerpColor, tintTree } from './Kit';
const { ccclass, property } = _decorator;

/** Nét mặt khách: thường / vui (vừa nhận món, đủ món) / giận (chờ lâu). */
export enum Mood { Normal, Happy, Angry }
// tag riêng cho từng loại tween để dừng loại này không ảnh hưởng loại kia (vd. đổi tint không cắt bước đi)
const TAG_ANIM = 7201, TAG_WALK = 7202, TAG_TINT = 7203, TAG_MOOD = 7204;

/**
 * CustomerVisual (port CustomerView) cho prefab Customer_* của project: body + faceNormal/faceHappy/faceAngry
 * (nối theo tên nếu chưa gán). Tint, thở idle, nhún khi nhận món / nói, bước đi.
 * Gắn trên node gốc của prefab khách (Customers tự addComponent nếu prefab chưa có). Chỉ lo hiển thị:
 * Customers điều khiển đi / tint / mặt, Chat gọi qua Customers.speak.
 * Màu cuối cùng = tint chỗ đứng (setTint / tintTo) × hệ số cảm xúc (angryTint khi giận), tô cho cả cây node.
 */
@ccclass('CustomerView')
export class CustomerView extends Component {
    @property({ type: Sprite, tooltip: 'Sprite thân khách, dùng để đo khung (bodyBounds); trống = tự tìm node tên "body"' }) body: Sprite | null = null;
    @property({ type: Node, tooltip: 'Mặt thường; trống = tự tìm node tên "faceNormal"' }) faceNormal: Node | null = null;
    @property({ type: Node, tooltip: 'Mặt vui (nhận món); trống = tự tìm node tên "faceHappy"' }) faceHappy: Node | null = null;
    @property({ type: Node, tooltip: 'Mặt giận (chờ lâu); trống = tự tìm node tên "faceAngry"' }) faceAngry: Node | null = null;
    @property({ tooltip: 'Giới tính cho giọng: 1 = nam, 2 = nữ, 0 = lấy theo customers.json của Customers' }) gender = 0;
    @property({ tooltip: 'Màu tint cả người khi giận nếu prefab không có mặt giận riêng (faceAngry trùng hình faceNormal)' }) angryTint = new Color(255, 160, 150, 255);
    @property({ tooltip: 'Luôn tint đỏ khi giận, kể cả khi prefab có mặt giận riêng' }) angryTintAlways = false;
    @property({ tooltip: 'Thời gian chuyển sang / bỏ màu giận (giây)' }) angryTintDuration = 0.2;
    @property({ tooltip: 'Biên độ thở idle (tỉ lệ scale, 0.02 = phình / co 2%)' }) idleScaleAmount = 0.02;
    @property({ tooltip: 'Thời gian mỗi đoạn thở idle (giây); một chu kỳ = 4 đoạn' }) idleScaleDuration = 0.3;

    /** scale gốc tại chỗ đứng; mọi anim nhún / thở dao động quanh giá trị này */
    baseScale = new Vec3(1, 1, 1);
    mood = Mood.Normal;
    /** đang chạy anim thở / nhún (TAG_ANIM) */
    animating = false;
    /** tint theo chỗ đứng */
    private tint = new Color(255, 255, 255, 255);
    /** hệ số màu theo cảm xúc (trắng = không đổi, angryTint khi giận) */
    private moodMul = new Color(255, 255, 255, 255);

    onLoad() { this.wire(); }

    /** Nối body / các mặt theo tên node con nếu chưa gán trong Inspector. */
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

    /** Đổi nét mặt; giận mà prefab không có mặt giận riêng (hoặc angryTintAlways) thì tint dần sang angryTint. */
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

    /** Tô màu = tint × moodMul cho cả cây node khách. */
    private apply() {
        const t = this.tint, m = this.moodMul;
        tintTree(this.node, new Color(t.r * m.r / 255, t.g * m.g / 255, t.b * m.b / 255, t.a));
    }

    /** Đặt tint chỗ đứng ngay (huỷ tween tint đang chạy). */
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

    /** Dừng tween tint, giữ nguyên màu hiện tại. */
    killTint() { Tween.stopAllByTag(TAG_TINT, this.node); }
    setBaseScale(s: Vec3) { this.baseScale = s.clone(); }

    /** Dừng thở / nhún và trả scale về baseScale. */
    stopAnim() {
        Tween.stopAllByTag(TAG_ANIM, this.node);
        this.animating = false;
        this.node.setScale(this.baseScale);
    }

    /** Thở (lặp mãi): (1 + a, 1 − a) ↔ (1 − a, 1 + a) quanh baseScale, a = idleScaleAmount (mặc định 0.02), mỗi đoạn idleScaleDuration (0.3 s). */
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

    /**
     * Walk: vị trí theo ease, scale theo OutSine trong scaleAt đầu, mỗi bước phình ngang stepSquash.
     * to / scaleTo theo toạ độ local của cha (Crowd); scaleAt là phần thời gian 0–1 (phải > 0); done gọi khi tới nơi.
     */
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
            // sin² theo số bước: mỗi bước một nhịp phình ngang / lùn xuống, về 0 giữa 2 bước
            const bob = Math.sin(raw * steps * Math.PI), k = stepSquash * bob * bob;
            this.node.setScale(lerp(s0.x, scaleTo.x, sk) * (1 + k), lerp(s0.y, scaleTo.y, sk) * (1 - k), 1);
        }).call(() => done && done()).tag(TAG_WALK).start();
    }

    /** Dừng bước đi (khách đứng lại ngay tại chỗ, không gọi done). */
    stopWalk() { Tween.stopAllByTag(TAG_WALK, this.node); }

    /** Bounds world của thân (body, không có thì node gốc): tâm, kích thước, mép trái, mép trên. */
    bodyBounds(): { cx: number; cy: number; w: number; h: number; minX: number; maxY: number } {
        const n = this.body ? this.body.node : this.node;
        const ui = n.getComponent(UITransform);
        const wm = n.worldScale;
        const w = (ui ? ui.width : 0) * Math.abs(wm.x), h = (ui ? ui.height : 0) * Math.abs(wm.y);
        const p = n.getWorldPosition();
        const minX = p.x - (ui ? ui.anchorX : 0.5) * w, minY = p.y - (ui ? ui.anchorY : 0) * h;
        return { cx: minX + w / 2, cy: minY + h / 2, w, h, minX, maxY: minY + h };
    }

    /** Bị ẩn (về pool): dừng mọi tween và bỏ màu giận để lần dùng lại bắt đầu sạch. */
    onDisable() { Tween.stopAllByTarget(this.node); this.moodMul.set(255, 255, 255, 255); }
}
