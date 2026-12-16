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

function findComp(name) {
    const cc = ccMod();
    const scene = cc.director.getScene();
    if (!scene) return null;
    const list = scene.getComponentsInChildren(name);
    return list && list.length ? list[0] : null;
}

/** Thông tin scene cho bake level: node có component Game (ghi levelData). */
exports.methods.levelContext = async function () {
    const game = findComp('Game');
    return {
        game: game ? game.node.uuid : null,
        config: game?.config?.node.uuid || null,
        tutorial: game?.useTutorial ? game.tutorialLevel?.json || null : null,
    };
};

exports.methods.buildItemContext = function () {
    const cc = ccMod(), scene = cc.director.getScene(), game = findComp('Game');
    if (!game?.config || typeof game.makeLevel !== 'function') return null;
    const main = game.levelData?.trim() ? JSON.parse(game.levelData) : game.level?.json;
    const book = (game.drinks || game.config.drinks)?.json;
    if (!main || !book) throw new Error('Game thiếu level hoặc drinks.json.');
    return {
        scene: scene.uuid, config: game.config.node.uuid, book,
        levels: [main, game.useTutorial ? game.tutorialLevel?.json : null].filter(Boolean),
    };
};

/** Called inside level bake's manual Undo recording, including Config's node. */
exports.methods.setConfigItems = async function (uuid, items) {
    const cc = ccMod(), scene = cc.director.getScene();
    const node = nodeByUuid(scene, uuid), config = node?.getComponent('Config');
    if (!config) throw new Error('Không tìm thấy Config.');
    const load = uuid => !uuid ? Promise.resolve(null) : new Promise((resolve, reject) => {
        const cached = cc.assetManager.assets.get(uuid);
        if (cached) return resolve(cached);
        cc.assetManager.loadAny({ uuid }, (err, asset) => err ? reject(err) : resolve(asset));
    });
    const ToppingDef = cc.js.getClassByName('ToppingDef'), CupDef = cc.js.getClassByName('CupDef');
    const toppings = await Promise.all(items.toppings.map(async t => {
        const old = config.toppings.find(v => v?.id === t.name);
        const row = new ToppingDef();
        row.id = t.name; row.icon = old?.icon || await load(t.frame);
        row.trailColor = old?.trailColor || new cc.Color(255, 255, 255, 255);
        return row;
    }));
    const cups = await Promise.all(items.cups.map(async c => {
        const old = config.cups.find(v => v?.cup === c.cupIndex);
        const row = new CupDef();
        row.cup = c.cupIndex; row.plain = old?.plain || await load(c.plain.frame);
        row.full = old?.full || await load(c.full); row.prefab = old?.prefab || await load(c.prefab);
        row.plainPivot = old?.plainPivot || new cc.Vec2(c.plain.ax, c.plain.ay);
        return row;
    }));
    config.toppings = toppings; config.cups = cups;
    return { toppings: toppings.length, cups: cups.length };
};

/** Trang cấu hình StoreRedirect: chỉ đọc, ghi thuộc tính qua editor để có Undo. */
exports.methods.redirectContext = function () {
    const cc = ccMod(), scene = cc.director.getScene();
    if (!scene) throw new Error('Chưa có scene đang mở.');
    const pathOf = n => n.parent ? pathOf(n.parent) + '/' + n.name : n.name;
    const redirects = scene.getComponentsInChildren('StoreRedirect').map(c => ({
        uuid: c.uuid, node: c.node.uuid, path: pathOf(c.node), game: c.game ? c.game.uuid : '',
    }));
    const games = scene.getComponentsInChildren('Game').map(c => ({ uuid: c.uuid, node: c.node.uuid, path: pathOf(c.node) }));
    return { scene: scene.uuid, sceneName: scene.name, redirects, games };
};

// ---------- nối lại liên kết Inspector giữa các phần của Board ----------

function nodeByUuid(root, uuid) {
    if (!root) return null;
    if (root.uuid === uuid) return root;
    for (const k of root.children) {
        const f = nodeByUuid(k, uuid);
        if (f) return f;
    }
    return null;
}

