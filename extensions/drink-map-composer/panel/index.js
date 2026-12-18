'use strict';

/**
 * Drink Map Composer: mỗi map là một file JSON (prefab cho từng vị trí trên Board + theme). Sửa ô prefab nào là
 * ghi ngay vào file map (Undo / Redo trên panel), bấm "Áp dụng vào scene" mới đặt prefab vào Board.
 */

const fs = require('fs');
const path = require('path');

const PKG = 'drink-map-composer';
const LAST_MAP_KEY = PKG + '.currentMap';
const PROBLEMS_TAB = 'problems';
const LEVEL_TAB = 'level';
const REDIRECT_TAB = 'redirect';
const createLevelTab = require(path.join(__dirname, 'level-tab.js'));
const createRedirectTab = require(path.join(__dirname, 'redirect-tab.js'));

exports.template = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
exports.style = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
exports.$ = {
    root: '#root', mapSelect: '#mapSelect', undo: '#undo', redo: '#redo', saved: '#saved',
    mapMenuBtn: '#mapMenuBtn', mapMenu: '#mapMenu', mapName: '#mapName', newFromScene: '#newFromScene', saveAs: '#saveAs', deleteMap: '#deleteMap',
    readScene: '#readScene', rescan: '#rescan', diff: '#diff', problemCount: '#problemCount', apply: '#apply',
    tabs: '#tabs', content: '#content', status: '#status',
};

/** catalog: { kinds, groups, tabs, slots[{id, kind, group, label, defaultUuid}], prefabs[{uuid, url, rel, name, kind, theme, look}], themes } */
let cat = null;
/** prefab đang nằm ở từng slot trong scene: { slotId: { asset, node, dup } | null } */
let scene = {};
let hasBoard = false;
let canBuild = true;
let boardParent = '';
let noAnchor = new Set();
/** Customers.prefabs đang có trong scene (uuid[]), null = không có component */
let scenePool = null;
let sceneVipPool = null;
let sceneCouplePool = null;
/** file map trong thư mục Maps: [{ file, name }] */
let maps = [];
/** map đang sửa: { file, name, theme, sel: { slotId: uuid | null }, pool: uuid[] | null (khách random), missing: [] } */
let cur = null;
const hist = { undo: [], redo: [] };
let tab = '';
let $ = null;
/** tab Level (panel/level-tab.js) */
let levelTab = null;
let redirectTab = null;

const byUuid = u => (u && cat.prefabs.find(p => p.uuid === u)) || null;
const kindLabel = k => (cat.kinds[k] && cat.kinds[k].label) || k;

function req(method, ...args) {
    return Editor.Message.request(PKG, method, ...args).catch(e => ({ ok: false, error: e.message }));
}

function status(text, kind) {
    $.status.textContent = text || '';
    $.status.className = 'status' + (kind ? ' ' + kind : '');
}

function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
        if (v == null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids) if (kid != null) e.append(kid);
    return e;
}

async function confirmBox(message, ok) {
    const r = await Editor.Dialog.warn(message, { buttons: [ok, 'Huỷ'], default: 0, cancel: 1 });
    return r && r.response === 0;
}

function remember(file) {
    try {
        localStorage.setItem(LAST_MAP_KEY, file || '');
    } catch (e) { /* không lưu được thì lần sau mở map đầu tiên */ }
}

function recalled() {
    try {
        return localStorage.getItem(LAST_MAP_KEY) || '';
    } catch (e) {
        return '';
    }
}

// ---------- trạng thái từng vị trí ----------

/** Prefab khác loại với vị trí (ToppingCell đặt vào Trạm...). */
function mismatch(s) {
    const p = byUuid(cur && cur.sel[s.id]);
    return p && p.kind && p.kind !== s.kind ? p : null;
}

/** Vị trí khác scene (Áp dụng sẽ đổi). */
function differs(s) {
    if (!cur || noAnchor.has(s.id)) return false;
    const now = scene[s.id], want = cur.sel[s.id] || null;
    return now ? !want || now.asset !== want : !!want;
}

function markOf(s) {
    const now = scene[s.id], want = (cur && cur.sel[s.id]) || null;
    if (!hasBoard) return want ? ['m-add', '+ dựng', 'Scene chưa có Board: Áp dụng sẽ dựng Board và đặt prefab này'] : ['', '', ''];
    if (noAnchor.has(s.id)) return ['m-del', '⚠ thiếu neo', `Prefab cha trong scene không có node "${s.anchor}" cho vị trí này`];
    if (now && now.dup > 1) return ['m-del', `⚠ ${now.dup} node`, 'Có nhiều node ở vị trí này, chỉ node đầu được dùng: xoá bớt node thừa trong Hierarchy'];
    if (!now && !want) return ['', '', ''];
    if (!now) return ['m-add', '+ chưa có', 'Scene chưa có vị trí này: Áp dụng sẽ thêm'];
    if (!want) return ['m-del', '✕ sẽ xoá', `Áp dụng sẽ xoá ${now.node} khỏi scene`];
    if (now.asset !== want) {
        const p = byUuid(now.asset);
        return ['m-swap', '● khác scene', `Scene đang dùng ${p ? p.name : now.asset}: Áp dụng sẽ đổi`];
    }
    return ['m-same', '✓ scene', 'Scene đang dùng đúng prefab này'];
}

