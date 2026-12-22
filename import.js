// Reads a "Policy Register" PDF into clients and policies. The file never leaves the device.
import { addMonths, dueStatus, endsPolicy, withCommission } from './logic.js';

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/';

// Right edge of each table column, in PDF points.
const COLUMNS = [['sn', 66], ['policy_no', 118], ['name', 222], ['doc', 278], ['plan', 332],
  ['mode', 363], ['premium', 393], ['sum', 449], ['fup', 504], ['phone', 560]];
const MODES = { YLY: 'yearly', HLY: 'half-yearly', QLY: 'quarterly', MLY: 'monthly', SGL: 'single' };

export async function readPdf(file) {
  const pdfjs = await import(PDFJS + 'pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    pages.push(items.filter(i => i.str.trim()).map(i => ({ str: i.str.trim(), x: i.transform[4] + i.width / 2, y: i.transform[5] })));
  }
  return pages;
}

// 'dd/mm/yyyy' -> 'yyyy-mm-dd', or null when it is not a real date.
function toDate(text) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(iso + 'T00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) ? iso : null;
}
// The register prints these when there is no premium date.
const noDate = text => text === '' || text === 'null' || text === '99/99/9999';

export function parseRegister(pages) {
  const rows = [], skipped = [];
  let totalPremium = null, found = 0;
  for (const items of pages) {
    for (const i of items) {
      const total = /^Total Premium\s*:\s*(\d+)$/.exec(i.str);
      if (total) totalPremium = Number(total[1]);
    }
    // Each table row has exactly one 9-digit policy number.
    const anchors = items.filter(i => /^\d{9}$/.test(i.str) && i.x > 66 && i.x < 118)
      .sort((a, b) => b.y - a.y).map(a => ({ y: a.y, number: a.str, cells: {} }));
    for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
      // A cell that wraps continues just below its row, so take the closest row above.
      const row = anchors.findLast(a => a.y >= item.y - 4 && a.y - item.y < 22);
      const column = item.x > 36 && COLUMNS.find(([, right]) => item.x < right);
      if (row && column) (row.cells[column[0]] ??= []).push(item.str);
    }
    for (const { number, cells } of anchors) {
      found++;
      const get = (key, gap = '') => (cells[key] ?? []).join(gap);
      // Not the joined cell: footer text under the last row can fall into that column.
      const policy_no = number, name = get('name', ' ').replace(/\s+/g, ' ');
      const mode = MODES[get('mode').toUpperCase()], start_date = toDate(get('doc')), fup = get('fup');
      const premium = /^\d+$/.test(get('premium')) ? Number(get('premium')) : null;
      const problem = !name ? 'no name' : !mode ? 'unknown payment mode' : !start_date ? 'unreadable start date'
        : premium === null ? 'unreadable premium' : !noDate(fup) && !toDate(fup) ? 'unreadable due date' : '';
      if (problem) { skipped.push(`${policy_no} ${name}: ${problem}`); continue; }
      const plan = get('plan');
      // Plan is table/term/paying-term. Terms of 70 years or more are whole-life cover.
      const term = Number(plan.split('/')[1]);
      const phone = get('phone');
      rows.push({
        policy_no, name, mode, premium, start_date, plan: plan || null,
        phone: /^\d{10}$/.test(phone) ? phone : null,
        sum_assured: /^\d+$/.test(get('sum')) ? Number(get('sum')) : null,
        next_due: mode === 'single' ? null : toDate(fup),
        maturity_date: term > 0 && term < 70 ? addMonths(start_date, term * 12) : null,
      });
    }
  }
  if (!found) throw new Error('No policies found. This needs a text "Policy Register" PDF, not a scan or photo.');
  return { rows, skipped, totalPremium };
}

