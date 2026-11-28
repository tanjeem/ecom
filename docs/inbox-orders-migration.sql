-- Draft orders read from the Facebook inbox. Confirmed inbox orders stay
-- separate from WooCommerce orders (so website metrics & ROAS stay clean),
-- deduct WooCommerce product stock on confirmation, and book straight to Pathao.
create table if not exists inbox_order_drafts (
  id uuid primary key default gen_random_uuid(),
  conversation_id text not null,
  order_date date not null,                       -- Dhaka calendar day the order belongs to
  date_source text not null default 'auto' check (date_source in ('auto', 'tag')),
  details_at timestamptz,                         -- when the customer sent their phone number
  fb_name text,
  chat_link text,
  status text not null default 'pending' check (status in ('pending', 'confirming', 'confirmed', 'skipped', 'cancelled', 'trash')),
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

-- v2: separate inbox orders (stock deduction + direct Pathao booking without creating a WooCommerce order)
alter table inbox_order_drafts add column if not exists order_number text;
alter table inbox_order_drafts add column if not exists stock_deducted boolean not null default false;
alter table inbox_order_drafts add column if not exists pathao_consignment_id text;
alter table inbox_order_drafts add column if not exists pathao_status text;
alter table inbox_order_drafts add column if not exists pathao_delivery_fee numeric;
alter table inbox_order_drafts add column if not exists pathao_booked_at timestamptz;
create index if not exists inbox_order_drafts_consignment on inbox_order_drafts (pathao_consignment_id) where pathao_consignment_id is not null;

-- v3: exchange orders (stock deducted without adding product price) & custom COD total override
alter table inbox_order_drafts add column if not exists order_type text not null default 'new' check (order_type in ('new', 'exchange'));
alter table inbox_order_drafts add column if not exists custom_total numeric;

-- v4: allow cancelled and trash statuses on inbox orders
alter table inbox_order_drafts drop constraint if exists inbox_order_drafts_status_check;
alter table inbox_order_drafts add constraint inbox_order_drafts_status_check
  check (status in ('pending', 'confirming', 'confirmed', 'skipped', 'cancelled', 'trash'));