function problems() {
    const out = [];
    if (!canBuild) out.push({ err: true, text: `Scene đang mở không có Board và không có node "${boardParent}" để dựng map. Mở PlayScene.` });
    if (!cur) return out;
    for (const m of cur.missing || []) out.push({ err: true, text: `Map trỏ tới prefab không còn: ${m}` });
    for (const s of cat.slots) {
        const p = mismatch(s);
        if (p) out.push({ slot: s.id, text: `${s.label}: ${p.name} là loại "${kindLabel(p.kind)}", không phải "${kindLabel(s.kind)}". Node bên trong và chỉnh sửa có thể không có chỗ để giữ.` });
        if (cur.sel[s.id] && !byUuid(cur.sel[s.id])) out.push({ slot: s.id, text: `${s.label}: prefab nằm ngoài thư mục ${cat.prefabRoot.replace('db://', '')} (vẫn áp dụng được).` });
        if (hasBoard && noAnchor.has(s.id)) out.push({ err: true, slot: s.id, text: `${s.label}: prefab cha trong scene không có node neo "${s.anchor}", Áp dụng sẽ bỏ qua vị trí này.` });
        const now = scene[s.id];
        if (now && now.dup > 1) out.push({ slot: s.id, text: `${s.label}: có ${now.dup} node ở vị trí này trong scene, chỉ node đầu được dùng.` });
    }
    return out;
}

// ---------- render ----------

function tabList() {
    const groups = Object.keys(cat.groups || {});
    for (const s of cat.slots) if (!groups.includes(s.group)) groups.push(s.group);
    const tabs = (cat.tabs || []).map(t => ({ id: t.id, label: t.label, groups: t.groups.filter(g => groups.includes(g)) }));
    const used = new Set(tabs.flatMap(t => t.groups));
    const rest = groups.filter(g => !used.has(g));
    if (rest.length) {
        if (tabs.length) tabs[0].groups.push(...rest);
        else tabs.push({ id: 'map', label: 'Map', groups: rest });
    }
    return tabs;
}

function tabOfSlot(id) {
    const s = cat.slots.find(x => x.id === id);
    const t = s && tabList().find(x => x.groups.includes(s.group));
    return t ? t.id : '';
}

function renderToolbar() {
    $.mapSelect.innerHTML = '';
    if (!maps.length) $.mapSelect.append(el('option', { value: '', text: '(chưa có map)' }));
    for (const m of maps) $.mapSelect.append(el('option', { value: m.file, text: m.name === m.file.replace(/\.json$/, '') ? m.name : `${m.name} (${m.file})` }));
    $.mapSelect.value = cur ? cur.file : '';
    const peek = arr => arr.length && arr[arr.length - 1].label;
    for (const [b, arr, word] of [[$.undo, hist.undo, 'Hoàn tác'], [$.redo, hist.redo, 'Làm lại']]) {
        if (arr.length) b.removeAttribute('disabled');
        else b.setAttribute('disabled', '');
        b.setAttribute('title', arr.length ? `${word}: ${peek(arr)}` : 'Không có gì');
    }
    for (const b of [$.saveAs, $.deleteMap]) {
        if (cur) b.removeAttribute('disabled');
        else b.setAttribute('disabled', '');
    }
    $.saved.classList.toggle('off', !cur);
    const n = cur ? cat.slots.filter(differs).length + POOL_KEYS.filter(k => poolDiffers(k)).length : 0;
    $.diff.textContent = !cur ? '' : !canBuild ? '' : !hasBoard ? 'Scene chưa có Board' : n ? `${n} vị trí khác scene` : '✓ scene khớp map';
    $.diff.style.color = cur && hasBoard && !n ? 'var(--c-ok)' : '';
    if (cur && canBuild) $.apply.removeAttribute('disabled');
    else $.apply.setAttribute('disabled', '');
    const pr = problems();
    $.problemCount.textContent = pr.length ? `⚠ ${pr.length} vấn đề` : '';
}

function renderTabs() {
    const tabs = tabList();
    if (!tab || (tab !== PROBLEMS_TAB && tab !== LEVEL_TAB && tab !== REDIRECT_TAB && !tabs.some(t => t.id === tab))) tab = tabs.length ? tabs[0].id : PROBLEMS_TAB;
    $.tabs.innerHTML = '';
    for (const t of tabs) $.tabs.append(el('button', { class: 'tab' + (t.id === tab ? ' on' : ''), 'data-tab': t.id, text: t.label }));
    $.tabs.append(el('button', { class: 'tab' + (tab === LEVEL_TAB ? ' on' : ''), 'data-tab': LEVEL_TAB, text: 'Level', title: 'Nạp / tự xếp level và bake vào scene' }));
    $.tabs.append(el('button', { class: 'tab' + (tab === REDIRECT_TAB ? ' on' : ''), 'data-tab': REDIRECT_TAB, text: 'RedictToStore', title: 'Thiết lập luật ra store của scene' }));
    const n = problems().length;
    $.tabs.append(el('button', { class: 'tab' + (tab === PROBLEMS_TAB ? ' on' : ''), 'data-tab': PROBLEMS_TAB }, 'Kiểm tra', el('span', { class: 'badge', text: n ? String(n) : '' })));
}

