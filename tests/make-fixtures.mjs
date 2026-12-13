/* Builds the real test pages used to check ScannerForge: printed English, printed Arabic,
   and a photographed page with skew and a shadow. */
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";

const OUT = path.join(process.cwd(), "tests/fixtures");
const chrome = "/usr/bin/google-chrome";

const EN_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
@page{size:A4;margin:0}
body{margin:0;background:#fff;font-family:Georgia,"Times New Roman",serif;color:#111}
.page{width:1240px;height:1754px;padding:110px 120px;box-sizing:border-box}
h1{font-size:44px;margin:0 0 6px;letter-spacing:-.5px}
.meta{font-size:19px;color:#444;margin-bottom:34px}
h2{font-size:24px;margin:34px 0 10px}
p{font-size:21px;line-height:1.55;margin:0 0 14px}
table{width:100%;border-collapse:collapse;margin:22px 0;font-size:20px}
th,td{text-align:left;padding:10px 8px;border-bottom:1px solid #bbb}
.total{font-size:24px;font-weight:bold;text-align:right;margin-top:16px}
.small{font-size:16px;color:#555;margin-top:60px;line-height:1.5}
</style></head><body><div class="page">
<h1>Northwind Supplies</h1>
<div class="meta">Invoice 2026-0417 &nbsp;·&nbsp; 14 December 2026 &nbsp;·&nbsp; Cairo branch</div>
<p>Dear Ms. Hana Farouk,</p>
<p>Thank you for your order of archiving boxes and document folders. The items were dispatched on 12 December and should reach the Dokki office within two working days.</p>
<h2>Order summary</h2>
<table>
<tr><th>Item</th><th>Quantity</th><th>Unit price</th><th>Amount</th></tr>
<tr><td>Archive box, heavy duty</td><td>24</td><td>85.00 EGP</td><td>2,040.00 EGP</td></tr>
<tr><td>Document folder, A4</td><td>60</td><td>18.50 EGP</td><td>1,110.00 EGP</td></tr>
<tr><td>Binding clips, pack of 50</td><td>4</td><td>62.00 EGP</td><td>248.00 EGP</td></tr>
</table>
<div class="total">Total due: 3,398.00 EGP</div>
<p>Payment is due within 30 days of the invoice date. If you have any question about this order, reply to this letter or call the branch on 02 2735 4410.</p>
<div class="small">Northwind Supplies, 18 El Batal Ahmed Abdel Aziz Street, Mohandessin, Giza.<br>
Tax registration 214-887-330. This document was produced for a scanner test.</div>
</div></body></html>`;

const AR_HTML = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>
@page{size:A4;margin:0}
body{margin:0;background:#fff;font-family:"Amiri","Noto Naskh Arabic",serif;color:#111}
.page{width:1240px;height:1754px;padding:110px 120px;box-sizing:border-box}
h1{font-size:46px;margin:0 0 10px}
.meta{font-size:20px;color:#444;margin-bottom:32px}
h2{font-size:26px;margin:30px 0 10px}
p{font-size:23px;line-height:1.9;margin:0 0 14px}
ol{font-size:23px;line-height:1.9;padding-inline-start:34px}
.small{font-size:17px;color:#555;margin-top:56px;line-height:1.7}
</style></head><body><div class="page">
<h1>محضر اجتماع الجمعية العمومية</h1>
<div class="meta">القاهرة، ١٤ ديسمبر ٢٠٢٦ — الساعة العاشرة صباحًا</div>
<p>اجتمعت الجمعية العمومية في مقر الشركة بحضور تسعة أعضاء من أصل اثني عشر، وتم التأكد من اكتمال النصاب القانوني للاجتماع.</p>
<h2>جدول الأعمال</h2>
<ol>
<li>اعتماد محضر الاجتماع السابق.</li>
<li>مراجعة الحسابات الختامية للسنة المالية المنتهية.</li>
<li>الموافقة على خطة التوسع في فرع الإسكندرية.</li>
<li>انتخاب أمين الصندوق للدورة القادمة.</li>
</ol>
<p>بعد مناقشة مستفيضة وافق الأعضاء على البند الثاني بالأغلبية، مع تكليف الإدارة المالية بتقديم تقرير مفصل عن المصروفات التشغيلية قبل نهاية الشهر.</p>
<p>وقد أشار أمين الصندوق إلى أن إجمالي الإيرادات بلغ مليونًا ومئتي ألف جنيه، بينما بلغت المصروفات تسعمائة ألف جنيه، وهو ما يمثل تحسنًا واضحًا عن العام الماضي.</p>
<h2>قرارات</h2>
<p>تقرر تأجيل البت في بند التوسع إلى اجتماع استثنائي يعقد في شهر فبراير، وتكليف لجنة فنية بدراسة الموقع المقترح وتقديم تقدير للتكلفة.</p>
<div class="small">كُتب هذا المحضر في نسختين، وأُرسل إلى أعضاء الجمعية بالبريد الإلكتروني. هذا المستند أُعد لاختبار الماسح الضوئي.</div>
</div></body></html>`;

async function renderPage(browser, html, outName) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1240, height: 1754, deviceScaleFactor: 2 });
  await page.setContent(html, { waitUntil: "load" });
  await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: path.join(OUT, outName), type: "png", clip: { x: 0, y: 0, width: 1240, height: 1754 } });
  await page.close();
}

