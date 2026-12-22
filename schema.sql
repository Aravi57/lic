-- Renewal Book tables (la_ prefix).
create table public.la_clients (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  phone text,
  dob date,
  address text,
  notes text,
  created_at timestamptz not null default now(),
  unique (id, agent_id)
);

create table public.la_policies (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  client_id uuid not null,
  policy_no text not null check (length(trim(policy_no)) > 0),
  plan text,
  sum_assured numeric check (sum_assured >= 0),
  premium numeric not null check (premium >= 0),
  mode text not null check (mode in ('monthly','quarterly','half-yearly','yearly','single')),
  start_date date not null,
  maturity_date date,
  next_due date,
  closed boolean not null default false,
  created_at timestamptz not null default now(),
  unique (agent_id, policy_no),
  -- a policy can only belong to a client of the same agent
  foreign key (client_id, agent_id) references public.la_clients (id, agent_id) on delete cascade
);

create index la_clients_agent_idx on public.la_clients (agent_id);
create index la_policies_client_idx on public.la_policies (client_id, agent_id);

alter table public.la_clients enable row level security;
alter table public.la_policies enable row level security;

create policy la_clients_own on public.la_clients for all to authenticated
  using (agent_id = (select auth.uid())) with check (agent_id = (select auth.uid()));
create policy la_policies_own on public.la_policies for all to authenticated
  using (agent_id = (select auth.uid())) with check (agent_id = (select auth.uid()));

revoke all on public.la_clients, public.la_policies from anon, authenticated;
grant select, insert, update, delete on public.la_clients, public.la_policies to authenticated;

-- Claims recorded on a policy: [{"type": "sb", "date": "2026-01-31"}]
alter table public.la_policies add column claims jsonb not null default '[]'::jsonb check (jsonb_typeof(claims) = 'array');

-- Set when a lapsed report from LIC lists the policy; cleared once a premium is paid.
alter table public.la_policies add column lapsed_on date;

-- Commission received on a policy, one entry a month: [{"month": "2026-12", "amount": 250}]
alter table public.la_policies add column commissions jsonb not null default '[]'::jsonb check (jsonb_typeof(commissions) = 'array');

-- Reminders sent about a policy: [{"date": "2026-12-22", "how": "whatsapp", "about": "2027-01-05"}]
alter table public.la_policies add column reminders jsonb not null default '[]'::jsonb check (jsonb_typeof(reminders) = 'array');
