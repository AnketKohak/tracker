import { createStore, COLLECTIONS, DEFAULT_SETTINGS } from './store.js';

// ------------------------------------------------------------------ state + helpers
const S = { goals: [], habits: [], deadlines: [], transactions: [], settings: structuredClone(DEFAULT_SETTINGS),
  loaded: new Set(), month: '', view: 'status', remindersRunning: false };
let store; let unsubs = [];

const $ = (s, r = document) => r.querySelector(s);
const pad = (n) => String(n).padStart(2, '0');
const dstr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => dstr(new Date());
const nowHM = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return dstr(d); };
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => { const n = parseFloat(String(v).replace(/,/g, '')); return isFinite(n) ? n : 0; };
const money = (n) => S.settings.currency + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const niceDate = (s) => new Date(s + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const monthLabel = (m) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const pctClass = (p) => (p >= 100 ? 'bad' : p >= 80 ? 'warn' : 'good');

function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.className = 'toast'), 2800);
}
async function safe(fn) { try { return await fn(); } catch (e) { console.error(e); toast('Could not save: ' + (e.message || e), true); } }

// ------------------------------------------------------------------ dialog
// Generic dialog. buttons: [{label, value, cls, left}]. onAction(value, form) → return false to keep the dialog open.
function dialog({ title, sub = '', body = '', buttons, onAction }) {
  return new Promise((resolve) => {
    const dlg = $('#dlg'); const form = $('#dlgForm');
    form.innerHTML = `<h2>${esc(title)}</h2>${sub ? `<p class="sub">${sub}</p>` : ''}${body}
      <div class="actions">${buttons.map((b) => `<button type="submit" value="${b.value}" class="btn ${b.cls || ''} ${b.left ? 'left' : ''}" ${b.novalidate ? 'formnovalidate' : ''}>${esc(b.label)}</button>`).join('')}</div>`;
    form.onsubmit = async (e) => {
      e.preventDefault();
      const value = e.submitter ? e.submitter.value : buttons[buttons.length - 1].value;
      const keep = onAction ? await onAction(value, form) : true;
      if (keep === false) return;
      dlg.close(); resolve(value);
    };
    dlg.oncancel = () => resolve('cancel');
    form.querySelectorAll('.seg').forEach((seg) => seg.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return; e.preventDefault();
      seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      seg.dispatchEvent(new CustomEvent('change', { detail: b.dataset.v }));
    }));
    dlg.showModal();
    const first = form.querySelector('[autofocus]') || form.querySelector('input'); if (first) setTimeout(() => first.focus(), 50);
  });
}
const opts = (list, sel) => list.map((c) => `<option ${c === sel ? 'selected' : ''}>${esc(c)}</option>`).join('');

// ------------------------------------------------------------------ money calculations
const monthTx = (m) => S.transactions.filter((t) => (t.date || '').startsWith(m));
function monthTotals(m) {
  let income = 0, expense = 0; const byCat = {};
  for (const t of monthTx(m)) {
    if (t.type === 'income') income += num(t.amount);
    else { expense += num(t.amount); byCat[t.category] = (byCat[t.category] || 0) + num(t.amount); }
  }
  return { income, expense, saved: income - expense, byCat };
}
function budgetAlerts(m) {
  const { byCat } = monthTotals(m); const out = [];
  for (const [cat, limit] of Object.entries(S.settings.budgets || {})) {
    if (!num(limit)) continue;
    const spent = byCat[cat] || 0; const p = (spent / num(limit)) * 100;
    if (p >= 80) out.push({ cat, spent, limit: num(limit), p });
  }
  return out.sort((a, b) => b.p - a.p);
}

// ------------------------------------------------------------------ habit calculations
function streak(h) {
  const log = h.log || {}; let d = today(); if (!log[d]) d = addDays(d, -1);
  let n = 0; while (log[d]) { n++; d = addDays(d, -1); } return n;
}
function last7(h) {
  const out = []; for (let i = 6; i >= 0; i--) { const d = addDays(today(), -i); out.push({ d, on: !!(h.log || {})[d] }); } return out;
}
// Symbols like ₹ or $ go in front ("₹25,000"); words go after ("12 books").
const goalAmt = (g, v) => { const n = num(v).toLocaleString('en-IN'); const u = (g.unit || '').trim();
  return !u ? n : /^[^\p{L}\d]{1,3}$/u.test(u) ? esc(u) + n : n + ' ' + esc(u); };
const goalPct = (g) => (num(g.target) ? Math.min(100, Math.round((num(g.current) / num(g.target)) * 100)) : 0);

