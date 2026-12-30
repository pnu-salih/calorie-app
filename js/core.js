// Pure logic: no DOM, no storage. Covered by tests/core.test.mjs
export const NUTRIENTS = ['kcal','protein','fat','carbs','fiber','sugar','satfat','sodium','potassium','calcium',
  'iron','magnesium','zinc','vitA','vitC','vitD','vitB12'];
export const STORES = ['foods', 'entries', 'settings'];

export const uid = () => crypto.randomUUID();
const p2 = n => String(n).padStart(2, '0');
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export function addDays(key, n) { const [y, m, d] = key.split('-').map(Number); return dayKey(new Date(y, m - 1, d + n)); }
/** "1 egg" x 2 => "2 × egg" */
export const amountLabel = (qty, serving) => qty === 1 ? serving : `${Math.round(qty * 100) / 100} × ${String(serving || 'serving').replace(/^1 /, '')}`;
export const round1 = x => Math.round(x * 10) / 10;

export function scale(n, f) {
  const out = {};
  for (const k of NUTRIENTS) if (Number.isFinite(n?.[k])) out[k] = Math.round(n[k] * f * 100) / 100;
  return out;
}
export function sumNutrients(list) {
  const out = {};
  for (const n of list) for (const k of NUTRIENTS) if (Number.isFinite(n?.[k])) out[k] = Math.round(((out[k] || 0) + n[k]) * 100) / 100;
  return out;
}

export const norm = s => String(s ?? '').normalize('NFC').toLowerCase().trim();
const stem = t => t.length > 3 && t.endsWith('ies') ? t.slice(0, -3) + 'y'
  : t.length > 4 && /(oes|ches|shes|sses)$/.test(t) ? t.slice(0, -2)
  : t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t;
const STOP = new Set(['with','and','or','of','the','a','in','as','to','ns','nfs','from','for']);
export const tokens = s => norm(s).split(/[^\p{L}\p{N}%]+/u).filter(t => t && !STOP.has(t)).map(stem);

/** "coffee 120" => {name:'coffee', kcal:120}; "250" => {name:'Quick add', kcal:250} */
export function parseQuick(q) {
  const m = String(q).trim().match(/^(.*?)(?:^|\s)(\d{1,4})\s*(?:k?cal|칼로리)?$/i);
  if (!m || !+m[2]) return null;
  return { name: m[1].trim() || 'Quick add', kcal: +m[2] };
}

export function searchFoods(foods, q) {
  const words = norm(q).split(/\s+/).filter(Boolean);
  return foods.filter(f => { const n = norm(f.name); return words.every(w => n.includes(w)); })
    .sort((a, b) => norm(b.name).startsWith(norm(q)) - norm(a.name).startsWith(norm(q)));
}

/** Index over the bundled USDA table. */
export class UsdaIndex {
  constructor(data) {
    this.keys = data.keys;
    this.rows = data.foods.map(([name, vals, portions]) => {
      const t = tokens(name);
      return { name, vals, portions, t: new Set(t), head: t[0] };
    });
    this.df = new Map();
    for (const r of this.rows) for (const t of r.t) this.df.set(t, (this.df.get(t) || 0) + 1);
  }
  idf(t) { return Math.log(1 + this.rows.length / (1 + (this.df.get(t) || 0))); }
  toFood(r) {
    const n = {}; this.keys.forEach((k, i) => { if (r.vals[i] != null) n[k] = r.vals[i]; });
    return { name: r.name, per100: n, portions: (r.portions || []).map(([label, g]) => ({ label, g })) };
  }
  byName(name) { const r = this.rows.find(r => r.name === name); return r && this.toFood(r); }
  search(q, limit = 12, partialLast = true) {
    const qt = [...new Set(tokens(q))]; if (!qt.length) return [];
    const last = qt[qt.length - 1], scored = [];
    const qw = qt.reduce((s, t) => s + this.idf(t), 0);
    for (const r of this.rows) {
      let hit = 0, extra = 0;
      for (const t of qt) if (r.t.has(t)) hit += this.idf(t);
        else if (partialLast && t === last && [...r.t].some(x => x.startsWith(t))) hit += this.idf(t) * .7;
      if (!hit) continue;
      for (const t of r.t) if (!qt.includes(t)) extra += 1;
      const s = hit / qw * (qt.includes(r.head) ? 1 : .8) - Math.min(.25, extra * .025);
      scored.push([s, r]);
    }
    return scored.sort((a, b) => b[0] - a[0] || a[1].name.length - b[1].name.length).slice(0, limit)
      .filter(x => x[0] > .45).map(([score, r]) => ({ score, ...this.toFood(r) }));
  }
  /** Best table entry for an AI item, only if the words match AND its energy density agrees with the AI's own figure. */
  match(query, aiKcal100) {
    let best = null, top = -1;
    for (const c of this.search(query, 40, false)) {
      if (c.score < .6) break;
      const diff = Math.abs(c.per100.kcal - aiKcal100);
      if (diff > Math.max(20, aiKcal100 * .3)) continue;
      const rank = c.score - .6 * diff / Math.max(60, aiKcal100);   // similar names: prefer the closer energy density
      if (rank > top) { top = rank; best = c; }
    }
    return best;
  }
}

