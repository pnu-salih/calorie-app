// Optional Firebase sync. The phone's own storage stays the source the app reads from.
import config from '../firebase-config.js';
import { STORES, isoWeek, validateSnapshot } from './core.js';
import * as db from './db.js';
const V = 'https://www.gstatic.com/firebasejs/12.8.0';
const PART = 700_000;
export const enabled = !!config;
let fb, user = null, busy = null, timer, status = () => {};

export async function init(onStatus) {
  status = onStatus; if (!enabled) return;
  const [a, au, fs] = await Promise.all(['app', 'auth', 'firestore'].map(m => import(`${V}/firebase-${m}.js`)));
  const app = a.initializeApp(config);
  fb = { au, fs, auth: au.getAuth(app), store: fs.getFirestore(app) };
  au.onAuthStateChanged(fb.auth, u => { user = u; status(u ? 'Signed in' : 'Signed out', u); if (u) sync(); });
}
export async function signIn() {
  if (!fb) throw new Error('Sync needs a connection. Reopen the app online.');
  await fb.au.signInWithPopup(fb.auth, new fb.au.GoogleAuthProvider());
}
export const signOut = () => fb.au.signOut(fb.auth);
export const queue = () => { if (!user) return; clearTimeout(timer); timer = setTimeout(sync, 1500); };

export function sync() {
  if (!user || !navigator.onLine) return Promise.resolve(0);
  return busy ??= run(user.uid).then(n => { status('Synced', user); return n; }, e => { console.error(e); status(e.friendly || 'Sync failed; will retry', user); return 0; })
    .finally(() => { busy = null; });
}
async function run(uid) {
  const { fs, store } = fb, owner = await db.getDevice('owner');
  if (owner && owner !== uid) throw Object.assign(new Error('other account'), { friendly: 'This phone’s data belongs to another account' });
  if (!owner) await db.setDevice('owner', uid);
  const col = s => fs.collection(store, 'users', uid, s);
  let changed = 0;
  for (const s of STORES) {                                   // 1. pull
    const key = `cursor/${s}`, cur = await db.getDevice(key) || 0;
    const q = fs.query(col(s), fs.where('syncedAt', '>', fs.Timestamp.fromMillis(Math.max(0, cur - 60_000))), fs.orderBy('syncedAt'));
    const docs = (await fs.getDocsFromServer(q)).docs.map(d => d.data()); if (!docs.length) continue;
    const last = docs[docs.length - 1].syncedAt.toMillis();
    changed += await db.applyRemote(s, docs.map(({ syncedAt, ...r }) => r));
    await db.setDevice(key, last);
  }
  const out = await db.pending();                             // 2. push
  for (let i = 0; i < out.length; i += 400) {
    const part = out.slice(i, i + 400), b = fs.writeBatch(store);
    for (const { store: s, rec } of part) b.set(fs.doc(col(s), rec.id), { ...rec, syncedAt: fs.serverTimestamp() });
    await b.commit(); await db.markPushed(part);
  }
  await weekly(uid, col);                                     // 3. weekly read-only backup
  return changed;
}
const pipe = async (data, T) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(T)).arrayBuffer());
async function weekly(uid, col) {
  const { fs, store } = fb, id = isoWeek();
  if (await db.getDevice('cloudBackup') === id) return;
  const snap = await db.snapshot(); if (db.isEmpty(snap)) return;
  if (!(await fs.getDocFromServer(fs.doc(col('backups'), id))).exists()) {
    const gz = await pipe(JSON.stringify(snap), new CompressionStream('gzip')), parts = Math.ceil(gz.length / PART), run = snap.createdAt;
    for (let i = 0; i < parts; i++)
      await fs.setDoc(fs.doc(col('backupParts'), `${id}-${run}-${i}`), { gz: fs.Bytes.fromUint8Array(gz.slice(i * PART, (i + 1) * PART)) });
    await fs.setDoc(fs.doc(col('backups'), id), { createdAt: snap.createdAt, run, parts, foods: snap.data.foods.length, entries: snap.data.entries.length });
  }
  await db.setDevice('cloudBackup', id);
}
export async function cloudBackups() {
  if (!user) return [];
  const { fs, store } = fb;
  return (await fs.getDocsFromServer(fs.collection(store, 'users', user.uid, 'backups'))).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => b.createdAt - a.createdAt);
}
export async function loadCloud(b) {
  const { fs, store } = fb, chunks = [];
  for (let i = 0; i < b.parts; i++) {
    const d = await fs.getDocFromServer(fs.doc(store, 'users', user.uid, 'backupParts', `${b.id}-${b.run}-${i}`));
    if (!d.exists()) throw new Error('This cloud backup is incomplete.');
    chunks.push(d.data().gz.toUint8Array());
  }
  return validateSnapshot(JSON.parse(new TextDecoder().decode(await pipe(await new Blob(chunks).arrayBuffer(), new DecompressionStream('gzip')))));
}
