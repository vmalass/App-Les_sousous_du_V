// Détection des pièces dans une image et calcul d'empreintes (embeddings).
// Tout se passe dans le navigateur : aucune image n'est envoyée ni enregistrée.
import { detectInPixels, preprocess, MODES } from './detect-core.js';
export { MODES };

export const CROP = 224;          // taille d'entrée de MobileNet
export const ROTATIONS = 8;       // rotations indexées par photo de référence
export const MODEL_ID = 'mobilenet_v2_100';

let model = null;

export async function loadModel(onStatus = () => {}) {
  if (model) return model;
  if (!window.tf || !window.mobilenet) throw new Error('Bibliothèques de vision non chargées.');
  onStatus('Préparation du calcul…');
  await tf.ready();
  onStatus('Chargement du modèle de reconnaissance (~14 Mo la première fois)…');
  // Modèle MobileNet v2 hébergé avec l'app (dossier model/), entrée attendue entre 0 et 1.
  model = await mobilenet.load({ version: 2, alpha: 1.0, modelUrl: new URL('model/model.json', location.href).href, inputRange: [0, 1] });
  return model;
}

// Empreinte normalisée (norme 1) d'un canvas 224×224.
export function embed(canvas) {
  const t = tf.tidy(() => {
    const e = model.infer(canvas, true).squeeze();
    return e.div(e.norm());
  });
  const v = t.dataSync().slice();
  t.dispose();
  return v;
}

// Empreintes d'un recadrage pour chaque prétraitement (MODES), dans cet ordre.
export function embedModes(crop) {
  const src = crop.getContext('2d').getImageData(0, 0, CROP, CROP);
  return MODES.map(mode => {
    const c = document.createElement('canvas'); c.width = c.height = CROP;
    const d = new ImageData(preprocess(new Uint8ClampedArray(src.data), mode, CROP), CROP, CROP);
    c.getContext('2d').putImageData(d, 0, 0);
    return embed(c);
  });
}

export function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

// Recadre un disque (cx, cy, r) de la source sur un canvas 224×224, tourné de `angle` radians.
// L'extérieur du disque est rempli de gris neutre pour que le fond n'influence pas l'empreinte.
export function cropCoin(source, cx, cy, r, angle = 0, out = null) {
  const c = out || document.createElement('canvas');
  c.width = c.height = CROP;
  const g = c.getContext('2d');
  g.save();
  g.fillStyle = 'rgb(128,128,128)';
  g.fillRect(0, 0, CROP, CROP);
  g.beginPath();
  g.arc(CROP / 2, CROP / 2, CROP / 2 - 1, 0, Math.PI * 2);
  g.clip();
  const k = (CROP / 2) / r;
  g.translate(CROP / 2, CROP / 2);
  g.rotate(angle);
  g.scale(k, k);
  g.drawImage(source, -cx, -cy);
  g.restore();
  return c;
}

function sourceSize(src) {
  return {
    w: src.videoWidth || src.naturalWidth || src.width,
    h: src.videoHeight || src.naturalHeight || src.height,
  };
}

// Détecte les pièces posées sur un fond à peu près uni.
// Renvoie des cercles {cx, cy, r} dans les coordonnées de la source, triés en ordre de lecture.
export function detectCoins(source, { maxSide = 400, minRadiusRatio = 0.04 } = {}) {
  const { w: W, h: H } = sourceSize(source);
  const s = Math.min(1, maxSide / Math.max(W, H));
  const w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(source, 0, 0, w, h);
  return detectInPixels(g.getImageData(0, 0, w, h).data, w, h, s, { minRadiusRatio });
}

// Pour une photo de référence (une seule pièce) : le plus grand disque détecté, sinon le centre de l'image.
export function mainCoin(source) {
  const { w, h } = sourceSize(source);
  const found = detectCoins(source, { minRadiusRatio: 0.15 });
  if (found.length) return found.reduce((a, b) => (b.r > a.r ? b : a));
  return { cx: w / 2, cy: h / 2, r: Math.min(w, h) / 2 * 0.98 };
}

// Classe les pièces du catalogue. index = [{ id, modes: [[Float32Array × rotations] par mode] }],
// q = [Float32Array par mode]. Score = somme, sur les modes, de la meilleure similarité parmi les rotations.
export function rank(q, index, top = 5) {
  const best = new Map();
  for (const ref of index) {
    let s = 0;
    ref.modes.forEach((vecs, m) => {
      let mx = -1;
      for (const v of vecs) { const c = cosine(q[m], v); if (c > mx) mx = c; }
      s += mx;
    });
    s /= ref.modes.length;
    if (!best.has(ref.id) || best.get(ref.id) < s) best.set(ref.id, s);
  }
  return [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([id, score]) => ({ id, score }));
}
