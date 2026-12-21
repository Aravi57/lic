# lic

Premium dues and follow-ups for insurance agents. Independent tool, not made or endorsed by LIC of India.

- Run: `node serve.mjs`, then open http://localhost:4173
- Check the date rules: `node test.mjs`
- Database: `schema.sql` (tables `la_clients`, `la_policies`, already applied to Supabase)
- Settings: `config.js` holds the publishable Supabase URL and key

Grace periods are assumed to be 15 days for monthly and 30 days otherwise. Check them against each plan's terms.

## Backup and restore

Signed in, use **Download backup** and **Restore backup** at the bottom of any screen. Restore adds or replaces records and never deletes. The file holds client personal details, so keep it private.
