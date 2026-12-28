import * as Phaser from "phaser";
import { COLS, ROWS, TILE, SPEED, STATIONS, ITEM_NAME, blocked, distance, reaches, INGREDIENTS, INGREDIENT_NAME, COST, LOT, type RoomView, type Station } from "./shared";

const $ = (id: string) => document.getElementById(id)!;
const input = (id: string) => $(id) as HTMLInputElement;
const COLORS = [0xe8604c, 0x3f8fd2, 0x4caf6a, 0xe3a21a];

let ws: WebSocket | null = null;
let code = "", myId = "", room: RoomView | null = null;
let me = { x: 1.5, y: 1.5 }, lastRecv = 0, synced = false;
const keys = new Set<string>();
const stick = { x: 0, y: 0 };
let target: Station | null = null;
let follow = true;  // 自分を追いかけて拡大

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
  $("lobbyInfo").hidden = room.phase !== "lobby";
  const shop = room.shop;
  $("money").textContent = `所持金 ¥${shop.money}`;
  for (const i of INGREDIENTS) {
    const b = $("buy-" + i) as HTMLButtonElement;
    b.textContent = `${INGREDIENT_NAME[i]} ${shop.stock[i]} → +${LOT}(¥${COST[i] * LOT})`;
    b.disabled = shop.money < COST[i] * LOT;
  }
  // 画面外の客席もわかるように一覧で出す
  $("orders").hidden = room.phase !== "playing";
  $("orders").textContent = Object.entries(k.tables).filter(([, t]) => t.state !== "empty" && t.state !== "eat").map(([id, t]) =>
    `客席${id[1]}:${t.state === "order" ? "注文!" : t.state === "wait" ? `${ITEM_NAME[t.dish]}${t.sec}秒` : t.state === "pay" ? "会計" : "片付け"}`).join("  ") || "お客さん待ち";
  $("orders").textContent += `  |  在庫 パン${shop.stock.bun} レタス${shop.stock.lettuce} 肉${shop.stock.patty}`;
  $("length").textContent = room.short ? "営業時間: お試し3分" : "営業時間: 10分";
  $("result").hidden = room.phase !== "result";
  if (room.phase === "result") {
    const s = k.sum;
    $("resultText").textContent = [`${room.day}日目の結果`, `売上 ¥${s.sales}`, `提供 ${s.served}品 / 帰った客 ${s.lost}組`,
      `満足 ${s.happy} ・ ふつう ${s.normal} ・ 不満 ${s.unhappy}`,
      `仕入れ代 ¥${shop.spent} / 利益 ¥${s.sales - shop.spent}`, `所持金 ¥${shop.money}(保存済み)`].join("\n");
  }
  $("members").textContent = room.players.map(p =>
    `${p.name}${p.id === myId ? "(自分)" : ""}:${!p.connected ? "切断" : room!.phase === "playing" ? "接続中" : p.ready ? "準備OK" : "準備中"}`).join(" / ");
  $("ready").hidden = $("leave").hidden = $("length").hidden = $("copy").hidden = $("copyKey").hidden = room.phase !== "lobby";
  $("ready").textContent = mine?.ready ? "準備をやめる" : "準備完了";
  $("end").hidden = room.phase !== "playing";
  $("act").hidden = $("stick").hidden = room.phase === "result";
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

