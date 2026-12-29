// 料理と営業のルール。数値はすべて仮。
import { INGREDIENTS, defaultLayout, PRICE, reaches, type Ingredient, type Item, type KitchenView, type TableState, type Summary, type Shop, type Station } from "./shared";

export const CUTS = 4, COOK_MS = 6000, BURN_MS = 12000;
export const ORDER_PATIENCE = 40_000, FOOD_PATIENCE = 75_000, EAT_MS = 6000;
export const LAST_ORDER_MS = 60_000, OVERTIME_MS = 60_000;
const PEOPLE_RATE: Record<number, number> = { 2: 1.0, 3: 1.35, 4: 1.7 };
const PARTS: Item[] = ["bun", "cut", "cooked"];

export interface Slot { item: Item | null; cuts: number; since: number; parts: Item[]; stove?: boolean; }
export interface Table { state: TableState; since: number; dish: "burger" | "soup"; }
export interface Kitchen {
  clock: number; last: number; length: number; rate: number; nextGuest: number; over: boolean; orders: number;
  sum: Summary; slots: Record<string, Slot>; tables: Record<string, Table>;
}
export interface Holder { hold: Item | null; x: number; y: number; }

export function newKitchen(length = 600_000, players = 2, layout: Station[] = defaultLayout()): Kitchen {
  return {
    clock: 0, last: 0, length, rate: PEOPLE_RATE[players] ?? 1, nextGuest: 3000, over: false, orders: 0,
    sum: { sales: 0, served: 0, lost: 0, happy: 0, normal: 0, unhappy: 0 },
    slots: Object.fromEntries(layout.filter(s => s.kind !== "table").map(s => [s.id, { item: null, cuts: 0, since: 0, parts: [], stove: s.kind === "stove" }])),
    tables: Object.fromEntries(layout.filter(s => s.kind === "table").map(s => [s.id, { state: "empty", since: 0, dish: "burger" }])),
  };
}

export function stoveItem(k: Kitchen, s: Slot): Item | null {
  if (!s.item) return null;
  const t = k.clock - s.since;
  return t >= BURN_MS ? "burnt" : t >= COOK_MS ? "cooked" : "raw";
}

const set = (t: Table, state: TableState, clock: number) => { t.state = state; t.since = clock; };

// 時間の経過: 来店、待ちきれず帰る、食事、閉店
export function update(k: Kitchen) {
  if (k.over) return;
  const tables = Object.values(k.tables);
  for (const t of tables) {
    const age = k.clock - t.since;
    if ((t.state === "order" && age >= ORDER_PATIENCE) || (t.state === "wait" && age >= FOOD_PATIENCE)) {
      set(t, "empty", k.clock); k.sum.lost++;
    } else if (t.state === "eat" && age >= EAT_MS) set(t, "pay", k.clock);
  }
  // 混雑の波: 最初は落ち着き、中盤がピーク
  if (k.clock < k.length - LAST_ORDER_MS && k.clock >= k.nextGuest) {
    const free = tables.find(t => t.state === "empty");
    if (free) {
      set(free, "order", k.clock);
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
  for (const t of Object.values(k.tables)) if (t.state === "eat" || t.state === "pay") k.sum.sales += PRICE[t.dish];
  k.over = true;
}

// 1回の「操作」。サーバーが1件ずつ順番に処理する
export function act(k: Kitchen, p: Holder, stationId: string, shop: Shop) {
  const st = shop.layout.find(s => s.id === stationId);
  if (k.over || !st || !reaches(p.x, p.y, st)) return;

  if (st.kind === "table") {
    const t = k.tables[st.id];
    if (t.state === "order" && !p.hold) {
      // 材料がなければ基本メニュー(スープ)。あるときも3回に1回はスープ
      const canBurger = INGREDIENTS.every(i => shop.stock[i] > 0);
      t.dish = canBurger && k.orders++ % 3 !== 2 ? "burger" : "soup";
      set(t, "wait", k.clock);
    } else if (t.state === "wait" && p.hold === t.dish) {
      const age = k.clock - t.since;
      if (age < FOOD_PATIENCE * 0.4) k.sum.happy++; else if (age < FOOD_PATIENCE * 0.75) k.sum.normal++; else k.sum.unhappy++;
      p.hold = null; k.sum.served++; set(t, "eat", k.clock);
    } else if (t.state === "pay" && !p.hold) { k.sum.sales += PRICE[t.dish]; set(t, "dirty", k.clock); }
    else if (t.state === "dirty" && !p.hold) set(t, "empty", k.clock);
    return;
  }

  const s = k.slots[st.id];
  const take = () => { p.hold = s.item; s.item = null; s.cuts = 0; };
  const put = () => { s.item = p.hold; p.hold = null; };
  switch (st.kind) {
    case "bun": case "lettuce": case "patty": {
      const give: Item = st.kind === "patty" ? "raw" : st.kind;
      const stock: Ingredient = st.kind;
      // 取ると在庫が減り、そのまま戻すと在庫も戻る
      if (!p.hold) { if (shop.stock[stock] > 0) { shop.stock[stock]--; p.hold = give; } }
      else if (p.hold === give) { shop.stock[stock]++; p.hold = null; }
      break;
    }
    case "soup":
      // 基本メニュー: 在庫を使わず、3回の操作で完成
      if (!p.hold && ++s.cuts >= 3) { s.cuts = 0; p.hold = "soup"; }
      break;
    case "board":
      if (!s.item && p.hold === "lettuce") put();
      else if (s.item === "lettuce" && !p.hold) { if (++s.cuts >= CUTS) s.item = "cut"; }
      else if (s.item === "cut" && !p.hold) take();
      break;
    case "stove":
      // 生焼けを取り上げると、焼き時間は最初からになる
      if (!s.item && p.hold === "raw") { put(); s.since = k.clock; }
      else if (s.item && !p.hold) { p.hold = stoveItem(k, s); s.item = null; }
      break;
    case "plate":
      if (p.hold && PARTS.includes(p.hold) && !s.parts.includes(p.hold) && !s.item) {
        s.parts.push(p.hold); p.hold = null;
        if (s.parts.length === PARTS.length) { s.parts = []; s.item = "burger"; }
      } else if (s.item && !p.hold) take();
      break;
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
      const limit = t.state === "order" ? ORDER_PATIENCE : t.state === "wait" ? FOOD_PATIENCE : 0;
      return [id, { state: t.state, dish: t.dish, sec: limit ? Math.max(0, Math.ceil((limit - (k.clock - t.since)) / 1000)) : 0 }];
    })),
  };
}