/** Ô prefab kéo thả (giống ô Prefab trong Inspector). */
function assetField(value, onPick, title) {
    const a = el('ui-asset', { droppable: 'cc.Prefab', value: value || '', title });
    let last = value || '';
    const fire = () => {
        const v = a.value || '';
        if (v === last) return; // 'change' và 'confirm' cùng bắn khi thả
        last = v;
        onPick(v || null);
    };
    a.addEventListener('confirm', fire);
    a.addEventListener('change', fire);
    return a;
}

/** Mọi prefab cùng loại với vị trí (Background_Mongo, Background_France...). */
function variantsOf(kind) {
    return cat.prefabs.filter(p => p.kind === kind).sort((a, b) => a.name.localeCompare(b.name));
}

/** Hàng chip liệt kê các biến thể; bấm một chip để đặt prefab đó cho các vị trí `ids`. */
function variantRow(kind, ids, label) {
    const list = variantsOf(kind);
    if (list.length < 2) return null;
    const vals = new Set(ids.map(id => cur.sel[id] || ''));
    const chips = el('div', { class: 'variants' });
    for (const p of list) {
        const on = vals.size === 1 && vals.has(p.uuid);
        chips.append(el('button', {
            class: 'chip' + (on ? ' on' : ''),
            text: p.look != null ? p.name : p.theme || p.name,
            title: `${p.rel || p.name}\nBấm để đặt cho ${label}`,
            onclick: () => setSlots(ids, p.uuid, `${label}: ${p.name}`),
        }));
    }
    return el('tr', { class: 'variant-row' }, el('td', { class: 'label sub', text: `${list.length} kiểu` }), el('td', { colspan: 3 }, chips));
}

function slotRow(s, noVariants) {
    const want = cur.sel[s.id] || null;
    const now = scene[s.id];
    const [cls, text, tip] = markOf(s);
    const bad = mismatch(s);
    const row = el('tr', { class: bad ? 'warn' : '', 'data-slot': s.id },
        el('td', {
            class: 'label link', text: s.label,
            title: (now ? `Trong scene: ${now.node}` : 'Chưa có trong scene') + '\nBấm để chọn node trong Hierarchy',
            onclick: () => selectSlot(s.id),
        }),
        el('td', { class: 'field' }, assetField(want, v => setSlots([s.id], v, `${s.label}: ${v ? (byUuid(v) || { name: 'prefab' }).name : 'bỏ trống'}`),
            bad ? `${bad.name} không phải loại "${kindLabel(s.kind)}"` : `Kéo prefab ${kindLabel(s.kind)} vào đây`)),
        el('td', { class: 'mark ' + cls, text, title: tip }),
        el('td', { class: 'act' }, el('button', {
            class: 'icon-btn', text: '✕', title: 'Bỏ trống vị trí này', disabled: !want,
            onclick: () => setSlots([s.id], null, `${s.label}: bỏ trống`),
        })));
    const vr = noVariants ? null : variantRow(s.kind, [s.id], s.label);
    if (!vr) return row;
    const frag = document.createDocumentFragment();
    frag.append(row, vr);
    return frag;
}

function groupCard(g) {
    const slots = cat.slots.filter(s => s.group === g);
    const body = el('tbody');
    const kinds = [...new Set(slots.map(s => s.kind))];
    // nhiều vị trí cùng loại (4 trạm, 4 khách, 2 bong bóng): một ô cho cả nhóm
    if (slots.length > 1 && kinds.length === 1) {
        const vals = [...new Set(slots.map(s => cur.sel[s.id] || ''))];
        const ids = slots.map(s => s.id);
        body.append(el('tr', { class: 'all' },
            el('td', { class: 'label', text: 'Cả nhóm', title: 'Thả một prefab vào đây để đặt cho mọi vị trí trong nhóm' }),
            el('td', { class: 'field' }, assetField(vals.length === 1 ? vals[0] : '', v => setSlots(ids, v, `${cat.groups[g] || g}: cả nhóm ${v ? (byUuid(v) || { name: 'prefab' }).name : 'bỏ trống'}`),
                vals.length > 1 ? 'Mỗi vị trí đang một kiểu: thả prefab để đặt chung' : 'Đặt chung cho cả nhóm')),
            el('td', { class: 'mark m-same', text: vals.length > 1 ? 'khác nhau' : '', title: vals.length > 1 ? 'Mỗi vị trí trong nhóm đang dùng một prefab khác nhau' : '' }),
            el('td', { class: 'act' })));
        const vr = variantRow(kinds[0], ids, `${cat.groups[g] || g}: cả nhóm`);
        if (vr) body.append(vr);
        slots.forEach(s => body.append(slotRow(s, true)));
        return groupCardWrap(g, body);
    }
    slots.forEach(s => body.append(slotRow(s)));
    return groupCardWrap(g, body);
}

function groupCardWrap(g, body) {
    return el('div', { class: 'sub-card' },
        el('div', { class: 'sub-head' }, el('b', { text: cat.groups[g] || g }), el('span', { class: 'scope map', text: 'MAP · ' + cur.name })),
        el('table', { class: 'grid' }, body));
}

// ---------- khách random (Customers.prefabs / vipPrefabs / couplePrefabs) ----------

