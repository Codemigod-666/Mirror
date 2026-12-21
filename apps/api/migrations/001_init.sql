create extension if not exists pgcrypto;

create table users (
  id            uuid primary key default gen_random_uuid(),
  email         text not null unique,
  name          text not null,
  password_hash text not null,
  created_at    timestamptz not null default now()
);

create table workspaces (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  owner_id   uuid not null references users(id),
  created_at timestamptz not null default now()
);

create table workspace_members (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id      uuid not null references users(id) on delete cascade,
  role         text not null check (role in ('owner','editor','commenter','viewer')),
  primary key (workspace_id, user_id)
);

create table boards (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  title        text not null,
  created_by   uuid not null references users(id),
  created_at   timestamptz not null default now()
);

-- A user's role on a board; overrides the workspace role when present.
create table board_members (
  board_id uuid not null references boards(id) on delete cascade,
  user_id  uuid not null references users(id) on delete cascade,
  role     text not null check (role in ('owner','editor','commenter','viewer')),
  primary key (board_id, user_id)
);

create table share_links (
  token      text primary key,
  board_id   uuid not null references boards(id) on delete cascade,
  role       text not null check (role in ('editor','commenter','viewer')),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz
);