// ------------------------------------------------------------------ rendering: shared pieces
function habitRow(h) {
  const on = !!(h.log || {})[today()]; const s = streak(h);
  return `<div class="row">
    <button class="check ${on ? 'on' : ''}" data-act="habit-toggle" data-id="${h.id}" data-day="${today()}" title="Done today">✓</button>
    <div class="grow"><div class="title">${esc(h.name)}</div>
      <div class="week">${last7(h).map((x) => `<span class="${x.on ? 'on' : ''}" data-act="habit-toggle" data-id="${h.id}" data-day="${x.d}" title="${x.d}">${new Date(x.d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'narrow' })}</span>`).join('')}</div></div>
    <span class="pill ${s ? 'good' : ''}">🔥 ${s} day${s === 1 ? '' : 's'}</span>
    ${S.view === 'targets' ? `<button class="icon-btn" data-act="habit-edit" data-id="${h.id}" title="Edit">✎</button>` : ''}
  </div>`;
}
function goalRow(g) {
  const p = goalPct(g);
  return `<div class="row"><div class="grow">
      <div class="title">${esc(g.title)}</div>
      <div class="meta">${goalAmt(g, g.current)} of ${goalAmt(g, g.target)}${g.due ? ' · by ' + niceDate(g.due) : ''}</div>
      <div class="bar ${p >= 100 ? 'good' : ''}"><i style="width:${p}%"></i></div></div>
    <span class="pill ${p >= 100 ? 'good' : ''}">${p}%</span>
    <button class="btn small" data-act="goal-progress" data-id="${g.id}">Update</button>
    ${S.view === 'targets' ? `<button class="icon-btn" data-act="goal-edit" data-id="${g.id}" title="Edit">✎</button>` : ''}
  </div>`;
}
function deadlineRow(d) {
  const left = daysBetween(today(), d.date);
  const pill = d.done ? '<span class="pill good">Done</span>'
    : left < 0 ? `<span class="pill bad">${-left}d overdue</span>`
    : left === 0 ? '<span class="pill warn">Today</span>'
    : `<span class="pill ${left <= 3 ? 'warn' : ''}">${left}d left</span>`;
  return `<div class="row">
    <button class="check ${d.done ? 'on' : ''}" data-act="deadline-toggle" data-id="${d.id}" title="Mark done">✓</button>
    <div class="grow"><div class="title" style="${d.done ? 'text-decoration:line-through;opacity:.6' : ''}">${esc(d.title)}</div><div class="meta">${niceDate(d.date)}${d.note ? ' · ' + esc(d.note) : ''}</div></div>
    ${pill}
    ${S.view === 'targets' ? `<button class="icon-btn" data-act="deadline-edit" data-id="${d.id}" title="Edit">✎</button>` : ''}
  </div>`;
}
function txRow(t) {
  const inc = t.type === 'income';
  return `<div class="row" data-act="tx-edit" data-id="${t.id}" style="cursor:pointer">
    <div class="grow"><div class="title">${esc(t.note || t.category)}</div><div class="meta">${esc(t.category)} · ${niceDate(t.date)}${t.time ? ' ' + esc(t.time) : ''}</div></div>
    <strong class="${inc ? 'good' : ''}">${inc ? '+' : '−'}${money(t.amount)}</strong></div>`;
}
const sortTx = (list) => [...list].sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')) || (b.createdAt || 0) - (a.createdAt || 0));

