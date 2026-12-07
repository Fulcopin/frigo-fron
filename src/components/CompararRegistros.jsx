import React, { useMemo, useState } from 'react';
import { loadFormForEdit } from '../utils/filledFormsUtils';

/**
 * 🔍 COMPARAR DOS REGISTROS
 *
 * Muestra, lado a lado, qué cambia entre el registro que estás viendo y otro
 * del mismo formulario. Es lo que se usa para revisar cargas duplicadas: dos
 * registros guardados con un minuto de diferencia que son "copia y pega" y solo
 * difieren en un par de valores (o en nada).
 *
 * Se comparan encabezado, bloques de sección y tablas, celda por celda. Los
 * valores vacíos no generan ruido: solo se listan las diferencias reales.
 */

const esInterna = (k) => !k || String(k).startsWith('_') || String(k).startsWith('$');
const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Aplana encabezado + body en un mapa clave → { grupo, campo, valor }. */
const aplanar = (header, body) => {
  const out = new Map();

  Object.entries(header || {}).forEach(([k, v]) => {
    if (esInterna(k) || texto(v) === '') return;
    out.set(`h:${k}`, { grupo: 'Encabezado', campo: k, valor: v });
  });

  (Array.isArray(body) ? body : []).forEach((bloque, bi) => {
    if (!bloque || typeof bloque !== 'object') return;
    const titulo = bloque.title || bloque.nombre || `Bloque ${bi + 1}`;
    const filas = Array.isArray(bloque.data) ? bloque.data
      : Array.isArray(bloque.rows) ? bloque.rows : null;

    if (filas) {
      filas.forEach((fila, fi) => {
        if (!fila || typeof fila !== 'object' || fila._deleted) return;
        Object.entries(fila).forEach(([k, v]) => {
          if (esInterna(k) || texto(v) === '') return;
          out.set(`b:${bi}:${fi}:${k}`, {
            grupo: `${titulo} · fila ${fi + 1}`,
            campo: k,
            valor: v,
          });
        });
      });
    } else if (bloque.data && typeof bloque.data === 'object') {
      Object.entries(bloque.data).forEach(([k, v]) => {
        if (esInterna(k) || texto(v) === '') return;
        out.set(`b:${bi}:s:${k}`, { grupo: titulo, campo: k, valor: v });
      });
    }
  });

  return out;
};

/** Lista de diferencias entre dos registros ya aplanados. */
export const compararRegistros = (headerA, bodyA, headerB, bodyB) => {
  const a = aplanar(headerA, bodyA);
  const b = aplanar(headerB, bodyB);
  const claves = new Set([...a.keys(), ...b.keys()]);
  const difs = [];

  claves.forEach(k => {
    const va = a.get(k);
    const vb = b.get(k);
    const ta = texto(va?.valor);
    const tb = texto(vb?.valor);
    if (ta === tb) return;
    difs.push({
      clave: k,
      grupo: va?.grupo || vb?.grupo || '',
      campo: va?.campo || vb?.campo || '',
      a: ta,
      b: tb,
      tipo: !va ? 'soloB' : !vb ? 'soloA' : 'cambio',
    });
  });

  return difs;
};

