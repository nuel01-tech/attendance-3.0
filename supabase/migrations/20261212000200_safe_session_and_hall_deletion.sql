begin;

create or replace function public.delete_lecture_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_session public.lecture_sessions%rowtype;
begin
  if auth.uid() is null or auth.role() <> 'authenticated'
     or not public.is_lecturer_or_admin() then
    raise exception using errcode = '42501', message = 'Lecturer access required';
  end if;

  select ls.* into v_session
  from public.lecture_sessions ls
  where ls.id = p_session_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Lecture session not found';
  end if;

  if not public.is_super_admin()
     and v_session.lecturer_identifier <> public.current_lecturer_identifier() then
    raise exception using errcode = '42501', message = 'You can only delete your own lecture sessions';
  end if;

  if exists (
    select 1
    from public.attendance_records ar
    where ar.session_id = p_session_id
  ) or exists (
    select 1
    from public.saved_attendance_sheets sheet
    where sheet.session_id = p_session_id
      and jsonb_array_length(sheet.records_json) > 0
  ) then
    raise exception using
      errcode = 'P0001',
      message = 'This session has attendance history and cannot be deleted because those records must be preserved.';
  end if;

  delete from public.saved_attendance_sheets
  where session_id = p_session_id;

  delete from public.lecture_sessions
  where id = p_session_id;
end;
$$;

create or replace function public.admin_delete_hall(p_hall_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_hall_id uuid;
begin
  if auth.uid() is null or auth.role() <> 'authenticated'
     or not public.is_super_admin() then
    raise exception using errcode = '42501', message = 'Super admin access required';
  end if;

  select hall.id into v_hall_id
  from public.lecture_halls hall
  where hall.id = p_hall_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Lecture hall not found';
  end if;

  if exists (
    select 1 from public.lecture_sessions session
    where session.hall_id = v_hall_id
  ) then
    update public.lecture_halls
    set is_active = false
    where id = v_hall_id;
    return 'DEACTIVATED';
  end if;

  delete from public.lecture_halls
  where id = v_hall_id;
  return 'DELETED';
end;
$$;

revoke all on function public.delete_lecture_session(uuid) from public, anon;
grant execute on function public.delete_lecture_session(uuid) to authenticated;
revoke all on function public.admin_delete_hall(uuid) from public, anon;
grant execute on function public.admin_delete_hall(uuid) to authenticated;

commit;