// ------------------------------------------------------------------ views
function renderStatus() {
  const m = today().slice(0, 7); const tot = monthTotals(m);
  const doneToday = S.habits.filter((h) => (h.log || {})[today()]).length;
  const upcoming = S.deadlines.filter((d) => !d.done).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5);
  const alerts = budgetAlerts(m);
  const todayTx = sortTx(S.transactions.filter((t) => t.date === today() && t.type !== 'income'));
  const todaySpent = todayTx.reduce((s, t) => s + num(t.amount), 0);
  const avgGoal = S.goals.length ? Math.round(S.goals.reduce((s, g) => s + goalPct(g), 0) / S.goals.length) : 0;
  const hour = new Date().getHours(); const hello = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  $('#view-status').innerHTML = `
    <h2>${hello} 👋 <span class="meta" style="font-weight:400;color:var(--muted);font-size:14px">${new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</span></h2>
    <div class="kpis">
      <div class="card kpi"><div class="label">Habits today</div><div class="value">${doneToday}/${S.habits.length}</div><div class="sub">${S.habits.length && doneToday === S.habits.length ? 'All done 🎉' : 'keep going'}</div></div>
      <div class="card kpi"><div class="label">Goals progress</div><div class="value">${avgGoal}%</div><div class="sub">average of ${S.goals.length} goal${S.goals.length === 1 ? '' : 's'}</div></div>
      <div class="card kpi"><div class="label">Spent today</div><div class="value">${money(todaySpent)}</div><div class="sub">${todayTx.length} expense${todayTx.length === 1 ? '' : 's'}</div></div>
      <div class="card kpi"><div class="label">Spent this month</div><div class="value">${money(tot.expense)}</div><div class="sub">Income ${money(tot.income)}</div></div>
      <div class="card kpi"><div class="label">Saved this month</div><div class="value ${tot.saved < 0 ? 'bad' : 'good'}">${money(tot.saved)}</div><div class="sub">income − expenses</div></div>
    </div>
    <div class="grid">
      <div class="card"><div class="card-head"><h3>Today's habits</h3></div>${S.habits.length ? S.habits.map(habitRow).join('') : '<div class="empty">No habits yet. Add them under Targets.</div>'}</div>
      <div class="card"><div class="card-head"><h3>Upcoming deadlines</h3></div>${upcoming.length ? upcoming.map(deadlineRow).join('') : '<div class="empty">Nothing due. 🙌</div>'}</div>
      <div class="card"><div class="card-head"><h3>Goals</h3></div>${S.goals.length ? S.goals.map(goalRow).join('') : '<div class="empty">No goals yet. Add them under Targets.</div>'}</div>
      <div class="card"><div class="card-head"><h3>Budget alerts · ${monthLabel(m)}</h3></div>${alerts.length ? alerts.map((a) => `<div class="cat"><div class="top-line"><span>${esc(a.cat)}</span><span class="${pctClass(a.p)}">${money(a.spent)} / ${money(a.limit)}</span></div><div class="bar ${pctClass(a.p)}"><i style="width:${Math.min(100, a.p)}%"></i></div></div>`).join('') : '<div class="empty">All categories within budget.</div>'}</div>
      <div class="card"><div class="card-head"><h3>Today's expenses</h3><button class="btn small" data-act="tx-add" data-type="expense">+ Add</button></div>${todayTx.length ? todayTx.map(txRow).join('') : '<div class="empty">No expenses logged today.</div>'}</div>
    </div>`;
}

function renderTargets() {
  const open = S.deadlines.filter((d) => !d.done).sort((a, b) => a.date.localeCompare(b.date));
  const done = S.deadlines.filter((d) => d.done).sort((a, b) => b.date.localeCompare(a.date));
  $('#view-targets').innerHTML = `<div class="grid">
    <div class="card"><div class="card-head"><h3>Goals</h3><button class="btn small primary" data-act="goal-add">+ Goal</button></div>${S.goals.length ? S.goals.map(goalRow).join('') : '<div class="empty">e.g. "Save ₹1,00,000", "Read 12 books", "Finish Python course: 40 lessons".</div>'}</div>
    <div class="card"><div class="card-head"><h3>Daily habits</h3><button class="btn small primary" data-act="habit-add">+ Habit</button></div>${S.habits.length ? S.habits.map(habitRow).join('') : '<div class="empty">e.g. Gym, Read 20 pages, No junk food. Tick them each day to build a streak.</div>'}<div class="meta" style="margin-top:8px;color:var(--muted);font-size:12px">Tip: tap a day in the week strip to fix a missed tick.</div></div>
    <div class="card"><div class="card-head"><h3>Deadlines</h3><button class="btn small primary" data-act="deadline-add">+ Deadline</button></div>${open.length ? open.map(deadlineRow).join('') : '<div class="empty">No open deadlines.</div>'}${done.length ? `<details style="margin-top:8px"><summary class="meta" style="cursor:pointer;color:var(--muted)">Completed (${done.length})</summary>${done.map(deadlineRow).join('')}</details>` : ''}</div>
  </div>`;
}

