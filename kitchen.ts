// 料理と営業のルール。数値はすべて仮。
import { today } from "./season";
import { INGREDIENTS, PRICE, NEEDS, DISH_RANK, GUESTS, defaultLayout, reaches,
  type Dish, type Guest, type Ingredient, type Item, type KitchenView, type TableState, type Summary, type Shop, type Station } from "./shared";

export const CUTS = 4, COOK_MS = 6000, PERFECT_MS = 8500, BURN_MS = 12000;
export const ORDER_PATIENCE = 40_000, FOOD_PATIENCE = 75_000, EXTRA_DISH_MS = 20_000, EAT_MS = 6000;
export const LAST_ORDER_MS = 60_000, OVERTIME_MS = 60_000;
const PEOPLE_RATE: Record<number, number> = { 2: 1.0, 3: 1.35, 4: 1.7 };
const RECIPES: { dish: Dish; parts: Item[] }[] = [
  { dish: "burger", parts: ["bun", "cut", "cooked"] }, { dish: "salad", parts: ["cut", "tcut"] },
];

export interface Slot { item: Item | null; cuts: number; since: number; parts: Item[]; stove?: boolean; q?: number; }
export interface Table { state: TableState; since: number; dishes: Dish[]; guest: Guest; bill: number; limit: number; }
export interface Kitchen {
  clock: number; last: number; length: number; rate: number; nextGuest: number; over: boolean; orders: number; guests: number; mix?: Guest[];
  sum: Summary; slots: Record<string, Slot>; tables: Record<string, Table>;
}
// q は料理の出来(2=ちょうど、1=焼きすぎ気味)
export interface Holder { hold: Item | null; x: number; y: number; q?: number; }

export function newKitchen(length = 600_000, players = 2, layout: Station[] = defaultLayout(), rank = 1, day = 1): Kitchen {
  const d = today(day, rank);
  return {
    mix: d.mix,
    clock: 0, last: 0, length, rate: (PEOPLE_RATE[players] ?? 1) * (1 + 0.1 * (rank - 1)) * d.crowd, nextGuest: 3000, over: false, orders: 0, guests: 0,
    sum: { sales: 0, served: 0, lost: 0, happy: 0, normal: 0, unhappy: 0, mistakes: 0, perfect: 0, rep: 0, rankUp: false, spoiled: 0, farmed: 0 },
    slots: Object.fromEntries(layout.filter(s => s.kind !== "table").map(s => [s.id, { item: null, cuts: 0, since: 0, parts: [], stove: s.kind === "stove" }])),
    tables: Object.fromEntries(layout.filter(s => s.kind === "table").map(s => [s.id, { state: "empty", since: 0, dishes: [], guest: "student", bill: 0, limit: 0 }])),
  };
}

export function stoveItem(k: Kitchen, s: Slot): Item | null {
  if (!s.item) return null;
  const t = k.clock - s.since;
  return t >= BURN_MS ? "burnt" : t >= COOK_MS ? "cooked" : "raw";
}

const set = (t: Table, state: TableState, clock: number, limit = 0) => { t.state = state; t.since = clock; t.limit = limit; };

// 時間の経過: 来店、待ちきれず帰る、食事、閉店
export function update(k: Kitchen, rank = 1) {
  if (k.over) return;
  const tables = Object.values(k.tables);
  for (const t of tables) {
    const age = k.clock - t.since;
    if ((t.state === "order" || t.state === "wait") && age >= t.limit) { set(t, "empty", k.clock); k.sum.lost++; k.sum.rep -= 3; }
    else if (t.state === "eat" && age >= EAT_MS) set(t, "pay", k.clock);
  }
  // 混雑の波: 最初は落ち着き、中盤がピーク
  if (k.clock < k.length - LAST_ORDER_MS && k.clock >= k.nextGuest) {
    const free = tables.find(t => t.state === "empty");
    if (free) {
      const types = k.mix ?? (Object.keys(GUESTS) as Guest[]).filter(g => GUESTS[g].rank <= rank);
      free.guest = types[k.guests++ % types.length];
      free.dishes = []; free.bill = 0;
      set(free, "order", k.clock, ORDER_PATIENCE * GUESTS[free.guest].patience);
      // 片付いていないテーブルがあると店の印象が悪い
      if (tables.some(t => t.state === "dirty")) k.sum.rep -= 1;
      const p = k.clock / k.length;
      k.nextGuest = k.clock + (p < 0.25 ? 28_000 : p < 0.7 ? 16_000 : 24_000) / k.rate;
    }
  }
  const waiting = tables.some(t => t.state === "order" || t.state === "wait");
  if (k.clock >= k.length + OVERTIME_MS || (k.clock >= k.length && !waiting)) finish(k);
}

export function finish(k: Kitchen) {
  if (k.over) return;
  // 食事中・会計待ちの分は自動で売上に入れる
  for (const t of Object.values(k.tables)) if (t.state === "eat" || t.state === "pay") k.sum.sales += t.bill;
  k.over = true;
}

// 注文: 解放済みで材料がある料理を順番に選ぶ。スープは常に出せる
function chooseDish(k: Kitchen, shop: Shop): Dish {
  const menu = (Object.keys(PRICE) as Dish[]).filter(d => DISH_RANK[d] <= shop.rank && NEEDS[d].every(i => (shop.stock[i] ?? 0) > 0));
  return menu[k.orders++ % menu.length];
}

