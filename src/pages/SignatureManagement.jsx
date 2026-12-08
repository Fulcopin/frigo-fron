import { useDocsPermissions } from '../services/docsPermissions';
import { docsFetch as fetch } from '../services/docsPermissions';
import { useState, useEffect, useRef, useMemo } from 'react';
import signatureService from '../services/signatureService';

import { firmasFaltantes, resumenFirmas } from '../utils/firmasFaltantes';
import { descargarImagen } from '../utils/descargarImagen';
import { urlImagen } from '../utils/urlImagen';
import VisorImagen from '../components/VisorImagen';
import TextoEnriquecido from '../components/TextoEnriquecido';
import TituloNota from '../components/TituloNota';
import authService from '../services/authService';
import { Link, useSearchParams } from 'react-router-dom';
import { API_BASE_URL } from '../apiConfig';
import { toLocalISOString, businessHoursBetween } from '../utils/dateUtils';
import {
  cargarUmbralBloqueo,
  estaBloqueadoParaFirma,
  fechaDeGuardado,
  mensajeBloqueoFirma,
  UMBRAL_BLOQUEO_POR_DEFECTO,
} from '../utils/bloqueoFirma';
import { ordenarFormularios, etiquetaFormulario } from '../utils/ordenFormularios';
import './SignatureManagement.css';

