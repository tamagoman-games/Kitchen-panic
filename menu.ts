// 料理・食材・調理設備の定義。数値はすべて仮で、ここを直せば調整できる。
export type Ingredient = string; export type Dish = string; export type Item = string;
// [id, 名前, 1個の値段]
const ING: [string, string, number][] = [["bun","パン",40],["lettuce","レタス",30],["patty","パティ",80],["tomato","トマト",40],["cheese","チーズ",50],
  ["noodle","麺",50],["rice","米",30],["egg","卵",30],["potato","芋",30],["chicken","鶏肉",70],["flour","小麦粉",30],["milk","牛乳",40],["fruit","果物",50]];
export const INGREDIENTS = ING.map(i => i[0]);
export const INGREDIENT_NAME: Record<string, string> = Object.fromEntries(ING.map(i => [i[0], i[1]]));
export const COST: Record<string, number> = Object.fromEntries(ING.map(i => [i[0], i[2]]));
export const BOX_NAME = (i: string) => INGREDIENT_NAME[i] + "箱";

// 調理設備: time は待つ(焦げる)、tap は連打。map は「入れる物 → できる物」
export const PROCESS: Record<string, { type: "tap" | "time"; map: Record<string, string> }> = {
  board: { type: "tap", map: { lettuce: "cut", tomato: "tcut", potato: "cpotato", chicken: "cchicken", fruit: "cfruit" } },
  mixer: { type: "tap", map: { flour: "dough", milk: "cream", cfruit: "juice" } },
  stove: { type: "time", map: { raw: "cooked", egg: "omelet" } },
  boil: { type: "time", map: { noodle: "bnoodle", cpotato: "bpotato", egg: "boiledegg" } },
  fryer: { type: "time", map: { cpotato: "fries", cchicken: "karaage" } },
  oven: { type: "time", map: { rawpizza: "pizza", dough: "sponge" } },
  cooker: { type: "time", map: { rice: "meshi" } },
};

interface Def { name: string; price: number; uses: string[]; at: string[]; parts?: string[]; makes?: string; rank?: number;
  open?: { total: number; rep?: number; day?: number; zones?: number }; how: string; }
export const DISHES: Record<string, Def> = {
  burger: { name: "バーガー", price: 300, rank: 1, uses: ["bun","lettuce","patty"], at: ["board","stove","plate"], parts: ["bun","cut","cooked"], how: "パン+切レタス+焼パティを盛付台" },
  soup: { name: "スープ", price: 100, rank: 1, uses: [], at: ["soup"], how: "鍋を3回" },
  salad: { name: "サラダ", price: 220, rank: 2, uses: ["lettuce","tomato"], at: ["board","plate"], parts: ["cut","tcut"], how: "切レタス+切トマトを盛付台" },
  cheeseburger: { name: "チーズバーガー", price: 420, rank: 3, uses: ["bun","lettuce","patty","cheese"], at: ["board","stove","plate"], how: "バーガーにチーズ" },
  fries: { name: "ポテト", price: 200, uses: ["potato"], at: ["board","fryer"], open: { total: 500 }, how: "芋を切る→フライヤー" },
  juice: { name: "ジュース", price: 220, uses: ["fruit"], at: ["board","mixer"], open: { total: 1000, day: 2 }, how: "果物を切る→ミキサー" },
  pasta: { name: "パスタ", price: 350, uses: ["noodle","tomato"], at: ["boil","board","plate"], parts: ["bnoodle","tcut"], open: { total: 1800, rep: 52 }, how: "麺をゆでる+切トマトを盛付台" },
  karaage: { name: "唐揚げ", price: 320, uses: ["chicken"], at: ["board","fryer"], open: { total: 3000, day: 3 }, how: "鶏肉を切る→フライヤー" },
  omurice: { name: "オムライス", price: 450, uses: ["rice","egg"], at: ["cooker","stove","plate"], parts: ["meshi","omelet"], open: { total: 4500, rep: 58 }, how: "ご飯+焼いた卵を盛付台" },
  parfait: { name: "パフェ", price: 380, uses: ["milk","fruit"], at: ["mixer","board","plate"], parts: ["cream","cfruit"], open: { total: 6000, rep: 60 }, how: "牛乳を泡立て+切った果物を盛付台" },
  ramen: { name: "ラーメン", price: 520, uses: ["noodle","egg","patty"], at: ["boil","stove","plate"], parts: ["bnoodle","boiledegg","cooked"], open: { total: 8000, day: 5 }, how: "ゆで麺+ゆで卵+焼パティを盛付台" },
  curry: { name: "カレー", price: 500, uses: ["rice","potato","patty"], at: ["cooker","board","boil","stove","plate"], parts: ["meshi","bpotato","cooked"], open: { total: 10000, rep: 65 }, how: "ご飯+切ってゆでた芋+焼パティを盛付台" },
  pizza: { name: "ピザ", price: 600, uses: ["flour","tomato","cheese"], at: ["mixer","board","plate","oven"], parts: ["dough","tcut","cheese"], makes: "rawpizza", open: { total: 13000, rep: 65, zones: 1 }, how: "小麦粉を混ぜる+切トマト+チーズを盛付台→オーブン" },
  cake: { name: "ケーキ", price: 550, uses: ["flour","milk"], at: ["mixer","oven","plate"], parts: ["sponge","cream"], open: { total: 16000, rep: 70, day: 8 }, how: "生地を焼く+泡立てた牛乳を盛付台" },
};
export const PRICE: Record<string, number> = Object.fromEntries(Object.entries(DISHES).map(([k, d]) => [k, d.price]));

type ShopLike = { rank: number; unlocked: string[]; stock: Record<string, number>; layout: { kind: string }[] };
export const unlocked = (s: ShopLike, d: string) => DISHES[d].rank ? s.rank >= DISHES[d].rank! : s.unlocked.includes(d);
export const available = (s: ShopLike, i: string) => Object.keys(DISHES).some(d => unlocked(s, d) && DISHES[d].uses.includes(i));
export const missing = (s: ShopLike, d: string) => DISHES[d].at.filter(k => !s.layout.some(q => q.kind === k));
export const canMake = (s: ShopLike, d: string) => unlocked(s, d) && !missing(s, d).length && DISHES[d].uses.every(i => (s.stock[i] ?? 0) > 0);

export const ITEM_NAME: Record<string, string> = { ...INGREDIENT_NAME, ...Object.fromEntries(Object.entries(DISHES).map(([k, d]) => [k, d.name])),
  cut: "切レタス", tcut: "切トマト", raw: "生パティ", cooked: "焼パティ", burnt: "焦げ", patty: "パティ",
  cpotato: "切った芋", cchicken: "切った鶏肉", cfruit: "切った果物", dough: "生地", cream: "クリーム", omelet: "焼き卵",
  bnoodle: "ゆで麺", bpotato: "ゆで芋", boiledegg: "ゆで卵", meshi: "ご飯", sponge: "スポンジ", rawpizza: "焼く前ピザ" };
