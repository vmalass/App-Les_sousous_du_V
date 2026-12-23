// Calcule les empreintes de reconnaissance des photos du catalogue et les écrit dans embeddings.bin (int8).
// Modèle : DINOv2-small (ONNX, dossier model/). Pour chaque photo : VIEWS (2 recadrages × 2 prétraitements)
// × ROTATIONS rotations × 384 valeurs. Même recadrage et même prétraitement que l'app (js/vision.js).
import * as ort from 'onnxruntime-node';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { CROP, VIEWS, modelInput } from '../js/detect-core.js';

const [catPath = 'catalogue.json', outPath = 'embeddings.bin'] = process.argv.slice(2);
export const MODEL_FILE = 'model/dinov2-small.onnx';
const ROTATIONS = 8, DIM = 384;

const session = await ort.InferenceSession.create(fileURLToPath(new URL('../' + MODEL_FILE, import.meta.url)));

// Les photos BCE montrent une pièce seule sur fond blanc : le disque est la boîte des pixels non blancs.
function refCircle(img) {
  const c = createCanvas(img.width, img.height), g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, img.width, img.height).data;
  const xs = [], ys = [];
  for (let y = 0; y < img.height; y += 2) for (let x = 0; x < img.width; x += 2) {
    const j = (y * img.width + x) * 4;
    if (Math.min(px[j], px[j + 1], px[j + 2]) < 235) { xs.push(x); ys.push(y); }
  }
  if (xs.length < 100) return { cx: img.width / 2, cy: img.height / 2, r: Math.min(img.width, img.height) / 2 };
  const q = (a, f) => { a.sort((p, r) => p - r); return a[Math.min(a.length - 1, Math.floor(f * a.length))]; };
  const x0 = q(xs, 0.003), x1 = q(xs, 0.997), y0 = q(ys, 0.003), y1 = q(ys, 0.997);
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, r: Math.max(x1 - x0, y1 - y0) / 2 };
}

// Même recadrage que cropCoin() dans js/vision.js.
function crop(img, { cx, cy, r }, angle, rf) {
  const c = createCanvas(CROP, CROP);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.fillStyle = 'rgb(128,128,128)';
  g.fillRect(0, 0, CROP, CROP);
  g.save();
  g.beginPath();
  g.arc(CROP / 2, CROP / 2, CROP / 2 - 1, 0, Math.PI * 2);
  g.clip();
  const k = (CROP / 2) / (r * rf);
  g.translate(CROP / 2, CROP / 2);
  g.rotate(angle);
  g.scale(k, k);
  g.drawImage(img, -cx, -cy);
  g.restore();
  return g.getImageData(0, 0, CROP, CROP).data;
}

async function embedBatch(inputs) {
  const n = inputs.length, P = 3 * CROP * CROP;
  const data = new Float32Array(n * P);
  inputs.forEach(({ px, mode }, b) => modelInput(px, mode, data, b * P));
  const out = await session.run({ pixel_values: new ort.Tensor('float32', data, [n, 3, CROP, CROP]) });
  const h = out.last_hidden_state, T = h.dims[1];
  return Array.from({ length: n }, (_, b) => {
    const v = h.data.slice(b * T * DIM, b * T * DIM + DIM); // jeton CLS
    let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1;
    return v.map(x => x / s);
  });
}

async function fetchImage(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      if (!/^https?:/.test(url)) return await loadImage(await readFile(url));
      const res = await fetch(url, { headers: { 'User-Agent': 'les-sousous-du-v catalogue builder' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await loadImage(Buffer.from(await res.arrayBuffer()));
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise(r => setTimeout(r, 1500 * attempt));
    }
  }
}

const cat = JSON.parse(await readFile(catPath, 'utf8'));
const PER = VIEWS.length * ROTATIONS * DIM;
const rows = [], index = [];
let fails = 0;
const jobs = cat.pieces.flatMap(p => p.images.map((im, k) => ({ p, im, k })));
const t0 = Date.now();
for (let i = 0; i < jobs.length; i++) {
  const { p, im, k } = jobs[i];
  try {
    const img = await fetchImage(im.src);
    const c = refCircle(img);
    const inputs = VIEWS.flatMap(({ rf, mode }) =>
      Array.from({ length: ROTATIONS }, (_, r) => ({ px: crop(img, c, (2 * Math.PI * r) / ROTATIONS, rf), mode })));
    const vecs = await embedBatch(inputs);
    const q = new Int8Array(PER);
    vecs.forEach((v, j) => {
      let m = 0; for (const x of v) m = Math.max(m, Math.abs(x));
      for (let d = 0; d < DIM; d++) q[j * DIM + d] = Math.round((v[d] / m) * 127);
    });
    rows.push(q);
    index.push([p.id, k]);
  } catch (e) {
    fails++;
    console.log(`Photo ignorée (${p.id}) : ${e.message}`);
  }
  if ((i + 1) % 50 === 0) console.log(`${i + 1} / ${jobs.length} photos (${Math.round((Date.now() - t0) / 1000)} s)`);
}

const out = new Int8Array(rows.length * PER);
rows.forEach((q, i) => out.set(q, i * PER));
await writeFile(outPath, Buffer.from(out.buffer));
cat.embeddings = { file: 'embeddings.bin', model: MODEL_FILE, views: VIEWS, dim: DIM, rotations: ROTATIONS, index };
await writeFile(catPath, JSON.stringify(cat));
console.log(`${rows.length} photos indexées, ${fails} échecs, ${(out.length / 1e6).toFixed(1)} Mo.`);
if (fails > jobs.length * 0.05) { console.error('Trop d’échecs.'); process.exit(1); }
