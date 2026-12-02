import { Color, Material, Node, Sprite, SpriteFrame, UIOpacity, UITransform, Vec3 } from 'cc';
import { FxType, Ply_SoundManager } from '../../MyScript/ScriptTemplate/Ply_SoundManager';

// Tiện ích dựng sprite / tint cho gameplay NewDrink (port SpriteKit của project port).
// Khác port: bàn chơi của project này tính bằng px (1 unit Unity = 100 px của Board), nên kích thước sprite
// lấy thẳng theo pixel của ảnh (ppu = 1). Mọi hằng số khoảng cách của port (unit) đã nhân U = 100.

/** 1 unit Unity = U px trong không gian Board. */
export const U = 100;

export function newNode(parent: Node, name: string, pos?: [number, number], scale?: number): Node {
    const n = new Node(name);
    n.layer = parent.layer;
    parent.addChild(n);
    if (pos) n.setPosition(pos[0], pos[1], 0);
    if (scale !== undefined) n.setScale(scale, scale, 1);
    return n;
}

export interface SpriteOpts { name?: string; pivot?: [number, number]; size?: [number, number]; color?: Color; material?: Material | null; pos?: [number, number]; }

const baseColors = new WeakMap<Sprite, Color>();

/** Sprite SIMPLE mới dưới parent, kích thước = pixel ảnh (hoặc size). */
export function makeSprite(parent: Node, frame: SpriteFrame | null, o: SpriteOpts = {}): Sprite {
    const n = newNode(parent, o.name ?? (frame ? frame.name : 'Sprite'), o.pos);
    const ui = n.addComponent(UITransform);
    const pv = o.pivot ?? [0.5, 0.5];
    ui.setAnchorPoint(pv[0], pv[1]);
    const sp = n.addComponent(Sprite);
    sp.sizeMode = Sprite.SizeMode.CUSTOM;
    sp.trim = false;
    sp.spriteFrame = frame;
    const w = o.size ? o.size[0] : (frame ? frame.originalSize.width : 1);
    const h = o.size ? o.size[1] : (frame ? frame.originalSize.height : 1);
    ui.setContentSize(w, h);
    if (o.color) sp.color = o.color;
    if (o.material) sp.customMaterial = o.material;
    baseColors.set(sp, sp.color.clone());
    return sp;
}

/** Đổi frame và đặt contentSize theo pixel ảnh. */
export function setFrame(sp: Sprite, frame: SpriteFrame | null) {
    sp.spriteFrame = frame;
    if (frame) sp.node.getComponent(UITransform)!.setContentSize(frame.originalSize.width, frame.originalSize.height);
}

export function baseColor(sp: Sprite): Color {
    let c = baseColors.get(sp);
    if (!c) { c = sp.color.clone(); baseColors.set(sp, c); }
    return c;
}

export function setBaseColor(sp: Sprite, c: Color) {
    baseColors.set(sp, c.clone());
    sp.color = c;
}

/** Màu = màu gốc × tint cho mọi sprite trong cây (CustomerVisual.SetTint / ToppingColumns tint). */
export function tintTree(root: Node, tint: Color, skip?: (sp: Sprite) => boolean) {
    const out = new Color();
    for (const sp of root.getComponentsInChildren(Sprite)) {
        if (skip && skip(sp)) continue;
        const b = baseColor(sp);
        out.set(b.r * tint.r / 255, b.g * tint.g / 255, b.b * tint.b / 255, b.a * tint.a / 255);
        sp.color = out;
    }
}

export function tintSprite(sp: Sprite, tint: Color) {
    const b = baseColor(sp);
    sp.color = new Color(b.r * tint.r / 255, b.g * tint.g / 255, b.b * tint.b / 255, b.a * tint.a / 255);
}

export function setAlpha(sp: Sprite, a01: number) {
    const c = sp.color.clone();
    c.a = Math.round(255 * Math.min(1, Math.max(0, a01)));
    sp.color = c;
}

