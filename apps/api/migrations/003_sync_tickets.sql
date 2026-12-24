-- one-time tickets for opening a live connection (task 17); only a hash of the ticket is stored
create table sync_tickets (
  hash       bytea primary key,
  user_id    uuid not null references users(id) on delete cascade,
  board_id   uuid not null references boards(id) on delete cascade,
  expires_at timestamptz not null
);
create index sync_tickets_expires_idx on sync_tickets (expires_at);
