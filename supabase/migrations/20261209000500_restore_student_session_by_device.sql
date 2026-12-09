begin;

-- Restore a student's anonymous browser session only when the browser presents
-- the same high-entropy device ID that is already actively bound to the roster.
-- This never replaces a non-anonymous account or an approved device binding.
create or replace function public.restore_student_session_by_device(
  p_device_id text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_student public.students%rowtype;
  v_previous_user_is_anonymous boolean;
begin
  if auth.uid() is null or auth.role() <> 'authenticated'
     or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'true' then
    raise exception using errcode = '42501',
      message = 'A temporary student session is required';
  end if;

  if p_device_id is null
     or p_device_id !~* '^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{32}) then
    raise exception using errcode = '22023', message = 'Invalid device identity';
  end if;

  select s.* into v_student
  from public.student_devices sd
  join public.students s on s.matric_number = sd.matric_number
  where sd.device_id = p_device_id
    and sd.is_active
    and s.is_active
  for update of sd, s;

  if not found then
    return false;
  end if;

  if v_student.auth_user_id is not null
     and v_student.auth_user_id <> auth.uid() then
    select u.is_anonymous into v_previous_user_is_anonymous
    from auth.users u
    where u.id = v_student.auth_user_id;

    if coalesce(v_previous_user_is_anonymous, false) = false then
      raise exception using errcode = '42501',
        message = 'This student record is linked to a non-anonymous account';
    end if;
  end if;

  update public.students
  set auth_user_id = auth.uid(),
      updated_at = now()
  where id = v_student.id
    and (auth_user_id is null or auth_user_id = v_student.auth_user_id);

  return found;
end;
$$;

revoke all on function public.restore_student_session_by_device(text) from public, anon;
grant execute on function public.restore_student_session_by_device(text) to authenticated;

commit;
 then
    raise exception using errcode = '22023', message = 'Invalid device identity';
  end if;

  select s.* into v_student
  from public.student_devices sd
  join public.students s on s.matric_number = sd.matric_number
  where sd.device_id = p_device_id
    and sd.is_active
    and s.is_active
  for update of sd, s;

  if not found then
    return false;
  end if;

  if v_student.auth_user_id is not null
     and v_student.auth_user_id <> auth.uid() then
    select u.is_anonymous into v_previous_user_is_anonymous
    from auth.users u
    where u.id = v_student.auth_user_id;

    if coalesce(v_previous_user_is_anonymous, false) = false then
      raise exception using errcode = '42501',
        message = 'This student record is linked to a non-anonymous account';
    end if;
  end if;

  update public.students
  set auth_user_id = auth.uid(),
      updated_at = now()
  where id = v_student.id
    and (auth_user_id is null or auth_user_id = v_student.auth_user_id);

  return found;
end;
$$;

revoke all on function public.restore_student_session_by_device(text) from public, anon;
grant execute on function public.restore_student_session_by_device(text) to authenticated;

commit;
