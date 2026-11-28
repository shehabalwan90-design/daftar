alter table public.shops
  add column if not exists currency text not null default 'YER';

alter table public.customers
  add column if not exists blocked boolean not null default false,
  add column if not exists blocked_at timestamptz;

alter table public.products
  add column if not exists cost_price numeric(14,2),
  add column if not exists expiry_date text;

create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null,
  phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.supplier_transactions (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  type text not null check (type in ('debt', 'payment')),
  amount numeric(14,2) not null check (amount >= 0),
  items_description text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.cash_sales (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  items jsonb not null default '[]'::jsonb,
  amount numeric(14,2) not null check (amount >= 0),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
