import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve("C:/Users/alexh/Downloads/Koino-codex/email");
const server = http.createServer((req, res) => {
  const name = (req.url || "/").split("?")[0].replace(/^\/+/, "") || "password-reset.html";
  const file = path.resolve(root, name);
  if (!file.toLowerCase().startsWith(root.toLowerCase()) || !fs.existsSync(file)) { res.writeHead(404); res.end("not found " + file); return; }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  fs.createReadStream(file).pipe(res);
});
server.listen(8099, "127.0.0.1", () => console.log("preview on 8099"));