/** Các danh sách khách của map: key trong `cur` + tiêu đề + chú thích. */
const POOLS = {
    pool: { title: 'Khách random', hint: 'Khách mới vào sẽ random trong các khách được chọn (Customers.prefabs).' },
    vipPool: { title: 'VIP random', hint: 'Khách VIP sẽ random trong các VIP được chọn, ưu tiên mặt chưa có trên màn (Customers.vipPrefabs).' },
    couplePool: { title: 'Khách đôi', hint: 'Khách đôi (♥ trong tab Level): một khách nam ♂ đứng trước + một khách nữ ♀ đi kèm phía sau, random trong các khách được chọn (Customers.couplePrefabs). Thiếu giới nào thì giới đó lấy trong Khách random. Không ảnh hưởng khách thường.' },
};
const POOL_KEYS = Object.keys(POOLS);

const customerPrefabs = (vip = false) => cat.prefabs.filter(p => p.kind === 'Customer' && (p.look === 5) === vip).sort((a, b) => a.name.localeCompare(b.name));

/** Danh sách đang có trong scene của `key`. */
const scenePoolOf = key => (key === 'vipPool' ? sceneVipPool : key === 'couplePool' ? sceneCouplePool : scenePool);

/** Giới tính khách theo uuid (1 nam, 2 nữ, 0 chưa rõ): CustomerView.gender trên prefab, không có thì customers.json. */
function genderOf(uuid) {
    const c = ((levelTab && levelTab.customers()) || []).find(x => x.uuid === uuid);
    return (c && c.gender) || 0;
}

function poolDiffers(key = 'pool') {
    const pool = cur && cur[key];
    const current = scenePoolOf(key);
    if (!cur || !hasBoard || !pool || (key === 'pool' && !pool.length) || !current) return false;
    return pool.join() !== current.join();
}

function setPool(list, label, key = 'pool') {
    commit(label, () => (cur[key] = list));
}

function poolCard(key = 'pool') {
    const vip = key === 'vipPool', couple = key === 'couplePool';
    const all = customerPrefabs(vip);
    const saved = cur[key];
    const current = scenePoolOf(key);
    const { title, hint } = POOLS[key];
    const pool = saved || (key !== 'pool' ? current : null) || [];
    const choose = (list, label) => setPool(list, label, key);
    const inPool = new Set(pool);
    const themes = Array.from(new Set(all.map(p => p.theme)));
    const chips = el('div', { class: 'guest-grid' });
    const looks = (levelTab && levelTab.customers()) || [];
    const sign = g => (g === 2 ? '♀ ' : g === 1 ? '♂ ' : '? ');
    for (const p of all) {
        const on = inPool.has(p.uuid);
        const look = looks.find(c => c.uuid === p.uuid) || null;
        const g = genderOf(p.uuid);
        chips.append(el('button', {
            class: 'guest' + (on ? ' on' : ''),
            title: `${p.rel || p.name}${couple ? '\n' + (g === 1 ? 'Nam: đứng trước' : g === 2 ? 'Nữ: đi kèm phía sau' : 'Chưa rõ giới tính (CustomerView.gender = 0, không có trong customers.json): không dùng cho khách đôi') : ''}\n${on ? 'Bấm để bỏ khỏi' : 'Bấm để thêm vào'} danh sách ${title}`,
            onclick: () => choose(on ? pool.filter(u => u !== p.uuid) : all.filter(x => x.uuid === p.uuid || inPool.has(x.uuid)).map(x => x.uuid),
                `${title}: ${on ? 'bỏ' : 'thêm'} ${p.name}`),
        }, levelTab ? levelTab.portrait(look, 64) : null, el('span', { text: (couple ? sign(g) : '') + p.name.replace(/^Customer_/, '') })));
    }
    const quick = el('div', { class: 'variants' },
        ...themes.map(t => el('button', {
            class: 'chip ghost', text: `Chỉ ${t}`, title: `Chọn mọi khách theme ${t}`,
            onclick: () => choose(all.filter(p => p.theme === t).map(p => p.uuid), `${title}: chỉ ${t}`),
        })),
        el('button', { class: 'chip ghost', text: 'Tất cả', onclick: () => choose(all.map(p => p.uuid), `${title}: tất cả`) }),
        el('button', { class: 'chip ghost', text: 'Bỏ hết', disabled: !pool.length, onclick: () => choose([], `${title}: bỏ hết`) }));
    // khách đôi: đếm nữ / nam, giới nào thiếu thì runtime lấy trong Khách random
    const females = pool.filter(u => genderOf(u) === 2).length, males = pool.filter(u => genderOf(u) === 1).length;
    let count = `${pool.length}/${all.length} khách`;
    if (couple) count = `${males} ♂ · ${females} ♀`;
    let mark;
    if (!saved) mark = ['m-same', 'Map chưa có danh sách: Áp dụng giữ nguyên danh sách trong scene'];
    else if (!pool.length) mark = ['m-del', vip ? 'Chưa chọn VIP: dùng khách thường thay thế' : couple ? 'Chưa chọn: khách đôi lấy nam + nữ trong Khách random' : 'Chưa chọn khách nào'];
    else if (!hasBoard) mark = ['', ''];
    else if (!current) mark = ['m-del', 'Scene không có Customers'];
    else mark = poolDiffers(key) ? ['m-swap', '● khác scene: Áp dụng sẽ ghi vào Customers'] : ['m-same', '✓ scene'];
    const warn = couple && pool.length && (!females || !males)
        ? el('span', { class: 'mark m-del', text: `⚠ Thiếu khách ${!females ? 'nữ ♀' : 'nam ♂'}: giới này sẽ lấy trong Khách random (Khách random cũng thiếu thì khách đôi thành khách thường)` })
        : null;
    return el('div', { class: 'sub-card' },
        el('div', { class: 'sub-head' }, el('b', { text: title }), el('span', { class: 'scope map', text: 'MAP · ' + cur.name }),
            el('span', { class: 'spacer' }), el('span', { class: 'hint', text: count })),
        el('div', { class: 'pool-body' },
            el('span', { class: 'hint', text: hint }),
            chips, quick, el('span', { class: 'mark ' + mark[0], text: mark[1] }), warn));
}

