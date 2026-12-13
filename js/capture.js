/* ScannerForge — automatic paper edge detection on the live camera frame */
(function (global) {
  const WORK_W = 240;

  function grayscaleFromCanvas(ctx, w, h) {
    const d = ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = (d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114) | 0;
    }
    return gray;
  }

  function boxBlur(gray, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy; if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx; if (xx < 0 || xx >= w) continue;
            s += gray[yy * w + xx]; n++;
          }
        }
        out[y * w + x] = s / n;
      }
    }
    return out;
  }

  function gradient(gray, w, h) {
    const g = new Uint16Array(w * h);
    let max = 1;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const gx = -gray[i - w - 1] - 2 * gray[i - 1] - gray[i + w - 1]
          + gray[i - w + 1] + 2 * gray[i + 1] + gray[i + w + 1];
        const gy = -gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1]
          + gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1];
        const m = Math.abs(gx) + Math.abs(gy);
        g[i] = m;
        if (m > max) max = m;
      }
    }
    return { g, max };
  }

  function thresholdOf(g, max) {
    // 92nd percentile of the gradient magnitude
    const hist = new Uint32Array(512);
    for (let i = 0; i < g.length; i++) hist[Math.min(511, (g[i] * 511) / max) | 0]++;
    const target = g.length * 0.92;
    let acc = 0;
    for (let i = 0; i < 512; i++) { acc += hist[i]; if (acc >= target) return (i / 511) * max; }
    return max * 0.2;
  }

  function fitLine(points, vertical) {
    // vertical: x = a*y + b ; else y = a*x + b
    if (points.length < 8) return null;
    let pts = points.slice();
    let a = 0, b = 0;
    for (let iter = 0; iter < 3; iter++) {
      let n = pts.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (const [px, py] of pts) {
        const t = vertical ? py : px, v = vertical ? px : py;
        sx += t; sy += v; sxx += t * t; sxy += t * v;
      }
      const den = n * sxx - sx * sx;
      if (Math.abs(den) < 1e-6) return null;
      a = (n * sxy - sx * sy) / den;
      b = (sy - a * sx) / n;
      // drop outliers
      const kept = pts.filter(([px, py]) => {
        const t = vertical ? py : px, v = vertical ? px : py;
        return Math.abs(v - (a * t + b)) < 3.5;
      });
      if (kept.length < 8 || kept.length === pts.length) break;
      pts = kept;
    }
    return { a, b, n: pts.length };
  }

  function intersect(vertical, horizontal) {
    // x = a*y + b  and  y = c*x + d
    const den = 1 - vertical.a * horizontal.a;
    if (Math.abs(den) < 1e-6) return null;
    const y = (horizontal.a * vertical.b + horizontal.b) / den;
    const x = vertical.a * y + vertical.b;
    return [x, y];
  }

  function detectQuad(gray, w, h) {
    const blurred = boxBlur(gray, w, h);
    const { g, max } = gradient(blurred, w, h);
    const thr = thresholdOf(g, max);
    const limitX = Math.floor(w * 0.48), limitY = Math.floor(h * 0.48);

    const left = [], right = [], top = [], bottom = [];
    for (let y = 2; y < h - 2; y += 2) {
      for (let x = 2; x < limitX; x++) if (g[y * w + x] > thr) { left.push([x, y]); break; }
      for (let x = w - 3; x > w - limitX; x--) if (g[y * w + x] > thr) { right.push([x, y]); break; }
    }
    for (let x = 2; x < w - 2; x += 2) {
      for (let y = 2; y < limitY; y++) if (g[y * w + x] > thr) { top.push([x, y]); break; }
      for (let y = h - 3; y > h - limitY; y--) if (g[y * w + x] > thr) { bottom.push([x, y]); break; }
    }

    const minPts = Math.max(6, Math.floor((h / 2) * 0.22));
    if (left.length < minPts || right.length < minPts || top.length < minPts || bottom.length < minPts) return null;

    const L = fitLine(left, true), R = fitLine(right, true), T = fitLine(top, false), B = fitLine(bottom, false);
    if (!L || !R || !T || !B) return null;

    const tl = intersect(L, T), tr = intersect(R, T), br = intersect(R, B), bl = intersect(L, B);
    if (!tl || !tr || !br || !bl) return null;

    const quad = [tl, tr, br, bl];
    for (const [x, y] of quad) {
      if (x < -w * 0.08 || x > w * 1.08 || y < -h * 0.08 || y > h * 1.08) return null;
    }
    // area by the shoelace formula
    let area = 0;
    for (let i = 0; i < 4; i++) {
      const [x1, y1] = quad[i], [x2, y2] = quad[(i + 1) % 4];
      area += x1 * y2 - x2 * y1;
    }
    area = Math.abs(area) / 2;
    if (area < w * h * 0.12) return null;
    // convexity + sane edge lengths
    for (let i = 0; i < 4; i++) {
      const a = quad[i], b = quad[(i + 1) % 4], c = quad[(i + 2) % 4];
      const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(cross) < 1e-3) return null;
    }
    const e = [Geom.dist(quad[0], quad[1]), Geom.dist(quad[1], quad[2]), Geom.dist(quad[2], quad[3]), Geom.dist(quad[3], quad[0])];
    if (Math.min(...e) < Math.min(w, h) * 0.25) return null;
    return quad;
  }

  function detectFromCanvas(canvas) {
    const scale = Math.min(1, WORK_W / canvas.width);
    const w = Math.max(40, Math.round(canvas.width * scale));
    const h = Math.max(40, Math.round(canvas.height * scale));
    const small = Geom.makeCanvas(w, h);
    const ctx = small.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const gray = grayscaleFromCanvas(ctx, w, h);
    const quad = detectQuad(gray, w, h);
    if (!quad) return null;
    return quad.map(([x, y]) => [x / w, y / h]); // normalised 0..1
  }

  /* Keeps the overlay steady and only reports "locked" after several agreeing frames. */
  class Tracker {
    constructor() { this.quad = null; this.stable = 0; }
    reset() { this.quad = null; this.stable = 0; }
    push(quad) {
      if (!quad) { this.stable = Math.max(0, this.stable - 1); if (this.stable === 0) this.quad = null; return { quad: this.quad, locked: false }; }
      if (!this.quad) { this.quad = quad.map((p) => p.slice()); this.stable = 1; return { quad: this.quad, locked: false }; }
      let maxDelta = 0;
      for (let i = 0; i < 4; i++) {
        maxDelta = Math.max(maxDelta, Math.abs(quad[i][0] - this.quad[i][0]), Math.abs(quad[i][1] - this.quad[i][1]));
      }
      const alpha = maxDelta > 0.18 ? 1 : 0.35;
      for (let i = 0; i < 4; i++) {
        this.quad[i][0] += (quad[i][0] - this.quad[i][0]) * alpha;
        this.quad[i][1] += (quad[i][1] - this.quad[i][1]) * alpha;
      }
      if (maxDelta < 0.035) this.stable++; else this.stable = Math.max(1, this.stable - 1);
      return { quad: this.quad, locked: this.stable >= 4 };
    }
  }

  global.Capture = { detectFromCanvas, Tracker };
})(window);
