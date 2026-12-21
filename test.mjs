import assert from 'node:assert/strict';
import { addMonths, nextDueAfterPayment, dueStatus, daysToAnniversary, waNumber, makeBackup, planRestore } from './logic.js';

assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
assert.equal(nextDueAfterPayment({ mode: 'monthly', next_due: '2026-02-28', start_date: '2025-01-31' }), '2026-03-31');
assert.equal(nextDueAfterPayment({ mode: 'yearly', next_due: '2026-12-21', start_date: '2020-12-21' }), '2027-12-21');
assert.equal(nextDueAfterPayment({ mode: 'single', next_due: null, start_date: '2020-01-01' }), null);
const s = (next_due, mode = 'yearly') => dueStatus({ next_due, mode }, '2026-12-21');
assert.deepEqual([s('2026-12-21'), s('2026-12-28'), s('2026-12-29'), s('2027-01-20'), s('2027-01-21')], ['week', 'week', 'month', 'month', 'later']);
assert.deepEqual([s('2026-11-21'), s('2026-11-20'), s('2026-12-05', 'monthly')], ['overdue', 'lapsed', 'lapsed']);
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
assert.throws(() => planRestore({ clients: [] }, saved), /not a backup/);
assert.throws(() => planRestore({ ...file, clients: [] }, saved), /no client/);
assert.throws(() => planRestore({ ...file, policies: [file.policies[0], file.policies[0]] }, saved), /twice/);
console.log('all checks passed');
