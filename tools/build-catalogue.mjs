// Construit catalogue.json à partir des pages publiques de la BCE (faces nationales 1 € et 2 €,
// pièces commémoratives de 2 €). Les photos restent sur le site de la BCE : seule leur adresse est notée.
import * as cheerio from 'cheerio';
import { writeFile } from 'node:fs/promises';
import { findCountry } from './countries.mjs';

const BASE = 'https://www.ecb.europa.eu';
const OUT = process.argv[2] || 'catalogue.json';
const warnings = [];

async function get(url) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'les-sousous-du-v catalogue builder' } });
      if (res.status === 404) return null;
      if (res.ok) return res.text();
    } catch (e) {
      // Panne réseau passagère (DNS, connexion coupée) : on réessaie.
      if (attempt === 5) throw e;
    }
    await new Promise(r => setTimeout(r, 3000 * attempt));
  }
  throw new Error('Échec du téléchargement ' + url);
}

const abs = (src, page) => new URL(src, page).href;
const clean = t => t.replace(/\s+/g, ' ').replace(/\u00a0/g, ' ').trim();
const fileOf = src => decodeURIComponent(src.split('/').pop().replace(/\.(jpe?g|png|gif|webp)$/i, ''));

// ---- Faces nationales ----
function nationalTitle(file) {
  const year = (file.match(/(19|20)\d{2}/) || [])[0];
  if (/sede\s*vacante/i.test(file)) return { titre: 'Face nationale (Sede vacante)', annee: null };
  return { titre: year ? `Face nationale (${year})` : 'Face nationale', annee: year ? Number(year) : null };
}

async function nationalSides(valeur) {
  const page = `${BASE}/euro/coins/${valeur}euro/html/index.fr.html`;
  const $ = cheerio.load(await get(page));
  const out = [];
  $('main .box').each((_, box) => {
    const h = clean($(box).find('h3').first().text());
    const country = findCountry(h);
    if (!country) { if (h) warnings.push(`Pays inconnu (face nationale) : ${h}`); return; }
    const imgs = $(box).find('img').map((_, i) => $(i).attr('src')).get().filter(Boolean);
    imgs.forEach((src, k) => {
      const file = fileOf(src);
      const { titre, annee } = nationalTitle(file);
      out.push({
        id: `${country.code}-${valeur}-n${k + 1}`,
        pays: country.name, code: country.code, valeur, type: 'courante', commune: false,
        annee, titre: imgs.length > 1 && titre === 'Face nationale' ? `Face nationale (série ${k + 1})` : titre,
        images: [{ src: abs(src, page) }],
      });
    });
  });
  return out;
}

// ---- Pièces commémoratives de 2 € ----
async function commemoratives(year) {
  const page = `${BASE}/euro/coins/comm/html/comm_${year}.fr.html`;
  const html = await get(page);
  if (!html) return [];
  const $ = cheerio.load(html);
  const out = [];
  const seq = new Map();
  $('main .box').each((_, box) => {
    const h = clean($(box).find('.content-box h3, h3').first().text());
    if (!h) return;
    const ps = $(box).find('.content-box p').map((_, p) => clean($(p).text())).get();
    const featureP = ps.find(p => /^(dessin|thème|objet|sujet|caractéristique|motif)/i.test(p)) || ps[0] || '';
    const theme = featureP.replace(/^[^:]{0,40}:\s*/, '');
    const imgs = $(box).find('img').map((_, i) => $(i).attr('src')).get().filter(Boolean);
    const joint = /zone euro|pays de la zone/i.test(h);
    const add = (country, srcs) => {
      const n = (seq.get(country.code) || 0) + 1;
      seq.set(country.code, n);
      out.push({
        id: `${country.code}-2c-${year}-${n}`,
        pays: country.name, code: country.code, valeur: 2, type: 'commemorative', commune: joint,
        annee: year, titre: theme || 'Commémorative', images: srcs.map(s => ({ src: abs(s, page) })),
      });
    };
    if (joint) {
      // Une version par pays ; plusieurs photos d'un même pays = photos d'une même pièce.
      const groups = new Map();
      for (const src of imgs) {
        const tail = fileOf(src).replace(/^.*?(comm_)?\d{4}[_-]?/i, '');
        const country = findCountry(tail);
        if (!country) { warnings.push(`Photo commune sans pays (${year}) : ${fileOf(src)}`); continue; }
        if (!groups.has(country.code)) groups.set(country.code, { country, srcs: [] });
        groups.get(country.code).srcs.push(src);
      }
      for (const { country, srcs } of groups.values()) add(country, srcs);
    } else {
      const country = findCountry(h);
      if (!country) { warnings.push(`Pays inconnu (${year}) : ${h}`); return; }
      if (!imgs.length) warnings.push(`Pas de photo : ${h} ${year} ${theme}`);
      add(country, imgs);
    }
  });
  return out;
}

const pieces = [...await nationalSides(2), ...await nationalSides(1)];
const lastYear = new Date().getFullYear() + 1;
for (let y = 2004; y <= lastYear; y++) {
  const c = await commemoratives(y);
  console.log(`${y} : ${c.length} commémoratives`);
  pieces.push(...c);
}

const withImg = pieces.filter(p => p.images.length);
const catalogue = {
  version: new Date().toISOString().slice(0, 10),
  source: 'Liste et photos : site de la Banque centrale européenne (ecb.europa.eu). Photos chargées depuis ce site.',
  pieces: withImg,
};
await writeFile(OUT, JSON.stringify(catalogue));
console.log(`${withImg.length} pièces (${pieces.length - withImg.length} sans photo écartées), ${new Set(withImg.map(p => p.code)).size} pays.`);
if (warnings.length) console.log('Avertissements :\n- ' + warnings.join('\n- '));
