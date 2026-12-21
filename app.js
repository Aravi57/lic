import { cloudStore } from './store.js';
import { readPdf, parseRegister, planImport } from './import.js';
import { iso, daysBetween, dueStatus, nextDueAfterPayment, daysToAnniversary, waNumber, makeBackup, planRestore, MONTHS } from './logic.js';

const app = document.querySelector('#app');
const tabs = document.querySelector('#tabs');
const sheet = document.querySelector('#sheet');
let store, user, data = { clients: [], policies: [] }, search = '';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const money = n => '₹' + Number(n || 0).toLocaleString('en-IN');
const date = s => s ? new Date(s + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '–';
const today = () => iso(new Date());
const client = id => data.clients.find(c => c.id === id);

function toast(text) {
  const t = document.querySelector('#toast');
  // An open dialog sits above the page, so the message has to live inside it.
  (sheet.open ? sheet : document.body).append(t);
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('on'), 4000);
}
const explain = e => e.code === '23505' ? 'That policy number is already saved.' : (e.message || 'Something went wrong. Try again.');

// ---------- start and sign in ----------
async function start() {
  try {
    store = await cloudStore();
    user = await store.user();
    if (!user) return signInScreen();
    data = await store.load();
    tabs.hidden = false;
    render();
  } catch (e) {
    app.innerHTML = `<p class="empty">Could not connect. Check your internet and reload.<br><small>${esc(explain(e))}</small></p>`;
  }
}

function signInScreen() {
  tabs.hidden = true;
  app.innerHTML = `
    <section class="signin">
      <h1>Renewal Book</h1>
      <p>Premium dues and follow-ups for insurance agents.</p>
      <form id="auth">
        <label>Email <input name="email" type="email" autocomplete="email" required></label>
        <label>Password <input name="password" type="password" autocomplete="current-password" minlength="8" required></label>
        <button class="primary" value="in">Sign in</button>
        <button value="up">Create account</button>
      </form>
      <p class="fine">Independent tool. Not made or endorsed by LIC of India.</p>
    </section>`;
  app.querySelector('#auth').onsubmit = async e => {
    e.preventDefault();
    const { email, password } = Object.fromEntries(new FormData(e.target));
    try {
      if (e.submitter?.value === 'up') {
        if (!await store.signUp(email, password)) return toast('Check your email to confirm, then sign in.');
      } else await store.signIn(email, password);
      await start();
    } catch (err) { toast(explain(err)); }
  };
}

// ---------- screens ----------
function contact(c, message) {
  const wa = waNumber(c.phone);
  if (!wa) return '';
  return `<a class="btn" href="tel:+${wa}">Call</a>
    <a class="btn" target="_blank" rel="noopener" href="https://wa.me/${wa}?text=${encodeURIComponent(message)}">WhatsApp</a>`;
}

function dueCard(p) {
  const c = client(p.client_id);
  const n = daysBetween(today(), p.next_due);
  const when = n < 0 ? `${-n} days late` : n === 0 ? 'due today' : `in ${n} days`;
  const message = `Dear ${c.name}, the premium of ${money(p.premium)} for policy ${p.policy_no} ${n < 0 ? 'was' : 'is'} due on ${date(p.next_due)}. Please arrange the payment. Thank you.`;
  return `<article class="card ${dueStatus(p, today())}">
    <header><a href="#client/${esc(c.id)}">${esc(c.name)}</a><strong>${money(p.premium)}</strong></header>
    <p>${esc(p.policy_no)} · ${esc(p.plan || 'Policy')} · ${esc(p.mode)}</p>
    <p class="when">${date(p.next_due)} · ${when}</p>
    <footer>${contact(c, message)}<button data-act="paid" data-id="${esc(p.id)}">Mark paid</button></footer>
  </article>`;
}

