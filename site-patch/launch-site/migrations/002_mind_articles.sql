-- Mind daily articles. One row per New York date (the idempotency key). Additive only: a new table,
-- nothing existing is altered. The server runs this at startup (CREATE TABLE IF NOT EXISTS), so it
-- takes effect on the first deploy that includes it. NOT RUN against anything live.
create table if not exists mind_articles (
  date          text primary key check (date ~ '^\d{4}-\d{2}-\d{2}$'),
  day           integer not null,
  content_hash  text not null,          -- sha256(title + body); same hash = no-op
  data          jsonb not null,         -- the public article (title, body, read_today, facts, onchain...)
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists mind_articles_day_idx on mind_articles (day desc);
-- Rollback (only with a yes):  drop table if exists mind_articles;
