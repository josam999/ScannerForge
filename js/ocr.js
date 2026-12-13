/* ScannerForge — two OCR paths: our server (fast) and on-device (offline) */
(function (global) {
  const DEFAULT_SERVER = "https://scannerforge-ocr.josami0001.workers.dev";
  const LANGS = "ara+eng";

  function wordsFromTesseract(data) {
    const words = [];
    const push = (w) => {
      if (!w || !w.text || !w.bbox) return;
      const t = w.text.trim();
      if (!t) return;
      words.push({ t, x: w.bbox.x0, y: w.bbox.y0, w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0 });
    };
    (data.blocks || []).forEach((b) => (b.paragraphs || []).forEach((p) => (p.lines || []).forEach((l) => (l.words || []).forEach(push))));
    if (!words.length && Array.isArray(data.words)) data.words.forEach(push);
    return words;
  }

  function wordsFromOcrSpace(json) {
    const out = [];
    const results = json.ParsedResults || [];
    for (const r of results) {
      const lines = (r.TextOverlay && r.TextOverlay.Lines) || [];
      for (const line of lines) {
        for (const w of line.Words || []) {
          const t = (w.WordText || "").trim();
          if (!t) continue;
          out.push({ t, x: w.Left, y: w.Top, w: w.Width, h: w.Height });
        }
      }
    }
    return out;
  }

  async function postToOcrSpace(blob, key, opts) {
    const fd = new FormData();
    fd.append("file", blob, "page.jpg");
    fd.append("language", "auto");
    fd.append("OCREngine", "2");
    fd.append("isOverlayRequired", "true");
    fd.append("scale", "true");
    fd.append("detectOrientation", "true");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeout || 45000);
    try {
      const res = await fetch("https://api.ocr.space/parse/image", {
        method: "POST",
        headers: { apikey: key },
        body: fd,
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error("ocr.space HTTP " + res.status);
      const json = await res.json();
      if (json.IsErroredOnProcessing) {
        throw new Error((json.ErrorMessage && String(json.ErrorMessage)) || "ocr.space error");
      }
      const first = (json.ParsedResults || [])[0] || {};
      const text = (first.ParsedText || "").replace(/\r/g, "").trim();
      return { text, words: wordsFromOcrSpace(json), engine: "server", via: "ocr.space" };
    } finally {
      clearTimeout(timer);
    }
  }

  async function serverOCR(blob, opts) {
    const server = (opts.serverUrl || DEFAULT_SERVER).replace(/\/+$/, "");
    if (!server) throw new Error("no server configured");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeout || 30000);
    try {
      const res = await fetch(server + "/ocr", {
        method: "POST",
        headers: { "Content-Type": blob.type || "image/jpeg", "X-ScannerForge-Lang": "auto" },
        body: blob,
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error("server HTTP " + res.status);
      const json = await res.json();
      if (!json || typeof json.text !== "string") throw new Error("bad server reply");
      return {
        text: json.text.replace(/\r/g, "").trim(),
        words: Array.isArray(json.words) ? json.words : [],
        w: json.w, h: json.h,
        engine: "server",
        via: json.via || "ocr.space",
        ms: json.ms,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  let workerPromise = null;

  async function getWorker(onProgress) {
    if (workerPromise) return workerPromise;
    await Loader.tesseract();
    const opts = {
      workerPath: "vendor/worker.min.js",
      corePath: "vendor/tesseract-core-simd-lstm.wasm.js",
      langPath: "lang",
      logger: (m) => { if (onProgress) onProgress(m); },
      errorHandler: (e) => { console.warn("tesseract", e); },
    };
    workerPromise = Tesseract.createWorker(LANGS, 1, opts).catch((e) => { workerPromise = null; throw e; });
    return workerPromise;
  }

  async function deviceOCR(blob, opts) {
    const onProgress = opts.onProgress || (() => {});
    const state = opts.state || {};
    if (opts.onStage) opts.onStage("download", 0);
    await Loader.ensureOcrAssets((frac) => { if (opts.onStage) opts.onStage("download", frac); });
    if (opts.onStage) opts.onStage("engine", 1);
    const worker = await getWorker((m) => {
      if (state.cancelled) return;
      onProgress(m);
    });
    if (state.cancelled) throw new Error("cancelled");
    const started = Date.now();
    const { data } = await worker.recognize(blob, {}, { text: true, blocks: true });
    if (state.cancelled) throw new Error("cancelled");
    return {
      text: (data.text || "").replace(/\r/g, "").trim(),
      words: wordsFromTesseract(data),
      engine: "device",
      via: "tesseract",
      ms: Date.now() - started,
      confidence: data.confidence,
    };
  }

  async function terminateWorker() {
    if (!workerPromise) return;
    try { const w = await workerPromise; await w.terminate(); } catch (e) { /* ignore */ }
    workerPromise = null;
  }

  /* Server first, on-device if the server is unreachable, slow, or over quota. */
  async function recognizePage(blob, opts) {
    const onStatus = opts.onStatus || (() => {});
    const errors = [];
    if (opts.mode !== "device") {
      try {
        onStatus("server");
        const out = await serverOCR(blob, opts);
        if (out.text || out.words.length) return out;
        errors.push("empty server result");
      } catch (e) {
        errors.push(String(e && e.message || e));
        if (opts.key) {
          try {
            onStatus("server-key");
            const out = await postToOcrSpace(blob, opts.key, opts);
            if (out.text || out.words.length) return out;
            errors.push("empty ocr.space result");
          } catch (e2) {
            errors.push(String(e2 && e2.message || e2));
          }
        }
      }
    }
    onStatus("device");
    const out = await deviceOCR(blob, opts);
    out.fellBack = errors.length > 0;
    out.fallbackReason = errors.join(" | ");
    return out;
  }

  global.OCR = { recognizePage, deviceOCR, serverOCR, terminateWorker, DEFAULT_SERVER, LANGS };
})(window);
