// A local static server for working on the site: web/ at /, a snapshots folder at
// /snapshots/ (the same layout the public site has). With --rpc it points this copy of the site at a local chain:
// it adds that RPC to its own copy of the CSP's connect-src and hands the page the setting in a
// <meta name="vero-dev">, which js/config.js honors only on localhost. The files on disk keep the strict CSP.
//   node tools/serve.mjs --snapshots DIR [--port 8080] [--rpc http://127.0.0.1:26657 --chain-id dev
//     --gnoweb http://127.0.0.1:8888]
// Listens on 127.0.0.1 only.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { join, normalize, extname, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ARGS = process.argv.slice(2);
const flag = (name, fallback) => { const at = ARGS.indexOf(name); return at === -1 ? fallback : ARGS[at + 1]; };
const WEB = join(dirname(fileURLToPath(import.meta.url)), "..", "web");
const SNAPS = flag("--snapshots", process.env.VERO_SNAPSHOTS || "snapshots");
const PORT = +flag("--port", process.env.PORT || 8080);
const RPC = flag("--rpc", ""), CHAIN = flag("--chain-id", ""), GNOWEB = flag("--gnoweb", "");
for (const [k, v] of [["--rpc", RPC], ["--gnoweb", GNOWEB]]) {
  if (v && !/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(v)) { console.error(`${k} must be http://127.0.0.1:<port>`); process.exit(2); }
}
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".png": "image/png", ".ico": "image/x-icon" };

async function page() {
  let html = await readFile(join(WEB, "index.html"), "utf8");
  if (!RPC) return html;
  const dev = JSON.stringify({ rpc: RPC, ...(CHAIN && { chainId: CHAIN, chainName: `local chain (${CHAIN})` }), ...(GNOWEB && { gnoweb: GNOWEB }) });
  html = html.replace(/(connect-src 'self')( https:\/\/[a-z0-9.-]+)+/, `$1 ${RPC}`);
  return html.replace("<meta name=\"referrer\"", `<meta name="vero-dev" content="${dev.replaceAll("&", "&amp;").replaceAll("\"", "&quot;")}">\n<meta name="referrer"`);
}

// a path inside root, or null for anything that tries to leave it or names a dotfile
function inside(root, rel) {
  const plain = decodeURIComponent(rel);
  if (plain.split(/[\\/]/).some(s => s.startsWith("."))) return null;
  const p = normalize(join(root, plain));
  if (!p.startsWith(normalize(root) + sep) && p !== normalize(root)) return null;
  return p;
}

createServer(async (req, res) => {
  const send = (code, body, type = "text/plain; charset=utf-8") => {
    res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
    res.end(req.method === "HEAD" ? undefined : body);
  };
  if (req.method !== "GET" && req.method !== "HEAD") return send(405, "method not allowed");
  let path;
  try { path = new URL(req.url, "http://x").pathname; } catch { return send(400, "bad request"); }
  try {
    if (path === "/" || path === "/index.html") return send(200, await page(), TYPES[".html"]);
    const file = path.startsWith("/snapshots/") ? inside(SNAPS, path.slice("/snapshots/".length)) : inside(WEB, path.slice(1));
    if (!file) return send(404, "not found");
    const s = await stat(file).catch(() => null);
    if (!s || !s.isFile()) return send(404, "not found");
    return send(200, await readFile(file), TYPES[extname(file)] || "application/octet-stream");
  } catch { return send(500, "error"); }
}).listen(PORT, "127.0.0.1", () => console.log(`vero site on http://127.0.0.1:${PORT} (snapshots ${SNAPS}${RPC ? `, chain ${RPC}` : ""})`));
