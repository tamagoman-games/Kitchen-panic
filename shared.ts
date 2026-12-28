// サーバーと画面で共通の定義(マップ・当たり判定)
export const COLS = 14, ROWS = 9, TILE = 64;
export const SPEED = 3.5;      // マス/秒
export const HALF = 0.32;      // キャラクターの半径(マス)
export const WALLS: [number, number][] = [[4,3],[5,3],[6,3],[9,5],[9,6],[10,5]];

export function blocked(x: number, y: number): boolean {
  if (x - HALF < 0 || y - HALF < 0 || x + HALF > COLS || y + HALF > ROWS) return true;
  return WALLS.some(([wx, wy]) => x + HALF > wx && x - HALF < wx + 1 && y + HALF > wy && y - HALF < wy + 1);
}

export interface PlayerView { id: string; name: string; x: number; y: number; ready: boolean; connected: boolean; }
export interface RoomView {
  code: string; phase: "lobby" | "playing"; paused: boolean;
  continueIn: number | null;   // 「続行」が押せるまでの秒数
  canContinue: boolean; consents: string[];
  players: PlayerView[];
}
