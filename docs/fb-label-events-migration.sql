-- Business Suite inbox labels, as Facebook reports them through the Page
-- webhook (field "inbox_labels"). A chat's current labels are the latest
-- action per (psid, label_id).
create table if not exists fb_label_events (
  id bigserial primary key,
  psid text not null,
  label_id text not null,
  label_name text not null,
  action text not null check (action in ('add', 'remove')),
  event_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists fb_label_events_psid on fb_label_events (psid, label_id, event_at desc);
create index if not exists fb_label_events_at on fb_label_events (event_at desc);
alter table fb_label_events enable row level security;
