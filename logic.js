// Pure date and money rules. Dates are 'YYYY-MM-DD' strings.
export const MONTHS = { monthly: 1, quarterly: 3, 'half-yearly': 6, yearly: 12, single: 0 };

const pad = n => String(n).padStart(2, '0');
export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const utc = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / 864e5);

// Add months, keeping the policy's original day (31 Jan -> 28 Feb -> 31 Mar).
export function addMonths(date, n, day) {
  const [y, m, d] = date.split('-').map(Number);
  const first = new Date(y, m - 1 + n, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return iso(new Date(first.getFullYear(), first.getMonth(), Math.min(day ?? d, last)));
}

export function nextDueAfterPayment(p) {
  const n = MONTHS[p.mode];
  if (!n || !p.next_due) return null;
  return addMonths(p.next_due, n, Number(p.start_date.slice(8)));
}

// Usual grace: 15 days for monthly, 30 days otherwise.
export const graceDays = mode => (mode === 'monthly' ? 15 : 30);

// Plan is table/term/paying-term: once every paying year is covered, nothing more is owed.
export function premiumsDone(p) {
  const parts = String(p.plan ?? '').split('/');
  const years = parts.length === 3 ? Number(parts[2]) : 0;
  return years > 0 && Boolean(p.next_due) && p.next_due >= addMonths(p.start_date, years * 12);
}

export function dueStatus(p, today) {
  if (p.closed) return null;
  // Matured, unless premiums stopped more than 6 months before the maturity date.
  if (p.maturity_date && p.maturity_date <= today
    && (!p.next_due || premiumsDone(p) || p.next_due > addMonths(p.maturity_date, -6))) return 'matured';
  if (!p.next_due || premiumsDone(p)) return null;
  if (p.next_due <= addMonths(today, -60)) return 'paidup'; // unpaid for 5 years
  if (p.lapsed_on || p.next_due <= addMonths(today, -6)) return 'lapsed'; // reported by LIC, or unpaid for 6 months
  const days = daysBetween(today, p.next_due);
  if (days < -graceDays(p.mode)) return 'late';
  if (days < 0) return 'overdue';
  if (days <= 7) return 'week';
  if (days <= 30) return 'month';
  return 'later';
}

// In force: not closed or claimed, not matured, lapsed or paid up. An SB payout leaves it running.
export const inForce = (p, today) => !p.closed && !(p.claims ?? []).some(c => endsPolicy(c.type))
  && !['matured', 'lapsed', 'paidup'].includes(dueStatus(p, today));

// ---------- performance report ----------
// Indian financial year (April to March), named by the year it starts in.
export const financialYear = date => Number(date.slice(0, 4)) - (date.slice(5, 7) < '04' ? 1 : 0);
// Premium for one year. A single premium counts once.
export const annualPremium = p => Number(p.premium) * (MONTHS[p.mode] ? 12 / MONTHS[p.mode] : 1);

function totals(policies) {
  const sum = value => policies.reduce((s, p) => s + value(p), 0);
  return { policies: policies.length, premium: sum(annualPremium), sumAssured: sum(p => Number(p.sum_assured) || 0) };
}

// Premiums that fall due in each of the next 12 calendar months, this one included.
function collections(live, today, add) {
  const start = today.slice(0, 8) + '01';
  const months = Array.from({ length: 12 }, (_, i) => ({ month: addMonths(start, i).slice(0, 7), premium: 0, count: 0 }));
  for (const p of live) {
    const step = MONTHS[p.mode];
    if (!step) continue;
    for (let due = p.next_due; due && due.slice(0, 7) <= months[11].month; due = addMonths(due, step, Number(p.start_date.slice(8)))) {
      if (premiumsDone({ ...p, next_due: due }) || (p.maturity_date && due >= p.maturity_date)) break;
      const slot = months.find(m => m.month === due.slice(0, 7));
      if (slot) { slot.premium += Number(p.premium); slot.count++; add(`months/${slot.month}`, p); }
    }
  }
  return months;
}

// Where a policy without a maturity, surrender or death claim stands.
function state(p, today) {
  if (inForce(p, today)) return 'In force';
  const status = dueStatus(p, today);
  return status === 'lapsed' ? 'Lapsed' : status === 'paidup' ? 'Paid up' : status === 'matured' ? 'Matured' : 'Closed';
}

// [label, number] pairs, largest first.
function tally(rows, key, value = () => 1) {
  const sums = new Map();
  for (const row of rows) sums.set(key(row), (sums.get(key(row)) ?? 0) + value(row));
  return [...sums].sort((a, b) => b[1] - a[1]);
}

// ---------- commission ----------
// LIC pays in batches, so a month can have several entries. A statement replaces its own batch and
// any amount typed in by hand for that month. Typing a month in replaces all of it; 0 removes it.
export function withCommission(p, month, amount, batch) {
  const others = (p.commissions ?? []).filter(c => c.month !== month || (batch && c.batch && c.batch !== batch));
  const entry = batch ? { month, batch, amount } : { month, amount };
  return (amount ? [...others, entry] : others)
    .sort((a, b) => a.month.localeCompare(b.month) || String(a.batch ?? '').localeCompare(String(b.batch ?? '')));
}

const paise = n => Math.round(n * 100) / 100;
export const commissionIn = (p, month) => paise((p.commissions ?? []).filter(c => c.month === month).reduce((sum, c) => sum + Number(c.amount), 0));
export const commissionMonths = p => [...new Set((p.commissions ?? []).map(c => c.month))].map(month => ({ month, amount: commissionIn(p, month) }));

// The last 12 months, this one last, and the total for this financial year.
function commissionSummary(policies, today, add) {
  const start = today.slice(0, 8) + '01';
  const months = Array.from({ length: 12 }, (_, i) => ({ month: addMonths(start, i - 11).slice(0, 7), amount: 0, count: 0 }));
  let year = 0, any = false;
  for (const p of policies) {
    for (const { month, amount } of commissionMonths(p)) {
      any = true;
      if (financialYear(month + '-01') === financialYear(today)) year += Number(amount);
      const slot = months.find(m => m.month === month);
      if (slot) { slot.amount += Number(amount); slot.count++; add(`commission/${month}`, p); }
    }
  }
  for (const m of months) m.amount = paise(m.amount);
  return { months, year: paise(year), any };
}

// LIC writes a plan as table/term/paying-term; group by the table number.
function planName(p) {
  const parts = String(p.plan ?? '').split('/');
  return parts.length === 3 ? `Plan ${parts[0]}` : p.plan || 'Not given';
}

export function report(policies, today, years = 10) {
  // The policies behind each item on the Reports page, so it can be opened as a list.
  const lists = {};
  const add = (key, p) => (lists[key] ??= []).push(p);
  const live = policies.filter(p => inForce(p, today));
  const stopped = policies.filter(p => ['lapsed', 'paidup'].includes(dueStatus(p, today))).length;
  const now = financialYear(today);
  for (const p of policies) {
    if (!p.claims?.some(c => endsPolicy(c.type))) add(`states/${state(p, today)}`, p);
    for (const [type, label] of Object.entries(CLAIMS)) if (p.claims?.some(c => c.type === type)) add(`states/${label}`, p);
    add(`years/${financialYear(p.start_date)}`, p);
  }
  for (const p of live) { add(`modes/${p.mode}`, p); add(`plans/${planName(p)}`, p); }
  const plans = tally(live, planName);
  lists['plans/Other plans'] = plans.slice(6).flatMap(([name]) => lists[`plans/${name}`]);
  return {
    lists,
    plans,
    // Premium still to be collected every year: single and fully paid policies bring none.
    yearlyPremium: totals(live.filter(p => p.mode !== 'single' && !premiumsDone(p))).premium,
    sumAssured: totals(live).sumAssured,
    clients: new Set(live.map(p => p.client_id)).size,
    months: collections(live, today, add),
    commission: commissionSummary(policies, today, add),
    // Claimed policies are listed by claim type. An SB claim leaves the policy running, so it also counts above.
    states: [
      ...tally(policies.filter(p => !p.claims?.some(c => endsPolicy(c.type))), p => state(p, today)),
      ...Object.entries(CLAIMS).map(([type, label]) => [label, policies.filter(p => p.claims?.some(c => c.type === type)).length]),
    ],
    modes: tally(live, p => p.mode),
    topClients: tally(live.filter(p => p.mode !== 'single' && !premiumsDone(p)), p => p.client_id, annualPremium).slice(0, 5),
    retention: live.length + stopped ? Math.round(100 * live.length / (live.length + stopped)) : null,
    years: Array.from({ length: years }, (_, i) => ({ year: now - i, ...totals(policies.filter(p => financialYear(p.start_date) === now - i)) })),
  };
}

export const CLAIMS = { maturity: 'Maturity claim', sb: 'SB claim', surrender: 'Surrender', death: 'Death claim' };
// An SB (survival benefit) payout leaves the policy running; the others end it.
export const endsPolicy = type => type !== 'sb';

// Days until the next anniversary of a date (birthday).
export function daysToAnniversary(date, today) {
  const year = Number(today.slice(0, 4));
  const day = Number(date.slice(8));
  const inYear = y => addMonths(date, (y - Number(date.slice(0, 4))) * 12, day);
  const next = inYear(year) < today ? inYear(year + 1) : inYear(year);
  return daysBetween(today, next);
}

// Indian mobile numbers: 10 digits get the 91 country code.
export function waNumber(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length === 10) return '91' + digits;
  return digits.length > 10 ? digits : null;
}

