import React from 'react';

/**
 * ⚠️ AVISO POR OPCIÓN (configuración de plantilla)
 *
 * Para columnas de tipo Lista / Radio / Checkbox: se marcan las opciones que,
 * al ser elegidas en un formulario, deben dejar una AVISO en el panel de
 * Alertas (Novedades → Alertas). Ej: "ESPECIE = Otro" o "ESTADO = Rechazado".
 *
 * Se guarda en la columna como:
 *   avisoOpciones: ["Opción 1", "Opción 2"]
 *   avisoMensaje:  "texto que se muestra en la alerta" (opcional)
 */
export default function AvisoOpciones({ opciones, seleccionadas = [], mensaje = '', onChange }) {
  const lista = (opciones || []).map(o => String(o || '').trim()).filter(Boolean);
  if (lista.length === 0) return null;

  const toggle = (op, checked) => {
    const set = new Set(seleccionadas || []);
    if (checked) set.add(op); else set.delete(op);
    onChange('avisoOpciones', [...set]);
  };

  return (
    <div style={{
      marginTop: '12px', padding: '12px', background: '#fff7ed',
      border: '2px dashed #fb923c', borderRadius: '10px',
    }}>
      <strong style={{ fontSize: '13px', color: '#9a3412', display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
        ⚠️ Avisar si se elige alguna de estas opciones
      </strong>
      <p style={{ fontSize: '12px', color: '#7c2d12', margin: '0 0 8px 0' }}>
        Al llenar el formulario, si el operario elige una de estas, se crea una
        alerta en <strong>Novedades → Alertas</strong> con este formulario.
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
        {lista.map(op => {
          const activo = (seleccionadas || []).includes(op);
          return (
            <label key={op} style={{
              display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer',
              fontSize: '12.5px', fontWeight: 700, padding: '4px 10px', borderRadius: '20px',
              border: `1px solid ${activo ? '#ea580c' : '#cbd5e1'}`,
              background: activo ? '#ffedd5' : '#fff', color: activo ? '#9a3412' : '#475569',
            }}>
              <input type="checkbox" checked={activo} onChange={e => toggle(op, e.target.checked)}
                style={{ margin: 0 }} />
              ⚠️ {op}
            </label>
          );
        })}
      </div>
      {(seleccionadas || []).length > 0 && (
        <label style={{ display: 'block', marginTop: '10px', fontSize: '12px', color: '#7c2d12', fontWeight: 700 }}>
          Mensaje de la alerta (opcional)
          <input
            type="text"
            value={mensaje || ''}
            onChange={e => onChange('avisoMensaje', e.target.value)}
            placeholder="Ej: Se eligió una opción que requiere revisión de Calidad"
            style={{ width: '100%', padding: '8px', marginTop: '4px', borderRadius: '6px', border: '1px solid #fdba74', fontSize: '13px', boxSizing: 'border-box' }}
          />
        </label>
      )}
    </div>
  );
}
