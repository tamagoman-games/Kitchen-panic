import { RoomCore, type State } from "./room";
import html from "./index.html";
import clientJs from "./client.txt";
import { IMAGES } from "./assets";

export interface Env { ROOM: DurableObjectNamespace; }
const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TIMEOUT = 6000;
const random = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map(v => ABC[v % ABC.length]).join("");
// 店の鍵そのものではなく、ハッシュで店(Durable Object)を決める
async function shopName(key: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return "shop:" + [...new Uint8Array(h)].map(v => v.toString(16).padStart(2, "0")).join("");
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const obj = (name: string) => env.ROOM.get(env.ROOM.idFromName(name));

    if ((url.pathname === "/api/create" || url.pathname === "/api/open") && req.method === "POST") {
      const create = url.pathname === "/api/create";
      const body: any = create ? {} : await req.json().catch(() => ({}));
      const key: string = create ? random(20) : String(body.key ?? "");
      if (!/^[A-Z2-9]{20}$/.test(key)) return new Response("bad key", { status: 400 });
      const name = await shopName(key), code = random(6);
      const res = await obj(name).fetch(`https://do/open?code=${code}&key=${key}&create=${create ? 1 : 0}`);
      if (!res.ok) return new Response("not found", { status: 404 });
      const open = (await res.json()) as { code: string };
      await obj("code:" + open.code).fetch(`https://do/map?to=${name}`);
      return Response.json({ code: open.code, key });
    }
    if (url.pathname === "/ws") {
      const code = url.searchParams.get("code") ?? "";
      if (!/^[A-Z2-9]{6}$/.test(code) || req.headers.get("Upgrade") !== "websocket")
        return new Response("bad request", { status: 400 });
      const found = (await (await obj("code:" + code).fetch("https://do/lookup")).json()) as { to: string | null };
      // 見つからないコードは、空のオブジェクトがエラーを返す
      return obj(found.to ?? "code:" + code).fetch(req);
    }
    const img = url.pathname.match(/^\/img\/([a-z0-9_]+)\.png$/)?.[1];
    if (img && Object.hasOwn(IMAGES, img))
      return new Response(IMAGES[img], { headers: { "content-type": "image/png", "cache-control": "max-age=300" } });
    if (url.pathname === "/client.js")
      return new Response(clientJs, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" } });
    if (url.pathname === "/")
      return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response("not found", { status: 404 });
  },
};

// 1店舗 = 1つのDurable Object(招待コードの対応表にも同じクラスを使う)
export class Room {
  private core: RoomCore | null = null;
  private socks = new Map<WebSocket, { id: string; seen: number }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private dirty = false;
  private lastSent = 0;

  constructor(private ctx: DurableObjectState) {
    ctx.blockConcurrencyWhile(async () => {
      const s = await ctx.storage.get<State>("state");
      if (!s) return;
      this.core = new RoomCore(s);
      // 再起動直後は接続がないので、全員を切断扱いにする
      for (const p of s.players) this.core.disconnect(p.id, Date.now());
    });
  }

