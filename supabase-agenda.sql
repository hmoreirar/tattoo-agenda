-- Fase A: datos de tatuaje y preguntas de reserva.
-- Ejecutar después de supabase-booking.sql. Idempotente.

set search_path = public, extensions;

alter table public.businesses
  add column if not exists tagline text,
  add column if not exists address text,
  add column if not exists maps_url text,
  add column if not exists instagram text,
  add column if not exists hero_url text,
  add column if not exists about text;

alter table public.staff
  add column if not exists photo_url text,
  add column if not exists instagram text,
  add column if not exists specialty text,
  add column if not exists bio text,
  add column if not exists portfolio jsonb not null default '[]'::jsonb;

alter table public.services
  add column if not exists category text,
  add column if not exists visible boolean not null default true;

alter table public.appointments
  add column if not exists answers jsonb not null default '{}'::jsonb,
  add column if not exists manage_token uuid not null default gen_random_uuid(),
  add column if not exists held_until timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'appointments_manage_token_key'
       and conrelid = 'public.appointments'::regclass
  ) then
    alter table public.appointments
      add constraint appointments_manage_token_key unique (manage_token);
  end if;
end;
$$;

create index if not exists appointments_manage_token_idx on public.appointments (manage_token);

-- Preguntas configurables por negocio. key es la clave en appointments.answers.
create table if not exists public.booking_questions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9_]{2,40}$'),
  label text not null,
  hint text,
  type text not null default 'corto' check (type in ('corto', 'largo', 'opciones')),
  options text[] not null default '{}',
  required boolean not null default false,
  position integer not null default 0,
  active boolean not null default true,
  unique (business_id, key)
);

create index if not exists booking_questions_business_idx
  on public.booking_questions (business_id, position);

alter table public.booking_questions enable row level security;

drop policy if exists "booking questions are public" on public.booking_questions;
create policy "booking questions are public"
on public.booking_questions for select
to anon, authenticated
using (active);

drop policy if exists "booking questions are managed by members" on public.booking_questions;
create policy "booking questions are managed by members"
on public.booking_questions for all
to authenticated
using (public.is_business_member(business_id))
with check (public.is_business_member(business_id));

-- La firma cambia al aceptar respuestas. Se elimina la anterior para no dejar overloads.
drop function if exists public.book_appointment(text, uuid, uuid, timestamptz, text, text, text, text);

create or replace function public.book_appointment(
  p_business_slug text,
  p_staff_id uuid,
  p_service_id uuid,
  p_starts_at timestamptz,
  p_name text,
  p_phone text,
  p_email text default null,
  p_notes text default null,
  p_answers jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business public.businesses;
  v_service public.services;
  v_customer_id uuid;
  v_appointment public.appointments;
  v_local_start timestamp;
  v_local_end timestamp;
  v_phone text;
  v_missing text;
begin
  select * into v_business from public.businesses where slug = p_business_slug;
  if not found then
    raise exception 'business_not_found' using errcode = 'P0002';
  end if;

  select * into v_service
    from public.services
   where id = p_service_id
     and business_id = v_business.id
     and active;
  if not found then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.staff
     where id = p_staff_id
       and business_id = v_business.id
       and active
  ) then
    raise exception 'staff_not_found' using errcode = 'P0002';
  end if;

  v_phone := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
  if length(v_phone) < 8 then
    raise exception 'invalid_phone' using errcode = '22023';
  end if;

  if coalesce(length(trim(p_name)), 0) < 2 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;

  if p_starts_at <= now() then
    raise exception 'slot_in_past' using errcode = '22023';
  end if;

  select q.key into v_missing
    from public.booking_questions q
   where q.business_id = v_business.id
     and q.active
     and q.required
     and coalesce(length(trim(p_answers ->> q.key)), 0) = 0
   limit 1;

  if v_missing is not null then
    raise exception 'missing_answers' using errcode = '22023';
  end if;

  v_local_start := p_starts_at at time zone v_business.timezone;
  v_local_end := v_local_start + make_interval(mins => v_service.duration_min);

  if v_local_end::date <> v_local_start::date then
    raise exception 'outside_staff_hours' using errcode = '22023';
  end if;

  if not exists (
    select 1
      from public.staff_hours h
     where h.staff_id = p_staff_id
       and h.weekday = extract(dow from v_local_start)::int
       and h.start_time <= v_local_start::time
       and v_local_end::time <= h.end_time
  ) then
    raise exception 'outside_staff_hours' using errcode = '22023';
  end if;

  if exists (
    select 1
      from public.staff_time_off t
     where t.staff_id = p_staff_id
       and tstzrange(t.starts_at, t.ends_at)
           && tstzrange(
                p_starts_at,
                p_starts_at + make_interval(mins => v_service.duration_min + v_service.buffer_min)
              )
  ) then
    raise exception 'staff_unavailable' using errcode = '22023';
  end if;

  insert into public.customers (business_id, name, phone, email)
  values (v_business.id, trim(p_name), v_phone, nullif(trim(coalesce(p_email, '')), ''))
  on conflict (business_id, phone) do update
    set name = excluded.name,
        email = coalesce(excluded.email, public.customers.email)
  returning id into v_customer_id;

  insert into public.appointments (
    business_id, staff_id, service_id, customer_id, starts_at, notes, answers, deposit_status
  )
  values (
    v_business.id,
    p_staff_id,
    p_service_id,
    v_customer_id,
    p_starts_at,
    nullif(trim(coalesce(p_notes, '')), ''),
    coalesce(p_answers, '{}'::jsonb),
    case when v_service.deposit_clp > 0 then 'pending' else 'none' end
  )
  returning * into v_appointment;

  return jsonb_build_object(
    'appointment_id', v_appointment.id,
    'code', v_appointment.code,
    'manage_token', v_appointment.manage_token,
    'starts_at', v_appointment.starts_at,
    'ends_at', v_appointment.ends_at,
    'status', v_appointment.status,
    'deposit_status', v_appointment.deposit_status,
    'deposit_clp', v_appointment.deposit_clp
  );
exception
  when exclusion_violation then
    raise exception 'slot_taken' using errcode = 'P0001';
end;
$$;

grant execute on function public.book_appointment(text, uuid, uuid, timestamptz, text, text, text, text, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
