/* ScannerForge — load the heavy parts only when they are actually used */
(function (global) {
  const scripts = {};

  function loadScript(src) {
    if (scripts[src]) return scripts[src];
    scripts[src] = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = () => resolve(src);
      s.onerror = () => reject(new Error("could not load " + src));
      document.head.appendChild(s);
    });
    return scripts[src];
  }

  const CACHE = "sf-lang-v1";

  async function cached(name) {
    if (!global.caches) return false;
    try {
      const cache = await caches.open(CACHE);
      return !!(await cache.match(name));
    } catch (e) { return false; }
  }

  /* Fetch one file into the cache, reporting real byte progress. */
  async function fetchInto(name, onProgress) {
    const res = await fetch(name);
    if (!res.ok) throw new Error(name + " answered " + res.status);
    const total = Number(res.headers.get("content-length") || 0);
    if (!res.body || !res.body.getReader) {
      const blob = await res.blob();
      await put(name, blob);
      if (onProgress) onProgress(1);
      return blob.size;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (onProgress && total) onProgress(Math.min(1, received / total));
    }
    const blob = new Blob(chunks, { type: res.headers.get("content-type") || "application/octet-stream" });
    await put(name, blob);
    if (onProgress) onProgress(1);
    return blob.size;
  }

  async function put(name, blob) {
    if (!global.caches) return;
    try {
      const cache = await caches.open(CACHE);
      await cache.put(name, new Response(blob, { headers: { "Content-Type": blob.type || "application/octet-stream" } }));
    } catch (e) { /* quota: the file still works from the network this time */ }
  }

  /* The on-device engine and its two languages, downloaded once, with progress. */
  async function ensureOcrAssets(onProgress) {
    const files = ["vendor/tesseract-core-simd-lstm.wasm.js", "lang/ara.traineddata.gz", "lang/eng.traineddata.gz"];
    let done = 0;
    for (const f of files) {
      if (await cached(f)) { done++; if (onProgress) onProgress(done / files.length, f); continue; }
      await fetchInto(f, (frac) => { if (onProgress) onProgress((done + frac) / files.length, f); });
      done++;
      if (onProgress) onProgress(done / files.length, f);
    }
    return true;
  }

  async function ocrAssetsReady() {
    const files = ["vendor/tesseract-core-simd-lstm.wasm.js", "lang/ara.traineddata.gz", "lang/eng.traineddata.gz"];
    for (const f of files) if (!(await cached(f))) return false;
    return true;
  }

  global.Loader = {
    pdf() {
      return Promise.resolve()
        .then(() => (global.PDFLib ? null : loadScript("vendor/pdf-lib.min.js")))
        .then(() => (global.fontkit ? null : loadScript("vendor/fontkit.umd.min.js")));
    },
    tesseract() {
      return global.Tesseract ? Promise.resolve() : loadScript("vendor/tesseract.min.js");
    },
    ensureOcrAssets,
    ocrAssetsReady,
  };
})(window);
