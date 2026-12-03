-- Run in the Supabase SQL editor for the existing site project.
-- One versioned collection per account. Writes go through the function below
-- so concurrent devices cannot silently overwrite one another.
create table if not exists public.packing_list_collections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  lists jsonb not null,
  revision bigint not null default 1,
  updated_at timestamptz not null default now(),
  constraint packing_list_collections_lists_array check (jsonb_typeof(lists) = 'array')
);

alter table public.packing_list_collections enable row level security;

drop policy if exists "Users can read their packing lists" on public.packing_list_collections;
create policy "Users can read their packing lists"
  on public.packing_list_collections for select to authenticated
  using ((select auth.uid()) = user_id);

revoke all on public.packing_list_collections from anon, authenticated;
grant select on public.packing_list_collections to authenticated;

create or replace function public.save_packing_list_collection(
  expected_revision bigint,
  new_lists jsonb
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  saved_revision bigint;
begin
  if current_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if expected_revision is null or expected_revision < 0
     or new_lists is null or jsonb_typeof(new_lists) <> 'array' then
    raise exception 'Invalid packing list collection';
  end if;

  if expected_revision = 0 then
    insert into public.packing_list_collections (user_id, lists)
    values (current_user_id, new_lists)
    on conflict (user_id) do nothing
    returning revision into saved_revision;
  else
    update public.packing_list_collections
       set lists = new_lists, revision = revision + 1, updated_at = now()
     where user_id = current_user_id and revision = expected_revision
    returning revision into saved_revision;
  end if;
  return saved_revision;
end;
$$;

revoke all on function public.save_packing_list_collection(bigint, jsonb) from public, anon;
grant execute on function public.save_packing_list_collection(bigint, jsonb) to authenticated;
