import { RoomCore, type State } from "./room";
import html from "./index.html";
import clientJs from "./client.txt";

export interface Env { ROOM: DurableObjectNamespace; }
const ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TIMEOUT = 6000;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const room = (code: string) => env.ROOM.get(env.ROOM.idFromName(code));

    if (url.pathname === "/api/create" && req.method === "POST") {
      for (let i = 0; i < 5; i++) {
        const code = [...crypto.getRandomValues(new Uint8Array(6))].map(n => ABC[n % ABC.length]).join("");
        const res = await room(code).fetch(`https://room/init?code=${code}`);
        if (res.ok) return Response.json({ code });
      }
      return new Response("busy", { status: 503 });
    }
    if (url.pathname === "/ws") {
      const code = url.searchParams.get("code") ?? "";
      if (!/^[A-Z2-9]{6}$/.test(code) || req.headers.get("Upgrade") !== "websocket")
        return new Response("bad request", { status: 400 });
      return room(code).fetch(req);
    }
    if (url.pathname === "/client.js")
      return new Response(clientJs, { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" } });
    if (url.pathname === "/")
      return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response("not found", { status: 404 });
  },
};

// 1ルーム = 1つのDurable Object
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
    if (url.pathname === "/init") {
      if (this.core) return new Response("exists", { status: 409 });
      this.core = RoomCore.create(url.searchParams.get("code")!);
      this.save();
      return new Response("ok");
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
      const r = this.core.join(m.token, String(m.alt ?? ""), String(m.name ?? ""), now);
      if ("error" in r) return this.reject(ws, r.error);
      // 同じ人の古い接続が残っていれば閉じる(切断扱いにはしない)
      for (const [old, i] of [...this.socks]) if (i.id === r.id) { this.socks.delete(old); old.close(4000); }
      this.socks.set(ws, { id: r.id, seen: now });
      this.send(ws, { t: "welcome", id: r.id });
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
