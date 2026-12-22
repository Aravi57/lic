import { cloudStore } from './store.js';
import { readPdf, parseRegister, planImport, readHeading, classify, policyNumbers, planStatus, parseCommission, planCommission, parseDueList, planDue, REPORTS } from './import.js';
import { PLANS, quote } from './calc.js';
import { iso, daysBetween, dueStatus, inForce, report, premiumsDone, CLAIMS, endsPolicy, withCommission, commissionIn, commissionMonths, withReminder, remindersAbout, remindedThisWeek, nextDueAfterPayment, daysToAnniversary, waNumber, makeBackup, planRestore, MONTHS } from './logic.js';

const app = document.querySelector('#app');
const bar = document.querySelector('#bar');
const tabs = document.querySelector('#tabs');
const sheet = document.querySelector('#sheet');
let store, user, data = { clients: [], policies: [] }, search = '';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const money = n => '₹' + Number(n || 0).toLocaleString('en-IN', Number.isInteger(Number(n || 0)) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = s => s ? new Date(s + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '–';
const today = () => iso(new Date());
const client = id => data.clients.find(c => c.id === id);
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const profile = () => user?.user_metadata?.lic_profile ?? {};
const initials = name => name.split(/[\s.]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
// Added under every WhatsApp message, so the client knows who sent it.
const signature = () => {
  const { name, phone } = profile();
  return name ? `\n\n- ${name}${phone ? `, ${phone}` : ''}` : '';
};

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
    store ??= await cloudStore();
    user = await store.user();
    if (!user) return signInScreen();
    if (store.recovery) return newPasswordScreen();
    data = await store.load();
    bar.hidden = tabs.hidden = false;
    render();
  } catch (e) {
    app.innerHTML = `<p class="empty">Could not connect. Check your internet and reload.<br><small>${esc(explain(e))}</small></p>`;
  }
}

const authShell = body => `<section class="signin">
  <img src="icon.svg" alt="" width="56" height="56">
  <h1>Renewal Book</h1>
  <p class="muted">Premium dues and follow-ups for insurance agents.</p>
  <div class="panel">${body}</div>
  <p class="fine">Independent tool. Not made or endorsed by LIC of India.</p>
</section>`;

function signInScreen() {
  bar.hidden = tabs.hidden = true;
  app.innerHTML = authShell(`
    <form id="auth">
      <label>Email <input name="email" type="email" autocomplete="email" required></label>
      <label>Password <input name="password" type="password" autocomplete="current-password" minlength="8" required></label>
      <button class="primary" value="in">Sign in</button>
      <button value="up">Create account</button>
      <p class="fine">Forgot your password? Contact the person who gave you this app.</p>
    </form>`);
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

function newPasswordScreen() {
  bar.hidden = tabs.hidden = true;
  app.innerHTML = authShell(`
    <form id="auth">
      <label>New password <input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
      <button class="primary">Save password</button>
    </form>`);
  app.querySelector('#auth').onsubmit = async e => {
    e.preventDefault();
    try {
      await store.changePassword(new FormData(e.target).get('password'));
      store.recovery = false;
      await start();
      toast('Password changed.');
    } catch (err) { toast(explain(err)); }
  };
}

// ---------- screens ----------
// With a policy and the date the message is about, tapping either button is noted as a reminder.
function contact(c, message, p, about) {
  const wa = waNumber(c.phone);
  if (!wa) return '';
  const note = how => p ? `data-remind="${how}" data-id="${esc(p.id)}" data-about="${esc(about)}"` : '';
  return `<a class="btn" ${note('call')} href="tel:+${wa}">Call</a>
    <a class="btn wa" ${note('whatsapp')} target="_blank" rel="noopener" href="https://wa.me/${wa}?text=${encodeURIComponent(message + signature())}">WhatsApp</a>`;
}

const HOW = { whatsapp: 'WhatsApp', call: 'Call' };
const ago = day => { const n = daysBetween(day, today()); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n < 30 ? `${n} days ago` : `on ${date(day)}`; };
function reminderLine(p, about) {
  const list = remindersAbout(p, about), last = list.at(-1);
  if (!last) return '';
  return `<p class="reminded"><span>${last.how === 'call' ? 'Called' : 'WhatsApp opened'} ${ago(last.date)}${list.length > 1 ? ` · ${list.length} reminders` : ''}</span>
    ${last.date === today() ? `<button class="link" data-act="unremind" data-id="${esc(p.id)}" data-index="${p.reminders.lastIndexOf(last)}">Undo</button>` : ''}</p>`;
}

// Hides policies already reminded in the last 7 days, on the lists worth chasing.
let onlyUnreminded = false;
const needsReminder = p => !remindedThisWeek(p, p.next_due, today());
const chase = list => onlyUnreminded ? list.filter(needsReminder) : list;
const chaseToggle = list => list.length ? `<label class="check chase"><input type="checkbox" id="chase" ${onlyUnreminded ? 'checked' : ''}> Show only not reminded in 7 days (${list.filter(needsReminder).length} of ${list.length})</label>` : '';
const chaseCards = (list, none) => chase(list).map(dueCard).join('') || `<p class="empty">${list.length ? 'Everyone here was reminded in the last 7 days.' : none}</p>`;

const who = (c, line) => `<a class="person" href="#client/${esc(c.id)}">
  <span class="avatar" aria-hidden="true">${esc(initials(c.name))}</span>
  <span><b>${esc(c.name)}</b><small>${line}</small></span></a>`;

function dueCard(p) {
  const c = client(p.client_id);
  const n = daysBetween(today(), p.next_due);
  const status = dueStatus(p, today());
  const stopped = status === 'lapsed' || status === 'paidup';
  const when = status === 'paidup' ? 'Paid up' : status === 'lapsed' ? 'Lapsed' : n < 0 ? `${plural(-n, 'day')} late` : n === 0 ? 'Due today' : `In ${plural(n, 'day')}`;
  const message = status === 'paidup'
    ? `Dear ${c.name}, your policy ${p.policy_no} is paid up, with premiums unpaid since ${date(p.next_due)}. Please contact me about its value.`
    : status === 'lapsed'
    ? `Dear ${c.name}, your policy ${p.policy_no} has lapsed. Please contact me about reviving it.`
    : `Dear ${c.name}, the premium of ${money(p.premium)} for policy ${p.policy_no} ${n < 0 ? 'was' : 'is'} due on ${date(p.next_due)}. Please arrange the payment. Thank you.`;
  return `<article class="card ${status}">
    <div class="split">${who(c, `${esc(p.policy_no)} · ${esc(p.mode)}`)}<strong class="amount">${money(p.premium)}</strong></div>
    <p class="meta"><span class="badge">${when}</span> ${stopped ? unpaid(p) : date(p.next_due)}${p.plan ? ` · plan ${esc(p.plan)}` : ''}</p>
    ${reminderLine(p, p.next_due)}
    <footer>${contact(c, message, p, p.next_due)}${status === 'paidup' ? '' : `<button class="soft" data-act="paid" data-id="${esc(p.id)}">Mark paid</button>`}</footer>
  </article>`;
}

function dueScreen() {
  const sorted = [...data.policies].sort((a, b) => String(a.next_due).localeCompare(String(b.next_due)));
  const byStatus = key => sorted.filter(p => dueStatus(p, today()) === key);
  const lists = Object.fromEntries(['overdue', 'week', 'month', 'late', 'lapsed', 'paidup'].map(k => [k, byStatus(k)]));
  const soon = [...lists.overdue, ...lists.week, ...lists.month];
  const first = profile().name?.split(' ')[0];
  const group = (key, title) => chase(lists[key]).length ? `<h2>${title}</h2>${chase(lists[key]).map(dueCard).join('')}` : '';
  return `<h1>${first ? `Hello, ${esc(first)}` : 'Premiums due'}</h1>
    ${first ? '' : '<a class="notice" href="#settings">Add your name in Settings. It will sign your WhatsApp messages.</a>'}
    <div class="stats"><a class="stat inforce" href="#inforce"><strong>${data.policies.filter(p => inForce(p, today())).length}</strong>In force ›</a>
      <a class="stat late" href="#late"><strong>${lists.late.length}</strong>Late ›</a>
      <a class="stat lapsed" href="#lapsed"><strong>${lists.lapsed.length}</strong>Lapsed ›</a>
      <a class="stat paidup" href="#paidup"><strong>${lists.paidup.length}</strong>Paid up ›</a>
      <a class="stat maturing" href="#maturing"><strong>${maturingWithin(90).length}</strong>Maturing in 3 months ›</a></div>
    ${birthdaySection()}
    ${data.clients.length ? '' : '<div class="panel center"><p>No clients yet.</p><a class="btn primary" href="#settings">Import your policy register</a></div>'}
    ${chaseToggle(soon)}
    ${group('overdue', 'Overdue, in grace period')}${group('week', 'Next 7 days')}${group('month', 'Next 30 days')}
    ${data.clients.length && !chase(soon).length ? `<p class="empty">${soon.length ? 'Everyone here was reminded in the last 7 days.' : 'Nothing due in the next 30 days.'}</p>` : ''}`;
}

function lateScreen() {
  const list = data.policies.filter(p => dueStatus(p, today()) === 'late').sort((a, b) => String(b.next_due).localeCompare(String(a.next_due)));
  return `<a class="back" href="#due">← Due</a>
    <h1>Late policies <span class="muted">${list.length}</span></h1>
    <p class="muted">The grace period is over, but they have not lapsed yet. Most recently due first.</p>
    ${chaseToggle(list)}${chaseCards(list, 'No late policies.')}`;
}

// Most recently lapsed first: those are the easiest to revive.
function lapsedScreen() {
  const list = data.policies.filter(p => dueStatus(p, today()) === 'lapsed').sort((a, b) => String(b.next_due).localeCompare(String(a.next_due)));
  return `<a class="back" href="#due">← Due</a>
    <h1>Lapsed policies <span class="muted">${list.length}</span></h1>
    <p class="muted">Premium unpaid for 6 months to 5 years. These can still be revived.</p>
    ${chaseToggle(list)}${chaseCards(list, 'No lapsed policies.')}`;
}

function paidupScreen() {
  const list = data.policies.filter(p => dueStatus(p, today()) === 'paidup').sort((a, b) => String(b.next_due).localeCompare(String(a.next_due)));
  return `<a class="back" href="#due">← Due</a>
    <h1>Paid up policies <span class="muted">${list.length}</span></h1>
    <p class="muted">Premium unpaid for 5 years or more from the due date.</p>
    ${chaseToggle(list)}${chaseCards(list, 'No paid up policies.')}`;
}

const unpaid = p => p.lapsed_on ? `Listed as lapsed on ${date(p.lapsed_on)}` : `Unpaid since ${date(p.next_due)}`;

// A policy in a list: who, what, and where it stands.
function listCard(p, month) {
  const c = client(p.client_id);
  const status = dueStatus(p, today());
  const note = p.claims?.length ? p.claims.map(x => CLAIMS[x.type]).join(', ')
    : status === 'matured' ? `Matured ${date(p.maturity_date)}`
    : status === 'lapsed' || status === 'paidup' ? unpaid(p)
    : p.next_due && !premiumsDone(p) ? `Next due ${date(p.next_due)}` : 'No premium due';
  return `<article class="card">
    <div class="split">${who(c, `${esc(p.policy_no)} · ${esc(p.mode)}`)}<strong class="amount">${money(p.premium)}</strong></div>
    <p class="meta">${month ? `Commission ${money(commissionIn(p, month))} · ` : ''}${note}${p.plan ? ` · plan ${esc(p.plan)}` : ''}</p>
    <footer>${contact(c, `Dear ${c.name}, `)}</footer>
  </article>`;
}

const byName = policies => [...policies].sort((a, b) => client(a.client_id).name.localeCompare(client(b.client_id).name));

function inforceScreen() {
  const list = byName(data.policies.filter(p => inForce(p, today())));
  return `<a class="back" href="#due">← Due</a>
    <h1>In force <span class="muted">${list.length}</span></h1>
    <p class="muted">Policies that are not claimed, matured, lapsed or paid up.</p>
    ${list.map(p => listCard(p)).join('') || '<p class="empty">No policies in force.</p>'}`;
}

// Opened from an item on the Reports page: #list/<group>/<item>
function listScreen(group, item = '') {
  const key = decodeURIComponent(item);
  const list = byName(report(data.policies, today()).lists[`${group}/${key}`] ?? []);
  const title = group === 'commission' ? `Commission, ${monthName(key, { month: 'short', year: 'numeric' })}`
    : group === 'months' ? `Premium due in ${monthName(key, { month: 'short', year: 'numeric' })}`
    : group === 'years' ? `Started in ${fy(Number(key))}`
    : group === 'modes' ? `${capital(key)} premiums` : key;
  return `<a class="back" href="#reports">← Reports</a>
    <h1>${esc(title)} <span class="muted">${list.length}</span></h1>
    ${list.map(p => listCard(p, group === 'commission' ? key : undefined)).join('') || '<p class="empty">No policies here.</p>'}`;
}

function policyState(p) {
  const status = dueStatus(p, today());
  if (status === 'matured') return { status, badge: 'Matured', note: `Matured on ${date(p.maturity_date)}. Check that the maturity claim has been settled.` };
  if (status === 'lapsed') return { status, badge: 'Lapsed', note: `${unpaid(p)}. It may still be revived.` };
  if (status === 'paidup') return { status, badge: 'Paid up', note: `Premium unpaid since ${date(p.next_due)}, more than 5 years.` };
  return { status: '', badge: p.closed ? 'Closed' : '', note: '' };
}

function clientRows() {
  const q = search.toLowerCase();
  const numbers = new Map();
  for (const p of data.policies) {
    if (!numbers.has(p.client_id)) numbers.set(p.client_id, []);
    numbers.get(p.client_id).push(p.policy_no);
  }
  const list = data.clients
    .filter(c => !q || [c.name, c.phone, ...(numbers.get(c.id) ?? [])].join(' ').toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
  return list.map(c => `<div class="row">${who(c, esc(c.phone || 'No phone'))}<small class="count">${plural(numbers.get(c.id)?.length ?? 0, 'policy', 'policies')}</small></div>`).join('')
    || `<p class="empty">${search ? 'No match.' : 'No clients yet.'}</p>`;
}

function clientsScreen() {
  return `<div class="split"><h1>Clients <span class="muted">${data.clients.length}</span></h1><button class="primary" data-act="client">Add client</button></div>
    <input id="search" type="search" placeholder="Search name, phone or policy number" aria-label="Search clients" value="${esc(search)}">
    <div id="rows">${clientRows()}</div>`;
}

function clientScreen(id) {
  const c = client(id);
  if (!c) return `<p class="empty">Client not found.</p>`;
  const policies = data.policies.filter(p => p.client_id === id);
  const detail = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  return `<a class="back" href="#clients">← Clients</a>
    <section class="panel">
      <div class="split">
        <div class="person"><span class="avatar big" aria-hidden="true">${esc(initials(c.name))}</span>
          <span><h1>${esc(c.name)}</h1><small>${esc(c.phone || 'No phone')}${c.dob ? ` · born ${date(c.dob)}` : ''}</small></span></div>
        <button data-act="client" data-id="${esc(id)}">Edit</button>
      </div>
      ${c.address ? `<p>${esc(c.address)}</p>` : ''}${c.notes ? `<p class="notes">${esc(c.notes)}</p>` : ''}
      <div class="actions">${contact(c, `Dear ${c.name}, `)}</div>
    </section>
    <div class="split"><h2>Policies</h2><button class="primary" data-act="policy" data-client="${esc(id)}">Add policy</button></div>
    ${policies.map(p => { const state = policyState(p); return `<article class="card ${state.status}">
      <div class="split"><b>${esc(p.policy_no)}${state.badge ? ` <span class="badge">${state.badge}</span>` : ''}</b><strong class="amount">${money(p.premium)}</strong></div>
      ${state.note ? `<p class="meta">${state.note}</p>` : ''}
      <dl>${detail('Plan', esc(p.plan || '–'))}${detail('Paid', esc(p.mode))}${detail('Sum assured', p.sum_assured ? money(p.sum_assured) : '–')}
        ${detail('Started', date(p.start_date))}${detail('Next due', date(p.next_due))}${detail('Matures', date(p.maturity_date))}</dl>
      ${(p.claims ?? []).map((claim, i) => `<p class="claim"><span><b>${esc(CLAIMS[claim.type] ?? 'Claim')}</b> · ${date(claim.date)}</span>
        <button class="link" data-act="unclaim" data-id="${esc(p.id)}" data-index="${i}">Remove</button></p>`).join('')}
      ${commissionLines(p)}${reminderHistory(p)}
      <footer>${p.claims?.length ? '' : `<button class="soft" data-act="claim" data-id="${esc(p.id)}">Claim</button>`}<button data-act="commission" data-id="${esc(p.id)}">Commission</button><button data-act="policy" data-client="${esc(id)}" data-id="${esc(p.id)}">Edit</button></footer>
    </article>`; }).join('') || '<p class="empty">No policies yet.</p>'}`;
}

// Open policies reaching maturity from today, soonest first.
const maturingWithin = days => data.policies.filter(p => !p.closed && p.maturity_date)
  .map(p => ({ p, c: client(p.client_id), days: daysBetween(today(), p.maturity_date) }))
  .filter(x => x.days >= 0 && x.days <= days).sort((a, b) => a.days - b.days);

function maturityCard({ p, c, days }) {
  const lapsed = dueStatus(p, today()) === 'lapsed';
  const message = `Dear ${c.name}, your policy ${p.policy_no} matures on ${date(p.maturity_date)}. Let us get the documents ready.`;
  return `<article class="card ${lapsed ? 'lapsed' : 'matured'}">
    <div class="split">${who(c, esc(p.policy_no))}<strong class="amount">${p.sum_assured ? `${money(p.sum_assured)}<small>sum assured</small>` : ''}</strong></div>
    <p class="meta"><span class="badge">${days === 0 ? 'Today' : `In ${plural(days, 'day')}`}</span> Matures ${date(p.maturity_date)}${lapsed ? ' · lapsed, check before calling' : ''}</p>
    ${reminderLine(p, p.maturity_date)}
    <footer>${contact(c, message, p, p.maturity_date)}</footer>
  </article>`;
}

function maturingScreen() {
  const list = maturingWithin(90);
  return `<a class="back" href="#due">← Due</a>
    <h1>Maturing soon <span class="muted">${list.length}</span></h1>
    <p class="muted">Policies maturing in the next 3 months.</p>
    ${list.map(maturityCard).join('') || '<p class="empty">No policies mature in the next 3 months.</p>'}`;
}

// ---------- reports ----------
// One series per chart, so one colour and no legend. Tap or hover a column for its figure.
const fy = year => `${year}-${String(year + 1).slice(2)}`;
const monthName = (month, options) => new Date(month + '-01T00:00').toLocaleDateString('en-IN', options);
const capital = word => word.charAt(0).toUpperCase() + word.slice(1);
const listLink = (group, item) => `#list/${group}/${encodeURIComponent(item)}`;
const readout = (tip, href) => `${esc(tip)}${href ? ` <a href="${href}">See list ›</a>` : ''}`;

function columns(title, note, points, format) {
  const max = Math.max(...points.map(p => p.value), 1);
  const peak = points.reduce((a, b) => (b.value > a.value ? b : a));
  const tip = p => `${p.name}: ${format(p.value)}${p.extra ? `, ${p.extra}` : ''}`;
  return `<section class="panel chart"><b>${title}</b><p class="fine">${note}</p>
    <output>${readout(tip(peak), peak.value ? peak.href : '')}</output>
    <div class="columns">${points.map(p => `<button type="button" data-tip="${esc(tip(p))}" data-href="${p.value ? p.href : ''}" aria-label="${esc(tip(p))}">
      <span class="plot"><i style="height:${p.value ? Math.max(2, 100 * p.value / max) : 0}%"></i></span><small>${p.label}</small></button>`).join('')}</div>
    <details class="numbers"><summary>Show numbers</summary><table><tbody>${points.map(p => `<tr><td>${p.name}</td><td>${format(p.value)}</td></tr>`).join('')}</tbody></table></details>
  </section>`;
}

function bars(title, note, rows, format = String) {
  if (!rows.length) return '';
  const max = Math.max(...rows.map(r => r[1]), 1);
  // A row with a link opens the list behind it.
  const row = ([label, value, href]) => {
    const tag = href && value ? 'a' : 'div';
    return `<${tag} class="bar"${tag === 'a' ? ` href="${href}"` : ''}><span>${esc(label)}${tag === 'a' ? ' ›' : ''}</span><strong>${format(value)}</strong><i style="width:${value ? Math.max(1, 100 * value / max) : 0}%"></i></${tag}>`;
  };
  return `<section class="panel chart"><b>${title}</b><p class="fine">${note}</p>
    ${rows.map(row).join('')}
  </section>`;
}

function commissionReport(c) {
  if (!c.any) return '<section class="panel"><b>Commission</b><p class="fine">Nothing recorded yet. Open a policy and tap Commission.</p></section>';
  const name = m => monthName(m.month, { month: 'short', year: 'numeric' });
  return `<section class="panel"><b>Commission</b><dl class="figures"><div><dt>This financial year</dt><dd>${money(c.year)}</dd></div>
      <div><dt>This month</dt><dd>${money(c.months.at(-1).amount)}</dd></div></dl></section>
    ${columns('Commission by month', 'Last 12 months, as recorded here.',
      c.months.map(m => ({ label: monthName(m.month, { month: 'narrow' }), name: name(m), value: m.amount, extra: plural(m.count, 'policy', 'policies'), href: listLink('commission', m.month) })), money)}`;
}

function reportsScreen() {
  if (!data.policies.length) return '<h1>Reports</h1><p class="empty">Reports appear once you have policies. Import your register in Settings.</p>';
  const r = report(data.policies, today());
  const [now] = r.years;
  const figure = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  const cases = n => plural(n, 'premium');
  const years = [...r.years].reverse();
  const plans = r.plans.length > 7 ? [...r.plans.slice(0, 6), ['Other plans', r.plans.slice(6).reduce((s, x) => s + x[1], 0)]] : r.plans;
  return `<h1>Reports</h1>
    <section class="panel">
      <b>This financial year, ${fy(now.year)}</b>
      <dl class="figures">${figure('New policies', now.policies)}${figure('New annual premium', money(now.premium))}${figure('New sum assured', money(now.sumAssured))}</dl>
    </section>
    <section class="panel">
      <b>Business in force</b>
      <dl class="figures">${figure('Premium a year', money(r.yearlyPremium))}${figure('Sum assured', money(r.sumAssured))}${figure('Clients', r.clients)}${figure('Policies retained', r.retention === null ? '–' : `${r.retention}%`)}</dl>
    </section>
    ${commissionReport(r.commission)}
    ${columns('Premium falling due', 'Next 12 months, from policies in force. Overdue amounts from earlier months are not included.',
      r.months.map(m => ({ label: monthName(m.month, { month: 'narrow' }), name: monthName(m.month, { month: 'short', year: 'numeric' }), value: m.premium, extra: cases(m.count), href: listLink('months', m.month) })), money)}
    ${columns('New annual premium', 'By financial year of the start date, last 10 years.',
      years.map(y => ({ label: String(y.year).slice(2), name: fy(y.year), value: y.premium, href: listLink('years', y.year) })), money)}
    ${columns('New policies', 'By financial year of the start date, last 10 years.',
      years.map(y => ({ label: String(y.year).slice(2), name: fy(y.year), value: y.policies, href: listLink('years', y.year) })), v => plural(v, 'policy', 'policies'))}
    ${bars('Where your policies stand', `All ${data.policies.length} policies saved here. A policy with an SB claim keeps running, so it is counted twice.`, r.states.map(([label, n]) => [label, n, listLink('states', label)]))}
    ${bars('How premiums are paid', 'Policies in force.', r.modes.map(([mode, n]) => [capital(mode), n, listLink('modes', mode)]))}
    ${bars('Plans you sell most', 'Policies in force, by plan number.', plans.map(([label, n]) => [label, n, listLink('plans', label)]))}
    ${bars('Top clients', 'Premium a year on policies in force.', r.topClients.map(([id, v]) => [client(id)?.name ?? 'Unknown', v, `#client/${esc(id)}`]), money)}
    <p class="fine">Worked out from the policies saved here, not from LIC's records. Single premiums count once in new business. Policies retained is in force against lapsed and paid up.</p>`;
}

// Birthdays used to live on the Dates tab.
function birthdaySection() {
  const list = data.clients.filter(c => c.dob).map(c => ({ c, days: daysToAnniversary(c.dob, today()) }))
    .filter(x => x.days <= 7).sort((a, b) => a.days - b.days);
  return list.length ? `<h2>Birthdays, next 7 days</h2>${list.map(({ c, days }) => `<article class="card">${who(c, days === 0 ? 'Today' : `In ${plural(days, 'day')}`)}
    <footer>${contact(c, `Dear ${c.name}, wishing you a very happy birthday!`)}</footer></article>`).join('')}` : '';
}

const field = (label, name, value, attrs = '') => `<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;

// ---------- calculator ----------
let calc = { plan: '715', age: '30', term: '25', sum: '500000', mode: 'yearly', premium: '', bonus: '', fab: '' };
const calcQuote = () => quote({
  plan: calc.plan, mode: calc.mode, age: Number(calc.age || NaN), term: Number(calc.term || NaN), sum: Number(calc.sum),
  premium: Number(calc.premium) || undefined, bonus: calc.bonus === '' ? undefined : Number(calc.bonus), fab: Number(calc.fab) || 0,
});
const whole = n => money(Math.round(n));
const options = (list, chosen) => list.map(([value, text]) => `<option value="${value}" ${String(value) === String(chosen) ? 'selected' : ''}>${text}</option>`).join('');

function calculatorScreen() {
  const p = PLANS[calc.plan];
  const term = p.paying
    ? `<label>${p.wholeLife ? 'Pay premiums for' : 'Term'}<select name="term">${options(Object.entries(p.paying).map(([t, pay]) => [t, p.wholeLife ? `${t} years` : `${t} years, pay for ${pay}`]), calc.term)}</select></label>`
    : field('Term (years)', 'term', calc.term, `type="number" inputmode="numeric" min="${p.terms[0]}" max="${p.terms[1]}"`);
  return `<h1>Calculator</h1>
    <form class="panel" id="calc">
      <label>Plan<select name="plan">${options(Object.entries(PLANS).map(([no, x]) => [no, `${x.name} (${no})`]), calc.plan)}</select></label>
      <div class="pair">${field('Age', 'age', calc.age, 'type="number" inputmode="numeric" min="1" max="65"')}${term}</div>
      <div class="pair">${field('Sum assured (₹)', 'sum', calc.sum, 'type="number" inputmode="numeric" min="200000" step="5000"')}
      <label>Paid<select name="mode">${options(['yearly', 'half-yearly', 'quarterly', 'monthly'].map(m => [m, m]), calc.mode)}</select></label></div>
      <details ${calc.premium || calc.bonus || calc.fab ? 'open' : ''}><summary>Change premium or bonus</summary>
        ${field('Exact premium from LIC (₹)', 'premium', calc.premium, 'type="number" inputmode="decimal" min="0" step="any" placeholder="Leave empty to use the calculated one"')}
        ${field('Yearly bonus per ₹1,000 sum assured', 'bonus', calc.bonus, 'type="number" inputmode="decimal" min="0" step="any"')}
        ${field('Final additional bonus per ₹1,000 sum assured', 'fab', calc.fab, 'type="number" inputmode="decimal" min="0" step="any" placeholder="0"')}
      </details>
    </form>
    <div id="quote" aria-live="polite">${quoteView()}</div>`;
}

function quoteView() {
  const q = calcQuote();
  if (q.error) return `<p class="empty">${q.error}</p>`;
  if (!q.instalment) return '<p class="empty">LIC’s brochure has no sample premium near this age and term. Open “Change premium or bonus” and enter the premium from LIC.</p>';
  const figure = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  const about = q.source === 'estimate' ? 'About ' : '';
  const premiumNote = {
    brochure: 'Premium is from the rates in LIC’s brochure.',
    estimate: 'Premium is an estimate between the ages and terms in LIC’s brochure. Check the exact figure with LIC before quoting it.',
    entered: 'Premium is the one you entered.',
  }[q.source];
  return `<section class="panel">
      <dl class="figures">${figure(`Premium, ${calc.mode}`, about + whole(q.instalment))}${figure(`Total paid in ${q.paying} years`, about + whole(q.paid))}
      ${q.income ? figure(`Every year from age ${q.incomeFrom}`, whole(q.income)) : ''}
      ${figure(`Estimated maturity, age ${q.maturityAge}`, q.maturity == null ? 'Enter a bonus rate' : whole(q.maturity))}</dl>
      ${q.maturity == null ? '' : `<p class="muted">Maturity is ${whole(Number(calc.sum))} sum assured + ${whole(q.bonusTotal)} bonus (₹${q.bonusRate} per ₹1,000 for ${q.years} years)${q.fabTotal ? ` + ${whole(q.fabTotal)} final additional bonus` : ''}.</p>`}
      ${calc.plan === '715' ? `<p class="muted">Cover of ${whole(Number(calc.sum))} continues for life after maturity.</p>` : ''}
      ${q.maturity == null ? '' : `<div class="actions"><a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(quoteText(q))}">Share on WhatsApp</a></div>`}
    </section>
    <p class="fine">${premiumNote} For a healthy person, without riders. ${calc.bonus === '' ? 'Bonus uses the rates LIC declared in 2021 for the earlier version of this plan, so enter the current rate if you have it.' : 'Bonus uses the rate you entered.'} Bonuses are not guaranteed.</p>`;
}

function quoteText(q) {
  const about = q.source === 'estimate' ? 'about ' : '';
  const p = PLANS[calc.plan];
  return [`LIC ${p.name} (${calc.plan})`, `Age ${calc.age}, sum assured ${whole(Number(calc.sum))}`,
    `Premium: ${about}${whole(q.instalment)} ${calc.mode}, for ${q.paying} years`, `Total paid: ${about}${whole(q.paid)}`,
    ...(q.income ? [`Income: ${whole(q.income)} every year from age ${q.incomeFrom}`] : []),
    `Estimated maturity at age ${q.maturityAge}: about ${whole(q.maturity)}`,
    '', 'This is an estimate. Bonuses are not guaranteed, and LIC confirms the final premium.',
    ...(profile().name ? ['', profile().name] : [])].join('\n');
}

function settingsScreen() {
  const p = profile();
  const action = (act, title, text) => `<button class="item" data-act="${act}"><b>${title}</b><small>${text}</small></button>`;
  return `<h1>Settings</h1>
    <h2>Profile</h2>
    <form class="panel" data-form="profile">
      ${field('Your name', 'name', p.name, 'autocomplete="name" maxlength="60" required')}
      ${field('Mobile number', 'phone', p.phone, 'type="tel" autocomplete="tel" maxlength="20"')}
      ${field('Agency code', 'agency_code', p.agency_code, 'maxlength="30"')}
      ${field('Branch', 'branch', p.branch, 'maxlength="60"')}
      <p class="fine">Your name and mobile number are added to the end of WhatsApp messages.</p>
      <button class="primary">Save profile</button>
    </form>
    <h2>Your data</h2>
    <div class="panel list">
      ${action('import', 'Import from PDF', 'Policy Register, premium due list, commission, claim and lapsed reports. You can pick several')}
      ${action('backup', 'Download backup', `${plural(data.clients.length, 'client')} and ${plural(data.policies.length, 'policy', 'policies')}`)}
      ${action('restore', 'Restore backup', 'Adds and replaces records. Nothing is deleted')}
    </div>
    <h2>Account</h2>
    <form class="panel" data-form="password">
      <p class="muted">Signed in as ${esc(user.email)}</p>
      ${field('New password', 'password', '', 'type="password" autocomplete="new-password" minlength="8" required')}
      <button>Change password</button>
    </form>
    <p class="fine">Your clients and policies are visible only to your account. Backup files are not password protected, so keep them private. Renewal Book is an independent tool, not made or endorsed by LIC of India.</p>
    <input id="file" type="file" accept=".json,application/json" hidden>
    <input id="pdf" type="file" accept=".pdf,application/pdf" multiple hidden>`;
}

function render() {
  const [view, id, item] = location.hash.slice(1).split('/');
  const screen = { clients: clientsScreen, client: clientScreen, reports: reportsScreen, calculator: calculatorScreen, settings: settingsScreen, lapsed: lapsedScreen, paidup: paidupScreen, inforce: inforceScreen, maturing: maturingScreen, late: lateScreen, list: listScreen }[view] ?? dueScreen;
  app.innerHTML = screen(id, item);
  const name = profile().name || 'Set up profile';
  document.querySelector('#who').innerHTML = `<span class="avatar small" aria-hidden="true">${esc(profile().name ? initials(name) : '+')}</span><span>${esc(name)}</span>`;
  document.querySelector('#gear').toggleAttribute('aria-current', view === 'settings');
  const current = view === 'client' ? 'clients' : view === 'list' ? 'reports' : ['clients', 'reports', 'calculator', 'settings'].includes(view) ? view : 'due';
  for (const a of tabs.children) a.toggleAttribute('aria-current', a.hash === '#' + current);
}

// ---------- forms ----------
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
    p, v => {
      const next_due = v.mode === 'single' ? null : v.next_due || (p.id ? null : v.start_date);
      // Changing the premium date by hand means the policy is no longer as LIC reported it.
      return { ...v, client_id: clientId, next_due, ...(p.lapsed_on && next_due !== p.next_due ? { lapsed_on: null } : {}) };
    });
}

// ---------- commission ----------
function commissionLines(p) {
  const list = commissionMonths(p);
  if (!list.length) return '';
  const total = list.reduce((sum, c) => sum + Number(c.amount), 0);
  return `<details class="numbers commission"><summary>Commission received ${money(total)}</summary><table><tbody>${[...list].reverse()
    .map(c => `<tr><td>${monthName(c.month, { month: 'short', year: 'numeric' })}</td><td>${money(c.amount)}</td></tr>`).join('')}</tbody></table></details>`;
}

// ---------- reminders ----------
function reminderHistory(p) {
  if (!p.reminders?.length) return '';
  return `<details class="numbers commission"><summary>Reminders: ${p.reminders.length}</summary><table><tbody>${p.reminders
    .map((r, i) => `<tr><td>${date(r.date)}</td><td>${HOW[r.how] ?? ''}</td><td><button class="link" data-act="unremind" data-id="${esc(p.id)}" data-index="${i}">Remove</button></td></tr>`).reverse().join('')}</tbody></table></details>`;
}

async function saveReminders(id, change) {
  const p = data.policies.find(x => x.id === id);
  const before = p.reminders ?? [];
  p.reminders = change(p); // kept at once, so a second tap builds on the first
  try { await store.save('policies', { id, reminders: p.reminders }); }
  catch (err) { p.reminders = before; throw err; }
  finally { render(); }
}

function commissionForm(p) {
  const month = today().slice(0, 7);
  sheet.innerHTML = `<form><h2>Commission on policy ${esc(p.policy_no)}</h2>
    ${field('Month', 'month', month, 'type="month" required')}
    ${field('Commission received (₹)', 'amount', commissionIn(p, month) || '', 'type="number" min="0" step="0.01" inputmode="decimal" required')}
    <p class="fine">Saving a month again replaces its amount. Enter 0 to remove it.</p>
    <div class="actions"><button class="primary">Save</button><button type="button" data-act="close">Cancel</button></div></form>`;
  const form = sheet.querySelector('form');
  form.month.onchange = () => { form.amount.value = commissionIn(p, form.month.value) || ''; };
  form.onsubmit = async e => {
    e.preventDefault();
    const save = form.querySelector('.primary');
    save.disabled = true;
    try {
      await store.save('policies', { ...p, commissions: withCommission(p, form.month.value, Number(form.amount.value)) });
      data = await store.load();
      sheet.close();
      render();
      toast('Commission saved.');
    } catch (err) { save.disabled = false; toast(explain(err)); }
  };
  sheet.showModal();
}

// ---------- claims ----------
function claimForm(p) {
  sheet.innerHTML = `<form><h2>Claim on policy ${esc(p.policy_no)}</h2>
    <fieldset><legend>Type of claim</legend>${Object.entries(CLAIMS).map(([type, label]) => `<label class="check"><input type="radio" name="type" value="${type}" required> ${label}</label>`).join('')}</fieldset>
    ${field('Claim date', 'date', today(), 'type="date" required')}
    <p class="fine">This records the claim here. It does not send anything to LIC. Every type except SB claim closes the policy.</p>
    <div class="actions"><button class="primary">Save claim</button><button type="button" data-act="close">Cancel</button></div></form>`;
  sheet.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const { type, date: claimed } = Object.fromEntries(new FormData(e.target));
    const save = e.target.querySelector('.primary');
    save.disabled = true;
    try {
      await store.save('policies', { ...p, claims: [...(p.claims ?? []), { type, date: claimed }], closed: p.closed || endsPolicy(type) });
      data = await store.load();
      sheet.close();
      render();
      toast('Claim saved.');
    } catch (err) { save.disabled = false; toast(explain(err)); }
  };
  sheet.showModal();
}

async function removeClaim(p, index) {
  const gone = p.claims[index];
  if (!confirm(`Remove the ${CLAIMS[gone.type] ?? 'claim'} dated ${date(gone.date)}?`)) return;
  const claims = p.claims.filter((_, i) => i !== index);
  // Reopen the policy if this claim was what closed it.
  const closed = endsPolicy(gone.type) ? claims.some(c => endsPolicy(c.type)) : p.closed;
  await store.save('policies', { ...p, claims, closed });
  data = await store.load();
  render();
}

// ---------- backup and restore ----------
function downloadBackup() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(makeBackup(data), null, 2)], { type: 'application/json' }));
  a.download = `lic-backup-${today()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast(`Backup of ${plural(data.clients.length, 'client')} and ${plural(data.policies.length, 'policy', 'policies')} downloaded.`);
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
// Takes one or several reports. Each heading says what the file is.
async function importPdfs(files) {
  const results = [], reports = [];
  try {
    toast('Reading the reports…');
    for (const file of files) {
      try {
        const pages = await readPdf(file);
        const heading = readHeading(pages);
        const type = classify(heading);
        // Anything naming no report type may still be a register; parseRegister refuses it otherwise.
        if (!type && /surrender|death|matur|claim|survival|laps/i.test(heading)) {
          throw new Error(`Not changed: "${heading.slice(0, 90)}" does not clearly say which claim or lapsed report this is.`);
        }
        reports.push({ file, pages, type: type ?? 'register' });
      } catch (err) { results.push({ name: file.name, error: explain(err) }); }
    }
    // Registers first, so the other reports find their policies.
    reports.sort((a, b) => (b.type === 'register') - (a.type === 'register'));
    data = await store.load(); // match against what is saved right now
    if (reports.length && data.clients.length) downloadBackup();
    for (const { file, pages, type } of reports) {
      try {
        if (type === 'due') {
          const statement = parseDueList(pages);
          const plan = planDue(statement, data);
          await store.restore(plan);
          results.push({ name: file.name, type, statement, plan });
        } else if (type === 'commission') {
          const statement = parseCommission(pages);
          const plan = planCommission(statement, data);
          await store.restore(plan);
          results.push({ name: file.name, type, statement, plan });
        } else if (type === 'register') {
          const register = parseRegister(pages);
          const plan = planImport(register.rows, data);
          await store.restore(plan);
          results.push({ name: file.name, type, register, plan });
        } else {
          const numbers = policyNumbers(pages);
          if (!numbers.length) throw new Error('No policy numbers found. This needs a text PDF, not a scan or photo.');
          const plan = planStatus(type, numbers, data, today());
          await store.restore(plan);
          results.push({ name: file.name, type, plan });
        }
      } catch (err) { results.push({ name: file.name, error: explain(err) }); }
      data = await store.load();
    }
    render();
    showImportResult(results);
  } catch (err) { toast(explain(err)); }
}

function showImportResult(results) {
  const list = items => `<ul>${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
  const section = ({ name, type, register, statement, plan, error }) => {
    if (error) return `<p><b>${esc(name)}</b><br>${esc(error)}</p>`;
    const title = `<p><b>${esc(name)}</b><br>Read as: ${REPORTS[type]}</p>`;
    if (type === 'due') {
      return title + `<p>${plural(plan.policies.length, 'due date')} updated, ${plan.same} already matched.</p>
        <p>${statement.total === null ? '' : statement.read === statement.total ? `Premiums read add up to the PDF's total, ${money(statement.read)}.`
          : `Check the data: premiums read total ${money(statement.read)}, but the PDF says ${money(statement.total)}.`}</p>
        ${plan.earlier.length ? `<p>${plan.earlier.length} of these moved back, because LIC still shows them unpaid. If you know one is paid, use Mark paid:</p>${list(plan.earlier.map(r => `${r.policy_no}: ${date(r.was)} to ${date(r.now)}`))}` : ''}
        ${plan.unknown.length ? `<p>${plan.unknown.length} not in this app. Import a Policy Register that has them:</p>${list(plan.unknown.map(r => r.policy_no))}` : ''}`;
    }
    if (type === 'commission') {
      const missing = plan.unknown.reduce((sum, r) => sum + r.commission, 0);
      return title + `<p>${monthName(statement.month, { month: 'long', year: 'numeric' })}, ${esc(statement.batch)} batch: commission recorded on ${plural(plan.policies.length, 'policy', 'policies')}.</p>
        <p>${statement.total === null ? `Commission read: ${money(statement.read)}.`
          : statement.read === statement.total ? `Commission read adds up to the PDF's total, ${money(statement.read)}.`
          : `Check the data: commission read totals ${money(statement.read)}, but the PDF says ${money(statement.total)}.`}</p>
        ${plan.unknown.length ? `<p>${money(missing)} is not recorded, for ${plural(plan.unknown.length, 'policy', 'policies')} not in this app:</p>${list(plan.unknown.map(r => `${r.policy_no}: ${money(r.commission)}`))}` : ''}`;
    }
    if (type !== 'register') {
      return title + `<p>${plural(plan.policies.length, 'policy', 'policies')} updated, ${plan.unchanged.length} left as they were.</p>
        ${plan.unknown.length ? `<p>${plan.unknown.length} not in this app. Import a Policy Register that has them:</p>${list(plan.unknown)}` : ''}`;
    }
    const { rows, skipped, totalPremium } = register;
    const problems = [...skipped, ...plan.duplicates];
    const read = rows.reduce((sum, r) => sum + r.premium, 0);
    const check = totalPremium === null ? ''
      : read === totalPremium ? `Premiums read add up to the PDF's total, ${money(read)}.`
      : `Check the data: premiums read total ${money(read)}, but the PDF says ${money(totalPremium)}.`;
    return title + `<p>${plan.added.clients} new clients, ${plan.added.policies} new policies, ${plan.updated} policies updated.</p>
      <p>${check}</p>
      ${problems.length ? `<p>${problems.length} rows skipped:</p>${list(problems)}` : '<p>No rows skipped.</p>'}`;
  };
  document.querySelector('#toast').classList.remove('on');
  sheet.innerHTML = `<h2>Import finished</h2>${results.map(section).join('')}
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
    if (act === 'forgot') {
      const email = app.querySelector('[name=email]');
      if (!email.value || !email.checkValidity()) { email.focus(); return toast('Type your email first.'); }
      await store.resetPassword(email.value);
      toast('If that email has an account, a reset link is on its way.');
    }
    if (act === 'out') {
      await store.signOut();
      history.replaceState(null, '', location.pathname);
      data = { clients: [], policies: [] };
      user = null;
      search = '';
      app.innerHTML = ''; // no client details may stay on screen
      await start();
    }
    if (act === 'client') clientForm(client(id));
    if (act === 'policy') policyForm(el.dataset.client, data.policies.find(p => p.id === id));
    if (act === 'commission') commissionForm(data.policies.find(p => p.id === id));
    if (act === 'claim') claimForm(data.policies.find(p => p.id === id));
    if (act === 'unclaim') await removeClaim(data.policies.find(p => p.id === id), Number(el.dataset.index));
    if (act === 'unremind') await saveReminders(id, p => p.reminders.filter((_, i) => i !== Number(el.dataset.index)));
    if (act === 'paid') {
      const p = data.policies.find(p => p.id === id);
      const next = nextDueAfterPayment(p);
      const after = next ? `Next due: ${date(next)}.` : 'No further premiums.';
      if (!confirm(`Premium of ${money(p.premium)} for ${p.policy_no} paid? ${after}`)) return;
      el.disabled = true;
      await store.save('policies', { ...p, next_due: next, lapsed_on: null });
      data = await store.load();
      render();
      toast('Marked paid.');
    }
  } catch (err) { el.disabled = false; toast(explain(err)); }
});
document.addEventListener('submit', async e => {
  const kind = e.target.dataset.form;
  if (!kind) return;
  e.preventDefault();
  const values = Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, v.trim()]));
  const button = e.target.querySelector('button');
  button.disabled = true;
  try {
    if (kind === 'profile') { user = await store.saveProfile(values); render(); toast('Profile saved.'); }
    if (kind === 'password') { await store.changePassword(new FormData(e.target).get('password')); e.target.reset(); toast('Password changed.'); }
  } catch (err) { toast(explain(err)); }
  button.disabled = false;
});
// The link still opens WhatsApp or the dialler; this only notes it.
document.addEventListener('click', e => {
  const link = e.target.closest('[data-remind]');
  if (!link) return;
  const { remind, id, about } = link.dataset;
  saveReminders(id, p => withReminder(p, remind, about, today())).catch(() => toast('This reminder could not be noted. Check your internet.'));
});
// Chart readout: hover, keyboard focus or tap.
for (const type of ['pointerover', 'focusin', 'click']) document.addEventListener(type, e => {
  const mark = e.target.closest?.('[data-tip]');
  if (mark) mark.closest('.chart').querySelector('output').innerHTML = readout(mark.dataset.tip, mark.dataset.href);
});
document.addEventListener('input', e => {
  const form = e.target.closest('#calc');
  if (form) {
    calc = { ...calc, ...Object.fromEntries(new FormData(form)) };
    if (e.target.name === 'plan') {
      const { paying } = PLANS[calc.plan];
      if (paying && !paying[calc.term]) calc.term = Object.keys(paying).at(-1);
      Object.assign(calc, { premium: '', bonus: '', fab: '' }); // those belonged to the other plan
      render();
      document.querySelector('#calc [name=plan]').focus();
    } else document.querySelector('#quote').innerHTML = quoteView();
    return;
  }
  if (e.target.id !== 'search') return;
  search = e.target.value;
  document.querySelector('#rows').innerHTML = clientRows();
});
document.addEventListener('submit', e => { if (e.target.id === 'calc') e.preventDefault(); });
document.addEventListener('change', e => {
  if (e.target.id === 'chase') { onlyUnreminded = e.target.checked; render(); return document.querySelector('#chase')?.focus(); }
  const handler = { file: restoreBackup, pdf: importPdfs }[e.target.id];
  if (!handler || !e.target.files[0]) return;
  handler(e.target.id === 'pdf' ? [...e.target.files] : e.target.files[0]); // a copy: clearing the input empties its list
  e.target.value = ''; // so the same file can be chosen again
});
addEventListener('hashchange', () => { if (user && !store.recovery) { render(); scrollTo(0, 0); } });

start();

// Keeps phones from running old files after an update (see sw.js).
navigator.serviceWorker?.register('sw.js');
