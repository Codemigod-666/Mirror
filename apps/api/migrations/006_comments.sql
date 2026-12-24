-- Comments live in Postgres, not in the board data (decision 9).
-- object_id is the Yjs object id. It has no foreign key, so a comment stays readable after its object is deleted.
create table comments (
  id         uuid primary key default gen_random_uuid(),
  board_id   uuid not null references boards(id) on delete cascade,
  object_id  text not null,
  parent_id  uuid references comments(id) on delete cascade,
  author_id  uuid not null references users(id) on delete cascade,
  body       text not null,
  created_at timestamptz not null default now(),
  -- a deleted comment keeps its row (with an empty body) so the replies under it stay readable
  deleted_at timestamptz
);
create index comments_board_idx on comments (board_id, created_at);
create index comments_parent_idx on comments (parent_id);

-- One row per mention. The row is both the mention and the mentioned person's notification.
create table notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id) on delete cascade,
  board_id   uuid not null references boards(id) on delete cascade,
  comment_id uuid not null references comments(id) on delete cascade,
  created_at timestamptz not null default now(),
  read_at    timestamptz,
  unique (comment_id, user_id)
);
create index notifications_user_idx on notifications (user_id, created_at desc);
