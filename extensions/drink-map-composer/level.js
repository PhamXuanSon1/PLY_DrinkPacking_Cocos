'use strict';

/**
 * Level cho Drink Map Composer: đọc / lưu file level JSON (9.Levels/NewDrink/Levels) và BAKE level vào các node
 * có sẵn của scene đang mở (editor-time). Runtime không dựng màn: NDLanes / NDStation / NDCustomers nhận các node
 * đã bake, NDGame đọc `levelData`.
 *
 * Bake = lập kế hoạch (danh sách thao tác) rồi chạy. Chế độ dry run chỉ trả về kế hoạch. Thao tác đã bằng giá trị
 * hiện tại trong scene thì bỏ, để scene chỉ đổi đúng chỗ cần.
 *
 * Thao tác: { op: 'remove', uuid } | { op: 'create', key, parent: ref, asset, name } | { op: 'order', parent: ref, items: [ref] }
 *          | { op: 'set', node: ref, comp?, prop, type, value, force? }       ref = { uuid | key, rel? }
 */

const fs = require('fs');
const path = require('path');

const PKG = 'drink-map-composer';
const SL = String.fromCharCode(47);
const req = (...a) => Editor.Message.request(...a);
const sceneScript = (method, ...args) => req('scene', 'execute-scene-script', { name: PKG, method, args });

async function assetInfo(urlOrUuid) {
    try {
        return await req('asset-db', 'query-asset-info', urlOrUuid);
    } catch (e) {
        return null;
    }
}

