begin;

create table public.lecturer_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  full_name text not null check (btrim(full_name) <> ''),
  lecturer_identifier text not null unique check (lecturer_identifier = upper(btrim(lecturer_identifier)) and lecturer_identifier <> ''),
  email text not null,
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  reviewed_by uuid references auth.users(id) on delete restrict,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint lecturer_application_review_fields check (
    (status = 'PENDING' and reviewed_by is null and reviewed_at is null)
    or (status in ('APPROVED', 'REJECTED') and reviewed_by is not null and reviewed_at is not null)
  )
);

create index lecturer_applications_pending_idx
  on public.lecturer_applications (created_at desc) where status = 'PENDING';

create or replace function public.create_lecturer_application()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_name text;
  v_identifier text;
begin
  if new.raw_user_meta_data ->> 'account_type' = 'lecturer' then
    v_name := nullif(btrim(new.raw_user_meta_data ->> 'full_name'), '');
    v_identifier := upper(nullif(btrim(new.raw_user_meta_data ->> 'lecturer_identifier'), ''));

    if v_name is null or v_identifier is null or new.email is null then
      raise exception 'Lecturer registration requires a name, staff identifier and email address';
    end if;

    insert into public.lecturer_applications (
      user_id, full_name, lecturer_identifier, email
    ) values (
      new.id, v_name, v_identifier, lower(new.email)
    );
  end if;
  return new;
end;
$$;

create trigger auth_user_create_lecturer_application
after insert on auth.users
for each row execute function public.create_lecturer_application();

alter table public.lecturer_applications enable row level security;
revoke all on public.lecturer_applications from anon, authenticated;
grant select on public.lecturer_applications to authenticated;

create policy lecturer_applications_read_own_or_admin
  on public.lecturer_applications for select to authenticated
  using (user_id = auth.uid() or public.is_super_admin());

revoke all on function public.create_lecturer_application() from public, anon, authenticated;

commit;