const nameKey = name => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const CLIENT = ['id', 'name', 'phone', 'dob', 'address', 'notes'];
const POLICY = ['id', 'client_id', 'policy_no', 'plan', 'sum_assured', 'premium', 'mode', 'start_date', 'maturity_date', 'next_due', 'closed', 'claims', 'lapsed_on', 'commissions', 'reminders'];
const pick = (row, fields) => Object.fromEntries(fields.map(f => [f, row[f] ?? (f === 'reminders' ? [] : null)])); // that column is never empty

// What to write so the saved data matches the register. Nothing is deleted, and details
// added in the app (notes, birthday, closed) are kept.
export function planImport(rows, current, newId = () => crypto.randomUUID()) {
  const byName = new Map();
  const group = name => {
    const key = nameKey(name);
    if (!byName.has(key)) byName.set(key, []);
    return byName.get(key);
  };
  for (const c of current.clients) group(c.name).push({ saved: c, id: c.id, name: c.name, phone: c.phone || null });
  const writes = new Map();
  const added = { clients: 0, policies: 0 };
  let updated = 0;

  // Same name and mobile is one person. A row without a mobile joins that name only when
  // there is no doubt which person it is. Rows with a mobile go first for that reason.
  function clientFor({ name, phone }) {
    const list = group(name);
    let c = phone ? list.find(x => x.phone === phone) ?? list.find(x => !x.phone)
      : list.find(x => !x.phone) ?? (list.length === 1 ? list[0] : undefined);
    if (!c) {
      c = { id: newId(), name, phone };
      list.push(c);
      writes.set(c.id, pick(c, CLIENT));
      added.clients++;
    } else if (phone && !c.phone) {
      c.phone = phone;
      writes.set(c.id, pick({ ...c.saved, ...c }, CLIENT));
    }
    return c.id;
  }

  // An earlier import could save footer text after a number; match those on the 9 digits.
  const saved = new Map(current.policies.map(p => [/^\d{9}(?=\D)/.exec(p.policy_no)?.[0] ?? p.policy_no, p]));
  const seen = new Set(), policies = [], duplicates = [];
  for (const row of [...rows].sort((a, b) => Boolean(b.phone) - Boolean(a.phone))) {
    if (seen.has(row.policy_no)) { duplicates.push(`${row.policy_no} ${row.name}: listed twice`); continue; }
    seen.add(row.policy_no);
    const old = saved.get(row.policy_no);
    const { name, phone, ...details } = row;
    if (old) {
      updated++;
      // An older register must not undo a payment already marked in the app.
      const next_due = [old.next_due, details.next_due].filter(Boolean).sort().at(-1) ?? null;
      policies.push(pick({
        ...old, ...details, next_due: details.mode === 'single' ? null : next_due,
        // A later premium date means the lapsed policy was revived.
        lapsed_on: next_due > old.next_due ? null : old.lapsed_on,
        sum_assured: details.sum_assured ?? old.sum_assured, maturity_date: old.maturity_date || details.maturity_date,
      }, POLICY));
    } else {
      added.policies++;
      policies.push(pick({ ...details, id: newId(), client_id: clientFor(row), closed: false, claims: [] }, POLICY));
    }
  }
  for (const p of policies) { p.closed = Boolean(p.closed); p.claims ??= []; p.commissions ??= []; }
  return { clients: [...writes.values()], policies, added, updated, duplicates };
}

// ---------- other reports: claims and lapsed lists ----------
export const REPORTS = { due: 'Premium Due List', commission: 'Commission statement', register: 'Policy Register', maturity: 'Maturity claim report', sb: 'SB claim report', surrender: 'Surrender report', death: 'Death claim report', lapsed: 'Lapsed report' };

// The lines above the table on the first page: what the report says it is.
export function readHeading(pages) {
  const lines = [];
  for (const i of [...(pages[0] ?? [])].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.at(-1);
    if (line && line.y - i.y < 3) line.text += ' ' + i.str;
    else lines.push({ y: i.y, text: i.str });
  }
  const heading = [];
  for (const { text } of lines.slice(0, 8)) {
    if (/\b\d{9}\b|policy\s*(no\b|number)/i.test(text)) break; // the table starts here
    heading.push(text);
  }
  return heading.join(' | ');
}

