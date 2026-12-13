# ScannerForge — scan paper with your phone camera, get a PDF with real text

**ScannerForge** turns the phone you already have into a document scanner that runs in the browser.
Point the camera at a page, the app finds the paper by itself, you straighten and clean it, and you
export a PDF whose text you can select, copy and search — Arabic and English. Nothing is installed,
nothing is uploaded unless you turn the fast path on, and it keeps working with no connection.

`document scanner` · `scan to pdf` · `ocr arabic` · `ocr english` · `paper scanner` · `camscanner
alternative` · `offline scanner` · `pwa` · `pdf text layer` · `searchable pdf` · `deskew` ·
`perspective correction` · `tesseract` · `cloudflare worker` · `github pages`

---

## What it does

1. **Camera capture inside the page.** A live frame tracks the sheet and draws the four corners on
   the preview; it can shoot by itself once the frame is steady, or you tap the shutter.
2. **Per-page edit.** Drag the four corners to crop the sheet out of the photo, rotate in 90° steps,
   straighten a residual tilt automatically, then choose colour, grey or a clean black-and-white pass
   with brightness and contrast.
3. **Pages.** Reorder and delete before export; every page is kept on the phone, so a reload does not
   lose the scan.
4. **Text (OCR), Arabic and English.** Two paths, explained below. The text is copyable and can be
   written into the PDF as a real, searchable text layer.
5. **Export.** PDF (images only, or images plus the invisible text layer), PNG or JPG, single page or
   all pages in one ZIP.
6. **Offline.** Installable as a home-screen app; after the first visit the app and the on-device OCR
   data are cached, so it works with no connection at all.

## The two OCR paths, and the honest difference

| | Fast path (default) | On-device path |
|---|---|---|
| Where the work happens | a small Cloudflare Worker we run, which calls OCR.space engine 2 | inside the browser, tesseract.js |
| Does the page leave the phone | **yes** | **no** |
| Speed on a weak phone | seconds per page | slower, roughly a few seconds to tens of seconds per page |
| Arabic | stronger, language detected automatically | decent on clean print, weaker on photos |
| Works offline | no | yes, once the language data is downloaded |

The app always says which path produced the text, on the page thumbnail and in the text view.
If the fast path is unreachable, slow, or out of quota, the app falls back to the on-device path by
itself and tells you it did. You can turn the fast path off completely in Settings, and nothing then
leaves the phone.

The OCR.space key never ships in this app. It lives as a secret on the Worker (see `worker/`).

## Honest limits

- Printed text, both scripts, is what this is good at. Handwriting is poor on both paths.
- The on-device path reads Arabic and English together, which is slower than one language alone.
- Free-tier ceilings: about **500 pages a day** and **25,000 a month** on the fast path (OCR.space
  rate-limits per IP, and every page arrives from the Worker's single address). Cloudflare Workers
  free plan allows 100,000 requests a day. No card is involved on either side.
- The PDF text layer is invisible and placed per word. Copying Arabic out of a PDF viewer gives the
  characters in reading order; selection order inside a viewer can look visual rather than logical.
- Pages are exported as A4 with the image fitted; the app does not preserve the original paper size.
- Not a certified scanner and not a replacement for a flatbed for archival work.

## Run it

Open the published site, or serve the folder:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

The camera needs a secure context: `https://` or `localhost`.

## The Worker (fast path)

`worker/` holds the Cloudflare Worker that keeps the OCR.space key off the client. Deploy notes are in
`worker/README.md`. Once deployed, its URL is the default in the app and can be changed in Settings.

## Tests

`tests/` holds the fixtures and scripts used to check the app for real: a printed English page, a
printed Arabic page, and a photographed page with skew and a shadow. They drive the actual app in
headless Chrome, run both OCR paths, build a multi-page PDF and read the text back out of it.

```bash
node tests/make-fixtures.mjs      # rebuild the test pages
node tests/serve.mjs . 8788 &     # serve the app the way Pages does
node tests/ocr-device.mjs         # on-device OCR + PDF text layer
```

## Licence

MIT. The bundled font (Amiri) and the Tesseract language data keep their own licences; see
`assets/` and `lang/`.

---

## بالعربي باختصار

سكانر فورج بيحوّل كاميرا تليفونك لماسح مستندات شغّال جوه المتصفح: الكاميرا تلقط الورقة وتحدد
أركانها لوحدها، تقص وتلف وتعدّل الميل، وتحوّل الصفحة لأبيض وأسود نضيف، وبعدين تطلع PDF فيه نص
حقيقي تقدر تحدده وتدوّر عليه — عربي وإنجليزي.

فيه مسارين للنص، والتطبيق بيقولك مين اللي عمل النص:
- **الوضع السريع (الافتراضي):** الصفحة تطلع من التليفون لسيرفر صغير بنشغّله، وهو بيستدعي
  OCR.space، وبترجع أسرع وأدق في العربي. مفتاح الخدمة محفوظ على السيرفر، مش جوه التطبيق.
- **على التليفون:** كل حاجة بتحصل على جهازك، مفيش حاجة بتطلع منه، وأبطأ على تليفون ضعيف. لو
  السيرفر وقع أو بطّأ، التطبيق بيحوّل لوحده للمسار ده ويقولك.

التطبيق بيتثبّت على الشاشة الرئيسية وبيشتغل من غير نت بعد أول زيارة. الحدود المجانية حوالي ٥٠٠ صفحة
في اليوم و٢٥ ألف في الشهر على الوضع السريع، ومن غير أي بطاقة.
