import * as db from './db.js';
import { loadModel, describeCoin, detectCoins, rank } from './vision.js';

const $ = sel => document.querySelector(sel);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) e.append(k);
  return e;
};

const state = {
  catalogue: [],
  byId: new Map(),
  album: new Map(),      // id → { ajout: ISO, note: '' }
  index: null,           // [{ id, vecs }]
  stats: { scans: [], multi: [] },
  stream: null,
};

// ---------- Démarrage ----------
init();

async function init() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  checkVersion();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  const cat = await fetch('catalogue.json').then(r => r.json());
  state.catalogue = cat.pieces;
  state.catalogueVersion = cat.version;
  for (const p of cat.pieces) state.byId.set(p.id, p);
  const saved = (await db.get('album')) || [];
  for (const a of saved) state.album.set(a.id, a);
  state.stats = (await db.get('stats')) || state.stats;

  fillCountryFilter();
  bindUI();
  renderAlbum();
  renderStats();
  state.embeddings = cat.embeddings || null;
  $('#cat-info').textContent = `${state.catalogue.length} pièces, ${new Set(state.catalogue.map(p => p.code)).size} pays. Catalogue du ${cat.version}. ${cat.source || ''}`;
}

function fillCountryFilter() {
  const pays = [...new Set(state.catalogue.map(p => p.pays))].sort((a, b) => a.localeCompare(b, 'fr'));
  for (const p of pays) {
    $('#f-pays').append(el('option', { value: p, textContent: p }));
    $('#s-pays').append(el('option', { value: p, textContent: p }));
  }
}

function bindUI() {
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));
  ['#f-text', '#f-pays', '#f-valeur', '#f-type', '#f-statut'].forEach(s => $(s).addEventListener('input', renderAlbum));
  $('#btn-cam').addEventListener('click', startCamera);
  $('#btn-cam-stop').addEventListener('click', stopCamera);
  $('#btn-shoot').addEventListener('click', shootSingle);
  $('#file-multi').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) scanMulti(f); });
  $('#btn-export').addEventListener('click', exportAlbum);
  $('#file-import').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importAlbum(f); });
  $('#btn-stats-reset').addEventListener('click', async () => { state.stats = { scans: [], multi: [] }; await db.set('stats', state.stats); renderStats(); });
  $('#detail').addEventListener('close', onDetailClose);
  $('#btn-maj').addEventListener('click', () => applyUpdate(true));
  $('#btn-maj-bar').addEventListener('click', () => applyUpdate(true));
  // Au retour dans l'app (elle reste souvent ouverte en arrière-plan sur iPhone), on revérifie.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });
}

// ---------- Mise à jour ----------
// version.json est écrit par GitHub Actions à chaque publication.
async function fetchVersion() {
  const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return (await r.json()).version;
}

async function checkVersion() {
  try {
    const v = await fetchVersion();
    if (!state.version) state.version = v;
    $('#version-info').textContent = `Version installée : ${state.version}` + (v !== state.version ? ` · disponible : ${v}` : '');
    $('#update-bar').hidden = v === state.version;
  } catch {
    if (!state.version) $('#version-info').textContent = 'Version : inconnue (hors ligne ?)';
  }
}

// Récupère la dernière version (service worker compris) puis recharge l'app. L'album n'est pas touché.
async function applyUpdate() {
  $('#maj-status').textContent = 'Mise à jour…';
  try {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) {
      await reg.update();
      const sw = reg.installing || reg.waiting;
      if (sw) await new Promise(res => {
        if (sw.state === 'activated') return res();
        sw.addEventListener('statechange', () => { if (sw.state === 'activated' || sw.state === 'redundant') res(); });
        setTimeout(res, 60000);
      });
    }
  } catch { /* hors ligne : on recharge quand même */ }
  location.reload();
}

function show(view) {
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  if (view !== 'scan') stopCamera();
  if (view === 'scan') ensureIndex().catch(err => setStatus('Erreur : ' + err.message));
}

// ---------- Album ----------
function label(p) { return `${p.valeur} € · ${p.titre}`; }
function thumb(p) { return p.images && p.images[0] ? p.images[0].src : ''; }