async function photograph(browser, srcName, outName) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1900 });
  const b64 = fs.readFileSync(path.join(OUT, srcName)).toString("base64");
  await page.setContent(`<html><body style="margin:0;background:#111"><canvas id="c" width="1400" height="1900"></canvas></body></html>`);
  const ok = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.getElementById("c");
    const ctx = c.getContext("2d");
    const W = c.width, H = c.height;
    // desk background
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, "#3b3a37"); g.addColorStop(0.5, "#4a4844"); g.addColorStop(1, "#2f2e2b");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // paper quad, deliberately skewed and rotated
    const quad = [[210, 190], [1190, 265], [1245, 1690], [150, 1600]];
    function homography(src, dst) {
      const A = [], b = [];
      for (let i = 0; i < 4; i++) {
        const [x, y] = src[i], [u, v] = dst[i];
        A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
        A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
      }
      for (let col = 0; col < 8; col++) {
        let piv = col;
        for (let r = col + 1; r < 8; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
        const tmp = A[piv]; A[piv] = A[col]; A[col] = tmp;
        const tb = b[piv]; b[piv] = b[col]; b[col] = tb;
        for (let r = 0; r < 8; r++) {
          if (r === col) continue;
          const f = A[r][col] / A[col][col];
          for (let cc = col; cc < 8; cc++) A[r][cc] -= f * A[col][cc];
          b[r] -= f * b[col];
        }
      }
      const out = [];
      for (let i = 0; i < 8; i++) out.push(b[i] / A[i][i]);
      out.push(1);
      return out;
    }
    // draw the paper by sampling the source image through the inverse map
    const off = document.createElement("canvas");
    off.width = img.naturalWidth; off.height = img.naturalHeight;
    off.getContext("2d").drawImage(img, 0, 0);
    const sd = off.getContext("2d").getImageData(0, 0, off.width, off.height).data;
    const out = ctx.getImageData(0, 0, W, H);
    const od = out.data;
    const Hm = homography(quad, [[0, 0], [off.width, 0], [off.width, off.height], [0, off.height]]);
    const minX = Math.floor(Math.min(...quad.map(p => p[0]))), maxX = Math.ceil(Math.max(...quad.map(p => p[0])));
    const minY = Math.floor(Math.min(...quad.map(p => p[1]))), maxY = Math.ceil(Math.max(...quad.map(p => p[1])));
    for (let y = minY; y < maxY; y++) {
      for (let x = minX; x < maxX; x++) {
        const den = Hm[6] * x + Hm[7] * y + 1;
        const u = (Hm[0] * x + Hm[1] * y + Hm[2]) / den;
        const v = (Hm[3] * x + Hm[4] * y + Hm[5]) / den;
        if (u < 0 || v < 0 || u >= off.width - 1 || v >= off.height - 1) continue;
        const si = ((v | 0) * off.width + (u | 0)) * 4;
        const di = (y * W + x) * 4;
        // shadow: darker toward the bottom-left, plus a soft top light
        const shade = 0.72 + 0.28 * (1 - (y - minY) / (maxY - minY)) * (0.6 + 0.4 * (x - minX) / (maxX - minX));
        od[di] = Math.min(255, sd[si] * shade + 8);
        od[di + 1] = Math.min(255, sd[si + 1] * shade + 7);
        od[di + 2] = Math.min(255, sd[si + 2] * shade + 5);
        od[di + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
    return true;
  }, b64);
  if (!ok) throw new Error("photograph failed");
  await page.screenshot({ path: path.join(OUT, outName), type: "jpeg", quality: 88 });
  await page.close();
}

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: "new",
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--font-render-hinting=none"],
});
await renderPage(browser, EN_HTML, "en-page.png");
await renderPage(browser, AR_HTML, "ar-page.png");
await photograph(browser, "en-page.png", "photo-skew-shadow.jpg");
await browser.close();
console.log("fixtures written");
