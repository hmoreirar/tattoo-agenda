const PRICES = {
  pequeno: { label: 'Pequeño', detail: 'Hasta 8 cm', min: 35000, max: 60000 },
  mediano: { label: 'Mediano', detail: '8–15 cm', min: 80000, max: 150000 },
  grande: { label: 'Grande', detail: 'Más de 15 cm', min: 180000, max: 350000 },
};

const STEPS = ['style', 'zone', 'size', 'color', 'location', 'idea', 'date', 'contact', 'summary'];
const DRAFT_KEY = 'moreno-quote-draft-v2';
const CHOICE_FIELDS = {
  style: 'style',
  zone: 'zone',
  size: 'size',
  color: 'color',
  location: 'location',
  time: 'preferredTime',
};
const EMPTY_STATE = {
  style: '',
  zone: '',
  zoneOther: '',
  size: '',
  color: '',
  location: '',
  locationOther: '',
  details: '',
  referenceUrl: '',
  preferredDate: '',
  preferredTime: '',
  dateUnknown: false,
  name: '',
  phone: '',
  email: '',
};

const form = document.querySelector('#quote-form');
const stepLabel = document.querySelector('#wizard-step-label');
const progressBar = document.querySelector('#wizard-progress');
const progressFill = document.querySelector('#wizard-bar-fill');
const backButton = document.querySelector('#wizard-back');
const nextButton = document.querySelector('#wizard-next');
const submitButton = document.querySelector('#wizard-submit');
const errorElement = document.querySelector('#wizard-error');
const resetButton = document.querySelector('#wizard-reset');
const summaryElement = document.querySelector('#summary');
const estimateBox = document.querySelector('#estimate-box');
const calendarGrid = document.querySelector('#calendar-grid');
const calendarMonth = document.querySelector('#calendar-month');
const calendarPrev = document.querySelector('#calendar-prev');
const calendarNext = document.querySelector('#calendar-next');
const zoneOtherField = document.querySelector('#zone-other-field');
const locationOtherField = document.querySelector('#location-other-field');
const successView = document.querySelector('#wizard-success');
const successName = document.querySelector('#success-name');
const successCopy = document.querySelector('#success-copy');
const successEstimate = document.querySelector('#success-estimate');
const successWhatsapp = document.querySelector('#success-whatsapp');
const restartButton = document.querySelector('#wizard-restart');

const SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
let supabaseClient = null;
let supabaseLoader = null;

function createSupabaseClient() {
  return window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function ensureSupabase() {
  if (!window.SUPABASE_URL || !window.SUPABASE_ANON_KEY) return Promise.resolve(null);
  if (supabaseClient) return Promise.resolve(supabaseClient);
  if (window.supabase) {
    supabaseClient = createSupabaseClient();
    return Promise.resolve(supabaseClient);
  }
  if (!supabaseLoader) {
    supabaseLoader = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SUPABASE_CDN;
      script.async = true;
      script.onload = () => {
        try {
          supabaseClient = createSupabaseClient();
          resolve(supabaseClient);
        } catch (error) {
          supabaseLoader = null;
          reject(error);
        }
      };
      script.onerror = () => {
        supabaseLoader = null;
        reject(new Error('No se pudo cargar Supabase'));
      };
      document.head.append(script);
    });
  }
  return supabaseLoader;
}

const clpFormatter = new Intl.NumberFormat('es-CL', {
  style: 'currency',
  currency: 'CLP',
  maximumFractionDigits: 0,
});

let state = { ...EMPTY_STATE };
let stepIndex = 0;
let calendarCursor = startOfMonth(new Date());
let submitting = false;
let editingFromSummary = false;

function startOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function startOfDay(date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function toISODate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseISODate(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function formatDateLong(value) {
  const label = parseISODate(value).toLocaleDateString('es-CL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function formatCLP(value) {
  return clpFormatter.format(value);
}

function priceFor(size) {
  return PRICES[size] || null;
}

function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 9 && digits.startsWith('9')) return `56${digits}`;
  return digits;
}

function normalizeUrl(value) {
  const clean = String(value || '').trim();
  if (!clean) return '';
  const candidate = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
  try {
    const url = new URL(candidate);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.')) return '';
    return url.href;
  } catch {
    return '';
  }
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function displayZone() {
  if (state.zone !== 'Otra') return state.zone;
  return state.zoneOther.trim() || 'Otra zona';
}

function displayLocation() {
  if (state.location !== 'Otra') return state.location;
  return state.locationOther.trim() || 'Otra ciudad';
}

function saveDraft() {
  if (submitting) return;
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ state, stepIndex }));
  } catch {
    // Sin almacenamiento disponible: el wizard sigue funcionando en memoria.
  }
}

