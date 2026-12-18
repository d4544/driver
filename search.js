import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { RequestError } from "./service.js";

const run = promisify(execFile);
async function listTracks(target) {
  // Flat results only. Never resolve, download or relay the media stream.
  const { stdout } = await run("yt-dlp", [
    "--ignore-config", "--no-cache-dir", "--flat-playlist", "--dump-json",
    "--no-warnings", "--socket-timeout", "8", "--retries", "1",
    "--extractor-retries", "1", "--", target,
  ], { timeout: 22000, maxBuffer: 2 ** 21 });
  return stdout.trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
}

function tracksFrom(items, provider) {
  const tracks = [];
  for (const item of items) {
    let id = item.id;
    if (provider === "soundcloud") {
      const url = item.webpage_url || item.url;
      id = /^https:\/\/soundcloud\.com\/([\w-]+\/[\w-]+)\/?(?:\?.*)?$/.exec(url)?.[1];
    } else if (typeof id !== "string" || !/^[\w-]{11}$/.test(id)) continue;
    if (!id || tracks.some(t => t.id === id) || typeof item.title !== "string") continue;
    const title = item.title.replace(/[\x00-\x1f]/g, " ").trim().slice(0,180);
    if (!title) continue;
    const artist = String(item.uploader || item.channel || "").slice(0,100);
    tracks.push({id, title, artist});
    if (tracks.length === 8) break;
  }
  return tracks;
}

// Small shared budget for the two-player service. Only explicit searches
// run a subprocess. Room sync, library reads and playback stay independent.
export function createSearch(lookup = listTracks, clock = Date.now) {
  const cache = new Map();
  let active, remaining = 20, reset = 0;
  return async ({provider, q}) => {
    if (!["youtube", "soundcloud"].includes(provider) || typeof q !== "string"
      || !q.trim() || q.length > 160 || /[\x00-\x1f]/.test(q)) throw new RequestError("Invalid search");
    const prefix = provider === "youtube" ? "ytsearch8:" : "scsearch8:";
    const target = prefix + q.trim().replace(/ +/g, " ");
    const key = target.toLowerCase();
    const now = clock();
    const hit = cache.get(key);
    if (hit && hit.until > now) return hit.tracks;
    if (active?.key === key) return active.promise;
    if (active) throw new RequestError("Another search is running. Try again in a moment.");
    if (now >= reset) { remaining = 20; reset = now + 60000; }
    if (!remaining) throw new RequestError("Search limit reached. Try again in a minute.");
    remaining--;
    const promise = lookup(target).then(items => {
      const tracks = tracksFrom(items, provider);
      if (tracks.length) {
        if (cache.size >= 64) cache.delete(cache.keys().next().value);
        cache.set(key, {tracks, until: clock() + 600000});
      }
      return tracks;
    }).catch(() => {
      throw new RequestError("Search unavailable. Try the other provider or paste a track link.");
    }).finally(() => { active = undefined; });
    active = {key, promise};
    return promise;
  };
}
