'use strict';

const fs = require('fs');
const path = require('path');

const PKG = 'drink-item-setup';
const LS_DIR = PKG + ':levelDir';

exports.template = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
exports.style = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
exports.$ = {
    readScene: '#readScene', loadLevel: '#loadLevel', levelNum: '#levelNum', levelDir: '#levelDir',
    useCounter: '#useCounter', useConveyor: '#useConveyor', useOrders: '#useOrders',
    stations: '#stations', conveyor: '#conveyor', orders: '#orders',
    saveScene: '#saveScene', apply: '#apply', status: '#status',
};

/** Catalog từ main.js: toppings[{id,key,file}], drinks[{id,cup,recipe,plainFile,fullFile}]. */
let cat = null;
/**
 * Trạng thái đang sửa:
 * stations: [{drink, recipe:[toppingId], filled:[bool], done}] x4
 * conveyor: [drinkId] x4
 * orders: { right: [{drink, served}], left: [...] }
 */
let state = null;
let $ = null;

function req(method, ...args) {
    return Editor.Message.request(PKG, method, ...args).catch(e => ({ ok: false, error: e.message }));
}

function status(text, err) {
    $.status.textContent = text;
    $.status.classList.toggle('err', !!err);
}

function fileUrl(file) {
    if (!file) return '';
    const n = String(file).replace(/\\/g, '/');
    return 'file:///' + n.split('/').map((p, i) => (i === 0 ? p : encodeURIComponent(p))).join('/');
}

function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
        if (k === 'class') e.className = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else if (k in e) e[k] = v;
        else e.setAttribute(k, v);
    }
    for (const kid of kids) if (kid != null) e.append(kid);
    return e;
}

function img(file, small) {
    return el('img', { class: 'thumb' + (small ? ' small' : ''), src: fileUrl(file) });
}

function drinkLabel(d) {
    return `${d.id} · ${d.cup} (${d.recipe.map(t => cat.toppings[t].key).join(', ')})`;
}

function drinkSelect(value, onChange) {
    const s = el('select', { onchange: () => onChange(Number(s.value)) });
    for (const d of cat.drinks) s.append(el('option', { value: d.id, textContent: drinkLabel(d) }));
    s.value = String(value);
    return s;
}

function toppingSelect(value, onChange) {
    const s = el('select', { onchange: () => onChange(Number(s.value)) });
    for (const t of cat.toppings) s.append(el('option', { value: t.id, textContent: `${t.id} · ${t.key}` }));
    s.value = String(value);
    return s;
}

function defaultState() {
    return {
        stations: [0, 1, 2, 3].map(i => stationFor(i % cat.drinks.length)),
        conveyor: [4, 5, 6, 7].map(i => i % cat.drinks.length),
        orders: { right: [{ drink: 0, served: false }], left: [{ drink: 1, served: false }] },
    };
}

function stationFor(drink, recipe) {
    const r = (recipe && recipe.length ? recipe : cat.drinks[drink].recipe).slice(0, 4);
    return { drink, recipe: r, filled: r.map(() => false), done: false };
}

// ---------- render ----------

function renderStations() {
    $.stations.innerHTML = '';
    state.stations.forEach((s, i) => {
        const d = cat.drinks[s.drink];
        const tops = el('div', { class: 'tops' });
        s.recipe.forEach((t, k) => {
            tops.append(el('div', { class: 'top' },
                img(cat.toppings[t].file, true),
                toppingSelect(t, v => { s.recipe[k] = v; renderStations(); }),
                el('label', {}, el('input', { type: 'checkbox', checked: !!s.filled[k], onchange: e => { s.filled[k] = e.target.checked; } }), ' đã có'),
                el('button', { class: 'mini', textContent: '✕', title: 'Bỏ topping này', onclick: () => {
                    if (s.recipe.length <= 1) return;
                    s.recipe.splice(k, 1); s.filled.splice(k, 1); renderStations();
                } })));
        });
        const card = el('div', { class: 'card' },
            el('div', { class: 'head' },
                el('b', { textContent: 'Trạm ' + (i + 1) }),
                img(d.plainFile),
                drinkSelect(s.drink, v => { state.stations[i] = stationFor(v); renderStations(); })),
            tops,
            el('div', { class: 'tools' },
                el('button', { textContent: '+ topping', onclick: () => {
                    if (s.recipe.length >= 4) return;
                    s.recipe.push(0); s.filled.push(false); renderStations();
                } }),
                el('button', { textContent: 'Công thức gốc', onclick: () => { state.stations[i] = stationFor(s.drink); renderStations(); } }),
                el('button', { textContent: 'Đủ hết', onclick: () => { s.filled = s.recipe.map(() => true); renderStations(); } }),
                el('button', { textContent: 'Trống', onclick: () => { s.filled = s.recipe.map(() => false); s.done = false; renderStations(); } }),
                el('label', {}, el('input', { type: 'checkbox', checked: !!s.done, onchange: e => { s.done = e.target.checked; } }), ' Xong')));
        $.stations.append(card);
    });
}

