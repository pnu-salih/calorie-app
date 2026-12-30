import * as C from './core.js';
import * as db from './db.js';
import * as ai from './ai.js';
import * as sync from './sync.js';

const $ = s => document.querySelector(s);
const S = { tab: 'today', date: C.dayKey(), foods: [], entries: [], goal: null, q: '', sync: '', user: null };
/** Build DOM safely: strings always become text, never HTML. */
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'value') e.value = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter(k => k != null && k !== false).map(k => k instanceof Node ? k : String(k)));
  return e;
}
const btn = (cls, text, fn, props) => h('button', { type: 'button', class: cls, onclick: guard(fn), ...props }, text);
const field = (label, input) => h('label', { class: 'f' }, label, input);
const numIn = (v, props) => h('input', { type: 'text', inputmode: 'decimal', value: v ?? '', autocomplete: 'off', ...props });
const val = i => { const s = i.value.trim().replace(',', '.'); const n = Number(s); return s !== '' && Number.isFinite(n) && n >= 0 ? n : null; };
const kc = n => Math.round(n || 0).toLocaleString();
function guard(fn) { return async ev => { try { await fn(ev); } catch (e) { console.error(e); toast(e.message || 'Something went wrong'); } }; }

let tt;
function toast(msg, action, fn) {
  const t = $('#toast');
  // A modal dialog covers the page, so the message has to live inside the open one.
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(t);
  t.replaceChildren(h('span', {}, msg), ...(action ? [btn('', action, async () => { t.classList.remove('on'); await fn(); })] : []));
  t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), action ? 6000 : 3500);
}
function sheet(title, body, { tall, onclose } = {}) {
  const d = h('dialog', { class: tall ? 'tall' : '', 'aria-label': title });
  d.append(h('div', { class: 'sheet' }, h('div', { class: 'bar' }, h('h1', {}, title), btn('icon', '✕', () => d.close(), { 'aria-label': 'Close' })), body));
  d.addEventListener('close', () => { if (d.contains($('#toast'))) document.body.append($('#toast')); d.remove(); onclose?.(); });
  let downOn; d.addEventListener('pointerdown', e => { downOn = e.target; });
  d.addEventListener('click', e => { if (e.target === d && downOn === d) d.close(); });
  document.body.append(d); d.showModal(); return d;
}
const closeAll = () => document.querySelectorAll('dialog').forEach(d => d.close());

// ---------- data ----------
async function load() {
  const [f, e, s] = await Promise.all(C.STORES.map(db.all));
  S.foods = f; S.entries = e; S.goal = s.find(x => x.id === 'main' && !x.deleted)?.goal ?? null;
}
async function refresh() { await load(); render(); }
const live = l => l.filter(x => !x.deleted);
const dayEntries = d => live(S.entries).filter(e => e.date === d).sort((a, b) => a.at - b.at);
/** Foods ordered by how often and how recently they were logged. */
function ranked() {
  const sc = new Map(), now = Date.now();
  for (const e of live(S.entries)) if (e.foodId) sc.set(e.foodId, (sc.get(e.foodId) || 0) + Math.exp(-(now - e.at) / 864e5 / 21));
  return live(S.foods).map(f => [sc.get(f.id) || 0, f]).sort((a, b) => b[0] - a[0] || b[1].createdAt - a[1].createdAt);
}
async function logFood(f, qty = 1, extra = {}) {
  const [e] = await db.save('entries', { id: C.uid(), foodId: f.id ?? null, date: S.date, at: Date.now(), name: f.name, serving: f.serving, grams: f.grams ?? null, qty,
    n: C.scale(f.n, qty), source: f.source || 'manual', ...extra, deleted: false });
  await refresh();
  toast(`${f.name} · ${kc(e.n.kcal)} kcal logged`, 'Undo', () => remove('entries', e, true));
}
async function remove(store, rec, quiet) {
  await db.save(store, { ...rec, deleted: true }); await refresh();
  if (!quiet) toast(`${rec.name} removed`, 'Undo', async () => { await db.save(store, { ...rec, deleted: false }); await refresh(); });
}
const newFood = f => ({ id: C.uid(), createdAt: Date.now(), deleted: false, serving: '1 serving', grams: null, source: 'manual', barcode: null, ...f });
async function saveFood(f) { const [r] = await db.save('foods', newFood(f)); return r; }

