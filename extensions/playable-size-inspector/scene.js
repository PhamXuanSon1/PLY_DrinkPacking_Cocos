'use strict';

/**
 * Script chạy trong process scene (có `cc` và scene đang mở). Dùng cho Tối ưu → Ảnh (độ phân giải):
 * đo mỗi Sprite đang được vẽ to bao nhiêu px trên màn, để biết thu nhỏ ảnh tới đâu thì chưa phải phóng lên.
 *
 * Kích thước trên màn = kích thước node × scale của node và mọi node cha (worldScale), đổi sang px của màn
 * thiết kế theo camera ortho vẽ layer của node: px = đơn vị world × (chiều cao thiết kế / (2 × orthoHeight)),
 * đúng với Canvas fitHeight. Node đang tắt vẫn đo được (transform vẫn có). Code đổi kích thước lúc chạy
 * (vd tự canh nền theo màn) thì không thấy ở đây.
 */
const cc = require('cc');

exports.methods = {
  /** args: designHeight. Trả về [{ uuid, node, camera, width, height }] (px trên màn thiết kế). */
  measureSprites(designHeight) {
    const scene = cc.director.getScene();
    if (!scene) return [];
    const height = Number(designHeight) || 0;
    const cameras = [];
    const walk = (node, visit) => { visit(node); for (const child of node.children) walk(child, visit); };
    walk(scene, (node) => {
      const camera = node.getComponent(cc.Camera);
      // Bỏ camera của editor (gizmo) và camera phối cảnh.
      if (camera && camera.projection === 0 && !(node.hideFlags || 0) && node.name !== 'Scene Gizmo Camera') {
        cameras.push({ name: node.name, visibility: camera.visibility, ortho: camera.orthoHeight, priority: camera.priority });
      }
    });
    const pathOf = (node) => { const parts = []; for (let x = node; x && x.parent; x = x.parent) parts.unshift(x.name); return parts.join('/'); };
    const out = [];
    walk(scene, (node) => {
      for (const sprite of node.getComponents(cc.Sprite)) {
        const frame = sprite.spriteFrame;
        const transform = node.getComponent(cc.UITransform);
        if (!frame || !transform) continue;
        const camera = cameras.filter((item) => (item.visibility & node.layer) !== 0).sort((left, right) => right.priority - left.priority)[0];
        if (!camera || !camera.ortho) continue;
        const k = height / (2 * camera.ortho);
        const scale = node.worldScale;
        const uuid = String(frame._uuid || frame.uuid || '').split('@')[0];
        out.push({
          uuid,
          node: pathOf(node),
          camera: camera.name,
          width: Math.round(Math.abs(transform.width * scale.x) * k),
          height: Math.round(Math.abs(transform.height * scale.y) * k),
        });
      }
    });
    return out;
  },
};

exports.load = function () {};
exports.unload = function () {};
