-- Fase 0: modelo de agenda para estudio de tatuaje.
-- Ejecutar después de supabase-schema.sql en el SQL Editor de Supabase.
-- Idempotente: se puede correr varias veces sin borrar datos.

set search_path = public, extensions;

create extension if not exists btree_gist;

-- Negocio (un estudio puede tener varias sedes a futuro; hoy una fila basta).
create table if not exists public.businesses (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name text not null,
  timezone text not null default 'America/Santiago',
  currency text not null default 'CLP',
  phone text,
  address text,
  brand_color text,
  logo_url text,
  slot_step_min integer not null default 15 check (slot_step_min between 5 and 60),
  created_at timestamptz not null default now()
);

-- Tatuadores. auth_user_id enlaza el login del panel con un artista.
create table if not exists public.staff (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  auth_user_id uuid unique references auth.users(id) on delete set null,
  name text not null,
  role text not null default 'tatuador',
  color text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists staff_business_idx on public.staff (business_id);

-- Servicios con duración real de sesión, no slots de 15 min.
create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  duration_min integer not null check (duration_min between 15 and 720),
  buffer_min integer not null default 0 check (buffer_min between 0 and 240),
  price_min integer,
  price_max integer,
  deposit_clp integer not null default 0 check (deposit_clp >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists services_business_idx on public.services (business_id);

-- Horario semanal. weekday: 0 = domingo ... 6 = sábado.
-- Varios bloques por día permiten colación o split shift.
create table if not exists public.staff_hours (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.staff(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  start_time time not null,
  end_time time not null,
  check (start_time < end_time)
);

create index if not exists staff_hours_staff_idx on public.staff_hours (staff_id, weekday);

-- Bloqueos puntuales: vacaciones, congreso, día libre.
create table if not exists public.staff_time_off (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.staff(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text,
  check (starts_at < ends_at)
);

create index if not exists staff_time_off_staff_idx on public.staff_time_off (staff_id, starts_at);

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  phone text not null,
  email text,
  notes text,
  created_at timestamptz not null default now(),
  unique (business_id, phone)
);

create index if not exists customers_business_idx on public.customers (business_id);

create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  staff_id uuid not null references public.staff(id) on delete restrict,
  service_id uuid not null references public.services(id) on delete restrict,
  customer_id uuid not null references public.customers(id) on delete restrict,
  quote_id uuid references public.quote_requests(id) on delete set null,
  code text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  blocked_until timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'completed', 'cancelled', 'no_show')),
  deposit_status text not null default 'none' check (deposit_status in ('none', 'pending', 'paid', 'refunded')),
  deposit_clp integer not null default 0 check (deposit_clp >= 0),
  notes text,
  created_at timestamptz not null default now(),
  check (starts_at < ends_at),
  check (ends_at <= blocked_until),
  unique (code)
);

create index if not exists appointments_staff_idx on public.appointments (staff_id, starts_at);
create index if not exists appointments_customer_idx on public.appointments (customer_id, starts_at);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  amount integer not null check (amount >= 0),
  currency text not null default 'CLP',
  kind text not null default 'deposit' check (kind in ('deposit', 'balance', 'refund')),
  method text not null default 'manual' check (method in ('manual', 'transfer', 'mercadopago', 'stripe', 'cash')),
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'refunded')),
  reference text,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists payments_appointment_idx on public.payments (appointment_id);

-- La duración y el buffer salen del servicio, no del cliente.
-- Así nadie puede inventar una cita de 5 minutos para saltarse el bloqueo.
create or replace function public.appointments_prepare()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_duration integer;
  v_buffer integer;
begin
  select duration_min, buffer_min
    into v_duration, v_buffer
    from public.services
   where id = new.service_id
     and business_id = new.business_id;

  if v_duration is null then
    raise exception 'service_not_found' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.staff
     where id = new.staff_id
       and business_id = new.business_id
  ) then
    raise exception 'staff_not_found' using errcode = 'P0002';
  end if;

  new.starts_at := date_trunc('minute', new.starts_at);
  new.ends_at := new.starts_at + make_interval(mins => v_duration);
  new.blocked_until := new.ends_at + make_interval(mins => v_buffer);

  if new.code is null or new.code = '' then
    new.code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  end if;

  if new.deposit_clp = 0 then
    select deposit_clp into new.deposit_clp from public.services where id = new.service_id;
  end if;

  return new;
end;
$$;

drop trigger if exists appointments_prepare on public.appointments;

create trigger appointments_prepare
before insert or update of starts_at, service_id
on public.appointments
for each row
execute function public.appointments_prepare();

-- Cero doble reserva, garantizado por la base, no por JavaScript.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'appointments_no_overlap'
       and conrelid = 'public.appointments'::regclass
  ) then
    alter table public.appointments
      add constraint appointments_no_overlap
      exclude using gist (
        staff_id with =,
        tstzrange(starts_at, blocked_until) with &&
      )
      where (status in ('pending', 'confirmed'));
  end if;
