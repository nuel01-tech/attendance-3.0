begin;
create table if not exists public.student_activation_codes (
  id uuid primary key default gen_random_uuid(),
  matric_number text not null references public.students(matric_number) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid not null references auth.users(id) on delete restrict,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint student_activation_code_usage_consistent check ((used_at is null and used_by is null) or (used_at is not null and used_by is not null))
);
create index if not exists student_activation_codes_matric_idx on public.student_activation_codes (matric_number, created_at desc);
alter table public.student_activation_codes enable row level security;
revoke all on public.student_activation_codes from anon, authenticated;

create or replace function public.admin_issue_student_activation_code(p_matric_number text)
returns text language plpgsql security definer set search_path = pg_catalog, public, extensions
as $$
declare v_matric text; v_code text;
begin
  if auth.uid() is null or auth.role() <> 'authenticated' or not public.is_super_admin() then
    raise exception using errcode = '42501', message = 'Super Admin access required';
  end if;
  v_matric := upper(btrim(coalesce(p_matric_number, '')));
  if v_matric = '' then raise exception using errcode = '22023', message = 'Matric number is required'; end if;
  perform 1 from public.students s where s.matric_number = v_matric and s.is_active for update;
  if not found then raise exception using errcode = 'P0002', message = 'Active student was not found'; end if;
  update public.student_activation_codes set expires_at = now()
    where matric_number = v_matric and used_at is null and expires_at > now();
  v_code := upper(encode(extensions.gen_random_bytes(12), 'hex'));
  insert into public.student_activation_codes (matric_number, code_hash, created_by, expires_at)
    values (v_matric, encode(extensions.digest(v_code, 'sha256'), 'hex'), auth.uid(), now() + interval '48 hours');
  return v_code;
end;
$$;

drop function if exists public.claim_student_device(text, uuid, integer, text, text);
create or replace function public.claim_student_device(
  p_matric_number text, p_activation_code text, p_device_id text, p_user_agent text default null
)
returns text language plpgsql security definer set search_path = pg_catalog, public, extensions
as $$
declare v_matric text; v_student public.students%rowtype; v_activation public.student_activation_codes%rowtype;
begin
  if auth.uid() is null or auth.role() <> 'authenticated' then
    raise exception using errcode = '42501', message = 'A secure app session is required';
  end if;
  v_matric := upper(btrim(coalesce(p_matric_number, '')));
  if v_matric = '' or p_activation_code is null or btrim(p_activation_code) = '' or p_device_id is null or btrim(p_device_id) = '' then
    raise exception using errcode = '22023', message = 'Matric number, activation code, and device are required';
  end if;
  select s.* into v_student from public.students s where s.matric_number = v_matric and s.is_active for update;
  if not found then raise exception using errcode = '42501', message = 'Student details could not be verified'; end if;
  select c.* into v_activation from public.student_activation_codes c
    where c.matric_number = v_matric
      and c.code_hash = encode(extensions.digest(upper(btrim(p_activation_code)), 'sha256'), 'hex')
      and c.used_at is null and c.expires_at > now()
    for update;
  if not found then raise exception using errcode = '42501', message = 'Activation code is invalid, expired, or already used'; end if;
  if exists (select 1 from public.student_devices sd where sd.device_id = p_device_id and sd.matric_number <> v_matric) then
    raise exception using errcode = '23505', message = 'This device is already linked to another student';
  end if;
  update public.students set auth_user_id = auth.uid() where id = v_student.id;
  insert into public.student_devices (matric_number, device_id, user_agent, bound_at, is_active)
    values (v_matric, p_device_id, p_user_agent, now(), true)
    on conflict (matric_number) do update set device_id = excluded.device_id, user_agent = excluded.user_agent, bound_at = now(), is_active = true;
  update public.student_activation_codes set used_at = now(), used_by = auth.uid() where id = v_activation.id;
  return 'BOUND';
end;
$$;

revoke all on function public.admin_issue_student_activation_code(text) from public, anon;
grant execute on function public.admin_issue_student_activation_code(text) to authenticated;
revoke all on function public.claim_student_device(text, text, text, text) from public, anon;
grant execute on function public.claim_student_device(text, text, text, text) to authenticated;
commit;
