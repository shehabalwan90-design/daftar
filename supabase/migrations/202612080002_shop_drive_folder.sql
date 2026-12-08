-- Store per-shop selected Google Drive folder id and name
alter table public.shops
  add column if not exists drive_folder_id text,
  add column if not exists drive_folder_name text;
