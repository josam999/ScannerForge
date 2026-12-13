/* ScannerForge — perspective, rotation and deskew math (plain canvas work) */
(function (global) {

  function makeCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }

  function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

  /* Order 4 points as top-left, top-right, bottom-right, bottom-left. */
  function orderCorners(pts) {
    const bySum = pts.slice().sort((p, q) => (p[0] + p[1]) - (q[0] + q[1]));
    const tl = bySum[0], br = bySum[3];
    const rest = pts.filter((p) => p !== tl && p !== br);
    const byDiff = rest.sort((p, q) => (p[0] - p[1]) - (q[0] - q[1]));
    const tr = byDiff[1], bl = byDiff[0];
    return [tl, tr, br, bl];
  }

  /* Solve for the homography that maps src[i] -> dst[i] (8 unknowns). */
  function getPerspectiveTransform(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    // Gaussian elimination with partial pivoting
    for (let col = 0; col < 8; col++) {
      let piv = col;
      for (let r = col + 1; r < 8; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
      if (Math.abs(A[piv][col]) < 1e-12) return null;
      if (piv !== col) { const t = A[piv]; A[piv] = A[col]; A[col] = t; const tb = b[piv]; b[piv] = b[col]; b[col] = tb; }
      for (let r = 0; r < 8; r++) {
        if (r === col) continue;
        const f = A[r][col] / A[col][col];
        if (!f) continue;
        for (let c = col; c < 8; c++) A[r][c] -= f * A[col][c];
        b[r] -= f * b[col];
      }
    }
    const out = new Float64Array(9);
    for (let i = 0; i < 8; i++) out[i] = b[i] / A[i][i];
    out[8] = 1;
    return out;
  }

  /* Warp the quadrilateral `quad` of srcCanvas into a rectangle.
     quad = [tl, tr, br, bl] in source pixel coordinates.
     Returns {canvas, width, height, scale}. */
  function warpQuad(srcCanvas, quad, maxEdge) {
    maxEdge = maxEdge || 2200;
    const [tl, tr, br, bl] = orderCorners(quad);
    let w = Math.max(dist(tl, tr), dist(bl, br));
    let h = Math.max(dist(tl, bl), dist(tr, br));
    if (!(w > 8) || !(h > 8)) return null;
    let s = Math.min(1, maxEdge / Math.max(w, h));
    const W = Math.max(2, Math.round(w * s)), H = Math.max(2, Math.round(h * s));

    const srcCtx = srcCanvas.getContext("2d", { willReadFrequently: true });
    const srcData = srcCtx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
    const sd = srcData.data, sw = srcCanvas.width, sh = srcCanvas.height;

    const dstQuad = [[0, 0], [W, 0], [W, H], [0, H]];
    const Hm = getPerspectiveTransform(dstQuad, [tl, tr, br, bl]);
    if (!Hm) return null;

    const out = makeCanvas(W, H);
    const outCtx = out.getContext("2d");
    const outData = outCtx.createImageData(W, H);
    const od = outData.data;
    const a = Hm[0], b = Hm[1], c = Hm[2], d = Hm[3], e = Hm[4], f = Hm[5], g = Hm[6], hh = Hm[7];

    for (let y = 0; y < H; y++) {
      const xa = b * y + c, xb = e * y + f, xg = hh * y + 1;
      for (let x = 0; x < W; x++) {
        const den = g * x + xg;
        const u = (a * x + xa) / den;
        const v = (d * x + xb) / den;
        let r = 255, gg = 255, bb = 255;
        if (u >= 0 && v >= 0 && u < sw - 1 && v < sh - 1) {
          const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0;
          const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
          const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
          r = sd[i00] * w00 + sd[i10] * w10 + sd[i01] * w01 + sd[i11] * w11;
          gg = sd[i00 + 1] * w00 + sd[i10 + 1] * w10 + sd[i01 + 1] * w01 + sd[i11 + 1] * w11;
          bb = sd[i00 + 2] * w00 + sd[i10 + 2] * w10 + sd[i01 + 2] * w01 + sd[i11 + 2] * w11;
        }
        const o = (y * W + x) * 4;
        od[o] = r; od[o + 1] = gg; od[o + 2] = bb; od[o + 3] = 255;
      }
    }
    outCtx.putImageData(outData, 0, 0);
    return { canvas: out, width: W, height: H, scale: s };
  }

  function rotate90(canvas, times) {
    const n = ((times % 4) + 4) % 4;
    if (!n) return canvas;
    let src = canvas;
    for (let k = 0; k < n; k++) {
      const out = makeCanvas(src.height, src.width);
      const ctx = out.getContext("2d");
      ctx.translate(out.width / 2, out.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(src, -src.width / 2, -src.height / 2);
      src = out;
    }
    return src;
  }

  /* Rotate by an arbitrary angle and crop away the wedges it leaves. */
  function rotateFine(canvas, deg) {
    if (!deg) return canvas;
    const rad = (deg * Math.PI) / 180;
    const w = canvas.width, h = canvas.height;
    const out = makeCanvas(w, h);
    const ctx = out.getContext("2d");
    ctx.translate(w / 2, h / 2);
    ctx.rotate(rad);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, -w / 2, -h / 2);
    // crop the empty wedges: largest centred rect that stays inside the rotated rect
    const s = Math.abs(Math.sin(rad)), c = Math.abs(Math.cos(rad));
    let cw = (w - h * s) / c, ch = (h - w * s) / c;
    if (!(cw > 8) || !(ch > 8)) { cw = w * 0.94; ch = h * 0.94; }
    const cx = (w - cw) / 2, cy = (h - ch) / 2;
    const cropped = makeCanvas(cw, ch);
    cropped.getContext("2d").drawImage(out, cx, cy, cw, ch, 0, 0, cw, ch);
    return cropped;
  }

  /* Estimate residual skew from the ink projection profile. */
  function estimateSkew(canvas, maxDeg) {
    maxDeg = maxDeg || 10;
    const scale = Math.min(1, 420 / canvas.width);
    const w = Math.max(20, Math.round(canvas.width * scale));
    const h = Math.max(20, Math.round(canvas.height * scale));
    const small = makeCanvas(w, h);
    const ctx = small.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) | 0;
    }
    // Otsu threshold -> ink mask
    const hist = new Uint32Array(256);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    let total = gray.length, sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = 0, thr = 128;
    for (let i = 0; i < 256; i++) {
      wB += hist[i]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sumB += i * hist[i];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = i; }
    }
    const ink = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++) ink[i] = gray[i] < thr ? 1 : 0;

    let bestAngle = 0, bestScore = -1;
    const rows = new Float64Array(h * 2 + 2);
    for (let deg = -maxDeg; deg <= maxDeg + 1e-9; deg += 0.5) {
      const rad = (deg * Math.PI) / 180, cs = Math.cos(rad), sn = Math.sin(rad);
      rows.fill(0);
      for (let y = 0; y < h; y++) {
        const yc = y - h / 2;
        for (let x = 0; x < w; x++) {
          if (!ink[y * w + x]) continue;
          const ry = Math.round((x - w / 2) * sn + yc * cs + h);
          rows[ry]++;
        }
      }
      let m = 0, n = 0;
      for (let i = 0; i < rows.length; i++) { m += rows[i]; n++; }
      m /= n;
      let v = 0;
      for (let i = 0; i < rows.length; i++) { const d = rows[i] - m; v += d * d; }
      v /= n;
      if (v > bestScore) { bestScore = v; bestAngle = deg; }
    }
    return Math.abs(bestAngle) < 0.4 ? 0 : bestAngle;
  }

  function toJpegBlob(canvas, maxEdge, quality) {
    maxEdge = maxEdge || 2200;
    quality = quality == null ? 0.86 : quality;
    let src = canvas;
    const long = Math.max(canvas.width, canvas.height);
    if (long > maxEdge) {
      const s = maxEdge / long;
      const out = makeCanvas(canvas.width * s, canvas.height * s);
      const ctx = out.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(canvas, 0, 0, out.width, out.height);
      src = out;
    }
    return new Promise((resolve) => {
      src.toBlob((b) => resolve(b), "image/jpeg", quality);
    });
  }

  function toPngBlob(canvas) {
    return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/png"));
  }

  function loadImage(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
      img.src = url;
    });
  }

  async function canvasFromBlob(blob, maxEdge) {
    const img = await loadImage(blob);
    let w = img.naturalWidth, h = img.naturalHeight;
    if (maxEdge && Math.max(w, h) > maxEdge) {
      const s = maxEdge / Math.max(w, h);
      w = Math.round(w * s); h = Math.round(h * s);
    }
    const c = makeCanvas(w, h);
    c.getContext("2d").drawImage(img, 0, 0, w, h);
    return c;
  }

  global.Geom = {
    makeCanvas, orderCorners, getPerspectiveTransform, warpQuad, rotate90, rotateFine,
    estimateSkew, toJpegBlob, toPngBlob, loadImage, canvasFromBlob, dist,
  };
})(window);
