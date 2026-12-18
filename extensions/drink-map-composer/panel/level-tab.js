'use strict';

/**
 * Tab "Level" của Drink Map Composer.
 *  - Bản nháp: bắt đầu trống hoặc kéo một level_xxx.json vào ô "Nạp từ level JSON" để lấy khách + món + lane;
 *    sửa ở bảng Khách & món và bảng Nguyên liệu, lưu thành file level mới; sau khi lưu, mỗi thay đổi tự ghi
 *    vào file đó (chưa lưu thì bản nháp giữ trong panel). File gốc không bị sửa.
 *  - Áp dụng: bake level vào các node có sẵn của scene (lane, trạm, băng chuyền, khách, đơn, Game.levelData).
 *    Bake chạy từ nút "Áp dụng vào scene" của panel (map -> level -> lưu scene).
 */

const PKG = 'drink-map-composer';
const STORE_KEY = PKG + '.level';
const PACK_COLORS = ['#4aa3ff', '#ff9f43', '#7ed49b', '#d58cff', '#ff6b81', '#f0c674', '#4dd0e1'];
const itemPools = require('../item-pools');

module.exports = function createLevelTab(api) {
    const { el, req, status, confirmBox, root } = api;
    /** uuid[] khách random của map (null / rỗng = chưa chọn: cho chọn mọi khách) */
    const poolOf = () => (api.pool && api.pool()) || [];
    /** uuid[] khách đôi của map (Customers.couplePrefabs), rỗng = chưa chọn */
    const couplePoolOf = () => (api.couplePool && api.couplePool()) || [];
    /** uuid[] khách VIP của map (Customers.vipPrefabs), rỗng = chưa chọn */
    const vipPoolOf = () => (api.vipPool && api.vipPool()) || [];
    /** Prefab khách VIP (Customer_<vùng>_5) */
    const isVip = c => !!c && c.look === 5;
    let cat = null; // { toppings, drinks, levelsDir }
    const S = {
        draft: { data: emptyLevel(), url: null, uuid: null, name: '' },
        undo: [], redo: [],
        busy: false,
    };
    let host = null;
    let picker = null;

    function emptyLevel() {
        return { level: 1, customers: [], cups: [], grid: [[], [], [], []] };
    }

    const fileUrl = f => (f ? 'file:///' + encodeURI(String(f).replace(/\\/g, '/')).replace(/#/g, '%23') : '');
    const clone = o => JSON.parse(JSON.stringify(o));
    const top = id => (cat && cat.toppings[id]) || null;
    const drink = id => (cat && cat.drinks[id]) || null;

    function persist() {
        try {
            localStorage.setItem(STORE_KEY, JSON.stringify({ draft: S.draft }));
        } catch (e) { /* không lưu được: lần sau mở lại trống */ }
    }

    function recall() {
        try {
            return JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
        } catch (e) {
            return null;
        }
    }

    // ---------- icon ----------

    function img(file, cls, title) {
        return el('img', { class: 'ico ' + (cls || ''), src: fileUrl(file), title: title || '', draggable: 'false' });
    }

    function toppingImg(id, cls) {
        const t = top(id);
        return t ? img(t.file, cls, `${t.name} (#${id})`) : el('span', { class: 'ico missing ' + (cls || ''), text: '?', title: 'topping #' + id + ' không có trong catalog' });
    }

    function cupImg(id, kind, cls) {
        const d = drink(id);
        if (!d) return el('span', { class: 'ico missing ' + (cls || ''), text: '?', title: 'đồ uống #' + id });
        return img(kind === 'full' ? d.fullFile : d.plainFile, cls, `#${id} ${d.cup}: ${d.recipe.map(t => (top(t) || { name: t }).name).join(' + ')}`);
    }

    /** Một sprite của prefab cốc đặt tuyệt đối trong khung preview; ảnh trim thì cắt bằng background. */
    function partEl(p, l, t, w, h, cls) {
        const tr = p.trim;
        const style = `left:${l}px;top:${t}px;width:${w}px;height:${h}px;` + (p.a < 1 ? `opacity:${p.a};` : '');
        if (!tr || (!tr.x && !tr.y && tr.w === tr.rw && tr.h === tr.rh)) return el('img', { class: cls, src: fileUrl(p.file), draggable: 'false', style });
        const kx = w / tr.w, ky = h / tr.h;
        return el('div', { class: cls, style: style + `background-image:url("${fileUrl(p.file)}");background-size:${tr.rw * kx}px ${tr.rh * ky}px;background-position:${-tr.x * kx}px ${-tr.y * ky}px;` });
    }

    /**
     * Preview cốc ghép từ sprite của prefab: ly trơn + lớp topping đã rót (đúng chỗ như trong game).
     * Lớp chưa rót vẽ mờ (ghost) để thấy còn thiếu gì; small = không vẽ lớp thiếu.
     */
    function cupPreview(id, pour, size, small) {
        const d = drink(id);
        const box = el('div', { class: 'cupview', style: `width:${size}px;height:${size}px` });
        const parts = d && (d.parts || []).filter(p => p.tag !== 'done');
        if (!parts || !parts.length) {
            box.append(cupImg(id, 'full', 'cupview-fallback'));
            return box;
        }
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of parts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + p.w); y1 = Math.max(y1, p.y + p.h); }
        const k = size / Math.max(x1 - x0, y1 - y0);
        const ox = (size - (x1 - x0) * k) / 2, oy = (size - (y1 - y0) * k) / 2;
        const on = new Set((pour || []).map(t => (top(t) || {}).key));
        for (const p of parts) {
            let cls = 'cv-part';
            if (p.tag.startsWith('layer:') && !on.has(p.tag.slice(6))) {
                if (small) continue;
                cls += ' ghost';
            }
            if (p.tag === 'deco' && !on.size) continue;
            box.append(partEl(p, ox + (p.x - x0) * k, oy + (y1 - (p.y + p.h)) * k, p.w * k, p.h * k, cls));
        }
        return box;
    }

    /** pour hợp lệ = hoán vị hoặc tập con công thức (không rỗng, không lặp) — khớp Data.isRecipePour. */
    function validPour(pour, base) {
        return !!pour && pour.length > 0 && pour.length <= base.length && new Set(pour).size === pour.length && pour.every(v => base.includes(v));
    }

    function recipeOf(c) {
        const d = drink(c.drink);
        if (!d) return [];
        return validPour(c.pour, d.recipe) ? c.pour : d.recipe;
    }

    function selectedRecipe(id) {
        const allowed = new Set(itemPools.selected(current(), 'toppings', cat.toppings.map(t => t.id)));
        return drink(id).recipe.filter(t => allowed.has(t));
    }

    // ---------- mô hình "Khách → Món → Nguyên liệu" (data.guests) ----------
    // guests[i] = { look: tên prefab khách ('' = ngẫu nhiên), cups: [{ drink, pour }] }, pour = nguyên liệu được chọn
    // (theo thứ tự công thức). customers / looks / cups của level luôn sinh lại từ guests (ly theo thứ tự khách).

    /** Dựng guests từ customers + cups (level cũ): mỗi món lấy ly cùng loại chưa dùng đầu tiên. */
    function guestsFrom(d) {
        const used = new Set();
        const looks = d.looks || [];
        return (d.customers || []).map((o, i) => ({
            look: String(looks[i] || ''),
            cups: o.map(id => {
                const k = (d.cups || []).findIndex((c, j) => !used.has(j) && c.drink === id);
                if (k >= 0) used.add(k);
                const dd = drink(id);
                const pour = k >= 0 ? recipeOf(d.cups[k]) : (dd ? dd.recipe : []);
                return { drink: id, pour: pour.slice() };
            }),
        }));
    }

    function ensureGuests(d) {
        if (!Array.isArray(d.guests)) {
            const looks = d.looks || [];
            d.guests = Array.isArray(d.orders) ? d.orders.map((o, i) => ({ look: String(looks[i] || ''), cups: o })) : guestsFrom(d);
        }
        // cờ festival của từng khách lấy từ festival.vip / couple / waits (chỉ số theo customers); nháp tạo trước khi
        // có cờ (g.vip chưa có) cũng được gán một lần
        if (d.guests.some(g => g.vip === undefined)) {
            const f = d.festival || {};
            let k = 0;
            d.guests.forEach(g => {
                const i = g.cups && g.cups.length ? k++ : -1;
                g.vip = i >= 0 && (f.vip || []).includes(i);
                g.couple = !g.vip && i >= 0 && (f.couple || []).includes(i);
                g.wait = i >= 0 ? Number((f.waits || [])[i]) || 0 : 0;
                g.partner = i >= 0 && g.couple ? String((f.partners || [])[i] || '') : '';
            });
        }
        delete d.orders;
        return d.guests;
    }

    /** customers / looks / cups sinh từ guests. pour = cả công thức thì bỏ (giữ file gọn như bản gốc). */
    function syncGuests(d) {
        const gs = ensureGuests(d).filter(g => g.cups.length);
        d.customers = gs.map(g => g.cups.map(x => x.drink));
        if (gs.some(g => g.look)) d.looks = gs.map(g => g.look); else delete d.looks;
        d.cups = [];
        for (const g of gs) for (const x of g.cups) {
            const dd = drink(x.drink);
            const full = dd && x.pour.length === dd.recipe.length && x.pour.every((v, i) => v === dd.recipe[i]);
            d.cups.push(full || !dd ? { drink: x.drink } : { drink: x.drink, pour: x.pour.slice() });
        }
        syncFestival(d, gs);
    }

    /** festival.vip / couple / waits sinh lại từ cờ của khách (chỉ số theo customers đã lọc khách trống). */
    function syncFestival(d, gs) {
        const f = d.festival;
        if (!f) return;
        f.vip = []; f.couple = [];
        const waits = [], partners = [];
        gs.forEach((g, i) => {
            if (g.vip) f.vip.push(i); else if (g.couple) f.couple.push(i);
            // > 0 = giây chờ riêng; -1 = khách VIP không đếm giờ; 0 = mặc định (VIP dùng vipTime, khách thường không đếm)
            waits.push(g.wait > 0 ? g.wait : g.vip && g.wait < 0 ? -1 : 0);
            // người đi kèm chỉ ghi cho khách đôi (khách đứng trước lấy theo looks)
            partners.push(!g.vip && g.couple && g.partner ? g.partner : '');
        });
        if (waits.some(w => w !== 0)) f.waits = waits; else delete f.waits;
        if (partners.some(Boolean)) f.partners = partners; else delete f.partners;
    }

    /** Thẻ Festival: bật/tắt, giờ chơi, thời gian chờ mặc định của VIP, scene. */
    function festivalCard(d) {
        const f = d.festival;
        const on = !!f;
        const toggle = el('button', { class: 'chip' + (on ? ' on' : ''), text: on ? 'Festival: bật' : 'Festival: tắt',
            title: 'Level festival: có giờ chơi, khách VIP (đồng hồ chờ, hào quang), khách đôi, banner FESTIVAL!' });
        toggle.addEventListener('click', () => editGuests(on ? 'Tắt festival' : 'Bật festival', D => {
            if (on) { delete D.festival; return; }
            D.festival = { time: 150, vipTime: 45, vip: [], couple: [] };
            if (!D.scene) D.scene = 'mixbelt';
        }));
        const sceneBtn = (key, label) => {
            const cur = (d.scene || '') === key;
            return el('button', { class: 'chip' + (cur ? ' on' : ''), text: label, title: key ? 'Level dùng MixBeltScene (băng chuyền trạm pha)' : 'Level dùng PlayScene (scene thường)',
                onclick: () => { if (!cur) edit(`Scene: ${label}`, D => { if (key) D.scene = key; else delete D.scene; }); } });
        };
        const rows = [el('div', { class: 'inline-row' }, toggle, el('span', { class: 'spacer' }),
            el('span', { class: 'hint', text: 'Scene' }), sceneBtn('', 'Thường'), sceneBtn('mixbelt', 'MixBelt'))];
        if (on) {
            const gs = ensureGuests(d);
            const nv = gs.filter(g => g.vip).length, nc = gs.filter(g => !g.vip && g.couple).length, nw = gs.filter(g => g.wait > 0).length;
            rows.push(el('div', { class: 'inline-row' },
                el('span', { class: 'hint', text: 'Giờ chơi (giây, 0 = không giới hạn)' }),
                numBox(f.time || 0, 0, 3600, v => edit(`Giờ chơi: ${v}s`, D => (D.festival.time = v)), 'Hết giờ thì thua (game có thể tắt bằng Use Timer)'),
                el('span', { class: 'hint', text: 'VIP chờ mặc định (giây)' }),
                numBox(f.vipTime || 0, 0, 600, v => edit(`VIP chờ: ${v}s`, D => (D.festival.vipTime = v)), 'Khách VIP không đặt thời gian chờ riêng thì dùng giá trị này'),
                el('span', { class: 'spacer' }),
                el('span', { class: 'hint', text: `${nv} VIP · ${nc} khách đôi · ${nw} khách có giờ chờ riêng — đặt trên từng thẻ khách (★ ♥ ⏱)` })));
        }
        return el('div', { class: 'sub-card' },
            el('div', { class: 'sub-head' }, el('b', { text: 'Festival' }), el('span', { class: 'hint', text: 'giờ chơi, khách VIP, khách đôi, thời gian chờ từng khách' })),
            ...rows);
    }

    function editGuests(label, fn) {
        edit(label, D => { ensureGuests(D); fn(D); syncGuests(D); });
    }

    const looks = () => (cat && cat.customers) || [];
    const lookOf = name => (name ? looks().find(c => c.name === name) || null : null);
    const shortName = name => String(name || '').replace(/^Customer_/, '');

    /** Chân dung ghép từ các sprite đang bật của prefab khách (body + mặt...), cắt nửa trên. */
    function portrait(c, size, cls) {
        const box = el('div', { class: 'portrait ' + (cls || ''), style: `width:${size}px;height:${size}px` });
        if (!c || !c.parts.length) {
            box.append(el('span', { class: 'portrait-none', text: c ? '?' : '🎲' }));
            return box;
        }
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const p of c.parts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + p.w); y1 = Math.max(y1, p.y + p.h); }
        const bw = x1 - x0, vh = Math.min(y1 - y0, bw * 1.05);
        const k = size / Math.max(bw, vh), ox = (size - bw * k) / 2;
        for (const p of c.parts) {
            box.append(el('img', { src: fileUrl(p.file), draggable: 'false', style: `left:${ox + (p.x - x0) * k}px;top:${(y1 - (p.y + p.h)) * k}px;width:${p.w * k}px;height:${p.h * k}px` }));
        }
        return box;
    }

    /**
     * Chọn khách thường: chỉ khách trong danh sách random của map (tab Khách & đơn).
     * vip = khách VIP: chỉ prefab VIP (Customer_<vùng>_5) trong danh sách VIP random (chưa chọn thì mọi VIP).
     */
    function pickLook(anchor, cur, onPick, vip = false) {
        const pool = vip ? vipPoolOf() : poolOf();
        const all = looks().filter(c => isVip(c) === vip);
        const inPool = all.filter(c => pool.includes(c.uuid));
        const list = inPool.length ? inPool : all;
        const title = vip ? (inPool.length ? 'Chọn khách VIP (trong danh sách VIP random)' : 'Chọn khách VIP')
            : (inPool.length ? 'Chọn khách (trong danh sách random)' : 'Chọn khách');
        openPicker(anchor, title, list.map(c => ({ node: portrait(c, 46), label: shortName(c.name), title: c.name + (c.angry ? '' : ' (không có mặt giận riêng → tint đỏ khi giận)'), value: c.name, on: c.name === cur })),
            onPick, [{ text: '🎲 Ngẫu nhiên', value: '' }], { w: 340 });
    }

    /**
     * Khách đôi i: một bảng chọn cả hai người — hàng trên Nam (người đứng trước: looks),
     * hàng dưới Nữ (người đi kèm, đứng sau: festival.partners). Mỗi hàng chỉ hiện khách đúng giới trong danh sách Khách đôi (chưa chọn thì
     * mọi khách): không cho cặp cùng giới, khách chưa rõ giới không dùng cho khách đôi.
     * Chọn xong một hàng bảng vẫn mở (mở lại theo thẻ khách vừa vẽ lại) để chọn tiếp hàng kia; bấm ra ngoài / Xong để đóng.
     */
    function pickCouple(i) {
        const anchor = host && host.querySelector(`[data-couple="${i}"]`);
        const g = ensureGuests(current())[i];
        if (!anchor || !g) return;
        closePicker();
        const pool = couplePoolOf();
        const base = pool.length ? looks().filter(c => pool.includes(c.uuid)) : looks();
        const sign = c => (c.gender === 2 ? '♀ ' : c.gender === 1 ? '♂ ' : '');
        const row = (label, key, want) => {
            const now = String(g[key] || '');
            const set = v => {
                if (v === now) return;
                editGuests(`Khách ${i + 1}: ${key === 'look' ? 'đứng trước' : 'đi kèm'} ${v ? shortName(v) : 'ngẫu nhiên'}`, D => { D.guests[i][key] = v; });
                pickCouple(i);
            };
            const grid = el('div', { class: 'pick-grid', style: 'grid-template-columns:repeat(6, 1fr)' });
            const list = base.filter(x => x.gender === want);
            if (!list.length) grid.append(el('span', { class: 'hint', text: `Danh sách Khách đôi chưa có khách ${want === 1 ? 'nam ♂' : 'nữ ♀'}: chọn thêm ở tab Khách & đơn` }));
            for (const c of list) {
                grid.append(el('button', { class: 'pick-item' + (c.name === now ? ' on' : ''), title: c.name + (c.angry ? '' : ' (không có mặt giận riêng → tint đỏ khi giận)'),
                    onclick: e => { e.stopPropagation(); set(c.name); } }, portrait(c, 46), el('span', { text: sign(c) + shortName(c.name) })));
            }
            grid.append(el('button', { class: 'pick-item' + (now ? '' : ' on'), title: 'Random trong danh sách Khách đôi',
                onclick: e => { e.stopPropagation(); set(''); } }, portrait(null, 46), el('span', { text: 'Ngẫu nhiên' })));
            return [el('div', { class: 'pick-title', text: label }), grid];
        };
        const w = 400;
        picker = el('div', { class: 'picker', style: `width:${w}px`, onclick: e => e.stopPropagation() },
            ...row('♂ Nam: người đứng trước' + (pool.length ? ' (trong danh sách Khách đôi)' : ''), 'look', 1),
            el('div', { style: 'height:6px' }),
            ...row('♀ Nữ: người đi kèm, đứng sau', 'partner', 2),
            el('div', { class: 'pick-foot' }, el('button', { class: 'mini', text: 'Xong', onclick: e => { e.stopPropagation(); closePicker(); } })));
        root.append(picker);
        placePicker(anchor, w);
    }

    /** Nhu cầu topping theo thứ tự ly: [{t}] — mỗi phần tử là 1 phần topping. */
    function demandList(d) {
        const out = [];
        for (const c of d.cups || []) for (const t of recipeOf(c)) out.push(t);
        return out;
    }

    function countBy(list) {
        const m = {};
        for (const t of list) m[t] = (m[t] || 0) + 1;
        return m;
    }

    function supplyOf(d) {
        const m = {};
        for (const col of d.grid || []) for (const t of col) m[t.t] = (m[t.t] || 0) + Math.max(1, t.n || 1);
        return m;
    }

    function nextPack(d) {
        let m = 0;
        for (const col of d.grid || []) for (const t of col) m = Math.max(m, t.pack || 0);
        return m + 1;
    }

    /** Đánh lại số pack toàn lưới theo khối hiện tại (khối > 1 ô = pack riêng, ô đơn bỏ pack). over = { l, groups } thay khối của lane l. */
    function renumberPacks(D, over) {
        let p = 0;
        D.grid.forEach((col, l) => {
            const gs = over && over.l === l ? over.groups : unitsOf(col).map(u => col.slice(u.start, u.start + u.size));
            const out = [];
            for (const g of gs) {
                if (g.length > 1) { p++; for (const t of g) t.pack = p; } else if (g[0]) delete g[0].pack;
                out.push(...g);
            }
            D.grid[l] = out;
        });
    }

    function regroup(D, l, fn) {
        const col = D.grid[l];
        const groups = unitsOf(col).map(u => col.slice(u.start, u.start + u.size));
        fn(groups);
        renumberPacks(D, { l, groups: groups.filter(g => g.length) });
    }

    // ---------- chọn icon (popover) ----------

    function closePicker() {
        if (picker) picker.remove();
        picker = null;
    }

    /** items: [{ node, title, value }]; extra: [{ text, value, cls }]; opt: { w, cols, cls } */
    function openPicker(anchor, title, items, onPick, extra, opt) {
        closePicker();
        opt = opt || {};
        const grid = el('div', { class: 'pick-grid', style: `grid-template-columns:repeat(${opt.cols || 5}, 1fr)` });
        for (const it of items) {
            grid.append(el('button', { class: 'pick-item' + (it.on ? ' on' : ''), title: it.title, onclick: e => { e.stopPropagation(); closePicker(); onPick(it.value); } }, it.node, el('span', { text: it.label || '' })));
        }
        const foot = el('div', { class: 'pick-foot' });
        for (const x of extra || []) foot.append(el('button', { class: 'mini ' + (x.cls || ''), text: x.text, onclick: e => { e.stopPropagation(); closePicker(); onPick(x.value); } }));
        const w = opt.w || 300;
        picker = el('div', { class: 'picker ' + (opt.cls || ''), style: `width:${w}px`, onclick: e => e.stopPropagation() }, el('div', { class: 'pick-title', text: title }), grid, (extra || []).length ? foot : null);
        root.append(picker);
        placePicker(anchor, w);
    }

    /** Đặt bảng chọn dưới anchor (hết chỗ thì lên trên), không tràn khỏi panel. */
    function placePicker(anchor, w) {
        const r = anchor.getBoundingClientRect(), rr = root.getBoundingClientRect();
        let x = r.left - rr.left, y = r.bottom - rr.top + 4;
        if (x + w > rr.width - 8) x = Math.max(8, rr.width - w - 8);
        picker.style.left = x + 'px';
        picker.style.top = y + 'px';
        const ph = picker.getBoundingClientRect().height;
        if (y + ph > rr.height - 8) picker.style.top = Math.max(8, r.top - rr.top - ph - 4) + 'px';
    }

    function pickTopping(anchor, cur, onPick) {
        const allowed = new Set(itemPools.selected(current(), 'toppings', cat.toppings.map(t => t.id)));
        openPicker(anchor, 'Chọn topping', cat.toppings.filter(t => allowed.has(t.id)).map(t => ({ node: img(t.file), label: t.name, title: `${t.name} (#${t.id})`, value: t.id, on: t.id === cur })), onPick, null, { w: 380, cols: 6, cls: 'big' });
    }

    /** Chọn đồ uống: ảnh ly thành phẩm + hàng topping của công thức. */
    function pickDrink(anchor, cur, onPick, allowRemove) {
        openPicker(anchor, 'Chọn đồ uống', itemPools.candidates(cat, current()).map(d => ({
            node: el('div', { class: 'pd' }, img(d.fullFile, 'pd-img'), el('div', { class: 'pd-rec' }, ...d.recipe.map(t => toppingImg(t, 'tiny')))),
            label: d.cup,
            title: `#${d.id} ${d.cup}: ${d.recipe.map(t => (top(t) || { name: t }).name).join(' + ')}`, value: d.id, on: d.id === cur,
        })), onPick, allowRemove ? [{ text: '✕ Bỏ món này', value: -1, cls: 'danger' }] : null, { w: 470, cols: 5, cls: 'big' });
    }

    // ---------- sửa bản nháp ----------

    let saveTimer = null;
    let saving = Promise.resolve();

    function autosave() {
        persist();
        if (!S.draft.url) return;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            const d = S.draft;
            const data = clone(d.data);
            setSaved('đang lưu…');
            saving = saving.then(async () => {
                const r = await req('level-save', d.name, data, { overwrite: true });
                setSaved(r.ok ? 'đã tự lưu' : 'lưu lỗi');
                if (!r.ok) status('Không lưu được level: ' + r.error, 'error');
            });
        }, 250);
    }

    function setSaved(t) {
        const s = host && host.querySelector('.lv-saved');
        if (s) s.textContent = t;
    }

    function edit(label, fn) {
        const before = JSON.stringify(S.draft.data);
        fn(S.draft.data);
        const after = JSON.stringify(S.draft.data);
        if (before === after) return render();
        S.undo.push({ label, before, after });
        if (S.undo.length > 100) S.undo.shift();
        S.redo.length = 0;
        autosave();
        render();
        status(label + (S.draft.url ? '' : '  ·  bản nháp: đặt tên và bấm "Lưu thành level mới" để ghi file'));
    }

    function undoRedo(isUndo) {
        const from = isUndo ? S.undo : S.redo, to = isUndo ? S.redo : S.undo;
        const step = from.pop();
        if (!step) return;
        to.push(step);
        S.draft.data = JSON.parse(isUndo ? step.before : step.after);
        autosave();
        render();
        status(`${isUndo ? 'Hoàn tác' : 'Làm lại'}: ${step.label}`);
    }

    function startDraft(data, name) {
        S.draft = { data: clone(data), url: null, uuid: null, name: name || '' };
        S.undo.length = 0;
        S.redo.length = 0;
        persist();
        render();
    }

    async function saveAsNew(name) {
        name = String(name || '').trim();
        if (!name) return status('Nhập tên file level trước (vd level_custom_01).', 'error');
        const r = await req('level-save', name, S.draft.data, {});
        if (!r.ok) return status('Lỗi: ' + r.error, 'error');
        S.draft.url = r.url;
        S.draft.uuid = r.uuid;
        S.draft.name = r.name;
        persist();
        render();
        status(`Đã lưu ${r.url}. Từ giờ mỗi thay đổi tự ghi vào file này.`, 'ok');
    }

    // ---------- nạp JSON vào bản nháp ----------

    /** Lấy khách + món + lane từ một file level có sẵn làm bản nháp mới (file gốc không bị sửa). */
    async function importJson(uuid) {
        if (!uuid) return;
        const r = await req('level-read', uuid);
        if (!r.ok) return status('Không đọc được level: ' + r.error, 'error');
        if (S.undo.length && !S.draft.url && !(await confirmBox(`Nạp ${r.name} sẽ thay bản nháp đang sửa (chưa lưu file). Tiếp tục?`, 'Nạp'))) return render();
        const data = clone(r.data);
        delete data.guests;
        delete data.orders;
        ensureGuests(data);
        startDraft(data, r.name + '_edit');
        status(`Đã nạp ${r.url} vào bản nháp "${r.name}_edit": ${data.customers.length} khách, ${data.cups.length} ly. File gốc không bị sửa; đặt tên và bấm "Lưu thành level mới" để ghi file.`, 'ok');
    }

    // ---------- kiểm tra ----------

    function problems(d) {
        const out = [];
        if (!d) return out;
        try { itemPools.validate(cat, d); } catch (e) { out.push({ err: true, text: e.message }); }
        const supply = {}, demand = {};
        for (const col of d.grid) for (const t of col) supply[t.t] = (supply[t.t] || 0) + Math.max(1, t.n || 1);
        for (const c of d.cups) for (const t of recipeOf(c)) demand[t] = (demand[t] || 0) + 1;
        const ids = new Set(Object.keys(supply).concat(Object.keys(demand)).map(Number));
        for (const id of ids) {
            const s = supply[id] || 0, n = demand[id] || 0;
            if (s !== n) out.push({ err: s < n, text: `${(top(id) || { name: '#' + id }).name}: lane có ${s} phần, các ly cần ${n}${s < n ? ' (thiếu, không thắng được)' : ' (dư)'}.` });
        }
        const want = {}, have = {};
        for (const o of d.customers) for (const x of o) want[x] = (want[x] || 0) + 1;
        for (const c of d.cups) have[c.drink] = (have[c.drink] || 0) + 1;
        for (const id of new Set(Object.keys(want).concat(Object.keys(have)).map(Number))) {
            if ((want[id] || 0) !== (have[id] || 0)) out.push({ text: `${(drink(id) || { cup: '#' + id }).cup}: khách gọi ${want[id] || 0}, băng chuyền có ${have[id] || 0} ly.` });
        }
        if (!d.cups.length) out.push({ err: true, text: 'Chưa có ly nào.' });
        if (!d.customers.length) out.push({ err: true, text: 'Chưa có khách nào.' });
        d.customers.forEach((o, i) => o.length > 4 && out.push({ text: `Khách ${i + 1} gọi ${o.length} món (bong bóng hiện tối đa 4).` }));
        for (let l = 4; l < d.grid.length; l++) if (d.grid[l].length) out.push({ text: `Cột ${l + 1}: scene chỉ có 4 lane, khối được dồn vào lane ngắn nhất.` });
        for (const col of d.grid) for (const t of col) if (!top(t.t)) out.push({ err: true, text: `Topping #${t.t} không có trong catalog.` });
        return out;
    }

    // ---------- render ----------

    /** Ô liền nhau cùng pack > 0 (tối đa 3) = 1 khối, như runtime. */
    function unitsOf(col) {
        const out = [];
        for (let i = 0; i < col.length;) {
            const t = col[i];
            let n = 1;
            if ((t.pack || 0) > 0) while (i + n < col.length && col[i + n].pack === t.pack && n < 3) n++;
            out.push({ start: i, size: n });
            i += n;
        }
        return out;
    }

    function numBox(value, min, max, onSet, title) {
        const n = el('ui-num-input', { value: String(value), min: String(min), max: String(max), step: '1', title, class: 'num' });
        n.addEventListener('confirm', () => {
            const v = Math.max(min, Math.min(max, Math.round(Number(n.value) || 0)));
            if (v !== value) onSet(v);
        });
        return n;
    }

    // ---------- bảng Khách & món: lưới thẻ khách, mỗi món là một ô có preview cốc ----------

    /** Thẻ món: preview cốc (bấm để đổi đồ uống), nút topping bật/tắt, thanh ◀ ▶ ✕ hiện khi rê chuột. */
    function dishTile(i, g, x, k) {
        const dd = drink(x.drink);
        const n = g.cups.length;
        const names = x.pour.map(t => (top(t) || { name: '#' + t }).name).join(' + ');
        const full = !!dd && x.pour.length === dd.recipe.length;
        const cupBtn = el('button', { class: 'dt-cup', title: (dd ? `${dd.cup}: ${names}` : '?') + '\nBấm để đổi đồ uống' }, cupPreview(x.drink, x.pour, 96));
        cupBtn.addEventListener('click', e => {
            e.stopPropagation();
            pickDrink(cupBtn, x.drink, v => v < 0
                ? editGuests(`Khách ${i + 1}: bỏ món ${k + 1}`, D => D.guests[i].cups.splice(k, 1))
                : editGuests(`Khách ${i + 1} món ${k + 1}: ${drink(v).cup}`, D => { D.guests[i].cups[k] = { drink: v, pour: selectedRecipe(v) }; }), true);
        });
        const ings = el('div', { class: 'dt-ings' });
        for (const t of dd ? dd.recipe : []) {
            const on = x.pour.includes(t);
            const allowed = itemPools.selected(current(), 'toppings', cat.toppings.map(t => t.id)).includes(t);
            const nm = (top(t) || { name: '#' + t }).name;
            const b = el('button', { class: 'dt-ing' + (on ? ' on' : ''), title: nm + (on ? ': có trong ly, bấm để bỏ' : ': chưa có, bấm để thêm') }, toppingImg(t));
            b.addEventListener('click', e => {
                e.stopPropagation();
                if (!on && !allowed) return status('Topping này chưa được chọn trong Topping được dùng.', 'warn');
                if (on && x.pour.length <= 1) return status('Mỗi món cần ít nhất 1 nguyên liệu.', 'warn');
                editGuests(`Khách ${i + 1} món ${k + 1}: ${on ? 'bỏ' : 'thêm'} ${nm}`, D => {
                    const X = D.guests[i].cups[k];
                    const set = new Set(X.pour);
                    if (on) set.delete(t); else set.add(t);
                    X.pour = drink(X.drink).recipe.filter(r => set.has(r));
                });
            });
            ings.append(b);
        }
        const acts = el('div', { class: 'dt-acts' },
            el('button', { class: 'icon-btn', text: '◀', title: 'Món lên trước', disabled: k === 0, onclick: () => editGuests(`Khách ${i + 1}: món ${k + 1} lên`, D => { const c = D.guests[i].cups; c.splice(k - 1, 0, c.splice(k, 1)[0]); }) }),
            el('button', { class: 'icon-btn', text: '▶', title: 'Món xuống sau', disabled: k === n - 1, onclick: () => editGuests(`Khách ${i + 1}: món ${k + 1} xuống`, D => { const c = D.guests[i].cups; c.splice(k + 1, 0, c.splice(k, 1)[0]); }) }),
            el('button', { class: 'icon-btn del', text: '✕', title: 'Bỏ món', onclick: () => editGuests(`Khách ${i + 1}: bỏ món ${k + 1}`, D => D.guests[i].cups.splice(k, 1)) }));
        return el('div', { class: 'dtile' + (full ? '' : ' partial') },
            el('span', { class: 'dt-n', text: String(k + 1) }), acts, cupBtn,
            el('div', { class: 'dt-name' },
                el('b', { text: dd ? dd.cup.replace(/^drink_/, '#') : '?' }),
                el('span', { class: 'dt-count' + (full ? '' : ' part'), text: dd ? `${x.pour.length}/${dd.recipe.length}` : '' })),
            ings);
    }

    function guestCard(gs, i) {
        const g = gs[i];
        const spot = ['đứng phải', 'đứng trái', 'chờ 1', 'chờ 2'][i] || 'xếp hàng';
        const c = lookOf(g.look);
        const fest = !!(S.draft && S.draft.data && S.draft.data.festival);
        const couple = fest && !g.vip && !!g.couple;
        const choose = e => {
            e.stopPropagation();
            if (couple) { pickCouple(i); return; }
            pickLook(e.currentTarget, g.look, v => editGuests(`Khách ${i + 1}: ${v ? shortName(v) : 'ngẫu nhiên'}`, D => { D.guests[i].look = v; }), fest && !!g.vip);
        };
        const pc = couple ? lookOf(g.partner) : null;
        const vip = fest && !!g.vip;
        const pool = couple ? couplePoolOf() : vip ? vipPoolOf() : poolOf();
        const sub = [spot];
        if (fest && g.vip) sub.push('★ VIP');
        if (fest && !g.vip && g.couple) sub.push('♥ khách đôi');
        const noTime = fest && g.vip && g.wait < 0;
        if (noTime) sub.push('⏱ không đếm giờ');
        else if (fest && (g.wait > 0 || g.vip)) sub.push(`⏱ chờ ${g.wait > 0 ? g.wait : (S.draft.data.festival.vipTime || 0)}s`);
        if (vip && c && !isVip(c)) sub.push(`⚠ ${shortName(c.name)} không phải khách VIP: lúc chạy random VIP, chọn lại mặt VIP`);
        else if (c && pool.length && !pool.includes(c.uuid)) sub.push(couple ? '⚠ ngoài danh sách Khách đôi' : vip ? '⚠ ngoài danh sách VIP random' : '⚠ ngoài danh sách random');
        if (pc && pool.length && !pool.includes(pc.uuid)) sub.push('⚠ người đi kèm ngoài danh sách Khách đôi');
        // không cho cặp cùng giới: mặt sai giới bị bỏ lúc chạy (random lại)
        if (couple && c && c.gender !== 1) sub.push(`⚠ ${shortName(c.name)} không phải nam: chọn lại người đứng trước`);
        if (couple && pc && pc.gender !== 2) sub.push(`⚠ ${shortName(pc.name)} không phải nữ: chọn lại người đi kèm`);
        if (c && !c.angry) sub.push('tint đỏ khi giận');
        const head = el('div', { class: 'gc-head' },
            el('span', { class: 'g-idx', text: String(i + 1) }),
            // khách đôi: nam (đứng trước) ♥ nữ (đi kèm), cùng thứ tự với bảng chọn
            el('button', { class: 'g-portrait-btn', 'data-couple': couple ? String(i) : null, title: couple ? 'Chọn hai người của khách đôi' : 'Đổi nhân vật khách', onclick: choose }, portrait(c, 38)),
            couple ? el('span', { class: 'hint', text: '♥' }) : null,
            couple ? el('button', { class: 'g-portrait-btn', title: 'Chọn hai người của khách đôi', onclick: choose }, portrait(pc, 38)) : null,
            el('div', { class: 'gc-who', title: couple ? 'Chọn hai người của khách đôi' : 'Đổi nhân vật khách', onclick: choose },
                el('b', { text: couple ? `${c ? shortName(c.name) : 'ngẫu nhiên'} ♥ ${pc ? shortName(pc.name) : 'ngẫu nhiên'}` : (c ? shortName(c.name) : 'Ngẫu nhiên') }),
                el('span', { class: 'hint', text: sub.join(' · ') })),
            el('span', { class: 'spacer' }),
            fest ? el('span', { class: 'gc-acts gc-fest' },
                el('button', { class: 'icon-btn' + (g.vip ? ' on' : ''), text: '★', title: g.vip ? 'Bỏ VIP' : 'Khách VIP (hào quang, đồng hồ chờ; khách VIP dùng prefab VIP)',
                    onclick: () => editGuests(`Khách ${i + 1}: ${g.vip ? 'bỏ VIP' : 'VIP'}`, D => { const X = D.guests[i]; X.vip = !X.vip; if (X.vip) X.couple = false; }) }),
                el('button', { class: 'icon-btn' + (g.couple ? ' on' : ''), text: '♥', title: g.couple ? 'Bỏ khách đôi' : 'Khách đôi (nam đứng trước + nữ đi kèm, bong bóng hồng)',
                    onclick: () => editGuests(`Khách ${i + 1}: ${g.couple ? 'bỏ khách đôi' : 'khách đôi'}`, D => { const X = D.guests[i]; X.couple = !X.couple; if (X.couple) X.vip = false; }) }),
                // khách VIP: bấm ⏱ để tắt / bật đồng hồ chờ (tắt = không đếm giờ, không bị đuổi)
                g.vip ? el('button', { class: 'icon-btn' + (noTime ? '' : ' on'), text: '⏱',
                    title: noTime ? 'VIP không đếm giờ: bấm để bật lại đồng hồ chờ' : 'VIP có đồng hồ chờ: bấm để tắt (không đếm giờ, không bị đuổi)',
                    onclick: () => editGuests(`Khách ${i + 1}: ${noTime ? 'bật' : 'tắt'} đồng hồ VIP`, D => { D.guests[i].wait = noTime ? 0 : -1; }) })
                    : el('span', { class: 'hint', text: '⏱' }),
                noTime ? null : numBox(g.wait > 0 ? g.wait : 0, 0, 600, v => editGuests(`Khách ${i + 1}: chờ ${v}s`, D => { D.guests[i].wait = v; }),
                    'Thời gian chờ riêng của khách này (giây). 0 = VIP dùng thời gian VIP mặc định, khách thường không đếm giờ. Hết giờ: khách giận và bị đuổi, ly đã nhận trả về quầy')) : null,
            el('span', { class: 'gc-acts' },
                el('button', { class: 'icon-btn', text: '▲', title: 'Lên trước', disabled: i === 0, onclick: () => editGuests(`Khách ${i + 1}: lên`, D => D.guests.splice(i - 1, 0, D.guests.splice(i, 1)[0])) }),
                el('button', { class: 'icon-btn', text: '▼', title: 'Xuống sau', disabled: i === gs.length - 1, onclick: () => editGuests(`Khách ${i + 1}: xuống`, D => D.guests.splice(i + 1, 0, D.guests.splice(i, 1)[0])) }),
                el('button', { class: 'icon-btn', text: '⧉', title: 'Nhân bản khách (cùng món, cùng nhân vật)', onclick: () => editGuests(`Nhân bản khách ${i + 1}`, D => D.guests.splice(i + 1, 0, clone(D.guests[i]))) }),
                el('button', { class: 'icon-btn del', text: '✕', title: 'Xoá khách', onclick: () => editGuests(`Xoá khách ${i + 1}`, D => D.guests.splice(i, 1)) })));
        const dishes = el('div', { class: 'gc-dishes' });
        g.cups.forEach((x, k) => dishes.append(dishTile(i, g, x, k)));
        if (g.cups.length < 4) {
            const add = el('button', { class: 'dtile add' + (g.cups.length ? ' slim' : ''), title: 'Thêm món (tối đa 4, bong bóng order)' }, el('span', { class: 'dt-plus', text: '＋' }), g.cups.length ? null : el('span', { text: 'Thêm món' }));
            add.addEventListener('click', e => {
                e.stopPropagation();
                pickDrink(add, -1, v => editGuests(`Khách ${i + 1}: thêm ${drink(v).cup}`, D => D.guests[i].cups.push({ drink: v, pour: selectedRecipe(v) })));
            });
            dishes.append(add);
        }
        return el('div', { class: 'gcard' + (i < 2 ? ' served' : '') + (g.cups.length ? '' : ' empty-guest') }, head, dishes,
            g.cups.length ? null : el('div', { class: 'hint warn-text', text: 'chưa có món: khách trống bị bỏ khi lưu' }));
    }

    /** Dải ly theo thứ tự lên băng chuyền (ly của khách 1 trước). */
    function beltStrip(gs) {
        const strip = el('div', { class: 'belt' });
        let n = 0;
        gs.forEach((g, i) => {
            if (!g.cups.length) return;
            const grp = el('div', { class: 'belt-grp', title: 'Khách ' + (i + 1) }, el('span', { class: 'belt-g', text: 'K' + (i + 1) }));
            for (const x of g.cups) {
                n++;
                grp.append(el('div', { class: 'belt-cup', title: `Ly ${n}: ${(drink(x.drink) || { cup: '?' }).cup}` }, cupPreview(x.drink, x.pour, 44, true), el('span', { text: String(n) })));
            }
            strip.append(grp);
        });
        return strip;
    }

    function guestsCard(d) {
        const gs = ensureGuests(d);
        const list = el('div', { class: 'gcards' });
        gs.forEach((g, i) => list.append(guestCard(gs, i)));
        if (!gs.length) list.append(el('div', { class: 'hint', text: 'Chưa có khách. Bấm "＋ Khách", chọn nhân vật, thêm món và chọn nguyên liệu cho từng món.' }));
        const addGuest = el('button', { class: 'mini add', text: '＋ Khách', onclick: () => editGuests('Thêm khách', D => D.guests.push({ look: '', cups: [] })) });
        return el('div', { class: 'sub-card' },
            el('div', { class: 'sub-head' }, el('b', { text: `Khách & món (${gs.length} khách · ${d.cups.length} ly)` }),
                el('span', { class: 'hint', text: 'bấm cốc để đổi đồ uống · bấm topping để thêm / bỏ khỏi ly (mờ = chưa có)' }), el('span', { class: 'spacer' }), addGuest),
            d.cups.length ? el('div', { class: 'belt-wrap' }, el('span', { class: 'hint', text: 'Thứ tự ly lên băng chuyền' }), beltStrip(gs)) : null,
            list);
    }

    /** Số line của level: trường lanes nếu có, không thì số cột grid (tối thiểu 4). */
    function laneCountOf(d) { return d.lanes > 0 ? d.lanes : Math.max(4, (d.grid || []).length); }

    /**
     * Đổi số line: thêm line trống, hoặc bỏ các line cuối và dồn từng khối của chúng (giữ nguyên khay / số phần)
     * sang line đang ngắn nhất, nên không mất nguyên liệu nào.
     */
    function setLanes(D, n) {
        n = Math.max(1, Math.min(8, Math.round(n)));
        while (D.grid.length < n) D.grid.push([]);
        const extra = D.grid.splice(n);
        for (const col of extra) {
            for (const u of unitsOf(col)) {
                let best = 0;
                for (let l = 1; l < n; l++) if (D.grid[l].length < D.grid[best].length) best = l;
                D.grid[best].push(...col.slice(u.start, u.start + u.size));
            }
        }
        D.lanes = n;
        renumberPacks(D);
    }

    /** Lấy nguyên liệu từ các ly, chia đều lần lượt cho các line (thứ tự theo ly để món đầu ở gần đầu line). */
    function fillFromDrinks(D, onlyMissing) {
        const lanes = laneCountOf(D);
        while (D.grid.length < lanes) D.grid.push([]);
        let list = demandList(D);
        if (onlyMissing) {
            const have = supplyOf(D);
            list = list.filter(t => {
                if ((have[t] || 0) > 0) { have[t]--; return false; }
                return true;
            });
            for (const t of list) {
                let best = 0;
                for (let l = 1; l < lanes; l++) if (D.grid[l].length < D.grid[best].length) best = l;
                D.grid[best].push({ t, n: 1 });
            }
            return list.length;
        }
        D.grid = Array.from({ length: lanes }, () => []);
        list.forEach((t, k) => D.grid[k % lanes].push({ t, n: 1 }));
        return list.length;
    }

    // ---------- random lưới: khay nối + nhân số lượng (giống Data.randomGrid của game), sinh ngay trong tool ----------
    const RND_KEY = PKG + '.random';
    const RND_DEF = { pack: 30, packMin: 2, packMax: 3, mult: 40, multMin: 2, multMax: 3, look: 8 };
    function rndOpts() {
        try { return Object.assign({}, RND_DEF, JSON.parse(localStorage.getItem(RND_KEY) || '{}')); } catch (e) { return Object.assign({}, RND_DEF); }
    }
    function setRndOpt(k, v) {
        const o = rndOpts();
        o[k] = v;
        localStorage.setItem(RND_KEY, JSON.stringify(o));
        render();
    }

    /**
     * Sinh lại lưới từ nguyên liệu các món, không thừa / thiếu: trải nguyên liệu theo thứ tự ly; mỗi khối với xác suất
     * pack% gom 2–3 nguyên liệu KHÁC loại liền kề thành 1 khay, còn lại là ô đơn, với xác suất nhân% gộp thêm nguyên liệu
     * CÙNG loại trong `look` nguyên liệu kế tiếp thành ×min..×max. Khối chia vòng tròn qua các line (đầu line = cần sớm).
     */
    function randomFill(D, o) {
        const lanes = laneCountOf(D);
        const pool = demandList(D).slice();
        const between = (a, b) => { const lo = Math.min(a, b), hi = Math.max(a, b); return lo + Math.floor(Math.random() * (hi - lo + 1)); };
        const units = [];
        let packId = 1;
        while (pool.length) {
            const first = pool[0];
            if (Math.random() * 100 < o.pack) {
                const want = Math.max(2, Math.min(3, between(o.packMin, o.packMax)));
                const picked = [0];
                const seen = new Set([first]);
                for (let i = 1; i < pool.length && picked.length < want && i <= Math.max(want, o.look); i++) {
                    if (seen.has(pool[i])) continue;
                    seen.add(pool[i]);
                    picked.push(i);
                }
                if (picked.length >= 2) {
                    const tiles = picked.map(i => ({ t: pool[i], n: 1, pack: packId }));
                    for (let k = picked.length - 1; k >= 0; k--) pool.splice(picked[k], 1);
                    units.push(tiles);
                    packId++;
                    continue;
                }
            }
            let n = 1;
            pool.splice(0, 1);
            if (Math.random() * 100 < o.mult) {
                const want = Math.max(1, between(o.multMin, o.multMax));
                for (let i = 0; i < pool.length && n < want && i < o.look; i++) {
                    if (pool[i] !== first) continue;
                    pool.splice(i, 1);
                    i--;
                    n++;
                }
            }
            units.push([{ t: first, n }]);
        }
        D.grid = Array.from({ length: lanes }, () => []);
        balanceInto(D.grid, units);
        renumberPacks(D);
        return { packs: units.filter(u => u.length > 1).length, mults: units.filter(u => u.length === 1 && u[0].n > 1).length };
    }

    /**
     * Chia khối (giữ thứ tự cần dùng) cho các line sao cho tổng phần nguyên liệu mỗi line gần bằng nhau:
     * khối kế tiếp vào line đang ít phần nhất (bằng nhau thì line kế sau line vừa nhận, như chia vòng tròn).
     * Lệch tối đa = 1 khối lớn nhất (≤ 3 phần với khay, ≤ ×max với ô nhân).
     */
    function balanceInto(grid, units) {
        const lanes = grid.length;
        const tot = grid.map(col => col.reduce((a, t) => a + (t.n || 1), 0));
        let last = -1;
        for (const u of units) {
            let best = -1;
            for (let k = 1; k <= lanes; k++) {
                const l = (last + k) % lanes;
                if (best < 0 || tot[l] < tot[best]) best = l;
            }
            for (const t of u) { grid[best].push(t); tot[best] += t.n || 1; }
            last = best;
        }
        // sửa đuôi: chuyển khối cuối (1 trong 2 khối cuối) của line nhiều nhất sang cuối line ít nhất khi làm giảm độ lệch
        for (let guard = 0; guard < 50; guard++) {
            let hi = 0, lo = 0;
            tot.forEach((v, l) => { if (v > tot[hi]) hi = l; if (v < tot[lo]) lo = l; });
            const diff = tot[hi] - tot[lo];
            if (diff <= 1) break;
            const us = unitsOf(grid[hi]).slice(-2);
            let pick = null;
            for (const u of us) {
                const sz = grid[hi].slice(u.start, u.start + u.size).reduce((a, t) => a + (t.n || 1), 0);
                if (sz < diff && (!pick || Math.abs(diff - 2 * sz) < Math.abs(diff - 2 * pick.sz))) pick = { u, sz };
            }
            if (pick) {
                const moved = grid[hi].splice(pick.u.start, pick.u.size);
                grid[lo].push(...moved);
                tot[hi] -= pick.sz; tot[lo] += pick.sz;
                continue;
            }
            // không chuyển được: đổi chéo khối cuối của 2 line (khối line nhiều lớn hơn khối line ít 1..diff-1 phần)
            const size = (col, u) => col.slice(u.start, u.start + u.size).reduce((a, t) => a + (t.n || 1), 0);
            const ua = unitsOf(grid[hi]).pop(), ub = unitsOf(grid[lo]).pop();
            const d = ua && ub ? size(grid[hi], ua) - size(grid[lo], ub) : 0;
            if (d <= 0 || d >= diff) break;
            const a = grid[hi].splice(ua.start, ua.size), b = grid[lo].splice(ub.start, ub.size);
            grid[hi].push(...b); grid[lo].push(...a);
            tot[hi] -= d; tot[lo] += d;
        }
    }

    /** Cân bằng lưới có sẵn: đọc khối xen kẽ các line (khối 1 mọi line, rồi khối 2…) để giữ thứ tự chạm, chia lại. */
    function rebalance(D) {
        const per = D.grid.map(col => unitsOf(col).map(u => col.slice(u.start, u.start + u.size)));
        const units = [];
        for (let i = 0; per.some(us => i < us.length); i++) for (const us of per) if (i < us.length) units.push(us[i]);
        D.grid = D.grid.map(() => []);
        balanceInto(D.grid, units);
        renumberPacks(D);
    }

    /** Tổng phần nguyên liệu từng line, vd "36 · 35 · 36 · 35". */
    const laneTotals = d => (d.grid || []).map(col => col.reduce((a, t) => a + (t.n || 1), 0));

    function randomRow(d, need) {
        const o = rndOpts();
        const num = (k, min, max, title) => numBox(o[k], min, max, v => setRndOpt(k, v), title);
        const go = el('ui-button', { type: 'primary', text: '🎲 Random', title: 'Xoá line hiện tại, sinh lại từ nguyên liệu các món với khay nối và số lượng nhân theo thông số bên trái (bấm lại để ra kiểu khác, ↶ để quay lại)' });
        if (!need) go.setAttribute('disabled', '');
        go.addEventListener('confirm', () => {
            let r = null;
            edit('Random line (khay nối + nhân)', D => { r = randomFill(D, rndOpts()); });
            if (r) status(`Random: ${r.packs} khay nối, ${r.mults} ô nhân số lượng — tổng nguyên liệu vẫn khớp các món`);
        });
        return el('div', { class: 'inline-row rnd-row' },
            el('span', { class: 'hint', text: '🎲 Khay nối' }), num('pack', 0, 100, 'Tỉ lệ % một khối là khay nối nhiều nguyên liệu khác loại'), el('span', { class: 'hint', text: '%, gồm' }),
            num('packMin', 2, 3, 'Ít nhất bấy nhiêu nguyên liệu trong 1 khay'), el('span', { class: 'hint', text: '–' }), num('packMax', 2, 3, 'Nhiều nhất bấy nhiêu nguyên liệu trong 1 khay'),
            el('span', { class: 'hint', text: 'ô · Nhân' }), num('mult', 0, 100, 'Tỉ lệ % một ô đơn được nhân số lượng'), el('span', { class: 'hint', text: '%, ×' }),
            num('multMin', 2, 9, 'Hệ số nhân nhỏ nhất'), el('span', { class: 'hint', text: '–' }), num('multMax', 2, 9, 'Hệ số nhân lớn nhất'),
            el('span', { class: 'hint', text: '· Gom trong' }), num('look', 1, 50, 'Chỉ nối / gộp nguyên liệu trong bấy nhiêu nguyên liệu kế tiếp theo thứ tự cần dùng (nhỏ = sát thứ tự, dễ chơi hơn)'),
            el('span', { class: 'hint', text: 'nguyên liệu kế' }),
            el('span', { class: 'spacer' }), go);
    }

    function balanceRow(d) {
        const tots = laneTotals(d);
        const spread = tots.length ? Math.max(...tots) - Math.min(...tots) : 0;
        const btn = el('ui-button', { text: '⚖ Cân bằng', title: 'Chia lại các khối (giữ khay nối, số lượng và thứ tự chạm) để tổng nguyên liệu mỗi line gần bằng nhau' });
        if (spread <= 1) btn.setAttribute('disabled', '');
        btn.addEventListener('confirm', () => edit('Cân bằng nguyên liệu các line', D => rebalance(D)));
        return el('div', { class: 'inline-row' },
            el('span', { class: 'hint', text: 'Nguyên liệu mỗi line' }),
            el('b', { class: spread > 3 ? 'warn-text' : '', text: tots.join(' · ') || '—' }),
            el('span', { class: 'hint', text: spread <= 1 ? '✓ cân bằng' : `lệch ${spread}` }),
            el('span', { class: 'spacer' }), btn);
    }

    /** Gỡ 1 phần topping t khỏi lưới (ưu tiên ô đơn ×1 ở cuối lane), trừ ô `skip`. Trả về true nếu gỡ được. */
    function takeOne(D, t, skip) {
        let pick = null;
        for (let l = 0; l < D.grid.length; l++) D.grid[l].forEach((x, i) => {
            if (x.t !== t || x === skip) return;
            const score = ((x.n || 1) === 1 ? 2 : 1) + (x.pack ? 0 : 1) + i / 1000;
            if (!pick || score > pick.score) pick = { l, i, score };
        });
        if (!pick) return false;
        const x = D.grid[pick.l][pick.i];
        if ((x.n || 1) > 1) x.n = (x.n || 1) - 1; else D.grid[pick.l].splice(pick.i, 1);
        return true;
    }

    function poolCard(d) {
        const demand = countBy(demandList(d)), supply = supplyOf(d);
        const ids = Array.from(new Set(Object.keys(demand).concat(Object.keys(supply)).map(Number)));
        const need = demandList(d).length;
        const have = Object.values(supply).reduce((a, b) => a + b, 0);
        const nLanes = laneCountOf(d);
        const take = el('ui-button', { type: 'primary', text: '⇩ Lấy từ các món', title: `Xoá line hiện tại, lấy toàn bộ nguyên liệu của các món và chia đều lần lượt cho ${nLanes} line` });
        if (!need) take.setAttribute('disabled', '');
        take.addEventListener('confirm', async () => {
            const has = (d.grid || []).some(c => c.length);
            if (has && !(await confirmBox('Lấy lại nguyên liệu sẽ thay toàn bộ line hiện tại (khay / số lượng đã chỉnh sẽ mất). Tiếp tục?', 'Lấy lại'))) return;
            edit(`Lấy ${need} phần nguyên liệu, chia đều ${nLanes} line`, D => fillFromDrinks(D, false));
        });
        const missing = ids.some(id => (supply[id] || 0) < (demand[id] || 0));
        const addMissing = el('ui-button', { text: '＋ Thêm phần thiếu', title: 'Chỉ thêm các phần line đang thiếu so với các món, vào line ngắn nhất (giữ nguyên sắp xếp)' });
        if (!missing) addMissing.setAttribute('disabled', '');
        addMissing.addEventListener('confirm', () => edit('Thêm phần nguyên liệu còn thiếu', D => fillFromDrinks(D, true)));
        const clear = el('ui-button', { text: 'Xoá hết', title: 'Xoá mọi ô trên các line' });
        if (!have) clear.setAttribute('disabled', '');
        clear.addEventListener('confirm', async () => {
            if (!(await confirmBox('Xoá toàn bộ nguyên liệu trên các line?', 'Xoá'))) return;
            edit('Xoá hết nguyên liệu trên line', D => { D.grid = Array.from({ length: laneCountOf(D) }, () => []); });
        });
        const lessLane = el('button', { class: 'icon-btn', text: '－', title: 'Bớt 1 line (khối của line cuối dồn sang line ngắn nhất, không mất nguyên liệu)', disabled: nLanes <= 1,
            onclick: () => edit(`Số line: ${nLanes - 1}`, D => setLanes(D, nLanes - 1)) });
        const moreLane = el('button', { class: 'icon-btn', text: '＋', title: 'Thêm 1 line trống (scene phải có đủ lane dựng sẵn trong ToppingLanes, MixBelt có 6)', disabled: nLanes >= 8,
            onclick: () => edit(`Số line: ${nLanes + 1}`, D => setLanes(D, nLanes + 1)) });
        const bar = el('div', { class: 'inline-row' }, el('span', { class: 'hint', text: 'Line' }), lessLane, el('b', { text: String(nLanes) }), moreLane,
            el('span', { class: 'hint', text: 'áp dụng: Lane Count của ToppingLanes theo số này' }),
            el('span', { class: 'spacer' }), clear, addMissing, take);
        const rndBar = randomRow(d, need);
        const balBar = balanceRow(d);
        const legend = el('div', { class: 'legend' },
            el('span', { text: '⠿ kéo khối để đổi thứ tự / chuyển line' }),
            el('span', { text: '🔗 nối ô với ô trên thành 1 khay (≤ 3 ô)' }),
            el('span', { text: '－ ×n ＋ số phần trong ô' }),
            el('span', { text: 'khối trên cùng = khối chạm được trước' }));
        const ok = need === have && !missing;
        const sum = el('div', { class: 'pool-sum ' + (ok ? 'ok' : have < need || missing ? 'bad' : 'warn') },
            el('span', { text: `Các món cần ${need} phần nguyên liệu; các line đang có ${have}.` }),
            el('b', { text: ok ? '  ✓ khớp' : missing ? '  thiếu — không thắng được' : '  dư' }));
        const bal = el('div', { class: 'ing-sum' });
        for (const id of ids) {
            const n = demand[id] || 0, s2 = supply[id] || 0;
            const nm = (top(id) || { name: '#' + id }).name;
            bal.append(el('span', { class: 'ing-need' + (s2 < n ? ' lack' : s2 > n ? ' extra' : ' ok'), title: `${nm}: món cần ${n}, line có ${s2}` },
                toppingImg(id, 'small'), el('span', { text: `${nm} ${s2}/${n}` })));
        }
        if (!ids.length) bal.append(el('span', { class: 'hint', text: 'Chưa có nguyên liệu: thêm khách + món ở bảng trên.' }));
        return el('div', { class: 'sub-card' },
            el('div', { class: 'sub-head' }, el('b', { text: 'Nguyên liệu → ToppingLanes' }), el('span', { class: 'hint', text: 'mỗi cột = 1 line, từ trên xuống = thứ tự ra' })),
            el('div', { class: 'pool' }, bar, rndBar, balBar, legend, sum, laneTable(d),
                el('div', { class: 'bal-head' }, el('b', { text: 'Cân bằng' }), el('span', { class: 'hint', text: 'line có / món cần' })), bal));
    }

    // ---------- bảng line (kéo thả) ----------

    let drag = null; // { l, start, size }

    function moveUnit(D, from, toLane, toIndex) {
        const src = D.grid[from.l];
        const block = src.splice(from.start, from.size);
        while (D.grid.length <= toLane) D.grid.push([]);
        let at = toIndex;
        if (toLane === from.l && toIndex > from.start) at -= from.size;
        // khối chuyển đi vẫn là 1 khối riêng: pack mới (không dính ô hai bên) rồi đánh số lại
        const p = nextPack(D);
        if (block.length > 1) for (const t of block) t.pack = p; else delete block[0].pack;
        D.grid[toLane].splice(Math.max(0, Math.min(at, D.grid[toLane].length)), 0, ...block);
        renumberPacks(D);
    }

    function dropZone(l, index, extraCls, text) {
        const z = el('div', { class: 'drop-zone ' + (extraCls || '') }, text ? el('span', { text }) : null);
        z.addEventListener('dragover', e => { if (!drag) return; e.preventDefault(); z.classList.add('over'); });
        z.addEventListener('dragleave', () => z.classList.remove('over'));
        z.addEventListener('drop', e => {
            e.preventDefault();
            z.classList.remove('over');
            const from = drag;
            drag = null;
            if (!from) return;
            if (from.l === l && (index === from.start || index === from.start + from.size)) return;
            edit(`Chuyển khối line ${from.l + 1} → line ${l + 1}`, D => moveUnit(D, from, l, index));
        });
        return z;
    }

    function laneTable(d) {
        const cols = laneCountOf(d);
        const used = new Set(demandList(d));
        const wrap = el('div', { class: 'ltable' });
        for (let l = 0; l < cols; l++) {
            const col = d.grid[l] || [];
            const us = unitsOf(col);
            const parts = col.reduce((s, t) => s + (t.n || 1), 0);
            const box = el('div', { class: 'lcol' },
                el('div', { class: 'lcol-head' }, el('b', { text: `Line ${l + 1}` }), el('span', { class: 'hint', text: `${us.length} khối · ${parts} phần` })));
            us.forEach((u, ui) => {
                box.append(dropZone(l, u.start));
                const pk = col[u.start].pack || 0;
                const blk = el('div', { class: 'lblock' + (u.size > 1 ? ' pack' : '') + (ui === 0 ? ' front' : ''), draggable: 'true', title: ui === 0 ? 'Khối trước (chạm được) — kéo để đổi chỗ' : 'Kéo để đổi chỗ' });
                if (u.size > 1) blk.style.borderLeftColor = PACK_COLORS[(pk - 1) % PACK_COLORS.length];
                blk.addEventListener('dragstart', e => {
                    drag = { l, start: u.start, size: u.size };
                    e.dataTransfer.effectAllowed = 'move';
                    try { e.dataTransfer.setData('text/plain', 'unit'); } catch (err) { /* không cần dữ liệu */ }
                    blk.classList.add('dragging');
                });
                blk.addEventListener('dragend', () => { drag = null; blk.classList.remove('dragging'); });
                for (let k = 0; k < u.size; k++) {
                    const i = u.start + k;
                    const t = col[i];
                    const n = t.n || 1;
                    const nm = (top(t.t) || { name: '#' + t.t }).name;
                    const linked = k > 0;
                    const canLink = k === 0 && ui > 0 && us[ui - 1].size + u.size <= 3;
                    const ib = el('button', { class: 'ico-btn', title: 'Đổi nguyên liệu' }, toppingImg(t.t));
                    ib.addEventListener('click', e => {
                        e.stopPropagation();
                        pickTopping(ib, t.t, v => edit(`Line ${l + 1} ô ${i + 1}: ${top(v).name}`, D => (D.grid[l][i].t = v)));
                    });
                    const link = el('button', {
                        class: 'link-btn' + (linked ? ' on' : ''), text: '🔗', disabled: !(linked || canLink),
                        title: linked ? 'Đang cùng khay với ô trên — bấm để tách' : canLink ? 'Nối với ô trên thành 1 khay' : 'Không nối được (ô đầu line hoặc khay trên đã đủ 3 ô)',
                        onclick: () => linked
                            ? edit(`Line ${l + 1}: tách ô ${i + 1} khỏi khay`, D => regroup(D, l, gs => { const g = gs[ui]; gs.splice(ui, 1, g.slice(0, k), g.slice(k)); }))
                            : edit(`Line ${l + 1}: nối ô ${i + 1} với ô trên`, D => regroup(D, l, gs => { gs.splice(ui - 1, 2, gs[ui - 1].concat(gs[ui])); })),
                    });
                    blk.append(el('div', { class: 'lrow' },
                        el('span', { class: 'grip', text: '⠿' }),
                        el('span', { class: 'lrow-i', text: String(i + 1) }),
                        ib,
                        el('span', { class: 'lrow-name', text: nm, title: nm }),
                        el('span', { class: 'qty' },
                            el('button', { class: 'icon-btn', text: '－', title: 'Giảm 1 phần (tách thành ô đơn ngay sau khối)', disabled: n <= 1, onclick: () => edit(`Line ${l + 1}: tách 1 phần ${nm}`, D => { const X = D.grid[l][i]; X.n = n - 1; D.grid[l].splice(u.start + u.size, 0, { t: X.t, n: 1 }); renumberPacks(D); }) }),
                            el('b', { text: '×' + n }),
                            el('button', { class: 'icon-btn', text: '＋', title: 'Tăng 1 phần (lấy bớt 1 phần cùng loại ở ô khác nếu có)', onclick: () => edit(`Line ${l + 1}: ${nm} ×${n + 1}`, D => { const X = D.grid[l][i]; takeOne(D, X.t, X); X.n = (X.n || 1) + 1; renumberPacks(D); }) })),
                        link,
                        el('button', { class: 'icon-btn del', text: '✕', title: 'Xoá ô', onclick: () => edit(`Line ${l + 1}: xoá ô ${i + 1}`, D => { D.grid[l].splice(i, 1); renumberPacks(D); }) })));
                }
                box.append(blk);
            });
            box.append(dropZone(l, col.length, 'tail', 'thả vào đây để thêm cuối'));
            const add = el('button', { class: 'mini add', text: '＋ thêm nguyên liệu ▾' });
            add.addEventListener('click', e => {
                e.stopPropagation();
                const allowed = new Set(itemPools.selected(d, 'toppings', cat.toppings.map(t => t.id)));
                const list = cat.toppings.filter(t => allowed.has(t.id)).sort((a, b) => (used.has(b.id) ? 1 : 0) - (used.has(a.id) ? 1 : 0));
                openPicker(add, 'Thêm nguyên liệu (món đang dùng xếp trước)', list.map(t => ({ node: img(t.file), label: t.name, title: `${t.name} (#${t.id})${used.has(t.id) ? ' · món đang dùng' : ''}`, value: t.id, on: used.has(t.id) })),
                    v => edit(`Line ${l + 1}: thêm ${top(v).name}`, D => { while (D.grid.length <= l) D.grid.push([]); D.grid[l].push({ t: v, n: 1 }); }), null, { w: 380, cols: 6, cls: 'big' });
            });
            box.append(add);
            wrap.append(box);
        }
        return wrap;
    }

    function checkCard(d) {
        const list = problems(d);
        const body = list.length
            ? el('div', { class: 'problems' }, ...list.map(p => el('div', { class: 'problem' + (p.err ? ' err' : ''), text: p.text })))
            : el('div', { class: 'empty ok small' }, el('span', { text: '✓ Topping đủ cho mọi ly, ly khớp đơn khách.' }));
        return card('Kiểm tra', '', body);
    }

    function card(title, hint, body) {
        return el('div', { class: 'sub-card' }, el('div', { class: 'sub-head' }, el('b', { text: title }), hint ? el('span', { class: 'hint', text: hint }) : null), body);
    }

    function current() {
        return S.draft.data;
    }

    function headSection() {
        return el('div', { class: 'section-head' },
            el('h3', { text: 'Level' }),
            el('span', { class: 'hint', text: 'bake cùng map khi bấm "▶ Áp dụng vào scene"' }));
    }

    function itemPoolCard(d) {
        const sections = [['toppings', 'Topping được dùng', cat.toppings], ['cups', 'Cup được random', cat.drinks]].map(([key, title, list]) => {
            const ids = list.map(x => x.id);
            const chosen = itemPools.selected(d, key, ids);
            const change = values => edit(`Chọn ${title.toLowerCase()}`, D => {
                D.itemPools = D.itemPools || {};
                D.itemPools[key] = values;
            });
            return el('div', { class: 'sub-card' }, el('div', { class: 'sub-head' },
                el('b', { text: `${title} (${chosen.length}/${ids.length})` }),
                el('button', { class: 'mini', text: 'Tất cả', onclick: () => change(ids) }),
                el('button', { class: 'mini', text: 'Bỏ chọn', onclick: () => change([]) })),
                el('div', { class: 'pick-grid', style: 'grid-template-columns:repeat(6,1fr)' }, ...list.map(x => el('button', {
                    class: 'pick-item' + (chosen.includes(x.id) ? ' on' : ''),
                    title: key === 'cups' ? `${x.cup} (#${x.id})` : x.name,
                    onclick: () => change(chosen.includes(x.id) ? chosen.filter(id => id !== x.id) : chosen.concat(x.id)),
                }, img(key === 'cups' ? x.fullFile : x.file), el('span', { text: key === 'cups' ? x.cup : x.name })))));
        });
        const random = el('button', { class: 'mini', text: '🎲 Random Cups — giữ số ly', onclick: () => {
            if (!itemPools.candidates(cat, d).length) return status('Chọn cup và ít nhất một topping thuộc công thức cup đó.', 'error');
            editGuests('Random Cups (giữ số khách và số ly)', D => itemPools.randomizeGuests(cat, D));
        } });
        const compact = el('button', { class: 'chip' + (d.itemPools?.compact ? ' on' : ''),
            text: d.itemPools?.compact ? 'Config gọn: bật' : 'Config gọn: tắt',
            onclick: () => edit('Đổi chế độ Config gọn', D => { D.itemPools = D.itemPools || {}; D.itemPools.compact = !D.itemPools.compact; }) });
        return card('Topping & Cups', 'Lưu theo level', el('div', {}, ...sections,
            el('div', { class: 'inline-row' }, random, compact),
            el('div', { class: 'hint', text: 'Random chỉ đổi loại cup, giữ số món từng khách. Chỉnh nguyên liệu rồi Random line cho khớp. Config gọn bỏ reference chưa chọn khi Áp dụng; giữ thêm đồ tutorial cần. Asset dùng chung atlas/prefab khác vẫn có thể nằm trong build.' })));
    }

    function editSection() {
        const D = S.draft;
        const d = D.data;
        const name = el('ui-input', { value: D.url ? D.name : D.name || '', placeholder: 'tên file, vd level_custom_01', disabled: !!D.url });
        const save = el('ui-button', { type: 'primary', text: 'Lưu thành level mới', title: 'Tạo file JSON mới trong thư mục Levels' });
        save.addEventListener('confirm', () => saveAsNew(name.value));
        const fresh = el('ui-button', { text: 'Bản nháp trống' });
        fresh.addEventListener('confirm', async () => {
            if (S.undo.length && !D.url && !(await confirmBox('Bỏ bản nháp đang sửa (chưa lưu file)?', 'Bỏ'))) return;
            startDraft(emptyLevel(), '');
        });
        const copy = el('ui-button', { text: 'Lưu thành bản khác', title: 'Tách bản nháp khỏi file đang sửa để lưu với tên mới', disabled: !D.url });
        copy.addEventListener('confirm', () => startDraft(d, D.name + '_copy'));
        const undo = el('ui-button', { text: '↶', title: S.undo.length ? 'Hoàn tác: ' + S.undo[S.undo.length - 1].label : 'Không có gì' });
        const redo = el('ui-button', { text: '↷', title: S.redo.length ? 'Làm lại: ' + S.redo[S.redo.length - 1].label : 'Không có gì' });
        if (!S.undo.length) undo.setAttribute('disabled', '');
        if (!S.redo.length) redo.setAttribute('disabled', '');
        undo.addEventListener('confirm', () => undoRedo(true));
        redo.addEventListener('confirm', () => undoRedo(false));
        const fileRow = el('div', { class: 'inline-row' },
            el('span', { class: 'tool-group' }, undo, redo),
            D.url ? el('span', { class: 'lv-saved saved-hint', text: 'đã tự lưu', title: 'Mỗi thay đổi ghi ngay vào ' + D.url }) : el('span', { class: 'draft-hint', text: 'bản nháp (chưa có file)' }),
            el('span', { class: 'hint', text: D.url ? D.url.replace('db://', '') : '' }),
            el('span', { class: 'spacer' }), fresh, copy);
        const src = el('ui-asset', { droppable: 'cc.JsonAsset', value: '', title: 'Kéo file level_xxx.json (9.Levels/NewDrink/Levels) vào đây để lấy khách + món + lane làm bản nháp' });
        let fired = false;
        const fire = () => {
            const v = src.value || '';
            if (!v || fired) return;
            fired = true;
            importJson(v);
        };
        src.addEventListener('confirm', fire);
        src.addEventListener('change', fire);
        const srcRow = el('div', { class: 'inline-row' },
            el('span', { class: 'hint', text: 'Nạp từ level JSON' }), src,
            el('span', { class: 'hint', text: 'lấy khách, món, nguyên liệu của file có sẵn rồi sửa ở 2 bảng dưới (file gốc giữ nguyên)' }));
        const metaRow = el('div', { class: 'inline-row' },
            el('span', { class: 'hint', text: 'Tên' }), name, D.url ? null : save,
            el('span', { class: 'spacer' }),
            el('span', { class: 'hint', text: 'Level' }), numBox(d.level || 1, 1, 9999, v => edit(`Số level: ${v}`, X => (X.level = v)), 'Số level'));
        return [
            el('div', { class: 'sub-card' }, el('div', { class: 'sub-head' }, el('b', { text: 'Bản nháp' }), el('span', { class: 'scope map', text: D.url ? 'FILE · ' + D.name : 'NHÁP' })), srcRow, fileRow, metaRow),
            festivalCard(d), itemPoolCard(d), guestsCard(d), poolCard(d), checkCard(d),
        ];
    }

    function render() {
        if (!host) return;
        closePicker();
        const scroll = host.scrollTop;
        host.innerHTML = '';
        if (!cat) {
            host.append(el('div', { class: 'empty' }, el('span', { text: 'Đang nạp catalog topping / đồ uống…' })));
            return;
        }
        const body = el('div', { class: 'level-body' }, ...editSection());
        host.append(el('div', { class: 'section' }, headSection(), body));
        host.scrollTop = scroll;
    }

    // ---------- bake ----------

    /** Bake level, gọi từ nút "Áp dụng vào scene" sau khi map đã đặt xong. Bản nháp chưa có khách thì bỏ qua. */
    async function applyToScene() {
        const d = current();
        if (!d || !(d.customers || []).length) return { ok: true, skipped: true };
        try { itemPools.validate(cat, d); } catch (e) { return { ok: false, error: e.message }; }
        if (S.busy) return { ok: false, error: 'tab Level đang bận' };
        S.busy = true;
        render();
        try {
            const r = await req('level-bake', d, { levelUuid: S.draft.uuid, levelName: S.draft.name });
            return Object.assign({ name: S.draft.name || 'bản nháp' }, r);
        } finally {
            S.busy = false;
            render();
        }
    }

    // ---------- vòng đời ----------

    async function init() {
        const r = await req('level-catalog');
        if (!r.ok) {
            status('Không nạp được catalog level: ' + r.error, 'error');
            return;
        }
        cat = r.catalog;
        if (api.onCatalog) api.onCatalog();
        const saved = recall();
        if (saved) {
            if (saved.draft && saved.draft.data) S.draft = Object.assign({ url: null, uuid: null, name: '' }, saved.draft);
        }
        render();
    }

    root.addEventListener('click', () => closePicker());
    root.addEventListener('keydown', e => {
        if (e.key === 'Escape') closePicker();
    });

    return {
        init,
        applyToScene,
        portrait,
        customers: looks,
        mount(container) {
            host = container;
            render();
        },
        unmount() {
            closePicker();
            host = null;
        },
        problemCount() {
            return problems(current()).filter(p => p.err).length;
        },
    };
};
