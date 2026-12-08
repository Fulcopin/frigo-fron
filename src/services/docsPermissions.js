import { useSyncExternalStore } from 'react';
import { API_BASE_URL } from '../apiConfig';
import authService from './authService';

const perfil = { admin: 1, supervisor: 2, costos: 4, trabajador: 8 };
const inicial = {
  "inicio.ver": 15,
  "novedades.ver": 15,
  "mensajes.crear": 15,
  "mensajes.propios": 15,
  "voz.usar": 15,
  "novedades.publicar": 1,
  "novedades.lecturas": 1,
  "mensajes.responder": 1,
  "formularios.llenar": 15,
  "formularios.crear": 15,
  "formularios.ver": 15,
  "formularios.editar": 15,
  "formularios.exportar": 15,
  "formularios.enviar": 15,
  "borradores.ver": 15,
  "borradores.guardar": 15,
  "borradores.eliminar": 15,
  "formularios.editar_lista": 3,
  "formularios.editar_rapido": 3,
  "formularios.duplicar": 3,
  "formularios.diarios": 3,
  "formularios.cambios": 5,
  "borradores.pendientes": 7,
  "formularios.eliminar": 1,
  "borradores.limpiar": 1,
  "plantillas.ver": 3,
  "plantillas.crear": 3,
  "plantillas.editar": 3,
  "plantillas.bpm": 3,
  "plantillas.diagnostico": 3,
  "plantillas.eliminar": 1,
  "firmas.ver": 15,
  "firmas.firmar": 15,
  "firmas.personal": 15,
  "firmas.personal_guardar": 15,
  "firmas.auditoria": 3,
  "firmas.auditoria_editar": 3,
  "firmas.gestionar": 1,
  "firmas.corregir": 1,
  "cumplimiento.ver": 3,
  "cumplimiento.exportar": 3,
  "actividades.ver": 3,
  "actividades.editar": 3,
  "erp.ver": 3,
  "erp.exportar": 3,
  "alertas.ver": 3,
  "alertas.editar": 3,
  "consumos.ver": 3,
  "consumos.exportar": 3,
  "indicadores.ver": 3,
  "indicadores.editar": 3,
  "sesiones.ver": 3,
  "sesiones.limpiar": 1,
  "mantenimiento.ejecutar": 1,
  "documentos.ver": 15,
  "trazabilidad.ver": 15,
  "trazabilidad.exportar": 15,
  "balance.ver": 15,
  "lotes.resumen": 15,
  "lotes.ver": 15,
  "lotes.editar": 15,
  "lotes.eliminar": 15,
  "lotes.clasificar": 15,
  "clasificacion.ver": 15,
  "recorrido.ver": 15,
  "costos.ver": 15,
  "plan.ver": 15,
  "plan.editar": 15,
  "costos.editar": 5,
  "lotes.resumen_menu": 3,
  "documentos.crear": 3,
  "documentos.editar": 3,
  "documentos.eliminar": 3,
  "trazabilidad.configurar": 3,
  "trazabilidad.editar": 3,
  "personal.ver": 15,
  "personal.editar": 15,
  "personal.eliminar": 15,
  "personal.indicadores": 7,
  "personal.estandares": 3,
  "documentos.exportar": 15,
  "costos.exportar": 15,
  "balance.exportar": 15,
  "personal.exportar": 7,
  "plan.exportar": 15,
  "lotes.exportar": 15,
  "plantillas.exportar": 3
};
const vacio = { usuarioId: null, modo: 'Pendiente', permisos: new Set() };
const oyentes = new Set();
let estado = vacio;
let consulta;
let acceso;
let avisosHasta = 0;

function emitir(siguiente) {
  estado = siguiente;
  oyentes.forEach(avisar => avisar());
}

function suscribir(avisar) {
  oyentes.add(avisar);
  return () => oyentes.delete(avisar);
}

export function puede(permiso) {
  const usuario = authService.getCurrentUser();
  if (!usuario) return false;

  const actual = estado.usuarioId === usuario.id ? estado : vacio;
  if (actual.modo === 'Enforce') return actual.permisos.has(permiso);
  if (actual.modo === 'NoDisponible') return false;
  return Boolean(inicial[permiso] & (perfil[usuario.rol] ?? perfil.trabajador));
}

export function useDocsPermissions() {
  const actual = useSyncExternalStore(suscribir, () => estado);
  return { ...actual, puede };
}

