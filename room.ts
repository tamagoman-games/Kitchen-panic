// ルームのルール本体。Cloudflareに依存しないので単体でテストできる。
import { SPEED, RANKS, DISHES, BOX_NAME, available, unlocked, equipLimit, EQUIPMENT, ZONE_PRICE, mapCols, layoutOk, COST, LOT, STOCK_MAX, INGREDIENTS, blocked, newShop, type Ingredient, type Item, type Kind, type Station, type RoomView, type Shop } from "./shared";
import { endOfDay, FARM_PRICE, FARM_RANK } from "./season";
import { act, finish, kitchenView, newKitchen, update, type Kitchen } from "./kitchen";

export const CONTINUE_AFTER = 30_000;  // 仕様: 切断30秒後に「続行」
export const LOBBY_DROP = 60_000;      // 仮値: 準備中に切断した人を外すまで
const SPAWN: [number, number][] = [[1.5,1.5],[2.5,1.5],[1.5,2.5],[2.5,2.5]];

export interface Player {
  id: string; token: string; name: string; x: number; y: number;
  ready: boolean; connected: boolean; excluded: boolean;
  lostAt: number; movedAt: number; budget: number; hold: Item | null; q?: number;
}
export interface State {
  code: string; phase: "lobby" | "playing" | "result"; day: number; short: boolean;
  players: Player[]; pausedAt: number | null; consents: string[]; kitchen: Kitchen;
  key: string; shop: Shop; backup: Shop | null;
  vote: { action: string; by: string[] } | null;
}

export class RoomCore {
  constructor(public s: State) {
    // 段階4で保存した店に、配置の情報を補う
    const base = newShop();
    for (const shop of [s.shop, s.backup]) if (shop) {
      shop.layout ??= base.layout; shop.zones ??= 0; shop.nextId ??= base.nextId;
      shop.rank ??= 1; shop.rep ??= 50; shop.total ??= 0; shop.stock.tomato ??= 0; shop.stock.cheese ??= 0; shop.farm ??= false; shop.unlocked ??= [];
      for (const i of INGREDIENTS) shop.stock[i] ??= 0;
      // 廃止した冷蔵庫・冷凍庫は撤去して、代金を全額返す
      const removed: Record<string, number> = { fridge: 1000, freezer: 1500 };
      for (const q of shop.layout) shop.money += removed[q.kind as string] ?? 0;
      shop.layout = shop.layout.filter(q => !((q.kind as string) in removed));
    }
    // 前の版の営業途中・集計は、準備からやり直す
    if (s.kitchen?.sum?.rep === undefined || Object.values(s.kitchen.slots).some(q => !q.kind)) { if (s.backup) s.shop = s.backup; s.kitchen = newKitchen(); s.phase = "lobby"; s.pausedAt = null; }
    s.vote ??= null;
  }
  static create(code: string, key = "") { return new RoomCore({ code, key, shop: newShop(), backup: null, vote: null, phase: "lobby", day: 1, short: false, players: [], pausedAt: null, consents: [], kitchen: newKitchen() }); }
  private get(id: string) { return this.s.players.find(p => p.id === id); }
  get paused() { return this.s.pausedAt !== null; }

  join(token: string, alt: string, name: string, now: number): { id: string } | { error: string } {
    let p = this.s.players.find(q => q.token === token)
         ?? this.s.players.find(q => !q.connected && alt !== "" && q.token === alt);
    if (p) {
      p.token = token; p.connected = true; p.excluded = false; p.movedAt = now; p.budget = 0;
    } else {
      if (this.s.phase === "playing") return { error: "営業中は参加できません" };
      if (this.s.players.length >= 4) return { error: "このルームは満員です(4人まで)" };
      const used = new Set(this.s.players.map(q => q.id));
      const n = [0,1,2,3].find(i => !used.has("p" + i))!;
      p = { id: "p" + n, token, name: name.trim().slice(0, 8) || `プレイヤー${n + 1}`,
            x: SPAWN[n][0], y: SPAWN[n][1], ready: false, connected: true, excluded: false,
            lostAt: 0, movedAt: now, budget: 0, hold: null };
      this.s.players.push(p);
    }
    this.refresh(now);
    return { id: p.id };
  }

