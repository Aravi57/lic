import assert from 'node:assert/strict';
import { withReminder, remindedThisWeek, addMonths, nextDueAfterPayment, dueStatus, inForce, report, financialYear, daysToAnniversary, waNumber, makeBackup, planRestore } from './logic.js';
import { parseRegister, planImport } from './import.js';
import { PLANS, quote } from './calc.js';

assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
assert.equal(nextDueAfterPayment({ mode: 'monthly', next_due: '2026-02-28', start_date: '2025-01-31' }), '2026-03-31');
assert.equal(nextDueAfterPayment({ mode: 'yearly', next_due: '2026-12-21', start_date: '2020-12-21' }), '2027-12-21');
assert.equal(nextDueAfterPayment({ mode: 'single', next_due: null, start_date: '2020-01-01' }), null);
const s = (next_due, mode = 'yearly') => dueStatus({ next_due, mode }, '2026-12-21');
assert.deepEqual([s('2026-12-21'), s('2026-12-28'), s('2026-12-29'), s('2027-01-20'), s('2027-01-21')], ['week', 'week', 'month', 'month', 'later']);
assert.deepEqual([s('2026-11-21'), s('2026-11-20'), s('2026-12-05', 'monthly')], ['overdue', 'late', 'late']);
assert.equal(daysToAnniversary('1980-12-25', '2026-12-21'), 4);
assert.equal(daysToAnniversary('1980-01-01', '2026-12-21'), 11);
assert.equal(waNumber('098400 12345'), '919840012345');
assert.equal(waNumber('123'), null);
const saved = {
  clients: [{ id: 'c1', name: 'A', phone: '90000 00001' }],
  policies: [{ id: 'p1', client_id: 'c1', policy_no: '1', premium: 10, mode: 'yearly', start_date: '2020-01-01' }],
};
const file = JSON.parse(JSON.stringify(makeBackup(saved)));
const empty = planRestore(file, { clients: [], policies: [] });
assert.deepEqual([empty.added, empty.updated], [2, 0]);
assert.equal(empty.policies[0].client_id, empty.clients[0].id);
assert.notEqual(empty.clients[0].id, 'c1'); // never reuse ids that may belong to another account
const same = planRestore(file, saved);
assert.deepEqual([same.added, same.updated, same.clients[0].id, same.policies[0].id], [0, 2, 'c1', 'p1']);
assert.equal(planRestore(file, empty).added, 0); // restoring twice adds nothing
const claimed = { ...saved, policies: [{ ...saved.policies[0], claims: [{ type: 'sb', date: '2026-01-01' }] }] };
assert.equal(planRestore(makeBackup(claimed), saved).policies[0].claims.length, 1);
delete file.policies[0].claims; // a backup from before claims
assert.equal(planRestore(file, claimed).policies[0].claims.length, 1);
assert.throws(() => planRestore({ clients: [] }, saved), /not a backup/);
assert.throws(() => planRestore({ ...file, clients: [] }, saved), /no client/);
assert.throws(() => planRestore({ ...file, policies: [file.policies[0], file.policies[0]] }, saved), /twice/);
assert.deepEqual([s('2026-06-22'), s('2026-06-21'), s('2021-12-22'), s('2021-12-21')], ['late', 'lapsed', 'lapsed', 'paidup']);
const st = o => dueStatus({ mode: 'yearly', start_date: '2000-03-28', ...o }, '2026-12-21');
assert.equal(st({ maturity_date: '2021-03-28', next_due: null }), 'matured');
assert.equal(st({ maturity_date: '2021-03-28', next_due: '2021-03-28' }), 'matured'); // paid to the end
assert.equal(st({ maturity_date: '2021-03-28', next_due: '2008-03-28' }), 'paidup'); // stopped paying long before
assert.equal(st({ plan: '936/40/15', maturity_date: '2040-03-28', next_due: '2015-03-28' }), null); // all 15 years paid
assert.equal(st({ plan: '936/40/15', maturity_date: '2040-03-28', next_due: '2014-03-28' }), 'paidup');

