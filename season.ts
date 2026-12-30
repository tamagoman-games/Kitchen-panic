// 農場と曜日。数値はすべて仮。
import { GUESTS, STOCK_MAX, type Guest, type Ingredient, type Shop } from "./shared";

export const FARM_PRICE = 2500, FARM_RANK = 2, FARM_YIELD = 3;

// 閉店後: 農場の収穫を入れる(上限まで)
export function endOfDay(shop: Shop): { farmed: number } {
  let farmed = 0;
  if (shop.farm) for (const i of (shop.rank >= 2 ? ["lettuce", "tomato"] : ["lettuce"]) as Ingredient[]) {
    const n = Math.max(0, Math.min(FARM_YIELD, STOCK_MAX - shop.stock[i]));
    shop.stock[i] += n; farmed += n;
  }
  return { farmed };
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
