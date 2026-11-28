create table if not exists public.pedidos (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  nombre text not null,
  telefono text not null,
  notas text,
  items jsonb not null,
  total numeric(10,2) not null,
  status text not null default 'pendiente', -- pendiente | pagado | rechazado | cancelado
  mp_order_id text,
  mp_payment_id text
);
-- Sin policies: el público no puede leer/escribir. Solo las Edge Functions (service role).
alter table public.pedidos enable row level security;