function themeSelect() {
    const s = el('ui-select', { title: 'Theme của map' });
    for (const t of cat.themes) s.append(el('option', { value: t, text: t }));
    if (cur.theme && !cat.themes.includes(cur.theme)) s.append(el('option', { value: cur.theme, text: cur.theme + ' (chưa có prefab)' }));
    s.setAttribute('value', cur.theme || cat.defaultTheme || '');
    return s;
}

function emptyState() {
    const name = el('ui-input', { placeholder: 'Tên map', value: cat.defaultTheme || '' });
    const make = el('ui-button', { type: 'primary', text: 'Tạo map từ scene' });
    make.addEventListener('confirm', () => newMap(String(name.value || '').trim(), 'scene'));
    return el('div', { class: 'empty' },
        el('span', { class: 'big', text: '🗺' }),
        el('b', { text: 'Chưa có map nào' }),
        el('span', { text: `Map lưu trong ${cat.mapsDir.replace('db://', '')}. Tạo map đầu tiên từ các prefab đang đặt trong scene (scene chưa có Board thì lấy bộ mặc định).` }),
        el('div', { class: 'inline' }, name, make));
}

function renderProblems() {
    const list = problems();
    if (!list.length) return el('div', { class: 'empty ok' }, el('span', { class: 'big', text: '✓' }), el('span', { text: 'Không có vấn đề nào với map và scene này.' }));
    const box = el('div', { class: 'problems' });
    for (const p of list) {
        box.append(el('div', { class: 'problem' + (p.err ? ' err' : '') }, p.text,
            p.slot ? el('span', { class: 'go', text: 'xem ›', onclick: () => showTab(tabOfSlot(p.slot), p.slot) }) : null));
    }
    return box;
}

function renderContent() {
    if (tab !== REDIRECT_TAB && redirectTab) redirectTab.unmount();
    if (tab === REDIRECT_TAB && redirectTab) {
        if (levelTab) levelTab.unmount();
        return redirectTab.mount($.content);
    }
    if (tab === LEVEL_TAB && levelTab) return levelTab.mount($.content);
    if (levelTab) levelTab.unmount();
    $.content.innerHTML = '';
    if (tab === PROBLEMS_TAB) {
        $.content.append(el('div', { class: 'section' },
            el('div', { class: 'section-head' }, el('h3', { text: 'Kiểm tra' }), el('span', { class: 'hint', text: 'những gì Áp dụng sẽ cảnh báo' })),
            renderProblems()));
        return;
    }
    if (!cur) return $.content.append(emptyState());
    const t = tabList().find(x => x.id === tab);
    const theme = themeSelect();
    const pick = el('ui-button', { text: 'Chọn theo theme', title: 'Đặt prefab của theme cho mọi vị trí (khách giữ đúng kiểu)' });
    pick.addEventListener('confirm', () => applyTheme(theme.value));
    theme.addEventListener('confirm', () => {
        if (theme.value !== cur.theme) commit(`Theme: ${theme.value}`, () => (cur.theme = theme.value));
    });
    const head = el('div', { class: 'section-head' },
        el('h3', { text: 'Map' }),
        el('span', { class: 'hint', text: `${cur.name} (${cur.file})` }),
        el('span', { class: 'spacer' }),
        el('span', { class: 'hint', text: 'Theme' }), theme, pick);
    const cards = el('div', { class: 'cards' });
    t.groups.filter(g => cat.slots.some(s => s.group === g)).forEach(g => cards.append(groupCard(g)));
    if (t.groups.includes('Customers')) cards.append(...POOL_KEYS.map(k => poolCard(k)));
    $.content.append(el('div', { class: 'section' }, head, cards));
}

function render() {
    renderTabs();
    renderToolbar();
    if (tab === LEVEL_TAB) return renderContent();
    const top = $.content.scrollTop;
    renderContent();
    $.content.scrollTop = top;
}

function showTab(id, slotId) {
    tab = id || tab;
    render();
    if (!slotId) return;
    const row = $.content.querySelector(`tr[data-slot="${slotId}"]`);
    if (row) {
        row.scrollIntoView({ block: 'center' });
        row.animate([{ background: 'rgba(74,163,255,.35)' }, { background: 'transparent' }], { duration: 1200 });
    }
}

// ---------- map: sửa, tự lưu, undo ----------

/** Bản sao các danh sách khách (pool / vipPool / couplePool) của map hoặc bước Undo. */
const poolsOf = o => Object.fromEntries(POOL_KEYS.map(k => [k, o[k] ? o[k].slice() : null]));

let saveChain = Promise.resolve();