// ---------- reminders ----------
// Each is { date, how: 'whatsapp' | 'call', about }, where about is the due (or maturity) date it was
// for. Once a premium is paid the due date moves on, so the policy counts as not reminded again.
export const withReminder = (p, how, about, date) => [
  ...(p.reminders ?? []).filter(r => !(r.date === date && r.how === how && r.about === about)), { date, how, about }].slice(-20);
export const remindersAbout = (p, about) => (p.reminders ?? []).filter(r => r.about === about);
export const remindedThisWeek = (p, about, today) => remindersAbout(p, about).some(r => daysBetween(r.date, today) < 7);

// ---------- backup and restore ----------
const CLIENT_FIELDS = ['name', 'phone', 'dob', 'address', 'notes'];
const POLICY_FIELDS = ['claims', 'policy_no', 'plan', 'sum_assured', 'premium', 'mode', 'start_date', 'maturity_date', 'next_due', 'closed', 'lapsed_on', 'commissions', 'reminders'];
const pick = (row, fields) => Object.fromEntries(fields.map(f => [f, row[f] ?? null]));

export function makeBackup(data, now = new Date()) {
  return {
    app: 'lic', version: 1, saved_at: now.toISOString(),
    clients: data.clients.map(c => pick(c, ['id', ...CLIENT_FIELDS])),
    policies: data.policies.map(p => pick(p, ['id', 'client_id', ...POLICY_FIELDS])),
  };
}

