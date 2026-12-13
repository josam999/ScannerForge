import puppeteer from "puppeteer-core";
const APP = "http://127.0.0.1:8788/";
const SERVER = "https://scannerforge-ocr.josami0001.workers.dev";
const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const page = await browser.newPage();
await page.setViewport({ width: 412, height: 892, deviceScaleFactor: 2 });
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
await page.goto(APP, { waitUntil: "networkidle2", timeout: 40000 });
await page.evaluate((s) => { window.__sf.state.settings.fast = true; window.__sf.state.settings.server = s; }, SERVER);
const input = await page.$("#fileInput");
await input.uploadFile(process.cwd() + "/tests/fixtures/ar-page.png");
await page.waitForSelector(".page-card", { timeout: 30000 });
await page.evaluate(async () => { await window.__sf.runOcr(); });
const serverAr = await page.evaluate(() => { const p = window.__sf.state.pages[0]; return { engine: p.ocr.engine, words: p.ocr.words.length, ms: p.ocr.ms, text: (p.ocr.text || "").slice(0, 300) }; });
console.log("ARABIC via server:", JSON.stringify(serverAr, null, 1));
// same page on device, for the honest comparison
await page.evaluate(async () => { window.__sf.state.settings.fast = false; window.__sf.state.pages.forEach(p => p.ocr = null); await window.__sf.runOcr(); });
const devAr = await page.evaluate(() => { const p = window.__sf.state.pages[0]; return { engine: p.ocr.engine, words: p.ocr.words.length, ms: p.ocr.ms, text: (p.ocr.text || "").slice(0, 300) }; });
console.log("ARABIC on device:", JSON.stringify(devAr, null, 1));
// screenshots
await page.evaluate(async () => { window.__sf.state.settings.fast = true; window.__sf.state.settings.server = "https://scannerforge-ocr.josami0001.workers.dev"; window.__sf.state.pages.forEach(p => p.ocr = null); await window.__sf.runOcr(); });
await page.evaluate(() => { document.getElementById("view-text").classList.add("hidden"); document.getElementById("view-home").classList.remove("hidden"); });
await new Promise((r) => setTimeout(r, 800));
await page.screenshot({ path: "/downloads/sf-1-pages.png" });
await page.evaluate(() => window.__sf.openEdit(window.__sf.state.pages[0].id));
await new Promise((r) => setTimeout(r, 900));
await page.screenshot({ path: "/downloads/sf-2-crop.png" });
await page.click("#editNext");
await new Promise((r) => setTimeout(r, 1600));
await page.screenshot({ path: "/downloads/sf-3-enhance.png" });
await page.evaluate(() => { document.getElementById("view-edit").classList.add("hidden"); document.getElementById("view-home").classList.remove("hidden"); });
await page.evaluate(() => {
  const body = document.getElementById("textBody");
  document.getElementById("view-home").classList.add("hidden");
  document.getElementById("view-text").classList.remove("hidden");
});
await new Promise((r) => setTimeout(r, 400));
await page.screenshot({ path: "/downloads/sf-4-text.png" });
await browser.close();
