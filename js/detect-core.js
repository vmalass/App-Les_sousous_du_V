// Détection des pièces sur des pixels bruts : utilisable dans le navigateur et dans Node.

// Reconnaissance (DINOv2-small). Chaque pièce est décrite par plusieurs « vues » :
// le disque central recadré à 74 % puis à 62 % du rayon (l'anneau et ses 12 étoiles, communs
// à toutes les pièces, noient sinon les détails), chacun en couleur ('rgb') et en niveaux de gris
// égalisés ('eq', insensible à l'éclairage et à la patine).
// Mesuré sur 67 pièces réelles photographiées par Victor : bonne pièce dans le top 5 pour 47/67
// sans indice (18/67 avec l'ancien MobileNet), 61/67 en précisant le pays.
export const CROP = 224;
export const RADII = [0.74, 0.62];
export const MODES = ['rgb', 'eq'];
export const VIEWS = RADII.flatMap(rf => MODES.map(mode => ({ rf, mode })));
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

// Pixels RGBA d'un recadrage CROP×CROP (extérieur du disque déjà gris) → entrée du modèle
// (Float32, canaux d'abord, normalisée ImageNet), écrite dans out à partir de offset.
export function modelInput(px, mode, out, offset = 0, S = CROP) {
  const N = S * S, c = S / 2 - 0.5, R2 = (S / 2 - 1) ** 2;
  if (mode === 'rgb') {
    for (let i = 0, j = 0; i < N; i++, j += 4) {
      out[offset + i] = (px[j] / 255 - MEAN[0]) / STD[0];
      out[offset + N + i] = (px[j + 1] / 255 - MEAN[1]) / STD[1];
      out[offset + 2 * N + i] = (px[j + 2] / 255 - MEAN[2]) / STD[2];
    }
    return out;
  }
  // 'eq' : rang de chaque pixel parmi ceux du disque (égalisation d'histogramme).
  const L = new Float32Array(N), inside = new Uint8Array(N), vals = [];
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const x = (i % S) - c, y = ((i / S) | 0) - c;
    L[i] = 0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2];
    if (x * x + y * y < R2) { inside[i] = 1; vals.push(L[i]); }
  }
  vals.sort((a, b) => a - b);
  const n = vals.length || 1;
  const rankOf = v => { let lo = 0, hi = vals.length; while (lo < hi) { const m = (lo + hi) >> 1; if (vals[m] < v) lo = m + 1; else hi = m; } return lo; };
  for (let i = 0; i < N; i++) {
    const g = inside[i] ? (rankOf(L[i]) / n) : 128 / 255;
    out[offset + i] = (g - MEAN[0]) / STD[0];
    out[offset + N + i] = (g - MEAN[1]) / STD[1];
    out[offset + 2 * N + i] = (g - MEAN[2]) / STD[2];
  }
  return out;
}

// 1 € ou 2 € d'après la couleur : la pièce de 2 € a le centre doré et l'anneau argenté,
// celle de 1 € l'inverse. px : recadrage de la pièce entière (rayon complet), CROP×CROP.
// Mesuré : 642/642 photos BCE de 2 € > 9, 38/38 de 1 € < -6, 112/112 pièces réelles de 2 € > 2.
export function valueFromColour(px, S = CROP) {
  const centre = [], ring = [], c = S / 2 - 0.5;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const d = Math.hypot(x - c, y - c) / (S / 2), j = (y * S + x) * 4;
    const yellow = (px[j] + px[j + 1]) / 2 - px[j + 2];
    if (d < 0.55) centre.push(yellow); else if (d > 0.82 && d < 0.95) ring.push(yellow);
  }
  const med = a => { a.sort((p, q) => p - q); return a[a.length >> 1] || 0; };
  const diff = med(centre) - med(ring);
  return diff > 2 ? 2 : diff < -2 ? 1 : null;
}

