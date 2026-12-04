// Dữ liệu level NewDrink (port DrinkData.ts + DemoLevel.cs). JSON giữ nguyên schema gốc (assets/9.Levels/NewDrink/Levels).
// Module thuần dữ liệu (không phải Component): Game gọi buildLevel() với levelData (Map Composer bake) + drinks.json của
// Config; Board, Lanes, Conveyor, Customers dùng các kiểu DrinkDef / Tile / DrinkLevel / StationState ở đây.

/**
 * Một ô trong grid JSON: t = chỉ số topping trong drinks.json, n = số phần (mặc định 1), pack = id pack (>0 = gộp khay).
 * hidden / ice / lock / key / box là trường của schema gốc, buildLevel hiện chưa dùng.
 */
export interface TileJson { t?: number; n?: number; pack?: number; hidden?: boolean; ice?: number; lock?: number; key?: number; box?: boolean }
/** Một ly trên băng chuyền: drink = chỉ số món; pour = danh sách topping rót riêng (thứ tự / tập con công thức). */
export interface CupJson { drink: number; pour?: number[]; ice?: number; hidden?: boolean }
/** File level: customers = các order (mảng chỉ số món) theo thứ tự khách; cups = thứ tự ly; grid = các cột topping. */
export interface LevelJson {
    level?: number; hard?: string; scene?: string; stock?: number[];
    customers?: number[][]; cups?: CupJson[]; grid?: TileJson[][];
    /** prefab khách theo từng khách (Map Composer), '' = ngẫu nhiên */
    looks?: string[];
}
/** drinks.json: toppings = id chuỗi theo chỉ số; drinks[i] = món i (loại ly + chỉ số topping của công thức). */
export interface DrinkBookJson { toppings: string[]; drinks: { cup: number; toppings: number[] }[] }

/** Một món (DemoDrinkDef): id "drink_<index>", toppings theo id chuỗi (đã áp `pour`). */
export class DrinkDef {
    constructor(public index: number, public id: string, public cup: number, public toppings: string[], public price: number) { }
}

/** Một ô topping trên lane: topping + số phần; `pack` > 0 = cùng khay với các ô liền kề cùng pack. */
export class Tile {
    constructor(public topping: string, public count: number, public pack = 0) { }
}

/** Level đã dựng xong, sẵn sàng cho Board: khách, ly theo thứ tự lên băng chuyền, grid topping theo cột. */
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

/** Dựng DrinkDef cho món `index`: dùng `pour` nếu có, không thì công thức gốc; bỏ chỉ số topping ngoài bảng; giá = số topping × xu. */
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
    // bỏ món sai chỉ số; khách không còn món nào thì bỏ luôn (looks bỏ theo để giữ song song với customers)
    (json.customers ?? []).forEach((order, i) => {
        const list = order.filter(d => d >= 0 && d < drinks.length).map(d => drinks[d]);
        if (list.length > 0) { customers.push(list); looks.push(String(json.looks?.[i] ?? '')); }
    });
    const cups: DrinkDef[] = [];
    for (const c of json.cups ?? []) {
        if (c.drink < 0 || c.drink >= book.drinks.length) continue;
        // pour không hợp lệ thì lặng lẽ dùng công thức đầy đủ của món (dùng chung DrinkDef)
        const custom = !!c.pour && c.pour.length > 0 && isRecipePour(c.pour, book.drinks[c.drink].toppings);
        cups.push(custom ? makeDrink(book, c.drink, c.pour!, coinPerTopping) : drinks[c.drink]);
    }
    const grid: Tile[][] = [];
    for (const column of json.grid ?? []) {
        const lane: Tile[] = [];
        for (const t of column ?? []) {
            // ô rỗng / topping sai chỉ số bị bỏ (các ô sau dồn lên); n tối thiểu 1, pack âm coi như 0
            if (!t || t.t === undefined || t.t < 0 || t.t >= book.toppings.length) continue;
            lane.push(new Tile(book.toppings[t.t], Math.max(1, t.n ?? 1), Math.max(0, t.pack ?? 0)));
        }
        grid.push(lane);
    }
    return { number: json.level && json.level > 0 ? json.level : fallbackNumber, hard: json.hard ?? 'normal', customers, looks, cups, grid };
}

/**
 * Trạng thái một trạm pha (DemoStationState), Board giữ mỗi trạm một cái (Board.states).
 * Phần hiển thị nằm ở Station; đây chỉ là logic: món đang pha, topping nào đã được giữ chỗ, còn bao nhiêu phần.
 */
export class StationState {
    /** món đang pha, null = trạm trống */
    drink: DrinkDef | null = null;
    /** reserved[j] = topping thứ j của công thức đã có phần đang bay tới hoặc đã rót (không nhận thêm) */
    reserved: boolean[] = [];
    /** số topping còn thiếu (chưa được giữ chỗ); về 0 thì closing = true */
    remaining = 0;
    /** ly đã đủ topping (hoặc đang được mang đi phục vụ), không nhận topping nữa */
    closing = false;
    /** ly đầy nhưng chưa giao được (Serve.blocked: quầy chờ hết chỗ và khách đầu không cần món này), giữ lại ở trạm */
    held = false;
    /** ly mới đang bay từ băng chuyền vào trạm */
    arriving = false;
    /** số topping đang bay tới trạm, chưa hạ cánh */
    pending = 0;

    /** Trạng thái mới cho trạm vừa nhận ly `drink`: chưa giữ chỗ topping nào, còn thiếu đủ công thức. */
    static seat(drink: DrinkDef): StationState {
        const s = new StationState();
        s.drink = drink;
        s.reserved = drink.toppings.map(() => false);
        s.remaining = drink.toppings.length;
        return s;
    }
    /** Trạm đang nhận topping: có ly, ly đã tới nơi và chưa đầy. */
    get open(): boolean { return !!this.drink && !this.closing && !this.arriving; }
    /** Trạm còn animation dở (ly đang bay vào, topping đang bay, ly đang được phục vụ); ly bị giữ (held) không tính là bận. */
    get busy(): boolean { return (this.closing && !this.held) || this.arriving || this.pending > 0; }
}
