import { useEffect, useRef, useState } from 'react';
import './DocsSession.css';
import { useAuth } from '../contexts/AuthContext';
import authService from '../services/authService';
import { actualizarPermisosDocs, registrarSesionDocs, resolverAcceso } from '../services/docsPermissions';

export default function DocsSession() {
  const { user } = useAuth();
  const [cuenta, setCuenta] = useState(null);
  const [clave, setClave] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState('');
  const dialogo = useRef(null);

  useEffect(() => {
    const elemento = dialogo.current;
    if (elemento && !elemento.open) elemento.showModal();
  }, [cuenta, user]);

  useEffect(() => {
    const reautenticar = evento => {
      setCuenta(evento.detail);
      setClave('');
      setError('');
    };
    const mostrarAviso = evento => setAviso(evento.detail);
    window.addEventListener('docs:reauth', reautenticar);
    window.addEventListener('docs:aviso', mostrarAviso);
    return () => {
      window.removeEventListener('docs:reauth', reautenticar);
      window.removeEventListener('docs:aviso', mostrarAviso);
    };
  }, []);

  useEffect(() => {
    registrarSesionDocs(user);
    if (!user) return;
    void actualizarPermisosDocs();
    const revalidar = () => {
      if (document.visibilityState === 'visible') void actualizarPermisosDocs();
    };
    window.addEventListener('focus', revalidar);
    document.addEventListener('visibilitychange', revalidar);
    return () => {
      window.removeEventListener('focus', revalidar);
      document.removeEventListener('visibilitychange', revalidar);
    };
  }, [user?.id]);

  const cerrar = autenticado => {
    setCuenta(null);
    setClave('');
    resolverAcceso(autenticado);
  };

  const renovar = async evento => {
    evento.preventDefault();
    setEnviando(true);
    try {
      const resultado = await authService.login(cuenta.username, clave, cuenta.id);
      if (!resultado.success) {
        setError(resultado.error);
        return;
      }
      cerrar(true);
      void actualizarPermisosDocs();
    } finally {
      setEnviando(false);
    }
  };

  return <>
    {aviso && <div className="docs-aviso" role="status">
      {aviso} <button type="button" onClick={() => setAviso('')}>Cerrar</button>
    </div>}
    {cuenta && user && <dialog ref={dialogo} className="docs-session-dialog" aria-labelledby="docs-session-title"
      onCancel={evento => { evento.preventDefault(); if (!enviando) cerrar(false); }}>
      <form onSubmit={renovar}>
        <h2 id="docs-session-title">Renovar sesión</h2>
        <p>Vuelve a autenticarte como <strong>{cuenta.username}</strong> para continuar en esta pantalla.</p>
        <label htmlFor="docs-session-password">Contraseña</label>
        <input id="docs-session-password" autoFocus value={clave} onChange={e => setClave(e.target.value)}
          type="password" autoComplete="current-password" required />
        {error && <p role="alert">{error}</p>}
        <div>
          <button type="button" disabled={enviando} onClick={() => cerrar(false)}>Cancelar</button>
          <button type="submit" disabled={enviando}>{enviando ? 'Validando…' : 'Continuar'}</button>
        </div>
      </form>
    </dialog>}
  </>;
}