/**
 * Script game không còn tự tìm component theo cây node: Board.lanes, Serve.queue, Lanes.game... phải được kéo
 * sẵn trong Inspector. Khi Map Composer đổi / thêm prefab của một slot, liên kết trỏ vào instance cũ bị gãy.
 * Hàm này duyệt các component script (không phải cc.*) trong Board, với mỗi trường kiểu component script
 * (không phải mảng) đang trống hoặc trỏ vào node đã rời scene: nếu Board có ĐÚNG MỘT component kiểu đó thì
 * trả về một lệnh gán. Không sửa scene; main.js gửi set-property để có Undo.
 * holdersOnly: chỉ trả uuid các node đang giữ những trường như vậy (để ghi Undo trước khi đổi).
 */
exports.methods.boardLinks = function (boardUuid, holdersOnly) {
    const cc = ccMod();
    const scene = cc.director.getScene();
    const board = nodeByUuid(scene, boardUuid);
    if (!board) return [];
    const Attr = cc.CCClass.Attr;
    // node bị remove-node vẫn giữ node.scene cũ: phải lần lên tới gốc để biết còn trong scene không
    const alive = c => {
        if (!c || !c.isValid || !c.node) return false;
        let n = c.node;
        while (n.parent) n = n.parent;
        return n === scene;
    };
    const isScript = ctor => !cc.js.getClassName(ctor).startsWith('cc.');
    // Game / Board / Serve / Config có thể nằm ngoài Board (node con của Manager): vẫn tính là một phần bàn chơi,
    // cả khi là nơi giữ liên kết lẫn khi là đích để nối (vd Lanes.game của prefab ToppingLanes mới)
    const under = (n, root) => { for (let x = n; x; x = x.parent) if (x === root) return true; return false; };
    const extra = [];
    for (const name of ['Game', 'Board', 'Serve', 'Config']) {
        for (const c of scene.getComponentsInChildren(name)) if (!under(c.node, board) && !extra.includes(c.node)) extra.push(c.node);
    }
    const compsOf = t => board.getComponentsInChildren(t).concat(...extra.map(n => n.getComponents(t)));
    const out = [];
    const holders = new Set();
    for (const comp of compsOf(cc.Component)) {
        const ctor = comp.constructor;
        if (!isScript(ctor)) continue;
        for (const prop of ctor.__props__ || []) {
            const t = (Attr.attr(ctor, prop) || {}).ctor;
            if (!t) continue;
            // Trường kiểu Node (vd MixBelt.followY -> ServeCounter): node cũ bị thay khi đổi prefab của slot thì nối
            // sang node còn sống trong Board có CÙNG TÊN (chỉ khi tên đó là duy nhất).
            if (t === cc.Node || cc.js.isChildClassOf(t, cc.Node)) {
                const cur = comp[prop];
                if (!cur || Array.isArray(cur)) continue;
                holders.add(comp.node.uuid);
                if (holdersOnly) continue;
                let n = cur, live = false;
                while (n && n.parent) n = n.parent;
                live = n === scene && cur.isValid;
                if (live) continue;
                const same = [];
                const walk = x => { if (x.name === cur.name) same.push(x); for (const c of x.children) walk(c); };
                walk(board);
                if (same.length !== 1) continue;
                out.push({
                    uuid: comp.node.uuid,
                    index: comp.node.components.indexOf(comp),
                    prop,
                    type: 'cc.Node',
                    value: same[0].uuid,
                    node: true,
                    what: `${comp.node.name}.${cc.js.getClassName(ctor)}.${prop} = node ${same[0].name}`,
                });
                continue;
            }
            if (!cc.js.isChildClassOf(t, cc.Component) || !isScript(t)) continue;
            const cur = comp[prop];
            if (Array.isArray(cur)) continue;
            holders.add(comp.node.uuid);
            if (holdersOnly || alive(cur)) continue;
            const cands = compsOf(t);
            if (cands.length !== 1) continue;
            out.push({
                uuid: comp.node.uuid,
                index: comp.node.components.indexOf(comp),
                prop,
                type: cc.js.getClassName(t),
                value: cands[0].uuid,
                what: `${comp.node.name}.${cc.js.getClassName(ctor)}.${prop} = ${cands[0].node.name}`,
            });
        }
    }
    return holdersOnly ? [...holders] : out;
};

exports.load = function () {};
exports.unload = function () {};
