import puppeteer from "puppeteer-core";
import fs from "node:fs";
const URL = process.argv[2] || "http://127.0.0.1:8788/";
const fixture = process.argv[3] || "tests/fixtures/en-page.png";
const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new",
  args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const page = await browser.newPage();
await page.setViewport({ width: 420, height: 900, deviceScaleFactor: 2 });
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
await page.goto(URL, { waitUntil: "networkidle2", timeout: 40000 });
await page.evaluate(() => { window.__sf.state.settings.fast = false; window.__sf.state.settings.lang = "en"; });
const input = await page.$("#fileInput");
await input.uploadFile(process.cwd() + "/" + fixture);
await page.waitForSelector(".page-card", { timeout: 30000 });
const t0 = Date.now();
await page.evaluate(async () => { await window.__sf.runOcr(); });
const ms = Date.now() - t0;
const res = await page.evaluate(async () => {
  const pages = window.__sf.state.pages;
  const first = pages[0];
  const pdf = await window.PdfExport.buildPdf(pages, { textLayer: true });
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < pdf.bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, pdf.bytes.subarray(i, i + chunk));
  }
  const b64 = btoa(bin);
  return { engine: first.ocr && first.ocr.engine, text: first.ocr && first.ocr.text, words: first.ocr && first.ocr.words.length,
           w: first.ocr && first.ocr.w, h: first.ocr && first.ocr.h, pagesWithText: pdf.pagesWithText, diag: pdf.diag, b64 };
});
fs.writeFileSync("/tmp/out-device.pdf", Buffer.from(res.b64, "base64"));
console.log("ocr ms:", ms, "engine:", res.engine, "words:", res.words, "dims:", res.w + "x" + res.h, "pdf pages with text:", res.pagesWithText);
console.log("diag:", JSON.stringify(res.diag));
console.log("--- text head ---");
console.log((res.text || "").slice(0, 600));
await browser.close();
