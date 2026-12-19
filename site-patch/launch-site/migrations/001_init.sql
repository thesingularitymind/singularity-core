-- The Singularity launch site: Wall notes + Side Quests leaderboards.
-- For the NEW launch-site Railway service's Postgres (DATABASE_URL).
-- The server also creates these tables itself at startup (CREATE TABLE IF NOT EXISTS).
-- NOT RUN against anything live.

create sequence if not exists wall_note_seq start 1;

create table if not exists wall_notes (
  seq         bigserial primary key,
  id          text unique,                         -- W-0001, set right after insert
  type        text not null check (type in ('message','link','hello')),
  body        text not null default '' check (char_length(body) <= 240),
  handle      text not null default 'anon',
  url         text,
  host        text,
  color       smallint not null default 1 check (color between 1 and 6),
  rotation    real not null default 0,
  status      text not null default 'approved' check (status in ('approved','pending','hidden')),
  flags       text[] not null default '{}',
  reports     integer not null default 0,
  mind_read   jsonb,
  mind_reply  text,
  created_at  timestamptz not null default now(),
  client_hash text                                 -- hashed IP, rate limiting only, never shown
);
create index if not exists wall_notes_status_idx on wall_notes (status, created_at desc);

create table if not exists quest_scores (
  id          bigserial primary key,
  game        text not null check (game in ('escape-velocity','turing-test','compute-reflex','neural-snake')),
  handle      text not null check (handle ~ '^[A-Za-z0-9_]{2,16}$'),
  score       integer not null check (score >= 0),
  duration_ms integer,
  status      text not null default 'visible' check (status in ('visible','hidden')),
  created_at  timestamptz not null default now(),
  client_hash text
);
create index if not exists quest_scores_board_idx on quest_scores (game, status, score desc, created_at);
