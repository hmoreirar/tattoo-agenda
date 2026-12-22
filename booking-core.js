/**
 * Motor de disponibilidad puro, sin dependencias.
 * Convierte bloques horarios locales a UTC, filtra horas ocupadas y genera slots.
 *
 * Se usa en el navegador como window.BookingCore y en tests con require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.BookingCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MINUTE_MS = 60000;
  const DAY_MS = 86400000;
  const DEFAULT_STEP_MIN = 15;
  const formatterCache = new Map();

  function getFormatter(timeZone) {
    if (!formatterCache.has(timeZone)) {
      formatterCache.set(
        timeZone,
        new Intl.DateTimeFormat('en-US', {
          timeZone,
          hourCycle: 'h23',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
      );
    }
    return formatterCache.get(timeZone);
  }

  function assertTimeZone(timeZone) {
    try {
      getFormatter(timeZone).format(new Date());
    } catch {
      throw new RangeError(`Zona horaria inválida: ${timeZone}`);
    }
  }

  /** Partes de fecha/hora de un instante en una zona horaria. */
  function partsInZone(instant, timeZone) {
    const date = instant instanceof Date ? instant : new Date(instant);
    const parts = {};
    for (const part of getFormatter(timeZone).formatToParts(date)) {
      if (part.type !== 'literal') parts[part.type] = Number(part.value);
    }
    return {
      year: parts.year,
      month: parts.month,
      day: parts.day,
      hour: parts.hour % 24,
      minute: parts.minute,
      second: parts.second,
    };
  }

  /** Offset de la zona en milisegundos para ese instante (positivo al este de UTC). */
  function timeZoneOffsetMs(instant, timeZone) {
    const utcMs = instant instanceof Date ? instant.getTime() : Number(instant);
    const parts = partsInZone(utcMs, timeZone);
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return asUtc - utcMs;
  }

  /**
   * Hora local (pared) a instante UTC.
   * Devuelve null si esa hora no existe (salto de DST).
   */
  function localToUtc(year, month, day, hour, minute, timeZone) {
    const wall = Date.UTC(year, month - 1, day, hour, minute, 0);
    let offset = timeZoneOffsetMs(wall, timeZone);
    let utc = wall - offset;
    const settled = timeZoneOffsetMs(utc, timeZone);
    if (settled !== offset) {
      offset = settled;
      utc = wall - offset;
    }
    const check = partsInZone(utc, timeZone);
    if (
      check.year !== year ||
      check.month !== month ||
      check.day !== day ||
      check.hour !== hour ||
      check.minute !== minute
    ) {
      return null;
    }
    return utc;
  }

  /** Clave YYYY-MM-DD del instante en la zona del negocio. */
  function dateKeyInZone(instant, timeZone) {
    const parts = partsInZone(instant, timeZone);
    return formatDateKey(parts.year, parts.month, parts.day);
  }

  function formatDateKey(year, month, day) {
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function parseDateKey(dateKey) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ''));
    if (!match) throw new RangeError(`Fecha inválida: ${dateKey}`);
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
      throw new RangeError(`Fecha inválida: ${dateKey}`);
    }
    return { year, month, day };
  }

  /** 0 = domingo ... 6 = sábado. */
  function weekdayFromDateKey(dateKey) {
    const { year, month, day } = parseDateKey(dateKey);
    return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  }

  function addDaysToDateKey(dateKey, days) {
    const { year, month, day } = parseDateKey(dateKey);
    const next = new Date(Date.UTC(year, month - 1, day + days));
    return formatDateKey(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
  }

  function parseTimeToMinutes(value) {
    const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value || '').trim());
    if (!match) throw new RangeError(`Hora inválida: ${value}`);
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours > 23 || minutes > 59) throw new RangeError(`Hora inválida: ${value}`);
    return hours * 60 + minutes;
  }

  function normalizeIntervals(intervals) {
    if (!Array.isArray(intervals)) return [];
    return intervals
      .map((item) => {
        const start = new Date(item.start ?? item.starts_at).getTime();
        const end = new Date(item.end ?? item.blocked_until ?? item.ends_at).getTime();
        return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
      })
      .filter(Boolean);
  }

  function overlaps(start, end, intervals) {
    for (const interval of intervals) {
      if (start < interval.end && end > interval.start) return true;
    }
    return false;
  }

  function isPositiveInt(value) {
    return Number.isInteger(value) && value > 0;
  }

  /**
   * Slots libres para un día.
   *
   * @param {object} options
   * @param {string} options.date               YYYY-MM-DD en hora local del negocio.
   * @param {string} options.timeZone           Ej: America/Santiago.
   * @param {Array}  options.blocks             [{ start: '10:00', end: '14:00', weekday?: 1 }]
   * @param {Array}  options.busy               Citas existentes [{ start, end }] en ISO.
   * @param {Array}  [options.timeOff]          Bloqueos [{ start, end }] en ISO.
   * @param {number} options.durationMin        Duración del servicio.
   * @param {number} [options.bufferMin=0]      Margen después de la sesión.
   * @param {number} [options.stepMin=15]       Paso de la grilla.
   * @param {Date}   [options.now]              Para filtrar pasado y antelación.
   * @param {number} [options.leadMinutes=0]    Antelación mínima.
   * @param {number} [options.maxAdvanceDays]   Tope de días hacia adelante.
   * @returns {Array<{start: string, end: string, startMs: number, endMs: number}>}
   */
  function slotsForDay(options) {
    const {
      date,
      timeZone,
      blocks = [],
      busy = [],
      timeOff = [],
      durationMin,
      bufferMin = 0,
      stepMin = DEFAULT_STEP_MIN,
      now = new Date(),
      leadMinutes = 0,
      maxAdvanceDays = null,
    } = options || {};

    if (!date) throw new RangeError('Falta date');
    if (!timeZone) throw new RangeError('Falta timeZone');
    if (!isPositiveInt(durationMin)) throw new RangeError('durationMin debe ser entero positivo');
    if (!isPositiveInt(stepMin)) throw new RangeError('stepMin debe ser entero positivo');
    if (!Number.isInteger(bufferMin) || bufferMin < 0) throw new RangeError('bufferMin inválido');

    assertTimeZone(timeZone);

    const { year, month, day } = parseDateKey(date);
    const weekday = weekdayFromDateKey(date);
    const busyIntervals = normalizeIntervals(busy);
    const offIntervals = normalizeIntervals(timeOff);
    const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
    const earliest = nowMs + leadMinutes * MINUTE_MS;
    const latest = maxAdvanceDays == null ? Infinity : nowMs + maxAdvanceDays * DAY_MS;
    const slots = [];
    const seen = new Set();

    for (const block of blocks) {
      if (block.weekday != null && Number(block.weekday) !== weekday) continue;
      const from = parseTimeToMinutes(block.start);
      const to = parseTimeToMinutes(block.end);
      if (to <= from) continue;

      for (let minute = from; minute + durationMin + bufferMin <= to; minute += stepMin) {
        const startMs = localToUtc(year, month, day, Math.floor(minute / 60), minute % 60, timeZone);
        if (startMs == null) continue;
        if (startMs < earliest || startMs > latest) continue;

        const endMs = startMs + durationMin * MINUTE_MS;
        const blockedEnd = endMs + bufferMin * MINUTE_MS;
        if (overlaps(startMs, blockedEnd, busyIntervals)) continue;
        if (overlaps(startMs, blockedEnd, offIntervals)) continue;
        if (seen.has(startMs)) continue;

        seen.add(startMs);
        slots.push({
          start: new Date(startMs).toISOString(),
          end: new Date(endMs).toISOString(),
          startMs,
          endMs,
        });
      }
    }

    slots.sort((a, b) => a.startMs - b.startMs);
    return slots;
  }

  /** Slots para varios días. Devuelve [{ date, slots }]. */
  function slotsForRange(options) {
    const { from, to, ...rest } = options || {};
    if (!from || !to) throw new RangeError('Faltan from y to');
    parseDateKey(from);
    parseDateKey(to);
    if (to < from) throw new RangeError('Rango inválido');
    const days = [];
    let cursor = from;
    let guard = 0;
    while (cursor <= to) {
      if (guard > 400) throw new RangeError('Rango demasiado largo');
      days.push({ date: cursor, slots: slotsForDay({ ...rest, date: cursor }) });
      cursor = addDaysToDateKey(cursor, 1);
      guard += 1;
    }
    return days;
  }

  /** Hora local legible "10:30" para un instante. */
  function formatTimeInZone(instant, timeZone) {
    const parts = partsInZone(instant, timeZone);
    return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
  }

  return {
    MINUTE_MS,
    DEFAULT_STEP_MIN,
    partsInZone,
    timeZoneOffsetMs,
    localToUtc,
    dateKeyInZone,
    weekdayFromDateKey,
    addDaysToDateKey,
    parseTimeToMinutes,
    normalizeIntervals,
    slotsForDay,
    slotsForRange,
    formatTimeInZone,
  };
});