function destino(input) {
  try {
    const base = new URL(API_BASE_URL, window.location.href);
    const url = new URL(input instanceof Request ? input.url : input, window.location.href);
    const ruta = base.pathname.replace(/\/$/, '');
    if (url.origin === base.origin && url.pathname.startsWith(ruta + '/')) return url;
  } catch {
    return null;
  }
  return null;
}

function enviar(input, init) {
  const url = destino(input);
  if (!url || /\/(Proxy|Images\/proxy)(?:\/|$)/i.test(url.pathname)) return globalThis.fetch(input, init);

  // El bearer personal solo viaja al backend configurado y por TLS (o desarrollo local).
  const seguro = url.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.delete('Authorization');
  const token = authService.getToken();
  if (seguro && token) headers.set('Authorization', `Bearer ${token}`);
  return globalThis.fetch(input, { ...init, headers });
}

export function resolverAcceso(autenticado) {
  if (!acceso) return;
  const { resolver } = acceso;
  acceso = null;
  resolver(autenticado);
}

function pedirAcceso() {
  if (acceso) return acceso.promesa;
  const usuario = authService.getCurrentUser();
  if (!usuario) return Promise.resolve(false);
  let resolver;
  const promesa = new Promise(resolve => { resolver = resolve; });
  acceso = { promesa, resolver };
  window.dispatchEvent(new CustomEvent('docs:reauth', { detail: usuario }));
  return promesa;
}

export function registrarSesionDocs(usuario) {
  if (usuario?.id === estado.usuarioId) return;
  if (!usuario) resolverAcceso(false);
  consulta = null;
  emitir({ ...vacio, usuarioId: usuario?.id ?? null });
}

export async function actualizarPermisosDocs() {
  const usuario = authService.getCurrentUser();
  if (!usuario || !API_BASE_URL) return;
  registrarSesionDocs(usuario);
  const token = authService.getToken();

  if (consulta?.token === token) return consulta.promesa;
  const actualiza = async () => {
    let modo;
    try {
      const respuesta = await enviar(`${API_BASE_URL}/PermisosDocs/mios`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (token !== authService.getToken()) return;

      modo = respuesta.headers.get('X-Docs-Mode');
      if (respuesta.ok) {
        const datos = await respuesta.json();
        if (token !== authService.getToken()) return;
        emitir({
          usuarioId: usuario.id,
          modo: datos.modo,
          permisos: new Set(datos.permisos ?? []),
        });
        return;
      }

      if (respuesta.status === 404 || modo === 'Legacy' || modo === 'Observe') {
        emitir({ ...vacio, usuarioId: usuario.id, modo: modo || 'Legacy' });
        return;
      }

      if (modo === 'Enforce' && respuesta.status === 401) {
        if (estado.modo !== 'Enforce') emitir({ ...vacio, usuarioId: usuario.id, modo: 'Enforce' });
        void pedirAcceso();
        return;
      }
    } catch {
      if (token !== authService.getToken()) return;
    }

    if (estado.modo === 'Pendiente' || (modo === 'Enforce' && estado.modo !== 'Enforce')) {
      emitir({ ...vacio, usuarioId: usuario.id, modo: 'NoDisponible' });
    }
  };
  const promesa = actualiza().finally(() => {
    if (consulta?.promesa === promesa) consulta = null;
  });
  consulta = { token, promesa };
  return promesa;
}

async function errorDePermisos(respuesta) {
  if (respuesta.headers.get('X-Docs-Mode') !== 'Enforce' || ![401, 403, 503].includes(respuesta.status)) return null;
  const error = await respuesta.clone().json().catch(() => null);
  return error?.code ? error : null;
}

export async function docsFetch(input, init) {
  if (!destino(input)) return globalThis.fetch(input, init);
  const copia = input instanceof Request ? input.clone() : input;
  const token = authService.getToken();
  let respuesta = await enviar(input, init);
  let error = await errorDePermisos(respuesta);

  if (error?.code === 'docs_session_required') {
    const tokenNuevo = authService.getToken();
    if ((tokenNuevo && tokenNuevo !== token) || await pedirAcceso()) {
      respuesta = await enviar(copia, init);
      error = await errorDePermisos(respuesta);
    }
  }

  if (error?.code === 'docs_permission_denied') void actualizarPermisosDocs();
  if (error && Date.now() > avisosHasta) {
    avisosHasta = Date.now() + 4000;
    window.dispatchEvent(new CustomEvent('docs:aviso', { detail: error.title }));
  }
  return respuesta;
}
