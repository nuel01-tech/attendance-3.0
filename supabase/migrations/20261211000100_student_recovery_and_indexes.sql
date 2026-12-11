begin;

-- Allow students whose app session was pushed out or cleared to either
-- re-claim their same active device or submit a reviewed device-recovery request
-- without exposing private student records before approval.
create or replace function public.claim_student_device(
  p_matric_number text,
  p_device_id text,
  p_user_agent text default null
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_student public.students%rowtype;
  v_device public.student_devices%rowtype;
  v_previous_user_is_anonymous boolean;
begin
  if auth.uid() is null or auth.role() <> 'authenticated' then
    raise exception using errcode = '42501', message = 'A secure app session is required';
  end if;
  if p_matric_number is null or btrim(p_matric_number) = ''
     or p_device_id is null
     or p_device_id !~* '^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{32})$' then
    raise exception using errcode = '22023', message = 'Matric number and valid device identity are required';
  end if;

  select s.* into v_student
  from public.students s
  where s.matric_number = upper(btrim(p_matric_number)) and s.is_active
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'This matric number is not on the active student roster';
  end if;

  if not exists (
    select 1 from public.departments d
    where d.id = v_student.department_id and d.is_active
  ) then
    raise exception using errcode = '22023', message = 'Student department is inactive';
  end if;

  if exists (
    select 1 from public.student_devices sd
    where sd.device_id = p_device_id and sd.matric_number <> v_student.matric_number
  ) then
    raise exception using errcode = '23505', message = 'This device is already linked to another student';
  end if;

  select sd.* into v_device
  from public.student_devices sd
  where sd.matric_number = v_student.matric_number
  for update;

  if found and v_device.is_active and v_device.device_id <> p_device_id then
    return 'CHANGE_REQUIRED';
  end if;

  if v_student.auth_user_id is not null and v_student.auth_user_id <> auth.uid() then
    select u.is_anonymous into v_previous_user_is_anonymous
    from auth.users u
    where u.id = v_student.auth_user_id;

    if coalesce(v_previous_user_is_anonymous, false) = false then
      raise exception using errcode = '42501',
        message = 'This student record is linked to a non-anonymous account. Contact the administrator for a device reset.';
    end if;
  end if;

  update public.students
  set auth_user_id = auth.uid(),
      updated_at = now()
  where id = v_student.id;

  insert into public.student_devices (matric_number, device_id, user_agent, bound_at, is_active)
  values (v_student.matric_number, p_device_id, p_user_agent, now(), true)
  on conflict (matric_number) do update
    set device_id = excluded.device_id,
        user_agent = excluded.user_agent,
        bound_at = now(),
        is_active = true;

  return 'BOUND';
end;
$$;

create or replace function public.request_student_device_recovery(
  p_matric_number text,
  p_requested_device_id text,
  p_reason text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_student public.students%rowtype;
  v_existing public.device_change_requests%rowtype;
  v_reason text;
begin
  if auth.uid() is null or auth.role() <> 'authenticated' then
    raise exception using errcode = '42501', message = 'A secure app session is required';
  end if;

  v_reason := btrim(coalesce(p_reason, ''));
  if p_matric_number is null or btrim(p_matric_number) = ''
     or length(v_reason) < 5
     or p_requested_device_id is null
     or p_requested_device_id !~* '^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{32})$' then
    raise exception using errcode = '22023', message = 'Enter a valid matric number, device identity, and reason (at least 5 characters)';
  end if;

  select s.* into v_student
  from public.students s
  where s.matric_number = upper(btrim(p_matric_number)) and s.is_active
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'This matric number is not on the active student roster';
  end if;

  if exists (
    select 1 from public.student_devices sd
    where sd.device_id = p_requested_device_id and sd.matric_number <> v_student.matric_number
  ) then
    raise exception using errcode = '23505', message = 'This device is already linked to another student';
  end if;

  select dcr.* into v_existing
  from public.device_change_requests dcr
  where dcr.matric_number = v_student.matric_number
    and dcr.status = 'PENDING'
  for update;

  if found then
    if v_existing.requested_device_id = p_requested_device_id then
      return 'ALREADY_PENDING';
    end if;
    raise exception using errcode = '23505',
      message = 'A device recovery or phone-change request is already pending for this matric number';
  end if;

  insert into public.device_change_requests (
    matric_number, requested_device_id, reason, status
  ) values (
    v_student.matric_number, p_requested_device_id, v_reason, 'PENDING'
  );

  return 'SUBMITTED';
end;
$$;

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

    -- Detach any stale anonymous session so the approved device can immediately claim access.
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

create or replace function public.admin_unbind_student_device(
  p_matric_number text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_matric text;
begin
  if auth.uid() is null or auth.role() <> 'authenticated'
     or not public.is_super_admin() then
    raise exception using errcode = '42501', message = 'Super admin access required';
  end if;

  v_matric := upper(btrim(coalesce(p_matric_number, '')));
  if v_matric = '' then
    raise exception using errcode = '22023', message = 'Matric number is required';
  end if;

  delete from public.student_devices
  where matric_number = v_matric;

  update public.students
  set auth_user_id = null,
      updated_at = now()
  where matric_number = v_matric;
end;
$$;

create index if not exists lecture_sessions_lecturer_start_idx
  on public.lecture_sessions (lecturer_identifier, start_time desc);
create index if not exists lecture_halls_qr_token_active_idx
  on public.lecture_halls (qr_token) where is_active;

revoke all on function public.claim_student_device(text, text, text) from public, anon;
grant execute on function public.claim_student_device(text, text, text) to authenticated;

revoke all on function public.request_student_device_recovery(text, text, text) from public, anon;
grant execute on function public.request_student_device_recovery(text, text, text) to authenticated;

revoke all on function public.review_device_change(uuid, boolean) from public, anon;
grant execute on function public.review_device_change(uuid, boolean) to authenticated;

revoke all on function public.admin_unbind_student_device(text) from public, anon;
grant execute on function public.admin_unbind_student_device(text) to authenticated;

commit;