function dueScreen() {
  const groups = [
    ['overdue', 'Overdue, in grace period'], ['week', 'Next 7 days'],
    ['month', 'Next 30 days'], ['lapsed', 'Past grace period: check for lapse'],
  ];
  const sorted = [...data.policies].sort((a, b) => String(a.next_due).localeCompare(String(b.next_due)));
  const byStatus = key => sorted.filter(p => dueStatus(p, today()) === key);
  const soon = ['overdue', 'week', 'month'].flatMap(byStatus);
  const html = groups.map(([key, title]) => {
    const list = byStatus(key);
    return list.length ? `<h2>${title} <span>(${list.length})</span></h2>${list.map(dueCard).join('')}` : '';
  }).join('');
  const old = byStatus('old').length;
  return `<h1>Premiums due</h1>
    <p class="summary"><strong>${money(soon.reduce((s, p) => s + Number(p.premium), 0))}</strong> to collect from ${soon.length} ${soon.length === 1 ? 'premium' : 'premiums'}</p>
    ${html || `<p class="empty">${data.clients.length ? 'Nothing due in the next 30 days.' : 'Import your policy register or add a client in the Clients tab.'}</p>`}
    ${old ? `<p class="fine">${old} policies unpaid for more than 5 years are not listed here. You can see them under each client.</p>` : ''}`;
}