function renderMoney() {
  const m = S.month; const tot = monthTotals(m); const budgets = S.settings.budgets || {};
  const cats = [...new Set([...Object.keys(tot.byCat), ...Object.keys(budgets).filter((c) => num(budgets[c]))])]
    .sort((a, b) => (tot.byCat[b] || 0) - (tot.byCat[a] || 0));
  const tx = sortTx(monthTx(m));
  $('#view-money').innerHTML = `
    <div class="toolbar">
      <input type="month" id="monthPick" value="${m}">
      <span class="spacer"></span>
      <button class="btn" data-act="csv">⬇ Export CSV</button>
      <button class="btn" data-act="tx-add" data-type="income">+ Income</button>
      <button class="btn primary" data-act="tx-add" data-type="expense">+ Expense</button>
    </div>
    <div class="kpis">
      <div class="card kpi"><div class="label">Income</div><div class="value good">${money(tot.income)}</div></div>
      <div class="card kpi"><div class="label">Expenses</div><div class="value">${money(tot.expense)}</div></div>
      <div class="card kpi"><div class="label">Saved</div><div class="value ${tot.saved < 0 ? 'bad' : 'good'}">${money(tot.saved)}</div><div class="sub">${tot.income ? Math.round((tot.saved / tot.income) * 100) + '% of income' : ''}</div></div>
    </div>
    <div class="grid">
      <div class="card"><div class="card-head"><h3>By category · ${monthLabel(m)}</h3><button class="btn small" data-act="go-settings">Budgets</button></div>
        ${cats.length ? cats.map((c) => {
          const spent = tot.byCat[c] || 0; const lim = num(budgets[c]);
          const p = lim ? (spent / lim) * 100 : (tot.expense ? (spent / tot.expense) * 100 : 0);
          return `<div class="cat"><div class="top-line"><span>${esc(c)}</span><span class="${lim ? pctClass(p) : ''}">${money(spent)}${lim ? ' / ' + money(lim) : ''}</span></div>
            <div class="bar ${lim ? pctClass(p) : ''}"><i style="width:${Math.min(100, p)}%"></i></div>
            ${lim && p >= 100 ? `<div class="meta bad" style="font-size:12px">Over budget by ${money(spent - lim)}</div>` : ''}</div>`;
        }).join('') : '<div class="empty">No expenses this month.</div>'}</div>
      <div class="card"><div class="card-head"><h3>Transactions (${tx.length})</h3></div>${tx.length ? tx.map(txRow).join('') : '<div class="empty">Nothing logged for this month.</div>'}</div>
    </div>`;
  $('#monthPick').onchange = (e) => { if (e.target.value) { S.month = e.target.value; renderMoney(); } };
}

function renderSettings() {
  const st = S.settings;
  $('#view-settings').innerHTML = `<div class="grid">
    <div class="card"><div class="card-head"><h3>Launch alerts</h3><button class="btn small" data-act="rem-test">Show now</button></div>
      <p class="meta" style="color:var(--muted);font-size:13px;margin-top:0">When you open the app after a set time and haven't logged that expense today, it asks you for it. The latest one (e.g. Dinner after 21:30) comes first, then any earlier ones you missed.</p>
      <div id="remList">${st.reminders.map((r, i) => `<div class="row rem" data-i="${i}">
        <label class="on" title="Enabled"><input type="checkbox" data-f="enabled" ${r.enabled ? 'checked' : ''}></label>
        <input data-f="label" value="${esc(r.label)}" placeholder="Label" class="lbl">
        <button class="icon-btn del" data-act="rem-del" data-i="${i}" title="Remove">✕</button>
        <input type="time" data-f="after" title="Ask after this time" value="${esc(r.after)}">
        <select data-f="category">${opts(st.expenseCategories, r.category)}</select></div>`).join('')}</div>
      <label style="display:flex;gap:8px;align-items:center;margin-top:10px;font-size:14px"><input type="checkbox" id="askOther" ${st.askOtherExpense ? 'checked' : ''} style="width:auto"> Then ask "Any other expense today?"</label>
      <div class="actions" style="display:flex;gap:8px;margin-top:12px"><button class="btn" data-act="rem-add">+ Alert</button><span style="flex:1"></span><button class="btn primary" data-act="rem-save">Save alerts</button></div>
    </div>
    <div class="card"><div class="card-head"><h3>Monthly budgets</h3></div>
      <p class="meta" style="color:var(--muted);font-size:13px;margin-top:0">Leave blank for no limit. You get a warning at 80% and an alert when you go over.</p>
      ${st.expenseCategories.map((c) => `<div class="row"><div class="grow">${esc(c)}</div><input type="number" min="0" step="1" inputmode="decimal" data-budget="${esc(c)}" value="${num(st.budgets[c]) || ''}" placeholder="No limit" style="width:140px"></div>`).join('')}
      <div style="text-align:right;margin-top:10px"><button class="btn primary" data-act="budget-save">Save budgets</button></div>
    </div>
    <div class="card"><div class="card-head"><h3>Categories & currency</h3></div>
      <label class="f">Currency symbol</label><input id="setCurrency" value="${esc(st.currency)}" style="width:100px">
      <label class="f">Expense categories (comma separated)</label><textarea id="setExp" rows="3">${esc(st.expenseCategories.join(', '))}</textarea>
      <label class="f">Income categories (comma separated)</label><textarea id="setInc" rows="2">${esc(st.incomeCategories.join(', '))}</textarea>
      <div style="text-align:right;margin-top:10px"><button class="btn primary" data-act="cat-save">Save</button></div>
    </div>
    <div class="card"><div class="card-head"><h3>Data & account</h3></div>
      <div class="row"><div class="grow"><div class="title">Export transactions</div><div class="meta">All income and expenses as CSV (opens in Excel / Google Sheets)</div></div><button class="btn" data-act="csv-all">⬇ CSV</button></div>
      <div class="row"><div class="grow"><div class="title">Storage</div><div class="meta">${store.mode === 'firebase' ? 'Firebase cloud database: synced across your devices, works offline too' : 'Demo mode: this browser only'}</div></div></div>
      ${store.mode === 'firebase' ? '<div class="row"><div class="grow"><div class="title">Sign out</div></div><button class="btn danger" data-act="signout">Sign out</button></div>' : ''}
    </div>
  </div>`;
}