function saveCurrent() {
    if (!cur) return;
    const snap = { name: cur.name, sel: { ...cur.sel }, theme: cur.theme, file: cur.file, ...poolsOf(cur) };
    $.saved.textContent = 'đang lưu…';
    saveChain = saveChain.then(async () => {
        const r = await req('save-map', snap.name, snap.sel, snap.theme, snap.file, snap.pool, snap.vipPool, snap.couplePool);
        $.saved.textContent = r.ok ? 'đã tự lưu' : 'lưu lỗi';
        if (!r.ok) status('Không lưu được map: ' + r.error, 'error');
    });
    return saveChain;
}

/** Một thay đổi trên map = một bước Undo, ghi file ngay. */
function commit(label, mutate) {
    const snap = () => ({ sel: { ...cur.sel }, theme: cur.theme, ...poolsOf(cur) });
    const before = snap();
    mutate();
    const after = snap();
    if (JSON.stringify(before) === JSON.stringify(after)) return render();
    hist.undo.push({ label, before, after });
    if (hist.undo.length > 100) hist.undo.shift();
    hist.redo.length = 0;
    saveCurrent();
    render();
    status(label + (hasBoard || canBuild ? '  ·  bấm "Áp dụng vào scene" để đưa vào scene' : ''));
}

function setSlots(ids, uuid, label) {
    commit(label, () => ids.forEach(id => (cur.sel[id] = uuid || null)));
}

function undoRedo(from, to, word) {
    const step = from.pop();
    if (!step || !cur) return;
    to.push(step);
    const state = word === 'Hoàn tác' ? step.before : step.after;
    cur.sel = { ...state.sel };
    cur.theme = state.theme;
    Object.assign(cur, poolsOf(state));
    saveCurrent();
    render();
    status(`${word}: ${step.label}`);
}

/** Đặt prefab của theme cho mọi vị trí; khách giữ đúng kiểu (look) nếu theme có. */
function applyTheme(theme) {
    const miss = new Set();
    commit(`Chọn theo theme ${theme}`, () => {
        cur.theme = theme;
        for (const s of cat.slots) {
            const cands = cat.prefabs.filter(p => p.kind === s.kind && p.theme === theme);
            if (!cands.length) {
                miss.add(kindLabel(s.kind));
                continue;
            }
            let pick = cands[0];
            if (cands.some(p => p.look != null)) {
                const now = byUuid(cur.sel[s.id]);
                const looks = cands.slice().sort((a, b) => (a.look || 0) - (b.look || 0));
                const peers = cat.slots.filter(x => x.group === s.group);
                pick = (now && looks.find(p => p.look === now.look)) || looks[peers.indexOf(s) % looks.length];
            }
            cur.sel[s.id] = pick.uuid;
        }
        const guests = customerPrefabs().filter(p => p.theme === theme);
        if (guests.length) cur.pool = guests.map(p => p.uuid);
        const vips = customerPrefabs(true).filter(p => p.theme === theme);
        if (vips.length) cur.vipPool = vips.map(p => p.uuid);
        // khách đôi: giữ danh sách cũ nếu map đã có, chỉ lọc theo theme mới khi theme có đủ nữ + nam
        const pair = guests.filter(p => genderOf(p.uuid) === 1 || genderOf(p.uuid) === 2);
        if (cur.couplePool && pair.some(p => genderOf(p.uuid) === 1) && pair.some(p => genderOf(p.uuid) === 2)) cur.couplePool = pair.map(p => p.uuid);
    });
    if (miss.size) status(`Đã chọn theme ${theme}. Chưa có prefab ${theme} cho: ${[...miss].join(', ')} (giữ nguyên).`, 'warn');
}

async function openMap(file, quiet) {
    hist.undo.length = 0;
    hist.redo.length = 0;
    if (!file) {
        cur = null;
        remember('');
        render();
        return;
    }
    const r = await req('load-map', file);
    if (!r.ok) {
        cur = null;
        render();
        return status('Không đọc được map: ' + r.error, 'error');
    }
    const sel = {};
    for (const s of cat.slots) sel[s.id] = s.id in r.map.selection ? r.map.selection[s.id] : null;
    cur = { file, name: r.map.name, theme: r.map.theme || '', sel, pool: r.map.pool || null, vipPool: r.map.vipPool || null, couplePool: r.map.couplePool || null, missing: r.missing || [] };
    remember(file);
    render();
    if (r.migrated && r.migrated.length) {
        saveCurrent();
        status(`Map "${cur.name}" chưa có vị trí ${r.migrated.join(', ')} (layout mới): đã điền prefab mặc định và lưu lại.`, 'warn');
    } else if (r.missing.length) status(`Map "${cur.name}" trỏ tới prefab không còn: ${r.missing.join('; ')}`, 'warn');
    else if (!quiet) status(`Đang sửa map "${cur.name}".`, 'ok');
}

const fileOf = name => name.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_') + '.json';

/** Theme nhiều prefab nhất trong lựa chọn. */
function guessTheme(sel) {
    const count = {};
    for (const u of Object.values(sel)) {
        const p = byUuid(u);
        if (p && p.kind) count[p.theme] = (count[p.theme] || 0) + 1;
    }
    return Object.keys(count).sort((a, b) => count[b] - count[a])[0] || cat.defaultTheme || '';
}

