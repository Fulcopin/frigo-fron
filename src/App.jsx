import { useState, useEffect } from "react"
import { BrowserRouter as Router, Routes, Route, Link, useLocation, useNavigate, Navigate } from "react-router-dom"
import { AuthProvider, useAuth } from "./contexts/AuthContext"
import Login from "./pages/Login"
import ProtectedRoute from "./components/ProtectedRoute"
import DocsSession from "./components/DocsSession"
import { useDocsPermissions } from "./services/docsPermissions"
import UserInfo from "./components/UserInfo"
import SessionTimer from "./components/SessionTimer"
import ErrorBoundary from "./components/ErrorBoundary"
import authService from "./services/authService"
import Home from "./pages/Home"
import CreateTemplate from "./pages/CreateTemplate"
import EditTemplate from "./pages/EditTemplate"
import FillForm from "./pages/FillForm"
import EditFilledForm from "./pages/EditFilledForm"
import FormulariosHoy from "./pages/FormulariosHoy";
import ViewForms from "./pages/ViewForms"
import ManageTemplates from './pages/ManageTemplates';
import DailyForms from './pages/DailyForms';
import ERPDashboard from "./pages/ERPDashboard";
import SignatureManagement from "./pages/SignatureManagement";
import AuditSignatures from "./pages/AuditSignatures";
import MySignature from "./pages/MySignature";
import AlertManagement from "./pages/AlertManagement";
import ConsumptionDashboard from "./pages/ConsumptionDashboard";
import Indicadores from "./pages/Indicadores";
import SessionHistory from "./pages/SessionHistory";
import MyDrafts from "./pages/MyDrafts";
import DocumentRegistry from "./pages/DocumentRegistry";
import SeedBPMTemplates from "./pages/SeedBPMTemplates";
import TrazabilidadConfig from "./pages/TrazabilidadConfig";
import TrazabilidadBusqueda from "./pages/TrazabilidadBusqueda";
import MassBalanceForm from "./pages/MassBalanceForm"
import LotesInventario from "./pages/LotesInventario"
import Kardex from "./pages/Kardex"
import StockTanques from "./pages/StockTanques"
import ClasificacionProduccion from "./pages/ClasificacionProduccion"
import ResumenLotes from "./pages/ResumenLotes"
import ProductionPlanForm from "./pages/ProductionPlanForm"
import RegistroPersonal from "./pages/RegistroPersonal"
import PersonalDashboard from "./pages/PersonalDashboard"
import OperacionesPersonal from "./pages/OperacionesPersonal"
import RecorridoProductivo from "./pages/RecorridoProductivo"
import FrigoVoice from "./components/FrigoVoice"
import DiagnosticoPlantillas from "./pages/DiagnosticoPlantillas"
import "./App.css"
import ReportarCambio from './pages/ReportarCambio';
import Novedades from './pages/Novedades';
import Cumplimiento from './pages/Cumplimiento';
import ActividadesProceso from './pages/ActividadesProceso';
import { sincronizarActividades } from './utils/actividadesProceso';
import { API_BASE_URL } from './apiConfig';
import NovedadesBoton from './components/NovedadesBoton';
import AlertasBoton from './components/AlertasBoton';

function VozDocs() {
  const { isAuthenticated } = useAuth();
  const { puede } = useDocsPermissions();
  return isAuthenticated() && puede('voz.usar') ? <FrigoVoice /> : null;
}

