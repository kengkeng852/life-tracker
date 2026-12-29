create or replace function public.kengy_status()
returns text language sql stable security invoker set search_path = ''
as $$ select 'kengy-ready'::text $$;
revoke execute on function public.kengy_status() from public;
grant execute on function public.kengy_status() to anon, authenticated;