function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // Nada que limpiar.
  }
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || !data.state) return false;
    state = { ...EMPTY_STATE, ...data.state };
    stepIndex = Number.isInteger(data.stepIndex) ? Math.min(Math.max(data.stepIndex, 0), STEPS.length - 1) : 0;
    if (state.preferredDate && state.preferredDate < toISODate(startOfDay(new Date()))) {
      state.preferredDate = '';
    }
    return true;
  } catch {
    return false;
  }
}

function syncInputs() {
  const bindings = [
    ['details', 'details'],
    ['reference-url', 'referenceUrl'],
    ['name', 'name'],
    ['contact', 'phone'],
    ['email', 'email'],
    ['zone-other', 'zoneOther'],
    ['location-other', 'locationOther'],
  ];
  bindings.forEach(([id, key]) => {
    const input = document.getElementById(id);
    if (input && document.activeElement !== input && input.value !== state[key]) {
      input.value = state[key];
    }
  });
}

function syncOtherFields() {
  zoneOtherField?.classList.toggle('is-hidden', state.zone !== 'Otra');
  locationOtherField?.classList.toggle('is-hidden', state.location !== 'Otra');
}

function syncChoices() {
  document.querySelectorAll('[data-field]').forEach((button) => {
    const key = CHOICE_FIELDS[button.dataset.field];
    if (!key) return;
    const selected = String(state[key] || '') === button.dataset.value;
    button.classList.toggle('is-selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  syncOtherFields();
}

function showError(message) {
  errorElement.textContent = message;
}

function clearError() {
  errorElement.textContent = '';
}

function validateStep(index) {
  switch (STEPS[index]) {
    case 'style':
      return state.style ? '' : 'Elige un estilo para continuar.';
    case 'zone':
      if (!state.zone) return 'Elige una zona.';
      if (state.zone === 'Otra' && !state.zoneOther.trim()) return 'Escribe cuál es la zona.';
      return '';
    case 'size':
      return state.size ? '' : 'Elige un tamaño aproximado.';
    case 'color':
      return state.color ? '' : 'Elige color o solo negro.';
    case 'location':
      if (!state.location) return 'Elige una ciudad.';
      if (state.location === 'Otra' && !state.locationOther.trim()) return 'Escribe cuál es la ciudad.';
      return '';
    case 'idea':
      if (state.details.trim().length < 10) return 'Cuéntame un poco más: al menos 10 caracteres.';
      if (state.referenceUrl.trim() && !normalizeUrl(state.referenceUrl)) return 'El link de referencia no parece válido.';
      return '';
    case 'date':
      if (state.dateUnknown) return '';
      if (!state.preferredDate) return 'Elige una fecha o marca «Todavía no lo sé».';
      if (!state.preferredTime) return 'Elige una franja horaria.';
      return '';
    case 'contact': {
      if (state.name.trim().length < 2) return 'Escribe tu nombre.';
      const digits = normalizePhone(state.phone);
      if (digits.length < 9 || digits.length > 15) return 'Revisa el número de WhatsApp (incluye el código de país).';
      if (state.email.trim() && !isValidEmail(state.email)) return 'Revisa el email o déjalo vacío.';
      return '';
    }
    default:
      return '';
  }
}

function renderStep(focus = false) {
  const total = STEPS.length;
  document.querySelectorAll('.wizard-step').forEach((step) => {
    step.classList.toggle('is-active', step.dataset.step === STEPS[stepIndex]);
  });

  stepLabel.textContent = stepIndex === total - 1 ? 'Resumen final' : `Paso ${stepIndex + 1} de ${total}`;
  progressFill.style.width = `${((stepIndex + 1) / total) * 100}%`;
  progressBar.setAttribute('aria-valuenow', String(stepIndex + 1));
  backButton.classList.toggle('is-hidden', stepIndex === 0);
  nextButton.classList.toggle('is-hidden', stepIndex === total - 1);
  submitButton.classList.toggle('is-hidden', stepIndex !== total - 1);

  clearError();
  syncInputs();
  syncChoices();

  if (STEPS[stepIndex] === 'date') {
    if (state.preferredDate) calendarCursor = startOfMonth(parseISODate(state.preferredDate));
    renderCalendar();
  }
  if (STEPS[stepIndex] === 'summary') renderSummary();

  if (focus) {
    const question = document.querySelector('.wizard-step.is-active .wizard-question');
    question?.focus({ preventScroll: true });
  }
}

function nextStep() {
  if (submitting) return;
  const error = validateStep(stepIndex);
  if (error) {
    showError(error);
    return;
  }
  clearError();
  if (editingFromSummary) {
    editingFromSummary = false;
    stepIndex = STEPS.length - 1;
    saveDraft();
    renderStep(true);
    return;
  }
  if (stepIndex < STEPS.length - 1) {
    stepIndex += 1;
    saveDraft();
    renderStep(true);
  }
}

function previousStep() {
  if (submitting || stepIndex === 0) return;
  if (editingFromSummary) {
    editingFromSummary = false;
    stepIndex = STEPS.length - 1;
    saveDraft();
    renderStep(true);
    return;
  }
  stepIndex -= 1;
  saveDraft();
  renderStep(true);
}

function scheduleAdvance(stepKey) {
  window.setTimeout(() => {
    if (STEPS[stepIndex] === stepKey) nextStep();
  }, 180);
}

function renderCalendar() {
  const year = calendarCursor.getFullYear();
  const month = calendarCursor.getMonth();
  const today = startOfDay(new Date());
  const maxDate = new Date(today.getFullYear(), today.getMonth() + 6, today.getDate());
  const firstDay = new Date(year, month, 1);
  const offset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const monthLabel = calendarCursor.toLocaleDateString('es-CL', { month: 'long', year: 'numeric' });
  calendarMonth.textContent = monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1);

  calendarGrid.replaceChildren();
  for (let index = 0; index < offset; index += 1) {
    const empty = document.createElement('span');
    empty.className = 'calendar-empty';
    calendarGrid.append(empty);
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = new Date(year, month, day);
    const iso = toISODate(date);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'calendar-day';
    button.textContent = String(day);
    button.dataset.date = iso;
    button.setAttribute(
      'aria-label',
      date.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    );
    button.disabled = date < today || date > maxDate;
    button.setAttribute('aria-pressed', String(iso === state.preferredDate));
    if (iso === toISODate(today)) button.setAttribute('aria-current', 'date');
    button.classList.toggle('is-selected', iso === state.preferredDate);
    button.classList.toggle('is-today', iso === toISODate(today));
    button.addEventListener('click', () => selectDate(iso));
    calendarGrid.append(button);
  }

  const monthStart = new Date(year, month, 1);
  const minMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const maxMonth = new Date(maxDate.getFullYear(), maxDate.getMonth(), 1);
  calendarPrev.disabled = monthStart <= minMonth;
  calendarNext.disabled = monthStart >= maxMonth;
}

function selectDate(iso) {
  state.preferredDate = iso;
  state.dateUnknown = false;
  clearError();
  syncChoices();
  renderCalendar();
  saveDraft();
  if (state.preferredTime) scheduleAdvance('date');
}

function renderSummary() {
  const price = priceFor(state.size);
  const reference = normalizeUrl(state.referenceUrl);
  const rows = [
    { label: 'Estilo', value: state.style, step: 0 },
    { label: 'Zona', value: displayZone(), step: 1 },
    { label: 'Tamaño', value: price ? `${price.label} · ${price.detail}` : '', step: 2 },
    { label: 'Color', value: state.color, step: 3 },
    { label: 'Ciudad', value: displayLocation(), step: 4 },
    { label: 'Idea', value: state.details.trim(), step: 5 },
    {
      label: 'Referencia',
      value: reference ? 'Ver referencia ↗' : 'Sin referencia',
      href: reference || '',
      step: 5,
    },
    { label: 'Fecha', value: dateSummary(), step: 6 },
    { label: 'Contacto', value: contactSummary(), step: 7 },
  ];

  summaryElement.replaceChildren();
  rows.forEach((row) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'summary-row';

    const label = document.createElement('span');
    label.className = 'summary-label';
    label.textContent = row.label;

    const value = document.createElement('strong');
    value.className = 'summary-value';
    if (row.href) {
      const link = document.createElement('a');
      link.href = row.href;
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.textContent = row.value;
      value.append(link);
    } else {
      value.textContent = row.value || '—';
    }

    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'summary-edit';
    edit.dataset.editStep = String(row.step);
    edit.textContent = 'Editar';
    edit.addEventListener('click', () => {
      stepIndex = Number(edit.dataset.editStep);
      editingFromSummary = true;
      saveDraft();
      renderStep(true);
    });

    wrapper.append(label, value, edit);
    summaryElement.append(wrapper);
  });

  if (price) {
    estimateBox.innerHTML = `<span>Estimación orientativa</span><strong>${formatCLP(price.min)} – ${formatCLP(price.max)}</strong><small>Precio final sujeto a revisión del diseño, la zona y el detalle.</small>`;
  } else {
    estimateBox.innerHTML = '<span>Estimación</span><strong>Por confirmar</strong><small>Revisaré tu idea y te enviaré el precio final.</small>';
  }
}

function dateSummary() {
  if (state.dateUnknown || (!state.preferredDate && !state.preferredTime)) return 'Todavía no lo sé';
  const datePart = state.preferredDate ? formatDateLong(state.preferredDate) : '';
  return [datePart, state.preferredTime].filter(Boolean).join(' · ');
}

function contactSummary() {
  const name = state.name.trim() || 'Sin nombre';
  const phone = state.phone.trim();
  const email = state.email.trim();
  return [name, phone, email].filter(Boolean).join(' · ');
}

function setSubmitting(value) {
  submitting = value;
  submitButton.disabled = value;
  nextButton.disabled = value;
  backButton.disabled = value;
  submitButton.innerHTML = value ? 'Enviando…' : 'Enviar solicitud <span>↗</span>';
}

function showSuccess(price, demo = false) {
  form.classList.add('is-hidden');
  successView.classList.remove('is-hidden');
  resetButton.classList.add('is-hidden');
  stepLabel.textContent = 'Solicitud enviada';
  progressFill.style.width = '100%';
  successName.textContent = state.name.trim() || 'gracias';

  if (demo) {
    successCopy.textContent = 'Modo demostración: Supabase no está configurado, así que la solicitud no se guardó. Escríbeme por WhatsApp para no perder la idea.';
  } else {
    successCopy.textContent = 'Tu idea quedó registrada. Voy a revisarla y te escribiré para confirmar diseño, precio y fecha.';
  }

  if (price) {
    successEstimate.innerHTML = `<span>Estimación orientativa</span><strong>${formatCLP(price.min)} – ${formatCLP(price.max)}</strong><small>Precio final sujeto a revisión del diseño, la zona y el detalle.</small>`;
  } else {
    successEstimate.innerHTML = '';
  }

  const message = encodeURIComponent(
    `Hola, acabo de enviar mi solicitud${state.name.trim() ? ` (${state.name.trim()})` : ''}. Quiero confirmar disponibilidad para un tatuaje.`,
  );
  successWhatsapp.href = `https://wa.me/56935781645?text=${message}`;
  clearDraft();
  document.querySelector('#cotizar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function restartWizard() {
  state = { ...EMPTY_STATE };
  stepIndex = 0;
  calendarCursor = startOfMonth(new Date());
  submitting = false;
  editingFromSummary = false;
  form.reset();
  clearDraft();
  form.classList.remove('is-hidden');
  successView.classList.add('is-hidden');
  resetButton.classList.add('is-hidden');
  setSubmitting(false);
  syncInputs();
  syncChoices();
  renderStep();
}

async function submitQuote() {
  if (submitting) return;
  for (let index = 0; index < STEPS.length - 1; index += 1) {
    const error = validateStep(index);
    if (error) {
      stepIndex = index;
      renderStep(true);
      showError(error);
      return;
    }
  }

  const price = priceFor(state.size);
  const payload = {
    style: state.style,
    size: state.size,
    zone: displayZone(),
    color: state.color,
    details: state.details.trim(),
    name: state.name.trim(),
    contact: normalizePhone(state.phone),
    email: state.email.trim() || null,
    location: displayLocation(),
    reference_url: normalizeUrl(state.referenceUrl) || null,
    preferred_date: state.dateUnknown ? null : state.preferredDate || null,
    preferred_time: state.dateUnknown ? null : state.preferredTime || null,
    estimated_min: price ? price.min : null,
    estimated_max: price ? price.max : null,
  };

  clearError();
  setSubmitting(true);

  let client = null;
  try {
    client = await ensureSupabase();
  } catch (error) {
    console.error('No se pudo cargar Supabase:', error);
    showError('No se pudo cargar el sistema de envío. Revisa tu conexión o escríbeme por WhatsApp.');
    setSubmitting(false);
    return;
  }

  try {
    if (client) {
      const { error } = await client.from('quote_requests').insert(payload);
      if (error) {
        console.error('Error al guardar la solicitud:', error);
        const missingColumn = error.code === 'PGRST204' || /column .* does not exist/i.test(error.message || '');
        if (missingColumn) {
          showError('Falta aplicar la migración de Supabase (columnas nuevas). Avísame para revisarla.');
        } else {
          showError('No se pudo enviar la solicitud. Intenta de nuevo o escríbeme por WhatsApp.');
        }
        setSubmitting(false);
        return;
      }
    }
    setSubmitting(false);
    showSuccess(price, !client);
  } catch (error) {
    console.error('Error inesperado al enviar la solicitud:', error);
    showError('No se pudo enviar la solicitud. Intenta de nuevo o escríbeme por WhatsApp.');
    setSubmitting(false);
  }
}

document.querySelectorAll('[data-field]').forEach((button) => {
  button.addEventListener('click', () => {
    const field = button.dataset.field;
    const key = CHOICE_FIELDS[field];
    if (!key) return;
    const value = button.dataset.value;

    if (button.dataset.other) {
      state[key] = value;
      syncChoices();
      saveDraft();
      document.getElementById(button.dataset.other)?.focus();
      return;
    }

    state[key] = value;
    if (field === 'zone') state.zoneOther = '';
    if (field === 'location') state.locationOther = '';
    if (field === 'time') state.dateUnknown = false;
    syncChoices();
    syncInputs();
    saveDraft();

    if (field === 'time') {
      if (!state.preferredDate) {
        showError('Elige una fecha o marca «Todavía no lo sé».');
        return;
      }
      scheduleAdvance('date');
      return;
    }

    scheduleAdvance(field);
  });
});

[
  ['details', 'details'],
  ['reference-url', 'referenceUrl'],
  ['name', 'name'],
  ['contact', 'phone'],
  ['email', 'email'],
  ['zone-other', 'zoneOther'],
  ['location-other', 'locationOther'],
].forEach(([id, key]) => {
  const input = document.getElementById(id);
  input?.addEventListener('input', () => {
    state[key] = input.value;
    saveDraft();
  });
});

document.querySelector('#date-unknown')?.addEventListener('click', () => {
  state.dateUnknown = true;
  state.preferredDate = '';
  state.preferredTime = '';
  syncChoices();
  renderCalendar();
  saveDraft();
  nextStep();
});

calendarPrev.addEventListener('click', () => {
  calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() - 1, 1);
  renderCalendar();
});

calendarNext.addEventListener('click', () => {
  calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() + 1, 1);
  renderCalendar();
});

nextButton.addEventListener('click', nextStep);
backButton.addEventListener('click', previousStep);
resetButton.addEventListener('click', restartWizard);
restartButton.addEventListener('click', restartWizard);

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (stepIndex !== STEPS.length - 1) {
    nextStep();
    return;
  }
  submitQuote();
});

document.querySelector('#details')?.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault();
    nextStep();
  }
});

const restored = loadDraft();
syncInputs();
syncChoices();
renderStep();
if (restored) resetButton.classList.remove('is-hidden');
