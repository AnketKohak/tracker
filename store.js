// Data layer. Uses Firebase (Auth + Firestore) when configured, otherwise a localStorage demo store.
import { firebaseConfig } from './firebase-config.js';

const FB = 'https://www.gstatic.com/firebasejs/10.14.1/';
export const COLLECTIONS = ['goals', 'habits', 'deadlines', 'transactions'];
export const isConfigured = !!(firebaseConfig.apiKey && firebaseConfig.projectId);

export const DEFAULT_SETTINGS = {
  currency: '₹',
  expenseCategories: ['Food', 'Groceries', 'Travel', 'Bills', 'Rent', 'Shopping', 'Health', 'Entertainment', 'Education', 'Other'],
  incomeCategories: ['Salary', 'Freelance', 'Interest', 'Gift', 'Other'],
  budgets: {},                       // { Food: 8000, ... } monthly limits
  reminders: [                       // launch alerts: shown when the app opens after `after` and nothing logged yet today
    { id: 'breakfast', label: 'Breakfast', category: 'Food', after: '09:00', enabled: true },
    { id: 'lunch', label: 'Lunch', category: 'Food', after: '13:30', enabled: true },
    { id: 'snacks', label: 'Evening tea / snacks', category: 'Food', after: '17:30', enabled: true },
    { id: 'dinner', label: 'Dinner', category: 'Food', after: '21:30', enabled: true },
  ],
  askOtherExpense: true,             // finish the alert sequence with "Any other expense today?"
  skips: {},                         // { 'YYYY-MM-DD': ['dinner', ...] }
};

// ---------------------------------------------------------------- local (demo) store
function localStore() {
  const key = (c) => 'tracker.' + c;
  const listeners = {};
  const read = (c) => { try { return JSON.parse(localStorage.getItem(key(c))) || (c === 'settings' ? null : []); } catch { return c === 'settings' ? null : []; } };
  const write = (c, v) => { localStorage.setItem(key(c), JSON.stringify(v)); (listeners[c] || []).forEach((cb) => cb(c === 'settings' ? v : [...v])); };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  return {
    mode: 'demo',
    async signIn() { return { displayName: 'Demo user' }; },
    async signOut() {},
    onUser(cb) { cb({ displayName: 'Demo user', email: 'Data stays in this browser' }); },
    subscribe(c, cb) { (listeners[c] ||= []).push(cb); cb(c === 'settings' ? read(c) : read(c)); return () => {}; },
    async add(c, data) { const list = read(c); const doc = { ...data, id: uid() }; list.push(doc); write(c, list); return doc.id; },
    async update(c, id, data) { write(c, read(c).map((d) => (d.id === id ? { ...d, ...data } : d))); },
    async remove(c, id) { write(c, read(c).filter((d) => d.id !== id)); },
    async saveSettings(s) { write('settings', s); },
  };
}

// ---------------------------------------------------------------- Firebase store
async function firebaseStore() {
  const [{ initializeApp }, auth, fs] = await Promise.all([
    import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-firestore.js'),
  ]);
  const app = initializeApp(firebaseConfig);
  const a = auth.getAuth(app);
  await auth.setPersistence(a, auth.browserLocalPersistence);
  // Offline cache: the app keeps working without internet and syncs when back online.
  const db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
  let user = null;
  const col = (c) => fs.collection(db, 'users', user.uid, c);
  const settingsRef = () => fs.doc(db, 'users', user.uid, 'meta', 'settings');
  auth.getRedirectResult(a).catch(() => {});
  return {
    mode: 'firebase',
    async signIn() {
      const p = new auth.GoogleAuthProvider();
      try { return (await auth.signInWithPopup(a, p)).user; }
      catch (e) { if (/popup/i.test(e.code || '')) return auth.signInWithRedirect(a, p); throw e; }
    },
    signOut: () => auth.signOut(a),
    onUser(cb) { auth.onAuthStateChanged(a, (u) => { user = u; cb(u); }); },
    subscribe(c, cb) {
      if (c === 'settings') return fs.onSnapshot(settingsRef(), (s) => cb(s.exists() ? s.data() : null));
      return fs.onSnapshot(col(c), (snap) => cb(snap.docs.map((d) => ({ ...d.data(), id: d.id }))));
    },
    async add(c, data) { return (await fs.addDoc(col(c), data)).id; },
    update: (c, id, data) => fs.updateDoc(fs.doc(col(c), id), data),
    remove: (c, id) => fs.deleteDoc(fs.doc(col(c), id)),
    saveSettings: (s) => fs.setDoc(settingsRef(), s),
  };
}

export async function createStore() { return isConfigured ? firebaseStore() : localStore(); }
