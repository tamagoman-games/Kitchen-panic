import * as Phaser from "phaser";
import { IMAGE_KEYS } from "./keys";
import { today, FARM_PRICE, FARM_RANK } from "./season";
import { RANKS, GUESTS, DISHES, PROCESS, available, unlocked, missing, equipLimit, ROWS, TILE, SPEED, EQUIPMENT, ZONE_PRICE, mapCols, ITEM_NAME, blocked, distance, reaches, INGREDIENTS, INGREDIENT_NAME, COST, LOT, STOCK_MAX, type RoomView, type Station, type Kind } from "./shared";

const $ = (id: string) => document.getElementById(id)!;
const addButton = (id: string, box: string, before?: string) => {
  const b = document.createElement("button"); b.id = id;
  $(box).insertBefore(b, before ? $(before) : null);
};
for (const i of INGREDIENTS) addButton("buy-" + i, "buys", "farm");
for (const kind of Object.keys(EQUIPMENT)) addButton("eq-" + kind, "editBar", "rotate90");
const input = (id: string) => $(id) as HTMLInputElement;

let ws: WebSocket | null = null;
let code = "", myId = "", room: RoomView | null = null;
let me = { x: 1.5, y: 1.5 }, lastRecv = 0, synced = false;
const keys = new Set<string>();
const stick = { x: 0, y: 0 };
let target: Station | null = null;
let lot = 5;  // まとめ買いの個数
const PC = matchMedia("(hover: hover) and (pointer: fine)").matches;
let follow = true;  // 自分を追いかけて拡大
let editing = false;
let selected = "";

// ---- 保存(使えない環境でも動くようにする) ----
function load(store: "session" | "local", key: string) {
  try { return (store === "session" ? sessionStorage : localStorage).getItem(key) ?? ""; } catch { return ""; }
}
function keep(store: "session" | "local", key: string, v: string) {
  try { (store === "session" ? sessionStorage : localStorage).setItem(key, v); } catch { /* 保存なしで続行 */ }
}
const newToken = () => [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, "0")).join("");
let token = "", alt = "";