function renderAlbum() {
  const q = $('#f-text').value.trim().toLowerCase();
  const pays = $('#f-pays').value, val = $('#f-valeur').value, type = $('#f-type').value, statut = $('#f-statut').value;
  const list = state.catalogue.filter(p =>
    (!q || p.titre.toLowerCase().includes(q)) &&
    (!pays || p.pays === pays) &&
    (!val || String(p.valeur) === val) &&
    (!type || (type === 'commune' ? p.commune : p.type === type)) &&
    (!statut || (statut === 'oui') === state.album.has(p.id)));
  const grid = $('#grid');
  grid.replaceChildren(...list.map(p => {
    const card = el('div', { className: 'card' + (state.album.has(p.id) ? ' owned' : '') },
      el('img', { src: thumb(p), alt: label(p), loading: 'lazy', decoding: 'async' }),
      el('div', { className: 't', textContent: `${p.valeur} € ${p.titre}` }),
      el('div', { className: 'y', textContent: [p.pays, p.annee].filter(Boolean).join(' · ') }));
    card.addEventListener('click', () => openDetail(p));
    return card;
  }));
  const owned = state.catalogue.filter(p => state.album.has(p.id)).length;
  $('#progress').textContent = `${owned} / ${state.catalogue.length} pièces · affichées : ${list.length}`;
}

let detailId = null;
function openDetail(p) {
  detailId = p.id;
  $('#d-img').src = thumb(p);
  $('#d-title').textContent = label(p);
  const typ = p.type === 'commemorative' ? (p.commune ? 'Commémorative commune' : 'Commémorative') : 'Courante';
  $('#d-meta').textContent = [p.pays, typ, p.annee].filter(Boolean).join(' · ');
  const owned = state.album.get(p.id);
  $('#d-toggle').textContent = owned ? 'Retirer de mon album' : 'Je l’ai';
  const cr = $('#d-credits');
  cr.replaceChildren();
  if (owned) cr.append(`Ajoutée le ${new Date(owned.ajout).toLocaleDateString('fr-FR')}. `);
  cr.append('Photo : ', el('a', { href: 'https://www.ecb.europa.eu/euro/coins/html/index.fr.html', target: '_blank', rel: 'noopener', textContent: 'Banque centrale européenne' }));
  $('#detail').showModal();
}

async function onDetailClose() {
  if ($('#detail').returnValue === 'toggle' && detailId) {
    if (state.album.has(detailId)) state.album.delete(detailId);
    else state.album.set(detailId, { id: detailId, ajout: new Date().toISOString(), note: '' });
    await saveAlbum();
    renderAlbum();
  }
  detailId = null;
}

async function saveAlbum() { await db.set('album', [...state.album.values()]); }

async function addToAlbum(id) {
  if (state.album.has(id)) return false;
  state.album.set(id, { id, ajout: new Date().toISOString(), note: '' });
  await saveAlbum();
  renderAlbum();
  return true;
}

