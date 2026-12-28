import { useDocsPermissions } from '../services/docsPermissions';
import { docsFetch as fetch } from '../services/docsPermissions';
import { useState, useEffect } from 'react';
import authService from '../services/authService';
import { fetchUsers, findUserByName } from '../services/userService';
import { Link } from 'react-router-dom';
import { API_BASE_URL, API_EXTERNAL_BASE_URL } from '../apiConfig';
import './AlertManagement.css';
import AlertasPorPlantilla from '../components/AlertasPorPlantilla';

// 🔧 Configuración por defecto guardada en localStorage hasta que el backend esté listo
const ALERT_CONFIG_KEY = 'frigolab_alert_config';
const ALERT_HISTORY_KEY = 'frigolab_alert_history';
const ALERTAS_POR_PAGINA = 50;

const DEFAULT_CONFIG = {
  enableMissingFormAlerts: true,
  enableSignatureAlerts: true,
  enableTemplateChangeAlerts: false,
  dailyCheckTime: '18:00',
  signatureAlertDelay: 24,
  lockThresholdHours: 36,
  missingFormRecipients: [],
  signatureRecipients: [],
  templateChangeRecipients: [],
  senderEmail: '',
  senderPassword: '',
  senderName: 'Frigolab Alertas',
  // 📧 Resumen de cumplimiento cada X horas
  enableResumenCumplimiento: false,
  resumenCadaHoras: 10,
  resumenDiasAtras: 7,
  resumenIncluirFinDeSemana: true,
  resumenAResponsables: true,
  resumenRecipients: [],
  smtpServer: 'smtp.gmail.com',
  smtpPort: 587,
};