  private save() { if (this.core) this.ctx.storage.put("state", this.core.s); }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/map") {
      await this.ctx.storage.put("to", url.searchParams.get("to"));
      return new Response("ok");
    }
    if (url.pathname === "/lookup") return Response.json({ to: (await this.ctx.storage.get<string>("to")) ?? null });
    if (url.pathname === "/open") {
      const code = url.searchParams.get("code")!;
      if (!this.core) {
        if (url.searchParams.get("create") !== "1") return new Response("not found", { status: 404 });
        this.core = RoomCore.create(code, url.searchParams.get("key")!);
      } else if (!this.socks.size) {
        const s = this.core.s;
        // 営業中に全員が切れた直後は、戻ってこられるように2分待つ
        const recent = s.phase === "playing" && s.players.some(p => Date.now() - p.lostAt < 120_000);
        if (!recent) this.core.reopen(code);
      }
      this.save();
      return Response.json({ code: this.core.s.code });
    }
    const pair = new WebSocketPair();
    const client = pair[0], ws = pair[1];
    ws.accept();
    ws.addEventListener("message", e => this.onMessage(ws, String(e.data)));
    ws.addEventListener("close", () => this.drop(ws));
    ws.addEventListener("error", () => this.drop(ws));
    return new Response(null, { status: 101, webSocket: client });
  }

  private send(ws: WebSocket, msg: unknown) {
    try { ws.send(JSON.stringify(msg)); } catch { this.drop(ws); }
  }

  private broadcast() {
    if (!this.core) return;
    const now = Date.now();
    this.lastSent = now; this.dirty = false;
    const room = this.core.view(now);
    for (const ws of [...this.socks.keys()]) this.send(ws, { t: "state", room });
  }

  private drop(ws: WebSocket) {
    const info = this.socks.get(ws);
    if (!info) return;
    this.socks.delete(ws);
    try { ws.close(1000); } catch { /* 切断済み */ }
    this.core?.disconnect(info.id, Date.now());
    this.save(); this.broadcast();
    if (!this.socks.size && this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  private loop() {
    const now = Date.now();
    for (const [ws, i] of [...this.socks]) if (now - i.seen > TIMEOUT) this.drop(ws);
    if (this.core?.tick(now)) { this.dirty = true; this.save(); }
    if (this.dirty || now - this.lastSent >= (this.core?.running ? 250 : 1000)) this.broadcast();
  }

  private onMessage(ws: WebSocket, raw: string) {
    if (raw.length > 500) return;
    let m: any;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== "object") return;
    const now = Date.now();
    const info = this.socks.get(ws);

    if (!info) {
      if (m.t !== "join" || typeof m.token !== "string" || m.token.length < 10) return;
      if (!this.core) return this.reject(ws, "ルームが見つかりません");
      if (m.code !== this.core.s.code) return this.reject(ws, "この招待コードは期限切れです");
      const r = this.core.join(m.token, String(m.alt ?? ""), String(m.name ?? ""), now);
      if ("error" in r) return this.reject(ws, r.error);
      // 同じ人の古い接続が残っていれば閉じる(切断扱いにはしない)
      for (const [old, i] of [...this.socks]) if (i.id === r.id) { this.socks.delete(old); old.close(4000); }
      this.socks.set(ws, { id: r.id, seen: now });
      this.send(ws, { t: "welcome", id: r.id, key: this.core.s.key });
      this.timer ??= setInterval(() => this.loop(), 66);
      this.save(); this.broadcast();
      return;
    }

    info.seen = now;
    const core = this.core!, id = info.id;
    if (m.t === "move") {
      if (core.move(id, m.x, m.y, now)) this.dirty = true;
      else {
        const p = core.s.players.find(q => q.id === id);
        if (p) this.send(ws, { t: "fix", x: p.x, y: p.y });
      }
      return;
    }
    if (m.t === "ready") core.setReady(id, !!m.ready, now);
    else if (m.t === "consent") core.consent(id, now);
    else if (m.t === "end") core.end();
    else if (m.t === "next") core.nextDay();
    else if (m.t === "buy" && typeof m.item === "string") core.buy(m.item, m.lot);
    else if (m.t === "moveStation") core.moveStation(id, String(m.station), m.x, m.y);
    else if (m.t === "rotate") core.rotate(id, String(m.station));
    else if (m.t === "buyEq") core.buyEquipment(id, String(m.kind));
    else if (m.t === "sell") core.sell(id, String(m.station));
    else if (m.t === "unlock") core.unlock(id);
    else if (m.t === "farm") core.buyFarm(id);
    else if (m.t === "short") core.setShort(!!m.on);
    else if (m.t === "act" && typeof m.station === "string") core.act(id, m.station, now);
    else if (m.t === "leave") { core.leave(id); this.socks.delete(ws); ws.close(1000); }
    else return;
    this.save(); this.broadcast();
  }

  private reject(ws: WebSocket, message: string) {
    this.send(ws, { t: "error", message });
    ws.close(4001);
  }
}
