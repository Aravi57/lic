// Two interchangeable stores: Supabase (real) and this browser only (sample data).
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { iso } from './logic.js';

const TABLES = { clients: 'la_clients', policies: 'la_policies' };

export async function cloudStore() {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/+esm');
  const db = createClient(SUPABASE_URL, SUPABASE_KEY);
  const check = ({ data, error }) => { if (error) throw error; return data; };
  // The API returns at most 1000 rows per request, so read in pages.
  async function all(table) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const page = check(await db.from(table).select('*').order('id').range(from, from + 999));
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
  }
  return {
    demo: false,
    async user() { return (await db.auth.getSession()).data.session?.user ?? null; },
    async signIn(email, password) { check(await db.auth.signInWithPassword({ email, password })); },
    async signUp(email, password) {
      const data = check(await db.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } }));
      return Boolean(data.session); // false: email confirmation needed first
    },
    async signOut() { check(await db.auth.signOut()); },
    async load() { return { clients: await all(TABLES.clients), policies: await all(TABLES.policies) }; },
    async save(kind, row) {
      const { id, ...fields } = row;
      const q = db.from(TABLES[kind]);
      return check(await (id ? q.update(fields).eq('id', id) : q.insert(fields)).select().single());
    },
    async remove(kind, id) { check(await db.from(TABLES[kind]).delete().eq('id', id)); },
  };
}

export function demoStore() {
  const KEY = 'renewal-book-demo';
  const read = () => JSON.parse(localStorage.getItem(KEY) || 'null') ?? sample();
  const write = data => localStorage.setItem(KEY, JSON.stringify(data));
  write(read());
  return {
    demo: true,
    async user() { return { email: 'Sample data' }; },
    async signOut() {},
    async load() { return read(); },
    async save(kind, row) {
      const data = read();
      if (kind === 'policies' && data.policies.some(p => p.policy_no === row.policy_no && p.id !== row.id)) {
        throw { code: '23505' };
      }
      const saved = { ...data[kind].find(r => r.id === row.id), ...row, id: row.id || crypto.randomUUID() };
      data[kind] = [...data[kind].filter(r => r.id !== saved.id), saved];
      write(data);
      return saved;
    },
    async remove(kind, id) {
      const data = read();
      data[kind] = data[kind].filter(r => r.id !== id);
      if (kind === 'clients') data.policies = data.policies.filter(p => p.client_id !== id);
      write(data);
    },
  };
}

// Invented people, dated relative to today so every section has something.
function sample() {
  const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
  const years = (s, n) => `${Number(s.slice(0, 4)) + n}${s.slice(4)}`.replace('-02-29', '-02-28');
  const clients = [
    ['c1', 'Meena Raghavan', '9000000001', years(day(3), -41)],
    ['c2', 'Senthil Kumar', '9000000002', years(day(120), -35)],
    ['c3', 'Abdul Rahim', '9000000003', years(day(12), -52)],
    ['c4', 'Priya Natarajan', '9000000004', years(day(200), -29)],
  ].map(([id, name, phone, dob]) => ({ id, name, phone, dob, address: '', notes: '' }));
  const policies = [
    ['p1', 'c1', 'DEMO-1001', 'Endowment', 500000, 12450, 'quarterly', 3],
    ['p2', 'c2', 'DEMO-1002', 'Term cover', 2500000, 18900, 'yearly', -9],
    ['p3', 'c3', 'DEMO-1003', 'Money back', 300000, 2140, 'monthly', -40],
    ['p4', 'c4', 'DEMO-1004', 'Child plan', 800000, 24300, 'half-yearly', 19],
    ['p5', 'c1', 'DEMO-1005', 'Pension', 1000000, 36000, 'yearly', 150],
  ].map(([id, client_id, policy_no, plan, sum_assured, premium, mode, due]) => ({
    id, client_id, policy_no, plan, sum_assured, premium, mode, closed: false,
    next_due: day(due), start_date: years(day(due), -5), maturity_date: id === 'p1' ? day(45) : years(day(due), 15),
  }));
  return { clients, policies };
}
