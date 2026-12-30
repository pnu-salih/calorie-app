// On-device storage. Food data is never physically deleted: "delete" sets deleted:true.
// Upgrades may only ADD stores; never drop or clear one here.
import { STORES, dayKey, newer, validRecord, validateSnapshot, restorePlan, prunable } from './core.js';
let dbp;
const open = () => dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open('calorie-app', 1);
  r.onupgradeneeded = () => {
    const have = r.result.objectStoreNames;
    for (const s of STORES) if (!have.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' });
    for (const s of ['outbox', 'backups', 'device']) if (!have.contains(s)) r.result.createObjectStore(s);
  };
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; ok(r.result); };
  r.onerror = () => { dbp = null; no(r.error); };
});
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function tx(stores, mode, fn) {
  const t = (await open()).transaction(stores, mode);
  const done = new Promise((ok, no) => { t.oncomplete = ok; t.onabort = t.onerror = () => no(t.error || new Error('Could not save')); });
  let out;
  try { out = await fn(t); } catch (e) { try { t.abort(); } catch {} done.catch(() => {}); throw e; }
  await done; return out;
}
let onChange = () => {};
export const setOnChange = f => { onChange = f; };

export const all = store => tx([store], 'readonly', t => req(t.objectStore(store).getAll()));
/** Save records and queue them for sync in one transaction. */
export async function save(store, recs) {
  recs = [].concat(recs);
  const out = await tx([store, 'outbox'], 'readwrite', async t => {
    const res = [];
    for (const rec of recs) {
      const prev = await req(t.objectStore(store).get(rec.id));
      const r = { ...rec, updatedAt: Math.max(Date.now(), (prev?.updatedAt || 0) + 1) };
      if (!validRecord(r)) throw new Error('Invalid record');
      t.objectStore(store).put(r); t.objectStore('outbox').put(r.updatedAt, `${store}/${r.id}`); res.push(r);
    }
    return res;
  });
  onChange(); return out;
}
export const applyRemote = (store, remote) => tx([store, 'outbox'], 'readwrite', async t => {
  const local = new Map((await req(t.objectStore(store).getAll())).map(r => [r.id, r]));
  const win = newer(local, remote);
  for (const r of win) { t.objectStore(store).put(r); t.objectStore('outbox').delete(`${store}/${r.id}`); }
  return win.length;
});
export const pending = () => tx([...STORES, 'outbox'], 'readonly', async t => {
  const keys = await req(t.objectStore('outbox').getAllKeys()), out = [];
  for (const k of keys) {
    const i = k.indexOf('/'), store = k.slice(0, i), rec = await req(t.objectStore(store).get(k.slice(i + 1)));
    if (rec) out.push({ store, rec });
  }
  return out;
});
export const markPushed = list => tx(['outbox'], 'readwrite', async t => {
  const o = t.objectStore('outbox');
  for (const { store, rec } of list) { const k = `${store}/${rec.id}`; if (await req(o.get(k)) === rec.updatedAt) o.delete(k); }
});
// Device-only values (API key, sync cursor). Never exported or synced.
export const getDevice = k => tx(['device'], 'readonly', t => req(t.objectStore('device').get(k)));
export const setDevice = (k, v) => tx(['device'], 'readwrite', t => { t.objectStore('device').put(v, k); });

export const snapshot = () => tx(STORES, 'readonly', async t => {
  const data = {}; for (const s of STORES) data[s] = await req(t.objectStore(s).getAll());
  return { app: 'calorie-app', version: 1, createdAt: Date.now(), data };
});
export const isEmpty = s => !s.data.foods.length && !s.data.entries.length;
export async function dailyBackup() {
  const s = await snapshot(); if (isEmpty(s)) return;
  await tx(['backups'], 'readwrite', async t => {
    const b = t.objectStore('backups'), ids = await req(b.getAllKeys());
    if (!ids.includes(dayKey())) b.put(s, dayKey());
    for (const id of prunable([...ids, dayKey()])) b.delete(id);
  });
}
export const listBackups = () => tx(['backups'], 'readonly', async t => {
  const b = t.objectStore('backups'), ids = await req(b.getAllKeys()), out = [];
  for (const id of ids) out.push({ id, snap: await req(b.get(id)) });
  return out.sort((a, z) => z.snap.createdAt - a.snap.createdAt);
});
/** Restore = bring back what the backup holds. Takes a safety snapshot first and removes nothing. */
export async function restore(snap) {
  validateSnapshot(snap);
  const cur = await snapshot();
  if (!isEmpty(cur)) await tx(['backups'], 'readwrite', t => { t.objectStore('backups').put(cur, `before-restore-${cur.createdAt}`); });
  const plan = restorePlan(cur.data, snap); let n = 0;
  for (const s of STORES) if (plan[s].length) { await save(s, plan[s]); n += plan[s].length; }
  return n;
}
