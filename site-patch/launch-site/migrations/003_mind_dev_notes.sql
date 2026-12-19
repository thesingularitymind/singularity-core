-- Private dev notes for the Mind. Additive only: one new table, nothing existing is altered.
-- The server runs this at startup (CREATE TABLE IF NOT EXISTS). Read and written only with x-mind-token.
-- NOT RUN against anything live.
create table if not exists mind_dev_notes (
  id          text primary key,
  text        text not null check (char_length(text) between 1 and 1000),
  status      text not null default 'active' check (status in ('active', 'archived')),
  once        boolean not null default false,   -- one-off: the Mind applies it to one entry, then retires it
  expires     date,                             -- optional last day the note applies
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
-- Rollback (only with a yes):  drop table if exists mind_dev_notes;