  disconnect(id: string, now: number) {
    const p = this.get(id);
    if (!p || !p.connected) return;
    this.tick(now);
    p.connected = false; p.ready = false; p.lostAt = now;
    // 停止中にさらに切断したら、30秒と同意を数え直す
    if (this.paused) { this.s.pausedAt = now; this.s.consents = []; }
    this.refresh(now);
  }

  private refresh(now: number) {
    const missing = this.s.phase === "playing" && this.s.players.some(p => !p.connected && !p.excluded);
    if (missing) this.s.pausedAt ??= now;
    else { this.s.pausedAt = null; this.s.consents = []; }
  }

  setReady(id: string, ready: boolean, now: number) {
    const p = this.get(id);
    if (!p || this.s.phase !== "lobby") return;
    p.ready = ready;
    this.maybeStart(now);
  }

  private maybeStart(now: number) {
    if (this.s.phase !== "lobby") return;
    const all = this.s.players;
    if (all.length >= 2 && all.every(q => q.connected && q.ready)) {
      this.s.phase = "playing";
      this.checkUnlocks();
      this.s.kitchen = newKitchen(this.s.short ? 180_000 : 300_000, all.length, this.s.shop.layout, this.s.shop.rank, this.s.day);
      this.s.vote = null; this.s.kitchen.last = now;
      this.s.backup = structuredClone(this.s.shop);  // 中断時に戻す用
      for (const q of all) q.hold = null;
      this.refresh(now);
    }
  }

  canContinue(now: number) {
    // 残り1人での続行は未決定のため、2人以上のときだけ
    return this.paused && now - this.s.pausedAt! >= CONTINUE_AFTER
      && this.s.players.filter(p => p.connected).length >= 2;
  }

  consent(id: string, now: number) {
    if (!this.get(id)?.connected || !this.canContinue(now)) return;
    if (!this.s.consents.includes(id)) this.s.consents.push(id);
    if (this.s.players.filter(p => p.connected).every(p => this.s.consents.includes(p.id))) {
      for (const p of this.s.players) if (!p.connected) p.excluded = true;
      this.refresh(now);
    }
  }

  end() {  // 営業の打ち切り(確認用)
    if (this.s.phase !== "playing" || this.paused) return;
    finish(this.s.kitchen); this.close();
  }

  private close() {  // 集計へ。戻っていない人は参加者から外す
    this.s.phase = "result";
    const shop = this.s.shop, sum = this.s.kitchen.sum;
    shop.money += sum.sales; shop.total += sum.sales;
    shop.rep = Math.max(0, Math.min(100, shop.rep + sum.rep));
    // ランクは1日に1段階まで
    Object.assign(sum, endOfDay(shop));
    const next = RANKS[shop.rank];
    if (next && shop.total >= next.total && shop.rep >= next.rep && shop.zones >= next.zones) { shop.rank++; sum.rankUp = true; }
    sum.newDishes = this.checkUnlocks();
    this.s.backup = null;
    this.s.players = this.s.players.filter(p => p.connected);
    for (const p of this.s.players) { p.ready = false; p.excluded = false; p.hold = null; }
    this.refresh(0);
  }

  nextDay() {
    if (this.s.phase !== "result") return;
    this.s.phase = "lobby"; this.s.day++; this.s.kitchen = newKitchen(); this.s.shop.spent = 0;
  }

  buy(item: string, lot: unknown = LOT) {  // 仕入れは準備中だけ。上限は99個、所持金はマイナスにしない
    const i = INGREDIENTS.find(x => x === item) as Ingredient | undefined, shop = this.s.shop;
    if (this.s.phase !== "lobby" || !i || !available(shop, i)) return;
    const n = Math.min(lot === 20 ? 20 : LOT, STOCK_MAX - shop.stock[i]);
    if (n <= 0 || shop.money < COST[i] * n) return;
    shop.money -= COST[i] * n; shop.spent += COST[i] * n;
    shop.stock[i] += n; shop.boughtDay[i] = this.s.day;
  }

