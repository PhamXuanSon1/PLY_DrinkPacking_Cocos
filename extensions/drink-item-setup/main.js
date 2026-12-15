'use strict';

/**
 * Drink Item Setup: xếp đồ uống / topping vào map NewDrink trong scene đang mở.
 *
 * Ba khu (đều nằm dưới node "Board" do composer dựng):
 *  - Quầy: Station_0..3 -> CupAnchor (prefab Cup_drink_XX, các lớp Toppings/T_<Topping>, Done),
 *          Recipe/Slot_k/Icon + Check, component RecipeCardView (count).
 *  - Băng chuyền: CupConveyor/Slot_k/Tile/Cup (sprite cốc trơn, giữ pivot riêng của từng cốc).
 *  - Đơn khách: CustomerArea/PanelRight|PanelLeft/OrderPanel -> Items/Item_k (+ Check), OrderPanelView (count).
 *
 * Mọi thay đổi đi qua lệnh của editor (set-property / create-node + link-prefab) để được ghi thành
 * override của prefab instance và lưu cùng scene.
 */

const fs = require('fs');
const path = require('path');

const PKG = 'drink-item-setup';
const SL = String.fromCharCode(47);
const CATALOG_FILE = path.join(__dirname, 'data', 'catalog.json');

const req = (...a) => Editor.Message.request(...a);

let cache = null; // catalog đã resolve uuid

// ---------- asset helpers ----------

async function assetInfo(urlOrUuid) {
    try {
        return await req('asset-db', 'query-asset-info', urlOrUuid);
    } catch (e) {
        return null;
    }
}

async function frameUuid(url) {
    const info = await assetInfo(url + SL + 'spriteFrame');
    if (!info) throw new Error('Không thấy spriteFrame: ' + url);
    return info.uuid;
}

async function fileOf(url) {
    const info = await assetInfo(url);
    if (!info) return '';
    if (info.file) return path.resolve(info.file);
    return path.join(Editor.Project.path, url.replace('db://', '').split(SL).join(path.sep));
}

/** Catalog + uuid của mọi sprite / prefab mà tool cần. */
async function loadCatalog() {
    if (cache) return cache;
    const cat = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'));
    for (const t of cat.toppings) {
        t.frame = await frameUuid(t.icon);
        t.file = await fileOf(t.icon);
    }
    for (const d of cat.drinks) {
        d.plain.frame = await frameUuid(d.plain.url);
        d.plainFile = await fileOf(d.plain.url);
        d.fullFrame = await frameUuid(d.full);
        d.fullFile = await fileOf(d.full);
        const p = await assetInfo(d.prefab);
        if (!p) throw new Error('Không thấy prefab: ' + d.prefab);
        d.prefabUuid = p.uuid;
    }
    cat.byToppingFrame = {};
    cat.byPlainFrame = {};
    cat.byFullFrame = {};
    cat.toppings.forEach(t => (cat.byToppingFrame[t.frame] = t.id));
    cat.drinks.forEach(d => {
        cat.byPlainFrame[d.plain.frame] = d.id;
        cat.byFullFrame[d.fullFrame] = d.id;
    });
    cache = cat;
    return cat;
}

// ---------- scene helpers ----------

async function rootTree() {
    return req('scene', 'query-node-tree');
}

function findByName(t, name) {
    if (!t) return null;
    if (t.name === name) return t;
    for (const c of t.children || []) {
        const r = findByName(c, name);
        if (r) return r;
    }
    return null;
}

function child(t, ...names) {
    let cur = t;
    for (const n of names) {
        cur = cur && (cur.children || []).find(c => c.name === n);
        if (!cur) return null;
    }
    return cur;
}

function must(node, what) {
    if (!node) throw new Error('Không tìm thấy node: ' + what);
    return node;
}

async function dump(uuid) {
    return req('scene', 'query-node', uuid);
}

