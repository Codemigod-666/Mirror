-- Background AI jobs (decision 4: a Postgres table, not Redis). The ai-worker service claims rows with
-- "for update skip locked" and holds a lease (locked_until). A worker that dies leaves its lease to expire,
-- and another worker picks the job up again. The result itself is recorded in the board data (decision 6).
create table ai_jobs (
  id           uuid primary key default gen_random_uuid(),
  board_id     uuid not null references boards(id) on delete cascade,
  user_id      uuid not null references users(id) on delete cascade,
  kind         text not null check (kind in ('cluster','diagram','summary')),
  input        jsonb not null,
  status       text not null default 'queued' check (status in ('queued','running','done','failed')),
  progress     int not null default 0 check (progress between 0 and 100),
  stage        text not null default 'waiting',
  attempts     int not null default 0,
  run_after    timestamptz not null default now(),
  locked_until timestamptz,
  error        text,
  result       jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index ai_jobs_pick_idx on ai_jobs (created_at) where status in ('queued','running');
create index ai_jobs_board_idx on ai_jobs (board_id, created_at desc);

-- Daily AI use (decision 10). Separate from ai_jobs, which is deleted with its board, so deleting a board
-- cannot give runs back. No foreign keys on purpose: nothing deleted elsewhere may lower the count.
create table ai_usage (
  day     date not null,
  user_id uuid not null,
  runs    int  not null default 0 check (runs >= 0),
  primary key (day, user_id)
);