const renderers = { status: renderStatus, targets: renderTargets, money: renderMoney, settings: renderSettings };
function render() { renderers[S.view](); }
function setView(v) {
  S.view = v;
  document.querySelectorAll('.view').forEach((el) => el.classList.toggle('active', el.id === 'view-' + v));
  document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  render(); window.scrollTo(0, 0);
}

// ------------------------------------------------------------------ forms
async function txForm(existing, type = 'expense', preset = {}) {
  const t = existing || { type, date: today(), time: nowHM(), ...preset };
  let kind = t.type;
  const catSel = (k, sel) => opts(k === 'income' ? S.settings.incomeCategories : S.settings.expenseCategories, sel);
  const pending = dialog({
    title: existing ? 'Edit transaction' : kind === 'income' ? 'Add income' : 'Add expense',
    body: `<div class="seg" id="kindSeg"><button data-v="expense" class="${kind === 'expense' ? 'on' : ''}">Expense</button><button data-v="income" class="${kind === 'income' ? 'on' : ''}">Income</button></div>
      <label class="f">Amount (${esc(S.settings.currency)})</label><input name="amount" class="amount-input" type="number" step="0.01" min="0.01" inputmode="decimal" required autofocus value="${t.amount ?? ''}">
      <label class="f">Category</label><select name="category" id="catSel">${catSel(kind, t.category)}</select>
      <label class="f">Note</label><input name="note" value="${esc(t.note || '')}" placeholder="e.g. Dinner at home, Uber to office">
      <div style="display:flex;gap:10px"><div style="flex:1"><label class="f">Date</label><input name="date" type="date" required value="${t.date}"></div><div style="flex:1"><label class="f">Time</label><input name="time" type="time" value="${t.time || ''}"></div></div>`,
    buttons: [...(existing ? [{ label: 'Delete', value: 'delete', cls: 'danger', left: true, novalidate: true }] : []), { label: 'Cancel', value: 'cancel', cls: 'ghost', novalidate: true }, { label: 'Save', value: 'save', cls: 'primary' }],
    onAction: async (v, f) => {
      if (v === 'delete') { if (!confirm('Delete this transaction?')) return false; await safe(() => store.remove('transactions', existing.id)); toast('Deleted'); return; }
      if (v !== 'save') return;
      const data = { type: kind, amount: num(f.elements.amount.value), category: f.elements.category.value, note: f.elements.note.value.trim(), date: f.elements.date.value, time: f.elements.time.value };
      if (existing) await safe(() => store.update('transactions', existing.id, data));
      else await safe(() => store.add('transactions', { ...data, createdAt: Date.now(), ...(preset.reminderId ? { reminderId: preset.reminderId } : {}) }));
      if (!existing) afterExpenseAdded(data);
    },
  });
  // dialog() builds its DOM synchronously, so the Expense/Income toggle can be wired now.
  $('#kindSeg').addEventListener('change', (e) => {
    kind = e.detail;
    $('#catSel').innerHTML = catSel(kind);
    if (!existing) $('#dlgForm h2').textContent = kind === 'income' ? 'Add income' : 'Add expense';
  });
  return pending;
}
function afterExpenseAdded(d) {
  if (d.type !== 'expense') { toast('Income saved'); return; }
  const m = d.date.slice(0, 7); const lim = num((S.settings.budgets || {})[d.category]);
  setTimeout(() => {
    const spent = monthTotals(m).byCat[d.category] || 0;
    if (lim && spent > lim) toast(`⚠ ${d.category} is over budget: ${money(spent)} of ${money(lim)}`, true);
    else if (lim && spent >= lim * 0.8) toast(`${d.category}: ${Math.round((spent / lim) * 100)}% of monthly budget used`);
    else toast('Expense saved');
  }, 150);
}

