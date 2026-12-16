import { createServer } from "node:http";
import { createAPI } from "./http.js";

const api = createAPI({
  origin: process.env.DRIVER_ORIGIN || "https://driver.page.gd",
  directory: process.env.DRIVER_DATA
});
const server = createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") return res.end("ok");
  return api.handle(req, res);
});
server.on("close", api.close);
server.listen(Number(process.env.PORT || 8787), process.env.HOST || "127.0.0.1");
