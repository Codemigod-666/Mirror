create table board_updates (
  id         bigserial primary key,
  board_id   uuid not null references boards(id) on delete cascade,
  data       bytea not null,
  created_at timestamptz not null default now()
);
create index board_updates_board_idx on board_updates (board_id, id);
