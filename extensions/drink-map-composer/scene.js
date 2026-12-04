'use strict';

/**
 * Chạy trong scene process. Gộp lịch sử Undo của một lần áp dụng thành đúng một bước.
 *
 * begin-recording / end-recording tạo một command "manual" chứa trạng thái trước / sau của các node được
 * ghi, nhưng mỗi lệnh editor bên trong (create-node, remove-node, set-parent...) vẫn tự đẩy thêm command
 * "auto" của nó vào cuối frame. Một lần Ctrl+Z hoàn tác đúng cả lần áp dụng (command manual), nhưng bấm
 * tiếp sẽ hoàn tác từng lệnh lẻ bên trong và làm hỏng scene (hồi sinh node tạm, cốc hai nơi...).
 *
 * Dùng phần trong của undo manager Cocos 3.8 (_commandArray / _index). Nếu không tìm thấy đúng cấu trúc
 * (phiên bản editor khác, chế độ multi-scene) thì không làm gì.
 */

function undoMgr() {
    try {
        const st = cce.SceneFacadeManager._facadeFSM.currentState;
        const um = st && st._undoMgr;
        return um && Array.isArray(um._commandArray) && typeof um._index === 'number' ? um : null;
    } catch (e) {
        return null;
    }
}

exports.methods = {
    /** Vị trí hiện tại trong lịch sử Undo, gọi ngay trước begin-recording. */
    undoMark() {
        const um = undoMgr();
        if (!um) return null;
        // chốt các thao tác của người dùng còn chờ cuối frame TRƯỚC khi đánh dấu, để không bị gộp nhầm
        // vào bước Undo của lần áp dụng
        if (typeof um._recordTargetAtFrameEnd === 'function') um._recordTargetAtFrameEnd();
        return { index: um._index };
    },

    /** Sau end-recording: bỏ các command auto đẩy vào từ lúc đánh dấu, chỉ giữ command có id này. */
    undoSquash(mark, id) {
        const um = undoMgr();
        if (!um || !mark) return { ok: false, reason: 'no-undo-manager' };
        // đẩy nốt các command auto còn chờ cuối frame để gộp luôn
        if (typeof um._recordTargetAtFrameEnd === 'function') um._recordTargetAtFrameEnd();
        const arr = um._commandArray;
        const start = mark.index + 1;
        const mine = arr.findIndex((c, i) => i >= start && c && c.id === id);
        if (mine < 0) return { ok: false, reason: 'command-not-found' };
        const keep = arr[mine];
        const removed = arr.length - start - 1;
        arr.splice(start, arr.length - start, keep);
        um._index = arr.length - 1;
        return { ok: true, removed };
    },
};

// ---------- đọc cho bake level (chỉ đọc, không sửa scene) ----------

function ccMod() {
    try {
        return require('cc');
    } catch (e) {
        return globalThis.cc;
    }
}

function loadAsset(uuid) {
    const cc = ccMod();
    return new Promise((resolve, reject) => cc.assetManager.loadAny({ uuid }, (err, a) => (err ? reject(err) : resolve(a))));
}

function relOf(root, n) {
    const segs = [];
    for (let c = n; c && c !== root; c = c.parent) segs.unshift(c.name);
    return segs.join('/');
}

/** Số đo một prefab khối topping giống Block (gốc khối, đỉnh / đáy khay, icon mẫu, màu gốc sprite). */
function measureBlock(node, size) {
    const cc = ccMod();
    const body = node.getChildByName('Body') || node;
    const spriteAt = (p, name) => {
        const c = p.getChildByName(name);
        return c && c.getComponent(cc.Sprite);
    };
    const tray = spriteAt(body, 'Tray') || spriteAt(body, 'Visual');
    let top = 50, bottom = -50;
    if (tray) {
        const ui = tray.node.getComponent(cc.UITransform);
        const h = ui.height * Math.abs(tray.node.scale.y);
        const cy = (tray.node.parent === node ? 0 : body.position.y) + tray.node.position.y + (0.5 - ui.anchorY) * h;
        top = cy + h / 2;
        bottom = cy - h / 2;
    }
    const icons = [];
    const iconNodes = [];
    if (size > 1) {
        for (const s of body.children) if (s.name.startsWith('Slot_')) { const t = s.getChildByName('Topping'); if (t) iconNodes.push(t); }
    } else {
        const t = body.getChildByName('Topping');
        if (t) iconNodes.push(t);
    }
    for (const t of iconNodes) {
        const ui = t.getComponent(cc.UITransform);
        icons.push({ rel: relOf(node, t), w: ui.width, h: ui.height, s: t.scale.x });
    }
    const badge = node.getChildByName('Count');
    const sprites = node.getComponentsInChildren(cc.Sprite)
        .filter(sp => !badge || !sp.node.isChildOf(badge) || sp.node === badge)
        .map(sp => ({ rel: relOf(node, sp.node), color: { r: sp.color.r, g: sp.color.g, b: sp.color.b, a: sp.color.a } }));
    const glow = body.getChildByName('Glow');
    return {
        size, top, bottom, icons, sprites,
        glow: glow ? relOf(node, glow) : '',
        count: badge ? 'Count' : '',
        label: badge && badge.getChildByName('Text') ? 'Count/Text' : '',
    };
}

function findComp(name) {
    const cc = ccMod();
    const scene = cc.director.getScene();
    if (!scene) return null;
    const list = scene.getComponentsInChildren(name);
    return list && list.length ? list[0] : null;
}

exports.methods.levelContext = async function (blockUuids) {
    const cc = ccMod();
    const out = { blocks: {}, lanes: null, game: null, errors: [] };
    for (const [size, uuid] of Object.entries(blockUuids || {})) {
        try {
            const prefab = await loadAsset(uuid);
            const n = cc.instantiate(prefab);
            out.blocks[size] = measureBlock(n, Number(size));
            n.destroy();
        } catch (e) {
            out.errors.push(`prefab ${size}: ${e.message || e}`);
        }
    }
    const lanes = findComp('Lanes');
    if (lanes) {
        const t = lanes.backTint;
        out.lanes = { spaceY: lanes.spaceY, viewDepth: typeof lanes.visibleDepth === "function" ? lanes.visibleDepth(0) : lanes.viewDepth, backTint: t ? { r: t.r, g: t.g, b: t.b, a: t.a } : null };
    }
    const game = findComp('Game');
    if (game) out.game = game.node.uuid;
    return out;
};

exports.load = function () {};
exports.unload = function () {};
