/* ScannerForge — brightness, contrast and the clean black-and-white pass */
(function (global) {

  function percentiles(gray, loPct, hiPct) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    const total = gray.length;
    let acc = 0, lo = 0, hi = 255;
    const loTarget = total * (loPct / 100), hiTarget = total * (hiPct / 100);
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= loTarget) { lo = i; break; } }
    acc = 0;
    for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= total - hiTarget) { hi = i; break; } }
    return [lo, hi];
  }

  /* Local adaptive threshold with an integral image (Sauvola-style window mean). */
  function adaptiveThreshold(gray, w, h, windowSize, k) {
    const integral = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      for (let x = 0; x < w; x++) {
        rowSum += gray[y * w + x];
        integral[(y + 1) * (w + 1) + (x + 1)] = integral[y * (w + 1) + (x + 1)] + rowSum;
      }
    }
    const out = new Uint8Array(w * h);
    const r = Math.max(6, Math.floor(windowSize / 2));
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
        const area = (x1 - x0 + 1) * (y1 - y0 + 1);
        const sum = integral[(y1 + 1) * (w + 1) + (x1 + 1)] - integral[y0 * (w + 1) + (x1 + 1)]
          - integral[(y1 + 1) * (w + 1) + x0] + integral[y0 * (w + 1) + x0];
        const mean = sum / area;
        const v = gray[y * w + x];
        out[y * w + x] = v > mean * (1 - k) ? 255 : 0;
      }
    }
    return out;
  }

  /* Apply the page look. Returns a new canvas. */
  function apply(canvas, opts) {
    const mode = opts.mode || "color";
    const brightness = opts.brightness == null ? 0 : opts.brightness; // -100..100
    const contrast = opts.contrast == null ? 0 : opts.contrast;       // -100..100
    const auto = opts.auto !== false;

    const w = canvas.width, h = canvas.height;
    const out = Geom.makeCanvas(w, h);
    const ctx = out.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0);
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;

    const gray = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = (d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114) | 0;
    }

    let lo = 0, hi = 255;
    if (auto) { const pr = percentiles(gray, 1, 99); lo = pr[0]; hi = pr[1]; }
    const span = Math.max(8, hi - lo);
    const stretch = (v) => {
      if (!auto) return v;
      let x = ((v - lo) * 255) / span;
      return x < 0 ? 0 : x > 255 ? 255 : x;
    };
    // brightness/contrast in a 0..1 space
    const bAdd = (brightness / 100) * 90;
    const cFac = (259 * (contrast + 255)) / (255 * (259 - contrast));
    const adjust = (v) => {
      let x = cFac * (v - 128) + 128 + bAdd;
      return x < 0 ? 0 : x > 255 ? 255 : x;
    };

    if (mode === "bw") {
      const g2 = new Uint8Array(w * h);
      for (let i = 0; i < gray.length; i++) g2[i] = adjust(stretch(gray[i]));
      const win = Math.max(15, Math.round(Math.max(w, h) / 42));
      const k = 0.12 + Math.max(0, -brightness) / 600; // darker request -> slightly harder threshold
      const bin = adaptiveThreshold(g2, w, h, win, k);
      for (let i = 0, p = 0; i < bin.length; i++, p += 4) {
        const v = bin[i];
        d[p] = v; d[p + 1] = v; d[p + 2] = v; d[p + 3] = 255;
      }
    } else if (mode === "gray") {
      for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
        const v = adjust(stretch(gray[i]));
        d[p] = v; d[p + 1] = v; d[p + 2] = v; d[p + 3] = 255;
      }
    } else {
      for (let p = 0; p < d.length; p += 4) {
        d[p] = adjust(stretch(d[p]));
        d[p + 1] = adjust(stretch(d[p + 1]));
        d[p + 2] = adjust(stretch(d[p + 2]));
      }
    }
    ctx.putImageData(img, 0, 0);
    return out;
  }

  global.Enhance = { apply, percentiles };
})(window);