// 1回の「操作」。サーバーが1件ずつ順番に処理する
export function act(k: Kitchen, p: Holder, stationId: string, shop: Shop) {
  const st = shop.layout.find(s => s.id === stationId);
  if (k.over || !st || !reaches(p.x, p.y, st)) return;

  if (st.kind === "table") {
    const t = k.tables[st.id];
    if (!t) return;
    const guest = GUESTS[t.guest];
    if (t.state === "order" && !p.hold) {
      t.dishes = Array.from({ length: guest.dishes }, () => chooseDish(k, shop));
      set(t, "wait", k.clock, FOOD_PATIENCE * guest.patience + EXTRA_DISH_MS * (guest.dishes - 1));
    } else if (t.state === "wait" && p.hold) {
      const i = t.dishes.indexOf(p.hold as Dish);
      if (i < 0) {  // 注文ミス。料理は手元に残る
        if (p.hold in PRICE) { k.sum.mistakes++; k.sum.rep -= 1; }
        return;
      }
      const perfect = (p.q ?? 2) === 2;
      t.bill += Math.round(PRICE[t.dishes[i]] * guest.pay);
      t.dishes.splice(i, 1); p.hold = null; k.sum.served++;
      if (perfect) { k.sum.perfect++; k.sum.rep += 1; }
      if (t.guest === "gourmet") k.sum.rep += perfect ? 1 : -2;
      if (t.dishes.length) return;
      const used = (k.clock - t.since) / t.limit;
      if (used < 0.4) { k.sum.happy++; k.sum.rep += 2; } else if (used < 0.75) { k.sum.normal++; k.sum.rep += 1; } else { k.sum.unhappy++; k.sum.rep -= 1; }
      set(t, "eat", k.clock);
    } else if (t.state === "pay" && !p.hold) { k.sum.sales += t.bill; set(t, "dirty", k.clock); }
    else if (t.state === "dirty" && !p.hold) set(t, "empty", k.clock);
    return;
  }

  const s = k.slots[st.id];
  if (!s) return;
  const take = () => { p.hold = s.item; p.q = s.q; s.item = null; s.cuts = 0; };
  const put = () => { s.item = p.hold; s.q = p.q; p.hold = null; };
  switch (st.kind) {
    case "bun": case "lettuce": case "patty": case "tomato": case "cheese": {
      const give: Item = st.kind === "patty" ? "raw" : st.kind;
      const stock: Ingredient = st.kind;
      // 取ると在庫が減り、そのまま戻すと在庫も戻る
      if (!p.hold) { if ((shop.stock[stock] ?? 0) > 0) { shop.stock[stock]--; p.hold = give; p.q = 2; } }
      else if (p.hold === give) { shop.stock[stock]++; p.hold = null; }
      break;
    }
    case "soup":
      // 基本メニュー: 在庫を使わず、3回の操作で完成
      if (!p.hold && ++s.cuts >= 3) { s.cuts = 0; p.hold = "soup"; p.q = 2; }
      break;
    case "board":
      if (!s.item && (p.hold === "lettuce" || p.hold === "tomato")) put();
      else if ((s.item === "lettuce" || s.item === "tomato") && !p.hold) { if (++s.cuts >= CUTS) s.item = s.item === "lettuce" ? "cut" : "tcut"; }
      else if ((s.item === "cut" || s.item === "tcut") && !p.hold) take();
      break;
    case "stove":
      // 生焼けを取り上げると、焼き時間は最初からになる
      if (!s.item && p.hold === "raw") { put(); s.since = k.clock; }
      else if (s.item && !p.hold) { p.q = k.clock - s.since <= PERFECT_MS ? 2 : 1; p.hold = stoveItem(k, s); s.item = null; }
      break;
    case "plate": {
      const fits = (parts: Item[]) => RECIPES.filter(r => DISH_RANK[r.dish] <= shop.rank).find(r => parts.every(x => r.parts.includes(x)));
      if (s.item === "burger" && p.hold === "cheese" && shop.rank >= DISH_RANK.cheeseburger) { s.item = "cheeseburger"; p.hold = null; }
      else if (s.item) { if (!p.hold) take(); }
      else if (p.hold) {
        const next = [...s.parts, p.hold], r = !s.parts.includes(p.hold) && fits(next);
        if (!r) return;
        if (p.hold === "cooked") s.q = p.q;
        s.parts = next; p.hold = null;
        if (r.parts.length === next.length) { s.parts = []; s.item = r.dish; }
      } else if (s.parts.length) {  // 手ぶらなら載せた材料を1つ戻す
        p.hold = s.parts.pop()!; p.q = s.q;
      }
      break;
    }
    case "counter":
      if (!s.item && p.hold) put(); else if (s.item && !p.hold) take();
      break;
    case "trash":
      p.hold = null;
      break;
  }
}

export function kitchenView(k: Kitchen): KitchenView {
  return {
    remain: Math.max(0, Math.ceil((k.length - k.clock) / 1000)),
    lastOrder: k.clock >= k.length - LAST_ORDER_MS,
    sum: k.sum,
    slots: Object.fromEntries(Object.entries(k.slots).map(([id, s]) => {
      const stove = s.stove ?? id === "stove";
      return [id, {
        item: stove ? stoveItem(k, s) : s.item, parts: s.parts, cuts: s.cuts,
        sec: stove && s.item ? Math.max(0, Math.ceil((COOK_MS - (k.clock - s.since)) / 1000)) : 0,
      }];
    })),
    tables: Object.fromEntries(Object.entries(k.tables).map(([id, t]) => {
      const limit = t.state === "order" || t.state === "wait" ? t.limit : 0;
      return [id, { state: t.state, dishes: t.dishes, guest: t.guest, sec: limit ? Math.max(0, Math.ceil((limit - (k.clock - t.since)) / 1000)) : 0 }];
    })),
  };
}
