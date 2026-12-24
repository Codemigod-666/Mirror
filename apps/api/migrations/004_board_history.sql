-- who made each stored update, when the sync server knows it
alter table board_updates add column user_id uuid references users(id) on delete set null;

-- Every snapshot is the whole board state at one moment, and each one is a version in the history.
-- Loading a board reads the newest snapshot plus the updates that are still in board_updates.
create table board_snapshots (
  id            bigserial primary key,
  board_id      uuid not null references boards(id) on delete cascade,
  data          bytea not null,
  object_count  integer not null,
  -- users whose updates went into this snapshot since the one before it
  authors       uuid[] not null default '{}',
  restored_from bigint references board_snapshots(id) on delete set null,
  -- time of the newest edit inside this snapshot
  edited_at     timestamptz not null,
  created_at    timestamptz not null default now()
);
create index board_snapshots_board_idx on board_snapshots (board_id, id desc);
