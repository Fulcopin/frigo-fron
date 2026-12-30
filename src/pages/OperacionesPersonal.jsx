import { useCallback, useEffect, useMemo, useState } from 'react';
import personalService from '../services/personalService';
import './PersonalDashboard.css';

/**
 * 🧮 OPERACIONES DE PERSONAL (menú propio)
 *
 * Trabaja con los datos de Control del Personal por Formulario
 * (/Personal/extraidos: lo extraído de las tablas de cada formulario + los
 * registros manuales). Permite elegir las columnas, la operación (suma,
 * promedio, máximo, mínimo, conteo), filtrar por rango de fechas, formulario y
 * proceso, y ver el resultado agrupado POR PROCESO (o por formulario).
 */

const COLUMNAS = [
  { id: 'personalPlanta', label: 'Personal planta' },
  { id: 'personalExterno', label: 'Personal externo' },
  { id: 'horasTrabajadas', label: 'Horas trabajadas' },
  { id: 'horasTotales', label: 'Horas totales' },
  { id: 'pesoProduccion', label: 'Peso producción (lbs)' },
  { id: 'pesoTotalFormulario', label: 'Peso total formulario' },
  { id: 'horasTotalesUnicas', label: 'Horas totales (sin repetir)' },
  { id: 'pesoTotalUnico', label: 'Peso total (sin repetir)' },
];

const OPS = [
  { id: 'suma', label: 'Σ Suma' },
  { id: 'promedio', label: '⌀ Promedio' },
  { id: 'max', label: '▲ Máximo' },
  { id: 'min', label: '▼ Mínimo' },
  { id: 'conteo', label: '# Conteo' },
];

const hace = (dias) => {
  const d = new Date();
  d.setDate(d.getDate() - dias);
  return d.toISOString().slice(0, 10);
};
const hoy = () => new Date().toISOString().slice(0, 10);

const aNumero = (v) => Number(String(v ?? '').replace(',', '.')) || 0;

