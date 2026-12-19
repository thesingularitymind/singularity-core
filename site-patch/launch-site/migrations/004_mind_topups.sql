-- Top-ups recorded for the Mind's treasury. Additive only: one new table. Token only, never public.
-- NOT RUN against anything live.
create table if not exists mind_topups (
  id          text primary key,
  amount_usd  numeric(10,2) not null check (amount_usd > 0 and amount_usd <= 10000),
  note        text,
  created_at  timestamptz not null default now()
);
-- Rollback (only with a yes):  drop table if exists mind_topups;
