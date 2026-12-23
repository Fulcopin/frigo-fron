import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE_URL } from '../apiConfig';

/**
 * 🔔 Botón de la barra superior con la cantidad de alertas sin leer.
 * Pide solo el resumen (pocos bytes), no las alertas completas.
 */
export default function AlertasBoton() {
  const navigate = useNavigate();
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let vigente = true;
    const actualizar = async () => {
      try {
        const token = localStorage.getItem('fishcort_token') || localStorage.getItem('token');
        const res = await fetch(`${API_BASE_URL}/Alerts/resumen`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) return;
        const data = await res.json();
        if (vigente) setTotal(Number(data?.total || 0));
      } catch { /* silencioso: no es crítico */ }
    };
    actualizar();
    const reloj = setInterval(actualizar, 2 * 60 * 1000);
    return () => { vigente = false; clearInterval(reloj); };
  }, []);

  return (
    <button
      type="button"
      onClick={() => navigate('/alerts')}
      className="nov-boton-barra"
      style={total > 0 ? { background: '#b91c1c', color: '#fff', border: 'none', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontWeight: 700, fontSize: '13px', marginRight: '10px', display: 'flex', alignItems: 'center', gap: '6px' } : { marginRight: '10px' }}
      title={total > 0 ? `${total} alerta(s) sin leer` : 'Alertas'}
    >
      🔔 Alertas
      {total > 0 && (
        <span style={{ background: '#fff', color: '#b91c1c', borderRadius: '10px', padding: '0 6px', fontSize: '11px', fontWeight: 800 }}>
          {total}
        </span>
      )}
    </button>
  );
}
