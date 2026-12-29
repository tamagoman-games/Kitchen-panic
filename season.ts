// 段階7: 鮮度・農場・曜日。数値はすべて仮。
import { INGREDIENTS, GUESTS, type Guest, type Ingredient, type Shop } from "./shared";

export const SHELF: Record<Ingredient, number> = { bun: 3, lettuce: 2, patty: 2, tomato: 2, cheese: 3 };  // 営業日
export const COLD: Record<Ingredient, "fridge" | "freezer"> = { bun: "freezer", patty: "freezer", lettuce: "fridge", tomato: "fridge", cheese: "fridge" };
export const FARM_PRICE = 2500, FARM_RANK = 2, FARM_YIELD = 3;

// 冷蔵庫・冷凍庫があると傷む速さが半分になる
const rate = (shop: Shop, i: Ingredient) => shop.layout.some(s => s.kind === COLD[i]) ? 0.5 : 1;

// 在庫の数と、古さの記録を合わせる(使った分は古いものから減らす)
export function reconcile(shop: Shop) {
  for (const i of INGREDIENTS) {
    const lots = (shop.lots[i] ??= []);
    lots.sort((a, b) => a.left - b.left);
    let diff = (shop.stock[i] ?? 0) - lots.reduce((n, l) => n + l.n, 0);
    if (diff > 0) lots.push({ n: diff, left: SHELF[i] });
    while (diff < 0 && lots.length) { const used = Math.min(lots[0].n, -diff); lots[0].n -= used; diff += used; if (!lots[0].n) lots.shift(); }
  }
}

// 閉店後: 傷んだものを捨て、農場の収穫を入れる
export function endOfDay(shop: Shop): { spoiled: number; farmed: number } {
  reconcile(shop);
  let spoiled = 0, farmed = 0;
  for (const i of INGREDIENTS) {
    for (const l of shop.lots[i]!) l.left -= rate(shop, i);
    const bad = shop.lots[i]!.filter(l => l.left <= 0).reduce((n, l) => n + l.n, 0);
    shop.lots[i] = shop.lots[i]!.filter(l => l.left > 0);
    shop.stock[i] -= bad; spoiled += bad;
  }
  if (shop.farm) for (const i of (shop.rank >= 2 ? ["lettuce", "tomato"] : ["lettuce"]) as Ingredient[]) { shop.stock[i] += FARM_YIELD; farmed += FARM_YIELD; }
  reconcile(shop);
  return { spoiled, farmed };
}

// 一番早く傷むものが、あと何日もつか
export function daysLeft(shop: Shop, i: Ingredient): number | null {
  const lots = shop.lots[i] ?? [];
  return lots.length ? Math.ceil(Math.min(...lots.map(l => l.left)) / rate(shop, i)) : null;
}

export function today(day: number, rank: number) {
  const week = "月火水木金土日"[(day - 1) % 7];
  const mix = (Object.keys(GUESTS) as Guest[]).filter(g => GUESTS[g].rank <= rank);
  let crowd = 1, note = "いつもの日";
  if (week === "金") { crowd = 1.1; mix.push("worker"); note = "会社員が多め"; }
  if (week === "土" || week === "日") { crowd = 1.25; mix.push(mix.includes("family") ? "family" : "student"); note = mix.includes("family") ? "混雑・家族連れが多め" : "混雑・学生が多め"; }
  if (day % 10 === 0) { crowd = 1.4; note = "お祭りで大混雑"; }
  return { week, mix, crowd, note };
}
