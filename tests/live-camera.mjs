import puppeteer from "puppeteer-core";
const SITE = "https://josam999.github.io/ScannerForge/";
const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new",
  args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
const page = await browser.newPage();
await page.setViewport({ width: 412, height: 892, deviceScaleFactor: 2 });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(SITE, { waitUntil: "networkidle2" });
await page.evaluate(() => new Promise((r) => { const t = setInterval(() => { if (window.__sf) { clearInterval(t); r(); } }, 100); }));
await page.click("#btnCamera");
await new Promise((r) => setTimeout(r, 2500));
const cam = await page.evaluate(() => ({
  cameraVisible: !document.getElementById("view-camera").classList.contains("hidden"),
  videoW: document.getElementById("video").videoWidth,
  videoH: document.getElementById("video").videoHeight,
  hint: document.getElementById("camHint").textContent,
}));
console.log("camera:", JSON.stringify(cam));
await page.screenshot({ path: "/downloads/sf-live-camera.png" });
await page.evaluate(() => document.getElementById("camShutter").click()); // a tap: the handler is a click listener
await new Promise((r) => setTimeout(r, 2500));
const after = await page.evaluate(() => ({
  pages: window.__sf.state.pages.length,
  editOpen: !document.getElementById("view-edit").classList.contains("hidden"),
  handles: document.querySelectorAll(".handle").length,
  pageSize: window.__sf.state.pages[0] ? window.__sf.state.pages[0].w + "x" + window.__sf.state.pages[0].h : null,
}));
console.log("after shutter:", JSON.stringify(after));
await page.screenshot({ path: "/downloads/sf-live-edit.png" });
console.log("errors:", errors.length ? errors.join(" | ") : "none");
await browser.close();
