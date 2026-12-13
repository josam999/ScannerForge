/* Proves the production path: the real Worker, the real key, a real page, in a real browser. */
import puppeteer from "puppeteer-core";
const APP = process.argv[2] || "http://127.0.0.1:8788/";
const SERVER = process.argv[3] || "https://scannerforge-ocr.josami0001.workers.dev";
const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const page = await browser.newPage();
await page.setViewport({ width: 420, height: 900, deviceScaleFactor: 2 });
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
await page.goto(APP, { waitUntil: "networkidle2", timeout: 40000 });
await page.evaluate((server) => {
  window.__sf.state.settings.fast = true;
  window.__sf.state.settings.server = server;
  window.__sf.state.settings.key = "";
}, SERVER);
const input = await page.$("#fileInput");
await input.uploadFile(process.cwd() + "/tests/fixtures/photo-skew-shadow.jpg");
await page.waitForSelector(".page-card", { timeout: 30000 });
const t0 = Date.now();
const out = await page.evaluate(async () => { await window.__sf.runOcr(); const p = window.__sf.state.pages[0]; return { engine: p.ocr.engine, via: p.ocr.via, words: p.ocr.words.length, ms: p.ocr.ms, fellBack: !!p.ocr.fellBack, text: (p.ocr.text || "").slice(0, 220) }; });
console.log("wall ms:", Date.now() - t0);
console.log(JSON.stringify(out, null, 1));
await page.screenshot({ path: "/tmp/live-text.png", fullPage: false });
await browser.close();
