import { docsFetch as fetch, puede } from './docsPermissions';
/**
 * mensajesAdminService.js
 * ─────────────────────────────────────────────────────────────────────────────
 * CANAL "MENSAJE A ADMIN" de la ventana de FrigoVoice.
 *
 * Cada mensaje que se manda desde ahí se guarda como un TICKET del sistema, así
 * que no hay dos bandejas: lo que se escribe acá aparece igual en el módulo de
 * Tickets, y el backend ya avisa por correo a quien tenga acceso.
 *
 * Estados de un ticket: abierto → en_progreso → cerrado.
 */

import { API_ENDPOINTS } from '../apiConfig';
import authService from '../services/authService';

/** Usuario logueado, en el formato que pide el backend de tickets. */
function remitente() {
  const u = authService.getCurrentUser();
  return {
    nombre: u?.nombre || u?.username || 'Desconocido',
    // El backend exige email: si no hay, sirve el usuario como identificador.
    email: u?.email || u?.username || 'sin-correo',
  };
}

/** ¿Este usuario es el administrador que recibe y contesta los mensajes? */
export function esAdminDeMensajes() {
  return puede('mensajes.responder');
}

/** Lee el mensaje de error real que devolvió el backend. */
async function motivoDelError(res) {
  const data = await res.json().catch(() => null);
  if (data?.errors) return Object.values(data.errors).filter(Array.isArray).flat().join(' ');
  return data?.title || data?.message || `Error ${res.status}`;
}

/**
 * Envía un mensaje al administrador. Se guarda como ticket abierto.
 * @param {{asunto: string, mensaje: string}} p
 * @returns {Promise<Object>} el ticket creado
 */
export async function enviarMensajeAdmin({ asunto, mensaje }) {
  const titulo = String(asunto || '').trim();
  const descripcion = String(mensaje || '').trim();
  if (!titulo || !descripcion) throw new Error('Escribí un asunto y un mensaje.');

  const de = remitente();
  const res = await fetch(API_ENDPOINTS.tickets, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      titulo,
      descripcion,
      creadoPorNombre: de.nombre,
      creadoPorEmail: de.email,
    }),
  });
  if (!res.ok) throw new Error(await motivoDelError(res));
  return res.json();
}

/**
 * Mensajes del canal. El admin los ve todos; el resto solo los suyos, para
 * poder leer la respuesta que les dieron.
 * @returns {Promise<Array>} del más nuevo al más viejo
 */
/**
 * Mensajes que le corresponden a quien está mirando.
 *
 * @param {boolean} [verTodos] solo para administradores: traer también los
 *   mensajes dirigidos a otra persona.
 *
 * 📬 Un operario puede tener configurado que sus mensajes le lleguen a UNA
 * persona (Reglas de reparto). En ese caso los demás administradores no los
 * ven, salvo que pidan ver todos.
 */
export async function listarMensajes(verTodos = false) {
  const yo = remitente();
  const url = esAdminDeMensajes() && !verTodos && yo.email
    ? `${API_ENDPOINTS.tickets}?para=${encodeURIComponent(yo.email)}`
    : API_ENDPOINTS.tickets;

  const res = await fetch(url);
  if (!res.ok) throw new Error(await motivoDelError(res));
  const data = await res.json();
  const lista = Array.isArray(data) ? data : (data?.['$values'] ?? []);

  if (esAdminDeMensajes()) return lista;

  const de = remitente();
  const mio = (t) =>
    String(t.creadoPorEmail || '').toLowerCase() === de.email.toLowerCase()
    || String(t.creadoPorNombre || '').toLowerCase() === de.nombre.toLowerCase();
  return lista.filter(mio);
}

/**
 * Responde un mensaje (solo admin). Al responder pasa a "en_progreso" salvo que
 * se pida cerrarlo.
 * @param {Object} ticket
 * @param {string} respuesta
 * @param {boolean} cerrar
 */
export async function responderMensaje(ticket, respuesta, cerrar = false) {
  const texto = String(respuesta || '').trim();
  if (!texto) throw new Error('Escribí una respuesta.');
  const de = remitente();

  const res = await fetch(`${API_ENDPOINTS.tickets}/${ticket.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...ticket,
      respuestaAdmin: texto,
      respondidoPor: de.nombre,
      estado: cerrar ? 'cerrado' : 'en_progreso',
    }),
  });
  if (!res.ok) throw new Error(await motivoDelError(res));
  return res.json();
}

/** Cambia solo el estado de un mensaje (solo admin). */
export async function cambiarEstado(ticket, estado) {
  const res = await fetch(`${API_ENDPOINTS.tickets}/${ticket.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...ticket, estado }),
  });
  if (!res.ok) throw new Error(await motivoDelError(res));
  return res.json();
}

