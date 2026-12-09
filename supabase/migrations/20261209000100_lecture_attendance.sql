begin;

create extension if not exists pgcrypto with schema extensions;

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (code = upper(btrim(code)) and code <> ''),
  name text not null check (btrim(name) <> ''),
  is_active boolean not null default true
);

create table public.academic_levels (
  level integer primary key check (level in (100, 200, 300, 400, 500)),
  name text not null unique
);

insert into public.academic_levels (level, name) values
  (100, '100 Level'),
  (200, '200 Level'),
  (300, '300 Level'),
  (400, '400 Level'),
  (500, '500 Level')
on conflict (level) do update set name = excluded.name;

-- Example seed rows; replace or extend these with the university's official catalogue.
insert into public.departments (code, name) values
  ('CSC', 'Computer Science'),
  ('MTH', 'Mathematics'),
  ('PHY', 'Physics')
on conflict (code) do update set name = excluded.name;

create table public.students (
  id uuid primary key default gen_random_uuid(),
  matric_number text not null unique
    check (matric_number = upper(btrim(matric_number)) and matric_number <> ''),
  full_name text not null check (btrim(full_name) <> ''),
  department_id uuid not null references public.departments (id) on delete restrict,
  level integer not null references public.academic_levels (level) on delete restrict,
  is_active boolean not null default true,
  auth_user_id uuid unique references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.lecture_halls (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code = upper(btrim(code)) and code <> ''),
  name text not null check (btrim(name) <> ''),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  allowed_radius_meters integer not null default 40 check (allowed_radius_meters > 0),
  -- SHA-256 hex digest of the QR bearer token. The raw token is never stored or selectable.
  qr_token text not null check (qr_token ~ '^[0-9a-f]{64}$'),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.student_devices (
  id uuid primary key default gen_random_uuid(),
  matric_number text not null unique
    references public.students (matric_number) on delete restrict,
  device_id text not null unique check (btrim(device_id) <> ''),
  user_agent text,
  bound_at timestamptz not null default now(),
  is_active boolean not null default true
);

create table public.device_change_requests (
  id uuid primary key default gen_random_uuid(),
  matric_number text not null
    references public.students (matric_number) on delete restrict,
  requested_device_id text not null check (btrim(requested_device_id) <> ''),
  reason text not null check (btrim(reason) <> ''),
  status text not null default 'PENDING'
    check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  reviewed_by uuid references auth.users (id) on delete restrict,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint device_change_review_fields_consistent check (
    (status = 'PENDING' and reviewed_by is null and reviewed_at is null)
    or (status in ('APPROVED', 'REJECTED') and reviewed_by is not null and reviewed_at is not null)
  )
);

create table public.lecture_sessions (
  id uuid primary key default gen_random_uuid(),
  hall_id uuid not null references public.lecture_halls (id) on delete restrict,
  course_code text not null check (course_code = upper(btrim(course_code)) and course_code <> ''),
  department_id uuid references public.departments (id) on delete restrict,
  is_general_course boolean not null default false,
  level integer not null references public.academic_levels (level) on delete restrict,
  lecturer_identifier text not null check (btrim(lecturer_identifier) <> ''),
  start_time timestamptz not null,
  end_time timestamptz not null,
  duration_minutes integer not null check (duration_minutes > 0),
  is_active boolean not null default true,
  constraint lecture_sessions_valid_time check (end_time > start_time),
  constraint lecture_sessions_department_scope check (
    (is_general_course and department_id is null)
    or (not is_general_course and department_id is not null)
  ),
  constraint lecture_sessions_id_hall_unique unique (id, hall_id)
);

create table public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  hall_id uuid not null references public.lecture_halls (id) on delete restrict,
  matric_number text not null references public.students (matric_number) on delete restrict,
  device_id text not null,
  student_lat double precision not null check (student_lat between -90 and 90),
  student_lng double precision not null check (student_lng between -180 and 180),
  gps_accuracy_m double precision not null check (gps_accuracy_m >= 0),
  distance_m double precision not null check (distance_m >= 0),
  is_carryover_confirmed boolean not null default false,
  status text not null check (status in ('MARKED', 'CARRY_OVER_FLAG', 'REJECTED')),
  reason text,
  marked_at timestamptz not null default now(),
  constraint attendance_session_hall_fk
    foreign key (session_id, hall_id)
    references public.lecture_sessions (id, hall_id) on delete restrict
);

