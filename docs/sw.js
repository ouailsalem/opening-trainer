/* Offline support + cross-origin isolation (lets the engine use several CPU cores).
   Bump VERSION when you upload new files. */
const VERSION = "v617";
const CORE = ["manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable.png", "logo.webp"];
/* v616: the engine and the data files rarely change. They live in a cache of their own, under the hash of their content,
   so a new version downloads only the files that really changed (the map is written by src/d4/tools/sw_stamp.py) */
const LIB = {"stockfish-19-lite-single.js": "ccb130d7ff294085", "stockfish-19-lite-single.wasm": "ee4f115bdb2d32ca", "stockfish-19-lite.js": "dac939ff529668e0", "stockfish-19-lite.wasm": "ddf06cdaf0b8e35c", "stockfish-19.js": "623ee70a10d6dc20", "stockfish-19-single.js": "8071dee87312f748", "Performance.bin": "92127cdd8af1e238", "d/deep.json": "45b23d599ac671ec", "d/msbook.json": "27756ef95821b2fe", "d/vo_ar.json": "b6e262fbcfa87e67", "d/vo_en.json": "f017a49c56e56d05"};
const BASE = new URL("./", self.location).href;
const libKey = f => BASE + f + "?h=" + LIB[f];
const libName = u => u.href.startsWith(BASE) ? u.href.slice(BASE.length).split(/[?#]/)[0] : "";
const KEEP = k => k === "app-" + VERSION || k === "lib" || k === "fonts" || k === "engine-full" || k === "ocr";
async function good(f, res) {
  const d = await crypto.subtle.digest("SHA-256", await res.arrayBuffer());
  return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, "0")).join("").startsWith(LIB[f]);
}
/* keep one file: from an older version's cache when its content is the same, else from the network */
async function libGet(f) {
  const c = await caches.open("lib"), k = libKey(f);
  if (await c.match(k)) return;
  for (const n of await caches.keys()) {
    if (!/^(app-|lib$)/.test(n)) continue;
    const o = await (await caches.open(n)).match(BASE + f, {ignoreSearch: true});
    if (o && await good(f, o.clone())) { await c.put(k, o); return; }
  }
  for (const mode of ["default", "no-cache"]) {
    const r = await fetch(BASE + f, {cache: mode});
    if (r.ok && await good(f, r.clone())) { await c.put(k, r); return; }
  }
}
/* a missing or slow big file never stops a new version from installing: it is fetched again when it is needed */
self.addEventListener("install", e => {
  /* the page has two addresses, "./" and "index.html": it is downloaded once and kept under both */
  e.waitUntil(caches.open("app-" + VERSION).then(c => c.addAll(CORE).then(() => fetch("./", {cache: "no-cache"})).then(r => {
      if (!r.ok) throw new Error("page " + r.status);
      return c.put("index.html", r.clone()).then(() => c.put("./", r)); }))
    .then(() => Object.keys(LIB).reduce((p, f) => p.then(() => libGet(f).catch(() => null)), Promise.resolve()))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !KEEP(k)).map(k => caches.delete(k))))
    .then(() => caches.open("lib")).then(c => c.keys().then(rs => { const ok = new Set(Object.keys(LIB).map(libKey));
      return Promise.all(rs.filter(r => !ok.has(r.url)).map(r => c.delete(r))); }))
    .then(() => self.clients.claim()));
});
function isolate(res) {                 // add the two headers that unlock SharedArrayBuffer (multi-core engine)
  if (!res || res.status === 0 || res.type === "opaque") return res;
  const h = new Headers(res.headers);
  h.set("Cross-Origin-Embedder-Policy", "require-corp");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("Cross-Origin-Resource-Policy", "same-origin");
  return new Response(res.body, {status: res.status, statusText: res.statusText, headers: h});
}
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (u.pathname.indexOf("/maia/") >= 0) return;            // the human-like bot keeps its own cache; never copy its 60 MB per version
  if (u.origin === location.origin && u.pathname.indexOf("/ocr/") >= 0) {   // the text reader for scanned books: its own cache, kept across versions
    e.respondWith(caches.open("ocr").then(c => c.match(e.request, {ignoreSearch: true}).then(r => r || fetch(e.request).then(res => {
      if (res.ok) c.put(e.request, res.clone()); return res;
    }))).then(isolate));
    return;
  }
  const lf = u.origin === location.origin ? libName(u) : "";
  if (LIB[lf]) {                                             // engine and data: by content, see LIB
    e.respondWith(caches.open("lib").then(c => c.match(libKey(lf))).then(r => r || fetch(e.request).then(res => {
      if (res.ok) e.waitUntil(libGet(lf).catch(() => null)); return res;
    }).catch(() => caches.match(BASE + lf, {ignoreSearch: true}))).then(isolate));
    return;
  }
  if (u.origin === location.origin) {                       // own files: cache first, then network
    e.respondWith(caches.match(e.request, {ignoreSearch: true}).then(r => r || fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open("app-" + VERSION).then(c => c.put(e.request, copy)); }
      return res;
    })).then(isolate));
  } else if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {   // fonts: fetched with CORS so isolation allows them
    e.respondWith(caches.open("fonts").then(c => c.match(e.request.url).then(r => r || fetch(e.request.url, {mode: "cors", credentials: "omit"}).then(res => {
      c.put(e.request.url, res.clone()); return res;
    }))));
  }                                                          // anything else (Lichess, Chess.com, downloads): straight to the network
});
