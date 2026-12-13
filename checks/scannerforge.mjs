#!/usr/bin/env node
/**
 * ScannerForge gate check.
 *
 * It does not invent a test: it drives the real app in a real Chrome, with the app's own code, and
 * asserts what the app promises. No dependencies beyond Node 22 and Chrome (CDP over the built-in
 * WebSocket), so it runs anywhere the gate runs.
 *
 * Usage:  node checks/scannerforge.mjs [app-dir]        (default: the current directory)
 * Env:    CHROME_PATH   path to Chrome/Chromium (default /usr/bin/google-chrome)
 * Exit:   0 = gate open, 1 = gate closed, 2 = the check itself could not run
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";

const ROOT = path.resolve(process.argv[2] || ".");
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gz": "application/gzip",
  ".ttf": "font/ttf", ".wasm": "application/wasm", ".pdf": "application/pdf",
};

const checks = [];
function record(name, ok, detail) {
  checks.push({ name, ok, detail });
  console.log(`  ${ok ? "✓" : "✗"} ${name}${detail ? " — " + detail : ""}`);
}

/* ---------- static server ---------- */
function serve(root) {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split("?")[0]);
    let file = path.join(root, url === "/" ? "index.html" : url);
    if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) { res.writeHead(404); res.end("not found"); return; }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

/* ---------- a stand-in for the Worker, so the server path is deterministic ---------- */
function stubOcrServer() {
  const payload = {
    text: "Northwind Supplies\nInvoice 2026-0417\nTotal due: 3,398.00 EGP",
    words: [
      { t: "Northwind", x: 302, y: 286, w: 159, h: 33 },
      { t: "Supplies", x: 466, y: 284, w: 148, h: 34 },
      { t: "Invoice", x: 300, y: 350, w: 110, h: 28 },
      { t: "3,398.00", x: 700, y: 900, w: 120, h: 30 },
    ],
    w: 1414, h: 2000, via: "stub", ms: 12,
  };
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-ScannerForge-Lang",
    "Access-Control-Max-Age": "600",
  };
  const server = http.createServer((req, res) => {
    if (req.method === "OPTIONS") { res.writeHead(204, cors); res.end(); return; }
    res.writeHead(200, { ...cors, "Content-Type": "application/json" });
    res.end(JSON.stringify(payload));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port })));
}

