(function () {
  'use strict';

  const Core = window.BookingCore;
  const Api = window.TattooBooking;
  const STORAGE_KEY = 'moreno-demo-bookings';
  const SLUG = new URLSearchParams(window.location.search).get('slug') || 'moreno';
  const LEAD_MINUTES = 120;
  const MAX_ADVANCE_DAYS = 90;
  const DAYS = 28;
  const WEEKDAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  const DEMO_CONFIG = {
    business: {
      id: 'demo-business',
      slug: 'moreno',
      name: 'Moreno Tattoo',
      timezone: 'America/Santiago',
      slot_step_min: 30,
      phone: '+56935781645',
      instagram: 'moreno19pablo',
      address: 'Talca · Santiago · Santa Cruz',
      tagline: 'Tatuajes personalizados',
    },
    services: [
      { id: 'demo-asesoria', name: 'Asesoría y boceto', category: 'Asesoría', duration_min: 30, buffer_min: 0, price_min: 0, price_max: 0, deposit_clp: 0, active: true },
      { id: 'demo-corta', name: 'Sesión corta', category: 'Sesiones', duration_min: 60, buffer_min: 15, price_min: 60000, price_max: 90000, deposit_clp: 20000, active: true },
      { id: 'demo-media', name: 'Media sesión', category: 'Sesiones', duration_min: 180, buffer_min: 30, price_min: 150000, price_max: 220000, deposit_clp: 30000, active: true },
      { id: 'demo-completa', name: 'Sesión completa', category: 'Sesiones', duration_min: 300, buffer_min: 30, price_min: 250000, price_max: 400000, deposit_clp: 50000, active: true },
    ],
    staff: [
      {
        id: 'demo-pablo',
        name: 'Pablo Moreno',
        specialty: 'Blackwork y fine line',
        instagram: 'moreno19pablo',
        bio: 'Diseños a mano, negro sólido y líneas limpias. Trabajo con referencia propia o armamos la idea desde cero.',
        portfolio: ['assets/portfolio/responsive/trabajo-1-960.webp', 'assets/portfolio/responsive/trabajo-2-960.webp', 'assets/portfolio/responsive/trabajo-4-960.webp'],
        active: true,
      },
      {
        id: 'demo-moreno',
        name: 'Matías Rojas',
        specialty: 'Realismo y color',
        instagram: 'moreno19pablo',
        bio: 'Retratos, sombras y color. Sesiones largas con boceto aprobado antes de agendar.',
        portfolio: ['assets/portfolio/responsive/trabajo-3-960.webp', 'assets/portfolio/responsive/hero-960.webp', 'assets/portfolio/responsive/trabajo-2-960.webp'],
        active: true,
      },
    ],
    hours: [1, 2, 3, 4, 5, 6].flatMap((weekday) => [
      { staff_id: 'demo-pablo', weekday, start_time: '10:00', end_time: '20:00' },
      { staff_id: 'demo-moreno', weekday, start_time: '12:00', end_time: '19:00' },
    ]),
    questions: [
      { key: 'zona', label: 'Zona del cuerpo', type: 'opciones', options: ['Brazo', 'Antebrazo', 'Pierna', 'Espalda', 'Pecho', 'Costillas', 'Mano', 'Cuello', 'Otra'], required: true, position: 1 },
      { key: 'tamano', label: 'Tamaño aproximado', type: 'opciones', options: ['Hasta 8 cm', '8–15 cm', 'Más de 15 cm'], required: true, position: 2 },
      { key: 'idea', label: 'Cuéntame la idea', hint: 'Símbolos, fechas, detalles', type: 'largo', options: [], required: true, position: 3 },
      { key: 'referencia', label: 'Link de referencia', hint: 'Opcional', type: 'corto', options: [], required: false, position: 4 },
      { key: 'primera_vez', label: '¿Es tu primer tatuaje?', type: 'opciones', options: ['Sí', 'No'], required: false, position: 5 },
    ],
  };

  const state = {
    config: null,
    demo: false,
    step: 'servicio',
    serviceId: null,
    staffId: null,
    staffChosen: false,
    date: null,
    weekPage: 0,
    rangeStart: null,
    availability: new Map(),
    cacheKey: '',
    slot: null,
    slotStaff: null,
    answers: {},
    contact: {},
    loading: false,
    requestToken: 0,
    flash: '',
    result: null,
  };

  const clp = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
  const longDateFmt = new Intl.DateTimeFormat('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });

  const view = document.querySelector('#agenda-view');
  const progress = document.querySelector('#agenda-progress');
  const modeNote = document.querySelector('#agenda-mode');
  const lightbox = document.querySelector('#lightbox');
  const lightboxImg = document.querySelector('#lightbox-img');
  const lightboxClose = document.querySelector('#lightbox-close');

  function escapeHtml(value = '') {
    return String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' }[char]));
  }

  function tz() {
    return state.config.business.timezone;
  }

  function todayKey() {
    return Core.dateKeyInZone(new Date(), tz());
  }

  function weekdayOf(dateKey) {
    return Core.weekdayFromDateKey(dateKey);
  }

  function addDays(dateKey, days) {
    return Core.addDaysToDateKey(dateKey, days);
  }

  function dateLabel(dateKey) {
    const [year, month, day] = dateKey.split('-').map(Number);
    const text = longDateFmt.format(new Date(year, month - 1, day, 12));
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function duration(minutes) {
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours} h ${rest} min` : `${hours} h`;
  }

  function priceRange(service) {
    if (service.price_min == null && service.price_max == null) return '';
    if (Number(service.price_min) === 0 && Number(service.price_max) === 0) return 'Gratis';
    if (service.price_min == null) return clp.format(service.price_max);
    if (service.price_max == null || service.price_max === service.price_min) return clp.format(service.price_min);
    return `${clp.format(service.price_min)}–${clp.format(service.price_max)}`;
  }

  function service() {
    return state.config.services.find((item) => item.id === state.serviceId) || null;
  }

  function staffById(id) {
    return state.config.staff.find((item) => item.id === id) || null;
  }

  function hoursFor(staffId, weekday) {
    return (state.config.hours || []).filter((row) => row.staff_id === staffId && Number(row.weekday) === weekday);
  }

  function steps() {
    return ['servicio', 'hora', 'datos'];
  }

  const STEP_LABELS = { servicio: 'Servicio y artista', hora: 'Día y hora', datos: 'Tus datos' };

  function renderProgress() {
    const list = steps();
    const active = state.step === 'listo' ? list.length - 1 : Math.max(0, list.indexOf(state.step));
    const label =
      state.step === 'listo'
        ? 'Reserva confirmada'
        : `Paso ${active + 1} de ${list.length} · ${STEP_LABELS[list[active]]}`;
    progress.innerHTML = `<span class="ag-step-count">${escapeHtml(label)}</span><div class="ag-bar">${list
      .map((_, index) => `<i class="${index <= active ? 'on' : ''}"></i>`)
      .join('')}</div>`;
  }

  function animateView() {
    view.classList.remove('ag-anim');
    void view.offsetWidth;
    view.classList.add('ag-anim');
  }

  function setStep(step) {
    state.step = step;
    renderProgress();
  }

  function focusHeading() {
    const heading = view.querySelector('h3');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }

  function stepHead(title, subtitle, back) {
    return `<div class="ag-step-head">
      <div>
        ${subtitle ? `<p class="ag-step-kicker">${escapeHtml(subtitle)}</p>` : ''}
        <h3>${escapeHtml(title)}</h3>
      </div>
      ${back ? `<button type="button" class="ag-back" data-back="${escapeHtml(back)}" aria-label="Volver">←</button>` : ''}
    </div>`;
  }

  function backButtonHandler() {
    view.querySelectorAll('[data-back]').forEach((button) => {
      button.addEventListener('click', () => {
        const target = button.dataset.back;
        if (target === 'servicio') renderService();
        else if (target === 'hora') renderDateTime();
      });
    });
  }

  /* ---------- Datos demo ---------- */

  function storedBookings() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function demoBlock(dateKey, staffId) {
    if (weekdayOf(dateKey) === 0) return [];
    const time = staffId === 'demo-pablo' ? '11:00' : '15:30';
    const [hour, minute] = time.split(':').map(Number);
    const [year, month, day] = dateKey.split('-').map(Number);
    const start = Core.localToUtc(year, month, day, hour, minute, tz());
    if (start == null) return [];
    return [{ staff_id: staffId, starts_at: new Date(start).toISOString(), blocked_until: new Date(start + 210 * 60000).toISOString() }];
  }

  function demoRange(staffId, from, days, chosenService) {
    const result = [];
    for (let index = 0; index < days; index += 1) {
      const date = addDays(from, index);
      const weekday = weekdayOf(date);
      const busy = [...demoBlock(date, staffId), ...storedBookings().filter((item) => item.staff_id === staffId)];
      result.push({
        date,
        slots: Core.slotsForDay({
          date,
          timeZone: tz(),
          blocks: hoursFor(staffId, weekday).map((row) => ({ start: row.start_time, end: row.end_time })),
          busy,
          timeOff: [],
          durationMin: chosenService.duration_min,
          bufferMin: chosenService.buffer_min || 0,
          stepMin: state.config.business.slot_step_min || 30,
          leadMinutes: LEAD_MINUTES,
          maxAdvanceDays: MAX_ADVANCE_DAYS,
        }),
      });
    }
    return result;
  }

  /* ---------- Disponibilidad ---------- */

  function mergeAvailability(lists) {
    const merged = new Map();
    for (const list of lists) {
      for (const day of list) {
        if (!merged.has(day.date)) merged.set(day.date, []);
        for (const slot of day.slots) {
          const key = slot.start;
          if (merged.get(day.date).some((item) => item.start === key)) continue;
          merged.get(day.date).push({ ...slot, staff_id: slot.staff_id || null });
        }
      }
    }
    return merged;
  }

  async function loadAvailability() {
    const chosen = service();
    if (!chosen) return;
    const key = `${state.serviceId}|${state.staffId || 'all'}`;
    if (state.cacheKey === key && state.availability.size) return;
    if (!state.rangeStart) state.rangeStart = todayKey();

    const token = ++state.requestToken;
    state.cacheKey = key;

    try {
      let lists;
      const ids = state.staffId ? [state.staffId] : state.config.staff.map((item) => item.id);
      if (state.demo) {
        lists = ids.map((id) =>
          demoRange(id, state.rangeStart, DAYS, chosen).map((day) => ({
            ...day,
            slots: day.slots.map((slot) => ({ ...slot, staff_id: id })),
          })),
        );
      } else {
        const raw = await Promise.all(
          ids.map((id) =>
            Api.loadRangeSlots({
              business: state.config,
              staffId: id,
              service: chosen,
              from: state.rangeStart,
              days: DAYS,
              leadMinutes: LEAD_MINUTES,
            }),
          ),
        );
        lists = raw.map((days, index) =>
          days.map((day) => ({
            ...day,
            slots: day.slots.map((slot) => ({ ...slot, staff_id: ids[index] })),
          })),
        );
      }
      if (token !== state.requestToken) return;
      state.availability = mergeAvailability(lists);
    } catch (error) {
      if (token !== state.requestToken) return;
      console.error('No se pudo cargar disponibilidad:', error);
      state.availability = new Map();
      state.flash = 'No se pudo cargar la disponibilidad. Revisa tu conexión e intenta de nuevo.';
    }
    state.cacheKey = key;
  }

  function pickFirstDate() {
    for (let index = 0; index < DAYS; index += 1) {
      const date = addDays(state.rangeStart, index);
      if ((state.availability.get(date) || []).length) {
        state.date = date;
        state.weekPage = Math.floor(index / 7);
        return;
      }
    }
    state.date = addDays(state.rangeStart, 0);
    state.weekPage = 0;
  }

  /* ---------- Vistas ---------- */

  function renderService() {
    setStep('servicio');
    clearSelection();
    const groups = [];
    for (const item of state.config.services) {
      const name = item.category || 'Servicios';
      const group = groups.find((entry) => entry.name === name);
      if (group) group.items.push(item);
      else groups.push({ name, items: [item] });
    }

    const staffList = state.config.staff;
    const canContinue = () => Boolean(state.serviceId) && state.staffChosen;
    const isStaff = (id) => state.staffChosen && (state.staffId || '') === (id || '');

    const serviceRow = (item) => `<button type="button" class="ag-pick ag-service" data-service="${escapeHtml(item.id)}" aria-pressed="${item.id === state.serviceId}">
      <span class="ag-radio" aria-hidden="true"></span>
      <span class="ag-pick-main">
        <b>${escapeHtml(item.name)}</b>
        <small>${escapeHtml(duration(item.duration_min))}${item.deposit_clp ? ` · Abono ${escapeHtml(clp.format(item.deposit_clp))}` : ' · Sin abono'}</small>
      </span>
      <span class="ag-price">${escapeHtml(priceRange(item))}</span>
    </button>`;

    const staffRow = (item) => `<button type="button" class="ag-pick ag-artist-pick" data-staff="${escapeHtml(item.id)}" aria-pressed="${isStaff(item.id)}">
      <span class="ag-avatar" aria-hidden="true">${escapeHtml(initials(item.name))}</span>
      <span class="ag-pick-main"><b>${escapeHtml(item.name)}</b><small>${escapeHtml(item.specialty || 'Tatuador')}</small></span>
    </button>`;

    view.innerHTML = `${stepHead('Elige servicio y artista', '')}
      <div class="ag-list">
        ${groups
          .map(
            (group) => `${groups.length > 1 ? `<p class="ag-cat">${escapeHtml(group.name)}</p>` : ''}${group.items.map(serviceRow).join('')}`,
          )
          .join('')}
      </div>
      <div class="ag-subhead"><span>Artista</span><small>${staffList.length > 1 ? 'Elige uno' : 'Único disponible'}</small></div>
      <div class="ag-artist-grid">
        ${staffList.length > 1 ? `<button type="button" class="ag-pick ag-artist-pick" data-staff="" aria-pressed="${isStaff(null)}">
          <span class="ag-avatar" aria-hidden="true">—</span>
          <span class="ag-pick-main"><b>Me da igual</b><small>Cualquier artista</small></span>
        </button>` : ''}
        ${staffList.map(staffRow).join('')}
      </div>
      <button type="button" class="ag-btn ag-continue" id="ag-continue" ${canContinue() ? '' : 'disabled'}>${state.staffChosen ? 'Continuar' : 'Elige un artista'}</button>`;

    const syncContinue = () => {
      const button = view.querySelector('#ag-continue');
      if (!button) return;
      button.disabled = !canContinue();
      button.textContent = state.staffChosen ? 'Continuar' : 'Elige un artista';
    };

    view.querySelectorAll('[data-service]').forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.dataset.service;
        if (state.serviceId !== id) {
          state.serviceId = id;
          state.slot = null;
          state.slotStaff = null;
          state.availability = new Map();
          state.cacheKey = '';
        }
        view.querySelectorAll('[data-service]').forEach((other) => other.setAttribute('aria-pressed', String(other === button)));
        syncContinue();
      });
    });

    view.querySelectorAll('[data-staff]').forEach((button) => {
      button.addEventListener('click', () => {
        state.staffId = button.dataset.staff || null;
        state.staffChosen = true;
        state.availability = new Map();
        state.cacheKey = '';
        view.querySelectorAll('[data-staff]').forEach((other) => other.setAttribute('aria-pressed', String(other === button)));
        syncContinue();
      });
    });

    view.querySelector('#ag-continue').addEventListener('click', () => {
      if (!canContinue()) return;
      renderDateTime();
    });

    animateView();
  }

  async function renderDateTime(options = {}) {
    setStep('hora');
    view.innerHTML = `${stepHead('Día y hora', '', 'servicio')}
      <div class="ag-skeleton" style="height:26px;width:40%;margin-bottom:16px"></div>
      <div class="ag-skeleton" style="height:68px;margin-bottom:18px"></div>
      <div class="ag-hours-grid">${'<div class="ag-skeleton" style="height:42px"></div>'.repeat(8)}</div>`;
    animateView();

    await loadAvailability();
    const flash = options.flash || state.flash || '';
    state.flash = '';
    if (!state.date) pickFirstDate();
    drawDateTime(flash);
    focusHeading();
  }

  function drawDateTime(flash) {
    const chosen = service();
    const member = state.staffId ? staffById(state.staffId) : null;
    const subtitle = `${chosen?.name || ''}${member ? `, con ${member.name.split(' ')[0]}` : ', cualquier artista'}`;
    const pageStart = state.weekPage * 7;
    const days = Array.from({ length: 7 }, (_, index) => addDays(state.rangeStart, pageStart + index));
    const monthDate = days[3];
    const [year, month] = monthDate.split('-').map(Number);
    const hours = state.availability.get(state.date) || [];

    const groups = [
      ['Mañana', (hour) => Number(hour) < 12],
      ['Tarde', (hour) => Number(hour) >= 12 && Number(hour) < 18],
      ['Noche', (hour) => Number(hour) >= 18],
    ]
      .map(([name, test]) => [name, hours.filter((slot) => test(Core.formatTimeInZone(slot.start, tz()).slice(0, 2)))])
      .filter(([, list]) => list.length);

    const dayButton = (date) => {
      const count = (state.availability.get(date) || []).length;
      const [, , day] = date.split('-').map(Number);
      const dots = count ? '<i></i>'.repeat(count > 4 ? 3 : count > 1 ? 2 : 1) : '';
      return `<button type="button" class="ag-day" data-day="${date}" aria-pressed="${date === state.date}" ${count ? '' : 'disabled'}
        aria-label="${escapeHtml(dateLabel(date))}${count ? `, ${count} horas libres` : ', sin horas'}">
        <small>${WEEKDAYS[weekdayOf(date)]}</small><b>${day}</b><span class="ag-dots">${dots}</span>
      </button>`;
    };

    view.innerHTML = `${stepHead('Día y hora', subtitle, 'servicio')}
      ${flash ? `<p class="ag-error" role="alert" style="margin-bottom:12px">${escapeHtml(flash)}</p>` : ''}
      <div class="ag-week-head">
        <strong>${MONTHS[month - 1]} ${year}</strong>
        <span class="ag-week-nav">
          <button type="button" data-week="-1" aria-label="Semana anterior" ${state.weekPage === 0 ? 'disabled' : ''}>←</button>
          <button type="button" data-week="1" aria-label="Semana siguiente" ${state.weekPage >= 3 ? 'disabled' : ''}>→</button>
        </span>
      </div>
      <div class="ag-week-days" role="group" aria-label="Días">${days.map(dayButton).join('')}</div>
      ${
        hours.length
          ? groups
              .map(
                ([name, list]) => `<div class="ag-hour-group">
                  <h4>${name}</h4>
                  <div class="ag-hours-grid" role="group" aria-label="${name}">
                    ${list
                      .map(
                        (slot) => `<button type="button" class="ag-hour" data-slot="${slot.start}" data-staff="${escapeHtml(slot.staff_id || state.staffId || '')}"
                          aria-pressed="${state.slot && state.slot.start === slot.start}">${Core.formatTimeInZone(slot.start, tz())}</button>`,
                      )
                      .join('')}
                  </div>
                </div>`,
              )
              .join('')
          : '<p class="ag-empty">No quedan horas libres este día. Prueba otra fecha.</p>'
      }`;

    backButtonHandler();

    view.querySelectorAll('[data-week]').forEach((button) => {
      button.addEventListener('click', () => {
        state.weekPage = Math.min(Math.max(state.weekPage + Number(button.dataset.week), 0), 3);
        const start = state.weekPage * 7;
        for (let index = 0; index < 7; index += 1) {
          const date = addDays(state.rangeStart, start + index);
          if ((state.availability.get(date) || []).length) {
            state.date = date;
            break;
          }
        }
        drawDateTime();
      });
    });

    view.querySelectorAll('[data-day]').forEach((button) => {
      button.addEventListener('click', () => {
        state.date = button.dataset.day;
        state.slot = null;
        state.slotStaff = null;
        drawDateTime();
      });
    });

    view.querySelectorAll('[data-slot]').forEach((button) => {
      button.addEventListener('click', () => {
        const start = button.dataset.slot;
        state.slot = hours.find((slot) => slot.start === start) || null;
        state.slotStaff = button.dataset.staff || null;
        renderForm();
      });
    });
    animateView();
  }

  function questionField(question) {
    const value = state.answers[question.key] || '';
    const hint = question.hint ? ` <small>(${escapeHtml(question.hint)})</small>` : '';
    const required = question.required ? ' required' : '';
    if (question.type === 'opciones') {
      const options = (question.options || [])
        .map((option) => `<option value="${escapeHtml(option)}" ${value === option ? 'selected' : ''}>${escapeHtml(option)}</option>`)
        .join('');
      return `<div class="ag-field">
        <label for="q_${escapeHtml(question.key)}">${escapeHtml(question.label)}${hint}</label>
        <select id="q_${escapeHtml(question.key)}" name="q_${escapeHtml(question.key)}"${required}>
          <option value="">Elige una opción</option>
          ${options}
        </select>
      </div>`;
    }
    const tag = question.type === 'largo' ? 'textarea' : 'input';
    const extra = question.type === 'largo' ? ' rows="3"' : ' type="text"';
    return `<div class="ag-field">
      <label for="q_${escapeHtml(question.key)}">${escapeHtml(question.label)}${hint}</label>
      <${tag} id="q_${escapeHtml(question.key)}" name="q_${escapeHtml(question.key)}"${extra}${required}>${question.type === 'largo' ? escapeHtml(value) : ''}</${tag}>
    </div>`;
  }

  function renderForm() {
    setStep('datos');
    const chosen = service();
    const member = state.slotStaff ? staffById(state.slotStaff) : null;
    const questions = (state.config.questions || []).map(questionField).join('');

    view.innerHTML = `${stepHead('Tus datos', 'Revisa y confirma', 'hora')}
      <div class="ag-summary">
        <div>
          <b>${escapeHtml(chosen.name)} · ${escapeHtml(duration(chosen.duration_min))}</b>
          <span>${escapeHtml(dateLabel(state.date))} · ${Core.formatTimeInZone(state.slot.start, tz())}${member ? ` · ${escapeHtml(member.name)}` : ''}</span>
        </div>
      </div>
      <form class="ag-form" id="agenda-form" novalidate>
        <div class="ag-field-grid">
          <div class="ag-field"><label for="ag-name">Nombre</label><input id="ag-name" name="nombre" autocomplete="name" maxlength="80" placeholder="Cómo te llamas" value="${escapeHtml(state.contact.nombre || '')}" /></div>
          <div class="ag-field"><label for="ag-phone">WhatsApp</label><input id="ag-phone" name="telefono" type="tel" inputmode="tel" autocomplete="tel" maxlength="25" placeholder="+56 9 1234 5678" value="${escapeHtml(state.contact.telefono || '')}" /></div>
        </div>
        <div class="ag-field"><label for="ag-email">Email <small>(opcional)</small></label><input id="ag-email" name="correo" type="email" autocomplete="email" maxlength="120" placeholder="tucorreo@ejemplo.com" value="${escapeHtml(state.contact.correo || '')}" /></div>
        ${questions}
        <input class="ag-honeypot" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" />
        <p class="ag-error" id="agenda-error" role="alert"></p>
        <button type="submit" class="ag-btn">Confirmar reserva <span aria-hidden="true">↗</span></button>
        <p class="ag-notice">${chosen.deposit_clp ? `Abono de ${escapeHtml(clp.format(chosen.deposit_clp))}: se descuenta del total. Te escribo por WhatsApp para coordinarlo.` : 'Sin abono. Te escribo por WhatsApp para afinar el diseño.'}</p>
      </form>`;

    backButtonHandler();

    const form = view.querySelector('#agenda-form');
    const keep = (node, store) => {
      if (!node) return;
      const save = () => { store[node.name] = node.value; };
      node.addEventListener('input', save);
      node.addEventListener('change', save);
    };
    keep(form.elements.nombre, state.contact);
    keep(form.elements.telefono, state.contact);
    keep(form.elements.correo, state.contact);
    for (const question of state.config.questions || []) {
      keep(form.elements[`q_${question.key}`], state.answers);
    }

    form.addEventListener('submit', submitBooking);
    animateView();
    focusHeading();
  }

  /* ---------- Reserva ---------- */

  function readAnswers(form) {
    const data = new FormData(form);
    const answers = {};
    for (const question of state.config.questions || []) {
      const value = data.get(`q_${question.key}`);
      if (value != null && String(value).trim()) answers[question.key] = String(value).trim();
    }
    return answers;
  }

  function validate(form, answers) {
    const name = String(form.nombre.value || '').trim();
    const phone = Api.normalizePhone(form.telefono.value);
    const email = String(form.correo.value || '').trim();
    if (name.length < 2) return 'Escribe tu nombre.';
    if (phone.length < 8) return 'Escribe un WhatsApp válido.';
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return 'Revisa el email.';
    for (const question of state.config.questions || []) {
      if (question.required && !answers[question.key]) return `Completa: ${question.label}.`;
    }
    return '';
  }

  function randomCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = new Uint8Array(8);
    if (window.crypto?.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
    return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
  }

  async function submitBooking(event) {
    event.preventDefault();
    if (state.loading) return;
    const form = event.currentTarget;
    const answers = readAnswers(form);
    const problem = validate(form, answers);
    const errorNode = view.querySelector('#agenda-error');
    if (problem) {
      errorNode.textContent = problem;
      return;
    }
    if (form.website.value) return; // honeypot

    const chosen = service();
    const payload = {
      slug: state.config.business.slug,
      staffId: state.slotStaff || state.staffId,
      serviceId: state.serviceId,
      startsAt: state.slot.start,
      name: form.nombre.value.trim(),
      phone: form.telefono.value.trim(),
      email: form.correo.value.trim(),
      notes: '',
      answers,
    };

    const button = form.querySelector('button[type="submit"]');
    state.loading = true;
    errorNode.textContent = '';
    button.disabled = true;
    button.textContent = 'Confirmando…';

    try {
      let code;
      let manageToken = null;
      if (state.demo) {
        code = randomCode();
        manageToken = crypto.randomUUID?.() || code;
        const blockedUntil = new Date(new Date(state.slot.start).getTime() + (chosen.duration_min + (chosen.buffer_min || 0)) * 60000).toISOString();
        const previous = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
        previous.push({
          code,
          staff_id: payload.staffId,
          service_id: state.serviceId,
          starts_at: state.slot.start,
          blocked_until: blockedUntil,
          name: payload.name,
          phone: Api.normalizePhone(payload.phone),
          answers,
        });
        localStorage.setItem(STORAGE_KEY, JSON.stringify(previous));
      } else {
        const result = await Api.book(payload);
        code = result.code;
        manageToken = result.manage_token || null;
      }

      state.result = { code, manageToken, chosen, member: staffById(payload.staffId), date: state.date, slot: state.slot, name: payload.name, answers };
      state.availability = new Map();
      state.cacheKey = '';
      renderSuccess();
    } catch (error) {
      const messages = {
        slot_taken: 'Esa hora se acaba de ocupar. Elige otra.',
        outside_staff_hours: 'Esa hora quedó fuera del horario del artista.',
        staff_unavailable: 'El artista no está disponible a esa hora.',
        invalid_phone: 'Revisa el WhatsApp.',
        invalid_name: 'Revisa tu nombre.',
        slot_in_past: 'Esa hora ya pasó. Elige otra.',
        missing_answers: 'Faltan respuestas obligatorias.',
      };
      const message = messages[error.code] || 'No se pudo confirmar la reserva. Intenta de nuevo.';
      if (['slot_taken', 'outside_staff_hours', 'staff_unavailable', 'slot_in_past'].includes(error.code)) {
        state.cacheKey = '';
        state.slot = null;
        state.slotStaff = null;
        state.flash = message;
        renderDateTime();
      } else {
        errorNode.textContent = message;
        button.disabled = false;
        button.innerHTML = 'Confirmar reserva <span aria-hidden="true">↗</span>';
      }
    } finally {
      state.loading = false;
    }
  }

  function icsData(result) {
    const stamp = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const start = stamp(result.slot.start);
    const end = stamp(result.slot.end);
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//moreno19pablo//agenda//ES',
      'BEGIN:VEVENT',
      `UID:${result.code}@moreno19pablo`,
      `DTSTAMP:${stamp(new Date().toISOString())}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${result.chosen.name} - Moreno19Pablo`,
      `DESCRIPTION:Código ${result.code}. Abono ${result.chosen.deposit_clp ? clp.format(result.chosen.deposit_clp) : 'sin abono'}.`,
      'LOCATION:Talca / Santiago / Santa Cruz, Chile',
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    return `data:text/calendar;charset=utf-8,${encodeURIComponent(lines.join('\r\n'))}`;
  }

  function googleCalendarUrl(result) {
    const stamp = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const params = new URLSearchParams({
      action: 'TEMPLATE',
      text: `${result.chosen.name} - Moreno19Pablo`,
      dates: `${stamp(result.slot.start)}/${stamp(result.slot.end)}`,
      details: `Código ${result.code}`,
      location: 'Talca / Santiago / Santa Cruz, Chile',
    });
    return `https://calendar.google.com/calendar/render?${params.toString()}`;
  }

  function renderSuccess() {
    setStep('listo');
    const result = state.result;
    progress.querySelectorAll('i').forEach((bar) => bar.classList.add('on'));
    const deposit = result.chosen.deposit_clp ? clp.format(result.chosen.deposit_clp) : 'Sin abono';
    const when = `${dateLabel(result.date)} · ${Core.formatTimeInZone(result.slot.start, tz())}`;
    const message = encodeURIComponent(`Hola, reservé ${result.chosen.name} (${result.code}) para el ${when}. Quiero coordinar el abono.`);

    view.innerHTML = `<div class="ag-success">
      <svg class="ag-check" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"></circle><path d="M15 27l7.5 7.5L38 19"></path></svg>
      <h3>Nos vemos pronto.</h3>
      <p>Te espero. Guarda tu código.</p>
      <dl class="ag-ticket">
        <div><dt>Servicio</dt><dd>${escapeHtml(result.chosen.name)}</dd></div>
        <div><dt>Cuándo</dt><dd>${escapeHtml(when)}</dd></div>
        <div><dt>Artista</dt><dd>${escapeHtml(result.member ? result.member.name : 'Por asignar')}</dd></div>
        <div><dt>Abono</dt><dd>${escapeHtml(deposit)}</dd></div>
        <div><dt>Código</dt><dd><code>${escapeHtml(result.code)}</code></dd></div>
      </dl>
      <div class="ag-actions">
        <a class="ag-btn" href="${icsData(result)}" download="sesion-moreno19pablo.ics">Agregar a mi calendario</a>
        <a class="ag-btn-ghost" href="${googleCalendarUrl(result)}" target="_blank" rel="noreferrer">Google Calendar ↗</a>
        <a class="ag-btn-ghost" href="https://wa.me/56935781645?text=${message}" target="_blank" rel="noreferrer">Coordinar por WhatsApp ↗</a>
      </div>
      <p class="ag-notice" style="margin-top:14px">${result.chosen.deposit_clp ? 'El abono se descuenta del total. Te escribo por WhatsApp para coordinarlo.' : 'Te escribo por WhatsApp para afinar el diseño.'}</p>
      <button type="button" class="ag-restart" id="agenda-restart">Hacer otra reserva</button>
    </div>`;

    view.querySelector('#agenda-restart').addEventListener('click', () => {
      state.result = null;
      state.slot = null;
      state.slotStaff = null;
      state.answers = {};
      state.contact = {};
      state.availability = new Map();
      state.cacheKey = '';
      state.date = null;
      renderService();
      document.querySelector('#reservar').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    animateView();
    focusHeading();
  }

  function clearSelection() {
    state.slot = null;
    state.slotStaff = null;
  }

  /* ---------- Artistas (landing) ---------- */

  function initials(name) {
    return name.split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase();
  }

  /* ---------- Lightbox ---------- */

  function openLightbox(src) {
    lightboxImg.src = src;
    if (typeof lightbox.showModal === 'function') lightbox.showModal();
    else lightbox.setAttribute('open', '');
  }

  lightboxClose.addEventListener('click', () => lightbox.close());
  lightbox.addEventListener('click', (event) => {
    if (event.target === lightbox) lightbox.close();
  });
  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-lightbox]');
    if (!trigger) return;
    openLightbox(trigger.dataset.lightbox);
  });

  /* ---------- Init ---------- */

  async function init() {
    if (!Core || !Api) {
      view.innerHTML = '<p class="ag-empty">Falta cargar el motor de reservas.</p>';
      return;
    }

    try {
      const config = await Api.loadBookingConfig(SLUG);
      if (!config?.business || !config.services?.length || !config.staff?.length) {
        throw new Error('Agenda sin configurar en Supabase');
      }
      state.config = config;
      state.demo = false;
    } catch (error) {
      console.warn('Agenda en modo demostración:', error);
      state.config = DEMO_CONFIG;
      state.demo = true;
      if (modeNote) modeNote.hidden = false;
    }

    state.serviceId = state.config.services[0].id;
    state.staffId = state.config.staff.length === 1 ? state.config.staff[0].id : null;
    state.staffChosen = state.config.staff.length === 1;
    state.rangeStart = todayKey();

    renderService();
  }

  init();
})();
