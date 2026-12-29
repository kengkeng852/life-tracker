begin;

create schema kengy_private;
revoke all on schema kengy_private from public, anon, authenticated;
grant usage on schema kengy_private to authenticated;

create table kengy_private.sync_owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null unique references auth.users(id) on delete cascade
);
alter table kengy_private.sync_owner enable row level security;
revoke all on kengy_private.sync_owner from public, anon, authenticated;

create function kengy_private.is_sync_owner()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from kengy_private.sync_owner where user_id = (select auth.uid()));
$$;
revoke all on function kengy_private.is_sync_owner() from public, anon, authenticated;
grant execute on function kengy_private.is_sync_owner() to authenticated;

create table public.kengy_sync_sections (
  owner_id uuid not null references kengy_private.sync_owner(user_id) on delete cascade,
  section text not null check (section in ('habits', 'planner', 'notes', 'nutrition', 'money', 'reflections')),
  revision integer not null check (revision > 0),
  -- Store v9 JSON text so escaped NULs and the original row order round-trip.
  payload text not null,
  primary key (owner_id, section)
);
alter table public.kengy_sync_sections enable row level security;
revoke all on public.kengy_sync_sections from public, anon, authenticated;
grant select on public.kengy_sync_sections to authenticated;
create policy kengy_owner_read on public.kengy_sync_sections for select to authenticated
using (owner_id = (select auth.uid()) and (select kengy_private.is_sync_owner()));

create table kengy_private.sync_operations (
  owner_id uuid not null references kengy_private.sync_owner(user_id) on delete cascade,
  operation_id uuid not null,
  section text not null,
  base_revision integer not null,
  payload_digest bytea not null,
  applied_revision integer not null,
  primary key (owner_id, operation_id)
);
alter table kengy_private.sync_operations enable row level security;
revoke all on kengy_private.sync_operations from public, anon, authenticated;

create function kengy_private.push_section(
  p_section text, p_base_revision integer, p_operation_id uuid, p_payload text
)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  owner uuid := auth.uid();
  previous kengy_private.sync_operations%rowtype;
  current_revision integer;
  digest bytea;
begin
  -- Serialize writes and replays for the provisioned owner in commit order.
  perform 1 from kengy_private.sync_owner where user_id = owner for update;
  if not found then
    raise exception 'Cloud sync owner required' using errcode = '42501';
  end if;
  if p_section is null or p_section not in ('habits', 'planner', 'notes', 'nutrition', 'money', 'reflections')
     or p_base_revision is null or p_base_revision < 0 or p_operation_id is null or p_payload is null
     or pg_catalog.json_typeof(p_payload::json) is distinct from
       (case when p_section = 'reflections' then 'array' else 'object' end) then
    raise exception 'Invalid section operation' using errcode = '22023';
  end if;
  digest := pg_catalog.sha256(pg_catalog.convert_to(p_payload, 'UTF8'));

  select * into previous from kengy_private.sync_operations
  where owner_id = owner and operation_id = p_operation_id;
  if found then
    if previous.section <> p_section or previous.base_revision <> p_base_revision or previous.payload_digest <> digest then
      raise exception 'Operation ID already used' using errcode = '22023';
    end if;
    return previous.applied_revision;
  end if;

  select revision into current_revision from public.kengy_sync_sections
  where owner_id = owner and section = p_section;
  if coalesce(current_revision, 0) <> p_base_revision then
    return 0;
  end if;

  current_revision := p_base_revision + 1;
  insert into public.kengy_sync_sections (owner_id, section, revision, payload)
  values (owner, p_section, current_revision, p_payload)
  on conflict (owner_id, section) do update
  set revision = excluded.revision, payload = excluded.payload;

  insert into kengy_private.sync_operations
    (owner_id, operation_id, section, base_revision, payload_digest, applied_revision)
  values (owner, p_operation_id, p_section, p_base_revision, digest, current_revision);
  return current_revision;
end;
$$;
revoke all on function kengy_private.push_section(text, integer, uuid, text) from public, anon, authenticated;
grant execute on function kengy_private.push_section(text, integer, uuid, text) to authenticated;

create function public.kengy_is_sync_owner()
returns boolean language sql stable security invoker set search_path = ''
as $$ select kengy_private.is_sync_owner(); $$;

create function public.kengy_pull_sections(p_known jsonb)
returns table (section text, revision integer, payload text)
language sql stable security invoker set search_path = ''
as $$
  select remote.section, remote.revision, remote.payload
  from public.kengy_sync_sections as remote
  where remote.revision > coalesce((p_known ->> remote.section)::integer, 0);
$$;

create function public.kengy_push_section(
  p_section text, p_base_revision integer, p_operation_id uuid, p_payload text
)
returns integer language sql volatile security invoker set search_path = ''
as $$ select kengy_private.push_section(p_section, p_base_revision, p_operation_id, p_payload); $$;

revoke all on function public.kengy_is_sync_owner() from public, anon, authenticated;
revoke all on function public.kengy_pull_sections(jsonb) from public, anon, authenticated;
revoke all on function public.kengy_push_section(text, integer, uuid, text) from public, anon, authenticated;
grant execute on function public.kengy_is_sync_owner() to authenticated;
grant execute on function public.kengy_pull_sections(jsonb) to authenticated;
grant execute on function public.kengy_push_section(text, integer, uuid, text) to authenticated;

commit;