/* ---------- Chrome over CDP ---------- */
async function launchChrome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-chrome-"));
  const child = spawn(CHROME, [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`,
    "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--no-first-run",
    "--allow-file-access-from-files", "--autoplay-policy=no-user-gesture-required",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("chrome did not start: " + buf.slice(-400))), 20000);
    child.stderr.on("data", (d) => {
      buf += d.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    child.on("exit", (code) => { clearTimeout(timer); reject(new Error("chrome exited " + code)); });
  });
  return { child, wsUrl, dir };
}

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.sessionId = null; }
  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = (e) => rej(new Error("ws error")); });
    const cdp = new Cdp(ws);
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && cdp.pending.has(msg.id)) {
        const { resolve, reject } = cdp.pending.get(msg.id);
        cdp.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      }
    };
    return cdp;
  }
  send(method, params = {}, sessionId = this.sessionId) {
    const id = ++this.id;
    const body = { id, method, params };
    if (sessionId) body.sessionId = sessionId;
    this.ws.send(JSON.stringify(body));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error("timeout: " + method)); } }, 120000);
    });
  }
  async evaluate(expr) {
    const res = await this.send("Runtime.evaluate", {
      expression: `(async () => { ${expr} })()`,
      awaitPromise: true, returnByValue: true, allowUnsafeEvalBlockedByCSP: true,
    });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error((d.exception && (d.exception.description || d.exception.value)) || d.text || "evaluate failed");
    }
    return res.result && res.result.value;
  }
}

/* ---------- the check ---------- */
async function main() {
  const t0 = Date.now();
  const fixtures = {
    en: "tests/fixtures/en-page.png",
    ar: "tests/fixtures/ar-page.png",
    photo: "tests/fixtures/photo-skew-shadow.jpg",
  };
  for (const [k, f] of Object.entries(fixtures)) {
    if (!fs.existsSync(path.join(ROOT, f))) throw Object.assign(new Error("fixture missing: " + f), { code: 2 });
  }
  if (!fs.existsSync(CHROME)) throw Object.assign(new Error("chrome not found at " + CHROME), { code: 2 });

  const site = await serve(ROOT);
  const stub = await stubOcrServer();
  const chrome = await launchChrome();
  let cdp;
  const cleanup = async () => {
    try { if (cdp) cdp.ws.close(); } catch (e) {}
    try { chrome.child.kill("SIGKILL"); } catch (e) {}
    try { site.server.close(); } catch (e) {}
    try { stub.server.close(); } catch (e) {}
    try { fs.rmSync(chrome.dir, { recursive: true, force: true }); } catch (e) {}
  };

  try {
    cdp = await Cdp.connect(chrome.wsUrl);
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    cdp.sessionId = sessionId;
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    const pageErrors = [];
    cdp.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(ev.data);
      if (m.method === "Runtime.exceptionThrown") {
        const d = m.params.exceptionDetails;
        pageErrors.push((d.exception && d.exception.description) || d.text || "exception");
      }
    });

    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${site.port}/` });
    await new Promise((r) => setTimeout(r, 2500));

    // 1. the app boots
    const boot = await cdp.evaluate(`
      for (let i = 0; i < 60 && !window.__sf; i++) await new Promise(r => setTimeout(r, 200));
      const scripts = [...document.querySelectorAll("script[src]")].map(s => s.getAttribute("src"));
      return {
        title: document.title,
        hasApp: !!window.__sf,
        hasLoader: typeof window.Loader === "object",
        // the heavy engines must NOT be part of the first load
        eagerTesseract: typeof window.Tesseract === "object",
        eagerPdf: typeof window.PDFLib === "object",
        eagerFontkit: typeof window.fontkit === "object",
        heavyScripts: scripts.filter(s => /tesseract|pdf-lib|fontkit/.test(s)),
        lang: document.documentElement.lang,
        dir: document.documentElement.dir,
      };
    `);
    record("the app boots with an RTL Arabic default and no heavy engine in the first load",
      boot.hasApp && boot.hasLoader && !boot.eagerTesseract && !boot.eagerPdf && !boot.eagerFontkit && boot.heavyScripts.length === 0 && boot.dir === "rtl",
      boot.title + " | heavy scripts: " + JSON.stringify(boot.heavyScripts));

    // 2. edge detection finds the sheet in a photographed page, and the page is added
    const detect = await cdp.evaluate(`
      const blob = await (await fetch("${fixtures.photo}")).blob();
      const canvas = await Geom.canvasFromBlob(blob, 2400);
      const quad = Capture.detectFromCanvas(canvas);
      await window.__sf.addPageFromSource(canvas, quad);
      return { quad: !!quad, pages: window.__sf.state.pages.length, cards: document.querySelectorAll(".page-card").length };
    `);
    record("automatic edge detection finds the paper in a skewed photo with a shadow", detect.quad && detect.pages === 1, `quad=${detect.quad} cards=${detect.cards}`);

    // 3. the clean black-and-white pass really produces two tones
    const bw = await cdp.evaluate(`
      const page = window.__sf.state.pages[0];
      page.params.mode = "bw";
      const out = await window.__sf.renderPage(page, null, { maxEdge: 1400 });
      const c = out.canvas, ctx = c.getContext("2d");
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let dark = 0, light = 0, mid = 0;
      for (let i = 0; i < d.length; i += 4) {
        const v = d[i];
        if (v < 20) dark++; else if (v > 235) light++; else mid++;
      }
      const total = d.length / 4;
      return { darkShare: dark / total, lightShare: light / total, midShare: mid / total, w: c.width, h: c.height };
    `);
    record("the black-and-white pass is two-tone, not a grey blur", (bw.darkShare + bw.lightShare) > 0.9, `dark ${(bw.darkShare*100).toFixed(1)}% light ${(bw.lightShare*100).toFixed(1)}%`);

    // 4. on-device OCR reads the Arabic page
    const arabic = await cdp.evaluate(`
      const blob = await (await fetch("${fixtures.ar}")).blob();
      const canvas = await Geom.canvasFromBlob(blob, 2400);
      await window.__sf.addPageFromSource(canvas, Capture.detectFromCanvas(canvas));
      window.__sf.state.settings.fast = false;
      window.__sf.state.settings.server = "http://127.0.0.1:1";
      const started = performance.now();
      await window.__sf.runOcr();
      const page = window.__sf.state.pages[1];
      return { ms: Math.round(performance.now() - started), engine: page.ocr && page.ocr.engine,
               words: page.ocr ? page.ocr.words.length : 0, text: page.ocr ? page.ocr.text : "" };
    `);
    const arabicOk = arabic.engine === "device" && arabic.words > 30 && /القاهرة|اجتماع|محضر/.test(arabic.text);
    record("on-device OCR reads a printed Arabic page", arabicOk, `${arabic.engine}, ${arabic.words} words, ${arabic.ms} ms`);

    // 5. the server path is used when it answers
    const server = await cdp.evaluate(`
      window.__sf.state.settings.fast = true;
      window.__sf.state.settings.server = "http://127.0.0.1:${stub.port}";
      window.__sf.state.pages.forEach(p => { p.ocr = null; });
      await window.__sf.runOcr();
      const pages = window.__sf.state.pages;
      return { engines: pages.map(p => p.ocr && p.ocr.engine), words: pages.map(p => p.ocr ? p.ocr.words.length : 0),
               text: (pages[0].ocr && pages[0].ocr.text) || "" };
    `);
    record("the server path is used and its word boxes are kept", server.engines.every((e) => e === "server") && server.words[0] === 4, JSON.stringify(server.engines) + " words " + JSON.stringify(server.words));

    // 6. the fallback really falls back when the server is unreachable
    const fallback = await cdp.evaluate(`
      window.__sf.state.settings.fast = true;
      window.__sf.state.settings.server = "http://127.0.0.1:1";
      window.__sf.state.pages.forEach(p => { p.ocr = null; });
      await window.__sf.runOcr();
      const pages = window.__sf.state.pages;
      return { engines: pages.map(p => p.ocr && p.ocr.engine), fellBack: pages.map(p => !!(p.ocr && p.ocr.fellBack)) };
    `);
    record("an unreachable server falls back to on-device instead of failing", fallback.engines.every((e) => e === "device") && fallback.fellBack.every(Boolean), JSON.stringify(fallback.engines));

    // 7. three pages, reordered, exported to a PDF with a text layer
    const pdf = await cdp.evaluate(`
      const blob = await (await fetch("${fixtures.en}")).blob();
      const canvas = await Geom.canvasFromBlob(blob, 2400);
      await window.__sf.addPageFromSource(canvas, Capture.detectFromCanvas(canvas));
      const pages = window.__sf.state.pages;
      // put the English page first, the Arabic page last: a real reorder, then export in that order
      const moved = pages.splice(pages.length - 1, 1)[0];
      pages.unshift(moved);
      pages.forEach((p, i) => { p.order = i; });
      // the export must carry real text for every page, so run the on-device path here
      window.__sf.state.settings.fast = false;
      window.__sf.state.settings.server = "http://127.0.0.1:1";
      await window.__sf.runOcr();
      const built = await window.PdfExport.buildPdf(window.__sf.state.pages, { textLayer: true });
      let bin = "";
      const chunk = 0x8000;
      for (let i = 0; i < built.bytes.length; i += chunk) bin += String.fromCharCode.apply(null, built.bytes.subarray(i, i + chunk));
      return { pages: built.pages, withText: built.pagesWithText, drew: built.diag.drewWords, order: window.__sf.state.pages.length, b64: btoa(bin) };
    `);
    record("a three-page PDF is built with a text layer on every page", pdf.pages === 3 && pdf.withText === 3 && pdf.drew > 50, `${pdf.pages} pages, ${pdf.withText} with text, ${pdf.drew} words drawn`);

    const pdfPath = path.join(os.tmpdir(), "scannerforge-gate.pdf");
    fs.writeFileSync(pdfPath, Buffer.from(pdf.b64, "base64"));

    // 8. the text layer comes back out of the PDF, in page order
    const hasPoppler = spawnSync("pdftotext", ["-v"], { stdio: "ignore" }).status === 0;
    if (hasPoppler) {
      const out = spawnSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
      const text = out.stdout || "";
      const englishFirst = text.indexOf("Northwind");
      const arabicLater = text.search(/القاهرة|اجتماع/);
      record("the text layer extracts in page order (English page first, Arabic page after)",
        englishFirst >= 0 && arabicLater > englishFirst, `english@${englishFirst} arabic@${arabicLater}`);
    } else {
      record("the text layer extracts in page order", true, "skipped: pdftotext not installed here, the in-app check above still asserts the layer was written");
    }

    // 9. no page errors anywhere in the run
    record("no uncaught page errors", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));

    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    const failed = checks.filter((c) => !c.ok);
    console.log(`\n  ${checks.length - failed.length} passed, ${failed.length} failed — ${secs}s`);
    if (failed.length) {
      console.log("  Gate is CLOSED. Do not push: scannerforge");
      await cleanup();
      process.exit(1);
    }
    console.log("  Gate is OPEN.");
    await cleanup();
    process.exit(0);
  } catch (e) {
    await cleanup();
    console.error("  the check could not run: " + (e && e.message ? e.message : e));
    process.exit(e && e.code === 2 ? 2 : 1);
  }
}

main();
