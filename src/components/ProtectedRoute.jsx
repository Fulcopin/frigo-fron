import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { actualizarPermisosDocs, useDocsPermissions } from '../services/docsPermissions';

const ProtectedRoute = ({ children, permiso }) => {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();
  const { modo, puede } = useDocsPermissions();

  if (loading || (isAuthenticated() && modo === 'Pendiente')) {
    return (
      <div style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        minHeight: '100vh',
        fontSize: '2rem'
      }}>
        <div>
          <div className="spinner" style={{
            width: '50px',
            height: '50px',
            border: '4px solid #f3f3f3',
            borderTop: '4px solid #667eea',
            borderRadius: '50%',
            animation: 'spin 1s linear infinite'
          }}></div>
          <p style={{ marginTop: '1rem', color: '#667eea' }}>Cargando...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated()) {
    // Redirigir al login, guardando la ubicación de donde venía
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (permiso && modo === 'NoDisponible') {
    return <section className="docs-session-dialog" role="alert">
      <h1>Permisos no disponibles</h1>
      <button type="button" onClick={() => actualizarPermisosDocs()}>Reintentar</button>
    </section>;
  }

  if (permiso && !puede(permiso)) {
    return <section className="docs-session-dialog" role="alert">
      <h1>Acceso denegado</h1>
      <p>Tu cuenta requiere permiso para abrir esta pantalla.</p>
      <button type="button" onClick={() => window.history.back()}>Volver</button>
    </section>;
  }

  return children;
};

export default ProtectedRoute;
