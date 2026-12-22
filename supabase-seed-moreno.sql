-- Semilla opcional para probar la agenda con datos reales en Supabase.
-- Ejecutar después de supabase-agenda.sql. Idempotente.
-- Las rutas del portafolio apuntan a los assets de este sitio.

do $$
declare
  v_business uuid;
  v_pablo uuid;
  v_moreno uuid;
  v_day integer;
  v_service record;
begin
  insert into public.businesses (slug, name, timezone, phone, instagram, address, tagline, about, slot_step_min)
  values (
    'moreno',
    'Moreno Tattoo',
    'America/Santiago',
    '+56935781645',
    'moreno19pablo',
    'Talca · Santiago · Santa Cruz, Chile',
    'Tatuajes personalizados',
    'Blackwork, fine line y realismo. Diseños a mano, pensados contigo y hechos para quedarse.',
    30
  )
  on conflict (slug) do update
    set name = excluded.name,
        timezone = excluded.timezone,
        phone = excluded.phone,
        instagram = excluded.instagram,
        address = excluded.address,
        tagline = excluded.tagline,
        about = excluded.about,
        slot_step_min = excluded.slot_step_min
  returning id into v_business;

  if not exists (select 1 from public.staff where business_id = v_business and name = 'Pablo Moreno') then
    insert into public.staff (business_id, name, specialty, instagram, bio, portfolio)
    values (
      v_business,
      'Pablo Moreno',
      'Blackwork y fine line',
      'moreno19pablo',
      'Diseños a mano, negro sólido y líneas limpias. Trabajo con referencia propia o armamos la idea desde cero.',
      '["assets/portfolio/responsive/trabajo-1-960.webp","assets/portfolio/responsive/trabajo-2-960.webp","assets/portfolio/responsive/trabajo-4-960.webp"]'::jsonb
    );
  end if;

  if not exists (select 1 from public.staff where business_id = v_business and name = 'Matías Rojas') then
    insert into public.staff (business_id, name, specialty, instagram, bio, portfolio)
    values (
      v_business,
      'Matías Rojas',
      'Realismo y color',
      'moreno19pablo',
      'Retratos, sombras y color. Sesiones largas con boceto aprobado antes de agendar.',
      '["assets/portfolio/responsive/trabajo-3-960.webp","assets/portfolio/responsive/hero-960.webp","assets/portfolio/responsive/trabajo-2-960.webp"]'::jsonb
    );
  end if;

  select id into v_pablo from public.staff where business_id = v_business and name = 'Pablo Moreno';
  select id into v_moreno from public.staff where business_id = v_business and name = 'Matías Rojas';

  for v_service in
    select * from (values
      ('Asesoría y boceto', 'Asesoría', 30, 0, 0, 0, 0),
      ('Sesión corta', 'Sesiones', 60, 15, 60000, 90000, 20000),
      ('Media sesión', 'Sesiones', 180, 30, 150000, 220000, 30000),
      ('Sesión completa', 'Sesiones', 300, 30, 250000, 400000, 50000)
    ) as t(name, category, duration_min, buffer_min, price_min, price_max, deposit_clp)
  loop
    if not exists (select 1 from public.services s where s.business_id = v_business and s.name = v_service.name) then
      insert into public.services (business_id, name, category, duration_min, buffer_min, price_min, price_max, deposit_clp)
      values (
        v_business,
        v_service.name,
        v_service.category,
        v_service.duration_min,
        v_service.buffer_min,
        v_service.price_min,
        v_service.price_max,
        v_service.deposit_clp
      );
    end if;
  end loop;

  for v_day in 1..6 loop
    if not exists (
      select 1 from public.staff_hours h
       where h.staff_id = v_pablo and h.weekday = v_day and h.start_time = '10:00'
    ) then
      insert into public.staff_hours (staff_id, weekday, start_time, end_time)
      values (v_pablo, v_day, '10:00', '20:00');
    end if;

    if not exists (
      select 1 from public.staff_hours h
       where h.staff_id = v_moreno and h.weekday = v_day and h.start_time = '12:00'
    ) then
      insert into public.staff_hours (staff_id, weekday, start_time, end_time)
      values (v_moreno, v_day, '12:00', '19:00');
    end if;
  end loop;

  insert into public.booking_questions (business_id, key, label, hint, type, options, required, position)
  values
    (v_business, 'zona', 'Zona del cuerpo', null, 'opciones', array['Brazo', 'Antebrazo', 'Pierna', 'Espalda', 'Pecho', 'Costillas', 'Mano', 'Cuello', 'Otra'], true, 1),
    (v_business, 'tamano', 'Tamaño aproximado', null, 'opciones', array['Hasta 8 cm', '8–15 cm', 'Más de 15 cm'], true, 2),
    (v_business, 'idea', 'Cuéntame la idea', 'Símbolos, fechas, detalles', 'largo', '{}', true, 3),
    (v_business, 'referencia', 'Link de referencia', 'Opcional', 'corto', '{}', false, 4),
    (v_business, 'primera_vez', '¿Es tu primer tatuaje?', null, 'opciones', array['Sí', 'No'], false, 5)
  on conflict (business_id, key) do update
    set label = excluded.label,
        hint = excluded.hint,
        type = excluded.type,
        options = excluded.options,
        required = excluded.required,
        position = excluded.position,
        active = true;
end;
$$;

notify pgrst, 'reload schema';
