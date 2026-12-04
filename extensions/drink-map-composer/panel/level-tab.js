'use strict';

/**
 * Tab "Level" của Drink Map Composer.
 *  - Bản nháp: bắt đầu trống hoặc kéo một level_xxx.json vào ô "Nạp từ level JSON" để lấy khách + món + lane;
 *    sửa ở bảng Khách & món và bảng Nguyên liệu, lưu thành file level mới; sau khi lưu, mỗi thay đổi tự ghi
 *    vào file đó (chưa lưu thì bản nháp giữ trong panel). File gốc không bị sửa.
 *  - Áp dụng: bake level vào các node có sẵn của scene (lane, trạm, băng chuyền, khách, đơn, NDGame.levelData).
 *    Bake thật chạy từ nút "Áp dụng vào scene" của panel (map -> level -> lưu scene).
 *    "Thử" = dry run: liệt kê thao tác sẽ làm, không đụng scene.
 */

const PKG = 'drink-map-composer';
const STORE_KEY = PKG + '.level';
const HARD = ['normal', 'hard', 'veryhard'];
const PACK_COLORS = ['#4aa3ff', '#ff9f43', '#7ed49b', '#d58cff', '#ff6b81', '#f0c674', '#4dd0e1'];

module.exports = function createLevelTab(api) {
    const { el, req, status, confirmBox, root } = api;
    /** uuid[] khách random của map (null / rỗng = chưa chọn: cho chọn mọi khách) */
    const poolOf = () => (api.pool && api.pool()) || [];
    let cat = null; // { toppings, drinks, levelsDir }
    const S = {
        draft: { data: emptyLevel(), url: null, uuid: null, name: '' },
        undo: [], redo: [],
        plan: null,
        busy: false,
    };
    let host = null;
    let picker = null;

    function emptyLevel() {
        return { level: 1, hard: 'normal', customers: [], cups: [], grid: [[], [], [], []] };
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

    /** pour hợp lệ = hoán vị hoặc tập con công thức (không rỗng, không lặp) — khớp NDData.isRecipePour. */
    function validPour(pour, base) {
        return !!pour && pour.length > 0 && pour.length <= base.length && new Set(pour).size === pour.length && pour.every(v => base.includes(v));
    }

    function recipeOf(c) {
        const d = drink(c.drink);
        if (!d) return [];
        return validPour(c.pour, d.recipe) ? c.pour : d.recipe;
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

    function pickLook(anchor, cur, onPick) {
        // chỉ cho chọn khách nằm trong danh sách khách random của map (tab Khách & đơn)
        const pool = poolOf();
        const list = pool.length ? looks().filter(c => pool.includes(c.uuid)) : looks();
        openPicker(anchor, pool.length ? 'Chọn khách (trong danh sách random)' : 'Chọn khách', list.map(c => ({ node: portrait(c, 46), label: shortName(c.name), title: c.name + (c.angry ? '' : ' (không có mặt giận riêng → tint đỏ khi giận)'), value: c.name, on: c.name === cur })),
            onPick, [{ text: '🎲 Ngẫu nhiên', value: '' }], { w: 340 });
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
        const r = anchor.getBoundingClientRect(), rr = root.getBoundingClientRect();
        let x = r.left - rr.left, y = r.bottom - rr.top + 4;
        if (x + w > rr.width - 8) x = Math.max(8, rr.width - w - 8);
        picker.style.left = x + 'px';
        picker.style.top = y + 'px';
        const ph = picker.getBoundingClientRect().height;
        if (y + ph > rr.height - 8) picker.style.top = Math.max(8, r.top - rr.top - ph - 4) + 'px';
    }

    function pickTopping(anchor, cur, onPick) {
        openPicker(anchor, 'Chọn topping', cat.toppings.map(t => ({ node: img(t.file), label: t.name, title: `${t.name} (#${t.id})`, value: t.id, on: t.id === cur })), onPick, null, { w: 380, cols: 6, cls: 'big' });
    }

    /** Chọn đồ uống: ảnh ly thành phẩm + hàng topping của công thức. */
    function pickDrink(anchor, cur, onPick, allowRemove) {
        openPicker(anchor, 'Chọn đồ uống', cat.drinks.map(d => ({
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
        S.plan = null;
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
        S.plan = null;
        autosave();
        render();
        status(`${isUndo ? 'Hoàn tác' : 'Làm lại'}: ${step.label}`);
    }

    function startDraft(data, name) {
        S.draft = { data: clone(data), url: null, uuid: null, name: name || '' };
        S.undo.length = 0;
        S.redo.length = 0;
        S.plan = null;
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
                : editGuests(`Khách ${i + 1} món ${k + 1}: ${drink(v).cup}`, D => { D.guests[i].cups[k] = { drink: v, pour: drink(v).recipe.slice() }; }), true);
        });
        const ings = el('div', { class: 'dt-ings' });
        for (const t of dd ? dd.recipe : []) {
            const on = x.pour.includes(t);
            const nm = (top(t) || { name: '#' + t }).name;
            const b = el('button', { class: 'dt-ing' + (on ? ' on' : ''), title: nm + (on ? ': có trong ly, bấm để bỏ' : ': chưa có, bấm để thêm') }, toppingImg(t));
            b.addEventListener('click', e => {
                e.stopPropagation();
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
        const choose = e => {
            e.stopPropagation();
            pickLook(e.currentTarget, g.look, v => editGuests(`Khách ${i + 1}: ${v ? shortName(v) : 'ngẫu nhiên'}`, D => { D.guests[i].look = v; }));
        };
        const pool = poolOf();
        const sub = [spot];
        if (c && pool.length && !pool.includes(c.uuid)) sub.push('⚠ ngoài danh sách random');
        if (c && !c.angry) sub.push('tint đỏ khi giận');
        const head = el('div', { class: 'gc-head' },
            el('span', { class: 'g-idx', text: String(i + 1) }),
            el('button', { class: 'g-portrait-btn', title: 'Đổi nhân vật khách', onclick: choose }, portrait(c, 38)),
            el('div', { class: 'gc-who', title: 'Đổi nhân vật khách', onclick: choose },
                el('b', { text: c ? shortName(c.name) : 'Ngẫu nhiên' }),
                el('span', { class: 'hint', text: sub.join(' · ') })),
            el('span', { class: 'spacer' }),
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
                pickDrink(add, -1, v => editGuests(`Khách ${i + 1}: thêm ${drink(v).cup}`, D => D.guests[i].cups.push({ drink: v, pour: drink(v).recipe.slice() })));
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

    /** Lấy nguyên liệu từ các ly, chia đều lần lượt cho 4 lane (thứ tự theo ly để món đầu ở gần đầu lane). */
    function fillFromDrinks(D, onlyMissing) {
        const lanes = 4;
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
        const take = el('ui-button', { type: 'primary', text: '⇩ Lấy từ các món', title: 'Xoá line hiện tại, lấy toàn bộ nguyên liệu của các món và chia đều lần lượt cho 4 line' });
        if (!need) take.setAttribute('disabled', '');
        take.addEventListener('confirm', async () => {
            const has = (d.grid || []).some(c => c.length);
            if (has && !(await confirmBox('Lấy lại nguyên liệu sẽ thay toàn bộ line hiện tại (khay / số lượng đã chỉnh sẽ mất). Tiếp tục?', 'Lấy lại'))) return;
            edit(`Lấy ${need} phần nguyên liệu, chia đều 4 line`, D => fillFromDrinks(D, false));
        });
        const missing = ids.some(id => (supply[id] || 0) < (demand[id] || 0));
        const addMissing = el('ui-button', { text: '＋ Thêm phần thiếu', title: 'Chỉ thêm các phần line đang thiếu so với các món, vào line ngắn nhất (giữ nguyên sắp xếp)' });
        if (!missing) addMissing.setAttribute('disabled', '');
        addMissing.addEventListener('confirm', () => edit('Thêm phần nguyên liệu còn thiếu', D => fillFromDrinks(D, true)));
        const clear = el('ui-button', { text: 'Xoá hết', title: 'Xoá mọi ô trên các line' });
        if (!have) clear.setAttribute('disabled', '');
        clear.addEventListener('confirm', async () => {
            if (!(await confirmBox('Xoá toàn bộ nguyên liệu trên các line?', 'Xoá'))) return;
            edit('Xoá hết nguyên liệu trên line', D => { D.grid = [[], [], [], []]; });
        });
        const bar = el('div', { class: 'inline-row' }, el('span', { class: 'hint', text: 'Line' }), el('b', { text: String(Math.max(4, d.grid.length)) }),
            el('span', { class: 'spacer' }), clear, addMissing, take);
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
            el('div', { class: 'pool' }, bar, legend, sum, laneTable(d),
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
        const cols = Math.max(4, d.grid.length);
        const used = new Set(demandList(d));
        const wrap = el('div', { class: 'ltable' });
        for (let l = 0; l < cols; l++) {
            const col = d.grid[l] || [];
            const us = unitsOf(col);
            const parts = col.reduce((s, t) => s + (t.n || 1), 0);
            const box = el('div', { class: 'lcol' + (l >= 4 ? ' extra' : '') },
                el('div', { class: 'lcol-head' }, el('b', { text: l < 4 ? `Line ${l + 1}` : `Cột ${l + 1}` }), el('span', { class: 'hint', text: `${us.length} khối · ${parts} phần` })));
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
                const list = cat.toppings.slice().sort((a, b) => (used.has(b.id) ? 1 : 0) - (used.has(a.id) ? 1 : 0));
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

    function planCard() {
        const p = S.plan;
        if (!p) return null;
        const c = p.counts || {};
        const sum = `tạo ${c['tạo'] || 0} · xoá ${c['xoá'] || 0} · đặt ${c['đặt'] || 0} thuộc tính · giữ nguyên ${c['giữ'] || 0}`;
        const list = el('div', { class: 'plan' });
        for (const n of p.notes || []) list.append(el('div', { class: 'plan-note', text: n }));
        const rows = p.rows || [];
        rows.slice(0, 400).forEach(r => list.append(el('div', { class: 'plan-row a-' + (r.act === 'xoá' ? 'del' : r.act === 'tạo' ? 'add' : 'set') }, el('span', { class: 'act', text: r.act }), el('span', { text: r.what }))));
        if (rows.length > 400) list.append(el('div', { class: 'hint', text: `… và ${rows.length - 400} thao tác nữa` }));
        return card('Thử áp dụng (dry run)', sum, list);
    }

    function card(title, hint, body) {
        return el('div', { class: 'sub-card' }, el('div', { class: 'sub-head' }, el('b', { text: title }), hint ? el('span', { class: 'hint', text: hint }) : null), body);
    }

    function segmented(items, cur, onPick) {
        const g = el('span', { class: 'seg' });
        for (const [v, label, tip] of items) g.append(el('button', { class: 'seg-btn' + (v === cur ? ' on' : ''), text: label, title: tip || '', onclick: () => v !== cur && onPick(v) }));
        return g;
    }

    function current() {
        return S.draft.data;
    }

    function headSection() {
        const d = current();
        const dry = el('ui-button', { text: 'Thử (dry run)', title: 'Liệt kê thao tác bake level sẽ làm trên scene, không đổi gì. Áp dụng thật bằng nút "▶ Áp dụng vào scene" ở trên cùng.' });
        if (!d || S.busy) dry.setAttribute('disabled', '');
        dry.addEventListener('confirm', () => bake());
        return el('div', { class: 'section-head' },
            el('h3', { text: 'Level' }),
            el('span', { class: 'hint', text: 'bake cùng map khi bấm "▶ Áp dụng vào scene"' }),
            el('span', { class: 'spacer' }), dry);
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
            el('span', { class: 'hint', text: 'Level' }), numBox(d.level || 1, 1, 9999, v => edit(`Số level: ${v}`, X => (X.level = v)), 'Số level'),
            segmented(HARD.map(h => [h, h]), d.hard || 'normal', v => edit(`Độ khó: ${v}`, X => (X.hard = v))));
        return [
            el('div', { class: 'sub-card' }, el('div', { class: 'sub-head' }, el('b', { text: 'Bản nháp' }), el('span', { class: 'scope map', text: D.url ? 'FILE · ' + D.name : 'NHÁP' })), srcRow, fileRow, metaRow),
            guestsCard(d), poolCard(d), checkCard(d),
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
        const pc = planCard();
        if (pc) body.prepend(pc);
        host.append(el('div', { class: 'section' }, headSection(), body));
        host.scrollTop = scroll;
    }

    // ---------- bake ----------

    /** Dry run: chỉ lập kế hoạch, không đụng scene. */
    async function bake() {
        const d = current();
        if (!d || S.busy) return;
        S.busy = true;
        render();
        try {
            status('Đang lập kế hoạch…');
            const plan = await req('level-bake', d, { dryRun: true, levelUuid: S.draft.uuid, levelName: S.draft.name });
            if (!plan.ok) return status('Lỗi: ' + plan.error, 'error');
            S.plan = plan;
            const c = plan.counts || {};
            status(`Dry run: tạo ${c['tạo'] || 0}, xoá ${c['xoá'] || 0}, đặt ${c['đặt'] || 0} thuộc tính (giữ nguyên ${c['giữ'] || 0}). Scene chưa đổi.`, 'ok');
        } finally {
            S.busy = false;
            render();
        }
    }

    /** Bake thật, gọi từ nút "Áp dụng vào scene" sau khi map đã đặt xong. Bản nháp chưa có khách thì bỏ qua. */
    async function applyToScene() {
        const d = current();
        if (!d || !(d.customers || []).length) return { ok: true, skipped: true };
        if (S.busy) return { ok: false, error: 'tab Level đang bận' };
        S.busy = true;
        render();
        try {
            const r = await req('level-bake', d, { levelUuid: S.draft.uuid, levelName: S.draft.name });
            if (r.ok) S.plan = null;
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
