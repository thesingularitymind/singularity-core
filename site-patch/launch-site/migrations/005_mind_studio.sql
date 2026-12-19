-- Public Mind Studio wall pieces and anonymous aggregate reactions/views.
-- Additive only: zero PII, zero cookies, zero IP storage. NOT RUN against anything live.
create table if not exists mind_studio_pieces (
  id          text primary key,
  kind        text not null,
  medium      text not null,
  title       text not null,
  author      text not null,
  featured    boolean not null default false,
  version     integer not null default 1,
  data        jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists mind_studio_feedback (
  piece_id    text primary key references mind_studio_pieces(id) on delete cascade,
  views       integer not null default 0,
  spark       integer not null default 0,
  wild        integer not null default 0,
  deep        integer not null default 0,
  replay      integer not null default 0,
  updated_at  timestamptz not null default now()
);
-- Rollback (only with a yes): drop table if exists mind_studio_feedback; drop table if exists mind_studio_pieces;
