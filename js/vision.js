// Détection des pièces dans une image et calcul d'empreintes (embeddings).
// Tout se passe dans le navigateur : aucune image n'est envoyée ni enregistrée.
import { detectCircles, modelInput, valueFromColour, CROP, VIEWS } from './detect-core.js';
export { CROP, VIEWS };

let session = null;

// Modèle DINOv2-small (ONNX) hébergé avec l'app, exécuté par onnxruntime-web (WebAssembly).
export async function loadModel(modelFile, onStatus = () => {}) {
  if (session) return session;
  if (!window.ort) throw new Error('Bibliothèque de vision non chargée.');
  ort.env.wasm.wasmPaths = new URL('lib/', location.href).href;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  onStatus('Chargement du modèle de reconnaissance (~90 Mo la première fois, ensuite gardé sur le téléphone)…');
  session = await ort.InferenceSession.create(new URL(modelFile, location.href).href, { executionProviders: ['wasm'] });
  return session;
}

// Recadre un disque (cx, cy, r × rf) de la source sur un canvas CROP×CROP, tourné de `angle` radians.
// L'extérieur du disque est rempli de gris neutre pour que le fond n'influence pas l'empreinte.
export function cropCoin(source, cx, cy, r, angle = 0, rf = 1) {
  const c = document.createElement('canvas');
  c.width = c.height = CROP;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.save();
  g.fillStyle = 'rgb(128,128,128)';
  g.fillRect(0, 0, CROP, CROP);
  g.beginPath();
  g.arc(CROP / 2, CROP / 2, CROP / 2 - 1, 0, Math.PI * 2);
  g.clip();
  const k = (CROP / 2) / (r * rf);
  g.translate(CROP / 2, CROP / 2);
  g.rotate(angle);
  g.scale(k, k);
  g.drawImage(source, -cx, -cy);
  g.restore();
  return c;
}

const pixels = c => c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, CROP, CROP).data;

// Empreintes d'une pièce : une par vue (VIEWS), dans cet ordre. Renvoie aussi la valeur devinée
// d'après la couleur (1, 2 ou null) et l'aperçu (pièce entière).
export async function describeCoin(source, { cx, cy, r }) {
  const whole = cropCoin(source, cx, cy, r);
  const P = 3 * CROP * CROP, data = new Float32Array(VIEWS.length * P);
  VIEWS.forEach(({ rf, mode }, b) => modelInput(pixels(cropCoin(source, cx, cy, r, 0, rf)), mode, data, b * P));
  const out = await session.run({ pixel_values: new ort.Tensor('float32', data, [VIEWS.length, 3, CROP, CROP]) });
  const h = out.last_hidden_state, T = h.dims[1], D = h.dims[2];
  const vecs = VIEWS.map((_, b) => {
    const v = h.data.slice(b * T * D, b * T * D + D); // jeton CLS
    let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1;
    for (let i = 0; i < D; i++) v[i] /= s;
    return v;
  });
  return { vecs, valeur: valueFromColour(pixels(whole)), crop: whole };
}

function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function sourceSize(src) {
  return {
    w: src.videoWidth || src.naturalWidth || src.width,
    h: src.videoHeight || src.naturalHeight || src.height,
  };
}

// Détecte les pièces (cercles) ; renvoie {cx, cy, r} dans les coordonnées de la source,
// en ordre de lecture. rMin / rMax : rayons cherchés, en fraction du plus petit côté.
export function detectCoins(source, { maxSide = 800, rMin = 0.025, rMax = 0.3 } = {}) {
  const { w: W, h: H } = sourceSize(source);
  const s = Math.min(1, maxSide / Math.max(W, H));
  const w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(source, 0, 0, w, h);
  return detectCircles(g.getImageData(0, 0, w, h).data, w, h, s, { rMin, rMax });
}

// Classe les pièces du catalogue. index = [{ id, views: [[Float32Array × rotations] par vue] }],
// q = [Float32Array par vue]. Score = somme, sur les vues, de la meilleure similarité parmi les rotations.
export function rank(q, index, top = 5) {
  const best = new Map();
  for (const ref of index) {
    let s = 0;
    ref.views.forEach((vecs, m) => {
      let mx = -1;
      for (const v of vecs) { const c = cosine(q[m], v); if (c > mx) mx = c; }
      s += mx;
    });
    s /= ref.views.length;
    if (!best.has(ref.id) || best.get(ref.id) < s) best.set(ref.id, s);
  }
  return [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([id, score]) => ({ id, score }));
}