function clientRows() {
  const q = search.toLowerCase();
  const list = data.clients
    .filter(c => !q || [c.name, c.phone, ...data.policies.filter(p => p.client_id === c.id).map(p => p.policy_no)].join(' ').toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
  return list.map(c => {
    const count = data.policies.filter(p => p.client_id === c.id).length;
    return `<a class="row" href="#client/${esc(c.id)}"><span>${esc(c.name)}<small>${esc(c.phone || 'No phone')}</small></span><small>${count} ${count === 1 ? 'policy' : 'policies'}</small></a>`;
  }).join('') || `<p class="empty">${search ? 'No match.' : 'No clients yet.'}</p>`;
}

function clientsScreen() {
  return `<div class="top"><h1>Clients</h1><button class="primary" data-act="client">Add client</button></div>
    <div class="actions"><button data-act="import">Import from PDF</button></div>
    <input id="search" type="search" placeholder="Name, phone or policy number" aria-label="Search clients" value="${esc(search)}">
    <div id="rows">${clientRows()}</div>`;
}

function clientScreen(id) {
  const c = client(id);
  if (!c) return `<p class="empty">Client not found.</p>`;
  const policies = data.policies.filter(p => p.client_id === id);
  return `<a class="back" href="#clients">← Clients</a>
    <div class="top"><h1>${esc(c.name)}</h1><button data-act="client" data-id="${esc(id)}">Edit</button></div>
    <p>${esc(c.phone || 'No phone')}${c.dob ? ` · born ${date(c.dob)}` : ''}</p>
    ${c.address ? `<p>${esc(c.address)}</p>` : ''}${c.notes ? `<p class="notes">${esc(c.notes)}</p>` : ''}
    <div class="actions">${contact(c, `Dear ${c.name}, `)}</div>
    <div class="top"><h2>Policies</h2><button class="primary" data-act="policy" data-client="${esc(id)}">Add policy</button></div>
    ${policies.map(p => `<article class="card">
      <header><span>${esc(p.policy_no)}</span><strong>${money(p.premium)}</strong></header>
      <p>${esc(p.plan || 'Policy')} · ${esc(p.mode)}${p.sum_assured ? ` · sum assured ${money(p.sum_assured)}` : ''}${p.closed ? ' · closed' : ''}</p>
      <p>Started ${date(p.start_date)} · next due ${date(p.next_due)} · matures ${date(p.maturity_date)}</p>
      <footer><button data-act="policy" data-client="${esc(id)}" data-id="${esc(p.id)}">Edit</button></footer>
    </article>`).join('') || '<p class="empty">No policies yet.</p>'}`;
}

function datesScreen() {
  const birthdays = data.clients.filter(c => c.dob)
    .map(c => ({ c, days: daysToAnniversary(c.dob, today()) }))
    .filter(x => x.days <= 30).sort((a, b) => a.days - b.days);
  const maturing = data.policies.filter(p => !p.closed && p.maturity_date)
    .map(p => ({ p, c: client(p.client_id), days: daysBetween(today(), p.maturity_date) }))
    .filter(x => x.days >= 0 && x.days <= 90).sort((a, b) => a.days - b.days);
  const card = (c, line, message) => `<article class="card"><header><a href="#client/${esc(c.id)}">${esc(c.name)}</a></header>
    <p>${line}</p><footer>${contact(c, message)}</footer></article>`;
  return `<h1>Dates</h1>
    <h2>Birthdays, next 30 days</h2>
    ${birthdays.map(({ c, days }) => card(c, days === 0 ? 'Today' : `In ${days} days`, `Dear ${c.name}, wishing you a very happy birthday!`)).join('') || '<p class="empty">None coming up.</p>'}
    <h2>Maturities, next 90 days</h2>
    ${maturing.map(({ p, c }) => card(c, `${esc(p.policy_no)} matures ${date(p.maturity_date)}`, `Dear ${c.name}, your policy ${p.policy_no} matures on ${date(p.maturity_date)}. Let us get the documents ready.`)).join('') || '<p class="empty">None coming up.</p>'}`;
}

function render() {
  const [view, id] = location.hash.slice(1).split('/');
  const screen = { clients: clientsScreen, client: clientScreen, dates: datesScreen }[view] ?? dueScreen;
  app.innerHTML = screen(id) + `<p class="account">${esc(user.email)}
    <button class="link" data-act="out">Sign out</button></p>
    <div class="actions"><button data-act="backup">Download backup</button><button data-act="restore">Restore backup</button></div>
    <input id="file" type="file" accept=".json,application/json" hidden>
    <input id="pdf" type="file" accept=".pdf,application/pdf" hidden>`;
  const current = view === 'client' ? 'clients' : ['clients', 'dates'].includes(view) ? view : 'due';
  for (const a of tabs.children) a.toggleAttribute('aria-current', a.hash === '#' + current);
}

// ---------- forms ----------
const field = (label, name, value, attrs = '') => `<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;

function openForm(kind, title, fields, base, after) {
  sheet.innerHTML = `<form><h2>${title}</h2>${fields}
    <div class="actions"><button class="primary">Save</button><button type="button" data-act="close">Cancel</button>
    ${base.id ? '<button type="button" class="danger" data-delete>Delete</button>' : ''}</div></form>`;
  sheet.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const save = e.target.querySelector('.primary');
    const values = Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, v.trim() || null]));
    if (e.target.elements.closed) values.closed = e.target.elements.closed.checked;
    save.disabled = true; // a double tap must not add the client twice
    try {
      const row = await store.save(kind, { ...(base.id && { id: base.id }), ...after(values) });
      data = await store.load();
      sheet.close();
      if (kind === 'clients' && !base.id) location.hash = 'client/' + row.id;
      render();
    } catch (err) { save.disabled = false; toast(explain(err)); }
  };
  sheet.querySelector('[data-delete]')?.addEventListener('click', async () => {
    const what = kind === 'clients' ? 'this client and all their policies' : 'this policy';
    if (!confirm(`Delete ${what}? This cannot be undone.`)) return;
    try {
      await store.remove(kind, base.id);
      data = await store.load();
      sheet.close();
      if (kind === 'clients') location.hash = 'clients';
      render();
    } catch (err) { toast(explain(err)); }
  });
  sheet.showModal();
}

function clientForm(c = {}) {
  openForm('clients', c.id ? 'Edit client' : 'Add client',
    field('Name', 'name', c.name, 'required pattern=".*\\S.*"') +
    field('Mobile number', 'phone', c.phone, 'type="tel"') +
    field('Date of birth', 'dob', c.dob, 'type="date"') +
    field('Address', 'address', c.address) +
    field('Notes', 'notes', c.notes), c, v => v);
}

function policyForm(clientId, p = {}) {
  openForm('policies', p.id ? 'Edit policy' : 'Add policy',
    field('Policy number', 'policy_no', p.policy_no, 'required pattern=".*\\S.*"') +
    field('Plan name', 'plan', p.plan) +
    field('Premium (₹)', 'premium', p.premium, 'type="number" min="0" step="0.01" required') +
    `<label>Paid<select name="mode">${Object.keys(MONTHS).map(m => `<option ${m === (p.mode || 'yearly') ? 'selected' : ''}>${m}</option>`).join('')}</select></label>` +
    field('Sum assured (₹)', 'sum_assured', p.sum_assured, 'type="number" min="0"') +
    field('Start date', 'start_date', p.start_date, 'type="date" required') +
    field('Next premium due', 'next_due', p.next_due, 'type="date"') +
    field('Maturity date', 'maturity_date', p.maturity_date, 'type="date"') +
    `<label class="check"><input type="checkbox" name="closed" ${p.closed ? 'checked' : ''}> Closed (matured, surrendered or claimed)</label>`,
    p, v => ({ ...v, client_id: clientId, next_due: v.mode === 'single' ? null : v.next_due || (p.id ? null : v.start_date) }));
}

// ---------- backup and restore ----------
function downloadBackup() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(makeBackup(data), null, 2)], { type: 'application/json' }));
  a.download = `lic-backup-${today()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast(`Backup of ${data.clients.length} clients and ${data.policies.length} policies downloaded.`);
}

async function restoreBackup(file) {
  try {
    let backup;
    try { backup = JSON.parse(await file.text()); } catch { throw new Error('That file is not a backup.'); }
    data = await store.load(); // match against what is saved right now
    const plan = planRestore(backup, data);
    if (!confirm(`Restore this backup? ${plan.added} records will be added and ${plan.updated} existing ones replaced with the backup's details. Nothing is deleted.`)) return;
    try { await store.restore(plan); } finally { data = await store.load(); render(); }
    toast('Backup restored.');
  } catch (err) { toast(explain(err)); }
}

// ---------- import from PDF ----------
async function importPdf(file) {
  try {
    toast('Reading the PDF…');
    const register = parseRegister(await readPdf(file));
    data = await store.load(); // match against what is saved right now
    const plan = planImport(register.rows, data);
    if (data.clients.length) downloadBackup();
    try { await store.restore(plan); } finally { data = await store.load(); render(); }
    showImportResult(register, plan);
  } catch (err) { toast(explain(err)); }
}

function showImportResult({ rows, skipped, totalPremium }, plan) {
  const problems = [...skipped, ...plan.duplicates];
  const read = rows.reduce((sum, r) => sum + r.premium, 0);
  const check = totalPremium === null ? ''
    : read === totalPremium ? `Premiums read add up to the PDF's total, ${money(read)}.`
    : `Check the data: premiums read total ${money(read)}, but the PDF says ${money(totalPremium)}.`;
  sheet.innerHTML = `<h2>Import finished</h2>
    <p>${plan.added.clients} new clients, ${plan.added.policies} new policies, ${plan.updated} policies updated.</p>
    <p>${check}</p>
    ${problems.length ? `<p>${problems.length} rows skipped:</p><ul>${problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : '<p>No rows skipped.</p>'}
    <div class="actions"><button class="primary" data-act="close">Done</button></div>`;
  sheet.showModal();
}

// ---------- events ----------
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act, id } = el.dataset;
  try {
    if (act === 'close') sheet.close();
    if (act === 'backup') { data = await store.load(); downloadBackup(); }
    if (act === 'restore') document.querySelector('#file').click();
    if (act === 'import') document.querySelector('#pdf').click();
    if (act === 'out') {
      await store.signOut();
      history.replaceState(null, '', location.pathname);
      data = { clients: [], policies: [] };
      user = null;
      search = '';
      await start();
    }
    if (act === 'client') clientForm(client(id));
    if (act === 'policy') policyForm(el.dataset.client, data.policies.find(p => p.id === id));
    if (act === 'paid') {
      const p = data.policies.find(p => p.id === id);
      const next = nextDueAfterPayment(p);
      const after = next ? `Next due: ${date(next)}.` : 'No further premiums.';
      if (!confirm(`Premium of ${money(p.premium)} for ${p.policy_no} paid? ${after}`)) return;
      el.disabled = true;
      await store.save('policies', { ...p, next_due: next });
      data = await store.load();
      render();
      toast('Marked paid.');
    }
  } catch (err) { el.disabled = false; toast(explain(err)); }
});
document.addEventListener('input', e => {
  if (e.target.id !== 'search') return;
  search = e.target.value;
  document.querySelector('#rows').innerHTML = clientRows();
});
document.addEventListener('change', e => {
  const handler = { file: restoreBackup, pdf: importPdf }[e.target.id];
  if (!handler || !e.target.files[0]) return;
  handler(e.target.files[0]);
  e.target.value = ''; // so the same file can be chosen again
});
addEventListener('hashchange', () => user && render());

start();
