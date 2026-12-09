begin;

-- Keep the existing attendance RPC and return shape, but enforce the same
-- 40m GPS quality ceiling on the server as in the student portal.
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
     or p_qr_token is null or p_qr_token = ''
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
  if encode(extensions.digest(p_qr_token, 'sha256'), 'hex') <> v_hall.qr_token then
    raise exception using errcode = '42501', message = 'Invalid lecture hall QR token';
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
     and v_session.department_id is distinct from v_student.department_id then
    v_status := 'REJECTED';
    v_reason := 'Student department does not match the lecture session';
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

commit;
