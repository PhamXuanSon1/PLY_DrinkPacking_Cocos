'use strict';

/**
 * Drink Map Composer: ghép các prefab NewDrink thành map trên node "Board" của scene đang mở.
 *
 * Mỗi "vị trí" (slot, khai báo trong data/layout.json) giữ đúng một prefab instance:
 *  - slot "node": con trực tiếp của Board, tên cố định (Background, Counter, Station_0...). Thứ tự vẽ các
 *    con của Board lấy theo `boardOrder` trong layout (được ghi cả node không phải slot, vd VipLights), không có
 *    thì theo thứ tự slot trong layout.json.
 *  - slot "anchor": con đầu tiên của một node neo bên trong instance khác (vd CustomerArea/Spot_Right
 *    giữ khách, CustomerArea/PanelRight giữ bong bóng đơn).
 *
 * Đổi prefab của một slot (swap) giữ lại những gì đã làm trên instance cũ:
 *  1. vị trí / xoay / scale / bật tắt và thứ tự anh em của node gốc;
 *  2. các node gắn thêm vào instance (cốc trên trạm, khách ở chỗ đứng, block topping trên làn...) được
 *     chuyển sang node cùng đường dẫn trong instance mới;
 *  3. các override (thuộc tính đã sửa so với prefab, vd hình topping trên thẻ công thức, cốc trên băng
 *     chuyền, số món trong đơn) được tìm bằng cách so instance cũ với một bản sạch của prefab cũ, rồi
 *     ghi lại lên node cùng đường dẫn trong instance mới.
 * Mọi thao tác đi qua lệnh của editor (create-node + link-prefab, set-property, set-parent) để được ghi
 * thành override của prefab instance và lưu cùng scene.
 */

const fs = require('fs');
const path = require('path');

const level = require('./level');
const redirect = require('./redirect');
const itemPools = require('./item-pools');

const PKG = 'drink-map-composer';
const LAYOUT_FILE = path.join(__dirname, 'data', 'layout.json');

const req = (...a) => Editor.Message.request(...a);

/** Tên scene đang mở (không đuôi .scene); '' nếu không biết. */
async function currentSceneName() {
    try {
        const uuid = await Editor.Message.request('scene', 'query-current-scene');
        const info = uuid ? await Editor.Message.request('asset-db', 'query-asset-info', uuid) : null;
        return info ? String(info.name).replace(/\.(scene|prefab)$/, '') : '';
    } catch (e) {
        return '';
    }
}

/**
 * Đọc lại mỗi lần gọi để sửa layout.json không cần tải lại extension.
 * Scene đang mở có trong `sceneLayouts` (vd MixBeltScene -> layout_mixbelt.json) thì ghi đè: mảng slots / migrate
 * và các khoá đơn thay hẳn; level, kinds, themeAlias gộp vào bản gốc.
 */
async function readLayout() {
    const L = JSON.parse(fs.readFileSync(LAYOUT_FILE, 'utf8'));
    const file = L.sceneLayouts && L.sceneLayouts[await currentSceneName()];
    if (!file) return L;
    const o = JSON.parse(fs.readFileSync(path.join(path.dirname(LAYOUT_FILE), file), 'utf8'));
    delete o.note;
    return Object.assign({}, L, o, {
        level: Object.assign({}, L.level, o.level || {}),
        kinds: Object.assign({}, L.kinds, o.kinds || {}),
        themeAlias: Object.assign({}, L.themeAlias, o.themeAlias || {}),
        layoutFile: file,
    });
}

