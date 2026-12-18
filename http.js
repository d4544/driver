import { createSearch } from "./search.js";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createService, RequestError } from "./service.js";

export function createAPI({ origin, directory = ".driver-data", search = createSearch() } = {}) {
  const attempts = new Map();
  let service;
  const timer = setInterval(() => {
    service?.sweep();
    for (const [ip, entry] of attempts) if (entry.until < Date.now()) attempts.delete(ip);
  }, 5000);
  timer.unref();
  async function handle(req, res, next) {
    if (req.url !== "/driver-api") return next ? next() : res.writeHead(404).end();
    const allowed = origin || "http://" + req.headers.host;
    if (req.headers.origin !== allowed) return res.writeHead(403).end();
    res.setHeader("Access-Control-Allow-Origin", allowed);
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Allow-Methods", "POST");
    res.setHeader("Access-Control-Max-Age", "600");
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    if (req.method !== "POST" || req.headers["content-type"] !== "application/json") return res.writeHead(400).end();
    res.setHeader("Content-Type", "application/json");
    try {
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 256000) return res.writeHead(413).end();
      }
      const data = JSON.parse(raw);
      if (data?.action === "search") {
        const tracks = await search(data);
        return res.end(JSON.stringify(tracks));
      }
      if (["save","create","join"].includes(data?.action)) {
        const ip = req.socket.remoteAddress;
        let entry = attempts.get(ip);
        if (!entry || entry.until < Date.now()) {
          entry = { count: 0, until: Date.now() + 60000 };
          attempts.set(ip, entry);
        }
        if (++entry.count > 30) return res.writeHead(429).end(JSON.stringify({ error: "Try again in one minute" }));
      }
      if (!service) {
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        service = createService(join(directory, "driver.sqlite"));
      }
      const key = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
      res.end(JSON.stringify(await service.request(data, key)));
    } catch (e) {
      const expected = e instanceof RequestError || e instanceof SyntaxError;
      res.writeHead(expected ? 400 : 500).end(JSON.stringify({
        error: e instanceof RequestError ? e.message : "Unable to complete request"
      }));
    }
  }
  return { handle, close() { clearInterval(timer); service?.close(); } };
}