  // 条件を満たした料理を解放し(戻らない)、必要な食材の箱を置く
  private checkUnlocks(): string[] {
    const shop = this.s.shop, fresh: string[] = [];
    for (const [id, d] of Object.entries(DISHES)) {
      const o = d.open;
      if (!o || shop.unlocked.includes(id) || shop.total < o.total || shop.rep < (o.rep ?? 0) || this.s.day < (o.day ?? 0) || shop.zones < (o.zones ?? 0)) continue;
      shop.unlocked.push(id); fresh.push(id);
    }
    // 箱は自動で置き、最初の5個は無料
    for (const kind of INGREDIENTS) {
      if (!available(shop, kind) || shop.layout.some(s => s.kind === kind)) continue;
      const box = this.freeSpot({ id: kind, kind, name: BOX_NAME(kind), x: 0, y: 0 });
      if (box) { shop.layout = [...shop.layout, box]; shop.stock[kind] += 5; }
    }
    return fresh;
  }
  private freeSpot(base: Station): Station | null {
    for (let y = 0; y < 9; y++) for (let x = mapCols(this.s.shop) - 1; x >= 0; x--) {
      const s = { ...base, x, y };
      if (this.fits([...this.s.shop.layout, s], s)) return s;
    }
    return null;
  }

  private editable(id: string) { return this.s.phase === "lobby" && !!this.get(id)?.connected; }
  private changed() { for (const p of this.s.players) p.ready = false; }
  // 置いても全設備に届き、誰にも重ならないか
  private fits(layout: Station[], s: Station) {
    return layoutOk(layout, mapCols(this.s.shop))
      && !this.s.players.some(p => p.x + 0.32 > s.x && p.x - 0.32 < s.x + 1 && p.y + 0.32 > s.y && p.y - 0.32 < s.y + 1);
  }

  moveStation(id: string, station: string, x: number, y: number) {
    const shop = this.s.shop, old = shop.layout.find(s => s.id === station);
    if (!this.editable(id) || !old) return;
    const moved = { ...old, x, y }, next = shop.layout.map(s => s === old ? moved : s);
    if (this.fits(next, moved)) { shop.layout = next; this.changed(); }
  }

  rotate(id: string, station: string) {
    const s = this.s.shop.layout.find(q => q.id === station);
    if (this.editable(id) && s) s.rot = ((s.rot ?? 0) + 1) % 4;
  }

  buyEquipment(id: string, kind: string) {
    const shop = this.s.shop, eq = Object.hasOwn(EQUIPMENT, kind) ? EQUIPMENT[kind as Kind] : undefined;
    if (!this.editable(id) || !eq || shop.money < eq.price) return;
    if (shop.layout.filter(s => s.kind === kind).length >= equipLimit(kind, shop.zones)) return;
    const n = shop.nextId, name = kind === "table"
      ? `客席${1 + Math.max(0, ...shop.layout.filter(s => s.kind === "table").map(s => Number(s.name.slice(2)) || 0))}` : eq.name;
    // 広げた区画(右側)の空きから先に置く
    for (let x = mapCols(shop) - 1; x >= 0; x--) for (let y = 1; y < 9; y += 1) {
      const s: Station = { id: `e${n}`, kind: kind as Kind, name, x, y };
      const next = [...shop.layout, s];
      if (!this.fits(next, s)) continue;
      shop.layout = next; shop.money -= eq.price; shop.spent += eq.price; shop.nextId++; this.changed();
      return;
    }
  }

  // 売却と区画解放は2人の同意で実行
  private agreed(id: string, action: string) {
    const v = this.s.vote?.action === action ? this.s.vote : { action, by: [] as string[] };
    if (!v.by.includes(id)) v.by.push(id);
    const ok = v.by.filter(p => this.get(p)?.connected).length >= 2;
    this.s.vote = ok ? null : v;
    return ok;
  }

  // 必須の設備は最後の1つを売れない(台だけは全部売れる)
  sell(id: string, station: string) {
    const shop = this.s.shop, s = shop.layout.find(q => q.id === station);
    if (!this.editable(id) || !s) return;
    const price = EQUIPMENT[s.kind]?.price;
    if (!price || (s.kind !== "counter" && shop.layout.filter(q => q.kind === s.kind).length <= 1)) return;
    if (!this.agreed(id, "sell:" + s.id)) return;
    shop.layout = shop.layout.filter(q => q !== s); shop.money += price / 2; this.changed();
  }