// A key of REPORTS, or null when the heading does not say clearly enough.
export function classify(heading) {
  const h = heading.toLowerCase();
  if (/policy\s*register/.test(h)) return 'register';
  if (/commission/.test(h)) return 'commission';
  if (/premium\s*due\s*list/.test(h)) return 'due';
  if (/laps/.test(h)) return 'lapsed';
  const types = [['surrender', /surrender/], ['death', /death/], ['maturity', /maturity/], ['sb', /survival\s*benefit|\bsb\b/]]
    .filter(([, pattern]) => pattern.test(h));
  // A list of what is coming up, or of values, does not mean the claim was made.
  const notDone = /\b(due|eligible|eligibility|intimation|quotation|value|forthcoming|expected|upcoming)\b/.test(h);
  return types.length === 1 && !notDone ? types[0][0] : null;
}

export const policyNumbers = pages => [...new Set(pages.flat().flatMap(i => i.str.match(/(?<!\d)\d{9}(?!\d)/g) ?? []))];

// What a claim or lapsed report changes. Only policies already saved here are touched.
export function planStatus(type, numbers, current, today) {
  const saved = new Map(current.policies.map(p => [p.policy_no, p]));
  const policies = [], unknown = [], unchanged = [];
  for (const number of numbers) {
    const p = saved.get(number);
    if (!p) { unknown.push(number); continue; }
    const claims = p.claims ?? [];
    const ended = claims.some(c => endsPolicy(c.type));
    let change = null;
    if (type === 'lapsed') {
      if (!p.closed && !ended && !['lapsed', 'paidup', 'matured', null].includes(dueStatus(p, today))) change = { lapsed_on: today };
    } else if (!claims.some(c => c.type === type) && !(ended && endsPolicy(type))) {
      change = { claims: [...claims, { type, date: today }], closed: p.closed || endsPolicy(type), lapsed_on: null };
    }
    if (!change) { unchanged.push(number); continue; }
    const next = pick({ ...p, ...change }, POLICY);
    next.closed = Boolean(next.closed);
    next.claims ??= [];
    next.commissions ??= [];
    policies.push(next);
  }
  return { clients: [], policies, unknown, unchanged };
}

// ---------- monthly commission statement ----------
const AMOUNT = /^-?[\d,]+\.\d{2}$/;
const number = text => Number(text.replace(/,/g, ''));
const paise = n => Math.round(n * 100) / 100;

// "Batch : 2nd of 11/2026", in the same order as the heading form.
function footerPeriod(text) {
  const m = /batch\s*:\s*(\w+)\s*of\s*(\d{2})\/(\d{4})/i.exec(text);
  return m && [m[0], m[2], m[3], m[1]];
}