async function goalForm(g) {
  await dialog({
    title: g ? 'Edit goal' : 'New goal',
    body: `<label class="f">Goal</label><input name="title" required autofocus value="${esc(g?.title || '')}" placeholder="e.g. Emergency fund">
      <div style="display:flex;gap:10px"><div style="flex:1"><label class="f">Target</label><input name="target" type="number" step="any" min="0" required value="${g?.target ?? ''}" placeholder="100000"></div>
      <div style="flex:1"><label class="f">Unit (optional)</label><input name="unit" value="${esc(g?.unit || '')}" placeholder="₹, books, km…"></div></div>
      <label class="f">Current progress</label><input name="current" type="number" step="any" min="0" value="${g?.current ?? 0}">
      <label class="f">Target date (optional)</label><input name="due" type="date" value="${g?.due || ''}">`,
    buttons: [...(g ? [{ label: 'Delete', value: 'delete', cls: 'danger', left: true, novalidate: true }] : []), { label: 'Cancel', value: 'cancel', cls: 'ghost', novalidate: true }, { label: 'Save', value: 'save', cls: 'primary' }],
    onAction: async (v, f) => {
      if (v === 'delete') { if (!confirm('Delete this goal?')) return false; await safe(() => store.remove('goals', g.id)); return; }
      if (v !== 'save') return;
      const data = { title: f.elements.title.value.trim(), target: num(f.elements.target.value), unit: f.elements.unit.value.trim(), current: num(f.elements.current.value), due: f.elements.due.value };
      await safe(() => (g ? store.update('goals', g.id, data) : store.add('goals', { ...data, createdAt: Date.now() })));
    },
  });
}
async function goalProgress(g) {
  await dialog({
    title: g.title, sub: `Now at ${goalAmt(g, g.current)} of ${goalAmt(g, g.target)}`,
    body: `<label class="f">Add to progress</label><input name="add" type="number" step="any" autofocus placeholder="e.g. 5000">
      <label class="f">…or set the total directly</label><input name="set" type="number" step="any" min="0" placeholder="${esc(g.current || 0)}">`,
    buttons: [{ label: 'Cancel', value: 'cancel', cls: 'ghost', novalidate: true }, { label: 'Save', value: 'save', cls: 'primary' }],
    onAction: async (v, f) => {
      if (v !== 'save') return;
      const cur = f.elements.set.value !== '' ? num(f.elements.set.value) : num(g.current) + num(f.elements.add.value);
      await safe(() => store.update('goals', g.id, { current: Math.max(0, cur) }));
      if (num(g.target) && cur >= num(g.target) && num(g.current) < num(g.target)) toast(`🎉 Goal reached: ${g.title}`);
    },
  });
}
async function habitForm(h) {
  await dialog({
    title: h ? 'Edit habit' : 'New daily habit',
    body: `<label class="f">Habit</label><input name="name" required autofocus value="${esc(h?.name || '')}" placeholder="e.g. Gym, Read 20 pages">`,
    buttons: [...(h ? [{ label: 'Delete', value: 'delete', cls: 'danger', left: true, novalidate: true }] : []), { label: 'Cancel', value: 'cancel', cls: 'ghost', novalidate: true }, { label: 'Save', value: 'save', cls: 'primary' }],
    onAction: async (v, f) => {
      if (v === 'delete') { if (!confirm('Delete this habit and its history?')) return false; await safe(() => store.remove('habits', h.id)); return; }
      if (v !== 'save') return;
      const name = f.elements.name.value.trim();
      await safe(() => (h ? store.update('habits', h.id, { name }) : store.add('habits', { name, log: {}, createdAt: Date.now() })));
    },
  });
}
async function deadlineForm(d) {
  await dialog({
    title: d ? 'Edit deadline' : 'New deadline',
    body: `<label class="f">What</label><input name="title" required autofocus value="${esc(d?.title || '')}" placeholder="e.g. Submit tax return">
      <label class="f">Due date</label><input name="date" type="date" required value="${d?.date || ''}">
      <label class="f">Note (optional)</label><input name="note" value="${esc(d?.note || '')}">`,
    buttons: [...(d ? [{ label: 'Delete', value: 'delete', cls: 'danger', left: true, novalidate: true }] : []), { label: 'Cancel', value: 'cancel', cls: 'ghost', novalidate: true }, { label: 'Save', value: 'save', cls: 'primary' }],
    onAction: async (v, f) => {
      if (v === 'delete') { if (!confirm('Delete this deadline?')) return false; await safe(() => store.remove('deadlines', d.id)); return; }
      if (v !== 'save') return;
      const data = { title: f.elements.title.value.trim(), date: f.elements.date.value, note: f.elements.note.value.trim() };
      await safe(() => (d ? store.update('deadlines', d.id, data) : store.add('deadlines', { ...data, done: false, createdAt: Date.now() })));
    },
  });
}

