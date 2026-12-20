// Calcule les empreintes de reconnaissance des photos du catalogue (MobileNet v2, 8 rotations,
// un jeu par prétraitement de MODES) et les écrit dans embeddings.bin (int8).
// Même recadrage et même prétraitement que l'app (js/vision.js, js/detect-core.js).
import * as tf from '@tensorflow/tfjs-node';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { detectInPixels, preprocess, MODES } from '../js/detect-core.js';

const [catPath = 'catalogue.json', outPath = 'embeddings.bin'] = process.argv.slice(2);
const CROP = 224, ROTATIONS = 8, DIM = 1280;
const EMBEDDING_NODE = 'module_apply_default/MobilenetV2/Logits/AvgPool';

const modelUrl = 'file://' + fileURLToPath(new URL('../model/model.json', import.meta.url));
const model = await tf.loadGraphModel(modelUrl);

function detect(img, minRadiusRatio = 0.15) {
  const W = img.width, H = img.height;
  const s = Math.min(1, 400 / Math.max(W, H));
  const w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s));
  const c = createCanvas(w, h);
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return detectInPixels(c.getContext('2d').getImageData(0, 0, w, h).data, w, h, s, { minRadiusRatio });
}

function mainCoin(img) {
  const found = detect(img);
  if (found.length) return found.reduce((a, b) => (b.r > a.r ? b : a));
  return { cx: img.width / 2, cy: img.height / 2, r: Math.min(img.width, img.height) / 2 * 0.98 };
}

function crop(img, { cx, cy, r }, angle) {
  const c = createCanvas(CROP, CROP);
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(128,128,128)';
  g.fillRect(0, 0, CROP, CROP);
  g.save();
  g.beginPath();
  g.arc(CROP / 2, CROP / 2, CROP / 2 - 1, 0, Math.PI * 2);
  g.clip();
  const k = (CROP / 2) / r;
  g.translate(CROP / 2, CROP / 2);
  g.rotate(angle);
  g.scale(k, k);
  g.drawImage(img, -cx, -cy);
  g.restore();
  return g.getImageData(0, 0, CROP, CROP).data;
}

function embedBatch(rgbaList) {
  return tf.tidy(() => {
    const n = rgbaList.length;
    const buf = new Float32Array(n * CROP * CROP * 3);
    rgbaList.forEach((px, b) => {
      for (let i = 0, j = 0, o = b * CROP * CROP * 3; i < CROP * CROP; i++, j += 4) {
        buf[o + 3 * i] = px[j] / 255; buf[o + 3 * i + 1] = px[j + 1] / 255; buf[o + 3 * i + 2] = px[j + 2] / 255;
      }
    });
    const x = tf.tensor4d(buf, [n, CROP, CROP, 3]);
    const e = tf.squeeze(model.execute(x, EMBEDDING_NODE), [1, 2]);
    return e.div(e.norm('euclidean', 1, true)).arraySync();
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
const rows = [];       // une ligne par photo : 8 vecteurs int8
const index = [];      // [id de la pièce, numéro de la photo]
let fails = 0;
const jobs = cat.pieces.flatMap(p => p.images.map((im, k) => ({ p, im, k })));
for (let i = 0; i < jobs.length; i++) {
  const { p, im, k } = jobs[i];
  try {
    const img = await fetchImage(im.src);
    const c = mainCoin(img);
    const crops = Array.from({ length: ROTATIONS }, (_, r) => crop(img, c, (2 * Math.PI * r) / ROTATIONS));
    const vecs = MODES.flatMap(mode => embedBatch(crops.map(px => preprocess(new Uint8ClampedArray(px), mode, CROP))));
    const q = new Int8Array(MODES.length * ROTATIONS * DIM);
    vecs.forEach((v, r) => {
      let m = 0; for (const x of v) m = Math.max(m, Math.abs(x));
      for (let d = 0; d < DIM; d++) q[r * DIM + d] = Math.round((v[d] / m) * 127);
    });
    rows.push(q);
    index.push([p.id, k]);
  } catch (e) {
    fails++;
    console.log(`Photo ignorée (${p.id}) : ${e.message}`);
  }
  if ((i + 1) % 50 === 0) console.log(`${i + 1} / ${jobs.length} photos`);
}

const PER = MODES.length * ROTATIONS * DIM;
const out = new Int8Array(rows.length * PER);
rows.forEach((q, i) => out.set(q, i * PER));
await writeFile(outPath, Buffer.from(out.buffer));
cat.embeddings = { file: 'embeddings.bin', model: 'mobilenet_v2_100', modes: MODES, dim: DIM, rotations: ROTATIONS, index };
await writeFile(catPath, JSON.stringify(cat));
console.log(`${rows.length} photos indexées, ${fails} échecs, ${(out.length / 1e6).toFixed(1)} Mo.`);
if (fails > jobs.length * 0.05) { console.error('Trop d’échecs.'); process.exit(1); }