const urlToFs = url => path.join(Editor.Project.path, url.replace(/^db:\/\//, '').split(SL).join(path.sep));

async function fileOf(url) {
    const info = await assetInfo(url);
    if (info && info.file) return path.resolve(info.file);
    return urlToFs(url);
}

async function frameUuid(url) {
    const info = await assetInfo(url + SL + 'spriteFrame');
    if (!info) throw new Error('Không thấy spriteFrame: ' + url);
    return info.uuid;
}

// ---------- catalog ----------

const frameCache = new Map();

/** spriteFrame uuid (xxx@f9941) -> { file, trim } để panel vẽ đúng phần ảnh (ảnh trim có lề trong suốt). */
async function frameFile(uuid) {
    if (frameCache.has(uuid)) return frameCache.get(uuid);
    const [img, sub] = String(uuid).split('@');
    let out = null;
    const info = await assetInfo(img);
    if (info && info.file) {
        out = { file: path.resolve(info.file), trim: null };
        try {
            const meta = await req('asset-db', 'query-asset-meta', img);
            const u = meta && meta.subMetas && meta.subMetas[sub || 'f9941'] && meta.subMetas[sub || 'f9941'].userData;
            if (u && u.rawWidth && u.rawHeight) out.trim = { x: u.trimX || 0, y: u.trimY || 0, w: u.width, h: u.height, rw: u.rawWidth, rh: u.rawHeight };
        } catch (e) { /* không có meta: vẽ cả ảnh */ }
    }
    frameCache.set(uuid, out);
    return out;
}

/**
 * Các sprite của prefab cốc theo thứ tự vẽ, toạ độ so với gốc prefab (y lên trên): base (Base, Front...),
 * layer = tên topping của Toppings/T_<key>, done = Done (ly thành phẩm). Bỏ xoay; dùng cho preview trên panel.
 */
async function cupParts(prefabUrl) {
    let j;
    try {
        j = JSON.parse(fs.readFileSync(urlToFs(prefabUrl), 'utf8'));
    } catch (e) {
        return [];
    }
    const at = r => (r && r.__id__ != null ? j[r.__id__] : null);
    const root = j.find(o => o && o.__type__ === 'cc.Node' && !o._parent);
    const out = [];
    const walk = async (n, px, py, sx, sy, tag, top) => {
        const p = n._lpos || { x: 0, y: 0 }, s = n._lscale || { x: 1, y: 1 };
        const x = top ? 0 : px + p.x * sx, y = top ? 0 : py + p.y * sy;
        const kx = sx * s.x, ky = sy * s.y;
        if (!top) {
            if (n._name === 'Done') tag = 'done';
            else if (/^T_/.test(n._name) && tag === 'base') tag = 'layer:' + n._name.slice(2);
            else if (n._name === 'Deco') tag = 'deco';
            // node tắt: chỉ giữ Done (runtime bật khi xong); lớp topping runtime tự bật nên giữ dù tắt
            if (n._active === false && tag === 'base') return;
        }
        const comps = (n._components || []).map(at).filter(Boolean);
        const ui = comps.find(c => c.__type__ === 'cc.UITransform');
        const sp = comps.find(c => c.__type__ === 'cc.Sprite');
        const fu = sp && sp._spriteFrame && sp._spriteFrame.__uuid__;
        if (ui && fu && sp._enabled !== false) {
            const f = await frameFile(fu);
            if (f) {
                const w = ui._contentSize.width * Math.abs(kx), h = ui._contentSize.height * Math.abs(ky);
                const a = ui._anchorPoint || { x: 0.5, y: 0.5 };
                const c = sp._color || {};
                out.push({ tag, file: f.file, trim: f.trim, x: x - a.x * w, y: y - a.y * h, w, h, a: c.a == null ? 1 : c.a / 255 });
            }
        }
        for (const ch of (n._children || []).map(at).filter(Boolean)) await walk(ch, x, y, kx, ky, tag, false);
    };
    if (root) await walk(root, 0, 0, 1, 1, 'base', true);
    return out;
}


let catCache = null;

/** Catalog topping / đồ uống của drink-item-setup + drinks.json + prefab khối, uuid đã resolve. */
async function loadCatalog(L) {
    if (catCache) return catCache;
    const cfg = L.level;
    const cat = JSON.parse(fs.readFileSync(path.resolve(__dirname, cfg.catalog), 'utf8'));
    const book = JSON.parse(fs.readFileSync(urlToFs(cfg.drinks), 'utf8'));
    const toppings = [];
    for (const t of cat.toppings) {
        toppings.push({ id: t.id, key: t.key, name: book.toppings[t.id] || t.key, w: t.w, h: t.h, frame: await frameUuid(t.icon), file: await fileOf(t.icon) });
    }
    const drinks = [];
    for (const d of cat.drinks) {
        const p = await assetInfo(d.prefab);
        if (!p) throw new Error('Không thấy prefab cốc: ' + d.prefab);
        const b = book.drinks[d.id] || {};
        drinks.push({
            id: d.id, cup: d.cup, recipe: b.toppings || d.recipe,
            prefab: p.uuid, prefabName: path.basename(d.prefab, '.prefab'),
            plain: { frame: await frameUuid(d.plain.url), w: d.plain.w, h: d.plain.h, ax: d.plain.ax, ay: d.plain.ay },
            plainFile: await fileOf(d.plain.url),
            full: await frameUuid(d.full), fullFile: await fileOf(d.full),
            parts: await cupParts(d.prefab),
        });
    }
    const blocks = {};
    for (const [size, url] of Object.entries(cfg.blocks)) {
        const info = await assetInfo(url);
        if (!info) throw new Error('Không thấy prefab khối: ' + url);
        blocks[size] = info.uuid;
    }
    catCache = { toppings, drinks, blocks, levelsDir: cfg.levelsDir };
    return catCache;
}

function resetCatalog() {
    catCache = null;
    frameCache.clear();
}

// ---------- dữ liệu level ----------

/** Chuẩn hoá: giữ mọi trường khác (stock, scene...), ô giữ trường phụ (ice, hidden...). */
function normalize(j) {
    const o = Object.assign({}, j || {});
    o.level = Number(o.level) || 1;
    o.hard = o.hard || 'normal';
    const looks = Array.isArray(o.looks) ? o.looks : [];
    const guests = (o.customers || []).map((c, i) => ({ c: (c || []).map(Number).filter(x => x >= 0), look: String(looks[i] || '') })).filter(g => g.c.length);
    o.customers = guests.map(g => g.c);
    if (guests.some(g => g.look)) o.looks = guests.map(g => g.look); else delete o.looks;
    o.cups = (o.cups || []).filter(c => c && c.drink != null).map(c => Object.assign({}, c, { drink: Number(c.drink) }));
    o.grid = (o.grid || []).map(col => (col || []).filter(t => t && t.t != null && t.t >= 0).map(t => Object.assign({}, t, { t: Number(t.t), n: Math.max(1, Number(t.n) || 1) })));
    while (o.grid.length < 4) o.grid.push([]);
    return o;
}

/** Khối của lane như NDLanes.units: ô liền nhau cùng pack > 0 (tối đa 3) = 1 khối. */
function units(tiles) {
    const out = [];
    for (let i = 0; i < tiles.length;) {
        const t = tiles[i];
        let n = 1;
        if ((t.pack || 0) > 0) while (i + n < tiles.length && tiles[i + n].pack === t.pack && n < 3) n++;
        out.push(tiles.slice(i, i + n));
        i += n;
    }
    return out;
}

/** Như NDLanes.init: cột thừa (level 5 cột) dồn vào lane ngắn nhất. */
function laneUnits(grid, lanes) {
    const out = [];
    for (let i = 0; i < lanes; i++) out.push(units(grid[i] || []));
    for (let c = lanes; c < grid.length; c++) {
        for (const u of units(grid[c])) {
            let best = 0;
            for (let l = 1; l < out.length; l++) if (out[l].length < out[best].length) best = l;
            out[best].push(u);
        }
    }
    return out;
}

/** pour hợp lệ: không rỗng, không lặp, mọi topping thuộc công thức (hoán vị hoặc tập con công thức). */
function isRecipePour(a, b) {
    if (!a || !b || !a.length || a.length > b.length) return false;
    return new Set(a).size === a.length && a.every(v => b.includes(v));
}

/** Topping của một ly theo thứ tự rót: pour (hoán vị / tập con công thức) hoặc cả công thức. */
function cupRecipe(cat, c) {
    const d = cat.drinks[c.drink];
    if (!d) return [];
    return c.pour && c.pour.length && isRecipePour(c.pour, d.recipe) ? c.pour.slice() : d.recipe.slice();
}

/** Ghi JSON giống file gốc: mỗi khoá một dòng, mảng ly / cột lưới mỗi phần tử một dòng. */
function formatLevel(o) {
    const NL = String.fromCharCode(10);
    const lines = [];
    const keys = Object.keys(o);
    keys.forEach((k, i) => {
        const v = o[k];
        const comma = i < keys.length - 1 ? ',' : '';
        if ((k === 'cups' || k === 'grid') && Array.isArray(v) && v.length) {
            lines.push(`  ${JSON.stringify(k)}: [`);
            v.forEach((x, j) => lines.push('    ' + JSON.stringify(x).replace(/,/g, ', ').replace(/":/g, '": ') + (j < v.length - 1 ? ',' : '')));
            lines.push('  ]' + comma);
        } else {
            lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v).replace(/,/g, ', ')}${comma}`);
        }
    });
    return '{' + NL + lines.join(NL) + NL + '}' + NL;
}

async function readLevel(L, uuidOrUrl) {
    const info = await assetInfo(uuidOrUrl);
    if (!info) throw new Error('Không thấy file level: ' + uuidOrUrl);
    const file = info.file || urlToFs(info.url);
    const data = normalize(JSON.parse(fs.readFileSync(file, 'utf8')));
    return { uuid: info.uuid, url: info.url, name: path.basename(info.url, '.json'), data };
}

const safeName = n => String(n || '').trim().replace(/\.json$/i, '').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_');

/** opts = { overwrite } : file đã có thì chỉ ghi khi overwrite (tự lưu file đang sửa). */
async function saveLevel(L, name, data, opts) {
    const file = safeName(name);
    if (!file) throw new Error('Chưa đặt tên level.');
    const url = `${L.level.levelsDir}/${file}.json`;
    const text = formatLevel(normalizeForSave(data));
    const exists = !!(await assetInfo(url));
    if (exists && !(opts && opts.overwrite)) throw new Error(`Đã có ${file}.json. Đặt tên khác.`);
    if (exists) await req('asset-db', 'save-asset', url, text);
    else await req('asset-db', 'create-asset', url, text);
    const info = await assetInfo(url);
    return { url, uuid: info && info.uuid, name: file, existed: exists };
}

/** Bỏ lane rỗng thừa ở cuối (giữ đủ 4), bỏ trường pack = 0. */
function normalizeForSave(d) {
    const o = normalize(d);
    o.grid = o.grid.map(col => col.map(t => {
        const x = Object.assign({}, t);
        if (!x.pack) delete x.pack;
        return x;
    }));
    while (o.grid.length > 4 && !o.grid[o.grid.length - 1].length) o.grid.pop();
    return o;
}

// ---------- scene helpers ----------

function childPath(t, rel) {
    let cur = t;
    for (const n of String(rel || '').split(SL).filter(Boolean)) {
        cur = cur && (cur.children || []).find(c => c.name === n);
        if (!cur) return null;
    }
    return cur;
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

function flatten(t, out) {
    out = out || [];
    out.push(t.uuid);
    for (const c of t.children || []) flatten(c, out);
    return out;
}

const tree = uuid => req('scene', 'query-node-tree', uuid);
const dump = uuid => req('scene', 'query-node', uuid);

function prefabAssetOf(d, uuid) {
    const p = d && d.__prefab__;
    if (!p || !p.uuid) return null;
    if (p.rootUuid && p.rootUuid !== uuid) return null;
    return p.uuid;
}

function close(a, b) {
    if (a === b) return true;
    if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-3;
    if (a && b && typeof a === 'object' && typeof b === 'object') {
        if ('uuid' in a || 'uuid' in b) return (a.uuid || '') === (b.uuid || '');
        const ks = Object.keys(a);
        return ks.every(k => close(a[k], b[k]));
    }
    return false;
}

// ---------- lập kế hoạch ----------

const C = (r, g, b, a) => ({ r: Math.round(r), g: Math.round(g), b: Math.round(b), a: Math.round(a == null ? 255 : a) });
const mulColor = (base, tint) => C(base.r * tint.r / 255, base.g * tint.g / 255, base.b * tint.b / 255, base.a * tint.a / 255);

/**
 * ctx = { L, cat, board (tree), sceneInfo (levelContext), defaults: { slotId: prefabUuid } }
 * Trả về { ops, notes, watch: [uuid] }.
 */
async function plan(ctx, data, opts) {
    const { L, cat, board, sceneInfo } = ctx;
    const cfg = L.level;
    const ops = [], notes = [], watch = new Set();
    const set = (node, prop, type, value, extra) => ops.push(Object.assign({ op: 'set', node, prop, type, value }, extra || {}));
    const lvl = normalize(data);
    let keyN = 0;
    const newKey = p => `${p}#${keyN++}`;
    const dumps = new Map();
    const dumpOf = async u => {
        if (!dumps.has(u)) dumps.set(u, await dump(u));
        return dumps.get(u);
    };
    const watchTree = t => t && flatten(t).forEach(u => watch.add(u));

    // ----- lane topping -----
    const lanesRoot = childPath(board, cfg.lanes);
    if (!lanesRoot) notes.push(`⚠ Không thấy ${cfg.lanes} trong Board: bỏ qua lane.`);
    else {
        const laneNodes = (lanesRoot.children || []).filter(c => /^Lane_\d+$/.test(c.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        const lcfg = sceneInfo.lanes || { spaceY: 23.88, viewDepth: 420.8196, backTint: C(99, 100, 103) };
        const backTint = lcfg.backTint || C(99, 100, 103);
        const all = laneUnits(lvl.grid, laneNodes.length);
        if (lvl.grid.length > laneNodes.length) notes.push(`Level có ${lvl.grid.length} cột, scene có ${laneNodes.length} lane: cột thừa dồn vào lane ngắn nhất (như runtime).`);
        for (let l = 0; l < laneNodes.length; l++) {
            const lane = laneNodes[l];
            watchTree(lane);
            const list = all[l];
            const old = [];
            for (const c of lane.children || []) old.push({ uuid: c.uuid, name: c.name, asset: prefabAssetOf(await dumpOf(c.uuid), c.uuid), tree: c });
            const refs = [];
            const reused = new Set();
            // khối r giữ lại node cũ thứ r nếu cùng prefab; còn lại xoá / tạo mới
            list.forEach((u, r) => {
                const size = Math.min(3, u.length);
                const asset = cat.blocks[size];
                if (old[r] && old[r].asset === asset) {
                    refs.push({ uuid: old[r].uuid, old: old[r] });
                    reused.add(r);
                } else refs.push({ key: newKey(`${lane.name}/Block_${r}`), asset, size });
            });
            old.forEach((o, r) => {
                if (!reused.has(r)) ops.push({ op: 'remove', uuid: o.uuid, what: `${lane.name}/${o.name}` });
            });
            refs.forEach((x, r) => {
                if (x.key) ops.push({ op: 'create', key: x.key, parent: { uuid: lane.uuid }, asset: x.asset, name: `Block_${r}`, what: `${lane.name}/Block_${r} (${['', 'ToppingCell', 'ToppingPack2', 'ToppingPack3'][x.size]})` });
            });
            if (refs.length) ops.push({ op: 'order', parent: { uuid: lane.uuid }, items: refs.map(x => (x.key ? { key: x.key } : { uuid: x.uuid })), what: `${lane.name}: thứ tự khối` });
            // vị trí như NDLanes.rowY (khối ngoài tầm nhìn vẫn bake nhưng tắt)
            let prevBottom = 0;
            list.forEach((u, r) => {
                const size = Math.min(3, u.length);
                const m = sceneInfo.blocks[size];
                const base = refs[r].key ? { key: refs[r].key } : { uuid: refs[r].uuid };
                const at = rel => Object.assign({ rel }, base);
                const y = r === 0 ? 0 : prevBottom - lcfg.spaceY - m.top;
                prevBottom = y + m.bottom;
                const front = r === 0;
                const visible = front || (y + m.top >= -lcfg.viewDepth - 0.01 && r <= 17);
                const label = `${lane.name}/Block_${r}`;
                if (refs[r].uuid && refs[r].old.name !== `Block_${r}`) set(at(''), 'name', 'String', `Block_${r}`, { what: `${label}: đổi tên` });
                set(at(''), 'position', 'cc.Vec3', { x: 0, y, z: 0 }, { what: `${label}: y ${y.toFixed(1)}` });
                set(at(''), 'active', 'Boolean', visible, { what: `${label}: ${visible ? 'hiện' : 'tắt (ngoài tầm nhìn)'}` });
                u.forEach((t, k) => {
                    const ic = m.icons[k];
                    const tp = cat.toppings[t.t];
                    if (!ic || !tp) return;
                    set(at(ic.rel), 'spriteFrame', 'cc.SpriteFrame', { uuid: tp.frame }, { comp: 'cc.Sprite', what: `${label}: ${tp.key}${u.length > 1 ? ' (ô ' + (k + 1) + ')' : ''}` });
                    set(at(ic.rel), 'contentSize', 'cc.Size', { width: tp.w, height: tp.h }, { comp: 'cc.UITransform', what: `${label}: cỡ icon` });
                    const s = (Math.max(ic.w, ic.h) * ic.s) / Math.max(tp.w, tp.h);
                    set(at(ic.rel), 'scale', 'cc.Vec3', { x: s, y: s, z: 1 }, { what: `${label}: scale icon` });
                });
                const n = u[0].n || 1;
                if (m.count) set(at(m.count), 'active', 'Boolean', u.length === 1 && front && n > 1, { what: `${label}: số ${u.length === 1 && front && n > 1 ? 'hiện' : 'ẩn'}` });
                if (m.label && u.length === 1) set(at(m.label), 'string', 'String', String(n), { comp: 'cc.Label', what: `${label}: ×${n}` });
                if (m.glow) set(at(m.glow), 'active', 'Boolean', front, { what: `${label}: viền trắng ${front ? 'bật' : 'tắt'}` });
                if (visible) {
                    for (const sp of m.sprites) set(at(sp.rel), 'color', 'cc.Color', front ? sp.color : mulColor(sp.color, backTint), { comp: 'cc.Sprite', what: `${label}: màu ${front ? 'trước' : 'sau'}` });
                }
            });
        }
    }

    // ----- trạm pha: trạm i = ly i -----
    const stations = childPath(board, cfg.stations);
    if (!stations) notes.push(`⚠ Không thấy ${cfg.stations} trong Board: bỏ qua trạm.`);
    else {
        const list = (stations.children || []).filter(c => /^Station_\d+$/.test(c.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        for (let i = 0; i < list.length; i++) {
            const st = list[i];
            const cup = lvl.cups[i];
            const d = cup && cat.drinks[cup.drink];
            const anchor = childPath(st, 'CupAnchor');
            watch.add(st.uuid);
            if (anchor) watchTree(anchor);
            watchTree(childPath(st, 'Recipe'));
            if (anchor) {
                const kids = anchor.children || [];
                let keep = null;
                if (d) for (const c of kids) if (!keep && prefabAssetOf(await dumpOf(c.uuid), c.uuid) === d.prefab) keep = c;
                for (const c of kids) if (c !== keep) ops.push({ op: 'remove', uuid: c.uuid, what: `${st.name}/CupAnchor/${c.name}` });
                if (d && !keep) ops.push({ op: 'create', key: newKey(st.name + '/cup'), parent: { uuid: anchor.uuid }, asset: d.prefab, name: 'Cup_' + d.cup, what: `${st.name}: ly ${d.cup}` });
                else if (keep) set({ uuid: keep.uuid, rel: '' }, 'active', 'Boolean', true, { what: `${st.name}: giữ ly ${keep.name}` });
            }
            if (!d) {
                notes.push(`${st.name}: level không có ly thứ ${i + 1}, để trống.`);
                continue;
            }
            const rec = cupRecipe(cat, cup);
            rec.slice(0, 4).forEach((tid, k) => {
                const tp = cat.toppings[tid];
                if (tp) set({ uuid: st.uuid, rel: `Recipe/Slot_${k}/Icon` }, 'spriteFrame', 'cc.SpriteFrame', { uuid: tp.frame }, { comp: 'cc.Sprite', what: `${st.name}: công thức ${k + 1} = ${tp.key}` });
            });
            // ghi lại count (kể cả bằng cũ) để RecipeCardView xếp và fit icon mới
            set({ uuid: st.uuid, rel: '' }, 'count', 'Integer', Math.max(1, Math.min(4, rec.length)), { comp: 'RecipeCardView', force: true, what: `${st.name}: ${rec.length} topping` });
        }
    }

    // ----- băng chuyền: ly 4..7 -----
    const conv = childPath(board, cfg.conveyor);
    if (!conv) notes.push(`⚠ Không thấy ${cfg.conveyor} trong Board: bỏ qua băng chuyền.`);
    else {
        const nSt = stations ? (stations.children || []).filter(c => /^Station_\d+$/.test(c.name)).length : 4;
        for (let s = 0; s < 4; s++) {
            const slot = childPath(conv, 'Slot_' + s);
            if (!slot) continue;
            watchTree(slot);
            const cup = lvl.cups[nSt + s];
            const d = cup && cat.drinks[cup.drink];
            set({ uuid: slot.uuid, rel: '' }, 'active', 'Boolean', !!d, { what: `CupConveyor/Slot_${s}: ${d ? 'hiện' : 'tắt (hết ly)'}` });
            if (!d) continue;
            const at = { uuid: slot.uuid, rel: 'Tile/Cup' };
            set(at, 'spriteFrame', 'cc.SpriteFrame', { uuid: d.plain.frame }, { comp: 'cc.Sprite', what: `CupConveyor/Slot_${s}: ${d.cup}` });
            set(at, 'contentSize', 'cc.Size', { width: d.plain.w, height: d.plain.h }, { comp: 'cc.UITransform', what: `CupConveyor/Slot_${s}: cỡ ly` });
            set(at, 'anchorPoint', 'cc.Vec2', { x: d.plain.ax, y: d.plain.ay }, { comp: 'cc.UITransform', what: `CupConveyor/Slot_${s}: pivot ly` });
        }
    }

    // ----- khách -----
    const area = childPath(board, cfg.customerArea);
    if (!area) notes.push(`⚠ Không thấy ${cfg.customerArea} trong Board: bỏ qua khách.`);
    else {
        const n = lvl.customers.length;
        // Đơn level để trống khách: chọn trong danh sách khách random của map (NDCustomers.prefabs trong scene).
        // Xáo theo hash dữ liệu level để xem trước và bake thật ra cùng kết quả; không trùng khách giữa các chỗ.
        const pool = (ctx.pool || []).slice();
        let seed = 0;
        for (const ch of JSON.stringify(lvl.customers) + (lvl.number || '')) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
        for (let k = pool.length - 1; k > 0; k--) {
            seed = (seed * 1103515245 + 12345) >>> 0;
            const j = seed % (k + 1);
            [pool[k], pool[j]] = [pool[j], pool[k]];
        }
        const poolNames = new Set(pool.map(p => p.name));
        const taken = new Set();
        for (let i = 0; i < Math.min(n, cfg.spots.length); i++) {
            const lk = (lvl.looks || [])[i];
            if (lk) taken.add(lk);
        }
        for (let i = 0; i < cfg.spots.length; i++) {
            const s = L.slots.find(x => x.id === cfg.spots[i]);
            if (!s) continue;
            const spot = childPath(board, s.anchor);
            if (!spot) {
                notes.push(`⚠ Không thấy chỗ đứng ${s.anchor}.`);
                continue;
            }
            watchTree(spot);
            const kids = [];
            for (const c of spot.children || []) if (!/^__/.test(c.name) && prefabAssetOf(await dumpOf(c.uuid), c.uuid)) kids.push(c);
            if (i < n) {
                let want = (lvl.looks || [])[i] && ctx.looks ? ctx.looks[lvl.looks[i]] : null;
                let why = 'level chọn';
                if (!want && pool.length) {
                    // khách đang đứng có trong danh sách random (và chưa ai dùng) thì giữ
                    const keep = kids.find(c => poolNames.has(c.name) && !taken.has(c.name));
                    if (keep) {
                        taken.add(keep.name);
                        for (const c of kids) if (c !== keep) ops.push({ op: 'remove', uuid: c.uuid, what: `${s.label || s.id}: bỏ ${c.name} (node thừa)` });
                        continue;
                    }
                    want = pool.find(p => !taken.has(p.name)) || pool[i % pool.length];
                    taken.add(want.name);
                    why = 'random trong danh sách khách';
                }
                if (kids.length && (!want || kids.some(c => c.name === want.name))) continue; // giữ khách đang đứng
                if (want) for (const c of kids) ops.push({ op: 'remove', uuid: c.uuid, what: `${s.label || s.id}: bỏ ${c.name} (${why} ${want.name})` });
                const def = want || ctx.defaults[s.id];
                const asset = def && def.uuid;
                if (!asset) {
                    notes.push(`⚠ ${s.label || s.id}: chưa có prefab khách mặc định.`);
                    continue;
                }
                const key = newKey(s.id);
                ops.push({ op: 'create', key, parent: { uuid: spot.uuid }, asset, name: def.name, what: `${s.label || s.id}: thêm khách` });
                if (s.tint) {
                    const tint = C(s.tint[0], s.tint[1], s.tint[2], s.tint[3]);
                    ops.push({ op: 'tint', node: { key, rel: s.tintPath || '' }, color: tint, what: `${s.label || s.id}: tint` });
                }
            } else {
                for (const c of kids) ops.push({ op: 'remove', uuid: c.uuid, what: `${s.label || s.id}: bỏ ${c.name} (level có ${n} khách)` });
            }
        }
        // khách level chỉ định mà không nằm trong danh sách random -> NDCustomers.levelPrefabs (runtime mới tạo được)
        if (ctx.looks) {
            const extra = [];
            for (const lk of new Set((lvl.looks || []).filter(Boolean))) {
                const p = ctx.looks[lk];
                if (p && !poolNames.has(lk)) extra.push(p);
            }
            watch.add(area.uuid);
            set({ uuid: area.uuid, rel: '' }, 'levelPrefabs', 'cc.Prefab', extra.map(p => ({ type: 'cc.Prefab', value: { uuid: p.uuid } })),
                { comp: 'NDCustomers', force: true, what: `Khách level ngoài danh sách random: ${extra.length ? extra.map(p => p.name).join(', ') : 'không có'}` });
        }
        const sides = [['right', 0], ['left', 1]];
        for (const [side, ci] of sides) {
            const panel = childPath(board, cfg.panels[side]);
            if (!panel) continue;
            watchTree(panel);
            const order = lvl.customers[ci];
            set({ uuid: panel.uuid, rel: '' }, 'active', 'Boolean', !!order, { what: `Đơn ${side === 'right' ? 'phải' : 'trái'}: ${order ? 'hiện' : 'ẩn (không có khách)'}` });
            if (!order) continue;
            const items = order.slice(0, 4);
            items.forEach((di, k) => {
                const d = cat.drinks[di];
                if (d) set({ uuid: panel.uuid, rel: `Items/Item_${k}` }, 'spriteFrame', 'cc.SpriteFrame', { uuid: d.full }, { comp: 'cc.Sprite', what: `Đơn ${side === 'right' ? 'phải' : 'trái'} ${k + 1}: ${d.cup}` });
            });
            set({ uuid: panel.uuid, rel: '' }, 'count', 'Integer', Math.max(1, items.length), { comp: 'OrderPanelView', force: true, what: `Đơn ${side === 'right' ? 'phải' : 'trái'}: ${items.length} món` });
        }
    }

    // ----- NDGame -----
    if (!sceneInfo.game) notes.push('Scene không có component NDGame: không ghi levelData.');
    else {
        watch.add(sceneInfo.game);
        set({ uuid: sceneInfo.game, rel: '' }, 'levelData', 'String', JSON.stringify(normalizeForSave(lvl)), { comp: 'NDGame', what: 'NDGame.levelData' });
        if (opts && opts.levelUuid) set({ uuid: sceneInfo.game, rel: '' }, 'level', 'cc.JsonAsset', { uuid: opts.levelUuid }, { comp: 'NDGame', what: 'NDGame.level = ' + (opts.levelName || opts.levelUuid) });
    }
    return { ops, notes, watch: [...watch] };
}

// ---------- chạy kế hoạch ----------

function makeRunner(dry) {
    const keys = new Map(); // key -> uuid
    const trees = new Map();
    const dumps = new Map();
    const treeOf = async u => {
        if (!trees.has(u)) trees.set(u, await tree(u));
        return trees.get(u);
    };
    const dumpOf = async u => {
        if (!dumps.has(u)) dumps.set(u, await dump(u));
        return dumps.get(u);
    };
    /** uuid của ref, null nếu là node sẽ tạo (dry run) hoặc không thấy. */
    const resolve = async ref => {
        const base = ref.uuid || keys.get(ref.key);
        if (!base) return null;
        if (!ref.rel) return base;
        const t = childPath(await treeOf(base), ref.rel);
        return t ? t.uuid : null;
    };
    const compIndex = (d, type) => (d.__comps__ || []).findIndex(c => c.type === type);
    return {
        keys,
        async run(op, log) {
            if (op.op === 'remove') {
                if (!dry) await req('scene', 'remove-node', { uuid: op.uuid });
                return 'xoá';
            }
            if (op.op === 'create') {
                if (dry) return 'tạo';
                const parent = await resolve(op.parent);
                const args = { parent, assetUuid: op.asset };
                if (op.name) args.name = op.name;
                const u = await req('scene', 'create-node', args);
                // create-node trả về bản sao không liên kết: nối lại để vẫn là prefab instance
                await req('scene', 'link-prefab', u, op.asset);
                keys.set(op.key, u);
                trees.delete(parent);
                return 'tạo';
            }
            if (op.op === 'order') {
                if (dry) return 'xếp';
                const parent = await resolve(op.parent);
                const items = [];
                for (const r of op.items) items.push(await resolve(r));
                for (let i = 0; i < items.length; i++) {
                    const kids = (await tree(parent)).children || [];
                    const from = kids.findIndex(c => c.uuid === items[i]);
                    if (from >= 0 && from !== i) await req('scene', 'move-array-element', { uuid: parent, path: 'children', target: from, offset: i - from });
                }
                trees.delete(parent);
                return 'xếp';
            }
            if (op.op === 'tint') {
                if (dry) return 'tint';
                const start = await resolve(op.node);
                if (!start) return 'bỏ';
                const list = flatten(await tree(start));
                for (const u of list) {
                    const d = await dump(u);
                    const i = compIndex(d, 'cc.Sprite');
                    if (i >= 0) await req('scene', 'set-property', { uuid: u, path: `__comps__.${i}.color`, dump: { type: 'cc.Color', value: op.color } });
                }
                return 'tint';
            }
            if (op.op === 'set') {
                const u = await resolve(op.node);
                if (!u) {
                    if (dry && op.node.key) return 'đặt';
                    log.push(`  ⚠ không thấy node ${op.node.rel || '(gốc)'} cho: ${op.what}`);
                    return 'bỏ';
                }
                const d = await dumpOf(u);
                let p = op.prop, cur, type = op.type;
                if (op.comp) {
                    const i = compIndex(d, op.comp);
                    if (i < 0) {
                        log.push(`  ⚠ node ${d.name && d.name.value} không có ${op.comp}: ${op.what}`);
                        return 'bỏ';
                    }
                    p = `__comps__.${i}.${op.prop}`;
                    const e = d.__comps__[i].value && d.__comps__[i].value[op.prop];
                    cur = e && e.value;
                    if (e && e.type && op.type === 'Integer') type = e.type;
                } else cur = d[op.prop] && d[op.prop].value;
                if (!op.force && cur !== undefined && close(op.value, cur)) return 'giữ';
                if (!dry) {
                    await req('scene', 'set-property', { uuid: u, path: p, dump: { type, value: op.value } });
                    dumps.delete(u);
                }
                return 'đặt';
            }
            return 'bỏ';
        },
    };
}

module.exports = { loadCatalog, resetCatalog, normalize, readLevel, saveLevel, plan, makeRunner, sceneScript, findByName, childPath, units, cupRecipe, formatLevel };
