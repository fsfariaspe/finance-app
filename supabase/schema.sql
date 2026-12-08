-- ============================================================================
-- Finance App — Schema PostgreSQL + Row Level Security (Supabase)
-- Execute este arquivo inteiro no SQL Editor do seu projeto Supabase.
-- ============================================================================

-- 1. Perfis (configurações do titular)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  pix_key text default '',
  default_alert_days integer not null default 3 check (default_alert_days between 0 and 30),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Cartões e meios de pagamento
create table if not exists public.cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  bank_name text,
  closing_days_before integer not null default 7 check (closing_days_before between 0 and 30),
  due_day integer not null default 10 check (due_day between 1 and 31),
  is_credit boolean not null default true,
  active boolean not null default true,
  -- Preparado para Fase 2 (Open Finance via Meu Pluggy)
  pluggy_account_id text,
  pluggy_item_id text,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

-- 3. Responsáveis ("donos dos valores" / quem vai realmente pagar)
create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  whatsapp_phone text default '',
  alert_days_before integer not null default 3 check (alert_days_before between 0 and 30),
  is_self boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

-- 4. Lotes de importação de faturas (permite auditar ou desfazer uma importação inteira)
create table if not exists public.import_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  card_id uuid references public.cards(id) on delete set null,
  due_month date not null,
  filename text not null,
  source_type text not null check (source_type in ('pdf', 'csv', 'ofx', 'open_finance')),
  items_count integer not null default 0,
  created_at timestamptz not null default now()
);

-- 5. Lançamentos financeiros (1 linha por parcela)
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  card_id uuid not null references public.cards(id) on delete restrict,
  person_id uuid not null references public.people(id) on delete restrict,
  purchase_date date not null,
  -- Sempre o 1º dia do mês de vencimento (YYYY-MM-01)
  due_month date not null,
  description text not null,
  amount numeric(12, 2) not null,
  installment_number integer not null default 1 check (installment_number >= 1),
  installment_total integer not null default 1 check (installment_total >= 1),
  -- Texto explícito ("1/10" ou "Única") — sem risco de coerção para data
  installment_label text not null default 'Única',
  -- 'own' = gasto do próprio titular, 'pending' = a receber, 'paid' = já reembolsado
  reimbursement_status text not null default 'pending'
    check (reimbursement_status in ('own', 'pending', 'paid')),
  paid_at timestamptz,
  source text not null default 'web_text'
    check (source in ('web_text', 'telegram', 'invoice_import', 'open_finance', 'manual')),
  -- Deduplicação para Open Finance / faturas
  external_id text,
  needs_review boolean not null default false,
  import_batch_id uuid references public.import_batches(id) on delete cascade,
  notes text default '',
  created_at timestamptz not null default now()
);

-- 6. Conexões Open Finance (Meu Pluggy)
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

-- Índices para consultas rápidas de dashboard e alertas
create index if not exists idx_transactions_user_due_month
  on public.transactions (user_id, due_month);

create index if not exists idx_transactions_user_person_status
  on public.transactions (user_id, person_id, reimbursement_status);

create index if not exists idx_transactions_user_card_due
  on public.transactions (user_id, card_id, due_month);

alter table public.transactions
  drop constraint if exists transactions_user_external_id_unique;
alter table public.transactions
  add constraint transactions_user_external_id_unique unique (user_id, external_id);

-- ============================================================================
-- ROW LEVEL SECURITY (RLS) — Isolamento total por auth.uid()
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.cards enable row level security;
alter table public.people enable row level security;
alter table public.import_batches enable row level security;
alter table public.transactions enable row level security;
alter table public.pluggy_connections enable row level security;

-- Profiles
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- Cards
drop policy if exists "cards_all_own" on public.cards;
create policy "cards_all_own" on public.cards
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- People
drop policy if exists "people_all_own" on public.people;
create policy "people_all_own" on public.people
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Import Batches
drop policy if exists "import_batches_all_own" on public.import_batches;
create policy "import_batches_all_own" on public.import_batches
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Transactions
drop policy if exists "transactions_all_own" on public.transactions;
create policy "transactions_all_own" on public.transactions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Pluggy Connections
drop policy if exists "pluggy_connections_all_own" on public.pluggy_connections;
create policy "pluggy_connections_all_own" on public.pluggy_connections
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================================================================
-- SEED AUTOMÁTICO PARA NOVO USUÁRIO (os 5 bancos ativos + meios + responsáveis)
-- ============================================================================

create or replace function public.seed_user_defaults(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id)
  values (target_user_id)
  on conflict (id) do nothing;

  -- Cartões iniciais (ajuste os dias de fechamento/vencimento na aba Configurações)
  insert into public.cards (user_id, name, bank_name, closing_days_before, due_day, is_credit)
  values
    (target_user_id, 'Itaú', 'Itaú', 7, 10, true),
    (target_user_id, 'Santander', 'Santander', 7, 10, true),
    (target_user_id, 'Nubank', 'Nubank', 7, 10, true),
    (target_user_id, 'Sam''s', 'Sam''s Club', 7, 15, true),
    (target_user_id, 'Mercado Pago', 'Mercado Pago', 7, 10, true),
    (target_user_id, 'Pix', 'À vista', 0, 1, false),
    (target_user_id, 'Débito', 'À vista', 0, 1, false)
  on conflict (user_id, name) do nothing;

  -- Responsáveis iniciais (editáveis na aba Configurações)
  insert into public.people (user_id, name, is_self, alert_days_before)
  values
    (target_user_id, 'Eu', true, 3),
    (target_user_id, 'Venâncio', false, 3),
    (target_user_id, 'Lucas', false, 3),
    (target_user_id, 'Nariel', false, 3),
    (target_user_id, 'Mi', false, 3),
    (target_user_id, 'Farias', false, 3),
    (target_user_id, 'Bibia', false, 3),
    (target_user_id, 'Isadora', false, 3),
    (target_user_id, 'Ruy', false, 3),
    (target_user_id, 'VFB', false, 3)
  on conflict (user_id, name) do nothing;
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.seed_user_defaults(new.id);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ============================================================================
-- KEEP-ALIVE LEVE (evita pausa automática do plano gratuito sem expor tabelas)
-- E PERMISSÕES EXPLÍCITAS PARA service_role (webhook Telegram / rotinas server)
-- ============================================================================

create or replace function public.keepalive()
returns timestamptz
language sql
security definer
set search_path = public
as $$
  select now();
$$;

grant usage on schema public to anon, authenticated, service_role;
grant execute on function public.keepalive() to anon, service_role;
grant execute on function public.seed_user_defaults(uuid) to authenticated;

grant select, insert, update, delete on table
  public.profiles,
  public.cards,
  public.people,
  public.import_batches,
  public.transactions,
  public.pluggy_connections
to authenticated;

grant all on table
  public.profiles,
  public.cards,
  public.people,
  public.import_batches,
  public.transactions,
  public.pluggy_connections
to service_role;
