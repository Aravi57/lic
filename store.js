// Accounts and data live in Supabase.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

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
    // Insert or update by id, in batches. Clients go first: policies point to them.
    async restore(rows) {
      for (const kind of ['clients', 'policies']) {
        for (let i = 0; i < rows[kind].length; i += 500) check(await db.from(TABLES[kind]).upsert(rows[kind].slice(i, i + 500)));
      }
    },
    async remove(kind, id) { check(await db.from(TABLES[kind]).delete().eq('id', id)); },
  };
}
