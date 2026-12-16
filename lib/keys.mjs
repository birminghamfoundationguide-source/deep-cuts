import { CATEGORIES, CUTOFF } from './seed.mjs';
import { key } from './engine.mjs';

export const CATEGORY_PREFIX = { states_a: 'ST', presidents: 'PR', nba: 'NBA', pixar: 'PX', holidays: 'HD', chickfila: 'CFA', disciples: 'DS', clue: 'CL', monopoly: 'MO', na_countries: 'NA', mcu: 'MCU', princesses: 'DP' };

export function slug(s) { return key(s).slice(0, 28) || 'x'; }

/** Build the stored answer-key document from the seed. IDs are permanent once stored. */
export function buildCategory(c, i) {
    const pre = CATEGORY_PREFIX[c.id];
    const used = new Set();
    const answers = c.answers.map(line => {
      const [name, ...aliases] = line.split('|').map(s => s.trim()).filter(Boolean);
      let id = `${pre}-${slug(name)}`; let n = 2;
      while (used.has(id)) id = `${pre}-${slug(name)}${n++}`;
      used.add(id);
      return { id, name, aliases, misspellings: [], added: 'seed' };
    });
    const byName = new Map(answers.map(a => [a.name, a.id]));
    const ambiguous = (c.ambiguous || []).map(([term, names]) => ({ term, ids: names.map(n => byName.get(n)).filter(Boolean) }));
    return { id: c.id, order: i + 1, label: labelFor(c.id), question: c.question, note: c.note || '', ...(c.stripQty ? { stripQty: true } : {}), answers, ambiguous, incorrect: c.incorrect || [] };
}
export function seedKeys() {
  const categories = CATEGORIES.map(buildCategory);
  return { version: 1, migrations: ['cfa-no-breakfast', 'clue-replaces-disciples', 'cfa-food-only', 'surnames-series-fixes-1', 'mcu-heroes-1'], cutoff: CUTOFF, updatedAt: new Date().toISOString(), categories };
}

export function labelFor(id) {
  return { states_a: 'States ending in A', presidents: 'U.S. Presidents', nba: 'NBA Teams', pixar: 'Pixar Films', holidays: 'Holidays & Observances', chickfila: 'Chick-fil-A Menu', disciples: 'The Twelve Disciples', monopoly: 'Monopoly Properties', na_countries: 'North American Countries', mcu: 'Marvel Cinematic Universe', princesses: 'Disney Princesses', clue: 'Clue' }[id] || id;
}

/** Engine wants aliases + misspellings together. */
export function engineCat(c) {
  return { ...c, answers: c.answers.map(a => ({ id: a.id, name: a.name, aliases: [...(a.aliases || []), ...(a.misspellings || [])] })) };
}
export function engineKeys(keys) { return { ...keys, categories: keys.categories.map(engineCat) }; }
