/* Minimal static file server for local testing (no dependencies).
 * Also persists the app's SQLite database to a real file on disk:
 *   GET /__db  → returns data/cortexlab.sqlite (404 if absent)
 *   PUT /__db  → writes the request body to data/cortexlab.sqlite
 */
const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const DB_FILE = path.join(DATA_DIR, "cortexlab.sqlite");
const PORT = 8765;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".json": "application/json",
};

function readBody(req, cb) {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => cb(Buffer.concat(chunks)));
}

http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);

  // ---- database file persistence ----
  if (p === "/__db") {
    if (req.method === "GET") {
      fs.readFile(DB_FILE, (err, data) => {
        if (err) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" });
        res.end(data);
      });
      return;
    }
    if (req.method === "PUT") {
      readBody(req, (body) => {
        fs.mkdir(DATA_DIR, { recursive: true }, () => {
          fs.writeFile(DB_FILE, body, (err) => {
            res.writeHead(err ? 500 : 204);
            res.end();
          });
        });
      });
      return;
    }
    res.writeHead(405); res.end(); return;
  }

  if (p === "/") p = "/index.html";
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end("not found"); return; }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
}).listen(PORT, () => console.log("serving at http://localhost:" + PORT));