/** from: 'scene' (prefab đang đặt trong scene) | 'copy' (bản sao map đang sửa). */
async function newMap(name, from) {
    if (!name) return status('Nhập tên map trước.', 'error');
    // Windows không phân biệt hoa thường: "England" và "england" là cùng một file
    const file = fileOf(name);
    if (maps.some(m => m.name.toLowerCase() === name.toLowerCase() || m.file.toLowerCase() === file.toLowerCase())) {
        return status(`Đã có map tên "${name}". Đặt tên khác.`, 'error');
    }
    let sel, theme, pool = null, vipPool = null, couplePool = null;
    if (from === 'copy') {
        if (!cur) return;
        sel = { ...cur.sel };
        theme = cur.theme;
        pool = cur.pool ? cur.pool.slice() : null;
        vipPool = cur.vipPool ? cur.vipPool.slice() : null;
        couplePool = cur.couplePool ? cur.couplePool.slice() : null;
    } else {
        await readScene();
        sel = {};
        for (const s of cat.slots) sel[s.id] = hasBoard ? (scene[s.id] && scene[s.id].asset) || null : s.defaultUuid;
        theme = guessTheme(sel);
        pool = scenePool ? scenePool.slice() : null;
        vipPool = sceneVipPool ? sceneVipPool.slice() : null;
        couplePool = sceneCouplePool ? sceneCouplePool.slice() : null;
    }
    const r = await req('save-map', name, sel, theme, undefined, pool, vipPool, couplePool);
    if (!r.ok) return status('Lỗi: ' + r.error, 'error');
    $.mapMenu.classList.remove('open');
    $.mapName.value = '';
    await loadMaps();
    await openMap(r.file, true);
    status(`Đã tạo map "${name}" (${r.url})` + (from === 'scene' ? (hasBoard ? ' từ các prefab trong scene.' : ' từ bộ prefab mặc định (scene chưa có Board).') : '.'), 'ok');
}

async function deleteMap() {
    if (!cur) return;
    $.mapMenu.classList.remove('open');
    if (!(await confirmBox(`Xoá map "${cur.name}" (${cur.file})? File map bị xoá khỏi project, Undo của panel không lấy lại được.`, 'Xoá'))) return;
    const r = await req('delete-map', cur.file);
    if (!r.ok) return status('Lỗi: ' + r.error, 'error');
    const name = cur.name;
    await loadMaps();
    await openMap(maps.length ? maps[0].file : '', true);
    status(`Đã xoá map "${name}".`, 'ok');
}

// ---------- scene ----------

async function readScene() {
    const r = await req('read-scene');
    if (!r.ok) throw new Error(r.error);
    hasBoard = r.board;
    canBuild = r.canBuild !== false;
    boardParent = r.boardParent || '';
    noAnchor = new Set(r.noAnchor || []);
    scene = r.slots || {};
    scenePool = r.pool || null;
    sceneVipPool = r.vipPool || null;
    sceneCouplePool = r.couplePool || null;
    return r;
}

async function selectSlot(id) {
    const r = await req('select-slot', id);
    if (!r.ok) status(r.error, 'warn');
}

/** Ghi prefab đang đặt trong scene vào map đang sửa. */
async function takeFromScene() {
    if (!cur) return status('Chưa có map: tạo map trước (＋ Map ▾).', 'error');
    try {
        await readScene();
    } catch (e) {
        return status('Lỗi: ' + e.message, 'error');
    }
    if (!hasBoard) {
        render();
        return status('Scene chưa có Board: không có gì để lấy.', 'warn');
    }
    commit('Lấy prefab từ scene', () => {
        for (const s of cat.slots) if (!noAnchor.has(s.id)) cur.sel[s.id] = (scene[s.id] && scene[s.id].asset) || null;
        cur.vipPool = sceneVipPool ? sceneVipPool.slice() : null;
        cur.couplePool = sceneCouplePool ? sceneCouplePool.slice() : null;
    });
}

let busy = false;

async function apply() {
    if (busy || !cur) return; // bấm hai lần khi đang chạy sẽ đổi chồng lên nhau
    try {
        await readScene();
    } catch (e) { /* dùng trạng thái cũ */ }
    const drops = cat.slots.filter(s => scene[s.id] && !cur.sel[s.id] && !noAnchor.has(s.id));
    if (drops.length && !(await confirmBox(`Xoá ${drops.length} vị trí khỏi scene (map để trống): ${drops.map(s => s.label).join(', ')}?`, 'Xoá'))) return;
    busy = true;
    $.apply.setAttribute('disabled', '');
    const out = [];
    let warn = false;
    try {
        // 1. map: đặt prefab vào Board
        status(`Đang áp dụng map "${cur.name}"...`);
        const r = await req('apply', cur.sel, { save: false, pool: cur.pool, vipPool: cur.vipPool, couplePool: cur.couplePool });
        out.push(...(r.log || []));
        if (!r.ok) return status('Lỗi map: ' + r.error + (out.length ? '\n' + out.join('\n') : ''), 'error');
        // 2. level: bake bản nháp của tab Level vào các node vừa dựng
        if (levelTab) {
            status('Đang bake level...');
            const lv = await levelTab.applyToScene();
            if (lv.skipped) out.push('Level: bản nháp chưa có khách, bỏ qua bake.');
            else if (!lv.ok) return status(out.concat('Lỗi level: ' + lv.error, ...(lv.log || [])).join('\n'), 'error');
            else {
                const c = lv.counts || {};
                out.push(`Level "${lv.name}": tạo ${c['tạo'] || 0}, xoá ${c['xoá'] || 0}, đặt ${c['đặt'] || 0} thuộc tính.`, ...(lv.notes || []), ...(lv.log || []));
                if ((lv.log || []).length) warn = true;
            }
        }
        // 3. lưu scene
        const sv = await Editor.Message.request('scene', 'save-scene').then(() => null, e => e.message);
        out.push(sv ? '⚠ Không lưu được scene: ' + sv : 'Đã lưu scene.');
        try {
            await readScene();
        } catch (e) { /* vẫn hiện log */ }
        const text = out.join('\n');
        status(text, warn || text.includes('⚠') ? 'warn' : 'ok');
    } finally {
        busy = false;
        render();
    }
}