export default function CompararRegistros({ actual, candidatos = [], onCerrar }) {
  const [otroId, setOtroId] = useState('');
  const [otro, setOtro] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState(null);

  const elegir = async (id) => {
    setOtroId(id);
    setOtro(null);
    setError(null);
    if (!id) return;
    setCargando(true);
    try {
      const cargado = await loadFormForEdit(Number(id));
      setOtro(cargado);
    } catch (e) {
      setError(e?.message || 'No se pudo cargar el registro para comparar.');
    } finally {
      setCargando(false);
    }
  };

  const difs = useMemo(() => {
    if (!otro?.formData || !actual) return [];
    return compararRegistros(
      actual.headerData, actual.bodyData,
      otro.formData.headerData, otro.formData.bodyData
    );
  }, [otro, actual]);

  const estiloCelda = { padding: '6px 9px', borderBottom: '1px solid #e2e8f0', fontSize: '0.85rem', verticalAlign: 'top' };
  const numA = actual?.formID ?? '—';
  const numB = otro?.formInfo?.formID ?? '—';

  return (
    <div
      onClick={e => { if (e.target === e.currentTarget) onCerrar?.(); }}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', zIndex: 1200,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
      }}
    >
      <div style={{
        background: '#fff', borderRadius: '12px', width: '100%', maxWidth: '1100px',
        maxHeight: '88vh', display: 'flex', flexDirection: 'column', overflow: 'hidden',
        boxShadow: '0 20px 50px rgba(0,0,0,.35)',
      }}>
        {/* Cabecera */}
        <div style={{ padding: '14px 18px', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: '1rem', color: '#0f172a' }}>🔍 Comparar registro #{numA} con otro</strong>
          <select
            value={otroId}
            onChange={e => elegir(e.target.value)}
            style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.9rem', minWidth: '320px' }}
          >
            <option value="">— Elegí un registro para comparar —</option>
            {candidatos.map(f => (
              <option key={f.formID} value={f.formID}>
                #{f.formID} · {new Date(f.createdAt).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })} · {f.filledBy || 's/d'}
              </option>
            ))}
          </select>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            onClick={onCerrar}
            style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 600, cursor: 'pointer' }}
          >✕ Cerrar</button>
        </div>

        {/* Cuerpo */}
        <div style={{ padding: '12px 18px', overflow: 'auto' }}>
          {cargando && <div style={{ color: '#64748b' }}>Cargando el otro registro…</div>}
          {error && <div style={{ color: '#b91c1c', fontWeight: 600 }}>{error}</div>}

          {!cargando && !error && !otro && (
            <div style={{ color: '#64748b' }}>
              Elegí otro registro del mismo formulario para ver qué cambia.
            </div>
          )}

          {!cargando && otro && (
            difs.length === 0 ? (
              <div style={{ background: '#ecfdf5', border: '1px solid #86efac', color: '#166534', borderRadius: '8px', padding: '12px 14px', fontWeight: 600 }}>
                ✅ Los registros #{numA} y #{numB} tienen exactamente los mismos datos.
              </div>
            ) : (
              <>
                <div style={{ background: '#fffbeb', border: '1px solid #fcd34d', color: '#92400e', borderRadius: '8px', padding: '10px 12px', marginBottom: '10px', fontWeight: 600 }}>
                  ⚠️ {difs.length} diferencia(s) entre #{numA} y #{numB}
                  {' '}· {difs.filter(d => d.tipo === 'cambio').length} valor(es) distintos
                  {' '}· {difs.filter(d => d.tipo !== 'cambio').length} solo en uno de los dos
                </div>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc' }}>
                      <th style={{ ...estiloCelda, textAlign: 'left', color: '#334155' }}>Bloque / fila</th>
                      <th style={{ ...estiloCelda, textAlign: 'left', color: '#334155' }}>Campo</th>
                      <th style={{ ...estiloCelda, textAlign: 'left', color: '#1d4ed8' }}>#{numA}</th>
                      <th style={{ ...estiloCelda, textAlign: 'left', color: '#7c3aed' }}>#{numB}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {difs.map(d => (
                      <tr key={d.clave}>
                        <td style={{ ...estiloCelda, color: '#475569' }}>{d.grupo}</td>
                        <td style={{ ...estiloCelda, fontWeight: 600, color: '#0f172a' }}>{d.campo}</td>
                        <td style={{ ...estiloCelda, background: d.tipo === 'soloB' ? '#f8fafc' : '#eff6ff', color: d.a ? '#1e3a8a' : '#94a3b8' }}>
                          {d.a || '(vacío)'}
                        </td>
                        <td style={{ ...estiloCelda, background: d.tipo === 'soloA' ? '#f8fafc' : '#f5f3ff', color: d.b ? '#4c1d95' : '#94a3b8' }}>
                          {d.b || '(vacío)'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )
          )}
        </div>
      </div>
    </div>
  );
}
