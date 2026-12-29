// サーバーと画面で共通の定義(マップ・当たり判定)
export const COLS = 14, ROWS = 9, TILE = 64;
export const SPEED = 3.5;      // マス/秒
export const HALF = 0.32;      // キャラクターの半径(マス)
export const REACH = 0.6;      // 操作が届く距離(マス)

export type Item = "bun" | "lettuce" | "cut" | "raw" | "cooked" | "burnt" | "burger" | "soup" | "tomato" | "tcut" | "cheese" | "salad" | "cheeseburger";
export const ITEM_NAME: Record<Item, string> = {
  bun: "パン", lettuce: "レタス", cut: "切レタス", raw: "生パティ", cooked: "焼パティ", burnt: "焦げ", burger: "バーガー", soup: "スープ",
  tomato: "トマト", tcut: "切トマト", cheese: "チーズ", salad: "サラダ", cheeseburger: "チーズバーガー",
};
export type Kind = "bun" | "lettuce" | "patty" | "board" | "stove" | "plate" | "counter" | "trash" | "table" | "soup" | "tomato" | "cheese" | "fridge" | "freezer";
export interface Station { id: string; kind: Kind; name: string; x: number; y: number; rot?: number; }
const st = (id: string, kind: Kind, name: string, x: number, y: number): Station => ({ id, kind, name, x, y });
export const defaultLayout = (): Station[] => [
  st("bun", "bun", "パン箱", 3, 0), st("lettuce", "lettuce", "野菜箱", 5, 0), st("patty", "patty", "肉箱", 7, 0),
  st("board", "board", "まな板", 9, 0), st("stove", "stove", "コンロ", 11, 0),
  st("c1", "counter", "台", 4, 4), st("c2", "counter", "台", 5, 4), st("c3", "counter", "台", 6, 4),
  st("plate", "plate", "盛付台", 8, 4), st("trash", "trash", "ゴミ箱", 0, 8), st("soup", "soup", "スープ鍋", 13, 0),
  st("t1", "table", "客席1", 12, 2), st("t2", "table", "客席2", 12, 5), st("t3", "table", "客席3", 10, 7),
];

// 区画と設備の値段(すべて仮)。区画は右へ4マスずつ広がる
export const ZONE_W = 4;
export const ZONE_PRICE = [2000, 4000];
export const mapCols = (shop: { zones: number }) => COLS + ZONE_W * shop.zones;
export const EQUIPMENT: Partial<Record<Kind, { name: string; price: number }>> = {
  stove: { name: "コンロ", price: 800 }, board: { name: "まな板", price: 400 }, table: { name: "客席", price: 500 },
  plate: { name: "盛付台", price: 300 }, counter: { name: "台", price: 100 },
  fridge: { name: "冷蔵庫", price: 1000 }, freezer: { name: "冷凍庫", price: 1500 },
};
export const SPAWN_TILES: [number, number][] = [[1, 1], [2, 1], [1, 2], [2, 2]];

// すべての設備に歩いて届くか(届かない配置は認めない)
export function layoutOk(layout: Station[], cols: number): boolean {
  const solid = new Set<string>();
  for (const s of layout) {
    const k = `${s.x},${s.y}`;
    if (!Number.isInteger(s.x) || !Number.isInteger(s.y) || s.x < 0 || s.y < 0 || s.x >= cols || s.y >= ROWS || solid.has(k)) return false;
    solid.add(k);
  }
  if (SPAWN_TILES.some(([x, y]) => solid.has(`${x},${y}`))) return false;
  const DIR = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const seen = new Set<string>(), queue: [number, number][] = [[1, 1]];
  while (queue.length) {
    const [x, y] = queue.pop()!, k = `${x},${y}`;
    if (x < 0 || y < 0 || x >= cols || y >= ROWS || solid.has(k) || seen.has(k)) continue;
    seen.add(k);
    for (const [dx, dy] of DIR) queue.push([x + dx, y + dy]);
  }
  return layout.every(s => DIR.some(([dx, dy]) => seen.has(`${s.x + dx},${s.y + dy}`)));
}

export function distance(x: number, y: number, s: Station): number {
  return Math.hypot(x - Math.max(s.x, Math.min(x, s.x + 1)), y - Math.max(s.y, Math.min(y, s.y + 1)));
}
export const reaches = (x: number, y: number, s: Station) => distance(x, y, s) <= REACH;