create table public.saved_attendance_sheets (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null unique references public.lecture_sessions (id) on delete restrict,
  course_code text not null,
  department_id uuid references public.departments (id) on delete restrict,
  level integer not null references public.academic_levels (level) on delete restrict,
  hall_code text not null,
  generated_by uuid not null references auth.users (id) on delete restrict,
  total_marked integer not null default 0 check (total_marked >= 0),
  total_carryover integer not null default 0 check (total_carryover >= 0),
  records_json jsonb not null default '[]'::jsonb
    check (jsonb_typeof(records_json) = 'array'),
  created_at timestamptz not null default now()
);

create index students_department_level_idx
  on public.students (department_id, level) where is_active;
create index lecture_sessions_hall_time_idx
  on public.lecture_sessions (hall_id, start_time, end_time);
create index lecture_sessions_department_level_idx
  on public.lecture_sessions (department_id, level, start_time);
create index device_change_requests_student_time_idx
  on public.device_change_requests (matric_number, created_at desc);
create unique index device_change_requests_one_pending_per_student
  on public.device_change_requests (matric_number) where status = 'PENDING';
create index attendance_records_student_time_idx
  on public.attendance_records (matric_number, marked_at desc);
create index attendance_records_session_status_idx
  on public.attendance_records (session_id, status);
create unique index attendance_records_one_valid_mark_per_session
  on public.attendance_records (session_id, matric_number)
  where status in ('MARKED', 'CARRY_OVER_FLAG');
