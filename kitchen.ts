// 料理と営業のルール。数値はすべて仮。
import { today } from "./season";
import { INGREDIENTS, PRICE, DISHES, PROCESS, canMake, unlocked, GUESTS, defaultLayout, reaches,
  type Dish, type Guest, type Ingredient, type Item, type KitchenView, type TableState, type Summary, type Shop, type Station } from "./shared";

export const CUTS = 4, COOK_MS = 6000, PERFECT_MS = 8500, BURN_MS = 15000;
export const STEP_MS = 4000;  // 手間のかかる料理ほど長く待ってくれる
export const ORDER_PATIENCE = 40_000, FOOD_PATIENCE = 75_000, EXTRA_DISH_MS = 20_000, EAT_MS = 6000;
export const LAST_ORDER_MS = 60_000, OVERTIME_MS = 60_000;
const PEOPLE_RATE: Record<number, number> = { 2: 1.0, 3: 1.35, 4: 1.7 };

export interface Slot { item: Item | null; cuts: number; since: number; parts: Item[]; kind: string; q?: number; }
export interface Table { state: TableState; since: number; dishes: Dish[]; guest: Guest; bill: number; limit: number; }
export interface Kitchen {
  clock: number; last: number; length: number; rate: number; nextGuest: number; over: boolean; orders: number; guests: number; mix?: Guest[];
  players?: number; day?: number; groups?: number;
  sum: Summary; slots: Record<string, Slot>; tables: Record<string, Table>;
}
// q は料理の出来(2=ちょうど、1=焼きすぎ気味)
export interface Holder { hold: Item | null; x: number; y: number; q?: number; }

export function newKitchen(length = 600_000, players = 2, layout: Station[] = defaultLayout(), rank = 1, day = 1): Kitchen {
  const d = today(day, rank);
  return {
    mix: d.mix, players, day, groups: 0,
    clock: 0, last: 0, length, rate: (PEOPLE_RATE[players] ?? 1) * (1 + 0.1 * (rank - 1)) * d.crowd, nextGuest: 3000, over: false, orders: 0, guests: 0,
    sum: { sales: 0, served: 0, lost: 0, happy: 0, normal: 0, unhappy: 0, mistakes: 0, perfect: 0, rep: 0, rankUp: false, farmed: 0, newDishes: [] },
    slots: Object.fromEntries(layout.filter(s => s.kind !== "table").map(s => [s.id, { item: null, cuts: 0, since: 0, parts: [], kind: s.kind }])),
    tables: Object.fromEntries(layout.filter(s => s.kind === "table").map(s => [s.id, { state: "empty", since: 0, dishes: [], guest: "student", bill: 0, limit: 0 }])),
  };
}

// 時間で進む設備の中身(焼けた・焦げた)
export function cookedItem(k: Kitchen, s: Slot): Item | null {
  if (!s.item) return null;
  const t = k.clock - s.since;
  return t >= BURN_MS ? "burnt" : t >= COOK_MS ? PROCESS[s.kind].map[s.item] : s.item;
}

const set = (t: Table, state: TableState, clock: number, limit = 0) => { t.state = state; t.since = clock; t.limit = limit; };