let usdaP;
const usda = () => usdaP ??= fetch('data/usda.json').then(r => { if (!r.ok) throw new Error('Food table unavailable'); return r.json(); }).then(d => new C.UsdaIndex(d)).catch(e => { usdaP = null; throw e; });

// ---------- screens ----------
function dayName(k) {
  const t = C.dayKey(); if (k === t) return 'Today'; if (k === C.addDays(t, -1)) return 'Yesterday';
  const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' });
}
function render() {
  document.querySelectorAll('[data-tab]').forEach(b => b.toggleAttribute('aria-current', b.dataset.tab === S.tab));
  S.tab === 'today' ? renderToday() : renderFoods();
}
function renderToday() {
  const list = dayEntries(S.date), eaten = C.sumNutrients(list.map(e => e.n)), used = Math.round(eaten.kcal || 0), today = S.date === C.dayKey();
  const go = n => () => { S.date = C.addDays(S.date, n); render(); };
  const head = h('div', { class: 'bar' }, btn('icon', '‹', go(-1), { 'aria-label': 'Previous day' }),
    btn('day', dayName(S.date), () => { S.date = C.dayKey(); render(); }), h('div', { class: 'bar' }, !today && btn('icon', '›', go(1), { 'aria-label': 'Next day' }), btn('icon', '⚙', settings, { 'aria-label': 'Settings' })));
  let hero;
  if (!S.goal) hero = h('div', { class: 'hero' }, h('b', {}, kc(used)), h('span', {}, 'kcal eaten'), btn('go', 'Set your daily calories', settings));
  else {
    const left = S.goal - used, over = left < 0;
    hero = h('div', { class: 'hero' + (over ? ' over' : '') }, h('b', {}, kc(Math.abs(left))), h('span', {}, over ? 'kcal over' : 'kcal left'),
      h('div', { class: 'track' }, h('i', { style: `width:${Math.min(100, used / S.goal * 100)}%` })), h('div', { class: 'ends' }, h('span', {}, `${kc(used)} eaten`), h('span', {}, `of ${kc(S.goal)}`)));
  }
  const fav = ranked().slice(0, 6).map(x => x[1]);
  $('#view').replaceChildren(head, hero,
    ...(fav.length ? [h('h2', {}, 'Tap to log'), h('div', { class: 'chips' }, fav.map(f => btn('chip', [f.name, h('small', {}, kc(f.n.kcal))], () => logFood(f))))] : []),
    h('h2', {}, today ? 'Eaten today' : 'Eaten'),
    list.length ? h('div', { class: 'list' }, list.map(e => h('div', { class: 'row' }, btn('main', [h('div', { class: 't' }, h('div', {}, e.name), h('small', {}, amount(e))), h('span', { class: 'kc' }, kc(e.n.kcal))], () => editEntry(e)))))
      : h('div', { class: 'list empty' }, 'Nothing logged yet. Tap + to add food.'));
}
const amount = e => [C.amountLabel(e.qty, e.serving), e.grams && `${Math.round(e.grams * e.qty)} g`].filter(Boolean).join(' · ');
const foodRow = (f, tap, plus) => h('div', { class: 'row' },
  btn('main', [h('div', { class: 't' }, h('div', {}, f.name), h('small', {}, [f.serving, f.grams && !String(f.serving).startsWith(f.grams) && `${Math.round(f.grams)} g`].filter(Boolean).join(' · '))), h('span', { class: 'kc' }, kc(f.n.kcal))], tap),
  plus && btn('plus', '+', plus, { 'aria-label': `Log ${f.name}` }));