// ---------- Sauvegarde ----------
function exportAlbum() {
  const data = { app: 'les-sousous-du-v', version: 1, exporte: new Date().toISOString(), possedees: [...state.album.values()] };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const name = `album-sousous-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: name }).catch(() => {});
  } else {
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  $('#save-status').textContent = `${state.album.size} pièces exportées.`;
}

async function importAlbum(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'les-sousous-du-v' || !Array.isArray(data.possedees)) throw new Error('fichier non reconnu');
    let n = 0;
    for (const a of data.possedees) if (a && a.id && !state.album.has(a.id)) { state.album.set(a.id, a); n++; }
    await saveAlbum();
    renderAlbum();
    $('#save-status').textContent = `${n} pièces ajoutées depuis le fichier (${data.possedees.length} dans le fichier).`;
  } catch (e) {
    $('#save-status').textContent = 'Import impossible : ' + e.message;
  }
}

// ---------- Index des photos de référence ----------
function setStatus(t) { $('#model-status').textContent = t; }

let indexing = null;
function ensureIndex() {
  if (state.index) return Promise.resolve(state.index);
  if (!indexing) indexing = buildIndex().finally(() => { indexing = null; });
  return indexing;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image illisible'));
    img.src = src;
  });
}

// Empreintes des photos du catalogue, calculées à l'avance (tools/embed.mjs) et stockées en int8.
async function buildIndex() {
  const e = state.embeddings;
  if (!e) throw new Error('Empreintes du catalogue absentes.');
  const [, buf] = await Promise.all([
    loadModel(e.model, setStatus),
    fetch(e.file).then(r => { if (!r.ok) throw new Error('empreintes introuvables'); return r.arrayBuffer(); }),
  ]);
  const q = new Int8Array(buf);
  const V = e.views.length, R = e.rotations, D = e.dim, per = V * R * D;
  const index = e.index.map(([id], row) => {
    const views = [];
    for (let m = 0; m < V; m++) {
      const vecs = [];
      for (let r = 0; r < R; r++) {
        const off = row * per + (m * R + r) * D;
        const v = new Float32Array(D);
        let n = 0;
        for (let d = 0; d < D; d++) { const x = q[off + d]; v[d] = x; n += x * x; }
        n = Math.sqrt(n) || 1;
        for (let d = 0; d < D; d++) v[d] /= n;
        vecs.push(v);
      }
      views.push(vecs);
    }
    return { id, views };
  });
  state.index = index;
  setStatus(`Prêt. ${new Set(index.map(c => c.id)).size} pièces reconnaissables.`);
  return index;
}

// Restreint la recherche au pays et à la valeur choisis dans l'écran Scanner (facultatif).
function scanIndex(index, f = {}) {
  const pays = f.pays ?? $('#s-pays').value, val = f.valeur ?? $('#s-valeur').value, an = f.annee || '';
  if (!pays && !val && !an) return index;
  return index.filter(r => {
    const p = state.byId.get(r.id);
    return p && (!pays || p.pays === pays) && (!val || String(p.valeur) === val) &&
      (!an || (an === 'aucune' ? !p.annee : String(p.annee) === an));
  });
}

// ---------- Scan d'une pièce ----------
async function startCamera() {
  try {
    ensureIndex().catch(err => setStatus('Erreur : ' + err.message));
    state.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false });
    $('#video').srcObject = state.stream;
    $('#cam-box').hidden = false;
    $('#results').replaceChildren();
  } catch (e) {
    setStatus('Caméra indisponible : ' + e.message);
  }
}

function stopCamera() {
  if (state.stream) state.stream.getTracks().forEach(t => t.stop());
  state.stream = null;
  $('#video').srcObject = null;
  $('#cam-box').hidden = true;
}

async function shootSingle() {
  const v = $('#video');
  if (!v.videoWidth) return;
  // Copie de l'image en mémoire uniquement (jamais enregistrée).
  const frame = el('canvas', { width: v.videoWidth, height: v.videoHeight });
  frame.getContext('2d').drawImage(v, 0, 0);
  // Zone visible = carré central ; le cercle guide fait 70 % de ce carré.
  const side = Math.min(frame.width, frame.height);
  const ox = (frame.width - side) / 2, oy = (frame.height - side) / 2;
  let circle = { cx: frame.width / 2, cy: frame.height / 2, r: side * 0.35 };
  // Si une pièce est détectée près du centre, on l'utilise (meilleur recadrage).
  const square = el('canvas', { width: side, height: side });
  square.getContext('2d').drawImage(frame, ox, oy, side, side, 0, 0, side, side);
  const found = detectCoins(square, { maxSide: 400, rMin: 0.2, rMax: 0.5 })
    .filter(c => Math.hypot(c.cx - side / 2, c.cy - side / 2) < side * 0.2);
  if (found.length) { const c = found[0]; circle = { cx: c.cx + ox, cy: c.cy + oy, r: c.r }; }

  stopCamera();
  const box = $('#results');
  box.replaceChildren(el('p', { className: 'status', textContent: 'Analyse de la pièce…' }));
  const index = await ensureIndex();
  const desc = await describeCoin(frame, circle);
  frame.width = frame.height = 0; // libère l'image
  box.replaceChildren(resultCard(desc, index, { single: true }));
}

// ---------- Scan de plusieurs pièces ----------
async function scanMulti(file) {
  stopCamera();
  const box = $('#results');
  box.replaceChildren(el('p', { className: 'status', textContent: 'Analyse de la photo…' }));
  const index = await ensureIndex();
  const url = URL.createObjectURL(file);
  let img;
  try { img = await loadImage(url); } finally { URL.revokeObjectURL(url); }
  const coins = detectCoins(img);

  // Vue d'ensemble numérotée, gardée en mémoire le temps de la vérification.
  const ov = el('canvas', { className: 'overview' });
  const s = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight));
  ov.width = Math.round(img.naturalWidth * s); ov.height = Math.round(img.naturalHeight * s);
  const g = ov.getContext('2d');
  g.drawImage(img, 0, 0, ov.width, ov.height);
  g.lineWidth = 3; g.strokeStyle = '#ffcc00'; g.fillStyle = '#ffcc00'; g.font = 'bold 22px sans-serif';
  coins.forEach((c, i) => {
    g.beginPath(); g.arc(c.cx * s, c.cy * s, c.r * s, 0, Math.PI * 2); g.stroke();
    g.fillText(String(i + 1), c.cx * s - 6, c.cy * s + 8);
  });

  // Identification pièce par pièce, avec l'avancement affiché.
  const status = box.querySelector('.status');
  const items = [];
  for (let i = 0; i < coins.length; i++) {
    status.textContent = `${coins.length} pièce(s) trouvée(s). Identification ${i + 1} / ${coins.length}…`;
    await new Promise(r => setTimeout(r, 0));
    items.push(await describeCoin(img, coins[i]));
  }

  const actual = el('input', { type: 'number', min: 0, max: 99, placeholder: 'ex. 10', style: 'width:90px' });
  const cards = items.map((it, i) => resultCard(it, index, { num: i + 1 }));
  const addAll = el('button', { className: 'primary', textContent: 'Ajouter les pièces cochées' });
  addAll.addEventListener('click', async () => {
    let added = 0, measured = 0;
    for (const c of cards) {
      const r = c._result();
      if (!r) continue;
      measured++;
      state.stats.scans.push({ rank: r.rank, refined: r.refined, mode: 'multi', t: Date.now() });
      if (await addToAlbum(r.id)) added++;
    }
    const n = parseInt(actual.value, 10);
    if (!isNaN(n)) state.stats.multi.push({ detected: coins.length, actual: n, t: Date.now() });
    await db.set('stats', state.stats);
    renderStats();
    box.replaceChildren(el('p', { textContent: `${added} pièce(s) ajoutée(s) à l'album, ${measured - added} déjà présente(s). La photo a été oubliée.` }));
  });

  box.replaceChildren(
    el('p', { textContent: `${coins.length} pièce(s) détectée(s). Vérifie chaque proposition, décoche celles à ignorer.` }),
    ov,
    el('p', { className: 'status' }, 'Nombre réel de pièces sur la photo (pour les mesures) : ', actual),
    ...cards,
    addAll);
}

