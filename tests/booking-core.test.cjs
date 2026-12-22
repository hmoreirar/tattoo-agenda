const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../booking-core.js');

const TZ = 'America/Santiago';
const NOW = new Date('2026-06-01T00:00:00Z');

function slots(options) {
  return Core.slotsForDay({
    timeZone: TZ,
    blocks: [{ start: '10:00', end: '12:00' }],
    durationMin: 60,
    stepMin: 30,
    now: NOW,
    ...options,
  });
}

function localTimes(result) {
  return result.map((slot) => Core.formatTimeInZone(slot.start, TZ));
}

test('convierte hora local de invierno a UTC', () => {
  const utc = Core.localToUtc(2026, 6, 15, 10, 0, TZ);
  assert.equal(new Date(utc).toISOString(), '2026-06-15T14:00:00.000Z');
});

test('convierte hora local de verano a UTC', () => {
  const utc = Core.localToUtc(2026, 1, 15, 10, 0, TZ);
  assert.equal(new Date(utc).toISOString(), '2026-01-15T13:00:00.000Z');
});

test('rechaza una hora inexistente por salto de DST', () => {
  assert.equal(Core.localToUtc(2026, 9, 6, 0, 30, TZ), null);
  assert.notEqual(Core.localToUtc(2026, 9, 6, 1, 30, TZ), null);
});

test('genera slots solo si el servicio cabe en el bloque', () => {
  const result = slots({ date: '2026-06-15' });
  assert.equal(result.length, 3);
  assert.deepEqual(localTimes(result), ['10:00', '10:30', '11:00']);
  assert.equal(result[0].start, '2026-06-15T14:00:00.000Z');
  assert.equal(result[0].end, '2026-06-15T15:00:00.000Z');
});

test('excluye horas ocupadas', () => {
  const result = slots({
    date: '2026-06-15',
    busy: [{ start: '2026-06-15T15:00:00Z', end: '2026-06-15T16:00:00Z' }],
  });
  assert.deepEqual(localTimes(result), ['10:00']);
});

test('respeta el buffer posterior a la sesión', () => {
  const result = slots({ date: '2026-06-15', durationMin: 30, bufferMin: 30 });
  assert.deepEqual(localTimes(result), ['10:00', '10:30', '11:00']);
});

test('aplica antelación mínima', () => {
  const result = slots({
    date: '2026-06-15',
    durationMin: 30,
    now: new Date('2026-06-15T14:20:00Z'),
  });
  assert.deepEqual(localTimes(result), ['10:30', '11:00', '11:30']);
});

test('aplica antelación configurable', () => {
  const result = slots({
    date: '2026-06-15',
    durationMin: 30,
    now: new Date('2026-06-15T14:20:00Z'),
    leadMinutes: 20,
  });
  assert.deepEqual(localTimes(result), ['11:00', '11:30']);
});

test('aplica tope de días hacia adelante', () => {
  const result = slots({
    date: '2026-06-15',
    now: new Date('2026-06-14T12:00:00Z'),
    maxAdvanceDays: 0,
  });
  assert.equal(result.length, 0);
});

test('excluye bloqueos puntuales del artista', () => {
  const result = slots({
    date: '2026-06-15',
    durationMin: 30,
    timeOff: [{ start: '2026-06-15T14:30:00Z', end: '2026-06-15T15:00:00Z' }],
  });
  assert.deepEqual(localTimes(result), ['10:00', '11:00', '11:30']);
});

test('salta horas inexistentes en el día de cambio de hora', () => {
  const result = Core.slotsForDay({
    date: '2026-09-06',
    timeZone: TZ,
    blocks: [{ start: '00:00', end: '04:00' }],
    durationMin: 30,
    stepMin: 30,
    now: new Date('2026-09-01T00:00:00Z'),
  });
  const times = localTimes(result);
  assert.ok(!times.includes('00:30'), '00:30 no existe ese día');
  assert.deepEqual(times, ['01:00', '01:30', '02:00', '02:30', '03:00', '03:30']);
});

test('filtra bloqueos por weekday', () => {
  const result = Core.slotsForRange({
    from: '2026-06-15',
    to: '2026-06-17',
    timeZone: TZ,
    blocks: [{ start: '10:00', end: '12:00', weekday: 1 }],
    durationMin: 60,
    stepMin: 60,
    now: NOW,
  });
  assert.deepEqual(result.map((day) => [day.date, day.slots.length]), [
    ['2026-06-15', 2],
    ['2026-06-16', 0],
    ['2026-06-17', 0],
  ]);
});

test('dateKeyInZone usa la fecha del negocio, no UTC', () => {
  assert.equal(Core.dateKeyInZone('2026-06-16T02:00:00Z', TZ), '2026-06-15');
});

test('rechaza datos inválidos', () => {
  assert.throws(() => slots({ date: '15-06-2026' }), RangeError);
  assert.throws(() => slots({ date: '2026-06-15', durationMin: 0 }), RangeError);
  assert.throws(() => slots({ date: '2026-06-15', timeZone: 'No/Existe' }), RangeError);
  assert.throws(() => Core.parseTimeToMinutes('25:00'), RangeError);
});
