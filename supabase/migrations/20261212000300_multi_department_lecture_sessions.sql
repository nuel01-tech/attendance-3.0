begin;

create table public.lecture_session_departments (
  session_id uuid not null references public.lecture_sessions (id) on delete cascade,
  department_id uuid not null references public.departments (id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (session_id, department_id)
);

create index lecture_session_departments_department_idx
  on public.lecture_session_departments (department_id, session_id);

insert into public.lecture_session_departments (session_id, department_id)
select ls.id, ls.department_id
from public.lecture_sessions ls
where not ls.is_general_course
  and ls.department_id is not null
on conflict do nothing;

alter table public.lecture_session_departments enable row level security;

create policy lecture_session_departments_read_own
  on public.lecture_session_departments for select to authenticated
  using (
    exists (
      select 1
      from public.lecture_sessions ls
      where ls.id = lecture_session_departments.session_id
        and (
          public.is_super_admin()
          or (
            public.is_lecturer_or_admin()
            and ls.lecturer_identifier = public.current_lecturer_identifier()
          )
        )
    )
  );

revoke all on public.lecture_session_departments from anon, authenticated;
grant select on public.lecture_session_departments to authenticated;

create or replace function public.start_lecture_session(
  p_qr_token text,
  p_course_code text,
  p_department_ids uuid[],
  p_is_general_course boolean,
  p_level integer,
  p_duration_minutes integer
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_hall_id uuid;
  v_lecturer_identifier text;
  v_session_id uuid;
begin
  if auth.uid() is null or auth.role() <> 'authenticated'
     or not public.is_lecturer_or_admin() then
    raise exception using errcode = '42501', message = 'Lecturer access required';
  end if;
  if p_course_code is null or btrim(p_course_code) = ''
     or p_level is null or p_level not in (100, 200, 300, 400, 500)
     or p_duration_minutes is null or p_duration_minutes not between 1 and 480
     or p_is_general_course is null then
    raise exception using errcode = '22023', message = 'Invalid course, level, or duration';
  end if;

  if p_is_general_course then
    if coalesce(cardinality(p_department_ids), 0) <> 0 then
      raise exception using errcode = '22023', message = 'General courses cannot specify departments';
    end if;
  elsif coalesce(cardinality(p_department_ids), 0) = 0
     or (
       select count(*) <> count(distinct selected.department_id)
       from unnest(p_department_ids) as selected(department_id)
     )
     or exists (
       select 1
       from unnest(p_department_ids) as selected(department_id)
       left join public.departments d
         on d.id = selected.department_id and d.is_active
       where d.id is null
     ) then
    raise exception using errcode = '22023', message = 'Select one or more valid active departments';
  end if;

  select h.id into v_hall_id
  from public.lecture_halls h
  where h.is_active
    and encode(extensions.digest(p_qr_token, 'sha256'), 'hex') = h.qr_token;
  if not found then
    raise exception using errcode = 'P0002', message = 'QR token is invalid or hall is inactive';
  end if;

  v_lecturer_identifier := public.current_lecturer_identifier();
  if v_lecturer_identifier is null then
    raise exception using errcode = '42501', message = 'Lecturer identifier is not configured';
  end if;

  insert into public.lecture_sessions (
    hall_id, course_code, department_id, is_general_course, level,
    lecturer_identifier, start_time, end_time, duration_minutes
  ) values (
    v_hall_id,
    upper(btrim(p_course_code)),
    case when p_is_general_course then null else p_department_ids[1] end,
    p_is_general_course,
    p_level,
    v_lecturer_identifier,
    now(),
    now() + make_interval(mins => p_duration_minutes),
    p_duration_minutes
  )
  returning id into v_session_id;

  if not p_is_general_course then
    insert into public.lecture_session_departments (session_id, department_id)
    select v_session_id, selected.department_id
    from unnest(p_department_ids) as selected(department_id);
  end if;

  return v_session_id;
end;
$$;

create or replace function public.submit_attendance(
  p_session_id uuid,
  p_device_id text,
  p_student_lat double precision,
  p_student_lng double precision,
  p_gps_accuracy_m double precision,
  p_qr_token text,
  p_is_carryover_confirmed boolean default false
)
returns table (
  attendance_id uuid,
  attendance_status text,
  attendance_reason text,
  marked_at timestamptz,
  distance_m double precision
)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  v_student public.students%rowtype;
  v_session public.lecture_sessions%rowtype;
  v_hall public.lecture_halls%rowtype;
  v_distance double precision;
  v_status text;
  v_reason text;
  v_record public.attendance_records%rowtype;
begin
  if auth.uid() is null or auth.role() <> 'authenticated' then
    raise exception using errcode = '42501', message = 'Authentication required';
  end if;
  if p_device_id is null or btrim(p_device_id) = ''
     or p_qr_token is null or btrim(p_qr_token) = ''
     or p_gps_accuracy_m is null or p_gps_accuracy_m < 0
     or public.haversine_distance_m(
       p_student_lat, p_student_lng, p_student_lat, p_student_lng
     ) is null then
    raise exception using errcode = '22023', message = 'Invalid attendance input';
  end if;

  select s.* into v_student
  from public.students s
  where s.auth_user_id = auth.uid() and s.is_active;
  if not found then
    raise exception using errcode = '42501', message = 'Active student roster entry is required';
  end if;

  perform 1 from public.student_devices sd
  where sd.matric_number = v_student.matric_number
    and sd.device_id = p_device_id
    and sd.is_active
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'Device is not bound to this student';
  end if;

  select ls.* into v_session
  from public.lecture_sessions ls
  where ls.id = p_session_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Lecture session not found';
  end if;
  select h.* into v_hall
  from public.lecture_halls h
  where h.id = v_session.hall_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Lecture hall not found';
  end if;
  if encode(extensions.digest(btrim(p_qr_token), 'sha256'), 'hex') <> v_hall.qr_token
     and upper(btrim(p_qr_token)) <> v_hall.code then
    raise exception using errcode = '42501', message = 'Invalid lecture hall QR token or code';
  end if;

  v_distance := public.haversine_distance_m(
    p_student_lat, p_student_lng, v_hall.latitude, v_hall.longitude
  );
  if v_distance is null then
    raise exception using errcode = '22023', message = 'Invalid GPS coordinates';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(p_session_id::text || ':' || v_student.matric_number, 0)
  );
  if exists (
    select 1 from public.attendance_records ar
    where ar.session_id = p_session_id
      and ar.matric_number = v_student.matric_number
      and ar.status in ('MARKED', 'CARRY_OVER_FLAG')
  ) then
    v_status := 'REJECTED';
    v_reason := 'Attendance has already been submitted for this session';
  elsif not v_session.is_active
     or not public.lecture_session_is_open(v_session.start_time, v_session.end_time) then
    v_status := 'REJECTED';
    v_reason := 'Lecture session is inactive or outside the attendance time window';
  elsif not v_hall.is_active then
    v_status := 'REJECTED';
    v_reason := 'Lecture hall is inactive';
  elsif p_gps_accuracy_m > 40 then
    v_status := 'REJECTED';
    v_reason := 'GPS accuracy is too low; 40 m accuracy or better is required. Please retry in a more open area';
  elsif v_distance + p_gps_accuracy_m > v_hall.allowed_radius_meters then
    v_status := 'REJECTED';
    v_reason := 'GPS uncertainty overlaps the lecture hall boundary; move closer to the hall and retry';
  elsif not v_session.is_general_course
     and (
       (
         exists (
           select 1 from public.lecture_session_departments sd
           where sd.session_id = v_session.id
         )
         and not exists (
           select 1 from public.lecture_session_departments sd
           where sd.session_id = v_session.id
             and sd.department_id = v_student.department_id
         )
       )
       or (
         not exists (
           select 1 from public.lecture_session_departments sd
           where sd.session_id = v_session.id
         )
         and v_session.department_id is distinct from v_student.department_id
       )
     ) then
    v_status := 'REJECTED';
    v_reason := 'Student department is not included in the lecture session';
  elsif v_session.level = v_student.level then
    v_status := 'MARKED';
    v_reason := null;
  elsif p_is_carryover_confirmed then
    v_status := 'CARRY_OVER_FLAG';
    v_reason := 'Carry-over attendance confirmed; review required';
  else
    v_status := 'REJECTED';
    v_reason := 'Different-level attendance requires carry-over confirmation';
  end if;

  insert into public.attendance_records (
    session_id, hall_id, matric_number, device_id,
    student_lat, student_lng, gps_accuracy_m, distance_m,
    is_carryover_confirmed, status, reason
  ) values (
    p_session_id, v_session.hall_id, v_student.matric_number, p_device_id,
    p_student_lat, p_student_lng, p_gps_accuracy_m, v_distance,
    coalesce(p_is_carryover_confirmed, false), v_status, v_reason
  )
  returning * into v_record;

  return query
  select v_record.id, v_record.status, v_record.reason, v_record.marked_at, v_record.distance_m;
end;
$$;

create or replace function public.save_attendance_sheet(p_session_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_session public.lecture_sessions%rowtype;
  v_hall_code text;
  v_sheet_id uuid;
begin
  if auth.uid() is null or auth.role() <> 'authenticated'
     or not public.is_lecturer_or_admin() then
    raise exception using errcode = '42501', message = 'Lecturer access required';
  end if;

  select ls.* into v_session
  from public.lecture_sessions ls
  where ls.id = p_session_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Lecture session not found';
  end if;
  if not public.is_super_admin()
     and v_session.lecturer_identifier <> public.current_lecturer_identifier() then
    raise exception using errcode = '42501', message = 'Session belongs to another lecturer';
  end if;
  select h.code into v_hall_code
  from public.lecture_halls h
  where h.id = v_session.hall_id;

  insert into public.saved_attendance_sheets (
    session_id, course_code, department_id, level, hall_code, generated_by,
    total_marked, total_carryover, records_json
  )
  select
    v_session.id,
    v_session.course_code,
    v_session.department_id,
    v_session.level,
    v_hall_code,
    auth.uid(),
    count(*) filter (where ar.status = 'MARKED')::integer,
    count(*) filter (where ar.status = 'CARRY_OVER_FLAG')::integer,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'matric_number', ar.matric_number,
          'full_name', s.full_name,
          'department_code', d.code,
          'department_name', d.name,
          'level', s.level,
          'device_id', ar.device_id,
          'status', ar.status,
          'reason', ar.reason,
          'distance_m', ar.distance_m,
          'marked_at', ar.marked_at
        ) order by ar.marked_at, ar.matric_number
      ) filter (where ar.status in ('MARKED', 'CARRY_OVER_FLAG')),
      '[]'::jsonb
    )
  from public.attendance_records ar
  join public.students s on s.matric_number = ar.matric_number
  join public.departments d on d.id = s.department_id
  where ar.session_id = p_session_id
  on conflict (session_id) do update set
    course_code = excluded.course_code,
    department_id = excluded.department_id,
    level = excluded.level,
    hall_code = excluded.hall_code,
    generated_by = excluded.generated_by,
    total_marked = excluded.total_marked,
    total_carryover = excluded.total_carryover,
    records_json = excluded.records_json,
    created_at = now()
  returning id into v_sheet_id;

  return v_sheet_id;
end;
$$;

revoke all on function public.start_lecture_session(text, text, uuid[], boolean, integer, integer)
  from public, anon;
grant execute on function public.start_lecture_session(text, text, uuid[], boolean, integer, integer)
  to authenticated;
revoke all on function public.submit_attendance(uuid, text, double precision, double precision, double precision, text, boolean)
  from public, anon;
grant execute on function public.submit_attendance(uuid, text, double precision, double precision, double precision, text, boolean)
  to authenticated;
revoke all on function public.save_attendance_sheet(uuid) from public, anon;
grant execute on function public.save_attendance_sheet(uuid) to authenticated;

commit;