// ---- マップ ----
class Kitchen extends Phaser.Scene {
  private chars = new Map<string, Phaser.GameObjects.Container>();
  private sentAt = 0;
  private sent = "";
  private labels = new Map<string, Phaser.GameObjects.Text>();
  private mark!: any;
  create() {
    const g = this.add.graphics();
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++)
      g.fillStyle((x + y) % 2 ? 0xf3e3c3 : 0xf8ecd2).fillRect(x * TILE, y * TILE, TILE, TILE);
    for (const s of STATIONS) {
      g.fillStyle(s.kind === "table" ? 0xb5654a : s.kind === "stove" ? 0x555555 : 0x8a6a4a)
        .fillRect(s.x * TILE + 1, s.y * TILE + 1, TILE - 2, TILE - 2);
      this.labels.set(s.id, this.add.text((s.x + 0.5) * TILE, (s.y + 0.5) * TILE, s.name,
        { resolution: 2, fontSize: "20px", color: "#fff", align: "center", stroke: "#000", strokeThickness: 3 }).setOrigin(0.5));
    }
    this.mark = this.add.rectangle(0, 0, TILE, TILE).setStrokeStyle(5, 0xffd400).setVisible(false);
  }
  update(time: number, delta: number) {
    if (!room || !synced) return;
    let dx = stick.x + (keys.has("d") || keys.has("arrowright") ? 1 : 0) - (keys.has("a") || keys.has("arrowleft") ? 1 : 0);
    let dy = stick.y + (keys.has("s") || keys.has("arrowdown") ? 1 : 0) - (keys.has("w") || keys.has("arrowup") ? 1 : 0);
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    if (!room.paused && len > 0.1) {
      const step = SPEED * Math.min(delta, 50) / 1000;
      if (!blocked(me.x + dx * step, me.y)) me.x += dx * step;
      if (!blocked(me.x, me.y + dy * step)) me.y += dy * step;
    }
    const pos = `${me.x.toFixed(3)},${me.y.toFixed(3)}`;
    if (time - this.sentAt > 66 && pos !== this.sent && !room.paused) {
      send({ t: "move", x: me.x, y: me.y }); this.sent = pos; this.sentAt = time;
    }
    // 届く中で一番近い場所を光らせる
    target = room.phase === "playing" && !room.paused
      ? STATIONS.filter(s => reaches(me.x, me.y, s)).sort((a, b) => distance(me.x, me.y, a) - distance(me.x, me.y, b))[0] ?? null
      : null;
    this.mark.setVisible(!!target);
    if (target) this.mark.setPosition((target.x + 0.5) * TILE, (target.y + 0.5) * TILE);
    for (const s of STATIONS) {
      const v = room.kitchen.slots[s.id] ?? { item: null, parts: [], cuts: 0, sec: 0 };
      let text = s.name;
      if (v.item) text += "\n" + ITEM_NAME[v.item];
      if (s.id === "board" && v.item === "lettuce") text += ` ${v.cuts}/4`;
      if (s.id === "soup" && v.cuts) text += `\n${v.cuts}/3`;
      if (s.id === "stove" && v.item === "raw") text += ` ${v.sec}秒`;
      if (v.parts.length) text += "\n" + v.parts.map(i => ITEM_NAME[i][0]).join("+");
      const t = room.kitchen.tables[s.id];
      if (t && room.phase === "playing") {
        const words = { empty: "", order: `注文!${t.sec}`, wait: `${ITEM_NAME[t.dish]}${t.sec}`, eat: "食事中", pay: "会計!", dirty: "片付け" };
        if (t.state !== "empty") text += "\n" + words[t.state];
      }
      const label = this.labels.get(s.id)!;
      if (label.text !== text) label.setText(text);
    }
    const alive = new Set(room.players.map(p => p.id));
    for (const [id, c] of this.chars) if (!alive.has(id)) { c.destroy(); this.chars.delete(id); }
    for (const p of room.players) {
      let c = this.chars.get(p.id);
      if (!c) {
        const body = this.add.rectangle(0, 0, TILE * 0.64, TILE * 0.64, COLORS[Number(p.id[1])]);
        const label = this.add.text(0, -TILE * 0.5, "", { fontSize: "22px", color: "#222", stroke: "#fff", strokeThickness: 4 }).setOrigin(0.5);
        c = this.add.container(p.x * TILE, p.y * TILE, [body, label]);
        this.chars.set(p.id, c);
      }
      (c.list[1] as Phaser.GameObjects.Text).setText(p.hold ? `${p.name}[${ITEM_NAME[p.hold]}]` : p.name);
      const t = p.id === myId ? me : p;
      const k = p.id === myId ? 1 : Math.min(1, delta / 80);  // 他の人は滑らかに追従
      c.x += (t.x * TILE - c.x) * k; c.y += (t.y * TILE - c.y) * k;
      c.alpha = p.connected ? 1 : 0.35;
    }
    // カメラ: 拡大時は横7マス×縦5.5マスが入る大きさで自分を追う
    const w = this.scale.width, h = this.scale.height, mw = COLS * TILE, mh = ROWS * TILE;
    const fit = Math.min(w / mw, h / mh);
    const zoom = follow ? Math.max(fit, Math.min(w / (7 * TILE), h / (5.5 * TILE))) : fit;
    const center = (pos: number, view: number, size: number) => view >= size ? size / 2 : Math.max(view / 2, Math.min(size - view / 2, pos));
    this.cameras.main.setZoom(zoom).centerOn(center(me.x * TILE, w / zoom, mw), center(me.y * TILE, h / zoom, mh));
  }
}
const game = new Phaser.Game({
  type: Phaser.AUTO, parent: "map", width: "100%", height: "100%", scene: Kitchen, backgroundColor: "#2e2620",
  scale: { mode: Phaser.Scale.RESIZE },
  input: { keyboard: false },
});

// 画面の大きさや向きが変わったら、マップを合わせ直す
new ResizeObserver(() => game.scale.refresh()).observe($("map"));

// ---- 操作 ----
addEventListener("keydown", e => { if (!(e.target instanceof HTMLInputElement)) keys.add(e.key.toLowerCase()); });
const doAct = () => { if (target) { send({ t: "move", x: me.x, y: me.y }); send({ t: "act", station: target.id }); } };
addEventListener("keydown", e => {
  if (!e.repeat && (e.key === "e" || e.key === "E" || e.key === " ") && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); doAct(); }
});
$("act").addEventListener("pointerdown", e => { e.preventDefault(); doAct(); });
addEventListener("keyup", e => keys.delete(e.key.toLowerCase()));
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
for (const i of INGREDIENTS) $("buy-" + i).onclick = () => send({ t: "buy", item: i });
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
$("end").onclick = () => { if (confirm("営業を打ち切りますか?")) send({ t: "end" }); };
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