// Works out what a restore writes. Nothing is deleted. Clients match by id, or by name and
// phone (a backup from another account); policies match by number. So restoring twice is safe.
export function planRestore(backup, current) {
  const fail = why => { throw new Error('This backup cannot be restored: ' + why); };
  if (backup?.app !== 'lic' || backup.version !== 1 || !Array.isArray(backup.clients) || !Array.isArray(backup.policies)) {
    fail('it is not a backup made by this app.');
  }
  const text = v => typeof v === 'string' && v.trim() !== '';
  const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v);
  const amount = v => Number.isFinite(Number(v)) && Number(v) >= 0;
  const key = c => JSON.stringify([c.name.trim().toLowerCase(), String(c.phone ?? '').replace(/\D/g, '')]);
  const ids = new Map(), taken = new Set(), numbers = new Set();
  let added = 0, updated = 0;
  const target = match => { match ? updated++ : added++; return match ? match.id : crypto.randomUUID(); };

  for (const c of backup.clients) if (!c || !text(c.id) || !text(c.name)) fail('a client has no name.');
  // Exact id matches first, so a namesake cannot claim another client's record.
  const byId = new Map(current.clients.map(c => [c.id, c]));
  for (const c of backup.clients) if (byId.has(c.id)) taken.add(c.id);
  const clients = backup.clients.map(c => {
    const match = byId.get(c.id) ?? current.clients.find(x => !taken.has(x.id) && key(x) === key(c));
    if (match) taken.add(match.id);
    const id = target(match);
    ids.set(c.id, id);
    return { id, ...pick(c, CLIENT_FIELDS) };
  });
  const policies = backup.policies.map(p => {
    if (!p || !text(p.policy_no) || !amount(p.premium) || !Object.hasOwn(MONTHS, p.mode) || !isDate(p.start_date)
      || [p.next_due, p.maturity_date, p.lapsed_on].some(d => d != null && !isDate(d))) fail('a policy has missing or wrong details.');
    if (!ids.has(p.client_id)) fail(`policy ${p.policy_no} has no client.`);
    if (numbers.has(p.policy_no)) fail(`policy ${p.policy_no} appears twice.`);
    numbers.add(p.policy_no);
    const match = current.policies.find(x => x.policy_no === p.policy_no);
    // A backup made before claims were recorded must not erase them.
    const claims = Array.isArray(p.claims) ? p.claims : match?.claims ?? [];
    // Likewise for a backup made before commission was recorded.
    const commissions = Array.isArray(p.commissions) ? p.commissions : match?.commissions ?? [];
    const reminders = Array.isArray(p.reminders) ? p.reminders : match?.reminders ?? [];
    const lapsed_on = p.lapsed_on === undefined ? match?.lapsed_on ?? null : p.lapsed_on;
    return { id: target(match), client_id: ids.get(p.client_id), ...pick(p, POLICY_FIELDS), claims, lapsed_on, commissions, reminders, closed: Boolean(p.closed) };
  });
  return { clients, policies, added, updated };
}