function comp(d, type) {
    const i = (d.__comps__ || []).findIndex(c => c.type === type);
    return i < 0 ? null : { index: i, value: d.__comps__[i].value };
}

async function setProp(uuid, p, type, value) {
    return req('scene', 'set-property', { uuid, path: p, dump: { type, value } });
}

async function setComp(uuid, type, prop, ptype, value) {
    const c = comp(await dump(uuid), type);
    if (!c) throw new Error(type + ' không có trên node ' + uuid);
    return setProp(uuid, `__comps__.${c.index}.${prop}`, ptype, value);
}

const setActive = (uuid, on) => setProp(uuid, 'active', 'Boolean', !!on);
const setFrame = (uuid, frame) => setComp(uuid, 'cc.Sprite', 'spriteFrame', 'cc.SpriteFrame', { uuid: frame });

/** Đổi `count` của view (RecipeCardView / OrderPanelView) và luôn ép nó xếp lại bố cục. */
async function setCount(uuid, type, n) {
    await setComp(uuid, type, 'count', 'cc.Integer', (n % 4) + 1);
    await setComp(uuid, type, 'count', 'cc.Integer', n);
}

async function board() {
    const t = await rootTree();
    return must(findByName(t, 'Board'), 'Board (chạy composer để dựng map trước)');
}

// ---------- đọc trạng thái ----------

/** Cốc đang hiện trong CupAnchor (cốc bật đầu tiên; không có thì cốc đầu). */
function shownCup(anchor) {
    const kids = anchor.children || [];
    return kids.find(c => c.active) || kids[0];
}

async function readStation(st, cat) {
    const anchor = must(child(st, 'CupAnchor'), st.name + '/CupAnchor');
    const cup = shownCup(anchor);
    const m = cup && /Cup_drink_(\d+)/.exec(cup.name);
    const drink = m ? cat.drinks.findIndex(d => d.cup === 'drink_' + m[1]) : 0;
    const view = comp(await dump(st.uuid), 'RecipeCardView');
    const count = view ? view.value.count.value : 3;
    const recipe = [], filled = [];
    for (let k = 0; k < count; k++) {
        const slot = child(st, 'Recipe', 'Slot_' + k);
        const icon = child(slot, 'Icon'), check = child(slot, 'Check');
        const sp = icon && comp(await dump(icon.uuid), 'cc.Sprite');
        const f = sp && sp.value.spriteFrame.value && sp.value.spriteFrame.value.uuid;
        recipe.push(f in cat.byToppingFrame ? cat.byToppingFrame[f] : cat.drinks[Math.max(0, drink)].recipe[k] || 0);
        filled.push(!!(check && (await dump(check.uuid)).active.value));
    }
    let done = false;
    const doneNode = cup && child(cup, 'Done');
    if (doneNode) done = !!(await dump(doneNode.uuid)).active.value;
    return { drink: Math.max(0, drink), recipe, filled, done };
}

async function readConveyor(conv, cat) {
    const out = [];
    for (let k = 0; k < 4; k++) {
        const cupNode = child(conv, 'Slot_' + k, 'Tile', 'Cup');
        const sp = cupNode && comp(await dump(cupNode.uuid), 'cc.Sprite');
        const f = sp && sp.value.spriteFrame.value && sp.value.spriteFrame.value.uuid;
        out.push(f in cat.byPlainFrame ? cat.byPlainFrame[f] : 0);
    }
    return out;
}

async function readOrder(area, side, cat) {
    const panel = child(area, side === 'right' ? 'PanelRight' : 'PanelLeft', 'OrderPanel');
    if (!panel) return [];
    const view = comp(await dump(panel.uuid), 'OrderPanelView');
    const count = view ? view.value.count.value : 1;
    const items = [];
    for (let k = 0; k < count; k++) {
        const item = child(panel, 'Items', 'Item_' + k);
        const sp = item && comp(await dump(item.uuid), 'cc.Sprite');
        const f = sp && sp.value.spriteFrame.value && sp.value.spriteFrame.value.uuid;
        const check = child(item, 'Check');
        items.push({ drink: f in cat.byFullFrame ? cat.byFullFrame[f] : 0, served: !!(check && (await dump(check.uuid)).active.value) });
    }
    return items;
}

