// Dữ liệu level NewDrink (port DrinkData.ts + DemoLevel.cs). JSON giữ nguyên schema gốc (assets/9.Levels/NewDrink/Levels).

export interface TileJson { t?: number; n?: number; pack?: number; hidden?: boolean; ice?: number; lock?: number; key?: number; box?: boolean }
export interface CupJson { drink: number; pour?: number[]; ice?: number; hidden?: boolean }
export interface LevelJson {
    level?: number; hard?: string; scene?: string; stock?: number[];
    customers?: number[][]; cups?: CupJson[]; grid?: TileJson[][];
    /** prefab khách theo từng khách (Map Composer), '' = ngẫu nhiên */
    looks?: string[];
}
export interface DrinkBookJson { toppings: string[]; drinks: { cup: number; toppings: number[] }[] }

/** Một món (DemoDrinkDef): id "drink_<index>", toppings theo id chuỗi (đã áp `pour`). */
export class DrinkDef {
    constructor(public index: number, public id: string, public cup: number, public toppings: string[], public price: number) { }
}

/** Một ô topping trên lane: topping + số phần; `pack` > 0 = cùng khay với các ô liền kề cùng pack. */
export class Tile {
    constructor(public topping: string, public count: number, public pack = 0) { }
}

export interface DrinkLevel {
    number: number;
    hard: string;
    customers: DrinkDef[][];
    /** prefab khách theo customers ('' = ngẫu nhiên) */
    looks: string[];
    cups: DrinkDef[];
    grid: Tile[][];
}

/** pour hợp lệ: không rỗng, không lặp, mọi topping thuộc công thức — hoán vị (thứ tự rót) hoặc tập con
 *  (Map Composer cho chọn một phần công thức, vd món 5 nguyên liệu chỉ lấy 3). */
function isRecipePour(pour: number[], base: number[]): boolean {
    if (pour.length === 0 || pour.length > base.length) return false;
    return new Set(pour).size === pour.length && pour.every(v => base.indexOf(v) >= 0);
}

function makeDrink(book: DrinkBookJson, index: number, pour: number[] | null, coinPerTopping: number): DrinkDef {
    const d = book.drinks[index];
    const ids: string[] = [];
    for (const t of pour ?? d.toppings) if (t >= 0 && t < book.toppings.length) ids.push(book.toppings[t]);
    return new DrinkDef(index, 'drink_' + index, d.cup, ids, ids.length * coinPerTopping);
}

/** DemoLevel.Load + Build: khách, thứ tự ly vào băng chuyền, lưới topping (có pack). */
export function buildLevel(json: LevelJson, book: DrinkBookJson, coinPerTopping = 2, fallbackNumber = 1): DrinkLevel {
    const drinks = book.drinks.map((_, i) => makeDrink(book, i, null, coinPerTopping));
    const customers: DrinkDef[][] = [];
    const looks: string[] = [];
    (json.customers ?? []).forEach((order, i) => {
        const list = order.filter(d => d >= 0 && d < drinks.length).map(d => drinks[d]);
        if (list.length > 0) { customers.push(list); looks.push(String(json.looks?.[i] ?? '')); }
    });
    const cups: DrinkDef[] = [];
    for (const c of json.cups ?? []) {
        if (c.drink < 0 || c.drink >= book.drinks.length) continue;
        const custom = !!c.pour && c.pour.length > 0 && isRecipePour(c.pour, book.drinks[c.drink].toppings);
        cups.push(custom ? makeDrink(book, c.drink, c.pour!, coinPerTopping) : drinks[c.drink]);
    }
    const grid: Tile[][] = [];
    for (const column of json.grid ?? []) {
        const lane: Tile[] = [];
        for (const t of column ?? []) {
            if (!t || t.t === undefined || t.t < 0 || t.t >= book.toppings.length) continue;
            lane.push(new Tile(book.toppings[t.t], Math.max(1, t.n ?? 1), Math.max(0, t.pack ?? 0)));
        }
        grid.push(lane);
    }
    return { number: json.level && json.level > 0 ? json.level : fallbackNumber, hard: json.hard ?? 'normal', customers, looks, cups, grid };
}

/** Trạng thái một trạm pha (DemoStationState). */
export class StationState {
    drink: DrinkDef | null = null;
    reserved: boolean[] = [];
    remaining = 0;
    closing = false;
    held = false;
    arriving = false;
    pending = 0;

    static seat(drink: DrinkDef): StationState {
        const s = new StationState();
        s.drink = drink;
        s.reserved = drink.toppings.map(() => false);
        s.remaining = drink.toppings.length;
        return s;
    }
    get open(): boolean { return !!this.drink && !this.closing && !this.arriving; }
    get busy(): boolean { return (this.closing && !this.held) || this.arriving || this.pending > 0; }
}
