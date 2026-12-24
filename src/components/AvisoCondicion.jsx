import React from 'react';

/**
 * ⚠️ AVISO POR UMBRAL (columna numérica)
 *
 * Ej: "avisar si PESO > 5000" o "si TEMPERATURA está entre 6 y 10".
 * Se guarda en la columna como avisoCondicion = { operador, valor, valor2 }
 * y el mensaje en avisoMensaje. Al guardar el formulario se crea una alerta en
 * Novedades → Alertas (sin correo).
 */
export default function AvisoCondicion({ condicion, mensaje = '', onChange, soloNumerico = true }) {
  const c = condicion || {};
  const set = (campo, valor) => onChange({ ...c, [campo]: valor });

  const operadores = [
    { v: '', t: '— No avisar —' },
    { v: 'mayor', t: '⬆ Es MAYOR que' },
    { v: 'menor', t: '⬇ Es MENOR que' },
    { v: 'igual', t: '＝ Es IGUAL a' },
    { v: 'entre', t: '↔ Está ENTRE' },
  ];
  const activo = !!c.operador;

  return (
    <div style={{
      marginTop: '10px', padding: '12px', background: '#fff7ed',
      border: '2px dashed #fb923c', borderRadius: '10px',
    }}>
      <strong style={{ fontSize: '13px', color: '#9a3412', display: 'block', marginBottom: '6px' }}>
        ⚠️ Avisar si el valor cumple esta condición
      </strong>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
        <select
          value={c.operador || ''}
          onChange={e => {
            const op = e.target.value;
            onChange({ ...c, operador: op });
          }}
          style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid #fdba74', fontSize: '13px' }}
        >
          {operadores.map(o => <option key={o.v} value={o.v}>{o.t}</option>)}
        </select>

        {c.operador && c.operador !== 'entre' && (
          <input
            type="number"
            value={c.valor ?? ''}
            onChange={e => set('valor', e.target.value)}
            placeholder="valor"
            style={{ width: '110px', padding: '6px 8px', borderRadius: '6px', border: '1px solid #fdba74', fontSize: '13px' }}
          />
        )}
        {c.operador === 'entre' && (
          <>
            <input
              type="number"
              value={c.valor ?? ''}
              onChange={e => set('valor', e.target.value)}
              placeholder="desde"
              style={{ width: '110px', padding: '6px 8px', borderRadius: '6px', border: '1px solid #fdba74', fontSize: '13px' }}
            />
            <span style={{ color: '#9a3412', fontWeight: 700 }}>y</span>
            <input
              type="number"
              value={c.valor2 ?? ''}
              onChange={e => set('valor2', e.target.value)}
              placeholder="hasta"
              style={{ width: '110px', padding: '6px 8px', borderRadius: '6px', border: '1px solid #fdba74', fontSize: '13px' }}
            />
          </>
        )}
      </div>

      {activo && (
        <label style={{ display: 'block', marginTop: '8px', fontSize: '12px', color: '#7c2d12', fontWeight: 700 }}>
          Mensaje de la alerta (opcional)
          <input
            type="text"
            value={mensaje || ''}
            onChange={e => onChange({ ...c, mensaje: e.target.value })}
            placeholder="Ej: Temperatura fuera de rango — revisar con Calidad"
            style={{ width: '100%', padding: '8px', marginTop: '4px', borderRadius: '6px', border: '1px solid #fdba74', fontSize: '13px', boxSizing: 'border-box' }}
          />
        </label>
      )}
    </div>
  );
}
