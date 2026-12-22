# lic

Premium dues and follow-ups for insurance agents. Independent tool, not made or endorsed by LIC of India.

- Run: `node serve.mjs`, then open http://localhost:4173
- Check the date rules: `node test.mjs`
- Database: `schema.sql` (tables `la_clients`, `la_policies`, already applied to Supabase)
- Settings: `config.js` holds the publishable Supabase URL and key

Grace periods are assumed to be 15 days for monthly and 30 days otherwise. Check them against each plan's terms.

## Backup and restore

Use **Download backup** and **Restore backup** in **Settings**. Restore adds or replaces records and never deletes. The file holds client personal details, so keep it private.

## Import from PDF

In **Settings**, use **Import from PDF** with a "Policy Register" PDF. It is read on your device. Policies are matched by number and grouped by client name and mobile. Maturity dates are worked out from the plan's term.

## Calculator

`calc.js` holds the premium rates (LIC sales brochures in force from 22 Sep 2025) and bonus rates (LIC valuation of 31 March 2021, for the earlier version of each plan). Update them there when LIC publishes new ones, then run `node test.mjs`.
