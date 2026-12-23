import { DatabaseSync } from "node:sqlite";
import { randomBytes, createHash } from "node:crypto";

const token = () => randomBytes(32).toString("hex");
const digest = value => createHash("sha256").update(value).digest("hex");

export class RequestError extends Error {}
function check(condition, message = "Invalid request") {
  if (!condition) throw new RequestError(message);
}
function label(value, max = 48) {
  check(typeof value === "string" && value.trim() && value.length <= max && !/[\u0000-\u001f]/.test(value));
  return value.trim();
}

function validateLibrary(lists) {
  check(Array.isArray(lists) && lists.length <= 100, "Maximum 100 playlists");
  return lists.map(list => {
    check(Array.isArray(list?.tracks) && list.tracks.length <= 500, "Maximum 500 songs per playlist");
    const tracks = list.tracks.map(track => {
      const title = label(track?.title, 180);
      const url = label(track.url, 2048);
      check(URL.canParse(url) && new URL(url).protocol === "https:", "Use an HTTPS link");
      return { title, url };
    });
    return { name: label(list.name), tracks };
  });
}

export function createService(filename, clock = Date.now) {
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS libraries (
      id TEXT PRIMARY KEY, lists TEXT NOT NULL, revision INTEGER NOT NULL
    )`);
  const rooms = new Map();
  const drivers = new Map();

  function leave(id) {
    const driver = drivers.get(id);
    if (!driver) return;
    const room = driver.room;
    room.members.delete(id);
    drivers.delete(id);
    if (!room.members.size) rooms.delete(room.code);
  }

  function sweep() {
    for (const [id, driver] of drivers) if (clock() - driver.last > 30000) leave(id);
  }

  function enter(data) {
    const nick = label(data.nick, 24);
    let room;
    if (data.action === "create") {
      check(["infinite", "nordschleife", "tourist", "nls"].includes(data.map));
      room = { code: randomBytes(6).toString("hex").toUpperCase(), map: data.map,
        title: label(data.title), public: data.public === true, members: new Map(),
        seed: randomBytes(4).readUInt32BE(), sequence: 0 };
      rooms.set(room.code, room);
    } else {
      room = rooms.get(label(data.code).toUpperCase());
      check(room, "Room not found or expired");
    }
    for (const member of room.members.values()) {
      check(member.nick.toLowerCase() !== nick.toLowerCase(), "Nickname in use in this room");
    }
    const id = token();
    const driver = { room, nick, last: clock(), number: ++room.sequence };
    drivers.set(id, driver);
    room.members.set(id, driver);
    return { id, code: room.code, title: room.title, map: room.map, seed: room.seed, number: driver.number };
  }

  function sync(data) {
    const driver = drivers.get(data.id);
    check(driver, "Room session expired");
    const p = data.pose;
    check(Array.isArray(p) && p.length === 7 && p.every(x => Number.isFinite(x) && Math.abs(x) < 1e7));
    const m = data.motion;
    if (m !== undefined) check(Array.isArray(m) && m.length === 3 &&
      m.every((n, i) => Number.isFinite(n) && Math.abs(n) <= (i === 2 ? 12 : 150)));
    driver.braking = data.braking === true;
    driver.motion = m;
    driver.pose = p;
    driver.last = clock();
    // No admission cap. Keep only the nearest dozen within the draw distance.
    const nearby = [];
    for (const other of driver.room.members.values()) {
      if (other === driver || !other.pose || driver.last - other.last > 3000) continue;
      const q = other.pose;
      const d = (p[0]-q[0])**2 + (p[1]-q[1])**2 + (p[2]-q[2])**2;
      if (d > 400**2 || (nearby.length === 12 && nearby[11].d <= d)) continue;
      const entry = { number: other.number, nick: other.nick, pose: q, d, motion: other.motion, braking: other.braking,
        age: Math.max(0, driver.last - other.last), stamp: other.last };
      let i = nearby.length;
      while (i && nearby[i-1].d > d) i--;
      nearby.splice(i, 0, entry);
      if (nearby.length > 12) nearby.pop();
    }
    return { count: driver.room.members.size, nearby };
  }

  async function request(data, session = "") {
    check(data && typeof data.action === "string");
    switch (data.action) {
      case "list":
        return [...rooms.values()].filter(r => r.public).map(r => ({
          code: r.code, title: r.title, map: r.map, count: r.members.size
        }));
      case "create": case "join": return enter(data);
      case "sync": return sync(data);
      case "leave": leave(data.id); return {};
    }
    check(data.action === "library" || data.action === "save");
    check(/^[a-f0-9]{64}$/.test(session), "Invalid library key");
    const id = digest(session);
    if (data.action === "save") {
      const lists = JSON.stringify(validateLibrary(data.lists));
      check(Buffer.byteLength(lists) <= 240000, "Playlist library is full");
      check(Number.isSafeInteger(data.revision) && data.revision >= 0);
      const result = data.revision === 0
        ? db.prepare("INSERT OR IGNORE INTO libraries VALUES(?,?,1)").run(id, lists)
        : db.prepare("UPDATE libraries SET lists=?,revision=revision+1 WHERE id=? AND revision=?")
          .run(lists, id, data.revision);
      check(result.changes, "Library changed on another device. Refresh and retry.");
    }
    const row = db.prepare("SELECT lists,revision FROM libraries WHERE id=?").get(id);
    return row ? { lists: JSON.parse(row.lists), revision: row.revision } : { lists: [], revision: 0 };
  }
  return { request, sweep, close: () => db.close() };
}
