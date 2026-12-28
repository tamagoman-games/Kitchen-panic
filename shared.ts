// サーバーと画面で共通の定義(マップ・当たり判定)
export const COLS = 14, ROWS = 9, TILE = 64;
export const SPEED = 3.5;      // マス/秒
export const HALF = 0.32;      // キャラクターの半径(マス)
export const REACH = 0.6;      // 操作が届く距離(マス)

export type Item = "bun" | "lettuce" | "cut" | "raw" | "cooked" | "burnt" | "burger";
export const ITEM_NAME: Record<Item, string> = {
  bun: "パン", lettuce: "レタス", cut: "切レタス", raw: "生パティ", cooked: "焼パティ", burnt: "焦げ", burger: "バーガー",
};
export type Kind = "bun" | "lettuce" | "patty" | "board" | "stove" | "plate" | "counter" | "trash" | "table";
export interface Station { id: string; kind: Kind; name: string; x: number; y: number; }
const st = (id: string, kind: Kind, name: string, x: number, y: number): Station => ({ id, kind, name, x, y });
export const STATIONS: Station[] = [
  st("bun", "bun", "パン箱", 3, 0), st("lettuce", "lettuce", "野菜箱", 5, 0), st("patty", "patty", "肉箱", 7, 0),
  st("board", "board", "まな板", 9, 0), st("stove", "stove", "コンロ", 11, 0),
  st("c1", "counter", "台", 4, 4), st("c2", "counter", "台", 5, 4), st("c3", "counter", "台", 6, 4),
  st("plate", "plate", "盛付台", 8, 4), st("trash", "trash", "ゴミ箱", 0, 8),
  st("t1", "table", "客席1", 12, 2), st("t2", "table", "客席2", 12, 5), st("t3", "table", "客席3", 10, 7),
];

export function distance(x: number, y: number, s: Station): number {
  return Math.hypot(x - Math.max(s.x, Math.min(x, s.x + 1)), y - Math.max(s.y, Math.min(y, s.y + 1)));
}
export const reaches = (x: number, y: number, s: Station) => distance(x, y, s) <= REACH;

export function blocked(x: number, y: number): boolean {
  if (x - HALF < 0 || y - HALF < 0 || x + HALF > COLS || y + HALF > ROWS) return true;
  return STATIONS.some(s => x + HALF > s.x && x - HALF < s.x + 1 && y + HALF > s.y && y - HALF < s.y + 1);
}

export interface SlotView { item: Item | null; parts: Item[]; cuts: number; sec: number; }
export type TableState = "empty" | "order" | "wait" | "eat" | "pay" | "dirty";
export interface Summary { sales: number; served: number; lost: number; happy: number; normal: number; unhappy: number; }
export interface KitchenView {
  remain: number; lastOrder: boolean; sum: Summary;
  slots: Record<string, SlotView>; tables: Record<string, { state: TableState; sec: number }>;
}

export interface PlayerView { id: string; name: string; x: number; y: number; ready: boolean; connected: boolean; hold: Item | null; }
export interface RoomView {
  code: string; phase: "lobby" | "playing" | "result"; paused: boolean;
  day: number; short: boolean;
  continueIn: number | null;   // 「続行」が押せるまでの秒数
  canContinue: boolean; consents: string[];
  players: PlayerView[];
  kitchen: KitchenView;
}