export function blocked(x: number, y: number, shop: { layout: Station[]; zones: number }): boolean {
  if (x - HALF < 0 || y - HALF < 0 || x + HALF > mapCols(shop) || y + HALF > ROWS) return true;
  return shop.layout.some(s => x + HALF > s.x && x - HALF < s.x + 1 && y + HALF > s.y && y - HALF < s.y + 1);
}

export interface SlotView { item: Item | null; parts: Item[]; cuts: number; sec: number; }
export type TableState = "empty" | "order" | "wait" | "eat" | "pay" | "dirty";
// 仕入れ(値段と量はすべて仮)
export type Ingredient = "bun" | "lettuce" | "patty" | "tomato" | "cheese";
export const INGREDIENTS: Ingredient[] = ["bun", "lettuce", "patty", "tomato", "cheese"];
export const INGREDIENT_NAME: Record<Ingredient, string> = { bun: "パン", lettuce: "レタス", patty: "パティ", tomato: "トマト", cheese: "チーズ" };
export const COST: Record<Ingredient, number> = { bun: 40, lettuce: 30, patty: 80, tomato: 40, cheese: 50 };
export const LOT = 5;
export type Dish = "burger" | "soup" | "salad" | "cheeseburger";
export const PRICE: Record<Dish, number> = { burger: 300, soup: 100, salad: 220, cheeseburger: 420 };
export const NEEDS: Record<Dish, Ingredient[]> = {
  burger: ["bun", "lettuce", "patty"], soup: [], salad: ["lettuce", "tomato"], cheeseburger: ["bun", "lettuce", "patty", "cheese"],
};
export const DISH_RANK: Record<Dish, number> = { burger: 1, soup: 1, salad: 2, cheeseburger: 3 };
export const INGREDIENT_RANK: Record<Ingredient, number> = { bun: 1, lettuce: 1, patty: 1, tomato: 2, cheese: 3 };
// ランク(名前と条件はすべて仮)。下がらない
export const RANKS = [
  { name: "小さな食堂", total: 0, rep: 0, zones: 0, unlock: "" },
  { name: "町の食堂", total: 800, rep: 55, zones: 0, unlock: "サラダ・家族連れ" },
  { name: "人気レストラン", total: 3000, rep: 65, zones: 0, unlock: "チーズバーガー・グルメ客" },
  { name: "名店", total: 7500, rep: 75, zones: 1, unlock: "来店がさらに増える" },
];
// 客層: patience は待てる時間の倍率、pay は支払いの倍率、dishes は注文数
export type Guest = "student" | "worker" | "family" | "gourmet";
export const GUESTS: Record<Guest, { name: string; rank: number; patience: number; pay: number; dishes: number }> = {
  student: { name: "学生", rank: 1, patience: 1, pay: 1, dishes: 1 },
  worker: { name: "会社員", rank: 1, patience: 0.75, pay: 1.2, dishes: 1 },
  family: { name: "家族連れ", rank: 2, patience: 1.25, pay: 1, dishes: 2 },
  gourmet: { name: "グルメ", rank: 3, patience: 1, pay: 1.5, dishes: 1 },
};
export interface Shop { money: number; stock: Record<Ingredient, number>; spent: number; boughtDay: Partial<Record<Ingredient, number>>; layout: Station[]; zones: number; nextId: number; rank: number; rep: number; total: number;
  farm: boolean; lots: Partial<Record<Ingredient, { n: number; left: number }[]>>; }
export const newShop = (): Shop => ({ money: 1000, stock: { bun: 5, lettuce: 5, patty: 5, tomato: 0, cheese: 0 }, rank: 1, rep: 50, total: 0, farm: false, lots: {}, spent: 0, boughtDay: {}, layout: defaultLayout(), zones: 0, nextId: 4 });

export interface Summary { sales: number; served: number; lost: number; happy: number; normal: number; unhappy: number; mistakes: number; perfect: number; rep: number; rankUp: boolean; spoiled: number; farmed: number; }
export interface KitchenView {
  remain: number; lastOrder: boolean; sum: Summary;
  slots: Record<string, SlotView>; tables: Record<string, { state: TableState; sec: number; dishes: Dish[]; guest: Guest }>;
}

export interface PlayerView { id: string; name: string; x: number; y: number; ready: boolean; connected: boolean; hold: Item | null; }
export interface RoomView {
  code: string; phase: "lobby" | "playing" | "result"; paused: boolean;
  day: number; short: boolean; shop: Shop;
  continueIn: number | null;   // 「続行」が押せるまでの秒数
  canContinue: boolean; consents: string[];
  players: PlayerView[];
  vote: { action: string; by: string[] } | null;
  kitchen: KitchenView;
}