export default function OperacionesPersonal() {
  const [filters, setFilters] = useState({ desde: hace(30), hasta: hoy(), templateId: '', proceso: '' });
  const [datos, setDatos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [op, setOp] = useState('suma');
  const [agrupar, setAgrupar] = useState('proceso');
  const [columnas, setColumnas] = useState(() => new Set(['personalPlanta', 'personalExterno', 'horasTrabajadas', 'pesoProduccion']));
  const [filtroProceso, setFiltroProceso] = useState('');

  const cargar = useCallback(async () => {
    setCargando(true);
    setError('');
    try {
      const d = await personalService.getExtraidos(filters);
      setDatos(Array.isArray(d) ? d : (d?.$values || []));
    } catch (e) {
      setError(e.message || 'No se pudieron cargar los datos de Control del Personal.');
      setDatos([]);
    } finally {
      setCargando(false);
    }
  }, [filters]);

  useEffect(() => { cargar(); }, [cargar]);

  const procesos = useMemo(() => {
    const s = new Set();
    datos.forEach(r => { const v = String(r?.proceso ?? '').trim(); if (v) s.add(v); });
    return [...s].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  }, [datos]);

  const formularios = useMemo(() => {
    const m = new Map();
    datos.forEach(r => {
      const k = String(r?.templateID ?? '');
      if (k && !m.has(k)) m.set(k, `${r?.codigo || 'FOR'} — ${r?.formulario || ''}`);
    });
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'es'));
  }, [datos]);

  const visibles = useMemo(() => {
    const q = filtroProceso.trim().toLowerCase();
    if (!q) return datos;
    return datos.filter(r => String(r?.proceso ?? '').toLowerCase().includes(q));
  }, [datos, filtroProceso]);

  const colsActivas = COLUMNAS.filter(c => columnas.has(c.id));

  const operar = (filas, id) => {
    if (op === 'conteo') return filas.length;
    const nums = filas.map(r => aNumero(r?.[id])).filter(Number.isFinite);
    if (nums.length === 0) return 0;
    if (op === 'promedio') return nums.reduce((a, b) => a + b, 0) / nums.length;
    if (op === 'max') return Math.max(...nums);
    if (op === 'min') return Math.min(...nums);
    return nums.reduce((a, b) => a + b, 0);
  };

  const grupos = useMemo(() => {
    const clave = (r) => (agrupar === 'proceso' ? (String(r?.proceso ?? '').trim() || '(sin proceso)') : (r?.codigo || r?.formulario || '(sin formulario)'));
    const mapa = new Map();
    visibles.forEach(r => {
      const k = clave(r);
      if (!mapa.has(k)) mapa.set(k, []);
      mapa.get(k).push(r);
    });
    return [...mapa.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [visibles, agrupar]);

  const fmt = (n) => Number(n || 0).toLocaleString('es-ES', { maximumFractionDigits: 2 });

  return (
    <div className="pd-page" style={{ padding: '18px 22px 40px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '8px' }}>
        <h1 style={{ margin: 0 }}>🧮 Operaciones de Personal</h1>
        <span style={{ fontSize: '13px', color: '#64748b' }}>
          Datos de Control del Personal por Formulario — elige columnas, operación y proceso
        </span>
      </div>

      <div className="pd-filtros" style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: '12px' }}>
        <label>DESDE<br /><input type="date" value={filters.desde} onChange={e => setFilters(f => ({ ...f, desde: e.target.value }))} /></label>
        <label>HASTA<br /><input type="date" value={filters.hasta} onChange={e => setFilters(f => ({ ...f, hasta: e.target.value }))} /></label>
        <label>FORMULARIO<br />
          <select value={filters.templateId} onChange={e => setFilters(f => ({ ...f, templateId: e.target.value }))}>
            <option value="">Todos los formularios</option>
            {formularios.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label>PROCESO<br />
          <select value={filtroProceso} onChange={e => setFiltroProceso(e.target.value)}>
            <option value="">— Todos —</option>
            {procesos.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <button type="button" onClick={cargar} className="pd-btn pd-btn-secundario">{cargando ? '⏳ Cargando…' : '🔄 Actualizar'}</button>
      </div>

      {error && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', padding: '10px 12px', borderRadius: '8px', marginBottom: '12px' }}>⚠️ {error}</div>}

      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', padding: '10px 12px', background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: '10px', marginBottom: '10px' }}>
        <strong style={{ color: '#3730a3', fontSize: '13px' }}>Operación:</strong>
        <select value={op} onChange={e => setOp(e.target.value)}>
          {OPS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        <strong style={{ color: '#3730a3', fontSize: '13px', marginLeft: '8px' }}>Agrupar por:</strong>
        <select value={agrupar} onChange={e => setAgrupar(e.target.value)}>
          <option value="proceso">Proceso</option>
          <option value="formulario">Formulario</option>
        </select>
        <span style={{ fontSize: '12px', color: '#64748b' }}>{visibles.length} registro(s)</span>
      </div>

      <details style={{ marginBottom: '12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '8px 12px' }}>
        <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: '13px', color: '#334155' }}>
          ⚙ Columnas a operar ({colsActivas.length})
        </summary>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '8px' }}>
          {COLUMNAS.map(c => (
            <label key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12.5px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '16px', padding: '3px 10px', cursor: 'pointer' }}>
              <input type="checkbox" checked={columnas.has(c.id)} onChange={e => {
                setColumnas(prev => {
                  const s = new Set(prev);
                  if (e.target.checked) s.add(c.id); else s.delete(c.id);
                  return s;
                });
              }} />
              {c.label}
            </label>
          ))}
        </div>
      </details>

      {cargando ? (
        <p style={{ color: '#64748b' }}>Cargando datos del Control del Personal…</p>
      ) : visibles.length === 0 ? (
        <p style={{ color: '#64748b' }}>📭 No hay registros de Control del Personal en este rango.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="pd-tabla" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
            <thead>
              <tr style={{ background: '#f1f5f9' }}>
                <th style={{ textAlign: 'left', padding: '6px 8px' }}>{agrupar === 'proceso' ? 'PROCESO' : 'FORMULARIO'}</th>
                <th style={{ padding: '6px 8px' }}>REGISTROS</th>
                {colsActivas.map(c => <th key={c.id} style={{ padding: '6px 8px' }}>{c.label.toUpperCase()}</th>)}
              </tr>
            </thead>
            <tbody>
              {grupos.map(([nombre, filas]) => (
                <tr key={nombre} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={{ padding: '5px 8px', fontWeight: 600 }}>{nombre}</td>
                  <td style={{ padding: '5px 8px', textAlign: 'center' }}>{filas.length}</td>
                  {colsActivas.map(c => (
                    <td key={c.id} style={{ padding: '5px 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {fmt(operar(filas, c.id))}
                    </td>
                  ))}
                </tr>
              ))}
              <tr style={{ background: '#eef2ff', fontWeight: 800 }}>
                <td style={{ padding: '6px 8px' }}>TOTAL</td>
                <td style={{ padding: '6px 8px', textAlign: 'center' }}>{visibles.length}</td>
                {colsActivas.map(c => (
                  <td key={c.id} style={{ padding: '6px 8px', textAlign: 'right' }}>{fmt(operar(visibles, c.id))}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
