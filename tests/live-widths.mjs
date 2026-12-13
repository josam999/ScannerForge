import puppeteer from "puppeteer-core";
const SITE = "https://josam999.github.io/ScannerForge/";
const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox"] });
const page = await browser.newPage();
for (const w of [320, 360, 390, 412, 768, 1280]) {
  await page.setViewport({ width: w, height: 800, deviceScaleFactor: 1 });
  await page.goto(SITE, { waitUntil: "networkidle2" });
  await page.evaluate(() => new Promise((r) => { const t = setInterval(() => { if (window.__sf) { clearInterval(t); r(); } }, 100); }));
  const m = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
  }));
  console.log(`${w}px → layout ${m.scrollW}/${m.innerW} overflow ${m.overflow}`);
}
// manifest + icons + installability bits
const res = await page.evaluate(async () => {
  const man = await fetch("manifest.webmanifest");
  const j = man.ok ? await man.json() : null;
  const icons = [];
  for (const i of (j && j.icons) || []) {
    const r = await fetch(i.src);
    icons.push([i.src, r.status]);
  }
  return { manifest: man.status, name: j && j.name, display: j && j.display, icons, sw: !!navigator.serviceWorker };
});
console.log(JSON.stringify(res));
await browser.close();
