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

export function dueStatus(p, today) {
  if (p.closed || !p.next_due) return null;
  const days = daysBetween(today, p.next_due);
  if (days < -graceDays(p.mode)) return 'lapsed';
  if (days < 0) return 'overdue';
  if (days <= 7) return 'week';
  if (days <= 30) return 'month';
  return 'later';
}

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