end;
$$;

-- Membresía: un usuario autenticado solo ve su propio negocio.
create or replace function public.is_business_member(target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.staff
     where business_id = target
       and auth_user_id = auth.uid()
  );
$$;

alter table public.businesses enable row level security;
alter table public.staff enable row level security;
alter table public.services enable row level security;
alter table public.staff_hours enable row level security;
alter table public.staff_time_off enable row level security;
alter table public.customers enable row level security;
alter table public.appointments enable row level security;
alter table public.payments enable row level security;

-- Lectura pública solo de lo que la página de reservas necesita.
drop policy if exists "businesses are public" on public.businesses;
create policy "businesses are public"
on public.businesses for select
to anon, authenticated
using (true);

drop policy if exists "businesses are editable by members" on public.businesses;
create policy "businesses are editable by members"
on public.businesses for update
to authenticated
using (public.is_business_member(id))
with check (public.is_business_member(id));

drop policy if exists "services are public" on public.services;
create policy "services are public"
on public.services for select
to anon, authenticated
using (active);

drop policy if exists "services are managed by members" on public.services;
create policy "services are managed by members"
on public.services for all
to authenticated
using (public.is_business_member(business_id))
with check (public.is_business_member(business_id));

drop policy if exists "staff are public" on public.staff;
create policy "staff are public"
on public.staff for select
to anon, authenticated
using (active);

drop policy if exists "staff are managed by members" on public.staff;
create policy "staff are managed by members"
on public.staff for all
to authenticated
using (public.is_business_member(business_id))
with check (public.is_business_member(business_id));

drop policy if exists "staff hours are public" on public.staff_hours;
create policy "staff hours are public"
on public.staff_hours for select
to anon, authenticated
using (true);

drop policy if exists "staff hours are managed by members" on public.staff_hours;
create policy "staff hours are managed by members"
on public.staff_hours for all
to authenticated
using (exists (select 1 from public.staff s where s.id = staff_id and public.is_business_member(s.business_id)))
with check (exists (select 1 from public.staff s where s.id = staff_id and public.is_business_member(s.business_id)));

drop policy if exists "time off is public" on public.staff_time_off;
create policy "time off is public"
on public.staff_time_off for select
to anon, authenticated
using (true);

drop policy if exists "time off is managed by members" on public.staff_time_off;
create policy "time off is managed by members"
on public.staff_time_off for all
to authenticated
using (exists (select 1 from public.staff s where s.id = staff_id and public.is_business_member(s.business_id)))
with check (exists (select 1 from public.staff s where s.id = staff_id and public.is_business_member(s.business_id)));

drop policy if exists "customers are managed by members" on public.customers;
create policy "customers are managed by members"
on public.customers for all
to authenticated
using (public.is_business_member(business_id))
with check (public.is_business_member(business_id));

drop policy if exists "appointments are managed by members" on public.appointments;
create policy "appointments are managed by members"
on public.appointments for all
to authenticated
using (public.is_business_member(business_id))
with check (public.is_business_member(business_id));

drop policy if exists "payments are managed by members" on public.payments;
create policy "payments are managed by members"
on public.payments for all
to authenticated
using (exists (
  select 1 from public.appointments a
   where a.id = appointment_id
     and public.is_business_member(a.business_id)
))
with check (exists (
  select 1 from public.appointments a
   where a.id = appointment_id
     and public.is_business_member(a.business_id)
));

-- Disponibilidad pública: solo horas ocupadas, sin datos del cliente.
drop view if exists public.appointment_blocks;
create view public.appointment_blocks
with (security_invoker = false)
as
select staff_id, starts_at, blocked_until
  from public.appointments
 where status in ('pending', 'confirmed');

grant select on public.appointment_blocks to anon, authenticated;

-- Reserva pública atómica: valida negocio, horario, bloqueos y evita doble hora.
create or replace function public.book_appointment(
  p_business_slug text,
  p_staff_id uuid,
  p_service_id uuid,
  p_starts_at timestamptz,
  p_name text,
  p_phone text,
  p_email text default null,
  p_notes text default null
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
    business_id, staff_id, service_id, customer_id, starts_at, notes, deposit_status
  )
  values (
    v_business.id,
    p_staff_id,
    p_service_id,
    v_customer_id,
    p_starts_at,
    nullif(trim(coalesce(p_notes, '')), ''),
    case when v_service.deposit_clp > 0 then 'pending' else 'none' end
  )
  returning * into v_appointment;

  return jsonb_build_object(
    'appointment_id', v_appointment.id,
    'code', v_appointment.code,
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

grant execute on function public.book_appointment(text, uuid, uuid, timestamptz, text, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
