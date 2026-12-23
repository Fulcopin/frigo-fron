"use client"

import { useNavigate } from "react-router-dom"
import ScrollButton from "../components/ScrollButton"
import NovedadesInicio from "../components/NovedadesInicio"
import AlertasInicio from "../components/AlertasInicio"
import "./Home.css"
import { useDocsPermissions } from "../services/docsPermissions"

// La pantalla quedó solo con los accesos principales. Con las tarjetas de
// estadísticas y el acceso rápido se fue también la consulta que las
// alimentaba, que pedía las plantillas y todos los formularios en cada visita
// para mostrar dos números.

function Home() {
  const navigate = useNavigate();
  const { modo, puede } = useDocsPermissions();

  return (
    <div className="home">
      <div className="hero">
        <h1>🏠 Panel de Control - Frigolab</h1>
        <p>Elegí a dónde querés ir</p>
      </div>

      {/* 📢 Novedades de la administración (el admin publica desde aquí) */}
      {/* Novedades y Alertas: dos recuadros separados en el inicio */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '14px', alignItems: 'start' }}>
        {puede('novedades.ver') && <NovedadesInicio />}
        {puede('alertas.ver') && <AlertasInicio />}
      </div>

      {/* 🎯 ACCIONES PRINCIPALES */}
      <div className="main-actions">
        <h2>🎯 Acciones Principales</h2>
        <div className="actions-grid">
          {(modo !== 'Enforce' || puede('plantillas.ver')) && <div className="action-card" onClick={() => navigate('/manage-templates')}>
            <div className="action-icon">📋</div>
            <h3>Gestionar Plantillas</h3>
            <p>Crear, editar o eliminar plantillas de formularios</p>
          </div>}
          {(modo !== 'Enforce' || puede('formularios.llenar')) && <div className="action-card" onClick={() => navigate('/fill-form')}>
            <div className="action-icon">✍️</div>
            <h3>Llenar Formulario</h3>
            <p>Completar un nuevo formulario desde cualquier plantilla</p>
          </div>}
          {(modo !== 'Enforce' || puede('formularios.ver')) && <div className="action-card" onClick={() => navigate('/view-forms')}>
            <div className="action-icon">📚</div>
            <h3>Ver Historial</h3>
            <p>Consultar, exportar y analizar formularios guardados</p>
          </div>}
          {(modo !== 'Enforce' || puede('alertas.ver')) && <div className="action-card" onClick={() => navigate('/alerts')}>
            <div className="action-icon">🔔</div>
            <h3>Gestión de Alertas</h3>
            <p>Configura recordatorios y monitorea firmas pendientes</p>
          </div>}
          {(modo !== 'Enforce' || puede('trazabilidad.ver')) && <div className="action-card" onClick={() => navigate('/trazabilidad')}>
            <div className="action-icon">🔍</div>
            <h3>Consultar Trazabilidad</h3>
            <p>Busca formularios por lote o rango de fecha rápidamente</p>
          </div>}

          {/* 📝 Va en el Inicio y sin restricción de rol a propósito: el que
              encuentra el problema suele ser el operario, y si tiene que
              buscarlo en un menú no lo reporta. */}
          {(modo !== 'Enforce' || puede('novedades.ver')) && <div className="action-card" onClick={() => navigate('/novedades')}>
            <div className="action-icon">📢</div>
            <h3>Novedades</h3>
            <p>Avisos importantes de la administración para todo el personal</p>
          </div>}
          {(modo !== 'Enforce' || puede('mensajes.crear')) && <div className="action-card" onClick={() => navigate('/reportar-cambio')}>
            <div className="action-icon">📝</div>
            <h3>Reportar un Cambio</h3>
            <p>Pedí un ajuste o contá algo que no funciona. Seguí la respuesta acá mismo</p>
          </div>}
        </div>
      </div>

      {/* 🔼🔽 Botones de scroll */}
      <ScrollButton />
    </div>
  )
}

export default Home