export default function AlertManagement() {
  const [activeAlerts, setActiveAlerts] = useState([]);
  const [alertHistory, setAlertHistory] = useState([]);
  const [alertConfig, setAlertConfig] = useState(null);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('active');
  // Admin/Supervisor ven TODAS las alertas activas del sistema. Antes la
  // pantalla filtraba por el correo del que estaba logueado y, como solo
  // entra admin/supervisor, parecía que no había ninguna.
  const [verTodas, setVerTodas] = useState(true);
  // Rango de fechas para la lista: por defecto el ÚLTIMO DÍA (hoy y ayer)
  const [rangoAlertas, setRangoAlertas] = useState('dia');
  const [paginaAlerta, setPaginaAlerta] = useState(1);
  const [testEmail, setTestEmail] = useState('');
  const [configSaved, setConfigSaved] = useState(false);
  const [enviandoResumen, setEnviandoResumen] = useState(false);
  const [loadingFirmantes, setLoadingFirmantes] = useState(false);
  const [triggeringSummary, setTriggeringSummary] = useState(false);

  const currentUser = authService.getCurrentUser();
  const { puede } = useDocsPermissions();
  const isSGI = puede('alertas.editar');

  useEffect(() => {
    loadData();
  }, []);

  // 🔐 Obtener token de la API externa
  const getExternalToken = async () => {
    try {
      const response = await fetch(`${API_EXTERNAL_BASE_URL}/Auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ username: "l-admin", password: "Infor-Web001" }),
      });
      if (!response.ok) throw new Error('Auth failed');
      const data = await response.json();
      return data.token || data.accessToken || data;
    } catch (error) {
      console.error('Error obteniendo token externo:', error);
      return null;
    }
  };

  // 📥 Cargar emails de usuarios firmantes desde los formularios llenos
  const loadEmailsFromFirmantes = async (targetField) => {
    try {
      setLoadingFirmantes(true);

      // 1. Obtener todos los formularios llenos
      const formsResponse = await fetch(`${API_BASE_URL}/FilledForms`);
      if (!formsResponse.ok) throw new Error('No se pudieron cargar los formularios');
      let formsData = await formsResponse.json();
      formsData = Array.isArray(formsData) ? formsData : formsData.$values || [];

      // 2. Extraer nombres únicos de firmasData de todos los formularios
      const nombresUnicos = new Set();
      formsData.forEach(form => {
        let firmasData = form.firmasData;
        if (!firmasData) return;
        if (typeof firmasData === 'string') {
          try { firmasData = JSON.parse(firmasData); } catch { return; }
        }
        // firmasData es { "Puesto": { nombre, fecha, firma } }
        Object.values(firmasData).forEach(firmaInfo => {
          if (firmaInfo && firmaInfo.nombre && firmaInfo.nombre.trim()) {
            nombresUnicos.add(firmaInfo.nombre.trim());
          }
        });
      });

      if (nombresUnicos.size === 0) {
        alert('⚠️ No se encontraron firmantes en los formularios llenos.');
        return;
      }

      // 3. Obtener lista de usuarios de la API externa
      const token = await getExternalToken();
      const users = await fetchUsers(token);

      if (!users || users.length === 0) {
        alert('⚠️ No se pudo obtener la lista de usuarios de la API.');
        return;
      }

      // 4. Mapear nombres a emails
      const emailsEncontrados = new Set();
      nombresUnicos.forEach(nombre => {
        const user = findUserByName(users, nombre);
        if (user && user.email) {
          emailsEncontrados.add(user.email.toLowerCase());
        }
      });

      if (emailsEncontrados.size === 0) {
        alert(`⚠️ Se encontraron ${nombresUnicos.size} firmantes pero ninguno tiene email asociado en el sistema.\n\nNombres encontrados:\n${[...nombresUnicos].join('\n')}`);
        return;
      }

      // 5. Actualizar el campo correspondiente (missingFormRecipients o signatureRecipients)
      const nuevosEmails = [...emailsEncontrados];
      const currentEmails = Array.isArray(alertConfig[targetField]) 
        ? alertConfig[targetField].filter(e => e && e.trim()) 
        : [];
      
      // Merge: agregar nuevos emails sin duplicar los existentes
      const merged = [...new Set([...currentEmails, ...nuevosEmails])];
      
      setAlertConfig(prev => ({ ...prev, [targetField]: merged }));

      alert(`✅ Se cargaron ${nuevosEmails.length} emails de firmantes:\n\n${nuevosEmails.join('\n')}\n\n💡 Recuerda guardar la configuración para aplicar los cambios.`);

    } catch (error) {
      console.error('Error al cargar emails de firmantes:', error);
      alert('❌ Error al cargar emails de firmantes: ' + error.message);
    } finally {
      setLoadingFirmantes(false);
    }
  };

  const loadData = async () => {
    try {
      setLoading(true);
      
      // 1. Cargar configuración desde backend real
      try {
        const configResponse = await fetch(`${API_BASE_URL}/Alerts/config`);
        if (configResponse.ok) {
          const configData = await configResponse.json();
          // 🔧 El backend guarda recipients como JSON string ("[]"), convertir a array real
          const parsed = { ...configData };
          parsed.missingFormRecipients = parseRecipientsToArray(configData.missingFormRecipients);
          parsed.signatureRecipients = parseRecipientsToArray(configData.signatureRecipients);
          parsed.templateChangeRecipients = parseRecipientsToArray(configData.templateChangeRecipients);
          parsed.resumenRecipients = parseRecipientsToArray(configData.resumenRecipients);
          setAlertConfig(parsed);
        } else {
          const savedConfig = localStorage.getItem(ALERT_CONFIG_KEY);
          setAlertConfig(savedConfig ? JSON.parse(savedConfig) : DEFAULT_CONFIG);
        }
      } catch {
        const savedConfig = localStorage.getItem(ALERT_CONFIG_KEY);
        setAlertConfig(savedConfig ? JSON.parse(savedConfig) : DEFAULT_CONFIG);
      }

      // 2. Cargar alertas activas SOLO del usuario logueado
      try {
        const userEmail = currentUser?.email || currentUser?.username;
        
        if (!userEmail) {
          console.warn('⚠️ No se pudo obtener el email del usuario logueado');
          setActiveAlerts([]);
        } else {
          console.log('📧 Cargando alertas para:', userEmail);
          const userName = (currentUser?.nombre || currentUser?.username || '').toLowerCase().trim();
          let allUserAlerts = [];
          
          // A) Traer alertas reales del backend (ej. para SGI/Supervisores)
          const alertsResponse = await fetch(`${API_BASE_URL}/Alerts/active?limit=2000`);
          if (alertsResponse.ok) {
            const alertsData = await alertsResponse.json();
            const alerts = Array.isArray(alertsData) ? alertsData : alertsData.$values || [];
            
            // El admin/supervisor necesita ver el panorama completo para
            // comprobar que las alertas se están generando para todos.
            const userAlerts = isSGI
              ? alerts
              : alerts.filter(alert =>
                  alert.targetEmail && alert.targetEmail.toLowerCase() === userEmail.toLowerCase()
                );
            allUserAlerts = [...userAlerts];
          }

          // B) Firmas pendientes del usuario actual: se calculan del lado del
          // navegador solo para usuarios que no son SGI (el admin ya recibe
          // las alertas reales de firma). Antes se bajaban TODOS los
          // formularios completos (5.000+, varios MB) en cada carga y la
          // pantalla tardaba muchísimo / se colgaba al paginar.
          const formsResponse = isSGI ? null : await fetch(`${API_BASE_URL}/FilledForms`);
          if (formsResponse && formsResponse.ok) {
            let formsData = await formsResponse.json();
            const allForms = Array.isArray(formsData) ? formsData : formsData.$values || [];
            
            allForms.forEach(form => {
              let firmasData = form.firmasData;
              if (!firmasData) return;
              if (typeof firmasData === 'string') {
                try { firmasData = JSON.parse(firmasData); } catch { return; }
              }
              
              Object.entries(firmasData).forEach(([puesto, data]) => {
                if (data && data.nombre && data.nombre.toLowerCase().trim() === userName) {
                  const yaFirmado = !!(data.firma && (data.firma.url || data.firma.base64));
                  if (!yaFirmado) {
                    allUserAlerts.push({
                      id: `virt-sig-${form.formID}-${puesto}`,
                      type: 'pending_signature',
                      priority: 'high',
                      title: `Firma pendiente: ${form.templateNombre || form.templateCodigo}`,
                      message: `Tienes pendiente firmar como "${puesto}" en este formulario.`,
                      createdDate: form.createdAt || new Date().toISOString(),
                      formCode: form.templateCodigo,
                      formId: form.formID,
                      targetEmail: userEmail,
                      formName: form.templateNombre
                    });
                  }
                }
              });
            });
          }
          
          console.log(`✅ Alertas totales combinadas: ${allUserAlerts.length}`);
          setActiveAlerts(allUserAlerts);
        }
      } catch (error) {
        console.error('Error cargando alertas:', error);
        setActiveAlerts([]);
      }

      // 3. Cargar historial desde backend real
      try {
        const historyResponse = await fetch(`${API_BASE_URL}/Alerts/history?limit=500`);
        if (historyResponse.ok) {
          const historyData = await historyResponse.json();
          setAlertHistory(Array.isArray(historyData) ? historyData : historyData.$values || []);
        }
      } catch {
        const savedHistory = localStorage.getItem(ALERT_HISTORY_KEY);
        setAlertHistory(savedHistory ? JSON.parse(savedHistory) : []);
      }

      // 4. Cargar estadísticas desde backend real
      try {
        const statsResponse = await fetch(`${API_BASE_URL}/Alerts/stats`);
        if (statsResponse.ok) {
          const statsData = await statsResponse.json();
          setStats({
            activeCount: statsData.activeCount || 0,
            sentToday: statsData.sentToday || 0,
            pendingForms: statsData.totalSent || 0,
            pendingSignatures: statsData.failedCount || 0,
          });
        }
      } catch {
        setStats({ activeCount: 0, sentToday: 0, pendingForms: 0, pendingSignatures: 0 });
      }

    } catch (error) {
      console.error('Error al cargar datos:', error);
      setAlertConfig(DEFAULT_CONFIG);
      setActiveAlerts([]);
      setAlertHistory([]);
      setStats({ activeCount: 0, sentToday: 0, pendingForms: 0, pendingSignatures: 0 });
    } finally {
      setLoading(false);
    }
  };

  const handleMarkAsRead = async (alertId) => {
    try {
      const response = await fetch(`${API_BASE_URL}/Alerts/mark-read/${alertId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
      });
      if (response.ok) {
        setActiveAlerts(prev => prev.filter(a => a.id !== alertId));
      }
    } catch (error) {
      console.error('Error al marcar alerta:', error);
      // Fallback: quitar de la lista local
      setActiveAlerts(prev => prev.filter(a => a.id !== alertId));
    }
  };

  /** Manda el resumen de cumplimiento en el momento, con lo ya guardado. */
  const handleEnviarResumenAhora = async () => {
    if (!puede('alertas.editar')) return;
    setEnviandoResumen(true);
    try {
      const r = await fetch(`${API_BASE_URL}/Cumplimiento/enviar-resumen`, { method: 'POST' });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new Error(data?.message || `Error ${r.status}`);
      alert(data?.mensaje || 'Resumen enviado.');
    } catch (e) {
      alert(`No se pudo enviar el resumen.\n${e.message}`);
    } finally {
      setEnviandoResumen(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!puede('alertas.editar')) return;
    try {
      // 🔧 Convertir arrays de recipients a JSON string para el backend
      // y solo enviar campos que el backend acepta
      const configToSend = {
        id: alertConfig.id || 0,
        enableMissingFormAlerts: alertConfig.enableMissingFormAlerts ?? true,
        dailyCheckTime: alertConfig.dailyCheckTime || '18:00',
        summaryFrequencyDays: alertConfig.summaryFrequencyDays || 3,
        missingFormRecipients: JSON.stringify(
          Array.isArray(alertConfig.missingFormRecipients) 
            ? alertConfig.missingFormRecipients.filter(e => e && e.trim()) 
            : []
        ),
        enableSignatureAlerts: alertConfig.enableSignatureAlerts ?? true,
        signatureAlertDelay: alertConfig.signatureAlertDelay || 24,
        signatureRecipients: JSON.stringify(
          Array.isArray(alertConfig.signatureRecipients)
            ? alertConfig.signatureRecipients.filter(e => e && e.trim())
            : []
        ),
        enableTemplateChangeAlerts: alertConfig.enableTemplateChangeAlerts ?? false,
        templateChangeRecipients: JSON.stringify(
          Array.isArray(alertConfig.templateChangeRecipients)
            ? alertConfig.templateChangeRecipients.filter(e => e && e.trim())
            : []
        ),
        lockThresholdHours: parseInt(alertConfig.lockThresholdHours) || 36,
        senderEmail: alertConfig.senderEmail || '',
        senderName: alertConfig.senderName || 'Frigolab Alertas',

        // 📧 Resumen de cumplimiento (se guarda como texto JSON en el backend)
        enableResumenCumplimiento: alertConfig.enableResumenCumplimiento ?? false,
        resumenCadaHoras: Number(alertConfig.resumenCadaHoras) || 10,
        resumenDiasAtras: Number(alertConfig.resumenDiasAtras) || 7,
        resumenIncluirFinDeSemana: alertConfig.resumenIncluirFinDeSemana ?? true,
        resumenAResponsables: alertConfig.resumenAResponsables ?? true,
        resumenRecipients: JSON.stringify(
          Array.isArray(alertConfig.resumenRecipients)
            ? alertConfig.resumenRecipients.filter(e => e && e.trim())
            : String(alertConfig.resumenRecipients || '')
                .split(/[,;]/).map(e => e.trim()).filter(e => e.includes('@'))
        ),
      };

      const response = await fetch(`${API_BASE_URL}/Alerts/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(configToSend),
      });

      if (response.ok) {
        setConfigSaved(true);
        setTimeout(() => setConfigSaved(false), 3000);
        alert('✅ Configuración guardada exitosamente en el servidor.');
      } else {
        throw new Error('Error del servidor');
      }
    } catch (error) {
      console.error('Error al guardar en backend, usando localStorage:', error);
      // Fallback a localStorage
      localStorage.setItem(ALERT_CONFIG_KEY, JSON.stringify(alertConfig));
      setConfigSaved(true);
      setTimeout(() => setConfigSaved(false), 3000);
      alert('✅ Configuración guardada localmente.\n⚠️ No se pudo conectar con el servidor.');
    }
  };

  const handleSendTestAlert = async () => {
    if (!puede('alertas.editar')) return;
    if (!testEmail) {
      alert('Por favor ingresa un email de destino');
      return;
    }

    try {
      const response = await fetch(`${API_BASE_URL}/Alerts/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: testEmail })
      });

      if (response.ok) {
        const data = await response.json();
        alert('✅ ' + (data.message || 'Email de prueba enviado exitosamente. Revisa tu bandeja de entrada.'));
      } else {
        const errorData = await response.json().catch(() => ({}));
        alert('❌ Error al enviar: ' + (errorData.message || 'El servidor no pudo enviar el email.\n\nVerifica:\n1. La contraseña de aplicación de Gmail en appsettings.json\n2. Que la verificación en 2 pasos esté activa en Gmail'));
      }
    } catch (error) {
      console.error('Error al enviar email de prueba:', error);
      alert('❌ No se pudo conectar con el servidor.\nVerifica que el backend esté corriendo en ' + API_BASE_URL);
    }
    setTestEmail('');
  };

  const handleTriggerConsolidatedSummary = async () => {
    if (!puede('alertas.editar')) return;
    if (!window.confirm('¿Deseas enviar ahora mismo el correo consolidado de firmas pendientes y formularios no realizados a todos los jefes y usuarios?')) {
      return;
    }
    try {
      setTriggeringSummary(true);
      const response = await fetch(`${API_BASE_URL}/Alerts/trigger-summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (response.ok) {
        const data = await response.json();
        alert('✅ ' + (data.message || 'Resumen consolidado enviado exitosamente a todos los jefes de calidad y producción.'));
      } else {
        const errorData = await response.json().catch(() => ({}));
        alert('❌ Error al enviar el resumen consolidado: ' + (errorData.message || 'Error en el servidor'));
      }
    } catch (error) {
      console.error('Error enviando resumen consolidado:', error);
      alert('❌ Error de conexión con el servidor.');
    } finally {
      setTriggeringSummary(false);
    }
  };

  if (loading) {
    return (
      <div className="alert-management">
        <div className="loading-container">
          <div className="loading-spinner"></div>
          <p>Cargando alertas...</p>
        </div>
      </div>
    );
  }

  // Filtro de la pestaña «Alertas Activas»: todas las del sistema (para el
  // admin) o solo las dirigidas a mi correo.
  const miEmail = String(currentUser?.email || currentUser?.username || '').trim().toLowerCase();
  const misAlertas = activeAlerts.filter(
    a => String(a.targetEmail || '').trim().toLowerCase() === miEmail
  );
  const alertasVisibles = verTodas ? activeAlerts : misAlertas;

  // Filtro por rango: 'dia' = últimas 24 h, 'hoy' = desde las 00:00, 'semana' = 7 días, 'todo'
  const ahoraMs = Date.now();
  const inicioHoy = new Date(); inicioHoy.setHours(0, 0, 0, 0);
  const enRango = (fecha) => {
    const t = new Date(fecha || 0).getTime();
    if (!Number.isFinite(t)) return false;
    if (rangoAlertas === 'todo') return true;
    if (rangoAlertas === 'hoy') return t >= inicioHoy.getTime();
    if (rangoAlertas === 'semana') return ahoraMs - t <= 7 * 24 * 60 * 60 * 1000;
    return ahoraMs - t <= 24 * 60 * 60 * 1000; // 'dia' = últimas 24 h
  };
  const alertasEnRango = alertasVisibles.filter(a => enRango(a.createdDate || a.createdAt || a.fecha));
  const totalPaginas = Math.max(1, Math.ceil(alertasEnRango.length / ALERTAS_POR_PAGINA));
  const paginaSegura = Math.min(paginaAlerta, totalPaginas);
  const alertasPagina = alertasEnRango.slice((paginaSegura - 1) * ALERTAS_POR_PAGINA, paginaSegura * ALERTAS_POR_PAGINA);

  // (se reinicia la página al cambiar de filtro o de pestaña)
  useEffect(() => { setPaginaAlerta(1); }, [rangoAlertas, verTodas]);

  return (
    <div className="alert-management">
      {/* Header */}
      <div className="page-header">
        <div className="header-content">
          <h1>🔔 Gestión de Alertas</h1>
          <p className="subtitle">Sistema automático de notificaciones por email</p>
        </div>
        <div className="header-actions">
          {isSGI && (
            <button
              onClick={() => setActiveTab('config')}
              className="btn-primary"
            >
              ⚙️ Configurar Alertas
            </button>
          )}
          <Link to="/" className="btn-secondary">
            ← Volver al Inicio
          </Link>
        </div>
      </div>

      {/* Estadísticas */}
      {stats && (
        <div className="stats-grid">
          <div className="stat-card active">
            <div className="stat-icon">🔔</div>
            <div className="stat-content">
              <h3>{stats.activeCount || 0}</h3>
              <p>Alertas Activas</p>
            </div>
          </div>
          <div className="stat-card sent">
            <div className="stat-icon">📧</div>
            <div className="stat-content">
              <h3>{stats.sentToday || 0}</h3>
              <p>Enviadas Hoy</p>
            </div>
          </div>
          <div className="stat-card pending">
            <div className="stat-icon">⏰</div>
            <div className="stat-content">
              <h3>{stats.pendingForms || 0}</h3>
              <p>Registros Pendientes</p>
            </div>
          </div>
          <div className="stat-card signatures">
            <div className="stat-icon">✍️</div>
            <div className="stat-content">
              <h3>{stats.pendingSignatures || 0}</h3>
              <p>Firmas Pendientes</p>
            </div>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="tabs-container">
        <button
          onClick={() => setActiveTab('active')}
          className={`tab-btn ${activeTab === 'active' ? 'active' : ''}`}
        >
          🔔 Alertas Activas ({activeAlerts.length})
        </button>
       
        <button
          onClick={() => setActiveTab('porPlantilla')}
          className={`tab-btn ${activeTab === 'porPlantilla' ? 'active' : ''}`}
        >
          🎯 Por formulario
        </button>

        <button
          onClick={() => setActiveTab('history')}
          className={`tab-btn ${activeTab === 'history' ? 'active' : ''}`}
        >
          📜 Historial
        </button>
      </div>

      {/* Contenido según tab activo */}
      <div className="tab-content">
        {activeTab === 'porPlantilla' && (
          <AlertasPorPlantilla usuario={currentUser} />
        )}

        {activeTab === 'active' && (
          <div className="active-alerts-section">
            {/* Las alertas se envían por correo a los destinatarios configurados;
                esta pantalla es el tablero del admin para verlas todas. */}
            <div style={{
              display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap',
              background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px',
              padding: '10px 14px', marginBottom: '16px',
            }}>
              <span style={{ fontSize: '13px', color: '#475569' }}>
                Las alertas se envían por correo a los destinatarios configurados.
                Acá ves las activas de <strong>todo el sistema</strong>.
              </span>
              <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  onClick={() => setVerTodas(true)}
                  className={`tab-btn ${verTodas ? 'active' : ''}`}
                  style={{ padding: '6px 12px', fontSize: '12.5px' }}
                >
                  Todas ({activeAlerts.length})
                </button>
                <button
                  type="button"
                  onClick={() => setVerTodas(false)}
                  className={`tab-btn ${!verTodas ? 'active' : ''}`}
                  style={{ padding: '6px 12px', fontSize: '12.5px' }}
                  title={miEmail ? `Solo las dirigidas a ${miEmail}` : 'Tu usuario no tiene correo cargado'}
                >
                  Solo las mías ({misAlertas.length})
                </button>
              </div>
            </div>

            {/* Rango de fechas: por defecto se muestran las del ÚLTIMO DÍA */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '10px' }}>
              <span style={{ fontSize: '12.5px', color: '#475569', fontWeight: 700 }}>📅 Mostrar:</span>
              {[
                { id: 'hoy', t: 'Hoy' },
                { id: 'dia', t: 'Último día (24 h)' },
                { id: 'semana', t: 'Última semana' },
                { id: 'todo', t: 'Todo' },
              ].map(op => (
                <button key={op.id} type="button" onClick={() => setRangoAlertas(op.id)}
                  className={`tab-btn ${rangoAlertas === op.id ? 'active' : ''}`}
                  style={{ padding: '5px 11px', fontSize: '12.5px' }}>
                  {op.t}
                </button>
              ))}
              <span style={{ marginLeft: 'auto', fontSize: '12.5px', color: '#64748b' }}>
                {alertasEnRango.length} alerta(s) · página {paginaSegura} de {totalPaginas}
              </span>
            </div>

            {alertasEnRango.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '12px', flexWrap: 'wrap' }}>
                <button type="button" disabled={paginaSegura <= 1} onClick={() => setPaginaAlerta(paginaSegura - 1)}
                  className="btn-secondary" style={{ padding: '5px 12px' }}>◀ Anterior</button>
                {Array.from({ length: Math.min(totalPaginas, 7) }, (_, k) => {
                  const inicio = Math.max(1, Math.min(paginaSegura - 3, totalPaginas - 6));
                  const n = inicio + k;
                  if (n > totalPaginas) return null;
                  return (
                    <button key={n} type="button" onClick={() => setPaginaAlerta(n)}
                      className={`tab-btn ${paginaSegura === n ? 'active' : ''}`}
                      style={{ padding: '5px 10px', fontSize: '12.5px', minWidth: '34px' }}>{n}</button>
                  );
                })}
                <button type="button" disabled={paginaSegura >= totalPaginas} onClick={() => setPaginaAlerta(paginaSegura + 1)}
                  className="btn-secondary" style={{ padding: '5px 12px' }}>Siguiente ▶</button>
                <span style={{ fontSize: '12px', color: '#64748b' }}>
                  (mostrando {ALERTAS_POR_PAGINA} por página)
                </span>
              </div>
            )}

            {alertasEnRango.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">✅</div>
                <h3>{verTodas ? 'No hay alertas activas' : 'No tenés alertas dirigidas a tu correo'}</h3>
                <p>
                  {verTodas
                    ? 'Todo está al día, no hay registros pendientes ni firmas por realizar'
                    : `No hay alertas activas para ${miEmail || 'tu usuario'}. Probá «Todas» para ver las del resto.`}
                </p>
              </div>
            ) : (
              <>
                {/* NUEVO: Resumen Conglomerado para Gerencia / Usuario */}
                <div className="alerts-summary-card" style={{ background: '#f8fafc', padding: '16px', borderRadius: '12px', marginBottom: '20px', border: '1px solid #e2e8f0', boxShadow: '0 2px 4px rgba(0,0,0,0.05)' }}>
                  <h3 style={{ margin: '0 0 14px 0', color: '#0f172a', fontSize: '1.1rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    📊 Resumen de Pendientes para {currentUser?.nombre || currentUser?.username}
                  </h3>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '12px' }}>
                    {Object.entries(
                      alertasEnRango.reduce((acc, alert) => {
                        const typeLabel = alert.type === 'missing_form' ? 'Llenados Faltantes' : 
                                          alert.type === 'pending_signature' ? 'Firmas Pendientes' : 'Alertas';
                        const formIdentifier = alert.formCode || (alert.title && alert.title.split(' - ')[1]) || 'General';
                        const groupKey = `${typeLabel}: ${formIdentifier}`;
                        acc[groupKey] = (acc[groupKey] || 0) + 1;
                        return acc;
                      }, {})
                    ).map(([key, count]) => {
                      const [type, form] = key.split(': ');
                      return (
                        <div key={key} style={{ background: '#ffffff', padding: '12px', borderRadius: '8px', borderLeft: `4px solid ${type.includes('Firmas') ? '#f59e0b' : '#3b82f6'}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <span style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.5px' }}>{type}</span>
                            <span style={{ fontSize: '0.9rem', color: '#334155', fontWeight: '600' }}>{form}</span>
                          </div>
                          <span style={{ background: type.includes('Firmas') ? '#fef3c7' : '#eff6ff', color: type.includes('Firmas') ? '#b45309' : '#1d4ed8', padding: '4px 10px', borderRadius: '999px', fontSize: '0.9rem', fontWeight: 'bold' }}>
                            {count}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <div style={{ marginTop: '16px', paddingTop: '12px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.85rem', color: '#64748b' }}>
                      Estos resúmenes se envían por correo según la frecuencia configurada.
                    </span>
                    <span style={{ fontSize: '0.95rem', color: '#334155', fontWeight: '600' }}>
                      Total en el rango: <span style={{ color: '#ef4444', fontWeight: 'bold', fontSize: '1.2rem', marginLeft: '6px' }}>{alertasEnRango.length}</span>
                    </span>
                  </div>
                </div>

                <div className="alerts-grid">
                {alertasPagina.map(alert => (
                  <div key={alert.id} className={`alert-card ${alert.priority}`}>
                    <div className="alert-header">
                      <div className="alert-type">
                        {alert.type === 'missing_form' && '📝'}
                        {alert.type === 'pending_signature' && '✍️'}
                        {alert.type === 'overdue' && '⚠️'}
                        {alert.type === 'system' && '⚙️'}
                        <span className="type-label">{getAlertTypeLabel(alert.type)}</span>
                      </div>
                      <span className={`priority-badge ${alert.priority}`}>
                        {alert.priority === 'high' && '🔴 Alta'}
                        {alert.priority === 'medium' && '🟡 Media'}
                        {alert.priority === 'low' && '🟢 Baja'}
                      </span>
                    </div>

                    <div className="alert-body">
                      <h3>{alert.title}</h3>
                      <p className="alert-message">{alert.message}</p>
                      
                      <div className="alert-details">
                        <div className="alert-detail">
                          <span className="detail-label">📅 Fecha:</span>
                          <span className="detail-value">
                            {new Date(alert.createdDate).toLocaleDateString('es-ES')} - {new Date(alert.createdDate).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                        
                        {alert.targetEmail && (
                          <div className="alert-detail">
                            <span className="detail-label">📧 Destinatario:</span>
                            <span className="detail-value">{formatTargetEmail(alert.targetEmail)}</span>
                          </div>
                        )}

                        {alert.formId && (
                          <div className="alert-detail">
                            <span className="detail-label">📋 Formulario:</span>
                            <span className="detail-value">{alert.formCode || alert.formId}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="alert-actions">
                      <button
                        onClick={() => handleMarkAsRead(alert.id)}
                        className="btn-mark-read"
                      >
                        ✅ Marcar como Leída
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              </>
            )}
          </div>
        )}

        {activeTab === 'config' && (
          <div className="config-section">
            <div className="config-container">
              <h2>⚙️ Configuración de Alertas</h2>

              {/* Guía corta: la pantalla tiene varios bloques y no era obvio
                  cuál hacía qué ni en qué orden configurarlos. */}
              <div style={{
                background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px',
                padding: '12px 16px', marginBottom: '18px', fontSize: '13px', color: '#1e3a8a',
                lineHeight: 1.55,
              }}>
                <strong>📌 Cómo se configura (en orden)</strong>
                <ol style={{ margin: '8px 0 0 18px', padding: 0 }}>
                  <li><strong>Resumen de cumplimiento:</strong> el correo periódico con lo que falta llenar/firmar. Elegí cada cuántas horas, días hacia atrás y destinatarios fijos.</li>
                  <li><strong>Falta de llenado:</strong> avisa cuando un formulario diario no se llenó. Activá y cargá los destinatarios. La verificación automática corre a las 7:30; para probar ya, usá «📧 Enviar el resumen ahora».</li>
                  <li><strong>Firmas pendientes:</strong> avisa a las X horas si un formulario quedó sin firmar. Acá también se define el bloqueo de firma.</li>
                  <li><strong>Cambios en plantillas:</strong> un solo correo diario con las plantillas que cambiaron.</li>
                  <li><strong>Email:</strong> remitente y nombre. La contraseña SMTP va en <code>appsettings.json</code> del backend.</li>
                  <li><strong>Probar:</strong> usá «📧 Enviar Prueba» y «📧 Enviar el resumen ahora» antes de esperar al horario automático.</li>
                </ol>
                <div style={{ marginTop: '8px' }}>
                  Para que el aviso le llegue a varias personas, cargá todos los correos separados por
                  coma en <strong>Destinatarios</strong> (o usá <strong>📥 Cargar emails de firmantes</strong>).
                  Guardá con <strong>💾 Guardar Configuración</strong> al terminar. Para reglas distintas
                  en un formulario puntual, usá la pestaña <strong>🎯 Por formulario</strong>.
                </div>
              </div>
              
              {alertConfig && (
                <div className="config-content">
                  {/* Aviso típico: la alerta está prendida pero no tiene a
                      quién avisar, así que «no llega a nadie». */}
                  {(() => {
                    const sinDestinatarios = [
                      alertConfig.enableMissingFormAlerts && !safeJoinEmails(alertConfig.missingFormRecipients).trim()
                        && 'Falta de llenado',
                      alertConfig.enableSignatureAlerts && !safeJoinEmails(alertConfig.signatureRecipients).trim()
                        && 'Firmas pendientes',
                      alertConfig.enableTemplateChangeAlerts && !safeJoinEmails(alertConfig.templateChangeRecipients).trim()
                        && 'Cambios de plantilla',
                    ].filter(Boolean);
                    if (sinDestinatarios.length === 0) return null;
                    return (
                      <div style={{
                        background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '10px',
                        padding: '12px 16px', marginBottom: '16px', fontSize: '13px', color: '#92400e',
                      }}>
                        ⚠️ Estas alertas están activadas pero <strong>no tienen destinatarios</strong>:
                        {' '}<strong>{sinDestinatarios.join(', ')}</strong>. Agregá los correos en
                        «Destinatarios» (separados por coma) o van a quedar sin enviarse.
                      </div>
                    );
                  })()}
                  <div className="config-group">
                    {/* 📧 RESUMEN DE CUMPLIMIENTO CADA X HORAS
                        Manda el cuadro de "que falta" a los responsables. */}
                    <h3>📧 Resumen de cumplimiento a los responsables</h3>
                    <div className="config-item">
                      <label className="config-label">
                        <input
                          type="checkbox"
                          checked={alertConfig.enableResumenCumplimiento ?? false}
                          onChange={(e) => setAlertConfig({ ...alertConfig, enableResumenCumplimiento: e.target.checked })}
                        />
                        Enviar el resumen automáticamente
                      </label>
                      <small style={{ display: 'block', color: '#64748b' }}>
                        Avisa qué registros faltan y cuáles están sin firmar. Si no hay nada pendiente, no se envía correo.
                      </small>
                    </div>

                    <div className="config-item">
                      <label className="form-label">Cada cuántas horas:</label>
                      <input
                        type="number" min="1" max="168"
                        value={alertConfig.resumenCadaHoras ?? 10}
                        onChange={(e) => setAlertConfig({ ...alertConfig, resumenCadaHoras: Number(e.target.value) || 10 })}
                        style={{ width: '90px' }}
                      />
                      <small style={{ marginLeft: '8px', color: '#64748b' }}>10 = tres veces al día</small>
                    </div>

                    <div className="config-item">
                      <label className="form-label">Días hacia atrás que se revisan:</label>
                      <input
                        type="number" min="1" max="62"
                        value={alertConfig.resumenDiasAtras ?? 7}
                        onChange={(e) => setAlertConfig({ ...alertConfig, resumenDiasAtras: Number(e.target.value) || 7 })}
                        style={{ width: '90px' }}
                      />
                    </div>

                    <div className="config-item">
                      <label className="config-label">
                        <input
                          type="checkbox"
                          checked={alertConfig.resumenIncluirFinDeSemana ?? true}
                          onChange={(e) => setAlertConfig({ ...alertConfig, resumenIncluirFinDeSemana: e.target.checked })}
                        />
                        Exigir también sábado y domingo
                      </label>
                    </div>

                    <div className="config-item">
                      <label className="config-label">
                        <input
                          type="checkbox"
                          checked={alertConfig.resumenAResponsables ?? true}
                          onChange={(e) => setAlertConfig({ ...alertConfig, resumenAResponsables: e.target.checked })}
                        />
                        Avisar a cada responsable y a sus reemplazos
                      </label>
                      <small style={{ display: 'block', color: '#64748b' }}>
                        Cada uno recibe solo sus registros. El correo sale del catálogo de firmas.
                      </small>
                    </div>

                    <div className="config-item">
                      <label className="form-label">Destinatarios fijos (Calidad / SGI), separados por coma:</label>
                      <input
                        type="text"
                        value={(alertConfig.resumenRecipients || []).join(', ')}
                        onChange={(e) => setAlertConfig({
                          ...alertConfig,
                          resumenRecipients: e.target.value.split(/[,;]/).map(x => x.trim()).filter(Boolean),
                        })}
                        placeholder="calidad@frigolab.com.ec, sgi@frigolab.com.ec"
                        style={{ width: '100%' }}
                      />
                      <small style={{ display: 'block', color: '#64748b' }}>Reciben el cuadro completo.</small>
                    </div>

                    <div className="config-item">
                      <button type="button" onClick={handleEnviarResumenAhora} disabled={enviandoResumen}
                              style={{ background: '#15803d', color: '#fff', border: 'none', borderRadius: '6px', padding: '9px 16px', fontWeight: 600, cursor: 'pointer' }}>
                        {enviandoResumen ? 'Enviando…' : '📧 Enviar el resumen ahora'}
                      </button>
                      <small style={{ display: 'block', color: '#64748b', marginTop: '4px' }}>
                        Usa lo que esté guardado. Sirve para probar sin esperar las horas.
                      </small>
                    </div>

                    <h3>📝 Alertas por Falta de Llenado</h3>
                    <div className="config-item">
                      <label className="config-label">
                        <input
                          type="checkbox"
                          checked={alertConfig.enableMissingFormAlerts}
                          onChange={(e) => {
                            const newConfig = { ...alertConfig, enableMissingFormAlerts: e.target.checked };
                            setAlertConfig(newConfig);
                          }}
                        />
                        <span>Activar alertas de formularios no llenados</span>
                      </label>
                      <p className="config-description">
                        Se enviará una alerta cuando un formulario con frecuencia diaria no haya sido llenado
                      </p>
                    </div>

                    <div className="config-item">
                      <label className="form-label">Frecuencia de envío de correos (Resumen):</label>
                      <select
                        value={alertConfig.summaryFrequencyDays || 1}
                        onChange={(e) => {
                          const newConfig = { ...alertConfig, summaryFrequencyDays: parseInt(e.target.value) };
                          setAlertConfig(newConfig);
                        }}
                        className="form-input"
                      >
                        <option value={1}>Diario (1 vez al día)</option>
                        <option value={2}>Cada 2 días</option>
                        <option value={3}>Cada 3 días (Recomendado)</option>
                        <option value={5}>Cada 5 días</option>
                        <option value={7}>Semanal (Cada 7 días)</option>
                      </select>
                      <p className="config-description" style={{ marginTop: '5px' }}>
                        Define cada cuántos días se enviará el resumen acumulado a los correos registrados.
                      </p>
                    </div>

                    <div className="config-item">
                      <label className="form-label">Hora de verificación automática:</label>
                      <input
                        type="time"
                        value={alertConfig.dailyCheckTime || '18:00'}
                        onChange={(e) => {
                          const newConfig = { ...alertConfig, dailyCheckTime: e.target.value };
                          setAlertConfig(newConfig);
                        }}
                        className="form-input"
                      />
                    </div>

                    <div className="config-item">
                      <label className="form-label">Destinatarios:</label>
                      <input
                        type="text"
                        value={safeJoinEmails(alertConfig.missingFormRecipients)}
                        onChange={(e) => {
                          const emails = e.target.value.split(',').map(email => email.trim());
                          const newConfig = { ...alertConfig, missingFormRecipients: emails };
                          setAlertConfig(newConfig);
                        }}
                        placeholder="email1@ejemplo.com, email2@ejemplo.com"
                        className="form-input"
                      />
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '5px' }}>
                        <p className="help-text" style={{ margin: 0 }}>Separa múltiples emails con comas</p>
                        <button
                          type="button"
                          onClick={() => loadEmailsFromFirmantes('missingFormRecipients')}
                          disabled={loadingFirmantes}
                          className="btn-load-firmantes"
                          title="Carga automáticamente los emails de los usuarios asignados como firmantes en los formularios"
                        >
                          {loadingFirmantes ? '⏳ Cargando...' : '📥 Cargar emails de firmantes'}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="config-group">
                    <h3>✍️ Alertas de Firmas Pendientes</h3>
                    <div className="config-item">
                      <label className="config-label">
                        <input
                          type="checkbox"
                          checked={alertConfig.enableSignatureAlerts}
                          onChange={(e) => {
                            const newConfig = { ...alertConfig, enableSignatureAlerts: e.target.checked };
                            setAlertConfig(newConfig);
                          }}
                        />
                        <span>Activar alertas de firmas pendientes</span>
                      </label>
                      <p className="config-description">
                        Se enviará una alerta cuando un formulario esté completo y pendiente de firma
                      </p>
                    </div>

                    <div className="config-item">
                      <label className="form-label">Tiempo de espera antes de alertar (horas):</label>
                      <input
                        type="number"
                        value={alertConfig.signatureAlertDelay || 24}
                        onChange={(e) => {
                          const newConfig = { ...alertConfig, signatureAlertDelay: parseInt(e.target.value) };
                          setAlertConfig(newConfig);
                        }}
                        min="1"
                        max="168"
                        className="form-input"
                      />
                    </div>

                    <div className="config-item">
                      <label className="form-label">🔒 Horas para bloqueo de firma:</label>
                      <input
                        type="number"
                        value={alertConfig.lockThresholdHours ?? 36}
                        onChange={(e) => {
                          const newConfig = { ...alertConfig, lockThresholdHours: parseInt(e.target.value) };
                          setAlertConfig(newConfig);
                        }}
                        min="1"
                        max="720"
                        className="form-input"
                      />
                      <p className="config-description">
                        Tras estas horas <strong>hábiles</strong> desde la creación (no se cuentan sábados ni
                        domingos), el formulario se bloquea para firma y un Administrador debe habilitarlo en
                        Supervisión General. Por defecto 36.
                      </p>
                    </div>

                    <div className="config-item">
                      <label className="form-label">Destinatarios:</label>
                      <input
                        type="text"
                        value={safeJoinEmails(alertConfig.signatureRecipients)}
                        onChange={(e) => {
                          const emails = e.target.value.split(',').map(email => email.trim());
                          const newConfig = { ...alertConfig, signatureRecipients: emails };
                          setAlertConfig(newConfig);
                        }}
                        placeholder="supervisor@ejemplo.com, sgi@ejemplo.com"
                        className="form-input"
                      />
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '5px' }}>
                        <p className="help-text" style={{ margin: 0 }}>Separa múltiples emails con comas</p>
                        <button
                          type="button"
                          onClick={() => loadEmailsFromFirmantes('signatureRecipients')}
                          disabled={loadingFirmantes}
                          className="btn-load-firmantes"
                          title="Carga automáticamente los emails de los usuarios asignados como firmantes en los formularios"
                        >
                          {loadingFirmantes ? '⏳ Cargando...' : '📥 Cargar emails de firmantes'}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="config-group">
                    <h3>🗂️ Alertas de Cambios en Plantillas</h3>
                    <div className="config-item">
                      <label className="config-label">
                        <input
                          type="checkbox"
                          checked={alertConfig.enableTemplateChangeAlerts}
                          onChange={(e) => {
                            const newConfig = { ...alertConfig, enableTemplateChangeAlerts: e.target.checked };
                            setAlertConfig(newConfig);
                          }}
                        />
                        <span>Activar alertas de cambios en plantillas</span>
                      </label>
                      <p className="config-description">
                        Envía UN correo resumen diario (mismo horario del chequeo general) con las plantillas
                        que cambiaron de versión en las últimas 24 horas. No se envía un correo por cada
                        guardado, para no saturar la bandeja de entrada.
                      </p>
                    </div>

                    <div className="config-item">
                      <label className="form-label">Destinatarios:</label>
                      <input
                        type="text"
                        value={safeJoinEmails(alertConfig.templateChangeRecipients)}
                        onChange={(e) => {
                          const emails = e.target.value.split(',').map(email => email.trim());
                          const newConfig = { ...alertConfig, templateChangeRecipients: emails };
                          setAlertConfig(newConfig);
                        }}
                        placeholder="supervisor@ejemplo.com, sgi@ejemplo.com"
                        className="form-input"
                      />
                      <p className="help-text" style={{ margin: '5px 0 0' }}>Separa múltiples emails con comas</p>
                    </div>
                  </div>

                  <div className="config-group">
                    <h3>📧 Configuración de Email (Gmail)</h3>
                    <p className="config-description" style={{ marginBottom: '15px', color: '#e65100', fontWeight: 'bold' }}>
                      ⚠️ La contraseña de Gmail se configura en el archivo <code>appsettings.json</code> del backend.
                      Necesitas una "Contraseña de aplicación". Ve a{' '}
                      <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer" style={{ color: '#1976d2' }}>
                        myaccount.google.com/apppasswords
                      </a>{' '}
                      para crearla.
                    </p>
                    <div className="config-item">
                      <label className="form-label">📧 Email del remitente:</label>
                      <input
                        type="email"
                        value={alertConfig.senderEmail || ''}
                        onChange={(e) => {
                          const newConfig = { ...alertConfig, senderEmail: e.target.value };
                          setAlertConfig(newConfig);
                        }}
                        placeholder="tu-email@gmail.com"
                        className="form-input"
                      />
                    </div>

                    <div className="config-item">
                      <label className="form-label">Nombre del remitente:</label>
                      <input
                        type="text"
                        value={alertConfig.senderName || ''}
                        onChange={(e) => {
                          const newConfig = { ...alertConfig, senderName: e.target.value };
                          setAlertConfig(newConfig);
                        }}
                        placeholder="Frigolab Alertas"
                        className="form-input"
                      />
                    </div>
                  </div>

                  {/* Estado de configuración */}
                  {alertConfig.senderEmail && (
                    <div className="config-group" style={{ background: '#e8f5e9', borderColor: '#4caf50' }}>
                      <h3 style={{ color: '#2e7d32' }}>✅ Email Configurado</h3>
                      <p>Email: <strong>{alertConfig.senderEmail}</strong></p>
                      <p>Nombre: <strong>{alertConfig.senderName || 'Frigolab Alertas'}</strong></p>
                      <p style={{ color: '#4b5563', fontSize: '13px', marginTop: '5px' }}>
                        La contraseña SMTP se configura en el archivo appsettings.json del backend.
                      </p>
                    </div>
                  )}

                  <div className="config-actions">
                    <button
                      onClick={handleSaveConfig}
                      className="btn-primary"
                      style={{ fontSize: '16px', padding: '12px 30px' }}
                    >
                      💾 Guardar Configuración
                    </button>
                    {configSaved && (
                      <span style={{ color: '#4caf50', fontWeight: 'bold', marginLeft: '15px' }}>
                        ✅ Guardado exitosamente
                      </span>
                    )}
                  </div>
                </div>
              )}

              {!alertConfig && (
                <div className="empty-state">
                  <div className="empty-icon">⚙️</div>
                  <h3>Cargando configuración...</h3>
                  <button onClick={() => setAlertConfig(DEFAULT_CONFIG)} className="btn-primary">
                    Cargar configuración por defecto
                  </button>
                </div>
              )}

              {/* Sección de Resumen Consolidado Gerencial */}
              <div className="test-section" style={{ borderLeft: '4px solid #f59e0b', background: '#fffbeb' }}>
                <h3 style={{ color: '#b45309' }}>🚀 Envío Consolidado Gerencial (Jefes de Calidad y Producción)</h3>
                <p style={{ color: '#78350f', fontSize: '14px', marginBottom: '15px' }}>
                  Este botón envía inmediatamente el <strong>resumen consolidado de las 7:30 AM / Semanal</strong> a todos los jefes de calidad, producción y usuarios que tengan firmas pendientes o formularios faltantes según su periodicidad (diaria, semanal, mensual).
                </p>
                <button
                  onClick={handleTriggerConsolidatedSummary}
                  disabled={triggeringSummary}
                  className="btn-primary"
                  style={{ background: '#d97706', borderColor: '#b45309', padding: '12px 24px', fontSize: '15px' }}
                >
                  {triggeringSummary ? '⏳ Enviando Resúmenes Consolidados...' : '📤 Enviar Ahora Resumen Consolidado por Correo'}
                </button>
              </div>

              {/* Sección de Prueba */}
              <div className="test-section">
                <h3>🧪 Enviar Alerta de Prueba</h3>
                <div className="test-form">
                  <input
                    type="email"
                    value={testEmail}
                    onChange={(e) => setTestEmail(e.target.value)}
                    placeholder="Ingresa un email para probar"
                    className="form-input"
                  />
                  <button
                    onClick={handleSendTestAlert}
                    className="btn-primary"
                  >
                    📧 Enviar Prueba
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'history' && (
          <div className="history-section">
            {alertHistory.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">📜</div>
                <h3>No hay historial</h3>
                <p>Aún no se han generado alertas en el sistema</p>
              </div>
            ) : (
              <div className="history-table-container">
                <table className="history-table">
                  <thead>
                    <tr>
                      <th>Tipo</th>
                      <th>Mensaje</th>
                      <th>Destinatario</th>
                      <th>Fecha</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {alertHistory.map(alert => (
                      <tr key={alert.id}>
                        <td>
                          <span className="type-badge">
                            {getAlertTypeLabel(alert.type)}
                          </span>
                        </td>
                        <td>{alert.message}</td>
                        <td>{formatTargetEmail(alert.targetEmail)}</td>
                        <td>{new Date(alert.createdDate).toLocaleString('es-ES')}</td>
                        <td>
                          <span className={`status-badge ${alert.status}`}>
                            {alert.status === 'sent' && '✅ Enviada'}
                            {alert.status === 'read' && '👁️ Leída'}
                            {alert.status === 'pending' && '⏰ Pendiente'}
                            {alert.status === 'failed' && '❌ Fallida'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// Función auxiliar para obtener etiqueta del tipo de alerta
function getAlertTypeLabel(type) {
  const labels = {
    missing_form: 'Formulario Faltante',
    pending_signature: 'Firma Pendiente',
    overdue: 'Vencido',
    system: 'Sistema',
    test: '🧪 Prueba',
  };
  return labels[type] || type;
}

/**
 * Parsea recipients del backend (puede ser JSON string, array, o string plano) a un array JS.
 */
function parseRecipientsToArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed.filter(e => e && e.trim()) : [];
      } catch { return []; }
    }
    // Es un string con emails separados por comas
    return trimmed.split(',').map(e => e.trim()).filter(e => e);
  }
  return [];
}

/**
 * Convierte un valor (array o string) a texto para mostrar en un input.
 */
function safeJoinEmails(value) {
  if (!value) return '';
  if (Array.isArray(value)) return value.filter(e => e && e.trim()).join(', ');
  if (typeof value === 'string') {
    const arr = parseRecipientsToArray(value);
    return arr.join(', ');
  }
  return '';
}

/**
 * Función auxiliar para mostrar el targetEmail correctamente.
 * El backend guarda config.MissingFormRecipients (JSON array string) en TargetEmail,
 * así que puede venir como '["email@test.com"]' o como 'email@test.com'.
 */
function formatTargetEmail(targetEmail) {
  if (!targetEmail) return 'Sin destinatario';
  
  // Si es un string que parece JSON array, parsearlo
  if (typeof targetEmail === 'string' && targetEmail.trim().startsWith('[')) {
    try {
      const emails = JSON.parse(targetEmail);
      if (Array.isArray(emails) && emails.length > 0) {
        return emails.filter(e => e && e.trim()).join(', ') || 'Sin destinatario';
      }
      return 'Sin destinatario';
    } catch {
      // No es JSON válido, mostrar como está
    }
  }
  
  // Si ya es un email normal, mostrarlo directamente
  return targetEmail || 'Sin destinatario';
}