// ------------------------------------------------------------------ launch alerts
function dueReminders() {
  const st = S.settings; const t = today(); const now = nowHM();
  const skipped = new Set((st.skips || {})[t] || []);
  const logged = new Set(S.transactions.filter((x) => x.date === t && x.reminderId).map((x) => x.reminderId));
  const due = st.reminders.filter((r) => r.enabled && r.after && r.after <= now && !logged.has(r.id) && !skipped.has(r.id))
    .sort((a, b) => b.after.localeCompare(a.after));            // latest first: Dinner, then earlier missed ones
  if (due.length && st.askOtherExpense && !skipped.has('__other')) due.push({ id: '__other', label: 'Any other expense today?', category: 'Other', other: true });
  return due;
}
async function skipToday(ids) {
  const t = today(); const skips = {};
  for (const [d, v] of Object.entries(S.settings.skips || {})) if (daysBetween(d, t) < 7) skips[d] = v;   // keep only the last week
  skips[t] = [...new Set([...(skips[t] || []), ...ids])];
  S.settings = { ...S.settings, skips };
  await safe(() => store.saveSettings(S.settings));
}
async function runReminders(force) {
  if (S.remindersRunning || $('#dlg').open) return;
  if (!['transactions', 'settings'].every((c) => S.loaded.has(c))) return;
  let queue = dueReminders();
  if (force && !queue.length) queue = [{ id: '__other', label: 'Any other expense today?', category: 'Other', other: true, test: true }];
  if (!queue.length) return;
  S.remindersRunning = true;
  try {
    for (let i = 0; i < queue.length; i++) {
      const r = queue[i];
      const res = await dialog({
        title: r.other ? r.label : `Add ${r.label.toLowerCase()} expense?`,
        sub: r.other ? 'Log anything else you spent on today.' : `It's after ${r.after} and no ${esc(r.label.toLowerCase())} expense is logged today.`,
        body: `<label class="f">Amount (${esc(S.settings.currency)})</label><input name="amount" class="amount-input" type="number" step="0.01" min="0.01" inputmode="decimal" autofocus>
          <label class="f">Category</label><select name="category">${opts(S.settings.expenseCategories, r.category)}</select>
          <label class="f">Note</label><input name="note" value="${r.other ? '' : esc(r.label)}">`,
        buttons: [{ label: 'Skip all today', value: 'skipall', cls: 'ghost', left: true, novalidate: true }, { label: r.other ? 'No more' : 'Skip', value: 'skip', cls: '', novalidate: true }, { label: 'Add', value: 'add', cls: 'primary' }],
        onAction: async (v, f) => {
          if (v !== 'add') return;
          if (!(num(f.elements.amount.value) > 0)) { f.elements.amount.focus(); f.elements.amount.reportValidity(); return false; }
          const data = { type: 'expense', amount: num(f.elements.amount.value), category: f.elements.category.value, note: f.elements.note.value.trim(), date: today(), time: nowHM(), createdAt: Date.now() };
          if (!r.other) data.reminderId = r.id;
          await safe(() => store.add('transactions', data)); afterExpenseAdded(data);
        },
      });
      if (res === 'skipall' || res === 'cancel') { if (!r.test) await skipToday(queue.slice(i).map((x) => x.id)); break; }
      if (res === 'skip') { if (!r.test) await skipToday([r.id]); continue; }
      if (res === 'add' && r.other) { queue.splice(i + 1, 0, r); }   // keep asking "any other?" until "No more"
    }
  } finally { S.remindersRunning = false; }
}

