'use strict';

const req = (...args) => Editor.Message.request(...args);
const fields = {
    enabled: 'Boolean', mode: 'Enum', deliveredDrinkLimit: 'Number', countTutorialDrinks: 'Boolean',
    customerLimit: 'Number', vipOnly: 'Boolean', countTutorialCustomers: 'Boolean', vipAutoStore: 'Boolean', vipStoreDelay: 'Number',
    useClickLimit: 'Boolean', clickLimit: 'Number', useTimeLimit: 'Boolean', timeLimit: 'Number',
    loseUsesEndcard: 'Boolean', redirectOnLose: 'Boolean', loseDelay: 'Number', game: 'Game',
};

async function read() {
    const context = await req('scene', 'execute-scene-script', { name: 'drink-map-composer', method: 'redirectContext', args: [] });
    if (!context) throw new Error('Không đọc được scene. Tải lại Drink Map Composer.');
    const redirects = [];
    for (const item of context.redirects) {
        const dump = await req('scene', 'query-node', item.node);
        const index = (dump.__comps__ || []).findIndex(c => c.type === 'StoreRedirect' && c.value.uuid.value === item.uuid);
        if (index < 0) throw new Error('StoreRedirect vừa thay đổi. Đọc lại scene.');
        const value = dump.__comps__[index].value;
        const values = Object.fromEntries(Object.keys(fields).map(k => [k, k === 'game' ? item.game : value[k]?.value]));
        if (values.mode === undefined) throw new Error('Đợi Cocos biên dịch StoreRedirect mới rồi đọc lại scene.');
        redirects.push({ ...item, index, values });
    }
    return { ...context, redirects };
}

async function save(sceneUuid, componentUuid, values) {
    const context = await read();
    if (context.scene !== sceneUuid) throw new Error('Scene đã đổi. Đọc lại cấu hình trước khi lưu.');
    const target = context.redirects.find(c => c.uuid === componentUuid);
    if (!target) throw new Error('StoreRedirect không còn trong scene. Đọc lại cấu hình.');
    for (const [key, type] of Object.entries(fields)) {
        if (!Object.prototype.hasOwnProperty.call(values, key)) throw new Error('Thiếu trường ' + key);
        const v = values[key];
        if (type === 'Boolean' && typeof v !== 'boolean') throw new Error('Giá trị bật/tắt không hợp lệ: ' + key);
        if (type === 'Number' && (!Number.isFinite(v) || v < 0)) throw new Error('Số phải hữu hạn và không âm: ' + key);
    }
    if (![0, 1, 2].includes(values.mode)) throw new Error('Mode không hợp lệ.');
    if (!Number.isInteger(values.customerLimit) || values.customerLimit < 1) throw new Error('Số khách phải là số nguyên từ 1 trở lên.');
    if (!Number.isInteger(values.deliveredDrinkLimit) || values.deliveredDrinkLimit < 1) throw new Error('Số cốc phải là số nguyên từ 1 trở lên.');
    if (!Number.isInteger(values.clickLimit)) throw new Error('Số click phải là số nguyên.');
    if (!context.games.some(g => g.uuid === values.game)) throw new Error('Chọn Game của scene hiện tại.');
    const changes = Object.keys(fields).filter(k => values[k] !== target.values[k]);
    if (!changes.length) return context;
    const mark = await req('scene', 'execute-scene-script', { name: 'drink-map-composer', method: 'undoMark', args: [] });
    const recording = await req('scene', 'begin-recording', [target.node]);
    try {
        const dump = await req('scene', 'query-node', target.node);
        for (const key of changes) {
            const type = dump.__comps__[target.index].value[key]?.type || fields[key];
            await req('scene', 'set-property', { uuid: target.node, path: `__comps__.${target.index}.${key}`,
                dump: { type, value: key === 'game' ? { uuid: values.game } : values[key] } });
        }
    } finally {
        await req('scene', 'end-recording', recording);
        if (mark) await req('scene', 'execute-scene-script', { name: 'drink-map-composer', method: 'undoSquash', args: [mark, recording] });
    }
    await req('scene', 'save-scene');
    return read();
}

module.exports = { read, save };
