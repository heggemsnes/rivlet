// Serves the demo and Rivlet Studio, compressed as a real host would, so that the sizes in the
// inspector are what a visitor downloads.
// Usage: bun scripts/serve.mjs [folder] [--studio]
//   folder    serves a built site, such as dist-site, instead of the files in the repository
//   --studio  names the Studio's address first
//   PORT      changes the port from 4880
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { brotliCompress } from "node:zlib";
import { root, SITE } from "./site.mjs";

const args = process.argv.slice(2);
const folder = args.find((a) => !a.startsWith("--"));
const port = Number(process.env.PORT ?? 4880);
const compress = promisify(brotliCompress);
const TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};
/** Compressed files, until they change on disk. */
const packed = new Map();

/** The file behind an address, or null. Never one outside the folders of the site. */
function locate(pathname) {
  const wanted = `${decodeURIComponent(pathname).slice(1)}${pathname.endsWith("/") ? "index.html" : ""}`;
  const [base, rest] = folder ? [resolve(folder) + sep, wanted] : inRepository(wanted);
  if (!base) return null;
  const path = resolve(base, rest);
  return path.startsWith(base) || path === base ? path : null;
}

function inRepository(wanted) {
  if (wanted in SITE && !wanted.endsWith("/")) return [root + SITE[wanted], ""];
  const dir = Object.keys(SITE).find((d) => d.endsWith("/") && wanted.startsWith(d));
  return dir ? [resolve(root, SITE[dir]) + sep, wanted.slice(dir.length)] : [null, ""];
}

async function find(pathname) {
  const path = locate(pathname);
  if (!path || !(extname(path) in TYPES)) return null;
  const { mtimeMs } = await stat(path);
  const known = packed.get(path);
  if (known?.mtimeMs === mtimeMs) return known;
  const body = await readFile(path);
  const file = { mtimeMs, type: TYPES[extname(path)], body, brotli: await compress(body) };
  packed.set(path, file);
  return file;
}

const server = createServer(async (request, response) => {
  const { pathname, search } = new URL(request.url ?? "/", "http://localhost");
  // The pages' relative addresses need the slash.
  if (pathname === "/studio" || pathname === "/editor") return response.writeHead(308, { location: `/studio/${search}` }).end();
  const file = await find(pathname).catch(() => null);
  if (!file) return response.writeHead(404, { "content-type": "text/plain" }).end("Not found\n");
  const brotli = /\bbr\b/.test(request.headers["accept-encoding"] ?? "");
  response.writeHead(200, {
    "content-type": file.type,
    "cache-control": "no-cache",
    vary: "accept-encoding",
    ...(brotli && { "content-encoding": "br" }),
  });
  response.end(brotli ? file.brotli : file.body);
});
server.on("error", (error) => {
  console.error(error.code === "EADDRINUSE" ? `Port ${port} is taken. Try PORT=${port + 1}.` : error);
  process.exit(1);
});
server.listen(port, "127.0.0.1", () => {
  // Port 0 asks for any that is free.
  const { port } = server.address();
  const lines = [`Demo:          http://localhost:${port}`, `Rivlet Studio: http://localhost:${port}/studio/`];
  console.log((args.includes("--studio") ? lines.reverse() : lines).join("\n"));
});