create index saved_attendance_sheets_created_at_idx
  on public.saved_attendance_sheets (created_at desc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger students_set_updated_at
before update on public.students
for each row execute function public.set_updated_at();

create or replace function public.is_super_admin()
returns boolean
language sql
stable
set search_path = pg_catalog
as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role' = 'super_admin', false);
$$;

create or replace function public.is_lecturer_or_admin()
returns boolean
language sql
stable
set search_path = pg_catalog
as $$
  select coalesce(
    auth.jwt() -> 'app_metadata' ->> 'role' in ('lecturer', 'super_admin'),
    false
  );
$$;

create or replace function public.current_lecturer_identifier()
returns text
language sql
stable
set search_path = pg_catalog
as $$
  select nullif(
    btrim(coalesce(
      auth.jwt() -> 'app_metadata' ->> 'lecturer_identifier',
      auth.jwt() ->> 'email'
    )),
    ''
  );
$$;

create or replace function public.current_student_matric()
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select s.matric_number
  from public.students s
  where s.auth_user_id = auth.uid()
    and s.is_active;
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
  if p_qr_token is null or p_qr_token = '' then
    raise exception using errcode = '22023', message = 'QR token is required';
  end if;

  return query
  select h.id, h.code, h.name, h.latitude, h.longitude, h.allowed_radius_meters
  from public.lecture_halls h
  where h.is_active
    and encode(extensions.digest(p_qr_token, 'sha256'), 'hex') = h.qr_token;

  if not found then
    raise exception using errcode = 'P0002', message = 'QR token is invalid or hall is inactive';
  end if;
end;
$$;

create or replace function public.claim_student_device(
  p_matric_number text,
  p_department_id uuid,
  p_level integer,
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
    raise exception using errcode = '42501', message = 'Authentication required';
  end if;
  if p_matric_number is null or p_department_id is null or p_level is null
     or p_device_id is null or btrim(p_device_id) = '' then
    raise exception using errcode = '22023', message = 'All roster and device fields are required';
  end if;

  select s.* into v_student
  from public.students s
  where s.matric_number = upper(btrim(p_matric_number))
    and s.is_active
  for update;
  if not found
     or v_student.department_id <> p_department_id
     or v_student.level <> p_level then
    raise exception using errcode = '42501', message = 'Student details do not match the active roster';
  end if;
  if v_student.auth_user_id is not null and v_student.auth_user_id <> auth.uid() then
    raise exception using errcode = '42501', message = 'Roster entry is linked to another account';
  end if;

  if not exists (
    select 1 from public.departments d
    where d.id = p_department_id and d.is_active
  ) then
    raise exception using errcode = '22023', message = 'Department is inactive';
  end if;

  update public.students
  set auth_user_id = auth.uid()
  where id = v_student.id and auth_user_id is null;

  select sd.* into v_device
  from public.student_devices sd
  where sd.matric_number = v_student.matric_number;
  if not found then
    insert into public.student_devices (matric_number, device_id, user_agent)
    values (v_student.matric_number, p_device_id, p_user_agent);
    return 'BOUND';
  end if;

  if v_device.is_active and v_device.device_id = p_device_id then
    return 'BOUND';
  end if;
  return 'CHANGE_REQUIRED';
end;
$$;

create or replace function public.start_lecture_session(
  p_qr_token text,
  p_course_code text,
  p_department_id uuid,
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
  if (p_is_general_course and p_department_id is not null)
     or (not p_is_general_course and p_department_id is null) then
    raise exception using errcode = '22023', message = 'Department must match general-course selection';
  end if;

  select h.id into v_hall_id
  from public.lecture_halls h
  where h.is_active
    and encode(extensions.digest(p_qr_token, 'sha256'), 'hex') = h.qr_token;
  if not found then
    raise exception using errcode = 'P0002', message = 'QR token is invalid or hall is inactive';
  end if;
  if not p_is_general_course and not exists (
    select 1 from public.departments d
    where d.id = p_department_id and d.is_active
  ) then
    raise exception using errcode = '22023', message = 'Department is invalid or inactive';
  end if;

  v_lecturer_identifier := public.current_lecturer_identifier();
  if v_lecturer_identifier is null then
    raise exception using errcode = '42501', message = 'Lecturer identifier is not configured';
  end if;

  insert into public.lecture_sessions (
    hall_id, course_code, department_id, is_general_course, level,
    lecturer_identifier, start_time, end_time, duration_minutes
  ) values (
    v_hall_id, upper(btrim(p_course_code)),
    case when p_is_general_course then null else p_department_id end,
    p_is_general_course, p_level, v_lecturer_identifier,
    now(), now() + make_interval(mins => p_duration_minutes), p_duration_minutes
  )
  returning id into v_session_id;

  return v_session_id;
end;
$$;

create or replace function public.haversine_distance_m(
  p_lat1 double precision,
  p_lng1 double precision,
  p_lat2 double precision,
  p_lng2 double precision
)
returns double precision
language plpgsql
immutable
strict
set search_path = pg_catalog
as $$
declare
  v_lat1 double precision;
  v_lat2 double precision;
  v_delta_lat double precision;
  v_delta_lng double precision;
  v_a double precision;
begin
  if p_lat1 not between -90 and 90
     or p_lat2 not between -90 and 90
     or p_lng1 not between -180 and 180
     or p_lng2 not between -180 and 180 then
    return null;
  end if;

  v_lat1 := radians(p_lat1);
  v_lat2 := radians(p_lat2);
  v_delta_lat := radians(p_lat2 - p_lat1);
  v_delta_lng := radians(p_lng2 - p_lng1);
  v_a := sin(v_delta_lat / 2) ^ 2
    + cos(v_lat1) * cos(v_lat2) * sin(v_delta_lng / 2) ^ 2;

  return 6371008.8 * 2 * asin(sqrt(least(1.0, greatest(0.0, v_a))));
end;
$$;

create or replace function public.lecture_session_is_open(
  p_start_time timestamptz,
  p_end_time timestamptz,
  p_grace interval default interval '5 minutes'
)
returns boolean
language sql
stable
set search_path = pg_catalog
as $$
  select now() >= p_start_time and now() <= p_end_time + p_grace;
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
  elsif not v_hall.is_active or v_distance > v_hall.allowed_radius_meters then
    v_status := 'REJECTED';
    v_reason := 'Lecture hall is inactive or student is outside the allowed radius';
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

alter table public.departments enable row level security;
alter table public.academic_levels enable row level security;
alter table public.students enable row level security;
alter table public.lecture_halls enable row level security;
alter table public.student_devices enable row level security;
alter table public.device_change_requests enable row level security;
alter table public.lecture_sessions enable row level security;
alter table public.attendance_records enable row level security;
alter table public.saved_attendance_sheets enable row level security;

create policy departments_read_active_or_admin
  on public.departments for select to authenticated
  using (is_active or public.is_super_admin());
create policy departments_admin_manage
  on public.departments for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

create policy academic_levels_read_authenticated
  on public.academic_levels for select to authenticated using (true);
create policy academic_levels_admin_manage
  on public.academic_levels for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

create policy students_read_self_or_admin
  on public.students for select to authenticated
  using (auth_user_id = auth.uid() or public.is_super_admin());
create policy students_admin_manage
  on public.students for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

create policy lecture_halls_read_active_or_admin
  on public.lecture_halls for select to authenticated
  using (is_active or public.is_super_admin());
create policy lecture_halls_admin_manage
  on public.lecture_halls for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

create policy student_devices_read_self_or_admin
  on public.student_devices for select to authenticated
  using (matric_number = public.current_student_matric() or public.is_super_admin());
create policy student_devices_admin_manage
  on public.student_devices for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

create policy device_change_requests_read_self_or_admin
  on public.device_change_requests for select to authenticated
  using (matric_number = public.current_student_matric() or public.is_super_admin());
create policy device_change_requests_lecturer_read_pending
  on public.device_change_requests for select to authenticated
  using (status = 'PENDING' and public.is_lecturer_or_admin());
create policy device_change_requests_student_request
  on public.device_change_requests for insert to authenticated
  with check (
    matric_number = public.current_student_matric()
    and status = 'PENDING'
    and reviewed_by is null
    and reviewed_at is null
  );
create policy device_change_requests_admin_manage
  on public.device_change_requests for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

create policy lecture_sessions_read_authenticated
  on public.lecture_sessions for select to authenticated using (true);
create policy lecture_sessions_admin_manage
  on public.lecture_sessions for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());

create policy attendance_records_read_self_or_admin
  on public.attendance_records for select to authenticated
  using (matric_number = public.current_student_matric() or public.is_super_admin());
create policy attendance_records_admin_manage
  on public.attendance_records for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());
create policy attendance_records_lecturer_read
  on public.attendance_records for select to authenticated
  using (
    public.is_lecturer_or_admin()
    and exists (
      select 1 from public.lecture_sessions ls
      where ls.id = attendance_records.session_id
        and ls.lecturer_identifier = public.current_lecturer_identifier()
    )
  );

create policy saved_attendance_sheets_admin_only
  on public.saved_attendance_sheets for all to authenticated
  using (public.is_super_admin()) with check (public.is_super_admin());
create policy saved_attendance_sheets_lecturer_read
  on public.saved_attendance_sheets for select to authenticated
  using (
    public.is_lecturer_or_admin()
    and exists (
      select 1 from public.lecture_sessions ls
      where ls.id = saved_attendance_sheets.session_id
        and ls.lecturer_identifier = public.current_lecturer_identifier()
    )
  );

revoke all on public.departments, public.academic_levels, public.students,
  public.lecture_halls, public.student_devices, public.device_change_requests,
  public.lecture_sessions, public.attendance_records, public.saved_attendance_sheets
  from anon, authenticated;

grant select on public.departments, public.academic_levels, public.students,
  public.student_devices, public.device_change_requests, public.lecture_sessions,
  public.attendance_records, public.saved_attendance_sheets to authenticated;
grant insert on public.device_change_requests to authenticated;
grant select (
  id, code, name, latitude, longitude, allowed_radius_meters, is_active, created_at
) on public.lecture_halls to authenticated;

revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.is_super_admin() from public, anon;
grant execute on function public.is_super_admin() to authenticated;
revoke all on function public.is_lecturer_or_admin() from public, anon;
grant execute on function public.is_lecturer_or_admin() to authenticated;
revoke all on function public.current_lecturer_identifier() from public, anon;
grant execute on function public.current_lecturer_identifier() to authenticated;
revoke all on function public.current_student_matric() from public, anon;
grant execute on function public.current_student_matric() to authenticated;
revoke all on function public.haversine_distance_m(double precision, double precision, double precision, double precision)
  from public, anon, authenticated;
revoke all on function public.lecture_session_is_open(timestamptz, timestamptz, interval)
  from public, anon, authenticated;
revoke all on function public.resolve_hall_qr(text) from public, anon;
grant execute on function public.resolve_hall_qr(text) to authenticated;
revoke all on function public.claim_student_device(text, uuid, integer, text, text)
  from public, anon;
grant execute on function public.claim_student_device(text, uuid, integer, text, text)
  to authenticated;
revoke all on function public.start_lecture_session(text, text, uuid, boolean, integer, integer)
  from public, anon;
grant execute on function public.start_lecture_session(text, text, uuid, boolean, integer, integer)
  to authenticated;
revoke all on function public.review_device_change(uuid, boolean) from public, anon;
grant execute on function public.review_device_change(uuid, boolean) to authenticated;
revoke all on function public.submit_attendance(uuid, text, double precision, double precision, double precision, text, boolean)
  from public, anon;
grant execute on function public.submit_attendance(uuid, text, double precision, double precision, double precision, text, boolean)
  to authenticated;
revoke all on function public.save_attendance_sheet(uuid) from public, anon;
grant execute on function public.save_attendance_sheet(uuid) to authenticated;

commit;
