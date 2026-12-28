// 段階2: 料理の最小ループ(ハンバーガー1品)。数値はすべて仮。
import { STATIONS, reaches, type Item, type KitchenView } from "./shared";

export const CUTS = 4;            // レタスを切るのに必要な回数
export const COOK_MS = 6000;      // 焼き上がり
export const BURN_MS = 12000;     // 焦げる
export const NEXT_ORDER_MS = 3000;

export interface Slot { item: Item | null; cuts: number; since: number; parts: Item[]; }
export interface Kitchen { clock: number; last: number; served: number; nextOrder: number; slots: Record<string, Slot>; }
export interface Holder { hold: Item | null; x: number; y: number; }

export function newKitchen(): Kitchen {
  return { clock: 0, last: 0, served: 0, nextOrder: 0,
    slots: Object.fromEntries(STATIONS.map(s => [s.id, { item: null, cuts: 0, since: 0, parts: [] }])) };
}
const PARTS: Item[] = ["bun", "cut", "cooked"];

export function stoveItem(k: Kitchen, s: Slot): Item | null {
  if (!s.item) return null;
  const t = k.clock - s.since;
  return t >= BURN_MS ? "burnt" : t >= COOK_MS ? "cooked" : "raw";
}

// 1回の「操作」。サーバーが1件ずつ順番に処理するので、同じ物を2人が取ることはない
export function act(k: Kitchen, p: Holder, stationId: string) {
  const st = STATIONS.find(s => s.id === stationId);
  if (!st || !reaches(p.x, p.y, st)) return;
  const s = k.slots[st.id];
  const take = () => { p.hold = s.item; s.item = null; s.cuts = 0; };
  const put = () => { s.item = p.hold; p.hold = null; };

  switch (st.kind) {
    case "bun": case "lettuce": case "patty": {
      const give: Item = st.kind === "patty" ? "raw" : st.kind;
      if (!p.hold) p.hold = give; else if (p.hold === give) p.hold = null;
      break;
    }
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
      if (p.hold) p.hold = null;
      else s.parts = [];
      break;
    case "table":
      if (p.hold === "burger" && k.clock >= k.nextOrder) {
        p.hold = null; k.served++; k.nextOrder = k.clock + NEXT_ORDER_MS;
      }
      break;
  }
}

export function kitchenView(k: Kitchen): KitchenView {
  return {
    served: k.served, ordering: k.clock >= k.nextOrder,
    slots: Object.fromEntries(Object.entries(k.slots).map(([id, s]) => {
      const stove = id === "stove";
      return [id, {
        item: stove ? stoveItem(k, s) : s.item, parts: s.parts, cuts: s.cuts,
        sec: stove && s.item ? Math.max(0, Math.ceil((COOK_MS - (k.clock - s.since)) / 1000)) : 0,
      }];
    })),
  };
}