// ---------- Carte de résultat (commune aux deux modes) ----------
// Les propositions se recalculent instantanément quand on précise le pays ou l'année lus sur la pièce.
function resultCard({ vecs: qv, valeur, crop }, index, { single = false, num = null } = {}) {
  const card = el('div', { className: 'res' });
  const thumbImg = el('img', { className: 'crop', src: crop.toDataURL('image/jpeg', 0.8), alt: 'pièce scannée' });
  let cands = [], selected = null, chosenRank = 0;
  const keep = el('input', { type: 'checkbox', checked: true });
  const title = el('div');
  const updateTitle = () => {
    const p = state.byId.get(selected);
    title.replaceChildren(
      el('b', { textContent: (num ? `#${num} · ` : '') + (p ? label(p) : 'Aucune sélection') }),
      el('br'),
      p && state.album.has(p.id) ? el('span', { className: 'owned-tag', textContent: 'Déjà dans l’album' }) : '');
  };
  const head = el('div', { className: 'res-head' }, thumbImg, title);
  if (!single) head.prepend(keep);

  // Affiner : pays et année gravés sur la face nationale.
  const fPays = el('select', { 'aria-label': 'Pays lu sur la pièce' }, el('option', { value: '', textContent: 'Pays : tous' }));
  for (const o of $('#s-pays').options) if (o.value) fPays.append(el('option', { value: o.value, textContent: o.value }));
  fPays.value = $('#s-pays').value;
  const fAn = el('select', { 'aria-label': 'Année lue sur la pièce' }, el('option', { value: '', textContent: 'Année : toutes' }));
  const years = [...new Set(state.catalogue.map(p => p.annee).filter(Boolean))].sort((a, b) => b - a);
  for (const y of years) fAn.append(el('option', { value: String(y), textContent: String(y) }));
  fAn.append(el('option', { value: 'aucune', textContent: 'Face courante (sans année)' }));
  // Valeur devinée d'après la couleur (centre doré = 2 €), modifiable.
  const fVal = el('select', { 'aria-label': 'Valeur' },
    el('option', { value: '', textContent: 'Valeur : toutes' }),
    el('option', { value: '2', textContent: '2 €' }),
    el('option', { value: '1', textContent: '1 €' }));
  fVal.value = $('#s-valeur').value || (valeur ? String(valeur) : '');
  const refine = el('div', { className: 'filters refine' }, fVal, fPays, fAn);

  const grid = el('div', { className: 'cands' });
  const manual = el('select', { className: 'manual' }, el('option', { value: '', textContent: 'Aucune ne convient : choisir dans la liste…' }));
  // Liste complète remplie au premier usage (30 cartes × 680 pièces alourdiraient la page).
  const fillManual = () => {
    if (manual.options.length > 1) return;
    for (const p of sortedCatalogue()) manual.append(el('option', { value: p.id, textContent: `${p.pays} · ${p.annee || ''} · ${label(p)}` }));
  };
  manual.addEventListener('focus', fillManual);
  manual.addEventListener('pointerdown', fillManual);

  const renderCands = () => {
    cands = rank(qv, scanIndex(index, { pays: fPays.value, annee: fAn.value, valeur: fVal.value }));
    selected = cands[0] ? cands[0].id : null;
    chosenRank = cands[0] ? 1 : 0;
    manual.value = '';
    grid.replaceChildren(...cands.map((c, i) => {
      const p = state.byId.get(c.id);
      const ce = el('div', { className: 'cand' + (i === 0 ? ' sel' : '') },
        el('img', { src: thumb(p), alt: label(p), loading: 'lazy' }),
        el('div', { textContent: `${p.pays} ${p.annee || ''}` }),
        el('div', { className: 's', textContent: `${p.valeur} € ${p.titre}`.slice(0, 40) }));
      ce.addEventListener('click', () => {
        selected = c.id; chosenRank = i + 1; manual.value = '';
        grid.querySelectorAll('.cand').forEach(x => x.classList.toggle('sel', x === ce));
        updateTitle();
      });
      return ce;
    }));
    updateTitle();
  };
  fPays.addEventListener('change', renderCands);
  fVal.addEventListener('change', renderCands);
  fAn.addEventListener('change', renderCands);
  manual.addEventListener('change', () => {
    if (!manual.value) return;
    selected = manual.value;
    const r = cands.findIndex(c => c.id === selected);
    chosenRank = r >= 0 ? r + 1 : 0;
    grid.querySelectorAll('.cand').forEach((x, i) => x.classList.toggle('sel', i === r));
    updateTitle();
  });

  card.append(head, el('p', { className: 'hint', textContent: 'Pas la bonne ? Indique le pays et l’année gravés sur la pièce :' }), refine, grid, manual);
  renderCands();
  card._result = () => (!single && !keep.checked) || !selected ? null : { id: selected, rank: chosenRank, refined: !!(fPays.value || fAn.value) };

  if (single) {
    const ok = el('button', { className: 'primary', textContent: 'Valider et ajouter', style: 'margin-top:8px' });
    const again = el('button', { className: 'secondary', textContent: 'Scanner une autre pièce', style: 'margin:8px 0 0 8px' });
    ok.addEventListener('click', async () => {
      const r = card._result(); if (!r) return;
      state.stats.scans.push({ rank: r.rank, refined: r.refined, mode: 'single', t: Date.now() });
      await db.set('stats', state.stats);
      renderStats();
      const added = await addToAlbum(r.id);
      card.replaceChildren(el('p', { textContent: (added ? 'Ajoutée : ' : 'Déjà dans l’album : ') + label(state.byId.get(r.id)) }), again);
    });
    again.addEventListener('click', startCamera);
    card.append(ok, again);
  }
  return card;
}

