/**
 * ⚠️ AVISOS CONFIGURADOS EN LA PLANTILLA
 *
 * Revisa los avisos por opción (avisoOpciones) y por umbral (avisoCondicion) de
 * columnas de tabla, campos de encabezado y campos de sección, y devuelve la
 * lista de avisos que hay que registrar al guardar el formulario.
 *
 * Se usa al Llenar (FillForm) y al Editar un formulario (EditFilledForm): antes
 * solo lo hacía FillForm y una edición con el valor 6 no creaba la alerta.
 */

const norm = (x) => String(x ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toUpperCase()
  .replace(/[^A-Z0-9]/g, '');

const aNumero = (valor) => {
  const s0 = String(valor ?? '').trim().replace(',', '.').replace('%', '').replace(/\s/g, '');
  const mh = s0.match(/^(\d{1,2}):(\d{2})/);
  if (mh) return Number(mh[1]) + (Number(mh[2]) / 60);
  const m = s0.match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : NaN;
};

const parse = (v) => {
  if (typeof v === 'string') {
    try { return JSON.parse(v); } catch { return v; }
  }
  return v;
};

export function evaluarAvisosConfigurados(template, headerDataInput, bodyDataInput) {
  const avisos = [];
  if (!template) return avisos;
  const codigoTpl = template.codigo || template.templateID || '';
  const headerData = parse(headerDataInput) || {};
  const bodyData = parse(bodyDataInput) || [];
  const els = parse(template.bodyElements) || [];
  const headerFields = parse(template.headerFields) || [];

  const evaluarCampo = (col, valorCrudo) => {
    if (!col || valorCrudo === null || valorCrudo === undefined) return;
    const valor = String(valorCrudo).trim();
    if (!valor) return;
    const nombreCampo = col.label || col.header || col.name || col.id || '';

    // Por opción
    const lista = col.avisoOpciones;
    if (Array.isArray(lista) && lista.length > 0) {
      const partes = valor.split(',').map(x => x.trim());
      const tocado = partes.find(x => lista.some(a => norm(a) === norm(x)));
      if (tocado) {
        avisos.push({
          columna: nombreCampo,
          opcion: tocado,
          mensaje: String(col.avisoMensaje || '').trim()
            || `En el formulario ${codigoTpl} se eligió "${tocado}" en "${nombreCampo}".`,
        });
      }
    }

    // Por umbral numérico
    const cond = col.avisoCondicion;
    if (cond && cond.operador) {
      const num = aNumero(valor);
      const a = Number(String(cond.valor ?? '').replace(',', '.'));
      const b = Number(String(cond.valor2 ?? '').replace(',', '.'));
      if (Number.isFinite(num)) {
        let cumple = false;
        if (cond.operador === 'mayor') cumple = Number.isFinite(a) && num > a;
        else if (cond.operador === 'menor') cumple = Number.isFinite(a) && num < a;
        else if (cond.operador === 'igual') cumple = Number.isFinite(a) && num === a;
        else if (cond.operador === 'entre') cumple = Number.isFinite(a) && Number.isFinite(b) && num >= a && num <= b;
        if (cumple) {
          const textoCond = cond.operador === 'entre'
            ? `entre ${a} y ${b}`
            : cond.operador === 'mayor' ? `mayor que ${a}`
            : cond.operador === 'menor' ? `menor que ${a}` : `igual a ${a}`;
          avisos.push({
            columna: nombreCampo,
            opcion: valor,
            mensaje: String(cond.mensaje || col.avisoMensaje || '').trim()
              || `En el formulario ${codigoTpl} la columna "${nombreCampo}" valió ${valor} (aviso: ${textoCond}).`,
          });
        }
      }
    }
  };

  // Tablas
  (Array.isArray(bodyData) ? bodyData : []).forEach((bloque, bi) => {
    const el = els[bi] || {};
    const filas = Array.isArray(bloque?.data) ? bloque.data : [];
    const cols = el.columns || [];
    if (filas.length === 0 || cols.length === 0) return;
    filas.forEach(fila => {
      if (!fila || typeof fila !== 'object' || fila._deleted) return;
      Object.entries(fila).forEach(([k, v]) => {
        if (String(k).startsWith('_') || v === null || v === undefined) return;
        const clave = norm(k);
        const col = cols.find(c => norm(c.label || c.header || c.name || c.id) === clave);
        if (col) evaluarCampo(col, v);
      });
    });
  });

  // Campos de sección (data como objeto)
  (Array.isArray(bodyData) ? bodyData : []).forEach((bloque, bi) => {
    const el = els[bi] || {};
    if (!bloque || !bloque.data || Array.isArray(bloque.data) || typeof bloque.data !== 'object') return;
    const campos = el.fields || [];
    if (campos.length === 0) return;
    Object.entries(bloque.data).forEach(([k, v]) => {
      const clave = norm(k);
      const campo = campos.find(c => norm(c.label || c.name || c.id) === clave);
      if (campo) evaluarCampo(campo, v);
    });
  });

  // Encabezado
  (Array.isArray(headerFields) ? headerFields : []).forEach(c => {
    if (!c) return;
    const clave = norm(c.label || c.name || c.id);
    const entrada = Object.entries(headerData || {}).find(([k]) => norm(k) === clave);
    if (entrada) evaluarCampo(c, entrada[1]);
  });

  return avisos;
}

/** Registra los avisos en el servidor (sin correo). Devuelve cuántos se crearon. */
export async function registrarAvisosConfigurados({ apiBase, template, headerData, bodyData, formId }) {
  try {
    const avisos = evaluarAvisosConfigurados(template, headerData, bodyData);
    if (avisos.length === 0) return 0;
    const codigoTpl = template?.codigo || template?.templateID || '';
    let creados = 0;
    for (const av of avisos) {
      const res = await fetch(`${apiBase}/Alerts/aviso`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          formId: formId ? Number(formId) : null,
          formCode: String(codigoTpl || ''),
          columna: av.columna,
          opcion: av.opcion,
          mensaje: av.mensaje,
        }),
      }).catch(() => null);
      if (res && res.ok) creados += 1;
      else console.warn('⚠️ El aviso no se registró en el servidor (HTTP', res?.status, '). ¿Falta publicar el backend (/Alerts/aviso)?');
    }
    return creados;
  } catch (e) {
    console.warn('⚠️ No se pudieron registrar los avisos por opción:', e);
    return 0;
  }
}
