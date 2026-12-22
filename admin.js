const hasConfig = window.SUPABASE_URL && window.SUPABASE_ANON_KEY && window.supabase;
const client = hasConfig ? window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY) : null;
const loginView = document.querySelector('#login-view');
const dashboardView = document.querySelector('#dashboard-view');
const loginMessage = document.querySelector('#login-message');
const dashboardMessage = document.querySelector('#dashboard-message');
const requestsElement = document.querySelector('#requests');
const statusFilter = document.querySelector('#status-filter');
let allRequests = [];

const statusLabels = { pending: 'Pendiente', reviewing: 'Revisando', approved: 'Aprobada', rejected: 'Rechazada', completed: 'Completada' };
const styleLabels = {
  blackwork: 'Blackwork',
  'fine-line': 'Fine line',
  lettering: 'Lettering',
  otro: 'Otro / No lo sé',
};
const sizeLabels = {
  pequeno: 'Pequeño · hasta 8 cm',
  mediano: 'Mediano · 8–15 cm',
  grande: 'Grande · más de 15 cm',
};
const clpFormatter = new Intl.NumberFormat('es-CL', {
  style: 'currency',
  currency: 'CLP',
  maximumFractionDigits: 0,
});

function escapeHtml(value = '') {
  return String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' }[char]));
}

function labelFor(labels, value) {
  if (!value) return '—';
  return labels[value] || value;
}

function safeUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function formatPhoneDisplay(digits, fallback = '') {
  if (digits.length === 11 && digits.startsWith('56')) {
    return `+56 ${digits[2]} ${digits.slice(3, 7)} ${digits.slice(7)}`;
  }
  return fallback || digits;
}

function formatEstimate(min, max) {
  if (min == null || max == null) return 'Sin estimación';
  if (Number(max) < 1000) return `${min}–${max} €`;
  return `${clpFormatter.format(Number(min))} – ${clpFormatter.format(Number(max))}`;
}

function showDashboard(user) {
  loginView.classList.add('is-hidden');
  dashboardView.classList.remove('is-hidden');
  document.querySelector('#admin-email').textContent = user.email;
  loadRequests();
}

async function loadRequests() {
  if (!client) {
    dashboardMessage.textContent = 'Configura Supabase en config.js antes de usar el panel.';
    return;
  }
  const { data, error } = await client.from('quote_requests').select('*').order('created_at', { ascending: false });
  if (error) {
    dashboardMessage.textContent = `No se pudieron cargar solicitudes: ${error.message}`;
    return;
  }
  dashboardMessage.textContent = '';
  allRequests = data;
  document.querySelector('#total-count').textContent = data.length;
  document.querySelector('#pending-count').textContent = data.filter((item) => item.status === 'pending').length;
  document.querySelector('#approved-count').textContent = data.filter((item) => item.status === 'approved').length;
  renderRequests();
}

function renderRequests() {
  const filtered = statusFilter.value === 'all' ? allRequests : allRequests.filter((item) => item.status === statusFilter.value);
  requestsElement.innerHTML = filtered.length ? filtered.map(renderRequest).join('') : '<p class="empty-state">No hay solicitudes con este estado.</p>';
  requestsElement.querySelectorAll('[data-status]').forEach((select) => select.addEventListener('change', updateStatus));
}

function renderRequest(item) {
  const created = new Date(item.created_at).toLocaleDateString('es-CL');
  const preferredDate = item.preferred_date ? new Date(`${item.preferred_date}T12:00:00`).toLocaleDateString('es-CL') : 'Sin fecha';
  const preferredTime = item.preferred_time || 'Sin franja';
  const location = item.location || 'Sin ciudad';
  const contact = String(item.contact || '');
  let phone = contact.replace(/\D/g, '');
  if (phone.length === 9 && phone.startsWith('9')) phone = `56${phone}`;
  const whatsapp = phone.length >= 9
    ? `<a class="whatsapp-link" href="https://wa.me/${phone}?text=${encodeURIComponent(`Hola ${item.name || ''}, soy Moreno19Pablo. Revisé tu solicitud de tatuaje.`)}" target="_blank" rel="noreferrer">Abrir WhatsApp ↗</a>`
    : '';
  const contactLink = contact
    ? contact.includes('@')
      ? `<a href="mailto:${escapeHtml(contact)}">${escapeHtml(contact)}</a>`
      : `<a href="tel:${escapeHtml(phone)}">${escapeHtml(formatPhoneDisplay(phone, contact))}</a>`
    : '<span>Sin contacto</span>';
  const email = item.email ? `<a href="mailto:${escapeHtml(item.email)}">${escapeHtml(item.email)}</a>` : '';
  const referenceUrl = safeUrl(item.reference_url);
  const reference = referenceUrl
    ? `<a href="${escapeHtml(referenceUrl)}" target="_blank" rel="noreferrer">Ver referencia ↗</a>`
    : '';
  const links = [whatsapp, email, reference].filter(Boolean).join('');
  const options = Object.entries(statusLabels).map(([value, label]) => `<option value="${value}" ${value === item.status ? 'selected' : ''}>${label}</option>`).join('');
  return `<article class="request-card">
    <div class="request-main"><div><span class="request-date">${created}</span><h2>${escapeHtml(item.name)}</h2>${contactLink}${links ? `<div class="request-links">${links}</div>` : ''}</div><select class="status-select" data-status="${item.id}">${options}</select></div>
    <div class="request-details"><span><b>Proyecto</b>${escapeHtml(labelFor(styleLabels, item.style))} · ${escapeHtml(labelFor(sizeLabels, item.size))}</span><span><b>Ciudad</b>${escapeHtml(location)}</span><span><b>Zona</b>${escapeHtml(item.zone)} · ${escapeHtml(item.color)}</span><span><b>Fecha preferida</b>${preferredDate} · ${escapeHtml(preferredTime)}</span><span><b>Estimación</b>${formatEstimate(item.estimated_min, item.estimated_max)}</span></div>
    <p class="request-description">${escapeHtml(item.details)}</p>
  </article>`;
}

async function updateStatus(event) {
  const id = event.target.dataset.status;
  const { error } = await client.from('quote_requests').update({ status: event.target.value }).eq('id', id);
  if (error) dashboardMessage.textContent = `No se pudo actualizar: ${error.message}`;
  else loadRequests();
}

document.querySelector('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!client) { loginMessage.textContent = 'Configura Supabase en config.js antes de entrar.'; return; }
  const { data, error } = await client.auth.signInWithPassword({ email: document.querySelector('#email').value, password: document.querySelector('#password').value });
  if (error) { loginMessage.textContent = 'Email o contraseña incorrectos.'; return; }
  showDashboard(data.user);
});

document.querySelector('#logout').addEventListener('click', async () => { await client.auth.signOut(); dashboardView.classList.add('is-hidden'); loginView.classList.remove('is-hidden'); });
document.querySelector('#refresh').addEventListener('click', loadRequests);
statusFilter.addEventListener('change', renderRequests);

function refreshIfVisible() {
  if (document.hidden || dashboardView.classList.contains('is-hidden')) return;
  loadRequests();
}

document.addEventListener('visibilitychange', refreshIfVisible);
window.addEventListener('focus', refreshIfVisible);

if (client) client.auth.getSession().then(({ data }) => { if (data.session) showDashboard(data.session.user); });