let sortedCache = null;
function sortedCatalogue() {
  return sortedCache ||= [...state.catalogue].sort((a, b) => (a.pays + label(a)).localeCompare(b.pays + label(b), 'fr'));
}

// ---------- Mesures ----------
function renderStats() {
  const s = state.stats.scans;
  const n = s.length;
  const top1 = s.filter(x => x.rank === 1).length;
  const top5 = s.filter(x => x.rank >= 1 && x.rank <= 5).length;
  const auto = s.filter(x => !x.refined), auto5 = auto.filter(x => x.rank >= 1 && x.rank <= 5).length;
  const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
  const m = state.stats.multi;
  const det = m.reduce((a, x) => a + x.detected, 0), act = m.reduce((a, x) => a + x.actual, 0);
  $('#stats').replaceChildren(
    el('div', { textContent: `Pièces confirmées : ${n}` }),
    el('div', { textContent: `1re proposition correcte : ${top1} / ${n} (${pct(top1, n)} %)` }),
    el('div', { textContent: `Dans les 5 propositions : ${top5} / ${n} (${pct(top5, n)} %) · objectif ≥ 90 % sur 50` }),
    el('div', { textContent: `Sans préciser pays ni année : ${auto5} / ${auto.length} dans les 5 propositions` }),
    el('div', { textContent: m.length ? `Photos multi-pièces : ${m.length}, pièces détectées ${det} pour ${act} réelles` : 'Photos multi-pièces : aucune mesure' }));
}
