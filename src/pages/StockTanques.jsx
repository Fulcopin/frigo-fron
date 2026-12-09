import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { API_BASE_URL } from '../apiConfig';
import './StockTanques.css';

/**
 * ⛽ STOCK DE TANQUES (MT-04)
 *
 * Cuánto gas hay, por producto: total de libras, cuántas botellas (# BOTELLA) y
 * cuántos lotes entraron, con el detalle de cada formulario (fecha, número y
 * subtotal) y de cada botella.
 *
 * Cada producto tiene un UMBRAL configurable (inventario de seguridad). El
 * semáforo se pinta según la cercanía a ese umbral:
 *   🟢 óptimo     → por encima del umbral
 *   🟡 atención   → entre el umbral y el 120 % del umbral
 *   🔴 bajo       → por debajo del umbral  → se puede avisar por correo
 */
/**
 * La API serializa con ReferenceHandler.Preserve: las listas llegan como
 * { "$id": "…", "$values": [ … ] }. Sin desenvolverlas, `productos` no era un
 * array y la pantalla reventaba con "productos.reduce is not a function".
 */
const desenvolver = (v) => {
  if (Array.isArray(v)) return v.map(desenvolver);
  if (v && typeof v === 'object') {
    if (Array.isArray(v.$values)) return v.$values.map(desenvolver);
    const out = {};
    Object.entries(v).forEach(([k, x]) => { if (!k.startsWith('$')) out[k] = desenvolver(x); });
    return out;
  }
  return v;
};

/** Diccionario {clave: valor} venga como objeto o como pares [[k, v]]. */
const aObjeto = (v) => {
  if (Array.isArray(v)) {
    const out = {};
    v.forEach(par => {
      if (Array.isArray(par) && par.length >= 2) out[String(par[0])] = par[1];
      else if (par && typeof par === 'object' && 'key' in par) out[String(par.key)] = par.value;
    });
    return out;
  }
  return (v && typeof v === 'object') ? { ...v } : {};
};

