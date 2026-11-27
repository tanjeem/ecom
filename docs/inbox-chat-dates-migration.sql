-- The date a chat's order belongs on, chosen in the Inbox Orders tab.
-- Works like a Business Suite date label: the latest choice wins.
create table if not exists inbox_chat_dates (
  conversation_id text primary key,
  psid text,
  fb_name text,
  order_date date not null,
  set_by text,
  set_at timestamptz not null default now()
);
create index if not exists inbox_chat_dates_date on inbox_chat_dates (order_date);
alter table inbox_chat_dates enable row level security;
