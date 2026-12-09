begin;

grant insert, update, delete on public.departments to authenticated;
grant insert, update, delete on public.lecture_halls to authenticated;
grant insert, update on public.students to authenticated;
grant delete on public.student_devices to authenticated;

create or replace function public.admin_rotate_hall_qr(p_hall_id uuid)
returns table (
  hall_id uuid,
  hall_code text,
  hall_name text,
  qr_token text
)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_token text;
  v_code text;
  v_name text;
begin
  if auth.uid() is null or auth.role() <> 'authenticated'
     or not public.is_super_admin() then
    raise exception using errcode = '42501', message = 'Super admin access required';
  end if;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  update public.lecture_halls as hall
  set qr_token = encode(extensions.digest(v_token, 'sha256'), 'hex')
  where hall.id = p_hall_id
  returning hall.code, hall.name into v_code, v_name;

  if not found then
    raise exception using errcode = 'P0002', message = 'Lecture hall not found';
  end if;

  return query select p_hall_id, v_code, v_name, v_token;
end;
$$;

create or replace function public.admin_rotate_all_hall_qrs()
returns table (
  hall_id uuid,
  hall_code text,
  hall_name text,
  qr_token text
)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_hall record;
  v_token text;
begin
  if auth.uid() is null or auth.role() <> 'authenticated'
     or not public.is_super_admin() then
    raise exception using errcode = '42501', message = 'Super admin access required';
  end if;

  for v_hall in
    select hall.id, hall.code, hall.name
    from public.lecture_halls as hall
    where hall.is_active
    order by hall.code
  loop
    v_token := encode(extensions.gen_random_bytes(32), 'hex');
    update public.lecture_halls as hall
    set qr_token = encode(extensions.digest(v_token, 'sha256'), 'hex')
    where hall.id = v_hall.id;

    return query select v_hall.id, v_hall.code, v_hall.name, v_token;
  end loop;
end;
$$;

revoke all on function public.admin_rotate_hall_qr(uuid) from public, anon;
grant execute on function public.admin_rotate_hall_qr(uuid) to authenticated;
revoke all on function public.admin_rotate_all_hall_qrs() from public, anon;
grant execute on function public.admin_rotate_all_hall_qrs() to authenticated;

commit;