// ---------- nạp ----------

async function loadCatalog() {
    const r = await req('catalog');
    if (!r.ok) throw new Error(r.error);
    cat = r.catalog;
}

async function loadMaps() {
    const r = await req('list-maps');
    maps = r.ok ? r.maps.sort((a, b) => a.name.localeCompare(b.name)) : [];
}

async function rescan() {
    try {
        await loadCatalog();
        render();
        status(`Đã quét lại: ${cat.prefabs.length} prefab, theme: ${cat.themes.join(', ')}.`, 'ok');
    } catch (e) {
        status('Lỗi: ' + e.message, 'error');
    }
}

exports.ready = async function () {
    $ = this.$;
    status('Đang quét prefab...');
    levelTab = createLevelTab({ el, req, status, confirmBox, root: $.root, pool: () => (cur && cur.pool) || null, couplePool: () => (cur && (cur.couplePool || sceneCouplePool)) || null, vipPool: () => (cur && (cur.vipPool || sceneVipPool)) || null, onCatalog: () => { if (tab !== LEVEL_TAB) render(); } });
    redirectTab = createRedirectTab({ el, req, status });
    const on = (e, fn) => e.addEventListener('confirm', fn);
    on($.undo, () => undoRedo(hist.undo, hist.redo, 'Hoàn tác'));
    on($.redo, () => undoRedo(hist.redo, hist.undo, 'Làm lại'));
    on($.mapSelect, () => {
        if ($.mapSelect.value && (!cur || $.mapSelect.value !== cur.file)) openMap($.mapSelect.value);
    });
    on($.mapMenuBtn, e => {
        e.stopPropagation();
        $.mapMenu.classList.toggle('open');
    });
    on($.newFromScene, () => newMap(String($.mapName.value || '').trim(), 'scene'));
    on($.saveAs, () => newMap(String($.mapName.value || '').trim(), 'copy'));
    on($.deleteMap, deleteMap);
    on($.readScene, takeFromScene);
    on($.rescan, rescan);
    on($.apply, apply);
    $.root.addEventListener('click', e => {
        if (!e.composedPath().includes($.mapMenu.parentElement)) $.mapMenu.classList.remove('open');
    });
    $.mapMenu.addEventListener('keydown', e => {
        if (e.key === 'Escape') $.mapMenu.classList.remove('open');
    });
    $.tabs.addEventListener('click', e => {
        const t = e.target.closest('[data-tab]');
        if (t) showTab(t.dataset.tab);
    });
    $.problemCount.addEventListener('click', () => showTab(PROBLEMS_TAB));
    try {
        await loadCatalog();
        await loadMaps();
        try {
            await readScene();
        } catch (e) { /* scene chưa sẵn sàng: onSceneReady đọc lại */ }
        const last = recalled();
        await openMap(maps.some(m => m.file === last) ? last : maps.length ? maps[0].file : '', true);
        levelTab.init().catch(e => status('Lỗi tab Level: ' + e.message, 'error'));
        if (!cur) status('Chưa có map nào: tạo map đầu tiên từ scene.');
        else if (!canBuild) status(`Scene đang mở không có Board và không có node "${boardParent}" để dựng map. Mở PlayScene.`, 'warn');
        else status(`Đang sửa map "${cur.name}". Mỗi thay đổi tự lưu vào file map; bấm "Áp dụng vào scene" để đưa vào scene.`);
    } catch (e) {
        status('Lỗi: ' + e.message, 'error');
    }
};

let rescanTimer = null;

exports.methods = {
    /** Mở scene khác (hoặc mở lại): đọc lại scene để cập nhật cột trạng thái. */
    async onSceneReady() {
        if (!$ || !cat || busy) return;
        try {
            if (redirectTab) redirectTab.unmount();
            await readScene();
            render();
        } catch (e) {
            status('Lỗi: ' + e.message, 'error');
        }
    },

    /** Thêm / xoá prefab hoặc file map: quét lại (gộp nhiều sự kiện liền nhau). */
    onAssetsChanged(uuid, info) {
        if (!$ || !cat) return;
        const url = (info && info.url) || '';
        if (url && !url.endsWith('.prefab') && !url.startsWith(cat.mapsDir)) return;
        clearTimeout(rescanTimer);
        rescanTimer = setTimeout(async () => {
            try {
                await loadCatalog();
                await loadMaps();
                if (cur && !maps.some(m => m.file === cur.file)) await openMap(maps.length ? maps[0].file : '', true);
                else render();
            } catch (e) { /* lần sau quét lại */ }
        }, 600);
    },
};

exports.close = function () {
    if (redirectTab) redirectTab.unmount();
    clearTimeout(rescanTimer);
};