const urlToFs = url => path.join(Editor.Project.path, url.replace(/^db:\/\//, '').split('/').join(path.sep));
const baseName = url => url.split('/').pop().replace(/\.prefab$/, '');
const slotLabel = (L, s) => s.label || (L.kinds[s.kind] && L.kinds[s.kind].label) || s.id;

async function assetInfo(urlOrUuid) {
    try {
        return await req('asset-db', 'query-asset-info', urlOrUuid);
    } catch (e) {
        return null;
    }
}

/** A dependency still in resources must keep its bundle. Never exclude referenced assets. */
async function referencesLegacyResources(sceneUrl) {
    const seen = new Set(), pending = [sceneUrl];
    while (pending.length) {
        const key = pending.pop();
        if (seen.has(key)) continue;
        seen.add(key);
        const info = await assetInfo(key);
        if (!info) continue;
        if (info.url && info.url.startsWith('db://assets/resources/')) return true;
        if (!info.file || !/\.(scene|prefab|mtl|anim|json|atlas|fnt)$/i.test(info.file)) continue;
        const text = fs.readFileSync(info.file, 'utf8');
        for (const m of text.matchAll(/"__uuid__"\s*:\s*"([^"]+)"/g)) pending.push(m[1]);
    }
    return false;
}

// ---------- danh mục prefab ----------

function themeOf(L, token, rel) {
    if (token) return (L.themeAlias && L.themeAlias[token]) || token;
    const m = /(?:^|\/)Themes\/([^/]+)\//.exec(rel);
    if (m) return m[1];
    return L.defaultTheme || 'Default';
}

/** Mọi prefab dưới prefabRoot, kèm loại (kind), theme và số kiểu (look, cho khách) đoán từ tên file. */
async function scanPrefabs(L) {
    const list = (await req('asset-db', 'query-assets', { pattern: L.prefabRoot + '/**/*.prefab' })) || [];
    const kinds = Object.entries(L.kinds).map(([k, def]) => [k, new RegExp(def.match)]);
    const out = [];
    for (const a of list) {
        if (!a.url || !a.url.endsWith('.prefab')) continue;
        const name = baseName(a.url);
        const rel = a.url.slice(L.prefabRoot.length + 1);
        let kind = null, token = '', look = null;
        for (const [k, re] of kinds) {
            const m = re.exec(name);
            if (!m) continue;
            const g = m.groups || {};
            kind = k;
            token = g.theme || '';
            look = g.look != null ? Number(g.look) : null;
            break;
        }
        out.push({ uuid: a.uuid, url: a.url, rel, name, kind, theme: kind ? themeOf(L, token, rel) : null, look });
    }
    out.sort((x, y) => x.rel.localeCompare(y.rel));
    return out;
}

/** CustomerView.gender trên gốc prefab khách (component duy nhất có trường gender số), 0 = không đặt. */
function prefabGender(arr) {
    const v = arr.find(o => o && typeof o.gender === 'number' && o.node);
    return v && v.gender > 0 ? v.gender : 0;
}

/** Khách cho tab Level: prefab Customer_* + các sprite đang bật (body, faceNormal...) để panel ghép chân dung. */
async function customerLooks(L) {
    const prefabs = (await scanPrefabs(L)).filter(p => p.kind === 'Customer');
    const genders = {};
    try {
        const info = await req('asset-db', 'query-asset-info', 'db://assets/9.Levels/NewDrink/Customers/customers.json');
        const j = info && info.file ? JSON.parse(fs.readFileSync(info.file, 'utf8')) : null;
        for (const r of (j && j.regions) || []) for (const c of (r.customers || []).concat(r.vip ? [r.vip] : [])) if (c.prefab) genders[c.prefab] = c.gender || 0;
    } catch (e) { /* không có customers.json: bỏ giới tính */ }
    const files = new Map();
    const fileOfFrame = async u => {
        const base = String(u || '').split('@')[0];
        if (!base) return '';
        if (!files.has(base)) {
            const info = await req('asset-db', 'query-asset-info', base).catch(() => null);
            files.set(base, info && info.file ? path.resolve(info.file) : '');
        }
        return files.get(base);
    };
    const out = [];
    for (const p of prefabs) {
        let arr;
        try { arr = JSON.parse(fs.readFileSync(urlToFs(p.url), 'utf8')); } catch (e) { continue; }
        const rootNode = arr.find(o => o && o.__type__ === 'cc.Prefab');
        const root = rootNode && rootNode.data ? arr[rootNode.data.__id__] : arr.find(o => o && o.__type__ === 'cc.Node');
        const parts = [];
        const walk = async (n, ox, oy, sx, sy, on) => {
            if (!n) return;
            const lp = n._lpos || { x: 0, y: 0 }, ls = n._lscale || { x: 1, y: 1 };
            const x = ox + lp.x * sx, y = oy + lp.y * sy, kx = sx * ls.x, ky = sy * ls.y;
            const active = on && n._active !== false;
            const comps = (n._components || []).map(c => arr[c.__id__]).filter(Boolean);
            const ui = comps.find(c => c.__type__ === 'cc.UITransform');
            const sp = comps.find(c => c.__type__ === 'cc.Sprite');
            const name = n._name;
            if (sp && sp._spriteFrame && ui && (active || /^face(Happy|Angry)$/.test(name))) {
                const w = ui._contentSize.width * Math.abs(kx), h = ui._contentSize.height * Math.abs(ky);
                const a = ui._anchorPoint || { x: 0.5, y: 0.5 };
                parts.push({ name, show: active, file: await fileOfFrame(sp._spriteFrame.__uuid__), frame: sp._spriteFrame.__uuid__, x: x - a.x * w, y: y - a.y * h, w, h });
            }
            for (const c of n._children || []) await walk(arr[c.__id__], x, y, kx, ky, active);
        };
        await walk(root, 0, 0, 1, 1, true);
        const face = id => parts.find(q => q.name === id);
        const short = p.name.replace(/^Customer_/, '');
        out.push({
            // giới tính như runtime (Customers.genderOfPrefab): CustomerView.gender trên prefab, 0 thì customers.json
            name: p.name, uuid: p.uuid, theme: p.theme, look: p.look, gender: prefabGender(arr) || genders[short] || 0,
            parts: parts.filter(q => q.show),
            angry: !!face('faceAngry') && !!face('faceNormal') && face('faceAngry').frame !== face('faceNormal').frame,
            happy: !!face('faceHappy') && !!face('faceNormal') && face('faceHappy').frame !== face('faceNormal').frame,
        });
    }
    return out;
}

/** Prefab mặc định của từng slot (default = tên prefab hoặc đường dẫn trong prefabRoot). */
function slotDefaults(L, prefabs) {
    const byRel = new Map(prefabs.map(p => [p.rel.replace(/\.prefab$/, ''), p]));
    const byName = new Map();
    for (const p of prefabs) if (!byName.has(p.name)) byName.set(p.name, p);
    const out = {};
    for (const s of L.slots) out[s.id] = byRel.get(s.default) || byName.get(String(s.default || '').split('/').pop()) || null;
    return out;
}

// ---------- scene helpers ----------

function findByName(t, name) {
    if (!t) return null;
    if (t.name === name) return t;
    for (const c of t.children || []) {
        const r = findByName(c, name);
        if (r) return r;
    }
    return null;
}

/** Đi theo đường dẫn tên "A/B/C" từ node t (không tính t). */
function childPath(t, rel) {
    let cur = t;
    for (const n of String(rel || '').split('/').filter(Boolean)) {
        cur = cur && (cur.children || []).find(c => c.name === n);
        if (!cur) return null;
    }
    return cur;
}

/** Tìm node khớp đường dẫn "A/B" ở bất kỳ đâu trong cây (node tên A có con B). */
function findPath(t, rel) {
    const segs = String(rel).split('/').filter(Boolean);
    const starts = [];
    (function walk(n) {
        if (n.name === segs[0]) starts.push(n);
        for (const c of n.children || []) walk(c);
    })(t);
    for (const s of starts) {
        const r = childPath(s, segs.slice(1).join('/'));
        if (r) return r;
    }
    return null;
}

async function dump(uuid) {
    return req('scene', 'query-node', uuid);
}

async function setProp(uuid, p, type, value) {
    return req('scene', 'set-property', { uuid, path: p, dump: { type, value } });
}

const tree = uuid => req('scene', 'query-node-tree', uuid);
const removeNode = uuid => req('scene', 'remove-node', { uuid });
const sceneScript = (method, ...args) =>
    req('scene', 'execute-scene-script', { name: PKG, method, args }).catch(() => null);

/** uuid asset prefab nếu node là gốc của một prefab instance, ngược lại null. */
function prefabAssetOf(d, uuid) {
    const p = d && d.__prefab__;
    if (!p || !p.uuid) return null;
    if (p.rootUuid && p.rootUuid !== uuid) return null;
    return p.uuid;
}

async function instantiate(parent, asset, name) {
    const uuid = await req('scene', 'create-node', { parent, assetUuid: asset, name });
    // create-node trả về bản sao không liên kết: nối lại để vẫn là prefab instance
    await req('scene', 'link-prefab', uuid, asset);
    return uuid;
}

async function moveChild(parentUuid, from, to) {
    if (from === to || from < 0 || to < 0) return;
    await req('scene', 'move-array-element', { uuid: parentUuid, path: 'children', target: from, offset: to - from });
}

async function findBoard(L, create, log) {
    const t = await tree();
    const b = findByName(t, L.board.name);
    if (b) return b.uuid;
    if (!create) return null;
    const parent = findPath(t, L.board.parent);
    if (!parent) throw new Error(`Không thấy node "${L.board.parent}" để đặt ${L.board.name}. Mở PlayScene (hoặc scene có node đó) trước.`);
    const u = await req('scene', 'create-node', { parent: parent.uuid, name: L.board.name });
    const s = L.board.scale || 1, p = L.board.position || [0, 0];
    await setProp(u, 'scale', 'cc.Vec3', { x: s, y: s, z: 1 });
    await setProp(u, 'position', 'cc.Vec3', { x: p[0], y: p[1], z: 0 });
    log.push(`Tạo node ${L.board.name} (scale ${s}) dưới ${L.board.parent}`);
    return u;
}

/**
 * Tìm instance đang nằm ở slot. Trả về { parent, node, asset } (node/asset null nếu trống),
 * hoặc null khi chưa có chỗ đặt (anchor không tồn tại).
 */
/**
 * Node neo của slot: đúng đường dẫn trong layout, không có thì node duy nhất cùng tên bên trong prefab cha
 * (prefab thay thế có thể dời neo, vd Wait_2 ra khỏi Queue).
 */
function anchorNode(bt, rel) {
    const exact = childPath(bt, rel);
    if (exact) return exact;
    const segs = String(rel).split('/').filter(Boolean);
    const top = segs.length > 1 && childPath(bt, segs[0]);
    if (!top) return null;
    const last = segs[segs.length - 1];
    const found = [];
    (function walk(n) {
        for (const c of n.children || []) {
            if (c.name === last) found.push(c);
            walk(c);
        }
    })(top);
    return found.length === 1 ? found[0] : null;
}

async function locate(bt, s) {
    const parent = s.node ? bt : anchorNode(bt, s.anchor);
    if (!parent) return null;
    if (s.node) {
        // dup > 1: Board có nhiều node trùng tên slot (thường do copy/undo dở), chỉ node đầu được dùng
        const same = (parent.children || []).filter(c => c.name === s.node);
        if (!same.length) return { parent, node: null, asset: null, dup: 0 };
        return { parent, node: same[0], asset: prefabAssetOf(await dump(same[0].uuid), same[0].uuid), dup: same.length };
    }
    const kids = parent.children || [];
    const dumps = await Promise.all(kids.map(c => dump(c.uuid)));
    const roots = kids.map((c, i) => ({ node: c, asset: prefabAssetOf(dumps[i], c.uuid) })).filter(x => x.asset);
    if (roots.length) return { parent, node: roots[0].node, asset: roots[0].asset, dup: roots.length };
    return { parent, node: kids[0] || null, asset: null, dup: kids.length ? 1 : 0 };
}

// ---------- chụp và so instance ----------

/** Danh sách node theo đường dẫn tên (gốc = ''), trùng tên thì thêm "#k". */
function flatten(t) {
    const out = [];
    (function walk(n, p) {
        out.push({ path: p, uuid: n.uuid, tree: n });
        const seen = {};
        for (const c of n.children || []) {
            const k = (seen[c.name] = (seen[c.name] || 0) + 1);
            const seg = k === 1 ? c.name : c.name + '#' + (k - 1);
            walk(c, p ? p + '/' + seg : seg);
        }
    })(t, '');
    return out;
}
const parentPath = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

const NODE_PROPS = ['active', 'position', 'rotation', 'scale', 'layer'];
const ROOT_PROPS = ['active', 'position', 'rotation', 'scale'];
const SKIP_KEYS = new Set(['uuid', 'name', 'node', '__scriptAsset', '__prefab']);

/** Thuộc tính component đáng chép: thấy được trong Inspector, không chỉ đọc (cộng thêm `enabled`). */
function propEntries(c) {
    return Object.entries(c.value || {}).filter(([k, e]) => {
        if (!e || SKIP_KEYS.has(k) || k.startsWith('_')) return false;
        if (k === 'enabled') return true;
        return e.visible !== false && !e.readonly;
    });
}

function compOcc(comps, i) {
    let occ = 0;
    for (let j = 0; j < i; j++) if (comps[j].type === comps[i].type) occ++;
    return occ;
}

function compIndex(d, type, occ) {
    let n = 0;
    const comps = d.__comps__ || [];
    for (let i = 0; i < comps.length; i++) {
        if (comps[i].type !== type) continue;
        if (n === occ) return i;
        n++;
    }
    return -1;
}

/** uuid node / component -> khoá theo đường dẫn, để so và chép tham chiếu nội bộ giữa hai instance. */
function refMap(entries, dumps) {
    const m = new Map();
    for (const e of entries) {
        m.set(e.uuid, 'N:' + e.path);
        const comps = (dumps[e.path] && dumps[e.path].__comps__) || [];
        comps.forEach((c, i) => {
            const u = c.value && c.value.uuid && c.value.uuid.value;
            if (u) m.set(u, `C:${e.path}|${c.type}|${compOcc(comps, i)}`);
        });
    }
    return m;
}

function norm(v, refs) {
    if (Array.isArray(v)) return v.map(x => norm(x, refs));
    if (v && typeof v === 'object') {
        if (typeof v.uuid === 'string' && refs.has(v.uuid)) return { __ref: refs.get(v.uuid) };
        const o = {};
        for (const k of Object.keys(v)) o[k] = norm(v[k], refs);
        return o;
    }
    return v;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Node tạm của gizmo trong editor (tên bắt đầu bằng "__", không lưu): không phải đồ gắn thêm, không chuyển khi đổi prefab. */
const isEditorTemp = e => /^__/.test((e.tree && e.tree.name) || '');

/**
 * Bản sạch của một prefab: dựng tạm, đọc mọi node rồi xoá. Dùng lại trong cùng một lần áp dụng
 * (4 trạm, 2 bong bóng cùng prefab cũ chỉ phải dựng một lần).
 */
async function freshSnapshot(asset, scratchParent, cache) {
    if (cache && cache.has(asset)) return cache.get(asset);
    const fresh = await instantiate(scratchParent, asset, '__composer_fresh');
    try {
        const list = flatten(await tree(fresh));
        const dumps = await Promise.all(list.map(e => dump(e.uuid)));
        const snap = { by: new Map(list.map(e => [e.path, e])), dumps: new Map(list.map((e, i) => [e.path, dumps[i]])) };
        if (cache) cache.set(asset, snap);
        return snap;
    } finally {
        await removeNode(fresh);
    }
}

/**
 * So instance cũ với bản sạch của chính prefab đó.
 * Trả về { content: [{path, uuid, name}], diffs: [{path, key, type, value, comp?, occ?}], root: dump gốc cũ }.
 */
async function captureInstance(oldUuid, oldAsset, scratchParent, cache) {
    const oldList = flatten(await tree(oldUuid));
    const rootDump = await dump(oldUuid);
    if (!oldAsset) {
        // không phải prefab instance: chỉ giữ được transform của gốc, mọi node con coi như đồ gắn thêm
        return { root: rootDump, diffs: [], content: oldList.filter(e => e.path && !e.path.includes('/') && !isEditorTemp(e)).map(e => ({ path: e.path, uuid: e.uuid, name: e.tree.name })) };
    }
    const fr = await freshSnapshot(oldAsset, scratchParent, cache);
    const content = oldList
        .filter(e => e.path && !isEditorTemp(e) && !fr.by.has(e.path) && fr.by.has(parentPath(e.path)))
        .map(e => ({ path: e.path, uuid: e.uuid, name: e.tree.name }));
    const shared = oldList.filter(e => fr.by.has(e.path));
    // đọc song song: Background có vài chục node, đọc lần lượt chiếm phần lớn thời gian đổi prefab
    const listOld = await Promise.all(shared.map(e => (e.path === '' ? rootDump : dump(e.uuid))));
    const dOld = {}, dFresh = {};
    shared.forEach((e, i) => {
        dOld[e.path] = listOld[i];
        dFresh[e.path] = fr.dumps.get(e.path);
    });
    const refsOld = refMap(shared, dOld);
    const refsFresh = refMap(shared.map(e => fr.by.get(e.path)), dFresh);
    const diffs = [];
    for (const e of shared) {
        const o = dOld[e.path], f = dFresh[e.path];
        for (const k of NODE_PROPS) {
            if (e.path === '' && ROOT_PROPS.includes(k)) continue; // gốc: chép riêng
            if (!o[k] || !f[k]) continue;
            if (!same(o[k].value, f[k].value)) diffs.push({ path: e.path, key: k, type: o[k].type, value: o[k].value });
        }
        const comps = o.__comps__ || [];
        comps.forEach((c, i) => {
            const occ = compOcc(comps, i);
            const fi = compIndex(f, c.type, occ);
            if (fi < 0) return;
            const fc = f.__comps__[fi];
            for (const [k, ent] of propEntries(c)) {
                const fe = fc.value && fc.value[k];
                if (!fe) continue;
                const ov = norm(ent.value, refsOld);
                if (!same(ov, norm(fe.value, refsFresh))) diffs.push({ path: e.path, comp: c.type, occ, key: k, type: ent.type, value: ov });
            }
        });
    }
    return { root: rootDump, diffs, content };
}

/**
 * Ghi các override đã chụp lên instance mới, khớp theo đường dẫn tên. Các lệnh ghi được gửi song song
 * (thứ tự không quan trọng: view được xếp lại sau cùng bằng relayout).
 */
async function replayDiffs(newUuid, diffs) {
    const list = flatten(await tree(newUuid));
    const by = new Map(list.map(e => [e.path, e]));
    // đọc trước (song song) mọi node cần tới: node có diff component + node được tham chiếu tới
    const need = new Set();
    const collect = v => {
        if (Array.isArray(v)) return v.forEach(collect);
        if (v && typeof v === 'object') {
            if (v.__ref && v.__ref.startsWith('C:')) need.add(v.__ref.slice(2).split('|')[0]);
            else Object.values(v).forEach(collect);
        }
    };
    for (const df of diffs) {
        if (df.comp) need.add(df.path);
        collect(df.value);
    }
    const paths = [...need].filter(p => by.has(p));
    const dumps = await Promise.all(paths.map(p => dump(by.get(p).uuid)));
    const cache = new Map(paths.map((p, i) => [p, dumps[i]]));
    const refUuid = key => {
        if (key.startsWith('N:')) {
            const e = by.get(key.slice(2));
            return e ? e.uuid : '';
        }
        const [p, type, occ] = key.slice(2).split('|');
        const d = cache.get(p);
        const i = d ? compIndex(d, type, Number(occ)) : -1;
        return i < 0 ? '' : (d.__comps__[i].value.uuid || {}).value || '';
    };
    const denorm = v => {
        if (Array.isArray(v)) return v.map(denorm);
        if (v && typeof v === 'object') {
            if (v.__ref) return { uuid: refUuid(v.__ref) };
            const o = {};
            for (const k of Object.keys(v)) o[k] = denorm(v[k]);
            return o;
        }
        return v;
    };
    const miss = [];
    const jobs = [];
    for (const df of diffs) {
        const e = by.get(df.path);
        const where = (df.path || '(gốc)') + (df.comp ? ` ${df.comp}.${df.key}` : ` ${df.key}`);
        if (!e) {
            miss.push(where);
            continue;
        }
        let p = df.key, value = df.value;
        if (df.comp) {
            const i = compIndex(cache.get(df.path), df.comp, df.occ);
            if (i < 0) {
                miss.push(where);
                continue;
            }
            p = `__comps__.${i}.${df.key}`;
            value = denorm(df.value);
        }
        jobs.push(setProp(e.uuid, p, df.type, value).then(() => true, err => {
            miss.push(where + ' (' + err.message + ')');
            return false;
        }));
    }
    const ok = (await Promise.all(jobs)).filter(Boolean).length;
    return { ok, miss };
}

async function applyTint(uuid, s) {
    if (!s.tint) return;
    const t = await tree(uuid);
    const start = s.tintPath ? childPath(t, s.tintPath) || t : t;
    const color = { r: s.tint[0], g: s.tint[1], b: s.tint[2], a: s.tint.length > 3 ? s.tint[3] : 255 };
    const list = flatten(start);
    const dumps = await Promise.all(list.map(e => dump(e.uuid)));
    await Promise.all(list.map((e, k) => {
        const i = compIndex(dumps[k], 'cc.Sprite', 0);
        return i < 0 ? null : setProp(e.uuid, `__comps__.${i}.color`, 'cc.Color', color);
    }));
}

/**
 * Cho các view tự xếp lại (layout.json "relayout": { CompType: "prop" }) bằng cách ghi lại đúng giá trị
 * hiện tại của prop (setter chạy lại layout). Cần sau khi chép override: vị trí / kích thước con do view
 * tính theo thông số của prefab cũ, prefab mới có thể khác (vd ô bong bóng 52 thay vì 64).
 */
async function relayout(L, uuid) {
    const map = L.relayout || {};
    if (!Object.keys(map).length) return 0;
    const list = flatten(await tree(uuid));
    const dumps = await Promise.all(list.map(e => dump(e.uuid)));
    const jobs = [];
    for (let k = 0; k < list.length; k++) {
        const comps = dumps[k].__comps__ || [];
        for (let i = 0; i < comps.length; i++) {
            const prop = map[comps[i].type];
            const ent = prop && comps[i].value && comps[i].value[prop];
            if (ent) jobs.push(setProp(list[k].uuid, `__comps__.${i}.${prop}`, ent.type, ent.value));
        }
    }
    await Promise.all(jobs);
    return jobs.length;
}

/**
 * Thứ tự vẽ các node con của Board: `boardOrder` trong layout (tên node, gồm cả node không phải slot như VipLights)
 * nếu có, không thì theo thứ tự các slot node. Slot node không có trong boardOrder được nối vào cuối.
 */
function boardOrder(L) {
    const slots = L.slots.filter(x => x.node).map(x => x.node);
    if (!Array.isArray(L.boardOrder) || !L.boardOrder.length) return slots;
    return L.boardOrder.concat(slots.filter(n => !L.boardOrder.includes(n)));
}

/** Đặt node slot mới tạo ngay sau node đứng trước nó (theo boardOrder) đang có trên Board. */
async function placeInOrder(L, s, boardUuid, uuid) {
    const kids = (await tree(boardUuid)).children || [];
    const order = boardOrder(L);
    const before = order.slice(0, order.indexOf(s.node));
    let to = 0;
    kids.forEach((c, i) => {
        if (before.includes(c.name)) to = i + 1;
    });
    await moveChild(boardUuid, kids.findIndex(c => c.uuid === uuid), to);
}

/** Đảm bảo các node con của Board đứng đúng thứ tự vẽ (boardOrder). Trả về số node đã dời. */
async function reorder(L, boardUuid) {
    let prev = -1, moved = 0;
    for (const name of boardOrder(L)) {
        const kids = (await tree(boardUuid)).children || [];
        const idx = kids.findIndex(c => c.name === name);
        if (idx < 0) continue;
        if (idx > prev) {
            prev = idx;
            continue;
        }
        await moveChild(boardUuid, idx, prev);
        moved++;
    }
    return moved;
}

async function swap(L, s, cur, asset, name, boardUuid, log, prof, cache) {
    const label = slotLabel(L, s);
    let tick = Date.now();
    const lap = k => {
        if (!prof) return;
        const now = Date.now();
        prof[k] = (prof[k] || 0) + now - tick;
        tick = now;
    };
    const cap = await captureInstance(cur.node.uuid, cur.asset, boardUuid, cache);
    lap('chụp instance cũ');
    const parentUuid = cur.parent.uuid;
    const newUuid = await instantiate(parentUuid, asset, name);
    // thay đúng chỗ của node cũ
    const kids = (await tree(parentUuid)).children || [];
    await moveChild(parentUuid, kids.findIndex(c => c.uuid === newUuid), kids.findIndex(c => c.uuid === cur.node.uuid));
    await Promise.all(ROOT_PROPS.filter(k => cap.root[k]).map(k => setProp(newUuid, k, cap.root[k].type, cap.root[k].value)));
    lap('tạo instance mới');
    const rep = await replayDiffs(newUuid, cap.diffs);
    lap('chép chỉnh sửa');
    if (rep.ok) await relayout(L, newUuid);
    lap('xếp lại view');
    // chuyển đồ gắn thêm sang node cùng đường dẫn; prefab mới thiếu chỗ đó thì thử node cùng tên (duy nhất)
    // ở chỗ khác, không có nữa thì đặt tạm dưới gốc: không bao giờ xoá cốc / khách / block của người dùng
    const newList = flatten(await tree(newUuid));
    const by = new Map(newList.map(e => [e.path, e]));
    const byName = new Map();
    for (const e of newList) byName.set(e.tree.name, (byName.get(e.tree.name) || []).concat(e));
    const moved = [], renamed = [], parked = [];
    for (const c of cap.content) {
        const pp = parentPath(c.path);
        let target = by.get(pp);
        if (!target) {
            const pname = pp.split('/').pop().replace(/#\d+$/, '');
            const cands = (pname && byName.get(pname)) || [];
            if (cands.length === 1) {
                target = cands[0];
                renamed.push(`${c.name} -> ${target.path}`);
            } else {
                target = by.get('');
                parked.push(`${c.name} (cần chỗ ${pp})`);
            }
        }
        await req('scene', 'set-parent', { parent: target.uuid, uuids: [c.uuid], keepWorldTransform: false });
        moved.push(c.name);
    }
    lap('chuyển node gắn thêm');
    await removeNode(cur.node.uuid);
    lap('xoá instance cũ');
    const from = cur.asset ? baseName(((await assetInfo(cur.asset)) || {}).url || cur.asset) : cur.node.name;
    let line = `${label}: ${from} -> ${baseName((await assetInfo(asset)).url)}`;
    const extra = [];
    if (rep.ok) extra.push(`giữ ${rep.ok} chỉnh sửa`);
    if (moved.length) extra.push(`chuyển ${moved.length} node (${moved.slice(0, 4).join(', ')}${moved.length > 4 ? '...' : ''})`);
    if (extra.length) line += ' — ' + extra.join(', ');
    log.push(line);
    if (rep.miss.length) log.push(`  ⚠ prefab mới không có chỗ cho ${rep.miss.length} chỉnh sửa: ${rep.miss.slice(0, 5).join('; ')}${rep.miss.length > 5 ? '...' : ''}`);
    if (renamed.length) log.push(`  ⚠ đường dẫn khác prefab cũ, đặt vào node cùng tên: ${renamed.join('; ')}`);
    if (parked.length) log.push(`  ⚠ prefab mới không có chỗ, đặt tạm dưới gốc ${name}: ${parked.join('; ')} — kéo vào đúng chỗ hoặc Ctrl+Z`);
    return newUuid;
}

// ---------- file cấu hình map ----------

/** Danh sách khách của map: key trong panel, trường trong file map, nhãn log. */
const POOL_FIELDS = [['pool', 'customerPool', 'Khách random'], ['vipPool', 'vipCustomerPool', 'VIP random'], ['couplePool', 'coupleCustomerPool', 'Khách đôi']];

const safeName = n => String(n || '').trim().replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_');

/** Node có Customers (danh sách khách random) trong cây Board: { uuid, index, pool[] } | null. */
async function customerPoolOf(bt) {
    let hit = null;
    (function walk(n) {
        if (hit) return;
        if ((n.components || []).some(c => c.type === 'Customers')) hit = n;
        (n.children || []).forEach(walk);
    })(bt);
    if (!hit) return null;
    const d = await dump(hit.uuid);
    const index = (d.__comps__ || []).findIndex(c => c.type === 'Customers');
    if (index < 0) return null;
    const readPool = field => ((d.__comps__[index].value[field]?.value) || [])
        .map(e => (e && e.value && e.value.uuid) || '').filter(Boolean);
    return { uuid: hit.uuid, index, pool: readPool('prefabs'), vipPool: readPool('vipPrefabs'), couplePool: readPool('couplePrefabs') };
}

async function refreshNear(url) {
    // refresh thư mục gần nhất đã có trước khi ghi (thư mục mới tạo cũng được nhập)
    let u = url;
    while (u.includes('/') && u !== 'db://assets' && !fs.existsSync(urlToFs(u))) u = u.slice(0, u.lastIndexOf('/'));
    return u;
}

// ---------- messages ----------

exports.methods = {
    async redirectRead() {
        try { return { ok: true, context: await redirect.read() }; }
        catch (e) { return { ok: false, error: e.message }; }
    },
    async redirectSave(scene, component, values) {
        try { return { ok: true, context: await redirect.save(scene, component, values) }; }
        catch (e) { return { ok: false, error: e.message }; }
    },
    openPanel() {
        Editor.Panel.open(PKG);
    },

    async catalog() {
        try {
            const L = await readLayout();
            const prefabs = await scanPrefabs(L);
            // default = tên prefab (hoặc đường dẫn trong prefabRoot): chuyển thư mục vẫn tìm được
            const defs = slotDefaults(L, prefabs);
            // slot hidden (khách, bong bóng đơn): không còn chọn trên map, scene / Bake level lo
            const slots = L.slots.filter(s => !s.hidden).map(s => ({ ...s, label: slotLabel(L, s), defaultUuid: (defs[s.id] && defs[s.id].uuid) || null }));
            const themes = [...new Set(prefabs.filter(p => p.kind).map(p => p.theme))].sort((a, b) =>
                a === L.defaultTheme ? -1 : b === L.defaultTheme ? 1 : a.localeCompare(b));
            return { ok: true, catalog: { prefabRoot: L.prefabRoot, mapsDir: L.mapsDir, kinds: L.kinds, groups: L.groups, tabs: L.tabs || null, defaultTheme: L.defaultTheme, slots, prefabs, themes } };
        } catch (e) {
            return { ok: false, error: e.message };
        }
    },

    /** Prefab đang nằm ở từng slot: { board, slots: { id: { asset, node } | null } }. */
    async readScene() {
        try {
            const L = await readLayout();
            const boardUuid = await findBoard(L, false);
            if (!boardUuid) {
                const canBuild = !!findPath(await tree(), L.board.parent);
                return { ok: true, board: false, canBuild, boardParent: L.board.parent, slots: {}, noAnchor: [] };
            }
            const bt = await tree(boardUuid);
            const slots = {}, noAnchor = [];
            for (const s of L.slots) {
                const cur = await locate(bt, s);
                if (!cur) noAnchor.push(s.id);
                slots[s.id] = cur && cur.node ? { asset: cur.asset, node: cur.node.name, dup: cur.dup } : null;
            }
            const cp = await customerPoolOf(bt);
            return { ok: true, board: true, canBuild: true, slots, noAnchor, pool: cp ? cp.pool : null, vipPool: cp ? cp.vipPool : null, couplePool: cp ? cp.couplePool : null };
        } catch (e) {
            return { ok: false, error: e.message };
        }
    },

    /** Chọn node của slot trong Hierarchy để biết dòng trên panel ứng với node nào. */
    async selectSlot(id) {
        try {
            const L = await readLayout();
            const s = L.slots.find(x => x.id === id);
            const boardUuid = s && (await findBoard(L, false));
            const cur = boardUuid && (await locate(await tree(boardUuid), s));
            if (!cur || !cur.node) return { ok: false, error: 'Vị trí này đang trống trong scene.' };
            Editor.Selection.clear('node');
            Editor.Selection.select('node', cur.node.uuid);
            return { ok: true };
        } catch (e) {
            return { ok: false, error: e.message };
        }
    },

    /**
     * selection = { slotId: prefabUuid | null } (null = bỏ trống slot; slot không có trong selection thì
     * giữ nguyên). opts = { save, force } (force: đổi lại cả slot đang đúng prefab).
     */
    async apply(selection, opts) {
        const log = [];
        let undoId = null;
        let closeRecording = null;
        try {
            opts = opts || {};
            const L = await readLayout();
            const t0 = Date.now();
            // Cả lần áp dụng là MỘT bước Undo. Bước Undo chỉ khôi phục đúng các node được ghi: Board + node cha
            // của từng slot sắp đổi + cả cây của instance cũ (để cốc / khách / block đã chuyển sang instance mới
            // quay về). Slot giữ nguyên không ghi để Ctrl+Z nhanh (ghi cả ~400 node mất ~8 s mỗi lần Undo).
            const st = await tree();
            const existing = findByName(st, L.board.name);
            const target = existing || findPath(st, L.board.parent);
            const watch = new Set();
            if (existing) {
                watch.add(existing.uuid);
                // node giữ liên kết Inspector (Board.lanes, Serve.queue...) sẽ được nối lại sau khi đổi slot
                for (const u of (await sceneScript('boardLinks', existing.uuid, true)) || []) watch.add(u);
                if (Array.isArray(opts.pool) || Array.isArray(opts.vipPool) || Array.isArray(opts.couplePool)) {
                    const cp = await customerPoolOf(existing);
                    if (cp) watch.add(cp.uuid);
                }
                for (const s of L.slots) {
                    if (!(s.id in selection)) continue;
                    const cur = await locate(existing, s);
                    if (!cur) continue;
                    const want = selection[s.id] || null;
                    if (cur.node && cur.asset === want && !opts.force) continue;
                    watch.add(cur.parent.uuid);
                    if (cur.node) flatten(cur.node).forEach(e => watch.add(e.uuid));
                }
            } else if (target) watch.add(target.uuid);
            const mark = watch.size ? await sceneScript('undoMark') : null;
            if (watch.size) undoId = await req('scene', 'begin-recording', [...watch]).catch(() => null);
            // gộp lịch sử: chỉ giữ command của lần áp dụng (xem scene.js)
            const closeUndo = async keep => {
                if (undoId == null) return;
                const id = undoId;
                undoId = null;
                await req('scene', keep ? 'end-recording' : 'cancel-recording', id).catch(() => {});
                if (keep && mark) await sceneScript('undoSquash', mark, id);
            };
            closeRecording = closeUndo;
            const boardUuid = await findBoard(L, true, log);
            const prof = opts.profile ? {} : null;
            const freshCache = new Map();
            let changed = existing ? 0 : 1; // vừa tạo Board cũng là một thay đổi
            for (const s of L.slots) {
                if (!(s.id in selection)) continue;
                const label = slotLabel(L, s);
                const want = selection[s.id] || null;
                const bt = await tree(boardUuid);
                const cur = await locate(bt, s);
                if (!cur) {
                    log.push(`⚠ ${label}: không có node neo "${s.anchor}" trong ${s.anchor.split('/')[0]} hiện tại, bỏ qua`);
                    continue;
                }
                if (cur.dup > 1) log.push(`⚠ ${label}: có ${cur.dup} node ở vị trí này, chỉ dùng node đầu (${cur.node.name}); xoá bớt node thừa trong Hierarchy`);
                if (!want) {
                    if (cur.node) {
                        await removeNode(cur.node.uuid);
                        log.push(`${label}: bỏ trống (xoá ${cur.node.name})`);
                        changed++;
                    }
                    continue;
                }
                const info = await assetInfo(want);
                if (!info) {
                    log.push(`⚠ ${label}: không thấy prefab ${want}, bỏ qua`);
                    continue;
                }
                const name = s.node || s.name || baseName(info.url);
                const kindDef = L.kinds[s.kind];
                if (kindDef && !new RegExp(kindDef.match).test(baseName(info.url))) {
                    log.push(`⚠ ${label}: ${baseName(info.url)} không phải prefab loại "${kindDef.label}" (tên không khớp), vẫn đặt theo lựa chọn`);
                }
                if (!cur.node) {
                    const u = await instantiate(cur.parent.uuid, want, name);
                    const p = s.pos || [0, 0];
                    if (p[0] || p[1]) await setProp(u, 'position', 'cc.Vec3', { x: p[0], y: p[1], z: 0 });
                    if (s.node) await placeInOrder(L, s, boardUuid, u);
                    await applyTint(u, s);
                    log.push(`${label}: thêm ${baseName(info.url)}`);
                    changed++;
                    continue;
                }
                if (cur.asset === want && !opts.force) continue;
                const u = await swap(L, s, cur, want, name, boardUuid, log, prof, freshCache);
                await applyTint(u, s);
                changed++;
            }
            const moved = await reorder(L, boardUuid);
            if (moved) {
                log.push(`Sắp lại thứ tự node trong Board (${moved} node)`);
                changed++;
            }
            // nối lại liên kết Inspector bị gãy / còn trống vì instance vừa đổi hoặc vừa thêm. Chạy cả khi
            // không đổi slot nào: Ctrl+Z một lần áp dụng không khôi phục liên kết từ Game tới instance cũ,
            // bấm Apply lại là sửa được. uuid component trong prefab instance đổi sau mỗi lần lưu scene nên
            // phải đọc ngay trước khi gán.
            const links = (await sceneScript('boardLinks', boardUuid, false)) || [];
            for (const k of links) await setProp(k.uuid, `__comps__.${k.index}.${k.prop}`, k.type, { uuid: k.value });
            if (links.length) {
                log.push(`Nối lại ${links.length} liên kết: ${links.map(k => k.what).join('; ')}`);
                changed++;
            }
            // khách random của map -> Customers.prefabs (chỉ khi map có danh sách)
            if (Array.isArray(opts.pool)) {
                const cp = await customerPoolOf(await tree(boardUuid));
                if (!cp) log.push('⚠ Khách random: không thấy component Customers trong Board, bỏ qua');
                else if (!opts.pool.length) log.push('⚠ Khách random: map chưa chọn khách nào, giữ nguyên danh sách trong scene');
                else if (cp.pool.join() !== opts.pool.join() || opts.force) {
                    await setProp(cp.uuid, `__comps__.${cp.index}.prefabs`, 'cc.Prefab', opts.pool.map(u => ({ type: 'cc.Prefab', value: { uuid: u } })));
                    log.push(`Khách random: ${opts.pool.length} khách`);
                    changed++;
                }
            }
            if (Array.isArray(opts.vipPool)) {
                const cp = await customerPoolOf(await tree(boardUuid));
                if (!cp) log.push('⚠ VIP random: không thấy component Customers trong Board, bỏ qua');
                else if (cp.vipPool.join() !== opts.vipPool.join() || opts.force) {
                    await setProp(cp.uuid, `__comps__.${cp.index}.vipPrefabs`, 'cc.Prefab', opts.vipPool.map(u => ({ type: 'cc.Prefab', value: { uuid: u } })));
                    log.push(`VIP random: ${opts.vipPool.length} khách${opts.vipPool.length ? '' : ' (dùng khách thường thay thế)'}`);
                    changed++;
                }
            }
            if (Array.isArray(opts.couplePool)) {
                const cp = await customerPoolOf(await tree(boardUuid));
                if (!cp) log.push('⚠ Khách đôi: không thấy component Customers trong Board, bỏ qua');
                else if (cp.couplePool.join() !== opts.couplePool.join() || opts.force) {
                    await setProp(cp.uuid, `__comps__.${cp.index}.couplePrefabs`, 'cc.Prefab', opts.couplePool.map(u => ({ type: 'cc.Prefab', value: { uuid: u } })));
                    log.push(`Khách đôi: ${opts.couplePool.length} khách${opts.couplePool.length ? '' : ' (lấy nữ + nam trong Khách random)'}`);
                    changed++;
                }
            }
            // không đổi gì thì bỏ bước Undo rỗng
            await closeUndo(changed > 0);
            if (!changed) log.push('Scene đã đúng như lựa chọn, không có gì để đổi.');
            else log.push('Ctrl+Z một lần để hoàn tác cả lần áp dụng này.');
            if (opts.save) {
                await req('scene', 'save-scene');
                log.push('Đã lưu scene.');
            }
            log.push(`Xong sau ${((Date.now() - t0) / 1000).toFixed(1)} s.`);
            if (prof) log.push('Thời gian (ms): ' + Object.entries(prof).map(([k, v]) => `${k} ${v}`).join(', '));
            return { ok: true, log };
        } catch (e) {
            // vẫn đóng bước Undo để Ctrl+Z gỡ được phần đã làm dở
            if (undoId != null && closeRecording) {
                await closeRecording(true);
                log.push('Bị dừng giữa chừng: Ctrl+Z một lần để quay về trước khi áp dụng.');
            }
            return { ok: false, error: e.message, log };
        }
    },

    async listMaps() {
        try {
            const L = await readLayout();
            const dir = urlToFs(L.mapsDir);
            if (!fs.existsSync(dir)) return { ok: true, maps: [] };
            const maps = fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => {
                let name = f.replace(/\.json$/, '');
                try {
                    name = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).name || name;
                } catch (e) { /* file hỏng: vẫn liệt kê theo tên file */ }
                return { file: f, name };
            });
            return { ok: true, maps };
        } catch (e) {
            return { ok: false, error: e.message };
        }
    },

    /** Trả về selection { slotId: uuid|null } của map; prefab tìm theo uuid trước, mất thì theo đường dẫn. */
    async loadMap(file) {
        try {
            const L = await readLayout();
            const data = JSON.parse(fs.readFileSync(path.join(urlToFs(L.mapsDir), file), 'utf8'));
            const selection = {}, missing = [];
            for (const [id, v] of Object.entries(data.slots || {})) {
                if (!v) {
                    selection[id] = null;
                    continue;
                }
                const info = (v.uuid && (await assetInfo(v.uuid))) || (v.url && (await assetInfo(v.url)));
                if (info) selection[id] = info.uuid;
                else missing.push(`${id}: ${v.url || v.uuid}`);
            }
            // slot chưa có trong file (layout mới thêm, vd ServeCounter thay Counter + ServeSlots): lấy prefab mặc định
            const absent = L.slots.filter(s => !s.hidden && !(s.id in (data.slots || {})));
            const migrated = [];
            if (absent.length) {
                const defs = slotDefaults(L, await scanPrefabs(L));
                for (const s of absent) {
                    if (!defs[s.id]) continue;
                    selection[s.id] = defs[s.id].uuid;
                    migrated.push(s.id);
                }
            }
            const pools = { pool: null, vipPool: null, couplePool: null };
            for (const [key, field, label] of POOL_FIELDS) {
                if (!Array.isArray(data[field])) continue;
                pools[key] = [];
                for (const v of data[field]) {
                    const info = v && ((v.uuid && (await assetInfo(v.uuid))) || (v.url && (await assetInfo(v.url))));
                    if (info) pools[key].push(info.uuid);
                    else missing.push(`${label}: ${(v && (v.url || v.uuid)) || '?'}`);
                }
            }
            return { ok: true, map: { name: data.name || file.replace(/\.json$/, ''), theme: data.theme || '', selection, ...pools }, missing, migrated };
        } catch (e) {
            return { ok: false, error: e.message };
        }
    },

    /** file (tuỳ chọn): ghi đè đúng file map đang sửa thay vì đặt tên file theo tên map. */
    async saveMap(name, selection, theme, file, pool, vipPool, couplePool) {
        try {
            const L = await readLayout();
            file = file ? path.basename(String(file)).replace(/\.json$/i, '') : safeName(name);
            if (!file) return { ok: false, error: 'Chưa đặt tên map.' };
            const slots = {};
            for (const s of L.slots) {
                if (!(s.id in selection)) continue;
                const u = selection[s.id];
                const info = u && (await assetInfo(u));
                slots[s.id] = info ? { url: info.url, uuid: info.uuid } : null;
            }
            const out = { name: String(name).trim(), theme: theme || '', slots };
            const lists = { pool, vipPool, couplePool };
            for (const [key, field] of POOL_FIELDS) {
                const list = lists[key];
                if (!Array.isArray(list)) continue;
                out[field] = [];
                for (const u of list) {
                    const info = u && (await assetInfo(u));
                    if (info) out[field].push({ url: info.url, uuid: info.uuid });
                }
            }
            const url = `${L.mapsDir}/${file}.json`;
            const refresh = await refreshNear(L.mapsDir);
            fs.mkdirSync(urlToFs(L.mapsDir), { recursive: true });
            const existed = fs.existsSync(urlToFs(url));
            fs.writeFileSync(urlToFs(url), JSON.stringify(out, null, 2) + '\n', 'utf8');
            await req('asset-db', 'refresh-asset', existed ? url : refresh);
            return { ok: true, file: file + '.json', url, existed };
        } catch (e) {
            return { ok: false, error: e.message };
        }
    },

    // ---------- level ----------

    /** Prepare only the open NewDrink scene selected by a single-scene build. */
    async prepareBuild(scenes) {
        let recording = null, mark = null;
        try {
            if (!Array.isArray(scenes) || scenes.length !== 1) return { ok: true, prepared: false };
            const current = await req('scene', 'query-current-scene');
            if (scenes[0].uuid !== current) return { ok: true, prepared: false };
            const ctx = await level.sceneScript('buildItemContext');
            if (!ctx) return { ok: true, prepared: false };
            const L = await readLayout(), cat = await level.loadCatalog(L);
            const used = itemPools.buildUsage(ctx.book, ctx.levels);
            const toppings = used.toppings.map(id => cat.toppings.find(t => t.id === id));
            const cups = used.cups.map(id => cat.drinks.find(d => d.id === id));
            if (toppings.some(t => !t) || cups.some(c => !c)) throw new Error('Catalog thiếu cup/topping của level; dừng để tránh build mất ảnh.');
            const excludeLegacyResources = !await referencesLegacyResources(scenes[0].url || current);
            mark = await sceneScript('undoMark');
            recording = await req('scene', 'begin-recording', [ctx.config]);
            await level.makeRunner().run({ op: 'config', uuid: ctx.config, toppings, cups }, []);
            const id = recording; recording = null;
            await req('scene', 'end-recording', id);
            if (mark) await sceneScript('undoSquash', mark, id);
            await req('scene', 'save-scene');
            return { ok: true, prepared: true, cups: cups.length, toppings: toppings.length, excludeLegacyResources };
        } catch (e) {
            if (recording != null) {
                await req('scene', 'end-recording', recording).catch(() => {});
                if (mark) await sceneScript('undoSquash', mark, recording);
            }
            return { ok: false, error: e.message };
        }
    },

    /** Topping / đồ uống (icon = đường dẫn file để panel hiện ảnh) + thư mục level. */
    async levelCatalog(refresh) {
        try {
            const L = await readLayout();
            if (refresh) level.resetCatalog();
            const cat = await level.loadCatalog(L);
            return { ok: true, catalog: { toppings: cat.toppings, drinks: cat.drinks, levelsDir: cat.levelsDir, customers: await customerLooks(L) } };
        } catch (e) {
            level.resetCatalog();
            return { ok: false, error: e.message };
        }
    },

    async levelRead(uuidOrUrl) {
        try {
            return Object.assign({ ok: true }, await level.readLevel(await readLayout(), uuidOrUrl));
        } catch (e) {
            return { ok: false, error: e.message };
        }
    },

    /** opts = { overwrite }: không có thì chỉ tạo file mới. */
    async levelSave(name, data, opts) {
        try {
            return Object.assign({ ok: true }, await level.saveLevel(await readLayout(), name, data, opts));
        } catch (e) {
            return { ok: false, error: e.message };
        }
    },

    /**
     * Bake level vào scene đang mở. opts = { levelUuid, levelName, save }.
     */
    async levelBake(data, opts) {
        opts = opts || {};
        const log = [];
        let undoId = null, mark = null;
        try {
            const L = await readLayout();
            const t0 = Date.now();
            const cat = await level.loadCatalog(L);
            const boardUuid = await findBoard(L, false);
            if (!boardUuid) throw new Error(`Scene đang mở không có node ${L.board.name}. Mở PlayScene.`);
            const board = await tree(boardUuid);
            const sceneInfo = await level.sceneScript('levelContext');
            if (!sceneInfo) throw new Error('Không đọc được scene (scene script của extension chưa nạp?).');
            const defs = slotDefaults(L, await scanPrefabs(L));
            const defaults = {};
            for (const [id, p] of Object.entries(defs)) if (p) defaults[id] = { uuid: p.uuid, name: p.name };
            const looks = {};
            for (const p of await scanPrefabs(L)) if (p.kind === 'Customer') looks[p.name] = { uuid: p.uuid, name: p.name };
            // danh sách khách random đang có trong scene (Customers.prefabs): bake chọn từ đây cho đơn không chỉ định khách
            const cp = await customerPoolOf(board);
            const byUuid = new Map(Object.values(looks).map(x => [x.uuid, x]));
            const pool = cp ? cp.pool.map(u => byUuid.get(u)).filter(Boolean) : [];
            const p = await level.plan({ L, cat, board, sceneInfo, defaults, looks, pool }, data, opts);
            const runner = level.makeRunner();
            const counts = {};
            mark = await sceneScript('undoMark');
            undoId = await req('scene', 'begin-recording', p.watch).catch(() => null);
            for (const op of p.ops) {
                const act = await runner.run(op, log);
                counts[act] = (counts[act] || 0) + 1;
            }
            if (undoId != null) {
                const id = undoId;
                undoId = null;
                await req('scene', 'end-recording', id).catch(() => {});
                if (mark) await sceneScript('undoSquash', mark, id);
            }
            // lane phải trống: khối giờ do Lanes tạo lúc chạy (xoá node trong prefab instance có lúc không ăn)
            const lanesRoot = level.childPath(await tree(boardUuid), L.level.lanes);
            for (const lane of ((lanesRoot && lanesRoot.children) || []).filter(c => /^Lane_\d+$/.test(c.name))) {
                const n = (lane.children || []).filter(c => !/^\[preview\]/.test(c.name)).length;
                if (n) log.push(`⚠ ${lane.name} còn ${n} node khối sau khi xoá: kiểm tra lại scene`);
            }
            if (opts.save) await req('scene', 'save-scene');
            return { ok: true, notes: p.notes, log, counts, seconds: (Date.now() - t0) / 1000, watched: p.watch.length };
        } catch (e) {
            if (undoId != null) {
                await req('scene', 'end-recording', undoId).catch(() => {});
                if (mark) await sceneScript('undoSquash', mark, undoId);
                log.push('Bị dừng giữa chừng: Ctrl+Z một lần để quay về trước khi áp dụng.');
            }
            return { ok: false, error: e.message, log };
        }
    },

    async deleteMap(file) {
        try {
            const L = await readLayout();
            const url = `${L.mapsDir}/${path.basename(String(file || ''))}`;
            if (!file || !fs.existsSync(urlToFs(url))) return { ok: false, error: 'Không thấy file map ' + file };
            await req('asset-db', 'delete-asset', url);
            return { ok: true, url };
        } catch (e) {
            return { ok: false, error: e.message };
        }
    },
};

exports.load = function () {};
exports.unload = function () {};
