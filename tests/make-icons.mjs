import puppeteer from "puppeteer-core";
const svg = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="#2f81f7"/><stop offset="1" stop-color="#1f4f9e"/></linearGradient></defs>
<rect width="512" height="512" rx="96" fill="url(#g)"/>
<g fill="none" stroke="#ffffff" stroke-width="26" stroke-linecap="round" stroke-linejoin="round">
<path d="M112 176v-40a24 24 0 0 1 24-24h40"/>
<path d="M400 176v-40a24 24 0 0 0-24-24h-40"/>
<path d="M112 336v40a24 24 0 0 0 24 24h40"/>
<path d="M400 336v40a24 24 0 0 1-24 24h-40"/>
<path d="M96 256h320" stroke-width="16" opacity="0.75"/>
</g>
<rect x="168" y="196" width="176" height="120" rx="10" fill="#ffffff" opacity="0.92"/>
<g stroke="#1f4f9e" stroke-width="12" stroke-linecap="round">
<path d="M196 232h120"/><path d="M196 262h120"/><path d="M196 292h72"/>
</g></svg>`;
const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox"] });
for (const size of [192, 512]) {
  const page = await browser.newPage();
  await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(size)}</body></html>`);
  await page.screenshot({ path: `assets/icon-${size}.png`, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  await page.close();
}
await browser.close();
console.log("icons written");
