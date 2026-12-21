// Reads a "Policy Register" PDF into clients and policies. The file never leaves the device.
import { addMonths } from './logic.js';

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
      .sort((a, b) => b.y - a.y).map(a => ({ y: a.y, cells: {} }));
    for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
      // A cell that wraps continues just below its row, so take the closest row above.
      const row = anchors.findLast(a => a.y >= item.y - 4 && a.y - item.y < 22);
      const column = item.x > 36 && COLUMNS.find(([, right]) => item.x < right);
      if (row && column) (row.cells[column[0]] ??= []).push(item.str);
    }
    for (const { cells } of anchors) {
      found++;
      const get = (key, gap = '') => (cells[key] ?? []).join(gap);
      const policy_no = get('policy_no'), name = get('name', ' ').replace(/\s+/g, ' ');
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
const POLICY = ['id', 'client_id', 'policy_no', 'plan', 'sum_assured', 'premium', 'mode', 'start_date', 'maturity_date', 'next_due', 'closed', 'claims'];
const pick = (row, fields) => Object.fromEntries(fields.map(f => [f, row[f] ?? null]));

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

  const saved = new Map(current.policies.map(p => [p.policy_no, p]));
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
        sum_assured: details.sum_assured ?? old.sum_assured, maturity_date: old.maturity_date || details.maturity_date,
      }, POLICY));
    } else {
      added.policies++;
      policies.push(pick({ ...details, id: newId(), client_id: clientFor(row), closed: false, claims: [] }, POLICY));
    }
  }
  for (const p of policies) { p.closed = Boolean(p.closed); p.claims ??= []; }
  return { clients: [...writes.values()], policies, added, updated, duplicates };
}
