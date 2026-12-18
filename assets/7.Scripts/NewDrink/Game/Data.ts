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
/**
 * Festival (level scene "mixbelt"): time = giây chơi (hết giờ thua), vip / couple = chỉ số khách (theo `customers` JSON)
 * là khách VIP (có đồng hồ chờ vipTime giây) / khách đôi. partners[i] = tên prefab người đi kèm của khách đôi i ('' = random);
 * khách nam đứng trước của khách đôi lấy theo `looks` như khách thường.
 */
export interface FestivalJson { time?: number; vipTime?: number; vip?: number[]; couple?: number[]; waits?: number[]; partners?: string[] }
/** File level: customers = các order (mảng chỉ số món) theo thứ tự khách; cups = thứ tự ly; grid = các cột topping. */
export interface LevelJson {
    level?: number; hard?: string; scene?: string; stock?: number[];
    customers?: number[][]; cups?: CupJson[]; grid?: TileJson[][];
    festival?: FestivalJson;
    /** số line topping của level (Map Composer chỉnh); không có = theo scene (Lane Count của ToppingLanes) */
    lanes?: number;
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

/** Festival đã dựng: chỉ số khách đã đổi sang chỉ số trong DrinkLevel.customers (khách bị bỏ thì không còn). */
export interface Festival {
    /** giây chơi, 0 = không giới hạn */
    time: number;
    /** giây chờ của khách VIP, 0 = không đếm */
    vipTime: number;
    vips: Set<number>;
    couples: Set<number>;
    /** thời gian chờ riêng của khách (chỉ số khách -> giây), ghi đè vipTime; khách thường có giá trị này cũng đếm giờ */
    waits: Map<number, number>;
    /** khách đôi: chỉ số khách -> tên prefab người đi kèm (không có = random) */
    partners: Map<number, string>;
}

/** Level đã dựng xong, sẵn sàng cho Board: khách, ly theo thứ tự lên băng chuyền, grid topping theo cột. */
export interface DrinkLevel {
    number: number;
    hard: string;
    /** scene của level: '' = scene thường, 'mixbelt' = băng chuyền trạm pha (MixBeltScene) */
    scene: string;
    /** null = level không có festival */
    festival: Festival | null;
    /** số line topping level yêu cầu, 0 = theo scene */
    lanes: number;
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
    const fj = json.festival;
    const festival: Festival | null = fj ? { time: Math.max(0, fj.time ?? 0), vipTime: Math.max(0, fj.vipTime ?? 0), vips: new Set(), couples: new Set(), waits: new Map(), partners: new Map() } : null;
    // bỏ món sai chỉ số; khách không còn món nào thì bỏ luôn (looks bỏ theo để giữ song song với customers)
    (json.customers ?? []).forEach((order, i) => {
        const list = order.filter(d => d >= 0 && d < drinks.length).map(d => drinks[d]);
        if (list.length === 0) return;
        // chỉ số festival tính theo JSON (i), đổi sang chỉ số khách sau khi lọc (DemoLevel: k -> index)
        if (festival && fj!.vip && fj!.vip.indexOf(i) >= 0) festival.vips.add(customers.length);
        if (festival && fj!.couple && fj!.couple.indexOf(i) >= 0) festival.couples.add(customers.length);
        const w = fj && fj.waits ? Number(fj.waits[i]) : 0;
        // > 0 = giây chờ riêng; < 0 = không đếm giờ (khách VIP không có đồng hồ); 0 / không có = mặc định
        if (festival && w > 0) festival.waits.set(customers.length, w);
        else if (festival && w < 0) festival.waits.set(customers.length, 0);
        const pn = fj && fj.partners ? String(fj.partners[i] ?? '') : '';
        if (festival && pn && festival.couples.has(customers.length)) festival.partners.set(customers.length, pn);
        customers.push(list);
        looks.push(String(json.looks?.[i] ?? ''));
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
    return {
        number: json.level && json.level > 0 ? json.level : fallbackNumber, hard: json.hard ?? 'normal',
        scene: (json.scene ?? '').trim().toLowerCase(), festival, customers, looks, cups, grid,
        lanes: Number(json.lanes) > 0 ? Math.floor(Number(json.lanes)) : 0,
    };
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

/** Thông số random lane (Game: nhóm "Random lane"). */
export interface RandomGridOpts {
    /** số lane */
    lanes: number;
    /** xác suất một khối là pack (khay nối nhiều nguyên liệu khác nhau), 0–1 */
    packChance: number;
    /** số nguyên liệu trong một pack (min..max, 2–3) */
    packMin: number;
    packMax: number;
    /** xác suất một khối thường được nhân (n > 1), 0–1 */
    multChance: number;
    /** hệ số nhân (min..max) */
    multMin: number;
    multMax: number;
    /** khối thường chỉ gộp nguyên liệu cùng loại xuất hiện trong bấy nhiêu nguyên liệu kế tiếp (giữ thứ tự cần dùng) */
    lookAhead: number;
}

/** RNG có seed (mulberry32): cùng seed -> cùng kết quả. */
export function seededRandom(seed: number): () => number {
    let a = (seed >>> 0) || 1;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * Sinh lại lưới lane từ chính các ly của level, KHÔNG thừa / thiếu nguyên liệu: tổng số phần mỗi topping
 * = đúng số lần topping đó xuất hiện trong công thức các ly.
 * 1) Trải mọi nguyên liệu cần theo thứ tự ly (ly lên sớm -> nguyên liệu ra trước).
 * 2) Lần lượt tạo khối: với xác suất packChance gom packMin..packMax nguyên liệu KHÁC LOẠI liền kề thành 1 pack
 *    (mỗi ô n = 1, cùng pack id); còn lại là khối thường, với xác suất multChance gộp thêm nguyên liệu CÙNG LOẠI
 *    trong lookAhead nguyên liệu kế tiếp để thành n = multMin..multMax.
 * 3) Chia khối theo thứ tự vào lane đang ít phần nguyên liệu nhất, nên các lane cân bằng và đầu mọi lane là nguyên liệu cần sớm nhất.
 */
export function randomGrid(cups: DrinkDef[], o: RandomGridOpts, rnd: () => number): Tile[][] {
    const lanes = Math.max(1, Math.floor(o.lanes));
    const pool: string[] = [];
    for (const c of cups) for (const t of c.toppings) pool.push(t);
    const between = (a: number, b: number) => {
        const lo = Math.min(a, b), hi = Math.max(a, b);
        return lo + Math.floor(rnd() * (hi - lo + 1));
    };
    const units: Tile[][] = [];
    let packId = 1;
    while (pool.length) {
        const first = pool[0];
        // ---- pack: các nguyên liệu khác loại đầu hàng ----
        if (rnd() < o.packChance) {
            const want = Math.max(2, Math.min(3, between(o.packMin, o.packMax)));
            const picked: number[] = [0];
            const seen = new Set([first]);
            for (let i = 1; i < pool.length && picked.length < want && i <= Math.max(want, o.lookAhead); i++) {
                if (seen.has(pool[i])) continue;
                seen.add(pool[i]);
                picked.push(i);
            }
            if (picked.length >= 2) {
                const tiles = picked.map(i => new Tile(pool[i], 1, packId));
                for (let k = picked.length - 1; k >= 0; k--) pool.splice(picked[k], 1);
                units.push(tiles);
                packId++;
                continue;
            }
        }
        // ---- khối thường: có thể nhân bằng cách gộp nguyên liệu cùng loại phía sau ----
        let n = 1;
        pool.splice(0, 1);
        if (rnd() < o.multChance) {
            const want = Math.max(1, between(o.multMin, o.multMax));
            for (let i = 0; i < pool.length && n < want && i < o.lookAhead; i++) {
                if (pool[i] !== first) continue;
                pool.splice(i, 1);
                i--;
                n++;
            }
        }
        units.push([new Tile(first, n, 0)]);
    }
    // khối kế tiếp vào line đang ít phần nguyên liệu nhất (bằng nhau thì line kế sau line vừa nhận) -> các line cân bằng
    const grid: Tile[][] = [];
    const tot: number[] = [];
    for (let l = 0; l < lanes; l++) { grid.push([]); tot.push(0); }
    let last = -1;
    for (const u of units) {
        let best = -1;
        for (let k = 1; k <= lanes; k++) {
            const l = (last + k) % lanes;
            if (best < 0 || tot[l] < tot[best]) best = l;
        }
        for (const t of u) { grid[best].push(t); tot[best] += t.count; }
        last = best;
    }
    // sửa đuôi: chuyển 1 trong 2 khối cuối của lane nhiều nhất sang cuối lane ít nhất khi làm giảm độ lệch
    const laneUnits = (col: Tile[]) => {
        const out: { start: number; size: number }[] = [];
        for (let i = 0; i < col.length;) {
            let n = 1;
            if (col[i].pack > 0) while (i + n < col.length && col[i + n].pack === col[i].pack && n < 3) n++;
            out.push({ start: i, size: n });
            i += n;
        }
        return out;
    };
    for (let guard = 0; guard < 50; guard++) {
        let hi = 0, lo = 0;
        tot.forEach((v, l) => { if (v > tot[hi]) hi = l; if (v < tot[lo]) lo = l; });
        const diff = tot[hi] - tot[lo];
        if (diff <= 1) break;
        let pick: { start: number; size: number; sz: number } | null = null;
        for (const u of laneUnits(grid[hi]).slice(-2)) {
            const sz = grid[hi].slice(u.start, u.start + u.size).reduce((a, t) => a + t.count, 0);
            if (sz < diff && (!pick || Math.abs(diff - 2 * sz) < Math.abs(diff - 2 * pick.sz))) pick = { start: u.start, size: u.size, sz };
        }
        if (pick) {
            grid[lo].push(...grid[hi].splice(pick.start, pick.size));
            tot[hi] -= pick.sz; tot[lo] += pick.sz;
            continue;
        }
        // không chuyển được: đổi chéo khối cuối của 2 lane (khối lane nhiều lớn hơn 1..diff-1 phần)
        const ua = laneUnits(grid[hi]).pop(), ub = laneUnits(grid[lo]).pop();
        const size = (col: Tile[], u: { start: number; size: number }) => col.slice(u.start, u.start + u.size).reduce((a, t) => a + t.count, 0);
        const d = ua && ub ? size(grid[hi], ua) - size(grid[lo], ub) : 0;
        if (!ua || !ub || d <= 0 || d >= diff) break;
        const a = grid[hi].splice(ua.start, ua.size), b = grid[lo].splice(ub.start, ub.size);
        grid[hi].push(...b);
        grid[lo].push(...a);
        tot[hi] -= d; tot[lo] += d;
    }
    return grid;
}

/**
 * Lễ hội thay tutorial (Game, Mode FestivalFirstOrder): tách level thành lượt đầu và phần còn lại.
 * - first: ly = các món khách đầu gọi (mỗi món 1 ly cùng id, lấy theo thứ tự `cups`); lưới = đúng topping của các ly đó,
 *   mỗi lane một ô ở đầu lane.
 * - rest: `cups` bỏ các ly trên; lưới bỏ đúng số topping tương ứng (ô nhiều phần trừ 1, ô 1 phần thì xoá;
 *   ưu tiên ô không thuộc pack, nằm sâu nhất trong lane để phần đầu lane giữ như thiết kế).
 * Trả chuỗi lý do nếu level không có ly / topping khớp — khi đó Game dựng nguyên level như cũ.
 */
export function splitFirstOrder(level: DrinkLevel, orders: DrinkDef[], columns: number): { first: DrinkLevel; rest: DrinkLevel } | string {
    const restCups = level.cups.slice();
    const firstCups: DrinkDef[] = [];
    for (const o of orders) {
        const i = restCups.findIndex(c => c.id === o.id);
        if (i < 0) return `không có ly ${o.id} trong cups cho khách đầu`;
        firstCups.push(restCups.splice(i, 1)[0]);
    }
    const restGrid = level.grid.map(lane => lane.map(t => new Tile(t.topping, t.count, t.pack)));
    const need: string[] = [];
    for (const c of firstCups) for (const t of c.toppings) need.push(t);
    for (const id of need) {
        // chọn ô: không pack trước, rồi ô nằm sâu nhất (chỉ số lớn nhất) trong lane
        let best: { l: number; k: number } | null = null, bestRank = Infinity;
        restGrid.forEach((lane, l) => lane.forEach((t, k) => {
            if (t.topping !== id) return;
            const rank = (t.pack > 0 ? 1e6 : 0) - k;
            if (rank < bestRank) { bestRank = rank; best = { l, k }; }
        }));
        if (!best) return `lưới thiếu topping ${id} cho ly của khách đầu`;
        const { l, k } = best as { l: number; k: number };
        const tile = restGrid[l][k];
        if (tile.count > 1) tile.count--;
        else restGrid[l].splice(k, 1);
    }
    const cols = Math.max(1, columns);
    // nguyên liệu của khách đầu đặt vào các cột giữa lưới (lệch trái khi số cột trống lẻ), các cột hai bên để trống
    const used = Math.min(cols, need.length);
    const offset = Math.floor((cols - used) / 2);
    const firstGrid: Tile[][] = [];
    for (let i = 0; i < offset + used; i++) firstGrid.push([]);
    need.forEach((id, i) => firstGrid[offset + (i % used)].push(new Tile(id, 1)));
    return {
        first: { ...level, cups: firstCups, grid: firstGrid },
        rest: { ...level, cups: restCups, grid: restGrid },
    };
}
