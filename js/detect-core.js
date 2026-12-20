// Détection des pièces sur des pixels bruts : utilisable dans le navigateur et dans Node.

// Seuil d'Otsu sur un histogramme de 256 classes.
export function otsu(hist, total) {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 0;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = i; }
  }
  return thr;
}

export function morph(mask, w, h, erode) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = erode ? 1 : 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      const m = (xx < 0 || yy < 0 || xx >= w || yy >= h) ? 0 : mask[yy * w + xx];
      if (erode && !m) v = 0;
      if (!erode && m) v = 1;
    }
    out[y * w + x] = v;
  }
  return out;
}

// Composantes connexes (4-voisinage) d'un masque binaire.
export function components(mask, w, h) {
  const label = new Uint8Array(w * h);
  const comps = [];
  const stack = [];
  for (let i0 = 0; i0 < mask.length; i0++) {
    if (!mask[i0] || label[i0]) continue;
    const pixels = [];
    let minX = w, minY = h, maxX = 0, maxY = 0, sx = 0, sy = 0;
    label[i0] = 1; stack.push(i0);
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i / w) | 0;
      pixels.push(i); sx += x; sy += y;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x > 0 && mask[i - 1] && !label[i - 1]) { label[i - 1] = 1; stack.push(i - 1); }
      if (x < w - 1 && mask[i + 1] && !label[i + 1]) { label[i + 1] = 1; stack.push(i + 1); }
      if (y > 0 && mask[i - w] && !label[i - w]) { label[i - w] = 1; stack.push(i - w); }
      if (y < h - 1 && mask[i + w] && !label[i + w]) { label[i + w] = 1; stack.push(i + w); }
    }
    const area = pixels.length, bw = maxX - minX + 1, bh = maxY - minY + 1, r = (bw + bh) / 4;
    comps.push({ pixels, area, bw, bh, r, cx: sx / area, cy: sy / area, fill: area / (Math.PI * r * r),
      touchesEdge: minX === 0 || minY === 0 || maxX === w - 1 || maxY === h - 1 });
  }
  return comps;
}