/**
 * Cuántos mensajes esperan al admin: los que siguen abiertos y sin responder.
 * Es el número que se muestra en la pestaña.
 */
export function contarPendientes(mensajes) {
  return (mensajes || []).filter(
    t => String(t.estado || '').toLowerCase() === 'abierto' && !String(t.respuestaAdmin || '').trim()
  ).length;
}

/**
 * Datos del usuario actual, para saber cuáles mensajes son suyos.
 * @returns {{nombre: string, email: string}|null}
 */
export function remitenteActual() {
  const u = authService.getCurrentUser();
  if (!u) return null;
  return {
    nombre: u.nombreCompleto || u.nombre || u.username || '',
    email: u.email || u.username || '',
  };
}

/**
 * Respuestas del admin que este usuario todavía no vio.
 *
 * Un ticket cuenta si tiene respuesta y su id no está en la lista de leídos.
 * Sin el set de leídos, el contador quedaría encendido para siempre: la
 * respuesta sigue estando ahí después de leerla.
 *
 * @param {Array} mensajes
 * @param {Set} leidos ids ya vistos
 */
export function contarRespuestasNuevas(mensajes, leidos) {
  const vistos = leidos instanceof Set ? leidos : new Set(leidos || []);
  return (mensajes || []).filter(t => {
    if (!String(t.respuestaAdmin || '').trim()) return false;
    const id = t.ticketId ?? t.id;
    return id != null && !vistos.has(id);
  }).length;
}

/** Respuestas nuevas para el usuario que escribió (para su propio contador). */
export function contarRespondidos(mensajes) {
  return (mensajes || []).filter(t => String(t.respuestaAdmin || '').trim()).length;
}

export const ESTADOS_MENSAJE = [
  { value: 'abierto', label: '🟡 Abierto' },
  { value: 'en_progreso', label: '🔵 En progreso' },
  { value: 'cerrado', label: '🟢 Cerrado' },
];

export default {
  enviarMensajeAdmin, listarMensajes, responderMensaje, cambiarEstado,
  contarPendientes, contarRespondidos, esAdminDeMensajes, ESTADOS_MENSAJE,
};

// ── 📬 Reglas de reparto: los mensajes de X le llegan a Y ──────────────

/** Reglas guardadas. */
export async function listarRutas() {
  const res = await fetch(`${API_ENDPOINTS.tickets}/rutas`);
  if (!res.ok) throw new Error(await motivoDelError(res));
  const data = await res.json();
  return Array.isArray(data) ? data : (data?.['$values'] ?? []);
}

/**
 * Guarda (o quita) la regla de un operario.
 * Con destinatarioEmail vacío, sus mensajes vuelven a ir a todos.
 */
export async function guardarRuta({ usuarioEmail, usuarioNombre, destinatarioEmail, destinatarioNombre }) {
  const yo = remitente();
  const res = await fetch(`${API_ENDPOINTS.tickets}/rutas`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      usuarioEmail: String(usuarioEmail || '').trim(),
      usuarioNombre: usuarioNombre || '',
      destinatarioEmail: String(destinatarioEmail || '').trim(),
      destinatarioNombre: destinatarioNombre || '',
      actualizadoPor: yo.nombre || yo.email,
    }),
  });
  if (!res.ok) throw new Error(await motivoDelError(res));
  return res.json();
}

/** ¿Este mensaje está dirigido a alguien en particular? */
export const destinatarioDe = (t) =>
  String(t?.asignadoANombre || t?.asignadoAEmail || '').trim();

/** Valor que identifica la regla general (ver TicketsController). */
export const DESTINATARIO_POR_DEFECTO = '*';

/**
 * ¿Este mensaje es MÍO? Para el aviso rojo.
 *
 * Mío = dirigido a mí. Los que no tienen destinatario cuentan solo si NO hay
 * una regla general: con un destinatario por defecto configurado, el aviso le
 * aparece a una sola persona y no a todos los administradores.
 */
export function esParaMi(ticket, { hayReglaGeneral = false } = {}) {
  const yo = remitente();
  const asignado = String(ticket?.asignadoAEmail || '').trim().toLowerCase();
  if (asignado) return asignado === String(yo.email || '').toLowerCase();
  return !hayReglaGeneral;
}

/** ¿Hay una regla general configurada? */
export async function hayDestinatarioPorDefecto() {
  try {
    const rutas = await listarRutas();
    return rutas.some(r => r.usuarioEmail === DESTINATARIO_POR_DEFECTO && r.activa !== false);
  } catch {
    return false;
  }
}