/* ScannerForge service worker — offline app shell, network-first for code */
const SHELL = "sf-shell-v1";
const LANG = "sf-lang-v1";
const SHELL_FILES = [
  "./",
  "index.html",
  "help.html",
  "manifest.webmanifest",
  "css/app.css",
  "js/i18n.js",
  "js/store.js",
  "js/geometry.js",
  "js/enhance.js",
  "js/capture.js",
  "js/ocr.js",
  "js/zip.js",
  "js/pdfexport.js",
  "js/app.js",
  "js/loader.js",
  "assets/icon-192.png",
  "assets/icon-512.png",
];
// vendor/pdf-lib.min.js, vendor/fontkit.umd.min.js, vendor/tesseract.min.js,
// vendor/worker.min.js and assets/Amiri-Regular.ttf are cached the first time
// something actually needs them, not on install.
const OCR_FILES = [
  "vendor/tesseract-core-simd-lstm.wasm.js",
  "lang/ara.traineddata.gz",
  "lang/eng.traineddata.gz",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await Promise.all(SHELL_FILES.map(async (f) => {
      try { await cache.add(new Request(f, { cache: "reload" })); } catch (e) { /* one missing file must not block install */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== SHELL && k !== LANG).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res && res.ok) cache.put(request, res.clone());
  return res;
}

async function networkFirst(request) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(request);
    if (res && res.ok) cache.put(request, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    if (request.mode === "navigate") {
      const shell = await cache.match("index.html");
      if (shell) return shell;
    }
    throw e;
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // our Worker and OCR.space go straight to the network

  if (url.pathname.indexOf("/lang/") !== -1 || url.pathname.indexOf("/vendor/tesseract-core") !== -1) {
    event.respondWith(cacheFirst(req, LANG));
    return;
  }
  event.respondWith(networkFirst(req));
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "prefetch-ocr") {
    event.waitUntil((async () => {
      const cache = await caches.open(LANG);
      for (const f of OCR_FILES) {
        try {
          if (await cache.match(f)) continue;
          const res = await fetch(f, { cache: "reload" });
          if (res && res.ok) await cache.put(f, res.clone());
        } catch (e) { /* offline: try again next time */ }
      }
    })());
  }
});
