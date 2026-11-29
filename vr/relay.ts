import { createServer } from "node:http";
import { SESSION_COOKIE, resolveSession } from "../src/auth/session";
import { hasVrDevice } from "../src/db/vr-grants";
import { authorizeRoom } from "../src/db/vr-room";
import { featureEnabled } from "../src/lib/flags/server";
import { isUuid } from "../src/lib/uuid";

// Use the WebSocket implementation already distributed with the pinned Next release.
const { WebSocketServer } = require("next/dist/compiled/ws");
type Socket = {
  readyState: number; bufferedAmount: number; send(data: string | Buffer): void;
  close(code?: number): void; terminate(): void;
  on(name: string, callback: (...args: any[]) => void): void;
};
type Member = { socket: Socket; id: string; token: string; ready: boolean };
type Room = { members: Member[]; live: boolean; checking: boolean; validUntil: number; turn?: string; stones?: number };
const rooms = new Map<string, Room>();
const server = createServer((_req, res) => { res.writeHead(404); res.end(); });
const sockets = new WebSocketServer({ noServer: true, maxPayload: 2048, perMessageDeflate: false });
// The WebXR alpha admits only publisher-verified adult testers. Empty disables access.
const testers = new Set((process.env.VR_TEST_MEMBERS ?? "").split(",").map(v => v.trim()).filter(Boolean));
const origin = process.env.VR_ORIGIN;
if (!origin || !/^https:\/\//.test(origin)) throw new Error("Set VR_ORIGIN to the HTTPS FioreMatch origin");

function stop(room: Room) {
  room.live = false;
  for (const m of room.members) m.socket.terminate();
}
async function refresh(key: string, room: Room) {
  if (room.checking || !room.members.length) return;
  room.checking = true;
  try {
    const members = room.members.slice();
    for (const m of members) {
      if (!await hasVrDevice(m.id) || !featureEnabled("virtual_dates", m.id) || (await resolveSession(m.token))?.id !== m.id) return stop(room);
    }
    const ready = members.length === 2 && members.every(m => m.ready && m.socket.readyState === 1);
    if (!await authorizeRoom(key, members.map(m => m.id), ready)) return stop(room);
    if (members.length !== room.members.length || members.some(m => !room.members.includes(m))) return;
    room.validUntil = Date.now() + 2500;
    if (ready && !room.live) {
      room.live = true;
      for (const m of members) m.socket.send(JSON.stringify({ type: "live" }));
    }
  } catch { stop(room); }
  finally { room.checking = false; }
}
server.on("upgrade", async (req, transport, head) => {
  const key = req.url?.match(/^\/vr-room\/([a-f0-9-]+)$/i)?.[1];
  const token = req.headers.cookie?.split(/;\s*/).find(v => v.startsWith(SESSION_COOKIE+"="))?.slice(SESSION_COOKIE.length+1);
  transport.on("error", () => transport.destroy());
  try {
    if (req.headers.origin !== origin || !key || !isUuid(key) || !token) return transport.destroy();
    const user = await resolveSession(token);
    if (!user || !testers.has(user.id) || !await hasVrDevice(user.id) || !featureEnabled("virtual_dates", user.id)) return transport.destroy();
    const info = await authorizeRoom(key, [user.id]);
    if (!info) return transport.destroy();
    sockets.handleUpgrade(req, transport, head, (socket: Socket) => {
      const room: Room = rooms.get(key) ?? { members: [], live: false, checking: false, validUntil: 0 };
      if (room.members.length >= 2 || room.members.some(m => m.id === user.id)) return socket.close(1008);
      const member = { socket, id: user.id, token, ready: false };
      room.members.push(member); rooms.set(key, room);
      socket.send(JSON.stringify({ type: "seat", ...info }));
      let messages = 0, windowStart = Date.now();
      socket.on("error", () => socket.terminate());
      socket.on("message", (data: Buffer, binary: boolean) => {
        if (Date.now() - windowStart >= 1000) { messages = 0; windowStart = Date.now(); }
        if (++messages > 110) return socket.close(1008);
        if (!binary && data.toString() === "ready") { member.ready = true; return; }
        if (!room.live || Date.now() >= room.validUntil) return;
        if (!binary) {
          const action = data.toString();
          let event: Record<string, unknown>;
          if (action === "play") {
            if (room.turn === member.id) return;
            room.turn = member.id;
            room.stones = (room.stones ?? 5) - 1;
            event = { type: "game", left: room.stones };
            if (!room.stones) { room.stones = 5; room.turn = undefined; }
          } else if (["flower","coffee","question"].includes(action)) {
            event = { type: "interaction", action };
          } else return;
          for (const m of room.members) if (m.socket.readyState === 1)
            m.socket.send(JSON.stringify({...event, mine: m === member}));
          return;
        }
        // 20 ms mono PCM at 16 kHz, or head + hands (position/quaternion), style and gesture.
        const audio = (data[0] === 1 && data.length === 641) || (data[0] === 3 && data.length === 321);
        const pose = data[0] === 2 && data.length === 87;
        if (!audio && !pose) return;
        for (const other of room.members) {
          if (other !== member && other.socket.readyState === 1 && other.socket.bufferedAmount < 4096) other.socket.send(data);
        }
      });
      socket.on("close", () => {
        room.members = room.members.filter(m => m !== member);
        if (room.live) stop(room);
        if (!room.members.length && rooms.get(key) === room) rooms.delete(key);
      });
    });
  } catch { transport.destroy(); }
});
setInterval(() => { for (const [key, room] of rooms) void refresh(key, room); }, 800).unref();
server.listen(Number(process.env.VR_PORT ?? 8787), "127.0.0.1");
