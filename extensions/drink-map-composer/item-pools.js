'use strict';

// IDs stay in the original catalog: selecting a subset must never renumber recipes.
function selected(data, key, all) {
    const list = data.itemPools && data.itemPools[key];
    return Array.isArray(list) ? [...new Set(list)].filter(id => all.includes(id)) : all.slice();
}

function recipe(cat, cup) {
    const base = cat.drinks.find(d => d.id === cup.drink)?.recipe || [];
    const p = cup.pour;
    return Array.isArray(p) && p.length && new Set(p).size === p.length && p.every(t => base.includes(t)) ? p : base;
}

function candidates(cat, data) {
    const tops = new Set(selected(data, 'toppings', cat.toppings.map(t => t.id)));
    const cups = new Set(selected(data, 'cups', cat.drinks.map(d => d.id)));
    return cat.drinks.filter(d => cups.has(d.id) && d.recipe.some(t => tops.has(t)));
}

/** Change every existing dish in place; preserve guests, dish counts and guest flags. */
function randomizeGuests(cat, data, random = Math.random) {
    const choices = candidates(cat, data);
    if (!choices.length) throw new Error('Chọn ít nhất một cup có topping nằm trong danh sách đã chọn.');
    const tops = new Set(selected(data, 'toppings', cat.toppings.map(t => t.id)));
    for (const g of data.guests || []) {
        g.cups = g.cups.map(c => {
            const d = choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))];
            return { ...c, drink: d.id, pour: d.recipe.filter(t => tops.has(t)) };
        });
    }
}

function validate(cat, data) {
    if (!data.itemPools) return;
    const tops = new Set(selected(data, 'toppings', cat.toppings.map(t => t.id)));
    const cups = new Set(selected(data, 'cups', cat.drinks.map(d => d.id)));
    for (const c of data.cups || []) {
        if (!cups.has(c.drink)) throw new Error(`Cup #${c.drink} đang dùng nằm ngoài danh sách đã chọn. Random Cups hoặc đổi món trước khi áp dụng.`);
        if (recipe(cat, c).some(t => !tops.has(t))) throw new Error(`Cup #${c.drink} đang dùng topping chưa chọn. Chỉnh nguyên liệu của món trước khi áp dụng.`);
    }
    if ((data.grid || []).some(col => col.some(t => !tops.has(t.t)))) throw new Error('Line còn topping chưa chọn. Chỉnh hoặc Random line trước khi áp dụng.');
}

/** Keep tutorial dependencies even when its items are not selected for the main level. */
function requirements(cat, data, tutorial) {
    validate(cat, data);
    const tops = new Set(selected(data, 'toppings', cat.toppings.map(t => t.id)));
    const cups = new Set(selected(data, 'cups', cat.drinks.map(d => d.id)));
    for (const c of tutorial?.cups || []) {
        cups.add(c.drink);
        for (const t of recipe(cat, c)) tops.add(t);
    }
    for (const col of tutorial?.grid || []) for (const t of col) tops.add(t.t);
    for (const order of tutorial?.customers || []) for (const id of order) cups.add(id);
    return { toppings: [...tops], cups: [...cups] };
}

/** Build keeps actual baked dishes, including tutorial, rather than the editor's entire catalog. */
function buildUsage(book, levels) {
    const cups = new Set(), toppings = new Set();
    const addCup = id => {
        if (!Number.isInteger(id) || !book.drinks[id]) throw new Error(`Level dùng cup không hợp lệ: #${id}`);
        cups.add(id);
    };
    for (const level of levels) {
        for (const c of level.cups || []) {
            addCup(c.drink);
            const base = book.drinks[c.drink].toppings;
            const valid = Array.isArray(c.pour) && c.pour.length && new Set(c.pour).size === c.pour.length && c.pour.every(t => base.includes(t));
            for (const t of valid ? c.pour : base) toppings.add(t);
        }
        for (const order of level.customers || []) for (const id of order) addCup(id);
        for (const col of level.grid || []) for (const tile of col) if (tile?.t !== undefined) toppings.add(tile.t);
    }
    for (const t of toppings) if (!Number.isInteger(t) || !book.toppings[t]) throw new Error(`Level dùng topping không hợp lệ: #${t}`);
    return { cups: [...cups], toppings: [...toppings] };
}

module.exports = { selected, recipe, candidates, randomizeGuests, validate, requirements, buildUsage };