// An invented page laid out like the register; the second row wraps its name and premium.
const at = (str, x, y) => ({ str, x, y });
const line = (y, no, name, doc, plan, mode, premium, fup, phone) => [at(no, 85, y - 1), at(name, 165, y), at(doc, 250, y),
  at(plan, 305, y), at(mode, 347, y), at(premium, 378, y), at('100000', 420, y), at(fup, 476, y), at(phone, 530, y)];
const register = parseRegister([[
  ...line(700, '111111111', 'A. Person', '28/03/2013', '149/59/17', 'HLY', '3775', '28/03/2027', 'null'),
  ...line(680, '222222222', 'A Person', '10/04/2019', '936/21/15', 'SGL', '11789', '10/04/2019', '9000000001'),
  at('Long', 165, 672), at('1', 378, 672),
  ...line(650, '333333333', 'B Person', '01/01/2020', '14/17/17', 'QLY', '10', '99/99/9999', '9000000002'),
  ...line(630, '444444444', 'C Person', '31/02/2020', '14/17/17', 'QLY', '10', 'null', ''),
  at('Total Premium : 121676', 80, 500),
]]);
assert.equal(register.rows.length, 3);
assert.match(register.skipped[0], /unreadable start date/);
assert.deepEqual([register.rows[1].name, register.rows[1].premium, register.rows[1].next_due], ['A Person Long', 117891, null]);
assert.deepEqual([register.rows[0].maturity_date, register.rows[2].next_due, register.totalPremium], ['2072-03-28', null, 121676]);
register.rows[1].name = 'A Person';
const first = planImport(register.rows, { clients: [], policies: [] });
assert.deepEqual([first.added.clients, first.added.policies], [2, 3]); // same name, one without mobile: one client
const stored = { clients: first.clients, policies: first.policies.map(p => ({ ...p })) };
stored.policies.find(p => p.policy_no === '111111111').next_due = '2027-09-28'; // marked paid in the app
const again = planImport(register.rows, stored);
assert.deepEqual([again.added.clients, again.added.policies, again.updated, again.clients.length], [0, 0, 3, 0]);
assert.equal(again.policies.find(p => p.policy_no === '111111111').next_due, '2027-09-28');
assert.throws(() => parseRegister([[at('hello', 100, 100)]]), /No policies found/);
const live = o => inForce({ mode: 'yearly', start_date: '2000-03-28', next_due: '2027-03-28', ...o }, '2026-12-21');
assert.deepEqual([live({}), live({ claims: [{ type: 'sb' }] }), live({ next_due: '2026-11-01' })], [true, true, true]);
assert.deepEqual([live({ claims: [{ type: 'death' }] }), live({ closed: true }), live({ next_due: '2026-01-01' }), live({ next_due: '2010-01-01' }), live({ maturity_date: '2020-03-28', next_due: null })], [false, false, false, false, false]);
assert.deepEqual([financialYear('2026-03-31'), financialYear('2026-04-01')], [2025, 2026]);
const book = [
  { client_id: 'a', mode: 'quarterly', premium: 100, sum_assured: 1000, start_date: '2026-05-01', next_due: '2027-02-01' },
  { client_id: 'a', mode: 'single', premium: 500, sum_assured: null, start_date: '2025-05-01', next_due: null },
  { client_id: 'b', mode: 'yearly', premium: 50, sum_assured: 200, start_date: '2015-05-01', next_due: '2024-05-01' },
];
const r = report(book, '2026-12-21');
assert.deepEqual([r.yearlyPremium, r.sumAssured, r.clients, r.retention], [400, 1000, 1, 67]);
assert.deepEqual(r.states, [['In force', 2], ['Lapsed', 1], ['Maturity claim', 0], ['SB claim', 0], ['Surrender', 0], ['Death claim', 0]]);
const withClaims = report([{ ...book[0], claims: [{ type: 'sb' }] }, { ...book[0], claims: [{ type: 'death' }] }], '2026-12-21');
assert.deepEqual(withClaims.states, [['In force', 1], ['Maturity claim', 0], ['SB claim', 1], ['Surrender', 0], ['Death claim', 1]]);
assert.deepEqual([r.months.length, r.months[0].month, r.months.reduce((s, m) => s + m.count, 0)], [12, '2026-12', 4]); // quarterly: Feb, May, Aug, Nov
assert.deepEqual(r.topClients, [['a', 400]]);
assert.deepEqual(r.years.slice(0, 2).map(y => [y.year, y.policies, y.premium]), [[2026, 1, 400], [2025, 1, 500]]);
// Every item on the Reports page opens a list that matches its figure.
for (const [label, n] of withClaims.states) assert.equal(withClaims.lists[`states/${label}`]?.length ?? 0, n, label);
for (const m of r.months) assert.equal(r.lists[`months/${m.month}`]?.length ?? 0, m.count);
for (const y of r.years) assert.equal(r.lists[`years/${y.year}`]?.length ?? 0, y.policies);
// Reports are told apart by their heading.
const { readHeading, classify, policyNumbers, planStatus } = await import('./import.js');
assert.deepEqual(['Policy Register', 'LIST OF LAPSED POLICIES', 'Surrender Claim Report', 'Death claims', 'Maturity Claim', 'SB Claim Paid', 'Survival Benefit claims'].map(classify),
  ['register', 'lapsed', 'surrender', 'death', 'maturity', 'sb', 'sb']);
