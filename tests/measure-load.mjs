/* First load on a throttled phone connection: time to interactive and bytes on the wire. */
import puppeteer from "puppeteer-core";
const URL = process.argv[2];
const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const cdp = await page.target().createCDPSession();
await cdp.send("Network.enable");
let bytes = 0;
cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength || 0; });
// Slow 4G: 1.6 Mbit down, 750 kbit up, 150 ms RTT
await cdp.send("Network.emulateNetworkConditions", {
  offline: false, latency: 150,
  downloadThroughput: (1.6 * 1024 * 1024) / 8,
  uploadThroughput: (750 * 1024) / 8,
});
const t0 = Date.now();
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 120000 });
const interactive = await page.evaluate(() => new Promise((resolve) => {
  const started = performance.now();
  const tick = () => {
    if (window.__sf) return resolve(Math.round(performance.now()));
    if (performance.now() - started > 60000) return resolve(-1);
    setTimeout(tick, 25);
  };
  tick();
}));
const paint = await page.evaluate(() => {
  const e = performance.getEntriesByType("paint").find((p) => p.name === "first-contentful-paint");
  return e ? Math.round(e.startTime) : null;
});
const heavy = await page.evaluate(() => [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src")));
console.log(JSON.stringify({
  url: URL,
  firstContentfulPaintMs: paint,
  interactiveMs: interactive,
  wallMs: Date.now() - t0,
  bytesOnTheWire: bytes,
  kb: Math.round(bytes / 1024),
  scripts: heavy,
}, null, 1));
await browser.close();