export function opacityOf(n: Node): UIOpacity {
    return n.getComponent(UIOpacity) ?? n.addComponent(UIOpacity);
}

/** Scale để cạnh lớn = size, tâm hình nằm ở `center` (local cha). */
export function fitCentered(sp: Sprite, size: number, center?: [number, number]) {
    const ui = sp.node.getComponent(UITransform)!;
    const k = size / Math.max(ui.width, ui.height, 1e-4);
    sp.node.setScale(k, k, 1);
    const cx = (0.5 - ui.anchorX) * ui.width, cy = (0.5 - ui.anchorY) * ui.height;
    sp.node.setPosition((center?.[0] ?? 0) - cx * k, (center?.[1] ?? 0) - cy * k, 0);
}

/** Tâm hình (world) của sprite: bounds.center của Unity. */
export function spriteCenterWorld(sp: Sprite, out = new Vec3()): Vec3 {
    const ui = sp.node.getComponent(UITransform)!;
    out.set((0.5 - ui.anchorX) * ui.width, (0.5 - ui.anchorY) * ui.height, 0);
    return Vec3.transformMat4(out, out, sp.node.worldMatrix);
}

/** Chiều cao world của sprite. */
export function spriteWorldHeight(sp: Sprite): number {
    const ui = sp.node.getComponent(UITransform)!;
    return ui.height * Math.abs(sp.node.worldScale.y);
}

export function lerpColor(a: Color, b: Color, t: number, out = new Color()): Color {
    out.set(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t, a.a + (b.a - a.a) * t);
    return out;
}

/** Tìm node con theo đường dẫn tên ("Body/Tray"), null nếu thiếu. */
export function child(n: Node | null, path: string): Node | null {
    if (!n) return null;
    let cur: Node | null = n;
    for (const p of path.split('/')) { cur = cur ? cur.getChildByName(p) : null; if (!cur) return null; }
    return cur;
}

export function spriteAt(n: Node | null, path: string): Sprite | null {
    return child(n, path)?.getComponent(Sprite) ?? null;
}

/**
 * Âm thanh gameplay (port GameAudio.sfx): one-shot chồng nhau như playSoundDup của port, qua Ply_SoundManager
 * (clip + volume cấu hình ở fxAudio; Ply_SoundManager tự tắt tiếng khi ẩn app / audioChanged). Không có thì bỏ qua.
 */
export function sfx(t: FxType) {
    try {
        Ply_SoundManager.Ins?.playFxOneShot(t);
    } catch (e) { /* preview không có âm */ }
}

const happyVoices = { male: [FxType.Boy0Happy, FxType.Boy1Happy], female: [FxType.Girl0Happy, FxType.Girl1Happy] };
const lastVoice = { male: -1, female: -1 };

/** PickHappyVoice: giới tính 1 = nam, 2 = nữ (0 = không rõ: chọn ngẫu nhiên); không lặp liền trong cùng giới. */
export function playHappyVoice(gender: number) {
    const g = gender === 1 ? 'male' : gender === 2 ? 'female' : (Math.random() < 0.5 ? 'male' : 'female');
    const list = happyVoices[g];
    let pick = Math.floor(Math.random() * list.length);
    if (list.length > 1 && pick === lastVoice[g]) pick = (pick + 1) % list.length;
    lastVoice[g] = pick;
    sfx(list[pick]);
}

export function playAngryVoice(gender: number) {
    const male = gender === 1 || (gender !== 2 && Math.random() < 0.5);
    sfx(male ? FxType.BoyAngry : FxType.GirlAngry);
}
export { FxType };

/** Node Board (hệ px của bàn chơi), NDGame gán lúc start. */
export const Space = { board: null as Node | null };
/** Đổi độ dài px Board sang world. */
export function px2world(v: number): number { return v * Math.abs(Space.board ? Space.board.worldScale.y : 1); }
