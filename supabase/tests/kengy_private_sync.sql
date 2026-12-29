begin;
set local plpgsql.check_asserts = on;

insert into auth.users (id) values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222');
insert into kengy_private.sync_owner (user_id) values ('11111111-1111-4111-8111-111111111111');

do $$
begin
  begin
    insert into kengy_private.sync_owner (user_id) values ('22222222-2222-4222-8222-222222222222');
    raise exception 'Second owner accepted';
  exception when unique_violation then null;
  end;
end;
$$;

set local role anon;
do $$
begin
  assert public.kengy_status() = 'kengy-ready';
  assert not has_table_privilege(current_user, 'public.kengy_sync_sections', 'SELECT');
  assert not has_function_privilege(current_user, 'public.kengy_pull_sections(jsonb)', 'EXECUTE');
  assert not has_function_privilege(current_user, 'public.kengy_push_section(text,integer,uuid,text)', 'EXECUTE');
  assert not has_function_privilege(current_user, 'public.kengy_money_operation_receipt(uuid)', 'EXECUTE');
end;
$$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
do $$
declare
  fixture text := '{"notes":[{"text":"demo\u0000text"}]}';
  first_id uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  second_id uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
begin
  assert public.kengy_is_sync_owner();
  assert not has_table_privilege(current_user, 'public.kengy_sync_sections', 'UPDATE');
  assert not has_table_privilege(current_user, 'public.kengy_sync_sections', 'INSERT');
  assert not has_table_privilege(current_user, 'public.kengy_sync_sections', 'DELETE');
  assert public.kengy_push_section('notes', 0, first_id, fixture) = 1;
  assert public.kengy_push_section('notes', 0, first_id, fixture) = 1;
  assert public.kengy_push_section('notes', 0, second_id, '{"notes":[]}') = 0;
  assert (select payload from public.kengy_pull_sections('{}')) = fixture;
  assert not exists (select 1 from public.kengy_pull_sections('{"notes":1}'));
  begin
    perform public.kengy_push_section('notes', 0, first_id, '{}');
    raise exception 'Operation ID reuse accepted different content';
  exception when invalid_parameter_value then null;
  end;
  assert public.kengy_push_section('notes', 1, second_id, '{"notes":[]}') = 2;
  assert public.kengy_push_section('notes', 0, first_id, fixture) = 1;
  assert (select payload from public.kengy_pull_sections('{"notes":1}')) = '{"notes":[]}';
  assert not exists (select 1 from public.kengy_pull_sections('{"notes":2}'));
end;
$$;

do $$
declare
  entry_id uuid := 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  deletion_id uuid := 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  money text := '{"entries":[{"id":"dddddddd-dddd-4ddd-8ddd-dddddddddddd","date_key":"2026-12-29","category":"Food","satang":101,"kind":"expense"}],"monthlyLimits":[]}';
  empty_money text := '{"entries":[],"monthlyLimits":[]}';
begin
  assert public.kengy_money_operation_receipt(entry_id) is null;
  assert public.kengy_money_operation_receipt('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') is null;
  assert public.kengy_push_section('money', 0, entry_id, money) = 1;
  assert public.kengy_money_operation_receipt(entry_id) = 1;
  assert public.kengy_push_section('money', 1, deletion_id, empty_money) = 2;
  assert public.kengy_money_operation_receipt(entry_id) = 1;
  assert (select payload from public.kengy_pull_sections('{"notes":2,"money":1}')) = empty_money;
end;
$$;

select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
do $$
begin
  assert not public.kengy_is_sync_owner();
  assert not exists (select 1 from public.kengy_sync_sections);
  assert not exists (select 1 from public.kengy_pull_sections('{}'));
  assert public.kengy_money_operation_receipt('dddddddd-dddd-4ddd-8ddd-dddddddddddd') is null;
  begin
    perform public.kengy_push_section('notes', 2, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', '{}');
    raise exception 'Non-owner write accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

rollback;
