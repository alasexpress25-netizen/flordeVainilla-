-- Cierra las escrituras públicas: de ahora en más productos/config SOLO se modifican
-- desde la Edge Function admin-api (service role, validada con el secret ADMIN_PIN).
-- Correr UNA VEZ en el SQL Editor, DESPUÉS de desplegar admin-api y el nuevo index.html.

-- 1) Borrar el PIN viejo que estaba legible por cualquiera en la tabla config
delete from public.config where clave = 'admin_pin';

-- 2) Sacar todas las policies actuales de productos y config
do $$
declare r record;
begin
  for r in select schemaname, tablename, policyname from pg_policies
           where schemaname = 'public' and tablename in ('productos','config')
  loop
    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

alter table public.productos enable row level security;
alter table public.config    enable row level security;

-- 3) Solo lectura pública (el catálogo, logo y fotos se siguen viendo)
create policy "lectura publica productos" on public.productos for select using (true);
create policy "lectura publica config"    on public.config    for select using (clave <> 'admin_pin');

-- 4) Por las dudas: sin permisos de escritura para anon/authenticated
revoke insert, update, delete on public.productos from anon, authenticated;
revoke insert, update, delete on public.config    from anon, authenticated;