const fin = (x, max = 1e5) => { const n = Number(x); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : 0; };

/** Turn the model's reply into a draft whose numbers come from USDA wherever a trustworthy match exists. */
export function buildDraft(ai, usda) {
  if (ai?.kind === 'label' && ai.label) {
    const l = ai.label, n = {};
    for (const k of ['kcal','protein','fat','carbs','sugar','satfat','sodium']) if (l[k] != null && Number.isFinite(+l[k])) n[k] = fin(l[k]);
    if (n.kcal === undefined) return null;
    const basis = fin(l.basis_grams), total = fin(l.package_grams);
    return { kind: 'label', name: ai.name || 'Packaged food', n, basisGrams: basis || null, packageGrams: total || null };
  }
  const items = (ai?.items || []).slice(0, 25).map(i => {
    const g = fin(i.grams, 5000), kcal = fin(i.kcal_per_100g, 900);
    const hit = usda && i.usda_name ? usda.match(i.usda_name, kcal) : null;
    const per100 = hit ? hit.per100 : { kcal, protein: fin(i.protein_per_100g, 100), fat: fin(i.fat_per_100g, 100), carbs: fin(i.carbs_per_100g, 100) };
    return { name: String(i.name || 'Item'), grams: g, low: Math.min(fin(i.grams_low, 5000) || g, g), high: Math.max(fin(i.grams_high, 5000) || g, g),
      per100, ...(fin(i.count, 100) > 0 && i.unit && { count: fin(i.count, 100), unit: String(i.unit).slice(0, 20) }), source: hit ? 'usda' : 'ai', ref: hit?.name || null };
  }).filter(i => i.grams > 0);
  return items.length ? { kind: 'meal', name: ai.name || items[0].name, items } : null;
}
export function draftTotals(items) {
  const at = k => items.reduce((s, i) => s + i.per100.kcal * i[k] / 100, 0);
  return { n: sumNutrients(items.map(i => scale(i.per100, i.grams / 100))), grams: Math.round(items.reduce((s, i) => s + i.grams, 0)),
    low: Math.round(at('low')), high: Math.round(at('high')) };
}

/** Open Food Facts product -> food fields (null when it has no usable energy value). */
export function fromOFF(p) {
  const m = p?.nutriments || {};
  let kcal = m['energy-kcal_100g'];
  if (kcal == null && m['energy_100g'] != null) kcal = m['energy_100g'] / 4.184;
  if (kcal == null || !Number.isFinite(+kcal)) return null;
  const n = { kcal: +kcal };
  const map = { protein: ['proteins', 1], fat: ['fat', 1], carbs: ['carbohydrates', 1], fiber: ['fiber', 1], sugar: ['sugars', 1],
    satfat: ['saturated-fat', 1], sodium: ['sodium', 1000], calcium: ['calcium', 1000], iron: ['iron', 1000], potassium: ['potassium', 1000] };
  for (const [k, [o, f]] of Object.entries(map)) if (Number.isFinite(+m[o + '_100g']) && m[o + '_100g'] !== '') n[k] = +m[o + '_100g'] * f;
  const grams = +p.serving_quantity > 0 ? +p.serving_quantity : 100;
  return { name: p.product_name_ko || p.product_name || p.product_name_en || '', serving: grams === 100 && !(+p.serving_quantity > 0) ? '100 g' : '1 serving', grams, n: scale(n, grams / 100) };
}

/** Last write wins, by updatedAt. Returns remote records that should replace local ones. */
export function newer(localById, remote) {
  return remote.filter(r => validRecord(r) && (!localById.get(r.id) || r.updatedAt > localById.get(r.id).updatedAt));
}
export const validRecord = r => !!r && typeof r === 'object' && typeof r.id === 'string' && r.id.length > 0 && Number.isFinite(r.updatedAt);

export function validateSnapshot(s) {
  if (s?.app !== 'calorie-app' || !s.data) throw new Error('This is not a backup from this app.');
  for (const st of STORES) if (!Array.isArray(s.data[st]) || !s.data[st].every(validRecord)) throw new Error('This backup file is damaged.');
  return s;
}
const stable = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x);
/** Records to write for a restore. Never removes anything: records made after the backup are left alone. */
export function restorePlan(current, snap) {
  const plan = {};
  for (const st of STORES) {
    const cur = new Map(current[st].map(r => [r.id, r]));
    plan[st] = snap.data[st].filter(r => { const c = cur.get(r.id); return !c || stable({ ...c, updatedAt: 0 }) !== stable({ ...r, updatedAt: 0 }); });
  }
  return plan;
}
export function isoWeek(d = new Date()) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  return `${t.getUTCFullYear()}-W${p2(Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7))}`;
}
/** Daily snapshots: keep the newest 14, plus the first of every month forever. */
export function prunable(ids) {
  const s = [...ids].filter(i => /^\d{4}-\d\d-\d\d$/.test(i)).sort(), keep = new Set(s.slice(-14)), months = new Set();
  for (const i of s) if (!months.has(i.slice(0, 7))) { months.add(i.slice(0, 7)); keep.add(i); }
  return s.filter(i => !keep.has(i));
}