  buyFarm(id: string) {
    const shop = this.s.shop;
    if (!this.editable(id) || shop.farm || shop.rank < FARM_RANK || shop.money < FARM_PRICE) return;
    shop.money -= FARM_PRICE; shop.spent += FARM_PRICE; shop.farm = true; this.changed();
  }

  unlock(id: string) {
    const shop = this.s.shop, price = ZONE_PRICE[shop.zones];
    if (!this.editable(id) || !price || shop.money < price || !this.agreed(id, "unlock")) return;
    shop.money -= price; shop.spent += price; shop.zones++; this.changed();
  }

  // 誰も接続していない店を鍵で開き直す。営業途中だった日は開始前に戻す
  reopen(code: string) {
    if (this.s.phase === "playing" && this.s.backup) { this.s.shop = this.s.backup; this.s.kitchen = newKitchen(); this.s.phase = "lobby"; }
    this.nextDay();
    this.s.backup = null; this.s.code = code; this.s.players = []; this.s.vote = null; this.s.pausedAt = null; this.s.consents = [];
  }

  setShort(on: boolean) {
    if (this.s.phase !== "lobby") return;
    this.s.short = on;
    for (const p of this.s.players) p.ready = false;
  }

  leave(id: string) {
    if (this.s.phase !== "playing") this.s.players = this.s.players.filter(p => p.id !== id);
    this.maybeStart(Date.now());
  }

  // 移動をサーバー側で確認する。速すぎる移動と壁抜けは拒否
  move(id: string, x: number, y: number, now: number): boolean {
    const p = this.get(id);
    if (!p || !p.connected) return false;
    p.budget = Math.min(SPEED * 0.6, p.budget + Math.max(0, now - p.movedAt) / 1000 * SPEED * 1.25);
    p.movedAt = now;
    if (this.paused || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const dist = Math.hypot(x - p.x, y - p.y);
    if (dist > p.budget + 0.05) return false;
    const steps = Math.max(1, Math.ceil(dist / 0.1));
    for (let i = 1; i <= steps; i++)
      if (blocked(p.x + (x - p.x) * i / steps, p.y + (y - p.y) * i / steps, this.s.shop)) return false;
    p.budget = Math.max(0, p.budget - dist); p.x = x; p.y = y;
    return true;
  }

  act(id: string, station: string, now: number) {
    const p = this.get(id);
    if (!p?.connected || this.s.phase !== "playing" || this.paused) return;
    this.tick(now);
    act(this.s.kitchen, p, station, this.s.shop);
  }

  // 営業中は画面の秒数を更新する
  get running() { return this.s.phase === "playing"; }

  tick(now: number): boolean {
    if (this.s.phase === "playing") {
      // 一時停止中は調理の時計を進めない
      const k = this.s.kitchen;
      if (!this.paused) k.clock += Math.min(500, Math.max(0, now - k.last));
      k.last = now;
      if (this.paused) return false;
      update(k, this.s.shop.rank);
      if (!k.over) return false;
      this.close();
      return true;
    }
    const before = this.s.players.length;
    this.s.players = this.s.players.filter(p => p.connected || now - p.lostAt < LOBBY_DROP);
    if (before === this.s.players.length) return false;
    this.maybeStart(now);
    return true;
  }

  view(now: number): RoomView {
    return {
      code: this.s.code, phase: this.s.phase, paused: this.paused, day: this.s.day, short: this.s.short, shop: this.s.shop, vote: this.s.vote,
      continueIn: this.paused ? Math.max(0, Math.ceil((this.s.pausedAt! + CONTINUE_AFTER - now) / 1000)) : null,
      canContinue: this.canContinue(now), consents: this.s.consents,
      players: this.s.players.map(({ id, name, x, y, ready, connected, hold }) => ({ id, name, x, y, ready, connected, hold })),
      kitchen: kitchenView(this.s.kitchen),
    };
  }
}
