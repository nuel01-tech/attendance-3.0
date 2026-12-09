begin;
drop function if exists public.admin_issue_student_activation_code(text);
drop function if exists public.claim_student_device(text, text, text, text);
drop function if exists public.claim_student_device(text, uuid, integer, text, text);
drop table if exists public.student_activation_codes;

create or replace function public.claim_student_device(
  p_matric_number text,
  p_device_id text,
  p_user_agent text default null
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_student public.students%rowtype;
  v_device public.student_devices%rowtype;
begin
  if auth.uid() is null or auth.role() <> 'authenticated' then
    raise exception using errcode = '42501', message = 'A secure app session is required';
  end if;
  if p_matric_number is null or btrim(p_matric_number) = ''
     or p_device_id is null or btrim(p_device_id) = '' then
    raise exception using errcode = '22023', message = 'Matric number and device are required';
  end if;

  select s.* into v_student
  from public.students s
  where s.matric_number = upper(btrim(p_matric_number)) and s.is_active
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'This matric number is not on the active student roster';
  end if;
  if v_student.auth_user_id is not null and v_student.auth_user_id <> auth.uid() then
    raise exception using errcode = '42501', message = 'This student record is already linked to another app account. Contact the administrator for a device reset.';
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

  update public.students set auth_user_id = auth.uid() where id = v_student.id;
  select sd.* into v_device from public.student_devices sd
  where sd.matric_number = v_student.matric_number for update;

  if found and v_device.is_active and v_device.device_id <> p_device_id then
    return 'CHANGE_REQUIRED';
  end if;

  insert into public.student_devices (matric_number, device_id, user_agent, bound_at, is_active)
  values (v_student.matric_number, p_device_id, p_user_agent, now(), true)
  on conflict (matric_number) do update
    set device_id = excluded.device_id, user_agent = excluded.user_agent,
        bound_at = now(), is_active = true;
  return 'BOUND';
end;
$$;

revoke all on function public.claim_student_device(text, text, text) from public, anon;
grant execute on function public.claim_student_device(text, text, text) to authenticated;
commit;