function Navigation() {
  const location = useLocation()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const { logout, isAuthenticated } = useAuth()
  const navigate = useNavigate()
  const { puede } = useDocsPermissions()
  
  const currentUser = authService.getCurrentUser()
  const userRole = currentUser?.rol || ''

  const isActive = (path) => location.pathname === path

  const handleLogout = () => {
    if (globalThis.confirm('¿Estás seguro de que deseas cerrar sesión?')) {
      logout()
    }
  }

  const handleNavClick = () => {
    setSidebarOpen(false)
  }

  if (!isAuthenticated()) {
    return null
  }


  const navLinks = [
    { to: "/", icon: "🏠", label: "Inicio", show: puede('inicio.ver') },
    { to: "/novedades", icon: "📢", label: "Novedades", show: puede('novedades.ver') },
    { to: "/cumplimiento", icon: "📋", label: "Control de cumplimiento", show: puede('cumplimiento.ver') },
    { to: "/actividades", icon: "🏭", label: "Actividades de proceso", show: puede('actividades.ver') },
    { to: "/recorrido-productivo", icon: "🧭", label: "Recorrido productivo", show: puede('recorrido.ver') },
    { to: "/fill-form", icon: "📝", label: "Llenar Formulario", show: puede('formularios.llenar') },
      { to: "/my-drafts", icon: "📋", label: "Mis Borradores", show: puede('borradores.ver') },
    { to: "/view-forms", icon: "👁️", label: "Ver Formularios", show: puede('formularios.ver') },
    { to: "/hoy", icon: "📅", label: "Formularios de Hoy", show: puede('formularios.ver') },
    { divider: true, label: "Plantillas", show: puede('plantillas.ver') || puede('plantillas.crear') },
    { to: "/create-template", icon: "➕", label: "Crear Plantilla", show: puede('plantillas.crear') },
    { to: "/manage-templates", icon: "⚙️", label: "Administrar Plantillas", show: puede('plantillas.ver') },
    { divider: true, label: "Firmas", show: true },
    { to: "/signatures", icon: "✍️", label: "Firmas Pendientes", show: puede('firmas.ver') },
    { to: "/audit-signatures", icon: "📑", label: "Auditoría de Fechas", show: puede('firmas.auditoria') },
    { to: "/signatures?tab=timing", icon: "⏱️", label: "Tiempos y Rechazos", show: false }, // Oculto por solicitud
    { to: "/my-signature", icon: "🖊️", label: "Mi Firma", show: puede('firmas.personal') },
      { divider: true, label: "Administración", show: ['erp.ver', 'lotes.resumen_menu', 'alertas.ver', 'consumos.ver', 'indicadores.ver'].some(puede) },
    { to: "/dashboard-erp", icon: "📊", label: "Descargar Datos", show: puede('erp.ver') },
    { to: "/resumen-lotes", icon: "📦", label: "Resumen de Lotes", show: puede('lotes.resumen') && puede('lotes.resumen_menu') },
    { to: "/alerts", icon: "🔔", label: "Alertas", show: puede('alertas.ver') },
    { to: "/consumptions", icon: "📊", label: "Consumos", show: puede('consumos.ver') },
    { to: "/indicadores", icon: "📈", label: "Indicadores", show: puede('indicadores.ver') },
    { to: "/session-history", icon: "⏱️", label: "Tiempos", show: false }, // Oculto por solicitud
    { divider: true, label: "Documentos", show: true },
    { to: "/document-registry", icon: "📄", label: "Lista de Documentos", show: puede('documentos.ver') },
    { to: "/seed-bpm-templates", icon: "🧤", label: "Crear Plantillas BPM", show: puede('plantillas.bpm') },
    { divider: true, label: "Trazabilidad", show: true },
    { to: "/trazabilidad", icon: "🔍", label: "Consultar Trazabilidad", show: false }, // Oculto en sidebar, accesible en Home
    { to: "/trazabilidad-config", icon: "🔗", label: "Config. Trazabilidad", show: puede('trazabilidad.configurar') },
    { to: "/mass-balance", icon: "⚖️", label: "Balance de Masas", show: puede('balance.ver') },
    { to: "/lotes-inventario", icon: "📦", label: "Inventario de Lotes", show: puede('lotes.ver') },
    { to: "/kardex", icon: "📒", label: "Kardex y Costos", show: puede('costos.ver') },
    { to: "/stock-tanques", icon: "⛽", label: "Stock de Tanques", show: true },
    { to: "/clasificacion-produccion", icon: "🏷️", label: "Clasificación Producción", show: puede('clasificacion.ver') },
    { to: "/production-plan", icon: "📊", label: "Comparativo Plan", show: puede('plan.ver') },
    { divider: true, label: "Personal", show: true },
    { to: "/registro-personal", icon: "👥", label: "Registro de Personal", show: puede('personal.ver') },
    { to: "/personal-indicadores", icon: "📈", label: "Indicadores de Personal", show: puede('personal.indicadores') },
    { to: "/operaciones-personal", icon: "🧮", label: "Operaciones de Personal", show: puede('personal.ver') },
  ]

  return (
    <>
      {/* ===== OVERLAY ===== */}
      {sidebarOpen && (
        <div className="sidebar-overlay" onClick={() => setSidebarOpen(false)} />
      )}

      {/* ===== BARRA SUPERIOR FIJA ===== */}
      <header className="topbar">
        <div className="topbar-left">
          <button 
            className="topbar-menu-btn"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            title="Abrir menú"
          >
            <span className="menu-icon">
              <span /><span /><span />
            </span>
            <span className="menu-text">Menú</span>
          </button>
          <div className="topbar-brand">
            <span className="topbar-logo">🐟</span>
            <span className="topbar-title">Frigolab Docs</span>
          </div>
        </div>
        <div className="topbar-center">
          <span className="topbar-page">{getPageName(location.pathname)}</span>
        </div>
        <div className="topbar-right">
          {puede('inicio.ver') && <button
            onClick={() => navigate('/')} 
            style={{ background: '#3b82f6', color: 'white', border: 'none', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '13px', marginRight: '10px', display: 'flex', alignItems: 'center', gap: '5px' }}
            title="Ir al Inicio"
          >
            🏠 Inicio
          </button>}
          {puede('trazabilidad.ver') && <button
            onClick={() => navigate('/trazabilidad')} 
            style={{ background: '#0ea5e9', color: 'white', border: 'none', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold', fontSize: '13px', marginRight: '10px', display: 'flex', alignItems: 'center', gap: '5px' }}
            title="Buscar Lotes Rápido"
          >
            🔍 Trazabilidad
          </button>}
          {puede('novedades.ver') && <NovedadesBoton />}
          {puede('alertas.ver') && <AlertasBoton />}
          <SessionTimer />
          <UserInfo />
          <button onClick={handleLogout} className="topbar-logout" title="Cerrar sesión">
            🚪
          </button>
        </div>
      </header>

      {/* ===== SIDEBAR LATERAL ===== */}
      <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <span className="sidebar-logo">🐟</span>
            <div>
              <h2 className="sidebar-title">Frigolab Docs</h2>
              <p className="sidebar-subtitle">Frigolab "San Mateo"</p>
            </div>
          </div>
          <button className="sidebar-close-btn" onClick={() => setSidebarOpen(false)} title="Cerrar menú">
            ✕
          </button>
        </div>

        <nav className="sidebar-nav">
          {navLinks.filter(l => l.show).map((link, i) => {
            if (link.divider) {
              return <div key={`div-${i}`} className="sidebar-divider">{link.label}</div>
            }
            return (
              <Link
                key={link.to}
                to={link.to}
                className={`sidebar-link ${isActive(link.to) ? 'sidebar-link-active' : ''}`}
                onClick={handleNavClick}
              >
                <span className="sidebar-link-icon">{link.icon}</span>
                <span className="sidebar-link-text">{link.label}</span>
              </Link>
            )
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user-info">
            <span className="sidebar-user-name">{currentUser?.nombre || 'Usuario'}</span>
            <span className="sidebar-user-role">{userRole?.toUpperCase()}</span>
          </div>
          <button onClick={handleLogout} className="sidebar-logout" title="Cerrar sesión">
            🚪 Cerrar sesión
          </button>
        </div>
      </aside>
    </>
  )
}

// Función auxiliar para obtener el nombre de la página actual
function getPageName(pathname) {
  const routes = {
    '/': 'Inicio',
    '/novedades': 'Novedades',
    '/cumplimiento': 'Control de cumplimiento',
    '/actividades': 'Actividades de proceso',
    '/recorrido-productivo': 'Recorrido productivo',
    '/create-template': 'Crear Plantilla',
    '/fill-form': 'Llenar Formulario',
    '/manage-templates': 'Administrar Plantillas',
    '/view-forms': 'Ver Formularios',
    '/hoy': 'Formularios de Hoy',
    '/daily-forms': 'Formularios por Fecha',
    '/signatures': 'Gestión de Firmas',
    '/audit-signatures': 'Auditoría de Fechas de Firma',
      '/my-signature': 'Mi Firma Personal',
    '/alerts': 'Gestión de Alertas',
      
    '/dashboard-erp': 'Dashboard ERP',
    '/resumen-lotes': 'Resumen de Lotes',
    '/consumption-dashboard': 'Dashboard de Consumos',
    '/indicadores': 'Indicadores',
    '/session-history': 'Registro de Tiempos',
    '/my-drafts': 'Mis Borradores',
    '/document-registry': 'Documentos Registrados',
    '/seed-bpm-templates': 'Crear Plantillas BPM',
    '/trazabilidad': 'Trazabilidad de Lotes',
    '/trazabilidad-config': 'Configuración de Trazabilidad',
    '/mass-balance': 'Balance de Masas',
    '/lotes-inventario': 'Inventario de Lotes',
    '/kardex': 'Kardex y Costos',
    '/stock-tanques': 'Stock de Tanques (MT-04)',
    '/clasificacion-produccion': 'Clasificación de Producción',
    '/production-plan': 'Comparativo Plan Producción',
    '/registro-personal': 'Registro de Personal',
    '/personal-indicadores': 'Indicadores de Personal',
    '/operaciones-personal': 'Operaciones de Personal',
  }
  
  // Para rutas dinámicas como /edit-template/:id
  if (pathname.includes('/edit-template')) return 'Editar Plantilla'
  if (pathname.includes('/edit-filled-form')) return 'Editar Formulario'
  if (pathname.includes('/view-form')) return 'Ver Formulario'
  if (pathname.includes('/diagnostico-plantillas')) return 'Diagnóstico de Inventario'
  return routes[pathname] || 'Sistema de Formularios'
}

function App() {
  // 🏭 Catálogo de actividades desde la base (tabla ActividadesProceso).
  //    Si la base no responde, se sigue con el catálogo de respaldo que
  //    trae el propio archivo, para no dejar los combos vacíos en planta.
  useEffect(() => { sincronizarActividades(API_BASE_URL); }, []);

  return (
    <AuthProvider>
      <Router>
        <div className="app">
          <Navigation />
          <DocsSession />
          <VozDocs />
          <main className="main-content">
            <Routes>
              <Route path="/login" element={<Login />} />
              {/* 📢 Novedades: todos leen; el administrador publica. Las
                  pendientes también aparecen solas antes de cualquier pantalla
                  (NovedadesGate, dentro de ProtectedRoute y RoleBasedRoute). */}
              {/* 📋 Cuadro de control: qué registros se llenaron y cuáles
                  están firmados por todos. Reemplaza el Excel de Calidad. */}
              {/* 🏭 Catálogo de actividades: antes estaba dentro del código. */}
              <Route path="/actividades" element={
                <ProtectedRoute permiso="actividades.ver">
                  <ErrorBoundary>
                    <ActividadesProceso />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />
              <Route path="/cumplimiento" element={
                <ProtectedRoute permiso="cumplimiento.ver">
                  <ErrorBoundary>
                    <Cumplimiento />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />
              <Route path="/novedades" element={
                <ProtectedRoute permiso="novedades.ver">
                  <ErrorBoundary>
                    <Novedades />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />
              
              {/* Rutas protegidas */}
              {/* Inicio - Acceso para todos los roles autenticados */}
              <Route path="/" element={
                <ProtectedRoute permiso="inicio.ver">
                  <Home />
                </ProtectedRoute>
              } />
              
              {/* Crear Plantilla - Solo Admin y Supervisor */}
              <Route path="/create-template" element={
                <ProtectedRoute permiso="plantillas.crear">
                  <CreateTemplate />
                </ProtectedRoute>
              } />
              
              {/* Editar Plantilla - Solo Admin y Supervisor */}
              <Route path="/edit-template/:id" element={
                <ProtectedRoute permiso="plantillas.editar">
                  <EditTemplate />
                </ProtectedRoute>
              } />
              {/* Diagnóstico de configuración de inventario - Solo Admin y Supervisor */}
              {/* 📝 Reportar un cambio: cualquiera del equipo puede pedir un
                  ajuste. No lleva restricción de rol a propósito — el operario
                  que encuentra el problema suele ser el que menos permisos
                  tiene. */}
              <Route path="/reportar-cambio" element={
                <ProtectedRoute permiso="mensajes.crear">
                  <ReportarCambio />
                </ProtectedRoute>
              } />

              <Route path="/diagnostico-plantillas" element={
                <ProtectedRoute permiso="plantillas.diagnostico">
                  <DiagnosticoPlantillas />
                </ProtectedRoute>
              } />
              {/* Llenar Formulario - Acceso para todos los roles */}
              <Route path="/fill-form" element={
                <ProtectedRoute permiso="formularios.llenar">
                  <ErrorBoundary>
                    <FillForm />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />

              {/* 🗑️ Tickets: módulo eliminado. Redirige al inicio para no romper enlaces viejos. */}
              <Route path="/tickets" element={<Navigate to="/" replace />} />

              {/* Mis Borradores - Acceso para todos los roles */}
              <Route path="/my-drafts" element={
                <ProtectedRoute permiso="borradores.ver">
                  <MyDrafts />
                </ProtectedRoute>
              } />
              
              {/* Editar Formulario Lleno - Acceso para todos los roles */}
              <Route path="/edit-filled-form/:id" element={
                <ProtectedRoute permiso="formularios.editar">
                  <ErrorBoundary>
                    <EditFilledForm />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />
              
              {/* Ver Formularios - Acceso para todos los roles */}
              <Route path="/view-forms" element={
                <ProtectedRoute permiso="formularios.ver">
                  <ErrorBoundary>
                    <ViewForms />

                  </ErrorBoundary>
                </ProtectedRoute>
              } />

              {/* Formularios de Hoy - para el administrador */}
              <Route path="/hoy" element={
                <ProtectedRoute permiso="formularios.ver">
                  <ErrorBoundary>
                    <FormulariosHoy />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />
              
              {/* Administrar Plantillas - Solo Admin y Supervisor */}
              <Route path="/manage-templates" element={
                <ProtectedRoute permiso="plantillas.ver">
                  <ManageTemplates />
                </ProtectedRoute>
              } />
              
              {/* Formularios por Fecha - Solo Admin y Supervisor */}
              <Route path="/daily-forms" element={
                <ProtectedRoute permiso="formularios.diarios">
                  <DailyForms />
                </ProtectedRoute>
              } />
              
              {/* Dashboard ERP - Solo Admin y Supervisor */}
              <Route path="/dashboard-erp" element={
                <ProtectedRoute permiso="erp.ver">
                  <ERPDashboard />
                </ProtectedRoute>
              } />
              
              {/* NUEVAS RUTAS */}
              {/* Gestión de Firmas - Acceso para todos los roles */}
              <Route path="/signatures" element={
                <ProtectedRoute permiso="firmas.ver">
                  <SignatureManagement />
                </ProtectedRoute>
              } />
              
              {/* Auditoría de Firmas - Solo Admin y Supervisor */}
              <Route path="/audit-signatures" element={
                <ProtectedRoute permiso="firmas.auditoria">
                  <AuditSignatures />
                </ProtectedRoute>
              } />
              
              {/* 🗑️ Catálogo de Firmas: se quitó del menú y del sistema.
                  Queda el redirect para que un enlace viejo no rompa la pantalla. */}
              <Route path="/catalogo-firmas" element={<Navigate to="/signatures" replace />} />
              
              {/* Mi Firma Personal - Acceso para todos los roles */}
              <Route path="/my-signature" element={
                <ProtectedRoute permiso="firmas.personal">
                  <MySignature />
                </ProtectedRoute>
              } />
              
              {/* Gestión de Alertas - Solo Admin y Supervisor */}
              <Route path="/alerts" element={
                <ProtectedRoute permiso="alertas.ver">
                  <AlertManagement />
                </ProtectedRoute>
              } />
              
              {/* Dashboard de Consumos - Solo Admin y Supervisor */}
              <Route path="/consumptions" element={
                <ProtectedRoute permiso="consumos.ver">
                  <ConsumptionDashboard />
                </ProtectedRoute>
              } />

              {/* Indicadores - Solo Admin y Supervisor */}
              <Route path="/indicadores" element={
                <ProtectedRoute permiso="indicadores.ver">
                  <Indicadores />
                </ProtectedRoute>
              } />

              {/* Registro de Personal - Acceso para todos los roles */}
              <Route path="/registro-personal" element={
                <ProtectedRoute permiso="personal.ver">
                  <ErrorBoundary>
                    <RegistroPersonal />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />

              {/* Indicadores de Personal - Admin, Supervisor y Costos (aviso de borradores) */}
              <Route path="/personal-indicadores" element={
                <ProtectedRoute permiso="personal.indicadores">
                  <PersonalDashboard />
                </ProtectedRoute>
              } />

              {/* 🧮 Operaciones de Personal - columnas, operaciones y procesos */}
              <Route path="/operaciones-personal" element={
                <ProtectedRoute permiso="personal.ver">
                  <ErrorBoundary>
                    <OperacionesPersonal />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />
              
              {/* Registro de Tiempos - Solo Admin y Supervisor */}
              <Route path="/session-history" element={
                <ProtectedRoute permiso="sesiones.ver">
                  <SessionHistory />
                </ProtectedRoute>
              } />
              
              {/* Lista de Documentos Registrados - Acceso para todos */}
              <Route path="/document-registry" element={
                <ProtectedRoute permiso="documentos.ver">
                  <DocumentRegistry />
                </ProtectedRoute>
              } />
              
              {/* Crear Plantillas BPM - Solo Admin y Supervisor */}
              <Route path="/seed-bpm-templates" element={
                <ProtectedRoute permiso="plantillas.bpm">
                  <SeedBPMTemplates />
                </ProtectedRoute>
              } />

              {/* Consulta de Trazabilidad - Acceso para todos */}
              <Route path="/trazabilidad" element={
                <ProtectedRoute permiso="trazabilidad.ver">
                  <TrazabilidadBusqueda />
                </ProtectedRoute>
              } />

              {/* Configuración de Trazabilidad - Solo Admin y Supervisor */}
              <Route path="/trazabilidad-config" element={
                <ProtectedRoute permiso="trazabilidad.configurar">
                  <TrazabilidadConfig />
                </ProtectedRoute>
              } />

              {/* Balance de Masas - Acceso para todos */}
              <Route path="/mass-balance" element={
                <ProtectedRoute permiso="balance.ver">
                  <MassBalanceForm />
                </ProtectedRoute>
              } />

              {/* Inventario de Lotes - Acceso para todos */}
              {/* Resumen de lotes: los pesos de todos los formularios, sumados por lote */}
              <Route path="/resumen-lotes" element={
                <ProtectedRoute permiso="lotes.resumen">
                  <ErrorBoundary>
                    <ResumenLotes />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />

              <Route path="/lotes-inventario" element={
                <ProtectedRoute permiso="lotes.ver">
                  <ErrorBoundary>
                    <LotesInventario />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />

              {/* Kardex valorizado de productos - Acceso para todos (editar costos: admin/costos) */}
              <Route path="/kardex" element={
                <ProtectedRoute permiso="costos.ver">
                  <ErrorBoundary>
                    <Kardex />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />

              {/* Stock de Tanques (MT-04) - acceso para todos */}
              <Route path="/stock-tanques" element={
                <ProtectedRoute>
                  <ErrorBoundary>
                    <StockTanques />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />

              {/* Clasificación de Producción (PD-04) - Acceso para todos */}
              <Route path="/clasificacion-produccion" element={
                <ProtectedRoute permiso="clasificacion.ver">
                  <ErrorBoundary>
                    <ClasificacionProduccion />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />

              {/* Recorrido productivo - etapas del proceso, acceso para todos */}
              <Route path="/recorrido-productivo" element={
                <ProtectedRoute permiso="recorrido.ver">
                  <ErrorBoundary>
                    <RecorridoProductivo />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />

              {/* Comparativo Plan Producción - Acceso para todos */}
              <Route path="/production-plan" element={
                <ProtectedRoute permiso="plan.ver">
                  <ErrorBoundary>
                    <ProductionPlanForm />
                  </ErrorBoundary>
                </ProtectedRoute>
              } />
            </Routes>
          </main>
        </div>
      </Router>
    </AuthProvider>
  )
}

export default App