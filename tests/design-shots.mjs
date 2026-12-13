/* Phone-width screenshots of every screen, plus a measured contrast pass (no eyeballing). */
import puppeteer from "puppeteer-core";
const APP = process.argv[2] || "http://127.0.0.1:8788/";
const OUT = "/downloads";

const lum = (rgb) => {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const parse = (str) => {
  const m = String(str).match(/\d+(\.\d+)?/g);
  if (!m) return null;
  return [Number(m[0]), Number(m[1]), Number(m[2])];
};
const ratio = (fg, bg) => {
  const a = lum(fg), b = lum(bg);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
};

const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new",
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.goto(APP, { waitUntil: "networkidle2" });
await page.evaluate(() => new Promise((r) => { const t = setInterval(() => { if (window.__sf) { clearInterval(t); r(); } }, 100); }));
await new Promise((r) => setTimeout(r, 500));
await page.screenshot({ path: OUT + "/design-1-home-empty.png" });

// a second scan so "recent scans" has something real in it
await page.evaluate(async () => {
  const blob = await (await fetch("tests/fixtures/en-page.png")).blob();
  const canvas = await Geom.canvasFromBlob(blob, 1600);
  await window.__sf.addPageFromSource(canvas, null);
  await window.__sf.state.pages.length && (window.__sf.state.pages[0].ocr = null);
});
await new Promise((r) => setTimeout(r, 400));
await page.evaluate(() => document.getElementById("btnNewScan").click());
await new Promise((r) => setTimeout(r, 400));
await page.evaluate(async () => {
  const blob = await (await fetch("tests/fixtures/ar-page.png")).blob();
  const canvas = await Geom.canvasFromBlob(blob, 1600);
  await window.__sf.addPageFromSource(canvas, null);
  const b2 = await (await fetch("tests/fixtures/photo-skew-shadow.jpg")).blob();
  const c2 = await Geom.canvasFromBlob(b2, 1600);
  await window.__sf.addPageFromSource(c2, Capture.detectFromCanvas(c2));
});
await new Promise((r) => setTimeout(r, 600));
await page.screenshot({ path: OUT + "/design-2-home-pages.png" });

// camera (fake device, granted)
await page.evaluate(() => document.getElementById("btnCamera").click());
await new Promise((r) => setTimeout(r, 2600));
await page.screenshot({ path: OUT + "/design-3-camera.png" });
await page.evaluate(() => { document.getElementById("camClose").click(); });

// editor: crop then enhance
await page.evaluate(() => window.__sf.openEdit(window.__sf.state.pages[0].id));
await new Promise((r) => setTimeout(r, 700));
await page.screenshot({ path: OUT + "/design-4-crop.png" });
await page.evaluate(() => document.getElementById("editNext").click());
await new Promise((r) => setTimeout(r, 1200));
await page.evaluate(() => { const c = document.querySelectorAll(".side-tools .circ"); if (c[4]) c[4].click(); });
await new Promise((r) => setTimeout(r, 700));
await page.screenshot({ path: OUT + "/design-5-enhance.png" });

// contrast, measured on the real DOM
const samples = await page.evaluate(() => {
  const pick = (sel, label) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    let bg = cs.backgroundColor, node = el;
    const solid = (v) => v && v !== "rgba(0, 0, 0, 0)" && v !== "transparent";
    while (node && !solid(bg)) {
      const img = getComputedStyle(node).backgroundImage;
      const m = img && img.match(/rgba?\([^)]+\)/);
      if (m) { bg = m[0]; break; }
      node = node.parentElement;
      if (node) bg = getComputedStyle(node).backgroundColor;
    }
    return { label, sel, fg: cs.color, bg, size: parseFloat(cs.fontSize), weight: cs.fontWeight };
  };
  return [
    pick(".page-title", "title on page"),
    pick(".page-sub", "subtitle on page"),
    pick(".scan-card .scan-txt strong", "primary action label"),
    pick(".scan-card .scan-txt span", "primary action hint"),
    pick(".import-card strong", "secondary action label"),
    pick(".step strong", "step title on card"),
    pick(".step span span", "step text on card"),
    pick(".engine-note", "engine note"),
    pick(".pages-head strong", "pages count"),
    pick(".page-card .badge", "engine badge"),
    pick(".btn.small.primary", "primary small button"),
    pick(".edit-step-label", "editor step label"),
    pick(".side-panel label", "slider label"),
  ].filter(Boolean);
});

let worst = 99, failures = [];
for (const s of samples) {
  const fg = parse(s.fg), bg = parse(s.bg);
  if (!fg || !bg) { failures.push(s.label + " (unreadable colours)"); continue; }
  const r = ratio(fg, bg);
  const large = s.size >= 24 || (s.size >= 18.66 && Number(s.weight) >= 700);
  const need = large ? 3 : 4.5;
  const pass = r >= need;
  if (r < worst) worst = r;
  console.log(`${pass ? "✓" : "✗"} ${s.label}: ${r.toFixed(2)}:1 (needs ${need}:1)`);
  if (!pass) failures.push(`${s.label} ${r.toFixed(2)}:1`);
}
console.log(failures.length ? `CONTRAST FAILURES: ${failures.join(", ")}` : `all ${samples.length} text surfaces pass, lowest ${worst.toFixed(2)}:1`);
await browser.close();
process.exit(failures.length ? 1 : 0);
