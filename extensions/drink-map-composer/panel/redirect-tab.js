'use strict';

/** Cấu hình StoreRedirect của scene, độc lập với file map / bản nháp level. */
module.exports = function createRedirectTab({ el, req, status }) {
    let host = null, context = null, selected = '', draft = null, busy = false, generation = 0;
    const result = r => { if (!r || !r.ok) throw new Error(r?.error || 'Không nhận được phản hồi.'); return r.context; };
    const target = () => context?.redirects.find(c => c.uuid === selected);

    async function load() {
        const token = ++generation;
        busy = true; render();
        try {
            const next = result(await req('redirect-read'));
            if (token !== generation || !host) return;
            context = next;
            if (!next.redirects.some(c => c.uuid === selected)) selected = next.redirects[0]?.uuid || '';
            draft = target() ? { ...target().values } : null;
            status('Đã đọc RedictToStore từ scene ' + next.sceneName + '.');
        } catch (e) { if (token === generation && host) status(e.message, 'error'); }
        finally { if (token === generation) { busy = false; render(); } }
    }

    async function save() {
        if (!draft || busy) return;
        const token = ++generation;
        busy = true; render();
        try {
            const next = result(await req('redirect-save', context.scene, selected, { ...draft }));
            if (token !== generation || !host) return;
            context = next; draft = { ...target().values };
            status('Đã áp dụng RedictToStore và lưu scene. Ctrl+Z để hoàn tác.', 'ok');
        } catch (e) { if (token === generation && host) status(e.message, 'error'); }
        finally { if (token === generation) { busy = false; render(); } }
    }

    function row(label, control, hint) {
        return el('label', { class: 'redirect-row' }, el('span', { text: label }), control,
            hint ? el('small', { text: hint }) : null);
    }
    function check(key, label, hint) {
        const input = el('input', { type: 'checkbox', disabled: busy });
        input.checked = !!draft[key];
        input.addEventListener('change', () => { draft[key] = input.checked; render(); });
        return row(label, input, hint);
    }
    function number(key, label, min, step, hint) {
        const input = el('input', { type: 'number', value: draft[key], min, step, disabled: busy, 'aria-label': label });
        input.addEventListener('input', () => { draft[key] = input.value === '' ? NaN : Number(input.value); });
        return row(label, input, hint);
    }
    function select(label, value, options, change) {
        const input = el('select', { disabled: busy, 'aria-label': label }, ...options.map(o => el('option', { value: o.value, text: o.label })));
        input.value = String(value);
        input.addEventListener('change', () => change(input.value));
        return row(label, input);
    }
    function render() {
        if (!host) return;
        host.innerHTML = '';
        const reload = el('button', { type: 'button', text: busy ? 'Đang xử lý…' : 'Đọc lại từ scene', disabled: busy, onclick: load });
        const section = el('div', { class: 'section redirect-settings' },
            el('div', { class: 'section-head' }, el('h3', { text: 'RedictToStore' }), reload),
            el('p', { class: 'hint', text: 'Thiết lập component StoreRedirect trên scene đang mở. Nút bên dưới chỉ lưu cấu hình này, không áp dụng map hoặc bake level.' }));
        host.append(section);
        if (!context) return;
        if (!context.redirects.length) {
            section.append(el('p', { text: 'Scene chưa có StoreRedirect. Thêm component StoreRedirect vào node quản lý rồi bấm Đọc lại từ scene.' }));
            return;
        }
        section.append(select('Component', selected, context.redirects.map(c => ({ value: c.uuid, label: c.path })), value => {
            selected = value; draft = { ...target().values }; render();
        }));
        section.append(check('enabled', 'Bật StoreRedirect'));
        section.append(select('Game phát sự kiện', draft.game, [{ value: '', label: 'Chọn Game…' }, ...context.games.map(g => ({ value: g.uuid, label: g.path }))], value => { draft.game = value; }));
        section.append(select('Chế độ ra store', draft.mode, [
            { value: 0, label: 'Theo số click / thời gian' },
            { value: 1, label: 'Giao đủ số cốc → click tiếp ra store' },
            { value: 2, label: 'Xong khách (hoặc khách VIP) → click tiếp ra store' },
        ], value => { draft.mode = Number(value); render(); }));
        if (draft.mode === 2) {
            section.append(number('customerLimit', 'Số khách nhận đủ món', 1, 1, '1 = xong một nhân vật là khoá màn, click ở đâu cũng ra store. Khách VIP cũng tính là một khách.'));
            section.append(check('vipOnly', 'Chỉ tính khách VIP', 'Bật: khách thường xong không tính, chỉ khi xong khách VIP mới khoá màn chờ click ra store.'));
            section.append(check('countTutorialCustomers', 'Tính cả khách trong tutorial / lượt đầu', 'Tắt nếu chỉ muốn đếm từ level chính sau popup lễ hội.'));
            section.append(check('vipAutoStore', 'Khách VIP: đợi mưa tiền xong rồi tự ra store', 'Bật: xong khách VIP thì khoá màn, không nhận click, mưa tiền rơi xong mới tự mở store. Tắt: chờ click như khách thường.'));
            if (draft.vipAutoStore) section.append(number('vipStoreDelay', 'Đợi thêm sau mưa tiền (giây)', 0, 0.1));
            const vipText = draft.vipAutoStore ? 'khóa thao tác, không nhận click → mưa tiền rơi xong tự mở store' : 'khóa thao tác → click ở bất kỳ đâu mở store';
            const doneText = draft.vipOnly ? `Xong ${draft.customerLimit} khách VIP → ${vipText}.`
                : `Xong ${draft.customerLimit} khách → khóa thao tác → click ở bất kỳ đâu mở store (nếu khách cuối là VIP: ${vipText}).`;
            section.append(el('p', { class: 'redirect-summary', text: doneText + ' Hết giờ festival trước đó → thua (endcard thua nếu bật bên dưới).' }));
        } else if (draft.mode === 1) {
            section.append(number('deliveredDrinkLimit', 'Số cốc giao thành công', 1, 1, 'Cộng dồn qua nhiều khách. Chỉ tính khi ly đã tới khách; không tính ly đang bay hoặc đỗ trên quầy.'));
            section.append(check('countTutorialDrinks', 'Tính cả cốc trong tutorial', 'Tắt nếu chỉ muốn đếm từ level chính sau popup lễ hội.'));
            section.append(el('p', { class: 'redirect-summary', text: `Giao đủ ${draft.deliveredDrinkLimit} cốc → khóa thao tác → lần click tiếp theo ở bất kỳ đâu sẽ mở store.` }));
        } else {
            section.append(check('useClickLimit', 'Dùng giới hạn click'));
            if (draft.useClickLimit) section.append(number('clickLimit', 'Số click nguyên liệu', 0, 1));
            section.append(check('useTimeLimit', 'Dùng giới hạn thời gian'));
            if (draft.useTimeLimit) section.append(number('timeLimit', 'Thời gian (giây)', 0, 0.1));
        }
        section.append(check('loseUsesEndcard', 'Khi thua: dùng endcard'));
        if (!draft.loseUsesEndcard) {
            section.append(check('redirectOnLose', 'Tự ra store khi thua'));
            if (draft.redirectOnLose) section.append(number('loseDelay', 'Trễ sau khi thua (giây)', 0, 0.1));
        }
        section.append(el('p', { class: 'hint', text: 'Bot Auto Win / Auto Lose của Ply Preview vẫn bỏ qua khóa ra store để test hết level.' }));
        section.append(el('button', { class: 'redirect-save', type: 'button', text: 'Áp dụng RedictToStore & lưu scene', disabled: busy, onclick: save }));
    }
    return {
        mount(container) { if (host === container) return; host = container; context = null; draft = null; load(); },
        unmount() { host = null; generation++; busy = false; },
    };
};