function renderConveyor() {
    $.conveyor.innerHTML = '';
    state.conveyor.forEach((id, k) => {
        $.conveyor.append(el('div', { class: 'slot' },
            el('b', { textContent: 'Ô ' + (k + 1) }),
            img(cat.drinks[id].plainFile),
            drinkSelect(id, v => { state.conveyor[k] = v; renderConveyor(); })));
    });
}

function renderOrders() {
    $.orders.innerHTML = '';
    for (const side of ['right', 'left']) {
        const items = state.orders[side];
        const list = el('div', { class: 'items' });
        items.forEach((it, k) => {
            list.append(el('div', { class: 'top' },
                img(cat.drinks[it.drink].fullFile, true),
                drinkSelect(it.drink, v => { it.drink = v; renderOrders(); }),
                el('label', {}, el('input', { type: 'checkbox', checked: !!it.served, onchange: e => { it.served = e.target.checked; } }), ' đã giao')));
        });
        const count = el('select', { onchange: () => {
            const n = Number(count.value);
            while (items.length < n) items.push({ drink: items.length ? items[items.length - 1].drink : 0, served: false });
            items.length = n;
            renderOrders();
        } });
        for (let n = 1; n <= 4; n++) count.append(el('option', { value: n, textContent: n + ' món' }));
        count.value = String(items.length);
        $.orders.append(el('div', { class: 'order' },
            el('div', { class: 'head' }, el('b', { textContent: side === 'right' ? 'Khách phải (đầu hàng)' : 'Khách trái' }), ' ', count),
            list));
    }
}

function renderAll() {
    renderStations();
    renderConveyor();
    renderOrders();
}

// ---------- actions ----------

async function readScene() {
    status('Đang đọc scene...');
    const r = await req('read-scene');
    if (!r.ok) return status('Lỗi: ' + r.error, true);
    state = r.state;
    renderAll();
    status('Đã đọc trạng thái hiện tại từ scene.');
}

/** Level JSON của game gốc: cups[0..3] lên quầy, cups[4..7] lên băng chuyền, customers[0..1] là 2 đơn. */
async function loadLevel() {
    const dir = $.levelDir.value.trim();
    localStorage.setItem(LS_DIR, dir);
    const n = Number($.levelNum.value);
    const r = await req('read-level', dir, n);
    if (!r.ok) return status('Lỗi: ' + r.error, true);
    const L = r.level;
    const cups = L.cups || [];
    const cupAt = i => cups[i % Math.max(1, cups.length)] || { drink: 0 };
    state.stations = [0, 1, 2, 3].map(i => stationFor(cupAt(i).drink, cupAt(i).pour));
    state.conveyor = [4, 5, 6, 7].map(i => cupAt(i).drink);
    const cust = L.customers || [];
    const order = c => (c && c.length ? c : [0]).slice(0, 4).map(drink => ({ drink, served: false }));
    state.orders = { right: order(cust[0]), left: order(cust[1]) };
    renderAll();
    status(`Đã nạp Level ${n}: ${cups.length} cốc, ${cust.length} khách. Bấm "Áp dụng" để đưa vào scene.`);
}

async function apply() {
    const areas = { counter: $.useCounter.checked, conveyor: $.useConveyor.checked, orders: $.useOrders.checked };
    if (!areas.counter && !areas.conveyor && !areas.orders) return status('Chưa chọn khu nào để áp dụng.', true);
    status('Đang áp dụng...');
    const r = await req('apply', state, { areas, save: $.saveScene.checked });
    if (!r.ok) return status('Lỗi: ' + r.error + (r.log && r.log.length ? '\n' + r.log.join('\n') : ''), true);
    status(r.log.join('\n'));
}

exports.ready = async function () {
    $ = this.$;
    status('Đang tải danh sách đồ uống...');
    const r = await req('catalog');
    if (!r.ok) return status('Lỗi: ' + r.error, true);
    cat = r.catalog;
    $.levelDir.value = localStorage.getItem(LS_DIR) || cat.defaultLevelDir || '';
    $.readScene.addEventListener('confirm', readScene);
    $.loadLevel.addEventListener('confirm', loadLevel);
    $.apply.addEventListener('confirm', apply);
    state = defaultState();
    renderAll();
    await readScene();
};

exports.close = function () {};