// 時間の経過: 来店、待ちきれず帰る、食事、閉店
export function update(k: Kitchen, rank = 1) {
  if (k.over) return;
  const tables = Object.values(k.tables);
  for (const t of tables) {
    const age = k.clock - t.since;
    if ((t.state === "order" || t.state === "wait") && age >= t.limit) { k.sum.sales += t.bill;  // 出した分は払って帰る
      set(t, "empty", k.clock); k.sum.lost++; k.sum.rep -= 3; }
    else if (t.state === "eat" && age >= EAT_MS) set(t, "pay", k.clock);
  }
  // 団体客: 2日目から1日1組(土日は2組)、昼の混む時間に来る
  const times = d2(k);
  const next = times[k.groups ?? 0];
  if (next !== undefined && k.clock >= k.length * next && k.clock < k.length - LAST_ORDER_MS) {
    const free = tables.find(t => t.state === "empty");
    if (free) {
      free.guest = "group"; free.dishes = []; free.bill = 0; k.groups = (k.groups ?? 0) + 1;
      set(free, "order", k.clock, ORDER_PATIENCE * GUESTS.group.patience);
    }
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

function d2(k: Kitchen): number[] {
  const day = k.day ?? 1;
  if (day < 2) return [];
  return day % 7 === 6 || day % 7 === 0 ? [0.3, 0.55] : [0.4];
}

export function finish(k: Kitchen) {
  if (k.over) return;
  // 食事中・会計待ちの分は自動で売上に入れる
  for (const t of Object.values(k.tables)) if (t.state === "eat" || t.state === "pay") k.sum.sales += t.bill;
  k.over = true;
}

// 注文: 解放済みで材料がある料理を順番に選ぶ。スープは常に出せる
function chooseDish(k: Kitchen, shop: Shop): Dish {
  const menu = Object.keys(DISHES).filter(d => d !== "soup" && canMake(shop, d));
  const n = k.orders++;
  // スープは材料切れのときと、5回に1回だけ
  if (!menu.length || n % 5 === 4) return "soup";
  return menu[(n - Math.floor(n / 5)) % menu.length];
}

// 1回の「操作」。サーバーが1件ずつ順番に処理する
export function act(k: Kitchen, p: Holder, stationId: string, shop: Shop) {
  const st = shop.layout.find(s => s.id === stationId);
  if (k.over || !st || !reaches(p.x, p.y, st)) return;

  if (st.kind === "table") {
    const t = k.tables[st.id];
    if (!t) return;
    const guest = GUESTS[t.guest];
    if (t.state === "order") {  // 何か持っていても注文は取れる
      // 団体客の注文数は人数で変える
      const count = t.guest === "group" && (k.players ?? 2) >= 3 ? 4 : guest.dishes;
      t.dishes = Array.from({ length: count }, () => chooseDish(k, shop));
      const steps = t.dishes.reduce((n, d) => n + Math.max(0, DISHES[d].at.length - 2), 0);
      set(t, "wait", k.clock, FOOD_PATIENCE * guest.patience + EXTRA_DISH_MS * (count - 1) + STEP_MS * steps);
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
      if (t.guest === "group") k.sum.rep += 3;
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
  const proc = PROCESS[st.kind];
  if (proc?.type === "tap") {  // まな板・ミキサー: 置いて、手ぶらで連打
    if (!s.item && p.hold && proc.map[p.hold]) put();
    else if (s.item && !p.hold) {
      if (!proc.map[s.item]) take();
      else if (++s.cuts >= CUTS) { s.item = proc.map[s.item]; s.cuts = 0; }
    }
    return;
  }
  if (proc) {  // 加熱する設備: 生のうちに取り出すと最初から
    if (!s.item && p.hold && proc.map[p.hold]) { put(); s.since = k.clock; }
    else if (s.item && !p.hold) { p.q = k.clock - s.since <= PERFECT_MS ? (s.q ?? 2) : 1; p.hold = cookedItem(k, s); s.item = null; }
    return;
  }
  if (INGREDIENTS.includes(st.kind)) {
    const give: Item = st.kind === "patty" ? "raw" : st.kind, stock: Ingredient = st.kind;
    // 取ると在庫が減り、そのまま戻すと在庫も戻る
    if (!p.hold) { if ((shop.stock[stock] ?? 0) > 0) { shop.stock[stock]--; p.hold = give; p.q = 2; } }
    else if (p.hold === give) { shop.stock[stock]++; p.hold = null; }
    return;
  }
  switch (st.kind) {
    case "soup":
      // 基本メニュー: 在庫を使わず、3回の操作で完成
      if (!p.hold && ++s.cuts >= 3) { s.cuts = 0; p.hold = "soup"; p.q = 2; }
      break;
    case "plate":
      if (s.item === "burger" && p.hold === "cheese" && unlocked(shop, "cheeseburger")) { s.item = "cheeseburger"; p.hold = null; }
      else if (s.item) { if (!p.hold) take(); }
      else if (p.hold) {
        const next = [...s.parts, p.hold];
        const id = !s.parts.includes(p.hold) && Object.keys(DISHES).find(d => unlocked(shop, d) && DISHES[d].parts && next.every(x => DISHES[d].parts!.includes(x)));
        if (!id) return;
        // 出来栄えは、いちばん悪い材料に合わせる
        s.q = Math.min(s.parts.length ? (s.q ?? 2) : 2, p.q ?? 2);
        s.parts = next; p.hold = null;
        if (DISHES[id].parts!.length === next.length) { s.parts = []; s.item = DISHES[id].makes ?? id; }
      } else if (s.parts.length) {  // 手ぶらなら載せた材料を1つ戻す
        p.hold = s.parts.pop()!; p.q = s.q;
      }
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
      const timed = PROCESS[s.kind]?.type === "time" && !!s.item;
      return [id, {
        item: timed ? cookedItem(k, s) : s.item, parts: s.parts, cuts: s.cuts,
        sec: timed ? Math.max(0, Math.ceil((COOK_MS - (k.clock - s.since)) / 1000)) : 0,
      }];
    })),
    tables: Object.fromEntries(Object.entries(k.tables).map(([id, t]) => {
      const limit = t.state === "order" || t.state === "wait" ? t.limit : 0;
      return [id, { state: t.state, dishes: t.dishes, guest: t.guest, sec: limit ? Math.max(0, Math.ceil((limit - (k.clock - t.since)) / 1000)) : 0 }];
    })),
  };
}