// ------------------------------------------------------------------ CSV
function exportCsv(month) {
  const rows = sortTx(month ? monthTx(month) : S.transactions).reverse();
  const q = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const csv = ['Date,Time,Type,Category,Amount,Note', ...rows.map((t) => [t.date, t.time, t.type, t.category, num(t.amount), t.note].map(q).join(','))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }));
  a.download = `transactions-${month || 'all'}-${today()}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ------------------------------------------------------------------ actions (event delegation)
const byId = (c, id) => S[c].find((x) => x.id === id);
document.addEventListener('click', async (e) => {
  const nav = e.target.closest('[data-view]'); if (nav) { setView(nav.dataset.view); return; }
  const el = e.target.closest('[data-act]'); if (!el) return;
  const { act, id } = el.dataset;
  switch (act) {
    case 'tx-add': return txForm(null, el.dataset.type);
    case 'tx-edit': return txForm(byId('transactions', id));
    case 'goal-add': return goalForm();
    case 'goal-edit': return goalForm(byId('goals', id));
    case 'goal-progress': return goalProgress(byId('goals', id));
    case 'habit-add': return habitForm();
    case 'habit-edit': return habitForm(byId('habits', id));
    case 'habit-toggle': {
      const h = byId('habits', id); const log = { ...(h.log || {}) }; const d = el.dataset.day;
      if (log[d]) delete log[d]; else log[d] = true;
      return safe(() => store.update('habits', id, { log }));
    }
    case 'deadline-add': return deadlineForm();
    case 'deadline-edit': return deadlineForm(byId('deadlines', id));
    case 'deadline-toggle': { const d = byId('deadlines', id); return safe(() => store.update('deadlines', id, { done: !d.done })); }
    case 'csv': return exportCsv(S.month);
    case 'csv-all': return exportCsv();
    case 'go-settings': return setView('settings');
    case 'signout': if (confirm('Sign out?')) await store.signOut(); return;
    case 'rem-test': return runReminders(true);
    case 'rem-add': case 'rem-del': case 'rem-save': {
      const rows = [...document.querySelectorAll('#remList .row')].map((row, i) => ({
        ...S.settings.reminders[i],
        enabled: row.querySelector('[data-f=enabled]').checked, label: row.querySelector('[data-f=label]').value.trim() || 'Expense',
        after: row.querySelector('[data-f=after]').value, category: row.querySelector('[data-f=category]').value,
      }));
      if (act === 'rem-add') { rows.push({ id: 'r' + Date.now().toString(36), label: 'New alert', category: S.settings.expenseCategories[0], after: nowHM(), enabled: true }); S.settings = { ...S.settings, reminders: rows }; return renderSettings(); }
      if (act === 'rem-del') { rows.splice(+el.dataset.i, 1); S.settings = { ...S.settings, reminders: rows }; return renderSettings(); }
      S.settings = { ...S.settings, reminders: rows, askOtherExpense: $('#askOther').checked };
      await safe(() => store.saveSettings(S.settings)); return toast('Alerts saved');
    }
    case 'budget-save': {
      const budgets = {}; document.querySelectorAll('[data-budget]').forEach((i) => { if (num(i.value) > 0) budgets[i.dataset.budget] = num(i.value); });
      S.settings = { ...S.settings, budgets }; await safe(() => store.saveSettings(S.settings)); return toast('Budgets saved');
    }
    case 'cat-save': {
      const split = (s) => [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))];
      const exp = split($('#setExp').value); const inc = split($('#setInc').value);
      if (!exp.length || !inc.length) return toast('Keep at least one category in each list', true);
      S.settings = { ...S.settings, currency: $('#setCurrency').value.trim() || '₹', expenseCategories: exp, incomeCategories: inc };
      await safe(() => store.saveSettings(S.settings)); return toast('Saved');
    }
  }
});
$('#fab').onclick = () => txForm(null, 'expense');

// ------------------------------------------------------------------ boot
function subscribeAll() {
  unsubs.forEach((u) => u && u()); unsubs = []; S.loaded.clear();
  for (const c of COLLECTIONS) unsubs.push(store.subscribe(c, (list) => { S[c] = list; S.loaded.add(c); render(); runReminders(); }));
  unsubs.push(store.subscribe('settings', (s) => {
    S.settings = { ...structuredClone(DEFAULT_SETTINGS), ...(s || {}) };
    S.loaded.add('settings'); if (!$('#view-settings').contains(document.activeElement)) render(); runReminders();
  }));
}

async function boot() {
  S.month = today().slice(0, 7);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  try { store = await createStore(); }
  catch (e) { console.error(e); document.body.innerHTML = `<div class="login"><div class="login-card"><h1>Can't connect</h1><p>Could not load the database. Check your internet connection and Firebase config, then reload.</p><p class="err">${esc(e.message)}</p></div></div>`; return; }
  $('#demoBanner').classList.toggle('hidden', store.mode !== 'demo');
  $('#btnSignIn').onclick = async () => { $('#loginErr').textContent = ''; try { await store.signIn(); } catch (e) { $('#loginErr').textContent = e.message || String(e); } };
  store.onUser((u) => {
    $('#login').classList.toggle('hidden', !!u); $('#app').classList.toggle('hidden', !u);
    if (!u) { unsubs.forEach((x) => x && x()); unsubs = []; return; }
    $('#who').innerHTML = `<span class="name">${esc(u.displayName || u.email || '')}</span>`;
    subscribeAll();
  });
  // Re-check launch alerts when the app comes back to the foreground (e.g. opened again in the evening).
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { render(); runReminders(); } });
}
boot();