export default function StockTanques() {
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [abiertos, setAbiertos] = useState(() => new Set());

  // Configuración editable
  const [umbralGeneral, setUmbralGeneral] = useState('');
  const [umbrales, setUmbrales] = useState({});
  const [emails, setEmails] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [avisando, setAvisando] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE_URL}/StockTanques`);
      if (!res.ok) throw new Error(`No se pudo leer el stock (error ${res.status}).`);
      const data = desenvolver(await res.json());
      setDatos(data);
      const cfg = data.config || {};
      setUmbralGeneral(cfg.umbralGeneral ? String(cfg.umbralGeneral) : '');
      setUmbrales(aObjeto(cfg.umbrales));
      setEmails((Array.isArray(cfg.emails) ? cfg.emails : []).join(', '));
    } catch (e) {
      setError(e.message || 'No se pudo leer el stock.');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const productos = Array.isArray(datos?.productos) ? datos.productos : [];

  const norm = (s) => String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().trim();

  const umbralDe = (producto) => {
    const propio = Number(String(umbrales[norm(producto)] ?? '').replace(',', '.'));
    if (Number.isFinite(propio) && propio > 0) return propio;
    return Number(String(umbralGeneral).replace(',', '.')) || 0;
  };

  /** Semáforo: verde / amarillo / rojo (o gris si no hay umbral). */
  const semaforo = (total, umbral) => {
    if (!umbral) return { clase: 'sin', texto: 'Sin umbral', icono: '⚪' };
    if (total >= umbral * 1.2) return { clase: 'ok', texto: 'Óptimo', icono: '🟢' };
    if (total >= umbral) return { clase: 'atencion', texto: 'Atención', icono: '🟡' };
    return { clase: 'bajo', texto: 'Bajo', icono: '🔴' };
  };

  const totales = useMemo(() => ({
    lbs: productos.reduce((s, p) => s + Number(p.totalLbs || 0), 0),
    consumido: productos.reduce((s, p) => s + Number(p.consumido || 0), 0),
    disponible: productos.reduce((s, p) => s + Number(p.disponible ?? p.totalLbs ?? 0), 0),
    botellas: productos.reduce((s, p) => s + Number(p.botellasCount || 0), 0),
    lotes: productos.reduce((s, p) => s + Number(p.lotesCount || 0), 0),
    bajos: productos.filter(p => {
      const u = umbralDe(p.producto);
      return u > 0 && Number(p.totalLbs || 0) < u;
    }).length,
  }), [productos, umbrales, umbralGeneral]);

  const alternar = (producto) => setAbiertos(prev => {
    const copia = new Set(prev);
    if (copia.has(producto)) copia.delete(producto); else copia.add(producto);
    return copia;
  });

  const guardarConfig = async () => {
    setGuardando(true); setError(''); setAviso('');
    try {
      const cuerpo = {
        umbralGeneral: Number(String(umbralGeneral).replace(',', '.')) || 0,
        umbrales: Object.fromEntries(
          Object.entries(umbrales)
            .map(([k, v]) => [k, Number(String(v).replace(',', '.')) || 0])
            .filter(([, v]) => v > 0)
        ),
        emails: emails.split(/[,;\s]+/).map(e => e.trim()).filter(e => e.includes('@')),
      };
      const res = await fetch(`${API_BASE_URL}/StockTanques/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
      });
      if (!res.ok) throw new Error(`No se pudo guardar la configuración (error ${res.status}).`);
      setAviso('✅ Configuración guardada.');
    } catch (e) {
      setError(e.message || 'No se pudo guardar la configuración.');
    } finally {
      setGuardando(false);
    }
  };

  const enviarAviso = async () => {
    setAvisando(true); setError(''); setAviso('');
    try {
      const res = await fetch(`${API_BASE_URL}/StockTanques/avisar`, { method: 'POST' });
      if (!res.ok) throw new Error(`No se pudo enviar el aviso (error ${res.status}).`);
      const r = await res.json();
      if (!r.emails || r.emails.length === 0) {
        setAviso('⚠️ No hay correos configurados: guardá los correos antes de avisar.');
      } else if (r.productosBajos === 0) {
        setAviso('✅ Ningún producto está por debajo del umbral.');
      } else {
        setAviso(`📧 Aviso enviado a ${r.emails.join(', ')} (${r.enviados} correo(s), ${r.productosBajos} producto(s) bajo el umbral).`);
      }
    } catch (e) {
      setError(e.message || 'No se pudo enviar el aviso.');
    } finally {
      setAvisando(false);
    }
  };

  /** Chips: muestra los primeros N y resume el resto ("+12 más"). */
  const Chips = ({ lista, clase = 'st-chip' }) => {
    const arr = Array.isArray(lista) ? lista : [];
    if (arr.length === 0) return <span className="st-vacio-inline">—</span>;
    const MAX = 8;
    const visibles = arr.slice(0, MAX);
    const resto = arr.length - visibles.length;
    return (
      <div className="st-chips" title={arr.join(', ')}>
        {visibles.map((x, i) => <span key={`${x}-${i}`} className={clase}>{x}</span>)}
        {resto > 0 && <span className="st-chip st-chip-mas" title={arr.join(', ')}>+{resto} más</span>}
      </div>
    );
  };

  const lbs = (n) => Number(n || 0).toLocaleString('es-ES', { maximumFractionDigits: 2 });

  return (
    <div className="st-page">
      <div className="st-head">
        <div>
          <h1>⛽ Stock de Tanques</h1>
          <p className="st-sub">
            Lo que <strong>entra</strong> por el <strong>FOR-MT-10 · Recepción de Tanques de Gas</strong>
            menos lo que <strong>sale</strong> por el <strong>FOR-MT-07 · Control de Consumo Diario</strong>:
            por producto, sus botellas, sus lotes y el detalle de cada formulario.
          </p>
        </div>
        <button className="st-btn" onClick={cargar} disabled={cargando}>
          {cargando ? '⏳' : '🔄'} Actualizar
        </button>
      </div>

      {error && <div className="st-error">⚠️ {error}</div>}
      {aviso && <div className="st-aviso">{aviso}</div>}

      {/* KPIs */}
      <div className="st-kpis">
        <div className="st-kpi"><span className="st-kpi-num">{productos.length}</span><span className="st-kpi-lbl">Productos</span></div>
        <div className="st-kpi"><span className="st-kpi-num">{lbs(totales.lbs)}</span><span className="st-kpi-lbl">Ingresado</span></div>
        <div className="st-kpi"><span className="st-kpi-num">{lbs(totales.consumido)}</span><span className="st-kpi-lbl">Consumido</span></div>
        <div className="st-kpi"><span className="st-kpi-num">{lbs(totales.disponible)}</span><span className="st-kpi-lbl">Disponible</span></div>
        <div className="st-kpi"><span className="st-kpi-num">{totales.botellas}</span><span className="st-kpi-lbl">Botellas</span></div>
        <div className="st-kpi"><span className="st-kpi-num">{totales.lotes}</span><span className="st-kpi-lbl">Lotes</span></div>
        <div className={`st-kpi ${totales.bajos > 0 ? 'st-kpi-alerta' : ''}`}>
          <span className="st-kpi-num">{totales.bajos}</span><span className="st-kpi-lbl">Bajo el umbral</span>
        </div>
      </div>

      {/* Tabla por producto */}
      {cargando ? (
        <p className="st-vacio">Cargando…</p>
      ) : productos.length === 0 ? (
        <p className="st-vacio">📭 Todavía no hay formularios del MT-04 con datos.</p>
      ) : (
        <div className="st-tabla-wrap">
          <table className="st-tabla">
            <thead>
              <tr>
                <th />
                <th>Producto</th>
                <th className="st-r">Ingresado</th>
                <th className="st-r">Consumido</th>
                <th className="st-r">Disponible</th>
                <th className="st-r">Botellas</th>
                <th className="st-r">Lotes</th>
                <th className="st-r">Umbral</th>
                <th>Semáforo</th>
              </tr>
            </thead>
            <tbody>
              {productos.map(p => {
                const umbral = umbralDe(p.producto);
                const sem = semaforo(Number(p.disponible ?? p.totalLbs ?? 0), umbral);
                const abierto = abiertos.has(p.producto);
                return [
                  <tr key={p.producto} className="st-fila" onClick={() => alternar(p.producto)}>
                    <td className="st-caret">{abierto ? '▾' : '▸'}</td>
                    <td><strong>{p.producto}</strong></td>
                    <td className="st-r">
                      {lbs(p.totalLbs)} <span className="st-unidad">{p.unidad || 'lb'}</span>
                    </td>
                    <td className="st-r st-consumido">−{lbs(p.consumido || 0)}</td>
                    <td className="st-r st-peso">
                      {lbs(p.disponible ?? p.totalLbs)} <span className="st-unidad">{p.unidad || 'lb'}</span>
                    </td>
                    <td className="st-r">{p.botellasCount}</td>
                    <td className="st-r">{p.lotesCount}</td>
                    <td className="st-r">
                      <input
                        type="number"
                        className="st-input-umbral"
                        value={umbrales[norm(p.producto)] ?? ''}
                        placeholder={umbralGeneral || '—'}
                        onClick={e => e.stopPropagation()}
                        onChange={e => setUmbrales(prev => ({ ...prev, [norm(p.producto)]: e.target.value }))}
                      />
                    </td>
                    <td><span className={`st-sem st-sem-${sem.clase}`}>{sem.icono} {sem.texto}</span></td>
                  </tr>,
                  abierto && (
                    <tr key={`${p.producto}-detalle`}>
                      <td colSpan={9} className="st-detalle">
                        {(p.detallePorFormulario || []).length === 0 ? (
                          <div className="st-vacio-sm">Sin ingresos registrados.</div>
                        ) : (
                          <table className="st-arbol">
                            <thead>
                              <tr>
                                <th style={{ width: 34 }} />
                                <th>Fecha de ingreso</th>
                                <th>Formulario</th>
                                <th># Botella</th>
                                <th>Lote</th>
                                <th className="st-r">Valor ingreso</th>
                                <th className="st-r">Inventario actual</th>
                              </tr>
                            </thead>
                            <tbody>
                              {(p.detallePorFormulario || []).map(d => {
                                const filas = (p.ingresos || []).filter(x => x.formId === d.formId);
                                return (
                                  <Fragment key={d.formId}>
                                    {/* Cabecera del ingreso: fecha + formulario + SUBTOTAL */}
                                    <tr className="st-arbol-grupo">
                                      <td>▾</td>
                                      <td><strong>📅 {d.fecha ? new Date(d.fecha).toLocaleDateString('es-ES') : '—'}</strong></td>
                                      <td><strong>#{d.formId}</strong></td>
                                      <td colSpan={2}>
                                        <span className="st-arbol-lbl">
                                          Subtotal · {filas.length} lote(s)
                                        </span>
                                      </td>
                                      <td className="st-r st-peso">
                                        {lbs(d.subtotalLbs)} <span className="st-unidad">{p.unidad || 'lb'}</span>
                                      </td>
                                    </tr>

                                    {/* Un renglón por lote de ese ingreso */}
                                    {filas.length === 0 ? (
                                      <tr>
                                        <td />
                                        <td colSpan={5} className="st-vacio-sm">Sin lotes en este formulario.</td>
                                      </tr>
                                    ) : filas.map((f, i) => (
                                      <tr key={`${d.formId}-${i}`} className="st-arbol-fila">
                                        <td />
                                        <td className="st-arbol-guia" />
                                        <td />
                                        <td>{f.botella || '—'}</td>
                                        <td className="st-arbol-lote">{f.lote || f.loteProveedor || '—'}</td>
                                        <td className="st-r">{lbs(f.peso)}</td>
                                        <td className={`st-r ${f.saldoActual === 0 ? 'st-saldo-cero' : 'st-saldo'}`}>
                                          {f.saldoActual === null || f.saldoActual === undefined
                                            ? '—'
                                            : <>{lbs(f.saldoActual)} {f.saldoActual === 0 && <span className="st-agotado">agotado</span>}</>}
                                        </td>
                                      </tr>
                                    ))}
                                  </Fragment>
                                );
                              })}
                            </tbody>
                          </table>
                        )}

                        {/* ⬇ CONSUMOS: lo que salió por el MT-07 */}
                        {(p.consumosPorFormulario || []).length > 0 && (
                          <div style={{ marginTop: '14px' }}>
                            <div className="st-seccion">
                              ⬇ Consumos — FOR-MT-07 · Control de Consumo Diario
                              <span className="st-seccion-total">
                                −{lbs(p.consumido)} {p.unidad || 'lb'}
                              </span>
                            </div>
                            <table className="st-arbol">
                              <thead>
                                <tr>
                                  <th style={{ width: 34 }} />
                                  <th>Fecha</th>
                                  <th>Formulario</th>
                                  <th>Lotes consumidos</th>
                                  <th className="st-r">Consumo</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(p.consumosPorFormulario || []).map(c => (
                                  <tr key={`c-${c.formId}`} className="st-arbol-grupo st-consumo-fila">
                                    <td>▾</td>
                                    <td>{c.fecha ? new Date(c.fecha).toLocaleDateString('es-ES') : '—'}</td>
                                    <td>#{c.formId}</td>
                                    <td className="st-chips">
                                      {(c.lotes || []).map(l => <span key={l} className="st-chip st-chip-lote">{l}</span>)}
                                    </td>
                                    <td className="st-r st-consumido">−{lbs(c.subtotalLbs)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Configuración: umbrales y correos */}
      <div className="st-config">
        <h2>⚙️ Umbral de aviso (inventario de seguridad)</h2>
        <p className="st-sub">
          Si el total del producto queda por debajo del umbral, el semáforo se pone en
          <span className="st-sem st-sem-bajo">🔴 Bajo</span> y se puede avisar por correo.
          El umbral de cada producto pisa al general.
        </p>
        <div className="st-config-grid">
          <label>
            Umbral general (lb)
            <input type="number" value={umbralGeneral} onChange={e => setUmbralGeneral(e.target.value)} placeholder="Ej: 5000" />
          </label>
          <label className="st-config-emails">
            Correos para el aviso (separados por coma)
            <input type="text" value={emails} onChange={e => setEmails(e.target.value)} placeholder="jefe@frigolab.com, calidad@frigolab.com" />
          </label>
        </div>
        <div className="st-config-acciones">
          <button className="st-btn st-btn-primario" onClick={guardarConfig} disabled={guardando}>
            {guardando ? '⏳ Guardando…' : '💾 Guardar umbrales y correos'}
          </button>
          <button className="st-btn" onClick={enviarAviso} disabled={avisando}>
            {avisando ? '⏳ Enviando…' : '📧 Enviar aviso ahora'}
          </button>
        </div>
      </div>
    </div>
  );
}
