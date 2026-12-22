# Moreno Tattoo MVP

Landing, formulario de cotización y panel de solicitudes para Moreno Tattoo.

## Flujo

La sección `03 / Empezamos` es un wizard de una pregunta por pantalla:

1. Estilo
2. Zona
3. Tamaño
4. Color
5. Ciudad
6. Idea y link de referencia
7. Fecha preferida y franja
8. Nombre, WhatsApp y email opcional
9. Resumen y envío

La fecha es una preferencia, no una reserva confirmada. El borrador se guarda en `localStorage` y se borra al enviar.

## Imágenes

Las fotos del hero y la galería usan `<picture>` con variantes WebP de 480 y 960 px en `assets/portfolio/responsive/`. La galería usa `loading="lazy"` y el hero carga con prioridad alta.

Para regenerar variantes:

```bash
convert original.jpg -auto-orient -resize '480x>' -quality 78 assets/portfolio/responsive/nombre-480.webp
convert original.jpg -auto-orient -resize '960x>' -quality 78 assets/portfolio/responsive/nombre-960.webp
```

## Rendimiento móvil

- Las fotos usan `<picture>` con WebP de 480 y 960 px.
- La galería carga con `loading="lazy"`; el hero tiene prioridad alta.
- Supabase JS se descarga recién al enviar el formulario.
- En móvil hay barra fija con `Cotizar` y `WhatsApp`.
- `config.js` sigue cargándose siempre; solo contiene la clave pública.

## Previsualizar

```bash
python3 -m http.server 4173
```

Abrir `http://localhost:4173`.

Panel privado: `http://localhost:4173/admin.html`.

## Activar Supabase

1. Crear proyecto gratuito en Supabase.
2. Abrir SQL Editor.
3. Ejecutar `supabase-schema.sql`.
4. Copiar `config.example.js` como `config.js`.
5. Completar URL y anon key del proyecto.

Si el proyecto ya existía antes del wizard, ejecutar solo la migración del final del esquema:

```sql
alter table public.quote_requests
  add column if not exists email text,
  add column if not exists location text,
  add column if not exists reference_url text;

notify pgrst, 'reload schema';
```

`config.js` solo debe contener la clave pública `anon`. Nunca poner una `service_role` en frontend.

Sin credenciales, el formulario funciona en modo demostración y no persiste solicitudes.

## Panel

Crear el usuario del tatuador en Supabase:

```text
Authentication → Users → Add user → Create new user
```

Después desactivar `Allow new users to sign up` para que nadie más pueda registrarse.

## Agenda y disponibilidad (fase 0 y 1)

`supabase-booking.sql` agrega el modelo de agenda sobre el esquema de cotizaciones. No reemplaza `quote_requests`: lo complementa con `quote_id`.

Tablas nuevas:

- `businesses`: negocio, zona horaria, paso de la grilla (`slot_step_min`).
- `staff`: tatuadores, con `auth_user_id` para enlazar el login del panel.
- `services`: duración real de sesión, buffer y depósito.
- `staff_hours`: horario semanal por artista, con varios bloques por día.
- `staff_time_off`: vacaciones y bloqueos puntuales.
- `customers`: ficha por negocio, única por teléfono.
- `appointments`: cita con hora de inicio, fin y `blocked_until` calculados desde el servicio.
- `payments`: depósitos y pagos, listo para la fase de cobro.
- `booking_questions`: preguntas configurables por negocio, con tipo, opciones y obligatoriedad.

Garantías en la base, no en JavaScript:

- `appointments_no_overlap` impide dos citas del mismo artista que se crucen, incluyendo buffer.
- La duración y el buffer salen de `services`; el cliente no puede inventarlos.
- `book_appointment(...)` valida negocio, artista, horario semanal, bloqueos y pasado antes de insertar.
- El miembro autenticado solo ve datos de su negocio vía RLS.
- La vista `appointment_blocks` expone únicamente horas ocupadas, nunca datos del cliente.

Ejecutar en Supabase, en este orden:

```text
SQL Editor → supabase-schema.sql → Run
SQL Editor → supabase-booking.sql → Run
SQL Editor → supabase-agenda.sql → Run
```

`supabase-agenda.sql` agrega lo propio de tatuaje: perfil de artista con portafolio, categorías de servicio, preguntas de reserva (`booking_questions`), respuestas en la cita, token de gestión y hora retenida para el abono.

Para cargar datos de ejemplo, con negocio `moreno`, dos artistas, cuatro servicios, horarios y preguntas:

```text
SQL Editor → supabase-seed-moreno.sql → Run
```

El seed es idempotente. Después enlazar el usuario del panel con su artista:

```sql
update public.staff
   set auth_user_id = (select id from auth.users where email = 'tucorreo@ejemplo.com')
 where name = 'Pablo Moreno';
```

### Motor de slots

`booking-core.js` es puro y no depende de Supabase. Convierte bloques locales a UTC, respeta DST, buffer, antelación máxima y bloqueos.

```js
const slots = BookingCore.slotsForDay({
  date: '2026-12-07',
  timeZone: 'America/Santiago',
  blocks: [{ start: '10:00', end: '20:00' }],
  busy: [{ start: '2026-12-07T13:00:00Z', end: '2026-12-07T16:30:00Z' }],
  durationMin: 180,
  bufferMin: 30,
  stepMin: 15,
  leadMinutes: 120,
});
```

`booking.js` conecta el motor con Supabase: `loadBookingConfig(slug)`, `loadDaySlots(...)`, `loadRangeSlots(...)`, `loadAvailability(...)` y `book(...)`. `loadRangeSlots` resuelve 28 días con una sola consulta por artista.

Tests del motor:

```bash
node --test tests/*.test.cjs
```

Cubren invierno, verano, salto de DST, buffer, solapamientos, bloqueos, antelación y rango de días.

## Portada

`index.html` es la portada del estudio: hero, trabajos, proceso y el wizard de cotización. `tema.css` la alinea con la agenda: fondo `#fafaf8`, Inter, negro como único acento y botones tipo píldora. Se carga después de `style.css` y `wizard.css`, sin tocar la lógica del wizard (`app.js`).

Los CTA principales («Reservar») apuntan a `reservar.html`. El wizard de cotización queda accesible desde «Cotizar».

## Página de agenda

Abrir `reservar.html` (o el enlace «Reservar» del sitio):

```text
http://localhost:4173/reservar.html
```

Producto claro y monocromo: fondo `#fafaf8`, superficies blancas, Inter y negro como único acento. Hero sin foto, agenda visible en el primer viewport, galería de 4 trabajos y footer de una fila. Sin web component ni shadow DOM.

Flujo de 3 pasos dentro de una tarjeta:

1. Servicio y artista en una sola pantalla.
2. Día y hora: semana de 7 días con navegación y horas por mañana y tarde.
3. Datos: contacto, preguntas de tatuaje y resumen.

Confirmación con ticket, código, `.ics`, Google Calendar y enlace para otra reserva.

Preguntas por defecto en modo demo: zona del cuerpo, tamaño, idea, link de referencia y primera vez.

- Si Supabase tiene el esquema, el negocio `moreno` y sus servicios, usa `book_appointment` y guarda de verdad, incluidas las respuestas.
- Si falta el esquema o el negocio, entra en modo demostración y guarda la reserva en `localStorage`. Así se puede probar el flujo sin tocar la base.

Cambiar de negocio sin editar código:

```text
http://localhost:4173/reservar.html?slug=otro-estudio
```

La UI consume `loadRangeSlots` y `book`; no reimplementa reglas de disponibilidad.

Archivos: `reservar.html`, `agenda.css`, `agenda.js`.