assert.deepEqual(['Maturity Due List', 'Surrender Value Report', 'SB intimation', 'Claims', 'Maturity and death claims'].map(classify), [null, null, null, null, null]);
const sheetPages = [[{ str: 'Surrender', x: 100, y: 800 }, { str: 'Report', x: 160, y: 800 }, { str: 'Policy No', x: 60, y: 770 }, { str: '123456789', x: 60, y: 750 }, { str: '9876543210', x: 300, y: 750 }]];
assert.equal(readHeading(sheetPages), 'Surrender Report');
assert.deepEqual(policyNumbers(sheetPages), ['123456789']);
const one = { policies: [{ id: 'p', client_id: 'c', policy_no: '123456789', mode: 'yearly', premium: 1, start_date: '2020-01-01', next_due: '2027-01-01' }] };
const surrendered = planStatus('surrender', ['123456789', '111111111'], one, '2026-12-21');
assert.deepEqual([surrendered.policies[0].closed, surrendered.policies[0].claims, surrendered.unknown], [true, [{ type: 'surrender', date: '2026-12-21' }], ['111111111']]);
assert.equal(planStatus('surrender', ['123456789'], { policies: surrendered.policies }, '2026-12-21').policies.length, 0);
assert.equal(planStatus('sb', ['123456789'], one, '2026-12-21').policies[0].closed, false);
const lapsed = planStatus('lapsed', ['123456789'], one, '2026-12-21').policies;
assert.equal(dueStatus(lapsed[0], '2026-12-21'), 'lapsed');
assert.equal(planStatus('lapsed', ['123456789'], { policies: lapsed }, '2026-12-21').policies.length, 0);
const { withCommission, commissionIn } = await import('./logic.js');
const paid = { ...book[0], commissions: withCommission({ commissions: [{ month: '2026-03', amount: 40 }] }, '2026-12', 100) };
assert.equal(commissionIn(paid, '2026-12'), 100);
assert.equal(withCommission(paid, '2026-12', 120).length, 2);
const two = { commissions: withCommission({ commissions: withCommission(paid, '2026-12', 30, '1st') }, '2026-12', 20.5, '2nd') };
assert.equal(commissionIn(two, '2026-12'), 50.5); // both batches count, the typed 100 is replaced
assert.equal(commissionIn({ commissions: withCommission(two, '2026-12', 20.5, '2nd') }, '2026-12'), 50.5);
assert.equal(withCommission(paid, '2026-12', 0).length, 1);
const earned = report([paid], '2026-12-21');
assert.deepEqual([earned.commission.year, earned.commission.months.at(-1).amount, earned.lists['commission/2026-12'].length], [100, 100, 1]);
// The monthly commission statement, with made-up figures.
{
const { parseCommission, planCommission } = await import('./import.js');
const stmtCell = (str, x, y) => ({ str, x, y });
const line = (no, premium, commission, y) => [stmtCell(no, 310, y), stmtCell('834-13', 375, y), stmtCell('11/11/2026', 440, y), stmtCell(premium, 750, y), stmtCell(commission, 870, y)];
const statementPages = [[stmtCell('Summary of Premium and Commission of 11/2026(2nd batch)', 460, 900),
  ...line('123456789', '5000.00', '250.00', 500), ...line('123456789', '1000.00', '50.50', 480), ...line('111111111', '200.00', '10.00', 460),
  stmtCell('Grand Total', 60, 400), stmtCell('Premium : 6,200.00', 500, 400), stmtCell('Commission : 310.50', 750, 400)]];
assert.equal(classify('Agency Commission - Summary'), 'commission');
const statement = parseCommission(statementPages);
assert.deepEqual([statement.month, statement.batch, statement.read, statement.total], ['2026-11', '2nd', 310.5, 310.5]);
const credited = planCommission(statement, one);
assert.deepEqual([credited.policies[0].commissions, credited.unknown.map(r => r.policy_no)], [[{ month: '2026-11', batch: '2nd', amount: 300.5 }], ['111111111']]);
}
// The premium due list, with made-up figures.
{
  const { parseDueList, planDue } = await import('./import.js');
  const c = (str, x, y) => ({ str, x, y });
  const row = (no, doc, fup, total, y) => [c(no, 90, y), c(doc, 320, y), c(fup, 480, y), c('100.00', 600, y), c('2', 650, y), c(total, 800, y), c('10.00', 880, y)];
  const pages = [[c('Premium Due List For The Agent X For 12/2026', 460, 900), ...row('123456789', '31/08/2020', '02/2027', '200', 500), ...row('2 111111111', '28/12/2019', '06/2026', '300', 480), c('Grand Total', 60, 400), c('Premium : 500', 500, 400)]];
  assert.equal(classify('Premium Due List For The Agent LIC01 For 12/2026'), 'due');
  assert.equal(classify('Maturity Due List'), null);
  const list = parseDueList(pages);
  assert.deepEqual([list.month, list.read, list.total, list.rows[0].next_due], ['2026-12', 500, 500, '2027-02-28']);
  const moved = planDue(list, one);
  assert.deepEqual([moved.policies[0].next_due, moved.unknown.map(r => r.policy_no)], ['2027-02-28', ['111111111']]);
  const back = planDue(list, { policies: [{ ...one.policies[0], next_due: '2027-08-31' }] });
  assert.deepEqual([back.policies[0].next_due, back.earlier.length], ['2027-02-28', 1]);
}
// Footer text under the last row must not become part of its policy number.
{
  const c = (str, x, y) => ({ str, x, y });
  const page = [c('1', 51, 317), c('Some Name', 171, 317), c('14/12/2025', 250, 317), c('774/13/5', 305, 317), c('YLY', 348, 317), c('100', 379, 317), c('14/12/2027', 476, 317), c('123456789', 93, 316), c('Test Message', 67, 299)];
  const { rows } = parseRegister([page]);
  assert.equal(rows[0].policy_no, '123456789');
  const fixed = planImport(rows, { clients: [{ id: 'c', name: 'Some Name' }], policies: [{ id: 'p', client_id: 'c', policy_no: '123456789Test Message' }] });
  assert.deepEqual([fixed.added.policies, fixed.updated, fixed.policies[0].id, fixed.policies[0].policy_no], [0, 1, 'p', '123456789']);
}
// Calculator: LIC's brochure samples must come back to the rupee, and so must the rebates.
{
  for (const [plan, p] of Object.entries(PLANS)) for (const [age, row] of Object.entries(p.sample)) row.forEach((premium, i) => {
    const term = p.columns[i], q = quote({ plan, age: Number(age), term, sum: 200000, mode: 'yearly' });
    if (q.error) return; // published, but outside the plan's own limits
    assert.deepEqual([q.instalment, q.source], [premium, 'brochure'], plan + '/' + age + '/' + term);
  });
  const q = quote({ plan: '715', age: 30, term: 25, sum: 1000000, mode: 'yearly' });
  assert.deepEqual([q.instalment, q.paid, q.maturity], [45049, 1126225, 2150000]); // (50.05 x 0.98 - 4) x 1000; 10 lakh + 46 x 1000 x 25
  assert.equal(quote({ plan: '715', age: 30, term: 25, sum: 200000, mode: 'quarterly' }).instalment, 2503); // no rebate: 50.05 x 200 / 4
  const u = quote({ plan: '745', age: 30, term: 20, sum: 200000, mode: 'yearly' });
  assert.deepEqual([u.income, u.incomeFrom, u.incomeYears, u.maturityAge, u.maturity], [16000, 50, 50, 100, 200000 + 52 * 200 * 70]);
  const between = quote({ plan: '736', age: 35, term: 21, sum: 200000, mode: 'yearly' });
  assert.ok(between.source === 'estimate' && between.instalment > 11701 && between.instalment < 12054);
  assert.equal(quote({ plan: '715', age: 45, term: 30, sum: 200000, mode: 'yearly' }).instalment, null); // nothing published to work from
  assert.equal(quote({ plan: '715', age: 45, term: 30, sum: 200000, mode: 'yearly', premium: 9000 }).paid, 270000);
  for (const bad of [{ age: 51 }, { age: 45, term: 31 }, { sum: 150000 }, { sum: 460000 }, { age: NaN }]) assert.ok(quote({ plan: '715', age: 30, term: 25, sum: 200000, mode: 'yearly', ...bad }).error);
}
// Reminders: one per day and way, for one due date, kept through backups and imports.
{
  const p = { id: 'p', client_id: 'c', policy_no: '123456789', premium: 100, mode: 'yearly', start_date: '2020-12-28', next_due: '2026-12-28' };
  p.reminders = withReminder(p, 'whatsapp', p.next_due, '2026-12-15');
  p.reminders = withReminder(p, 'whatsapp', p.next_due, '2026-12-15');
  assert.equal(p.reminders.length, 1);
  assert.deepEqual(['2026-12-21', '2026-12-22'].map(day => remindedThisWeek(p, p.next_due, day)), [true, false]);
  assert.equal(remindedThisWeek(p, '2027-12-28', '2026-12-16'), false); // paid: the next premium starts afresh
  let many = {}; for (let i = 1; i <= 28; i++) many = { reminders: withReminder(many, 'call', 'x', '2026-02-' + String(i).padStart(2, '0')) };
  assert.deepEqual([many.reminders.length, many.reminders.at(-1).date], [20, '2026-02-28']);
  const now = { clients: [{ id: 'c', name: 'Some Name' }], policies: [p] };
  assert.deepEqual(planRestore(makeBackup(now), now).policies[0].reminders, p.reminders);
  const old = makeBackup(now); delete old.policies[0].reminders;
  assert.deepEqual(planRestore(old, now).policies[0].reminders, p.reminders);
  const row = { name: 'Some Name', policy_no: '123456789', premium: 100, mode: 'yearly', start_date: '2020-12-28', next_due: '2027-12-28' };
  assert.deepEqual(planImport([row], now).policies[0].reminders, p.reminders);
  assert.deepEqual(planImport([{ ...row, policy_no: '987654321' }], now).policies[0].reminders, []);
}
console.log('all checks passed');
