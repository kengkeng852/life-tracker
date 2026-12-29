begin;

create function public.kengy_money_operation_receipt(p_operation_id uuid)
returns integer language sql stable security definer set search_path = ''
as $$
  select applied_revision
  from kengy_private.sync_operations
  where owner_id = (select auth.uid())
    and (select kengy_private.is_sync_owner())
    and section = 'money'
    and operation_id = p_operation_id;
$$;

revoke all on function public.kengy_money_operation_receipt(uuid) from public, anon, authenticated;
grant execute on function public.kengy_money_operation_receipt(uuid) to authenticated;

commit;
