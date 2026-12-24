-- A stable id lets an owner delete a link without putting the secret token in a URL.
alter table share_links add column id uuid not null default gen_random_uuid();
create unique index share_links_id_idx on share_links (id);
create index share_links_board_idx on share_links (board_id);
