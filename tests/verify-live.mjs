/* End-to-end check of the deployed site: same assertions as the gate, plus offline. */
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const SITE = "https://josam999.github.io/ScannerForge/";
const results = [];
const ok = (name, pass, detail) => { results.push({ name, pass }); console.log(`${pass ? "✓" : "✗"} ${name}${detail ? " — " + detail : ""}`); };
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex").slice(0, 12);

/* 1. the deployed files are the files I gated */
for (const f of ["index.html", "js/app.js", "js/pdfexport.js", "js/ocr.js", "sw.js", "worker/src/index.js", "README.md"]) {
  const local = fs.readFileSync(f);
  const res = await fetch(SITE + f);
  const remote = Buffer.from(await res.arrayBuffer());
  ok(`deployed ${f} matches the gated tree`, res.ok && sha(local) === sha(remote), `${sha(local)} vs ${sha(remote)}`);
}

const b64 = (p) => fs.readFileSync(p).toString("base64");
const fixtures = { ar: b64("tests/fixtures/ar-page.png"), photo: b64("tests/fixtures/photo-skew-shadow.jpg") };

const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const page = await browser.newPage();
await page.setViewport({ width: 412, height: 892, deviceScaleFactor: 2 });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(SITE, { waitUntil: "networkidle2", timeout: 60000 });
await page.evaluate(() => new Promise((r) => { const t = setInterval(() => { if (window.__sf) { clearInterval(t); r(); } }, 100); }));
ok("the live app boots", true, await page.title());

const addPage = async (key) => page.evaluate(async (data) => {
  const img = new Image();
  img.src = "data:image/png;base64," + data;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext("2d").drawImage(img, 0, 0);
  const quad = Capture.detectFromCanvas(c);
  await window.__sf.addPageFromSource(c, quad);
  return { quad: !!quad, pages: window.__sf.state.pages.length };
}, key === "ar" ? fixtures.ar : fixtures.photo);

console.log("added:", JSON.stringify(await addPage("ar")));
console.log("added:", JSON.stringify(await addPage("photo")));

/* 2. the server path, through the real Worker, from the real Pages origin */
const server = await page.evaluate(async () => {
  window.__sf.state.settings.fast = true;
  window.__sf.state.settings.server = "https://scannerforge-ocr.josami0001.workers.dev";
  window.__sf.state.pages.forEach((p) => { p.ocr = null; });
  await window.__sf.runOcr();
  return window.__sf.state.pages.map((p) => ({ engine: p.ocr && p.ocr.engine, words: p.ocr ? p.ocr.words.length : 0, ms: p.ocr && p.ocr.ms, fellBack: !!(p.ocr && p.ocr.fellBack) }));
});
ok("the live site uses the Worker and gets text back", server.every((p) => p.engine === "server" && p.words > 30), JSON.stringify(server));

/* 3. fallback with the Worker unreachable */
const fallback = await page.evaluate(async () => {
  window.__sf.state.settings.server = "https://scannerforge-ocr.josami0001.workers.dev.invalid";
  window.__sf.state.pages.forEach((p) => { p.ocr = null; });
  await window.__sf.runOcr();
  return window.__sf.state.pages.map((p) => ({ engine: p.ocr && p.ocr.engine, fellBack: !!(p.ocr && p.ocr.fellBack) }));
});
ok("with the Worker unreachable the live site falls back on-device", fallback.every((p) => p.engine === "device" && p.fellBack), JSON.stringify(fallback));

/* 4. a two-page PDF with the text layer, read back out */
const pdf = await page.evaluate(async () => {
  window.__sf.state.settings.server = "https://scannerforge-ocr.josami0001.workers.dev";
  window.__sf.state.pages.forEach((p) => { p.ocr = null; });
  await window.__sf.runOcr();
  const built = await window.PdfExport.buildPdf(window.__sf.state.pages, { textLayer: true });
  let bin = "";
  for (let i = 0; i < built.bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, built.bytes.subarray(i, i + 0x8000));
  return { pages: built.pages, withText: built.pagesWithText, drew: built.diag.drewWords, b64: btoa(bin) };
});
fs.writeFileSync("/tmp/live.pdf", Buffer.from(pdf.b64, "base64"));
const txt = spawnSync("pdftotext", ["-layout", "/tmp/live.pdf", "-"], { encoding: "utf8" }).stdout || "";
const arAt = txt.search(/القاهرة|اجتماع/);
const enAt = txt.indexOf("Northwind");
ok("the exported PDF carries both pages' text in order", pdf.pages === 2 && pdf.withText === 2 && arAt >= 0 && enAt > arAt, `pages ${pdf.pages}/${pdf.withText}, arabic@${arAt} english@${enAt}, ${pdf.drew} words`);

/* 5. offline: the app still boots with the network cut */
const cdp = await page.target().createCDPSession();
await cdp.send("Network.enable");
await cdp.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => {});
await new Promise((r) => setTimeout(r, 3000));
const offline = await page.evaluate(() => ({
  hasApp: !!window.__sf,
  title: document.title,
  pagesKept: window.__sf ? window.__sf.state.pages.length : -1,
  controlled: !!navigator.serviceWorker.controller,
}));
ok("the app still opens with no connection, pages kept", offline.hasApp && offline.pagesKept >= 2, JSON.stringify(offline));
await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

ok("no uncaught page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
await page.screenshot({ path: "/downloads/sf-live-offline.png" });
await browser.close();
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
