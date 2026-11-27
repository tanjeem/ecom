-- The date a chat's order belongs on, chosen in the Inbox Orders tab or read
-- from a Business Suite date label by the Chrome add-on. The latest choice wins.
create table if not exists inbox_chat_dates (
  conversation_id text primary key,
  psid text,
  fb_name text,
  order_date date,              -- null: someone took the date off in the app
  set_by text,
  set_at timestamptz not null default now()
);
create index if not exists inbox_chat_dates_date on inbox_chat_dates (order_date);
alter table inbox_chat_dates enable row level security;

-- v2: the date the chat's Business Suite labels last gave (Chrome add-on).
-- A label only moves the order when it changes, so a date picked in the app
-- afterwards isn't undone the next time the add-on sees the same label.
alter table inbox_chat_dates add column if not exists label_date date;
alter table inbox_chat_dates alter column order_date drop not null;
