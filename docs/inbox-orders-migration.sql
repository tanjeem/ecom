-- Draft orders read from the Facebook inbox. Nothing here reaches WooCommerce
-- until someone presses Confirm in the Inbox Orders tab.
create table if not exists inbox_order_drafts (
  id uuid primary key default gen_random_uuid(),
  conversation_id text not null,
  order_date date not null,                       -- Dhaka calendar day the order belongs to
  date_source text not null default 'auto' check (date_source in ('auto', 'tag')),
  details_at timestamptz,                         -- when the customer sent their phone number
  fb_name text,
  chat_link text,
  status text not null default 'pending' check (status in ('pending', 'confirming', 'confirmed', 'skipped')),
  edited boolean not null default false,          -- edited drafts are never overwritten by a re-scan
  name text,
  phone text,
  address text,
  city text,
  email text,
  items jsonb not null default '[]',              -- InboxOrderLineItem[] plus size hints
  delivery_charge numeric not null default 0,
  notes jsonb not null default '[]',              -- hints for the reviewer (advance asked, photo-only product…)
  excerpt jsonb not null default '[]',            -- the chat messages around the order details
  duplicate_of jsonb,                             -- website orders with the same phone around that date
  woo_order_id bigint,
  confirmed_by text,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (conversation_id, order_date)
);
create index if not exists inbox_order_drafts_date on inbox_order_drafts (order_date desc);

-- Customer details: only the server (service-role key) may read or write.
alter table inbox_order_drafts enable row level security;