function renderFoods() {
  const box = h('div');
  const draw = () => {
    const l = C.searchFoods(ranked().map(x => x[1]), S.q);
    box.replaceChildren(l.length ? h('div', { class: 'list' }, l.map(f => foodRow(f, () => editFood(f), () => logFood(f))))
      : h('div', { class: 'list empty' }, S.q ? 'No food with that name.' : 'Foods you add are saved here, so you only look them up once.'));
  };
  const trash = S.foods.filter(f => f.deleted).length;
  $('#view').replaceChildren(h('div', { class: 'bar' }, h('h1', {}, 'My foods'), btn('chip', 'New food', () => editFood())),
    h('input', { type: 'search', placeholder: 'Search my foods', 'aria-label': 'Search my foods', value: S.q, oninput: e => { S.q = e.target.value; draw(); } }), h('p', { class: 'note' }, 'Tap a food to edit it. Tap + to log it.'), box,
    trash ? btn('alt', `Deleted foods (${trash})`, deletedFoods) : '');
  draw();
}
function deletedFoods() {
  const d = sheet('Deleted foods', h('div', { class: 'list' }, S.foods.filter(f => f.deleted).map(f => foodRow(f, async () => {
    await db.save('foods', { ...f, deleted: false }); d.close(); await refresh(); toast(`${f.name} restored`);
  }))));
  d.querySelector('.list').before(h('p', { class: 'note' }, 'Tap a food to bring it back.'));
}

// ---------- edit ----------
const MAIN = [['protein', 'Protein g'], ['carbs', 'Carbs g'], ['fat', 'Fat g']];
function editFood(f, preset = {}, after) {
  const isNew = !f, src = f || { name: '', serving: '1 serving', grams: null, n: {}, ...preset };
  const name = h('input', { value: src.name, placeholder: 'e.g. Kimbap', autocomplete: 'off' }), kcal = numIn(src.n.kcal), serving = h('input', { value: src.serving || '', autocomplete: 'off' }), grams = numIn(src.grams, { placeholder: 'optional' });
  const mac = MAIN.map(([k, l]) => [k, l, numIn(src.n[k])]);
  const d = sheet(isNew ? 'New food' : 'Edit food', h('div', {}, field('Name', name), h('div', { class: 'cols cols3' }, field('Calories', kcal), field('Serving', serving), field('Weight g', grams)),
    h('div', { class: 'cols cols3' }, mac.map(([, l, i]) => field(l, i))),
    !isNew && h('p', { class: 'note' }, 'Changes apply from now on. Days you already logged stay the same.'),
    btn('go', isNew ? 'Save and log' : 'Save', () => submit(isNew)), isNew && btn('alt', 'Save only', () => submit(false)),
    !isNew && btn('alt danger', 'Delete', async () => { d.close(); await remove('foods', f); })));
  async function submit(log) {
    const k = val(kcal); if (!name.value.trim()) return toast('Give it a name'); if (k == null) return toast('Enter the calories');
    const n = { ...src.n, kcal: k };
    for (const [key, , i] of mac) { const v = val(i); if (v == null) delete n[key]; else n[key] = v; }
    const rec = { ...src, name: name.value.trim(), serving: serving.value.trim() || '1 serving', grams: val(grams) || null, n };
    const [saved] = await db.save('foods', isNew ? newFood(rec) : rec);
    closeAll(); log ? await logFood(saved) : await refresh(); if (!log) toast('Saved'); after?.(saved);
  }
  if (isNew && !src.name) name.focus();
}
/** Choose how much of a food. Works for saved foods, table foods and scanned products. */
function portion(f, { onLog, title = f.name, note, editing } = {}) {
  let qty = editing?.qty ?? 1; const units = f.grams && f.portions?.length ? f.portions : [], base = f;
  const unitRow = h('div', { class: 'chips units' });
  const setUnit = u => { f = { ...base, serving: u.label, grams: u.g, n: C.scale(base.n, u.g / base.grams) }; };
  const drawUnits = () => unitRow.replaceChildren(...units.map(u => btn('chip' + (u.label === f.serving ? ' on' : ''), [u.label.replace(/^1 /, ''), h('small', {}, `${Math.round(u.g)} g`)], () => { setUnit(u); drawUnits(); show(); })));
  const out = h('b'), sub = h('div'), g = numIn(f.grams ? Math.round(f.grams * qty * 10) / 10 : ''), q = numIn(qty), chips = h('div', { class: 'chips' });
  const show = from => {
    out.textContent = kc(f.n.kcal * qty); sub.textContent = `kcal · ${C.amountLabel(qty, f.serving || '1 serving')}`;
    if (from !== 'q') q.value = Math.round(qty * 100) / 100; if (from !== 'g' && f.grams) g.value = C.round1(f.grams * qty);
    chips.replaceChildren(...[.5, 1, 1.5, 2, 3].map(x => btn('chip' + (Math.abs(qty - x) < .001 ? ' on' : ''), x === .5 ? '½' : x === 1.5 ? '1½' : x, () => { qty = x; show(); })));
  };
  q.addEventListener('input', () => { qty = val(q) ?? 0; show('q'); }); g.addEventListener('input', () => { qty = (val(g) ?? 0) / f.grams; show('g'); });
  const d = sheet(title, h('div', {}, h('div', { class: 'big' }, out, sub), note && h('p', { class: 'note' }, note), units.length > 1 && h('h2', {}, 'Counted by'), units.length > 1 && unitRow, h('h2', {}, 'How many'), chips,
    h('div', { class: 'cols' }, field('Other amount', q), f.grams && field('or weight in g', g)),
    btn('go', editing ? 'Save' : 'Log it', async () => { if (!(qty > 0)) return toast('Enter an amount'); await onLog(qty, f); }),
    editing && btn('alt danger', 'Remove from this day', async () => { d.close(); await remove('entries', editing); })));
  drawUnits(); show(); return d;
}
function editEntry(e) {
  if (e.qty > 0 && e.n.kcal > 0) {
    const base = { name: e.name, serving: e.serving, grams: e.grams, n: C.scale(e.n, 1 / e.qty) };
    const note = e.low != null && e.high > e.low ? `Estimated between ${kc(e.low)} and ${kc(e.high)} kcal when logged.` : null;
    portion(base, { editing: e, note, onLog: async qty => { const k = qty / e.qty; await db.save('entries', { ...e, qty, n: C.scale(e.n, k), ...(e.low != null && { low: Math.round(e.low * k), high: Math.round(e.high * k) }) }); closeAll(); await refresh(); toast('Saved'); } });
  } else { const d = sheet(e.name, btn('alt danger', 'Remove from this day', async () => { d.close(); await remove('entries', e); })); }
}
async function pickOwn(f) {
  let p = f;
  if (f.source === 'usda' && f.grams && !f.portions) {   // saved before foods remembered their units
    const u = (await usda().catch(() => null))?.byName(f.name);
    if (u?.portions.length) { const one = f.serving === 'typical portion' ? u.portions[0] : { label: f.serving, g: f.grams };
      p = { ...f, serving: one.label, grams: one.g, n: C.scale(f.n, one.g / f.grams), portions: [one, ...u.portions.filter(x => x.label !== one.label)] }; }
  }
  return portion(p, { onLog: async (q, x) => { closeAll(); await logFood(x, q); } });
}
/** Food that isn't in My foods yet: save it on first use. */
const pickNew = (f, note) => portion(f, { note, onLog: async (q, x) => { const s = await saveFood(x); closeAll(); await logFood(s, q); } });

