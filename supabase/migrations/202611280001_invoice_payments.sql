alter table public.transactions
  add column if not exists invoice_id uuid;

create index if not exists transactions_invoice_id_idx
  on public.transactions(invoice_id)
  where invoice_id is not null;
