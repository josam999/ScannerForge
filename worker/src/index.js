/**
 * ScannerForge OCR edge — a thin proxy that keeps the OCR.space key on the server.
 * The page image passes through here to OCR.space and is never stored or logged.
 */
const OCR_ENDPOINT = "https://api.ocr.space/parse/image";
const MAX_BYTES = 1_500_000;

const hits = new Map(); // best-effort per-isolate rate limiting

function corsHeaders(origin, env) {
  const allowed = (env.ALLOWED_ORIGINS || "https://josam999.github.io")
    .split(",").map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || allowed.includes("*");
  return {
    "Access-Control-Allow-Origin": ok ? origin : allowed[0],
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-ScannerForge-Lang",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(body, headers, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

function rateLimited(ip, limit = 40) {
  const now = Date.now();
  const bucket = hits.get(ip) || { count: 0, reset: now + 60_000 };
  if (now > bucket.reset) { bucket.count = 0; bucket.reset = now + 60_000; }
  bucket.count++;
  hits.set(ip, bucket);
  if (hits.size > 5000) hits.clear();
  return bucket.count > limit;
}

function wordsFromOcrSpace(payload) {
  const words = [];
  const results = payload.ParsedResults || [];
  for (const r of results) {
    const lines = (r.TextOverlay && r.TextOverlay.Lines) || [];
    for (const line of lines) {
      for (const w of line.Words || []) {
        const t = (w.WordText || "").trim();
        if (!t) continue;
        words.push({ t, x: w.Left, y: w.Top, w: w.Width, h: w.Height });
      }
    }
  }
  return words;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin, env);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    if (url.pathname === "/health" || url.pathname === "/") {
      return json({
        ok: true,
        service: "scannerforge-ocr",
        engine: "ocr.space engine 2",
        maxBytes: MAX_BYTES,
        note: "Nothing is stored. The image is forwarded to OCR.space and dropped.",
      }, cors);
    }

    if (url.pathname !== "/ocr") return json({ error: "not found" }, cors, 404);
    if (request.method !== "POST") return json({ error: "POST only" }, cors, 405);

    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim());
    if (origin && !allowed.includes(origin) && !allowed.includes("*")) {
      return json({ error: "origin not allowed" }, cors, 403);
    }

    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (rateLimited(ip)) return json({ error: "too many requests, slow down" }, cors, 429);

    const len = Number(request.headers.get("Content-Length") || 0);
    if (len > MAX_BYTES) return json({ error: "image too large", maxBytes: MAX_BYTES }, cors, 413);

    const buf = await request.arrayBuffer();
    if (!buf.byteLength) return json({ error: "empty body" }, cors, 400);
    if (buf.byteLength > MAX_BYTES) return json({ error: "image too large", maxBytes: MAX_BYTES }, cors, 413);

    const type = request.headers.get("Content-Type") || "image/jpeg";
    if (!/^image\/(jpeg|png|webp|bmp|tiff)/.test(type)) {
      return json({ error: "unsupported content type" }, cors, 415);
    }

    const form = new FormData();
    const ext = type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg";
    form.append("file", new Blob([buf], { type }), "page." + ext);
    form.append("language", "auto");
    form.append("OCREngine", "2");
    form.append("isOverlayRequired", "true");
    form.append("scale", "false");
    form.append("detectOrientation", "true");
    form.append("isTable", "false");

    const started = Date.now();
    let upstream;
    try {
      upstream = await fetch(OCR_ENDPOINT, {
        method: "POST",
        headers: { apikey: env.OCR_SPACE_KEY },
        body: form,
      });
    } catch (e) {
      return json({ error: "ocr.space unreachable" }, cors, 502);
    }

    let payload;
    try { payload = await upstream.json(); }
    catch (e) { return json({ error: "ocr.space returned no JSON" }, cors, 502); }

    if (!upstream.ok) {
      return json({ error: "ocr.space http " + upstream.status }, cors, 502);
    }
    if (payload.IsErroredOnProcessing) {
      const msg = String(payload.ErrorMessage || payload.ErrorDetails || "ocr failed");
      // quota / rate errors must reach the client as a soft failure so it falls back on-device
      const quota = /quota|limit|rate|E50[0-9]|too many/i.test(msg);
      return json({ error: msg, quota }, cors, quota ? 429 : 502);
    }

    const results = payload.ParsedResults || [];
    const first = results[0] || {};
    const text = String(first.ParsedText || "").replace(/\r/g, "").trim();
    const words = wordsFromOcrSpace(payload);

    return json({
      text,
      words,
      w: words.length ? Math.max(...words.map((w) => w.x + w.w)) : null,
      h: words.length ? Math.max(...words.map((w) => w.y + w.h)) : null,
      via: "ocr.space engine 2",
      ms: Date.now() - started,
      processingMs: Number(payload.ProcessingTimeInMilliseconds || 0),
    }, cors);
  },
};