// ---------------------------------------------------------------------------
// Détection par transformée de Hough (cercles), robuste aux fonds texturés (béton, bois, nappe).
// Principe : chaque point de contour vote pour les centres possibles dans la direction de son
// gradient ; les pics sont vérifiés par la « couverture » : part des 72 secteurs angulaires où
// l'on trouve un contour radial au rayon testé. Une 2e passe resserre les rayons autour du rayon
// typique de la photo (les pièces de 1 € et 2 € ont presque la même taille).
// Mesuré sur 4 photos réelles de ~30 pièces sur du béton : 112 pièces trouvées sur ~113, 0 fausse.
export function detectCircles(px, w, h, s = 1, opt = {}) {
  const minCov = opt.minCov ?? 0.38;
  const N = w * h, L = new Float32Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) L[i] = 0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2];
  const K = [1, 4, 6, 4, 1];
  const blur = a => {
    const t = new Float32Array(N), o = new Float32Array(N);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 0, n = 0;
      for (let d = -2; d <= 2; d++) { const xx = x + d; if (xx < 0 || xx >= w) continue; v += a[y * w + xx] * K[d + 2]; n += K[d + 2]; }
      t[y * w + x] = v / n;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = 0, n = 0;
      for (let d = -2; d <= 2; d++) { const yy = y + d; if (yy < 0 || yy >= h) continue; v += t[yy * w + x] * K[d + 2]; n += K[d + 2]; }
      o[y * w + x] = v / n;
    }
    return o;
  };
  const B = blur(L);
  const gx = new Float32Array(N), gy = new Float32Array(N), mag = new Float32Array(N);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    gx[i] = B[i - w + 1] + 2 * B[i + 1] + B[i + w + 1] - B[i - w - 1] - 2 * B[i - 1] - B[i + w - 1];
    gy[i] = B[i + w - 1] + 2 * B[i + w] + B[i + w + 1] - B[i - w - 1] - 2 * B[i - w] - B[i - w + 1];
    mag[i] = Math.hypot(gx[i], gy[i]);
  }
  // Contours fins : 15 % des gradients les plus forts, après suppression des non-maxima.
  const sorted = Float32Array.from(mag).sort();
  const thr = Math.max(20, sorted[Math.floor(N * 0.85)]);
  const edges = [], isEdge = new Uint8Array(N);
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, m = mag[i]; if (m < thr) continue;
    const dx = gx[i] / m, dy = gy[i] / m;
    if (m >= mag[Math.round(y + dy) * w + Math.round(x + dx)] && m >= mag[Math.round(y - dy) * w + Math.round(x - dx)]) {
      edges.push(i); isEdge[i] = 1;
    }
  }
  const mn = Math.min(w, h);
  let rmin = Math.max(6, Math.round((opt.rMin ?? 0.025) * mn)), rmax = Math.round((opt.rMax ?? 0.3) * mn);

  const vote = (r0, r1) => {
    const acc = new Float32Array(N);
    for (const i of edges) {
      const x = i % w, y = (i / w) | 0, m = mag[i], dx = gx[i] / m, dy = gy[i] / m;
      for (const sg of [1, -1]) for (let r = r0; r <= r1; r++) {
        const cx = Math.round(x + sg * dx * r), cy = Math.round(y + sg * dy * r);
        if (cx < 0 || cy < 0 || cx >= w || cy >= h) break;
        acc[cy * w + cx] += 1 / r;
      }
    }
    return blur(acc);
  };
  // Couverture angulaire pour chaque rayon de r0 à r1.
  const NB = 72, COS = [], SIN = [];
  for (let k = 0; k < NB; k++) { COS.push(Math.cos(2 * Math.PI * k / NB)); SIN.push(Math.sin(2 * Math.PI * k / NB)); }
  const profile = (cx, cy, r0, r1) => {
    const cov = [];
    for (let r = r0; r <= r1; r++) {
      let hit = 0;
      for (let k = 0; k < NB; k++) {
        const ct = COS[k], st = SIN[k];
        for (const dr of [-1, 0, 1]) {
          const x = Math.round(cx + ct * (r + dr)), y = Math.round(cy + st * (r + dr));
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const i = y * w + x;
          if (isEdge[i] && Math.abs((gx[i] * ct + gy[i] * st) / mag[i]) > 0.85) { hit++; break; }
        }
      }
      cov.push(hit / NB);
    }
    return cov;
  };
  const peaks = acc => {
    const vals = [];
    for (let i = 0; i < N; i++) if (acc[i] > 0) vals.push(acc[i]);
    vals.sort((a, b) => b - a);
    const floor = (vals[Math.floor(vals.length * 0.002)] || 0) * 0.25;
    const res = [];
    for (let y = 3; y < h - 3; y++) for (let x = 3; x < w - 3; x++) {
      const i = y * w + x, v = acc[i]; if (v < floor || v <= 0) continue;
      let ok = true;
      for (let dy = -3; dy <= 3 && ok; dy++) for (let dx = -3; dx <= 3; dx++) if (acc[i + dy * w + dx] > v) { ok = false; break; }
      if (ok) res.push({ cx: x, cy: y, v });
    }
    return res.sort((a, b) => b.v - a.v).slice(0, 400);
  };
  const evaluate = (cands, r0, r1) => {
    const out = [];
    for (const c of cands) {
      const cov = profile(c.cx, c.cy, r0, r1);
      const mx = Math.max(...cov);
      if (mx < minCov * 0.8) continue;
      // Rayon extérieur : le plus grand rayon dont la couverture approche le maximum.
      let best = cov.indexOf(mx);
      for (let k = cov.length - 1; k > best; k--) if (cov[k] >= 0.75 * mx && cov[k] >= minCov * 0.8) { best = k; break; }
      // Ajustement fin du centre et du rayon.
      let bx = c.cx, by = c.cy, br = r0 + best, bc = cov[best];
      const st = Math.max(1, Math.round(br * 0.04));
      for (let it = 0; it < 6; it++) {
        let moved = false;
        for (const [dx, dy] of [[st, 0], [-st, 0], [0, st], [0, -st]]) for (const dr of [-1, 0, 1]) {
          const cv = profile(bx + dx, by + dy, br + dr, br + dr)[0];
          if (cv > bc + 0.01) { bc = cv; bx += dx; by += dy; br += dr; moved = true; }
        }
        if (!moved) break;
      }
      if (bc >= minCov) out.push({ cx: bx, cy: by, r: br, cov: bc });
    }
    return out;
  };

  let cands = evaluate(peaks(vote(rmin, rmax)), rmin, rmax);
  if (cands.length >= 3) {
    const rs = cands.slice().sort((a, b) => b.cov - a.cov).slice(0, Math.max(3, cands.length >> 1)).map(c => c.r).sort((a, b) => a - b);
    const rm = rs[rs.length >> 1];
    rmin = Math.round(rm * 0.75); rmax = Math.round(rm * 1.2);
    cands = evaluate(peaks(vote(rmin, rmax)), rmin, rmax);
    // Un cercle nettement plus petit que les autres a souvent pris l'anneau intérieur : on recale.
    for (const c of cands) if (c.r < 0.88 * rm) {
      let best = null;
      const a = Math.round(rm * 0.88), b = Math.round(rm * 1.1);
      for (let dy = -6; dy <= 6; dy += 2) for (let dx = -6; dx <= 6; dx += 2) {
        profile(c.cx + dx, c.cy + dy, a, b).forEach((v, k) => { if (!best || v > best.v) best = { v, cx: c.cx + dx, cy: c.cy + dy, r: a + k }; });
      }
      if (best && best.v >= 0.8 * c.cov) Object.assign(c, { cx: best.cx, cy: best.cy, r: best.r, cov: best.v });
    }
  }
  // Pas de chevauchement ; les pièces coupées par le bord de la photo sont ignorées.
  cands.sort((a, b) => b.cov - a.cov);
  const keep = [];
  for (const c of cands) {
    const m = 0.15 * c.r;
    if (c.cx - c.r < -m || c.cy - c.r < -m || c.cx + c.r > w + m || c.cy + c.r > h + m) continue;
    if (keep.some(k => Math.hypot(k.cx - c.cx, k.cy - c.cy) < 0.85 * (k.r + c.r))) continue;
    keep.push(c);
  }
  const res = keep.map(k => ({ cx: k.cx / s, cy: k.cy / s, r: k.r / s }));
  const rowH = res.length ? Math.min(...res.map(c => c.r)) : 1;
  res.sort((a, b) => Math.round(a.cy / (2 * rowH)) - Math.round(b.cy / (2 * rowH)) || a.cx - b.cx);
  return res;
}