// ---------- áp vào scene ----------

async function applyStation(st, s, cat, log) {
    const d = cat.drinks[s.drink];
    const anchor = must(child(st, 'CupAnchor'), st.name + '/CupAnchor');
    // CupAnchor trong prefab MixStations có sẵn vài cốc (Station cache theo tên): không xoá được con của
    // prefab instance, nên chỉ bật cốc cần dùng và tắt các cốc còn lại; thiếu thì mới tạo thêm
    const want = 'Cup_' + d.cup;
    let cupUuid = ((anchor.children || []).find(c => c.name === want) || {}).uuid;
    if (!cupUuid) {
        cupUuid = await req('scene', 'create-node', { parent: anchor.uuid, assetUuid: d.prefabUuid, name: want });
        // create-node trả về bản sao không liên kết: nối lại để vẫn là prefab instance
        await req('scene', 'link-prefab', cupUuid, d.prefabUuid);
        log.push(`${st.name}: thêm cốc ${d.cup}`);
    }
    // tree mới sau khi có thể đã thêm cốc
    const t = await req('scene', 'query-node-tree', st.uuid);
    const cups = child(t, 'CupAnchor').children || [];
    for (const c of cups) if (!!c.active !== (c.uuid === cupUuid)) await setActive(c.uuid, c.uuid === cupUuid);
    const cup = cups.find(c => c.uuid === cupUuid);
    const have = new Set(s.recipe.filter((_, k) => s.filled[k]).map(id => cat.toppings[id].key));
    const all = s.recipe.length > 0 && s.recipe.every((_, k) => s.filled[k]);
    const tops = child(cup, 'Toppings');
    for (const layer of (tops && tops.children) || []) {
        const on = layer.name === 'Deco' ? all : have.has(layer.name.replace(/^T_/, ''));
        await setActive(layer.uuid, on);
    }
    const base = child(cup, 'Base'), done = child(cup, 'Done');
    if (done) await setActive(done.uuid, !!s.done);
    if (base) await setActive(base.uuid, !s.done);
    if (tops) await setActive(tops.uuid, !s.done);
    // thẻ công thức
    const n = Math.max(1, Math.min(4, s.recipe.length));
    for (let k = 0; k < n; k++) {
        const slot = must(child(t, 'Recipe', 'Slot_' + k), st.name + '/Recipe/Slot_' + k);
        await setFrame(must(child(slot, 'Icon'), 'Icon').uuid, cat.toppings[s.recipe[k]].frame);
        const check = child(slot, 'Check');
        if (check) await setActive(check.uuid, !!s.filled[k]);
    }
    await setCount(st.uuid, 'RecipeCardView', n);
    log.push(`${st.name}: ${d.cup} [${s.recipe.map((id, k) => cat.toppings[id].key + (s.filled[k] ? '✓' : '')).join(', ')}]${s.done ? ' (xong)' : ''}`);
}

async function applyConveyor(conv, cups, cat, log) {
    for (let k = 0; k < 4; k++) {
        const d = cat.drinks[cups[k]];
        const cupNode = must(child(conv, 'Slot_' + k, 'Tile', 'Cup'), 'CupConveyor/Slot_' + k + '/Tile/Cup');
        await setFrame(cupNode.uuid, d.plain.frame);
        await setComp(cupNode.uuid, 'cc.UITransform', 'contentSize', 'cc.Size', { width: d.plain.w, height: d.plain.h });
        // giữ pivot riêng của từng cốc (đáy thân cốc) để cốc có quai không bị lệch
        await setComp(cupNode.uuid, 'cc.UITransform', 'anchorPoint', 'cc.Vec2', { x: d.plain.ax, y: d.plain.ay });
    }
    log.push('CupConveyor: ' + cups.map(id => cat.drinks[id].cup).join(', '));
}

