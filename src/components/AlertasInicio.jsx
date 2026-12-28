import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE_URL } from '../apiConfig';

const MAXIMO = 3;

/**
 * 🔔 Recuadro de ALERTAS en la pantalla de Inicio, al lado de Novedades.
 * Muestra las últimas alertas sin leer (con su formulario) y el acceso al
 * módulo completo. Los datos salen del resumen liviano.
 */
export default function AlertasInicio() {
  const navigate = useNavigate();
  const [resumen, setResumen] = useState(null);
  // ⚠️ Avisos de formularios (opción marcada / umbral), aparte del resumen.
  const [avisos, setAvisos] = useState([]);
  // 📅 Rango para ver los avisos: hoy / ayer / semana / todo
  const [rango, setRango] = useState('hoy');

  useEffect(() => {
    let vigente = true;
    const cargar = async () => {
      try {
        const token = localStorage.getItem('fishcort_token') || localStorage.getItem('token');
        const res = await fetch(`${API_BASE_URL}/Alerts/resumen`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) return;
        const data = await res.json();
        if (vigente) setResumen(data);
        // Los avisos de formularios: se piden aparte al historial por tipo
        // (asi se ven aunque el servidor todavia no mande 'avisos' en el resumen)
        try {
          const rh = await fetch(`${API_BASE_URL}/Alerts/history?type=aviso_opcion&limit=200`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          });
          if (rh.ok) {
            const hj = await rh.json();
            const lista = Array.isArray(hj) ? hj
              : (hj?.$values || hj?.datos || hj?.data || hj?.alertas || hj?.items || []);
            if (vigente) {
              setAvisos((Array.isArray(lista) ? lista : []).slice(0, 200).map(a => ({
                formCode: a.formCode ?? a.FormCode ?? a.formID ?? a.FormId,
                fecha: a.createdDate ?? a.CreatedDate ?? a.fecha,
                mensaje: a.message ?? a.Message ?? a.mensaje,
              })));
            }
          }
        } catch { /* silencioso */ }
      } catch { /* silencioso */ }
    };
    cargar();
    const reloj = setInterval(cargar, 2 * 60 * 1000);
    return () => { vigente = false; clearInterval(reloj); };
  }, []);

  if (!resumen) return null;
  // El backend serializa con $values (ReferenceHandler.Preserve): las listas
  // llegan como { $id, $values: [...] }. Sin desenvolver, recientes y porTipo
  // quedaban vacíos y el recuadro solo mostraba el contador.
  const desenvolver = (v) => (Array.isArray(v) ? v : (v && Array.isArray(v.$values) ? v.$values : []));
  const total = Number(resumen.total || 0);
  const recientes = desenvolver(resumen.recientes);
  // ⚠️ Avisos de formularios (opción marcada / umbral) primero: son los que
  // importan y si no, las alertas de firmas los tapan.
  // (avisos viene del historial; el resumen puede o no traerlo)

  const tipos = desenvolver(resumen.porTipo);

  // 📅 Los avisos se filtran por fecha: hoy / ayer / ultima semana / todo
  const dentroDeRango = (fecha) => {
    if (rango === 'todo') return true;
    const t = new Date(fecha || 0).getTime();
    if (!Number.isFinite(t)) return false;
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    if (rango === 'hoy') return t >= hoy.getTime();
    if (rango === 'ayer') {
      const ayer = new Date(hoy); ayer.setDate(ayer.getDate() - 1);
      return t >= ayer.getTime() && t < hoy.getTime();
    }
    if (rango === 'semana') return t >= hoy.getTime() - 6 * 24 * 60 * 60 * 1000;
    return true;
  };
  const avisosRango = avisos.filter(a => dentroDeRango(a.fecha));
  if (total === 0) {
    return (
      <section className="nov-inicio" aria-label="Alertas" style={{ borderLeft: '6px solid #16a34a' }}>
        <div className="nov-inicio-cabecera">
          <h2>🔔 Alertas</h2>
          <div className="nov-inicio-botones">
            <button type="button" onClick={() => navigate('/alerts')}>Ver alertas</button>
          </div>
        </div>
        <p style={{ color: '#166534', fontWeight: 600, margin: '6px 0' }}>Sin alertas pendientes ✅</p>
      </section>
    );
  }

  return (
    <section className="nov-inicio" aria-label="Alertas" style={{ borderLeft: '6px solid #b91c1c' }}>
      <div className="nov-inicio-cabecera">
        <h2>🔔 Alertas <span style={{ background: '#fee2e2', color: '#991b1b', borderRadius: '10px', padding: '1px 8px', fontSize: '0.8rem' }}>{total}</span></h2>
        <div className="nov-inicio-botones">
          <button type="button" onClick={() => navigate('/alerts')}>Ver alertas ({total})</button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginBottom: '8px' }}>
        <span style={{ fontSize: '12px', color: '#475569', fontWeight: 700, alignSelf: 'center' }}>📅 Avisos:</span>
        {[
          { id: 'hoy', t: 'Hoy' },
          { id: 'ayer', t: 'Ayer' },
          { id: 'semana', t: 'Semana' },
          { id: 'todo', t: 'Todo' },
        ].map(op => (
          <button key={op.id} type="button" onClick={() => setRango(op.id)}
            style={rango === op.id
              ? { background: '#ea580c', color: '#fff', border: 'none', borderRadius: '14px', padding: '3px 10px', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }
              : { background: '#fff', color: '#9a3412', border: '1px solid #fdba74', borderRadius: '14px', padding: '3px 10px', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}>
            {op.t}
          </button>
        ))}
      </div>

      {avisosRango.length === 0 && (
        <p style={{ fontSize: '13px', color: '#64748b', margin: '4px 0 8px' }}>
          Sin avisos de formulario en este rango (📅 {rango === 'hoy' ? 'hoy' : rango === 'ayer' ? 'ayer' : rango === 'semana' ? 'última semana' : 'todo'}).
        </p>
      )}

      {avisosRango.slice(0, MAXIMO).map((a, i) => (
        <div key={`av-${a.formCode}-${i}`} style={{ background: '#fff7ed', border: '1px solid #fdba74', borderRadius: '7px', padding: '4px 8px', marginBottom: '4px' }}>
          <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#9a3412' }}>
            ⚠️ {a.formCode || 'Aviso'}
            {a.fecha && <span style={{ fontWeight: 500, color: '#b45309', marginLeft: '8px' }}>
              {new Date(a.fecha).toLocaleDateString('es-ES')}
            </span>}
          </div>
          <div style={{ fontSize: '0.76rem', color: '#334155', lineHeight: 1.25 }}>{(a.mensaje || '').slice(0, 90)}</div>
        </div>
      ))}

      {recientes.slice(0, avisosRango.length > 0 ? 1 : MAXIMO).map((a, i) => (
        <div key={`${a.formCode}-${i}`} style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '7px', padding: '4px 8px', marginBottom: '4px' }}>
          <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#991b1b' }}>
            {a.formCode || 'Alerta'}
            {a.fecha && <span style={{ fontWeight: 500, color: '#b45309', marginLeft: '8px' }}>
              {new Date(a.fecha).toLocaleDateString('es-ES')}
            </span>}
          </div>
          <div style={{ fontSize: '0.76rem', color: '#334155', lineHeight: 1.25 }}>{(a.mensaje || '').slice(0, 90)}</div>
        </div>
      ))}

      {tipos.length > 0 && (
        <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '4px' }}>
          {tipos.map(t => `${t.tipo}: ${t.cantidad}`).join(' · ')}
        </div>
      )}
    </section>
  );
}
