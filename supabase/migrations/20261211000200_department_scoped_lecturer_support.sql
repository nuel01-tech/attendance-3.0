begin;

alter table public.lecturer_applications
  add column if not exists department_id uuid references public.departments(id) on delete restrict;

create index if not exists lecturer_applications_department_idx
  on public.lecturer_applications (department_id, status);

create or replace function public.create_lecturer_application()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_name text;
  v_identifier text;
  v_department_text text;
  v_department_id uuid;
begin
  if new.raw_user_meta_data ->> 'account_type' = 'lecturer' then
    v_name := nullif(btrim(new.raw_user_meta_data ->> 'full_name'), '');
    v_identifier := upper(nullif(btrim(new.raw_user_meta_data ->> 'lecturer_identifier'), ''));
    v_department_text := nullif(btrim(new.raw_user_meta_data ->> 'department_id'), '');

    if v_name is null or v_identifier is null or new.email is null
       or v_department_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      raise exception 'Lecturer registration requires a name, staff identifier, and department';
    end if;
    v_department_id := v_department_text::uuid;

    if not exists (
      select 1 from public.departments d
      where d.id = v_department_id and d.is_active
    ) then
      raise exception 'Select an active department';
    end if;

    insert into public.lecturer_applications (
      user_id, full_name, lecturer_identifier, email, department_id
    ) values (
      new.id, v_name, v_identifier, lower(new.email), v_department_id
    );
  end if;
  return new;
end;
$$;

create or replace function public.current_lecturer_department_id()
returns uuid
language sql
stable
set search_path = pg_catalog
as $$
  select case
    when coalesce(auth.jwt() -> 'app_metadata' ->> 'department_id', '')
      ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    then (auth.jwt() -> 'app_metadata' ->> 'department_id')::uuid
    else null
  end;
$$;

create or replace function public.list_public_departments()
returns table (id uuid, code text, name text)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select d.id, d.code, d.name
  from public.departments d
  where d.is_active
  order by d.code;
$$;

create or replace function public.lecturer_can_access_device_change(p_matric_number text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select auth.uid() is not null
    and auth.role() = 'authenticated'
    and (
      public.is_super_admin()
      or (
        auth.jwt() -> 'app_metadata' ->> 'role' = 'lecturer'
        and exists (
          select 1
          from public.students s
          join public.departments d on d.id = s.department_id
          where s.matric_number = p_matric_number
            and s.department_id = public.current_lecturer_department_id()
            and d.is_active
        )
      )
    );
$$;

create or replace function public.list_department_device_change_requests(
  p_search text default null
)
returns table (
  id uuid,
  matric_number text,
  requested_device_id text,
  reason text,
  status text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz,
  student_full_name text,
  department_code text,
  department_name text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_search text := lower(btrim(coalesce(p_search, '')));
begin
  if auth.uid() is null or auth.role() <> 'authenticated'
     or not public.is_lecturer_or_admin() then
    raise exception using errcode = '42501', message = 'Lecturer access required';
  end if;

  return query
  select
    dcr.id,
    dcr.matric_number,
    dcr.requested_device_id,
    dcr.reason,
    dcr.status,
    dcr.reviewed_by,
    dcr.reviewed_at,
    dcr.created_at,
    s.full_name,
    d.code,
    d.name
  from public.device_change_requests dcr
  join public.students s on s.matric_number = dcr.matric_number
  join public.departments d on d.id = s.department_id
  where dcr.status = 'PENDING'
    and (
      public.is_super_admin()
      or (
        auth.jwt() -> 'app_metadata' ->> 'role' = 'lecturer'
        and s.department_id = public.current_lecturer_department_id()
        and d.is_active
      )
    )
    and (
      v_search = ''
      or strpos(lower(dcr.matric_number), v_search) > 0
      or strpos(lower(s.full_name), v_search) > 0
    )
  order by dcr.created_at;
end;
$$;

drop policy if exists device_change_requests_lecturer_read_pending
  on public.device_change_requests;
create policy device_change_requests_lecturer_read_pending
  on public.device_change_requests for select to authenticated
  using (
    status = 'PENDING'
    and public.lecturer_can_access_device_change(matric_number)
  );

create or replace function public.review_device_change(
  p_request_id uuid,
  p_approve boolean
)
returns public.device_change_requests
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_request public.device_change_requests%rowtype;
  v_device public.student_devices%rowtype;
begin
  if auth.uid() is null or auth.role() <> 'authenticated'
     or not public.is_lecturer_or_admin() then
    raise exception using errcode = '42501', message = 'Lecturer access required';
  end if;

  select dcr.* into v_request
  from public.device_change_requests dcr
  where dcr.id = p_request_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Device change request not found';
  end if;
  if not public.is_super_admin() and not exists (
    select 1
    from public.students s
    join public.departments d on d.id = s.department_id
    where s.matric_number = v_request.matric_number
      and s.department_id = public.current_lecturer_department_id()
      and d.is_active
  ) then
    raise exception using errcode = '42501', message = 'You can only review requests from your department';
  end if;
  if p_approve is null then
    raise exception using errcode = '22023', message = 'Approval decision is required';
  end if;
  if v_request.status <> 'PENDING' then
    raise exception using errcode = 'P0001', message = 'Device change request has already been reviewed';
  end if;

  if p_approve then
    perform 1 from public.students s
    where s.matric_number = v_request.matric_number and s.is_active
    for update;
    if not found then
      raise exception using errcode = 'P0001', message = 'Student roster entry is inactive';
    end if;

    if exists (
      select 1 from public.student_devices sd
      where sd.device_id = v_request.requested_device_id
        and sd.matric_number <> v_request.matric_number
    ) then
      raise exception using errcode = '23505', message = 'Requested device is already linked to another student';
    end if;

    select sd.* into v_device
    from public.student_devices sd
    where sd.matric_number = v_request.matric_number
    for update;
    if found then
      update public.student_devices
      set device_id = v_request.requested_device_id,
          user_agent = null,
          bound_at = now(),
          is_active = true
      where id = v_device.id;
    else
      insert into public.student_devices (matric_number, device_id)
      values (v_request.matric_number, v_request.requested_device_id);
    end if;

    update public.students
    set auth_user_id = null,
        updated_at = now()
    where matric_number = v_request.matric_number;
  end if;

  update public.device_change_requests
  set status = case when p_approve then 'APPROVED' else 'REJECTED' end,
      reviewed_by = auth.uid(),
      reviewed_at = now()
  where id = v_request.id
  returning * into v_request;

  return v_request;
end;
$$;

revoke all on function public.current_lecturer_department_id() from public, anon;
grant execute on function public.current_lecturer_department_id() to authenticated;
revoke all on function public.list_public_departments() from public;
grant execute on function public.list_public_departments() to anon, authenticated;
revoke all on function public.lecturer_can_access_device_change(text) from public, anon;
grant execute on function public.lecturer_can_access_device_change(text) to authenticated;
revoke all on function public.list_department_device_change_requests(text) from public, anon;
grant execute on function public.list_department_device_change_requests(text) to authenticated;

commit;
