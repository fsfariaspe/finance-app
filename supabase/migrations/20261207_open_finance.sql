-- ============================================================================
-- Migration Fase 2: Open Finance (Meu Pluggy)
-- Execute este arquivo no SQL Editor do Supabase (é seguro rodar mais de 1 vez).
-- ============================================================================

alter table public.cards
  add column if not exists pluggy_item_id text;

create table if not exists public.pluggy_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  pluggy_item_id text not null,
  institution_name text not null,
  status text not null default 'ACTIVE',
  last_synced_at timestamptz,
  last_error text default '',
  created_at timestamptz not null default now(),
  unique (user_id, pluggy_item_id)
);

create index if not exists idx_pluggy_connections_user
  on public.pluggy_connections (user_id);

create index if not exists idx_transactions_user_needs_review
  on public.transactions (user_id, needs_review)
  where needs_review = true;

alter table public.pluggy_connections enable row level security;

drop policy if exists "pluggy_connections_all_own" on public.pluggy_connections;
create policy "pluggy_connections_all_own" on public.pluggy_connections
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update, delete on table public.pluggy_connections to authenticated;
grant all on table public.pluggy_connections to service_role;

-- Garante constraint UNIQUE completa para compatibilidade com upsert (ON CONFLICT)
drop index if exists public.idx_transactions_user_external_id;
alter table public.transactions
  drop constraint if exists transactions_user_external_id_unique;
alter table public.transactions
  add constraint transactions_user_external_id_unique unique (user_id, external_id);
