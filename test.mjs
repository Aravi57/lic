import assert from 'node:assert/strict';
import { addMonths, nextDueAfterPayment, dueStatus, daysToAnniversary, waNumber } from './logic.js';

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
console.log('all checks passed');