export function parseCommission(pages) {
  const text = pages.flat().map(i => i.str).join(' ');
  const period = /(\d{2})\/(\d{4})\s*\(\s*(\w+)\s*batch/i.exec(text) ?? footerPeriod(text);
  if (!period || Number(period[1]) < 1 || Number(period[1]) > 12) throw new Error('Not changed: the month and batch of this commission statement could not be read.');
  const rows = new Map();
  for (const items of pages) {
    for (const anchor of items.filter(i => /^\d{9}$/.test(i.str))) {
      // Premium and commission are the last two amounts on the policy's line.
      const amounts = items.filter(i => Math.abs(i.y - anchor.y) < 3 && i.x > anchor.x && AMOUNT.test(i.str)).sort((a, b) => a.x - b.x).slice(-2);
      if (amounts.length < 2) continue;
      const row = rows.get(anchor.str) ?? { policy_no: anchor.str, premium: 0, commission: 0 };
      row.premium = paise(row.premium + number(amounts[0].str));
      row.commission = paise(row.commission + number(amounts[1].str));
      rows.set(anchor.str, row);
    }
  }
  if (!rows.size) throw new Error('No commission lines found. This needs the text PDF from LIC, not a scan or photo.');
  const total = /Grand Total\s+Premium\s*:\s*(-?[\d,]+\.\d{2})\s+Commission\s*:\s*(-?[\d,]+\.\d{2})/i.exec(text);
  const list = [...rows.values()];
  const read = paise(list.reduce((sum, r) => sum + r.commission, 0));
  return { month: `${period[2]}-${period[1]}`, batch: period[3].toLowerCase(), rows: list, read, total: total ? number(total[2]) : null };
}

// Only policies already saved here get the commission; the rest are listed.
export function planCommission({ month, batch, rows }, current) {
  const saved = new Map(current.policies.map(p => [p.policy_no, p]));
  const policies = [], unknown = [];
  for (const row of rows) {
    const p = saved.get(row.policy_no);
    if (!p) { unknown.push(row); continue; }
    const next = pick({ ...p, commissions: withCommission(p, month, row.commission, batch) }, POLICY);
    next.closed = Boolean(next.closed);
    next.claims ??= [];
    policies.push(next);
  }
  return { clients: [], policies, unknown };
}

// ---------- premium due list ----------
// The list gives the first unpaid month (FUP); the day is the one the policy started on.
export function parseDueList(pages) {
  const rows = new Map();
  for (const items of pages) {
    // The serial number can share the policy number's text: "2 309251472".
    for (const anchor of items.filter(i => /^(\d+\s+)?\d{9}$/.test(i.str))) {
      const policy_no = anchor.str.slice(-9);
      const line = items.filter(i => Math.abs(i.y - anchor.y) < 3 && i.x > anchor.x).sort((a, b) => a.x - b.x);
      const start = toDate(line.find(i => /^\d{2}\/\d{2}\/\d{4}$/.test(i.str))?.str ?? '');
      const fup = line.map(i => /^(0[1-9]|1[0-2])\/(\d{4})$/.exec(i.str)).find(Boolean);
      if (!start || !fup) continue;
      const months = (fup[2] - start.slice(0, 4)) * 12 + (fup[1] - start.slice(5, 7));
      // Total premium is the last whole number on the line.
      const total = Number(line.findLast(i => /^\d+$/.test(i.str))?.str ?? 0);
      rows.set(policy_no, { policy_no, next_due: addMonths(start, months), total });
    }
  }
  if (!rows.size) throw new Error('No due premiums found. This needs the text PDF from LIC, not a scan or photo.');
  const text = pages.flat().map(i => i.str).join(' ');
  const month = /For\s+(0[1-9]|1[0-2])\/(\d{4})/i.exec(text);
  const grand = /Grand Total\s+Premium\s*:\s*(\d+)/i.exec(text);
  const list = [...rows.values()];
  return {
    rows: list, month: month ? `${month[2]}-${month[1]}` : null,
    read: list.reduce((sum, r) => sum + r.total, 0), total: grand ? Number(grand[1]) : null,
  };
}

// Sets each due date to what LIC lists as unpaid. Dates that move back are reported.
export function planDue({ rows }, current) {
  const saved = new Map(current.policies.map(p => [p.policy_no, p]));
  const policies = [], unknown = [], earlier = [];
  let same = 0;
  for (const row of rows) {
    const p = saved.get(row.policy_no);
    if (!p) { unknown.push(row); continue; }
    if (p.closed || p.mode === 'single' || p.next_due === row.next_due) { same++; continue; }
    const back = p.next_due > row.next_due;
    if (back) earlier.push({ policy_no: p.policy_no, was: p.next_due, now: row.next_due });
    // A date that moves forward means a lapsed policy was revived.
    const next = pick({ ...p, next_due: row.next_due, lapsed_on: p.next_due && !back ? null : p.lapsed_on }, POLICY);
    next.closed = false;
    next.claims ??= [];
    next.commissions ??= [];
    policies.push(next);
  }
  return { clients: [], policies, unknown, earlier, same };
}
