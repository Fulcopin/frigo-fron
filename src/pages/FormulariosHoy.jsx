import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE_URL } from '../apiConfig';

/**
 * 📅 FORMULARIOS DE HOY (para el administrador)
 *
 * Muestra todos los formularios que se llenaron hoy, agrupados por PROCESO,
 * cada uno en un recuadro chico con lo más importante (código, N°, quién lo
 * llenó, hora, especie, libras y si ya está firmado) y un botón VER que lo abre
 * completo en el visor.
 */
export default function FormulariosHoy() {
  const navigate = useNavigate();
  const [forms, setForms] = useState([]);
  const [templates, setTemplates] = useState({});
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');

  const cargar = useCallback(async () => {
    setCargando(true);
    setError('');
    try {
      const token = localStorage.getItem('fishcort_token') || localStorage.getItem('token');
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const [rf, rt] = await Promise.all([
        fetch(`${API_BASE_URL}/FilledForms`, { headers }),
        fetch(`${API_BASE_URL}/Templates`, { headers }),
      ]);
      if (!rf.ok) throw new Error(`No se pudieron leer los formularios (error ${rf.status}).`);
      const fj = await rf.json();
      const tj = rt.ok ? await rt.json() : [];

      const unwrap = (v) => {
        if (Array.isArray(v)) return v.map(unwrap);
        if (v && typeof v === 'object') {
          if (Array.isArray(v.$values)) return v.$values.map(unwrap);
          const out = {};
          Object.entries(v).forEach(([k, x]) => { if (!k.startsWith('$')) out[k] = unwrap(x); });
          return out;
        }
        return v;
      };
      setForms(Array.isArray(unwrap(fj)) ? unwrap(fj) : (unwrap(fj).$values || []));
      const mapa = {};
      (Array.isArray(unwrap(tj)) ? unwrap(tj) : []).forEach(t => {
        mapa[String(t.templateID ?? t.TemplateID ?? t.id)] = t;
      });
      setTemplates(mapa);
    } catch (e) {
      setError(e.message || 'No se pudieron leer los formularios.');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const hoy = new Date().toISOString().slice(0, 10);

  const parse = (v, vacio) => {
    if (typeof v === 'string') { try { return JSON.parse(v); } catch { return vacio; } }
    return v ?? vacio;
  };
  const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

  const datosDe = (f) => {
    const h = parse(f.headerData ?? f.HeaderData, {}) || {};
    const tpl = templates[String(f.templateID ?? f.TemplateID)] || {};
    let especie = '', fecha = '', turno = '', producto = '', libras = 0;
    Object.entries(h).forEach(([k, v]) => {
      const n = norm(k);
      if (n.includes('ESPECIE') || n === 'PRODUCTO') especie = especie || texto(v);
      if (n === 'FECHA' || n.includes('FECHA')) fecha = fecha || texto(v).slice(0, 10);
      if (n.includes('TURNO')) turno = turno || texto(v);
    });
    const body = parse(f.bodyData ?? f.BodyData, []) || [];
    (Array.isArray(body) ? body : []).forEach(el => {
      const filas = Array.isArray(el?.data) ? el.data : null;
      if (!filas) return;
      filas.forEach(fila => {
        if (!fila || typeof fila !== 'object' || fila._deleted) return;
        Object.entries(fila).forEach(([k, v]) => {
          const n = norm(k);
          if (n.includes('PRODUCTO') && !producto) producto = texto(v);
          if ((n.includes('LIBRA') || n.includes('LBS') || n.includes('PESO')) && !n.includes('TOTAL') && !n.includes('%')) {
            const x = Number(texto(v).replace(',', '.'));
            if (Number.isFinite(x)) libras += x;
          }
        });
      });
    });
    let firmas = 0, totalFirmas = 0;
    const fir = parse(f.firmasData ?? f.FirmasData, {}) || {};
    if (fir && typeof fir === 'object') {
      totalFirmas = Object.keys(fir).length;
      firmas = Object.values(fir).filter(x => x && (x.imagen || x.imagenUrl || x.nombre)).length;
    }
    return {
      tplCodigo: tpl.codigo || tpl.Codigo || texto(f.templateName) || 'Formulario',
      tplNombre: tpl.nombre || tpl.Nombre || texto(f.templateName) || '',
      proceso: tpl.proceso || tpl.Proceso || texto(tpl.area) || texto(tpl.Area) || 'Sin proceso',
      especie, fecha, turno, producto, libras, firmas, totalFirmas,
      quien: texto(f.filledBy) || '(sin nombre)',
      hora: texto(f.createdAt).slice(11, 16),
      fechaCarga: texto(f.createdAt).slice(0, 10),
    };
  };

  const delDia = useMemo(
    () => forms.filter(f => texto(f.createdAt ?? f.CreatedAt).slice(0, 10) === hoy),
    [forms, hoy]
  );

  const grupos = useMemo(() => {
    const mapa = new Map();
    delDia.forEach(f => {
      const d = datosDe(f);
      if (!mapa.has(d.proceso)) mapa.set(d.proceso, []);
      mapa.get(d.proceso).push({ f, d });
    });
    return [...mapa.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [delDia, templates]);

  const verForm = (id) => navigate('/view-forms', { state: { viewFormId: id } });

  return (
    <div className="home" style={{ padding: '18px 22px 40px' }}>
      <div className="hero" style={{ marginBottom: '14px' }}>
        <h1>📅 Formularios de hoy</h1>
        <p>{new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · {delDia.length} formulario(s) · {grupos.length} proceso(s)</p>
      </div>

      <div style={{ display: 'flex', gap: '10px', marginBottom: '14px', flexWrap: 'wrap' }}>
        <button type="button" onClick={cargar} disabled={cargando}
          style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', fontWeight: 700, cursor: 'pointer' }}>
          {cargando ? '⏳ Cargando…' : '🔄 Actualizar'}
        </button>
        <button type="button" onClick={() => navigate('/view-forms')}
          style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', background: '#2563eb', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
          📚 Ver todos los formularios
        </button>
      </div>

      {error && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', padding: '10px 12px', borderRadius: '8px', marginBottom: '12px', fontWeight: 600 }}>⚠️ {error}</div>}

      {cargando ? (
        <p style={{ color: '#64748b' }}>Cargando los formularios del día…</p>
      ) : delDia.length === 0 ? (
        <p style={{ color: '#64748b' }}>📭 Todavía no hay formularios llenados hoy.</p>
      ) : grupos.map(([proceso, lista]) => (
        <section key={proceso} style={{ marginBottom: '20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', borderBottom: '2px solid #0f4c81', paddingBottom: '4px', marginBottom: '10px' }}>
            <h2 style={{ margin: 0, fontSize: '1.05rem', color: '#0f4c81' }}>{proceso}</h2>
            <span style={{ background: '#e0e7ff', color: '#1e3a8a', borderRadius: '10px', padding: '1px 9px', fontSize: '0.78rem', fontWeight: 800 }}>{lista.length}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: '10px' }}>
            {lista.map(({ f, d }) => {
              const id = f.formID ?? f.FormID ?? f.id;
              return (
                <div key={id} style={{ background: '#fff', border: '1px solid #e2e8f0', borderLeft: '5px solid #1d4ed8', borderRadius: '10px', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span style={{ background: '#0f4c81', color: '#fff', borderRadius: '10px', padding: '1px 8px', fontSize: '0.72rem', fontWeight: 800 }}>{d.tplCodigo}</span>
                    <span style={{ background: '#eef2ff', color: '#1e3a8a', borderRadius: '10px', padding: '1px 8px', fontSize: '0.72rem', fontWeight: 800 }}>#{id}</span>
                    <span style={{ marginLeft: 'auto', fontSize: '0.72rem', color: '#64748b' }}>{d.hora}</span>
                  </div>
                  <div style={{ fontSize: '0.82rem', color: '#334155', fontWeight: 600 }}>{d.tplNombre}</div>
                  {d.especie && <div style={{ fontSize: '0.78rem', color: '#475569' }}>🐟 {d.especie}{d.producto ? ` · ${d.producto.slice(0, 28)}` : ''}</div>}
                  <div style={{ fontSize: '0.78rem', color: '#475569' }}>
                    👤 {d.quien} · 📅 {d.fecha || d.fechaCarga}{d.turno ? ` · ${d.turno}` : ''}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: '#0f766e', fontWeight: 700 }}>
                    ⚖️ {d.libras.toLocaleString('es-ES', { maximumFractionDigits: 2 })} lbs
                    {' '}· ✍️ {d.firmas}/{d.totalFirmas || 0}
                  </div>
                  <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
                    <button type="button" onClick={() => verForm(id)}
                      style={{ background: '#2563eb', color: '#fff', border: 'none', borderRadius: '6px', padding: '5px 12px', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer' }}>
                      👁️ Ver
                    </button>
                    <button type="button" onClick={() => navigate(`/edit-filled-form/${id}`)}
                      style={{ background: '#f59e0b', color: '#fff', border: 'none', borderRadius: '6px', padding: '5px 12px', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer' }}>
                      ✏️ Editar
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
