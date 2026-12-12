begin;

create or replace function public.admin_create_hall(
  p_name text,
  p_latitude double precision,
  p_longitude double precision,
  p_allowed_radius_meters integer,
  p_qr_token_hash text
)
returns table (
  id uuid,
  code text,
  name text,
  latitude double precision,
  longitude double precision,
  allowed_radius_meters integer,
  is_active boolean,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_acronym text;
  v_next_number bigint;
  v_hall_code text;
begin
  if auth.uid() is null or auth.role() <> 'authenticated'
     or not public.is_super_admin() then
    raise exception using errcode = '42501', message = 'Super admin access required';
  end if;

  if p_name is null or btrim(p_name) = ''
     or p_latitude is null or p_latitude not between -90 and 90
     or p_longitude is null or p_longitude not between -180 and 180
     or p_allowed_radius_meters is null or p_allowed_radius_meters < 1
     or p_qr_token_hash is null or p_qr_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'Invalid hall name, location, radius, or QR token hash';
  end if;

  select left(string_agg(left(words.word, 1), '' order by words.position), 8)
  into v_acronym
  from regexp_split_to_table(upper(btrim(p_name)), '[^A-Z0-9]+')
    with ordinality as words(word, position)
  where words.word <> '';

  if v_acronym is null or v_acronym = '' then
    raise exception using errcode = '22023', message = 'Hall name must contain at least one letter or number';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('hall-code:' || v_acronym, 0));

  select coalesce(max(substring(h.code from length(v_acronym) + 2)::bigint), 0) + 1
  into v_next_number
  from public.lecture_halls h
  where h.code ~ ('^' || v_acronym || '-[0-9]{4,}$');

  v_hall_code := v_acronym || '-' || lpad(v_next_number::text, 4, '0');

  return query
  insert into public.lecture_halls as new_hall (
    code, name, latitude, longitude, allowed_radius_meters, qr_token
  ) values (
    v_hall_code,
    btrim(p_name),
    p_latitude,
    p_longitude,
    p_allowed_radius_meters,
    p_qr_token_hash
  )
  returning
    new_hall.id,
    new_hall.code,
    new_hall.name,
    new_hall.latitude,
    new_hall.longitude,
    new_hall.allowed_radius_meters,
    new_hall.is_active,
    new_hall.created_at;
end;
$$;

create or replace function public.resolve_hall_qr(p_qr_token text)
returns table (
  id uuid,
  code text,
  name text,
  latitude double precision,
  longitude double precision,
  allowed_radius_meters integer
)
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
begin
  if auth.uid() is null or auth.role() <> 'authenticated' then
    raise exception using errcode = '42501', message = 'Authentication required';
  end if;
  if p_qr_token is null or btrim(p_qr_token) = '' then
    raise exception using errcode = '22023', message = 'A hall QR token or hall code is required';
  end if;

  return query
  select h.id, h.code, h.name, h.latitude, h.longitude, h.allowed_radius_meters
  from public.lecture_halls h
  where h.is_active
    and (
      encode(extensions.digest(btrim(p_qr_token), 'sha256'), 'hex') = h.qr_token
      or upper(btrim(p_qr_token)) = h.code
    );

  if not found then
    raise exception using errcode = 'P0002', message = 'Hall QR token or code is invalid, or the hall is inactive';
  end if;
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

revoke all on function public.admin_create_hall(text, double precision, double precision, integer, text)
  from public, anon;
grant execute on function public.admin_create_hall(text, double precision, double precision, integer, text)
  to authenticated;

commit;
