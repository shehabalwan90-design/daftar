-- Add missing columns for shops, transactions, cash_sales, supplier_transactions
alter table public.shops
  add column if not exists email text;

alter table public.transactions
  add column if not exists discount_amount numeric(14,2) not null default 0,
  add column if not exists payment_kind text check (payment_kind in ('payment', 'discount'));

alter table public.supplier_transactions
  add column if not exists items jsonb not null default '[]'::jsonb;

alter table public.cash_sales
  add column if not exists customer_id uuid references public.customers(id) on delete set null,
  add column if not exists customer_name text;

-- Audit log table scoped by shop_id
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  entity_type text not null,
  entity_id text not null,
  action text not null,
  summary text not null,
  changes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists suppliers_shop_id_idx on public.suppliers(shop_id);
create index if not exists supplier_transactions_shop_id_idx on public.supplier_transactions(shop_id, supplier_id);
create index if not exists cash_sales_shop_id_idx on public.cash_sales(shop_id, created_at);
create index if not exists audit_logs_shop_id_idx on public.audit_logs(shop_id, created_at desc);

-- Triggers for last-write-wins on extended tables
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'suppliers_last_write_wins') then
    create trigger suppliers_last_write_wins before update on public.suppliers
      for each row execute function public.keep_latest_record();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'supplier_transactions_last_write_wins') then
    create trigger supplier_transactions_last_write_wins before update on public.supplier_transactions
      for each row execute function public.keep_latest_record();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'cash_sales_last_write_wins') then
    create trigger cash_sales_last_write_wins before update on public.cash_sales
      for each row execute function public.keep_latest_record();
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'audit_logs_last_write_wins') then
    create trigger audit_logs_last_write_wins before update on public.audit_logs
      for each row execute function public.keep_latest_record();
  end if;
end;
$$;

-- Strict Row-Level Security on ALL shop-scoped tables
alter table public.suppliers enable row level security;
alter table public.supplier_transactions enable row level security;
alter table public.cash_sales enable row level security;
alter table public.audit_logs enable row level security;

drop policy if exists "Owners manage shop suppliers" on public.suppliers;
create policy "Owners manage shop suppliers" on public.suppliers for all
  using (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = auth.uid()))
  with check (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = auth.uid()));

drop policy if exists "Owners manage shop supplier transactions" on public.supplier_transactions;
create policy "Owners manage shop supplier transactions" on public.supplier_transactions for all
  using (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = auth.uid()))
  with check (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = auth.uid()));

drop policy if exists "Owners manage shop cash sales" on public.cash_sales;
create policy "Owners manage shop cash sales" on public.cash_sales for all
  using (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = auth.uid()))
  with check (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = auth.uid()));

drop policy if exists "Owners manage shop audit logs" on public.audit_logs;
create policy "Owners manage shop audit logs" on public.audit_logs for all
  using (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = auth.uid()))
  with check (exists (select 1 from public.shops s where s.id = shop_id and s.owner_id = auth.uid()));

-- Add new tables to Supabase realtime publication
do $$
declare
  table_name text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach table_name in array array['suppliers', 'supplier_transactions', 'cash_sales', 'audit_logs'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = table_name
      ) then
        execute format('alter publication supabase_realtime add table public.%I', table_name);
      end if;
    end loop;
  end if;
end;
$$;