// ---------- add ----------
function addSheet(barcode) {
  const q = h('input', { type: 'search', placeholder: 'Food, or “coffee 120”', 'aria-label': 'Food', autocomplete: 'off', enterkeyhint: 'search' });
  const res = h('div'), cam = h('input', { type: 'file', accept: 'image/*' });
  cam.addEventListener('change', guard(async () => { const f = cam.files[0]; cam.value = ''; if (f) await runEstimate({ text: q.value, photo: await ai.shrinkPhoto(f), barcode }); }));
  let seq = 0;
  const draw = async () => {
    const t = q.value.trim(), my = ++seq, own = C.searchFoods(ranked().map(x => x[1]), t).slice(0, t ? 8 : 12), quick = C.parseQuick(t), out = [];
    if (quick) out.push(btn('go', `Log ${quick.name} · ${quick.kcal} kcal`, async () => {
      const base = { name: quick.name, n: { kcal: quick.kcal }, serving: '1 serving' };
      const same = live(S.foods).find(f => C.norm(f.name) === C.norm(quick.name) && f.n.kcal === quick.kcal);
      const f = quick.name === 'Quick add' ? base : same || await saveFood({ ...base, barcode }); closeAll(); await logFood(f);
    }));
    if (t && !(quick && quick.name === 'Quick add')) out.push(btn(quick ? 'alt' : 'go', `Estimate “${t}” with AI`, () => runEstimate({ text: t, barcode })));
    if (own.length) out.push(h('h2', {}, 'My foods'), h('div', { class: 'list' }, own.map(f => foodRow(f, () => pickOwn(f), async () => { closeAll(); await logFood(f); }))));
    if (t) out.push(btn('alt', 'Type the calories myself', () => editFood(null, { name: quick?.name || t, barcode })));
    res.replaceChildren(...out); if (t.length < 2) return;
    const idx = await usda().catch(() => null); if (!idx || my !== seq) return;
    const hits = idx.search(t, 12); if (!hits.length) return;
    res.append(h('h2', {}, 'USDA food table'), h('div', { class: 'list' }, hits.map(x => {
      const { label: serving, g: grams } = x.portions[0] || { label: '100 g', g: 100 }, f = { name: x.name, serving, grams, ...(x.portions.length && { portions: x.portions }), n: C.scale(x.per100, grams / 100), source: 'usda', barcode };
      return foodRow(f, () => pickNew(f, `${kc(x.per100.kcal)} kcal per 100 g, from USDA.`));
    })));
  };
  let deb; q.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(draw, 120); });
  sheet('Add food', h('div', {}, barcode && h('p', { class: 'note' }, 'That barcode isn’t known yet. Take a photo of the nutrition label (영양정보) or type the calories. Next time, the scan will find it.'),
    q, h('div', { class: 'tools' }, btn('alt', barcode ? 'Photo of label' : 'Photo', () => cam.click()), btn('alt', 'Barcode', scan)), cam, res), { tall: true });
  draw(); if (!barcode && matchMedia('(pointer:coarse)').matches) q.focus(); usda().catch(() => {});
}
async function runEstimate({ text, photo, barcode }) {
  const key = await db.getDevice('geminiKey');
  if (!key) { toast('Add your Gemini key first'); return settings(); }
  const stop = new AbortController(), t0 = Date.now(), wait = h('p', { class: 'note', role: 'status' }, 'Asking Gemini…'), secs = h('div', {}, '0 s');
  const tick = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); secs.textContent = `${s} s`; if (s === 8) wait.textContent = 'Slow today, so a second Gemini model is trying too…'; }, 1000);
  const manual = () => btn('alt', 'Type the calories myself', () => { stop.abort(); d.close(); editFood(null, { name: text || '', barcode }); });
  const ctl = { closed: false }, body = h('div', {}, photo && h('img', { class: 'shot', src: photo, alt: 'Your photo' }), h('div', { class: 'big wait' }, wait, secs), manual());
  const d = sheet('Estimate', body, { onclose: () => { ctl.closed = true; clearInterval(tick); stop.abort(); } });
  let draft;
  try {
    const [res, idx] = await Promise.all([ai.estimate({ key, text, photo, signal: stop.signal }), Promise.race([usda().catch(() => null), new Promise(r => setTimeout(r, 12000, null))])]);
    draft = C.buildDraft(res, idx); if (!draft) throw new Error('Couldn’t recognise food there. Try a clearer photo or add a few words.');
  } catch (e) {
    if (!ctl.closed) body.replaceChildren(h('p', { class: 'err' }, e.message), btn('go', 'Try again', () => { d.close(); return runEstimate({ text, photo, barcode }); }), manual());
    return;
  } finally { clearInterval(tick); }
  if (ctl.closed) return;
  if (draft.kind === 'label') { d.close(); return labelSheet(draft, barcode); }
  mealSheet(body, draft, { photo, barcode, text, close: () => d.close() });
}
function labelSheet(l, barcode) {
  const whole = l.packageGrams && l.basisGrams && l.packageGrams !== l.basisGrams;
  const f = { name: l.name, serving: l.basisGrams ? `${l.basisGrams} g` : '1 serving', grams: l.basisGrams, n: l.n };
  if (whole) { f.n = C.scale(l.n, l.packageGrams / l.basisGrams); f.grams = l.packageGrams; f.serving = '1 package'; }
  else if (l.packageGrams) f.serving = '1 package';
  editFood(null, { ...f, source: 'label', barcode });
  document.querySelector('dialog[open]:last-of-type .cols3')?.before(h('p', { class: 'note' }, `Read from the label: ${kc(l.n.kcal)} kcal per ${l.basisGrams ? l.basisGrams + ' g' : 'serving'}${whole ? `, ${l.packageGrams} g in the package` : ''}. Check it against the pack.`));
}
function mealSheet(body, draft, { photo, barcode, text, close }) {
  const items = draft.items.map(i => ({ ...i, mid: i.grams, was: { count: i.count, mid: i.grams, low: i.low, high: i.high } })); let size = 'mid';
  const name = h('input', { value: draft.name, 'aria-label': 'Name' }), big = h('b'), range = h('div'), list = h('div', { class: 'list' }), sizes = h('div', { class: 'chips' }), more = h('input', { placeholder: 'e.g. no egg, bigger bowl', autocomplete: 'off' });
  const total = () => {
    const t = C.draftTotals(items); big.textContent = kc(t.n.kcal); range.textContent = `kcal · likely ${kc(t.low)}–${kc(t.high)} · ${t.grams} g`;
    sizes.replaceChildren(...[['low', 'Small'], ['mid', 'As seen'], ['high', 'Large']].map(([k, l]) => btn('chip' + (size === k ? ' on' : ''), l, () => { size = k; items.forEach(i => { i.grams = i[k]; }); rows(); total(); })));
    return t;
  };
  const rows = () => list.replaceChildren(...items.map((i, x) => {
    const g = numIn(i.unit ? i.count : Math.round(i.grams), { 'aria-label': `${i.name} ${i.unit ? 'count' : 'grams'}` }), sub = h('small', { class: 'note' }), upd = () => { sub.textContent = `${kc(i.per100.kcal * i.grams / 100)} kcal ${i.unit ? `· ${Math.round(i.grams)} g ` : ''}`; };
    g.addEventListener('input', () => {
      if (i.unit) { const k = (i.count = val(g) ?? 0) / i.was.count; for (const s of ['low', 'mid', 'high']) i[s] = i.was[s] * k; i.grams = i[size || 'mid']; upd(); total(); return; }
      i.grams = val(g) ?? 0; i.low = i.high = i.grams; size = ''; upd(); total(); }); upd();
    return h('div', { class: 'item' }, h('div', { class: 't' }, h('div', {}, i.name), sub, h('span', { class: 'tag' + (i.source === 'ai' ? ' ai' : ''), title: i.ref }, i.source === 'ai' ? 'AI guess' : 'USDA')), g, i.unit ? btn('unit', i.unit, () => { i.unit = null; rows(); }, { 'aria-label': `${i.unit}, switch ${i.name} to grams` }) : 'g',
      btn('icon', '✕', () => { if (items.length > 1) { items.splice(x, 1); rows(); total(); } }, { 'aria-label': `Remove ${i.name}` }));
  }));
  const done = log => async () => {
    const t = total(); if (!(t.grams > 0)) return toast('Enter an amount');
    const one = items.length === 1 && items[0].unit && items[0].count > 0 ? items[0] : null, qty = one ? one.count : 1, typed = name.value.trim();   // "2 eggs" is saved as 1 egg, logged twice
    const f = await saveFood({ name: one && typed === draft.name ? one.name : typed || draft.name, serving: one ? `1 ${one.unit}` : '1 portion', grams: C.round1(t.grams / qty), n: C.scale(t.n, 1 / qty), source: 'estimate', barcode }); closeAll();
    log ? await logFood(f, qty, { low: t.low, high: t.high }) : (await refresh(), toast('Saved to My foods'));
  };
  body.replaceChildren(...[photo && h('img', { class: 'shot', src: photo, alt: 'Your photo' }), h('div', { class: 'big' }, big, range), sizes, field('Name', name), list,
    h('p', { class: 'note' }, 'Change any amount that’s off. Tap a unit to use grams instead.'), btn('go', 'Log it', done(true)), btn('alt', 'Save only', done(false)),
    h('details', {}, h('summary', {}, 'Something wrong? Tell the AI'), more, btn('alt', 'Estimate again', () => { if (!more.value.trim()) return toast('Say what to change'); close(); return runEstimate({ text: [text, more.value.trim()].filter(Boolean).join('. Correction: '), photo, barcode }); }))].filter(Boolean));
  rows(); total();
}