export default function SignatureManagement() {
  const [searchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') === 'timing' ? 'timing' : 'pending';

  const [pendingForms, setPendingForms] = useState([]);
  const [selectedForms, setSelectedForms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState(null);
  const [showSignatureModal, setShowSignatureModal] = useState(false);
  const [signatureImage, setSignatureImage] = useState('');
  const [comments, setComments] = useState('');
  const [isMassive, setIsMassive] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterArea, setFilterArea] = useState('');
  const [filterTemplate, setFilterTemplate] = useState('');
  // 📅 Rango de fechas del REGISTRO en la bandeja de pendientes.
  const [filterDesde, setFilterDesde] = useState('');
  const [filterHasta, setFilterHasta] = useState('');
  const [templates, setTemplates] = useState([]);
  const [signatureTab, setSignatureTab] = useState('upload'); // 'upload' o 'draw'
  const [isDrawing, setIsDrawing] = useState(false);

  // Estado para modal de rechazo con motivo opcional
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectFormId, setRejectFormId] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  // Estado para vista previa del formulario como contrato
  const [showContractPreview, setShowContractPreview] = useState(false);
  // 🖼️ Imagen ampliada en la revisión: las etiquetas y fotos se ven a 80 px y
  //    no se puede leer un lote ni una fecha de empaque.
  const [imagenAmpliada, setImagenAmpliada] = useState(null);

  // Al cerrar la ventana de revisión se cierra también la imagen ampliada: si
  // no, quedaba tapando la pantalla de atrás.
  useEffect(() => { if (!showContractPreview) setImagenAmpliada(null); }, [showContractPreview]);
  const [contractFormData, setContractFormData] = useState(null);
  const [contractTemplate, setContractTemplate] = useState(null);
  const [contractLoading, setContractLoading] = useState(false);
  const [hasReadContract, setHasReadContract] = useState(false);
  const contractRef = useRef(null);

  // Estado para pestaña principal: 'pending' o 'timing'
  const [mainTab, setMainTab] = useState(initialTab);
  const [timingReport, setTimingReport] = useState(null);
  const [timingLoading, setTimingLoading] = useState(false);
  const [timingDays, setTimingDays] = useState(30);
  const [timingFilter, setTimingFilter] = useState('all'); // all, signed, pending, rejected
  // 🔎 Filtros del reporte de tiempos: texto libre (N° de formulario, código,
  // área, quién firmó o motivo del rechazo) y por demora.
  const [timingSearch, setTimingSearch] = useState('');
  const [timingDelay, setTimingDelay] = useState('todos'); // todos | ok | atrasado | muy | sin
  // Filtros extra del reporte: área, plantilla, motivo de rechazo y demora exacta.
  const [timingArea, setTimingArea] = useState('');
  const [timingTemplate, setTimingTemplate] = useState('');
  const [timingMotivo, setTimingMotivo] = useState('');
  const [timingHorasMin, setTimingHorasMin] = useState('');
  const [timingHorasMax, setTimingHorasMax] = useState('');
  const [timingDesde, setTimingDesde] = useState('');
  const [timingHasta, setTimingHasta] = useState('');
  const [timingFormNum, setTimingFormNum] = useState('');

  // Estados para agrupamiento por acordeón y paginación en firmas
  const [expandedSigGroups, setExpandedSigGroups] = useState({});
  const [sigGroupPages, setSigGroupPages] = useState({});
  const sigItemsPerPage = 6;

  // Canvas refs
  const canvasRef = useRef(null);
  const contextRef = useRef(null);

  const currentUser = authService.getCurrentUser();
  const { puede } = useDocsPermissions();
  const isSGI = puede('firmas.gestionar');

  // 🔒 Umbral de horas para bloqueo (configurable por admin en Gestión de Alertas). Fallback 36.
  const [lockThreshold, setLockThreshold] = useState(UMBRAL_BLOQUEO_POR_DEFECTO);

  useEffect(() => {
    loadData();
    loadLockThreshold();
    // Si la URL tiene ?tab=timing, cargar el reporte de tiempos automáticamente
    if (initialTab === 'timing') {
      loadTimingReport();
    }
  }, []);

  const loadLockThreshold = async () => {
    setLockThreshold(await cargarUmbralBloqueo(API_BASE_URL));
  };

  const loadData = async () => {
    try {
      setLoading(true);
      
      // 1. Cargar formularios pendientes de firma DESDE EL BACKEND REAL
      let pendingData = [];
      try {
        const pendingResponse = await fetch(`${API_BASE_URL}/Signatures/pending`);
        if (pendingResponse.ok) {
          const rawPending = await pendingResponse.json();
          pendingData = Array.isArray(rawPending) ? rawPending : rawPending.$values || [];
        }
      } catch (err) {
        console.warn('⚠️ No se pudo cargar /Signatures/pending:', err);
      }

      // 2. Cargar templates para enriquecer datos
      let templatesData = [];
      try {
        const templatesResponse = await fetch(`${API_BASE_URL}/Templates`);
        if (templatesResponse.ok) {
          const rawTemplates = await templatesResponse.json();
          templatesData = Array.isArray(rawTemplates) ? rawTemplates : rawTemplates.$values || [];
          setTemplates(templatesData);
        }
      } catch (err) {
        console.warn('⚠️ No se pudieron cargar templates:', err);
      }

      // 3. Enriquecer formularios pendientes con datos del template
      const enrichedForms = pendingData.map(form => {
        const template = templatesData.find(t => t.templateID === (form.templateId || form.templateID));
        // Determinar si las firmasData del formulario están llenas
        let hasSignatureImages = false;
        let firmasDataParsed = null;
        
        if (form.firmasData) {
          try {
            const firmas = typeof form.firmasData === 'string' ? JSON.parse(form.firmasData) : form.firmasData;
            firmasDataParsed = firmas;
            hasSignatureImages = Object.values(firmas).some(f => 
              f && typeof f === 'object' && f.firma && (f.firma.url || f.firma.base64)
            );
          } catch { /* ignore */ }
        }

        // Parsear Firmas del template (contiene reemplazos/suplentes)
        let templateFirmasParsed = null;
        if (template?.firmas) {
          try {
            templateFirmasParsed = typeof template.firmas === 'string' ? JSON.parse(template.firmas) : template.firmas;
            if (!Array.isArray(templateFirmasParsed)) templateFirmasParsed = null;
          } catch { /* ignore */ }
        }

        return {
          id: form.id || form.formID,
          templateId: form.templateId || form.templateID,
          templateName: form.templateName || template?.nombre || 'Plantilla Desconocida',
          formCode: form.formCode || template?.codigo || 'N/A',
          area: form.area || template?.proceso || 'Sin área',
          proceso: template?.proceso || '',
          // ✅ USAR CAMPOS CORRECTOS DE AUDITORÍA (FilledBy del usuario que creó/llenó)
          createdBy: form.filledBy || form.createdBy || 'No registrado',
          createdByEmail: form.filledByEmail || form.createdByEmail || '',
          createdByRole: form.filledByRole || form.createdByRole || '',
          // La fecha que se MUESTRA: la del encabezado, o sea la del papel.
          createdDate: form.createdDate || form.createdAt,

          // La de GUARDADO, con hora. Es la que usa el reloj del bloqueo.
          //
          // Sin esta línea el cálculo caía a createdDate, que ahora trae solo la
          // fecha del papel sin hora. JavaScript la interpreta a las 00:00, así
          // que un formulario guardado a las 11:36 aparecía con "14 horas
          // pendiente" a mediodía: contaba desde la medianoche.
          fechaGuardado: form.fechaGuardado || form.createdAt || form.createdDate,
          isSigned: form.isSigned || false,
          isRejected: form.isRejected || false,
          hasSignatureImages, // Si el formulario YA tiene firmas PNG dentro
          status: form.isRejected ? 'rejected' : form.isSigned ? 'signed' : 'pending',
          signed: form.isSigned || false,
          unlocked36h: form.unlocked36h || false,
          firmasData: firmasDataParsed, // ✅ Agregar FirmasData parseado para filtrado
          templateFirmas: templateFirmasParsed, // ✅ Firmas del template con reemplazos/suplentes
        };
      });

      setPendingForms(enrichedForms);

      // 4. Cargar estadísticas DESDE EL BACKEND REAL
      try {
        const statsResponse = await fetch(`${API_BASE_URL}/Signatures/stats`);
        if (statsResponse.ok) {
          const statsData = await statsResponse.json();
          setStats({
            pendingCount: statsData.pendingCount || 0,
            signedToday: statsData.signedToday || 0,
            totalSigned: statsData.totalSigned || 0,
            rejectedCount: statsData.rejectedCount || 0,
            totalForms: enrichedForms.length,
          });
        }
      } catch {
        // Calcular localmente si el backend falla
        setStats({
          pendingCount: enrichedForms.length,
          signedToday: 0,
          totalSigned: 0,
          rejectedCount: 0,
          totalForms: enrichedForms.length,
        });
      }

    } catch (error) {
      console.error('Error al cargar datos:', error);
      setPendingForms([]);
      setStats({
        pendingCount: 0,
        signedToday: 0,
        totalSigned: 0,
        rejectedCount: 0,
        totalForms: 0,
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSelectForm = (formId) => {
    setSelectedForms(prev => {
      if (prev.includes(formId)) {
        return prev.filter(id => id !== formId);
      } else {
        return [...prev, formId];
      }
    });
  };

  const handleSelectAll = () => {
    // ¿Está todo lo que se ve ya seleccionado? Con la lista vacía la respuesta
    // es no: si no, el botón deseleccionaba sin haber nada seleccionado.
    const todosSeleccionados = filteredForms.length > 0 &&
      selectedForms.length === filteredForms.length;
    if (todosSeleccionados) {
      setSelectedForms([]);
    } else {
      setSelectedForms(filteredForms.map(form => form.id));
    }
  };

  const openSignatureModal = (massive = false) => {
    if (massive && selectedForms.length === 0) {
      alert('Por favor selecciona al menos un formulario para firmar');
      return;
    }
    const lockedSelected = pendingForms
      .filter(f => selectedForms.includes(f.id))
      .filter(f => estaBloqueadoParaFirma(f, lockThreshold));
    if (lockedSelected.length > 0) {
      alert(`🔒 Has seleccionado ${lockedSelected.length} formulario(s) con más de ${lockThreshold} horas de antigüedad que están bloqueados. Un Administrador debe habilitarlos en Supervisión General antes de poder firmar.`);
      return;
    }
    setIsMassive(massive);
    setSignatureTab('upload');
    setSignatureImage('');
    setShowSignatureModal(true);
  };

  // ✅ Habilitar formularios para firma (sobreescribir bloqueo de 36 horas)
  const handleUnlockSelected = async () => {
    if (!puede('firmas.gestionar')) return;
    if (selectedForms.length === 0) return;
    if (!window.confirm(`¿Estás seguro de habilitar ${selectedForms.length} formulario(s) para que puedan ser firmados omitiendo el bloqueo de ${lockThreshold} horas?`)) {
      return;
    }
    try {
      setLoading(true);
      await signatureService.unlockMultipleForms(selectedForms, currentUser?.email || currentUser?.nombre || 'SGI');
      alert(`✅ Se han habilitado ${selectedForms.length} formulario(s) exitosamente. Ahora los usuarios correspondientes pueden firmar.`);
      setSelectedForms([]);
      await loadData();
    } catch (error) {
      console.error('Error al habilitar:', error);
      alert('❌ Error al habilitar formularios: ' + (error.message || 'Error desconocido'));
    } finally {
      setLoading(false);
    }
  };

  // 🙈 Ocultar en masa de la bandeja de pendientes: los seleccionados dejan de
  // aparecer para TODOS los firmantes (queda registrado, no se borra nada).
  const handleHideSelected = async () => {
    if (!puede('firmas.gestionar')) return;
    if (selectedForms.length === 0) return;
    if (!window.confirm(
      `¿Ocultar ${selectedForms.length} formulario(s) de pendientes de firma?\n\n` +
      `Dejarán de aparecer para TODOS los firmantes. El formulario NO se borra: ` +
      `sigue visible en "Ver Formularios". Esta acción queda registrada con tu usuario.`
    )) return;
    const motivo = window.prompt('Motivo (opcional — Enter para continuar):', '') ?? '';
    try {
      setLoading(true);
      const res = await signatureService.hideMultipleForms(
        selectedForms,
        currentUser?.email || currentUser?.nombre || 'Admin',
        motivo.trim() || null
      );
      alert(`🙈 ${res?.hiddenCount ?? selectedForms.length} formulario(s) ocultado(s) de pendientes de firma.`);
      setSelectedForms([]);
      await loadData();
    } catch (error) {
      console.error('Error al ocultar:', error);
      alert('❌ Error al ocultar formularios: ' + (error.message || 'Error desconocido'));
    } finally {
      setLoading(false);
    }
  };

  // Función para cargar el formulario completo y mostrar contrato
  const openContractPreview = async (formId) => {
    const formToCheck = pendingForms.find(f => f.id === formId);
    if (formToCheck) {
      if (estaBloqueadoParaFirma(formToCheck, lockThreshold)) {
        alert(mensajeBloqueoFirma(lockThreshold));
        return;
      }
    }
    try {
      setContractLoading(true);
      setShowContractPreview(true);
      setHasReadContract(false);

      // Cargar datos del formulario
      const formResponse = await fetch(`${API_BASE_URL}/FilledForms/${formId}`);
      if (!formResponse.ok) throw new Error('No se pudo cargar el formulario');
      const formData = await formResponse.json();

      const safeParse = (data, fallback) => {
        if (!data) return fallback;
        if (typeof data === 'string') {
          try { return JSON.parse(data); } catch { return fallback; }
        }
        return data;
      };

      const parsedForm = {
        ...formData,
        headerData: safeParse(formData.headerData, {}),
        bodyData: safeParse(formData.bodyData, []),
        firmasData: safeParse(formData.firmasData, {}),
      };
      setContractFormData(parsedForm);

      // Cargar template correspondiente
      const templateId = formData.templateID || formData.templateId;
      const tplResponse = await fetch(`${API_BASE_URL}/Templates/${templateId}`);
      if (tplResponse.ok) {
        const tplData = await tplResponse.json();
        setContractTemplate({
          ...tplData,
          bodyElements: safeParse(tplData.bodyElements, []),
          headerFields: safeParse(tplData.headerFields, []),
          firmas: safeParse(tplData.firmas, []),
        });
      }
    } catch (error) {
      console.error('Error al cargar contrato:', error);
      alert('❌ Error al cargar el formulario: ' + error.message);
      setShowContractPreview(false);
    } finally {
      setContractLoading(false);
    }
  };

  // Detectar scroll al final del contrato
  const handleContractScroll = (e) => {
    const { scrollTop, scrollHeight, clientHeight } = e.target;
    // Si llegó al final (con margen de 50px)
    if (scrollTop + clientHeight >= scrollHeight - 50) {
      setHasReadContract(true);
    }
  };

  // ✅ Detectar si el contenido cabe sin scroll → habilitar firma automáticamente
  useEffect(() => {
    if (showContractPreview && contractRef.current && !hasReadContract) {
      // Pequeño delay para que el DOM se renderice
      const timer = setTimeout(() => {
        const el = contractRef.current;
        if (el && el.scrollHeight <= el.clientHeight + 10) {
          // El contenido cabe sin scroll, no necesita desplazarse
          setHasReadContract(true);
        }
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [showContractPreview, contractFormData, contractTemplate, hasReadContract]);

  // Proceder a firmar después de leer el contrato
  const proceedToSign = () => {
    setShowContractPreview(false);
    setIsMassive(false);
    setSignatureTab('upload');
    setSignatureImage('');
    setShowSignatureModal(true);
  };

  // === CANVAS DRAWING FUNCTIONS ===
  useEffect(() => {
    if (showSignatureModal && signatureTab === 'draw' && canvasRef.current) {
      const canvas = canvasRef.current;
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width * 2;
      canvas.height = rect.height * 2;
      
      const context = canvas.getContext('2d');
      context.scale(2, 2);
      context.lineCap = 'round';
      context.strokeStyle = '#000';
      context.lineWidth = 2;
      contextRef.current = context;
    }
  }, [showSignatureModal, signatureTab]);

  const startDrawing = (e) => {
    if (!canvasRef.current || !contextRef.current) return;
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const clientX = e.clientX || e.touches?.[0]?.clientX || 0;
    const clientY = e.clientY || e.touches?.[0]?.clientY || 0;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    contextRef.current.beginPath();
    contextRef.current.moveTo(x, y);
    setIsDrawing(true);
  };

  const draw = (e) => {
    if (!isDrawing || !canvasRef.current || !contextRef.current) return;
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const clientX = e.clientX || e.touches?.[0]?.clientX || 0;
    const clientY = e.clientY || e.touches?.[0]?.clientY || 0;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    contextRef.current.lineTo(x, y);
    contextRef.current.stroke();
  };

  const stopDrawing = () => {
    if (contextRef.current) {
      contextRef.current.closePath();
    }
    setIsDrawing(false);
  };

  const clearCanvas = () => {
    if (canvasRef.current) {
      const canvas = canvasRef.current;
      const context = canvas.getContext('2d');
      context.clearRect(0, 0, canvas.width, canvas.height);
      setSignatureImage('');
    }
  };

  const saveDrawnSignature = () => {
    if (!canvasRef.current) return;
    const canvas = canvasRef.current;
    const context = canvas.getContext('2d');
    const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
    const hasContent = imageData.data.some((channel, index) => index % 4 === 3 && channel > 0);
    
    if (!hasContent) {
      alert('⚠️ Por favor dibuja tu firma antes de guardar');
      return;
    }
    
    const dataUrl = canvas.toDataURL('image/png');
    setSignatureImage(dataUrl);
    alert('✅ Firma dibujada guardada');
  };

  const handleSign = async () => {
    if (!puede('firmas.firmar')) return;
    if (!signatureImage) {
      alert('Por favor selecciona o dibuja tu firma');
      return;
    }

    try {
      // El backend estampa este nombre en el puesto firmado. Si va vacío no puede saber quién
      // firmó y termina mostrando el nombre del titular del puesto, así que se usa el mejor
      // identificador disponible del usuario en sesión.
      const nombreFirmante = (currentUser.nombre || currentUser.username || currentUser.email || '').trim();

      const signatureData = {
        signatureImage,
        signedBy: currentUser.email,
        signerNombre: nombreFirmante,
        signedDate: toLocalISOString(),
        comments,
      };

      if (isMassive) {
        // 🎯 En masivo cada formulario puede tener un puesto distinto para el mismo usuario.
        // Resolvemos el puesto de CADA uno y lo mandamos en un mapa { formId: puesto } para que
        // el backend no adivine: antes no se enviaba ninguno y la firma caía en el puesto de otro.
        const targetPuestos = {};
        const sinPuesto = [];
        selectedForms.forEach(formId => {
          const form = pendingForms.find(f => f.id === formId);
          const puesto = form ? resolveTargetPuesto(form) : null;
          if (puesto) targetPuestos[String(formId)] = puesto;
          else sinPuesto.push(form?.templateName || `Formulario #${formId}`);
        });

        if (sinPuesto.length > 0) {
          const lista = sinPuesto.slice(0, 5).join('\n• ');
          const resto = sinPuesto.length > 5 ? `\n…y ${sinPuesto.length - 5} más` : '';
          alert(
            `⚠️ No se pudo determinar tu puesto en ${sinPuesto.length} formulario(s):\n\n• ${lista}${resto}\n\n` +
            'Esos no se firmarán, para no poner tu firma en el puesto de otra persona. ' +
            'Revisa que tu nombre coincida con el titular o con un reemplazo en la plantilla.'
          );
        }

        const result = await signatureService.signMultipleForms(selectedForms, { ...signatureData, targetPuestos });

        // Usar el conteo REAL del servidor: algunos pueden rechazarse (bloqueados, ya firmados,
        // o sin puesto determinable) y antes se avisaba que se habían firmado todos.
        const count = result?.signedCount ?? selectedForms.length;
        const fallidos = result?.failedCount ?? 0;
        alert(
          fallidos > 0
            ? `✅ ${count} formulario(s) firmado(s).\n⚠️ ${fallidos} no se pudieron firmar.`
            : `✅ ${count} formularios firmados exitosamente`
        );
        // Actualización optimista del dashboard
        setStats(prev => ({
          ...prev,
          signedToday: (prev.signedToday || 0) + count,
          pendingCount: Math.max(0, (prev.pendingCount || 0) - count),
          totalSigned: (prev.totalSigned || 0) + count,
        }));
        setSelectedForms([]);
      } else {
        // 🎯 Firma individual: resolver el puesto exacto del usuario para que el backend
        // no adivine (evita el desplazamiento a un reemplazo equivocado).
        const formToSign = pendingForms.find(f => f.id === selectedForms[0]);
        const targetPuesto = formToSign ? resolveTargetPuesto(formToSign) : null;
        await signatureService.signForm(selectedForms[0], { ...signatureData, targetPuesto });
        alert('✅ Formulario firmado exitosamente');
        // Actualización optimista del dashboard
        setStats(prev => ({
          ...prev,
          signedToday: (prev.signedToday || 0) + 1,
          pendingCount: Math.max(0, (prev.pendingCount || 0) - 1),
          totalSigned: (prev.totalSigned || 0) + 1,
        }));
      }

      setShowSignatureModal(false);
      setSignatureImage('');
      setComments('');
      await loadData();
    } catch (error) {
      console.error('Error al firmar:', error);
      alert('❌ Error al firmar los formularios: ' + error.message);
    }
  };

  // Abrir modal de rechazo
  const openRejectModal = (formId) => {
    if (!isSGI) {
      alert('Solo SGI puede rechazar formularios');
      return;
    }
    setRejectFormId(formId);
    setRejectReason('');
    setShowRejectModal(true);
  };

  // Confirmar rechazo desde el modal
  const handleRejectConfirm = async () => {
    if (!puede('firmas.firmar')) return;
    if (!rejectFormId) return;
    const formIdToReject = rejectFormId;

    try {
      await signatureService.rejectForm(formIdToReject, {
        rejectedBy: currentUser.email,
        reason: rejectReason || '', // Campo OPCIONAL
      });

      // ✅ Intentar marcar alertas asociadas a este formulario como leídas
      try {
        const alertsResponse = await fetch(`${API_BASE_URL}/Alerts/active`);
        if (alertsResponse.ok) {
          const alertsData = await alertsResponse.json();
          const alerts = Array.isArray(alertsData) ? alertsData : alertsData.$values || [];
          const relatedAlerts = alerts.filter(a => a.formId === formIdToReject);
          for (const relatedAlert of relatedAlerts) {
            await fetch(`${API_BASE_URL}/Alerts/mark-read/${relatedAlert.id}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
            });
          }
        }
      } catch (err) {
        console.warn('⚠️ No se pudieron limpiar alertas asociadas:', err);
      }
      
      // Remover inmediatamente del estado local
      setPendingForms(prev => prev.filter(f => f.id !== formIdToReject));
      setSelectedForms(prev => prev.filter(id => id !== formIdToReject));
      // Actualización optimista del dashboard
      setStats(prev => ({
        ...prev,
        pendingCount: Math.max(0, (prev.pendingCount || 0) - 1),
        rejectedCount: (prev.rejectedCount || 0) + 1,
      }));
      setShowRejectModal(false);
      setRejectFormId(null);
      setRejectReason('');
      alert('✅ Formulario rechazado exitosamente');
      await loadData();
    } catch (error) {
      console.error('Error al rechazar:', error);
      alert('❌ Error al rechazar el formulario: ' + error.message);
    }
  };

  // Cargar reporte de tiempos
  const loadTimingReport = async (daysParam) => {
    try {
      setTimingLoading(true);
      const report = await signatureService.getTimingReport(daysParam || timingDays);
      // 🔧 FIX: Normalizar tiempos negativos (desfase de reloj del servidor)
      if (report && report.details && Array.isArray(report.details)) {
        report.details = report.details.map(item => {
          const fixedItem = { ...item };
          // Corregir hoursToSign negativo
          if (fixedItem.hoursToSign != null && fixedItem.hoursToSign < 0) {
            fixedItem.hoursToSign = Math.abs(fixedItem.hoursToSign);
          }
          // Corregir minutesToSign negativo
          if (fixedItem.minutesToSign != null && fixedItem.minutesToSign < 0) {
            fixedItem.minutesToSign = Math.abs(fixedItem.minutesToSign);
          }
          // Corregir timingLabel negativo (e.g., "-3 minutos" → "< 1 minuto")
          if (fixedItem.timingLabel && typeof fixedItem.timingLabel === 'string') {
            const numMatch = fixedItem.timingLabel.match(/^-?\d+/);
            if (numMatch && parseInt(numMatch[0]) < 0) {
              const absVal = Math.abs(parseInt(numMatch[0]));
              if (absVal === 0) {
                fixedItem.timingLabel = '< 1 minuto';
              } else {
                fixedItem.timingLabel = fixedItem.timingLabel.replace(/^-/, '');
              }
            }
          }
          return fixedItem;
        });
      }
      setTimingReport(report);
    } catch (error) {
      console.error('Error al cargar reporte de tiempos:', error);
      setTimingReport(null);
    } finally {
      setTimingLoading(false);
    }
  };

  /**
   * Compara nombres tolerando tildes, mayúsculas y espacios de más.
   *
   * En las plantillas están escritos "Geoconda Penafiel" y en el perfil del
   * usuario "Geoconda Peñafiel". Con comparación exacta nunca coincidían y el
   * formulario no le aparecía a quien sí tenía que firmarlo — un fallo
   * silencioso, porque nadie reclama por algo que no ve.
   */
  const mismoNombre = (a, b) => {
    const limpiar = (v) => String(v ?? '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim().toLowerCase();
    const x = limpiar(a);
    return !!x && x === limpiar(b);
  };

  /**
   * ¿El usuario YA firmó algún puesto de este formulario?
   *
   * Una misma persona puede figurar como reemplazo en varios puestos del mismo
   * formato. Firmaba uno, el otro quedaba sin firmar, y el formulario le volvía
   * a aparecer como pendiente: para él era "ya lo firmé y me reapareció".
   *
   * Además, que la misma persona firme como analista y como jefe del mismo
   * registro anula el control cruzado que justifica tener dos firmas.
   */
  const usuarioYaFirmoEsteForm = (form) => {
    if (!currentUser || !form?.firmasData) return false;
    const userEmail = currentUser.email?.toLowerCase();
    const userNombre = currentUser.nombre;

    for (const firmaInfo of Object.values(form.firmasData)) {
      if (!firmaInfo || typeof firmaInfo !== 'object') continue;
      const yaFirmo = firmaInfo.firma?.url || firmaInfo.firma?.base64;
      if (!yaFirmo) continue;

      // Quién firmó ese puesto: puede haber quedado en varios campos según por
      // dónde entró la firma.
      const quien = firmaInfo.firmadoPor || firmaInfo.firmantePorNombre
                 || firmaInfo.firmante || firmaInfo.nombre;
      const correo = (firmaInfo.firmadoPorEmail || firmaInfo.email || '').toLowerCase();

      if (mismoNombre(quien, userNombre)) return true;
      if (userEmail && correo && correo === userEmail) return true;
    }
    return false;
  };

  // ✅ Función para verificar si el usuario está asignado para firmar este formulario
  const isUserAssignedToSign = (form) => {
    // Si no hay usuario logueado o no hay firmas, no mostrar
    if (!currentUser || !form.firmasData) {
      return false;
    }

    // 🛑 Si ya firmó un puesto de este formulario, no vuelve a aparecerle.
    if (usuarioYaFirmoEsteForm(form)) return false;

    const userEmail = currentUser.email?.toLowerCase();
    const userNombre = currentUser.nombre?.toLowerCase().trim();

    // Revisar cada puesto en FirmasData
    for (const [puesto, firmaInfo] of Object.entries(form.firmasData)) {
      if (!firmaInfo || typeof firmaInfo !== 'object') continue;

      const emailAsignado = firmaInfo.email?.toLowerCase();
      const nombreAsignado = firmaInfo.nombre?.toLowerCase().trim();

      const yaFirmo = firmaInfo.firma?.url || firmaInfo.firma?.base64;
      if (yaFirmo) continue; // Ya firmó este puesto, saltar

      // ✅ Coincidir por nombre completo, sin distinguir tildes ni mayúsculas
      if (mismoNombre(nombreAsignado, currentUser.nombre)) {
        return true;
      }

      // ✅ Coincidir por email si está disponible
      if (userEmail && emailAsignado && emailAsignado === userEmail) {
        return true;
      }

      // Fallback: si nombre almacenado contiene @ y coincide con email
      if (userEmail && nombreAsignado && nombreAsignado.includes('@') && nombreAsignado === userEmail) {
        return true;
      }

      // ✅ Verificar si el usuario es SUPLENTE (reemplazo) para este puesto
      if (form.templateFirmas && Array.isArray(form.templateFirmas)) {
        const templateFirma = form.templateFirmas.find(tf =>
          tf.puesto?.toLowerCase().trim() === puesto.toLowerCase().trim()
        );
        if (templateFirma?.reemplazos && Array.isArray(templateFirma.reemplazos)) {
          for (const reemplazo of templateFirma.reemplazos) {
            if (mismoNombre(reemplazo, currentUser.nombre)) {
              return true;
            }
          }
        }
      }
    }

    return false;
  };

  // 🎯 Devuelve el PUESTO exacto que debe firmar el usuario actual en este formulario.
  // Prioriza el puesto donde el usuario es TITULAR (sin firmar); solo si no es titular de
  // ninguno, devuelve el puesto donde es reemplazo. Así el backend no tiene que "adivinar"
  // y la firma nunca se desplaza a un reemplazo equivocado.
  const resolveTargetPuesto = (form) => {
    if (!currentUser || !form?.firmasData) return null;
    const userEmail = currentUser.email?.toLowerCase();
    const userNombre = currentUser.nombre?.toLowerCase().trim();

    const slotSinFirmar = (firmaInfo) => !(firmaInfo?.firma?.url || firmaInfo?.firma?.base64);

    // 1ª pasada: TITULAR por nombre/email
    for (const [puesto, firmaInfo] of Object.entries(form.firmasData)) {
      if (!firmaInfo || typeof firmaInfo !== 'object' || !slotSinFirmar(firmaInfo)) continue;
      const emailAsignado = firmaInfo.email?.toLowerCase();
      // Se declara acá: al pasar a mismoNombre() se había quitado la
      // declaración pero la línea del respaldo por correo seguía usándola, y
      // eso reventaba el firmado masivo con "nombreAsignado is not defined".
      const nombreAsignado = firmaInfo.nombre?.toLowerCase().trim();

      // Sin distinguir tildes: en las plantillas está "Penafiel" y en el perfil
      // "Peñafiel". Con comparación exacta no se resolvía el puesto y la firma
      // quedaba rechazada aunque la persona sí fuera la titular.
      if (mismoNombre(firmaInfo.nombre, currentUser.nombre)) return puesto;
      if (userEmail && emailAsignado && emailAsignado === userEmail) return puesto;
      // Respaldo: en algunos registros el correo quedó guardado en el campo
      // del nombre.
      if (userEmail && nombreAsignado && nombreAsignado.includes('@') && nombreAsignado === userEmail) return puesto;
    }

    // 2ª pasada: REEMPLAZO (solo si no fue titular de ninguno)
    for (const [puesto, firmaInfo] of Object.entries(form.firmasData)) {
      if (!firmaInfo || typeof firmaInfo !== 'object' || !slotSinFirmar(firmaInfo)) continue;
      if (form.templateFirmas && Array.isArray(form.templateFirmas)) {
        const templateFirma = form.templateFirmas.find(tf =>
          tf.puesto?.toLowerCase().trim() === puesto.toLowerCase().trim()
        );
        if (templateFirma?.reemplazos && Array.isArray(templateFirma.reemplazos)) {
          for (const reemplazo of templateFirma.reemplazos) {
            if (mismoNombre(reemplazo, currentUser.nombre)) return puesto;
          }
        }
      }
    }

    return null;
  };

  // Opciones de los desplegables del reporte (salen del propio reporte).
  const timingAreas = [...new Set((timingReport?.details || []).map(d => d.area).filter(Boolean))].sort();
  const timingTemplates = [...new Set((timingReport?.details || [])
    .filter(d => d.formCode && d.formCode !== 'N/A')
    .map(d => d.formCode))].sort();
  const timingMotivos = [...new Set((timingReport?.details || [])
    .map(d => String(d.rejectionReason || '').trim())
    .filter(Boolean))].sort();

  // 🔎 Detalle del reporte de tiempos YA filtrado: se usa para el contador, las
  // filas y el "sin datos", así los tres muestran lo mismo.
  const detallesTiming = (() => {
    const busq = timingSearch.trim().toLowerCase().replace(/[#\s]/g, '');
    return (timingReport?.details || []).filter(d => {
      if (timingFilter !== 'all' && d.status !== timingFilter) return false;
      if (busq) {
        const coincide =
          String(d.filledFormId ?? '').includes(busq) ||
          String(d.formCode || '').toLowerCase().replace(/[#\s]/g, '').includes(busq) ||
          String(d.templateName || '').toLowerCase().includes(busq) ||
          String(d.area || '').toLowerCase().includes(busq) ||
          String(d.rejectionReason || '').toLowerCase().includes(busq) ||
          String(d.signedBy || '').toLowerCase().includes(busq);
        if (!coincide) return false;
      }
      // 📅 Fechas del registro (la del formulario, no la de la firma).
      const fechaItem = String(d.createdDate || '').slice(0, 10);
      if (timingDesde && fechaItem && fechaItem < timingDesde) return false;
      if (timingHasta && fechaItem && fechaItem > timingHasta) return false;
      // 🔢 N° de formulario exacto (acepta "#4536" o "4536").
      if (timingFormNum) {
        const num = timingFormNum.replace(/\D/g, '');
        if (!num) { /* solo símbolos: no filtra */ }
        else if (!String(d.filledFormId ?? '').includes(num)) return false;
      }
      if (timingArea && String(d.area || '') !== timingArea) return false;
      if (timingTemplate && String(d.formCode || '') !== timingTemplate) return false;
      if (timingMotivo) {
        const motivo = String(d.rejectionReason || '').trim();
        if (!motivo || motivo !== timingMotivo) return false;
      }
      const hMin = timingHorasMin === '' ? null : Number(timingHorasMin);
      const hMax = timingHorasMax === '' ? null : Number(timingHorasMax);
      if (hMin !== null || hMax !== null) {
        const h = d.hoursToSign;
        if (h == null) return false;
        const abs = Math.abs(h);
        if (hMin !== null && abs < hMin) return false;
        if (hMax !== null && abs > hMax) return false;
      }
      if (timingDelay !== 'todos') {
        const h = d.hoursToSign;
        if (h == null) return timingDelay === 'sin';
        const abs = Math.abs(h);
        if (timingDelay === 'ok' && !(abs < 24)) return false;
        if (timingDelay === 'atrasado' && !(abs >= 24 && abs < 72)) return false;
        if (timingDelay === 'muy' && !(abs >= 72)) return false;
      }
      return true;
    });
  })();

  // Filtrado de formularios
  const filteredForms = pendingForms.filter(form => {
    // Sin texto de búsqueda no se descarta nada (un formulario sin nombre ni
    // código quedaba fuera aunque la caja estuviera vacía).
    const busqueda = searchTerm.trim().toLowerCase();
    // Se busca por nombre, por código de plantilla y por N° de formulario
    // (con o sin "#": "4536", "#4536", "for-cc-17").
    const busqNum = busqueda.replace(/[#\s]/g, '');
    const matchesSearch = !busqueda ||
                         form.templateName?.toLowerCase().includes(busqueda) ||
                         form.formCode?.toLowerCase().includes(busqueda) ||
                         String(form.id ?? '').includes(busqNum) ||
                         String(form.createdBy ?? '').toLowerCase().includes(busqueda);
    const matchesArea = !filterArea || form.area === filterArea;
    // El valor de un <select> siempre es texto y el templateId es número:
    // comparando con === nunca coincidía y el filtro dejaba la lista vacía.
    const matchesTemplate = !filterTemplate ||
                            String(form.templateId ?? '') === String(filterTemplate);
    // 📅 Rango de fechas del registro (createdDate).
    const fechaForm = String(form.createdDate || '').slice(0, 10);
    const matchesFecha =
      (!filterDesde || !fechaForm || fechaForm >= filterDesde) &&
      (!filterHasta || !fechaForm || fechaForm <= filterHasta);
    
    // ✅ Excluir formularios rechazados
    const isNotRejected = !form.isRejected;
    
    // Si estamos en la pestaña de Administración (admin_all), mostrar todo lo pendiente
    // Si estamos en la pestaña normal (pending), mostrar solo los asignados específicamente a este usuario
    const isAssigned = mainTab === 'admin_all' ? true : isUserAssignedToSign(form);
    
    return matchesSearch && matchesArea && matchesTemplate && matchesFecha && isAssigned && isNotRejected;
  });

  // Agrupar formularios filtrados por plantilla
  const groupedFilteredForms = useMemo(() => {
    const groups = {};
    filteredForms.forEach(form => {
      const key = form.formCode && form.formCode !== 'N/A' 
        ? `[${form.formCode}] ${form.templateName}` 
        : form.templateName || 'Sin Plantilla';
      if (!groups[key]) groups[key] = [];
      groups[key].push(form);
    });
    return groups;
  }, [filteredForms]);

  const toggleSigGroup = (groupKey) => {
    setExpandedSigGroups(prev => ({
      ...prev,
      [groupKey]: prev[groupKey] === undefined ? false : !prev[groupKey]
    }));
  };

  const handleSigPageChange = (groupKey, newPage) => {
    setSigGroupPages(prev => ({
      ...prev,
      [groupKey]: newPage
    }));
  };

  // Obtener áreas y plantillas únicas para filtros
  const uniqueAreas = [...new Set(pendingForms.map(f => f.area).filter(Boolean))];
  // Ordenados por número de formulario (PD-04 antes que PD-14); los que no
  // tienen número quedan al final.
  const uniqueTemplates = ordenarFormularios(
    Object.values(pendingForms.reduce((acc, f) => {
      // Sin templateId no hay nada por lo que filtrar: entraba como "undefined"
      if (f.templateId === undefined || f.templateId === null) return acc;
      const key = String(f.templateId);
      if (!acc[key]) acc[key] = { id: key, name: f.templateName, code: f.formCode };
      return acc;
    }, {}))
  );

  if (loading) {
    return (
      <div className="signature-management">
        <div className="loading-container">
          <div className="loading-spinner"></div>
          <p>Cargando formularios pendientes...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="signature-management sigm-page">
      {/* Header */}
      <div className="sigm-head">
        <div>
          <div className="sigm-eyebrow">Firmas</div>
          <h1 className="sigm-h1">Pendientes de firma</h1>
        </div>
        <div className="sigm-head-actions">
          {isSGI && (
            <Link to="/audit-signatures" className="sigm-btn-ghost" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>
              Auditoría de fechas (SGI)
            </Link>
          )}
          <Link to="/" className="sigm-btn-ghost" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>
            ← Inicio
          </Link>
        </div>
      </div>

      {/* Resumen compacto */}
      {stats && (
        <div className="sigm-stats">
          <div className="sigm-stat">
            <b>{filteredForms.length}</b>
            <span>Pendientes</span>
          </div>
          <div className="sigm-stat">
            <b>{stats.signedToday || 0}</b>
            <span>Firmados hoy</span>
          </div>
          <div className="sigm-stat">
            <b>{stats.totalSigned || 0}</b>
            <span>Total firmados</span>
          </div>
          <div className="sigm-stat">
            <b>{stats.rejectedCount || 0}</b>
            <span>Rechazados</span>
          </div>
        </div>
      )}

      {/* Pestañas Principales - visible para todos los usuarios autenticados */}
      {currentUser && (
        <div className="sigm-tabs">
          <button
            type="button"
            onClick={() => setMainTab('pending')}
            className={`sigm-tab ${mainTab === 'pending' ? 'on' : ''}`}
          >
            Mis firmas pendientes
          </button>
          {isSGI && (
            <button
              type="button"
              onClick={() => setMainTab('admin_all')}
              className={`sigm-tab ${mainTab === 'admin_all' ? 'on' : ''}`}
            >
              Supervisión general
            </button>
          )}
          <button
            type="button"
            onClick={() => { setMainTab('timing'); loadTimingReport(); }}
            className={`sigm-tab ${mainTab === 'timing' ? 'on' : ''}`}
          >
            Tiempos y rechazos
          </button>
        </div>
      )}

      {/* === PESTAÑA: FIRMAS PENDIENTES === */}
      {(mainTab === 'pending' || mainTab === 'admin_all') && (
        <>
      {/* Controles y Filtros */}
      <div className="sigm-controls">
        <input
          type="text"
          placeholder="Buscar por nombre o código…"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="sigm-input"
        />

        <select
          value={filterArea}
          onChange={(e) => setFilterArea(e.target.value)}
          className="sigm-select"
        >
          <option value="">Todas las áreas</option>
          {uniqueAreas.map(area => (
            <option key={area} value={area}>{area}</option>
          ))}
        </select>

        <select
          value={filterTemplate}
          onChange={(e) => setFilterTemplate(e.target.value)}
          className="sigm-select"
        >
          <option value="">Todas las plantillas</option>
          {uniqueTemplates.map(template => (
            <option key={template.id} value={template.id}>
              {etiquetaFormulario(template)}
            </option>
          ))}
        </select>

        {/* 📅 Filtro por fecha del registro */}
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.85rem', color: '#475569' }}>
          Fecha:
          <input
            type="date"
            value={filterDesde}
            onChange={(e) => setFilterDesde(e.target.value)}
            title="Desde (fecha del registro)"
            style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.88rem' }}
          />
          a
          <input
            type="date"
            value={filterHasta}
            onChange={(e) => setFilterHasta(e.target.value)}
            title="Hasta (fecha del registro)"
            style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.88rem' }}
          />
          {(filterDesde || filterHasta) && (
            <button
              type="button"
              onClick={() => { setFilterDesde(''); setFilterHasta(''); }}
              title="Quitar el filtro de fechas"
              style={{ padding: '6px 9px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', cursor: 'pointer', fontWeight: 700 }}
            >✕</button>
          )}
        </span>

        <span className="sigm-spacer" />

        <button
          type="button"
          onClick={handleSelectAll}
          className="sigm-btn-ghost"
          disabled={filteredForms.length === 0}
        >
          {filteredForms.length > 0 && selectedForms.length === filteredForms.length
            ? 'Deseleccionar todo'
            : 'Seleccionar todo'}
        </button>

        {isSGI && mainTab === 'admin_all' && (
          <button
            type="button"
            onClick={handleUnlockSelected}
            className="sigm-btn-ghost"
            disabled={selectedForms.length === 0}
          >
            Habilitar (&gt;{lockThreshold}h) ({selectedForms.length})
          </button>
        )}

        {isSGI && (
          <button
            type="button"
            onClick={handleHideSelected}
            className="sigm-btn-ghost"
            disabled={selectedForms.length === 0}
            title="Los seleccionados dejan de aparecer en pendientes de firma para todos (no se borra el formulario)"
          >
            Ocultar ({selectedForms.length})
          </button>
        )}

        <button
          type="button"
          onClick={() => openSignatureModal(true)}
          className="sigm-btn-solid"
          disabled={selectedForms.length === 0}
        >
          Firmar seleccionados ({selectedForms.length})
        </button>
      </div>

      {/* Lista de Formularios Pendientes */}
      <div className="sigm-list">
        {filteredForms.length === 0 ? (
          <div className="sigm-empty">
            <p className="sigm-empty-t">No hay formularios pendientes</p>
            <p style={{ margin: 0 }}>Todos los formularios han sido firmados o no hay registros para mostrar.</p>
          </div>
        ) : (
          <>
            <div className="sigm-list-tools">
              <span>
                {Object.keys(groupedFilteredForms).length} grupos ·{' '}
                {filteredForms.length} registros
              </span>
              <button
                type="button"
                className="sigm-link"
                onClick={() => {
                  const mapa = {};
                  Object.keys(groupedFilteredForms).forEach((k) => {
                    mapa[k] = true;
                  });
                  setExpandedSigGroups(mapa);
                }}
              >
                Expandir todo
              </button>
              <button
                type="button"
                className="sigm-link"
                onClick={() => {
                  const mapa = {};
                  Object.keys(groupedFilteredForms).forEach((k) => {
                    mapa[k] = false;
                  });
                  setExpandedSigGroups(mapa);
                }}
              >
                Contraer todo
              </button>
            </div>
            {Object.entries(groupedFilteredForms).map(([groupKey, groupForms]) => {
              const isExpanded = expandedSigGroups[groupKey] !== false; // Abierto por defecto
              const currentPage = sigGroupPages[groupKey] || 1;
              const totalPages = Math.ceil(groupForms.length / sigItemsPerPage);
              const startIndex = (currentPage - 1) * sigItemsPerPage;
              const paginatedForms = groupForms.slice(startIndex, startIndex + sigItemsPerPage);
              const grupoSeleccionado = groupForms.length > 0 && groupForms.every(f => selectedForms.includes(f.id));

              return (
                <section key={groupKey} className="sigm-group">
                  {/* Cabecera del Grupo / Acordeón */}
                  <div
                    className="sigm-group-head"
                    onClick={() => toggleSigGroup(groupKey)}
                  >
                    <span className="sigm-group-title" title={groupKey}>{groupKey}</span>
                    <span className="sigm-count">{groupForms.length}</span>
                    <div className="sigm-group-tools">
                      <button
                        type="button"
                        className="sigm-link"
                        onClick={(e) => {
                          e.stopPropagation();
                          const groupIds = groupForms.map(f => f.id);
                          if (grupoSeleccionado) {
                            setSelectedForms(prev => prev.filter(id => !groupIds.includes(id)));
                          } else {
                            setSelectedForms(prev => [...new Set([...prev, ...groupIds])]);
                          }
                        }}
                      >
                        {grupoSeleccionado ? 'Quitar grupo' : 'Seleccionar grupo'}
                      </button>
                      <span className="sigm-caret">{isExpanded ? '▾' : '▸'}</span>
                    </div>
                  </div>

                  {/* Contenido Desplegado */}
                  {isExpanded && (
                    <div className="sigm-body">
                      <div className="sigm-grid">
                        {paginatedForms.map(form => {
                          const firmas = resumenFirmas(form);
                          const seleccionado = selectedForms.includes(form.id);
                          const bloqueado = estaBloqueadoParaFirma(form, lockThreshold);
                          return (
                            <article
                              key={form.id}
                              className={`sigm-card ${seleccionado ? 'is-sel' : ''} ${firmasFaltantes(form).length > 0 ? 'is-falta' : ''}`}
                              onClick={() => handleSelectForm(form.id)}
                            >
                              <div className="sigm-top">
                                <input
                                  type="checkbox"
                                  checked={seleccionado}
                                  onChange={() => handleSelectForm(form.id)}
                                  onClick={(e) => e.stopPropagation()}
                                  className="sigm-checkbox"
                                  aria-label={`Seleccionar ${form.formCode || form.templateName}`}
                                />
                                <span className="sigm-code" title={form.formCode || ''}>{form.formCode || 'S/C'}</span>
                                {/* 🔢 N° de formulario: es como se lo nombra en planta
                                    ("el 4536"), y sin él había que abrirlo para saberlo. */}
                                <span
                                  className="sigm-code"
                                  title={`N° de formulario: ${form.id}`}
                                  style={{ background: '#0f766e', color: '#fff', marginLeft: '6px' }}
                                >#{form.id}</span>
                                <span className="sigm-days">{calculatePendingTime(form)}</span>
                              </div>

                              <h3 className="sigm-title" title={form.templateName}>{form.templateName}</h3>

                              <div className="sigm-meta">
                                <span>{new Date(form.createdDate).toLocaleDateString('es-ES')}</span>
                                <span title={form.createdByEmail || ''}>{form.createdBy}</span>
                                {form.area && <span>{form.area}</span>}
                              </div>

                              {/* ✍️ Quién falta firmar, sin abrir el formulario */}
                              {firmas.total > 0 && (
                                <div className={`sigm-faltan ${firmas.completo ? 'ok' : ''}`}>
                                  {firmas.completo
                                    ? `Firmado por todos (${firmas.total})`
                                    : `Faltan ${firmas.faltan.length} de ${firmas.total}: `}
                                  {!firmas.completo && firmas.faltan.map((f, i) => (
                                    <span key={`falta-${form.id}-${i}`} className="sigm-nombre">
                                      {f.nombre || 'Sin asignar'}
                                      {f.reemplazos.length > 0 && (
                                        <em title={f.reemplazos.join(', ')}> ({f.reemplazos[0]})</em>
                                      )}
                                      {i < firmas.faltan.length - 1 ? ', ' : ''}
                                    </span>
                                  ))}
                                </div>
                              )}

                              <div className="sigm-actions" onClick={(e) => e.stopPropagation()}>
                                {bloqueado ? (
                                  <button
                                    type="button"
                                    onClick={() => alert(mensajeBloqueoFirma(lockThreshold))}
                                    className="sigm-btn block"
                                  >
                                    Bloqueado &gt;{lockThreshold}h
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedForms([form.id]);
                                      openContractPreview(form.id);
                                    }}
                                    className="sigm-btn sign"
                                  >
                                    {form.unlocked36h ? 'Firmar (habilitado)' : 'Firmar'}
                                  </button>
                                )}

                                {isSGI && (
                                  <button
                                    type="button"
                                    onClick={() => openRejectModal(form.id)}
                                    className="sigm-btn reject"
                                  >
                                    Rechazar
                                  </button>
                                )}
                              </div>
                            </article>
                          );
                        })}
                      </div>

                      {/* Paginación interna del grupo */}
                      {totalPages > 1 && (
                        <div className="sigm-pager">
                          <button
                            type="button"
                            disabled={currentPage === 1}
                            onClick={() => handleSigPageChange(groupKey, currentPage - 1)}
                            className="sigm-btn-ghost"
                          >
                            ← Anterior
                          </button>

                          <span className="sigm-pager-info">
                            {currentPage} / {totalPages} · {groupForms.length} registros
                          </span>

                          <button
                            type="button"
                            disabled={currentPage === totalPages}
                            onClick={() => handleSigPageChange(groupKey, currentPage + 1)}
                            className="sigm-btn-ghost"
                          >
                            Siguiente →
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </section>
              );
            })}
          </>
        )}
      </div>
      </>
      )}

      {/* === PESTAÑA: TIEMPOS Y RECHAZOS === */}
      {mainTab === 'timing' && (
        <div className="timing-dashboard">
          {/* Controles del reporte */}
          <div style={{
            display: 'flex',
            gap: '12px',
            alignItems: 'center',
            marginBottom: '1.5rem',
            flexWrap: 'wrap'
          }}>
            <label style={{ fontWeight: 600, color: '#374151', fontSize: '0.9rem' }}>Período:</label>
            <select
              value={timingDays}
              onChange={(e) => { setTimingDays(Number(e.target.value)); loadTimingReport(Number(e.target.value)); }}
              style={{
                padding: '8px 12px',
                borderRadius: '8px',
                border: '1px solid #d1d5db',
                fontSize: '0.9rem',
                background: 'white'
              }}
            >
              <option value={7}>Últimos 7 días</option>
              <option value={15}>Últimos 15 días</option>
              <option value={30}>Últimos 30 días</option>
              <option value={60}>Últimos 60 días</option>
              <option value={90}>Últimos 90 días</option>
            </select>

            <label style={{ fontWeight: 600, color: '#374151', fontSize: '0.9rem', marginLeft: '12px' }}>Filtrar:</label>
            <select
              value={timingFilter}
              onChange={(e) => setTimingFilter(e.target.value)}
              style={{
                padding: '8px 12px',
                borderRadius: '8px',
                border: '1px solid #d1d5db',
                fontSize: '0.9rem',
                background: 'white'
              }}
            >
              <option value="all">Todos</option>
              <option value="signed">Firmados</option>
              <option value="pending">Pendientes</option>
              <option value="rejected">Rechazados</option>
            </select>

            {/* ⏱️ Demora: para ver de un vistazo los que se están atrasando. */}
            <select
              value={timingDelay}
              onChange={(e) => setTimingDelay(e.target.value)}
              title="Filtrar por demora de la firma"
              style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.9rem', background: 'white', marginLeft: '12px' }}
            >
              <option value="todos">Demora: todas</option>
              <option value="ok">⏱️ A tiempo (&lt; 24 h)</option>
              <option value="atrasado">⚠️ Atrasado (24 a 72 h)</option>
              <option value="muy">🔴 Muy atrasado (&gt; 72 h)</option>
              <option value="sin">— Sin tiempo calculado</option>
            </select>

            {/* 🔎 Búsqueda en el reporte: por N° de formulario, código, área,
                quién firmó o motivo del rechazo. */}
            <input
              type="text"
              value={timingSearch}
              onChange={(e) => setTimingSearch(e.target.value)}
              placeholder="Buscar #form, código, área, motivo…"
              style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.9rem', background: 'white', marginLeft: '12px', minWidth: '230px' }}
            />

            {/* 🗂️ Área y plantilla */}
            <select
              value={timingArea}
              onChange={(e) => setTimingArea(e.target.value)}
              title="Filtrar por área"
              style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.9rem', background: 'white', marginLeft: '12px' }}
            >
              <option value="">Todas las áreas</option>
              {timingAreas.map(a => <option key={a} value={a}>{a}</option>)}
            </select>

            <select
              value={timingTemplate}
              onChange={(e) => setTimingTemplate(e.target.value)}
              title="Filtrar por formulario"
              style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.9rem', background: 'white', marginLeft: '12px' }}
            >
              <option value="">Todos los formularios</option>
              {timingTemplates.map(c => <option key={c} value={c}>{c}</option>)}
            </select>

            {/* ❌ Motivo del rechazo */}
            <select
              value={timingMotivo}
              onChange={(e) => setTimingMotivo(e.target.value)}
              title="Filtrar por motivo de rechazo"
              style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.9rem', background: 'white', marginLeft: '12px' }}
            >
              <option value="">Cualquier motivo</option>
              {timingMotivos.map(m => <option key={m} value={m}>{m.length > 40 ? `${m.slice(0, 40)}…` : m}</option>)}
            </select>

            {/* 🔢 N° de formulario */}
            <input
              type="text"
              value={timingFormNum}
              onChange={(e) => setTimingFormNum(e.target.value)}
              placeholder="# de formulario"
              title="Filtrar por número de formulario (ej. 4536)"
              style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.9rem', background: 'white', marginLeft: '12px', width: '150px' }}
            />

            {/* 📅 Fechas: del registro */}
            <span style={{ marginLeft: '12px', fontSize: '0.85rem', color: '#475569', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              Fecha:
              <input
                type="date"
                value={timingDesde}
                onChange={(e) => {
                  const v = e.target.value;
                  setTimingDesde(v);
                  // Si el rango pedido es más largo que lo cargado, se recarga
                  // con los días necesarios para que haya datos.
                  if (v) {
                    const dias = Math.ceil((Date.now() - new Date(`${v}T00:00:00`).getTime()) / 86400000) + 1;
                    if (dias > timingDays && dias <= 3650) {
                      setTimingDays(dias);
                      loadTimingReport(dias);
                    }
                  }
                }}
                style={{ padding: '8px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.9rem' }}
              />
              a
              <input
                type="date"
                value={timingHasta}
                onChange={(e) => {
                  const v = e.target.value;
                  setTimingHasta(v);
                  if (v) {
                    const dias = Math.ceil((Date.now() - new Date(`${v}T00:00:00`).getTime()) / 86400000) + 1;
                    if (dias > timingDays && dias <= 3650) {
                      setTimingDays(dias);
                      loadTimingReport(dias);
                    }
                  }
                }}
                style={{ padding: '8px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.9rem' }}
              />
            </span>

            {/* ⏱️ Demora exacta */}
            <span style={{ marginLeft: '12px', fontSize: '0.85rem', color: '#475569', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              Demora (h):
              <input
                type="number" min="0" step="1" value={timingHorasMin}
                onChange={(e) => setTimingHorasMin(e.target.value)}
                placeholder="mín"
                style={{ width: '72px', padding: '8px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.9rem' }}
              />
              a
              <input
                type="number" min="0" step="1" value={timingHorasMax}
                onChange={(e) => setTimingHorasMax(e.target.value)}
                placeholder="máx"
                style={{ width: '72px', padding: '8px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.9rem' }}
              />
            </span>

            <button
              type="button"
              onClick={() => {
                setTimingSearch('');
                setTimingDelay('todos');
                setTimingArea('');
                setTimingTemplate('');
                setTimingMotivo('');
                setTimingHorasMin('');
                setTimingHorasMax('');
                setTimingDesde('');
                setTimingHasta('');
                setTimingFormNum('');
              }}
              title="Quitar todos los filtros del reporte"
              style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontSize: '0.85rem', fontWeight: 600, cursor: 'pointer', marginLeft: '12px' }}
            >✕ Limpiar</button>

            <button
              onClick={() => loadTimingReport()}
              style={{
                padding: '8px 16px',
                borderRadius: '8px',
                border: 'none',
                background: 'linear-gradient(135deg, #3b82f6, #1e40af)',
                color: 'white',
                fontWeight: 600,
                cursor: 'pointer',
                fontSize: '0.9rem'
              }}
            >
              🔄 Actualizar
            </button>
          </div>

          {timingLoading ? (
            <div style={{ textAlign: 'center', padding: '3rem' }}>
              <div className="loading-spinner"></div>
              <p>Cargando reporte de tiempos...</p>
            </div>
          ) : timingReport ? (
            <>
              {/* Resumen de tiempos */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                gap: '1rem',
                marginBottom: '1.5rem'
              }}>
                <div style={{
                  background: 'white',
                  borderRadius: '12px',
                  padding: '1.2rem',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                  borderLeft: '4px solid #3b82f6',
                  textAlign: 'center'
                }}>
                  <div style={{ fontSize: '2rem', fontWeight: 700, color: '#1e40af' }}>
                    {timingReport.averageHoursToSign < 24
                      ? `${Math.round(timingReport.averageHoursToSign)}h`
                      : `${Math.round(timingReport.averageHoursToSign / 24)}d`}
                  </div>
                  <div style={{ fontSize: '0.85rem', color: '#6b7280', marginTop: '4px' }}>Promedio para firmar</div>
                </div>
                <div style={{
                  background: 'white',
                  borderRadius: '12px',
                  padding: '1.2rem',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                  borderLeft: '4px solid #10b981',
                  textAlign: 'center'
                }}>
                  <div style={{ fontSize: '2rem', fontWeight: 700, color: '#059669' }}>
                    {timingReport.fastestHours < 1
                      ? `${Math.round(timingReport.fastestHours * 60)}min`
                      : timingReport.fastestHours < 24
                        ? `${Math.round(timingReport.fastestHours)}h`
                        : `${Math.round(timingReport.fastestHours / 24)}d`}
                  </div>
                  <div style={{ fontSize: '0.85rem', color: '#6b7280', marginTop: '4px' }}>Más rápido</div>
                </div>
                <div style={{
                  background: 'white',
                  borderRadius: '12px',
                  padding: '1.2rem',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                  borderLeft: '4px solid #f59e0b',
                  textAlign: 'center'
                }}>
                  <div style={{ fontSize: '2rem', fontWeight: 700, color: '#d97706' }}>
                    {timingReport.slowestHours < 24
                      ? `${Math.round(timingReport.slowestHours)}h`
                      : `${Math.round(timingReport.slowestHours / 24)}d`}
                  </div>
                  <div style={{ fontSize: '0.85rem', color: '#6b7280', marginTop: '4px' }}>Más lento</div>
                </div>
                <div style={{
                  background: 'white',
                  borderRadius: '12px',
                  padding: '1.2rem',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                  borderLeft: '4px solid #ef4444',
                  textAlign: 'center'
                }}>
                  <div style={{ fontSize: '2rem', fontWeight: 700, color: '#dc2626' }}>
                    {timingReport.totalRejected}
                  </div>
                  <div style={{ fontSize: '0.85rem', color: '#6b7280', marginTop: '4px' }}>Rechazados</div>
                </div>
              </div>

              {/* Barras de distribución */}
              <div style={{
                background: 'white',
                borderRadius: '12px',
                padding: '1.5rem',
                boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                marginBottom: '1.5rem'
              }}>
                <h3 style={{ margin: '0 0 1rem 0', color: '#1f2937', fontSize: '1rem' }}>📊 Distribución de tiempos de firma</h3>
                <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: '150px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                      <span style={{ fontSize: '0.85rem', color: '#374151' }}>✅ Menos de 24h</span>
                      <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>{timingReport.signedWithin24h}</span>
                    </div>
                    <div style={{ height: '10px', background: '#e5e7eb', borderRadius: '5px', overflow: 'hidden' }}>
                      <div style={{
                        height: '100%',
                        width: `${timingReport.totalSigned > 0 ? (timingReport.signedWithin24h / timingReport.totalSigned) * 100 : 0}%`,
                        background: 'linear-gradient(90deg, #10b981, #059669)',
                        borderRadius: '5px',
                        transition: 'width 0.5s'
                      }} />
                    </div>
                  </div>
                  <div style={{ flex: 1, minWidth: '150px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                      <span style={{ fontSize: '0.85rem', color: '#374151' }}>⚠️ 24h - 72h</span>
                      <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>{timingReport.signedAfter24h}</span>
                    </div>
                    <div style={{ height: '10px', background: '#e5e7eb', borderRadius: '5px', overflow: 'hidden' }}>
                      <div style={{
                        height: '100%',
                        width: `${timingReport.totalSigned > 0 ? (timingReport.signedAfter24h / timingReport.totalSigned) * 100 : 0}%`,
                        background: 'linear-gradient(90deg, #f59e0b, #d97706)',
                        borderRadius: '5px',
                        transition: 'width 0.5s'
                      }} />
                    </div>
                  </div>
                  <div style={{ flex: 1, minWidth: '150px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                      <span style={{ fontSize: '0.85rem', color: '#374151' }}>🔴 Más de 72h</span>
                      <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>{timingReport.signedAfter72h}</span>
                    </div>
                    <div style={{ height: '10px', background: '#e5e7eb', borderRadius: '5px', overflow: 'hidden' }}>
                      <div style={{
                        height: '100%',
                        width: `${timingReport.totalSigned > 0 ? (timingReport.signedAfter72h / timingReport.totalSigned) * 100 : 0}%`,
                        background: 'linear-gradient(90deg, #ef4444, #dc2626)',
                        borderRadius: '5px',
                        transition: 'width 0.5s'
                      }} />
                    </div>
                  </div>
                </div>
              </div>

              {/* Tabla detallada */}
              <div style={{
                background: 'white',
                borderRadius: '12px',
                boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                overflow: 'hidden'
              }}>
                <div style={{
                  padding: '1rem 1.5rem',
                  borderBottom: '1px solid #e5e7eb',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}>
                  <h3 style={{ margin: 0, color: '#1f2937', fontSize: '1rem' }}>📋 Detalle de formularios</h3>
                  <span style={{ fontSize: '0.85rem', color: '#6b7280' }}>
                    {detallesTiming.length} registros
                  </span>
                </div>
                <div style={{ maxHeight: '500px', overflowY: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', position: 'sticky', top: 0, zIndex: 1 }}>
                        <th style={{ padding: '10px 12px', textAlign: 'left', borderBottom: '2px solid #e5e7eb', color: '#374151', fontWeight: 600 }}>Formulario</th>
                        <th style={{ padding: '10px 12px', textAlign: 'left', borderBottom: '2px solid #e5e7eb', color: '#374151', fontWeight: 600 }}>Área</th>
                        <th style={{ padding: '10px 12px', textAlign: 'left', borderBottom: '2px solid #e5e7eb', color: '#374151', fontWeight: 600 }}>Creado</th>
                        <th style={{ padding: '10px 12px', textAlign: 'left', borderBottom: '2px solid #e5e7eb', color: '#374151', fontWeight: 600 }}>Estado</th>
                        <th style={{ padding: '10px 12px', textAlign: 'left', borderBottom: '2px solid #e5e7eb', color: '#374151', fontWeight: 600 }}>Tiempo</th>
                        <th style={{ padding: '10px 12px', textAlign: 'left', borderBottom: '2px solid #e5e7eb', color: '#374151', fontWeight: 600 }}>Firmado por / Motivo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detallesTiming.map((item, idx) => (
                          <tr key={idx} style={{
                            borderBottom: '1px solid #f1f5f9',
                            background: item.status === 'rejected' ? '#fef2f2' : item.status === 'signed' ? '#f0fdf4' : '#fffbeb'
                          }}>
                            <td style={{ padding: '10px 12px' }}>
                              <div style={{ fontWeight: 600, color: '#1f2937' }}>{item.templateName}</div>
                              <div style={{ fontSize: '0.8rem', color: '#6b7280' }}>{item.formCode} · #{item.filledFormId}</div>
                            </td>
                            <td style={{ padding: '10px 12px', color: '#4b5563' }}>{item.area}</td>
                            <td style={{ padding: '10px 12px', color: '#4b5563', whiteSpace: 'nowrap' }}>
                              {new Date(item.createdDate).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' })}
                            </td>
                            <td style={{ padding: '10px 12px' }}>
                              <span style={{
                                display: 'inline-block',
                                padding: '3px 10px',
                                borderRadius: '20px',
                                fontSize: '0.78rem',
                                fontWeight: 600,
                                background: item.status === 'signed' ? '#dcfce7' : item.status === 'rejected' ? '#fee2e2' : '#fef3c7',
                                color: item.status === 'signed' ? '#166534' : item.status === 'rejected' ? '#991b1b' : '#92400e'
                              }}>
                                {item.status === 'signed' ? '✅ Firmado' : item.status === 'rejected' ? '❌ Rechazado' : '⏳ Pendiente'}
                              </span>
                            </td>
                            <td style={{ padding: '10px 12px', fontWeight: 600, color: item.hoursToSign != null ? (Math.abs(item.hoursToSign) < 24 ? '#059669' : Math.abs(item.hoursToSign) < 72 ? '#d97706' : '#dc2626') : '#6b7280' }}>
                              {item.timingLabel || (item.status === 'pending' ? calculatePendingTime(item) : '—')}
                            </td>
                            <td style={{ padding: '10px 12px' }}>
                              {item.status === 'signed' && (
                                <div>
                                  <div style={{ color: '#374151' }}>{item.signedBy}</div>
                                  {item.signedDate && (
                                    <div style={{ fontSize: '0.8rem', color: '#6b7280' }}>
                                      {new Date(item.signedDate).toLocaleString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                                    </div>
                                  )}
                                </div>
                              )}
                              {item.status === 'rejected' && (
                                <div>
                                  <div style={{ color: '#991b1b', fontWeight: 500 }}>
                                    {item.rejectionReason || 'Sin motivo especificado'}
                                  </div>
                                  <div style={{ fontSize: '0.8rem', color: '#6b7280' }}>
                                    Por: {item.rejectedBy}
                                    {item.rejectedDate && ` · ${new Date(item.rejectedDate).toLocaleDateString('es-ES')}`}
                                  </div>
                                </div>
                              )}
                              {item.status === 'pending' && (
                                <span style={{ color: '#6b7280', fontStyle: 'italic' }}>Esperando firma...</span>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                  {detallesTiming.length === 0 && (
                    <div style={{ textAlign: 'center', padding: '2rem', color: '#6b7280' }}>
                      No hay datos para el filtro seleccionado
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div style={{ textAlign: 'center', padding: '3rem', color: '#6b7280' }}>
              <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>📊</div>
              <p>No se pudo cargar el reporte. Haz clic en "Actualizar" para intentar nuevamente.</p>
            </div>
          )}
        </div>
      )}

      {/* Modal de Vista Previa del Contrato */}
      {/* 🖼️ Visor a pantalla completa (se cierra con Escape, la ✕ o el botón Atrás) */}
      {imagenAmpliada && (
        <VisorImagen
          src={imagenAmpliada.src}
          titulo={imagenAmpliada.titulo}
          onClose={() => setImagenAmpliada(null)}
        />
      )}

      {showContractPreview && (
        <div className="modal-overlay" onClick={() => setShowContractPreview(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{
            width: '100vw',
            height: '100dvh',
            maxWidth: '100vw',
            maxHeight: '100dvh',
            borderRadius: 0,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            margin: 0
          }}>
            <div className="modal-header" style={{
              background: 'linear-gradient(135deg, #1e40af, #3b82f6)',
              color: 'white',
              padding: '1rem 1.5rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexShrink: 0
            }}>
              <h2 style={{ margin: 0, fontSize: '1.3rem' }}>📋 Revisión del Formulario</h2>
              <button
                onClick={() => setShowContractPreview(false)}
                style={{ color: 'white', fontSize: '1.5rem', background: 'none', border: 'none', cursor: 'pointer' }}
              >
                ×
              </button>
            </div>

            {contractLoading ? (
              <div style={{ padding: '3rem', textAlign: 'center' }}>
                <div className="loading-spinner"></div>
                <p style={{ marginTop: '1rem', color: '#6b7280' }}>Cargando formulario...</p>
              </div>
            ) : contractFormData && contractTemplate ? (
              <>
                <div style={{
                  padding: '10px 20px',
                  background: '#fef3c7',
                  borderBottom: '1px solid #fcd34d',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  flexShrink: 0
                }}>
                  <span style={{ fontSize: '1.2rem' }}>⚠️</span>
                  <span style={{ color: '#92400e', fontSize: '0.9rem', fontWeight: 500 }}>
                    Lee el formulario completo antes de firmar. Desplázate hasta el final para habilitar el botón de firma.
                  </span>
                </div>

                <div
                  ref={contractRef}
                  onScroll={handleContractScroll}
                  style={{
                    flex: 1,
                    overflow: 'auto',
                    padding: '1.5rem 2rem',
                    background: '#f8fafc'
                  }}
                >
                  {/* Info del formulario */}
                  <div style={{
                    background: 'white',
                    borderRadius: '12px',
                    padding: '1.2rem',
                    marginBottom: '1rem',
                    border: '1px solid #e5e7eb',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.05)'
                  }}>
                    <h3 style={{ margin: '0 0 12px 0', color: '#1e40af', fontSize: '1.3rem' }}>
                      📄 {contractTemplate.nombre || 'Formulario'}
                    </h3>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                      {contractTemplate.codigo && (
                        <div style={{ fontSize: '1rem' }}>
                          <strong>Código:</strong> {contractTemplate.codigo}
                        </div>
                      )}
                      <div style={{ fontSize: '1rem' }}>
                        <strong>Fecha:</strong> {new Date(contractFormData.createdAt || contractFormData.createdDate).toLocaleDateString('es-ES')}
                      </div>
                      {contractFormData.filledBy && (
                        <div style={{ fontSize: '1rem' }}>
                          <strong>Llenado por:</strong> {contractFormData.filledBy}
                        </div>
                      )}
                      {contractFormData.area && (
                        <div style={{ fontSize: '1rem' }}>
                          <strong>Área:</strong> {contractFormData.area}
                        </div>
                      )}
                      {(contractTemplate?.supervisa || contractFormData?.supervisa) && (
                        <div style={{ fontSize: '1rem' }}>
                          <strong>Proceso - Productivo:</strong> {contractTemplate?.supervisa || contractFormData?.supervisa}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Header Data */}
                  {contractFormData.headerData && typeof contractFormData.headerData === 'object' && Object.keys(contractFormData.headerData).length > 0 && (
                    <div style={{
                      background: 'white',
                      borderRadius: '12px',
                      padding: '1.2rem',
                      marginBottom: '1rem',
                      border: '1px solid #e5e7eb',
                      boxShadow: '0 1px 3px rgba(0,0,0,0.05)'
                    }}>
                      <h4 style={{ margin: '0 0 10px 0', color: '#374151' }}>📝 Datos del Encabezado</h4>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px' }}>
                        {Object.entries(contractFormData.headerData).map(([key, value]) => (
                          <div key={key} style={{ fontSize: '0.9rem', padding: '4px 0' }}>
                            <strong style={{ color: '#6b7280' }}>{key}:</strong>{' '}
                            {value && typeof value === 'string' && (value.startsWith('https://res.cloudinary.com') || value.startsWith('data:image') || /\.(jpg|jpeg|png|gif|webp|svg)(\?|$)/i.test(value))
                              ? <img src={urlImagen(value)} alt={key} style={{ maxWidth: '100%', maxHeight: '120px', objectFit: 'contain', borderRadius: '6px', marginTop: '4px', display: 'block', border: '1px solid #e5e7eb' }} onClick={(e) => { e.stopPropagation(); descargarImagen(value, key); }} title="Clic para descargar" />
                              : <span style={{ color: '#111827' }}>{value || '-'}</span>
                            }
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Body Data - Secciones y Tablas */}
                  {contractFormData.bodyData && Array.isArray(contractFormData.bodyData) && contractFormData.bodyData.map((elementData, elementIndex) => {
                    const templateElement = contractTemplate.bodyElements?.[elementIndex];
                    if (!templateElement) return null;

                    // Renderizar SECCIÓN
                    if (templateElement.type === 'section') {
                      const sectionData = elementData?.data || {};
                      return (
                        <div key={templateElement.id || elementIndex} style={{
                          background: 'white',
                          borderRadius: '12px',
                          padding: '1.2rem',
                          marginBottom: '1rem',
                          border: '1px solid #e5e7eb',
                          boxShadow: '0 1px 3px rgba(0,0,0,0.05)'
                        }}>
                          <h4 style={{ margin: '0 0 10px 0', color: '#374151' }}>📋 {templateElement.title}</h4>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px' }}>
                            {Object.entries(sectionData).map(([key, value]) => {
                              const displayValue = Array.isArray(value) ? value.join(', ') : (typeof value === 'boolean' ? (value ? 'Sí' : 'No') : value);
                              const isImage = value && typeof value === 'string' && (value.startsWith('https://res.cloudinary.com') || value.startsWith('data:image') || /\.(jpg|jpeg|png|gif|webp|svg)(\?|$)/i.test(value));
                              return (
                                <div key={key} style={{ fontSize: '0.9rem', padding: '4px 0' }}>
                                  <strong style={{ color: '#6b7280' }}>{key}:</strong>{' '}
                                  {isImage
                                    ? <img src={urlImagen(value)} alt={key} style={{ maxWidth: '100%', maxHeight: '120px', objectFit: 'contain', borderRadius: '6px', marginTop: '4px', display: 'block', border: '1px solid #e5e7eb' }} onClick={(e) => { e.stopPropagation(); descargarImagen(value, key); }} title="Clic para descargar" />
                                    : <span style={{ color: '#111827' }}>{displayValue || '-'}</span>
                                  }
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    }

                    // Renderizar NOTA ESTÁTICA
                    if (templateElement.type === 'nota_estatica') {
                      return (
                        <div key={templateElement.id || elementIndex} style={{
                          margin: '10px 0',
                          border: '1.5px solid #92400e',
                          borderLeft: '5px solid #d97706',
                          borderRadius: '4px',
                          background: '#fffbeb',
                          padding: '12px 16px',
                          fontSize: '0.9rem',
                          color: '#1c1917',
                          lineHeight: '1.6'
                        }}>
                          <TituloNota title={templateElement.title} />
                          {templateElement.imagen && (
                            <img src={templateElement.imagen} alt="Nota" style={{ maxWidth: '100%', maxHeight: '300px', borderRadius: '4px', marginBottom: '10px', display: 'block' }} />
                          )}
                          <TextoEnriquecido texto={templateElement.contenido || templateElement.texto} />
                        </div>
                      );
                    }

                    // Renderizar TINAS
                    if (templateElement.type === 'tinas') {
                      const config = templateElement.config || {};
                      const groups = config.groups || [];
                      const fields = config.fields || [];
                      const cycles = config.cycles || 3;
                      const tinasData = (elementData && elementData.data) ? elementData.data : {};
                      
                      const allTinas = groups.flatMap((g, gIdx) =>
                        Array.from({ length: g.count }, (_, tIdx) => ({
                          key: `g${gIdx}_t${tIdx}`,
                          label: (g.labels || [])[tIdx] || `TINA ${tIdx + 1}`,
                          groupName: g.name || `Grupo ${gIdx + 1}`,
                          groupIdx: gIdx,
                          count: g.count
                        }))
                      );
                      
                      return (
                        <div key={templateElement.id || elementIndex} style={{
                          background: 'white',
                          borderRadius: '12px',
                          padding: '1.2rem',
                          marginBottom: '1rem',
                          border: '1px solid #e5e7eb',
                          boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                          overflow: 'auto'
                        }}>
                          <h4 style={{ margin: '0 0 10px 0', color: '#374151' }}>🧊 {templateElement.title || 'Control de Tinas'}</h4>
                          <div style={{ overflowX: 'auto' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                              <thead>
                                <tr>
                                  <th rowSpan={2} style={{ background: '#035b8d', color: 'white', minWidth: '120px', padding: '8px', border: '1px solid #e5e7eb' }}>Ciclo / Campo</th>
                                  {groups.map((g, gIdx) => (
                                    <th key={gIdx} colSpan={g.count} style={{ background: '#035b8d', color: 'white', textAlign: 'center', padding: '8px', border: '1px solid #e5e7eb' }}>
                                      {g.name && g.name.includes('___') ? (
                                        <span><strong>{tinasData[`g${gIdx}_customName`] || '___'}</strong> {g.name.replace('___', '').trim()}</span>
                                      ) : g.name}
                                    </th>
                                  ))}
                                </tr>
                                <tr>
                                  {allTinas.map(tina => {
                                    const customLabel = tinasData[tina.key]?._customLabel;
                                    const displayLabel = tina.label.includes('___') ? `${customLabel || '___'} ${tina.label.replace('___', '').trim()}` : tina.label;
                                    return (
                                      <th key={tina.key} style={{ background: '#0284c7', color: 'white', textAlign: 'center', padding: '6px', border: '1px solid #e5e7eb' }}>
                                        {displayLabel}
                                      </th>
                                    );
                                  })}
                                </tr>
                              </thead>
                              <tbody>
                                {Array.from({ length: cycles }).map((_, cycleIdx) =>
                                  fields.map((field, fi) => (
                                    <tr key={`${cycleIdx}-${fi}`} style={{ background: (cycleIdx * fields.length + fi) % 2 === 0 ? '#fff' : '#f8fafc' }}>
                                      <td style={{ padding: '6px', border: '1px solid #e5e7eb', fontWeight: 600, whiteSpace: 'nowrap' }}>
                                        C{cycleIdx + 1} - {field.label}{field.suffix ? ` (${field.suffix})` : ''}
                                      </td>
                                      {allTinas.map(tina => {
                                        const val = tinasData[tina.key]?.[cycleIdx]?.[field.label];
                                        return (
                                          <td key={`${tina.key}-${cycleIdx}-${fi}`} style={{ padding: '6px', border: '1px solid #e5e7eb', textAlign: 'center' }}>
                                            {Array.isArray(val) ? val.join(', ') : (typeof val === 'boolean' ? (val ? 'Sí' : 'No') : val || '-')}
                                          </td>
                                        );
                                      })}
                                    </tr>
                                  ))
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    }

                    // Renderizar TABLA
                    if (templateElement.type === 'table') {
                      let tableRows = [];
                      if (elementData?.rows && Array.isArray(elementData.rows)) {
                        tableRows = elementData.rows;
                      } else if (elementData?.data && Array.isArray(elementData.data)) {
                        tableRows = elementData.data;
                      } else if (Array.isArray(elementData)) {
                        tableRows = elementData;
                      }

                      return (
                        <div key={templateElement.id || elementIndex} style={{
                          background: 'white',
                          borderRadius: '12px',
                          padding: '1.2rem',
                          marginBottom: '1rem',
                          border: '1px solid #e5e7eb',
                          boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                          overflow: 'auto'
                        }}>
                          <h4 style={{ margin: '0 0 10px 0', color: '#374151' }}>📊 {templateElement.title}</h4>
                          <div style={{ overflowX: 'auto' }}>
                            <table style={{
                              width: '100%',
                              borderCollapse: 'collapse',
                              fontSize: '0.95rem'
                            }}>
                              <thead>
                                <tr style={{ background: '#dbeafe' }}>
                                  <th style={{ padding: '10px 8px', border: '1px solid #bfdbfe', fontWeight: 700, color: '#1e3a8a' }}>#</th>
                                  {templateElement.columns?.map((col, colIndex) => (
                                    <th key={colIndex} style={{ padding: '10px 8px', border: '1px solid #bfdbfe', fontWeight: 700, color: '#1e3a8a', whiteSpace: 'nowrap' }}>
                                      {col.label || col.header || col.name || col.id || `Col ${colIndex + 1}`}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {tableRows.map((row, rowIndex) => (
                                  <tr key={rowIndex} style={{ background: rowIndex % 2 === 0 ? '#fff' : '#f0f7ff' }}>
                                    <td style={{ padding: '8px', border: '1px solid #e5e7eb', textAlign: 'center', fontWeight: 600 }}>{rowIndex + 1}</td>
                                    {templateElement.columns?.map((col, colIndex) => {
                                      const colLabel = (col.label || col.header || '').trim();
                                      const colId = (col.id || col.name || '').trim();
                                      let cellValue = row[colLabel] ?? row[col.header] ?? row[colId] ?? row[col.name];
                                      
                                      if (cellValue === undefined || cellValue === null || cellValue === '') {
                                        const targetClean = colLabel.toUpperCase().replace(/[^A-Z0-9]/g, '');
                                        const foundKey = Object.keys(row).find(key => {
                                          const keyClean = key.toUpperCase().replace(/[^A-Z0-9]/g, '');
                                          if (keyClean === targetClean && targetClean !== '') return true;
                                          if (key.toUpperCase().includes(colLabel.toUpperCase()) && colLabel !== '') return true;
                                          return false;
                                        });
                                        if (foundKey) cellValue = row[foundKey];
                                      }

                                      const displayValue = Array.isArray(cellValue) ? cellValue.join(', ') : (typeof cellValue === 'boolean' ? (cellValue ? 'Sí' : 'No') : cellValue);
                                      const isImageValue = displayValue && typeof displayValue === 'string' && (displayValue.startsWith('https://res.cloudinary.com') || displayValue.startsWith('data:image') || /\.(jpg|jpeg|png|gif|webp|svg)(\?|$)/i.test(displayValue));
                                      return (
                                        <td key={colIndex} style={{ padding: '8px', border: '1px solid #e5e7eb', textAlign: 'center' }}>
                                          {isImageValue
                                            ? <img src={urlImagen(displayValue)} alt="img" style={{ maxWidth: '80px', maxHeight: '80px', objectFit: 'contain', borderRadius: '4px' }} onClick={(e) => { e.stopPropagation(); descargarImagen(displayValue, `Imagen - ${key}`); }} title="Clic para descargar" />
                                            : (displayValue !== undefined && displayValue !== null && displayValue !== '' ? String(displayValue) : '-')
                                          }
                                        </td>
                                      );
                                    })}
                                  </tr>
                                ))}
                                {tableRows.length === 0 && (
                                  <tr><td colSpan={(templateElement.columns?.length || 0) + 1} style={{ padding: '12px', textAlign: 'center', color: '#6b7280' }}>No hay datos</td></tr>
                                )}
                                {templateElement.mostrarTotales && tableRows.length > 0 && (
                                  <tr style={{ background: '#dbeafe', fontWeight: 'bold' }}>
                                    <td style={{ padding: '8px', border: '1px solid #e5e7eb', textAlign: 'center' }}>Total</td>
                                    {templateElement.columns?.map((col, colIndex) => {
                                      const isColNumber = tableRows.some(r => typeof r[col.label || col.header] === 'number');
                                      if (isColNumber || (col.type === 'number' || col.type === 'formula')) {
                                        const total = tableRows.reduce((sum, r) => sum + (Number(r[col.label || col.header] || r[col.id || col.name]) || 0), 0);
                                        return <td key={colIndex} style={{ padding: '8px', border: '1px solid #e5e7eb', textAlign: 'center' }}>{total % 1 !== 0 ? total.toFixed(2) : total}</td>;
                                      }
                                      return <td key={colIndex} style={{ padding: '8px', border: '1px solid #e5e7eb', textAlign: 'center' }}>-</td>;
                                    })}
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    }
                    return null;
                  })}

                  {/* Observaciones */}
                  {contractFormData.observaciones && (
                    <div style={{
                      background: 'white',
                      borderRadius: '12px',
                      padding: '1.2rem',
                      marginBottom: '1rem',
                      border: '1px solid #e5e7eb'
                    }}>
                      <h4 style={{ margin: '0 0 10px 0', color: '#374151' }}>💬 Observaciones</h4>
                      <p style={{ margin: 0, color: '#4b5563', whiteSpace: 'pre-wrap' }}>{contractFormData.observaciones}</p>
                    </div>
                  )}

                  {/* ✍️ FIRMAS: quién ya firmó (con su imagen) y quién falta */}
                  {(() => {
                    const puestos = Array.isArray(contractTemplate?.firmas) ? contractTemplate.firmas : [];
                    if (puestos.length === 0) return null;
                    const puestas = contractFormData?.firmasData || {};
                    const norm = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                      .toLowerCase().replace(/\s+/g, ' ').trim();
                    const datoDe = (puesto) => {
                      const clave = Object.keys(puestas).find(k => norm(k) === norm(puesto));
                      return clave ? puestas[clave] : null;
                    };
                    const conImagen = (d) => !!(d?.firma?.url || d?.firma?.base64);
                    const faltan = puestos.filter(p => !conImagen(datoDe(p?.puesto)));

                    return (
                      <div style={{
                        background: 'white', borderRadius: '12px', padding: '1.2rem',
                        marginBottom: '1rem', border: `2px solid ${faltan.length > 0 ? '#fcd34d' : '#bbf7d0'}`,
                      }}>
                        <h3 style={{ margin: '0 0 4px 0', color: faltan.length > 0 ? '#92400e' : '#166534', fontSize: '1.15rem' }}>
                          ✍️ Firmas
                        </h3>
                        <p style={{ margin: '0 0 12px 0', fontSize: '0.9rem', color: '#6b7280' }}>
                          {faltan.length === 0
                            ? `Firmado por todos (${puestos.length}).`
                            : `Faltan ${faltan.length} de ${puestos.length}. Los que faltan van en amarillo.`}
                        </p>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '10px' }}>
                          {puestos.map((p, i) => {
                            const dato = datoDe(p?.puesto);
                            const firmado = conImagen(dato);
                            const reemplazos = Array.isArray(p?.reemplazos) ? p.reemplazos.filter(Boolean) : [];
                            return (
                              <div key={`firma-rev-${i}`} style={{
                                border: `1px solid ${firmado ? '#bbf7d0' : '#fcd34d'}`,
                                background: firmado ? '#f0fdf4' : '#fffbeb',
                                borderRadius: '10px', padding: '10px',
                              }}>
                                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: firmado ? '#166534' : '#92400e' }}>
                                  {firmado ? '✅ FIRMADO' : '⚠️ FALTA FIRMAR'}
                                </div>
                                <div style={{ fontWeight: 600, marginTop: '2px' }}>
                                  {dato?.nombre || p?.nombreCompleto || 'Sin asignar'}
                                </div>
                                <div style={{ fontSize: '0.8rem', color: '#6b7280' }}>{p?.puesto}</div>

                                {firmado ? (
                                  <>
                                    <img
                                      src={urlImagen(dato.firma.url || dato.firma.base64)}
                                      alt={`Firma de ${dato?.nombre || p?.puesto}`}
                                      style={{ maxHeight: '58px', maxWidth: '100%', objectFit: 'contain',
                                               background: 'white', borderRadius: '6px', marginTop: '6px', display: 'block' }}
                                    />
                                    {(dato?.fecha || dato?.hora) && (
                                      <div style={{ fontSize: '0.75rem', color: '#6b7280', marginTop: '4px' }}>
                                        {dato.fecha || ''} {dato.hora || ''}
                                      </div>
                                    )}
                                  </>
                                ) : (
                                  reemplazos.length > 0 && (
                                    <div style={{ fontSize: '0.75rem', color: '#92400e', marginTop: '6px', fontStyle: 'italic' }}
                                         title={reemplazos.join(', ')}>
                                      puede firmar su reemplazo: {reemplazos[0]}
                                    </div>
                                  )
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Indicador de fin de documento */}
                  <div style={{
                    textAlign: 'center',
                    padding: '1.5rem',
                    color: '#6b7280',
                    borderTop: '2px dashed #d1d5db',
                    marginTop: '1rem'
                  }}>
                    <span style={{ fontSize: '1.5rem' }}>📄</span>
                    <p style={{ margin: '8px 0 0 0', fontSize: '0.9rem' }}>— Fin del documento —</p>
                  </div>
                </div>

                {/* Footer con botones */}
                <div style={{
                  padding: '1rem 1.5rem',
                  background: 'white',
                  borderTop: '1px solid #e5e7eb',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexShrink: 0
                }}>
                  <button
                    onClick={() => setShowContractPreview(false)}
                    style={{
                      padding: '10px 20px',
                      border: '1px solid #d1d5db',
                      borderRadius: '8px',
                      background: 'white',
                      color: '#374151',
                      cursor: 'pointer',
                      fontSize: '0.95rem',
                      fontWeight: 500
                    }}
                  >
                    Cancelar
                  </button>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    {!hasReadContract && (
                      <span style={{ color: '#f59e0b', fontSize: '0.85rem', fontWeight: 500 }}>
                        ⬇️ Desplázate para leer todo
                      </span>
                    )}
                    <button
                      onClick={proceedToSign}
                      disabled={!hasReadContract}
                      style={{
                        padding: '10px 24px',
                        border: 'none',
                        borderRadius: '8px',
                        background: hasReadContract ? 'linear-gradient(135deg, #059669, #10b981)' : '#d1d5db',
                        color: hasReadContract ? 'white' : '#9ca3af',
                        cursor: hasReadContract ? 'pointer' : 'not-allowed',
                        fontSize: '0.95rem',
                        fontWeight: 600,
                        boxShadow: hasReadContract ? '0 2px 6px rgba(5, 150, 105, 0.3)' : 'none',
                        transition: 'all 0.3s ease'
                      }}
                    >
                      ✍️ Proceder a Firmar
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div style={{ padding: '3rem', textAlign: 'center', color: '#6b7280' }}>
                <p>No se pudo cargar el formulario</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal de Firma */}
      {showSignatureModal && (
        <div className="modal-overlay" onClick={() => setShowSignatureModal(false)}>
          <div className="modal-content signature-modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>✍️ {isMassive ? `Firmar ${selectedForms.length} Formularios` : 'Firmar Formulario'}</h2>
              <button
                onClick={() => setShowSignatureModal(false)}
                className="modal-close"
              >
                ×
              </button>
            </div>

            <div className="modal-body">
              <div className="signature-section">
                <label className="form-label">Firma Digital:</label>

                {/* Tabs: Subir / Dibujar */}
                <div className="signature-tabs" style={{ display: 'flex', gap: '0', marginBottom: '12px' }}>
                  <button
                    onClick={() => setSignatureTab('upload')}
                    style={{
                      flex: 1,
                      padding: '10px',
                      border: '1px solid #ddd',
                      borderRadius: '8px 0 0 8px',
                      background: signatureTab === 'upload' ? '#3b82f6' : '#f5f5f5',
                      color: signatureTab === 'upload' ? '#fff' : '#333',
                      fontWeight: signatureTab === 'upload' ? 'bold' : 'normal',
                      cursor: 'pointer',
                      fontSize: '14px'
                    }}
                  >
                    📁 Subir Imagen
                  </button>
                  
                </div>

                {/* Tab: Subir imagen */}
                {signatureTab === 'upload' && (
                  <div className="signature-input-container">
                    
                    {/* NUEVO: Botón para usar firma guardada */}
                    <button
                      onClick={() => {
                        const currentUser = JSON.parse(localStorage.getItem('fishcort_user') || '{}');
                        if (!currentUser.username && !currentUser.email) {
                          alert('⚠️ No hay usuario logueado');
                          return;
                        }
                        
                        const signatureKey = `signature_${(currentUser.username || currentUser.email || '').toLowerCase()}`;
                        const savedSignature = localStorage.getItem(signatureKey);
                        
                        if (!savedSignature) {
                          alert('⚠️ No tienes una firma guardada. Ve a "Mi Firma" para guardar una.');
                          return;
                        }
                        
                        console.log('✅ Cargando firma guardada para:', currentUser.nombre || currentUser.username);
                        setSignatureImage(savedSignature);
                      }}
                      style={{
                        width: '100%',
                        padding: '12px',
                        marginBottom: '10px',
                        backgroundColor: '#1cc88a',
                        color: 'white',
                        border: 'none',
                        borderRadius: '8px',
                        fontSize: '14px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        boxShadow: '0 2px 4px rgba(28, 200, 138, 0.3)',
                        transition: 'all 0.3s ease'
                      }}
                      onMouseOver={(e) => {
                        e.target.style.backgroundColor = '#17a673';
                        e.target.style.transform = 'translateY(-1px)';
                        e.target.style.boxShadow = '0 4px 8px rgba(28, 200, 138, 0.4)';
                      }}
                      onMouseOut={(e) => {
                        e.target.style.backgroundColor = '#1cc88a';
                        e.target.style.transform = 'translateY(0)';
                        e.target.style.boxShadow = '0 2px 4px rgba(28, 200, 138, 0.3)';
                      }}
                    >
                      📥 Usar Mi Firma Guardada
                    </button>

                    <div style={{ textAlign: 'center', margin: '10px 0', color: '#6c757d', fontSize: '12px' }}>
                      - O -
                    </div>

                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/*"
                      onChange={(e) => {
                        const file = e.target.files[0];
                        if (file) {
                          const reader = new FileReader();
                          reader.onloadend = () => {
                            setSignatureImage(reader.result);
                          };
                          reader.readAsDataURL(file);
                        }
                      }}
                      className="signature-file-input"
                    />
                    <p className="help-text" style={{ color: '#4b5563', fontSize: '12px', marginTop: '5px' }}>
                      Sube una imagen de tu firma (PNG, JPG)
                    </p>
                  </div>
                )}

                {/* Tab: Dibujar firma en canvas */}
                {signatureTab === 'draw' && (
                  <div className="signature-draw-container">
                    <div style={{
                      border: '2px dashed #ccc',
                      borderRadius: '8px',
                      background: '#fafafa',
                      position: 'relative',
                      marginBottom: '10px'
                    }}>
                      <canvas
                        ref={canvasRef}
                        onMouseDown={startDrawing}
                        onMouseMove={draw}
                        onMouseUp={stopDrawing}
                        onMouseLeave={stopDrawing}
                        onTouchStart={(e) => { e.preventDefault(); startDrawing(e); }}
                        onTouchMove={(e) => { e.preventDefault(); draw(e); }}
                        onTouchEnd={stopDrawing}
                        style={{
                          width: '100%',
                          height: '180px',
                          cursor: 'crosshair',
                          touchAction: 'none',
                          display: 'block'
                        }}
                      />
                      {!isDrawing && !signatureImage && (
                        <div style={{
                          position: 'absolute',
                          top: '50%',
                          left: '50%',
                          transform: 'translate(-50%, -50%)',
                          color: '#6b7280',
                          fontSize: '14px',
                          pointerEvents: 'none',
                          textAlign: 'center'
                        }}>
                          ✏️ Dibuja tu firma aquí
                        </div>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button
                        onClick={clearCanvas}
                        style={{
                          padding: '8px 16px',
                          border: '1px solid #ddd',
                          borderRadius: '6px',
                          background: '#fff',
                          cursor: 'pointer',
                          fontSize: '13px'
                        }}
                      >
                        🧹 Limpiar
                      </button>
                      <button
                        onClick={saveDrawnSignature}
                        style={{
                          padding: '8px 16px',
                          border: 'none',
                          borderRadius: '6px',
                          background: '#4caf50',
                          color: '#fff',
                          cursor: 'pointer',
                          fontSize: '13px',
                          fontWeight: 'bold'
                        }}
                      >
                        � Guardar Firma Dibujada
                      </button>
                    </div>
                  </div>
                )}

                {/* Preview de firma (cualquier método) */}
                {signatureImage && (
                  <div className="signature-preview" style={{ marginTop: '12px', textAlign: 'center' }}>
                    <p style={{ color: '#4caf50', fontWeight: 'bold', marginBottom: '8px' }}>✅ Firma lista:</p>
                    <img
                      src={urlImagen(signatureImage)}
                      alt="Firma"
                      style={{ maxWidth: '250px', maxHeight: '120px', border: '1px solid #ddd', borderRadius: '8px', padding: '8px', background: '#fff' }}
                    />
                    <br />
                    <button
                      onClick={() => setSignatureImage('')}
                      style={{ marginTop: '8px', padding: '6px 12px', border: '1px solid #ef5350', borderRadius: '6px', background: '#fff', color: '#ef5350', cursor: 'pointer', fontSize: '12px' }}
                    >
                      🗑️ Eliminar firma
                    </button>
                  </div>
                )}
              </div>

              <div className="comments-section">
                <label className="form-label">Comentarios (opcional):</label>
                <textarea
                  value={comments}
                  onChange={(e) => setComments(e.target.value)}
                  placeholder="Agrega comentarios sobre la revisión..."
                  className="comments-textarea"
                  rows="4"
                />
              </div>

              <div className="signature-info">
                <p><strong>Firmado por:</strong> {currentUser.email}</p>
                <p><strong>Fecha y hora:</strong> {new Date().toLocaleString('es-ES')}</p>
                {isSGI && (
                  <p className="sgi-note">
                    ⚠️ Como SGI, podrás modificar la fecha después de firmar
                  </p>
                )}
              </div>
            </div>

            <div className="modal-footer">
              <button
                onClick={() => setShowSignatureModal(false)}
                className="btn-secondary"
              >
                Cancelar
              </button>
              <button
                hidden={!puede('firmas.firmar')} onClick={handleSign}
                className="btn-primary"
                disabled={!signatureImage}
              >
                ✍️ Confirmar Firma
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Rechazo con Motivo Opcional */}
      {showRejectModal && (
        <div className="modal-overlay" onClick={() => setShowRejectModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()} style={{
            maxWidth: '500px',
            borderRadius: '16px',
            overflow: 'hidden'
          }}>
            <div className="modal-header" style={{
              background: 'linear-gradient(135deg, #ef4444, #dc2626)',
              color: 'white',
              padding: '1.2rem 1.5rem'
            }}>
              <h2 style={{ margin: 0, fontSize: '1.2rem' }}>❌ Rechazar Formulario</h2>
              <button
                onClick={() => setShowRejectModal(false)}
                className="modal-close"
                style={{ color: 'white', fontSize: '1.5rem', background: 'none', border: 'none', cursor: 'pointer' }}
              >
                ×
              </button>
            </div>
            <div style={{ padding: '1.5rem' }}>
              <p style={{ color: '#374151', marginBottom: '1rem', fontSize: '0.95rem' }}>
                Estás por rechazar el formulario <strong>#{rejectFormId}</strong>.
              </p>
              
              <label style={{
                display: 'block',
                fontWeight: 600,
                color: '#374151',
                marginBottom: '8px',
                fontSize: '0.9rem'
              }}>
                Motivo del rechazo <span style={{ color: '#6b7280', fontWeight: 400 }}>(opcional)</span>:
              </label>
              <textarea
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Ej: Datos incorrectos, falta información, requiere corrección..."
                style={{
                  width: '100%',
                  minHeight: '100px',
                  padding: '12px',
                  border: '1px solid #d1d5db',
                  borderRadius: '10px',
                  fontSize: '0.9rem',
                  resize: 'vertical',
                  fontFamily: 'inherit',
                  outline: 'none',
                  transition: 'border-color 0.2s',
                  boxSizing: 'border-box'
                }}
                onFocus={(e) => e.target.style.borderColor = '#ef4444'}
                onBlur={(e) => e.target.style.borderColor = '#d1d5db'}
              />
              <p style={{ fontSize: '0.8rem', color: '#6b7280', marginTop: '6px' }}>
                Puedes dejar este campo vacío si no deseas especificar un motivo.
              </p>

              <div style={{
                display: 'flex',
                gap: '10px',
                justifyContent: 'flex-end',
                marginTop: '1.5rem'
              }}>
                <button
                  onClick={() => setShowRejectModal(false)}
                  style={{
                    padding: '10px 20px',
                    border: '1px solid #d1d5db',
                    borderRadius: '8px',
                    background: 'white',
                    color: '#374151',
                    cursor: 'pointer',
                    fontSize: '0.9rem',
                    fontWeight: 500
                  }}
                >
                  Cancelar
                </button>
                <button
                  hidden={!puede('firmas.firmar')} onClick={handleRejectConfirm}
                  style={{
                    padding: '10px 20px',
                    border: 'none',
                    borderRadius: '8px',
                    background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                    color: 'white',
                    cursor: 'pointer',
                    fontSize: '0.9rem',
                    fontWeight: 600,
                    boxShadow: '0 2px 6px rgba(239, 68, 68, 0.3)'
                  }}
                >
                  ❌ Confirmar Rechazo
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Función auxiliar para calcular tiempo pendiente
// Usa horas HÁBILES (excluye sábados y domingos) para ser consistente con el bloqueo.
/**
 * Cuánto lleva pendiente un formulario.
 *
 * Recibe el FORMULARIO, no una fecha suelta. Antes se le pasaba createdDate,
 * que es la fecha del PAPEL y viene a las 00:00:00 — así un registro guardado a
 * las 11:36 aparecía con "15 horas pendiente" a media tarde, porque contaba
 * desde la medianoche.
 *
 * El reloj tiene que correr desde que el registro ENTRÓ al sistema. Se usa la
 * misma función que el bloqueo para que el texto y el candado nunca se
 * contradigan: decir "3 horas" al lado de un botón bloqueado por antigüedad
 * sería peor que cualquiera de los dos errores por separado.
 */
function calculatePendingTime(form) {
  // Se aceptan las dos formas por compatibilidad: si llega una fecha suelta se
  // usa tal cual, aunque lo correcto es pasar el formulario entero.
  const desde = (form && typeof form === 'object')
    ? fechaDeGuardado(form)
    : form;

  if (!desde) return '—';

  const bizHours = businessHoursBetween(desde, new Date());

  // Guard against server clock skew / negative values
  if (bizHours <= 0) return '< 1 minuto';

  const diffHours = Math.floor(bizHours);
  const diffDays = Math.floor(diffHours / 24);

  if (diffDays > 0) {
    return `${diffDays} día${diffDays > 1 ? 's' : ''}`;
  } else if (diffHours > 0) {
    return `${diffHours} hora${diffHours > 1 ? 's' : ''}`;
  } else {
    const diffMinutes = Math.floor(bizHours * 60);
    return diffMinutes > 0 ? `${diffMinutes} minuto${diffMinutes > 1 ? 's' : ''}` : '< 1 minuto';
  }
}