// Détecte les pièces posées sur un fond à peu près uni.
// Renvoie des cercles {cx, cy, r} dans les coordonnées de la source, triés en ordre de lecture.
// px : pixels RGBA (déjà réduits à w×h). s : facteur de réduction appliqué à l'image d'origine.
export function detectInPixels(px, w, h, s = 1, { minRadiusRatio = 0.04 } = {}) {

  // Couleur du fond = médiane des pixels du bord.
  const rs = [], gs = [], bs = [];
  const pushPx = (x, y) => { const i = (y * w + x) * 4; rs.push(px[i]); gs.push(px[i + 1]); bs.push(px[i + 2]); };
  for (let x = 0; x < w; x++) { pushPx(x, 0); pushPx(x, h - 1); }
  for (let y = 0; y < h; y++) { pushPx(0, y); pushPx(w - 1, y); }
  const med = a => a.sort((p, q) => p - q)[a.length >> 1];
  const bg = [med(rs), med(gs), med(bs)];

  // Distance au fond (couleur) et contours (gradient de luminosité).
  const d = new Uint8Array(w * h);
  const lum = new Float32Array(w * h);
  const hist = new Uint32Array(256);
  for (let i = 0, j = 0; i < d.length; i++, j += 4) {
    const v = Math.min(255, (Math.abs(px[j] - bg[0]) + Math.abs(px[j + 1] - bg[1]) + Math.abs(px[j + 2] - bg[2])) / 1.5);
    d[i] = v; hist[v | 0]++;
    lum[i] = 0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2];
  }
  const grad = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = lum[i - w + 1] + 2 * lum[i + 1] + lum[i + w + 1] - lum[i - w - 1] - 2 * lum[i - 1] - lum[i + w - 1];
    const gy = lum[i + w - 1] + 2 * lum[i + w] + lum[i + w + 1] - lum[i - w - 1] - 2 * lum[i - w] - lum[i - w + 1];
    grad[i] = Math.hypot(gx, gy);
  }
  // Bruit du fond estimé sur une bande au bord de l'image.
  const band = [], gband = [];
  const bw0 = Math.max(2, Math.round(Math.min(w, h) * 0.03));
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    if (x < bw0 || y < bw0 || x >= w - bw0 || y >= h - bw0) { band.push(d[y * w + x]); gband.push(grad[y * w + x]); }
  }
  const pct = (a, q) => { const b = a.slice().sort((p, q2) => p - q2); return b[Math.min(b.length - 1, Math.floor(q * b.length))] || 0; };
  const thr = Math.max(18, Math.min(otsu(hist, d.length), pct(band, 0.98) * 1.5 + 8));
  const gthr = Math.max(40, pct(gband, 0.98) * 1.5);
  let mask = new Uint8Array(w * h);
  for (let i = 0; i < d.length; i++) mask[i] = (d[i] > thr || grad[i] > gthr) ? 1 : 0;

  // Fermeture : relie les contours d'une même pièce.
  mask = morph(morph(mask, w, h, false), w, h, false);
  mask = morph(morph(mask, w, h, true), w, h, true);

  // Bouchage des trous : tout ce qui n'est pas du fond relié au bord devient pièce.
  const reach = new Uint8Array(w * h);
  const stack = [];
  const seed = (x, y) => { const i = y * w + x; if (!mask[i] && !reach[i]) { reach[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
  for (let y = 0; y < h; y++) { seed(0, y); seed(w - 1, y); }
  while (stack.length) {
    const i = stack.pop(), x = i % w, y = (i / w) | 0;
    if (x > 0) seed(x - 1, y); if (x < w - 1) seed(x + 1, y);
    if (y > 0) seed(x, y - 1); if (y < h - 1) seed(x, y + 1);
  }
  for (let i = 0; i < mask.length; i++) mask[i] = reach[i] ? 0 : 1;

  // Ouverture : enlève les traits fins (ombres, textures) et sépare les pièces qui se frôlent.
  mask = morph(morph(mask, w, h, true), w, h, true);
  mask = morph(morph(mask, w, h, false), w, h, false);

  // Composantes connexes ; un amas de pièces qui se touchent est séparé par érosions successives.
  const minR = minRadiusRatio * Math.min(w, h);
  const isCoin = k => k.r >= minR && k.bw / k.bh > 0.75 && k.bw / k.bh < 1.33 && k.fill > 0.7 && k.fill < 1.15;
  const coins = [];
  for (const k of components(mask, w, h)) {
    if (k.touchesEdge) continue;
    if (isCoin(k)) { coins.push(k); continue; }
    if (k.r < minR) continue;
    // Séparation : on érode l'amas jusqu'à ce qu'il se coupe en plusieurs morceaux ronds.
    let sub = new Uint8Array(w * h);
    for (const i of k.pixels) sub[i] = 1;
    for (let e = 1; e <= 25; e++) {
      sub = morph(sub, w, h, true);
      const parts = components(sub, w, h).filter(p => p.area > 4);
      if (!parts.length) break;
      if (parts.length >= 2) {
        for (const p of parts) {
          const grown = { ...p, r: p.r + e, bw: p.bw + 2 * e, bh: p.bh + 2 * e };
          grown.fill = Math.min(1, grown.fill);
          if (grown.r >= minR && grown.bw / grown.bh > 0.7 && grown.bw / grown.bh < 1.4) coins.push(grown);
        }
        break;
      }
    }
  }

  const res = coins.map(k => ({ cx: k.cx / s, cy: k.cy / s, r: (k.r / s) * 1.02 }));
  // Ordre de lecture : par lignes, puis de gauche à droite.
  const rowH = res.length ? Math.min(...res.map(c => c.r)) : 1;
  res.sort((a, b) => Math.round(a.cy / (2 * rowH)) - Math.round(b.cy / (2 * rowH)) || a.cx - b.cx);
  return res;
}


// Prétraitement d'un recadrage 224×224 (RGBA, modifié sur place) avant le calcul d'empreinte.
// 'eq'   : niveaux de gris égalisés dans le disque (gomme les différences d'éclairage et de teinte).
// 'grad' : intensité des contours du relief (indépendante de la couleur du métal).
// Mesuré sur 20 vraies photos de pièces françaises : la combinaison des deux fait mieux que l'image brute.
export const MODES = ['eq', 'grad'];
export function preprocess(px, mode, S = 224) {
  const N = S * S, c = S / 2, R2 = (S / 2 - 4) ** 2;
  const inside = new Uint8Array(N);
  const L = new Float32Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const x = (i % S) - c, y = ((i / S) | 0) - c;
    inside[i] = x * x + y * y < R2 ? 1 : 0;
    L[i] = 0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2];
  }
  const out = new Float32Array(N);
  if (mode === 'eq') {
    const h = new Uint32Array(256); let n = 0;
    for (let i = 0; i < N; i++) if (inside[i]) { h[L[i] | 0]++; n++; }
    const cdf = new Float32Array(256); let a = 0;
    for (let i = 0; i < 256; i++) { a += h[i]; cdf[i] = a / (n || 1); }
    for (let i = 0; i < N; i++) out[i] = inside[i] ? cdf[L[i] | 0] * 255 : 128;
  } else {
    const vals = [];
    for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
      const i = y * S + x;
      if (!inside[i]) continue;
      const gx = L[i - S + 1] + 2 * L[i + 1] + L[i + S + 1] - L[i - S - 1] - 2 * L[i - 1] - L[i + S - 1];
      const gy = L[i + S - 1] + 2 * L[i + S] + L[i + S + 1] - L[i - S - 1] - 2 * L[i - S] - L[i - S + 1];
      out[i] = Math.hypot(gx, gy); vals.push(out[i]);
    }
    vals.sort((p, q) => p - q);
    const mx = vals[Math.floor(vals.length * 0.98)] || 1;
    for (let i = 0; i < N; i++) out[i] = Math.min(255, (out[i] / mx) * 255);
  }
  for (let i = 0, j = 0; i < N; i++, j += 4) { const v = out[i]; px[j] = px[j + 1] = px[j + 2] = v; px[j + 3] = 255; }
  return px;
}
