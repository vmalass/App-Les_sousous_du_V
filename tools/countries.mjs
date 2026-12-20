// Pays émetteurs : nom français affiché, code, et variantes rencontrées sur le site de la BCE.
export const COUNTRIES = [
  ['de', 'Allemagne', ['allemagne', 'germany', 'deutschland']],
  ['ad', 'Andorre', ['andorre', 'andorra']],
  ['at', 'Autriche', ['autriche', 'austria']],
  ['be', 'Belgique', ['belgique', 'belgium']],
  ['bg', 'Bulgarie', ['bulgarie', 'bulgaria']],
  ['cy', 'Chypre', ['chypre', 'cyprus']],
  ['hr', 'Croatie', ['croatie', 'croatia']],
  ['es', 'Espagne', ['espagne', 'spain']],
  ['ee', 'Estonie', ['estonie', 'estonia']],
  ['fi', 'Finlande', ['finlande', 'finland']],
  ['fr', 'France', ['france']],
  ['gr', 'Grèce', ['grèce', 'grece', 'greece']],
  ['ie', 'Irlande', ['irlande', 'ireland']],
  ['it', 'Italie', ['italie', 'italy']],
  ['lv', 'Lettonie', ['lettonie', 'latvia']],
  ['lt', 'Lituanie', ['lituanie', 'lithuania']],
  ['lu', 'Luxembourg', ['luxembourg']],
  ['mt', 'Malte', ['malte', 'malta']],
  ['mc', 'Monaco', ['monaco', 'principauté de monaco']],
  ['nl', 'Pays-Bas', ['pays-bas', 'netherlands', 'nederland', 'thenetherlands']],
  ['pt', 'Portugal', ['portugal']],
  ['sm', 'Saint-Marin', ['saint-marin', 'république de saint-marin', 'sanmarino', 'san marino', 'san_marino']],
  ['sk', 'Slovaquie', ['slovaquie', 'slovakia']],
  ['si', 'Slovénie', ['slovénie', 'slovenie', 'slovenia']],
  ['va', 'Vatican', ['vatican', 'cité du vatican', 'état de la cité du vatican', 'vaticano', 'vaticancity']],
];

const byKey = new Map();
for (const [code, name, keys] of COUNTRIES) {
  byKey.set(code, { code, name });
  for (const k of keys) byKey.set(k, { code, name });
}

// Trouve le pays à partir d'un nom français, anglais, d'un code ISO ou d'un morceau de nom de fichier.
export function findCountry(text) {
  if (!text) return null;
  const t = text.toLowerCase().normalize('NFC').trim();
  if (byKey.has(t)) return byKey.get(t);
  const compact = t.replace(/[\s_\-.]/g, '');
  for (const [k, v] of byKey) if (k.length > 2 && compact === k.replace(/[\s_\-.]/g, '')) return v;
  for (const [k, v] of byKey) if (k.length > 3 && compact.includes(k.replace(/[\s_\-.]/g, ''))) return v;
  return null;
}
