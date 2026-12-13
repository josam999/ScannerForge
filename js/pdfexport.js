/* ScannerForge — PDF with an invisible, selectable text layer */
(function (global) {
  const A4 = { w: 595.28, h: 841.89 };

  let fontCache = null;
  async function loadFont(pdfDoc) {
    if (fontCache) return fontCache;
    const res = await fetch("assets/Amiri-Regular.ttf");
    if (!res.ok) throw new Error("font missing");
    const bytes = await res.arrayBuffer();
    pdfDoc.registerFontkit(window.fontkit);
    fontCache = await pdfDoc.embedFont(bytes, { subset: true });
    return fontCache;
  }

  function sanitize(str, font) {
    let out = "";
    for (const ch of str) {
      if (ch === "\n" || ch === "\t") { out += " "; continue; }
      try { font.encodeText(ch); out += ch; }
      catch (e) { /* glyph not in the font: drop it */ }
    }
    return out;
  }

  async function buildPdf(pages, opts) {
    opts = opts || {};
    const textLayer = !!opts.textLayer;
    const onProgress = opts.onProgress || (() => {});
    if (opts.onStage) opts.onStage("engine");
    await Loader.pdf();
    const { PDFDocument, rgb } = window.PDFLib;
    const doc = await PDFDocument.create();
    doc.setTitle(opts.title || "ScannerForge scan");
    doc.setProducer("ScannerForge");
    doc.setCreator("ScannerForge");
    const diag = { fontLoaded: false, fontError: null, pagesWithWords: 0, drewWords: 0, drawErrors: 0, firstError: null, lastError: null };
    let font = null;
    if (textLayer) {
      try { font = await loadFont(doc); diag.fontLoaded = true; }
      catch (e) { font = null; diag.fontError = String(e && e.message || e); }
    }

    let withText = 0;
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      onProgress(i / pages.length);
      const src = p.img || p.imgBlob;
      if (!src) throw new Error('page ' + (i + 1) + ' has no image');
      const bytes = new Uint8Array(await src.arrayBuffer());
      const img = await doc.embedJpg(bytes);
      const page = doc.addPage([A4.w, A4.h]);
      const scale = Math.min(A4.w / img.width, A4.h / img.height);
      const w = img.width * scale, h = img.height * scale;
      const x = (A4.w - w) / 2, y = (A4.h - h) / 2;
      page.drawImage(img, { x, y, width: w, height: h });

      if (p.ocr && Array.isArray(p.ocr.words) && p.ocr.words.length) diag.pagesWithWords++;
      if (font && p.ocr && Array.isArray(p.ocr.words) && p.ocr.words.length) {
        const iw = p.ocr.w || img.width, ih = p.ocr.h || img.height;
        const sx = w / iw, sy = h / ih;
        // group words into text lines so the baseline and the size are shared per line
        const words = p.ocr.words.slice().sort((a, b) => (a.y - b.y) || (a.x - b.x));
        const lines = [];
        for (const word of words) {
          const mid = word.y + word.h / 2;
          let line = lines.find((l) => mid >= l.top && mid <= l.bottom);
          if (!line) { line = { top: word.y, bottom: word.y + word.h, words: [] }; lines.push(line); }
          line.top = Math.min(line.top, word.y);
          line.bottom = Math.max(line.bottom, word.y + word.h);
          line.words.push(word);
        }
        let drew = 0;
        for (const line of lines) {
          const size = Math.max(1, (line.bottom - line.top) * sy * 0.95);
          const wy = y + h - line.bottom * sy + size * 0.16;
          if (wy < y - 6 || wy > y + h + 6) continue;
          for (const word of line.words) {
            const text = sanitize(word.t, font);
            if (!text.trim()) continue;
            const wx = x + word.x * sx;
            if (wx < x - 4 || wx > x + w + 4) continue;
            try {
              page.drawText(text, { x: wx, y: wy, size, font, color: rgb(0, 0, 0), opacity: 0 });
              drew++; diag.drewWords++;
            } catch (e) { diag.drawErrors++; diag.lastError = String(e && e.message || e); }
          }
        }
        if (drew) withText++;
      }
    }
    onProgress(1);
    const bytes = await doc.save();
    return { bytes, pages: pages.length, pagesWithText: withText, diag };
  }

  global.PdfExport = { buildPdf, A4 };
})(window);