async function applyOrder(area, side, items, cat, log) {
    const panel = must(child(area, side === 'right' ? 'PanelRight' : 'PanelLeft', 'OrderPanel'), 'OrderPanel ' + side);
    const n = Math.max(1, Math.min(4, items.length));
    for (let k = 0; k < n; k++) {
        const item = must(child(panel, 'Items', 'Item_' + k), 'Item_' + k);
        await setFrame(item.uuid, cat.drinks[items[k].drink].fullFrame);
        const check = child(item, 'Check');
        if (check) await setActive(check.uuid, !!items[k].served);
    }
    await setCount(panel.uuid, 'OrderPanelView', n);
    log.push(`Đơn ${side === 'right' ? 'phải' : 'trái'}: ${items.slice(0, n).map(i => cat.drinks[i.drink].cup + (i.served ? '✓' : '')).join(', ')}`);
}

exports.methods = {
    openPanel() {
        Editor.Panel.open(PKG);
    },

    async catalog() {
        try {
            const cat = await loadCatalog();
            return { ok: true, catalog: { toppings: cat.toppings, drinks: cat.drinks, defaultLevelDir: cat.defaultLevelDir } };
        } catch (e) {
            cache = null;
            return { ok: false, error: e.message };
        }
    },

    async readScene() {
        try {
            const cat = await loadCatalog();
            const b = await board();
            const stations = [];
            for (let i = 0; i < 4; i++) stations.push(await readStation(must(child(b, 'Station_' + i), 'Station_' + i), cat));
            // scene MixBelt không có băng ly: trả mảng rỗng
            const conv = child(b, 'CupConveyor');
            const conveyor = conv ? await readConveyor(conv, cat) : [];
            const area = must(child(b, 'CustomerArea'), 'CustomerArea');
            const orders = { right: await readOrder(area, 'right', cat), left: await readOrder(area, 'left', cat) };
            return { ok: true, state: { stations, conveyor, orders } };
        } catch (e) {
            return { ok: false, error: e.message };
        }
    },

    readLevel(dir, n) {
        try {
            const file = path.join(dir, 'Level_' + n + '.json');
            if (!fs.existsSync(file)) return { ok: false, error: 'Không có file ' + file };
            return { ok: true, level: JSON.parse(fs.readFileSync(file, 'utf8')) };
        } catch (e) {
            return { ok: false, error: e.message };
        }
    },

    /**
     * state = { stations: [{drink, recipe:[toppingId], filled:[bool], done}], conveyor: [drink x4],
     *           orders: { right: [{drink, served}], left: [...] } }; areas: which parts to apply.
     */
    async apply(state, opts) {
        const log = [];
        try {
            opts = opts || {};
            const areas = opts.areas || { counter: true, conveyor: true, orders: true };
            const cat = await loadCatalog();
            const b = await board();
            if (areas.counter) {
                for (let i = 0; i < 4; i++) await applyStation(must(child(b, 'Station_' + i), 'Station_' + i), state.stations[i], cat, log);
            }
            const conv = child(b, 'CupConveyor');
            if (areas.conveyor && conv) await applyConveyor(conv, state.conveyor, cat, log);
            else if (areas.conveyor) log.push('Scene không có CupConveyor (MixBelt): bỏ qua băng chuyền.');
            if (areas.orders) {
                const area = must(child(b, 'CustomerArea'), 'CustomerArea');
                await applyOrder(area, 'right', state.orders.right, cat, log);
                await applyOrder(area, 'left', state.orders.left, cat, log);
            }
            if (opts.save) {
                await req('scene', 'save-scene');
                log.push('Đã lưu scene.');
            }
            return { ok: true, log };
        } catch (e) {
            return { ok: false, error: e.message, log };
        }
    },
};

exports.load = function () {};
exports.unload = function () {};