// ---- 接続 ----
function connect() {
  if (!code) return;
  const old = ws; ws = null; old?.close();
  synced = false;
  const sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?code=${code}`);
  ws = sock; lastRecv = Date.now();
  sock.onopen = () => sock.send(JSON.stringify({ t: "join", code, token, alt, name: input("name").value }));
  sock.onmessage = e => {
    if (sock !== ws) return;
    lastRecv = Date.now();
    const m = JSON.parse(e.data);
    if (m.t === "welcome") {
      myId = m.id; keep("local", "kp-shopkey", m.key); input("shopKey").value = m.key; keep("session", "kp-" + code, token); keep("local", "kp-" + code, token);
      history.replaceState(null, "", "?room=" + code);
      $("title").hidden = true; $("game").hidden = false;
    } else if (m.t === "state") {
      room = m.room;
      const mine = room!.players.find(p => p.id === myId);
      if (mine && !synced) { me = { x: mine.x, y: mine.y }; synced = true; }
      render();
    } else if (m.t === "fix") me = { x: m.x, y: m.y };
    else if (m.t === "error") backToTitle(m.message);
  };
  sock.onclose = ev => {
    if (sock !== ws) return;
    ws = null; synced = false;
    if (ev.code === 4000) return backToTitle("別の画面で接続されました");
    if (code) { $("status").textContent = "再接続しています…"; setTimeout(() => { if (!ws && code) connect(); }, 1500); }
  };
}
const send = (m: object) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };

function backToTitle(message: string) {
  editing = false; selected = "";
  code = ""; room = null; const old = ws; ws = null; old?.close();
  history.replaceState(null, "", "/");
  $("title").hidden = false; $("game").hidden = true; $("error").textContent = message;
}

function enter(c: string) {
  if (!/^[A-Z2-9]{6}$/.test(c)) { $("error").textContent = "招待コードは6文字です"; return; }
  code = c; $("error").textContent = "";
  keep("local", "kp-name", input("name").value);
  const saved = load("session", "kp-" + c);
  token = saved || newToken();
  alt = load("local", "kp-" + c);  // タブを閉じて戻った場合の復帰用
  connect();
}

// ---- 画面表示 ----
function render() {
  if (!room) return;
  const mine = room.players.find(p => p.id === myId);
  $("code").textContent = room.code;
  const k = room.kitchen, clock = `${Math.floor(k.remain / 60)}:${String(k.remain % 60).padStart(2, "0")}`;
  $("status").textContent =
    room.phase === "lobby" ? `${room.day}日目 準備中` :
    room.phase === "result" ? `${room.day}日目 集計` :
    `${k.remain ? (k.lastOrder ? "受付終了 " : "残り ") + clock : "閉店作業"} 売上¥${k.sum.sales} 提供${k.sum.served}`;
  if (room.phase !== "lobby") { editing = false; selected = ""; }
  $("lobbyInfo").hidden = room.phase !== "lobby" || editing;
  $("edit").hidden = room.phase !== "lobby";
  $("edit").textContent = editing ? "配置を終える" : "配置換え";
  $("editBar").hidden = !editing;
  const shop = room.shop;
  $("money").textContent = `所持金 ¥${shop.money}`;
  const d = today(room.day, shop.rank);
  $("today").textContent = `${room.day}日目(${d.week}) ${d.note}`;
  const farm = $("farm") as HTMLButtonElement;
  farm.hidden = shop.rank < FARM_RANK;
  farm.textContent = shop.farm ? "農場あり(毎日収穫)" : `農場を作る ¥${FARM_PRICE}`;
  farm.disabled = shop.farm || shop.money < FARM_PRICE;
  const next = RANKS[shop.rank];
  $("rank").textContent = `ランク${shop.rank} ${RANKS[shop.rank - 1].name} / 評判${shop.rep}` + (next
    ? ` / 次: 累計売上 ${shop.total}/${next.total}・評判${next.rep}${next.zones ? "・区画1つ解放" : ""}` : "(最高ランク)");
  renderBook();
  for (const i of INGREDIENTS) {
    const b = $("buy-" + i) as HTMLButtonElement;
    const n = Math.min(lot, STOCK_MAX - shop.stock[i]);
    b.textContent = `${INGREDIENT_NAME[i]} ${shop.stock[i]} ` + (n > 0 ? `+${n} ¥${COST[i] * n}` : "(上限)");
    b.disabled = n <= 0 || shop.money < COST[i] * n;
    b.hidden = !available(shop, i);
  }
  // 画面外の客席もわかるように一覧で出す
  $("orders").hidden = room.phase !== "playing";
  $("orders").textContent = Object.entries(k.tables).filter(([, t]) => t.state !== "empty" && t.state !== "eat").map(([id, t]) =>
    `${room!.shop.layout.find(s => s.id === id)?.name ?? "客席"}:${t.state === "order" ? `${GUESTS[t.guest].name}の注文!` : t.state === "wait" ? `${t.dishes.map(d => ITEM_NAME[d]).join("と")}${t.sec}秒` : t.state === "pay" ? "会計" : "片付け"}`).join("  ") || "お客さん待ち";
  $("orders").textContent += `  |  在庫 ${INGREDIENTS.filter(i => available(shop, i)).map(i => INGREDIENT_NAME[i] + shop.stock[i]).join(" ")}`;
  $("length").textContent = room.short ? "営業時間: お試し3分" : "営業時間: 5分";
  $("result").hidden = room.phase !== "result";
  if (room.phase === "result") {
    const s = k.sum;
    $("resultText").textContent = [`${room.day}日目の結果`, `売上 ¥${s.sales}`, `提供 ${s.served}品(上出来 ${s.perfect}) / 帰った客 ${s.lost}組 / 注文ミス ${s.mistakes}`,
      `評判 ${shop.rep}(${s.rep >= 0 ? "+" : ""}${s.rep})`, ...(s.newDishes?.length ? [`新メニュー: ${s.newDishes.map(d => ITEM_NAME[d]).join("・")}`] : []), ...(s.rankUp ? [`★ランクアップ! ${RANKS[shop.rank - 1].name}(解放: ${RANKS[shop.rank - 1].unlock})`] : []),
      `満足 ${s.happy} ・ ふつう ${s.normal} ・ 不満 ${s.unhappy}`,
      `農場の収穫 ${s.farmed ?? 0}個`,
      `支出(仕入れ・設備) ¥${shop.spent} / 利益 ¥${s.sales - shop.spent}`, `所持金 ¥${shop.money}(保存済み)`].join("\n");
  }
  $("members").textContent = room.players.map(p =>
    `${p.name}${p.id === myId ? "(自分)" : ""}:${!p.connected ? "切断" : room!.phase === "playing" ? "接続中" : p.ready ? "準備OK" : "準備中"}`).join(" / ");
  renderEdit();
  $("ready").hidden = $("leave").hidden = $("length").hidden = $("copy").hidden = $("copyKey").hidden = room.phase !== "lobby";
  if (editing) for (const id of ["ready", "leave", "length", "copy", "copyKey", "view"]) $(id).hidden = true;
  else $("view").hidden = false;
  if ($("stick").hidden) { pointer = null; stick.x = stick.y = 0; $("knob").style.transform = ""; }
  if (room.phase === "lobby" && room.players.length < 2) $("members").textContent += "(開始は2人以上)";
  $("ready").textContent = mine?.ready ? "準備をやめる" : "準備完了";
  $("end").hidden = room.phase !== "playing";
  $("act").hidden = $("stick").hidden = room.phase === "result" || editing;
  if (room.phase !== "playing") $("act").hidden = true;
  $("pause").hidden = !room.paused;
  if (room.paused) {
    const lost = room.players.filter(p => !p.connected).map(p => p.name).join("、");
    $("pauseText").textContent = `${lost}さんの復帰を待っています…` + (room.continueIn ? ` ${room.continueIn}秒` : "");
    const connected = room.players.filter(p => p.connected).length;
    $("consent").hidden = !room.canContinue;
    $("consent").textContent = `残りのメンバーで続行(同意 ${room.consents.length}/${connected})`;
  }
}

function renderEdit() {
  if (!room || !editing) return;
  const shop = room.shop, sel = shop.layout.find(s => s.id === selected);
  $("editText").textContent = `所持金 ¥${shop.money} / ` + (sel ? `${sel.name}を選択中 → 空きマスをタップ` : "動かす設備をタップ");
  for (const [kind, eq] of Object.entries(EQUIPMENT)) {
    const b = $("eq-" + kind) as HTMLButtonElement;
    const own = shop.layout.filter(s => s.kind === kind).length, max = equipLimit(kind, shop.zones);
    b.textContent = `+${eq.name} ¥${eq.price} (${own}/${max})`; b.disabled = own >= max || shop.money < eq.price;
  }
  const votes = (a: string) => room!.vote?.action === a ? ` (同意${room!.vote.by.length}/2)` : "";
  const price = sel && EQUIPMENT[sel.kind]?.price;
  const sellable = !!sel && !!price && (sel.kind === "counter" || shop.layout.filter(s => s.kind === sel.kind).length > 1);
  $("rotate90").hidden = !sel;
  $("sell").hidden = !sellable;
  if (sellable) $("sell").textContent = `売る ¥${price! / 2}` + votes("sell:" + sel!.id);
  const zone = ZONE_PRICE[shop.zones];
  $("unlock").hidden = !zone;
  if (zone) { $("unlock").textContent = `区画を解放 ¥${zone}` + votes("unlock"); ($("unlock") as HTMLButtonElement).disabled = shop.money < zone; }
}

function tapTile(x: number, y: number) {
  if (!editing || !room) return;
  const hit = room.shop.layout.find(s => s.x === x && s.y === y);
  if (hit) selected = selected === hit.id ? "" : hit.id;
  else if (selected) send({ t: "moveStation", station: selected, x, y });
  renderEdit();
}

// レシピ帳: 解放済みの作り方と、足りない設備、次の解放条件
function renderBook() {
  const shop = room!.shop;
  $("bookText").textContent = ["注文を取る→料理を運ぶ→会計→片付け", "",
    ...Object.entries(DISHES).map(([id, d]) => {
      if (unlocked(shop, id)) {
        const lack = missing(shop, id).map(k => EQUIPMENT[k]?.name ?? k);
        return `◎${d.name} ¥${d.price}: ${d.how}${lack.length ? `(${lack.join("・")}が必要)` : ""}`;
      }
      const o = d.open;
      return `🔒${d.name}: ` + (o ? [`累計売上${o.total}`, o.rep ? `評判${o.rep}` : "", o.day ? `${o.day}日目` : "", o.zones ? "区画解放" : ""].filter(Boolean).join("・") : `ランク${d.rank}`);
    })].join("\n");
}

// ---- マップ ----
type Img = Phaser.GameObjects.Image;
type Spot = { base: Img; icons: Img[]; text: Phaser.GameObjects.Text };
class Kitchen extends Phaser.Scene {
  private chars = new Map<string, Phaser.GameObjects.Container>();
  private sentAt = 0;
  private sent = "";
  private spots = new Map<string, Spot>();
  private floor: Img[] = [];
  private under!: any;
  private mark!: any;
  private front!: any;
  private drawn = "";
  preload() {
    for (const k of IMAGE_KEYS) this.load.image(k, `/img/${k}.png`);
  }
  create() {
    this.under = this.add.graphics().setDepth(-1);
    this.front = this.add.graphics().setDepth(1.5);
    this.mark = this.add.rectangle(0, 0, TILE, TILE).setStrokeStyle(5, 0xffd400).setVisible(false).setDepth(5);
    this.input.on("pointerdown", (p: any) => tapTile(Math.floor(p.worldX / TILE), Math.floor(p.worldY / TILE)));
  }
  // 配置や区画が変わったときだけ描き直す
  private drawMap() {
    const shop = room!.shop, sig = JSON.stringify([shop.zones, shop.layout]);
    if (sig === this.drawn) return;
    this.drawn = sig;
    for (const f of this.floor) f.destroy();
    this.floor = [];
    // タイルの境目にすき間ができても暗い背景が見えないように、下地を塗ってタイルを少し重ねる
    this.under.clear().fillStyle(0xf6e2be).fillRect(0, 0, mapCols(shop) * TILE, ROWS * TILE);
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < mapCols(shop); x++)
      this.floor.push(this.add.image((x + 0.5) * TILE, (y + 0.5) * TILE, "floor").setDisplaySize(TILE + 2, TILE + 2).setDepth(0));
    for (const s of this.spots.values()) for (const o of [s.base, s.text, ...s.icons]) o.destroy();
    this.spots.clear();
    this.front.clear();
    for (const s of shop.layout) {
      const cx = (s.x + 0.5) * TILE, cy = (s.y + 0.5) * TILE;
      // 向き(正面)の目印。回転した設備だけに出す
      if (s.rot) {
        const [mx, my, mw, mh] = [[8, TILE - 7, TILE - 16, 4], [3, 8, 4, TILE - 16], [8, 3, TILE - 16, 4], [TILE - 7, 8, 4, TILE - 16]][s.rot];
        this.front.fillStyle(0xffb347).fillRect(s.x * TILE + mx, s.y * TILE + my, mw, mh);
      }
      this.spots.set(s.id, {
        base: this.add.image(cx, cy, "st_" + s.kind).setDisplaySize(TILE, TILE).setDepth(1),
        icons: [0, 1, 2, 3, 4].map(() => this.add.image(cx, cy, "floor").setVisible(false).setDepth(2)),
        text: this.add.text(cx, (s.y + 1) * TILE - 2, "", { resolution: 2, fontSize: "16px", color: "#fff", align: "center", stroke: "#5a3a2a", strokeThickness: 4 }).setOrigin(0.5, 1).setDepth(2.5),
      });
    }
  }
  // アイコンを [画像名, 横, 縦, 大きさ] の指定で並べる
  private icons(spot: Spot, list: [string, number, number, number][]) {
    spot.icons.forEach((img, i) => {
      const v = list[i];
      img.setVisible(!!v);
      if (v) img.setTexture(v[0]).setDisplaySize(v[3], v[3]).setPosition(spot.base.x + v[1], spot.base.y + v[2]);
    });
  }
  update(time: number, delta: number) {
    if (!room || !synced) return;
    this.drawMap();
    const shop = room.shop;
    let dx = stick.x + (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
    let dy = stick.y + (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0) - (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0);
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    if (!room.paused && !editing && len > 0.1) {
      const step = SPEED * Math.min(delta, 50) / 1000;
      if (!blocked(me.x + dx * step, me.y, shop)) me.x += dx * step;
      if (!blocked(me.x, me.y + dy * step, shop)) me.y += dy * step;
    }
    const pos = `${me.x.toFixed(3)},${me.y.toFixed(3)}`;
    if (time - this.sentAt > 66 && pos !== this.sent && !room.paused) {
      send({ t: "move", x: me.x, y: me.y }); this.sent = pos; this.sentAt = time;
    }
    // 届く中で一番近い場所を光らせる
    target = room.phase === "playing" && !room.paused
      ? shop.layout.filter(s => reaches(me.x, me.y, s)).sort((a, b) => distance(me.x, me.y, a) - distance(me.x, me.y, b))[0] ?? null
      : null;
    // 配置換えで自分の表示位置が設備に重なったら、サーバーの位置に戻す
    const own = room.players.find(p => p.id === myId);
    if (own && blocked(me.x, me.y, shop)) me = { x: own.x, y: own.y };
    const lit = editing ? shop.layout.find(s => s.id === selected) : target;
    this.mark.setVisible(!!lit);
    if (lit) this.mark.setPosition((lit.x + 0.5) * TILE, (lit.y + 0.5) * TILE);
    for (const s of shop.layout) {
      const v = room.kitchen.slots[s.id] ?? { item: null, parts: [], cuts: 0, sec: 0 };
      const spot = this.spots.get(s.id)!;
      let list: [string, number, number, number][] = [], text = "";
      if (v.item) list = [["item_" + v.item, 0, -6, TILE * 0.7]];
      else if (v.parts.length) list = v.parts.map((p, n) => ["item_" + p, (n - (v.parts.length - 1) / 2) * 20, -6, 30]);
      const proc = PROCESS[s.kind];
      if (s.kind === "soup" && v.cuts) text = `${v.cuts}/3`;
      else if (proc?.type === "tap" && v.cuts) text = `${v.cuts}/4`;
      else if (proc?.type === "time" && v.item) text = v.sec ? `${v.sec}秒` : v.item === "burnt" ? "焦げた" : "できた!";
      else if (proc && !v.item) text = s.name;
      const t = room.kitchen.tables[s.id];
      if (t && room.phase === "playing" && t.state !== "empty") {
        const guest = "guest_" + t.guest;
        if (t.state === "wait") {
          // 左に客、右に注文を2列で並べる
          list = [[guest, -20, -12, 32], ...t.dishes.map((d, n): [string, number, number, number] => ["item_" + d, 6 + (n % 2) * 22, -18 + Math.floor(n / 2) * 24, 24])];
          text = `${t.sec}`;
        } else if (t.state === "dirty") text = "片付け";
        else {
          list = [[guest, 0, -8, TILE * 0.7]];
          text = t.state === "order" ? `注文!${t.sec}` : t.state === "pay" ? "会計!" : "食事中";
        }
      }
      if (s.kind === "table" && !text) text = s.name;  // 上の注文一覧と対応させる
      this.icons(spot, list);
      if (spot.text.text !== text) spot.text.setText(text);
    }
    const alive = new Set(room.players.map(p => p.id));
    for (const [id, c] of this.chars) if (!alive.has(id)) { c.destroy(); this.chars.delete(id); }
    for (const p of room.players) {
      let c = this.chars.get(p.id);
      if (!c) {
        const body = this.add.image(0, -6, "chef_" + p.id[1]).setDisplaySize(TILE * 0.9, TILE * 0.9);
        const label = this.add.text(0, TILE * 0.45, "", { resolution: 2, fontSize: "16px", color: "#222", stroke: "#fff", strokeThickness: 4 }).setOrigin(0.5);
        const hold = this.add.image(0, -TILE * 0.6, "floor").setVisible(false);
        c = this.add.container(p.x * TILE, p.y * TILE, [body, label, hold]);
        c.setDepth(3);
        this.chars.set(p.id, c);
      }
      (c.list[1] as Phaser.GameObjects.Text).setText(p.name);
      const held = c.list[2] as Img;
      held.setVisible(!!p.hold);
      if (p.hold) held.setTexture("item_" + p.hold).setDisplaySize(36, 36);
      const t = p.id === myId ? me : p;
      const k = p.id === myId ? 1 : Math.min(1, delta / 80);  // 他の人は滑らかに追従
      c.x += (t.x * TILE - c.x) * k; c.y += (t.y * TILE - c.y) * k;
      c.alpha = p.connected ? 1 : 0.35;
    }
    // カメラ: 拡大時は横7マス×縦5.5マスが入る大きさで自分を追う
    const w = this.scale.width, h = this.scale.height, mw = mapCols(shop) * TILE, mh = ROWS * TILE;
    const fit = Math.min(w / mw, h / mh);
    const max = PC ? 1.5 : Infinity;  // PCの大きい画面では拡大しすぎない
    const zoom = follow && !editing ? Math.max(fit, Math.min(w / (7 * TILE), h / (5.5 * TILE), max)) : fit;
    const center = (pos: number, view: number, size: number) => view >= size ? size / 2 : Math.max(view / 2, Math.min(size - view / 2, pos));
    this.cameras.main.setZoom(zoom).centerOn(center(me.x * TILE, w / zoom, mw), center(me.y * TILE, h / zoom, mh));
  }
}
// 画面が隠れている(大きさ0の)状態で作ると真っ暗になるため、大きさが決まってから作る
let game: Phaser.Game | null = null;
function fitGame() {
  const w = Math.floor($("map").clientWidth), h = Math.floor($("map").clientHeight);
  if (w < 1 || h < 1) return;
  if (game) game.scale.resize(w, h);
  else game = new Phaser.Game({
    type: Phaser.CANVAS, parent: "map", width: w, height: h, scene: Kitchen, backgroundColor: "#2e2620",
    scale: { mode: Phaser.Scale.NONE }, input: { keyboard: false },
  });
}
new ResizeObserver(fitGame).observe($("map"));
// 不具合が起きたら画面に出す(原因を調べるため)
addEventListener("error", e => { $("oops").textContent = "エラー: " + e.message; $("oops").hidden = false; });

// ---- 操作 ----
const doAct = () => { if (target) { send({ t: "move", x: me.x, y: me.y }); send({ t: "act", station: target.id }); } };
// キーは位置(e.code)で判定する。日本語入力がオンでも動く
const press = (id: string) => { const b = $(id) as HTMLButtonElement; if (!b.hidden && !b.disabled && b.offsetParent !== null) b.click(); };
addEventListener("keydown", e => {
  if (e.ctrlKey || e.metaKey || e.altKey) { keys.clear(); return; }
  if (e.target instanceof HTMLInputElement) {
    if (e.key === "Enter" && !e.isComposing) press(e.target.id === "shopKey" ? "open" : e.target.id === "joinCode" ? "join" : "");
    return;
  }
  if ($("game").hidden) return;
  if (e.code === "Space" || e.code === "Enter" || e.code.startsWith("Arrow")) e.preventDefault();
  keys.add(e.code);
  if (e.repeat) return;
  if (e.code === "KeyE" || e.code === "Space") doAct();
  else if (e.code === "Enter") press($("result").hidden ? "ready" : "next");
  else if (e.code === "KeyV") press("view");
  else if (e.code === "KeyM") press("edit");
  else if (e.code === "KeyR" && editing && selected) press("rotate90");
  else if (e.code === "KeyB") press($("book").hidden ? "recipeBtn" : "bookClose");
  else if (e.code === "Escape") {
    if (!$("book").hidden) press("bookClose");
    else if (selected) { selected = ""; renderEdit(); }
    else if (editing) press("edit");
  }
});
// クリックしたボタンに残った選択で、Spaceが二重に効かないようにする
addEventListener("click", e => { if (e.target instanceof HTMLButtonElement) e.target.blur(); });
$("act").addEventListener("pointerdown", e => { e.preventDefault(); doAct(); });
addEventListener("keyup", e => keys.delete(e.code));
addEventListener("blur", () => keys.clear());

const pad = $("stick"), knob = $("knob");
let pointer: number | null = null;
function moveStick(e: PointerEvent) {
  if (e.pointerId !== pointer) return;
  const r = pad.getBoundingClientRect(), max = r.width / 2;
  let x = (e.clientX - r.left - max) / max, y = (e.clientY - r.top - max) / max;
  const len = Math.hypot(x, y); if (len > 1) { x /= len; y /= len; }
  stick.x = x; stick.y = y;
  knob.style.transform = `translate(${x * max * 0.6}px, ${y * max * 0.6}px)`;
}
function releaseStick(e: PointerEvent) {
  if (e.pointerId !== pointer) return;
  pointer = null; stick.x = stick.y = 0; knob.style.transform = "";
}
pad.addEventListener("pointerdown", e => { pointer = e.pointerId; pad.setPointerCapture(pointer); moveStick(e); });
pad.addEventListener("pointermove", moveStick);
pad.addEventListener("pointerup", releaseStick);
pad.addEventListener("pointercancel", releaseStick);

async function openShop(url: string, body?: object) {
  try {
    const r = await fetch(url, { method: "POST", body: body ? JSON.stringify(body) : undefined });
    if (r.status === 404 || r.status === 400) { $("error").textContent = "その鍵のお店が見つかりません"; return; }
    if (!r.ok) throw new Error();
    const d = await r.json() as { code: string; key: string };
    keep("local", "kp-shopkey", d.key); input("shopKey").value = d.key;
    enter(d.code);
  } catch { $("error").textContent = "接続できませんでした"; }
}
$("create").onclick = () => {
  if (load("local", "kp-shopkey") && !confirm("この端末に保存した鍵は新しいお店の鍵に置き換わります。前の鍵をメモしましたか?")) return;
  openShop("/api/create");
};
$("open").onclick = () => openShop("/api/open", { key: input("shopKey").value.replace(/[\s-]/g, "").toUpperCase() });
$("edit").onclick = () => { editing = !editing; selected = ""; if (editing) send({ t: "ready", ready: false }); render(); };
$("lot").onclick = () => { lot = lot === 5 ? 20 : 5; $("lot").textContent = `まとめ買い ${lot}個`; render(); };
$("recipeBtn").onclick = () => { $("book").hidden = false; };
$("bookClose").onclick = () => { $("book").hidden = true; };
for (const kind of Object.keys(EQUIPMENT) as Kind[]) $("eq-" + kind).onclick = () => send({ t: "buyEq", kind });
$("rotate90").onclick = () => send({ t: "rotate", station: selected });
$("sell").onclick = () => send({ t: "sell", station: selected });
$("unlock").onclick = () => send({ t: "unlock" });
$("farm").onclick = () => send({ t: "farm" });
for (const i of INGREDIENTS) $("buy-" + i).onclick = () => send({ t: "buy", item: i, lot });
$("view").onclick = () => { follow = !follow; $("view").textContent = follow ? "全体を見る" : "拡大する"; };
$("copyKey").onclick = async () => {
  const key = load("local", "kp-shopkey") || input("shopKey").value;
  try { await navigator.clipboard.writeText(key); $("copyKey").textContent = "コピーしました"; }
  catch { prompt("この鍵をメモしてください", key); }
  setTimeout(() => ($("copyKey").textContent = "店の鍵をコピー"), 1500);
};
$("join").onclick = () => enter(input("joinCode").value.trim().toUpperCase());
$("ready").onclick = () => send({ t: "ready", ready: !room?.players.find(p => p.id === myId)?.ready });
$("consent").onclick = () => send({ t: "consent" });
// 確認ダイアログは通信が止まり切断扱いになるので、2回押しにする
let endArmed = false;
$("end").onclick = () => {
  if (endArmed) send({ t: "end" });
  endArmed = !endArmed;
  $("end").textContent = endArmed ? "もう一度で打ち切り" : "打ち切り";
  if (endArmed) setTimeout(() => { endArmed = false; $("end").textContent = "打ち切り"; }, 3000);
};
$("next").onclick = () => send({ t: "next" });
$("length").onclick = () => send({ t: "short", on: !room?.short });
$("leave").onclick = () => { send({ t: "leave" }); backToTitle(""); };
$("copy").onclick = async () => {
  const url = `${location.origin}/?room=${code}`;
  try { await navigator.clipboard.writeText(url); $("copy").textContent = "コピーしました"; }
  catch { prompt("このURLを送ってください", url); }
  setTimeout(() => ($("copy").textContent = "招待URLをコピー"), 1500);
};

// 生存確認と、アプリ切り替えから戻ったときの再接続
setInterval(() => {
  if (!code) return;
  if (ws && Date.now() - lastRecv > 6000) connect();
  else send({ t: "ping" });
}, 2000);
document.addEventListener("visibilitychange", () => {
  keys.clear();
  if (!document.hidden && code && (!ws || Date.now() - lastRecv > 3000)) connect();
});

input("name").value = load("local", "kp-name");
input("shopKey").value = load("local", "kp-shopkey");
const invited = new URLSearchParams(location.search).get("room");
if (invited) {
  input("joinCode").value = invited.toUpperCase();
  if (load("session", "kp-" + invited.toUpperCase())) enter(invited.toUpperCase());  // 再読み込みからの復帰
}