// ---------- barcode ----------
const loadZXing = () => window.ZXing ? Promise.resolve(window.ZXing) : new Promise((ok, no) => document.head.append(h('script', { src: 'vendor/zxing.min.js', onload: () => ok(window.ZXing), onerror: () => no(new Error('Scanner could not load')) })));
async function makeReader() {
  if ('BarcodeDetector' in window) {
    const want = ['ean_13', 'ean_8', 'upc_a'], have = await BarcodeDetector.getSupportedFormats().catch(() => []);
    if (want.every(f => have.includes(f))) { const b = new BarcodeDetector({ formats: want }); return async c => (await b.detect(c))[0]?.rawValue; }
  }
  const Z = await loadZXing(), r = new Z.MultiFormatReader();
  r.setHints(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A]], [Z.DecodeHintType.TRY_HARDER, true]]));
  return async c => { try { return r.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(c)))).getText(); } catch { return null; } };
}
export async function readCanvas(c) { return (await makeReader())(c); }
async function scan() {
  const video = h('video', { playsinline: true, muted: true, autoplay: true }), typed = numIn('', { placeholder: '880…', inputmode: 'numeric' }), msg = h('p', { class: 'note', role: 'status' }, 'Point the camera at the barcode.');
  let on = true, stream; const stop = () => { on = false; stream?.getTracks().forEach(t => t.stop()); };
  const d = sheet('Barcode', h('div', {}, video, msg, field('or type the number', typed), btn('alt', 'Look up', () => found(typed.value))), { onclose: stop });
  async function found(code) { code = String(code).replace(/\D/g, ''); if (code.length < 8) return toast('That number is too short'); stop(); msg.textContent = `Looking up ${code}…`; await lookup(code); if (d.open) d.close(); }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } });
    if (!on) return stop(); video.muted = true; video.srcObject = stream; await video.play();
    const read = await makeReader(), c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    while (on) {
      if (video.videoWidth) { c.width = video.videoWidth; c.height = video.videoHeight; x.drawImage(video, 0, 0); const code = await read(c); if (code && on) { navigator.vibrate?.(40); return await found(code); } }
      await new Promise(r => setTimeout(r, 180));
    }
  } catch (e) { if (on) { console.warn(e); video.hidden = true; msg.textContent = 'No camera available. Type the number instead.'; } }
}
async function lookup(code) {
  const own = live(S.foods).find(f => f.barcode === code); if (own) return pickOwn(own);
  let p = null;
  try {
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_ko,product_name_en,serving_quantity,nutriments`, { signal: AbortSignal.timeout(12000) });
    if (r.ok) p = (await r.json()).product; else if (r.status !== 404) throw 0;
  } catch { toast('Product lookup didn’t respond. Use a label photo instead.'); }
  const f = p && C.fromOFF(p);
  if (f?.name) return pickNew({ ...f, source: 'off', barcode: code }, 'From Open Food Facts, a public database. Check the pack if it looks off.');
  document.querySelectorAll('dialog').forEach(x => x.close()); addSheet(code);
}

// ---------- settings ----------
async function settings() {
  const key = await db.getDevice('geminiKey'), goal = numIn(S.goal, { placeholder: 'e.g. 2000' }), k = h('input', { type: 'password', autocomplete: 'off', placeholder: key ? 'Saved on this phone' : 'Paste your key' }), file = h('input', { type: 'file', accept: '.json,application/json' });
  file.addEventListener('change', guard(async () => { const f = file.files[0]; file.value = ''; if (!f) return; let s; try { s = JSON.parse(await f.text()); } catch { throw new Error('That file is not a backup.'); } confirmRestore(C.validateSnapshot(s)); }));
  const st = h('p', { class: 'note', id: 'sync' }, S.sync || 'Connecting…');
  const d = sheet('Settings', h('div', {}, field('Daily calories', goal),
    btn('go', 'Save', async () => { const g = val(goal); if (!g || g < 500 || g > 10000) return toast('Enter a number between 500 and 10,000'); await db.save('settings', { id: 'main', goal: Math.round(g) }); d.close(); await refresh(); }),
    h('h2', {}, 'Calorie helper'), field('Gemini key', k), h('p', { class: 'note' }, 'Stays on this phone; never in backups or sync. On Gemini’s free tier, Google may use your text and photos to improve its products.'),
    btn('alt', 'Save and test key', async () => { const v = k.value.trim() || key; if (!v) return toast('Paste your key first'); toast('Asking Gemini for a test estimate…'); const s = await ai.testKey(v); await db.setDevice('geminiKey', v); k.value = ''; k.placeholder = 'Saved on this phone'; toast(`Key works. Gemini answered in ${s} s`); }),
    key && btn('alt danger', 'Remove key', async () => { await db.setDevice('geminiKey', null); d.close(); toast('Key removed'); }),
    h('h2', {}, 'Sync'), !sync.enabled ? h('p', { class: 'note' }, 'Not set up yet. Your data is on this phone only, so export a copy now and then.')
      : [st, S.user ? [btn('alt', 'Sync now', () => sync.sync()), btn('alt', 'Sign out', async () => { await sync.signOut(); d.close(); })] : btn('alt', 'Sign in with Google', async () => { await sync.signIn(); d.close(); })],
    h('h2', {}, 'Backups'), btn('alt', 'Export everything to a file', exportFile), btn('alt', 'Restore from a file', () => file.click()), btn('alt', 'Saved backups', backups), file,
    h('p', { class: 'note' }, 'Food data: USDA FoodData Central, and Open Food Facts (ODbL).')), { tall: true });
}
async function exportFile() {
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(await db.snapshot())], { type: 'application/json' })), download: `calories-${C.dayKey()}.json` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
async function backups() {
  const local = await db.listBackups(), box = h('div', { class: 'list' });
  const row = (title, foods, entries, get) => h('div', { class: 'row' }, btn('main', [h('div', { class: 't' }, h('div', {}, title), h('small', {}, `${foods} foods, ${entries} log entries`))], async () => confirmRestore(await get())));
  box.append(...local.map(b => row(b.id.startsWith('before') ? `Before restore, ${new Date(b.snap.createdAt).toLocaleString()}` : b.id, b.snap.data.foods.length, b.snap.data.entries.length, () => b.snap)));
  const cloud = h('div'); sheet('Saved backups', h('div', {}, local.length ? box : h('p', { class: 'note' }, 'The app saves one automatically each day you use it.'), cloud));
  if (S.user) { const c = await sync.cloudBackups(); if (c.length) cloud.replaceChildren(h('h2', {}, 'In the cloud'), h('div', { class: 'list' }, c.map(b => row(b.id, b.foods, b.entries, () => sync.loadCloud(b))))); }
}
function confirmRestore(s) {
  sheet('Restore this backup?', h('div', {}, h('p', {}, `From ${new Date(s.createdAt).toLocaleString()}: ${s.data.foods.length} foods and ${s.data.entries.length} log entries.`),
    h('p', { class: 'note' }, 'Foods and entries return to how they were then. Anything added since stays. Your current data is saved as a backup first.'),
    btn('go', 'Restore', async () => { const n = await db.restore(s); closeAll(); await refresh(); toast(n ? `${n} items restored` : 'Everything already matches'); })));
}

// ---------- start ----------
document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { S.tab = b.dataset.tab; render(); scrollTo(0, 0); }));
$('#add').addEventListener('click', () => addSheet());
let lastDay = C.dayKey();
document.addEventListener('visibilitychange', guard(async () => {
  if (document.hidden) return;
  if (C.dayKey() !== lastDay) { if (S.date === lastDay) S.date = C.dayKey(); lastDay = C.dayKey(); }
  await db.dailyBackup(); await refresh(); if (await sync.sync()) await refresh();
}));
addEventListener('online', () => sync.sync().then(n => n && refresh()));
db.setOnChange(sync.queue);
try {
  await load(); render(); await db.dailyBackup();
} catch (e) { console.error(e); $('#view').replaceChildren(h('p', { class: 'err' }, `Couldn’t open your data (${e.message}). Nothing has been deleted. Close other tabs of this app and reopen it.`)); }
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.warn);
sync.init((msg, user) => { S.sync = msg; S.user = user || null; const e = $('#sync'); if (e) e.textContent = msg; if (msg === 'Synced') refresh(); }).catch(e => { S.sync = 'Sync is offline'; console.warn(e); });
