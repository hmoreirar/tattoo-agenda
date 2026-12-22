/**
 * Puente entre el motor de slots y Supabase.
 * No renderiza nada: la UI de reserva lo consume en la siguiente fase.
 */
(function (root) {
  'use strict';

  const SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
  const DAY_MS = 86400000;
  let client = null;
  let loader = null;

  function core() {
    if (!root.BookingCore) throw new Error('Falta cargar booking-core.js antes de booking.js');
    return root.BookingCore;
  }

  function createClient() {
    return root.supabase.createClient(root.SUPABASE_URL, root.SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }

  /** Cliente perezoso: no descarga Supabase hasta que se pide disponibilidad. */
  function ensureClient() {
    if (!root.SUPABASE_URL || !root.SUPABASE_ANON_KEY) return Promise.resolve(null);
    if (client) return Promise.resolve(client);
    if (root.supabase) {
      client = createClient();
      return Promise.resolve(client);
    }
    if (!loader) {
      loader = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = SUPABASE_CDN;
        script.async = true;
        script.onload = () => {
          try {
            client = createClient();
            resolve(client);
          } catch (error) {
            loader = null;
            reject(error);
          }
        };
        script.onerror = () => {
          loader = null;
          reject(new Error('No se pudo cargar Supabase'));
        };
        document.head.append(script);
      });
    }
    return loader;
  }

  function unwrap({ data, error }) {
    if (error) throw error;
    return data;
  }

  function normalizePhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    if (digits.length === 9 && digits.startsWith('9')) return `56${digits}`;
    return digits;
  }

  async function loadBusiness(slug) {
    const sb = await ensureClient();
    if (!sb) throw new Error('Supabase no está configurado');
    return unwrap(await sb.from('businesses').select('*').eq('slug', slug).maybeSingle());
  }

  /** Config completa de reserva: negocio, servicios, artistas y sus horarios. */
  async function loadBookingConfig(slug) {
    const business = await loadBusiness(slug);
    if (!business) throw new Error('Negocio no encontrado');
    const sb = await ensureClient();

    const [services, staff] = await Promise.all([
      sb.from('services').select('*').eq('business_id', business.id).eq('active', true).order('duration_min'),
      sb.from('staff').select('*').eq('business_id', business.id).eq('active', true).order('name'),
    ]);

    const serviceList = unwrap(services) || [];
    const staffList = unwrap(staff) || [];
    const staffIds = staffList.map((item) => item.id);
    const hours = staffIds.length
      ? unwrap(await sb.from('staff_hours').select('*').in('staff_id', staffIds).order('weekday').order('start_time')) || []
      : [];

    // Preguntas de reserva: opcionales. Si la migración no está aplicada, la agenda sigue funcionando.
    let questions = [];
    try {
      questions = unwrap(
        await sb
          .from('booking_questions')
          .select('*')
          .eq('business_id', business.id)
          .eq('active', true)
          .order('position'),
      ) || [];
    } catch (error) {
      console.warn('Sin preguntas de reserva:', error.message || error);
      questions = [];
    }

    return { business, services: serviceList, staff: staffList, hours, questions };
  }

  function rangeForDay(date) {
    const C = core();
    const previous = C.addDaysToDateKey(date, -1);
    const next = C.addDaysToDateKey(date, 1);
    return {
      from: `${previous}T00:00:00.000Z`,
      to: `${next}T23:59:59.999Z`,
    };
  }

  /** Slots libres de un artista para un servicio y un día concreto. */
  async function loadDaySlots({ business, staffId, service, date, now = new Date(), leadMinutes = 120, maxAdvanceDays = 90 }) {
    const C = core();
    const sb = await ensureClient();
    if (!sb) throw new Error('Supabase no está configurado');

    const { from, to } = rangeForDay(date);
    const [blocks, timeOff] = await Promise.all([
      sb.from('appointment_blocks').select('staff_id, starts_at, blocked_until').eq('staff_id', staffId).gte('blocked_until', from).lte('starts_at', to),
      sb.from('staff_time_off').select('staff_id, starts_at, ends_at').eq('staff_id', staffId).gte('ends_at', from).lte('starts_at', to),
    ]);

    const weekday = C.weekdayFromDateKey(date);
    const blocksToday = (business.hours || []).filter((row) => row.staff_id === staffId && Number(row.weekday) === weekday);

    return C.slotsForDay({
      date,
      timeZone: business.timezone,
      blocks: blocksToday.map((row) => ({ start: row.start_time, end: row.end_time })),
      busy: unwrap(blocks) || [],
      timeOff: unwrap(timeOff) || [],
      durationMin: service.duration_min,
      bufferMin: service.buffer_min || 0,
      stepMin: business.slot_step_min || 15,
      now,
      leadMinutes,
      maxAdvanceDays,
    });
  }

  /**
   * Disponibilidad de varios días con una sola consulta a Supabase.
   * Devuelve [{ date, slots }].
   */
  async function loadRangeSlots({ business, staffId, service, from, days = 28, now = new Date(), leadMinutes = 120 }) {
    const C = core();
    const sb = await ensureClient();
    if (!sb) throw new Error('Supabase no está configurado');

    const last = C.addDaysToDateKey(from, days - 1);
    const upper = C.addDaysToDateKey(last, 1);

    const [blocks, timeOff] = await Promise.all([
      sb.from('appointment_blocks').select('staff_id, starts_at, blocked_until').eq('staff_id', staffId).gte('blocked_until', `${from}T00:00:00Z`).lt('starts_at', `${upper}T23:59:59Z`),
      sb.from('staff_time_off').select('staff_id, starts_at, ends_at').eq('staff_id', staffId).gte('ends_at', `${from}T00:00:00Z`).lt('starts_at', `${upper}T23:59:59Z`),
    ]);

    const busy = unwrap(blocks) || [];
    const off = unwrap(timeOff) || [];
    const result = [];

    for (let index = 0; index < days; index += 1) {
      const date = C.addDaysToDateKey(from, index);
      const weekday = C.weekdayFromDateKey(date);
      const blocksToday = (business.hours || [])
        .filter((row) => row.staff_id === staffId && Number(row.weekday) === weekday)
        .map((row) => ({ start: row.start_time, end: row.end_time }));

      result.push({
        date,
        slots: C.slotsForDay({
          date,
          timeZone: business.timezone,
          blocks: blocksToday,
          busy,
          timeOff: off,
          durationMin: service.duration_min,
          bufferMin: service.buffer_min || 0,
          stepMin: business.slot_step_min || 15,
          now,
          leadMinutes,
          maxAdvanceDays: 90,
        }),
      });
    }

    return result;
  }

  /**
   * Reserva atómica en la base. Errores normalizados:
   * slot_taken, outside_staff_hours, staff_unavailable, invalid_phone, invalid_name.
   */
  async function book({ slug, staffId, serviceId, startsAt, name, phone, email, notes, answers }) {
    const sb = await ensureClient();
    if (!sb) throw new Error('Supabase no está configurado');

    const { data, error } = await sb.rpc('book_appointment', {
      p_business_slug: slug,
      p_staff_id: staffId,
      p_service_id: serviceId,
      p_starts_at: startsAt,
      p_name: name,
      p_phone: normalizePhone(phone),
      p_email: email || null,
      p_notes: notes || null,
      p_answers: answers || {},
    });

    if (error) {
      const message = String(error.message || '');
      const known = ['slot_taken', 'business_not_found', 'service_not_found', 'staff_not_found', 'outside_staff_hours', 'staff_unavailable', 'invalid_phone', 'invalid_name', 'slot_in_past', 'missing_answers'];
      const code = known.find((item) => message.includes(item)) || 'booking_failed';
      const clean = new Error(code);
      clean.code = code;
      throw clean;
    }
    return data;
  }

  /** Próximos días con al menos un slot. Útil para el calendario de la fase 2. */
  async function loadAvailability({ business, staffId, service, from, days = 14, now = new Date(), leadMinutes = 120 }) {
    const C = core();
    const results = [];
    for (let index = 0; index < days; index += 1) {
      const date = C.addDaysToDateKey(from, index);
      const slots = await loadDaySlots({ business, staffId, service, date, now, leadMinutes });
      results.push({ date, slots });
    }
    return results;
  }

  root.TattooBooking = {
    ensureClient,
    normalizePhone,
    loadBusiness,
    loadBookingConfig,
    loadDaySlots,
    loadRangeSlots,
    loadAvailability,
    book,
    DAY_MS,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
