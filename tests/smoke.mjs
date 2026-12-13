import puppeteer from "puppeteer-core";
const URL = process.argv[2] || "http://127.0.0.1:8788/";
const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new",
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-fake-ui-for-media-stream"] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
await page.goto(URL, { waitUntil: "networkidle2", timeout: 30000 });
console.log("title:", await page.title());
console.log("dir:", await page.evaluate(() => document.documentElement.dir));

const input = await page.$("#fileInput");
await input.uploadFile(process.cwd() + "/tests/fixtures/en-page.png");
await page.waitForSelector(".page-card", { timeout: 20000 });
console.log("cards:", await page.$$eval(".page-card", (n) => n.length));
console.log("count text:", await page.$eval("#pagesCount", (n) => n.textContent));
await page.screenshot({ path: "/tmp/smoke-home.png" });

// open the editor on page 1
await page.click(".page-card");
await page.waitForSelector("#view-edit:not(.hidden)", { timeout: 10000 });
await new Promise((r) => setTimeout(r, 600));
console.log("handles:", await page.$$eval(".handle", (n) => n.length));
await page.screenshot({ path: "/tmp/smoke-crop.png" });

await page.click("#editNext");           // crop -> enhance
await new Promise((r) => setTimeout(r, 1200));
console.log("side circles:", await page.$$eval(".side-tools .circ", (n) => n.length));
await page.screenshot({ path: "/tmp/smoke-enhance.png" });
await page.click("#editNext");           // save
await page.waitForSelector("#view-home:not(.hidden)", { timeout: 20000 });
console.log("after save cards:", await page.$$eval(".page-card", (n) => n.length));

// build a PDF straight through the library, without the download step
const pdf = await page.evaluate(async () => {
  const pages = window.__sf.state.pages;
  const res = await window.PdfExport.buildPdf(pages, { textLayer: false });
  return { bytes: res.bytes.length, pages: res.pages };
});
console.log("pdf:", JSON.stringify(pdf));

console.log("errors:", errors.length ? errors.join(" | ") : "none");
await browser.close();
