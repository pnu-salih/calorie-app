import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import * as C from '../js/core.js';
const U = new C.UsdaIndex(JSON.parse(fs.readFileSync(new URL('../data/usda.json', import.meta.url), 'utf8')));
test('days cross months and leap years', () => { assert.equal(C.addDays('2026-12-31', 1), '2027-01-01'); assert.equal(C.addDays('2028-03-01', -1), '2028-02-29'); });
test('quick add', () => { assert.deepEqual(C.parseQuick('coffee 120'), { name: 'coffee', kcal: 120 }); assert.deepEqual(C.parseQuick('250'), { name: 'Quick add', kcal: 250 }); assert.deepEqual(C.parseQuick('김밥 480칼로리'), { name: '김밥', kcal: 480 }); assert.equal(C.parseQuick('rice'), null); assert.equal(C.parseQuick('milk 0'), null); });
test('korean search', () => assert.equal(C.searchFoods([{ name: '참치 김밥' }, { name: '라면' }], '김밥').length, 1));
test('usda matches sensible foods', () => {
  for (const [q, k, re] of [['Rice, white, cooked', 130, /^rice.*white.*cooked/i], ['Kimchi', 20, /kimchi/i], ['Egg, whole, fried', 190, /egg.*fried/i], ['Apple, raw', 55, /^apple.*raw/i], ['Pork, belly, cooked', 480, /pork|belly/i], ['Sesame oil', 884, /oil.*sesame|sesame oil/i]]) {
    const m = U.match(q, k); console.log(q, '->', m?.name, m?.per100.kcal); if (m) assert.match(m.name, re); }
  assert.ok(Math.abs(U.match('Rice, white, cooked', 130).per100.kcal - 130) < 8); assert.equal(U.match('Rice, white, cooked', 800), null); });
test('usda search finds everyday words', () => { for (const q of ['banana', 'chicken breast', 'kimchi', 'milk']) { const r = U.search(q, 3); console.log(q, '->', r.map(x => x.name).join(' | ')); assert.ok(r.length); } });
test('meal draft totals', () => {
  const d = C.buildDraft({ kind: 'meal', name: 'x', items: [{ name: 'Mystery', usda_name: 'zzqq', grams: 200, grams_low: 150, grams_high: 300, kcal_per_100g: 100 }, { name: 'bad', grams: -5 }] }, U);
  assert.equal(d.items.length, 1); assert.equal(d.items[0].source, 'ai'); const t = C.draftTotals(d.items); assert.deepEqual([t.n.kcal, t.low, t.high], [200, 150, 300]); });
test('hostile AI numbers are contained', () => { const d = C.buildDraft({ kind: 'meal', items: [{ name: 'a', grams: 1e99, kcal_per_100g: 1e99 }] }, null); assert.equal(d.items[0].grams, 5000); assert.equal(d.items[0].per100.kcal, 900); assert.equal(C.buildDraft({ kind: 'unknown' }, U), null); });
test('label', () => { const d = C.buildDraft({ kind: 'label', name: '새우깡', label: { basis_grams: 30, package_grams: 90, kcal: 150, protein: null, sodium: 200 } }, U); assert.deepEqual(d.n, { kcal: 150, sodium: 200 }); assert.equal(d.packageGrams, 90); });
test('open food facts', () => { assert.equal(C.fromOFF({ nutriments: {} }), null); const f = C.fromOFF({ product_name: 'Ramen', serving_quantity: 120, nutriments: { 'energy-kcal_100g': 400, sodium_100g: 1.5 } }); assert.equal(f.n.kcal, 480); assert.equal(f.n.sodium, 1800); });
test('sync: newest edit wins, tombstones travel, junk ignored', () => { const l = new Map([['a', { id: 'a', updatedAt: 5 }]]);
  assert.deepEqual(C.newer(l, [{ id: 'a', updatedAt: 4 }, { id: 'a', updatedAt: 6, deleted: true }, { id: 'b', updatedAt: 1 }, { id: 'c' }, null]).map(r => r.id + r.updatedAt), ['a6', 'b1']); });
test('restore never removes newer records', () => { const mk = f => ({ app: 'calorie-app', data: { foods: f, entries: [], settings: [] } });
  const p = C.restorePlan(mk([{ id: 'a', name: 'edited', updatedAt: 9 }, { id: 'new', updatedAt: 9 }, { id: 's', name: 's', updatedAt: 9 }]).data, mk([{ id: 'a', name: 'old', updatedAt: 1 }, { id: 's', updatedAt: 1, name: 's' }]));
  assert.deepEqual(p.foods.map(f => f.id), ['a']); assert.throws(() => C.validateSnapshot({ app: 'calorie-app', data: { foods: [] } })); assert.throws(() => C.validateSnapshot(null)); });
test('snapshot pruning keeps recent and monthly', () => { const ids = []; for (let i = 0; i < 90; i++) ids.push(C.addDays('2026-01-01', i)); const gone = C.prunable([...ids, 'before-restore-1']);
  assert.ok(!gone.includes('2026-01-01') && !gone.includes('2026-02-01') && !gone.includes(ids[89]) && !gone.includes('before-restore-1')); assert.equal(ids.length - gone.length, 17); });
test('iso week', () => { assert.equal(C.isoWeek(new Date(2027, 0, 1)), '2026-W53'); });
test('portions are things people count', () => {
  for (const [n, l, g] of [['Egg, whole, boiled or poached', '1 egg', 50], ['Egg, whole, cooked, hard-boiled', '1 large egg', 50], ['Banana, raw', '1 banana', 126], ['Bread, white', '1 slice', 28], ['Milk, whole', '1 cup', 244]])
    assert.deepEqual(U.byName(n).portions[0], { label: l, g });
  for (const r of U.rows) for (const [l, g] of r.portions) { assert.ok(g > 0, r.name); assert.doesNotMatch(l, /typical portion|guideline|^1 (oz|lb)\b/i); }
});
test('amount wording', () => { assert.equal(C.amountLabel(1, '1 egg'), '1 egg'); assert.equal(C.amountLabel(2, '1 egg'), '2 × egg'); });
test('counted AI items', () => { const d = C.buildDraft({ kind: 'meal', items: [{ name: '계란', grams: 100, kcal_per_100g: 155, count: 2, unit: '개' }, { name: 'rice', grams: 200, kcal_per_100g: 130, count: null, unit: null }] }, null);
  assert.equal(d.items[0].count, 2); assert.equal(d.items[1].unit, undefined); });
