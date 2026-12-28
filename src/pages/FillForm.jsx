import { useDocsPermissions } from '../services/docsPermissions';
"use client"
import { docsFetch as fetch } from '../services/docsPermissions';

import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { useParams, useNavigate, useLocation } from "react-router-dom"
import { mergeOpcionesActuales } from "../utils/filledFormsUtils"
import FormHeader from "../components/FormHeader"
import AccordionSection from "../components/AccordionSection"
import LoteSelectorAPI from "../components/LoteSelectorAPI"
import SignatureUploader from "../components/SignatureUploader"
import TextoEnriquecido from "../components/TextoEnriquecido"
import TituloNota from "../components/TituloNota"
import UserSelector from "../components/UserSelector"
import ScrollButton from "../components/ScrollButton"
import EspecieProductoSelector from "../components/EspecieProductoSelector"
import ProductoAutocomplete from "../components/ProductoAutocomplete"
import CalculadoraCelda from "../components/CalculadoraCelda"
import { CLOUDINARY_CONFIG } from "../config/cloudinary.config"
import { fetchUsers, filterUsersByPuesto, canUserSignForPuesto } from "../services/userService"
import "./FillForm.css"
import "./FillForm.tablet.css"  // 📱 Estilos optimizados para tablets
import { API_BASE_URL, API_EXTERNAL_BASE_URL } from "../apiConfig"
import { urlImagen } from "../utils/urlImagen"
import authService from "../services/authService";
import { evaluarFormula as evaluarFormulaEngine, buildGroupedRowAlias, buildComputedRow, mergeCrossTableRow } from "../utils/formulaEngine";
import { toLocalISOString } from "../utils/dateUtils";
import { ordenarFormularios } from "../utils/ordenFormularios";
import LoteTrazabilidadPanel from '../components/LoteTrazabilidadPanel';
import LotesEncabezado from '../components/LotesEncabezado';
import { isTrazaEnabled, isResumenAutoEnabled, addLote, addLotes, getLotesDisponibles, getResumenPD04 } from '../hooks/useLoteStore';
import {
  templateUsaInventario, templateUsaPD04, cargarInventario, cargarProduccionDeTemplate,
  opcionesInventario, buscarLote, autocompletarDesdeFila, origenDe, esColumnaProduccion,
  origenesDe, esOrigenProduccion, templateIdDeOrigen,
  aplicarDescuentosInventario, resumenDescuentos, resolverLoteDeFila, saldoDeFila,
  usaAutoProduccionLegacy, templateGuardaInventario, aplicarEntradasInventario, resumenEntradas,
  esColumnaLotePadre, lotesDelEncabezado, tablaTieneLotePadre, campoLoteEncabezado,
  opcionesLoteProceso, opcionesLotePadre, camposLoteDeTemplate,
  usaListaLotePadre, filtrarLotesElegidos, listaLotePadreDe,
  ocultarColumnaLotePadre, loteUnicoDelEncabezado, claveCelda,
  validarMateriaPrimaVsProduccion,
  saldoDe, leerCelda, columnaLoteDe, esColumnaInventario, esColumnaDeLote, elementosDe,
} from '../services/inventarioCeldaService';
import { modoBusquedaProducto, destinoColumnaProducto } from '../utils/busquedaProducto';
import { buscarCodigosEnUso, detalleDeUso } from '../services/codigosEnUsoService';
import { validaEspecie, especieDelEncabezado, validarEspecieDeCodigo, coincideEspecie, especieDeFilaNoCoincide, textoEspecieQueNoCoincide } from '../utils/validacionEspecie';
import { DIGITOS_LOTE } from '../utils/validacionLote';
import HoraInput24 from '../components/HoraInput24';
import DetalleFilas, { resumenDetalle } from '../components/DetalleFilas';
import { validarHorariosFormulario, mensajeDeErrorServidor } from '../utils/validarHorarios';
import { revisarHorariosDelFormulario, mensajeDeRevision, calcularDuracion, rangoDe, aMinutos, turnoDelEncabezado, normalizarTurno } from '../utils/reglasTurno';
import { recalcularFormulasBodyData } from '../utils/recalcularFormulas';
import { camposDetalleActuales } from '../utils/detalleCamposActuales';
import { avisosDeFecha } from '../utils/fechaFormulario';
const TABS_PERSISTENCE_KEY = 'frigolab_tabs_persistence';

/** Usuario de la sesión, para no mezclar el trabajo de dos personas. */
const usuarioDeLaSesion = () => {
  try {
    const u = authService.getCurrentUser();
    return String(u?.username || u?.email || u?.nombre || '').toLowerCase();
  } catch {
    return '';
  }
};

/**
 * ¿Esta pestaña guardada se puede volver a abrir sin romper la pantalla?
 *
 * Si el navegador guardó una pestaña a medias (o de una versión anterior de la
 * plantilla), al dibujarla aparecía «.map is not a function» y el formulario no
 * abría. Mejor descartarla: lo guardado en el servidor no se pierde.
 */
const pestanaUtilizable = (tab) => {
  if (!tab || typeof tab !== 'object') return false;
  const plantilla = tab.template;
  if (!plantilla || typeof plantilla !== 'object' || !plantilla.templateID) return false;

  // Lo que el formulario recorre con .map tiene que ser una lista de verdad.
  const esListaOVacio = (v) => v === undefined || v === null || Array.isArray(v);
  if (!esListaOVacio(plantilla.bodyElements)) return false;
  if (!esListaOVacio(plantilla.headerFields)) return false;
  if (!esListaOVacio(plantilla.firmas)) return false;
  if (!esListaOVacio(tab.bodyData)) return false;
  if (!esListaOVacio(tab.selectedLotes)) return false;
  if (!esListaOVacio(tab.apiDetailsData)) return false;
  if (!esListaOVacio(tab.apiMovimientoData)) return false;

  // Cada bloque del cuerpo: sus filas también tienen que ser listas. Basta que
  // UNA de las dos (data o rows) venga dañada para descartar la pestaña.
  const filasDanadas = (v) => v !== undefined && v !== null && !Array.isArray(v);
  if (Array.isArray(tab.bodyData)) {
    for (const bloque of tab.bodyData) {
      if (!bloque || typeof bloque !== 'object') continue;
      if (filasDanadas(bloque.data) || filasDanadas(bloque.rows)) return false;
    }
  }
  return true;
};
// --- CONSTANTES ---
const API_URL_TEMPLATES = `${API_BASE_URL}/Templates`;
const API_URL_FILLED_FORMS = `${API_BASE_URL}/FilledForms`;

const AUTOSAVE_INTERVAL = 30000;

// ⏳ Respaldo automático EN EL SERVIDOR: cada hora el formulario abierto se
// guarda como borrador, callado y sin cerrar la pestaña.
// El autoguardado de 30 s vive solo en el localStorage de ESA tablet: si el
// equipo se apaga o se cambia de máquina no hay de dónde sacar lo cargado. Este
// respaldo sí queda en la base, en "Mis Borradores". Es silencioso a propósito:
// el operario no tiene que atenderlo ni confirmarlo, solo tiene que estar.
const DRAFT_AUTOSAVE_INTERVAL = 60 * 60 * 1000;   // 1 hora
const AUTOSAVE_KEY_PREFIX = 'autosave_form_';

// ➕ Detalle de la calculadora de celda.
// Se guarda DENTRO de la fila, con la clave de la celda prefijada. Así el
// desglose viaja con el borrador, con el formulario guardado y con el historial
// de versiones, sin tabla aparte: las filas no tienen id estable, y una tabla
// externa apuntando a "fila 3" se desalinea en cuanto alguien inserta una fila.
// El prefijo "_" es la misma convención que ya usan _apiCodigoDe / _apiCodigoId:
// quien pinta el formulario recorre las columnas de la plantilla y lo ignora.
const CALC_PREFIJO = '_calc_';
const claveCalculo = (cellName) => `${CALC_PREFIJO}${cellName}`;

/** Lee el cálculo guardado de una celda. Una fila vieja o un JSON roto → null. */
const calculoDeCelda = (row, cellName) => {
  const crudo = row?.[claveCalculo(cellName)];
  if (!crudo) return null;
  try {
    const d = typeof crudo === 'string' ? JSON.parse(crudo) : crudo;
    return Array.isArray(d?.valores) ? { op: d.op || '+', valores: d.valores.map(v => String(v ?? '')) } : null;
  } catch {
    return null;
  }
};

/** "12.5 + 8 + 3" — para el tooltip del botón de una celda ya calculada. */
const resumenCalculo = (d) => {
  const signo = { '+': '+', '-': '−', '*': '×', '/': '÷' }[d?.op] || '+';
  return (d?.valores || []).filter(v => String(v).trim() !== '').join(` ${signo} `);
};

/**
 * Compara nombres de personas sin que una tilde, una mayúscula o un espacio de más
 * impidan reconocerlas ("José Pérez" ≡ "jose  perez").
 */
const normalizarNombre = (s) => (s || '')
  .toString()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase()
  .replace(/\s+/g, ' ')
  .trim();

/**
 * ¿Este puesto está realmente firmado?
 *
 * Vale solo si hay imagen de firma. El nombre y la fecha quedan cargados aunque
 * nadie haya firmado, así que mirarlos daría por firmado un puesto vacío. Es el
 * mismo criterio que usa el backend al limpiar firmas.
 */
const tieneFirma = (firma) => {
  const img = firma?.firma;
  if (!img) return false;
  return !!(String(img.url || '').trim() || String(img.base64 || '').trim());
};

/**
 * Firmas listas para guardarse en un borrador (servidor o localStorage).
 *
 * Se conserva la firma COMPLETA, no solo un `hasFirma`: antes la imagen se
 * descartaba y al reabrir el borrador había que volver a firmar todo. La firma
 * normal es una URL de Cloudinary, así que no pesa.
 *
 * @param {Object} firmas
 * @param {boolean} permitirBase64 — false en localStorage (cuota de ~5 MB)
 */
const firmasParaGuardar = (firmas, { permitirBase64 = true } = {}) =>
  Object.entries(firmas || {}).reduce((acc, [puesto, firma]) => {
    if (!firma || typeof firma !== 'object') {
      acc[puesto] = firma;
      return acc;
    }
    let img = firma.firma ?? null;
    if (img && typeof img === 'object' && img.base64) {
      // El base64 sobra si ya hay URL, y no cabe si es enorme o va al navegador.
      const pesa = String(img.base64).length;
      if (img.url || !permitirBase64 || pesa > 1_000_000) {
        const { base64, ...sinBase64 } = img;
        img = sinBase64;
        if (!sinBase64.url) {
          console.warn(`🖊️ Firma de "${puesto}": no se pudo conservar la imagen (${Math.round(pesa / 1024)} KB).`);
        }
      }
    }
    acc[puesto] = { ...firma, firma: img, hasFirma: tieneFirma(firma) };
    return acc;
  }, {});

// Función auxiliar para agrupar columnas en tablas
const processColumnGroups = (columns = []) => {
  if (!columns.length) return [];
  const result = [];
  const namedGroups = {}; // preserva orden de inserción
  columns.forEach((col) => {
    const groupName = col.group || '';
    if (!groupName) {
      // Sin grupo: cada columna tiene su propia celda de encabezado (sin fusión)
      result.push({ groupName: '', columns: [col] });
    } else {
      if (!namedGroups[groupName]) {
        namedGroups[groupName] = { groupName, columns: [] };
        result.push(namedGroups[groupName]);
      }
      namedGroups[groupName].columns.push(col);
    }
  });
  return result;
};
// Motor de fórmulas: importado desde src/utils/formulaEngine.js
const evaluarFormula = evaluarFormulaEngine;

// Mantener compatibilidad con código existente que usa calcularFormulaDinamica
const calcularFormulaDinamica = evaluarFormula;

// ⚙️ CONFIGURACIÓN DE HORARIOS DE TURNO (ajustable por el Admin).
// Por defecto: DÍA 06:00–17:00 y NOCHE 17:00–05:59 (así las 17:30 ya son Noche).
const CONFIG_HORARIOS_KEY = 'frigolab.horarios.config';
const CONFIG_HORARIOS_DEFECTO = {
  dia: { inicio: '06:00', fin: '17:00' },
  noche: { inicio: '17:00', fin: '05:59' },
};
const leerConfigHorarios = () => {
  try {
    const raw = localStorage.getItem(CONFIG_HORARIOS_KEY);
    const p = raw ? JSON.parse(raw) : null;
    return {
      dia: { ...CONFIG_HORARIOS_DEFECTO.dia, ...(p?.dia || {}) },
      noche: { ...CONFIG_HORARIOS_DEFECTO.noche, ...(p?.noche || {}) },
    };
  } catch {
    return CONFIG_HORARIOS_DEFECTO;
  }
};
const guardarConfigHorarios = (cfg) => {
  try { localStorage.setItem(CONFIG_HORARIOS_KEY, JSON.stringify(cfg)); } catch { /* sin storage */ }
};


// 🎨 Un color por ÁREA (Bodega, Cámara, Calidad, Producción…). Mismo criterio
// que Administrar Plantillas: las áreas conocidas tienen su color y las nuevas
// reciben uno estable por nombre.
const COLORES_AREA = {
  CALIDAD:            { borde: '#0ea5e9', suave: '#e0f2fe' },
  PRODUCCION:         { borde: '#f97316', suave: '#ffedd5' },
  MANTENIMIENTO:      { borde: '#8b5cf6', suave: '#ede9fe' },
  SANIDAD:            { borde: '#10b981', suave: '#d1fae5' },
  INOCUIDAD:          { borde: '#14b8a6', suave: '#ccfbf1' },
  ALMACENAMIENTO:     { borde: '#eab308', suave: '#fef9c3' },
  BODEGA:             { borde: '#eab308', suave: '#fef9c3' },
  CAMARA:             { borde: '#0891b2', suave: '#cffafe' },
  CAMARAS:            { borde: '#0891b2', suave: '#cffafe' },
  FRIO:               { borde: '#0891b2', suave: '#cffafe' },
  LOGISTICA:          { borde: '#3b82f6', suave: '#dbeafe' },
  ADMINISTRACION:     { borde: '#64748b', suave: '#e2e8f0' },
  RECURSOS_HUMANOS:   { borde: '#ec4899', suave: '#fce7f3' },
  RRHH:               { borde: '#ec4899', suave: '#fce7f3' },
  COMERCIAL:          { borde: '#a855f7', suave: '#f3e8ff' },
  CONTABILIDAD:       { borde: '#22c55e', suave: '#dcfce7' },
  COMPRAS:            { borde: '#e11d48', suave: '#ffe4e6' },
  VENTAS:             { borde: '#a855f7', suave: '#f3e8ff' },
  MANTENIMIENTO_:     { borde: '#8b5cf6', suave: '#ede9fe' },
};
const PALETA_AREA = ['#0ea5e9','#f97316','#8b5cf6','#10b981','#eab308','#ec4899','#3b82f6','#14b8a6','#0891b2','#a855f7'];
const colorDeProceso = (proceso) => {
  const clave = String(proceso ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().trim().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  if (!clave) return { borde: '#cbd5e1', suave: '#f8fafc' };
  if (COLORES_AREA[clave]) return COLORES_AREA[clave];
  let h = 0;
  for (let i = 0; i < clave.length; i++) h = (h * 31 + clave.charCodeAt(i)) % 9973;
  const c = PALETA_AREA[h % PALETA_AREA.length];
  return { borde: c, suave: '#f8fafc' };
};

function FillForm() {
  const { modo, puede } = useDocsPermissions();
  // Hooks de navegación
  const { id } = useParams(); 
  const navigate = useNavigate();
  const location = useLocation();
  
  // 🎯 NUEVO: Obtener templateId pre-seleccionado desde el state de navegación
  const preSelectedTemplateId = location.state?.selectedTemplateId;
  const preSelectLoadedRef = useRef(false); // 🔧 FIX: Evitar re-selección al cambiar pestaña
  
  // 📋 NUEVO: Obtener datos de borrador si viene desde MyDrafts
  const resumeDraft = location.state?.resumeDraft;
  const draftAlreadyLoadedRef = useRef(false); // 🔧 FIX: Evitar re-carga del borrador al cambiar pestaña
  const pendingDraftTabIndexRef = useRef(null); // 🔧 FIX: Índice correcto de la pestaña del borrador

  // 🆕 ESTADOS PARA MÚLTIPLES FORMULARIOS EN PESTAÑAS
  const [openTabs, setOpenTabs] = useState([]); // Array de formularios abiertos
  const [activeTabIndex, setActiveTabIndex] = useState(0); // Índice de la pestaña activa
  const [nextTabId, setNextTabId] = useState(1); // ID único para cada pestaña

  // Estados principales
  const [templates, setTemplates] = useState([])
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // ⚠️ Avisos de turno/horarios que se muestran en un CUADRO dentro de la
  //    pantalla (no bloquean el guardado: solo los errores reales lo hacen).
  const [avisosTurno, setAvisosTurno] = useState('');
  // 🔴 Marca "ya intentó guardar": el aviso rojo de obligatorio vacío recién se
  // muestra después de intentar guardar (no desde que se abre el formulario).
  const [intentoGuardar, setIntentoGuardar] = useState(false);
  // ⚙️ Horarios de turno configurables + ventana para editarlos.
  // Se guardan en el BACKEND (compartidos por toda la planta); el localStorage
  // queda como respaldo por si el servidor no responde.
  const [configHorarios, setConfigHorarios] = useState(leerConfigHorarios);

  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const r = await fetch(`${API_BASE_URL}/ConfiguracionHorarios`);
        if (!r.ok) return;
        const d = await r.json();
        if (cancelado || !d) return;
        const cfg = {
          dia: {
            inicio: d.TurnoDiaInicio || d.turnoDiaInicio || CONFIG_HORARIOS_DEFECTO.dia.inicio,
            fin: d.TurnoDiaFin || d.turnoDiaFin || CONFIG_HORARIOS_DEFECTO.dia.fin,
          },
          noche: {
            inicio: d.TurnoNocheInicio || d.turnoNocheInicio || CONFIG_HORARIOS_DEFECTO.noche.inicio,
            fin: d.TurnoNocheFin || d.turnoNocheFin || CONFIG_HORARIOS_DEFECTO.noche.fin,
          },
        };
        setConfigHorarios(cfg);
        guardarConfigHorarios(cfg);
      } catch { /* sin red: queda el respaldo local */ }
    })();
    return () => { cancelado = true; };
  }, []);

  const [selectedTemplate, setSelectedTemplate] = useState(null)
  const [formCreatedAt, setFormCreatedAt] = useState(null); // ✅ NUEVO: Fecha de creación del formulario
  
  // Estados de datos del formulario
  const [headerData, setHeaderData] = useState({})
  const [bodyData, setBodyData] = useState([]); 
  const [firmasData, setFirmasData] = useState({})
  // 🔎 Tablas expandidas (mostrar completas sin scroll interno) por elementIndex
  const [expandedTables, setExpandedTables] = useState({})
  // 🔑 Estados para firma por PIN (por puesto)
  const [pinInputByPuesto, setPinInputByPuesto] = useState({})
  const [pinLoadingByPuesto, setPinLoadingByPuesto] = useState({})
  const [pinOpenByPuesto, setPinOpenByPuesto] = useState({})
  const [pinFirmanteByPuesto, setPinFirmanteByPuesto] = useState({}) // 🔄 Quién firma con PIN (titular o reemplazo)

  // 👥 Estados para usuarios de la API
  const [allUsers, setAllUsers] = useState([]) // Todos los usuarios de la API
  const [catalogoFirmas, setCatalogoFirmas] = useState([]) // 📋 Firmas del catálogo
  const [loadingUsers, setLoadingUsers] = useState(false)
  const [usersError, setUsersError] = useState(null)
  
  // Estados de UI/Guardado
  const [showSuccess, setShowSuccess] = useState(false)
  // 🔢 Número del registro que se acaba de guardar: se muestra en el cartel de
  // confirmación ("Guardado como #5968"). Antes, en un formulario nuevo, no
  // había forma de saber si se había guardado y se volvía a apretar Guardar:
  // eso terminaba creando un registro duplicado.
  const [ultimoGuardadoId, setUltimoGuardadoId] = useState(null)
  const [autoSaveStatus, setAutoSaveStatus] = useState('')
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [draftSaving, setDraftSaving] = useState(false) // 📝 Estado de guardado de borrador
  const [formSaving, setFormSaving] = useState(false)

  // 👁️ Vista previa antes de guardar. Muestra fecha, quién llena y quién firma,
  // con la fecha editable: es el último momento para corregirla, porque después
  // hay que entrar a Ver Formularios a cambiarla.
  const [previaGuardado, setPreviaGuardado] = useState(null)

  // 📋 Celda de detalle abierta: { elementIndex, rowIndex, cellName, col }
  const [detalleAbierto, setDetalleAbierto] = useState(null)
  // 📋 La ventana de detalle usa los campos de la plantilla ACTUAL. Un borrador
  // o una pestaña abierta traen la plantilla vieja y no mostraban los campos u
  // opciones agregados después. Se abre al instante y se actualiza al llegar.
  const abrirDetalleActual = (info) => {
    setDetalleAbierto(info);
    camposDetalleActuales(selectedTemplate, info)
      .then(campos => setDetalleAbierto(prev =>
        (prev && prev.elementIndex === info.elementIndex && prev.rowIndex === info.rowIndex
          && prev.cellName === info.cellName)
          ? Object.assign({}, prev, { campos })
          : prev))
      .catch(() => { /* sin conexión: quedan los campos que ya había */ });
  };
  // Bandera para guardar DESPUÉS de que la fecha nueva esté en el estado.
  // Llamar a handleSaveForm justo después de setHeaderData no sirve: la función
  // leería el valor viejo por el closure, y se guardaría la fecha sin cambiar.
  const [guardarTrasFecha, setGuardarTrasFecha] = useState(false) // 💾 Estado de guardado de formulario
  const [currentDraftId, setCurrentDraftId] = useState(null) // ID del borrador actual
  const [showDraftSuccess, setShowDraftSuccess] = useState(false) // 🔔 Overlay de borrador guardado
  const [globalUseProductApi, setGlobalUseProductApi] = useState(true); // 🌐 Toggle para activar/desactivar la API de productos

  // Estado para verificar si el usuario revisó el documento antes de firmar
  const [hasReviewedDocument, setHasReviewedDocument] = useState(false);
  const documentReviewRef = useRef(null);

  // 👤 REEMPLAZOS SELECCIONADOS por admin: { [puesto]: nombreDelReemplazo }
  const [reemplazosSeleccionados, setReemplazosSeleccionados] = useState({});
  // ✅ Checkbox "Habilitar Reemplazo" abierto: { [puesto]: true/false }
  const [reemplazosCheckbox, setReemplazosCheckbox] = useState({});
  
  // 🛡️ Guards para prevenir doble ejecución de guardado
  const lookupsEnCursoRef = useRef(new Set()); // búsquedas por código ya lanzadas (celda + código)
  const isSavingRef = useRef(false);
  // Evita que un doble clic en «Confirmar» del diálogo previo dispare DOS guardados seguidos.
  const previaConfirmadaRef = useRef(false);
  // 🆔 ID del registro que se acaba de crear desde esta pantalla. Sin esto,
  //    al guardar un formulario NUEVO y volver a apretar Guardar (por ejemplo
  //    después de confirmar avisos) se hacía otro POST y quedaba un registro
  //    DUPLICADO con un minuto de diferencia. Con el id guardado, el segundo
  //    guardado actualiza el mismo registro.
  const formularioGuardadoRef = useRef(null);
  const isDraftSavingRef = useRef(false);

  // 🔍 Estado de Zoom para el formulario
  const [zoomLevel, setZoomLevel] = useState(100);

  // Estados para Acordeón (NUEVO)
  const [expandedSections, setExpandedSections] = useState({
    header: true,
    observations: true,
    signatures: true
  })

  // Estados para Filtros (NUEVO)
  const [searchTerm, setSearchTerm] = useState("");
  const [filterProcess, setFilterProcess] = useState("");

  // Estados API Externa
  const [apiToken, setApiToken] = useState(null);
  const [searchDate, setSearchDate] = useState(new Date().toISOString().split('T')[0]);
  const [movements, setMovements] = useState([]);
  const [selectedMovementId, setSelectedMovementId] = useState(null);
  const [selectedLotes, setSelectedLotes] = useState([]); // NUEVO: Array de lotes seleccionados
  const [lotesConfirmados, setLotesConfirmados] = useState(false); // Control de confirmación
  const [apiDetailsData, setApiDetailsData] = useState([]); // Detalles de movimientos
  const [apiMovimientoData, setApiMovimientoData] = useState([]); // 🆕 Cabeceras de movimientos
  const [isApiLoading, setIsApiLoading] = useState(false);
  const [forceRenderKey, setForceRenderKey] = useState(0); // Para forzar re-render de selectores
  
  // � FUNCIÓN HELPER: Verificar si el formulario debe tener auto-suma activo
  const shouldEnableAutoSum = useCallback(() => {
    if (!selectedTemplate) {
      console.log('⚠️ shouldEnableAutoSum: selectedTemplate es null');
      return false;
    }
    
    // 1️⃣ Verificar si el backend marcó este formulario como "maestro"
    // Checar ambas variantes de casing por seguridad (camelCase y PascalCase)
    const isMasterFormFromBackend = selectedTemplate.isMasterForm === true || selectedTemplate.IsMasterForm === true;
    
    // 2️⃣ FALLBACK: Detectar por nombre si el backend no tiene el campo
    const formName = (selectedTemplate.nombre || '').toUpperCase();
    const isTinasForm = formName.includes('TINA') || formName.includes('15');
    
    // ✅ Activar si:
    // - El backend lo marcó como maestro, O
    // - Es un formulario de Tinas (fallback por nombre)
    const shouldEnable = isMasterFormFromBackend || isTinasForm;
    
    return shouldEnable;
  }, [selectedTemplate]);
  
  // �🆕 Estados para datos de TODAS las APIs externas
  const [apiCatalogData, setApiCatalogData] = useState({
    balanzas: [],
    choferes: [],
    especies: [],
    pesqueros: [],
    productos: [],
    insumos: [],
    proveedores: [],
    configuraciones: [],
    configuracionesFrigo: [],
    // 🆕 Catálogos de calidad sensorial
    piel: [],
    dureza: [],
    cavidadVentral: [],
    olor: [],
    saborCarne: [],
    ojosClaridad: [],
    ojosForma: [],
    branquiasColor: [],
    branquiasOlor: []
  });

  // 🆕 Especies unificadas (ProductosUnion/Especies) para selector en cascada
  const [especiesUnionData, setEspeciesUnionData] = useState([]);

  // ➕ Calculadora de celda: qué celda la abrió. null = ventana cerrada.
  // Es una sola ventana para toda la tabla; abrirla por celda pintaría un modal
  // por cada cuadro de la grilla.
  const [calcCelda, setCalcCelda] = useState(null);
  // Panel de rango activo: { elementIndex, cellName } | null
  const [activeRangePanel, setActiveRangePanel] = useState(null);

  // 🆕 NUEVO: Estados para cargar datos de otros formularios guardados
  const [availableSourceForms, setAvailableSourceForms] = useState([]); // Formularios disponibles para cargar
  const [selectedSourceForm, setSelectedSourceForm] = useState(null); // Formulario seleccionado como origen
  const [isLoadingSourceForms, setIsLoadingSourceForms] = useState(false);
  const [showFormDataLoader, setShowFormDataLoader] = useState(false); // Modal/panel de carga

  // 🆕 NUEVO: Estados para mapeo personalizado de campos
  const [showFieldMapper, setShowFieldMapper] = useState(false); // Modal de mapeo de campos
  const [sourceFields, setSourceFields] = useState({ header: [], body: [] }); // Campos disponibles del origen
  const [targetFields, setTargetFields] = useState({ header: [], body: [] }); // Campos disponibles del destino
  const [fieldMapping, setFieldMapping] = useState({ header: {}, body: {} }); // Mapeo seleccionado por el usuario
  const [selectedHeaderFields, setSelectedHeaderFields] = useState([]); // Campos de header seleccionados
  const [selectedBodyFields, setSelectedBodyFields] = useState([]); // Campos de body seleccionados
  
  // 🆕 Estado para panel de vista de pestañas abiertas
  const [showTabsPanel, setShowTabsPanel] = useState(false); // Panel desplegable de pestañas

  // 📦 NUEVO: Estados para agrupación de filas en tablas
  const [rowGroups, setRowGroups] = useState({}); // { elementIndex: [{ id, name, rows: [rowIndex,...], collapsed: false }] }
  const [selectedRowsForGroup, setSelectedRowsForGroup] = useState({}); // { elementIndex: Set([rowIndex,...]) }
  const [groupingMode, setGroupingMode] = useState({}); // { elementIndex: true/false } — modo de selección activo

  // 🆕 NUEVO: Estados para selector interactivo de datos
  const [showDataPicker, setShowDataPicker] = useState(false); // Modal de selector de datos
  const [dataPickerForm, setDataPickerForm] = useState(null); // Formulario cargado en el selector
  const [currentFieldForPicker, setCurrentFieldForPicker] = useState(null); // Campo actual donde copiar
  const [dataPickerCallback, setDataPickerCallback] = useState(null); // Callback para copiar valor

  // 🆕 NUEVO: Estados para IMPORTAR COLUMNA AUTOMÁTICO
  const [showColumnImporter, setShowColumnImporter] = useState(false); // Modal importador de columnas
  const [columnImporterForms, setColumnImporterForms] = useState([]); // Formularios disponibles
  const [columnImporterForm, setColumnImporterForm] = useState(null); // Formulario seleccionado para importar
  const [columnImporterTarget, setColumnImporterTarget] = useState(null); // { elementIndex, columnIndex, columnName }
  const [columnImporterLoading, setColumnImporterLoading] = useState(false); // Estado de carga
  const [columnImporterError, setColumnImporterError] = useState(null); // Estado de error

  // 🏷️ Selector de Producción PD-04 (para columnas LOTE DE PROCESO / TIPO DE PRODUCTO)
  const [showProdSelector, setShowProdSelector] = useState(false);
  const [prodSelectorElementIndex, setProdSelectorElementIndex] = useState(null);
  const [prodSelectorData, setProdSelectorData] = useState([]);
  const [prodSelectorLoading, setProdSelectorLoading] = useState(false);
  const [prodSelectorError, setProdSelectorError] = useState(null);
  const [prodSelectorSearch, setProdSelectorSearch] = useState('');

  // 🏷️ Opciones para los <select> en celdas LOTE DE PROCESO / TIPO DE PRODUCTO
  const [prodCellOptions, setProdCellOptions] = useState({ lotes: [], productos: [], porLote: {} });

  // Carga la producción PD-04 solo si el template tiene una columna "LOTE DE PROCESO"
  // y esa tabla NO apagó el enlace automático (sinAutoProduccion).
  // Si el backend no está desplegado / sin datos, las columnas quedan como input normal.
  useEffect(() => {
    const tpl = selectedTemplate;
    if (!tpl) return;
    const bodyEls = Array.isArray(tpl.bodyElements) ? tpl.bodyElements : [];
    if (!bodyEls.some(usaAutoProduccionLegacy)) return;
    let cancel = false;
    (async () => {
      try {
        const filas = await getResumenPD04();
        if (cancel) return;
        const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b));
        const lotes = uniq((filas || []).map(f => (f.loteProceso || '').trim()));
        const productos = uniq((filas || []).map(f => (f.producto || '').trim()));
        // 🔗 Mapa lote de proceso → productos de ESE lote (para el desplegable dependiente)
        const porLoteSet = {};
        (filas || []).forEach(f => {
          const lp = (f.loteProceso || '').trim();
          const pr = (f.producto || '').trim();
          if (!lp || !pr) return;
          (porLoteSet[lp] = porLoteSet[lp] || new Set()).add(pr);
        });
        const porLote = {};
        Object.keys(porLoteSet).forEach(k => {
          porLote[k] = [...porLoteSet[k]].sort((a, b) => a.localeCompare(b));
        });
        setProdCellOptions({ lotes, productos, porLote });
      } catch {
        /* backend no desplegado o sin datos → se dejan como input normal */
      }
    })();
    return () => { cancel = true; };
  }, [selectedTemplate]);

  // 📦 Lotes del Inventario para las columnas type="inventario" y el descuento de saldo.
  //    Se cargan una sola vez por plantilla; si el backend no responde, las celdas
  //    quedan como campo de texto normal (no se bloquea al operario).
  const [invLotes, setInvLotes] = useState([]);
  // 🏭 Resúmenes de producción por origen: { pd04: [...], pd05: [...] }
  //    (lote de proceso → producto → clasificación → peso neto)
  const [invProduccion, setInvProduccion] = useState({});
  const invDatos = useMemo(
    () => ({ lotes: invLotes, produccion: invProduccion }),
    [invLotes, invProduccion]
  );

  useEffect(() => {
    if (!selectedTemplate || !templateUsaInventario(selectedTemplate)) {
      setInvLotes([]);
      setInvProduccion({});
      return;
    }
    let cancel = false;
    cargarInventario().then(lotes => { if (!cancel) setInvLotes(lotes || []); });
    if (templateUsaPD04(selectedTemplate)) {
      cargarProduccionDeTemplate(selectedTemplate)
        .then(prod => { if (!cancel) setInvProduccion(prod || {}); });
    } else {
      setInvProduccion({});
    }
    return () => { cancel = true; };
  }, [selectedTemplate]);

  // 🔗 Check "Un solo lote" de la barra de lotes. Vive acá y no en la barra
  // porque también decide si se dibuja la columna de código padre en las tablas.
  const [modoUnLote, setModoUnLote] = useState(false);
  useEffect(() => {
    const tabla = (selectedTemplate?.bodyElements || []).find(tablaTieneLotePadre);
    setModoUnLote(!!tabla?.lotePadreUnico);
  }, [selectedTemplate]);

  // 🔗 UN SOLO LOTE: la columna de código padre repetiría en cada fila el mismo
  // lote que ya está escrito arriba, así que se esconde de la tabla. Igual se
  // llena sola con ese lote (el descuento de inventario la sigue leyendo) y se
  // marca como columna oculta para que tampoco salga en Ver / PDF / Excel.
  useEffect(() => {
    if (!selectedTemplate) return;
    const campos = camposLoteDeTemplate(selectedTemplate);
    const lote = loteUnicoDelEncabezado(headerData, campos);

    // Una fila vacía se deja como está: llenarla la haría parecer usada.
    const tieneDatos = (fila, salvo) => Object.entries(fila || {}).some(
      ([k, v]) => k !== salvo && !k.startsWith('_') && String(v ?? '').trim() !== ''
    );

    setBodyData(prev => {
      let hubo = false;
      const nuevo = prev.map((datos, i) => {
        const el = selectedTemplate.bodyElements?.[i];
        if (!el || el.type !== 'table' || !tablaTieneLotePadre(el)) return datos;
        const label = (el.columns || []).find(esColumnaLotePadre)?.label;
        if (!label) return datos;

        const oculta = ocultarColumnaLotePadre(el, headerData, campos, { unLote: modoUnLote });
        let salida = datos;

        if (oculta && lote) {
          const filas = Array.isArray(datos?.data) ? datos.data : [];
          let cambiaronFilas = false;
          const filasNuevas = filas.map(fila => {
            if (!fila || fila._deleted) return fila;
            const clave = claveCelda(fila, label);
            if (String(fila[clave] ?? '').trim() === lote) return fila;
            if (!tieneDatos(fila, clave)) return fila;
            cambiaronFilas = true;
            return { ...fila, [clave]: lote };
          });
          if (cambiaronFilas) salida = { ...salida, data: filasNuevas };
        }

        // La marca de "columna oculta" del registro sigue al estado real.
        const ocultasPrev = salida?.hiddenColumns || {};
        if (!!ocultasPrev[label] !== oculta) {
          const ocultas = { ...ocultasPrev };
          if (oculta) ocultas[label] = true; else delete ocultas[label];
          salida = { ...salida, hiddenColumns: ocultas };
        }

        if (salida !== datos) hubo = true;
        return salida;
      });
      return hubo ? nuevo : prev;
    });
  }, [headerData, selectedTemplate, bodyData, modoUnLote]);

  // 🔒 «MOSTRAR SOLO EL LOTE DE ESTE FORMULARIO»
  //
  // De dónde salen los lotes que ESTE formulario declara, en orden:
  //   1. el encabezado (campos marcados como «guarda los lotes» o los que digan LOTE),
  //   2. un bloque «Lote Entrante» (es donde el MT-07 recibe el lote del MT-10),
  //   3. la columna «lote de proceso / padre» de alguna tabla del formulario.
  //
  // Con eso se filtra el desplegable del lote: se ofrecen solo los lotes del
  // formulario, con su saldo, en vez de la lista completa del inventario más
  // todo el historial de producción del formulario enlazado (~70 lotes).
  const lotesDelForm = useMemo(() => {
    if (!selectedTemplate) return [];
    const salida = [];
    const push = (v) => {
      const t = String(v ?? '').trim();
      if (t && !salida.some(x => x.toLowerCase() === t.toLowerCase())) salida.push(t);
    };

    // 1) Encabezado
    lotesDelEncabezado(headerData, camposLoteDeTemplate(selectedTemplate)).forEach(push);

    const elementos = selectedTemplate.bodyElements || [];

    // 2) Bloque «Lote Entrante»
    elementos.forEach((el, i) => {
      if (el?.type !== 'lote_entrante') return;
      const bloque = bodyData?.[i];
      const filas = Array.isArray(bloque?.data) ? bloque.data : (bloque?.data ? [bloque.data] : []);
      filas.forEach(f => {
        if (!f || typeof f !== 'object') return;
        push(f.lote ?? f.LOTE ?? f.Lote ?? '');
      });
    });

    // 3) Columna «lote de proceso / padre» de las tablas
    elementos.forEach((el, i) => {
      if (el?.type !== 'table' || !tablaTieneLotePadre(el)) return;
      const label = (el.columns || []).find(esColumnaLotePadre)?.label;
      if (!label) return;
      (bodyData?.[i]?.data || []).forEach(f => {
        if (!f || f._deleted) return;
        push(f[claveCelda(f, label)]);
      });
    });

    return salida;
  }, [selectedTemplate, headerData, bodyData]);

  // En las tablas marcadas «solo el lote de este formulario» la columna del lote
  // se completa sola. Así el operario no tiene que elegirlo fila por fila y el
  // desplegable no ofrece los demás lotes.
  //
  // Solo se llena cuando el formulario declara UN lote, la celda está vacía y la
  // fila ya tiene otros datos: una fila en blanco se deja como está (llenarla
  // la haría parecer usada) y un lote ya escrito no se pisa nunca.
  useEffect(() => {
    if (!selectedTemplate) return;
    if (lotesDelForm.length !== 1) return;
    const lote = lotesDelForm[0];

    const tieneDatos = (fila, salvo) => Object.entries(fila || {}).some(
      ([k, v]) => k !== salvo && !k.startsWith('_') && String(v ?? '').trim() !== ''
    );

    setBodyData(prev => {
      let hubo = false;
      const nuevo = prev.map((bloque, i) => {
        const el = selectedTemplate.bodyElements?.[i];
        if (!el || el.type !== 'table' || !el.loteSoloEncabezado) return bloque;
        const filas = Array.isArray(bloque?.data) ? bloque.data : [];
        if (filas.length === 0) return bloque;

        const label = el.descuentaLoteCol
          || (el.columns || []).find(esColumnaDeLote)?.label;
        if (!label) return bloque;

        let cambio = false;
        const nuevas = filas.map(fila => {
          if (!fila || fila._deleted) return fila;
          const clave = claveCelda(fila, label);
          const actual = String(fila[clave] ?? '').trim();
          if (actual === lote) return fila;
          if (actual) return fila;                     // ya tiene otro lote: no se pisa
          if (!tieneDatos(fila, clave)) return fila;   // fila vacía: se deja
          cambio = true;
          return { ...fila, [clave]: lote };
        });
        if (!cambio) return bloque;
        hubo = true;
        return { ...bloque, data: nuevas };
      });
      return hubo ? nuevo : prev;
    });
  }, [headerData, selectedTemplate, bodyData, lotesDelForm]);
  /** Refresca el inventario (tras guardar / descontar) para ver los saldos al día. */
  const refrescarInventario = useCallback(async () => {
    const lotes = await cargarInventario();
    setInvLotes(lotes || []);
  }, []);

  // 📦 Trazabilidad de lotes
  const [loteTraza, setLoteTraza] = useState({
    procesoOrigen: '', loteOrigen: '', productoOrigen: '', pesoEntrada: 0,
    desperdicios: [], lotesGenerados: [], totalDesperdicio: 0,
    pesoNetoDisponible: 0, totalPesoOut: 0, isBalanced: false
  });
  const [formLotesDisp, setFormLotesDisp] = useState([]);
  const [panelResetKey, setPanelResetKey] = useState(0);
  // Trazabilidad extra columns per table element: { [elementIndex]: { [rowIndex]: { _clasificacion, _producto, _nuevoLote } } }
  const [tableTrazaData, setTableTrazaData] = useState({});
  // API por Código: loading state per cell { "elementIndex-rowIndex": bool }
  const [apiCodigoLoadingRows, setApiCodigoLoadingRows] = useState({});
  // API por ID de cabecera: { [elementIndex]: cabId } y loading { [elementIndex]: bool }
  const [apiCabIdByTable, setApiCabIdByTable] = useState({});
  const [apiPorIdLoadingTable, setApiPorIdLoadingTable] = useState({});
  // Siguiente código en secuencia por tabla: { [elementIndex]: 'A26135-002-004' }
  const [nextDetCodigoByTable, setNextDetCodigoByTable] = useState({});
  // 🚫 Deshabilitar auto-lookup por tabla (modo emergencia / alta velocidad)
  const [disableAutoLookupByTable, setDisableAutoLookupByTable] = useState({});
  // Input manual de cabId para carga directa sin necesidad de escanear primero
  const [manualCabIdInputByTable, setManualCabIdInputByTable] = useState({});
  // 🔢 Filtro de rango por tabla: { [elementIndex]: { from: '007', to: '035' } }
  const [rangeFilterByTable, setRangeFilterByTable] = useState({});
  // 📋 Lista de IDs de recepciones cargados por tabla: { [elementIndex]: string[] }
  const [multiCabIdsListByTable, setMultiCabIdsListByTable] = useState({});
  // 🗂️ Pool plano de TODOS los códigos: { [elementIndex]: string[] }
  const [allCodesPoolByTable, setAllCodesPoolByTable] = useState({});
  // 🗂️ Códigos POR cabId, para sugerencias por recepción: { [elementIndex]: { [cabId]: string[] } }
  const [codesPerCabIdByTable, setCodesPerCabIdByTable] = useState({});
  // 📍 Fila de inicio para carga masiva (1-based): { [elementIndex]: number }
  const [startRowByTable, setStartRowByTable] = useState({});
  const handleTableTrazaChange = (elementIndex, rowIndex, field, value) => {
    setTableTrazaData(prev => ({
      ...prev,
      [elementIndex]: {
        ...(prev[elementIndex] || {}),
        [rowIndex]: { ...(prev[elementIndex]?.[rowIndex] || {}), [field]: value }
      }
    }));
  };

  // � Cargar lotes disponibles cuando el template tiene trazabilidad activa
  useEffect(() => {
    if (selectedTemplate && isTrazaEnabled(selectedTemplate.templateID)) {
      getLotesDisponibles()
        .then(d => setFormLotesDisp(d || []))
        .catch(() => setFormLotesDisp([]));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTemplate?.templateID]);

  const handleQuickLoteChange = (field, value) => {
    const updated = { ...loteTraza, [field]: value };
    if (field === 'loteOrigen') {
      const found = formLotesDisp.find(l => (l.lote || l.numeroLote) === value);
      if (found) {
        updated.procesoOrigen = found.proceso || '';
        updated.productoOrigen = found.producto || '';
        updated.pesoEntrada = Number(found.pesoNeto) || Number(found.pesoEntrada) || 0;
      }
      setPanelResetKey(k => k + 1);
    }
    setLoteTraza(updated);
  };

  // �🔄 Forzar re-render cuando apiDetailsData O apiMovimientoData cambien
  useEffect(() => {
    if (apiDetailsData.length > 0 || apiMovimientoData.length > 0) {
      console.log('🔄 Datos de API actualizados → Forzando re-render de selectores');
      console.log(`   📦 Detalles: ${apiDetailsData.length} items`);
      console.log(`   📋 Movimientos: ${apiMovimientoData.length} items`);
      
      // 🔍 EXPONER DATOS GLOBALMENTE PARA DEBUG
      window.apiDetailsDataGlobal = apiDetailsData;
      window.apiMovimientoDataGlobal = apiMovimientoData;
      
      // Mostrar campos disponibles
      if (apiDetailsData.length > 0) {
        console.log('🔍 CAMPOS EN PRIMER DETALLE:', Object.keys(apiDetailsData[0]));
      }
      if (apiMovimientoData.length > 0) {
        console.log('🔍 CAMPOS EN PRIMER MOVIMIENTO:', Object.keys(apiMovimientoData[0]));
      }
      
      setForceRenderKey(prev => prev + 1);
    }
  }, [apiDetailsData, apiMovimientoData]);

  // 🆕 Mostrar resumen de catálogos cuando cambien
  useEffect(() => {
    if (Object.keys(apiCatalogData).length > 0) {
      console.log('📊 RESUMEN DE CATÁLOGOS CARGADOS:');
      console.log(`   🏭 Proveedores: ${apiCatalogData.proveedores?.length || 0}`);
      console.log(`   🚢 Pesqueros: ${apiCatalogData.pesqueros?.length || 0}`);
      console.log(`   🐟 Especies: ${apiCatalogData.especies?.length || 0}`);
      console.log(`   📦 Productos: ${apiCatalogData.productos?.length || 0}`);
      console.log(`   🛒 Insumos: ${apiCatalogData.insumos?.length || 0}`);
      console.log(`   🚗 Choferes: ${apiCatalogData.choferes?.length || 0}`);
      console.log(`   ⚖️ Balanzas: ${apiCatalogData.balanzas?.length || 0}`);
      console.log(`   ⚙️ Configuraciones: ${apiCatalogData.configuraciones?.length || 0}`);
      console.log(`   🧊 Config FRIGO: ${apiCatalogData.configuracionesFrigo?.length || 0}`);
      
      // Forzar re-render cuando los catálogos se actualicen
      setForceRenderKey(prev => prev + 1);
    }
  }, [apiCatalogData]);
  /**
   * Trae de la API la última versión de la plantilla de una pestaña restaurada.
   * Los datos escritos (headerData / bodyData) NO se tocan: solo se cambia la
   * definición, que es donde viven las opciones configuradas en Crear/Editar.
   * Si la API no responde se conserva la copia local y todo sigue funcionando.
   */
  const refrescarPlantillaDePestana = async (templateGuardado, tabIndex) => {
    const tid = templateGuardado?.templateID || templateGuardado?.id;
    if (!tid) return;

    try {
      const res = await fetch(`${API_URL_TEMPLATES}/${tid}`);
      if (!res.ok) return;

      const fresco = await res.json();
      // La API manda headerFields / bodyElements / firmas como texto JSON:
      // hay que parsearlos igual que en la carga normal o el render revienta.
      const plantilla = {
        ...fresco,
        headerFields: typeof fresco.headerFields === 'string'
          ? JSON.parse(fresco.headerFields || '[]')
          : (fresco.headerFields || []),
        bodyElements: typeof fresco.bodyElements === 'string'
          ? JSON.parse(fresco.bodyElements || '[]')
          : (fresco.bodyElements || []),
        firmas: typeof fresco.firmas === 'string'
          ? JSON.parse(fresco.firmas || '[]')
          : fresco.firmas,
      };

      // Nada que hacer si la definición es idéntica: evita un re-render inútil.
      const huella = (t) => JSON.stringify([t?.headerFields ?? [], t?.bodyElements ?? []]);
      if (huella(templateGuardado) === huella(plantilla)) return;

      console.log(`🔄 Plantilla ${tid} actualizada desde el servidor (la pestaña tenía una versión anterior)`);
      setSelectedTemplate(plantilla);
      // Si en la plantilla nueva alguna columna cambió de nombre, lo ya escrito
      // quedaría guardado bajo la etiqueta vieja y desaparecería de la pantalla.
      // Se re-emparejan las claves contra la definición nueva, igual que al
      // restaurar la pestaña. No se pierde ningún dato: solo se renombran claves.
      setBodyData(prev => normalizeBodyDataKeys(prev, plantilla));
      // La pestaña guardada también se queda con la versión nueva.
      setOpenTabs(prev => prev.map((t, i) => (i === tabIndex ? { ...t, template: plantilla } : t)));
    } catch (e) {
      console.warn('No se pudo refrescar la plantilla de la pestaña:', e.message);
    }
  };

  // 🆕 1. EFECTO DE CARGA: Recupera las pestañas del "disco duro" al entrar
  useEffect(() => {
    // 🔧 FIX: Si viene un borrador, NO limpiar las pestañas guardadas.
    // El borrador se agregará como pestaña nueva encima de las existentes.
    // (antes se borraban, ahora se conservan)
    
    const savedData = localStorage.getItem(TABS_PERSISTENCE_KEY);
    if (savedData && !id) { // No recuperamos si estamos editando un formulario específico por URL
      try {
        const parsed = JSON.parse(savedData);

        // Las pestañas son de QUIEN las abrió. Si entra otra persona en el
        // mismo equipo, no se le cargan: antes se le abría el trabajo del
        // anterior y el formulario podía romperse al dibujarlo.
        const usuario = usuarioDeLaSesion();
        const deOtraPersona = parsed.usuario && usuario && parsed.usuario !== usuario;
        if (deOtraPersona) {
          console.warn('📦 Pestañas de otro usuario; no se recuperan.');
          return;
        }

        // Se descartan las pestañas dañadas o de una versión anterior.
        const utiles = Array.isArray(parsed.tabs) ? parsed.tabs.filter(pestanaUtilizable) : [];
        const descartadas = (parsed.tabs?.length || 0) - utiles.length;
        if (descartadas > 0) console.warn(`📦 ${descartadas} pestaña(s) descartada(s) por venir incompletas.`);

        parsed.tabs = utiles;
        if (parsed.activeIdx >= utiles.length) parsed.activeIdx = 0;

        if (parsed.tabs && parsed.tabs.length > 0) {
          console.log('📦 Pestañas recuperadas:', parsed.tabs.length);
          setOpenTabs(parsed.tabs);
          setActiveTabIndex(parsed.activeIdx || 0);
          setNextTabId(parsed.nextId || 1);
          
          // Cargamos visualmente la pestaña que quedó activa
          const tab = parsed.tabs[parsed.activeIdx || 0];
          if (tab) {
            setSelectedTemplate(tab.template);
            setHeaderData(tab.headerData || {});
            // 🔧 FIX ROLLO N°: Normalizar claves de bodyData al cargar desde localStorage
            // Evita que valores queden invisible si el template cambió mayúsculas/acentos
            const normalizedBody = normalizeBodyDataKeys(tab.bodyData || [], tab.template);
            setBodyData(normalizedBody);
            setFirmasData(tab.firmasData || {});
            setLotesConfirmados(tab.lotesConfirmados || false);
            setSelectedLotes(tab.selectedLotes || []);
            setApiDetailsData(tab.apiDetailsData || []);
            setApiMovimientoData(tab.apiMovimientoData || []);
            // 🔧 FIX: Restaurar draftId si la pestaña era un borrador
            setCurrentDraftId(tab.draftId || null);

            // 🔄 La plantilla viaja CONGELADA dentro de la pestaña guardada. Si
            // mientras tanto se editó (columnas nuevas, búsqueda de producto,
            // inventario…), la pestaña seguiría usando la versión vieja para
            // siempre, incluso recargando. Se vuelve a pedir a la API y se
            // reemplaza sin tocar lo que el operario ya escribió.
            refrescarPlantillaDePestana(tab.template, parsed.activeIdx || 0);
          }
        }
      } catch (e) {
        console.error("Error al cargar persistencia:", e);
      }
    }
  }, [id, resumeDraft]);

  // 🆕 2. EFECTO DE GUARDADO: Sincroniza los cambios con el "disco duro"
  // 🛑 Usamos un Timer para evitar el bucle infinito
 // 🆕 2. EFECTO DE GUARDADO: Sincroniza los cambios con el "disco duro"
useEffect(() => {
  // 🔧 FIX: NO guardar si selectedTemplate es null (estamos en selector de plantilla)
  // 🛡️ FIX: NO guardar si hay un guardado en curso (evita re-grabar datos que ya se eliminaron)
  if (openTabs.length > 0 && !id && selectedTemplate && !isSavingRef.current && !isDraftSavingRef.current) {
    const timeoutId = setTimeout(() => {
      // Doble check: no sincronizar si un guardado inició durante el timeout
      if (isSavingRef.current || isDraftSavingRef.current) {
        console.log('🔄 [SYNC] Sincronización cancelada: hay un guardado en curso');
        return;
      }
      // 🔧 FIX: Usar función updater para evitar race conditions
      setOpenTabs(prev => {
        const updatedTabs = prev.map((tab, i) => {
          if (i === activeTabIndex) {
            return {
              ...tab,
              headerData,
              bodyData,
              firmasData,
              lotesConfirmados,
              selectedLotes,
              apiDetailsData,
              apiMovimientoData,
              hasUnsavedChanges,
              draftId: currentDraftId
            };
          }
          return tab;
        });

        localStorage.setItem(TABS_PERSISTENCE_KEY, JSON.stringify({
          tabs: updatedTabs,
          activeIdx: activeTabIndex,
          usuario: usuarioDeLaSesion(),
             nextId: nextTabId
        }));

        return updatedTabs;
      });
    }, 1000);

    return () => clearTimeout(timeoutId);
  }
}, [headerData, bodyData, firmasData, lotesConfirmados, selectedLotes, apiDetailsData, apiMovimientoData, activeTabIndex, selectedTemplate]);

  // 👥 NUEVO: Cargar usuarios de la API + Catálogo de Firmas al montar el componente
  useEffect(() => {
    const loadUsers = async () => {
      setLoadingUsers(true);
      setUsersError(null);
      
      try {
        console.log('👥 Cargando usuarios de la API...');
        
        // 🔐 Obtener token de autenticación primero
        const token = await ensureApiToken();
        
        if (!token) {
          throw new Error('No se pudo obtener token de autenticación');
        }
        
        // 📡 Cargar usuarios con el token
        const users = await fetchUsers(token);
        setAllUsers(users);
        console.log(`✅ ${users.length} usuarios cargados exitosamente`);
        
        // 📋 Cargar firmas del catálogo
        try {
          console.log('📋 Cargando catálogo de firmas...');
          const catalogoResponse = await fetch(`${API_BASE_URL}/CatalogoFirmas?soloActivos=true`);
          if (catalogoResponse.ok) {
            const catalogoData = await catalogoResponse.json();
            const firmasArray = Array.isArray(catalogoData) ? catalogoData : (catalogoData.$values || []);
            setCatalogoFirmas(firmasArray);
            console.log(`✅ ${firmasArray.length} firmas del catálogo cargadas`);
          }
        } catch (catalogoErr) {
          console.warn('⚠️ No se pudo cargar el catálogo de firmas:', catalogoErr);
        }
        
      } catch (err) {
        console.error('❌ Error al cargar usuarios:', err);
        setUsersError(err.message);
        // No bloqueamos el formulario, solo mostramos un warning
        console.warn('⚠️ Los usuarios no están disponibles, pero el formulario funcionará normalmente');
      } finally {
        setLoadingUsers(false);
      }
    };
    
    loadUsers();
  }, []); // Solo cargar una vez al montar


  // 🔧 FUNCIÓN: Normalizar sufijos en bodyData (corregir datos guardados con sufijos incorrectos)
  const normalizeBodyDataSuffixes = (bodyData) => {
    if (!Array.isArray(bodyData)) return bodyData;
    
    return bodyData.map(element => {
      if (element.type === 'table' && element.data && Array.isArray(element.data)) {
        const normalizedData = element.data.map((row, rowIndex) => {
          const newRow = {};
          const rowNumber = rowIndex + 1;
          
          Object.keys(row).forEach(key => {
            // Detectar si tiene sufijo
            const suffixMatch = key.match(/^(.+)_T(\d+)$/);
            if (suffixMatch) {
              const baseName = suffixMatch[1];
              const oldSuffix = suffixMatch[2];
              
              // Si el sufijo no coincide con el número de fila, corregirlo
              if (parseInt(oldSuffix) !== rowNumber) {
                const newKey = `${baseName}_T${rowNumber}`;
                newRow[newKey] = row[key];
                console.log(`🔧 Corrigiendo: ${key} → ${newKey}`);
              } else {
                // Ya es correcto
                newRow[key] = row[key];
              }
            } else {
              // No tiene sufijo, mantener tal cual
              newRow[key] = row[key];
            }
          });
          
          return newRow;
        });
        
        return { ...element, data: normalizedData };
      }
      return element;
    });
  };

  /**
   * 🔧 FIX ROLLO N°: Normaliza las claves de las filas del bodyData para que
   * coincidan con los labels del template actual. Evita que valores queden
   * "huérfanos" bajo una clave antigua cuando el template cambió mayúsculas/acentos.
   */
  const normalizeBodyDataKeys = (bodyData, template) => {
    if (!Array.isArray(bodyData) || !template?.bodyElements) return bodyData;

    const normStr = (s) => (s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ').trim();

    return bodyData.map((element, elementIndex) => {
      const templateElement = template.bodyElements[elementIndex];
      // Support both {data: [...]} and {rows: [...]} formats
      const elementRows = element.data || element.rows;
      if (!templateElement || templateElement.type !== 'table' || !elementRows) return element;

      // Construir mapa: normLabel → currentLabel (template columns)
      const templateColMap = {};
      (templateElement.columns || []).forEach(col => {
        const label = col.label || col.header || col.id || col.name;
        if (label) templateColMap[normStr(label)] = label;
      });

      const currentTemplateKeys = new Set(Object.values(templateColMap));

      const normalizedData = elementRows.map(row => {
        const newRow = {};
        Object.keys(row).forEach(rowKey => {
          if (currentTemplateKeys.has(rowKey)) {
            // La clave ya coincide exactamente con el template → mantener
            newRow[rowKey] = row[rowKey];
          } else {
            // Buscar si hay un template label con la misma forma normalizada
            const normRowKey = normStr(rowKey);
            const matchedTemplateLabel = templateColMap[normRowKey];
            if (matchedTemplateLabel && !newRow[matchedTemplateLabel]) {
              // Migrar a la clave del template actual
              newRow[matchedTemplateLabel] = row[rowKey];
            } else {
              // No hay match o ya existe bajo la clave correcta → mantener original
              newRow[rowKey] = row[rowKey];
            }
          }
        });
        return newRow;
      });

      return { ...element, data: normalizedData };
    });
  };

  // 🆕 Forzar re-render cuando se carguen catálogos de API externa
  useEffect(() => {
    const totalCatalogItems = Object.values(apiCatalogData).reduce((sum, arr) => sum + arr.length, 0);
    if (totalCatalogItems > 0) {
      console.log('🔄 Catálogos de API actualizados → Forzando re-render');
      console.log('   📊 Items por catálogo:', {
        balanzas: apiCatalogData.balanzas.length,
        choferes: apiCatalogData.choferes.length,
        especies: apiCatalogData.especies.length,
        pesqueros: apiCatalogData.pesqueros.length,
        productos: apiCatalogData.productos.length,
        insumos: apiCatalogData.insumos.length,
        proveedores: apiCatalogData.proveedores.length,
        configuraciones: apiCatalogData.configuraciones.length,
        configuracionesFrigo: apiCatalogData.configuracionesFrigo.length
      });
      setForceRenderKey(prev => prev + 1);
    }
  }, [apiCatalogData]);

  // 1. CARGAR PLANTILLAS (PÚBLICAS + BORRADORES)
  useEffect(() => {
    const fetchTemplates = async () => {
      try {
        // 🆕 Cargar plantillas públicas Y borradores
        const [publicResponse, draftsResponse] = await Promise.all([
          fetch(API_URL_TEMPLATES),
          fetch(`${API_URL_TEMPLATES}/drafts`)
        ]);
        
        if (!publicResponse.ok) throw new Error('No se pudo cargar la lista de plantillas');
        
        let publicData = await publicResponse.json();
        const publicArray = Array.isArray(publicData) ? publicData : publicData.$values || [];
        
        // 🆕 Cargar borradores (pueden fallar si el endpoint no existe)
        let draftsArray = [];
        if (draftsResponse.ok) {
          const draftsData = await draftsResponse.json();
          draftsArray = Array.isArray(draftsData) ? draftsData : draftsData.$values || [];
          console.log('📝 Borradores cargados:', draftsArray.length);
        }
        
        // 🆕 Combinar ambas listas
        const allTemplates = [...publicArray, ...draftsArray];
        
        const parsedData = allTemplates.map(template => ({
          ...template,
          headerFields: typeof template.headerFields === 'string' ? JSON.parse(template.headerFields || '[]') : template.headerFields,
          bodyElements: typeof template.bodyElements === 'string' ? JSON.parse(template.bodyElements || '[]') : template.bodyElements,
          firmas: typeof template.firmas === 'string' ? JSON.parse(template.firmas || '[]') : template.firmas,
        }));

        // Ordenar las plantillas numéricamente por código (ej: FOR-CC-01 antes que FOR-CC-18)
        const sortedTemplates = parsedData.sort((a, b) => {
          const codA = String(a.codigo || '');
          const codB = String(b.codigo || '');
          return codA.localeCompare(codB, undefined, { numeric: true, sensitivity: 'base' });
        });

        setTemplates(sortedTemplates); 
      } catch (err) {
        setError(err.message);
      } finally {
        if (!id) setLoading(false);
      }
    };
    fetchTemplates();
  }, [id]);

  const handleDeleteDraft = async (templateIdToDelete) => {
    if (!puede('borradores.eliminar')) return;
    if (!templateIdToDelete) {
      alert("No se pudo identificar la plantilla del borrador.");
      return;
    }
    if (!window.confirm("¿Estás seguro de eliminar el borrador de esta plantilla?")) return;
    
    try {
      // 1. Obtener tódos los borradores activos en el servidor para encontrar el draftID real
      const username = authService.getCurrentUser()?.username;
      const ruta = modo === 'Enforce' ? '/my/' + encodeURIComponent(username || '') : '';
      const resDrafts = await fetch(`${API_BASE_URL}/FormDrafts${ruta}`);
      if (!resDrafts.ok) throw new Error(`Error al obtener borradores: ${resDrafts.status}`);
      
      const draftsData = await resDrafts.json();
      const draftsArray = Array.isArray(draftsData) ? draftsData : (draftsData.$values || []);
      
      // 2. Encontrar TODOS los borradores correspondientes a esta plantilla
      const draftsToDelete = draftsArray.filter(d => d.templateID == templateIdToDelete);
      
      if (draftsToDelete.length > 0) {
        // 3. Eliminar cada borrador encontrado en la base de datos (pueden ser múltiples para la misma plantilla)
        await Promise.all(draftsToDelete.map(async (draft) => {
            if (draft.draftID) {
                const res = await fetch(`${API_BASE_URL}/FormDrafts/${draft.draftID}`, { method: "DELETE" });
                if (!res.ok) console.error(`Error al eliminar borrador ID ${draft.draftID}: ${res.status}`);
            }
        }));
      }
      
      // 4. Actualizar la vista de plantillas (removerlo si era un borrador de la lista)
      setTemplates(prev => prev.filter(t => !(t.isDraft && t.templateID == templateIdToDelete)));
      
    } catch (err) {
      console.error("Error eliminando borrador:", err);
      alert("Error al eliminar el borrador: " + err.message);
    }
  };

  // 🎯 NUEVO: Auto-seleccionar plantilla si viene desde Home
  useEffect(() => {
    if (preSelectedTemplateId && templates.length > 0 && !selectedTemplate && !id) {
      // 🔧 FIX: Si ya se auto-seleccionó una vez, no volver a disparar
      if (preSelectLoadedRef.current) return;
      preSelectLoadedRef.current = true;
      console.log('🎯 Auto-seleccionando plantilla desde Home:', preSelectedTemplateId);
      handleTemplateSelect(preSelectedTemplateId);
      // Limpiar el state para que no se auto-seleccione de nuevo
      window.history.replaceState({}, document.title);
    }
  }, [preSelectedTemplateId, templates, selectedTemplate, id]);

  // 📋 NUEVO: Cargar borrador si viene desde MyDrafts
  useEffect(() => {
    // Esperar a que las plantillas estén cargadas y no ser modo edición por URL
    if (!resumeDraft || !templates.length || id) return;
    // 🔧 FIX: Si ya se cargó una vez, no volver a cargar (evita re-trigger)
    if (draftAlreadyLoadedRef.current) return;
    
    console.log('📋 Cargando borrador guardado:', resumeDraft.draftId);
    console.log('📋 Datos del borrador:', {
      templateId: resumeDraft.templateId,
      headerKeys: Object.keys(resumeDraft.headerData || {}).length,
      bodyLength: (resumeDraft.bodyData || []).length,
      firmasKeys: Object.keys(resumeDraft.firmasData || {}).length,
      hasSnapshot: !!resumeDraft.templateSnapshot,
    });
    
    try {
      // Usar templateSnapshot si existe, o buscar la plantilla por ID
      let templateToUse = resumeDraft.templateSnapshot;
      
      if (!templateToUse) {
        console.log('📋 No hay snapshot, buscando plantilla por ID:', resumeDraft.templateId);
        templateToUse = templates.find(t => t.templateID === resumeDraft.templateId);
      }
      
      if (!templateToUse) {
        console.error('❌ No se encontró la plantilla del borrador. Templates disponibles:', templates.map(t => t.templateID));
        alert('La plantilla de este borrador ya no existe. El borrador no puede ser restaurado.');
        return;
      }
      
      console.log('📋 Plantilla encontrada:', templateToUse.nombre || templateToUse.templateID);
      
      // Asegurar que los campos parseados sean del tipo correcto
      const safeParse = (val, fallback) => {
        if (!val) return fallback;
        if (typeof val !== 'string') return val;
        try { return JSON.parse(val); } catch (e) {
          console.warn('⚠️ Error parseando campo de template:', e.message);
          return fallback;
        }
      };
      
      templateToUse = { ...templateToUse }; // clonar para no mutar original
      templateToUse.headerFields = safeParse(templateToUse.headerFields, []);
      templateToUse.bodyElements = safeParse(templateToUse.bodyElements, []);
      templateToUse.firmas = safeParse(templateToUse.firmas, []);

      // ── Parche de fórmulas para plantillas existentes en BD ──
      const formulaPatches = {
        "TARA CAJA": { type: "formula", formula: "[CARTÓN MASTER] + [BOLSAS MASTER] + [FUNDAS DEL VACÍO] + [GLASEO] + [PLÁSTICO] + [FOAM]" },
        "PESO BRUTO DE CAJAS / FUNDA (LBS)": { type: "formula", formula: "[PESO NETO CAJAS (LBS)] + [TARA CAJA]" },
      };
      (templateToUse.bodyElements || []).forEach(el => {
        if (el.type === 'table' && Array.isArray(el.columns)) {
          el.columns.forEach(col => {
            const patch = formulaPatches[col.label];
            if (patch && (!col.formula || col.formula === '')) {
              col.type = patch.type;
              col.formula = patch.formula;
            }
          });
        }
      });
      
      // Preparar datos del borrador
      const draftHeader = resumeDraft.headerData && typeof resumeDraft.headerData === 'object' && Object.keys(resumeDraft.headerData).length > 0
        ? resumeDraft.headerData : (() => {
          const h = {};
          (templateToUse.headerFields || []).forEach(f => { h[f.label] = f.defaultValue || ""; });
          return h;
        })();

      const draftBody = Array.isArray(resumeDraft.bodyData) && resumeDraft.bodyData.length > 0
        ? resumeDraft.bodyData
        : (templateToUse.bodyElements || []).map(element => {
          if (element.type === 'section') {
            const d = {};
            (element.fields || []).forEach(field => { 
              // ✅ Si el campo es una tabla, inicializarlo como array
              if (field.type === 'table') {
                const numRows = field.defaultRows || 1;
                const rows = Array.from({ length: numRows }, () => {
                  const row = {};
                  (field.columns || []).forEach(col => { row[col.label || col.header || col.name || col.id] = ""; });
                  return row;
                });
                d[field.label] = rows;
              } else {
                d[field.label] = "";
              }
            });
            return { id: element.id, type: 'section', data: d };
          }
          if (element.type === 'table') {
            const numRows = element.defaultRows || 3;
            const rows = Array.from({ length: numRows }, () => {
              const row = {};
              (element.columns || []).forEach(col => { row[col.label || col.header || col.name || col.id] = ""; });
              return row;
            });
            return { id: element.id, type: 'table', data: rows };
          }
          return null;
        }).filter(Boolean);

      const draftFirmas = resumeDraft.firmasData && typeof resumeDraft.firmasData === 'object' && Object.keys(resumeDraft.firmasData).length > 0
        ? resumeDraft.firmasData : (() => {
          const f = {};
          (templateToUse.firmas || []).forEach(firma => { f[firma.puesto] = { nombre: firma.nombreCompleto || "", fecha: "" }; });
          return f;
        })();

      // Guardar el ID del borrador para poder actualizarlo
      setCurrentDraftId(resumeDraft.draftId);
      setHasUnsavedChanges(true);
      
      // 🔧 FIX: Agregar el borrador como NUEVA PESTAÑA (sin borrar las existentes)
      const isManual = !templateToUse.usaApi;
      const newTab = {
        id: nextTabId,
        templateId: templateToUse.templateID,
        templateName: templateToUse.nombre || 'Borrador',
        template: templateToUse,
        headerData: draftHeader || {},
        bodyData: normalizeBodyDataKeys(draftBody || [], templateToUse),
        firmasData: draftFirmas || {},
        hasUnsavedChanges: true,
        lotesConfirmados: isManual ? true : (resumeDraft.lotesConfirmados || false),
        selectedLotes: isManual ? ['MANUAL'] : (resumeDraft.selectedLotes || []),
        draftId: resumeDraft.draftId
      };

      // 🔧 FIX DUPLICADOS: Si ya existe una pestaña con el mismo draftId, solo activarla
      // (ocurre cuando el usuario navega varias veces desde MyDrafts con el mismo borrador)
      setOpenTabs(prev => {
        const existingIdx = resumeDraft.draftId
          ? prev.findIndex(t => t.draftId === resumeDraft.draftId)
          : -1;
        if (existingIdx >= 0) {
          // Ya existe → solo activarla, no duplicar
          pendingDraftTabIndexRef.current = existingIdx;
          return prev;
        }
        pendingDraftTabIndexRef.current = prev.length; // índice que tendrá la nueva pestaña
        return [...prev, newTab];
      });
      // Activar la pestaña (existente o nueva) usando el índice capturado
      setActiveTabIndex(prev => pendingDraftTabIndexRef.current ?? prev);
      // Solo incrementar nextTabId si se agregó una pestaña nueva
      setNextTabId(prev => (pendingDraftTabIndexRef.current === (prev - 1) ? prev : prev + 1));
      
      // Sincronizar estados del formulario con el borrador
      setSelectedTemplate(templateToUse);
      setHeaderData(draftHeader || {});
      setBodyData(normalizeBodyDataKeys(draftBody || [], templateToUse));
      setFirmasData(draftFirmas || {});
      setLotesConfirmados(newTab.lotesConfirmados);
      setSelectedLotes(newTab.selectedLotes);
      
      // Cargar catálogos
      loadAllApiCatalogs().catch(err => console.error('Error cargando catálogos:', err));
      
      // Limpiar el state para que no se cargue de nuevo
      window.history.replaceState({}, document.title);
      
      draftAlreadyLoadedRef.current = true; // 🔧 Marcar como ya cargado
      console.log('✅ Borrador cargado exitosamente, DraftID:', resumeDraft.draftId);
    } catch (err) {
      console.error('❌ Error cargando borrador:', err);
      console.error('   Stack:', err.stack);
      alert('Error al cargar el borrador: ' + err.message + '\n\nRevisa la consola (F12) para más detalles.');
    }
  }, [resumeDraft, templates, id]);

  // 2. CARGAR FORMULARIO EXISTENTE (MODO EDICIÓN)
  useEffect(() => {
    if (!id) return; 

    const fetchExistingForm = async () => {
      setLoading(true);
      try {
        const response = await fetch(`${API_URL_FILLED_FORMS}/${id}/edit`);
        if (!response.ok) throw new Error("Error al cargar el formulario para editar");
        
        const data = await response.json();
        
        const templateRaw = data.template;
        const processedTemplate = {
            ...templateRaw,
            headerFields: typeof templateRaw.headerFields === 'string' ? JSON.parse(templateRaw.headerFields || '[]') : templateRaw.headerFields,
            bodyElements: typeof templateRaw.bodyElements === 'string' ? JSON.parse(templateRaw.bodyElements || '[]') : templateRaw.bodyElements,
            firmas: typeof templateRaw.firmas === 'string' ? JSON.parse(templateRaw.firmas || '[]') : templateRaw.firmas,
        };

        // ── Parche de fórmulas para plantillas existentes en BD ──
        const formulaPatchesEdit = {
          "TARA CAJA": { type: "formula", formula: "[CARTÓN MASTER] + [BOLSAS MASTER] + [FUNDAS DEL VACÍO] + [GLASEO] + [PLÁSTICO] + [FOAM]" },
          "PESO BRUTO DE CAJAS / FUNDA (LBS)": { type: "formula", formula: "[PESO NETO CAJAS (LBS)] + [TARA CAJA]" },
        };
        (processedTemplate.bodyElements || []).forEach(el => {
          if (el.type === 'table' && Array.isArray(el.columns)) {
            el.columns.forEach(col => {
              const patch = formulaPatchesEdit[col.label];
              if (patch && (!col.formula || col.formula === '')) {
                col.type = patch.type;
                col.formula = patch.formula;
              }
            });
          }
        });

        // 🔄 Para formularios seleccionados (ej. FOR-CC-41): completar los
        // desplegables con las opciones ACTUALES de la plantilla, porque el
        // snapshot histórico no incluye opciones agregadas después
        await mergeOpcionesActuales(processedTemplate);

        setSelectedTemplate(processedTemplate);
        setHeaderData(typeof data.headerData === 'string' ? JSON.parse(data.headerData) : data.headerData);
        
        // 🔧 NORMALIZAR bodyData: Corregir claves con sufijos incorrectos + migrar claves antiguas
        let parsedBodyData = typeof data.bodyData === 'string' ? JSON.parse(data.bodyData) : data.bodyData;
        parsedBodyData = normalizeBodyDataSuffixes(parsedBodyData);
        parsedBodyData = normalizeBodyDataKeys(parsedBodyData, processedTemplate); // 🔧 FIX ROLLO N°
        
        setBodyData(parsedBodyData);
        setFirmasData(typeof data.firmasData === 'string' ? JSON.parse(data.firmasData) : data.firmasData);
        
        // 🔧 FIX: En modo edición, siempre poner en modo manual para evitar que inputs se conviertan en selects
        setSelectedLotes(['MANUAL']);
        setLotesConfirmados(true);
        
        console.log('🔍 DEBUG COMPLETO:', {
          data: data,
          createdAt: data.createdAt,
          headerData: typeof data.headerData === 'string' ? JSON.parse(data.headerData) : data.headerData,
          fecha_en_header: (typeof data.headerData === 'string' ? JSON.parse(data.headerData) : data.headerData).fecha
        });
        
        setFormCreatedAt(data.createdAt); // ✅ NUEVO: Guardar fecha de creación
        
        console.log('📅 Formulario cargado - CreatedAt:', data.createdAt);
        console.log('📅 FormCreatedAt state después de setear:', formCreatedAt);
        
        // 🆕 Cargar catálogos de la API para modo edición
        await loadAllApiCatalogs();
        
        // 🆕 Recalcular totales después de cargar
        setTimeout(() => recalcularTodosLosTotales(), 100);        
      } catch (err) {
        setError(`Error cargando edición: ${err.message}`);
      } finally {
        setLoading(false);
      }
    };

    fetchExistingForm();
  }, [id]);

  // ═══════════════════════════════════════════════════════════════════════════
  // 🆕 FUNCIONES PARA MANEJAR MÚLTIPLES FORMULARIOS EN PESTAÑAS
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Crea una nueva pestaña con un formulario en blanco
   */
  const createNewTab = (template) => {
    console.log('➕ Creando nueva pestaña de formulario...');

    // ── Parche de fórmulas para plantillas existentes en BD ──
    const formulaPatchesNew = {
      "TARA CAJA": { type: "formula", formula: "[CARTÓN MASTER] + [BOLSAS MASTER] + [FUNDAS DEL VACÍO] + [GLASEO] + [PLÁSTICO] + [FOAM]" },
      "PESO BRUTO DE CAJAS / FUNDA (LBS)": { type: "formula", formula: "[PESO NETO CAJAS (LBS)] + [TARA CAJA]" },
    };
    (template.bodyElements || []).forEach(el => {
      if (el.type === 'table' && Array.isArray(el.columns)) {
        el.columns.forEach(col => {
          const patch = formulaPatchesNew[col.label];
          if (patch && (!col.formula || col.formula === '')) {
            col.type = patch.type;
            col.formula = patch.formula;
          }
        });
      }
    });
    
    const newTab = {
      id: nextTabId,
      templateId: template.templateID,
      templateName: template.nombre,
      template: template,
      headerData: {},
      bodyData: [],
      firmasData: {},
      hasUnsavedChanges: false,
      lotesConfirmados: !template.usaApi ? true : false, // Si no usa API, confirmar automáticamente
      selectedLotes: !template.usaApi ? ['MANUAL'] : [],  // Si no usa API, modo manual
      createdAt: new Date().toISOString()
    };
    
    // Inicializar header vacío (usando defaultValue si existe)
    (template.headerFields || []).forEach((field) => {
      if (field.type === 'lote_entrante') {
        // Para lote entrante en encabezado: inicializar como array de entradas
        const camposInit = {};
        (field.campos || [
          { key: 'lote', activo: true }, { key: 'proceso', activo: true },
          { key: 'clasificacion', activo: true }, { key: 'tipoProducto', activo: true }, { key: 'producto', activo: true }
        ]).filter(c => c.activo !== false).forEach(c => { camposInit[c.key] = ''; });
        newTab.headerData[field.label] = [camposInit];
      } else if (field.type === 'time' && /(inici|entrada)/i.test(field.label || '')) {
        // ⏱️ Hora Inicial: se captura sola al abrir el formulario (editable).
        // La Hora Final se captura al guardar (ver handleSave).
        const ahora = new Date();
        newTab.headerData[field.label] = field.defaultValue
          || `${String(ahora.getHours()).padStart(2, '0')}:${String(ahora.getMinutes()).padStart(2, '0')}`;
      } else {
        newTab.headerData[field.label] = field.defaultValue || "";
      }
    });
    
    // Inicializar body vacío
    const initialBodyData = (template.bodyElements || []).map(element => {
      if (element.type === 'section') {
        const sectionData = {};
        (element.fields || []).forEach(field => { sectionData[field.label] = ""; });
        return { id: element.id, type: 'section', data: sectionData };
      }
      if (element.type === 'observaciones') {
        return { id: element.id, type: 'observaciones', data: { texto: "" } };
      }
      if (element.type === 'nota_estatica') {
        return { id: element.id, type: 'nota_estatica', data: {} };
      }
      if (element.type === 'table') {
        // Construir mapa de claves deduplicadas (igual que _columnNameMap)
        const seenLabels = new Map();
        (element.columns || []).forEach((col, ci) => {
          const lbl = col.label || col.header || col.id || col.name || `col_${ci}`;
          if (!seenLabels.has(lbl)) seenLabels.set(lbl, []);
          seenLabels.get(lbl).push(ci);
        });
        const getColKey = (col, ci) => {
          const lbl = col.label || col.header || col.id || col.name || `col_${ci}`;
          return seenLabels.get(lbl).length > 1 ? `${lbl}_col${ci}` : lbl;
        };

        // Si tiene filas predefinidas, usarlas como base
        if (element.predefinedRows && element.predefinedRows.length > 0) {
          const initialRows = element.predefinedRows.map((pRow, pIdx) => {
            const newRow = {};
            (element.columns || []).forEach((col, ci) => {
              const plainKey = col.label || col.header || col.name || col.id;
              const colKey = getColKey(col, ci);
              // Usar valor predefinido si existe, sino vacío
              newRow[colKey] = pRow[plainKey] || pRow[colKey] || '';
            });
            newRow._predefinedIndex = pIdx;
            return newRow;
          });
          return { id: element.id, type: 'table', data: initialRows };
        }
        const numRows = element.defaultRows || 3;
        const initialRows = Array.from({ length: numRows }, () => {
          const newRow = {};
          (element.columns || []).forEach((col, ci) => { 
            newRow[getColKey(col, ci)] = ""; 
          });
          return newRow;
        });
        return { id: element.id, type: 'table', data: initialRows };
      }
      if (element.type === 'tinas') {
        const config = element.config || {};
        const allTinas = (config.groups || []).flatMap((g, gIdx) =>
          Array.from({ length: g.count }, (_, tIdx) => `g${gIdx}_t${tIdx}`)
        );
        const tinaData = {};
        allTinas.forEach(tinaKey => {
          tinaData[tinaKey] = {};
          for (let c = 0; c < (config.cycles || 3); c++) {
            tinaData[tinaKey][c] = {};
            (config.fields || []).forEach(f => {
              tinaData[tinaKey][c][f.label] = '';
            });
          }
        });
        return { id: element.id, type: 'tinas', data: tinaData };
      }
      if (element.type === 'lote_entrante') {
        const camposData = {};
        (element.campos || [
          { key: 'lote', activo: true }, { key: 'proceso', activo: true },
          { key: 'clasificacion', activo: true }, { key: 'tipoProducto', activo: true }, { key: 'producto', activo: true },
        ]).filter(c => c.activo !== false).forEach(campo => {
          camposData[campo.key] = '';
        });
        return { id: element.id, type: 'lote_entrante', data: [camposData] };
      }
      return null;
    }).filter(Boolean);
    newTab.bodyData = initialBodyData;
    
    // 🔒 AUTO-CARGAR NOMBRES DESDE LA PLANTILLA
    (template.firmas || []).forEach((firma) => {
      newTab.firmasData[firma.puesto] = { 
        nombre: firma.nombreCompleto || "", // ✅ Cargar nombre definido en plantilla
        fecha: "", 
        email: ""
      };
    });
    
    setOpenTabs(prev => [...prev, newTab]);
    setActiveTabIndex(openTabs.length); // Activar la nueva pestaña
    setNextTabId(prev => prev + 1);
    
    // 🔧 IMPORTANTE: Cargar los datos de la nueva pestaña en el formulario
    setSelectedTemplate(template);
    setHeaderData(newTab.headerData);
    setBodyData(newTab.bodyData);
    setFirmasData(newTab.firmasData);
    setHasUnsavedChanges(false);
    setLotesConfirmados(!template.usaApi); // Si no usa API, confirmar automáticamente
    setSelectedLotes(!template.usaApi ? ['MANUAL'] : []);
    // 🔧 FIX: Resetear draftId al crear pestaña nueva (no es un borrador)
    setCurrentDraftId(null);
    formularioGuardadoRef.current = null;
    console.log(`✅ Pestaña #${nextTabId} creada y activada: "${template.nombre}"`);
  };

  /**
   * Cambia a una pestaña específica
   */
  const switchToTab = (index) => {
    if (index === activeTabIndex) return;

    // 1. Guardar lo que tenemos en la pestaña ACTUAL antes de irnos
    // Usamos una variable temporal para tener el array actualizado inmediatamente
    const updatedTabs = openTabs.map((tab, i) => {
      if (i === activeTabIndex) {
        return {
          ...tab,
          headerData,
          bodyData,
          firmasData,
          hasUnsavedChanges,
          lotesConfirmados, // Guardamos el estado actual
          selectedLotes,    // Guardamos los lotes actuales
          apiDetailsData,   
          apiMovimientoData,
          draftId: currentDraftId // 🔧 FIX: Guardar draftId de esta pestaña
        };
      }
      return tab;
    });

    // Actualizamos el estado global de pestañas
    setOpenTabs(updatedTabs);

    // 2. Cambiar índice activo
    setActiveTabIndex(index);
    
    // 3. Cargar datos de la NUEVA pestaña (destino)
    const nextTab = updatedTabs[index]; // Leemos del array actualizado
    
    if (nextTab) {
      console.log(`🔄 Cambiando a pestaña: ${nextTab.templateName}`);
      
      setSelectedTemplate(nextTab.template);
      setHeaderData(nextTab.headerData || {});
      setBodyData(nextTab.bodyData || []);
      setFirmasData(nextTab.firmasData || {});
      setApiDetailsData(nextTab.apiDetailsData || []); 
      setApiMovimientoData(nextTab.apiMovimientoData || []); 
      setHasUnsavedChanges(nextTab.hasUnsavedChanges || false);
      // 🔧 FIX: Restaurar draftId de la pestaña destino
      setCurrentDraftId(nextTab.draftId || null);

      // --- CORRECCIÓN CRÍTICA AQUÍ ---
      const nextSelectedLotes = nextTab.selectedLotes || [];
      setSelectedLotes(nextSelectedLotes);

      // Lógica de recuperación robusta:
      // Si la propiedad guardada es true -> TRUE
      // O SI hay lotes seleccionados (o dice MANUAL) -> TRUE
      const shouldBeConfirmed = (nextTab.lotesConfirmados === true) || (nextSelectedLotes.length > 0);
      
      console.log(`   ✅ Estado recuperado: ${shouldBeConfirmed ? 'Confirmado' : 'Pendiente selección'}`);
      setLotesConfirmados(shouldBeConfirmed);
    }
  };
  /**
   * Guarda los datos del formulario actual en la pestaña activa
   */
  const saveCurrentTabData = () => {
    if (activeTabIndex < 0 || !openTabs[activeTabIndex]) return;
    
    setOpenTabs(prev => prev.map((tab, index) => {
      if (index === activeTabIndex) {
        return {
          ...tab,
          headerData: headerData,
          bodyData: bodyData,
          firmasData: firmasData,
          hasUnsavedChanges: hasUnsavedChanges
        };
      }
      return tab;
    }));
  };

  /**
   * Carga los datos de una pestaña en los estados del formulario
   */
  const loadTabData = (tab) => {
    console.log(`📥 Cargando datos de pestaña: "${tab.templateName || tab.template?.nombre}"`);
    
    setSelectedTemplate(tab.template);
    setHeaderData(tab.headerData || {});
    setBodyData(tab.bodyData || []);
    setFirmasData(tab.firmasData || {});
    setHasUnsavedChanges(tab.hasUnsavedChanges || false);
  };

  /**
   * Cierra una pestaña específica
   */
  const closeTab = (index) => {
    const tab = openTabs[index];
    
    // Confirmar si hay cambios sin guardar
    if (tab.hasUnsavedChanges) {
      if (!confirm(`¿Cerrar la pestaña "${tab.templateName}"?\n\n⚠️ Hay cambios sin guardar que se perderán.`)) {
        return;
      }
    }
    
    console.log(`❌ Cerrando pestaña: "${tab.templateName}"`);
    
    const newTabs = openTabs.filter((_, i) => i !== index);
    
    if (newTabs.length === 0) {
      // 🔧 FIX: Si era la última pestaña, volver al selector de plantilla
      setOpenTabs([]);
      setActiveTabIndex(0);
      setNextTabId(1);
      setSelectedTemplate(null);
      setSelectedLotes([]);
      setLotesConfirmados(false);
      setCurrentDraftId(null);
      formularioGuardadoRef.current = null;
    formularioGuardadoRef.current = null;
      localStorage.removeItem(TABS_PERSISTENCE_KEY);
      return;
    }
    
    setOpenTabs(newTabs);
    
    // Ajustar índice activo y cargar datos de la pestaña destino
    if (index === activeTabIndex) {
      // 🔧 FIX: Si se cierra la pestaña activa, cargar datos de la siguiente
      const nextIndex = Math.max(0, index - 1);
      setActiveTabIndex(nextIndex);
      const nextTab = newTabs[nextIndex];
      if (nextTab) {
        setSelectedTemplate(nextTab.template);
        setHeaderData(nextTab.headerData || {});
        setBodyData(nextTab.bodyData || []);
        setFirmasData(nextTab.firmasData || {});
        setLotesConfirmados(nextTab.lotesConfirmados || false);
        setSelectedLotes(nextTab.selectedLotes || []);
        setApiDetailsData(nextTab.apiDetailsData || []);
        setApiMovimientoData(nextTab.apiMovimientoData || []);
        setCurrentDraftId(nextTab.draftId || null);
      }
    } else if (index < activeTabIndex) {
      // Si se cierra una pestaña anterior, decrementar el índice activo
      setActiveTabIndex(prev => prev - 1);
    }
    
    // 🔧 FIX: Actualizar localStorage
    const newActiveIdx = index === activeTabIndex 
      ? Math.max(0, index - 1) 
      : (index < activeTabIndex ? activeTabIndex - 1 : activeTabIndex);
    localStorage.setItem(TABS_PERSISTENCE_KEY, JSON.stringify({
      tabs: newTabs,
      activeIdx: newActiveIdx,
      usuario: usuarioDeLaSesion(),
       nextId: nextTabId
    }));
  };

  /**
   * Guarda el formulario de la pestaña activa
   */
  const saveActiveTab = async () => {
    if (activeTabIndex < 0 || !openTabs[activeTabIndex]) {
      alert('❌ No hay pestaña activa para guardar');
      return;
    }
    
    const tab = openTabs[activeTabIndex];
    console.log(`💾 Guardando pestaña: "${tab.templateName}"`);
    
    // Aquí va la lógica de guardado (usar la función existente handleSaveForm)
    await handleSaveForm();
    
    // Marcar como guardado
    setOpenTabs(prev => prev.map((t, i) => 
      i === activeTabIndex ? { ...t, hasUnsavedChanges: false } : t
    ));
  };

  // --- LÓGICA DE FILTRADO DE PLANTILLAS (NUEVO) ---
  const uniqueProcesses = [...new Set(templates.map(t => t.proceso).filter(Boolean))];

  const templatesFiltradas = templates
    .filter(template => {
      const searchLower = searchTerm.toLowerCase();
      const matchesSearch =
          (template.nombre || "").toLowerCase().includes(searchLower) ||
          (template.codigo || "").toLowerCase().includes(searchLower);
      const matchesProcess = filterProcess === "" || template.proceso === filterProcess;
      
      // Ocultar permanentemente la plantilla de prueba for-cc-50
      const isNotHiddenTest = (template.codigo || "").toLowerCase() !== "for-cc-50";
      
      return matchesSearch && matchesProcess && isNotHiddenTest;
    });
  // Por número de formulario, igual que el resto de los filtros del sistema.
  const filteredTemplates = ordenarFormularios(templatesFiltradas);

  // --- SELECCIÓN DE PLANTILLA ---
  const handleTemplateSelect = (templateId) => {
    const template = templates.find((t) => t.templateID === templateId);
    if (!template) return;
    
    console.log('📋 Template seleccionado:', {
      id: template.templateID,
      nombre: template.nombre,
      bodyElements: template.bodyElements?.length,
      firstElement: template.bodyElements?.[0]?.type,
      columns: template.bodyElements?.[0]?.columns?.length
    });
    
    // 🔥 CARGAR CATÁLOGOS INDEPENDIENTES AL SELECCIONAR TEMPLATE
    console.log('🚀 Cargando catálogos de la API...');
    loadAllApiCatalogs().then(() => {
      console.log('✅ Catálogos cargados al abrir formulario');
    }).catch(err => {
      console.error('❌ Error cargando catálogos:', err);
    });
    
    // 🆕 SIEMPRE crear pestañas (nuevo sistema)
    // 🔧 FIX: Siempre permitir abrir el mismo template en múltiples pestañas
    // (necesario para máquinas que trabajan en paralelo)
    console.log('📋 Creando nueva pestaña...');
    createNewTab(template);
  };
  
  // 🔧 Función para migrar columnas duplicadas en datos existentes
  const migrateDuplicateColumns = (template) => {
    if (!template || !template.bodyElements) return;
    
    setBodyData(prevBodyData => {
      const newBodyData = [...prevBodyData];
      let hasChanges = false;
      
      template.bodyElements.forEach((element, elementIndex) => {
        if (element.type === 'table' && element.columns) {
          // Detectar columnas duplicadas
          const columnNames = element.columns.map((col, idx) => ({
            idx,
            name: col.label || col.header || col.name || col.id
          }));
          
          const nameCount = {};
          columnNames.forEach(({ name }) => {
            nameCount[name] = (nameCount[name] || 0) + 1;
          });
          
          // Encontrar duplicados y agregarles sufijo
          const columnsToAdd = [];
          let countByName = {};
          
          columnNames.forEach(({ idx, name }) => {
            if (nameCount[name] > 1) {
              if (!countByName[name]) countByName[name] = 0;
              countByName[name]++;
              
              if (countByName[name] > 1) {
                // Es un duplicado, necesita sufijo
                const uniqueName = `${name}_col${idx}`;
                columnsToAdd.push({ name, uniqueName });
              }
            }
          });
          
          // Agregar las claves faltantes a todas las filas
          if (columnsToAdd.length > 0 && newBodyData[elementIndex]?.data) {
            console.log(`🔄 Migrando ${columnsToAdd.length} columnas duplicadas en tabla ${elementIndex}`);
            
            newBodyData[elementIndex].data = newBodyData[elementIndex].data.map(row => {
              const newRow = { ...row };
              columnsToAdd.forEach(({ uniqueName }) => {
                if (newRow[uniqueName] === undefined) {
                  newRow[uniqueName] = "";
                  hasChanges = true;
                }
              });
              return newRow;
            });
          }
        }
      });
      
      return hasChanges ? newBodyData : prevBodyData;
    });
  };

  // --- API EXTERNA ---
  const ensureApiToken = async () => {
    if (apiToken) {
      console.log('✅ Token ya existe en memoria');
      return apiToken;
    }
    
    setIsApiLoading(true);
    console.log('🔐 Intentando autenticar con API externa...');
    console.log('   📡 Endpoint:', `${API_EXTERNAL_BASE_URL}/Auth/login`);
    
    try {
      const response = await fetch(`${API_EXTERNAL_BASE_URL}/Auth/login`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({ 
          username: "l-admin", 
          password: "Infor-Web001" 
        }),
      });
      
      console.log('📨 Respuesta del servidor:', response.status, response.statusText);
      
      if (!response.ok) {
        const errorText = await response.text();
        console.error('❌ Error de autenticación:', errorText);
        throw new Error(`Error ${response.status}: ${errorText || 'Credenciales inválidas'}`);
      }
      
      const data = await response.json();
      console.log('✅ Autenticación exitosa, token obtenido');
      
      if (!data.token) {
        console.error('❌ Respuesta sin token:', data);
        throw new Error('La respuesta de autenticación no contiene un token');
      }
      
      setApiToken(data.token);
      return data.token;
    } catch (err) {
      console.error('❌ Error completo de autenticación:', err);
      // NO mostrar error al usuario si solo está creando una pestaña
      // setError(`Error de API: ${err.message}`);
      return null;
    } finally {
      setIsApiLoading(false);
    }
  };

  // 🆕 FUNCIONES PARA CARGAR DATOS DE CATÁLOGOS DE LA API
  const loadApiCatalog = async (endpoint, catalogKey, displayName) => {
    try {
      console.log(`📡 Intentando cargar ${displayName} desde /${endpoint}...`);
      
      // 🔥 INTENTO 1: Sin token (la mayoría de catálogos no lo necesitan según OpenAPI)
      const url = `${API_EXTERNAL_BASE_URL}/${endpoint}`;
      console.log(`   🌐 URL completa: ${url}`);
      
      let response = await fetch(url, {
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        }
      });
      
      // 🔥 INTENTO 2: Si falla (401), intentar con token
      if (response.status === 401) {
        console.log(`   🔐 ${displayName} requiere autenticación, obteniendo token...`);
        const token = await ensureApiToken();
        
        if (!token) {
          console.warn(`⚠️ No se pudo obtener token para ${displayName}, se omitirá`);
          return [];
        }
        
        console.log(`   🔄 Reintentando ${displayName} con token...`);
        response = await fetch(url, {
          headers: { 
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/json',
            'Content-Type': 'application/json'
          }
        });
      }
      
      console.log(`   📨 Respuesta: ${response.status} ${response.statusText}`);
      
      if (!response.ok) {
        const errorText = await response.text();
        console.error(`❌ Error HTTP ${response.status} para ${displayName}:`, errorText);
        throw new Error(`Error ${response.status}: ${errorText}`);
      }
      
      const data = await response.json();
      
      console.log(`✅ ${data.length} ${displayName} cargados`);
      
      // 🐛 DEBUG: Ver estructura del primer item
      if (data.length > 0) {
        console.log(`   📋 Campos disponibles en ${displayName}:`, Object.keys(data[0]));
        console.log(`   🔍 Primer ${displayName}:`, data[0]);
      }
      
      setApiCatalogData(prev => ({ ...prev, [catalogKey]: data }));
      return data;
    } catch (err) {
      console.error(`❌ Error cargando ${displayName}:`, err);
      // NO mostrar error al usuario, solo log en consola
      return [];
    }
  };

  // Carga las especies desde el endpoint unificado ProductosUnion
  const loadEspeciesUnion = async () => {
    // Usa loadApiCatalog que ya maneja autenticación automáticamente (401 → token → reintento)
    const list = await loadApiCatalog('ProductosUnion/Especies', 'especiesUnion', 'Especies Union');
    if (list && list.length > 0) {
      setEspeciesUnionData(list);
      console.log(`✅ ${list.length} especies unificadas cargadas`);
    }
  };

  const loadAllApiCatalogs = async () => {
    console.log('🔄 Cargando catálogos de la API externa...');
    
    // Cargar catálogos maestros
    await Promise.all([
      loadApiCatalog('Balanzas', 'balanzas', 'Balanzas'),
      loadApiCatalog('Choferes', 'choferes', 'Choferes'),
      loadApiCatalog('Especies', 'especies', 'Especies'),
      loadApiCatalog('Pesqueros', 'pesqueros', 'Pesqueros'),
      loadApiCatalog('Productos', 'productos', 'Productos'),
      loadApiCatalog('Insumos', 'insumos', 'Insumos'),
      loadApiCatalog('Proveedores', 'proveedores', 'Proveedores'),
      loadApiCatalog('Configuraciones', 'configuraciones', 'Configuraciones'),
      loadEspeciesUnion(),
    ]);
    
    // Cargar configuraciones FRIGO (filtradas)
    try {
      console.log('📡 Cargando configuraciones FRIGO...');
      // 🔥 Intentar sin token primero
      let response = await fetch(`${API_EXTERNAL_BASE_URL}/Configuraciones`);
      
      // Si requiere auth, obtener token
      if (response.status === 401) {
        const token = await ensureApiToken();
        if (token) {
          response = await fetch(`${API_EXTERNAL_BASE_URL}/Configuraciones`, {
            headers: { 'Authorization': `Bearer ${token}` }
          });
        }
      }
      
      if (response.ok) {
        const allConfigs = await response.json();
        const frigoConfigs = allConfigs.filter(c => 
          c.descripcion?.toUpperCase().includes('FRIGO') || 
          c.clave?.toUpperCase().includes('FRIGO')
        );
        console.log(`✅ ${frigoConfigs.length} Configuraciones FRIGO cargadas`);
        setApiCatalogData(prev => ({ ...prev, configuracionesFrigo: frigoConfigs }));
      }
    } catch (err) {
      console.error('❌ Error cargando configuraciones FRIGO:', err);
    }
    
    // 🆕 Cargar catálogos de calidad sensorial desde endpoints reales
    console.log('📡 Cargando catálogos de calidad sensorial desde API...');
    await Promise.all([
      loadApiCatalog('Catalogos/Piel', 'piel', 'Piel'),
      loadApiCatalog('Catalogos/Dureza', 'dureza', 'Dureza'),
      loadApiCatalog('Catalogos/CavidadVentral', 'cavidadVentral', 'Cavidad Ventral'),
      loadApiCatalog('Catalogos/Olor', 'olor', 'Olor'),
      loadApiCatalog('Catalogos/SaborCarne', 'saborCarne', 'Sabor Carne'),
      loadApiCatalog('Catalogos/OjosClaridad', 'ojosClaridad', 'Ojos Claridad'),
      loadApiCatalog('Catalogos/OjosForma', 'ojosForma', 'Ojos Forma'),
      loadApiCatalog('Catalogos/BranquiasColor', 'branquiasColor', 'Branquias Color'),
      loadApiCatalog('Catalogos/BranquiasOlor', 'branquiasOlor', 'Branquias Olor')
    ]);
    
    console.log('✅ Catálogos cargados completamente');
    
    // � Forzar actualización para que los selectores se re-rendericen con los nuevos datos
    setForceRenderKey(prev => prev + 1);
  };

  const handleSearchMovements = async () => {
    const token = await ensureApiToken();
    if (!token) return;
    setIsApiLoading(true);
    setError(null);
    try {
      const response = await fetch(`${API_EXTERNAL_BASE_URL}/Movimientos/MovimientoPorFecha?fecha=${searchDate}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!response.ok) throw new Error("No se pudieron cargar los movimientos.");
      const data = await response.json();
      setMovements(data);
    } catch (err) {
      setError(`Error de API: ${err.message}`);
    } finally {
      setIsApiLoading(false);
    }
  };

  const handleSelectMovement = async (movementId) => {
    // Si es MANUAL, simplemente marcar como seleccionado sin cargar datos de API
    if (movementId === 'MANUAL') {
      setSelectedMovementId('MANUAL');
      setApiDetailsData([]);
      setApiMovimientoData([]); // 🔥 Limpiar también las cabeceras
      return;
    }

    setIsApiLoading(true);
    setError(null);
    try {
      const [headerRes, detailsRes] = await Promise.all([
        fetch(`${API_EXTERNAL_BASE_URL}/Movimientos/MovimientoPorId/${movementId}`, { headers: { 'Authorization': `Bearer ${apiToken}` }}),
        fetch(`${API_EXTERNAL_BASE_URL}/Movimientos/MovimientoDetallesPorId/${movementId}`, { headers: { 'Authorization': `Bearer ${apiToken}` }})
      ]);

      if (!headerRes.ok || !detailsRes.ok) throw new Error("No se pudieron cargar los detalles.");
      
      const headerJson = await headerRes.json();
      const detailsJson = await detailsRes.json();
      
      // � DEBUG: Mostrar qué datos trae la API
      console.log('📦 DATOS DE CABECERA:', headerJson);
      console.log('📋 CAMPOS DISPONIBLES EN CABECERA:', Object.keys(headerJson));
      console.log('📦 DATOS DE DETALLES:', detailsJson);
      if (detailsJson.length > 0) {
        console.log('📋 CAMPOS DISPONIBLES EN DETALLES:', Object.keys(detailsJson[0]));
      }
      
      // �🔥 FIX: Guardar AMBOS - cabeceras y detalles
      setApiMovimientoData([headerJson]); // Array con 1 elemento (la cabecera del movimiento)
      setApiDetailsData(detailsJson);
      
      const newHeaderData = { ...headerData };
      
      selectedTemplate.headerFields.forEach(field => {
        if (field.apiMap && headerJson.hasOwnProperty(field.apiMap)) {
            newHeaderData[field.label] = headerJson[field.apiMap];
        }
      });
      
      setHeaderData(newHeaderData);
      setSelectedMovementId(movementId);
      setHasUnsavedChanges(true);

    } catch (err) {
      setError(`Error de API: ${err.message}`);
    } finally {
      setIsApiLoading(false);
    }
  };

  // ==========================================
  // 🆕 FUNCIONES PARA CARGAR DATOS DE FORMULARIOS GUARDADOS
  // ==========================================

  /**
   * Cargar formularios guardados filtrados por templateId
   * @param {number} sourceTemplateId - ID del template de origen (ej: 36 para "15 Tinas")
   */
  const loadSourceFormsFromTemplate = async (sourceTemplateId) => {
    setIsLoadingSourceForms(true);
    try {
      console.log(`📋 Cargando FORMULARIOS LLENOS Y GUARDADOS del template ${sourceTemplateId}...`);
      console.log(`   📡 Endpoint: ${API_URL_FILLED_FORMS}`);
      
      // Cargar TODOS los formularios LLENOS guardados (FilledForms, NO Templates)
      const response = await fetch(API_URL_FILLED_FORMS);
      if (!response.ok) throw new Error('Error al cargar formularios llenos');
      
      let allForms = await response.json();
      
      // 🔧 VALIDACIÓN: Verificar que allForms sea un array
      console.log('   🔍 Tipo de dato recibido:', typeof allForms);
      console.log('   🔍 Es array:', Array.isArray(allForms));
      console.log('   🔍 Datos completos:', allForms);
      
      // Si allForms es un objeto con una propiedad que contiene el array
      if (!Array.isArray(allForms)) {
        console.warn('⚠️ allForms NO es un array. Tipo:', typeof allForms);
        
        // Intentar extraer el array si está dentro de una propiedad
        if (allForms && typeof allForms === 'object') {
          // Buscar la propiedad que contiene el array
          const possibleArrayKeys = ['data', 'forms', 'items', 'results', 'value', '$values'];
          let foundArray = null;
          
          for (const key of possibleArrayKeys) {
            if (Array.isArray(allForms[key])) {
              console.log(`   ✅ Array encontrado en propiedad: "${key}"`);
              foundArray = allForms[key];
              break;
            }
          }
          
          if (foundArray) {
            allForms = foundArray;
          } else {
            // Si no encontramos array en propiedades conocidas, mostrar estructura
            console.error('❌ No se encontró array en propiedades conocidas');
            console.error('   Estructura del objeto:', Object.keys(allForms));
            throw new Error('La respuesta del servidor no contiene un array de formularios');
          }
        } else {
          throw new Error('La respuesta del servidor no es válida');
        }
      }
      
      console.log(`   📦 Total de formularios llenos en BD: ${allForms.length}`);
      
      // 🔍 DEBUG: Mostrar estructura del primer formulario para identificar nombre de templateId
      if (allForms.length > 0) {
        console.log('   🔍 Estructura del primer formulario:');
        console.log('      Propiedades:', Object.keys(allForms[0]));
        console.log('      templateId:', allForms[0].templateId);
        console.log('      templateID:', allForms[0].templateID);
        console.log('      TemplateId:', allForms[0].TemplateId);
        console.log('      TemplateID:', allForms[0].TemplateID);
      }
      
      // Filtrar formularios LLENOS por templateId (probar con diferentes nombres)
      const filteredForms = allForms.filter(form => {
        const templateId = form.templateId || form.templateID || form.TemplateId || form.TemplateID;
        return templateId === sourceTemplateId;
      });
      
      console.log(`✅ ${filteredForms.length} FORMULARIOS LLENOS encontrados para template ${sourceTemplateId}`);
      if (filteredForms.length > 0) {
        console.log('   📋 Primeros 3 formularios:');
        filteredForms.slice(0, 3).forEach(form => {
          const formId = form.formID || form.FormID || form.id || form.ID;
          const createdAt = form.createdAt || form.CreatedAt || form.created_at;
          
          console.log(`      - FormID ${formId}: ${new Date(createdAt).toLocaleString('es-EC')}`);
          console.log(`        Header:`, form.headerData || form.HeaderData);
          console.log(`        Filas en tabla: ${(form.bodyData || form.BodyData)?.[0]?.data?.length || 0}`);
        });
      }
      
      // Ordenar por fecha de creación (más recientes primero)
      const sortedForms = filteredForms.sort((a, b) => 
        new Date(b.createdAt) - new Date(a.createdAt)
      );
      
      setAvailableSourceForms(sortedForms);
      
      return sortedForms;
    } catch (err) {
      console.error('❌ Error cargando formularios origen:', err);
      setError(`Error al cargar formularios: ${err.message}`);
      return [];
    } finally {
      setIsLoadingSourceForms(false);
    }
  };

  /**
   * Cargar datos de un formulario específico seleccionado
   * @param {number} formId - ID del formulario a cargar
   */
  const loadDataFromSourceForm = async (formId) => {
    try {
      console.log(`📥 Cargando datos del FORMULARIO LLENO ${formId}...`);
      console.log(`   📡 Endpoint: ${API_URL_FILLED_FORMS}/${formId}`);
      
      const response = await fetch(`${API_URL_FILLED_FORMS}/${formId}`);
      if (!response.ok) throw new Error('Error al cargar datos del formulario lleno');
      
      const formData = await response.json();
      
      console.log('✅ Datos del FORMULARIO LLENO cargados exitosamente:');
      console.log('   📋 FormID:', formData.formID);
      console.log('   📅 Fecha:', new Date(formData.createdAt).toLocaleString('es-EC'));
      console.log('   📝 Header Data:', formData.headerData);
      console.log('   📊 Body Data (tablas):', formData.bodyData);
      console.log('   🔢 Total de filas en tabla 0:', formData.bodyData?.[0]?.data?.length || 0);
      
      return formData;
    } catch (err) {
      console.error('❌ Error cargando datos del formulario:', err);
      setError(`Error: ${err.message}`);
      return null;
    }
  };

  /**
   * 🆕 Crear mapeo automático inteligente comparando nombres de columnas
   * Mapea automáticamente campos con nombres iguales (ignorando sufijos _T1, _T2, etc.)
   */
  const createAutoMapping = (sourceFormData) => {
    console.log('🤖 Creando mapeo automático inteligente...');
    
    const autoMapping = {
      headerMapping: {},
      bodyMapping: []
    };

    // 1. Auto-mapear Header (campos con mismo nombre)
    if (sourceFormData.headerData || sourceFormData.HeaderData) {
      const sourceHeader = sourceFormData.headerData || sourceFormData.HeaderData;
      Object.keys(sourceHeader).forEach(sourceField => {
        // Si el campo existe en headerData actual, mapearlo
        if (headerData && headerData.hasOwnProperty(sourceField)) {
          autoMapping.headerMapping[sourceField] = sourceField;
          console.log(`   📝 Header auto-mapeado: ${sourceField}`);
        }
      });
    }

    // 2. Auto-mapear Body (columnas de tabla por nombre base)
    const sourceBody = sourceFormData.bodyData || sourceFormData.BodyData;
    if (sourceBody && sourceBody[0]?.data?.[0]) {
      const sourceFirstRow = sourceBody[0].data[0];
      const sourceColumns = Object.keys(sourceFirstRow).filter(k => k !== 'id' && k !== 'ID');
      
      console.log('   📊 Columnas origen detectadas:', sourceColumns);
      
      // Extraer nombres base (sin sufijo _T1, _T2, etc.)
      const sourceBaseNames = new Set();
      sourceColumns.forEach(col => {
        const baseName = col.replace(/_T\d+$/, ''); // Quitar sufijo
        sourceBaseNames.add(baseName);
      });
      
      console.log('   🎯 Nombres base origen:', Array.from(sourceBaseNames));
      
      // Obtener columnas del template actual
      const targetColumns = new Set();
      if (selectedTemplate?.bodyElements?.[0]) {
        const tableElement = selectedTemplate.bodyElements[0];
        if (tableElement.rows?.[0]) {
          tableElement.rows[0].forEach(cell => {
            if (cell.cellName) {
              const baseName = cell.cellName.replace(/_T\d+$/, '');
              targetColumns.add(baseName);
            }
          });
        }
      }
      
      console.log('   🎯 Nombres base destino:', Array.from(targetColumns));
      
      // Crear mapeo solo para columnas que existen en ambos
      const fieldMapping = {};
      sourceColumns.forEach(sourceCol => {
        const sourceBase = sourceCol.replace(/_T\d+$/, '');
        if (targetColumns.has(sourceBase)) {
          // Mapear al nombre base (sin sufijo)
          fieldMapping[sourceCol] = sourceBase;
          console.log(`   ✅ Columna auto-mapeada: ${sourceCol} → ${sourceBase}`);
        }
      });
      
      if (Object.keys(fieldMapping).length > 0) {
        autoMapping.bodyMapping.push({
          sourceTableIndex: 0,
          targetTableIndex: 0,
          copyAllRows: true,
          fieldMapping: fieldMapping
        });
        console.log(`   📦 Total campos mapeados: ${Object.keys(fieldMapping).length}`);
      }
    }

    console.log('✅ Mapeo automático creado:', autoMapping);
    return autoMapping;
  };

  /**
   * Mapear y transferir datos de un formulario origen al formulario actual
   * @param {object} sourceFormData - Datos del formulario origen
   * @param {object} mappingConfig - Configuración de mapeo de campos
   */
  const mapAndTransferFormData = (sourceFormData, mappingConfig) => {
    try {
      console.log('═══════════════════════════════════════════════════');
      console.log('🔄 INICIANDO TRANSFERENCIA DE DATOS DESDE FORMULARIO LLENO');
      console.log('═══════════════════════════════════════════════════');
      console.log('📥 Formulario origen (lleno):');
      console.log('   - FormID:', sourceFormData.formID);
      console.log('   - TemplateID:', sourceFormData.templateId);
      console.log('   - Fecha guardado:', new Date(sourceFormData.createdAt).toLocaleString('es-EC'));
      console.log('   - Header Data:', sourceFormData.headerData);
      console.log('   - Total de filas:', sourceFormData.bodyData?.[0]?.data?.length || 0);
      console.log('');
      console.log('⚙️ Configuración de mapeo:', mappingConfig);
      console.log('');
      
      const newHeaderData = { ...headerData };
      const newBodyData = [...bodyData];
      
      // === MAPEO DE HEADER ===
      console.log('📝 === MAPEANDO CAMPOS DE HEADER ===');
      if (mappingConfig.headerMapping && sourceFormData.headerData) {
        Object.entries(mappingConfig.headerMapping).forEach(([targetField, sourceField]) => {
          if (sourceFormData.headerData[sourceField]) {
            newHeaderData[targetField] = sourceFormData.headerData[sourceField];
            console.log(`   ✅ ${sourceField} → ${targetField} = "${sourceFormData.headerData[sourceField]}"`);
          } else {
            console.log(`   ⚠️ Campo origen "${sourceField}" no encontrado en headerData`);
          }
        });
      } else {
        console.log('   ℹ️ No hay mapeo de header configurado');
      }
      console.log('');
      
      // === MAPEO DE BODY (TABLAS) ===
      console.log('📊 === MAPEANDO DATOS DE TABLAS (BODY) ===');
      if (mappingConfig.bodyMapping && sourceFormData.bodyData) {
        mappingConfig.bodyMapping.forEach((tableMap, index) => {
          console.log(`\n🗂️ Mapeo de tabla ${index + 1}:`);
          console.log(`   Tabla origen índice: ${tableMap.sourceTableIndex}`);
          console.log(`   Tabla destino índice: ${tableMap.targetTableIndex}`);
          
          const sourceTable = sourceFormData.bodyData[tableMap.sourceTableIndex];
          const targetTableIndex = tableMap.targetTableIndex;
          
          if (sourceTable && sourceTable.data && newBodyData[targetTableIndex]) {
            // Mapeo de filas completas
            if (tableMap.copyAllRows) {
              console.log(`   📋 Modo: COPIAR TODAS LAS FILAS (${sourceTable.data.length} filas)`);
              console.log(`   📦 Datos de la primera fila origen:`, sourceTable.data[0]);
              
              // Si hay fieldMapping, usar mapeo con sufijos
              if (tableMap.fieldMapping) {
                console.log(`   🎯 Usando mapeo de campos con sufijos automáticos`);
                
                newBodyData[targetTableIndex].data = sourceTable.data.map((sourceRow, rowIndex) => {
                  const newRow = {};
                  const rowSuffix = `_T${rowIndex + 1}`; // _T1, _T2, _T3, etc.
                  
                  // Mapear cada campo según fieldMapping
                  Object.entries(tableMap.fieldMapping).forEach(([sourceFieldWithSuffix, targetFieldBase]) => {
                    if (sourceRow[sourceFieldWithSuffix] !== undefined) {
                      // Agregar sufijo al campo destino
                      const targetFieldWithSuffix = targetFieldBase + rowSuffix;
                      newRow[targetFieldWithSuffix] = sourceRow[sourceFieldWithSuffix];
                      
                      if (rowIndex === 0) {
                        console.log(`      ✅ ${sourceFieldWithSuffix} → ${targetFieldWithSuffix} = "${sourceRow[sourceFieldWithSuffix]}"`);
                      }
                    }
                  });
                  
                  if (rowIndex === 0) {
                    console.log(`   📝 Fila 1 mapeada con ${Object.keys(newRow).length} campos:`, Object.keys(newRow).join(', '));
                  }
                  
                  return newRow;
                });
                
                console.log(`   ✅ Total de filas mapeadas: ${newBodyData[targetTableIndex].data.length}`);
              } else {
                // Sin fieldMapping, copiar todo tal cual
                newBodyData[targetTableIndex].data = sourceTable.data.map((row, idx) => {
                  const copiedRow = { ...row };
                  if (idx === 0) {
                    console.log(`   ✅ Fila 1 copiada con ${Object.keys(copiedRow).length} campos:`, Object.keys(copiedRow).join(', '));
                  }
                  return copiedRow;
                });
                console.log(`   ✅ Total de filas copiadas: ${sourceTable.data.length}`);
              }
            } 
            // Mapeo de campos específicos
            else if (tableMap.fieldMapping) {
              console.log(`   🎯 Modo: MAPEO SELECTIVO DE CAMPOS`);
              sourceTable.data.forEach((sourceRow, rowIndex) => {
                if (!newBodyData[targetTableIndex].data[rowIndex]) {
                  newBodyData[targetTableIndex].data[rowIndex] = {};
                }
                
                Object.entries(tableMap.fieldMapping).forEach(([targetField, sourceField]) => {
                  if (sourceRow[sourceField] !== undefined) {
                    newBodyData[targetTableIndex].data[rowIndex][targetField] = sourceRow[sourceField];
                    if (rowIndex === 0) {
                      console.log(`      ✅ ${sourceField} → ${targetField} = "${sourceRow[sourceField]}"`);
                    }
                  }
                });
              });
              console.log(`   ✅ ${sourceTable.data.length} filas mapeadas selectivamente`);
            }
          } else {
            console.log(`   ⚠️ No se pudo mapear: tabla origen o destino no válida`);
          }
        });
      } else {
        console.log('   ℹ️ No hay mapeo de body configurado');
      }
      console.log('');
      
      // Actualizar estados
      setHeaderData(newHeaderData);
      setBodyData(newBodyData);
      setHasUnsavedChanges(true);
      
      console.log('═══════════════════════════════════════════════════');
      console.log('✅ TRANSFERENCIA DE DATOS COMPLETADA EXITOSAMENTE');
      console.log('═══════════════════════════════════════════════════');
      console.log('📊 Resumen:');
      console.log('   - Campos de header actualizados:', Object.keys(newHeaderData).length);
      console.log('   - Filas en tabla destino:', newBodyData[0]?.data?.length || 0);
      console.log('   - Estado: Listo para guardar');
      console.log('═══════════════════════════════════════════════════');
      
      alert(`✅ Datos cargados exitosamente desde el formulario lleno!\n\n📋 FormID origen: ${sourceFormData.formID}\n📊 ${newBodyData[0]?.data?.length || 0} filas copiadas\n💾 Recuerda guardar el formulario`);
      
    } catch (err) {
      console.error('❌ Error en transferencia de datos:', err);
      alert(`❌ Error al transferir datos: ${err.message}`);
    }
  };

  // 🆕 NUEVO: Extraer campos disponibles de un formulario para mapeo personalizado
  const extractAvailableFields = (formData, currentHeaderData, currentBodyData) => {
    console.log('🔍 Extrayendo campos disponibles para mapeo personalizado...');
    
    const fields = {
      header: [],
      body: []
    };

    // 1. Extraer campos del header del formulario origen
    if (formData.headerData || formData.HeaderData) {
      const sourceHeader = formData.headerData || formData.HeaderData;
      fields.header = Object.keys(sourceHeader).filter(key => key !== 'id' && key !== 'ID');
      console.log('   📝 Campos de Header origen:', fields.header);
    }

    // 2. Extraer campos del body (primera fila de la tabla)
    const sourceBody = formData.bodyData || formData.BodyData;
    if (sourceBody && sourceBody[0]?.data?.[0]) {
      const firstRow = sourceBody[0].data[0];
      fields.body = Object.keys(firstRow).filter(key => 
        key !== 'id' && key !== 'ID' && !key.includes('$')
      );
      console.log('   📊 Campos de Body origen:', fields.body);
    }

    // 3. Extraer campos disponibles en el formulario destino actual
    const targetFields = {
      header: currentHeaderData ? Object.keys(currentHeaderData).filter(key => key !== 'id' && key !== 'ID') : [],
      body: []
    };

    // Extraer nombres base de columnas del template actual (sin sufijos)
    if (selectedTemplate?.bodyElements?.[0]) {
      const tableElement = selectedTemplate.bodyElements[0];
      if (tableElement.rows?.[0]) {
        const uniqueColumns = new Set();
        tableElement.rows[0].forEach(cell => {
          if (cell.cellName) {
            // Extraer nombre base (sin sufijo _T1, _T2, etc)
            const baseName = cell.cellName.replace(/_T\d+$/, '');
            uniqueColumns.add(baseName);
          }
        });
        targetFields.body = Array.from(uniqueColumns).filter(name => 
          !name.includes('TOTAL') && name !== 'id' && name !== 'ID'
        );
      }
    }

    console.log('   🎯 Campos de Header destino:', targetFields.header);
    console.log('   🎯 Campos de Body destino:', targetFields.body);

    return { source: fields, target: targetFields };
  };

  // 🆕 NUEVO: Iniciar mapeo personalizado de campos
  const startCustomFieldMapping = async (sourceForm) => {
    console.log('🎨 Iniciando mapeo personalizado de campos...');
    
    try {
      // Cargar datos completos del formulario origen
      const formId = sourceForm.formID || sourceForm.FormID || sourceForm.id || sourceForm.ID;
      const fullFormData = await loadDataFromSourceForm(formId);
      
      if (!fullFormData) {
        alert('❌ No se pudo cargar el formulario origen');
        return;
      }

      // Extraer campos disponibles
      const { source, target } = extractAvailableFields(fullFormData, headerData, bodyData);
      
      setSourceFields(source);
      setTargetFields(target);
      
      // Crear mapeo automático inicial (campos con mismo nombre)
      const autoHeaderMapping = {};
      const autoBodyMapping = {};
      
      source.header.forEach(field => {
        if (target.header.includes(field)) {
          autoHeaderMapping[field] = field;
        }
      });
      
      source.body.forEach(field => {
        if (target.body.includes(field)) {
          autoBodyMapping[field] = field;
        }
      });
      
      setFieldMapping({
        header: autoHeaderMapping,
        body: autoBodyMapping
      });
      
      // Marcar campos auto-mapeados como seleccionados
      setSelectedHeaderFields(Object.keys(autoHeaderMapping));
      setSelectedBodyFields(Object.keys(autoBodyMapping));
      
      console.log('✅ Mapeo inicial creado:', { autoHeaderMapping, autoBodyMapping });
      
      // Mostrar modal de mapeo
      setShowFieldMapper(true);
      
    } catch (err) {
      console.error('❌ Error al iniciar mapeo personalizado:', err);
      alert(`❌ Error: ${err.message}`);
    }
  };

  // 🆕 NUEVO: Aplicar mapeo personalizado y transferir solo campos seleccionados
  const applyCustomFieldMapping = async () => {
    console.log('🚀 Aplicando mapeo personalizado de campos...');
    console.log('   📝 Header mapping:', fieldMapping.header);
    console.log('   📊 Body mapping:', fieldMapping.body);
    
    try {
      const formId = selectedSourceForm.formID || selectedSourceForm.FormID || selectedSourceForm.id || selectedSourceForm.ID;
      const fullFormData = await loadDataFromSourceForm(formId);
      
      if (!fullFormData) {
        alert('❌ No se pudo cargar el formulario origen');
        return;
      }

      // Crear configuración de mapeo basada en la selección del usuario
      const mappingConfig = {
        headerMapping: fieldMapping.header,
        bodyMapping: [{
          sourceTableIndex: 0,
          targetTableIndex: 0,
          copyAllRows: true,
          fieldMapping: fieldMapping.body
        }]
      };

      console.log('📋 Configuración de mapeo personalizado:', mappingConfig);

      // Aplicar la transferencia con mapeo personalizado
      await mapAndTransferFormData(fullFormData, mappingConfig);
      
      // Cerrar modal
      setShowFieldMapper(false);
      
    } catch (err) {
      console.error('❌ Error al aplicar mapeo personalizado:', err);
      alert(`❌ Error: ${err.message}`);
    }
  };

  // 🆕 NUEVO: Abrir selector interactivo de datos
  /**
   * Abre un modal que muestra todos los datos de un formulario guardado
   * El usuario puede hacer clic en cualquier celda para copiar ese valor
   * @param {Function} callback - Función que recibe el valor seleccionado
   * @param {string} fieldLabel - Etiqueta del campo actual (para mostrar en el modal)
   */
  const openDataPicker = async (callback, fieldLabel = 'Campo actual') => {
    console.log('🎯 Abriendo selector interactivo de datos...');
    console.log('   📝 Campo destino:', fieldLabel);
    
    try {
      // Cargar lista de formularios disponibles si no está cargada
      if (availableSourceForms.length === 0) {
        console.log('📦 Cargando lista de formularios guardados...');
        // Usar el template actual como filtro
        if (selectedTemplate?.templateID) {
          await loadSourceFormsFromTemplate(selectedTemplate.templateID);
        }
      }
      
      setCurrentFieldForPicker({ label: fieldLabel, callback: callback });
      setShowDataPicker(true);
      
    } catch (err) {
      console.error('❌ Error al abrir selector de datos:', err);
      alert(`❌ Error: ${err.message}`);
    }
  };

  // 🆕 NUEVO: Cargar formulario en el selector de datos
  const loadFormDataInPicker = async (formId) => {
    console.log('📖 Cargando datos del formulario en selector...');
    
    try {
      const fullFormData = await loadDataFromSourceForm(formId);
      if (fullFormData) {
        setDataPickerForm(fullFormData);
        console.log('✅ Formulario cargado en selector:', fullFormData);
      }
    } catch (err) {
      console.error('❌ Error cargando formulario en selector:', err);
      alert(`❌ Error: ${err.message}`);
    }
  };

  // 🆕 NUEVO: Copiar valor seleccionado al campo actual
  const copyValueFromPicker = (value) => {
    console.log('📋 Copiando valor:', value);
    
    if (currentFieldForPicker && currentFieldForPicker.callback) {
      currentFieldForPicker.callback(value);
      console.log(`✅ Valor "${value}" copiado a ${currentFieldForPicker.label}`);
      
      // Cerrar modal
      setShowDataPicker(false);
      setDataPickerForm(null);
      
      // Mensaje de confirmación
      alert(`✅ Valor copiado: "${value}"\n📝 Al campo: ${currentFieldForPicker.label}`);
    }
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // 🚀 FUNCIONES DE IMPORTACIÓN AUTOMÁTICA DE COLUMNAS
  // Permite copiar toda una columna de un formulario lleno a la columna actual
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Abre el modal de importación de columnas
   * @param {number} elementIndex - Índice del elemento de tabla
   * @param {number} colIndex - Índice de la columna destino
   * @param {string} columnName - Nombre de la columna destino
   */
  // 🏷️ Abrir el selector de producción PD-04 para una tabla
  const openProdSelector = async (elementIndex) => {
    setProdSelectorElementIndex(elementIndex);
    setProdSelectorSearch('');
    setProdSelectorData([]);
    setProdSelectorError(null);
    setProdSelectorLoading(true);
    setShowProdSelector(true);
    try {
      const filas = await getResumenPD04();
      setProdSelectorData(Array.isArray(filas) ? filas : []);
    } catch (err) {
      setProdSelectorError(err?.message || 'No se pudo cargar el resumen de producción PD-04.');
    } finally {
      setProdSelectorLoading(false);
    }
  };

  // 🏷️ Elegir un ítem del resumen → agrega una fila con LOTE DE PROCESO + TIPO DE PRODUCTO (+ código)
  const pickProdItem = (item) => {
    const elementIndex = prodSelectorElementIndex;
    if (elementIndex === null || elementIndex === undefined) return;
    const low = s => (s || '').toString().toLowerCase();

    setBodyData(prev => prev.map((element, index) => {
      if (index !== elementIndex) return element;
      const tpl = selectedTemplate?.bodyElements?.[elementIndex];
      const cols = tpl?.columns || [];

      const newRow = {};
      cols.forEach((col, ci) => {
        const key = col.label || col.header || col.name || col.id || `col_${ci}`;
        const l = low(col.label || col.header);
        let val = '';
        if (l.includes('lote') && l.includes('proceso')) {
          val = item.loteProceso || item.codigoProducto || '';
        } else if (l.includes('tipo') && l.includes('producto')) {
          val = item.producto || '';
        } else if ((l.includes('codigo') || l.includes('código')) && l.includes('producto')) {
          val = item.codigoProducto || '';
        } else if (l.includes('producto') && !l.includes('codigo') && !l.includes('código')) {
          val = item.producto || '';
        }
        newRow[key] = val;
      });

      const data = Array.isArray(element.data) ? element.data : [];
      return { ...element, data: [...data, newRow] };
    }));
  };

  const openColumnImporter = async (elementIndex, colIndex, columnName) => {
    console.log('📥 Abriendo importador de columnas...');
    console.log('   🎯 Columna destino:', columnName);
    console.log('   📍 Elemento:', elementIndex, 'Columna:', colIndex);

    // Mostrar modal inmediatamente con estado de carga
    setColumnImporterTarget({ elementIndex, colIndex, columnName });
    setColumnImporterForm(null);
    setColumnImporterForms([]);
    setColumnImporterLoading(true);
    setColumnImporterError(null);
    setShowColumnImporter(true);

    try {
      // Usar endpoint /list (ligero, sin BodyData)
      const url = `${API_URL_FILLED_FORMS}/list`;
      console.log('   📡 Fetching:', url);
      
      // AbortController con timeout de 15 segundos
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);
      console.log('   📡 Response status:', response.status);
      
      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw new Error(`Error ${response.status}: ${errorText || response.statusText}`);
      }
      
      let allForms = await response.json();
      console.log('   📡 Raw response type:', typeof allForms, Array.isArray(allForms) ? `array[${allForms.length}]` : (allForms?.$values ? '$values wrapper' : 'object'));
      
      // Manejar wrapper $values de ASP.NET ReferenceHandler.Preserve
      if (allForms && allForms.$values) allForms = allForms.$values;
      if (!Array.isArray(allForms)) allForms = [allForms];
      
      // Normalizar nombres de campos
      const availableForms = allForms
        .filter(f => f != null)
        .map(form => ({
          ...form,
          templateName: form.templateName || form.TemplateName || 'Formulario',
          formID: form.formID || form.FormID || form.filledFormID || form.FilledFormID
        }));
      
      console.log(`📋 ${availableForms.length} formularios disponibles para importar`);
      setColumnImporterForms(availableForms);
      setColumnImporterLoading(false);
      
    } catch (err) {
      console.error('❌ Error al abrir importador de columnas:', err);
      setColumnImporterLoading(false);
      const errorMsg = err.name === 'AbortError' 
        ? 'Tiempo de espera agotado. Verifica que el backend esté corriendo.'
        : (err.message || 'Error desconocido al cargar formularios');
      setColumnImporterError(errorMsg);
    }
  };

  /**
   * Carga los datos completos de un formulario para verlo en el importador
   * Usa el endpoint /simple para obtener datos parseados directamente
   */
  const loadFormForColumnImport = async (form) => {
    console.log('📖 Cargando formulario para importar columnas...');
    console.log('   📦 Form object recibido:', JSON.stringify(form, null, 2));
    
    setColumnImporterLoading(true);
    setColumnImporterError(null);
    
    try {
      // Buscar el ID en múltiples posibles campos
      const formId = form.formID || form.FormID || form.filledFormID || form.FilledFormID || form.id || form.Id;
      
      console.log('   🔢 FormID detectado:', formId);
      
      if (!formId) {
        throw new Error('No se pudo encontrar el ID del formulario');
      }
      
      // Usar el endpoint /simple que devuelve datos parseados
      const endpoint = `${API_URL_FILLED_FORMS}/${formId}/simple`;
      console.log('   📡 Endpoint:', endpoint);
      
      const response = await fetch(endpoint);
      console.log('   📡 Response status:', response.status);
      
      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        console.error('❌ Error response:', response.status, errorText);
        throw new Error(`Error al cargar datos: ${response.status} ${errorText}`);
      }
      
      const fullFormData = await response.json();
      console.log('✅ Datos recibidos del endpoint /simple:', fullFormData);
      
      // 🔧 USAR bodyDataRaw (string puro del DB) para evitar problemas con ReferenceHandler.Preserve
      let cleanBodyData = [];
      const rawBodyStr = fullFormData.bodyDataRaw || '';
      if (rawBodyStr && typeof rawBodyStr === 'string' && rawBodyStr.trim().startsWith('[')) {
        try {
          cleanBodyData = JSON.parse(rawBodyStr);
          console.log('✅ bodyDataRaw parseado directamente:', cleanBodyData.length, 'elementos');
        } catch(e) {
          console.warn('⚠️ Error parseando bodyDataRaw, usando fallback bodyData:', e);
        }
      }
      
      // Fallback: si no hay bodyDataRaw, usar bodyData con deep unwrap
      if (!Array.isArray(cleanBodyData) || cleanBodyData.length === 0) {
        const deepUnwrap = (obj) => {
          if (obj === null || obj === undefined) return obj;
          if (typeof obj !== 'object') return obj;
          if (obj.$values && Array.isArray(obj.$values)) return obj.$values.map(item => deepUnwrap(item));
          if (Array.isArray(obj)) return obj.map(item => deepUnwrap(item));
          const result = {};
          for (const key of Object.keys(obj)) {
            if (key === '$id' || key === '$ref') continue;
            result[key] = deepUnwrap(obj[key]);
          }
          return result;
        };
        cleanBodyData = deepUnwrap(fullFormData.bodyData);
        if (!Array.isArray(cleanBodyData)) cleanBodyData = [];
        console.log('🔄 Usando fallback bodyData con deepUnwrap:', cleanBodyData.length, 'elementos');
      }
      
      // 2. Parsear templateBodyElementsRaw para obtener títulos
      let templateElementsArr = [];
      const rawTemplateStr = fullFormData.templateBodyElementsRaw || '';
      if (rawTemplateStr && typeof rawTemplateStr === 'string' && rawTemplateStr.trim().startsWith('[')) {
        try { templateElementsArr = JSON.parse(rawTemplateStr); } catch(e) { templateElementsArr = []; }
      }
      // Fallback
      if (templateElementsArr.length === 0 && fullFormData.templateBodyElements) {
        const tbe = fullFormData.templateBodyElements;
        if (Array.isArray(tbe)) templateElementsArr = tbe;
        else if (tbe.$values) templateElementsArr = tbe.$values;
      }
      
      // 3. Crear mapa de id → título desde el template
      const titleMap = {};
      templateElementsArr.forEach(te => {
        if (te && te.id) {
          titleMap[te.id] = te.title || te.sectionTitle || '';
        }
      });
      console.log('📋 titleMap de template:', titleMap);
      
      // 4. Preparar estructura para el importador - ENRIQUECER con títulos
      const parsedBody = cleanBodyData.map(elem => {
        if (!elem) return elem;
        let data = elem.data || elem.rows;
        // Agregar título del template si no existe en el bodyData
        const title = elem.title || titleMap[elem.id] || '';
        return { ...elem, data, title };
      });
      
      console.log('📦 parsedBody procesado:', parsedBody.length, 'elementos');
      parsedBody.forEach((el, i) => {
        const d = el?.data;
        console.log(`   [${i}] type=${el?.type}, title="${el?.title}", data es ${Array.isArray(d) ? 'array de ' + d.length : typeof d}`, 
          Array.isArray(d) && d.length > 0 ? `primer row keys: ${Object.keys(d[0]).join(', ')}` : '');
      });
      
      setColumnImporterForm({
        ...form,
        templateName: fullFormData.templateName,
        fullData: {
          formID: fullFormData.formID,
          templateID: fullFormData.templateID,
          headerData: fullFormData.headerData || {},
          body: parsedBody,
          createdAt: fullFormData.createdAt
        }
      });
      
      setColumnImporterLoading(false);
      console.log('✅ Formulario listo para importar columnas');
      
    } catch (err) {
      console.error('❌ Error cargando formulario:', err);
      setColumnImporterLoading(false);
      setColumnImporterError(`Error cargando formulario: ${err.message}`);
    }
  };

  /**
   * 🔥 FUNCIÓN PRINCIPAL: Importa toda una columna de un formulario origen
   * al formulario actual (columna destino)
   */
  const importColumnData = (sourceColumnName, sourceTableIdx) => {
    console.log('🚀 IMPORTANDO COLUMNA AUTOMÁTICAMENTE...');
    console.log('   📤 Columna origen:', sourceColumnName);
    console.log('   📥 Columna destino:', columnImporterTarget?.columnName);
    console.log('   📊 Tabla origen índice:', sourceTableIdx);
    console.log('   📋 bodyData actual:', bodyData);
    
    if (!columnImporterForm?.fullData || !columnImporterTarget) {
      alert('❌ No hay datos para importar');
      return;
    }

    const { elementIndex, colIndex, columnName: targetColumnName } = columnImporterTarget;
    const sourceBody = columnImporterForm.fullData.body || [];
    
    console.log('   🔍 elementIndex:', elementIndex, 'colIndex:', colIndex);
    console.log('   📊 sourceBody tiene', sourceBody.length, 'elementos');
    
    // 🔧 Helper para obtener filas de un elemento (soporta .data y .rows)
    const getElemRows = (elem) => {
      if (!elem) return [];
      if (Array.isArray(elem.data) && elem.data.length > 0) return elem.data;
      if (Array.isArray(elem.rows) && elem.rows.length > 0) return elem.rows;
      return [];
    };
    
    // 🆕 Determinar cuántas filas destino hay para limitar la búsqueda
    const destElem = bodyData[elementIndex];
    const targetRowCount = (destElem?.data?.length || destElem?.rows?.length) || 10;
    console.log('   🎯 Filas destino:', targetRowCount);
    
    // 🔧 FIX: Usar la tabla origen seleccionada si se proporcionó sourceTableIdx
    let sourceColumnData = [];
    
    let sourceElement = null;
    
    // Si se proporcionó un índice de tabla específico, usarlo directamente
    if (sourceTableIdx !== undefined && sourceTableIdx !== null) {
      sourceElement = sourceBody[sourceTableIdx];
      console.log(`   ✅ Usando tabla origen específica [${sourceTableIdx}]:`, sourceElement?.title || sourceElement?.sectionTitle || 'Sin título');
    }
    
    // Fallback: intentar el índice del elemento destino o la primera tabla
    if (!sourceElement || getElemRows(sourceElement).length === 0) {
      sourceElement = sourceBody[elementIndex];
      if (!sourceElement || getElemRows(sourceElement).length === 0) {
        console.warn(`⚠️ No se encontró tabla en sourceBody[${elementIndex}]. Buscando fallback...`);
        const tableElements = sourceBody
          .map((elem, idx) => ({ elem, idx }))
          .filter(({ elem }) => elem && getElemRows(elem).length > 0);
        const fallback = tableElements[0];
        sourceElement = fallback ? fallback.elem : null;
      }
    }
    
    if (!sourceElement || getElemRows(sourceElement).length === 0) {
      console.error(`❌ No se encontró ninguna tabla con datos en el formulario origen`);
      alert('❌ No se encontraron datos en el formulario origen');
      return;
    }
    
    const elementsToSearch = [{ elem: sourceElement, idx: elementIndex }];
    
    elementsToSearch.forEach(({ elem: bodyElement, idx: elemIdx }) => {
      const data = getElemRows(bodyElement);
      console.log(`   📦 Elemento ${elemIdx}: ${data.length} filas`);
      
      // 🆕 SOLO procesar las primeras N filas (donde N = número de filas destino)
      const rowsToProcess = Math.min(data.length, targetRowCount);
      console.log(`   🔄 Procesando primeras ${rowsToProcess} filas de ${data.length} disponibles`);
      
      // 🚀 FUNCIÓN INTELIGENTE: Detectar el patrón de la columna seleccionada
      const detectColumnPattern = (columnName) => {
        // Patrones comunes:
        // 1. "TINA_T1" → prefijo="TINA", sufijo="_T\d+"
        // 2. "TOTAL_T1" → prefijo="TOTAL", sufijo="_T\d+"
        // 3. "Producto_1" → prefijo="Producto", sufijo="_\d+"
        // 4. "Item-A" → prefijo="Item", sufijo="-[A-Z]"
        // 5. "Codigo123" → prefijo="Codigo", sufijo="\d+"
        // 6. "HORA" → sin patrón (columna simple)
        
        const patterns = [
          { regex: /^(.+)_T(\d+)$/i, type: 'tina' },        // TINA_T1, TOTAL_T2
          { regex: /^(.+)_(\d+)$/i, type: 'underscore' },  // Producto_1, Item_2
          { regex: /^(.+)-([A-Z0-9]+)$/i, type: 'dash' },  // Item-A, Code-B1
          { regex: /^(.+?)(\d+)$/i, type: 'numeric' },     // Codigo123, Ref456
        ];
        
        for (const pattern of patterns) {
          const match = columnName.match(pattern.regex);
          if (match) {
            return {
              hasPattern: true,
              prefix: match[1],
              suffix: match[2],
              type: pattern.type,
              fullRegex: pattern.regex
            };
          }
        }
        
        // Sin patrón → columna simple (HORA, FECHA, etc)
        return {
          hasPattern: false,
          prefix: columnName,
          type: 'simple'
        };
      };
      
      const columnPattern = detectColumnPattern(sourceColumnName);
      console.log(`     🔍 Patrón detectado:`, columnPattern);
      
      for (let rowIndex = 0; rowIndex < rowsToProcess; rowIndex++) {
        const row = data[rowIndex];
        let value = null;
        let foundKey = null;
        
        if (columnPattern.hasPattern) {
          // 🎯 MODO PREFIJO: Buscar cualquier clave con el mismo prefijo
          const prefixUpper = columnPattern.prefix.toUpperCase();
          
          Object.keys(row).forEach(key => {
            if (foundKey) return; // Ya encontramos una coincidencia
            
            const keyUpper = key.toUpperCase();
            
            // Coincidir por prefijo (más flexible)
            if (keyUpper.startsWith(prefixUpper)) {
              // Verificar que el resto de la clave siga el patrón
              const restOfKey = key.substring(columnPattern.prefix.length);
              
              // Si tiene el mismo tipo de separador/patrón
              if (columnPattern.type === 'tina' && restOfKey.match(/_T\d+$/i)) {
                value = row[key];
                foundKey = key;
                console.log(`     🎯 Fila ${rowIndex}: Match por prefijo TINA: "${key}" = "${value}"`);
              }
              else if (columnPattern.type === 'underscore' && restOfKey.match(/_\d+$/i)) {
                value = row[key];
                foundKey = key;
                console.log(`     🎯 Fila ${rowIndex}: Match por prefijo _N: "${key}" = "${value}"`);
              }
              else if (columnPattern.type === 'dash' && restOfKey.match(/-[A-Z0-9]+$/i)) {
                value = row[key];
                foundKey = key;
                console.log(`     🎯 Fila ${rowIndex}: Match por prefijo -X: "${key}" = "${value}"`);
              }
              else if (columnPattern.type === 'numeric' && restOfKey.match(/^\d+$/i)) {
                value = row[key];
                foundKey = key;
                console.log(`     🎯 Fila ${rowIndex}: Match por prefijo N: "${key}" = "${value}"`);
              }
            }
          });
        } else {
          // 📦 MODO SIMPLE: Buscar coincidencia exacta (HORA, FECHA, etc)
          const sourceUpper = sourceColumnName.toUpperCase();
          
          Object.keys(row).forEach(key => {
            const keyUpper = key.toUpperCase();
            
            if (key === sourceColumnName || keyUpper === sourceUpper || 
                keyUpper.includes(sourceUpper) || sourceUpper.includes(keyUpper)) {
              value = row[key];
              foundKey = key;
              console.log(`     ✅ Fila ${rowIndex}: Match exacto: "${key}" = "${value}"`);
            }
          });
        }
        
        // Guardar siempre para mantener el mapeo 1:1
        sourceColumnData.push({ 
          rowIndex, 
          value: value !== null && value !== undefined ? value : '', 
          key: foundKey || sourceColumnName 
        });
        
        if (!foundKey) {
          console.log(`     ⚠️ Fila ${rowIndex}: No se encontró ninguna clave`);
        }
      }
    });
    
    console.log(`📊 Encontrados ${sourceColumnData.length} valores para importar:`, sourceColumnData);
    
    // 🐛 DEBUG: Ver los primeros 3 valores
    console.log('🔍 Primeros valores a copiar:');
    sourceColumnData.slice(0, 3).forEach((item, idx) => {
      console.log(`   [${idx}] rowIndex=${item.rowIndex}, value="${item.value}", key="${item.key}"`);
    });
    
    if (sourceColumnData.length === 0) {
      alert(`⚠️ No se encontraron datos en la columna "${sourceColumnName}"`);
      return;
    }
    
    // 🆕 Ahora, copiar los valores a la columna destino - MAPEO CORRECTO
    setBodyData(prevBodyData => {
      console.log('🔄 Actualizando bodyData...');
      console.log('   📋 prevBodyData:', prevBodyData);
      
      const newBodyData = JSON.parse(JSON.stringify(prevBodyData)); // Deep clone
      const targetElement = newBodyData[elementIndex];
      
      if (!targetElement) {
        console.error('❌ Elemento destino no encontrado en índice', elementIndex);
        console.log('   📋 newBodyData tiene', newBodyData.length, 'elementos');
        return prevBodyData;
      }
      
      if (!targetElement.data) {
        console.error('❌ targetElement.data no existe');
        return prevBodyData;
      }
      
      console.log('   ✅ targetElement encontrado:', targetElement);
      console.log('   📊 targetElement.data tiene', targetElement.data.length, 'filas');
      
      // Obtener las claves del primer row para saber qué campos hay
      if (targetElement.data.length > 0) {
        const firstRow = targetElement.data[0];
        const rowKeys = Object.keys(firstRow);
        console.log('   🔑 Claves disponibles en row destino:', rowKeys);
        console.log('   🎯 Queremos actualizar la columna en índice:', colIndex);
        console.log('   🏷️  Nombre de columna destino:', targetColumnName);
        
        // 🆕 MAPEO INTELIGENTE: Copiar valores hasta donde alcancen las filas destino
        let copiedCount = 0;
        const maxRowsToCopy = Math.min(sourceColumnData.length, targetElement.data.length);
        
        console.log(`   � Copiando ${maxRowsToCopy} filas (origen tiene ${sourceColumnData.length}, destino tiene ${targetElement.data.length})`);
        
        for (let i = 0; i < maxRowsToCopy; i++) {
          const sourceItem = sourceColumnData[i];
          
          // 🔧 CRÍTICO: Buscar la clave EXACTA en el row destino
          const currentRow = targetElement.data[i];
          const currentRowKeys = Object.keys(currentRow);
          
          // 🆕 Estrategia de búsqueda: 
          // 1. Buscar por nombre exacto del targetColumnName
          // 2. Si no, usar el índice colIndex
          let targetKey = null;
          
          if (currentRowKeys.includes(targetColumnName)) {
            targetKey = targetColumnName;
            console.log(`     🎯 Usando nombre exacto: "${targetKey}"`);
          } else {
            // Fallback: usar índice
            targetKey = currentRowKeys[colIndex];
            console.log(`     🔢 Usando índice ${colIndex}: "${targetKey}"`);
          }
          
          if (targetKey) {
            // 🆕 Copiar el valor (puede ser vacío)
            const valueToSet = sourceItem?.value !== undefined ? sourceItem.value : '';
            
            // 🐛 DEBUG ANTES de asignar
            console.log(`     🔧 ANTES: targetElement.data[${i}]["${targetKey}"] = "${targetElement.data[i][targetKey]}"`);
            
            targetElement.data[i][targetKey] = valueToSet;
            
            // 🐛 DEBUG DESPUÉS de asignar
            console.log(`     ✅ DESPUÉS: targetElement.data[${i}]["${targetKey}"] = "${targetElement.data[i][targetKey]}"`);
            
            if (valueToSet !== '' && valueToSet !== null) {
              console.log(`     📝 Fila ${i}: ${targetKey} = "${valueToSet}"`);
              copiedCount++;
            } else {
              console.log(`     ⚪ Fila ${i}: ${targetKey} = (vacío)`);
            }
          } else {
            console.warn(`     ⚠️ Fila ${i}: No se pudo determinar targetKey. targetColumnName="${targetColumnName}", colIndex=${colIndex}, keys=`, currentRowKeys);
          }
        }
        
        console.log(`   ✅ ${copiedCount} valores copiados`);
        console.log('   📋 newBodyData después de actualizar:', newBodyData);
        console.log('   🔍 Primera fila después de copiar:', newBodyData[elementIndex].data[0]);
        console.log('   🔍 targetKey usado:', Object.keys(newBodyData[elementIndex].data[0])[colIndex]);
        
        if (sourceColumnData.length > targetElement.data.length) {
          console.warn(`   ⚠️ Origen tiene ${sourceColumnData.length} filas pero destino solo ${targetElement.data.length}. Se copiaron solo las primeras ${copiedCount}.`);
        }
      }
      
      return newBodyData;
    });
    
    // 🆕 FORZAR RE-RENDER después de actualizar el estado
    setTimeout(() => {
      console.log('🔄 Forzando re-render completo...');
      setForceRenderKey(prev => prev + 1);
    }, 200);
    
    // Cerrar modal y mostrar mensaje
    setShowColumnImporter(false);
    setColumnImporterForm(null);
    
    const copiedCount = Math.min(sourceColumnData.length, bodyData[elementIndex]?.data?.length || 0);
    alert(`✅ ¡Columna importada!\n\n📤 Origen: ${sourceColumnName} (${sourceColumnData.length} valores)\n📥 Destino: ${targetColumnName}\n📊 ${copiedCount} valores copiados\n${sourceColumnData.length > copiedCount ? `\n⚠️ Se omitieron ${sourceColumnData.length - copiedCount} filas extras` : ''}`);
  };

  // --- MANEJADORES DE ESTADO ---
  const addTableRow = (elementIndex, fieldLabel) => {
    const tableElement = selectedTemplate?.bodyElements?.[elementIndex];
    if (!tableElement) return;
    
    const currentElementData = bodyData[elementIndex];
    
    // 🆕 Si fieldLabel está especificado, la tabla está dentro de una sección
    let tableTemplate = tableElement;
    let targetData = null;
    
    if (fieldLabel) {
      const sectionField = tableElement.fields?.find(f => f.label === fieldLabel);
      if (!sectionField) return;
      tableTemplate = sectionField;
      targetData = currentElementData.data[fieldLabel] || [];
    } else {
      targetData = currentElementData?.data || [];
    }

    // 🔁 Si la tabla tiene un patrón predefinido (predefinedRows), agregar un GRUPO COMPLETO
    // para que el nuevo bloque siga la misma estructura (rowSpan, combinaciones, valores fijos).
    const predefinedPattern = tableTemplate.predefinedRows || [];

    const buildNewRows = () => {
      // Construir mapa de claves deduplicadas
      const cols = tableTemplate.columns || [];
      const seenLbls = new Map();
      cols.forEach((col, ci) => {
        const lbl = col.label || col.header || col.id || col.name || `col_${ci}`;
        if (!seenLbls.has(lbl)) seenLbls.set(lbl, []);
        seenLbls.get(lbl).push(ci);
      });
      const dedupKey = (col, ci) => {
        const lbl = col.label || col.header || col.id || col.name || `col_${ci}`;
        return seenLbls.get(lbl).length > 1 ? `${lbl}_col${ci}` : lbl;
      };

      if (predefinedPattern.length > 0) {
        // Agregar N filas que replican el patrón de predefinedRows (una por cada fila del patrón)
        return predefinedPattern.map((pRow, pIdx) => {
          const newRow = {};
          cols.forEach((col, ci) => {
            const plainKey = col.label || col.header || col.name || col.id;
            const colKey = dedupKey(col, ci);
            // Copiar valores fijos del patrón (texto estático que siempre aparece en esa fila del grupo)
            newRow[colKey] = pRow[plainKey] || pRow[colKey] || '';
          });
          newRow._predefinedIndex = pIdx;
          return newRow;
        });
      }

      // Sin patrón predefinido: agregar una sola fila vacía (comportamiento original)
      const newRow = {};
      if (tableTemplate.rows && tableTemplate.rows.length > 0) {
        if (targetData && targetData.length > 0) {
          const lastRow = targetData[targetData.length - 1];
          const nextRowNumber = targetData.length + 1;
          Object.keys(lastRow).forEach(key => {
            const suffixMatch = key.match(/^(.+)_T(\d+)$/);
            if (suffixMatch) {
              newRow[`${suffixMatch[1]}_T${nextRowNumber}`] = "";
            } else if (!key.startsWith('col-') && !key.startsWith('COL-')) {
              newRow[key] = "";
            }
          });
        } else {
          const templateFirstRow = tableTemplate.rows[0];
          (templateFirstRow.cells || []).forEach(cell => {
            newRow[cell.name || cell.columnId] = "";
          });
        }
      } else {
        cols.forEach((col, ci) => {
          newRow[dedupKey(col, ci)] = "";
        });
      }
      return [newRow];
    };

    const rowsToAdd = buildNewRows();
    console.log(`➕ Agregando ${rowsToAdd.length} fila(s) al elemento ${elementIndex}`, rowsToAdd.map(r => Object.keys(r)));
    
    if (fieldLabel) {
      setBodyData(prev => prev.map((element, index) => {
        if (index !== elementIndex) return element;
        const updatedData = { ...element.data };
        if (!Array.isArray(updatedData[fieldLabel])) updatedData[fieldLabel] = [];
        updatedData[fieldLabel] = [...updatedData[fieldLabel], ...rowsToAdd];
        return { ...element, data: updatedData };
      }));
    } else {
      setBodyData(prev => prev.map((element, index) =>
        index === elementIndex ? { ...element, data: [...element.data, ...rowsToAdd] } : element
      ));
    }
    setHasUnsavedChanges(true);
  };

  const removeTableRow = (elementIndex, rowIndex, fieldLabel) => {
    console.log('🗑️ removeTableRow called:', { elementIndex, rowIndex, fieldLabel });
    if (fieldLabel) {
      // Tabla dentro de sección: borrado real
      setBodyData(prev => prev.map((element, index) => {
        if (index === elementIndex && Array.isArray(element.data[fieldLabel])) {
          const updatedData = { ...element.data };
          updatedData[fieldLabel] = updatedData[fieldLabel].filter((_, rIndex) => rIndex !== rowIndex);
          return { ...element, data: updatedData };
        }
        return element;
      }));
    } else {
      // Tabla como elemento directo: borrado REAL de UNA fila
      setBodyData(prev => {
        const currentData = prev[elementIndex]?.data || [];
        console.log('🗑️ Antes de eliminar:', { 
          totalFilas: currentData.length, 
          eliminandoIndice: rowIndex,
          filaAEliminar: currentData[rowIndex] ? Object.entries(currentData[rowIndex]).filter(([k,v]) => v && !k.startsWith('_')).slice(0,3) : 'N/A'
        });
        return prev.map((element, index) => {
          if (index !== elementIndex) return element;
          const updatedData = element.data.filter((_, rIndex) => rIndex !== rowIndex);
          console.log('🗑️ Después de eliminar:', { totalFilas: updatedData.length });
          return { ...element, data: updatedData };
        });
      });
    }
    setHasUnsavedChanges(true);
  };

  // ➕ Agregar múltiples filas de una vez
  const addMultipleRows = (elementIndex, fieldLabel) => {
    const tableElement = selectedTemplate?.bodyElements?.[elementIndex];
    const pLen = (tableElement?.predefinedRows || []).length;
    const unitLabel = pLen > 1 ? `grupos de ${pLen} filas` : 'filas';
    const count = parseInt(prompt(`¿Cuántos ${unitLabel} deseas agregar?`, pLen > 1 ? '3' : '5'));
    if (!count || count < 1 || count > 100) return;
    for (let i = 0; i < count; i++) {
      addTableRow(elementIndex, fieldLabel);
    }
  };

  // � Guardar entradas de un bloque lote_entrante en LotesInventario
  // ============================================================
  // 📦 GUARDAR RESUMEN DE LOTE desde el encabezado + tablas del form
  // ============================================================
  const [savingResumen, setSavingResumen] = useState(false);

  const handleGuardarResumenLote = async (silent = false, overrideFormId = null) => {
    setSavingResumen(true);
    try {
      // --- 1. Leer datos del encabezado ---
      // Buscar en headerData el campo que parezca número de lote
      const hKeys = Object.keys(headerData || {});
      const loteKey = hKeys.find(k => /lote/i.test(k)) || hKeys.find(k => /numero/i.test(k)) || hKeys[0];
      const fechaKey = hKeys.find(k => /fecha/i.test(k));
      const especieKey = hKeys.find(k => /especie/i.test(k));

      const numeroLote = (headerData[loteKey] || '').toString().trim();
      const fecha = (headerData[fechaKey] || new Date().toISOString().split('T')[0]).toString().split('T')[0];
      const especie = (headerData[especieKey] || '').toString().trim();

      console.log('📦 [RESUMEN] Iniciando guardado. Lote:', numeroLote, '| silent:', silent, '| overrideFormId:', overrideFormId);

      if (!numeroLote) {
        if (!silent) alert('No se encontró un número de lote en el encabezado del formulario. Verifica que el campo "Lote" esté lleno.');
        else console.warn('📦 [RESUMEN] No se encontró número de lote en headerData, claves:', hKeys);
        return;
      }

      const proceso = selectedTemplate?.nombre || selectedTemplate?.proceso || 'Sin proceso';
      const templateId = String(selectedTemplate?.templateID || selectedTemplate?.id || '');
      const formIdNum = overrideFormId ? Number(overrideFormId) : (id ? Number(id) : null);

      // --- 2. Calcular PesoEntrada: suma de la columna de peso de la primera tabla de cuerpo ---
      // Se busca la tabla que contenga códigos tipo "A26139-XXX" o la primer tabla del cuerpo
      let pesoEntrada = 0;
      let pesoNeto = 0;
      const productosResumen = []; // [{ producto, peso }]

      const bodyElems = selectedTemplate?.bodyElements || [];
      const bodyRows = bodyData || [];

      bodyElems.forEach((elem, idx) => {
        if (elem.type !== 'table') return;
        const rows = (bodyRows[idx]?.data || []).filter(r => !r?._deleted);
        if (rows.length === 0) return;

        const cols = elem.columns || [];
        const colLabels = cols.map(c => (c.label || c.header || '').toLowerCase());

        // Detectar si es tabla de materia prima (tiene columna de código de lote tipo A26139)
        const hasCodigoLote = rows.some(r =>
          Object.values(r).some(v => /^[A-Z]{1,2}\d{4,6}-\d{3}-\d{3}$/.test(String(v || '')))
        );

        // Columna de peso: buscar por nombre
        const pesoCols = cols.filter(c => {
          const lbl = (c.label || c.header || '').toLowerCase();
          return lbl.includes('peso') || lbl.includes('weight') || lbl.includes('lb') || lbl.includes('kg');
        });

        // Detectar si es tabla de resumen (título o columnas contienen "resumen" o "producto" + "peso")
        const titleLower = (elem.title || elem.label || '').toLowerCase();
        const isResumen = titleLower.includes('resumen') || titleLower.includes('produccion') || titleLower.includes('producción') ||
          (colLabels.some(l => l.includes('producto')) && colLabels.some(l => l.includes('peso')));

        if (isResumen) {
          // Tabla de resumen producción: sacar CÓDIGO PRODUCTO + PRODUCTO + PESO
          const low = s => (s || '').toString().toLowerCase();
          // Columna "Código Producto"
          const codigoCol = cols.find(c => {
            const l = low(c.label || c.header);
            return (l.includes('codigo') || l.includes('código')) && l.includes('producto');
          });
          // Columna "Producto" (la que dice producto pero NO es la de código)
          const prodCol = cols.find(c => {
            const l = low(c.label || c.header);
            return l.includes('producto') && !l.includes('codigo') && !l.includes('código');
          }) || cols.find(c => low(c.label || c.header).includes('producto'));
          const pesoCol = pesoCols[0] || cols.find(c => c.includeInSum !== false);
          rows.forEach(r => {
            const codigo = codigoCol ? String(r[codigoCol.label] || r[codigoCol.header] || '').trim() : '';
            const prod   = prodCol   ? String(r[prodCol.label]   || r[prodCol.header]   || '').trim() : '';
            const rawP = pesoCol ? (r[pesoCol.label] || r[pesoCol.header] || r[pesoCol.apiCodigo] || '') : '';
            const p = parseFloat(String(rawP).replace(',', '.')) || 0;
            if (p > 0 || prod || codigo) productosResumen.push({ codigo, producto: prod, peso: p });
            pesoNeto += p;
          });
        } else if (hasCodigoLote || pesoEntrada === 0) {
          // Tabla de materia prima: sumar pesos de entrada
          const pesoCol = pesoCols[0] || cols.find(c => c.includeInSum !== false);
          rows.forEach(r => {
            const rawP = pesoCol ? (r[pesoCol.label] || r[pesoCol.header] || r[pesoCol.apiCodigo] || '') : '';
            const p = parseFloat(String(rawP).replace(',', '.')) || 0;
            pesoEntrada += p;
          });
        }
      });

      // Si no encontramos pesoNeto in resumen pero sí pesoEntrada, usar pesoNeto = pesoEntrada
      if (pesoNeto === 0 && pesoEntrada > 0) pesoNeto = pesoEntrada;
      const desperdicio = Math.max(0, pesoEntrada - pesoNeto);

      // --- 3. Confirmar con el usuario mostrando el resumen ---
      const productosStr = productosResumen.length > 0
        ? productosResumen.map(p => `• ${p.producto || '(sin nombre)'}: ${p.peso.toFixed(2)} lb`).join('\n')
        : '(No se detectó tabla de resumen — se usará el peso de entrada)';

      const confirmMsg =
        `📦 GUARDAR RESUMEN DE LOTE\n` +
        `════════════════════════════\n` +
        `Lote:         ${numeroLote}\n` +
        `Fecha:        ${fecha}\n` +
        `Proceso:      ${proceso}\n` +
        (especie ? `Especie:      ${especie}\n` : '') +
        `\nPeso Entrada: ${pesoEntrada.toFixed(2)} lb\n` +
        `Peso Neto:    ${pesoNeto.toFixed(2)} lb\n` +
        `Desperdicio:  ${desperdicio.toFixed(2)} lb\n` +
        `\nProductos generados:\n${productosStr}\n` +
        `\n¿Guardar en el Inventario de Lotes?`;

      if (!silent && !window.confirm(confirmMsg)) return;

      // --- 4. Guardar lote master ---
      const notasProductos = productosResumen.length > 0
        ? 'Productos: ' + productosResumen.map(p => `${p.producto} ${p.peso.toFixed(2)}lb`).join(' | ')
        : '';

      // El lote de proceso quizás ya existe (edición / re-guardado): no es fatal,
      // igual queremos guardar los productos hijos, así que lo envolvemos en try/catch.
      try {
        await addLote({
          lote: numeroLote,
          proceso,
          producto: especie || productosResumen[0]?.producto || '',
          clasificacion: '',
          pesoEntrada,
          desperdicio,
          tipoDesperdicio: desperdicio > 0 ? 'Diferencia proceso' : '',
          estado: 'disponible',
          formId: formIdNum,
          templateId,
          fecha,
          notas: notasProductos,
        });
      } catch (masterErr) {
        console.warn('📦 [RESUMEN] Lote de proceso ya existía o no se pudo crear:', masterErr?.message || masterErr);
      }

      // --- 5. Guardar un lote hijo por cada producto del RESUMEN PRODUCCIÓN ---
      //     Cada hijo = Lote de proceso (padre) + Código Producto + Producto + Peso Neto.
      const productosAGuardar = productosResumen.filter(p => p.codigo || p.producto || p.peso > 0);
      if (productosAGuardar.length >= 1) {
        await addLotes(
          productosAGuardar.map((p, i) => ({
            // NumeroLote único: "loteProceso-códigoProducto" (o -P01 si no hay código)
            lote: p.codigo ? `${numeroLote}-${p.codigo}` : `${numeroLote}-P${String(i + 1).padStart(2, '0')}`,
            proceso,
            producto: p.producto,
            clasificacion: '',
            pesoEntrada: p.peso,
            desperdicio: 0,
            estado: 'disponible',
            lotePadre: numeroLote, // 🔗 el Lote de proceso registrado en el encabezado
            formId: formIdNum,
            templateId,
            fecha,
            notas: `Lote proceso ${numeroLote}${p.codigo ? ' | Código: ' + p.codigo : ''}`,
          }))
        );
      }

      if (!silent) alert(`✅ Lote "${numeroLote}" guardado correctamente en el Inventario de Lotes.\nPeso Entrada: ${pesoEntrada.toFixed(2)} lb | Peso Neto: ${pesoNeto.toFixed(2)} lb | Desperdicio: ${desperdicio.toFixed(2)} lb`);
      else console.log(`📦 [RESUMEN AUTO] Lote "${numeroLote}" guardado automáticamente. Entrada: ${pesoEntrada.toFixed(2)} lb | Neto: ${pesoNeto.toFixed(2)} lb`);
    } catch (err) {
      if (!silent) alert('❌ Error al guardar el resumen de lote: ' + (err?.message || err));
      else console.error('❌ [RESUMEN AUTO] Error al auto-guardar el resumen de lote:', err?.message || err, err);
    } finally {
      setSavingResumen(false);
    }
  };

  /**
   * Fecha del formulario para los registros que se derivan de él (lotes,
   * movimientos de inventario): la que está en el encabezado, no la de hoy.
   *
   * Un formulario del día 9 guardado el 10 tiene que generar lotes con fecha
   * del 9. Si no, el inventario y la trazabilidad quedan fechados el día que
   * alguien apretó Guardar, que no es cuando pasaron las cosas.
   */
  const fechaDelRegistro = () => {
    const norm = (t) => String(t ?? '')
      .normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase();

    for (const [clave, valor] of Object.entries(headerData || {})) {
      const k = norm(clave);
      if (!/fecha|date/.test(k)) continue;
      if (/vencim|caduc|version|expir|nacim/.test(k)) continue;
      const v = String(valor ?? '').trim();
      if (v) return v.split('T')[0];
    }

    // Sin fecha en el encabezado: hoy en hora LOCAL. toISOString convierte a
    // UTC y en Ecuador adelanta el día después de las 19:00.
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const guardarLoteEnInventario = async (lotEntries, campos, blockLabel) => {
    const toSave = (lotEntries || []).filter(e =>
      Object.values(e).some(v => v !== null && v !== undefined && String(v).trim() !== '')
    );
    if (toSave.length === 0) {
      alert('No hay datos de lote para guardar. Completa al menos un campo.');
      return;
    }
    const fecha = fechaDelRegistro();   // la del encabezado, no la de hoy
    const templateProceso = selectedTemplate?.proceso || selectedTemplate?.nombre || 'Sin proceso';
    const lotes = toSave.map((e, i) => {
      const loteKey    = (campos || []).find(c => /lote/i.test(c.label))?.key    || 'lote';
      const procesoKey = (campos || []).find(c => /proceso/i.test(c.label))?.key || 'proceso';
      const productoKey= (campos || []).find(c => /producto/i.test(c.label))?.key|| 'producto';
      const clasifKey  = (campos || []).find(c => /clasif/i.test(c.label))?.key  || 'clasificacion';
      const tipoKey    = (campos || []).find(c => /tipo/i.test(c.label))?.key    || 'tipo_producto';
      const numeroLote = (e[loteKey] || e.lote || e.numeroLote || '').trim() || (blockLabel + '-' + (i + 1));
      const proceso    = (e[procesoKey] || e.proceso || '').trim() || templateProceso;
      return {
        lote:          numeroLote,
        proceso,
        producto:      e[productoKey] || e.producto || '',
        clasificacion: e[clasifKey]   || e.clasificacion || '',
        pesoEntrada:   Number(e.peso_entrada || e.pesoEntrada) || 0,
        desperdicio:   0,
        notas:         e[tipoKey] ? ('Tipo de Producto: ' + e[tipoKey]) : '',
        estado:        'disponible',
        formId:        id ? Number(id) : null,
        templateId:    String(selectedTemplate?.templateID || ''),
        fecha,
      };
    });
    try {
      const saved = await addLotes(lotes);
      alert(saved.length + ' lote(s) de "' + blockLabel + '" guardados en Inventario de Lotes.');
    } catch (err) {
      alert('Error al guardar lotes: ' + err.message);
    }
  }

  // �🗑️ Eliminar filas vacías de una tabla
  /**
   * Quita las filas que el operario dejó sin llenar.
   *
   * Antes usaba Object.values(row), que incluye las claves internas
   * (_predefinedIndex, _rowSpan, _hidden). Una fila predefinida siempre tenía
   * alguna de esas con valor, así que NUNCA se consideraba vacía y el botón no
   * hacía nada. Ahora se miran solo las columnas de datos.
   */
  const removeEmptyRows = (elementIndex, fieldLabel) => {
    const tableElement = selectedTemplate?.bodyElements?.[elementIndex];
    if (!tableElement) return;

    // Solo las columnas reales: las que empiezan con "_" son de control interno.
    const tieneDatos = (row) => Object.entries(row || {})
      .filter(([k]) => !k.startsWith('_'))
      .some(([, v]) => v !== null && v !== undefined && String(v).trim() !== '');

    let quitadas = 0;

    if (fieldLabel) {
      // Tabla dentro de sección
      setBodyData(prev => prev.map((element, index) => {
        if (index !== elementIndex) return element;
        const updatedData = { ...element.data };
        const todas = updatedData[fieldLabel] || [];
        const conDatos = todas.filter(tieneDatos);
        quitadas = todas.length - conDatos.length;
        // Nunca se deja la tabla sin filas: sin ninguna no hay dónde escribir.
        updatedData[fieldLabel] = conDatos.length > 0 ? conDatos : todas.slice(0, 1);
        return { ...element, data: updatedData };
      }));
    } else {
      // Tabla como elemento directo
      setBodyData(prev => prev.map((element, index) => {
        if (index !== elementIndex) return element;
        const todas = element.data || [];
        const conDatos = todas.filter(tieneDatos);
        quitadas = todas.length - conDatos.length;
        return { ...element, data: conDatos.length > 0 ? conDatos : todas.slice(0, 1) };
      }));
    }

    // Avisar qué pasó: sin esto, un botón que no hace nada visible parece roto
    // y el operario lo aprieta varias veces.
    setTimeout(() => {
      if (quitadas > 0) {
        console.log(`🧹 [LIMPIAR] ${quitadas} fila(s) vacía(s) quitada(s)`);
      } else {
        alert('No hay filas vacías para quitar.');
      }
    }, 0);

    setHasUnsavedChanges(true);
  };

  // 📏 Definir cantidad exacta de filas
  const setTableRowCount = (elementIndex, targetCount) => {
    if (!targetCount || targetCount < 1) return;
    const tableElement = selectedTemplate?.bodyElements?.[elementIndex];
    if (!tableElement) return;
    
    setBodyData(prev => prev.map((element, index) => {
      if (index !== elementIndex || element.type !== 'table') return element;
      const currentRows = element.data || [];
      if (targetCount === currentRows.length) return element;
      
      if (targetCount < currentRows.length) {
        // Reducir: mantener las primeras N filas
        return { ...element, data: currentRows.slice(0, targetCount) };
      } else {
        // Aumentar: agregar filas vacías
        const emptyRow = {};
        (tableElement.columns || []).forEach(col => {
          emptyRow[col.label || col.header || col.name || col.id] = '';
        });
        const newRows = [...currentRows];
        for (let i = currentRows.length; i < targetCount; i++) {
          newRows.push({ ...emptyRow });
        }
        return { ...element, data: newRows };
      }
    }));
    setHasUnsavedChanges(true);
  };

  // ═══════════════════════════════════════════════════════════════
  // 📦 FUNCIONES DE AGRUPACIÓN DE FILAS
  // ═══════════════════════════════════════════════════════════════

  // Activar/desactivar modo de selección para agrupar
  const toggleGroupingMode = (elementIndex) => {
    setGroupingMode(prev => {
      const newMode = { ...prev, [elementIndex]: !prev[elementIndex] };
      if (!newMode[elementIndex]) {
        // Al desactivar, limpiar selección
        setSelectedRowsForGroup(p => ({ ...p, [elementIndex]: new Set() }));
      }
      return newMode;
    });
  };

  // Seleccionar/deseleccionar fila para agrupar
  const toggleRowSelection = (elementIndex, rowIndex) => {
    setSelectedRowsForGroup(prev => {
      const current = new Set(prev[elementIndex] || []);
      if (current.has(rowIndex)) {
        current.delete(rowIndex);
      } else {
        current.add(rowIndex);
      }
      return { ...prev, [elementIndex]: current };
    });
  };

  // Crear grupo con las filas seleccionadas
  const createRowGroup = (elementIndex) => {
    const selected = selectedRowsForGroup[elementIndex];
    if (!selected || selected.size < 2) {
      alert('Selecciona al menos 2 filas para crear un grupo.');
      return;
    }

    const groupName = prompt('Nombre del grupo:', `Grupo ${(rowGroups[elementIndex] || []).length + 1}`);
    if (!groupName) return;

    const selectedRows = Array.from(selected).sort((a, b) => a - b);

    // Verificar que las filas no pertenezcan a otro grupo
    const existingGroups = rowGroups[elementIndex] || [];
    const alreadyGrouped = selectedRows.filter(r =>
      existingGroups.some(g => g.rows.includes(r))
    );
    if (alreadyGrouped.length > 0) {
      alert(`Las filas ${alreadyGrouped.map(r => r + 1).join(', ')} ya pertenecen a otro grupo. Desagrúpalas primero.`);
      return;
    }

    const newGroup = {
      id: Date.now(),
      name: groupName,
      rows: selectedRows,
      collapsed: false
    };

    setRowGroups(prev => ({
      ...prev,
      [elementIndex]: [...(prev[elementIndex] || []), newGroup]
    }));

    // Limpiar selección y desactivar modo
    setSelectedRowsForGroup(p => ({ ...p, [elementIndex]: new Set() }));
    setGroupingMode(p => ({ ...p, [elementIndex]: false }));
  };

  // Colapsar/expandir grupo
  const toggleGroupCollapse = (elementIndex, groupId) => {
    setRowGroups(prev => ({
      ...prev,
      [elementIndex]: (prev[elementIndex] || []).map(g =>
        g.id === groupId ? { ...g, collapsed: !g.collapsed } : g
      )
    }));
  };

  // Eliminar grupo (las filas vuelven a ser normales)
  const removeRowGroup = (elementIndex, groupId) => {
    setRowGroups(prev => ({
      ...prev,
      [elementIndex]: (prev[elementIndex] || []).filter(g => g.id !== groupId)
    }));
  };

  // Renombrar grupo
  const renameRowGroup = (elementIndex, groupId) => {
    const group = (rowGroups[elementIndex] || []).find(g => g.id === groupId);
    if (!group) return;
    const newName = prompt('Nuevo nombre del grupo:', group.name);
    if (!newName) return;
    setRowGroups(prev => ({
      ...prev,
      [elementIndex]: (prev[elementIndex] || []).map(g =>
        g.id === groupId ? { ...g, name: newName } : g
      )
    }));
  };

  // Obtener el grupo al que pertenece una fila
  const getRowGroup = (elementIndex, rowIndex) => {
    return (rowGroups[elementIndex] || []).find(g => g.rows.includes(rowIndex));
  };

  // Verificar si una fila está oculta (porque su grupo está colapsado)
  const isRowHidden = (elementIndex, rowIndex) => {
    const group = getRowGroup(elementIndex, rowIndex);
    if (!group || !group.collapsed) return false;
    // Solo ocultar filas que NO son la primera del grupo
    return group.rows[0] !== rowIndex;
  };

  // Verificar si es la primera fila de un grupo (para mostrar encabezado)
  const isFirstRowOfGroup = (elementIndex, rowIndex) => {
    const group = getRowGroup(elementIndex, rowIndex);
    return group && group.rows[0] === rowIndex;
  };

  // ═══════════════════════════════════════════════════════════════

  // 🆕 Función para agregar columna dinámicamente
  const addTableColumn = (elementIndex) => {
    const tableElement = selectedTemplate?.bodyElements?.[elementIndex];
    if (!tableElement) return;
    
    // Obtener columnas actuales
    const currentColumns = tableElement.columns || [];
    
    // 🔍 Detectar el patrón de nombres de las columnas existentes
    // Buscar una columna PESO para detectar el sufijo (ej: _T1, _T2, etc.)
    const firstPesoCol = currentColumns.find(col => {
      const colId = col.id || col.name || col.label || '';
      return colId.toUpperCase().includes('PESO') && !colId.toUpperCase().includes('TOTAL');
    });
    
    // Extraer el sufijo (ej: "_T1" de "PESO1_T1")
    let suffix = '';
    if (firstPesoCol) {
      const colId = firstPesoCol.id || firstPesoCol.name || firstPesoCol.label || '';
      const match = colId.match(/_T\d+$/); // Busca _T1, _T2, etc. al final
      if (match) {
        suffix = match[0]; // ej: "_T1"
      }
    }
    
    console.log('🔍 Detectado sufijo para nuevas columnas:', suffix || '(ninguno)');
    
    // Buscar el índice de la columna TOTAL
    const totalIndex = currentColumns.findIndex(col => 
      (col.label || col.header || '').toUpperCase().includes('TOTAL') ||
      (col.id || col.name || '').toUpperCase().includes('TOTAL')
    );
    
    // Contar cuántas columnas de PESO ya existen (excluyendo TOTAL)
    const pesoColumns = currentColumns.filter(col => {
      const colLabel = (col.label || col.header || '').toUpperCase();
      return colLabel.includes('PESO') && !colLabel.includes('TOTAL');
    });
    
    const newColumnNumber = pesoColumns.length + 1;
    const newColumnName = `PESO ${newColumnNumber}`;
    const newColumnId = `PESO${newColumnNumber}${suffix}`; // ✅ Agregar sufijo detectado
    
    console.log('✅ Creando nueva columna:', { label: newColumnName, id: newColumnId });
    
    // Crear nueva columna
    const newColumn = { 
      id: newColumnId, 
      label: newColumnName, 
      header: newColumnName,
      name: newColumnId,
      type: 'number'
    };
    
    // Insertar la nueva columna ANTES de TOTAL (o al final si no hay TOTAL)
    const updatedColumns = [...currentColumns];
    if (totalIndex !== -1) {
      // Insertar antes de TOTAL
      updatedColumns.splice(totalIndex, 0, newColumn);
    } else {
      // Si no hay TOTAL, agregar al final
      updatedColumns.push(newColumn);
    }
    
    // Actualizar el template con la nueva columna
    setSelectedTemplate(prev => {
      const updatedBodyElements = [...prev.bodyElements];
      updatedBodyElements[elementIndex] = {
        ...updatedBodyElements[elementIndex],
        columns: updatedColumns
      };
      const newTemplate = { ...prev, bodyElements: updatedBodyElements };
      
      // 🔄 Guardar el template actualizado en la base de datos
      saveTemplateToDatabase(newTemplate);
      
      return newTemplate;
    });
    
    // Actualizar bodyData: agregar la nueva columna a todas las filas existentes
    setBodyData(prev => prev.map((element, index) => {
      if (index === elementIndex) {
        const updatedData = element.data.map((row, rowIndex) => {
          // 🔧 FIX: Detectar el sufijo de esta fila específica (_T1, _T2, etc.)
          const firstKey = Object.keys(row)[0] || '';
          const suffixMatch = firstKey.match(/_T(\d+)$/);
          
          let rowColumnKey;
          if (suffixMatch) {
            // Esta fila usa sufijos: agregar el mismo sufijo a PESO{newColumnNumber}
            const rowSuffix = suffixMatch[0]; // Ej: "_T1", "_T2", etc.
            rowColumnKey = `PESO${newColumnNumber}${rowSuffix}`;
            
            // 🐛 DEBUG
            if (rowIndex === 0 || rowIndex === 1) {
              console.log(`✅ Fila ${rowIndex + 1}: Agregando columna "${rowColumnKey}" (sufijo: ${rowSuffix})`);
            }
          } else {
            // Esta fila no usa sufijos: usar el ID base
            rowColumnKey = newColumnId;
          }
          
          return {
            ...row,
            [rowColumnKey]: "" // Agregar columna con la clave correcta para esta fila
          };
        });
        return { ...element, data: updatedData };
      }
      return element;
    }));
    
    setHasUnsavedChanges(true);
  };

  // 🔄 Función para guardar el template actualizado en la base de datos
  const saveTemplateToDatabase = async (template, showAlert = false) => {
    try {
      console.log('💾 Guardando template actualizado en BD...', template);
      
      // 🔧 PASO 1: Reparar cellNames corruptos en el template antes de guardar
      let bodyElements = template.bodyElements;
      if (typeof bodyElements === 'string') {
        bodyElements = JSON.parse(bodyElements);
      }
      
      // Buscar y reparar cellNames de PESO que apuntan a TOTAL
      bodyElements = bodyElements.map(element => {
        if (element.type === 'table' && element.row && element.row.cells) {
          const repairedCells = element.row.cells.map((cell, cellIndex) => {
            const colDef = element.columns?.[cellIndex];
            if (!colDef) return cell;
            
            const colId = (colDef.id || '').toUpperCase();
            const colLabel = (colDef.label || '').toUpperCase();
            const cellName = (cell.name || '').toUpperCase();
            
            // Si es una columna PESO y el cellName contiene TOTAL, repararlo
            if ((colId.includes('PESO') || colLabel.includes('PESO')) && 
                !colId.includes('TOTAL') && !colLabel.includes('TOTAL') &&
                cellName.includes('TOTAL')) {
              
              // Extraer el número de PESO (ej: PESO6)
              const pesoMatch = colId.match(/PESO(\d+)/) || colLabel.match(/PESO(\d+)/);
              if (pesoMatch) {
                const pesoNum = pesoMatch[1];
                const correctedName = `PESO${pesoNum}_T1`;
                console.log(`🔧 Reparando cellName corrupto: "${cell.name}" → "${correctedName}"`);
                return { ...cell, name: correctedName };
              }
            }
            
            return cell;
          });
          
          return { ...element, row: { ...element.row, cells: repairedCells } };
        }
        return element;
      });
      
      // 🔧 PASO 2: Preparar el template para el backend: convertir objetos a strings JSON
      const templateForBackend = {
        templateID: template.templateID,
        codigo: template.codigo,
        nombre: template.nombre,
        version: template.version || "1",
        fechaVersion: template.fechaVersion,
        objetivo: template.objetivo,
        proceso: template.proceso,
        cuandoSeUsa: template.cuandoSeUsa,
        quienLoLlena: template.quienLoLlena,
        // Convertir objetos/arrays a strings JSON
        headerFields: typeof template.headerFields === 'string' 
          ? template.headerFields 
          : JSON.stringify(template.headerFields || []),
        bodyElements: JSON.stringify(bodyElements), // Usar la versión reparada
        firmas: typeof template.firmas === 'string'
          ? template.firmas
          : JSON.stringify(template.firmas || []),
        createdAt: template.createdAt,
        updatedAt: new Date().toISOString()
      };
      
      console.log('📤 Enviando al backend:', templateForBackend);
      
      const response = await fetch(`${API_URL_TEMPLATES}/${template.templateID}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(templateForBackend)
      });
      
      if (response.ok) {
        console.log('✅ Template guardado exitosamente');
        if (showAlert) {
          alert('✅ Cambios de estructura guardados exitosamente. La nueva estructura estará disponible al recargar o crear nuevas filas.');
        }
        return true;
      } else {
        const errorText = await response.text();
        console.error('❌ Error al guardar template:', errorText);
        if (showAlert) {
          alert('❌ Error al guardar la estructura del formulario. Ver consola para detalles.');
        }
        return false;
      }
    } catch (error) {
      console.error('❌ Error guardando template:', error);
      if (showAlert) {
        alert('❌ Error de conexión al guardar la estructura');
      }
      return false;
    }
  };

  // 🆕 Función para eliminar la última columna
  const removeTableColumn = (elementIndex) => {
    const tableElement = selectedTemplate?.bodyElements?.[elementIndex];
    if (!tableElement || !tableElement.columns || tableElement.columns.length <= 1) {
      alert('No se puede eliminar: debe haber al menos una columna');
      return;
    }
    
    const currentColumns = tableElement.columns;
    
    // Buscar el índice de la columna TOTAL
    const totalIndex = currentColumns.findIndex(col => 
      (col.label || col.header || '').toUpperCase().includes('TOTAL') ||
      (col.id || col.name || '').toUpperCase().includes('TOTAL')
    );
    
    // Encontrar la última columna PESO (antes de TOTAL)
    let columnToRemoveIndex = -1;
    if (totalIndex !== -1) {
      // Buscar la última columna de PESO antes de TOTAL
      for (let i = totalIndex - 1; i >= 0; i--) {
        const colLabel = (currentColumns[i].label || currentColumns[i].header || '').toUpperCase();
        if (colLabel.includes('PESO')) {
          columnToRemoveIndex = i;
          break;
        }
      }
    } else {
      // Si no hay TOTAL, buscar la última columna de PESO
      for (let i = currentColumns.length - 1; i >= 0; i--) {
        const colLabel = (currentColumns[i].label || currentColumns[i].header || '').toUpperCase();
        if (colLabel.includes('PESO')) {
          columnToRemoveIndex = i;
          break;
        }
      }
    }
    
    if (columnToRemoveIndex === -1) {
      alert('No se encontraron columnas de PESO para eliminar');
      return;
    }
    
    const columnToRemove = currentColumns[columnToRemoveIndex];
    const columnId = columnToRemove.id || columnToRemove.name || columnToRemove.label;
    
    if (!globalThis.confirm(`¿Eliminar la columna "${columnToRemove.label}"?`)) {
      return;
    }
    
    // Crear nuevo array de columnas sin la columna a eliminar
    const updatedColumns = currentColumns.filter((_, index) => index !== columnToRemoveIndex);
    
    // Actualizar el template eliminando la columna
    setSelectedTemplate(prev => {
      const updatedBodyElements = [...prev.bodyElements];
      updatedBodyElements[elementIndex] = {
        ...updatedBodyElements[elementIndex],
        columns: updatedColumns
      };
      const newTemplate = { ...prev, bodyElements: updatedBodyElements };
      
      // 🔄 Guardar el template actualizado en la base de datos
      saveTemplateToDatabase(newTemplate);
      
      return newTemplate;
    });
    
    // Actualizar bodyData: eliminar la columna de todas las filas
    setBodyData(prev => prev.map((element, index) => {
      if (index === elementIndex) {
        const updatedData = element.data.map(row => {
          const { [columnId]: removed, ...rest } = row;
          return rest;
        });
        return { ...element, data: updatedData };
      }
      return element;
    }));
    
    setHasUnsavedChanges(true);
  };
  
  const handleFirmaChange = (puesto, field, value) => {
    setFirmasData(prev => ({...prev, [puesto]: {...prev[puesto], [field]: value}}));
    setHasUnsavedChanges(true);
  };

  // 🆕 FUNCIÓN PARA ACTUALIZAR FIRMA COMPLETA (con imagen)
  const handleFirmaUpdate = (puesto, firmaData) => {
    console.log('🔍 handleFirmaUpdate llamado:', { puesto, tieneFirma: !!firmaData?.firma });
    
    let updatedFirmaData = { ...firmaData };
    
    // Si se está subiendo/cargando una firma, capturar fecha y hora automáticamente
    // Respetar configuración de la plantilla (capturaFecha / capturaHora)
    if (firmaData.firma) {
      const ahora = new Date();
      // 🔧 FIX: Usar fecha LOCAL (no UTC) para evitar desfase de día en zona horaria Ecuador (UTC-5)
      const fechaActual = ahora.getFullYear() + '-' + String(ahora.getMonth() + 1).padStart(2, '0') + '-' + String(ahora.getDate()).padStart(2, '0');
      const horaActual = String(ahora.getHours()).padStart(2, '0') + ':' + String(ahora.getMinutes()).padStart(2, '0');
      
      // Buscar la config de esta firma en el template
      const firmaConfig = (selectedTemplate?.firmas || []).find(f => f.puesto === puesto);
      const capFecha = firmaConfig?.capturaFecha !== false; // default true
      const capHora = firmaConfig?.capturaHora !== false;   // default true
      
      updatedFirmaData = {
        ...firmaData,
        ...(capFecha ? { fecha: fechaActual } : {}),
        ...(capHora ? { hora: horaActual } : {}),
        fechaHoraCapturada: true
      };
      
      console.log(`📅 ✅ CAPTURA AUTOMÁTICA para ${puesto}: fecha=${capFecha ? fechaActual : 'desactivado'}, hora=${capHora ? horaActual : 'desactivado'}`);
    }
    
    setFirmasData(prev => ({...prev, [puesto]: updatedFirmaData}));
    setHasUnsavedChanges(true);
  };

  // 🔑 Firma por PIN: verifica el PIN del firmante (titular o reemplazo) y adjunta su firma guardada a este slot.
  /**
   * Prueba un PIN contra UNA persona del catálogo.
   * Devuelve qué pasó, distinguiendo "no es su PIN" de "sí lo es pero no tiene firma".
   */
  const verificarPinDe = async (nombre, pin) => {
    const res = await fetch(`${API_BASE_URL}/CatalogoFirmas/verify-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nombre, pin })
    });
    const data = await res.json().catch(() => ({}));

    if (res.ok && data.firmaImageUrl) return { estado: 'ok', firmaImageUrl: data.firmaImageUrl };

    // El backend solo responde esto DESPUÉS de dar el PIN por bueno: el PIN es de esta
    // persona, lo que falta es su firma. No tiene sentido seguir probando con los demás.
    if (/firma guardada/i.test(data.message || '')) return { estado: 'sin-firma' };

    // 401 (PIN incorrecto), 404 (no está en el catálogo) o sin PIN configurado: no es esta persona.
    return { estado: 'no-coincide' };
  };

  /**
   * Firmar con PIN. El PIN IDENTIFICA a quien firma: se prueba contra los firmantes
   * autorizados de ese puesto (titular y reemplazos definidos en la plantilla), así que
   * cada persona pone el suyo sin tener que seleccionarse antes en la lista.
   *
   * El conjunto se limita a los autorizados del puesto: un PIN ajeno a esa lista no firma.
   */
  const handleFirmarConPin = async (puesto, nombreFirmante, reemplazoInfo = null, contextoPuesto = null) => {
    if (!puede('firmas.firmar')) return;
    const pin = (pinInputByPuesto[puesto] || '').trim();
    if (pin.length < 4) {
      alert('⚠️ Ingresa el PIN (mínimo 4 dígitos).');
      return;
    }

    // Se prueba primero el firmante ya seleccionado (caso normal: acierta a la primera).
    const candidatos = [nombreFirmante, ...(contextoPuesto?.candidatos || [])]
      .filter(Boolean)
      .filter((nombre, i, lista) => lista.findIndex(o => normalizarNombre(o) === normalizarNombre(nombre)) === i);

    if (candidatos.length === 0) {
      alert('⚠️ Este puesto no tiene firmantes autorizados definidos en la plantilla.');
      return;
    }

    setPinLoadingByPuesto(prev => ({ ...prev, [puesto]: true }));
    try {
      let firmante = null;
      for (const candidato of candidatos) {
        const r = await verificarPinDe(candidato, pin);
        if (r.estado === 'ok') { firmante = { nombre: candidato, url: r.firmaImageUrl }; break; }
        if (r.estado === 'sin-firma') {
          alert(`⚠️ ${candidato} tiene PIN pero no tiene una firma guardada en el catálogo.\n\nDebe subir su firma en "Mi Firma" antes de poder firmar con PIN.`);
          return;
        }
      }

      if (!firmante) {
        alert(
          '❌ PIN incorrecto.\n\nEste PIN no corresponde a ninguno de los firmantes autorizados ' +
          `de "${puesto}":\n\n• ${candidatos.join('\n• ')}`
        );
        return;
      }

      // Quién es el titular del puesto, para marcar el reemplazo cuando firma otro.
      const titular = contextoPuesto?.titular ?? reemplazoInfo?.reemplazandoA ?? '';
      const esReemplazo = !!titular && normalizarNombre(titular) !== normalizarNombre(firmante.nombre);
      const cargoFirmante = esReemplazo
        ? (contextoPuesto?.cargoReemplazos?.[firmante.nombre.toLowerCase().trim()]
           || reemplazoInfo?.cargoFirmante || '')
        : '';

      // Adjuntar la firma verificada al slot (mismo shape que una firma guardada de Cloudinary)
      handleFirmaUpdate(puesto, {
        nombre: firmante.nombre,
        firma: { url: firmante.url, provider: 'cloudinary', uploaded_at: toLocalISOString() },
        // 🔄 Si firma un reemplazo, guardar la misma metadata que en la firma normal
        ...(esReemplazo
          ? { esReemplazo: true, reemplazandoA: titular, cargoFirmante }
          : { esReemplazo: false, reemplazandoA: '', cargoFirmante: '' })
      });
      setPinInputByPuesto(prev => ({ ...prev, [puesto]: '' }));
      setPinOpenByPuesto(prev => ({ ...prev, [puesto]: false }));
      // La lista queda apuntando a quien realmente firmó.
      setPinFirmanteByPuesto(prev => ({ ...prev, [puesto]: firmante.nombre }));
    } catch (err) {
      console.error('Error al firmar con PIN:', err);
      alert('❌ Error al validar el PIN. Verifica la conexión.');
    } finally {
      setPinLoadingByPuesto(prev => ({ ...prev, [puesto]: false }));
    }
  };

  // 🔄 Cambiar el firmante de un slot desde la lista desplegable (titular ↔ reemplazo).
  // Guarda quién va a firmar y la metadata de reemplazo; si ya había una firma aplicada
  // se retira, porque la imagen pertenece a la persona anterior.
  const handleCambiarFirmante = (puesto, nuevoNombre, reemplazoInfo = null) => {
    setPinFirmanteByPuesto(prev => ({ ...prev, [puesto]: nuevoNombre }));
    setPinInputByPuesto(prev => ({ ...prev, [puesto]: '' }));

    const actual = firmasData[puesto] || {};
    const teniaFirma = !!(actual.firma?.url || actual.firma?.base64);

    handleFirmaUpdate(puesto, {
      ...actual,
      nombre: nuevoNombre,
      ...(teniaFirma ? { firma: null, fecha: '', hora: '', fechaHoraCapturada: false } : {}),
      ...(reemplazoInfo
        ? {
            esReemplazo: true,
            reemplazandoA: reemplazoInfo.reemplazandoA || '',
            cargoFirmante: reemplazoInfo.cargoFirmante || ''
          }
        : { esReemplazo: false, reemplazandoA: '', cargoFirmante: '' })
    });
  };

  // 🚫 Ocultar/mostrar una COLUMNA de tabla para este registro (se respeta en Ver/PDF/Excel)
  const toggleHiddenColumn = (elementIndex, colKey, checked) => {
    if (!colKey) return;
    setBodyData(prev => {
      const nb = [...prev];
      const el = { ...(nb[elementIndex] || {}) };
      const hc = { ...(el.hiddenColumns || {}) };
      if (checked) hc[colKey] = true; else delete hc[colKey];
      el.hiddenColumns = hc;
      nb[elementIndex] = el;
      return nb;
    });
    setHasUnsavedChanges(true);
  };

  // 🚫 Ocultar/mostrar una FILA de tabla para este registro (no sale en Ver/PDF/Excel)
  const toggleHiddenRow = (elementIndex, rowIndex, checked) => {
    setBodyData(prev => prev.map((el, i) => {
      if (i !== elementIndex) return el;
      const data = [...(el.data || [])];
      if (data[rowIndex]) data[rowIndex] = { ...data[rowIndex], _hiddenRow: checked };
      return { ...el, data };
    }));
    setHasUnsavedChanges(true);
  };

  // 🚫 Ocultar/mostrar un CAMPO de sección para este registro
  const toggleHiddenField = (elementIndex, fieldKey, checked) => {
    if (!fieldKey) return;
    setBodyData(prev => {
      const nb = [...prev];
      const el = { ...(nb[elementIndex] || {}) };
      const hf = { ...(el.hiddenFields || {}) };
      if (checked) hf[fieldKey] = true; else delete hf[fieldKey];
      el.hiddenFields = hf;
      nb[elementIndex] = el;
      return nb;
    });
    setHasUnsavedChanges(true);
  };

  // 🆕 FUNCIÓN PARA RECALCULAR TOTALES DE TODAS LAS FILAS
  const recalcularTodosLosTotales = useCallback(() => {
    // 🎯 Verificar si el formulario permite auto-suma
    const isAutoSumEnabled = shouldEnableAutoSum();
    
    if (!isAutoSumEnabled) {
      console.log('⛔ Auto-suma DESACTIVADO - No se recalculará nada');
      return;
    }
    
    console.log('🔄 Recalculando TODOS los totales...');
    
    setBodyData(prev => prev.map((element, elementIndex) => {
      if (element.type === 'table' && element.data && element.data.length > 0) {
        // 🎯 VERIFICAR SI ESTA TABLA TIENE COLUMNAS AUTO-SUMABLES (PESO O HORA)
        const primeraFila = element.data[0];
        const columnNames = Object.keys(primeraFila);
        const tieneAutoSuma = columnNames.some(key => {
          const k = key.toUpperCase();
          return k.includes('PESO') || k.includes('HORA');
        });
        
        // ⚠️ SOLO RECALCULAR SI LA TABLA TIENE COLUMNAS AUTO-SUMABLES
        if (!tieneAutoSuma) {
          console.log(`  ⏭️ Tabla ${elementIndex}: SIN columnas PESO/HORA - SALTANDO cálculo`);
          return element; // No modificar esta tabla
        }
        
        console.log(`  📊 Tabla ${elementIndex}: CON columnas sumables - Recalculando ${element.data.length} filas`);
        
        const updatedData = element.data.map((row, rowIndex) => {
          const updatedRow = { ...row };
          
          // Buscar TODAS las columnas TOTAL en esta fila
          const totalKeys = columnNames.filter(key => key.toUpperCase().includes('TOTAL'));
          
          if (totalKeys.length > 0) {
            totalKeys.forEach(totalKey => {
              const totalUpper = totalKey.toUpperCase();
              const isTotalHoras = totalUpper.includes('HORA');
              const isTotalPeso = totalUpper.includes('PESO') || !isTotalHoras; // Default a PESO
              
              let total = 0;
              const valuesSummed = []; // 🔧 Para tracking
              
              columnNames.forEach(key => {
                const keyUpper = key.toUpperCase();
                const isTotalColumn = keyUpper.includes('TOTAL');
                
                // Evitar sumar totales entre sí, y filtrar según el tipo de total
                if (!isTotalColumn && ((isTotalPeso && keyUpper.includes('PESO')) || (isTotalHoras && keyUpper.includes('HORA')))) {
                  // Excluir promedios u otras métricas que no se suman
                  if (!keyUpper.includes('PROMEDIO') && !keyUpper.includes('INICIO') && !keyUpper.includes('FIN') && !keyUpper.includes('NETO') && !keyUpper.includes('BRUTO')) {
                    const cellValue = String(updatedRow[key] || '').trim();
                    // Evitar sumar horas en formato HH:MM (que parseFloat convierte a número)
                    if (!cellValue.includes(':')) {
                      const numValue = Number.parseFloat(cellValue);
                      if (!Number.isNaN(numValue) && cellValue !== '') {
                        total += numValue;
                        valuesSummed.push(`${key}=${numValue}`);
                      }
                    }
                  }
                }
              });
              
              if (valuesSummed.length > 0) {
                console.log(`    ✅ Fila ${rowIndex + 1}: ${totalKey} = ${total.toFixed(2)} (${valuesSummed.join(', ')})`);
              } else {
                console.log(`    ⚠️ Fila ${rowIndex + 1}: Sin valores para sumar en ${totalKey}`);
              }
              updatedRow[totalKey] = total.toFixed(2);
            });
          }
          
          return updatedRow;
        });
        
        return { ...element, data: updatedData };
      }
      return element;
    }));
  }, [shouldEnableAutoSum]);

  // Función para toggle de secciones del acordeón
  const toggleSection = (sectionName) => {
    setExpandedSections(prev => ({
      ...prev,
      [sectionName]: !prev[sectionName]
    }));
  };

  // 📜 Handler de scroll para revisión de documento antes de firmar
  const handleDocumentReviewScroll = (e) => {
    const { scrollTop, scrollHeight, clientHeight } = e.target;
    // Considerar "revisado" cuando el usuario ha llegado al 90% del scroll
    if (scrollTop + clientHeight >= scrollHeight - 30) {
      setHasReviewedDocument(true);
    }
  };

  // Toggle para elementos del body (tablas y secciones)
  const toggleBodySection = (elementIndex) => {
    setExpandedSections(prev => ({
      ...prev,
      [`body_${elementIndex}`]: !prev[`body_${elementIndex}`]
    }));
  };

  // 📋 Función para copiar al portapapeles
  const copyToClipboard = async (text, event) => {
    try {
      await navigator.clipboard.writeText(String(text || ''));
      
      // Feedback visual en el botón
      if (event && event.currentTarget) {
        const btn = event.currentTarget;
        const originalContent = btn.innerHTML;
        btn.innerHTML = '✓';
        btn.style.backgroundColor = '#10b981';
        btn.style.transform = 'scale(1.1)';
        
        setTimeout(() => {
          btn.innerHTML = originalContent;
          btn.style.backgroundColor = '';
          btn.style.transform = '';
        }, 1000);
      }
    } catch (err) {
      console.error('Error al copiar:', err);
      // Fallback para navegadores viejos
      try {
        const textArea = document.createElement('textarea');
        textArea.value = text || '';
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        textArea.remove();
      } catch (fallbackErr) {
        console.error('Error en fallback:', fallbackErr);
      }
    }
  };

  // Función para salir con confirmación si hay cambios sin guardar
  const handleSafeExit = (callback) => {
    if (hasUnsavedChanges && !id) {
      const confirmExit = window.confirm(
        '⚠️ Tienes cambios sin guardar.\n\nSe creará un respaldo local en el navegador (no en el servidor).\n\n¿Estás seguro de que quieres salir?'
      );
      if (confirmExit) {
        console.log('🚪 [EXIT] Usuario confirmó salir, guardando respaldo local...');
        saveToLocalStorage(); // Guardar respaldo local antes de salir
        callback();
      }
    } else {
      callback();
    }
  };

  /**
   * Vuelve a una pestaña que quedó abierta mientras se estaba en el selector
   * de plantillas (después de "Cambiar Plantilla" o "Nueva Pestaña").
   */
  const volverAPestana = (index) => {
    const tab = openTabs[index];
    if (!tab) return;

    if (index === activeTabIndex) {
      // Es la misma pestaña que se estaba llenando: solo hay que volver a
      // mostrarla con lo que tenía.
      setSelectedTemplate(tab.template);
      setHeaderData(tab.headerData || {});
      setBodyData(tab.bodyData || []);
      setFirmasData(tab.firmasData || {});
      setLotesConfirmados(tab.lotesConfirmados || false);
      setSelectedLotes(tab.selectedLotes || []);
      setCurrentDraftId(tab.draftId || null);
      return;
    }

    switchToTab(index);
  };

  const handleChangeTemplate = () => {
    // Cambiar de plantilla NO borra lo que ya se llenó: la pestaña actual queda
    // abierta con sus datos y se vuelve al selector. Desde ahí se abre otra
    // plantilla en una pestaña nueva, o se regresa a la que estaba.
    // Antes esto cerraba la pestaña (y el respaldo local nunca se recuperaba),
    // así que el operario veía "desaparecer" todo lo escrito.
    const tieneDatos = hayAlgoCargado();

    setOpenTabs(prev => {
      let tabs = prev.map((tab, i) => {
        if (i !== activeTabIndex) return tab;
        return {
          ...tab,
          headerData,
          bodyData,
          firmasData,
          hasUnsavedChanges,
          lotesConfirmados,
          selectedLotes,
          apiDetailsData,
          apiMovimientoData,
          draftId: currentDraftId
        };
      });

      // Una pestaña vacía no vale la pena dejarla abierta.
      if (!tieneDatos) tabs = tabs.filter((_, i) => i !== activeTabIndex);

      if (tabs.length > 0) {
        localStorage.setItem(TABS_PERSISTENCE_KEY, JSON.stringify({
          tabs,
          activeIdx: Math.min(activeTabIndex, tabs.length - 1),
          usuario: usuarioDeLaSesion(),
          nextId: nextTabId
        }));
      } else {
        localStorage.removeItem(TABS_PERSISTENCE_KEY);
      }

      return tabs;
    });

    setSelectedTemplate(null);
    setSelectedLotes([]);
    setLotesConfirmados(false);
    setCurrentDraftId(null);
  };

  const handleCancelEdit = () => {
    handleSafeExit(() => navigate('/historial'));
  };

  // Autoguardado LOCAL (solo localStorage, NO guarda en base de datos)
  const saveToLocalStorage = () => {
    if (!selectedTemplate || id) return; 
    // 🛡️ No autoguardar si hay un guardado real en curso
    if (isSavingRef.current || isDraftSavingRef.current) {
      console.log('🔄 [AUTO-LOCAL] Saltando autoguardado: hay un guardado en curso');
      return;
    }
    
    try {
      // Firmas con su imagen (URL); sin base64 para no reventar la cuota del navegador
      const autosaveData = {
        templateID: selectedTemplate.templateID,
        headerData,
        bodyData,
        firmasData: firmasParaGuardar(firmasData, { permitirBase64: false }),
        timestamp: new Date().toISOString()
      };

      const key = `${AUTOSAVE_KEY_PREFIX}${selectedTemplate.templateID}`;
      const dataString = JSON.stringify(autosaveData);
      
      // Verificar tamaño antes de guardar
      const sizeInMB = new Blob([dataString]).size / (1024 * 1024);
      console.log(`🔄 [AUTO-LOCAL] Autoguardado local (${sizeInMB.toFixed(2)} MB) - solo en navegador, NO en servidor`);
      
      if (sizeInMB > 4) {
        console.warn('🔄 [AUTO-LOCAL] ⚠️ Datos muy grandes, limpiando autosaves antiguos...');
        cleanOldAutosaves();
      }
      
      localStorage.setItem(key, dataString);
      setAutoSaveStatus('local-saved');
      console.log('🔄 [AUTO-LOCAL] ✅ Guardado local exitoso (NO es guardado en servidor)');
      setTimeout(() => setAutoSaveStatus(''), 2000);
      
    } catch (error) {
      console.error('❌ Error al autoguardar:', error);
      
      if (error.name === 'QuotaExceededError') {
        console.warn('🗑️ localStorage lleno, limpiando datos antiguos...');
        cleanOldAutosaves();
        
        // Intentar guardar nuevamente después de limpiar
        try {
          const key = `${AUTOSAVE_KEY_PREFIX}${selectedTemplate.templateID}`;
          const autosaveData = {
            templateID: selectedTemplate.templateID,
            headerData,
            bodyData,
            firmasData: firmasParaGuardar(firmasData, { permitirBase64: false }),
            timestamp: new Date().toISOString()
          };
          localStorage.setItem(key, JSON.stringify(autosaveData));
          setAutoSaveStatus('local-saved');
          console.log('🔄 [AUTO-LOCAL] ✅ Guardado local exitoso después de limpiar');
        } catch (retryError) {
          console.error('🔄 [AUTO-LOCAL] ❌ No se pudo autoguardar incluso después de limpiar:', retryError);
          setAutoSaveStatus('error');
        }
      } else {
        setAutoSaveStatus('error');
      }
    }
  };

  // Función para limpiar autosaves antiguos
  const cleanOldAutosaves = () => {
    try {
      const keysToRemove = [];
      
      // Buscar todas las claves de autosave
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(AUTOSAVE_KEY_PREFIX)) {
          try {
            const data = JSON.parse(localStorage.getItem(key));
            const timestamp = new Date(data.timestamp);
            const now = new Date();
            const hoursDiff = (now - timestamp) / (1000 * 60 * 60);
            
            // Eliminar autosaves de más de 24 horas
            if (hoursDiff > 24) {
              keysToRemove.push(key);
            }
          } catch (e) {
            // Si no se puede parsear, eliminar
            keysToRemove.push(key);
          }
        }
      }
      
      // Eliminar claves antiguas
      keysToRemove.forEach(key => {
        localStorage.removeItem(key);
        console.log(`🗑️ Eliminado autosave antiguo: ${key}`);
      });
      
      console.log(`✅ Limpieza completada. Eliminados ${keysToRemove.length} autosaves antiguos.`);
      
    } catch (error) {
      console.error('❌ Error al limpiar autosaves:', error);
    }
  };

  // Autoguardado periódico LOCAL (solo localStorage, cada 30s)
  useEffect(() => {
    if (!selectedTemplate || !hasUnsavedChanges) return;
    console.log('🔄 [AUTO-LOCAL] Timer de autoguardado local activado (cada 30s)');
    const autoSaveInterval = setInterval(() => {
      setAutoSaveStatus('saving');
      saveToLocalStorage();
    }, AUTOSAVE_INTERVAL);
    return () => {
      console.log('🔄 [AUTO-LOCAL] Timer de autoguardado local desactivado');
      clearInterval(autoSaveInterval);
    };
  }, [selectedTemplate, hasUnsavedChanges, headerData, bodyData, firmasData]);

  // Guardar antes de salir de la página o navegar
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (hasUnsavedChanges && selectedTemplate && !id) {
        console.log('🔄 [AUTO-LOCAL] beforeunload: Guardando respaldo local antes de salir');
        saveToLocalStorage();
        e.preventDefault();
        e.returnValue = '';
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden && hasUnsavedChanges && selectedTemplate && !id) {
        console.log('🔄 [AUTO-LOCAL] visibilitychange: Pestaña oculta, guardando respaldo local');
        saveToLocalStorage();
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      // Guardar al desmontar el componente
      if (hasUnsavedChanges && selectedTemplate && !id) {
        console.log('🔄 [AUTO-LOCAL] cleanup/unmount: Guardando respaldo local');
        saveToLocalStorage();
      }
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [hasUnsavedChanges, selectedTemplate, id, headerData, bodyData, firmasData]);

  const handleHeaderChangeWithAutoSave = useCallback((label, value) => {
    setHeaderData((prev) => {
      const nextData = { ...prev, [label]: value };
      
      if (selectedTemplate && selectedTemplate.headerFields) {
        const fieldConfig = selectedTemplate.headerFields.find(f => f.label === label);
        if (fieldConfig && fieldConfig.type === 'date' && fieldConfig.autoGenerarLote && value) {
          try {
            const [year, month, day] = value.split('-');
            if (year && month && day) {
              const yy = year.slice(-2);
              const generatedLote = `${yy}${month}${day}`;
              const loteField = selectedTemplate.headerFields.find(
                f => f.type === 'text' && f.label.toLowerCase().includes('lote') && !f.label.toLowerCase().includes('entrante')
              );
              if (loteField) {
                nextData[loteField.label] = generatedLote;
              }
            }
          } catch (error) {
            console.error('Error auto-generando lote:', error);
          }
        }
      }
      return nextData;
    });
    setHasUnsavedChanges(true);
  }, [selectedTemplate]);
  
  const handleSectionFieldChangeWithAutoSave = useCallback((elementIndex, fieldLabel, value) => {
    setBodyData(prev => prev.map((element, index) => {
      if (index !== elementIndex) return element;
      const updatedData = { ...element.data, [fieldLabel]: value };
      
      // 🧮 Recalcular campos tipo "formula", "calculated" y "percentage" en esta sección (múltiples pasadas para cascada)
      const sectionTemplate = selectedTemplate?.bodyElements?.[elementIndex];
      if (sectionTemplate?.fields) {
        // Necesitamos crossData para que la fórmula acceda a todas las secciones/tablas
        const newBodyData = [...prev];
        newBodyData[elementIndex] = { ...newBodyData[elementIndex], data: updatedData };
        const crossData = mergeCrossTableRow({}, 0, newBodyData);
        // Mezclamos updatedData encima de crossData para tener los valores más recientes
        const mergedRowData = { ...crossData, ...updatedData };
        
        for (let pass = 0; pass < 3; pass++) {
          sectionTemplate.fields.forEach(field => {
            if ((field.type === 'formula' || field.type === 'calculated') && field.formula) {
              const result = evaluarFormula(field.formula, mergedRowData, [], 0);
              if (result !== "") {
                updatedData[field.label] = result;
                mergedRowData[field.label] = result; // Actualizar contexto para cascada
                if (pass === 0) console.log(`🧮 [section-formula] ${field.label} = ${result}`);
              }
            } else if (field.type === 'percentage' && field.formula) {
              const rawResult = evaluarFormula(field.formula, mergedRowData, [], 0);
              if (rawResult && rawResult !== 'ERR' && rawResult !== '⚠️') {
                const numVal = Number.parseFloat(rawResult);
                const percentVal = Number.isNaN(numVal) ? '0.00' : (numVal * 100).toFixed(2);
                updatedData[field.label] = percentVal;
                mergedRowData[field.label] = percentVal; // Actualizar contexto para cascada
                if (pass === 0) console.log(`📊 [section-percentage] ${field.label} = ${percentVal}%`);
              }
            }
          });
        }
      }
      
      return { ...element, data: updatedData };
    }));
    setHasUnsavedChanges(true);
  }, [selectedTemplate]);

  // 🎯 APLICAR VALOR A TODAS LAS FILAS de una columna (para selects, checkboxes, etc.)
  const applyValueToAllRows = useCallback((elementIndex, columnLabel, value, fieldLabel = null) => {
    if (!columnLabel) return;
    // Sentinel "__VACIAR__" → limpiar la columna (poner vacío)
    const realValue = value === '__VACIAR__' ? '' : value;
    setBodyData(prev => prev.map((element, index) => {
      if (index !== elementIndex) return element;
      
      if (fieldLabel) {
        // Tabla dentro de sección
        const sectionTemplate = selectedTemplate?.bodyElements?.[elementIndex];
        const sectionField = sectionTemplate?.fields?.find(f => f.label === fieldLabel);
        const secPredRows = sectionField?.predefinedRows || [];
        const secPLen = secPredRows.length;
        const updatedData = { ...element.data };
        if (!Array.isArray(updatedData[fieldLabel])) return element;
        updatedData[fieldLabel] = updatedData[fieldLabel].map((row, rowIdx) => {
          if (row?._deleted) return row;
          if (secPLen > 0) {
            const predVal = secPredRows[rowIdx % secPLen]?.[columnLabel];
            if (predVal !== undefined && predVal !== '' && predVal !== null) return row;
          }
          return { ...row, [columnLabel]: realValue };
        });
        return { ...element, data: updatedData };
      } else {
        // Tabla standalone
        const tableTemplate = selectedTemplate?.bodyElements?.[elementIndex];
        const predRows = tableTemplate?.predefinedRows || [];
        const pLen = predRows.length;
        const updatedRows = (element.data || []).map((row, rowIdx) => {
          if (row?._deleted) return row;
          if (pLen > 0) {
            const predVal = predRows[rowIdx % pLen]?.[columnLabel];
            if (predVal !== undefined && predVal !== '' && predVal !== null) return row;
          }
          return { ...row, [columnLabel]: realValue };
        });
        // Recalcular fórmulas en todas las filas
        // tableTemplate already computed above
        if (tableTemplate?.columns) {
          updatedRows.forEach((row, rIndex) => {
            if (row?._deleted) return;
            for (let pass = 0; pass < 2; pass++) {
              tableTemplate.columns.forEach((col, ci) => {
                const ck = col.label || col.id || col.name;
                if ((col.type === 'formula' || col.type === 'calculated') && col.formula) {
                  const rowAlias = buildGroupedRowAlias(row, tableTemplate.columns, ci);
                  const result = evaluarFormula(col.formula, rowAlias, updatedRows, rIndex);
                  if (result !== '') row[ck] = result;
                } else if (col.type === 'percentage' && col.formula) {
                  const rowAlias = buildGroupedRowAlias(row, tableTemplate.columns, ci);
                  const raw = evaluarFormula(col.formula, rowAlias, updatedRows, rIndex);
                  if (raw && raw !== 'ERR' && raw !== '⚠️') {
                    const n = Number.parseFloat(raw);
                    row[ck] = Number.isNaN(n) ? '0.00' : (n * 100).toFixed(2);
                  }
                }
              });
            }
          });
        }
        return { ...element, data: updatedRows };
      }
    }));
    setHasUnsavedChanges(true);
  }, [selectedTemplate]);

  // 🐟📦 Aplica un valor a un rango de filas (fromRow..toRow, ambos inclusive, 0-based)
  const applyValueToRowRange = useCallback((elementIndex, columnLabel, value, fromRow, toRow) => {
    if (!columnLabel || value === undefined) return;
    setBodyData(prev => prev.map((element, index) => {
      if (index !== elementIndex) return element;
      const updatedRows = (element.data || []).map((row, rowIdx) => {
        if (row?._deleted) return row;
        if (rowIdx < fromRow || rowIdx > toRow) return row;
        return { ...row, [columnLabel]: value };
      });
      return { ...element, data: updatedRows };
    }));
    setHasUnsavedChanges(true);
  }, []);

  // 🔄 RESTAURAR FILAS PREDEFINIDAS de una tabla (cuando se eliminaron todas)
  const restoreTableRows = (elementIndex) => {
    const tableTemplate = selectedTemplate?.bodyElements?.[elementIndex];
    if (!tableTemplate) return;
    const predefined = tableTemplate.predefinedRows || [];
    const columns = tableTemplate.columns || [];

    // Construir mapa de claves deduplicadas
    const seenLbls = new Map();
    columns.forEach((col, ci) => {
      const lbl = col.label || col.header || col.id || col.name || `col_${ci}`;
      if (!seenLbls.has(lbl)) seenLbls.set(lbl, []);
      seenLbls.get(lbl).push(ci);
    });
    const dedupKey = (col, ci) => {
      const lbl = col.label || col.header || col.id || col.name || `col_${ci}`;
      return seenLbls.get(lbl).length > 1 ? `${lbl}_col${ci}` : lbl;
    };

    let newRows;
    if (predefined.length > 0) {
      newRows = predefined.map(pRow => {
        const newRow = {};
        columns.forEach((col, ci) => {
          const plainKey = col.label || col.header || col.name || col.id;
          const colKey = dedupKey(col, ci);
          newRow[colKey] = pRow[plainKey] || pRow[colKey] || '';
        });
        return newRow;
      });
    } else {
      const numRows = tableTemplate.defaultRows || 3;
      newRows = Array.from({ length: numRows }, () => {
        const newRow = {};
        columns.forEach((col, ci) => {
          newRow[dedupKey(col, ci)] = '';
        });
        return newRow;
      });
    }
    setBodyData(prev => prev.map((element, index) => {
      if (index !== elementIndex) return element;
      return { ...element, data: newRows };
    }));
    setHasUnsavedChanges(true);
  };

  // 🧹 LIMPIAR CONTENIDO DE UNA FILA sin eliminarla (preserva predefinedRows y orden)
  const clearRowContent = useCallback((elementIndex, rowIndex) => {
    setBodyData(prev => prev.map((element, index) => {
      if (index !== elementIndex) return element;
      const tableTemplate = selectedTemplate?.bodyElements?.[elementIndex];
      const predefined = tableTemplate?.predefinedRows || [];
      const pLen = predefined.length;
      const pRowIndex = pLen > 0 ? rowIndex % pLen : -1;
      const pRow = pLen > 0 ? predefined[pRowIndex] : null;

      const updatedData = [...(element.data || [])];
      const row = { ...updatedData[rowIndex] };
      // Limpiar solo las celdas editables (no predefinidas, no _deleted, no fórmulas)
      (tableTemplate?.columns || []).forEach(col => {
        const colKey = col.label || col.header || col.name || col.id;
        const colType = (col.type || '').toLowerCase();
        const isFormula = colType === 'formula' || colType === 'calculated' || colType === 'percentage';
        // Si es una celda predefinida (tiene valor fijo en el patrón), no limpiar
        const isPredefined = pRow && pRow[colKey];
        if (!isFormula && !isPredefined) {
          row[colKey] = '';
        }
      });
      updatedData[rowIndex] = row;
      return { ...element, data: updatedData };
    }));
    setHasUnsavedChanges(true);
  }, [selectedTemplate]);
  
  const handleTableFieldChangeWithAutoSave = useCallback((elementIndex, rowIndex, columnLabel, value) => {
    // Validar que columnLabel no sea undefined o null
    if (!columnLabel) {
      return;
    }
    
    setBodyData(prev => prev.map((element, index) => {
      if (index === elementIndex) {
        const tableTemplate = selectedTemplate?.bodyElements?.[elementIndex];
        
        // � Construir mapa de claves deduplicadas (igual que _columnNameMap)
        const cols = tableTemplate?.columns || [];
        const seenLbls = new Map();
        cols.forEach((col, ci) => {
          const lbl = col.label || col.header || col.id || col.name || `col_${ci}`;
          if (!seenLbls.has(lbl)) seenLbls.set(lbl, []);
          seenLbls.get(lbl).push(ci);
        });
        const colKeyMap = new Map();
        cols.forEach((col, ci) => {
          const lbl = col.label || col.header || col.id || col.name || `col_${ci}`;
          colKeyMap.set(ci, seenLbls.get(lbl).length > 1 ? `${lbl}_col${ci}` : lbl);
        });
        
        // 🔥 PRIMERO: Construir las filas con el valor editado
        let baseRow = { ...(element.data[rowIndex] || {}) };

        if (value && typeof value === 'object' && value.isProductUpdate) {
          // Autocompletado bidireccional desde ProductoAutocomplete
          baseRow[columnLabel] = value.selectedValue;
          
          // Actualizar la otra columna (código o nombre). Manda lo elegido en la
          // plantilla ("Búsqueda de producto"); si no se configuró nada, se
          // deduce del nombre: CODIGO recibe el código y PRODUCTO/MATERIAL/
          // INSUMO/EMPAQUE reciben el nombre. Nota: "MATERIAL" (con L) no
          // coincide con "MATERIA PRIMA", así que no afecta la tabla CONTROL.
          cols.forEach((col, ci) => {
            const colKey = colKeyMap.get(ci);
            const destino = destinoColumnaProducto(col, colKey);

            if (destino === 'codigo' && value.codigoErp !== undefined) {
              baseRow[colKey] = value.codigoErp;
            } else if (destino === 'nombre' && value.nombreProducto !== undefined) {
              baseRow[colKey] = value.nombreProducto;
            }
          });
        } else {
          baseRow[columnLabel] = value;
        }

        // 🆕 AUTO-RELLENO POR apiMap: si la columna que cambió tiene apiMap y hay datos en apiDetailsData,
        // buscar el registro coincidente y rellenar automáticamente el resto de columnas apiMap de la fila.
        const changedColTemplate = cols.find((col, ci) => colKeyMap.get(ci) === columnLabel || col.label === columnLabel);
        if (changedColTemplate?.apiMap && apiDetailsData.length > 0) {
          // Buscar en apiDetailsData el detalle cuyo campo apiMap coincide con el valor seleccionado
          const matchedDetail = apiDetailsData.find(detail => {
            const detVal = detail.hasOwnProperty(changedColTemplate.apiMap)
              ? detail[changedColTemplate.apiMap]
              : detail['_' + changedColTemplate.apiMap];
            return detVal !== undefined && detVal !== null && String(detVal) === String(value);
          });

          if (matchedDetail) {
            // Rellenar todas las demás columnas de la fila que tengan apiMap
            cols.forEach((col, ci) => {
              if (!col.apiMap || col.apiMap === changedColTemplate.apiMap) return;
              const colKey = colKeyMap.get(ci);
              const detVal = matchedDetail.hasOwnProperty(col.apiMap)
                ? matchedDetail[col.apiMap]
                : matchedDetail.hasOwnProperty('_' + col.apiMap)
                  ? matchedDetail['_' + col.apiMap]
                  : undefined;
              if (detVal !== undefined && detVal !== null && detVal !== '') {
                baseRow[colKey] = String(detVal);
              }
            });
          }
        }

        let updatedRows = element.data.map((row, rIndex) => {
          if (rIndex === rowIndex) {
            return baseRow;
          }
          return row;
        });
        
        // 🔥 PASO 1: Calcular fórmulas en TODAS las filas (por si referencian otras filas)
        // Hacer MÚLTIPLES PASADAS para resolver dependencias en cascada (ej: d=a+b, luego e=c*d)
        const MAX_FORMULA_PASSES = 3;
        // 🔍 DEBUG: Ver columnas y fórmulas del template
        if (tableTemplate?.columns) {
          console.log('🔍 DEBUG COLUMNAS:', tableTemplate.columns.map((c, i) => ({
            i, label: c.label, type: c.type, formula: c.formula || '(none)'
          })));
        }
        for (let pass = 0; pass < MAX_FORMULA_PASSES; pass++) {
        updatedRows = updatedRows.map((row, rIndex) => {
          const updatedRow = { ...row };
          
          // PASO 1a: Calcular columnas "calculated" con formula (TODOS los templates)
          if (tableTemplate?.columns) {
            tableTemplate.columns.forEach((col, ci) => {
              const ct = (col.type || '').toLowerCase();
              if (ct === 'calculated' && col.formula) {
                const cellKey = colKeyMap.get(ci) || col.label || col.id || col.name;
                const plainLabel = col.label || col.header || col.name || '';
                const rowAlias = buildGroupedRowAlias(updatedRow, tableTemplate.columns, ci);
                const result = calcularFormulaDinamica(col.formula, rowAlias, updatedRows, rIndex);
                if (result !== "") {
                  updatedRow[cellKey] = result;
                  if (plainLabel && plainLabel !== cellKey) updatedRow[plainLabel] = result;
                }
              }
            });
          }

          // PASO 1b: Calcular columnas tipo "formula" para TODOS los templates
          if (tableTemplate?.columns) {
            tableTemplate.columns.forEach((col, ci) => {
              const ct = (col.type || '').toLowerCase();
              if (ct === 'formula' && col.formula) {
                const cellKey = colKeyMap.get(ci) || col.label || col.id || col.name;
                const plainLabel = col.label || col.header || col.name || '';
                const rowAlias = buildGroupedRowAlias(updatedRow, tableTemplate.columns, ci);
                const result = evaluarFormula(col.formula, rowAlias, updatedRows, rIndex);
                if (result !== "") {
                  updatedRow[cellKey] = result;
                  if (plainLabel && plainLabel !== cellKey) updatedRow[plainLabel] = result;
                }
              }
            });
          }

          // PASO 1c: Calcular columnas tipo "percentage" (porcentaje)
          if (tableTemplate?.columns) {
            tableTemplate.columns.forEach((col, ci) => {
              const ct = (col.type || '').toLowerCase();
              if (ct === 'percentage' && col.formula) {
                const cellKey = colKeyMap.get(ci) || col.label || col.id || col.name;
                const plainLabel = col.label || col.header || col.name || '';
                const rowAlias = buildGroupedRowAlias(updatedRow, tableTemplate.columns, ci);
                const rawResult = evaluarFormula(col.formula, rowAlias, updatedRows, rIndex);
                if (rawResult !== "" && rawResult !== "ERR" && rawResult !== "⚠️") {
                  const numVal = Number.parseFloat(rawResult);
                  const percentVal = Number.isNaN(numVal) ? "0.00" : (numVal * 100).toFixed(2);
                  updatedRow[cellKey] = percentVal;
                  if (plainLabel && plainLabel !== cellKey) updatedRow[plainLabel] = percentVal;
                }
              }
            });
          }
          
          return updatedRow;
        });
        } // fin de pasadas múltiples

        // Obtener la fila editada para el resto de la lógica
        const editedRow = updatedRows[rowIndex];

        // 🎯 PASO 2: Auto-suma por nombre PESO/TOTAL (solo para formularios 15 tinas u otros marcados)
        const isAutoSumEnabled = shouldEnableAutoSum();
            

            
        // ⛔ SI AUTO-SUMA ESTÁ DESACTIVADO, RETORNAR
        if (!isAutoSumEnabled) {

          return { ...element, data: updatedRows };
        }
            
        // 🎯 VERIFICAR SI ESTA TABLA TIENE COLUMNAS AUTO-SUMABLES (en la plantilla, NO en el row)
        const tieneAutoSuma = tableTemplate?.columns?.some(col => {
          const colId = (col.id || col.name || '').toUpperCase();
          const colLabel = (col.label || col.header || '').toUpperCase();
          return colId.includes('PESO') || colLabel.includes('PESO') || colId.includes('HORA') || colLabel.includes('HORA');
        }) || false;
            
        console.log(`      📊 ¿Tabla tiene columnas sumables? ${tieneAutoSuma ? '✅ SÍ' : '⛔ NO'}`);
            
        // ⚠️ SOLO CALCULAR TOTAL SI LA TABLA TIENE COLUMNAS SUMABLES
        if (tieneAutoSuma) {
          // 🔢 CALCULAR TOTALES AUTOMÁTICAMENTE
          const allKeys = Object.keys(editedRow);
          const totalKeys = allKeys.filter(key => key.toUpperCase().includes('TOTAL'));
              
          if (totalKeys.length > 0) {
            totalKeys.forEach(totalKey => {
              const totalUpper = totalKey.toUpperCase();
              const isTotalHoras = totalUpper.includes('HORA');
              const isTotalPeso = totalUpper.includes('PESO') || !isTotalHoras; // Default a PESO
              
              let total = 0;
              console.log(`      🧮 Calculando total para columna: "${totalKey}"`);
                  
              allKeys.forEach(key => {
                const keyUpper = key.toUpperCase();
                const isTotalColumn = keyUpper.includes('TOTAL');
                
                if (!isTotalColumn && ((isTotalPeso && keyUpper.includes('PESO')) || (isTotalHoras && keyUpper.includes('HORA')))) {
                  if (!keyUpper.includes('PROMEDIO') && !keyUpper.includes('INICIO') && !keyUpper.includes('FIN') && !keyUpper.includes('NETO') && !keyUpper.includes('BRUTO')) {
                    const cellValue = String(editedRow[key] || '').trim();
                    // Evitar sumar horas en formato HH:MM
                    if (!cellValue.includes(':')) {
                      const numValue = Number.parseFloat(cellValue);
                      if (!Number.isNaN(numValue) && cellValue !== '') {
                        total += numValue;
                        console.log(`         ➕ ${key} = ${numValue}`);
                      }
                    }
                  }
                }
              });
                  
              // Actualizar el total
              console.log(`      ✅ TOTAL CALCULADO: ${total.toFixed(2)}`);
              editedRow[totalKey] = total.toFixed(2);
            });
            updatedRows[rowIndex] = editedRow;
          } else {
            console.log(`      ⚠️ No se encontró columna TOTAL`);
          }
        }

        return { ...element, data: updatedRows };
      }
      return element;
    }));
    setHasUnsavedChanges(true);
  }, [selectedTemplate, shouldEnableAutoSum, apiDetailsData]);

  /**
   * 📦 Cambio en una celda de inventario / producción.
   * Se apoya en handleTableFieldChangeWithAutoSave para NO perder nada de lo que
   * ya hace una celda normal (recalcular fórmulas encadenadas, respetar filas
   * predefinidas, marcar cambios sin guardar) y encima escribe los valores
   * derivados: producto, código y clasificación de lo que se acaba de elegir.
   */
  const handleInventarioCellChange = useCallback((elementIndex, rowIndex, cellName, value, col, rowActual) => {
    handleTableFieldChangeWithAutoSave(elementIndex, rowIndex, cellName, value);
    if (!value) return;

    const cols = selectedTemplate?.bodyElements?.[elementIndex]?.columns || [];
    const filaSimulada = { ...(rowActual || {}), [cellName]: value };
    const derivados = autocompletarDesdeFila(cols, filaSimulada, invDatos, col);

    Object.entries(derivados).forEach(([clave, val]) => {
      if (clave === cellName || val === undefined || val === null || val === '') return;
      handleTableFieldChangeWithAutoSave(elementIndex, rowIndex, clave, String(val));
    });
  }, [selectedTemplate, invDatos, handleTableFieldChangeWithAutoSave]);

  /**
   * Claves de fila que rellena la API por código en una tabla.
   * El sufijo _colN se calcula igual que en handleTableFieldChangeWithAutoSave
   * para que las etiquetas repetidas apunten a la misma celda.
   *
   * @returns {{triggerKey: string|null, keyDe: (ci:number)=>string, derivadas: string[]}}
   *   derivadas = columnas que la API llena sola (peso, clasificación, …); las
   *   columnas de escritura libre no entran porque las teclea el operario.
   */
  const clavesApiPorCodigo = (tableTemplate) => {
    const cols = tableTemplate?.columns || [];
    const idxPorEtiqueta = new Map();
    const etiquetaDe = (col, ci) => col?.label || col?.header || col?.id || col?.name || `col_${ci}`;
    cols.forEach((col, ci) => {
      const lbl = etiquetaDe(col, ci);
      if (!idxPorEtiqueta.has(lbl)) idxPorEtiqueta.set(lbl, []);
      idxPorEtiqueta.get(lbl).push(ci);
    });
    const keyDe = (ci) => {
      const lbl = etiquetaDe(cols[ci], ci);
      return idxPorEtiqueta.get(lbl).length > 1 ? `${lbl}_col${ci}` : lbl;
    };
    const triggerIdx = cols.findIndex(c => c.label === tableTemplate?.apiCodigoTriggerCol);
    return {
      triggerKey: triggerIdx >= 0 ? keyDe(triggerIdx) : null,
      keyDe,
      derivadas: cols
        .map((c, ci) => (c?.apiCodigo && !c.campoLibre && ci !== triggerIdx)
          ? { key: keyDe(ci), label: etiquetaDe(c, ci), ci }
          : null)
        .filter(Boolean),
    };
  };

  /**
   * 🧹 Borra de una fila todo lo que había traído la API por código.
   *
   * Sin esto, cambiar o borrar el código deja el peso y la clasificación del
   * código ANTERIOR pegados a la fila: se guarda un formulario donde el código
   * dice una cosa y las libras dicen otra (lo que se vio en el PD-04 con una
   * fila de 52 lb que no correspondía a ese código).
   *
   * @param {string} [opts.codigoABorrar] si se pasa, borra además la celda del
   *   código y cualquier otra celda de la fila con ese mismo valor.
   */
  const limpiarDerivadosApiPorCodigo = (elementIndex, rowIndex, tableTemplate, { codigoABorrar = null } = {}) => {
    const { triggerKey, derivadas } = clavesApiPorCodigo(tableTemplate);
    // Una misma columna puede estar guardada con la etiqueta pelada o con el
    // sufijo _colN (filas de formularios viejos), así que se borran ambas.
    const aBorrar = ['_apiCodigoDe'];
    derivadas.forEach(d => aBorrar.push(d.key, d.label, `${d.label}_col${d.ci}`));
    // ⚠️ _apiCodigoId marca que la fila vino de la API y es lo que mantiene sus
    // celdas bloqueadas. Solo se borra cuando se quita el código entero: si se
    // borrara mientras el operario reescribe el código, la fila pasaría de
    // bloqueada a editable en pleno tipeo, se repintaría y se perdería el foco.
    // Con el código nuevo lo pisa la propia búsqueda.
    if (codigoABorrar) {
      aBorrar.push('_apiCodigoId');
      if (triggerKey) aBorrar.push(triggerKey);
    }
    const codigoNorm = codigoABorrar ? String(codigoABorrar).trim().toLowerCase() : null;

    setBodyData(prev => {
      const el = prev[elementIndex];
      const filaOriginal = el?.data?.[rowIndex];
      if (!filaOriginal) return prev;

      const fila = { ...filaOriginal };
      let cambio = false;
      const borrar = (k) => {
        if (String(fila[k] ?? '') === '') return;
        fila[k] = '';
        cambio = true;
      };
      aBorrar.forEach(k => {
        if (Object.prototype.hasOwnProperty.call(fila, k)) borrar(k);
      });
      if (codigoNorm) {
        Object.keys(fila).forEach(k => {
          if (String(fila[k] ?? '').trim().toLowerCase() === codigoNorm) borrar(k);
        });
      }
      // Sin cambios se devuelve el mismo estado: React no repinta la tabla y
      // escribir el código no "refresca" la pantalla en cada tecla.
      if (!cambio) return prev;

      const updatedData = [...el.data];
      updatedData[rowIndex] = fila;
      const copia = [...prev];
      copia[elementIndex] = { ...el, data: updatedData };
      return copia;
    });
  };

  /**
   * 🐟 ¿El código que se acaba de traer es de la especie del encabezado?
   *
   * Solo corre si la plantilla activó el control en la tabla
   * (`validarEspecieCodigo`). Sirve para las dos entradas de datos por código:
   * la búsqueda de un código suelto y la carga masiva por lote.
   */
  const chequearEspecieDeCodigo = (item, tableTemplate, codigo) => {
    if (!validaEspecie(tableTemplate)) return { aplica: false, ok: true, mensaje: '' };
    const cols = tableTemplate?.columns || [];
    const colClasif = cols.find(c => /clasific/i.test(c?.label || c?.header || ''));
    return validarEspecieDeCodigo({
      especie: especieDelEncabezado(headerData, tableTemplate?.especieHeaderField),
      item,
      clasificacion: colClasif?.apiCodigo ? item?.[colClasif.apiCodigo] : '',
      codigo,
    });
  };

  // --- API POR CÓDIGO: buscar datos al ingresar un código en la columna gatillo ---
  const handleApiPorCodigoLookup = async (elementIndex, rowIndex, code, tableTemplate) => {
    // 🚫 Si el auto-lookup está deshabilitado para esta tabla, no hacer nada
    if (disableAutoLookupByTable[elementIndex]) return;
    if (!code || !tableTemplate?.apiCodigoUrl) return;

    // La celda dispara la búsqueda al escribir y otra vez al salir del campo.
    // Sin esto se lanzan dos consultas iguales y el operario ve el mismo aviso
    // dos veces (y una respuesta atrasada podía pisar a la otra).
    const codeStr = String(code).trim().toLowerCase();
    const enCursoKey = `${elementIndex}-${rowIndex}-${codeStr}`;
    if (lookupsEnCursoRef.current.has(enCursoKey)) return;
    lookupsEnCursoRef.current.add(enCursoKey);

    // 🚫 1. VALIDACIÓN DE CÓDIGO REPETIDO O USADO: verificar si este código ya fue ingresado en el formulario
    let isDuplicate = false;
    bodyData.forEach((element, eIdx) => {
      if (!Array.isArray(element.data)) return;
      element.data.forEach((row, rIdx) => {
        if (eIdx === elementIndex && rIdx === rowIndex) return; // ignorar la fila actual
        Object.values(row || {}).forEach(val => {
          if (val && String(val).trim().toLowerCase() === codeStr) {
            isDuplicate = true;
          }
        });
      });
    });

    if (isDuplicate) {
      alert(`⚠️ El código "${code}" ya se encuentra ingresado o utilizado en este formulario. No se permiten códigos repetidos o ya usados.`);
      // Quitar el código repetido Y lo que hubiera traído la API para él: si solo
      // se borra el código, la fila queda con el peso de un código que ya no está.
      limpiarDerivadosApiPorCodigo(elementIndex, rowIndex, tableTemplate, { codigoABorrar: code });
      lookupsEnCursoRef.current.delete(enCursoKey);
      return;
    }

    const loadKey = `${elementIndex}-${rowIndex}`;
    setApiCodigoLoadingRows(prev => ({ ...prev, [loadKey]: true }));
    try {
      // 🚫 1b. ¿ESTA MATERIA PRIMA YA SE CONSUMIÓ EN OTRO FORMULARIO O BORRADOR?
      // La API externa no ve nuestros borradores: mientras dos formularios están
      // sin guardar, para ella el código está libre en los dos. Esta consulta va
      // a nuestra base, que sí los ve. Si el endpoint no existe o no contesta,
      // no bloquea nada — una verificación caída no puede parar a planta.
      const enUso = await buscarCodigosEnUso({
        codigos: [code],
        templateId: selectedTemplate?.templateID,
        excluirDraftId: currentDraftId,
      });
      if (enUso.usados.length > 0) {
        alert(
          `⛔ MATERIA PRIMA CONSUMIDA\n\n` +
          `El código "${code}" ya está usado en otro formulario:\n\n` +
          `${detalleDeUso(enUso.usados)}\n\n` +
          `No se puede volver a cargar aquí.`
        );
        limpiarDerivadosApiPorCodigo(elementIndex, rowIndex, tableTemplate, { codigoABorrar: code });
        return;
      }

      // Si la URL configurada empieza con "/" o no es absoluta, prefija con API_EXTERNAL_BASE_URL
      let baseUrl = tableTemplate.apiCodigoUrl;
      if (baseUrl.startsWith('/') || (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://'))) {
        baseUrl = API_EXTERNAL_BASE_URL.replace(/\/$/, '') + '/' + baseUrl.replace(/^\//, '');
      }
      const url = baseUrl + encodeURIComponent(String(code));
      console.log('🔍 API por Código URL:', url);
      const token = await ensureApiToken();
      const response = await fetch(url, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();

      // ── Elegir la línea correcta ────────────────────────────────────────
      // Un código puede traer VARIAS líneas de la API: distintas piezas o
      // partidas del mismo código. Antes se tomaba data[0] a ciegas, así que si
      // la primera estaba consumida se rechazaba el código entero aunque
      // hubiera otras disponibles. En planta eso se veía como "me dice que está
      // usado y no lo está".
      const sinStock = (it) => {
        const v = it?.detTieneStock ?? it?.DetTieneStock ?? it?.dettieneStock ?? it?.tieneStock ?? it?.TieneStock;
        if (v === undefined || v === null) return false;   // la API no informa: no se bloquea
        const t = String(v).trim().toLowerCase();
        return v === false || v === 0 || t === 'false' || t === '0';
      };
      const yaUsado = (it) => ['detUsado', 'usado', 'detEstaUsado', 'estaUsado', 'isUsed']
        .some(k => {
          const v = it?.[k];
          if (v === undefined || v === null) return false;
          const t = String(v).trim().toLowerCase();
          return v === true || v === 1 || t === 'true' || t === '1';
        });

      const lista = Array.isArray(data) ? data.filter(Boolean) : (data ? [data] : []);
      if (lista.length === 0) { console.warn('🔍 API por Código: sin resultados para', code); return; }

      // La primera línea DISPONIBLE; si no hay ninguna, la primera para poder
      // avisar con datos concretos.
      const disponible = lista.find(it => !sinStock(it) && !yaUsado(it));
      const item = disponible || lista[0];

      if (lista.length > 1) {
        console.log(`🔍 [CÓDIGO ${code}] ${lista.length} línea(s); disponibles: ${lista.filter(it => !sinStock(it) && !yaUsado(it)).length}`);
      }

      const isNoStock = !disponible && sinStock(item);
      const isUsado   = !disponible && yaUsado(item);

      if (isNoStock || isUsado) {
        alert(
          `⚠️ El código "${code}" no está disponible.\n\n` +
          (lista.length > 1
            ? `La API devolvió ${lista.length} línea(s) para este código y ninguna tiene stock libre.\n\n`
            : '') +
          `Motivo: ${isNoStock ? 'sin stock (detTieneStock: false)' : 'marcado como ya usado'}.\n\n` +
          `Si en el sistema externo figura disponible, avisá para revisarlo.`
        );
        // Se borra el código y TODO lo que la API hubiera llenado por él (incluida
        // una respuesta anterior de la misma celda que llegara antes del aviso).
        limpiarDerivadosApiPorCodigo(elementIndex, rowIndex, tableTemplate, { codigoABorrar: code });
        return;
      }

      const cols = tableTemplate.columns || [];
      const { triggerKey, keyDe } = clavesApiPorCodigo(tableTemplate);

      const updates = {};
      cols.forEach((col, ci) => {
        if (col.apiCodigo && Object.prototype.hasOwnProperty.call(item, col.apiCodigo)) {
          const key = keyDe(ci);
          const val = item[col.apiCodigo];
          if (val !== undefined && val !== null) updates[key] = String(val);
        }
      });
      // Con qué código se llenó la fila: permite detectar después que el operario
      // cambió el código y que lo que se ve ya no le corresponde.
      // 🐟 3. VALIDACIÓN DE ESPECIE: el código tiene que ser de la especie del
      // encabezado. Se comprueba antes de escribir nada en la fila y antes de
      // guardar el cabId, para no arrastrar al pool los códigos de un lote de
      // otra especie.
      const chequeoEspecie = chequearEspecieDeCodigo(item, tableTemplate, code);
      if (chequeoEspecie.aplica && !chequeoEspecie.ok) {
        alert(chequeoEspecie.mensaje);
        limpiarDerivadosApiPorCodigo(elementIndex, rowIndex, tableTemplate, { codigoABorrar: code });
        return;
      }

      updates['_apiCodigoDe'] = String(code).trim();
      // Campo ID oculto
      if (tableTemplate.apiCodigoHiddenField && Object.prototype.hasOwnProperty.call(item, tableTemplate.apiCodigoHiddenField)) {
        updates['_apiCodigoId'] = String(item[tableTemplate.apiCodigoHiddenField] ?? '');
      }
      // Guardar ID de cabecera para carga masiva (por defecto detCabId)
      const cabIdField = tableTemplate.apiCabIdJsonField || 'detCabId';
      const foundCabId = item[cabIdField];
      if (foundCabId != null) {
        setApiCabIdByTable(prev => ({ ...prev, [elementIndex]: foundCabId }));

        // 🗂️ Si este cabId es nuevo, traer en background TODOS los códigos de esa recepción al pool
        const cabIdStr = String(foundCabId);
        setMultiCabIdsListByTable(prev => {
          const existing = prev[elementIndex] || [];
          if (existing.includes(cabIdStr)) return prev; // ya lo tenemos
          // fetch background
          const seqField = tableTemplate.columns?.find(c => c.label === tableTemplate.apiCodigoTriggerCol)?.apiCodigo || 'detCodigo';
          let idUrl = tableTemplate.apiPorIdEndpoint;
          if (idUrl) {
            if (!idUrl.startsWith('http://') && !idUrl.startsWith('https://')) {
              idUrl = API_EXTERNAL_BASE_URL.replace(/\/$/, '') + '/' + idUrl.replace(/^\//, '');
            }
            ensureApiToken().then(tok =>
              fetch(idUrl + encodeURIComponent(cabIdStr), { headers: tok ? { 'Authorization': `Bearer ${tok}` } : {} })
                .then(r => r.ok ? r.json() : [])
                .then(rows => {
                  if (!Array.isArray(rows)) return;
                  const codes = rows.map(r => r[seqField]).filter(Boolean).sort();
                  // Actualizar pool plano
                  setAllCodesPoolByTable(pp => {
                    const ex = pp[elementIndex] || [];
                    return { ...pp, [elementIndex]: [...new Set([...ex, ...codes])].sort() };
                  });
                  // Guardar códigos por cabId
                  setCodesPerCabIdByTable(pp => ({
                    ...pp,
                    [elementIndex]: { ...(pp[elementIndex] || {}), [cabIdStr]: codes }
                  }));
                  // Actualizar la sugerencia con el último código de este nuevo cabId
                  const nextC = getNextSequenceCode(codes);
                  if (nextC) setNextDetCodigoByTable(pd => ({ ...pd, [elementIndex]: nextC }));
                })
                .catch(() => {})
            );
          }
          return { ...prev, [elementIndex]: [...existing, cabIdStr] };
        });
      }

      if (Object.keys(updates).length > 1) {
        setBodyData(prev => prev.map((element, index) => {
          if (index !== elementIndex) return element;
          const updatedData = [...(element.data || [])];
          const filaActual = updatedData[rowIndex] || {};
          // ⏱️ La celda pudo cambiar mientras la API respondía: se tecleó otro
          // código, se borró la fila o el aviso de "código usado" la limpió. Una
          // respuesta vieja no puede escribir el peso de un código que ya no está
          // ahí (así aparecían filas con un código y las libras de otro).
          // Se mira la celda gatillo y, por si la fila guarda el código bajo otra
          // clave (filas viejas, etiquetas con sufijo), cualquier celda de la fila.
          const enPantalla = triggerKey ? String(filaActual[triggerKey] ?? '').trim().toLowerCase() : '';
          const sigueSiendoElMismo = enPantalla === codeStr
            || Object.values(filaActual).some(v => String(v ?? '').trim().toLowerCase() === codeStr);
          if (!sigueSiendoElMismo) {
            console.warn(`🔍 API por Código: respuesta descartada, la celda ya no tiene "${code}"`);
            return element;
          }
          updatedData[rowIndex] = { ...filaActual, ...updates };
          return { ...element, data: updatedData };
        }));
        setHasUnsavedChanges(true);
      }
    } catch (err) {
      console.warn('❌ API por Código error:', err);
    } finally {
      lookupsEnCursoRef.current.delete(enCursoKey);
      setApiCodigoLoadingRows(prev => ({ ...prev, [loadKey]: false }));
    }
  };

  // Calcula el siguiente valor en secuencia de códigos tipo 'A26135-002-003' → 'A26135-002-004'
  const getNextSequenceCode = (codes) => {
    if (!codes || codes.length === 0) return null;
    const sorted = [...codes].filter(Boolean).sort();
    const lastCode = sorted[sorted.length - 1];
    const match = lastCode.match(/^(.*?)(\d+)$/);
    if (!match) return null;
    const prefix = match[1];
    const num = parseInt(match[2], 10);
    const padLen = match[2].length;
    return prefix + String(num + 1).padStart(padLen, '0');
  };

  // Carga TODAS las filas del movimiento usando el ID de cabecera guardado (o provisto manualmente)
  const handleApiPorIdLoad = async (elementIndex, tableTemplate, overrideCabId, appendMode = false, startRowOverride = null) => {
    const cabId = overrideCabId || apiCabIdByTable[elementIndex];
    if (!cabId || !tableTemplate?.apiPorIdEndpoint) return;
    setApiPorIdLoadingTable(prev => ({ ...prev, [elementIndex]: true }));
    try {
      let baseUrl = tableTemplate.apiPorIdEndpoint;
      if (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://')) {
        baseUrl = API_EXTERNAL_BASE_URL.replace(/\/$/, '') + '/' + baseUrl.replace(/^\//, '');
      }
      const url = baseUrl + encodeURIComponent(String(cabId));
      console.log('📥 API por ID URL:', url);
      const token = await ensureApiToken();
      const response = await fetch(url, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      let data = await response.json();
      if (!Array.isArray(data) || data.length === 0) {
        console.warn('📥 API por ID: sin resultados para cabId', cabId);
        return;
      }

      // 🚫 Filtrar ítems sin stock, ya usados en la API o repetidos en el formulario al cargar por ID
      const initialLength = data.length;
      const seenInBatch = new Set();
      data = data.filter(item => {
        // Verificar stock
        const stockVal = item.detTieneStock !== undefined ? item.detTieneStock : (item.DetTieneStock !== undefined ? item.DetTieneStock : (item.dettieneStock !== undefined ? item.dettieneStock : (item.tieneStock !== undefined ? item.tieneStock : item.TieneStock)));
        const isNoStock = stockVal !== undefined && (stockVal === false || stockVal === 0 || String(stockVal).trim().toLowerCase() === 'false' || String(stockVal).trim() === '0');
        // Verificar si está usado en la API
        const isUsado = (item.detUsado === true || item.detUsado === 1 || String(item.detUsado).trim().toLowerCase() === 'true' || String(item.detUsado).trim() === '1') ||
                        (item.usado === true || item.usado === 1 || String(item.usado).trim().toLowerCase() === 'true' || String(item.usado).trim() === '1') ||
                        (item.detEstaUsado === true || item.detEstaUsado === 1 || String(item.detEstaUsado).trim().toLowerCase() === 'true' || String(item.detEstaUsado).trim() === '1') ||
                        (item.estaUsado === true || item.estaUsado === 1 || String(item.estaUsado).trim().toLowerCase() === 'true' || String(item.estaUsado).trim() === '1') ||
                        (item.isUsed === true || item.isUsed === 1 || String(item.isUsed).trim().toLowerCase() === 'true' || String(item.isUsed).trim() === '1');
        if (isNoStock || isUsado) return false;

        // Verificar si ya está en el formulario o repetido en el mismo lote
        const codeVal = item.detCodigo ? String(item.detCodigo).trim().toLowerCase() : null;
        if (codeVal) {
          if (seenInBatch.has(codeVal)) return false;
          seenInBatch.add(codeVal);

          let exists = false;
          bodyData.forEach(element => {
            if (!Array.isArray(element.data)) return;
            element.data.forEach(row => {
              Object.values(row || {}).forEach(val => {
                if (val && String(val).trim().toLowerCase() === codeVal) exists = true;
              });
            });
          });
          if (exists) return false;
        }
        return true;
      });

      if (data.length < initialLength) {
        const omitidos = initialLength - data.length;
        alert(`⚠️ Alerta: Se omitieron ${omitidos} código(s) de la carga por estar ya UTILIZADOS / USADOS ("detTieneStock": false), no tener stock disponible o estar repetidos.`);
      }

      if (data.length === 0) {
        return;
      }

      // 🐟 Quitar los códigos que no son de la especie del encabezado.
      // En la carga masiva importa más que en la carga por código: un lote puede
      // traer varias especies y sin este filtro entrarían todas de golpe.
      if (validaEspecie(tableTemplate)) {
        const campoCodigo = tableTemplate.columns?.find(c => c.label === tableTemplate.apiCodigoTriggerCol)?.apiCodigo || 'detCodigo';
        const ajenos = [];
        data = data.filter(item => {
          const chequeo = chequearEspecieDeCodigo(item, tableTemplate, item?.[campoCodigo]);
          if (chequeo.aplica && !chequeo.ok) {
            ajenos.push(`${item?.[campoCodigo] || '(sin código)'} → ${chequeo.especieCodigo}`);
            return false;
          }
          return true;
        });
        if (ajenos.length > 0) {
          const especieForm = especieDelEncabezado(headerData, tableTemplate?.especieHeaderField);
          alert(
            `⛔ ALERTA: SE DETECTARON DOS ESPECIES DISTINTAS\n\n` +
            `Formulario: ${especieForm}\n` +
            `Se quitaron ${ajenos.length} código(s) de otra especie:\n\n` +
            ajenos.slice(0, 15).join('\n') +
            (ajenos.length > 15 ? `\n… y ${ajenos.length - 15} más.` : '')
          );
        }
        if (data.length === 0) return;
      }

      // 🚫 Quitar los códigos que ya se consumieron en OTRO formulario o borrador.
      // Es la misma verificación contra nuestra base que hace la carga por código:
      // la API de recepción no ve los borradores y los deja pasar.
      const campoCodigoLote = tableTemplate.columns?.find(c => c.label === tableTemplate.apiCodigoTriggerCol)?.apiCodigo || 'detCodigo';
      const codigosDelLote = data.map(it => it[campoCodigoLote]).filter(Boolean).map(String);
      if (codigosDelLote.length > 0) {
        const enUsoLote = await buscarCodigosEnUso({
          codigos: codigosDelLote,
          templateId: selectedTemplate?.templateID,
          excluirDraftId: currentDraftId,
        });
        if (enUsoLote.usados.length > 0) {
          const consumidos = new Set(enUsoLote.usados.map(u => String(u.codigo).trim().toLowerCase()));
          data = data.filter(it => !consumidos.has(String(it[campoCodigoLote] ?? '').trim().toLowerCase()));
          alert(
            `⛔ MATERIA PRIMA CONSUMIDA\n\n` +
            `Se omitieron ${consumidos.size} código(s) que ya están usados en otro formulario o borrador:\n\n` +
            `${detalleDeUso(enUsoLote.usados)}`
          );
          if (data.length === 0) return;
        }
      }

      // 🔢 Aplicar filtro de rango si está definido
      const range = rangeFilterByTable[elementIndex];
      if (range?.from || range?.to) {
        const trigCola = tableTemplate.columns?.find(c => c.label === tableTemplate.apiCodigoTriggerCol);
        const seqFieldPre = trigCola?.apiCodigo || 'detCodigo';
        const parseNum = (code) => {
          if (!code) return null;
          const m = String(code).match(/(\d+)$/);
          return m ? parseInt(m[1], 10) : null;
        };
        const fromNum = range.from ? parseInt(range.from, 10) : null;
        const toNum = range.to ? parseInt(range.to, 10) : null;
        data = data.filter(item => {
          const num = parseNum(item[seqFieldPre]);
          if (num === null) return true;
          if (fromNum !== null && num < fromNum) return false;
          if (toNum !== null && num > toNum) return false;
          return true;
        });
        console.log(`🔢 Rango ${range.from || '...'}–${range.to || '...'}: ${data.length} filas filtradas`);
        if (data.length === 0) {
          alert(`No se encontraron elementos en el rango ${range.from || '...'} – ${range.to || '...'}`);
          return;
        }
      }
      // Construir colKeyMap igual que en handleApiPorCodigoLookup
      const cols = tableTemplate.columns || [];
      const seenLbls = new Map();
      cols.forEach((col, ci) => {
        const lbl = col.label || col.header || col.id || col.name || `col_${ci}`;
        if (!seenLbls.has(lbl)) seenLbls.set(lbl, []);
        seenLbls.get(lbl).push(ci);
      });
      const colKeyMap = new Map();
      cols.forEach((col, ci) => {
        const lbl = col.label || col.header || col.id || col.name || `col_${ci}`;
        colKeyMap.set(ci, seenLbls.get(lbl).length > 1 ? `${lbl}_col${ci}` : lbl);
      });
      // Calcular trigger column y seqField ANTES de construir las filas
      const triggerCol = cols.find(c => c.label === tableTemplate.apiCodigoTriggerCol);
      const seqField = triggerCol?.apiCodigo || 'detCodigo';
      const triggerColIdx = cols.findIndex(c => c.label === tableTemplate.apiCodigoTriggerCol);
      const triggerColKey = triggerColIdx >= 0 ? colKeyMap.get(triggerColIdx) : null;

      // Para cada elemento del array construir una fila
      const newRows = data.map(item => {
        const row = {};
        cols.forEach((col, ci) => {
          if (col.apiCodigo && Object.prototype.hasOwnProperty.call(item, col.apiCodigo)) {
            const key = colKeyMap.get(ci);
            const val = item[col.apiCodigo];
            if (val !== undefined && val !== null) row[key] = String(val);
          }
        });
        // Asegurar que la columna trigger (código) siempre se populate desde la API
        if (triggerColKey && item[seqField] != null && !row[triggerColKey]) {
          row[triggerColKey] = String(item[seqField]);
        }
        // Código con el que se llenó la fila, para poder limpiarla si se edita.
        if (triggerColKey && row[triggerColKey]) row['_apiCodigoDe'] = String(row[triggerColKey]).trim();
        if (tableTemplate.apiCodigoHiddenField && item[tableTemplate.apiCodigoHiddenField] != null) {
          row['_apiCodigoId'] = String(item[tableTemplate.apiCodigoHiddenField]);
        }
        if (item.detCabId != null) row['_apiCabId'] = String(item.detCabId);
        return row;
      });
      // Calcular siguiente código en secuencia
      const allCodigos = data.map(item => item[seqField]).filter(Boolean);
      const nextCode = getNextSequenceCode(allCodigos);
      if (nextCode) setNextDetCodigoByTable(prev => ({ ...prev, [elementIndex]: nextCode }));

      // 🗂️ Actualizar pool de códigos con los de esta recepción
      setAllCodesPoolByTable(prev => {
        const existing = prev[elementIndex] || [];
        const merged = [...new Set([...existing, ...allCodigos])].sort();
        return { ...prev, [elementIndex]: merged };
      });

      // Guardar códigos por cabId para sugerencias por recepción
      if (overrideCabId) {
        const cabIdStr = String(overrideCabId);
        setCodesPerCabIdByTable(prev => ({
          ...prev,
          [elementIndex]: { ...(prev[elementIndex] || {}), [cabIdStr]: [...allCodigos].sort() }
        }));
      }

      // 📋 Registrar este ID en la lista de recepciones cargadas
      if (overrideCabId) {
        const idStr = String(overrideCabId);
        setMultiCabIdsListByTable(prev => {
          const existing = prev[elementIndex] || [];
          if (!existing.includes(idStr)) return { ...prev, [elementIndex]: [...existing, idStr] };
          return prev;
        });
      }

      // Calcular fila de inicio (0-based)
      const startRowRaw = startRowOverride ?? startRowByTable[elementIndex];
      const startRowIdx = startRowRaw ? Math.max(0, parseInt(startRowRaw, 10) - 1) : 0;

      // 🛑 CONFIRMACIÓN ANTES DE LLENAR EN MASA.
      //
      // Se reportó un caso en planta: el operario cargaba códigos uno por uno,
      // le saltó el aviso de código repetido, apretó Aceptar y se le llenaron
      // 120 filas de golpe. El alert() bloquea el hilo, y al cerrarlo se
      // ejecutan los eventos que quedaron encolados: un toque en el botón de
      // carga por lote entra así, sin que el operario lo note.
      //
      // Deshacerlo es reescribir 120 filas a mano. Con la confirmación, un
      // disparo accidental cuesta un clic en Cancelar.
      //
      // Solo pregunta a partir de 5 filas: cargas chicas son deliberadas y
      // preguntar en cada una sería ruido.
      if (data.length >= 5) {
        const desde = startRowIdx + 1;
        const hasta = startRowIdx + data.length;
        const ok = window.confirm(
          `Se van a llenar ${data.length} filas (de la ${desde} a la ${hasta}) ` +
          `con los códigos del lote.\n\n` +
          `Si no pediste esta carga, apretá Cancelar: los datos que ya cargaste no se tocan.\n\n` +
          `¿Continuar?`
        );
        if (!ok) {
          console.log('🛑 [LOTE] Carga masiva cancelada por el usuario');
          return;
        }
      }

      // Insertar filas desde la fila de inicio
      setBodyData(prev => prev.map((element, index) => {
        if (index !== elementIndex) return element;
        const existing = [...(element.data || [])];
        if (startRowIdx > 0 || appendMode) {
          // Rellenar con filas vacías si la tabla tiene menos filas que startRowIdx
          const emptyRow = {};
          (tableTemplate.columns || []).forEach(col => {
            emptyRow[col.label || col.header || col.id || `col_${col}`] = '';
          });
          while (existing.length < startRowIdx) existing.push({ ...emptyRow });
          // Reemplazar desde startRowIdx: mantener filas previas + nuevas + las de después si append
          const before = existing.slice(0, startRowIdx);
          if (appendMode && startRowIdx === 0) {
            // Append puro: poner al final de las filas con datos
            const withData = existing.filter(r =>
              Object.values(r).some(v => v !== null && v !== undefined && String(v).trim() !== '')
            );
            return { ...element, data: [...withData, ...newRows] };
          }
          return { ...element, data: [...before, ...newRows] };
        }
        return { ...element, data: newRows };
      }));
      setHasUnsavedChanges(true);
      console.log(`📥 API por ID: cargadas ${newRows.length} filas. Siguiente código sugerido: ${nextCode}`);
    } catch (err) {
      console.warn('❌ API por ID error:', err);
    } finally {
      setApiPorIdLoadingTable(prev => ({ ...prev, [elementIndex]: false }));
    }
  };

  // --- RENDER FIELD CORREGIDO (COMBO BOX FIX) ---
 // --- RENDER FIELD CORREGIDO (COMPLETO Y DEFINITIVO) ---
  /** ⚠️ Avisos EN VIVO de una celda de hora: jornada > 16 h o fuera del turno. */
  const avisosHorarioCelda = (fila) => {
    const avisos = [];
    if (!fila) return avisos;
    const claves = Object.keys(fila);
    const claveInicio = claves.find(k => /hora/i.test(k) && /inicio|inicial|desde|entrada/i.test(k));
    const claveFin = claves.find(k => /hora/i.test(k) && /fin|final|t[eé]rmino|salida/i.test(k));
    if (!claveInicio || !claveFin) return avisos;
    const inicio = fila[claveInicio];
    const fin = fila[claveFin];
    if (!inicio || !fin) return avisos;
    const turno = normalizarTurno(turnoDelEncabezado(headerData)) || '';
    const dur = calcularDuracion(inicio, fin, turno);
    if (dur.valido && dur.horas > 16) {
      avisos.push(`⚠️ Jornada de ${dur.texto} (más de 16 h): revisá las horas.`);
    }
    // El rango sale de la configuración GLOBAL (⚙️ Horarios, guardada en la BD).
    if (dur.valido && turno) {
      const cfg = turno === 'noche' ? configHorarios.noche : configHorarios.dia;
      const desde = aMinutos(cfg.inicio);
      const hasta = aMinutos(cfg.fin);
      const inicioMin = aMinutos(inicio);
      if (inicioMin !== null && desde !== null && hasta !== null) {
        const fuera = desde <= hasta
          ? (inicioMin < desde || inicioMin > hasta)
          : (inicioMin < desde && inicioMin > hasta);
        if (fuera) {
          const etiqueta = turno === 'noche' ? 'Noche' : 'Día';
          avisos.push(`⚠️ Horario fuera del turno ${etiqueta} (${cfg.inicio}–${cfg.fin}).`);
        }
      }
    }
    return avisos;
  };

  /**
   * ⏱️ Turno del encabezado vs horas del "Control del Personal" (se usa como AVISO,
   * no bloquea el guardado).
   * NOCHE → entre 17:00 y 05:59; DÍA → entre 06:00 y 17:00 (configurable en ⚙️).
   * Devuelve las horas que no cuadran.
   */
  const bloqueTurnoControlPersonal = (bodyData, bodyElements, turno) => {
    const out = [];
    const RX_HORA = /hora/i;
    const RX_INI = /inicio|inicial|entrada|desde/i;
    const RX_PERS = /personal|planta|externo|eventual|contratad|propio|cuadrilla/i;
    const cfg = turno === 'noche' ? configHorarios.noche : configHorarios.dia;
    const desde = aMinutos(cfg.inicio);
    const hasta = aMinutos(cfg.fin);
    const dentro = (min) => (desde <= hasta ? (min >= desde && min <= hasta) : (min >= desde || min <= hasta));

    (bodyData || []).forEach((bloque, bi) => {
      const el = bodyElements?.[bi];
      const filas = bloque?.rows || bloque?.data;
      if (!Array.isArray(filas) || filas.length === 0) return;
      const cols = (el?.columns || []).map(c => String(c?.label || c?.name || '').trim());
      const tieneHorario = cols.some(c => RX_HORA.test(c) && (RX_INI.test(c) || /fin|final|salida|t[eé]rmino|hasta/i.test(c)));
      const tienePersonal = cols.some(c => RX_PERS.test(c));
      if (!tieneHorario || !tienePersonal) return;
      const titulo = el?.title || bloque?.title || `Tabla ${bi + 1}`;
      filas.forEach((fila, fi) => {
        if (!fila || typeof fila !== 'object') return;
        Object.entries(fila).forEach(([k, v]) => {
          if (!RX_HORA.test(k) || !RX_INI.test(k)) return;
          const m = String(v ?? '').trim().match(/^(\d{1,2}):(\d{2})/);
          if (!m) return;
          const min = Number(m[1]) * 60 + Number(m[2]);
          if (!dentro(min)) out.push(`${titulo}, fila ${fi + 1}: ${k} = ${v}`);
        });
      });
    });
    return out;
  };

  /**
   * ⚠️ (Por fila) Una hora cargada y la otra vacía: inicio sin fin, o fin sin
   * inicio. No bloquea; se suma a los avisos para que completen las dos.
   */
  const avisosHorasIncompletas = (bodyData, bodyElements) => {
    const out = [];
    const RX_INI = /(hora\s*(de\s*)?inici|hora\s*(de\s*)?entrada)/i;
    const RX_FIN = /(hora\s*(de\s*)?fin|hora\s*(de\s*)?salida|hora\s*(de\s*)?t[eé]rmino)/i;
    (bodyData || []).forEach((bloque, bi) => {
      const el = bodyElements?.[bi];
      const filas = bloque?.rows || bloque?.data;
      if (!Array.isArray(filas) || filas.length === 0) return;
      const cols = el?.columns || [];
      const colIni = cols.find(c => c?.rol === 'horaInicio')
        || cols.find(c => RX_INI.test(String(c?.label || c?.name || '')));
      const colFin = cols.find(c => c?.rol === 'horaFin')
        || cols.find(c => RX_FIN.test(String(c?.label || c?.name || '')));
      if (!colIni || !colFin) return;
      const kIni = colIni.label || colIni.name;
      const kFin = colFin.label || colFin.name;
      const titulo = el?.title || bloque?.title || `Tabla ${bi + 1}`;
      filas.forEach((fila, fi) => {
        if (!fila || typeof fila !== 'object') return;
        const ini = String(fila[kIni] ?? '').trim();
        const fin = String(fila[kFin] ?? '').trim();
        if (ini && !fin) out.push(`${titulo}, fila ${fi + 1}: falta la hora de fin.`);
        else if (!ini && fin) out.push(`${titulo}, fila ${fi + 1}: falta la hora de inicio.`);
      });
    });
    return out;
  };

  /** 🐟 Aviso en vivo si la fila mezcla otra especie con la del encabezado. */
  const avisoEspecieFila = (tablaEl, fila) => {
    if (!tablaEl?.validarEspecieCodigo || !fila) return '';
    const especie = especieDelEncabezado(headerData, tablaEl.especieHeaderField);
    if (!especie) return '';
    // Solo se usa una columna que diga explícitamente "especie": con producto o
    // clasificación se disparaban falsos avisos (el nombre no siempre la menciona).
    const clave = Object.keys(fila).find(k =>
      /especie/i.test(k) && String(fila[k] ?? '').trim() !== '');
    if (!clave) return '';
    const texto = String(fila[clave]).trim();
    if (coincideEspecie(especie, [texto])) return '';
    return `⚠️ Especie distinta: la fila dice "${texto}" y el formulario es ${especie}.`;
  };

  /** 🔴🟡 Avisos en vivo de un campo: rojo si falta un obligatorio, amarillo el resto. */
  const renderAvisosCampo = (field, value, filaActual) => {
    const partes = [];
    // 🔴 Solo DESPUÉS de intentar guardar, y solo en campos obligatorios.
    if (intentoGuardar && field?.required && String(value ?? '').trim() === '') {
      partes.push(
        <span key="req" style={{ fontSize: '10.5px', fontWeight: 700, color: '#b91c1c', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '4px', padding: '2px 4px', whiteSpace: 'normal' }}>
          ❗ Obligatorio vacío
        </span>
      );
    }
    // 📅 Fecha antigua (>30 días) o futura, EN VIVO. Mismo amarillo que el resto.
    const labelFecha = String(field?.label || field?.name || '');
    if (value && (field?.type === 'date' || /fecha/i.test(labelFecha))
        && !/vencim|caduc|version|expir|nacim/i.test(labelFecha)) {
      const iso = String(value).slice(0, 10);
      const d = new Date(`${iso}T00:00:00`);
      if (!Number.isNaN(d.getTime())) {
        const hoy = new Date();
        hoy.setHours(0, 0, 0, 0);
        const dias = Math.round((hoy.getTime() - d.getTime()) / 86400000);
        if (dias > 30) {
          partes.push(
            <span key="fechaAtraso" style={{ fontSize: '10.5px', fontWeight: 600, color: '#b45309', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '4px', padding: '2px 4px', whiteSpace: 'normal' }}>
              ⚠️ Fecha con {dias} días de atraso.
            </span>
          );
        } else if (dias < -1) {
          partes.push(
            <span key="fechaFutura" style={{ fontSize: '10.5px', fontWeight: 600, color: '#b45309', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '4px', padding: '2px 4px', whiteSpace: 'normal' }}>
              ⚠️ Fecha futura ({-dias} días adelante).
            </span>
          );
        }
      }
    }
    if (filaActual) {
      const nombre = String(field?.label || field?.name || '');
      if (/hora/i.test(nombre) && /fin|final|t[eé]rmino|salida/i.test(nombre)) {
        avisosHorarioCelda(filaActual).forEach((a, i) => partes.push(
          <span key={`a${i}`} style={{ fontSize: '10.5px', fontWeight: 600, color: '#b45309', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '4px', padding: '2px 4px', whiteSpace: 'normal' }}>{a}</span>
        ));
      }
    }
    if (partes.length === 0) return null;
    return <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginTop: '2px' }}>{partes}</div>;
  };

  const renderField = useCallback((field, value, onChange, rowIndex = null, filaActual = null) => {
    // Hora de inicio de ESTA fila, para avisar si la de fin es anterior. Se
    // busca por nombre de columna: es el único vínculo entre las dos celdas,
    // que se dibujan por separado.
    const horaInicioDeLaFila = (() => {
      const etiqueta = String(field?.label || field?.name || '').toLowerCase();
      if (!/fin|final|t[ée]rmino|salida/.test(etiqueta)) return undefined;
      if (!filaActual) return undefined;
      const clave = Object.keys(filaActual)
        .find(k => /hora/i.test(k) && /inicio|inicial|desde|entrada/i.test(k));
      return clave ? filaActual[clave] : undefined;
    })();

    // 1. CONSTANTES BÁSICAS
    const isManualMode = selectedLotes.includes('MANUAL');
    const fieldType = field.type || 'text';
    
    const isExplicitlySelect = fieldType === 'select';
    const isNumericField = fieldType === 'number' || fieldType === 'temperature' || fieldType === 'percentage' || fieldType === 'calculated';
    const isDateField = fieldType === 'date' || fieldType === 'time' || fieldType === 'datetime';
    
    // 1a. 🔢 CAMPO DE LOTE DEL ENCABEZADO — SEIS CARACTERES
    // Un lote de proceso es la fecha (260606). Se colaron lotes con un dígito de
    // más que no cruzan con nada, así que el cuadro no deja escribir más de seis.
    const enEncabezado = rowIndex === null || rowIndex === undefined;
    const etiquetaPlana = String(field.label || '').toUpperCase().normalize('NFD')
      .replace(/[̀-ͯ]/g, '').replace(/[^A-Z ]/g, '').trim();
    const esLoteEncabezado = enEncabezado && !isDateField && !isExplicitlySelect
      && (field.esCampoLotes === true || etiquetaPlana === 'LOTE' || etiquetaPlana === 'LOTE DE PROCESO');

    if (esLoteEncabezado) {
      const val = String(value ?? '');
      const incompleto = val.length > 0 && val.length < DIGITOS_LOTE;
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', flex: 1 }}>
          <input
            type="text"
            value={val}
            onChange={(e) => onChange(e.target.value.replace(/\s+/g, '').slice(0, DIGITOS_LOTE))}
            maxLength={DIGITOS_LOTE}
            inputMode="numeric"
            required={field.required}
            disabled={field.readonly}
            placeholder={field.placeholder || `${DIGITOS_LOTE} dígitos (ej. 260606)`}
            title={`El lote de proceso tiene ${DIGITOS_LOTE} caracteres`}
            style={incompleto ? { borderColor: '#f59e0b' } : undefined}
          />
          {incompleto && (
            <span style={{ fontSize: '11px', color: '#b45309', fontWeight: 600 }}>
              ⚠️ Faltan {DIGITOS_LOTE - val.length} carácter(es): el lote debe tener {DIGITOS_LOTE}.
            </span>
          )}
        </div>
      );
    }

    // 1b. ✏️ CAMPO DE ESCRITURA LIBRE
    // La plantilla manda: esta celda es un input de texto y punto. Gana sobre el
    // catálogo (apiEndpoint), los datos de lote (apiMap), el autocompletar de
    // productos y las listas heredadas por nombre de columna. Es la salida para
    // columnas como "LOTE DE PROCESO" en formularios donde se escribe a mano.
    if (field.campoLibre && !isNumericField && !isDateField) {
      return (
        <input
          type="text"
          value={value || ""}
          onChange={(e) => onChange(e.target.value)}
          required={field.required}
          disabled={field.readonly}
          placeholder={field.placeholder || "Escriba…"}
          className={rowIndex !== null && rowIndex !== undefined ? "table-input-expandable" : ""}
        />
      );
    }

    // 2. INICIALIZAR OPCIONES (Siempre cargar locales primero)
    // Usamos spread [...] para crear una copia y no mutar el objeto original
    let options = Array.isArray(field.options) ? [...field.options] : [];

    // 3a. SELECTOR PRODUCTO (bidireccional por API externa)
    // El sentido de la búsqueda sale de la plantilla (columna "Búsqueda de
    // producto"); si no se configuró nada, se deduce del nombre de la columna.
    const searchType = modoBusquedaProducto(field, { apiActiva: globalUseProductApi });

    if (searchType) {
      const isCodigo = searchType === 'codigoErp';
      return (
        <ProductoAutocomplete
          value={value || ''}
          onChange={onChange}
          searchType={searchType}
          getToken={ensureApiToken}
          placeholder={isCodigo ? 'Buscar por código...' : `Buscar ${(field.label || 'producto').toLowerCase()}...`}
          onSelect={(product) => {
            if (rowIndex !== null) {
              onChange({
                isProductUpdate: true,
                selectedValue: isCodigo ? product.codigoErp : product.nombreProducto,
                codigoErp: product.codigoErp,
                nombreProducto: product.nombreProducto
              });
            } else {
              onChange(isCodigo ? product.codigoErp : product.nombreProducto);
            }
          }}
        />
      );
    }

    // 3. CARGAR CATÁLOGOS EXTERNOS (apiEndpoint)
    // Esto debe funcionar SIEMPRE, incluso en modo manual (ej: lista de choferes)
    if (field.apiEndpoint && !field.apiMap) {
        const endpointMap = {
          'BALANZAS': { catalog: 'balanzas', field: 'nombre' },
          'CHOFERES': { catalog: 'choferes', field: 'nombre', secondaryField: 'apellido' },
          'ESPECIES': { catalog: 'especies', field: 'nombreEs' },
          'PESQUEROS': { catalog: 'pesqueros', field: 'nombre' },
          'PRODUCTOS': { catalog: 'productos', field: 'nombreEs' },
          'INSUMOS': { catalog: 'insumos', field: 'nombre' },
          'PROVEEDORES': { catalog: 'proveedores', field: 'nombre', secondaryField: 'apellido' },
          'CONFIGURACIONES': { catalog: 'configuraciones', field: 'descripcion' },
          'CONFIGURACIONES_FRIGO': { catalog: 'configuracionesFrigo', field: 'descripcion' },
          // Catálogos de calidad
          'PIEL': { catalog: 'piel', field: 'text', valueField: 'value' },
          'DUREZA': { catalog: 'dureza', field: 'text', valueField: 'value' },
          'CAVIDAD_VENTRAL': { catalog: 'cavidadVentral', field: 'text', valueField: 'value' },
          'OLOR': { catalog: 'olor', field: 'text', valueField: 'value' },
          'SABOR_CARNE': { catalog: 'saborCarne', field: 'text', valueField: 'value' },
          'OJOS_CLARIDAD': { catalog: 'ojosClaridad', field: 'text', valueField: 'value' },
          'OJOS_FORMA': { catalog: 'ojosForma', field: 'text', valueField: 'value' },
          'BRANQUIAS_COLOR': { catalog: 'branquiasColor', field: 'text', valueField: 'value' },
          'BRANQUIAS_OLOR': { catalog: 'branquiasOlor', field: 'text', valueField: 'value' }
        };

        const mapping = endpointMap[field.apiEndpoint?.toUpperCase()];
        if (mapping) {
          const catalogData = apiCatalogData[mapping.catalog] || [];
          let catalogOptions = [];
          
          if (mapping.secondaryField) {
             catalogOptions = catalogData.map(item => `${item[mapping.field] || ''} ${item[mapping.secondaryField] || ''}`.trim()).filter(Boolean);
          } else {
             // 🆕 Soporte para campos alternativos si el principal no existe (útil para INSUMOS)
             catalogOptions = catalogData.map(item => item[mapping.field] || item['descripcion'] || item['nombreEs']).filter(Boolean);
          }
          
          if (catalogOptions.length > 0) {
             options = catalogOptions;
          }
        }
    }

    // 4. CARGAR DATOS DE MOVIMIENTO (apiMap)
    // Esto SOLO se ejecuta si NO es manual, porque depende del lote seleccionado
    const hasApiData = apiMovimientoData.length > 0 || apiDetailsData.length > 0;
    
    if (!isManualMode && field.apiMap && hasApiData && !isNumericField && !isDateField) {
        let apiOptions = [];
        
        // 1. Buscar en cabeceras
        if (apiMovimientoData.length > 0) {
           const opts = [...new Set(apiMovimientoData.map(item => item[field.apiMap]))].filter(Boolean);
           if (opts.length > 0) apiOptions = opts;
        }
        // 2. Buscar en detalles
        if (apiOptions.length === 0 && apiDetailsData.length > 0) {
           const opts = [...new Set(apiDetailsData.map(item => item[field.apiMap]))].filter(Boolean);
           if (opts.length > 0) apiOptions = opts;
        }
        // 3. Buscar con prefijo _
        if (apiOptions.length === 0 && apiDetailsData.length > 0) {
           const opts = [...new Set(apiDetailsData.map(item => item[`_${field.apiMap}`]))].filter(Boolean);
           if (opts.length > 0) apiOptions = opts;
        }

        if (apiOptions.length > 0) {
            options = apiOptions;
        }
    }

    // 5. CONTAR OPCIONES REALES (de API/catálogo, NO el valor escrito por el usuario)
    // Esto evita que un valor escrito manualmente convierta el input en select
    const realOptionsCount = options.length;
    
    // 5b. MANTENER EL VALOR ACTUAL
    // Si ya existe un valor guardado que no está en la lista, lo agregamos para que no se pierda
    // ⚠️ EXCLUIR checkbox y radio: su value es un string compuesto (ej: "A, B, C") que NO debe
    // reinsertarse como opción — causaría que el string completo aparezca como casilla extra.
    const isMultiOptionField = fieldType === 'checkbox' || fieldType === 'radio';
    if (!isMultiOptionField && value && value !== "" && !options.includes(value)) {
        options = [value, ...options];
    }
    
    // 6. DECISIÓN DE RENDERIZADO
    // Solo mostramos Select si hay opciones REALES (de API/catálogo), no solo el valor escrito
    const shouldRenderAsSelect = (
      // CASO A: Es un campo tipo 'select' nativo del template
      (isExplicitlySelect) || 
      
      // CASO B: Campo de CATÁLOGO (apiEndpoint) — siempre mostrar select si hay datos cargados
      // Los catálogos (proveedores, especies, balanzas, etc.) deben mostrarse aunque no haya lote
      (field.apiEndpoint && !field.apiMap && realOptionsCount > 0 && !isNumericField && !isDateField) ||

      // CASO C: Campo de LOTE/MOVIMIENTO (apiMap) — solo si NO es manual y hay datos de lote
      (!isManualMode && field.apiMap && !field.apiEndpoint && realOptionsCount > 0 && !isNumericField && !isDateField)
    );

    // 7. KEY ÚNICO (Para forzar re-render si cambian las opciones)
    const selectKey = `${field.label}-${forceRenderKey}-${options.length}`;

    // === RENDERIZADO === //

    // CASO A: SELECT (Tiene opciones locales, de catálogo o de lote)
    if (shouldRenderAsSelect) {
        return (
            <select 
                key={selectKey}
                value={value || ""} 
                onChange={(e) => onChange(e.target.value)} 
                required={field.required}
                className={`form-select ${rowIndex !== null && rowIndex !== undefined ? "table-input-expandable" : ""}`}
                disabled={field.readonly}
            >
                <option value="">Seleccione...</option>
                {options.map((opt, index) => (
                    <option key={`${opt}-${index}`} value={opt}>{opt}</option>
                ))}
            </select>
        );
    }
    
    // CASO B: FALLBACK A INPUT (Solo si debería ser select pero no hay datos)
    // Esto permite escribir manualmente si falla la API o no hay lotes
    const isConfiguredAsSelect = isExplicitlySelect || field.apiMap || field.apiEndpoint;
    
    if (isConfiguredAsSelect && !isNumericField && !isDateField) {
        return (
            <input 
                type="text" 
                value={value || ""} 
                onChange={(e) => onChange(e.target.value)} 
                required={field.required}
                placeholder={isManualMode ? "Escriba manualmente..." : "Sin datos (Escriba manual)"}
                className={`form-input-manual ${rowIndex !== null && rowIndex !== undefined ? "table-input-expandable" : ""}`}
                style={{
                    backgroundColor: isManualMode ? '#ffffff' : '#fffbeb',
                    border: '1px solid #3b82f6',
                    borderStyle: isManualMode ? 'solid' : 'dashed'
                }}
            />
        );
    }

    // 8. INPUTS COMUNES (Resto de tipos)
    const commonProps = { 
      value: value || "", 
      onChange: (e) => onChange(e.target.value), 
      required: field.required, 
      placeholder: field.placeholder || "",
      disabled: field.readonly,
      className: rowIndex !== null && rowIndex !== undefined ? "table-input-expandable" : ""
    };
    
    const fieldLabel = field.label || field.header || "";
    
    if (fieldLabel.includes('\n')) return <textarea {...commonProps} rows="2" />;
    
    // Lógica para validación numérica (porcentajes, enteros)
    const labelLower = fieldLabel.toLowerCase();
    // ⚠️ NO se adivina por la palabra "glaseo": "PESO BRUTO CON GLASEO" es un
    // PESO en libras, y al marcarlo como porcentaje se topaba en 100 (escribías
    // 5230 y quedaba 100). Un porcentaje es el tipo "percentage" o un nombre
    // que realmente diga % / por ciento / porcentaje.
    const isPercentage = field.type === 'percentage'
      || labelLower.includes('%')
      || labelLower.includes('por ciento')
      || labelLower.includes('porcentaje');

    // 🕐 ¿ESTE CAMPO ES UNA HORA?
    // En el PD-06 la columna «HORA INICIO» está guardada con tipo "date": al
    // llenar/editar salía el calendario "dd/mm/aaaa" en vez del reloj y el valor
    // ("01:00") quedaba inválido. Se decide por el NOMBRE y también por la FORMA
    // del valor ya guardado.
    const esHoraPorNombre = /hora/.test(labelLower)
      && !/fecha|vencim|caduc|d[ií]a/.test(labelLower);
    const pareceHora = (v) => /^\d{1,2}:\d{2}(:\d{2})?$/.test(String(v ?? '').trim());
    const soloHora = (v) => {
      const m = String(v ?? '').trim().match(/(\d{1,2}):(\d{2})/);
      return m ? `${m[1].padStart(2, '0')}:${m[2]}` : String(v ?? '').trim();
    };
    const esHoraEsteCampo = field.type !== 'time'
      && (esHoraPorNombre || pareceHora(commonProps.value));

    /** Input de hora 24 h (dos desplegables), reutilizado por date/time/datetime. */
    const renderHora24 = () => (
      <HoraInput24
        value={soloHora(commonProps.value)}
        onChange={(v) => commonProps.onChange({ target: { value: v } })}
        disabled={commonProps.disabled}
        marcarVacio={/(inici|entrada|final|salida|termin)/i.test(String(field.label || field.name || ''))}
        turno={(() => {
          const t = Object.entries(headerData || {}).find(([k]) => /turno/i.test(k))?.[1];
          const v = String(t || '').toLowerCase();
          if (/noche|nocturno/.test(v)) return 'noche';
          if (/d[ií]a|diurno/.test(v)) return 'dia';
          return undefined;
        })()}
        desde={horaInicioDeLaFila}
        sinAvisos
        validarOrden
      />
    );
    // ⚠️ NO adivinar por el nombre de la columna si un campo admite decimales.
    // Antes existía un "shouldBeInteger" que, si el título contenía "cantidad", "cajas",
    // "unidades", "piezas" o "número", redondeaba el valor al salir del campo: escribías
    // 2.5 y se guardaba 3. En producción se pesan medias cajas y medias unidades, así que
    // todos los campos numéricos aceptan decimales.
    
    switch (field.type) {
        // ✅ Nota estática — muestra el texto definido en la plantilla (no editable por el usuario)
        case "nota":
          return (
            <div style={{
              background: '#faf5ff',
              border: '1px solid #c4b5fd',
              borderLeft: '4px solid #7c3aed',
              borderRadius: '6px',
              padding: '12px 16px',
              fontSize: '0.9rem',
              color: '#3b1d72',
              lineHeight: '1.7',
            }}>
              <TextoEnriquecido texto={field.staticContent} />
            </div>
          );

        // ✅ Campo de imagen — si tiene imagen estática la muestra fija, si no sube a Cloudinary
        case "image":
          // Imagen estática definida en la plantilla: solo mostrar
          if (field.staticImage) {
            return (
              <div>
                <img
                  src={field.staticImage}
                  alt={field.label || 'Imagen'}
                  style={{ maxWidth: '100%', maxHeight: '300px', borderRadius: '6px', border: '1px solid #e5e7eb', display: 'block' }}
                />
              </div>
            );
          }
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <input 
                type="file" 
                accept="image/*"
                capture="environment"
                onChange={async (e) => {
                  const file = e.target.files[0];
                  if (!file) return;

                  // Verificar tamaño (max 5MB)
                  if (file.size > 5 * 1024 * 1024) {
                    alert('⚠️ La imagen es muy grande. Máximo 5MB.');
                    return;
                  }

                  // Mostrar indicador de carga temporal
                  onChange('__uploading__');

                  try {
                    // ☁️ Subir a Cloudinary
                    const formData = new FormData();
                    formData.append('file', file);
                    formData.append('upload_preset', CLOUDINARY_CONFIG.uploadPreset);
                    formData.append('folder', 'frigo-formularios');

                    const response = await fetch(
                      `https://api.cloudinary.com/v1_1/${CLOUDINARY_CONFIG.cloudName}/image/upload`,
                      { method: 'POST', body: formData }
                    );

                    if (!response.ok) {
                      throw new Error(`Cloudinary error: ${response.status}`);
                    }

                    const data = await response.json();
                    console.log('✅ Imagen subida a Cloudinary:', data.secure_url);
                    
                    // Guardar la URL de Cloudinary (no Base64)
                    onChange(data.secure_url);
                  } catch (err) {
                    console.error('❌ Error subiendo imagen a Cloudinary:', err);
                    alert('❌ Error al subir la imagen. Intenta de nuevo.');
                    onChange(''); // Limpiar estado de carga
                  }
                }}
                required={field.required}
                style={{
                  padding: '8px',
                  border: '2px dashed #3b82f6',
                  borderRadius: '6px',
                  cursor: 'pointer'
                }}
              />
              {/* Indicador de carga */}
              {value === '__uploading__' && (
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '20px',
                  background: '#eff6ff',
                  borderRadius: '8px',
                  border: '1px solid #bfdbfe'
                }}>
                  <div style={{
                    width: '24px',
                    height: '24px',
                    border: '3px solid #3b82f6',
                    borderTopColor: 'transparent',
                    borderRadius: '50%',
                    animation: 'spin 1s linear infinite'
                  }} />
                  <span style={{ color: '#1d4ed8', fontWeight: 600 }}>
                    ☁️ Subiendo imagen a la nube...
                  </span>
                </div>
              )}
              {/* Preview de la imagen subida */}
              {value && value !== '__uploading__' && (
                <div style={{ position: 'relative' }}>
                  <img 
                    src={urlImagen(value)} 
                    alt="Preview" 
                    style={{ 
                      maxWidth: '100%', 
                      maxHeight: '300px',
                      borderRadius: '6px',
                      border: '1px solid #e5e7eb'
                    }} 
                  />
                  {/* Badge indicando que está en la nube */}
                  {value.includes('cloudinary.com') && (
                    <span style={{
                      position: 'absolute',
                      top: '5px',
                      left: '5px',
                      background: 'rgba(16, 185, 129, 0.9)',
                      color: 'white',
                      padding: '3px 8px',
                      borderRadius: '4px',
                      fontSize: '11px',
                      fontWeight: 600
                    }}>
                      ☁️ En la nube
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => onChange('')}
                    style={{
                      position: 'absolute',
                      top: '5px',
                      right: '5px',
                      background: '#ef4444',
                      color: 'white',
                      border: 'none',
                      borderRadius: '4px',
                      padding: '5px 10px',
                      cursor: 'pointer',
                      fontSize: '12px'
                    }}
                  >
                    🗑️ Eliminar
                  </button>
                </div>
              )}
            </div>
          );
        
        // ✅ NUEVO: Radio buttons (casillas de selección única)
        // Cuando está dentro de una tabla (rowIndex != null) → select compacto
        case "radio":
          if (rowIndex !== null && rowIndex !== undefined) {
            // Versión compacta para tablas: select dropdown
            return (
              <select
                value={value || ''}
                onChange={(e) => onChange(e.target.value)}
                style={{
                  padding: '4px 6px',
                  border: value ? '2px solid #3b82f6' : '1px solid #d1d5db',
                  borderRadius: '5px',
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                  backgroundColor: value ? '#eff6ff' : 'white',
                  color: value ? '#1d4ed8' : '#374151',
                  fontWeight: value ? '600' : '400',
                  minWidth: '70px',
                  width: '100%',
                  maxWidth: '110px',
                }}
              >
                <option value="">--</option>
                {options.map((option, index) => (
                  <option key={index} value={option}>{option}</option>
                ))}
              </select>
            );
          }
          // Versión completa para secciones (fuera de tabla)
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {options.map((option, index) => (
                <label 
                  key={`radio-${field.label}-${index}`}
                  style={{ 
                    display: 'flex', 
                    alignItems: 'center', 
                    gap: '8px',
                    padding: '8px 12px',
                    border: value === option ? '2px solid #3b82f6' : '1px solid #e5e7eb',
                    borderRadius: '6px',
                    cursor: 'pointer',
                    backgroundColor: value === option ? '#eff6ff' : 'white',
                    transition: 'all 0.2s'
                  }}
                >
                  <input
                    type="radio"
                    name={`radio-${field.label}-${rowIndex !== null ? rowIndex : 'solo'}`}
                    value={option}
                    checked={value === option}
                    onChange={(e) => onChange(e.target.value)}
                    required={field.required && index === 0}
                    style={{ cursor: 'pointer' }}
                  />
                  <span style={{ fontSize: '14px' }}>{option}</span>
                </label>
              ))}
            </div>
          );
        
        // ✅ Checkbox (casillas de selección múltiple o toggle simple)
        case "checkbox":
          // Si no hay opciones, renderizar como select desplegable Sí / No / -
          if (!options || options.length === 0) {
            const siNoOptions = ['Sí', 'No', '-'];
            if (rowIndex !== null && rowIndex !== undefined) {
              // Versión compacta para tablas
              return (
                <select
                  value={value || ''}
                  onChange={(e) => onChange(e.target.value)}
                  style={{
                    padding: '4px 6px',
                    border: value && value !== '-' ? '2px solid #10b981' : '1px solid #d1d5db',
                    borderRadius: '5px',
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                    backgroundColor: value === 'Sí' ? '#d1fae5' : value === 'No' ? '#fee2e2' : 'white',
                    color: value === 'Sí' ? '#065f46' : value === 'No' ? '#991b1b' : '#374151',
                    fontWeight: value && value !== '-' ? '600' : '400',
                    minWidth: '70px',
                    width: '100%',
                    maxWidth: '110px',
                  }}
                >
                  <option value="">--</option>
                  {siNoOptions.map((opt, i) => (
                    <option key={i} value={opt}>{opt}</option>
                  ))}
                </select>
              );
            }
            // Versión para secciones (fuera de tabla)
            return (
              <select
                value={value || ''}
                onChange={(e) => onChange(e.target.value)}
                className="form-select"
              >
                <option value="">Seleccione...</option>
                {siNoOptions.map((opt, i) => (
                  <option key={i} value={opt}>{opt}</option>
                ))}
              </select>
            );
          }
          // Valor es un array de strings separadas por coma
          const selectedValues = value ? value.split(',').map(v => v.trim()) : [];
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {options.map((option, index) => {
                const isChecked = selectedValues.includes(option);
                return (
                  <label 
                    key={`checkbox-${field.label}-${index}`}
                    style={{ 
                      display: 'flex', 
                      alignItems: 'center', 
                      gap: '8px',
                      padding: '8px 12px',
                      border: isChecked ? '2px solid #10b981' : '1px solid #e5e7eb',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      backgroundColor: isChecked ? '#d1fae5' : 'white',
                      transition: 'all 0.2s'
                    }}
                  >
                    <input
                      type="checkbox"
                      value={option}
                      checked={isChecked}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        let newValues = [...selectedValues];
                        if (checked) {
                          newValues.push(option);
                        } else {
                          newValues = newValues.filter(v => v !== option);
                        }
                        onChange(newValues.join(', '));
                      }}
                      style={{ cursor: 'pointer' }}
                    />
                    <span style={{ fontSize: '14px' }}>{option}</span>
                  </label>
                );
              })}
            </div>
          );
        
        case "textarea": return <textarea {...commonProps} rows="3" />;
        case "date":
          // 🕐 «HORA …» guardada como date: se dibuja el reloj, no el calendario.
          if (esHoraEsteCampo) return renderHora24();
          return <input type="date" {...commonProps} />;
        case "time":
          return renderHora24();
        case "datetime":
          if (esHoraEsteCampo) return renderHora24();
          return <input type="datetime-local" {...commonProps} />;
        
        case "calculated":
        case "formula":
          return (
            <input 
              type="text" 
              value={value || "0.00"} 
              readOnly 
              className="calculated-field" 
              style={{ background: '#f0fdf4', fontWeight: 'bold', color: '#166534', cursor: 'not-allowed' }} 
            />
          );
        
        case "number": 
        case "temperature": 
        case "percentage":
          // Si es percentage CON fórmula → campo calculado (solo lectura)
          if (field.type === 'percentage' && field.formula) {
            return (
              <input 
                type="text" 
                value={value ? `${value}%` : "0.00%"} 
                readOnly 
                className="calculated-field" 
                style={{ background: '#fef3c7', fontWeight: 'bold', color: '#92400e', cursor: 'not-allowed' }} 
              />
            );
          }
          if (field.type === 'calculated' || field.readonly) {
            return <input type="text" value={value || "0.00"} readOnly style={{ backgroundColor: '#f3f4f6', fontWeight: 'bold', color: '#374151', cursor: 'not-allowed'}} />;
          }

          const handlePercentageChange = (e) => {
            const rawValue = (e.target.value || '').replace(',', '.');
            const numericOnly = rawValue.replace(/[^0-9.]/g, '');

            if (!numericOnly) {
              onChange('');
              return;
            }

            const firstDot = numericOnly.indexOf('.');
            const normalized = firstDot >= 0
              ? `${numericOnly.slice(0, firstDot + 1)}${numericOnly.slice(firstDot + 1).replace(/\./g, '')}`
              : numericOnly;

            const numValue = Number.parseFloat(normalized);
            if (Number.isNaN(numValue)) {
              onChange('');
              return;
            }

            const clamped = Math.max(0, Math.min(100, numValue));
            onChange(`${clamped}%`);
          };
          
          const handleNumberChange = (e) => {
            let inputValue = e.target.value;
            if (isPercentage && inputValue !== '') {
              const numValue = parseFloat(inputValue);
              if (numValue > 100) inputValue = '100';
              if (numValue < 0) inputValue = '0';
            }
            onChange(inputValue);
          };

          if (field.type === 'percentage') {
            const _pctNum = parseFloat((value || '').replace('%', ''));
            const _pctBase = field.percentBase ? Number(field.percentBase) : null;
            const _pctResult = _pctBase && !isNaN(_pctNum) ? ((_pctNum / 100) * _pctBase) : null;
            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <input
                  type="text"
                  value={value || ""}
                  onChange={handlePercentageChange}
                  required={field.required}
                  placeholder={field.placeholder || "Ej: 20%"}
                  className={rowIndex !== null && rowIndex !== undefined ? "table-input-expandable" : ""}
                />
                {_pctBase && (
                  <span style={{ fontSize: '12px', color: '#065f46', background: '#d1fae5', padding: '3px 8px', borderRadius: '4px', fontWeight: '500' }}>
                    {value && !isNaN(_pctNum)
                      ? `${_pctNum}% de ${_pctBase} = ${_pctResult.toFixed(2)}`
                      : `% de ${_pctBase}`}
                  </span>
                )}
              </div>
            );
          }
          
          // Si es tipo temperature, envolver con indicador °C
          if (field.type === 'temperature') {
            return (
              <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                <input 
                  type="number" 
                  step="0.01"
                  value={value || ""} 
                  onChange={handleNumberChange}
                  required={field.required}
                  placeholder={field.placeholder || "°C"}
                  style={{ flex: 1, minWidth: 0 }}
                  className={rowIndex !== null && rowIndex !== undefined ? "table-input-expandable" : ""}
                />
                <span style={{ fontSize: '0.75rem', color: '#6b7280', fontWeight: 600, whiteSpace: 'nowrap' }}>°C</span>
              </div>
            );
          }
          
          return (
            <input
              type="number"
              step="any"
              min={isPercentage ? "0" : undefined}
              max={isPercentage ? "100" : undefined}
              value={value || ""}
              onChange={handleNumberChange}
              required={field.required}
              placeholder={field.placeholder || ""}
              className={rowIndex !== null && rowIndex !== undefined ? "table-input-expandable" : ""}
            />
          );
        
        default: return <input type="text" {...commonProps} />;
    }
  }, [apiMovimientoData, apiDetailsData, apiCatalogData, forceRenderKey, selectedLotes, lotesConfirmados]);

  /**
   * ¿Hay algo escrito como para que valga la pena respaldar?
   * Sin esto, una pestaña abierta y en blanco durante una hora ensuciaría
   * "Mis Borradores" con un borrador vacío. Las claves internas (_calc_,
   * _apiCodigoDe, _rowSpan…) no cuentan como dato cargado.
   */
  const hayAlgoCargado = () => {
    const conTexto = (v) => String(v ?? '').trim() !== '';
    if (Object.values(headerData || {}).some(conTexto)) return true;
    return (bodyData || []).some(el => {
      if (el?.type === 'section') return Object.values(el.data || {}).some(conTexto);
      if (el?.type === 'table') {
        return (el.data || []).some(fila =>
          Object.entries(fila || {}).some(([k, v]) => !k.startsWith('_') && conTexto(v))
        );
      }
      return false;
    });
  };

  // --- GUARDADO DE BORRADOR (Base de datos - persiste hasta 7 días) ---
  const handleSaveDraft = async (opciones = {}) => {
    if (!puede('borradores.guardar')) return;
    // `silencioso` = respaldo automático de cada hora: guarda igual, pero sin
    // avisos, sin cerrar la pestaña y sin tocar lo que el operario está viendo.
    // (Como onClick recibe el evento del botón, el flag queda en false ahí.)
    const silencioso = opciones?.silencioso === true;

    // 🛡️ Guard contra doble ejecución
    if (isDraftSavingRef.current) {
      console.warn('📋 [DRAFT] ⚠️ Ya hay un guardado de borrador en curso, ignorando click duplicado');
      return;
    }
    // El respaldo automático no aplica al editar un formulario ya guardado:
    // ahí no hay borrador que hacer.
    if (silencioso && (id || !selectedTemplate || !hayAlgoCargado())) return;
    isDraftSavingRef.current = true;
    
    console.log('📋 [DRAFT] === INICIO handleSaveDraft ===' );
    console.log('📋 [DRAFT] selectedTemplate:', selectedTemplate?.templateID, selectedTemplate?.nombre);
    console.log('📋 [DRAFT] currentDraftId:', currentDraftId);
    console.log('📋 [DRAFT] activeTabIndex:', activeTabIndex);
    
    if (!selectedTemplate) {
      console.warn('📋 [DRAFT] ❌ No hay plantilla seleccionada, abortando.');
      if (!silencioso) alert('⚠️ Selecciona una plantilla primero');
      isDraftSavingRef.current = false;
      return;
    }

    // ☁️ Verificar que no haya imágenes subiendo a Cloudinary
    const hasUploadingImages = bodyData.some(element => {
      if (element.type === 'section' && element.data) {
        return Object.values(element.data).some(v => v === '__uploading__');
      }
      if (element.type === 'table' && Array.isArray(element.data)) {
        return element.data.some(row => Object.values(row).some(v => v === '__uploading__'));
      }
      return false;
    });
    if (hasUploadingImages) {
      console.warn('📋 [DRAFT] ❌ Hay imágenes subiendo, abortando.');
      // En el respaldo automático no se avisa: se intenta de nuevo en una hora.
      if (!silencioso) alert('⏳ Espera a que terminen de subir las imágenes antes de guardar.');
      isDraftSavingRef.current = false;
      return;
    }
    
    if (!silencioso) setDraftSaving(true);
    
    try {
      const currentUser = authService.getCurrentUser();
      console.log('📋 [DRAFT] Usuario:', currentUser?.username || currentUser?.nombre);

      // 🔐 SIN SESIÓN NO SE GUARDA EL BORRADOR.
      // Antes, si no había usuario, el borrador se grababa a nombre de "Anónimo"
      // y quedaba HUÉRFANO: "Mis Borradores" filtra por nombre de usuario, así
      // que no le aparecía a nadie y parecía borrado. Pasó con el FOR-CC-20 del
      // 01/09 (borrador 1456, 17 filas de tinas). Mejor no guardar y avisar: la
      // pestaña queda abierta con todo lo escrito, así que no se pierde nada.
      const usuarioBorrador = currentUser?.username || currentUser?.nombre || '';
      if (!usuarioBorrador) {
        if (silencioso) {
          console.warn('📋 [DRAFT] Respaldo automático omitido: no hay sesión activa');
          return;
        }
        alert(
          '🔐 NO SE PUDO GUARDAR EL BORRADOR\n\n' +
          'Tu sesión ya no está activa, así que el borrador quedaría sin dueño y ' +
          'no te aparecería en «Mis Borradores».\n\n' +
          'NO CIERRES ESTA PESTAÑA: lo que llenaste sigue acá.\n' +
          'Inicia sesión otra vez en otra pestaña y vuelve a darle a Guardar borrador.'
        );
        return;
      }
      
      // Calcular progreso estimado
      const totalFields = Object.keys(headerData).length + bodyData.length;
      const filledFields = Object.values(headerData).filter(v => v && v !== '').length + 
                          bodyData.filter(b => {
                            if (b.type === 'section') return Object.values(b.data || {}).some(v => v && v !== '');
                            if (b.type === 'table') return (b.data || []).some(row => Object.values(row).some(v => v && v !== ''));
                            return false;
                          }).length;
      const progress = totalFields > 0 ? Math.round((filledFields / totalFields) * 100) : 0;
      console.log('📋 [DRAFT] Progreso calculado:', progress, '%');
      
      // 🖊️ Firmas COMPLETAS (con su imagen y metadatos), no solo `hasFirma`
      const firmasParaBorrador = firmasParaGuardar(firmasData);
      const firmadosGuardados = Object.values(firmasParaBorrador).filter(tieneFirma).length;
      console.log(`📋 [DRAFT] Firmas conservadas en el borrador: ${firmadosGuardados}`);
      
      const draftPayload = {
        templateID: selectedTemplate.templateID,
        templateName: selectedTemplate.nombre || selectedTemplate.templateName || '',
        templateCodigo: selectedTemplate.codigo || '',
        userName: usuarioBorrador,
        userEmail: currentUser?.email || '',
        userRole: currentUser?.rol || '',
        headerData: JSON.stringify(headerData),
        bodyData: JSON.stringify(bodyData),
        firmasData: JSON.stringify(firmasParaBorrador),
        templateSnapshot: JSON.stringify(selectedTemplate),
        progress: Math.min(progress, 100),
        nota: ''
      };
      
      const method = currentDraftId ? 'PUT' : 'POST';
      const url = currentDraftId 
        ? `${API_BASE_URL}/FormDrafts/${currentDraftId}` 
        : `${API_BASE_URL}/FormDrafts`;
      
      console.log(`📋 [DRAFT] Enviando ${method} a ${url}`);
      console.log('📋 [DRAFT] Payload templateID:', draftPayload.templateID);
      
      const response = await fetch(url, {
        method: method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draftPayload)
      });
      
      console.log('📋 [DRAFT] Response status:', response.status, response.statusText);
      
      if (!response.ok) {
        const errorText = await response.text();
        console.error('📋 [DRAFT] ❌ Error response body:', errorText);
        throw new Error(errorText);
      }
      
      const savedDraft = await response.json();
      const draftId = savedDraft.draftID || savedDraft.DraftID;
      setCurrentDraftId(draftId);
      // 🔐 Guardar cuenta como actividad: la sesión vuelve a arrancar sus horas.
      authService.renewSession();

      // El respaldo automático termina acá: NO cierra la pestaña, no limpia el
      // autoguardado local y no marca el formulario como guardado — el operario
      // sigue trabajando exactamente donde estaba y ni se entera.
      if (silencioso) {
        console.log(`📋 [DRAFT] 💾 Respaldo automático guardado (ID: ${draftId})`);
        return;
      }

      setHasUnsavedChanges(false);
      
      console.log(`📋 [DRAFT] ✅ Borrador guardado exitosamente (ID: ${draftId})`);
      
      // Limpiar autosave de localStorage para esta plantilla
      const autosaveKey = `${AUTOSAVE_KEY_PREFIX}${selectedTemplate.templateID}`;
      localStorage.removeItem(autosaveKey);
      console.log('📋 [DRAFT] 🗑️ Autosave localStorage limpiado:', autosaveKey);
      
      // CERRAR PESTAÑA INMEDIATAMENTE
      const indexToRemove = activeTabIndex;
      console.log('📋 [DRAFT] Cerrando pestaña index:', indexToRemove, 'de', openTabs.length, 'pestañas INMEDIATAMENTE');
      
      // Cerrar la pestaña del formulario guardado como borrador
      setOpenTabs(prevTabs => {
        const newTabs = prevTabs.filter((_, i) => i !== indexToRemove);
        console.log('📋 [DRAFT] Pestañas restantes:', newTabs.length);
        
        if (newTabs.length === 0) {
          // Era la última pestaña: volver al selector de plantillas
          console.log('📋 [DRAFT] Última pestaña cerrada, volviendo al selector');
          localStorage.removeItem(TABS_PERSISTENCE_KEY);
          setSelectedTemplate(null);
          setLotesConfirmados(false);
          setSelectedLotes([]);
          setActiveTabIndex(0);
          setCurrentDraftId(null);
      formularioGuardadoRef.current = null;
        } else {
          // Quedan otras pestañas: cambiar a la siguiente
          const nextIndex = Math.max(0, indexToRemove - 1);
          const nextTab = newTabs[nextIndex];
          console.log('📋 [DRAFT] Cambiando a pestaña:', nextIndex, nextTab?.templateName);
          
          localStorage.setItem(TABS_PERSISTENCE_KEY, JSON.stringify({
            tabs: newTabs,
            activeIdx: nextIndex,
            usuario: usuarioDeLaSesion(),
                         nextId: nextTabId
          }));
          
          setActiveTabIndex(nextIndex);
          setSelectedTemplate(nextTab.template);
          setHeaderData(nextTab.headerData || {});
          setBodyData(nextTab.bodyData || []);
          setFirmasData(nextTab.firmasData || {});
          setLotesConfirmados(nextTab.lotesConfirmados || false);
          setSelectedLotes(nextTab.selectedLotes || []);
          setCurrentDraftId(nextTab.draftId || null);
        }
        return newTabs;
      });
      
      // Mostrar confirmación DESPUÉS de cerrar pestaña
      setShowDraftSuccess(true);
      setAutoSaveStatus('draft-saved');
      setTimeout(() => {
        setShowDraftSuccess(false);
        setAutoSaveStatus('');
      }, 2500);
      
    } catch (err) {
      console.error('📋 [DRAFT] ❌ Error completo:', err);
      console.error('📋 [DRAFT] ❌ Stack:', err.stack);
      // El respaldo automático no molesta con avisos: se reintenta en una hora.
      if (!silencioso) alert(`❌ Error al guardar borrador: ${err.message}`);
    } finally {
      setDraftSaving(false);
      isDraftSavingRef.current = false;
      console.log('📋 [DRAFT] === FIN handleSaveDraft ===');
    }
  };

  // ⏳ RESPALDO AUTOMÁTICO CADA HORA
  //
  // El timer se arma una sola vez por formulario abierto. Si dependiera de
  // headerData/bodyData se reiniciaría con cada tecla y no llegaría a la hora
  // nunca, así que la función que guarda se deja en una ref siempre fresca:
  // el intervalo llama a la última versión, con los datos del momento.
  const respaldoBorradorRef = useRef(() => {});
  useEffect(() => {
    respaldoBorradorRef.current = () => handleSaveDraft({ silencioso: true });
  });

  useEffect(() => {
    if (!selectedTemplate || id) return;   // al editar un formulario guardado no hay borrador
    console.log('⏳ [DRAFT-AUTO] Respaldo automático activado (cada 1 h)');
    const intervalo = setInterval(() => respaldoBorradorRef.current?.(), DRAFT_AUTOSAVE_INTERVAL);
    return () => {
      console.log('⏳ [DRAFT-AUTO] Respaldo automático desactivado');
      clearInterval(intervalo);
    };
  }, [selectedTemplate?.templateID, id]);

  // --- GUARDADO FINAL (POST / PUT) ---
  /**
   * Campo de fecha del encabezado, si la plantilla tiene uno.
   * Se busca por nombre y se descartan los de vencimiento y versión, que
   * también dicen "fecha" pero no son la del registro.
   */
  const campoFechaDelFormulario = () => {
    const campos = selectedTemplate?.headerFields || [];
    const f = campos.find(c => {
      const l = String(c?.label || '').toUpperCase();
      if (!l.includes('FECHA')) return false;
      return !/VENCIM|CADUC|VERSION|EXPIR|NACIM/.test(l);
    });
    return f?.label || null;
  };

  /**
   * 🐟 Avisos (amarillo) cuando una fila de una tabla dice una especie distinta
   * a la del encabezado del formulario.
   *
   * Mira TODAS las tablas, sin depender de que la plantilla tenga marcado el
   * control por código (`validarEspecieCodigo`). Antes el aviso solo salía si
   * alguien había configurado esa marca en esa tabla; en planta no se configura
   * nunca, así que el panel de alertas no mostraba nada de especie y el
   * formulario se guardaba mezclando pescados sin que nadie se enterara.
   *
   * Los formatos que mezclan especies a propósito (FOR-PD-05 / 10 / 14 / 15)
   * quedan afuera, igual que antes.
   */
  const avisosDeEspecieTablas = (header, cuerpo, elementosDeCuerpo) => {
    const salida = [];
    const codigoForm = String(selectedTemplate?.codigo || '').toUpperCase().trim();
    if (['FOR-PD-05', 'FOR-PD-10', 'FOR-PD-14', 'FOR-PD-15'].includes(codigoForm)) return salida;

    (elementosDeCuerpo || []).forEach((el, ei) => {
      if (el?.type !== 'table') return;
      // La especie del formulario: el campo que eligió la plantilla o, si no
      // hay, el primer campo del encabezado que hable de especie.
      const especie = especieDelEncabezado(header, el.especieHeaderField);
      if (!especie) return;

      const filas = cuerpo?.[ei]?.data || cuerpo?.[ei]?.rows || [];
      const malas = [];
      (Array.isArray(filas) ? filas : []).forEach((fila, fi) => {
        if (!fila || typeof fila !== 'object') return;
        if (!especieDeFilaNoCoincide(especie, fila)) return;
        malas.push({ fi, texto: textoEspecieQueNoCoincide(especie, fila) });
      });
      if (malas.length === 0) return;

      // Un aviso por tabla (no uno por fila): con 20 filas mal el panel se
      // hacía ilegible y se perdían los demás avisos.
      const ejemplo = malas.slice(0, 3)
        .map(m => `fila ${m.fi + 1}${m.texto ? ` ("${m.texto}")` : ''}`)
        .join(', ');
      salida.push(
        `🐟 ${el.title || `Tabla ${ei + 1}`}: ${malas.length} fila(s) con especie distinta a ${especie} → ${ejemplo}`
        + (malas.length > 3 ? ` … y ${malas.length - 3} más` : '')
      );
    });

    return salida;
  };

  /** Abre la vista previa. El guardado real corre al confirmar. */
  /** Avisos (amarillo) y bloqueos (rojo) que se muestran al lado de la previa. */
  const calcularAvisosPrevia = () => {
    const avisos = [];
    const bloqueos = [];
    if (!selectedTemplate) return { avisos, bloqueos };

    // 📅 Fecha
    avisosDeFecha({ headerData }, 30).forEach(a => avisos.push(`📅 ${a}`));

    // ⏱️ Horarios (inicio > fin, >12 h) y horas contra el turno
    const horarios = validarHorariosFormulario(bodyData, selectedTemplate.bodyElements);
    (horarios.errores || []).forEach(e =>
      avisos.push(`⏱️ ${e.tabla}, fila ${e.fila}: ${e.horaInicio} → ${e.horaFin}. ${e.motivo}`));
    const porTurno = revisarHorariosDelFormulario({
      headerData,
      bodyData,
      bodyElements: selectedTemplate.bodyElements,
    });
    (porTurno.errores || []).forEach(e => avisos.push(`⏱️ ${e}`));
    (porTurno.avisos || []).forEach(a => avisos.push(`⏱️ ${a}`));
    // ⏱️ Hora suelta por fila
    avisosHorasIncompletas(bodyData, selectedTemplate.bodyElements)
      .forEach(a => avisos.push(`⏱️ ${a}`));

    // ⚠️ Turno vs Control del Personal: AVISA (no bloquea).
    const turnoHdr = normalizarTurno(turnoDelEncabezado(headerData));
    if (turnoHdr) {
      bloqueTurnoControlPersonal(bodyData, selectedTemplate.bodyElements, turnoHdr)
        .forEach(b => avisos.push(`⏱️ Turno ${turnoHdr === 'noche' ? 'NOCHE' : 'DÍA'}: ${b}`));
    }

    // 🐟 Especie vs lo cargado en las tablas: AVISA en amarillo (no bloquea).
    avisosDeEspecieTablas(headerData, bodyData, selectedTemplate.bodyElements)
      .forEach(a => avisos.push(a));

    // ⚖️ MP vs PT (producción > materia prima)
    const avisosMp = (selectedTemplate.bodyElements || [])
      .map((el, idx) => validarMateriaPrimaVsProduccion(el, selectedTemplate.bodyElements, bodyData, idx))
      .filter(r => r.aplica && !r.ok);
    avisosMp.forEach(r => avisos.push(`⚖️ ${r.mensaje}`));

    // ✍️ Firma obligatoria
    const puestosFirma = (selectedTemplate.firmas || []).filter(f => f?.puesto);
    if (puestosFirma.length > 0 && puestosFirma.every(f => !firmasData[f.puesto])) {
      bloqueos.push(`✍️ Falta la firma de responsabilidad (${puestosFirma.map(f => f.puesto).join(', ')})`);
    }

    // ⚖️ Peso de producción obligatorio
    (selectedTemplate.bodyElements || []).forEach((el, ei) => {
      if (el?.type !== 'table') return;
      const filas = bodyData[ei]?.data || [];
      const conDatos = filas.filter(row =>
        row && Object.entries(row).some(([k, v]) => !k.startsWith('_') && v != null && String(v).trim() !== ''));
      if (conDatos.length === 0) return;
      (el.columns || []).forEach(col => {
        if (!col?.required || col.rol !== 'pesoProducido') return;
        const clave = col.label || col.name;
        if (!clave) return;
        const sinPeso = conDatos.filter(row => row[clave] == null || String(row[clave]).trim() === '').length;
        if (sinPeso > 0) bloqueos.push(`⚖️ ${el.title || 'Tabla'}: ${sinPeso} fila(s) sin peso`);
      });
    });

    // ❗ Obligatorios vacíos
    for (const f of (selectedTemplate.headerFields || [])) {
      if (!f?.required) continue;
      const k = f.label || f.name;
      if (k && String(headerData[k] ?? '').trim() === '') bloqueos.push(`❗ Obligatorio vacío: ${k}`);
    }
    (selectedTemplate.bodyElements || []).forEach((el, ei) => {
      if (el?.type !== 'section') return;
      (el.fields || []).forEach(f => {
        if (!f?.required) return;
        const k = f.label || f.name;
        if (!k) return;
        const v = bodyData[ei]?.data?.[k] ?? bodyData[ei]?.[k];
        if (String(v ?? '').trim() === '') bloqueos.push(`❗ Obligatorio vacío: ${el.title || 'Sección'}: ${k}`);
      });
    });

    return { avisos, bloqueos };
  };

  const abrirPreviaGuardado = () => {
    if (isSavingRef.current || formSaving) return;
    if (!selectedTemplate) {
      alert('⚠️ No hay plantilla seleccionada. Selecciona una plantilla primero.');
      return;
    }

    const campoFecha = campoFechaDelFormulario();
    const filas = bodyData.reduce((n, el) =>
      n + (Array.isArray(el?.data) ? el.data.filter(r => r && !r._deleted).length : 0), 0);

    // El usuario se lee acá y no en el JSX: currentUser está declarado dentro
    // de otras funciones, no en el cuerpo del componente.
    const u = authService.getCurrentUser();

    // Copia editable de TODO el encabezado: tipo de proceso, turno, destino,
    // lote… Se trabaja sobre la copia y recién al confirmar se vuelca al
    // formulario, así "Seguir editando" no deja cambios a medias.
    const campos = (selectedTemplate?.headerFields || [])
      .filter(c => c?.label && !String(c.label).toLowerCase().startsWith('unlock'));

    const valores = {};
    for (const c of campos) valores[c.label] = headerData?.[c.label] ?? '';

    const { avisos, bloqueos } = calcularAvisosPrevia();
    setPreviaGuardado({
      campoFecha,
      campos,
      valores,
      filas,
      usuario: u?.nombreCompleto || u?.nombre || u?.username || '—',
      avisos,
      bloqueos,
    });
  };

  /** Confirma la previa: aplica la fecha si se cambió y guarda. */
  const confirmarPreviaGuardado = async () => {
    if (previaConfirmadaRef.current) return;
    previaConfirmadaRef.current = true;
    setTimeout(() => { previaConfirmadaRef.current = false; }, 2000);
    return confirmarPreviaGuardadoInterno();
  };

  const confirmarPreviaGuardadoInterno = () => {
    const previa = previaGuardado;
    setPreviaGuardado(null);
    if (!previa) return;

    // Qué cambió respecto de lo que había en el formulario.
    const cambios = {};
    for (const [clave, valor] of Object.entries(previa.valores || {})) {
      if (String(headerData?.[clave] ?? '') !== String(valor ?? '')) cambios[clave] = valor;
    }

    if (Object.keys(cambios).length > 0) {
      // Se escriben los cambios y el guardado queda pendiente: lo dispara el
      // efecto de abajo, ya con el estado actualizado. Llamar a handleSaveForm
      // acá mismo leería los valores viejos por el closure.
      setHeaderData(prev => ({ ...prev, ...cambios }));
      setGuardarTrasFecha(true);
      return;
    }

    handleSaveForm();
  };

  // Guarda recién cuando la fecha nueva ya está en headerData.
  useEffect(() => {
    if (!guardarTrasFecha) return;
    setGuardarTrasFecha(false);
    handleSaveForm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guardarTrasFecha, headerData]);

 const handleSaveForm = async () => {
    if (!puede(id ? 'formularios.editar' : 'formularios.crear')) {
      setError('Tu cuenta requiere permiso para guardar este formulario.');
      return;
    }
    // Guardar un formulario NUEVO sin ningun dato solo llena la lista de
    // registros vacios y, si esta pantalla ya guardo antes, podria pisar ese
    // registro con datos en blanco.
    if (!id) {
      const hayHeader = Object.values(headerData || {}).some(v => String(v ?? '').trim() !== '');
      const hayCuerpo = (Array.isArray(bodyData) ? bodyData : []).some(el => {
        const d = el?.data;
        if (Array.isArray(d)) return d.some(f => f && Object.entries(f).some(([k, v]) => !String(k).startsWith('_') && String(v ?? '').trim() !== ''));
        if (d && typeof d === 'object') return Object.values(d).some(v => String(v ?? '').trim() !== '');
        return false;
      });
      if (!hayHeader && !hayCuerpo) {
        alert('El formulario está vacío: no hay datos para guardar.');
        return;
      }
    }
    // 🛡️ Guard contra doble ejecución
    if (isSavingRef.current) {
      console.warn('💾 [SAVE] ⚠️ Ya hay un guardado en curso, ignorando click duplicado');
      return;
    }
    isSavingRef.current = true;
    setFormSaving(true);
    // 🔴 A partir de acá (intento de guardar) se marcan en rojo los obligatorios vacíos.
    setIntentoGuardar(true);
    
    console.log('💾 [SAVE] === INICIO handleSaveForm ===');
    console.log('💾 [SAVE] selectedTemplate:', selectedTemplate?.templateID, selectedTemplate?.nombre);
    console.log('💾 [SAVE] id (editando):', id || 'NUEVO');
    console.log('💾 [SAVE] activeTabIndex:', activeTabIndex);
    console.log('💾 [SAVE] openTabs.length:', openTabs.length);
    console.log('💾 [SAVE] headerData keys:', Object.keys(headerData));
    console.log('💾 [SAVE] bodyData elements:', bodyData.length);
    console.log('💾 [SAVE] firmasData keys:', Object.keys(firmasData));

    setError(null);
    setAvisosTurno('');

    // ⚠️ Avisos (NO bloquean): se juntan todos y se muestran en UN solo cuadro.
    const avisosGuardado = [];

    if (!selectedTemplate) {
      console.error('💾 [SAVE] ❌ No hay selectedTemplate, abortando');
      alert('⚠️ No hay plantilla seleccionada. Selecciona una plantilla primero.');
      isSavingRef.current = false;
      setFormSaving(false);
      return;
    }
    
    // ☁️ Verificar que no haya imágenes subiendo a Cloudinary
    const hasUploadingImages = bodyData.some(element => {
      if (element.type === 'section' && element.data) {
        return Object.values(element.data).some(v => v === '__uploading__');
      }
      if (element.type === 'table' && Array.isArray(element.data)) {
        return element.data.some(row => Object.values(row).some(v => v === '__uploading__'));
      }
      return false;
    });
    if (hasUploadingImages) {
      console.warn('💾 [SAVE] ❌ Hay imágenes subiendo, abortando');
      alert('⏳ Espera a que terminen de subir las imágenes antes de guardar.');
      isSavingRef.current = false;
      setFormSaving(false);
      return;
    }
    
    // 📅 FECHA ANTIGUA / FUTURA: aviso (no bloquea).
    const avisosFechaGuardar = avisosDeFecha({ headerData }, 30);
    avisosFechaGuardar.forEach(a => avisosGuardado.push(`📅 ${a}`));

    // ⚖️ NO SE PUEDE PRODUCIR MÁS DE LO QUE ENTRÓ.
    //    Las tablas con el control activado comparan su producción contra la
    //    materia prima declarada arriba. Se avisa pero NO se bloquea: con
    //    glaseo el peso de salida sube legítimamente, así que la última
    //    palabra la tiene el operario.
    // ⚖️ PESO de MP vs PT (producción > materia prima): aviso (no bloquea).
    const avisosMp = (selectedTemplate.bodyElements || [])
      .map((el, idx) => validarMateriaPrimaVsProduccion(el, selectedTemplate.bodyElements, bodyData, idx))
      .filter(r => r.aplica && !r.ok);
    avisosMp.forEach(r => avisosGuardado.push(`⚖️ ${r.mensaje}`));

    // ✍️ FIRMA DE RESPONSABILIDAD OBLIGATORIA.
    //    Se estaban guardando registros sin ninguna firma. Si la plantilla tiene
    //    puestos de firma, al menos uno tiene que estar firmado para guardar.
    const puestosFirma = (selectedTemplate.firmas || []).filter(f => f?.puesto);
    if (puestosFirma.length > 0) {
      const firmados = puestosFirma.filter(f => tieneFirma(firmasData[f.puesto]));
      if (firmados.length === 0) {
        console.warn('💾 [SAVE] ❌ Sin firma de responsabilidad, abortando');
        alert(
          '✍️ Falta la firma de responsabilidad.\n\n'
          + 'No se puede guardar un registro sin firmar. Firmá tu puesto abajo, '
          + 'en la sección de firmas, y volvé a guardar.\n\n'
          + `Puestos disponibles: ${puestosFirma.map(f => f.puesto).join(', ')}`
        );
        setError('Falta la firma de responsabilidad: firmá tu puesto antes de guardar.');
        isSavingRef.current = false;
        setFormSaving(false);
        // Abrir las firmas y llevar al operario hasta ahí: suelen quedar al final
        // del formulario y con el acordeón cerrado.
        setExpandedSections(prev => ({ ...prev, signatures: true }));
        setTimeout(() => {
          document.querySelector('.seccion-firmas')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 100);
        return;
      }
    }

    // ❗ CAMPOS OBLIGATORIOS VACÍOS: no se deja guardar con un campo obligatorio
    //    en blanco (encabezado y secciones). Así el operario ve "vacío" en rojo
    //    y no se graban registros incompletos.
    const obligatoriosVacios = [];
    for (const f of (selectedTemplate.headerFields || [])) {
      if (!f?.required) continue;
      const k = f.label || f.name;
      if (!k) continue;
      if (String(headerData[k] ?? '').trim() === '') obligatoriosVacios.push(k);
    }
    (selectedTemplate.bodyElements || []).forEach((el, ei) => {
      if (el?.type !== 'section') return;
      (el.fields || []).forEach(f => {
        if (!f?.required) return;
        const k = f.label || f.name;
        if (!k) return;
        const v = bodyData[ei]?.data?.[k] ?? bodyData[ei]?.[k];
        if (String(v ?? '').trim() === '') obligatoriosVacios.push(`${el.title || 'Sección'}: ${k}`);
      });
    });
    if (obligatoriosVacios.length > 0) {
      const detalle = obligatoriosVacios.slice(0, 12).map(x => `• ${x}`).join('\n');
      const mensaje = `❗ Faltan campos obligatorios:\n\n${detalle}` +
        (obligatoriosVacios.length > 12 ? `\n• … y ${obligatoriosVacios.length - 12} más` : '') +
        `\n\nCompletalos antes de guardar.`;
      console.warn('💾 [SAVE] ❌ Campos obligatorios vacíos', obligatoriosVacios);
      alert(mensaje);
      setError(mensaje);
      isSavingRef.current = false;
      setFormSaving(false);
      return;
    }

    const finalHeaderData = { ...headerData };

    // ⚠️ AUTO-ASIGNACIÓN DE FECHA — solo si está REALMENTE vacía.
    //
    // Acá había un bug que corrompía datos: la comprobación buscaba las claves
    // 'fecha', 'Fecha', 'date', 'Date' EXACTAS. El campo de las plantillas se
    // llama "FECHA" en mayúsculas, así que nunca coincidía: el sistema daba por
    // hecho que faltaba la fecha y la pisaba con la de hoy.
    //
    // En la práctica: se llenaban formularios el día 9, quedaban en borrador, y
    // al guardarlos el 10 la fecha pasaba a ser el 10. Lo que parecía "el
    // operario puso mal la fecha" era el sistema cambiándosela.
    //
    // Ahora se busca CUALQUIER campo de fecha del encabezado, sin distinguir
    // mayúsculas ni tildes, y solo se completa el que esté vacío.
    if (!id) {
      const normalizar = (t) => String(t ?? '')
        .normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase();

      // Campos de fecha del REGISTRO. Se excluyen vencimiento y versión: dicen
      // "fecha" pero no son la del formulario.
      const camposFecha = (selectedTemplate.headerFields || []).filter(f => {
        const l = normalizar(f?.label || f?.name);
        if (!l) return false;
        if (/vencim|caduc|version|expir|nacim/.test(l)) return false;
        return f?.type === 'date' || /fecha|date/.test(l);
      });

      for (const campo of camposFecha) {
        const clave = campo.label || campo.name;
        // Se busca la clave real en headerData, que puede diferir en
        // mayúsculas o tildes de la etiqueta de la plantilla.
        const claveReal = Object.keys(finalHeaderData)
          .find(k => normalizar(k) === normalizar(clave)) || clave;

        const actual = String(finalHeaderData[claveReal] ?? '').trim();
        if (actual) {
          console.log('💾 [SAVE] Fecha del encabezado respetada:', claveReal, '=', actual);
          continue;   // ya tiene valor: NO se toca
        }

        // Hora local, no toISOString: en Ecuador (UTC-5) ese método adelanta el
        // día a partir de las 19:00 y estamparía la fecha de mañana.
        const d = new Date();
        const hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        finalHeaderData[claveReal] = hoy;
        console.log('💾 [SAVE] Fecha vacía, se completó con hoy:', claveReal, '=', hoy);
      }
    }

    // ⏱️ Horas del encabezado: si el operario las dejó vacías, se capturan
    // solas en el PRIMER guardado (igual que la fecha/hora de las firmas):
    // "Hora Inicial/Entrada" vacía → hora de ahora (los formularios nuevos ya
    // la traen desde que se abren; esto cubre borradores viejos), y
    // "Hora Final/Salida" vacía → hora de este guardado. Siempre editables.
    // En ediciones posteriores (PUT) no se toca nada: estamparía horas falsas.
    if (!id) {
      const ahoraHdr = new Date();
      const hhmm = `${String(ahoraHdr.getHours()).padStart(2, '0')}:${String(ahoraHdr.getMinutes()).padStart(2, '0')}`;
      for (const f of (selectedTemplate.headerFields || [])) {
        if (f.type !== 'time') continue;
        const k = f.label || f.name;
        if (!k || String(finalHeaderData[k] ?? '').trim() !== '') continue;
        if (/(inici|entrada|final|salida|termin)/i.test(k)) {
          finalHeaderData[k] = hhmm;
          console.log('💾 [SAVE] Hora auto-capturada:', k, '=', hhmm);
        }
      }
    }

    // 🆕 Obtener datos del usuario logueado para guardar quién creó el formulario
    const currentUser = authService.getCurrentUser();
    console.log('💾 [SAVE] Usuario:', currentUser?.nombre || currentUser?.username);

    // 🔐 SIN USUARIO NO SE GUARDA: si la sesión no trae al usuario, el
    // formulario quedaría "sin id de usuario" (Usuario desconocido) y después
    // no hay forma de saber de quién es. Se obliga a volver a iniciar sesión.
    if (!currentUser?.nombre && !currentUser?.username) {
      console.warn('💾 [SAVE] ❌ Sin usuario en sesión, abortando');
      alert('🔐 Tu sesión no está activa (no se detecta el usuario).\n\n'
        + 'Cerrá sesión y volvé a entrar antes de guardar: si no, el formulario '
        + 'queda sin el nombre de quién lo llenó.');
      setError('Sesión sin usuario: volvé a iniciar sesión antes de guardar.');
      isSavingRef.current = false;
      setFormSaving(false);
      return;
    }

    // 🧹 Limpiar filas vacías de las tablas antes de guardar
    const cleanedBodyData = bodyData.map(element => {
      if (element.type === 'table' && Array.isArray(element.data)) {
        const nonEmptyRows = element.data.filter(row => 
          Object.entries(row)
            .filter(([key]) => !key.startsWith('_')) // Ignorar _predefinedIndex, _rowSpan, _hidden, _deleted
            .some(([, val]) => val !== null && val !== undefined && String(val).trim() !== '')
        );
        // Limpiar propiedades internas antes de guardar
        const cleanRows = (nonEmptyRows.length > 0 ? nonEmptyRows : []).map(row => {
          const { _predefinedIndex, _rowSpan, _hidden, _deleted, ...cleanRow } = row;
          return cleanRow;
        });
        return { ...element, data: cleanRows };
      }
      return element;
    });

    // ⚖️ PESO OBLIGATORIO EN PERSONAL.
    //    Si la plantilla marca un peso de producción (rol "pesoProducido")
    //    como "Requerido", no se puede guardar sin él: sin peso, el menú
    //    Personal muestra esa fila con el total en blanco (era el caso de
    //    FOR-PD-15). Se exige en cada fila que tenga datos.
    const pesosFaltantes = [];
    cleanedBodyData.forEach((element, index) => {
      if (element.type !== 'table' || !Array.isArray(element.data)) return;
      const columnas = selectedTemplate.bodyElements?.[index]?.columns;
      if (!Array.isArray(columnas)) return;

      const filasConDatos = element.data.filter((row) =>
        Object.entries(row).some(
          ([k, v]) => !k.startsWith('_') && v != null && String(v).trim() !== ''
        )
      );
      if (filasConDatos.length === 0) return;

      for (const col of columnas) {
        if (!col?.required || col.rol !== 'pesoProducido') continue;
        const clave = col.label || col.name;
        if (!clave) continue;
        const sinPeso = filasConDatos.filter(
          (row) => row[clave] == null || String(row[clave]).trim() === ''
        ).length;
        if (sinPeso > 0) {
          pesosFaltantes.push(`• ${clave} — ${sinPeso} fila${sinPeso > 1 ? 's' : ''} sin peso`);
        }
      }
    });

    if (pesosFaltantes.length > 0) {
      const mensaje =
        `⚖️ Falta el peso de producción obligatorio:\n\n${pesosFaltantes.join('\n')}\n\n` +
        `Completá el peso antes de guardar.`;
      console.warn('💾 [SAVE] ❌ Falta peso obligatorio', pesosFaltantes);
      alert(mensaje);
      setError(mensaje);
      isSavingRef.current = false;
      setFormSaving(false);
      return;
    }

    // 🧮 Fórmulas recalculadas justo antes de guardar. La pantalla las calcula
    //    al dibujar, pero en los datos solo quedaban si se tecleaba en la fila:
    //    las filas cargadas por API / importadas / de borrador se guardaban con
    //    "0.00" en TOTAL Lbs NETAS y los reportes mostraban 0.
    const { bodyData: bodyDataParaGuardar, cambios: formulasCorregidas } =
      recalcularFormulasBodyData(cleanedBodyData, selectedTemplate.bodyElements);
    if (formulasCorregidas > 0) {
      console.log(`💾 [SAVE] 🧮 ${formulasCorregidas} celda(s) de fórmula recalculadas antes de guardar`);
    }

    // ⏱️ Hora de fin antes que la de inicio: AVISA (no bloquea). Se permite el
    //    cruce de medianoche (22:00 → 02:00); solo avisa jornadas imposibles (>12 h).
    const horarios = validarHorariosFormulario(bodyDataParaGuardar, selectedTemplate.bodyElements);
    (horarios.errores || []).forEach(e =>
      avisosGuardado.push(`⏱️ ${e.tabla}, fila ${e.fila}: ${e.horaInicio} → ${e.horaFin}. ${e.motivo}`)
    );

    // ⏱️ Horas contra el TURNO del encabezado: AVISA (no bloquea). Los turnos
    //    de noche, jornadas largas o horas fuera del rango pueden ser válidos
    //    (turnos partidos, reemplazos); el operario decide.
    const porTurno = revisarHorariosDelFormulario({
      headerData: finalHeaderData,
      bodyData: bodyDataParaGuardar,
      bodyElements: selectedTemplate.bodyElements,
    });
    (porTurno.errores || []).forEach(e => avisosGuardado.push(`⏱️ ${e}`));
    (porTurno.avisos || []).forEach(a => avisosGuardado.push(`⏱️ ${a}`));

    // ⏱️ (Por fila) hora de inicio o de fin suelta: aviso.
    avisosHorasIncompletas(bodyDataParaGuardar, selectedTemplate.bodyElements)
      .forEach(a => avisosGuardado.push(`⏱️ ${a}`));

    // ── BLOQUEOS (no se guarda) ──────────────────────────────────────────────

    // ⚠️ TURNO del encabezado vs horas del "Control del Personal": AVISA (no bloquea).
    const turnoHdr = normalizarTurno(turnoDelEncabezado(finalHeaderData));
    if (turnoHdr) {
      const fueraTurno = bloqueTurnoControlPersonal(bodyDataParaGuardar, selectedTemplate.bodyElements, turnoHdr);
      fueraTurno.forEach(b => avisosGuardado.push(`⏱️ Turno ${turnoHdr === 'noche' ? 'NOCHE' : 'DÍA'}: ${b}`));
    }

    // 🐟 ESPECIE vs PRODUCTO: AVISA en amarillo (no bloquea el guardado).
    //    Antes esto cortaba el guardado con un alert; ahora entra en el mismo
    //    cuadro de avisos ("¿Guardar de todas formas?"), que es donde el
    //    operario lo ve y decide.
    avisosDeEspecieTablas(finalHeaderData, bodyDataParaGuardar, selectedTemplate.bodyElements)
      .forEach(a => avisosGuardado.push(a));

    // ── AVISOS (no bloquean): UN SOLO CUADRO ─────────────────────────────────
    if (avisosGuardado.length > 0) {
      const detalle = avisosGuardado.slice(0, 20).map(a => `• ${a}`).join('\n');
      const seguir = window.confirm(
        `⚠️ Revisá estos avisos antes de guardar:\n\n${detalle}`
        + (avisosGuardado.length > 20 ? `\n• … y ${avisosGuardado.length - 20} más` : '')
        + `\n\n¿Guardar de todas formas?`
      );
      if (!seguir) {
        console.warn('💾 [SAVE] ❌ Cancelado por avisos de guardado', avisosGuardado.length);
        isSavingRef.current = false;
        setFormSaving(false);
        return;
      }
    }

    const payload = {
      templateID: selectedTemplate.templateID,
      headerData: JSON.stringify(finalHeaderData),
      bodyData: JSON.stringify(bodyDataParaGuardar),
      firmasData: JSON.stringify(firmasData),
      // 🆕 NUEVOS CAMPOS: Guardar quién creó, el proceso y el área
      filledBy: currentUser?.nombre || currentUser?.username || 'Usuario desconocido',
      filledByEmail: currentUser?.email || '',
      filledByRole: currentUser?.rol || '',
      proceso: selectedTemplate.proceso || '',
      area: selectedTemplate.proceso || '', // El "proceso" del template actúa como área
    };

    // Si es una edición, el id viene por la ruta; si es un formulario nuevo que
    // ya se guardó una vez, se usa el id que devolvió el servidor (PUT).
    const idParaGuardar = id || formularioGuardadoRef.current;
    const method = idParaGuardar ? 'PUT' : 'POST';
    const url = idParaGuardar ? `${API_URL_FILLED_FORMS}/${idParaGuardar}` : API_URL_FILLED_FORMS;
    
    console.log(`💾 [SAVE] Enviando ${method} a ${url}`);
    console.log('💾 [SAVE] Payload templateID:', payload.templateID);
    console.log('💾 [SAVE] Payload size (aprox):', JSON.stringify(payload).length, 'chars');

    try {
      const response = await fetch(url, {
        method: method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      
      console.log('💾 [SAVE] Response status:', response.status, response.statusText);
      
      if (!response.ok) {
        const errorText = await response.text();
        console.error('💾 [SAVE] ❌ Error response body:', errorText);
        // El backend explica el motivo en { message } (ej. horario inválido).
        throw new Error(mensajeDeErrorServidor(response.status, errorText));
      }
      
      const responseData = await response.json().catch(() => null);
      console.log('💾 [SAVE] ✅ Respuesta exitosa:', responseData);

      // ✅ EL GUARDADO FUE EXITOSO
      // Se recuerda el id: si se vuelve a guardar, se ACTUALIZA ese registro
      // en vez de crear otro (era la causa de los duplicados).
      const idCreado = responseData?.formID ?? responseData?.id ?? responseData?.FormID ?? null;
      if (idCreado) formularioGuardadoRef.current = Number(idCreado);
      setUltimoGuardadoId(idCreado ? Number(idCreado) : (id ? Number(id) : null));

      // ⚠️ AVISOS POR OPCIÓN: si la plantilla marcó una opción como "avisar"
      // (columna Lista/Radio/Checkbox), se deja una alerta en Novedades →
      // Alertas con este formulario y la opción elegida. No manda correo.
      try {
        const els = selectedTemplate?.bodyElements || [];
        const codigoTpl = selectedTemplate?.codigo || selectedTemplate?.templateID || '';
        const norm = (x) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const avisos = [];
        // Numero de un texto: acepta "6 °C", "6,5%", "04:30" (hora)...
        const aNumero = (valor) => {
          const s0 = String(valor ?? '').trim().replace(',', '.').replace('%', '').replace(/\s/g, '');
          const mh = s0.match(/^(\d{1,2}):(\d{2})/);
          if (mh) return Number(mh[1]) + (Number(mh[2]) / 60);
          const m = s0.match(/-?\d+(?:\.\d+)?/);
          return m ? Number(m[0]) : NaN;
        };
        (Array.isArray(bodyData) ? bodyData : []).forEach((bloque, bi) => {
          const cols = els[bi]?.columns || [];
          const filas = Array.isArray(bloque?.data) ? bloque.data : [];
          filas.forEach(fila => {
            if (!fila || typeof fila !== 'object' || fila._deleted) return;
            Object.entries(fila).forEach(([k, v]) => {
              if (String(k).startsWith('_') || v === null || v === undefined) return;
              const clave = norm(k);
              const col = cols.find(c => norm(c.label || c.header || c.name || c.id) === clave);
              if (!col) return;
              const lista = col.avisoOpciones;
              const elegido = String(v).trim();
              if (!elegido) return;
              // ⚠️ Idem encabezado/seccion: importa que la columna tenga
              // 'avisoOpciones', 'avisoCondicion' o los dos. Antes, si no
              // tenia opciones marcadas, salia antes de evaluar el umbral y
              // por eso los avisos por numero nunca saltaban en las tablas.
              if (Array.isArray(lista) && lista.length > 0) {
                const partes = elegido.split(',').map(x => x.trim());
                const tocado = partes.find(x => lista.some(a => norm(a) === norm(x)));
                if (!tocado) {
                  // sigue con el posible umbral
                } else {
                  avisos.push({
                    columna: col.label || col.header || k,
                    opcion: tocado,
                    mensaje: String(col.avisoMensaje || '').trim()
                      || `En el formulario ${codigoTpl} se eligió "${tocado}" en "${col.label || k}".`,
                  });
                }
              }

              // ⚠️ Umbral numérico: "mayor que", "menor que", "igual a", "entre"
              const cond = col?.avisoCondicion;
              if (cond && cond.operador) {
                // Numero, con coma o %, y tambien HORA (04:30 → 4.5) para que
                // el umbral funcione en columnas de tipo Hora.
                const num = aNumero(v);
                const a = Number(String(cond.valor ?? '').replace(',', '.'));
                const b = Number(String(cond.valor2 ?? '').replace(',', '.'));
                if (Number.isFinite(num)) {
                  let cumple = false;
                  if (cond.operador === 'mayor') cumple = Number.isFinite(a) && num > a;
                  else if (cond.operador === 'menor') cumple = Number.isFinite(a) && num < a;
                  else if (cond.operador === 'igual') cumple = Number.isFinite(a) && num === a;
                  else if (cond.operador === 'entre') cumple = Number.isFinite(a) && Number.isFinite(b) && num >= a && num <= b;
                  if (cumple) {
                    const textoCond = cond.operador === 'entre'
                      ? `entre ${a} y ${b}`
                      : cond.operador === 'mayor' ? `mayor que ${a}`
                      : cond.operador === 'menor' ? `menor que ${a}` : `igual a ${a}`;
                    avisos.push({
                      columna: col.label || col.header || k,
                      opcion: String(v),
                      mensaje: String(cond.mensaje || col.avisoMensaje || '').trim()
                        || `En el formulario ${codigoTpl} la columna "${col.label || k}" valió ${v} (aviso: ${textoCond}).`,
                    });
                  }
                }
              }
            });
          });
        });
        // Encabezado: campos con aviso por opción o por umbral
        const evaluarCampo = (col, valorCrudo) => {
          if (!col || valorCrudo === null || valorCrudo === undefined) return;
          const valor = String(valorCrudo).trim();
          if (!valor) return;
          // por opción
          const lista = col.avisoOpciones;
          if (Array.isArray(lista) && lista.length > 0) {
            const partes = valor.split(',').map(x => x.trim());
            const tocado = partes.find(x => lista.some(a => norm(a) === norm(x)));
            if (tocado) {
              avisos.push({
                columna: col.label || col.header || col.name || col.id || '',
                opcion: tocado,
                mensaje: String(col.avisoMensaje || '').trim()
                  || `En el formulario ${codigoTpl} se eligió "${tocado}" en "${col.label || col.name || ''}".`,
              });
            }
          }
          // por umbral
          const cond = col.avisoCondicion;
          if (cond && cond.operador) {
            const num = aNumero(valor);
            const a = Number(String(cond.valor ?? '').replace(',', '.'));
            const b = Number(String(cond.valor2 ?? '').replace(',', '.'));
            if (Number.isFinite(num)) {
              let cumple = false;
              if (cond.operador === 'mayor') cumple = Number.isFinite(a) && num > a;
              else if (cond.operador === 'menor') cumple = Number.isFinite(a) && num < a;
              else if (cond.operador === 'igual') cumple = Number.isFinite(a) && num === a;
              else if (cond.operador === 'entre') cumple = Number.isFinite(a) && Number.isFinite(b) && num >= a && num <= b;
              if (cumple) {
                avisos.push({
                  columna: col.label || col.header || col.name || col.id || '',
                  opcion: valor,
                  mensaje: String(cond.mensaje || col.avisoMensaje || '').trim()
                    || `En el formulario ${codigoTpl} "${col.label || col.name || ''}" valió ${valor}.`,
                });
              }
            }
          }
        };

        // Campos del encabezado
        const camposHeader = selectedTemplate?.headerFields || [];
        camposHeader.forEach(c => {
          if (!c) return;
          const clave = norm(c.label || c.name || c.id);
          const entrada = Object.entries(headerData || {}).find(([k]) => norm(k) === clave);
          if (entrada) evaluarCampo(c, entrada[1]);
        });

        // Campos de secciones dentro del cuerpo
        (Array.isArray(bodyData) ? bodyData : []).forEach((bloque, bi) => {
          const campos = els[bi]?.fields || [];
          if (!bloque || !bloque.data || Array.isArray(bloque.data)) return;
          campos.forEach(c => {
            if (!c) return;
            const clave = norm(c.label || c.name || c.id);
            const entrada = Object.entries(bloque.data || {}).find(([k]) => norm(k) === clave);
            if (entrada) evaluarCampo(c, entrada[1]);
          });
        });

        const idForm = idCreado || id;
        for (const av of avisos) {
          const resAviso = await fetch(`${API_BASE_URL}/Alerts/aviso`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              formId: idForm ? Number(idForm) : null,
              formCode: String(codigoTpl || ''),
              columna: av.columna,
              opcion: av.opcion,
              mensaje: av.mensaje,
            }),
          }).catch(() => null);
          if (!resAviso || !resAviso.ok) {
            console.warn('⚠️ El aviso no se registró en el servidor (HTTP', resAviso?.status, '). ¿Falta publicar el backend (/Alerts/aviso)?');
          }
        }
      } catch (e) {
        console.warn('⚠️ No se pudieron registrar los avisos por opción:', e);
      }
      setHasUnsavedChanges(false);
      setAvisosTurno('');
      // 🔐 La sesión vuelve a arrancar sus horas: quien está guardando
      // formularios está trabajando, no tiene por qué caérsele la sesión.
      authService.renewSession();

      // 📦 Guardar lotes de trazabilidad en inventario
      if (isTrazaEnabled(selectedTemplate?.templateID) && loteTraza.lotesGenerados?.some(l => l.lote)) {
        const formId = responseData?.formID || responseData?.id || String(Date.now());
        const fecha = fechaDelRegistro();   // la del encabezado, no la de hoy
        const lotesAGuardar = loteTraza.lotesGenerados
          .filter(lg => lg.lote)
          .map(lg => ({
            lote: lg.lote, producto: lg.producto, clasificacion: lg.clasificacion,
            pesoEntrada: Number(lg.pesoNeto) || 0, desperdicio: 0,
            proceso: selectedTemplate.proceso || selectedTemplate.nombre || '',
            lotePadre: loteTraza.loteOrigen || '',
            formId, templateId: String(selectedTemplate.templateID), fecha
          }));
        await addLotes(lotesAGuardar, loteTraza.loteOrigen || null);
        setLoteTraza({ procesoOrigen: '', loteOrigen: '', productoOrigen: '', pesoEntrada: 0,
          desperdicios: [], lotesGenerados: [], totalDesperdicio: 0,
          pesoNetoDisponible: 0, totalPesoOut: 0, isBalanced: false });
      }

      // 📦 AUTO-GUARDAR lotes desde TODAS las tablas y bloques lote_entrante del formulario
      {
        const autoFecha     = fechaDelRegistro();   // la del encabezado, no la de hoy
        const templateProc  = selectedTemplate?.proceso || selectedTemplate?.nombre || 'Sin proceso';
        const autoFormId    = responseData?.formID || responseData?.id || null;
        const autoTplId     = String(selectedTemplate?.templateID || '');
        const lotesAuto     = [];
        const numerosVistos = new Set();

        // Registrar un lote evitando duplicados
        const registrarLote = (obj) => {
          const numero = String(obj.lote || '').trim();
          if (!numero || numero.length < 2 || numerosVistos.has(numero.toLowerCase())) return;
          numerosVistos.add(numero.toLowerCase());
          lotesAuto.push({
            lote:          numero,
            proceso:       String(obj.proceso || templateProc).trim() || templateProc,
            producto:      String(obj.producto      || '').trim(),
            clasificacion: String(obj.clasificacion || '').trim(),
            pesoEntrada:   Number(obj.pesoEntrada || obj.peso_entrada || obj.peso || 0) || 0,
            desperdicio:   Number(obj.desperdicio || obj.merma || 0) || 0,
            notas:         String(obj.notas || '').trim(),
            estado:        'disponible',
            formId:        autoFormId ? Number(autoFormId) : null,
            templateId:    autoTplId,
            fecha:         autoFecha,
          });
        };

        // ── 1. Bloques lote_entrante en el BODY ───────────────────────────────
        for (const element of cleanedBodyData) {
          if (element.type !== 'lote_entrante') continue;
          const entries = Array.isArray(element.data) ? element.data : (element.data ? [element.data] : []);
          for (const entry of entries) {
            if (!entry) continue;
            registrarLote({
              lote:          entry.lote || entry.numeroLote || '',
              proceso:       entry.proceso || '',
              producto:      entry.producto || '',
              clasificacion: entry.clasificacion || '',
              pesoEntrada:   entry.pesoEntrada || entry.peso_entrada || 0,
              notas:         entry.tipoProducto ? `Tipo: ${entry.tipoProducto}` : '',
            });
          }
        }

        // ── 2. Campos lote_entrante en el HEADER ─────────────────────────────
        for (const field of (selectedTemplate?.headerFields || [])) {
          if (field.type !== 'lote_entrante') continue;
          const entries = finalHeaderData[field.label];
          if (!Array.isArray(entries)) continue;
          for (const entry of entries) {
            if (!entry) continue;
            registrarLote({
              lote:          entry.lote || entry.numeroLote || '',
              proceso:       entry.proceso || '',
              producto:      entry.producto || '',
              clasificacion: entry.clasificacion || '',
              pesoEntrada:   entry.pesoEntrada || entry.peso_entrada || 0,
              notas:         entry.tipoProducto ? `Tipo: ${entry.tipoProducto}` : '',
            });
          }
        }

        // ── 3. Tablas normales con columna de lote ────────────────────────────
        for (let elIdx = 0; elIdx < cleanedBodyData.length; elIdx++) {
          const element = cleanedBodyData[elIdx];
          if (element.type !== 'table' || !Array.isArray(element.data)) continue;

          // 📦 Las tablas enlazadas al Inventario CONSUMEN lotes existentes: no deben
          //    crear lotes nuevos a partir de sus propias filas.
          const cfgTabla = selectedTemplate?.bodyElements?.[elIdx];
          const consumeInventario = cfgTabla?.descuentaInventario
            || (cfgTabla?.columns || []).some(c => c?.type === 'inventario');

          // 📥 Las tablas con "Guardar en el Inventario de Lotes" ya crean sus
          //    lotes más abajo, con la columna de peso que eligió el usuario en
          //    la plantilla. Este bloque automático adivina el peso buscando una
          //    columna que diga "peso"; en tablas como la Producción del PD-06
          //    (TOTAL CAJAS / CAPACIDAD CAJAS / TOTAL Lbs NETAS) no encuentra
          //    ninguna y crea el lote con 0 Lbs. Como llega primero, el lote
          //    correcto se descarta después por duplicado y sin ningún aviso.
          //    Si la tabla está configurada, manda la configuración.
          const creaConConfig = !!cfgTabla?.guardaInventario;

          if (consumeInventario || creaConConfig) continue;

          for (const row of element.data) {
            // Encontrar clave que represente el número de lote
            const loteKey = Object.keys(row).find(k => /lote/i.test(k));
            if (!loteKey) continue;
            const loteVal = String(row[loteKey] || '').trim();
            if (!loteVal) continue;

            // Mapear columnas restantes por nombre de clave
            const buscar = (patron) => {
              const k = Object.keys(row).find(k2 => patron.test(k2));
              return k ? String(row[k] || '').trim() : '';
            };

            registrarLote({
              lote:          loteVal,
              proceso:       buscar(/^proceso/i) || templateProc,
              producto:      buscar(/producto/i),
              clasificacion: buscar(/clasif/i),
              pesoEntrada:   Number(buscar(/peso.*(entrada|bruto|neto|total)/i) || buscar(/peso(?!.*desp)/i)) || 0,
              desperdicio:   Number(buscar(/desperdicio|merma/i)) || 0,
              notas:         buscar(/observ|nota/i),
            });
          }
        }

        // Excluir lotes que ya se guardaron arriba por el bloque loteTraza
        const yaEnTraza = new Set(
          (loteTraza.lotesGenerados || []).filter(l => l.lote).map(l => String(l.lote).toLowerCase())
        );
        const lotesParaInventario = lotesAuto.filter(l => !yaEnTraza.has(l.lote.toLowerCase()));

        if (lotesParaInventario.length > 0) {
          try {
            await addLotes(lotesParaInventario);
            console.log(`📦 [LOTES] ${lotesParaInventario.length} lote(s) guardados en inventario automáticamente`);
          } catch (loteErr) {
            console.warn('⚠️ [LOTES] No se guardaron lotes en inventario:', loteErr.message);
          }
        }
      }

      // ➕ REGISTRAR EN EL INVENTARIO: tablas con "Guardar en el Inventario de Lotes".
      //    Va ANTES del descuento para que un lote creado acá pueda consumirse
      //    en la misma pasada si otra tabla del formulario lo resta.
      if (templateGuardaInventario(selectedTemplate)) {
        const entFormId = responseData?.formID || responseData?.id || (id ? Number(id) : null);
        try {
          const resEnt = await aplicarEntradasInventario({
            template: selectedTemplate,
            bodyData: cleanedBodyData,
            // El encabezado puede traer el número de lote del formulario, para
            // las tablas configuradas con "el lote viene del encabezado".
            headerData,
            formId: entFormId,
            procesoDefault: selectedTemplate?.proceso || selectedTemplate?.nombre || '',
            fecha: (headerData?.[Object.keys(headerData || {}).find(k => /fecha/i.test(k))] || '')
              .toString().split('T')[0] || undefined,
          });
          console.log('📥 [INVENTARIO] Entradas:', resEnt);
          const textoEnt = resumenEntradas(resEnt);
          if (textoEnt) alert(textoEnt);
          if (resEnt.creados.length > 0) await refrescarInventario();
        } catch (entErr) {
          console.warn('⚠️ [INVENTARIO] No se pudieron registrar lotes:', entErr.message);
          // Antes solo quedaba en la consola: el formulario se guardaba, el lote
          // no se creaba y en planta nadie se enteraba (después el proceso que
          // lo consume decía "el lote no existe").
          alert(
            `⚠️ No se pudieron registrar los lotes en el Inventario de Lotes:\n\n` +
            `${entErr.message}\n\n` +
            `El formulario quedó guardado, pero los lotes NO se crearon.`
          );
        }
      }

      // ➖ DESCONTAR DEL INVENTARIO: tablas con "Restar del Inventario de Lotes" activo.
      //    Se aplica una sola vez por celda: si el formulario se reguarda, el servicio
      //    detecta lo ya descontado en el kardex y solo aplica la diferencia.
      if (templateUsaInventario(selectedTemplate)) {
        const invFormId = responseData?.formID || responseData?.id || (id ? Number(id) : null);
        try {
          const resInv = await aplicarDescuentosInventario({
            template: selectedTemplate,
            bodyData: cleanedBodyData,
            formId: invFormId,
            procesoDefault: selectedTemplate?.proceso || selectedTemplate?.nombre || '',
            lotes: invLotes,
          });
          console.log('📦 [INVENTARIO] Descuentos:', resInv);
          const textoInv = resumenDescuentos(resInv);
          if (textoInv) alert(textoInv);
          if (resInv.aplicados.length > 0) await refrescarInventario();
        } catch (invErr) {
          console.warn('⚠️ [INVENTARIO] No se pudo descontar del inventario:', invErr.message);
        }
      }

      // AUTO-GUARDAR RESUMEN DE LOTE — formularios que ARRANCAN la cadena.
      //
      // Excepción legítima, no deuda técnica: el PD-04 (fileteo) recibe su materia
      // prima desde RECEPCIÓN, no desde el inventario. Sus filas traen el código de
      // la API externa (_apiCodigoId) y el lote de origen todavía NO existe como
      // lote de inventario. El rol genérico «Guardar en el Inventario de Lotes»
      // asume lo contrario —que el origen ya está registrado— así que no aplica
      // acá. Estos formularios crean el primer eslabón de la cadena; del PD-05 en
      // adelante ya se puede trabajar contra el inventario.
      //
      // Se declara en la plantilla con `materiaPrimaDesdeRecepcion`. Mientras no
      // esté seteada se cae al reconocimiento por código, que es como venía
      // funcionando, para no romper las plantillas ya guardadas.
      const declaraEntradas = templateGuardaInventario(selectedTemplate);
      const arrancaDesdeRecepcion =
        selectedTemplate?.materiaPrimaDesdeRecepcion === true
        || (selectedTemplate?.materiaPrimaDesdeRecepcion === undefined
            && (/PD-?04/i.test(selectedTemplate?.codigo || '')
                || Number(selectedTemplate?.templateID) === 101));

      if (arrancaDesdeRecepcion) {
        console.log('📦 [RESUMEN] Arranca desde recepción: crea el primer eslabón de la cadena.');
      } else if (declaraEntradas) {
        console.log('📦 [RESUMEN] La plantilla declara entradas de inventario: se usa el camino genérico.');
      }

      if (arrancaDesdeRecepcion
          || (!declaraEntradas && isResumenAutoEnabled(selectedTemplate?.templateID))) {
        const newFormId = responseData?.formID || responseData?.id || null;
        console.log('📦 [RESUMEN] Auto-guardado activado (arrancaDesdeRecepcion:', arrancaDesdeRecepcion, '). responseData:', responseData, '| newFormId:', newFormId);
        await handleGuardarResumenLote(true, newFormId);
      }

      // �🗑️ Eliminar borrador de BD si existía
      if (currentDraftId && puede('borradores.eliminar')) {
        try {
          const borrado = await fetch(`${API_BASE_URL}/FormDrafts/${currentDraftId}`, { method: 'DELETE' });
          if (!borrado.ok) throw new Error('No se pudo eliminar el borrador completado.');
          console.log('💾 [SAVE] 🗑️ Borrador eliminado (ID:', currentDraftId, ')');
          setCurrentDraftId(null);
        } catch (draftErr) {
          console.warn('💾 [SAVE] ⚠️ No se pudo eliminar borrador:', draftErr);
        }
      }
      
      // 1. Borramos el autosave de localStorage de esta plantilla
      if (!id) {
        const key = `${AUTOSAVE_KEY_PREFIX}${selectedTemplate.templateID}`;
        localStorage.removeItem(key);
        console.log('💾 [SAVE] 🗑️ localStorage autosave limpiado:', key);
      }

      // 2. CERRAR PESTAÑA INMEDIATAMENTE (antes de mostrar overlay)
      const indexToRemove = activeTabIndex;
      console.log('💾 [SAVE] Cerrando pestaña index:', indexToRemove, 'INMEDIATAMENTE');

      if (id) {
        // Si era una edición, navegar a vista de formularios
        console.log('💾 [SAVE] Era edición, navegando a /view-forms');
        setShowSuccess(true);
        setTimeout(() => {
          setShowSuccess(false);
          navigate('/view-forms');
        }, 2500);
      } else {
        // 🆕 CERRAR PESTAÑA INMEDIATAMENTE después de guardar formulario nuevo
        setOpenTabs(prevTabs => {
          const newTabs = prevTabs.filter((_, i) => i !== indexToRemove);
          console.log('💾 [SAVE] Pestañas restantes:', newTabs.length);

          if (newTabs.length === 0) {
            // Era la última pestaña: volver al selector de plantillas
            console.log('💾 [SAVE] Última pestaña cerrada, volviendo al selector');
            localStorage.removeItem(TABS_PERSISTENCE_KEY);
            setSelectedTemplate(null);
            setLotesConfirmados(false);
            setSelectedLotes([]);
            setActiveTabIndex(0);
            setCurrentDraftId(null);
          } else {
            // Quedan otras pestañas: cambiar a la siguiente
            const nextIndex = Math.max(0, indexToRemove - 1);
            const nextTab = newTabs[nextIndex];
            console.log('💾 [SAVE] Cambiando a pestaña:', nextIndex, nextTab?.templateName);

            localStorage.setItem(TABS_PERSISTENCE_KEY, JSON.stringify({
              tabs: newTabs,
              activeIdx: nextIndex,
              usuario: usuarioDeLaSesion(),
                 nextId: nextTabId
            }));

            setActiveTabIndex(nextIndex);
            setSelectedTemplate(nextTab.template);
            setHeaderData(nextTab.headerData || {});
            setBodyData(nextTab.bodyData || []);
            setFirmasData(nextTab.firmasData || {});
            setLotesConfirmados(nextTab.lotesConfirmados || false);
            setSelectedLotes(nextTab.selectedLotes || []);
            setCurrentDraftId(nextTab.draftId || null);
          }
          return newTabs;
        });
        
        // 3. Mostrar overlay de éxito DESPUÉS de cerrar la pestaña
        setShowSuccess(true);
        setTimeout(() => setShowSuccess(false), 2500);
      }

    } catch (err) {
      console.error('💾 [SAVE] ❌ Error completo:', err);
      console.error('💾 [SAVE] ❌ Stack:', err.stack);
      setError(err.message);
      // 🆕 También mostrar alert para que el usuario lo vea aunque esté scrolleado
      alert(`❌ Error al guardar formulario: ${err.message}`);
    } finally {
      isSavingRef.current = false;
      setFormSaving(false);
      // Terminado el guardado (la pestaña nueva ya se cerró): se olvida el id
      // para que otro guardado no escriba sobre este registro.
      if (!id) formularioGuardadoRef.current = null;
    }
    
    console.log('💾 [SAVE] === FIN handleSaveForm ===');
  };
  // --- RENDERIZADO ---

  if (loading) return <div className="fill-form"><h1>Cargando...</h1></div>;
  if (error && !selectedTemplate) return <div className="fill-form"><h1 className="error-message">Error: {error}</h1></div>;

  // VISTA 1: SELECCIÓN DE PLANTILLA (CON FILTROS)
  if (!selectedTemplate) {
    return (
        <div className="fill-form">
            <h1>Llenar Formulario</h1>

            {/* Formularios que quedaron abiertos: se puede volver sin perder nada */}
            {openTabs.length > 0 && (
                <div style={{
                    display: 'flex', gap: '0.5rem', flexWrap: 'wrap',
                    alignItems: 'center', padding: '0.6rem 0.75rem',
                    background: '#f8fafc', border: '1px solid #e5e7eb',
                    borderRadius: '8px', marginBottom: '0.9rem'
                }}>
                    <span style={{
                        fontSize: '0.75rem', fontWeight: 700, color: '#475569',
                        textTransform: 'uppercase', letterSpacing: '0.04em'
                    }}>
                        📂 Formularios abiertos
                    </span>
                    {openTabs.map((tab, i) => (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => volverAPestana(i)}
                            title={`Volver a ${tab.templateName}`}
                            style={{
                                display: 'flex', alignItems: 'center', gap: '0.4rem',
                                padding: '0.4rem 0.8rem', borderRadius: '6px',
                                border: '1px solid #cbd5e1', background: 'white',
                                color: '#035b8d', fontSize: '0.85rem', fontWeight: 600,
                                cursor: 'pointer', maxWidth: '240px'
                            }}
                        >
                            {tab.hasUnsavedChanges && (
                                <span style={{ color: '#f59e0b' }} title="Tiene datos sin guardar">●</span>
                            )}
                            <span style={{
                                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
                            }}>
                                {tab.templateName}
                            </span>
                        </button>
                    ))}
                </div>
            )}
            
            {/* BARRA DE BÚSQUEDA Y FILTROS */}
            <div className="filters-container">
                <div className="search-input-group">
                    <label>🔍 Buscar plantilla:</label>
                    <input 
                        type="text" 
                        placeholder="Escribe nombre o código (ej: FOR-PD-1)..." 
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                    />
                </div>
                <div className="filter-select-group">
                    <label>📂 Filtrar por Proceso:</label>
                    <select value={filterProcess} onChange={(e) => setFilterProcess(e.target.value)}>
                        <option value="">Todos los procesos</option>
                        {uniqueProcesses.map(proc => (
                            <option key={proc} value={proc}>{proc}</option>
                        ))}
                    </select>
                </div>
            </div>

            <h2>Paso 1: Selecciona una plantilla</h2>
            
            {filteredTemplates.length === 0 ? (
                <div className="empty-state-card">
                    <p>No se encontraron plantillas.</p>
                    <button className="btn-secondary" onClick={() => {setSearchTerm(""); setFilterProcess("");}}>Limpiar filtros</button>
                </div>
            ) : (
                <div className="template-selection">
                    <div className="templates-grid">
                        {filteredTemplates.map((template, idx) => (
                            <div 
                                key={template.isDraft ? `draft-${template.templateID}-${idx}` : `pub-${template.templateID}-${idx}`} 
                                className="template-card" 
                                onClick={() => handleTemplateSelect(template.templateID)}
                                style={{
                                    position: 'relative',
                                    border: template.isDraft ? '3px solid #f59e0b' : undefined,
                                    // 🎨 Franja del color del ÁREA: se reconoce de un golpe.
                                    borderLeft: `8px solid ${colorDeProceso(template.proceso).borde}`,
                                    background: template.isDraft ? 'linear-gradient(135deg, #fef3c7 0%, #ffffff 100%)' : undefined
                                }}
                            >
                                {/* 🆕 BADGE DE BORRADOR */}
                                {template.isDraft && (
                                    <div style={{
                                        position: 'absolute',
                                        top: '-10px',
                                        right: '-10px',
                                        background: '#f59e0b',
                                        color: 'white',
                                        padding: '4px 12px',
                                        borderRadius: '12px',
                                        fontSize: '12px',
                                        fontWeight: 'bold',
                                        boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
                                        zIndex: 10
                                    }}>
                                        📝 BORRADOR
                                    </div>
                                )}
                                
                                <div
                                    className="template-code"
                                    style={{ background: colorDeProceso(template.proceso).borde, color: '#fff' }}
                                >{template.codigo}</div>
                                <h3>
                                    {template.nombre}
                                    {template.isDraft && (
                                        <span style={{
                                            marginLeft: '8px',
                                            fontSize: '16px'
                                        }}>📝</span>
                                    )}
                                </h3>
                                {template.proceso && (
                                    <p className="template-meta" style={{ margin: '2px 0 4px' }}>
                                        <span style={{
                                            display: 'inline-block',
                                            background: colorDeProceso(template.proceso).suave,
                                            color: '#0f172a',
                                            border: `1px solid ${colorDeProceso(template.proceso).borde}`,
                                            borderRadius: '10px', padding: '2px 9px', fontWeight: 700, fontSize: '0.78rem',
                                        }}>📂 {template.proceso}</span>
                                    </p>
                                )}
                                {template.frecuencia && <p className="template-meta">📅 Frecuencia: {template.frecuencia}</p>}
                                
                                {/* 🆕 BOTON DE ELIMINAR BORRADOR */}
                                {template.isDraft && (
                                    <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                                        <button 
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handleDeleteDraft(template.templateID);
                                            }}
                                            style={{
                                                flex: 1,
                                                padding: '6px 10px',
                                                background: '#fee2e2',
                                                color: '#b91c1c',
                                                border: '1px solid #fca5a5',
                                                borderRadius: '4px',
                                                fontSize: '12px',
                                                fontWeight: 'bold',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                justifyContent: 'center',
                                                alignItems: 'center',
                                                gap: '6px'
                                            }}
                                            title="Eliminar este borrador"
                                            onMouseOver={(e) => { e.currentTarget.style.background = '#fecaca'; }}
                                            onMouseOut={(e) => { e.currentTarget.style.background = '#fee2e2'; }}
                                        >
                                            <span style={{ fontSize: '14px' }}>🗑️</span> Eliminar Borrador
                                        </button>
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
  }

  // VISTA 2: SELECCIÓN DE LOTES CON COMPONENTE API
  // Solo mostrar si la plantilla tiene usaApi activado
  if (!lotesConfirmados && !id && selectedTemplate?.usaApi) {
    return (
      <div className="fill-form">
        <div className="form-header-bar">
          <button onClick={handleChangeTemplate} className="btn-back">← Cambiar Plantilla</button>
          <h1>{selectedTemplate.nombre}</h1>
        </div>
        
        <div className="api-selector-container form-section">
          <h2>Paso 2: Seleccionar Lotes desde API</h2>
          <p className="info-message">
            💡 Selecciona los lotes que necesites. Los datos aparecerán como <strong>opciones en selectores</strong> dentro del formulario (no se llenarán automáticamente).
          </p>
          
          <LoteSelectorAPI
            label="Seleccionar Lotes de Movimientos"
            onLotesSelected={(lotes) => {
              console.log('Lotes seleccionados (actualizando estado interno):', lotes);
              setSelectedLotes(lotes);
            }}
            onConfirm={async (lotes) => {
              console.log('✅ Lotes CONFIRMADOS:', lotes);
              setSelectedLotes(lotes);
              
              // 🆕 Cargar catálogos de la API en paralelo
              console.log('🚀 Iniciando carga de catálogos...');
              try {
                await loadAllApiCatalogs();
                console.log('✅ Catálogos cargados exitosamente');
              } catch (error) {
                console.error('❌ ERROR al cargar catálogos:', error);
              }
              
              // Cargar detalles de TODOS los lotes seleccionados
              if (lotes.length > 0 && lotes[0] !== 'MANUAL') {
                setIsApiLoading(true);
                try {
                  const token = await ensureApiToken();
                  
                  // 🆕 Cargar CABECERA + DETALLES de cada lote
                  const allDataPromises = lotes.map(async (lote) => {
                    // Cargar cabecera del movimiento
                    const cabeceraResponse = await fetch(
                      `${API_EXTERNAL_BASE_URL}/Movimientos/MovimientoPorId/${lote.numero}`, 
                      { headers: { 'Authorization': `Bearer ${token}` }}
                    );
                    
                    // Cargar detalles del movimiento
                    const detallesResponse = await fetch(
                      `${API_EXTERNAL_BASE_URL}/Movimientos/MovimientoDetallesPorId/${lote.numero}`, 
                      { headers: { 'Authorization': `Bearer ${token}` }}
                    );
                    
                    if (!cabeceraResponse.ok || !detallesResponse.ok) {
                      throw new Error(`Error en lote ${lote.numero}`);
                    }
                    
                    const cabecera = await cabeceraResponse.json();
                    const detalles = await detallesResponse.json();
                    
                    console.log(`✅ Lote ${lote.numero}:`, {
                      cabecera: cabecera,
                      detalles: `${detalles.length} items`
                    });
                    
                    return { cabecera, detalles, lote };
                  });
                  
                  const allData = await Promise.all(allDataPromises);
                  
                  // 🎯 Combinar datos de cabeceras (para selectores)
                  const cabecerasArray = allData.map(d => d.cabecera);
                  console.log('� Cabeceras de movimientos:', cabecerasArray);
                  
                  // 🎯 Combinar detalles (para tablas)
                  const combinedDetails = allData.flatMap(({ cabecera, detalles, lote }) =>
                    detalles.map(item => ({
                      ...item,
                      _loteNumero: lote.numero,
                      _loteProveedor: lote.proveedor,
                      // 🆕 Agregar datos de cabecera a cada detalle
                      _cabProveedor: cabecera.cabProveedor,
                      _cabPesquero: cabecera.cabPesquero,
                      _cabPlaca: cabecera.cabPlaca,
                      _cabChofer: cabecera.cabChofer,
                      _cabCalificador: cabecera.cabCalificador,
                      _cabGuiaRemision: cabecera.cabGuiaRemision,
                      _cabLugarDesembarque: cabecera.cabLugarDesembarque
                    }))
                  );
                  
                  console.log('� Datos combinados:', {
                    cabeceras: cabecerasArray.length,
                    detalles: combinedDetails.length,
                    camposDisponibles: combinedDetails[0] ? Object.keys(combinedDetails[0]) : []
                  });
                  
                  // 🆕 Guardar CABECERAS para los selectores
                  setApiMovimientoData(cabecerasArray);
                  
                  // Guardar DETALLES para las tablas (opciones de SELECT + auto-relleno de filas)
                  setApiDetailsData(combinedDetails);
                  console.log('✅ Datos actualizados (disponibles en selects + auto-relleno):', {
                    apiMovimientoData: cabecerasArray.length,
                    apiDetailsData: combinedDetails.length
                  });
                  
                  // 🔥 AUTO-RELLENAR tablas cuyos columnas tengan apiMap configurado
                  // Si una columna tiene apiMap = "detProducto" o "detPesoRomaneo", etc.,
                  // se crea una fila por cada detalle de la API con esos valores pre-cargados.
                  if (combinedDetails.length > 0 && selectedTemplate?.bodyElements) {
                    setBodyData(prevBody => {
                      const newBodyData = [...prevBody];

                      (selectedTemplate.bodyElements || []).forEach((templateElement) => {
                        if (templateElement.type !== 'table') return;

                        const cols = templateElement.columns || [];
                        const colsWithApiMap = cols.filter(col => col.apiMap);
                        if (colsWithApiMap.length === 0) return;

                        // Construir mapa de claves deduplicadas (igual que createNewTab)
                        const seenLabels = new Map();
                        cols.forEach((col, ci) => {
                          const lbl = col.label || col.header || col.id || col.name || `col_${ci}`;
                          if (!seenLabels.has(lbl)) seenLabels.set(lbl, []);
                          seenLabels.get(lbl).push(ci);
                        });
                        const getColKey = (col, ci) => {
                          const lbl = col.label || col.header || col.id || col.name || `col_${ci}`;
                          return seenLabels.get(lbl).length > 1 ? `${lbl}_col${ci}` : lbl;
                        };

                        const bodyIndex = newBodyData.findIndex(b => b.id === templateElement.id);
                        if (bodyIndex === -1) return;

                        // Crear una fila por cada detalle de la API
                        const newRows = combinedDetails.map((detail) => {
                          const row = {};
                          cols.forEach((col, ci) => {
                            const colKey = getColKey(col, ci);
                            if (col.apiMap) {
                              // Buscar directamente o con prefijo _
                              const val = detail.hasOwnProperty(col.apiMap)
                                ? detail[col.apiMap]
                                : detail.hasOwnProperty('_' + col.apiMap)
                                  ? detail['_' + col.apiMap]
                                  : '';
                              row[colKey] = val !== null && val !== undefined ? String(val) : '';
                            } else {
                              row[colKey] = '';
                            }
                          });
                          return row;
                        });

                        newBodyData[bodyIndex] = {
                          ...newBodyData[bodyIndex],
                          data: newRows
                        };

                        console.log(`✅ Tabla "${templateElement.title || templateElement.id}" auto-rellenada con ${newRows.length} filas desde API`);
                      });

                      return newBodyData;
                    });
                    console.log(`✅ Auto-relleno completado: ${combinedDetails.length} filas cargadas en las tablas con apiMap.`);
                  } else {
                    console.log('ℹ️ Sin detalles para auto-rellenar o template sin tablas con apiMap.');
                  }
                  
                } catch (err) {
                  console.error('❌ Error cargando detalles:', err);
                  setError(`Error al cargar detalles de los lotes: ${err.message}`);
                } finally {
                  setIsApiLoading(false);
                }
              }
              
              setLotesConfirmados(true);
            }}
            selectedLotes={selectedLotes}
            apiEndpoint={`${API_EXTERNAL_BASE_URL}/Movimientos/MovimientoPorFecha`}
            loginEndpoint={`${API_EXTERNAL_BASE_URL}/Auth/login`}
          />
          
          <div className="no-lote-option" style={{ marginTop: '2rem' }}>
            <p className="info-message">
              💡 <strong>¿No encuentras los lotes que buscas?</strong>
            </p>
                    <button 
          onClick={async () => {
            const manualLote = ['MANUAL'];
            setSelectedLotes(manualLote);
            await loadAllApiCatalogs(); 
            setLotesConfirmados(true);

            // 🆕 AGREGAR ESTO: Actualizar la pestaña activa
            setOpenTabs(prev => {
              const updated = [...prev];
              if (updated[activeTabIndex]) {
                updated[activeTabIndex].lotesConfirmados = true;
                updated[activeTabIndex].selectedLotes = manualLote;
              }
              return updated;
            });
          }} 
          className="btn-outline-primary"
        >
          ✏️ Continuar sin Lotes (Llenar Manualmente)
        </button>
          </div>
        </div>
      </div>
    );
  }

  // VISTA 3: FORMULARIO FINAL
  return (
    <div className="fill-form">
      {/* 🆕 BARRA DE PESTAÑAS (TABS) */}
      {openTabs.length > 0 && (
        <div className="tabs-container" style={{
          position: 'sticky',
          top: 0,
          zIndex: 900,  /* ✅ Debajo del sidebar (980) para no superponer */
          background: 'white',
          padding: '0.75rem 1.5rem',
          borderRadius: '0',
          marginBottom: '0',
          display: 'flex',
          gap: '0.5rem',
          flexWrap: 'wrap',
          alignItems: 'center',
          borderBottom: '1px solid #e1e1e1',  /* ✅ Borde gris suave, no azul */
          boxShadow: 'none'  /* ✅ Sin sombra azul */
        }}>
          {/* Botón para agregar nueva pestaña */}
          <button
            onClick={() => {
              // 🔧 FIX: Guardar datos de la pestaña actual ANTES de ir a selector
              setOpenTabs(prev => prev.map((tab, i) => {
                if (i === activeTabIndex) {
                  return {
                    ...tab,
                    headerData,
                    bodyData,
                    firmasData,
                    hasUnsavedChanges,
                    lotesConfirmados,
                    selectedLotes,
                    apiDetailsData,
                    apiMovimientoData,
                    draftId: currentDraftId
                  };
                }
                return tab;
              }));
              // Regresar a selección de plantilla pero mantener pestañas
              setSelectedTemplate(null);
              setLotesConfirmados(false);
            }}
            style={{
              background: 'white',
              border: '1px solid #e1e1e1',
              color: '#035b8d',
              padding: '0.5rem 0.875rem',
              borderRadius: '3px',
              cursor: 'pointer',
              fontSize: '0.875rem',
              fontWeight: '600',
              transition: 'background 0.2s'
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.background = '#f5f5f5';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.background = 'white';
            }}
            title="Agregar nueva pestaña"
          >
            ➕ Nueva Pestaña
          </button>

          {/* Pestañas */}
          {openTabs.map((tab, index) => (
            <div
              key={tab.id}
              style={{
                background: index === activeTabIndex 
                  ? 'white' 
                  : 'rgba(255, 255, 255, 0.92)',
                color: index === activeTabIndex ? '#035b8d' : '#666666',  /* ✅ Gris, no azul */
                padding: '0.5rem 0.875rem',
                borderRadius: '3px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                transition: 'background 0.2s',
                fontWeight: index === activeTabIndex ? '700' : '500',
                position: 'relative',
                minWidth: '120px',
                maxWidth: '200px',
                fontSize: '0.875rem',
                border: index === activeTabIndex 
                  ? '2px solid #d1d5db'  /* ✅ Borde gris suave, no azul */
                  : '1px solid #e5e7eb',  /* ✅ Borde gris claro */
                boxShadow: index === activeTabIndex 
                  ? '0 2px 4px rgba(0,0,0,0.05)'  /* ✅ Sombra gris suave, no azul */
                  : 'none'
              }}
              onClick={() => switchToTab(index)}
              onMouseOver={(e) => {
                if (index !== activeTabIndex) {
                  e.currentTarget.style.background = '#f9fafb';  /* ✅ Gris claro en hover */
                  e.currentTarget.style.color = '#4b5563';  /* ✅ Texto gris, no azul */
                }
              }}
              onMouseOut={(e) => {
                if (index !== activeTabIndex) {
                  e.currentTarget.style.background = 'rgba(255, 255, 255, 0.92)';
                  e.currentTarget.style.color = '#666666';  /* ✅ Gris, no azul */
                }
              }}
            >
              {/* Icono de formulario */}
              <span style={{ fontSize: '1rem' }}>📋</span>
              
              {/* Nombre de la pestaña */}
              <span style={{ 
                flex: 1, 
                overflow: 'hidden', 
                textOverflow: 'ellipsis', 
                whiteSpace: 'nowrap',
                fontSize: '0.875rem'
              }}>
                {tab.templateName.length > 20 
                  ? tab.templateName.substring(0, 20) + '...' 
                  : tab.templateName}
              </span>
              
              {/* Indicador de cambios sin guardar */}
              {tab.hasUnsavedChanges && (
                <span style={{
                  background: '#fbbf24',
                  color: 'white',
                  borderRadius: '50%',
                  width: '10px',
                  height: '10px',
                  display: 'inline-block'
                }} title="Cambios sin guardar">
                </span>
              )}
              
              {/* Botón cerrar */}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(index);
                }}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#ef4444',
                  borderRadius: '3px',
                  width: '20px',
                  height: '20px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  fontSize: '0.875rem',
                  fontWeight: 'bold',
                  transition: 'background 0.2s'
                }}
                onMouseOver={(e) => {
                  e.currentTarget.style.background = '#ef4444';
                  e.currentTarget.style.color = 'white';
                }}
                onMouseOut={(e) => {
                  e.currentTarget.style.background = 'transparent';
                  e.currentTarget.style.color = '#ef4444';
                }}
                title="Cerrar pestaña"
              >
                ✕
              </button>
            </div>
          ))}

          {/* Info de pestañas abiertas */}
          <div style={{
            marginLeft: 'auto',
            color: '#1e40af',
            fontSize: '0.85rem',
            fontWeight: '600',
            padding: '0.5rem 1rem',
            background: 'rgba(255, 255, 255, 0.95)',
            borderRadius: '6px',
            border: '1px solid rgba(255,255,255,0.8)'
          }}>
            📊 {openTabs.length} formulario{openTabs.length !== 1 ? 's' : ''} abierto{openTabs.length !== 1 ? 's' : ''}
          </div>
        </div>
      )}

      <div className="form-header-bar"  style={openTabs.length > 0 ? { borderRadius: '0 0 12px 12px', marginTop: 0 } : {}}>
        {id ? (
             <button onClick={handleCancelEdit} className="btn-back">← Cancelar Edición</button>
        ) : (
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
             <button onClick={handleChangeTemplate} className="btn-back">
               ← Cambiar Plantilla
             </button>
             {selectedTemplate?.usaApi && (
               <button onClick={() => { 
                 setSelectedLotes([]); 
                 setLotesConfirmados(false); 
                 setMovements([]); 
                 setApiDetailsData([]); 
               }} className="btn-back" style={{ fontSize: '0.85em' }}>
                 🔄 {selectedLotes.includes('MANUAL') ? 'Buscar Lotes' : 'Cambiar Lotes'}
               </button>
             )}
          </div>
        )}
       
        <h1>
          {selectedTemplate.nombre} 
          {id && <span className="badge-edit">(Editando)</span>}
          {selectedLotes.includes('MANUAL') && !id && <span className="badge-manual">✏️ Modo Manual</span>}
          {selectedLotes.length > 0 && !selectedLotes.includes('MANUAL') && !id && (
            <span className="badge-lotes">📦 {selectedLotes.length} lote{selectedLotes.length > 1 ? 's' : ''}</span>
          )}
        </h1>
        
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <label style={{ 
            display: 'flex', alignItems: 'center', gap: '6px', 
            background: globalUseProductApi ? '#eff6ff' : '#fee2e2', 
            color: globalUseProductApi ? '#1d4ed8' : '#dc2626',
            padding: '8px 12px', borderRadius: '6px', cursor: 'pointer',
            fontSize: '13px', fontWeight: 'bold', border: `1px solid ${globalUseProductApi ? '#bfdbfe' : '#fecaca'}`,
            marginRight: '8px'
          }} title="Activa o desactiva la búsqueda de productos online en este formulario">
            <input 
              type="checkbox" 
              checked={globalUseProductApi} 
              onChange={(e) => setGlobalUseProductApi(e.target.checked)} 
              style={{ margin: 0 }}
            />
            {globalUseProductApi ? '🌐 API Productos: ON' : '🚫 API Productos: OFF'}
          </label>
          {!id && (
            <button 
              onClick={handleSaveDraft} 
              disabled={draftSaving || formSaving}
              style={{
                background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: '#ffffff', border: '2px solid #b45309',
                padding: '8px 16px', borderRadius: '6px', cursor: (draftSaving || formSaving) ? 'wait' : 'pointer',
                fontSize: '14px', fontWeight: 'bold', opacity: (draftSaving || formSaving) ? 0.7 : 1,
                boxShadow: '0 2px 8px rgba(245, 158, 11, 0.4)', minHeight: '44px',
                display: 'inline-flex', alignItems: 'center', gap: '4px'
              }}
              title="Guardar como borrador para continuar después (dura 7 días)"
            >
              {draftSaving ? '⏳ Guardando...' : '📋 Guardar Borrador'}
            </button>
          )}
          <button onClick={abrirPreviaGuardado} className="btn-primary" disabled={formSaving || draftSaving}
            style={{ opacity: (formSaving || draftSaving) ? 0.7 : 1, cursor: (formSaving || draftSaving) ? 'wait' : 'pointer' }}>
              {formSaving ? '⏳ Guardando...' : (id ? 'Actualizar' : 'Guardar Formulario')}
          </button>

        </div>
        {autoSaveStatus === 'draft-saved' && (
          <div style={{ 
            background: '#fef3c7', color: '#92400e', padding: '4px 12px', 
            borderRadius: '6px', fontSize: '12px', fontWeight: 'bold',
            marginTop: '4px', textAlign: 'center'
          }}>
            ✅ Borrador guardado — disponible por 7 días en "Mis Borradores"
          </div>
        )}
      </div>

      {/* 🆕 BOTÓN FLOTANTE PARA AGREGAR NUEVA PESTAÑA (SIEMPRE VISIBLE) */}
      {selectedTemplate && !id && (
        <div className="tabs-floating-bar" style={{
          position: 'sticky',
          top: 0,
          zIndex: 900,
          background: 'white',
          padding: '0.75rem 1.5rem',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          gap: '1rem',
          borderBottom: '1px solid #e1e1e1',
          boxShadow: 'none',
          transition: 'margin-left 0.3s cubic-bezier(0.4, 0, 0.2, 1)'
        }}>
          <button
            onClick={() => {
              // Guardar pestaña actual antes de abrir nueva
              saveCurrentTabData();
              
              // Regresar a selección de plantilla
              setSelectedTemplate(null);
              setLotesConfirmados(false);
            }}
            style={{
              background: '#035b8d',
              border: '1px solid #024a73',
              color: 'white',
              padding: '0.5rem 1rem',
              borderRadius: '4px',
              cursor: 'pointer',
              fontSize: '0.875rem',
              fontWeight: '600',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              transition: 'background 0.2s'
            }}
            onMouseOver={(e) => {
              e.currentTarget.style.background = '#024a73';
            }}
            onMouseOut={(e) => {
              e.currentTarget.style.background = '#035b8d';
            }}
            title="Abrir una nueva pestaña con otra plantilla"
          >
            ➕ <span>Agregar Nueva Pestaña</span>
          </button>

          {/* Indicador de pestañas abiertas */}
          {openTabs.length > 0 && (
            <>
              <div style={{
                background: 'white',
                color: '#4b5563',
                padding: '0.5rem 0.875rem',
                borderRadius: '3px',
                fontSize: '0.875rem',
                fontWeight: '600',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                cursor: 'pointer',
                transition: 'background 0.2s',
                border: '1px solid #d1d5db'
              }}
              onClick={() => setShowTabsPanel(!showTabsPanel)}
              onMouseOver={(e) => {
                e.currentTarget.style.background = '#f3f4f6';
                e.currentTarget.style.color = '#1f2937';
              }}
              onMouseOut={(e) => {
                e.currentTarget.style.background = 'white';
                e.currentTarget.style.color = '#4b5563';
              }}
              title="Click para ver detalles de todas las pestañas">
                <span>📋</span>
                <span>{openTabs.length} pestaña{openTabs.length !== 1 ? 's' : ''} abierta{openTabs.length !== 1 ? 's' : ''}</span>
                <span style={{ fontSize: '0.75rem' }}>{showTabsPanel ? '▲' : '▼'}</span>
              </div>

              {/* Panel desplegable con detalles de pestañas */}
              {showTabsPanel && (
                <div style={{
                  position: 'absolute',
                  top: '100%',
                  right: '2rem',
                  marginTop: '0.5rem',
                  background: 'white',
                  borderRadius: '12px',
                  boxShadow: '0 8px 32px rgba(0, 0, 0, 0.2)',
                  minWidth: '400px',
                  maxWidth: '600px',
                  maxHeight: '70vh',
                  overflow: 'auto',
                  zIndex: 1002,
                  animation: 'slideDown 0.3s ease-out'
                }}>
                  {/* Header del panel */}
                  <div style={{
                    background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                    color: 'white',
                    padding: '1rem 1.5rem',
                    borderRadius: '12px 12px 0 0',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    position: 'sticky',
                    top: 0,
                    zIndex: 1
                  }}>
                    <h3 style={{ margin: 0, fontSize: '1.2rem' }}>
                      📋 Formularios Abiertos ({openTabs.length})
                    </h3>
                    <button
                      onClick={() => setShowTabsPanel(false)}
                      style={{
                        background: 'rgba(255, 255, 255, 0.2)',
                        border: 'none',
                        color: 'white',
                        borderRadius: '50%',
                        width: '32px',
                        height: '32px',
                        cursor: 'pointer',
                        fontSize: '1.2rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                      title="Cerrar panel"
                    >
                      ✕
                    </button>
                  </div>

                  {/* Lista de pestañas */}
                  <div style={{ padding: '1rem' }}>
                    {openTabs.map((tab, index) => (
                      <div
                        key={tab.id}
                        style={{
                          background: index === activeTabIndex 
                            ? 'linear-gradient(135deg, #e0e7ff 0%, #f3e8ff 100%)' 
                            : '#f9fafb',
                          border: `2px solid ${index === activeTabIndex ? '#667eea' : '#e5e7eb'}`,
                          borderRadius: '10px',
                          padding: '1rem',
                          marginBottom: '0.75rem',
                          cursor: 'pointer',
                          transition: 'all 0.3s',
                          position: 'relative'
                        }}
                        onClick={() => {
                          switchToTab(index);
                          setShowTabsPanel(false);
                        }}
                        onMouseOver={(e) => {
                          if (index !== activeTabIndex) {
                            e.currentTarget.style.transform = 'translateX(5px)';
                            e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.1)';
                          }
                        }}
                        onMouseOut={(e) => {
                          e.currentTarget.style.transform = 'translateX(0)';
                          e.currentTarget.style.boxShadow = 'none';
                        }}
                      >
                        {/* Badge de pestaña activa */}
                        {index === activeTabIndex && (
                          <div style={{
                            position: 'absolute',
                            top: '-10px',
                            right: '10px',
                            background: '#10b981',
                            color: 'white',
                            padding: '0.25rem 0.75rem',
                            borderRadius: '20px',
                            fontSize: '0.75rem',
                            fontWeight: 'bold'
                          }}>
                            ✓ ACTIVA
                          </div>
                        )}

                        {/* Encabezado de la pestaña */}
                        <div style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '0.75rem',
                          marginBottom: '0.5rem'
                        }}>
                          <span style={{ fontSize: '2rem' }}>📋</span>
                          <div style={{ flex: 1 }}>
                            <h4 style={{
                              margin: 0,
                              fontSize: '1rem',
                              color: '#1f2937',
                              fontWeight: 'bold'
                            }}>
                              {tab.templateName}
                            </h4>
                            <p style={{
                              margin: '0.25rem 0 0 0',
                              fontSize: '0.8rem',
                              color: '#6b7280'
                            }}>
                              Pestaña #{index + 1} • ID: {tab.id}
                            </p>
                          </div>
                        </div>

                        {/* Información de la pestaña */}
                        <div style={{
                          display: 'grid',
                          gridTemplateColumns: '1fr 1fr',
                          gap: '0.5rem',
                          fontSize: '0.85rem',
                          marginTop: '0.75rem'
                        }}>
                          <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem'
                          }}>
                            <span>📝</span>
                            <span style={{ color: '#6b7280' }}>
                              {Object.keys(tab.headerData).filter(k => tab.headerData[k]).length} campos cabecera
                            </span>
                          </div>
                          <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem'
                          }}>
                            <span>📊</span>
                            <span style={{ color: '#6b7280' }}>
                              {tab.bodyData.reduce((sum, el) => {
                                if (el.type === 'table') return sum + el.data.length;
                                return sum + 1;
                              }, 0)} elementos body
                            </span>
                          </div>
                        </div>

                        {/* Indicadores de estado */}
                        <div style={{
                          display: 'flex',
                          gap: '0.5rem',
                          marginTop: '0.75rem',
                          flexWrap: 'wrap'
                        }}>
                          {tab.hasUnsavedChanges && (
                            <span style={{
                              background: '#fef3c7',
                              color: '#92400e',
                              padding: '0.25rem 0.75rem',
                              borderRadius: '20px',
                              fontSize: '0.75rem',
                              fontWeight: 'bold',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.25rem'
                            }}>
                              ⚠️ Cambios sin guardar
                            </span>
                          )}
                          {!tab.hasUnsavedChanges && (
                            <span style={{
                              background: '#d1fae5',
                              color: '#065f46',
                              padding: '0.25rem 0.75rem',
                              borderRadius: '20px',
                              fontSize: '0.75rem',
                              fontWeight: 'bold',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.25rem'
                            }}>
                              ✓ Guardado
                            </span>
                          )}
                          <span style={{
                            background: '#e0e7ff',
                            color: '#3730a3',
                            padding: '0.25rem 0.75rem',
                            borderRadius: '20px',
                            fontSize: '0.75rem',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.25rem'
                          }}>
                            🕐 {new Date(tab.createdAt).toLocaleTimeString('es-EC', { 
                              hour: '2-digit', 
                              minute: '2-digit' 
                            })}
                          </span>
                        </div>

                        {/* Botón de cerrar */}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            closeTab(index);
                            if (openTabs.length === 1) {
                              setShowTabsPanel(false);
                            }
                          }}
                          style={{
                            position: 'absolute',
                            bottom: '1rem',
                            right: '1rem',
                            background: '#fee2e2',
                            color: '#991b1b',
                            border: 'none',
                            padding: '0.4rem 0.8rem',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '0.8rem',
                            fontWeight: 'bold',
                            transition: 'all 0.2s'
                          }}
                          onMouseOver={(e) => {
                            e.currentTarget.style.background = '#ef4444';
                            e.currentTarget.style.color = 'white';
                          }}
                          onMouseOut={(e) => {
                            e.currentTarget.style.background = '#fee2e2';
                            e.currentTarget.style.color = '#991b1b';
                          }}
                          title="Cerrar esta pestaña"
                        >
                          ✕ Cerrar
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* Footer del panel */}
                  <div style={{
                    background: '#f9fafb',
                    padding: '1rem 1.5rem',
                    borderTop: '1px solid #e5e7eb',
                    borderRadius: '0 0 12px 12px',
                    fontSize: '0.85rem',
                    color: '#6b7280',
                    textAlign: 'center'
                  }}>
                    💡 Click en cualquier formulario para activarlo
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* INDICADOR DE AUTOGUARDADO FLOTANTE Y VISIBLE */}
      {!id && (
        <div className={`autosave-indicator ${autoSaveStatus ? 'visible' : ''} ${autoSaveStatus === 'saving' ? 'saving' : ''} ${autoSaveStatus === 'local-saved' ? 'saved' : ''} ${hasUnsavedChanges && !autoSaveStatus ? 'unsaved' : ''}`}>
          <div className="autosave-content">
            {autoSaveStatus === 'saving' && (
              <>
                <span className="autosave-icon rotating">🔄</span>
                <span className="autosave-text">Respaldo local automático...</span>
              </>
            )}
            {autoSaveStatus === 'local-saved' && (
              <>
                <span className="autosave-icon">💾</span>
                <span className="autosave-text">Respaldo local (usa los botones para guardar en servidor)</span>
              </>
            )}
            {autoSaveStatus === 'draft-saved' && (
              <>
                <span className="autosave-icon">✅</span>
                <span className="autosave-text">¡Borrador guardado en servidor!</span>
              </>
            )}
            {hasUnsavedChanges && !autoSaveStatus && (
              <>
                <span className="autosave-icon">📝</span>
                <span className="autosave-text">Cambios sin guardar</span>
              </>
            )}
          </div>
        </div>
      )}

      <div className="form-header-bar">
        {selectedTemplate.proceso && (
          <span style={{ 
            marginRight: '15px', 
            fontSize: '0.9rem', 
            color: '#374151',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px'
          }}>
            📂 <strong>Proceso:</strong> {selectedTemplate.proceso}
          </span>
        )}
        {selectedTemplate.frecuencia && (
          <span style={{ 
            fontSize: '0.9rem', 
            color: '#374151',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px'
          }}>
            📅 <strong>Frecuencia:</strong> {selectedTemplate.frecuencia}
          </span>
        )}
      </div>

      {/* 🔔 NOTIFICACIÓN DE GUARDADO EXITOSO - Overlay fijo visible desde cualquier posición de scroll */}
      {showSuccess && (
        <div style={{
          position: 'fixed',
          top: '0',
          left: '0',
          right: '0',
          bottom: '0',
          backgroundColor: 'rgba(0, 0, 0, 0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 99999,
          animation: 'fadeIn 0.3s ease'
        }}>
          <div style={{
            background: 'linear-gradient(135deg, #16a34a, #15803d)',
            color: 'white',
            padding: '40px 60px',
            borderRadius: '16px',
            textAlign: 'center',
            boxShadow: '0 20px 60px rgba(0,0,0,0.3)',
            maxWidth: '500px',
            animation: 'scaleIn 0.3s ease'
          }}>
            <div style={{ fontSize: '64px', marginBottom: '16px' }}>✅</div>
            <h2 style={{ margin: '0 0 8px 0', fontSize: '24px', fontWeight: 'bold' }}>
              {id ? '¡Formulario Actualizado!' : '¡Formulario Guardado!'}
            </h2>
            {ultimoGuardadoId && (
              <p style={{ margin: '0 0 8px 0', fontSize: '20px', fontWeight: 800, background: 'rgba(255,255,255,.18)', padding: '8px 14px', borderRadius: '10px' }}>
                Registro #{ultimoGuardadoId}
              </p>
            )}
            <p style={{ margin: 0, fontSize: '16px', opacity: 0.9 }}>
              Los datos se han guardado exitosamente
            </p>
          </div>
        </div>
      )}
      {/* 🔔 NOTIFICACIÓN DE BORRADOR GUARDADO EXITOSO */}
      {showDraftSuccess && (
        <div style={{
          position: 'fixed',
          top: '0',
          left: '0',
          right: '0',
          bottom: '0',
          backgroundColor: 'rgba(0, 0, 0, 0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 99999,
          animation: 'fadeIn 0.3s ease'
        }}>
          <div style={{
            background: 'linear-gradient(135deg, #f59e0b, #d97706)',
            color: 'white',
            padding: '40px 60px',
            borderRadius: '16px',
            textAlign: 'center',
            boxShadow: '0 20px 60px rgba(0,0,0,0.3)',
            maxWidth: '500px',
            animation: 'scaleIn 0.3s ease'
          }}>
            <div style={{ fontSize: '64px', marginBottom: '16px' }}>📋</div>
            <h2 style={{ margin: '0 0 8px 0', fontSize: '24px', fontWeight: 'bold' }}>
              ¡Borrador Guardado!
            </h2>
            <p style={{ margin: 0, fontSize: '16px', opacity: 0.9 }}>
              Disponible por 7 días en "Mis Borradores"
            </p>
          </div>
        </div>
      )}
      {error && <div className="error-message">❌ {error}</div>}
      {avisosTurno && <div className="warning-message">⚠️ {avisosTurno}</div>}

      {/* 🔍 BARRA DE ZOOM */}
      <div className="zoom-controls-bar">
        <div className="zoom-controls-group">
          <button
            className="zoom-btn"
            onClick={() => setZoomLevel(prev => Math.max(50, prev - 10))}
            title="Reducir zoom"
          >
            −
          </button>
          <span className="zoom-label">{zoomLevel}%</span>
          <button
            className="zoom-btn"
            onClick={() => setZoomLevel(prev => Math.min(150, prev + 10))}
            title="Aumentar zoom"
          >
            +
          </button>
          <button
            className="zoom-btn zoom-btn-reset"
            onClick={() => setZoomLevel(100)}
            title="Restablecer zoom"
          >
            ↺
          </button>
        </div>
      </div>

      <div className="form-document" style={{ transform: `scale(${zoomLevel / 100})`, transformOrigin: 'top center' }}>
        {(() => {
          // 📅 FECHA DE VERSIÓN DE LA PLANTILLA (NO la fecha de llenado)
          // Siempre usar fechaVersion del template, que es la fecha de la versión registrada
          
          let fechaFinal;
          
          // Verificar si el template tiene fechaVersion, si no usar createdAt del template
          const rawFechaTemplate = selectedTemplate.fechaVersion || selectedTemplate.CreatedAt || selectedTemplate.createdAt;
          if (rawFechaTemplate) {
            fechaFinal = new Date(rawFechaTemplate).toLocaleDateString("es-EC");
            console.log('✅ Usando fecha de la plantilla:', rawFechaTemplate);
          } else {
            console.warn('⚠️ Template sin fecha, mostrando Sin fecha');
            fechaFinal = 'Sin fecha';
          }
          
          console.log('🗓️ Fecha que se mostrará en FormHeader:', {
            'fechaVersion del template': selectedTemplate.fechaVersion,
            'fechaFinal formateada': fechaFinal
          });
          
          return (
            <FormHeader 
              title={selectedTemplate.nombre} 
              code={selectedTemplate.codigo} 
              version={selectedTemplate.version || "1"} 
              date={fechaFinal} 
            />
          );
        })()}
        
       

        {/* 🆕 MODAL DE MAPEO PERSONALIZADO DE CAMPOS */}
        {showFieldMapper && (
          <div style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0, 0, 0, 0.7)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10000,
            padding: '2rem'
          }}>
            <div style={{
              background: 'white',
              borderRadius: '12px',
              maxWidth: '1200px',
              width: '100%',
              maxHeight: '90vh',
              overflow: 'auto',
              boxShadow: '0 20px 60px rgba(0, 0, 0, 0.3)'
            }}>
              {/* Header del modal */}
              <div style={{
                background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                color: 'white',
                padding: '1.5rem',
                borderTopLeftRadius: '12px',
                borderTopRightRadius: '12px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}>
                <h2 style={{ margin: 0, fontSize: '1.5rem' }}>
                  🎯 Mapeo Personalizado de Campos
                </h2>
                <button
                  onClick={() => setShowFieldMapper(false)}
                  style={{
                    background: 'rgba(255, 255, 255, 0.2)',
                    border: 'none',
                    color: 'white',
                    fontSize: '1.5rem',
                    cursor: 'pointer',
                    borderRadius: '50%',
                    width: '40px',
                    height: '40px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  ✕
                </button>
              </div>

              {/* Contenido del modal */}
              <div style={{ padding: '2rem' }}>
                <p style={{ color: '#4b5563', marginBottom: '2rem' }}>
                  Selecciona los campos que deseas copiar del formulario origen al formulario destino actual.
                  Puedes personalizar el mapeo de cada campo.
                </p>

                {/* SECCIÓN: Campos de Header */}
                <div style={{ marginBottom: '2rem' }}>
                  <h3 style={{ 
                    color: '#333', 
                    borderBottom: '2px solid #667eea', 
                    paddingBottom: '0.5rem',
                    marginBottom: '1rem'
                  }}>
                    📝 Campos del Header
                  </h3>
                  
                  {sourceFields.header.length === 0 ? (
                    <p style={{ color: '#6b7280', fontStyle: 'italic' }}>No hay campos de header disponibles</p>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '1rem' }}>
                      {sourceFields.header.map(sourceField => (
                        <div key={sourceField} style={{
                          background: '#f8f9fa',
                          padding: '1rem',
                          borderRadius: '8px',
                          border: selectedHeaderFields.includes(sourceField) ? '2px solid #667eea' : '2px solid #e0e0e0'
                        }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
                            <input
                              type="checkbox"
                              checked={selectedHeaderFields.includes(sourceField)}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedHeaderFields([...selectedHeaderFields, sourceField]);
                                  // Auto-mapear al mismo nombre si existe
                                  if (targetFields.header.includes(sourceField)) {
                                    setFieldMapping(prev => ({
                                      ...prev,
                                      header: { ...prev.header, [sourceField]: sourceField }
                                    }));
                                  }
                                } else {
                                  setSelectedHeaderFields(selectedHeaderFields.filter(f => f !== sourceField));
                                  // Remover del mapeo
                                  const newHeaderMapping = { ...fieldMapping.header };
                                  delete newHeaderMapping[sourceField];
                                  setFieldMapping(prev => ({ ...prev, header: newHeaderMapping }));
                                }
                              }}
                              style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                            />
                            <strong style={{ color: '#333' }}>{sourceField}</strong>
                          </label>
                          
                          {selectedHeaderFields.includes(sourceField) && (
                            <div>
                              <label style={{ fontSize: '0.85rem', color: '#4b5563', marginBottom: '0.25rem', display: 'block' }}>
                                Mapear a campo destino:
                              </label>
                              <select
                                value={fieldMapping.header[sourceField] || ''}
                                onChange={(e) => {
                                  setFieldMapping(prev => ({
                                    ...prev,
                                    header: { ...prev.header, [sourceField]: e.target.value }
                                  }));
                                }}
                                style={{
                                  width: '100%',
                                  padding: '0.5rem',
                                  borderRadius: '4px',
                                  border: '1px solid #ddd',
                                  fontSize: '0.9rem'
                                }}
                              >
                                <option value="">-- No mapear --</option>
                                {targetFields.header.map(targetField => (
                                  <option key={targetField} value={targetField}>
                                    {targetField}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* SECCIÓN: Campos de la Tabla (Body) */}
                <div style={{ marginBottom: '2rem' }}>
                  <h3 style={{ 
                    color: '#333', 
                    borderBottom: '2px solid #f5576c', 
                    paddingBottom: '0.5rem',
                    marginBottom: '1rem'
                  }}>
                    📊 Campos de la Tabla (Datos)
                  </h3>
                  
                  {sourceFields.body.length === 0 ? (
                    <p style={{ color: '#6b7280', fontStyle: 'italic' }}>No hay campos de tabla disponibles</p>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '1rem' }}>
                      {sourceFields.body.map(sourceField => (
                        <div key={sourceField} style={{
                          background: '#f8f9fa',
                          padding: '1rem',
                          borderRadius: '8px',
                          border: selectedBodyFields.includes(sourceField) ? '2px solid #f5576c' : '2px solid #e0e0e0'
                        }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
                            <input
                              type="checkbox"
                              checked={selectedBodyFields.includes(sourceField)}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedBodyFields([...selectedBodyFields, sourceField]);
                                  // Auto-mapear al mismo nombre (sin sufijo)
                                  const baseName = sourceField.replace(/_T\d+$/, '');
                                  if (targetFields.body.includes(baseName)) {
                                    setFieldMapping(prev => ({
                                      ...prev,
                                      body: { ...prev.body, [sourceField]: baseName }
                                    }));
                                  }
                                } else {
                                  setSelectedBodyFields(selectedBodyFields.filter(f => f !== sourceField));
                                  // Remover del mapeo
                                  const newBodyMapping = { ...fieldMapping.body };
                                  delete newBodyMapping[sourceField];
                                  setFieldMapping(prev => ({ ...prev, body: newBodyMapping }));
                                }
                              }}
                              style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                            />
                            <strong style={{ color: '#333' }}>{sourceField}</strong>
                          </label>
                          
                          {selectedBodyFields.includes(sourceField) && (
                            <div>
                              <label style={{ fontSize: '0.85rem', color: '#4b5563', marginBottom: '0.25rem', display: 'block' }}>
                                Mapear a campo destino:
                              </label>
                              <select
                                value={fieldMapping.body[sourceField] || ''}
                                onChange={(e) => {
                                  setFieldMapping(prev => ({
                                    ...prev,
                                    body: { ...prev.body, [sourceField]: e.target.value }
                                  }));
                                }}
                                style={{
                                  width: '100%',
                                  padding: '0.5rem',
                                  borderRadius: '4px',
                                  border: '1px solid #ddd',
                                  fontSize: '0.9rem'
                                }}
                              >
                                <option value="">-- No mapear --</option>
                                {targetFields.body.map(targetField => (
                                  <option key={targetField} value={targetField}>
                                    {targetField}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Botones de acción */}
                <div style={{ display: 'flex', gap: '1rem', justifyContent: 'flex-end', paddingTop: '1rem', borderTop: '2px solid #e0e0e0' }}>
                  <button
                    onClick={() => setShowFieldMapper(false)}
                    style={{
                      padding: '0.75rem 1.5rem',
                      borderRadius: '6px',
                      border: '2px solid #d1d5db',
                      background: 'white',
                      color: '#4b5563',
                      fontSize: '1rem',
                      cursor: 'pointer',
                      fontWeight: '600'
                    }}
                  >
                    ✕ Cancelar
                  </button>
                  
                  <button
                    onClick={applyCustomFieldMapping}
                    disabled={selectedHeaderFields.length === 0 && selectedBodyFields.length === 0}
                    style={{
                      padding: '0.75rem 2rem',
                      borderRadius: '6px',
                      border: 'none',
                      background: (selectedHeaderFields.length === 0 && selectedBodyFields.length === 0) 
                        ? '#ccc' 
                        : 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                      color: 'white',
                      fontSize: '1rem',
                      cursor: (selectedHeaderFields.length === 0 && selectedBodyFields.length === 0) ? 'not-allowed' : 'pointer',
                      fontWeight: 'bold',
                      boxShadow: '0 4px 15px rgba(102, 126, 234, 0.4)'
                    }}
                  >
                    ✅ Aplicar Mapeo y Cargar Datos ({selectedHeaderFields.length + selectedBodyFields.length} campos)
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 🆕 MODAL DE SELECTOR INTERACTIVO DE DATOS */}
        {showDataPicker && (
          <div style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0, 0, 0, 0.7)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10000,
            padding: '2rem'
          }}>
            <div style={{
              background: 'white',
              borderRadius: '12px',
              maxWidth: '1400px',
              width: '100%',
              maxHeight: '90vh',
              overflow: 'auto',
              boxShadow: '0 20px 60px rgba(0, 0, 0, 0.3)'
            }}>
              {/* Header del modal */}
              <div style={{
                background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                color: 'white',
                padding: '1.5rem',
                borderTopLeftRadius: '12px',
                borderTopRightRadius: '12px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                position: 'sticky',
                top: 0,
                zIndex: 10
              }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: '1.5rem' }}>
                    📋 Selector de Datos - {currentFieldForPicker?.label}
                  </h2>
                  <p style={{ margin: '0.5rem 0 0 0', fontSize: '0.9rem', opacity: 0.9 }}>
                    Haz clic en cualquier celda para copiar su valor
                  </p>
                </div>
                <button
                  onClick={() => {
                    setShowDataPicker(false);
                    setDataPickerForm(null);
                  }}
                  style={{
                    background: 'rgba(255, 255, 255, 0.2)',
                    border: 'none',
                    color: 'white',
                    fontSize: '1.5rem',
                    cursor: 'pointer',
                    borderRadius: '50%',
                    width: '40px',
                    height: '40px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  ✕
                </button>
              </div>

              {/* Contenido del modal */}
              <div style={{ padding: '2rem' }}>
                {/* 1. Selector de formulario */}
                {!dataPickerForm && (
                  <div>
                    <h3 style={{ marginBottom: '1rem' }}>1️⃣ Selecciona un formulario guardado:</h3>
                    
                    {availableSourceForms.length === 0 && (
                      <p style={{ color: '#6b7280', fontStyle: 'italic' }}>
                        📭 No hay formularios guardados disponibles.
                      </p>
                    )}
                    
                    {availableSourceForms.length > 0 && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '1rem' }}>
                        {availableSourceForms.slice(0, 12).map((form) => {
                          const formId = form.formID || form.FormID || form.id || form.ID;
                          const createdAt = form.createdAt || form.CreatedAt || form.created_at;
                          const headerData = form.headerData || form.HeaderData;
                          const bodyData = form.bodyData || form.BodyData;
                          const filaCount = bodyData?.[0]?.data?.length || 0;
                          
                          return (
                            <div
                              key={formId}
                              onClick={() => loadFormDataInPicker(formId)}
                              style={{
                                background: '#f8f9fa',
                                padding: '1.5rem',
                                borderRadius: '8px',
                                border: '2px solid #e0e0e0',
                                cursor: 'pointer',
                                transition: 'all 0.2s'
                              }}
                              onMouseOver={(e) => {
                                e.currentTarget.style.borderColor = '#667eea';
                                e.currentTarget.style.boxShadow = '0 4px 12px rgba(102, 126, 234, 0.2)';
                              }}
                              onMouseOut={(e) => {
                                e.currentTarget.style.borderColor = '#e0e0e0';
                                e.currentTarget.style.boxShadow = 'none';
                              }}
                            >
                              <p style={{ margin: 0, fontWeight: 'bold', color: '#333', fontSize: '1.1rem' }}>
                                📄 FormID {formId}
                              </p>
                              <p style={{ margin: '0.5rem 0', color: '#4b5563', fontSize: '0.9rem' }}>
                                📅 {new Date(createdAt).toLocaleString('es-EC')}
                              </p>
                              {headerData?.Código && (
                                <p style={{ margin: '0.25rem 0', color: '#444', fontSize: '0.9rem' }}>
                                  🔖 Código: {headerData.Código}
                                </p>
                              )}
                              <p style={{ margin: '0.5rem 0 0 0', color: '#667eea', fontWeight: 'bold' }}>
                                📊 {filaCount} filas de datos
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* 2. Visualización de datos del formulario */}
                {dataPickerForm && (
                  <div>
                    <div style={{ 
                      display: 'flex', 
                      justifyContent: 'space-between', 
                      alignItems: 'center',
                      marginBottom: '1.5rem',
                      paddingBottom: '1rem',
                      borderBottom: '2px solid #e0e0e0'
                    }}>
                      <div>
                        <h3 style={{ margin: 0, color: '#333' }}>
                          2️⃣ Datos del Formulario
                        </h3>
                        <p style={{ margin: '0.5rem 0 0 0', color: '#4b5563', fontSize: '0.9rem' }}>
                          Haz clic en cualquier celda para copiar su valor
                        </p>
                      </div>
                      <button
                        onClick={() => setDataPickerForm(null)}
                        style={{
                          background: '#f3f4f6',
                          border: '1px solid #d1d5db',
                          padding: '0.5rem 1rem',
                          borderRadius: '6px',
                          cursor: 'pointer',
                          fontSize: '0.9rem'
                        }}
                      >
                        ← Volver a lista
                      </button>
                    </div>

                    {/* Header Data */}
                    {(dataPickerForm.headerData || dataPickerForm.HeaderData) && (
                      <div style={{ marginBottom: '2rem' }}>
                        <h4 style={{ 
                          color: '#667eea', 
                          marginBottom: '1rem',
                          fontSize: '1.1rem',
                          fontWeight: 'bold'
                        }}>
                          📝 Información General (Header)
                        </h4>
                        <div style={{ 
                          display: 'grid', 
                          gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', 
                          gap: '1rem' 
                        }}>
                          {Object.entries(dataPickerForm.headerData || dataPickerForm.HeaderData).map(([key, value]) => (
                            <div
                              key={key}
                              onClick={() => copyValueFromPicker(value)}
                              style={{
                                background: '#f8f9fa',
                                padding: '1rem',
                                borderRadius: '6px',
                                border: '2px solid transparent',
                                cursor: 'pointer',
                                transition: 'all 0.2s'
                              }}
                              onMouseOver={(e) => {
                                e.currentTarget.style.borderColor = '#667eea';
                                e.currentTarget.style.background = '#eef2ff';
                              }}
                              onMouseOut={(e) => {
                                e.currentTarget.style.borderColor = 'transparent';
                                e.currentTarget.style.background = '#f8f9fa';
                              }}
                            >
                              <div style={{ fontSize: '0.85rem', color: '#4b5563', marginBottom: '0.25rem' }}>
                                {key}
                              </div>
                              <div style={{ fontSize: '1.1rem', fontWeight: 'bold', color: '#333' }}>
                                {value || '-'}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Body Data (Tabla) */}
                    {(dataPickerForm.bodyData || dataPickerForm.BodyData)?.[0]?.data && (
                      <div>
                        <h4 style={{ 
                          color: '#667eea', 
                          marginBottom: '1rem',
                          fontSize: '1.1rem',
                          fontWeight: 'bold'
                        }}>
                          📊 Tabla de Datos
                        </h4>
                        <div style={{ 
                          overflowX: 'auto',
                          border: '1px solid #e0e0e0',
                          borderRadius: '8px'
                        }}>
                          <table style={{
                            width: '100%',
                            borderCollapse: 'collapse',
                            fontSize: '0.9rem'
                          }}>
                            <thead>
                              <tr style={{ background: '#f3f4f6' }}>
                                <th style={{ padding: '0.75rem', borderBottom: '2px solid #e0e0e0', textAlign: 'left', fontWeight: 'bold' }}>
                                  #
                                </th>
                                {Object.keys((dataPickerForm.bodyData || dataPickerForm.BodyData)[0].data[0] || {})
                                  .filter(key => key !== 'id' && key !== 'ID')
                                  .map(key => (
                                    <th key={key} style={{ 
                                      padding: '0.75rem', 
                                      borderBottom: '2px solid #e0e0e0',
                                      textAlign: 'left',
                                      fontWeight: 'bold',
                                      minWidth: '100px'
                                    }}>
                                      {key}
                                    </th>
                                  ))}
                              </tr>
                            </thead>
                            <tbody>
                              {(dataPickerForm.bodyData || dataPickerForm.BodyData)[0].data.map((row, rowIndex) => (
                                <tr key={rowIndex}>
                                  <td style={{ 
                                    padding: '0.75rem', 
                                    borderBottom: '1px solid #e0e0e0',
                                    fontWeight: 'bold',
                                    color: '#4b5563'
                                  }}>
                                    {rowIndex + 1}
                                  </td>
                                  {Object.entries(row)
                                    .filter(([key]) => key !== 'id' && key !== 'ID')
                                    .map(([key, value]) => (
                                      <td
                                        key={key}
                                        onClick={() => copyValueFromPicker(value)}
                                        style={{
                                          padding: '0.75rem',
                                          borderBottom: '1px solid #e0e0e0',
                                          cursor: 'pointer',
                                          transition: 'all 0.2s',
                                          background: 'white'
                                        }}
                                        onMouseOver={(e) => {
                                          e.currentTarget.style.background = '#eef2ff';
                                          e.currentTarget.style.fontWeight = 'bold';
                                        }}
                                        onMouseOut={(e) => {
                                          e.currentTarget.style.background = 'white';
                                          e.currentTarget.style.fontWeight = 'normal';
                                        }}
                                      >
                                        {value || '-'}
                                      </td>
                                    ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 🏷️ MODAL SELECTOR DE PRODUCCIÓN PD-04 */}
        {showProdSelector && (
          <div
            style={{
              position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
              background: 'rgba(0,0,0,0.55)', zIndex: 10000,
              display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16
            }}
            onClick={() => setShowProdSelector(false)}
          >
            <div
              style={{
                background: '#fff', borderRadius: 12, width: '100%', maxWidth: 820,
                maxHeight: '85vh', display: 'flex', flexDirection: 'column', overflow: 'hidden',
                boxShadow: '0 12px 40px rgba(0,0,0,0.3)'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div style={{ background: 'linear-gradient(135deg,#7b2ff7,#f107a3)', color: '#fff', padding: '14px 18px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: '1.05rem' }}>🏷️ Producción PD-04 — elegí un producto</strong>
                  <button
                    onClick={() => setShowProdSelector(false)}
                    style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '1.4rem', cursor: 'pointer', lineHeight: 1 }}
                  >×</button>
                </div>
                <div style={{ fontSize: '0.8rem', opacity: 0.9, marginTop: 4 }}>
                  Al hacer clic se agrega una fila con el Lote de proceso y el Tipo de producto.
                </div>
              </div>

              {/* Buscador */}
              <div style={{ padding: '10px 14px', borderBottom: '1px solid #eee' }}>
                <input
                  type="text"
                  value={prodSelectorSearch}
                  onChange={(e) => setProdSelectorSearch(e.target.value)}
                  placeholder="Buscar por lote, código o producto…"
                  style={{ width: '100%', padding: '8px 10px', border: '1px solid #cfdae5', borderRadius: 8, fontSize: '0.9rem' }}
                />
              </div>

              {/* Lista */}
              <div style={{ overflowY: 'auto', padding: '8px 14px 14px' }}>
                {prodSelectorLoading ? (
                  <div style={{ textAlign: 'center', color: '#777', padding: 30 }}>⏳ Cargando producción…</div>
                ) : prodSelectorError ? (
                  <div style={{ color: '#b71c1c', background: '#fdecea', border: '1px solid #f5c6cb', borderRadius: 8, padding: 12 }}>
                    ⚠️ {prodSelectorError}
                  </div>
                ) : (() => {
                  const q = prodSelectorSearch.trim().toLowerCase();
                  const filtradas = (prodSelectorData || []).filter(it =>
                    !q ||
                    (it.loteProceso || '').toLowerCase().includes(q) ||
                    (it.codigoProducto || '').toLowerCase().includes(q) ||
                    (it.producto || '').toLowerCase().includes(q)
                  );
                  if (filtradas.length === 0) {
                    return <div style={{ textAlign: 'center', color: '#888', padding: 24 }}>No hay producción para mostrar.</div>;
                  }
                  return (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                      <thead>
                        <tr style={{ textAlign: 'left', color: '#555' }}>
                          <th style={{ padding: '6px 8px', borderBottom: '2px solid #eee' }}>Form</th>
                          <th style={{ padding: '6px 8px', borderBottom: '2px solid #eee' }}>Fecha</th>
                          <th style={{ padding: '6px 8px', borderBottom: '2px solid #eee' }}>Lote proceso</th>
                          <th style={{ padding: '6px 8px', borderBottom: '2px solid #eee' }}>Código</th>
                          <th style={{ padding: '6px 8px', borderBottom: '2px solid #eee' }}>Producto</th>
                          <th style={{ padding: '6px 8px', borderBottom: '2px solid #eee' }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {filtradas.map((it, i) => (
                          <tr key={`${it.formId}-${it.codigoProducto}-${i}`} style={{ borderBottom: '1px solid #f2f2f2' }}>
                            <td style={{ padding: '6px 8px', color: '#999' }}>#{it.formId}</td>
                            <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{String(it.fecha || '').slice(0, 10)}</td>
                            <td style={{ padding: '6px 8px', fontWeight: 700, color: '#0d3b66' }}>{it.loteProceso || '—'}</td>
                            <td style={{ padding: '6px 8px' }}>{it.codigoProducto || '—'}</td>
                            <td style={{ padding: '6px 8px' }}>{it.producto || '—'}</td>
                            <td style={{ padding: '6px 8px', textAlign: 'right' }}>
                              <button
                                onClick={() => pickProdItem(it)}
                                style={{ background: '#2e7d32', color: '#fff', border: 'none', borderRadius: 6, padding: '5px 10px', cursor: 'pointer', fontWeight: 600, whiteSpace: 'nowrap' }}
                              >➕ Agregar</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  );
                })()}
              </div>

              {/* Footer */}
              <div style={{ padding: '10px 14px', borderTop: '1px solid #eee', textAlign: 'right' }}>
                <button
                  onClick={() => setShowProdSelector(false)}
                  style={{ background: '#eef2f6', border: '1px solid #d5dee6', borderRadius: 8, padding: '8px 16px', cursor: 'pointer', fontWeight: 600 }}
                >Listo</button>
              </div>
            </div>
          </div>
        )}

        {/* 🚀 MODAL DE IMPORTADOR DE COLUMNAS AUTOMÁTICO */}
        {showColumnImporter && (
          <div style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0, 0, 0, 0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10001,
            padding: '2rem'
          }}>
            <div style={{
              background: 'white',
              borderRadius: '16px',
              maxWidth: '1200px',
              width: '100%',
              maxHeight: '90vh',
              overflow: 'auto',
              boxShadow: '0 25px 80px rgba(0, 0, 0, 0.4)'
            }}>
              {/* Header del modal */}
              <div style={{
                background: 'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)',
                color: 'white',
                padding: '1.5rem 2rem',
                borderTopLeftRadius: '16px',
                borderTopRightRadius: '16px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                position: 'sticky',
                top: 0,
                zIndex: 10
              }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    📥 Importar Columna Automáticamente
                  </h2>
                  <p style={{ margin: '0.5rem 0 0 0', fontSize: '1rem', opacity: 0.95 }}>
                    Copiar toda la columna desde otro formulario → <strong>"{columnImporterTarget?.columnName}"</strong>
                  </p>
                </div>
                <button
                  onClick={() => {
                    setShowColumnImporter(false);
                    setColumnImporterForm(null);
                  }}
                  style={{
                    background: 'rgba(255, 255, 255, 0.2)',
                    border: 'none',
                    color: 'white',
                    fontSize: '1.5rem',
                    cursor: 'pointer',
                    borderRadius: '50%',
                    width: '45px',
                    height: '45px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    transition: 'all 0.2s'
                  }}
                  onMouseOver={(e) => e.currentTarget.style.background = 'rgba(255, 255, 255, 0.3)'}
                  onMouseOut={(e) => e.currentTarget.style.background = 'rgba(255, 255, 255, 0.2)'}
                >
                  ✕
                </button>
              </div>

              {/* Contenido del modal */}
              <div style={{ padding: '2rem' }}>
                {/* PASO 1: Seleccionar formulario origen */}
                {!columnImporterForm && (
                  <div>
                    <h3 style={{ marginBottom: '1.5rem', color: '#333', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{ 
                        background: '#11998e', 
                        color: 'white', 
                        borderRadius: '50%', 
                        width: '28px', 
                        height: '28px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '0.9rem',
                        fontWeight: 'bold'
                      }}>1</span>
                      Selecciona el formulario con los datos a importar:
                    </h3>

                    {/* Estado de carga */}
                    {columnImporterLoading && (
                      <div style={{ textAlign: 'center', padding: '3rem' }}>
                        <div style={{ fontSize: '2.5rem', marginBottom: '1rem', animation: 'spin 1s linear infinite' }}>⏳</div>
                        <p style={{ color: '#11998e', fontWeight: 'bold', fontSize: '1.1rem' }}>Cargando formularios...</p>
                        <p style={{ color: '#6b7280', fontSize: '0.9rem' }}>Conectando con el servidor</p>
                      </div>
                    )}

                    {/* Estado de error */}
                    {columnImporterError && (
                      <div style={{ textAlign: 'center', padding: '2rem', background: '#fff3f3', borderRadius: '12px', border: '2px solid #ffcdd2' }}>
                        <div style={{ fontSize: '2.5rem', marginBottom: '1rem' }}>❌</div>
                        <p style={{ color: '#d32f2f', fontWeight: 'bold', fontSize: '1.1rem', marginBottom: '0.5rem' }}>Error al cargar formularios</p>
                        <p style={{ color: '#4b5563', fontSize: '0.9rem', marginBottom: '1rem' }}>{columnImporterError}</p>
                        <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center' }}>
                          <button
                            onClick={() => openColumnImporter(columnImporterTarget.elementIndex, columnImporterTarget.colIndex, columnImporterTarget.columnName)}
                            style={{ background: '#11998e', color: 'white', border: 'none', padding: '0.7rem 1.5rem', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '0.95rem' }}
                          >
                            🔄 Reintentar
                          </button>
                          <button
                            onClick={() => { setShowColumnImporter(false); setColumnImporterError(null); }}
                            style={{ background: '#f3f4f6', color: '#333', border: '2px solid #d1d5db', padding: '0.7rem 1.5rem', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold', fontSize: '0.95rem' }}
                          >
                            Cerrar
                          </button>
                        </div>
                      </div>
                    )}
                    
                    {!columnImporterLoading && !columnImporterError && columnImporterForms.length === 0 && (
                      <p style={{ color: '#6b7280', fontStyle: 'italic', textAlign: 'center', padding: '2rem' }}>
                        📭 No hay formularios guardados disponibles para importar.
                      </p>
                    )}
                    
                    {columnImporterForms.length > 0 && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '1rem' }}>
                        {columnImporterForms.slice(0, 20).map((form) => {
                          const formId = form.filledFormID || form.FilledFormID || form.formID || form.FormID || form.id || form.ID;
                          const createdAt = form.createdAt || form.CreatedAt || form.created_at;
                          const templateName = form.templateName || form.TemplateName || 'Formulario';
                          const filledBy = form.filledBy || form.FilledBy || '';
                          
                          return (
                            <div
                              key={formId}
                              onClick={() => loadFormForColumnImport(form)}
                              style={{
                                background: 'linear-gradient(135deg, #f8f9fa 0%, #ffffff 100%)',
                                padding: '1.5rem',
                                borderRadius: '12px',
                                border: '3px solid #e0e0e0',
                                cursor: 'pointer',
                                transition: 'all 0.3s ease',
                                boxShadow: '0 2px 10px rgba(0,0,0,0.05)'
                              }}
                              onMouseOver={(e) => {
                                e.currentTarget.style.borderColor = '#11998e';
                                e.currentTarget.style.boxShadow = '0 8px 25px rgba(17, 153, 142, 0.25)';
                                e.currentTarget.style.transform = 'translateY(-3px)';
                              }}
                              onMouseOut={(e) => {
                                e.currentTarget.style.borderColor = '#e0e0e0';
                                e.currentTarget.style.boxShadow = '0 2px 10px rgba(0,0,0,0.05)';
                                e.currentTarget.style.transform = 'translateY(0)';
                              }}
                            >
                              <p style={{ margin: 0, fontWeight: 'bold', color: '#333', fontSize: '1.1rem' }}>
                                📄 {templateName}
                              </p>
                              <p style={{ margin: '0.3rem 0', color: '#4b5563', fontSize: '0.85rem' }}>
                                🔢 ID: {formId}
                              </p>
                              <p style={{ margin: '0.3rem 0', color: '#4b5563', fontSize: '0.85rem' }}>
                                📅 {createdAt ? new Date(createdAt).toLocaleString('es-EC') : 'Sin fecha'}
                              </p>
                              {filledBy && (
                                <p style={{ margin: '0.3rem 0', color: '#444', fontSize: '0.9rem' }}>
                                  👤 {filledBy}
                                </p>
                              )}
                              <p style={{ 
                                margin: '0.75rem 0 0 0', 
                                color: '#11998e', 
                                fontWeight: 'bold',
                                fontSize: '1rem' 
                              }}>
                                Haz clic para ver columnas →
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* PASO 2: Seleccionar columna origen */}
                {columnImporterForm && (
                  <div>
                    {/* Loading state while loading form details */}
                    {columnImporterLoading && (
                      <div style={{ textAlign: 'center', padding: '3rem' }}>
                        <div style={{ fontSize: '2.5rem', marginBottom: '1rem' }}>⏳</div>
                        <p style={{ color: '#11998e', fontWeight: 'bold', fontSize: '1.1rem' }}>Cargando datos del formulario...</p>
                        <p style={{ color: '#6b7280', fontSize: '0.9rem' }}>Obteniendo columnas disponibles</p>
                      </div>
                    )}

                    {/* Error state */}
                    {columnImporterError && (
                      <div style={{ textAlign: 'center', padding: '2rem', background: '#fff3f3', borderRadius: '12px', border: '2px solid #ffcdd2' }}>
                        <div style={{ fontSize: '2.5rem', marginBottom: '1rem' }}>❌</div>
                        <p style={{ color: '#d32f2f', fontWeight: 'bold', fontSize: '1.1rem', marginBottom: '0.5rem' }}>Error al cargar formulario</p>
                        <p style={{ color: '#4b5563', fontSize: '0.9rem', marginBottom: '1rem' }}>{columnImporterError}</p>
                        <button
                          onClick={() => { setColumnImporterForm(null); setColumnImporterError(null); }}
                          style={{ background: '#f3f4f6', color: '#333', border: '2px solid #d1d5db', padding: '0.7rem 1.5rem', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}
                        >
                          ← Volver a lista
                        </button>
                      </div>
                    )}

                    {!columnImporterLoading && !columnImporterError && (
                    <>
                    <div style={{ 
                      display: 'flex', 
                      justifyContent: 'space-between', 
                      alignItems: 'center',
                      marginBottom: '1.5rem',
                      paddingBottom: '1rem',
                      borderBottom: '3px solid #e0e0e0'
                    }}>
                      <h3 style={{ margin: 0, color: '#333', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span style={{ 
                          background: '#11998e', 
                          color: 'white', 
                          borderRadius: '50%', 
                          width: '28px', 
                          height: '28px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '0.9rem',
                          fontWeight: 'bold'
                        }}>2</span>
                        Selecciona la columna a importar:
                      </h3>
                      <button
                        onClick={() => setColumnImporterForm(null)}
                        style={{
                          background: '#f3f4f6',
                          border: '2px solid #d1d5db',
                          padding: '0.6rem 1.2rem',
                          borderRadius: '8px',
                          cursor: 'pointer',
                          fontSize: '0.95rem',
                          fontWeight: '500',
                          transition: 'all 0.2s'
                        }}
                        onMouseOver={(e) => e.currentTarget.style.borderColor = '#11998e'}
                        onMouseOut={(e) => e.currentTarget.style.borderColor = '#d1d5db'}
                      >
                        ← Volver a lista
                      </button>
                    </div>

                    {/* Información del formulario seleccionado */}
                    <div style={{
                      background: 'linear-gradient(135deg, #eaf9f7 0%, #e0f7f4 100%)',
                      padding: '1rem 1.5rem',
                      borderRadius: '10px',
                      marginBottom: '1.5rem',
                      border: '2px solid #b8e8e3'
                    }}>
                      <p style={{ margin: 0, fontSize: '0.95rem' }}>
                        <strong>📄 Formulario origen:</strong>{' '}
                        {columnImporterForm.templateName || columnImporterForm.TemplateName || 'Formulario'}{' '}
                        (ID: {columnImporterForm.filledFormID || columnImporterForm.FilledFormID || columnImporterForm.id})
                      </p>
                      <p style={{ margin: '0.3rem 0 0 0', fontSize: '0.95rem' }}>
                        <strong>🎯 Columna destino:</strong>{' '}
                        <span style={{ color: '#11998e', fontWeight: 'bold' }}>{columnImporterTarget?.columnName}</span>
                      </p>
                    </div>

                    {/* Botones de columnas disponibles - TODAS LAS TABLAS */}
                    {(() => {
                      const bodyArr = columnImporterForm.fullData?.body || [];
                      
                      console.log('🔍 MODAL RENDER - bodyArr:', bodyArr.length, 'elementos');
                      bodyArr.forEach((el, i) => {
                        const d = el?.data;
                        console.log(`   [${i}] type="${el?.type}", title="${el?.title}", data isArray=${Array.isArray(d)}, length=${Array.isArray(d) ? d.length : 'N/A'}, firstRowType=${Array.isArray(d) && d.length > 0 ? typeof d[0] : 'N/A'}`);
                      });
                      
                      // 🔧 FIX: Filtro más robusto - buscar tablas con datos
                      // Condición 1: data es array con objetos (tablas llenas)
                      // Condición 2: type === 'table' y data es array (incluso vacío lo mostramos como referencia)
                      const tableElements = bodyArr
                        .map((el, i) => ({ el, i }))
                        .filter(({ el }) => {
                          if (!el) return false;
                          // Siempre incluir si tiene type "table" y data es un array con datos
                          if (el.type === 'table' && Array.isArray(el.data) && el.data.length > 0) return true;
                          // Fallback: cualquier elemento con data array de objetos (sin type explícito)
                          if (Array.isArray(el.data) && el.data.length > 0 && typeof el.data[0] === 'object' && !Array.isArray(el.data[0])) return true;
                          return false;
                        });
                      
                      console.log('📊 tableElements encontrados:', tableElements.length, tableElements.map(t => `[${t.i}] ${t.el?.title || 'Sin título'}`));
                      
                      if (tableElements.length === 0) return (
                        <div style={{ padding: '2rem', textAlign: 'center', color: '#6b7280' }}>
                          <p>⚠️ El formulario origen no tiene datos en ninguna tabla.</p>
                          <p style={{ fontSize: '0.85rem' }}>Asegúrate de seleccionar un formulario del mismo tipo de plantilla.</p>
                        </div>
                      );
                      
                      // Colores para diferenciar cada tabla
                      const tableColors = [
                        { gradient: 'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)', shadow: 'rgba(17, 153, 142, 0.3)', headerBg: '#11998e' },
                        { gradient: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)', shadow: 'rgba(102, 126, 234, 0.3)', headerBg: '#667eea' },
                        { gradient: 'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)', shadow: 'rgba(245, 87, 108, 0.3)', headerBg: '#f5576c' },
                        { gradient: 'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)', shadow: 'rgba(79, 172, 254, 0.3)', headerBg: '#4facfe' },
                        { gradient: 'linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)', shadow: 'rgba(67, 233, 123, 0.3)', headerBg: '#43e97b' },
                        { gradient: 'linear-gradient(135deg, #fa709a 0%, #fee140 100%)', shadow: 'rgba(250, 112, 154, 0.3)', headerBg: '#fa709a' },
                      ];
                      
                      return (
                      <div>
                        <p style={{ marginBottom: '1rem', color: '#4b5563', fontSize: '0.95rem' }}>
                          Haz clic en una columna para importar <strong>todos sus valores</strong> a "<strong>{columnImporterTarget?.columnName}</strong>":
                        </p>

                        <p style={{ 
                          marginBottom: '1.5rem', 
                          color: '#11998e', 
                          fontSize: '0.9rem',
                          background: '#eaf9f7',
                          padding: '0.6rem 1rem',
                          borderRadius: '8px',
                          border: '1px solid #b8e8e3'
                        }}>
                          📋 Se encontraron <strong>{tableElements.length} tabla(s)</strong> con datos en el formulario origen
                        </p>
                        
                        {/* Iterar sobre TODAS las tablas */}
                        {tableElements.map(({ el: tableEl, i: tableIdx }, colorIdx) => {
                          const sourceData = tableEl.data;
                          const tableName = tableEl.title || tableEl.sectionTitle || tableEl.label || `Tabla ${tableIdx + 1}`;
                          const colors = tableColors[colorIdx % tableColors.length];
                          
                          return (
                            <div key={tableIdx} style={{ 
                              marginBottom: '2rem',
                              border: '2px solid #e0e0e0',
                              borderRadius: '12px',
                              overflow: 'hidden'
                            }}>
                              {/* Header de la tabla */}
                              <div style={{
                                background: colors.headerBg,
                                color: 'white',
                                padding: '0.75rem 1.25rem',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center'
                              }}>
                                <h4 style={{ margin: 0, fontSize: '1.05rem' }}>
                                  📊 {tableName.toUpperCase()}
                                </h4>
                                <span style={{ 
                                  background: 'rgba(255,255,255,0.25)', 
                                  padding: '0.25rem 0.75rem', 
                                  borderRadius: '20px',
                                  fontSize: '0.85rem'
                                }}>
                                  {sourceData.length} filas · {Object.keys(sourceData[0] || {}).filter(k => k !== 'id' && k !== 'ID').length} columnas
                                </span>
                              </div>

                              <div style={{ padding: '1.25rem' }}>
                                {/* Botones de columnas de esta tabla */}
                                <div style={{ 
                                  display: 'flex', 
                                  flexWrap: 'wrap', 
                                  gap: '0.75rem',
                                  marginBottom: '1.25rem'
                                }}>
                                  {Object.keys(sourceData[0] || {})
                                    .filter(key => key !== 'id' && key !== 'ID')
                                    .map((columnName) => {
                                      const sampleValue = sourceData[0][columnName];
                                      const valueCount = sourceData.filter(
                                        row => row[columnName] !== null && row[columnName] !== undefined && row[columnName] !== ''
                                      ).length;
                                      
                                      return (
                                        <button
                                          key={`${tableIdx}_${columnName}`}
                                          onClick={() => {
                                            // Guardar referencia a qué tabla se eligió para importar
                                            columnImporterForm._selectedSourceTableIdx = tableIdx;
                                            importColumnData(columnName, tableIdx);
                                          }}
                                          style={{
                                            background: colors.gradient,
                                            color: 'white',
                                            border: 'none',
                                            borderRadius: '10px',
                                            padding: '1rem 1.5rem',
                                            cursor: 'pointer',
                                            fontSize: '1rem',
                                            fontWeight: 'bold',
                                            transition: 'all 0.3s ease',
                                            boxShadow: `0 4px 15px ${colors.shadow}`,
                                            minWidth: '150px',
                                            textAlign: 'center'
                                          }}
                                          onMouseOver={(e) => {
                                            e.currentTarget.style.transform = 'scale(1.05)';
                                            e.currentTarget.style.boxShadow = `0 6px 20px ${colors.shadow}`;
                                          }}
                                          onMouseOut={(e) => {
                                            e.currentTarget.style.transform = 'scale(1)';
                                            e.currentTarget.style.boxShadow = `0 4px 15px ${colors.shadow}`;
                                          }}
                                        >
                                          <div style={{ fontSize: '1.1rem', marginBottom: '0.3rem' }}>{columnName}</div>
                                          <div style={{ fontSize: '0.8rem', opacity: 0.9 }}>
                                            {valueCount} valores
                                          </div>
                                          <div style={{ fontSize: '0.75rem', opacity: 0.8, marginTop: '0.2rem' }}>
                                            Ej: {String(sampleValue || '-').substring(0, 15)}
                                          </div>
                                        </button>
                                      );
                                    })}
                                </div>

                                {/* Vista previa de esta tabla */}
                                <div>
                                  <div style={{ 
                                    overflowX: 'auto',
                                    border: '2px solid #e0e0e0',
                                    borderRadius: '10px',
                                    maxHeight: '250px',
                                    overflow: 'auto'
                                  }}>
                                    <table style={{
                                      width: '100%',
                                      borderCollapse: 'collapse',
                                      fontSize: '0.9rem'
                                    }}>
                                      <thead>
                                        <tr style={{ background: '#f3f4f6', position: 'sticky', top: 0 }}>
                                          <th style={{ padding: '0.75rem', borderBottom: '2px solid #e0e0e0', textAlign: 'left' }}>#</th>
                                          {Object.keys(sourceData[0] || {})
                                            .filter(key => key !== 'id' && key !== 'ID')
                                            .map(key => (
                                              <th key={key} style={{ 
                                                padding: '0.75rem', 
                                                borderBottom: '2px solid #e0e0e0',
                                                textAlign: 'left',
                                                fontWeight: 'bold',
                                                background: '#f3f4f6'
                                              }}>
                                                {key}
                                              </th>
                                            ))}
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {sourceData.slice(0, 8).map((row, rowIndex) => (
                                          <tr key={rowIndex} style={{ background: rowIndex % 2 === 0 ? 'white' : '#f9fafb' }}>
                                            <td style={{ padding: '0.6rem', borderBottom: '1px solid #e0e0e0', fontWeight: 'bold', color: '#4b5563' }}>
                                              {rowIndex + 1}
                                            </td>
                                            {Object.entries(row)
                                              .filter(([key]) => key !== 'id' && key !== 'ID')
                                              .map(([key, value]) => (
                                                <td key={key} style={{ padding: '0.6rem', borderBottom: '1px solid #e0e0e0' }}>
                                                  {value || '-'}
                                                </td>
                                              ))}
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                  {sourceData.length > 8 && (
                                    <p style={{ color: '#6b7280', fontSize: '0.85rem', marginTop: '0.5rem', textAlign: 'center' }}>
                                      ... y {sourceData.length - 8} filas más
                                    </p>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      );
                    })()}
                    </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 📦 SECCIÓN RÁPIDA DE LOTE TRAZABILIDAD — solo cuando está habilitada */}
        {selectedTemplate && isTrazaEnabled(selectedTemplate.templateID) && (
          <AccordionSection
            title="Lote de Trazabilidad"
            icon="🔗"
            badge={loteTraza.loteOrigen ? `Lote: ${loteTraza.loteOrigen}` : 'Sin lote'}
            isExpanded={expandedSections.loteTraza !== false}
            onToggle={() => toggleSection('loteTraza')}
          >
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', padding: '4px 0' }}>
              <div className="form-field">
                <label>📥 Lote de Entrada</label>
                {formLotesDisp.length > 0 ? (
                  <select
                    value={loteTraza.loteOrigen || ''}
                    onChange={e => handleQuickLoteChange('loteOrigen', e.target.value)}
                    style={{ width: '100%' }}
                  >
                    <option value="">— Seleccionar del inventario —</option>
                    {formLotesDisp.map(l => (
                      <option key={l.id} value={l.lote || l.numeroLote}>
                        {l.lote || l.numeroLote} — {l.producto} ({Number(l.pesoNeto).toFixed(1)} lbs disp.)
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={loteTraza.loteOrigen || ''}
                    onChange={e => handleQuickLoteChange('loteOrigen', e.target.value)}
                    placeholder="Ej: 260511"
                    style={{ width: '100%' }}
                  />
                )}
              </div>
              <div className="form-field">
                <label>⚙️ Proceso</label>
                <input
                  value={loteTraza.procesoOrigen || ''}
                  onChange={e => handleQuickLoteChange('procesoOrigen', e.target.value)}
                  placeholder="Ej: Fileteo, Corte…"
                  style={{ width: '100%' }}
                />
              </div>
              <div className="form-field">
                <label>🐟 Producto</label>
                <input
                  value={loteTraza.productoOrigen || ''}
                  onChange={e => handleQuickLoteChange('productoOrigen', e.target.value)}
                  placeholder="Ej: Mahi Mahi"
                  style={{ width: '100%' }}
                />
              </div>
              {loteTraza.pesoEntrada > 0 && (
                <div className="form-field">
                  <label>⚖️ Peso entrada (lbs)</label>
                  <input
                    type="number"
                    value={loteTraza.pesoEntrada || ''}
                    onChange={e => handleQuickLoteChange('pesoEntrada', Number(e.target.value))}
                    style={{ width: '100%' }}
                  />
                </div>
              )}
            </div>
            {loteTraza.loteOrigen && (
              <div style={{ marginTop: '8px', padding: '6px 10px', background: '#f0fdf4', border: '1px solid #86efac', borderRadius: '6px', fontSize: '0.82rem', color: '#166534' }}>
                ✅ Lote <strong>{loteTraza.loteOrigen}</strong> seleccionado → completa el balance en la sección de Trazabilidad al final del formulario
              </div>
            )}
          </AccordionSection>
        )}

        {/* 📎 Documento de ayuda de la plantilla.
            Va arriba de todo y siempre visible, no dentro de un acordeón: si
            hay que abrirlo para encontrarlo, nadie lo mira. Se abre en otra
            pestaña para no perder lo que ya se llenó. */}
        {String(selectedTemplate?.ayudaUrl || '').trim() && (
          <a
            href={String(selectedTemplate.ayudaUrl).trim()}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: 'flex', alignItems: 'center', gap: '10px',
              background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px',
              padding: '12px 16px', marginBottom: '14px', textDecoration: 'none',
            }}
          >
            <span style={{ fontSize: '22px' }}>📎</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontWeight: 700, fontSize: '14px', color: '#1e40af' }}>
                Ver el instructivo de este formulario
              </span>
              {selectedTemplate.ayudaNota && (
                <span style={{ display: 'block', fontSize: '12.5px', color: '#475569', marginTop: '2px' }}>
                  {selectedTemplate.ayudaNota}
                </span>
              )}
            </span>
            <span style={{ fontSize: '13px', color: '#2563eb', fontWeight: 600, whiteSpace: 'nowrap' }}>
              Abrir ↗
            </span>
          </a>
        )}

        {/* HEADER FIELDS CON ACORDEÓN */}
        {selectedTemplate.headerFields?.length > 0 && (
            <AccordionSection
              title="Información General"
              icon="📋"
              badge={`${selectedTemplate.headerFields.length} campos`}
              isExpanded={expandedSections.header}
              onToggle={() => toggleSection('header')}
            >
              <div className="header-grid">
                {selectedTemplate.headerFields.map((field, index) => {
                  // 📦 LOTE ENTRANTE EN ENCABEZADO
                  if (field.type === 'lote_entrante') {
                    const rawVal = headerData[field.label];
                    // Soporta formato antiguo (objeto) y nuevo (array)
                    const entries = Array.isArray(rawVal) ? rawVal : (typeof rawVal === 'object' && rawVal !== null ? [rawVal] : [{}]);
                    const camposActivos = (field.campos || [
                      { key: 'lote', label: 'Lote', activo: true },
                      { key: 'proceso', label: 'Proceso Entrante', activo: true },
                      { key: 'clasificacion', label: 'Clasificación', activo: true },
                      { key: 'tipoProducto', label: 'Tipo de Producto', activo: true },
                      { key: 'producto', label: 'Producto', activo: true },
                    ]).filter(c => c.activo !== false);
                    const usaApiHdr = field.usaApi === true;
                    const updateHdrEntry = (entryIdx, key, value) => {
                      const newEntries = entries.map((e, i) => i === entryIdx ? { ...e, [key]: value } : e);
                      setHeaderData(prev => ({ ...prev, [field.label]: newEntries }));
                      setHasUnsavedChanges(true);
                    };
                    const addHdrEntry = () => {
                      const emptyEntry = {};
                      camposActivos.forEach(c => { emptyEntry[c.key] = ''; });
                      setHeaderData(prev => ({ ...prev, [field.label]: [...entries, emptyEntry] }));
                      setHasUnsavedChanges(true);
                    };
                    const removeHdrEntry = (entryIdx) => {
                      if (entries.length <= 1) return;
                      setHeaderData(prev => ({ ...prev, [field.label]: entries.filter((_, i) => i !== entryIdx) }));
                      setHasUnsavedChanges(true);
                    };
                    return (
                      <div key={field.label || `le-header-${index}`} style={{ gridColumn: '1 / -1', background: '#f0fdf4', border: '2px solid #86efac', borderRadius: '10px', padding: '14px 16px', marginBottom: '4px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                          <span style={{ fontWeight: 700, color: '#15803d', fontSize: '14px' }}>
                            📦 {field.label || 'Lote Entrante'}
                            {usaApiHdr && <span style={{ marginLeft: '8px', fontSize: '11px', color: '#16a34a', fontWeight: 400 }}>📡 API activa — puede editar manualmente</span>}
                          </span>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <button
                              onClick={() => guardarLoteEnInventario(entries, camposActivos, field.label || 'Lote Entrante')}
                              style={{ background: 'linear-gradient(135deg, #0369a1, #0284c7)', color: 'white', border: 'none', borderRadius: '6px', padding: '5px 14px', fontSize: '12px', cursor: 'pointer', fontWeight: 600 }}
                              title="Enviar los datos de este lote al Inventario de Lotes"
                            >
                              💾 Guardar en Inventario
                            </button>
                            <button onClick={addHdrEntry} style={{ background: '#16a34a', color: 'white', border: 'none', borderRadius: '6px', padding: '5px 14px', fontSize: '12px', cursor: 'pointer', fontWeight: 600 }}>
                              ➕ Añadir Lote
                            </button>
                          </div>
                        </div>
                        {entries.map((entryVals, entryIdx) => (
                          <div key={entryIdx} style={{ marginBottom: '8px', padding: '10px 12px', background: 'white', borderRadius: '8px', border: '1px solid #bbf7d0', position: 'relative' }}>
                          {!usaApiHdr && entries.length > 1 && (
                              <button onClick={() => removeHdrEntry(entryIdx)} style={{ position: 'absolute', top: '6px', right: '8px', background: 'transparent', border: 'none', color: '#dc2626', fontSize: '15px', cursor: 'pointer', fontWeight: 700, lineHeight: 1 }} title="Eliminar esta entrada">✕</button>
                            )}
                            {entries.length > 1 && <div style={{ fontSize: '11px', fontWeight: 700, color: '#6b7280', marginBottom: '6px' }}>Lote #{entryIdx + 1}</div>}
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '10px' }}>
                              {camposActivos.map(campo => (
                                <div key={campo.key} className="form-field">
                                  <label style={{ fontSize: '12px', color: '#374151', fontWeight: 600 }}>{campo.label}</label>
                                  <input
                                    type="text"
                                    value={entryVals[campo.key] || ''}
                                    onChange={(e) => updateHdrEntry(entryIdx, campo.key, e.target.value)}
                                    placeholder={usaApiHdr ? `Desde lote (${campo.label.toLowerCase()})...` : `Ingrese ${campo.label.toLowerCase()}`}
                                    style={{
                                      padding: '7px 10px', border: `1px solid ${usaApiHdr ? '#86efac' : '#d1d5db'}`,
                                      borderRadius: '6px', fontSize: '13px', width: '100%', boxSizing: 'border-box',
                                      background: 'white',
                                      color: '#111827',
                                      cursor: 'text',
                                      fontWeight: entryVals[campo.key] ? 600 : 'normal',
                                    }}
                                  />
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  }
                  // Campo normal
                  return (
                  <div key={field.label || `header-field-${index}`} className="form-field">
                    <label>
                      {field.label}{field.required && <span className="required">*</span>}
                    </label>
                    <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                      {(() => {
                        const isAutoLote = field.type === 'text' && 
                                           field.label.toLowerCase().includes('lote') && 
                                           !field.label.toLowerCase().includes('entrante') &&
                                           selectedTemplate.headerFields.some(f => f.type === 'date' && f.autoGenerarLote);
                        return renderField(
                          { ...field, readonly: field.readonly || isAutoLote },
                          headerData[field.label], 
                          (value) => handleHeaderChangeWithAutoSave(field.label, value)
                        );
                      })()}
                      {/* 📋 Copiar un dato ya escrito en otro formulario.
                          Configurable desde Editar Plantilla: en formularios
                          donde cada registro es independiente, copiar del
                          anterior arrastra errores en vez de ahorrar tiempo.
                          El ajuste vive en la primera tabla porque es un
                          criterio de toda la plantilla, no de un campo. */}
                      {(selectedTemplate?.bodyElements || [])
                        .find(el => el?.type === 'table')?.barraCopiarDato !== false && (
                      <button
                        onClick={() => {
                          openDataPicker(
                            (selectedValue) => handleHeaderChangeWithAutoSave(field.label, selectedValue),
                            field.label
                          );
                        }}
                        title="Copiar dato de un formulario guardado"
                        style={{
                          background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                          color: 'white',
                          border: 'none',
                          borderRadius: '6px',
                          padding: '0.5rem 0.75rem',
                          fontSize: '1.1rem',
                          cursor: 'pointer',
                          minWidth: '40px',
                          height: '38px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
                          transition: 'all 0.2s'
                        }}
                        onMouseOver={(e) => {
                          e.currentTarget.style.transform = 'scale(1.05)';
                          e.currentTarget.style.boxShadow = '0 4px 8px rgba(102, 126, 234, 0.4)';
                        }}
                        onMouseOut={(e) => {
                          e.currentTarget.style.transform = 'scale(1)';
                          e.currentTarget.style.boxShadow = '0 2px 4px rgba(0,0,0,0.1)';
                        }}
                      >
                        📋
                      </button>
                      )}
                    </div>
                    {renderAvisosCampo(field, headerData[field.label], null)}
                  </div>
                  );
                })}
              </div>

              {/* 🔗 Varios lotes de proceso: se cargan acá y alimentan la columna
                  de código padre de las tablas que la tengan. */}
              {(() => {
                const tablaPadre = (selectedTemplate?.bodyElements || []).find(tablaTieneLotePadre);
                const campos = camposLoteDeTemplate(selectedTemplate);
                if (!tablaPadre && campos.length === 0) return null;
                // El campo marcado puede pedir que no se sugiera nada (origenLotes: 'libre')
                const campoCfg = (selectedTemplate?.headerFields || []).find(f => f?.esCampoLotes);
                const sinSugerencias = campoCfg?.origenLotes === 'libre';
                // Si la plantilla eligió a mano los lotes padre, el encabezado
                // sugiere esos y nada más (con su saldo si están en inventario).
                const sugerencias = () => {
                  const todas = opcionesLoteProceso(invLotes, prodCellOptions.lotes, {
                    soloConSaldo: !!tablaPadre?.lotePadreSoloDisponibles,
                  });
                  if (!usaListaLotePadre(tablaPadre)) return todas;
                  const conDatos = filtrarLotesElegidos(tablaPadre, todas);
                  const faltantes = listaLotePadreDe(tablaPadre)
                    .filter(v => !conDatos.some(o => o.value === v))
                    .map(v => ({ value: v, label: v, saldo: 0 }));
                  return [...conDatos, ...faltantes];
                };
                return (
                  <div style={{ marginTop: '12px' }}>
                    <LotesEncabezado
                      headerData={headerData}
                      onChange={handleHeaderChangeWithAutoSave}
                      campos={campos}
                      columnaLabel={(tablaPadre?.columns || []).find(esColumnaLotePadre)?.label}
                      unico={modoUnLote}
                      onUnicoChange={setModoUnLote}
                      columnaOculta={ocultarColumnaLotePadre(
                        tablaPadre, headerData, campos, { unLote: modoUnLote },
                      )}
                      lotesProceso={sinSugerencias ? [] : sugerencias()}
                    />
                  </div>
                );
              })()}
            </AccordionSection>
        )}

        {/* BODY SECTIONS & TABLES */}
        {selectedTemplate.bodyElements?.map((element, elementIndex) => {
          const currentElementData = bodyData[elementIndex];
          if (!currentElementData) return null;

          if (element.type === 'nota_estatica') {
            return (
              <div key={element.id || elementIndex} style={{
                margin: '12px 0',
                border: '1.5px solid #92400e',
                borderLeft: '5px solid #d97706',
                borderRadius: '4px',
                background: '#fffbeb',
                padding: '12px 16px',
                fontSize: '0.9rem',
                color: '#1c1917',
                lineHeight: '1.6'
              }}>
                <TituloNota title={element.title} />
                {element.imagen && (
                  <img
                    src={element.imagen}
                    alt="Imagen de la nota"
                    style={{ maxWidth: '100%', maxHeight: '300px', borderRadius: '4px', marginBottom: '10px', display: 'block' }}
                  />
                )}
                <TextoEnriquecido texto={element.contenido} />              </div>
            );
          }

          if (element.type === 'observaciones') {
            return (
              <AccordionSection
                key={element.id}
                title={element.title || 'Observaciones'}
                icon="📝"
                badge="texto libre"
                isExpanded={expandedSections[`body_${elementIndex}`] !== false}
                onToggle={() => toggleBodySection(elementIndex)}
              >
                <textarea
                  value={currentElementData?.data?.texto || ""}
                  onChange={(e) => {
                    const texto = e.target.value;
                    setBodyData(prev => {
                      const newBodyData = [...prev];
                      newBodyData[elementIndex] = {
                        ...newBodyData[elementIndex],
                        data: { texto }
                      };
                      return newBodyData;
                    });
                    setHasUnsavedChanges(true);
                  }}
                  placeholder={`Escriba las ${element.title || 'observaciones'} aquí...`}
                  rows={4}
                  style={{
                    width: '100%',
                    padding: '12px',
                    fontSize: '0.95rem',
                    border: '2px solid #c4b5fd',
                    borderRadius: '8px',
                    resize: 'vertical',
                    fontFamily: 'inherit',
                    boxSizing: 'border-box',
                    outline: 'none',
                    transition: 'border-color 0.2s'
                  }}
                  onFocus={(e) => { e.target.style.borderColor = '#7c3aed'; }}
                  onBlur={(e) => { e.target.style.borderColor = '#c4b5fd'; }}
                />
              </AccordionSection>
            );
          }

          if (element.type === 'section') {
            return (
              <AccordionSection
                key={element.id}
                title={element.title || 'Sección'}
                icon="📝"
                badge={`${(element.fields || []).length} campos`}
                isExpanded={expandedSections[`body_${elementIndex}`] !== false}
                onToggle={() => toggleBodySection(elementIndex)}
              >
                {/* 👁️ Ocultar toda la sección en Ver/PDF/Excel (por registro) */}
                <div style={{ padding: '6px 10px', background: currentElementData?._isHidden ? '#fee2e2' : '#f0fdf4', borderRadius: '6px', marginBottom: '8px', display: 'flex', justifyContent: 'flex-end' }}>
                  <label style={{ fontSize: '12px', fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', color: currentElementData?._isHidden ? '#dc2626' : '#16a34a' }}>
                    <input type="checkbox" checked={!currentElementData?._isHidden}
                      onChange={(e) => {
                        setBodyData(prev => { const nb = [...prev]; const el = { ...(nb[elementIndex] || {}) }; el._isHidden = !e.target.checked; nb[elementIndex] = el; return nb; });
                        setHasUnsavedChanges(true);
                      }} />
                    {currentElementData?._isHidden ? '🚫 Sección oculta (no sale en Ver/PDF/Excel)' : '👁️ Sección visible'}
                  </label>
                </div>
                <div className="section-fields-grid">
                {(element.fields || []).map((field, fieldIndex) => {
                  // ✅ NUEVO: Si el campo es una tabla, renderizarla completa
                  if (field.type === 'table') {
                    const groupedColumns = processColumnGroups(field.columns);
                    const tableData = currentElementData.data[field.label] || [];
                    const rowCount = Array.isArray(tableData) ? tableData.length : 0;
                    
                    return (
                      <div key={`section-table-${elementIndex}-${fieldIndex}`} style={{ marginTop: '1rem' }}>
                        <div className="table-header" style={{ marginBottom: '1rem' }}>
                          <h4 style={{ margin: '0 0 1rem 0', color: '#1e40af', fontSize: '1rem' }}>
                            {field.label}
                          </h4>
                          <div className="table-controls-left" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            <button 
                              onClick={() => addTableRow(elementIndex, field.label)} 
                              className="btn-add-row"
                              style={{ fontSize: '0.9rem', padding: '8px 12px' }}
                            >
                              + Agregar Fila
                            </button>
                            <button 
                              onClick={() => removeEmptyRows(elementIndex, field.label)} 
                              className="btn-add-row" 
                              style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706)', fontSize: '0.9rem', padding: '8px 12px' }}
                              title="Eliminar filas vacías"
                            >
                              🧹 Limpiar Vacías
                            </button>
                          </div>
                        </div>
                        
                        {/* 📋 TABLA PRINCIPAL - ESTILO EXCEL */}
                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '4px' }}>
                          <button type="button"
                            onClick={() => setExpandedTables(p => ({ ...p, [elementIndex]: !p[elementIndex] }))}
                            className="btn-add-row"
                            style={{ background: expandedTables[elementIndex] ? 'linear-gradient(135deg, #64748b, #475569)' : 'linear-gradient(135deg, #0ea5e9, #0284c7)', fontSize: '11px' }}
                            title="Mostrar la tabla completa o volver al tamaño normal">
                            {expandedTables[elementIndex] ? '🗕 Contraer tabla' : '⛶ Expandir tabla'}
                          </button>
                        </div>
                        <div className="table-wrapper excel-table-wrapper" style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: expandedTables[elementIndex] ? 'none' : '60vh', marginBottom: '1rem', position: 'relative', resize: 'vertical' }}>
                          <table className={`data-table excel-table${element.celdasAnchas ? ' big-cells' : ''}`} style={{
                            width: '100%',
                            borderCollapse: 'collapse',
                            backgroundColor: 'white',
                            border: '1px solid #8ea9c1'
                          }}>
                            <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
                              <tr style={{ background: 'linear-gradient(180deg, #e8eef4 0%, #dce4ec 100%)', borderBottom: '1px solid #8ea9c1' }}>
                                <th style={{ padding: '4px 6px', textAlign: 'center', width: '30px', fontWeight: 600, color: '#374151', fontSize: '0.75rem', borderRight: '1px solid #b0c4d8', background: 'linear-gradient(180deg, #e8eef4 0%, #dce4ec 100%)', position: 'sticky', top: 0 }}>
                                  #
                                </th>
                                {groupedColumns.map((group, groupIndex) => (
                                  group.columns.length === 1 ? (
                                    <th
                                      key={`col-${groupIndex}`}
                                      style={{
                                        padding: '4px 6px',
                                        textAlign: 'center',
                                        fontWeight: 600,
                                        color: '#374151',
                                        borderRight: '1px solid #b0c4d8',
                                        fontSize: '0.72rem',
                                        minWidth: '85px',
                                        whiteSpace: 'normal',
                                        wordBreak: 'break-word',
                                        background: 'linear-gradient(180deg, #e8eef4 0%, #dce4ec 100%)'
                                      }}
                                    >
                                      {group.columns[0].label || group.columns[0].name}
                                      {group.columns[0].unit && <span style={{ fontSize: '0.62rem', color: '#6b7280', display: 'block', fontWeight: 400, lineHeight: 1.2 }}>{group.columns[0].unit}</span>}
                                      {/* 🎯 Aplicar a todas - columna simple en sección */}
                                      {(() => {
                                        const sCol = group.columns[0];
                                        const sColType = (sCol.type || '').toLowerCase();
                                        const sIsFormula = sColType === 'formula' || sColType === 'calculated' || sColType === 'percentage';
                                        const sHasOpts = Array.isArray(sCol.options) && sCol.options.length > 0;
                                        const sIsSelect = sColType === 'select' || sCol.apiEndpoint || sHasOpts;
                                        const sCellKey = sCol.label || sCol.name;
                                        if (sIsFormula) return null;
                                        if (sIsSelect) return (
                                          <select
                                            onChange={(e) => { if (e.target.value) { applyValueToAllRows(elementIndex, sCellKey, e.target.value, field.label); e.target.value = ''; }}}
                                            style={{ background: '#eef2ff', border: '1px solid #818cf8', borderRadius: '3px', padding: '1px 2px', fontSize: '0.55rem', cursor: 'pointer', color: '#4338ca', maxWidth: '75px', width: '100%', display: 'block', margin: '2px auto 0' }}
                                            title={`Aplicar a todas las filas`}
                                          >
                                            <option value="">⬇ Todas</option>
                                            <option value="__VACIAR__">🚫 Vacío</option>
                                            {(sCol.options || []).map((o, oi) => <option key={oi} value={o}>{o}</option>)}
                                          </select>
                                        );
                                        return (
                                          <button
                                            onClick={() => { const v = prompt(`Valor para TODAS las filas de "${sCellKey}":`); if (v !== null) applyValueToAllRows(elementIndex, sCellKey, v, field.label); }}
                                            style={{ background: 'linear-gradient(135deg, #6366f1, #818cf8)', color: 'white', border: 'none', borderRadius: '3px', padding: '1px 4px', fontSize: '0.55rem', cursor: 'pointer', opacity: 0.85, display: 'block', margin: '2px auto 0' }}
                                            title={`Aplicar a todas las filas`}
                                          >⬇ Todas</button>
                                        );
                                      })()}
                                    </th>
                                  ) : (
                                    <th key={`group-${groupIndex}`} colSpan={group.columns.length} style={{
                                      padding: '4px 6px',
                                      textAlign: 'center',
                                      fontWeight: 600,
                                      color: '#374151',
                                      borderRight: '1px solid #b0c4d8',
                                      fontSize: '0.75rem',
                                      background: 'linear-gradient(180deg, #e8eef4 0%, #dce4ec 100%)',
                                      whiteSpace: 'normal',
                                      wordBreak: 'break-word',
                                      overflowWrap: 'break-word'
                                    }}>
                                      {group.name}
                                      <tr>
                                        {group.columns.map((col, colIndex) => (
                                          <th
                                            key={`subcol-${groupIndex}-${colIndex}`}
                                            style={{
                                              padding: '3px 5px',
                                              textAlign: 'center',
                                              fontWeight: 500,
                                              fontSize: '0.7rem',
                                              color: '#6b7280',
                                              borderRight: colIndex < group.columns.length - 1 ? '1px solid #b0c4d8' : 'none',
                                              minWidth: '80px',
                                              whiteSpace: 'normal',
                                              wordBreak: 'break-word',
                                              overflowWrap: 'break-word',
                                              verticalAlign: 'middle',
                                              lineHeight: '1.3'
                                            }}
                                          >
                                            {col.label || col.name}
                                            {col.unit && <span style={{ fontSize: '0.62rem', color: '#6b7280', display: 'block', fontWeight: 400, lineHeight: 1.2 }}>{col.unit}</span>}
                                            {/* 🎯 Aplicar a todas - sub-columna en sección */}
                                            {(() => {
                                              const sColType = (col.type || '').toLowerCase();
                                              const sIsFormula = sColType === 'formula' || sColType === 'calculated' || sColType === 'percentage';
                                              const sHasOpts = Array.isArray(col.options) && col.options.length > 0;
                                              const sIsSelect = sColType === 'select' || col.apiEndpoint || sHasOpts;
                                              const sCellKey = col.label || col.name;
                                              if (sIsFormula) return null;
                                              if (sIsSelect) return (
                                                <select
                                                  onChange={(e) => { if (e.target.value) { applyValueToAllRows(elementIndex, sCellKey, e.target.value, field.label); e.target.value = ''; }}}
                                                  style={{ background: '#eef2ff', border: '1px solid #818cf8', borderRadius: '3px', padding: '1px 2px', fontSize: '0.55rem', cursor: 'pointer', color: '#4338ca', maxWidth: '70px', width: '100%', display: 'block', margin: '2px auto 0' }}
                                                >
                                                  <option value="">⬇ Todas</option>
                                                  <option value="__VACIAR__">🚫 Vacío</option>
                                                  {(col.options || []).map((o, oi) => <option key={oi} value={o}>{o}</option>)}
                                                </select>
                                              );
                                              return (
                                                <button
                                                  onClick={() => { const v = prompt(`Valor para TODAS las filas de "${sCellKey}":`); if (v !== null) applyValueToAllRows(elementIndex, sCellKey, v, field.label); }}
                                                  style={{ background: 'linear-gradient(135deg, #6366f1, #818cf8)', color: 'white', border: 'none', borderRadius: '3px', padding: '1px 3px', fontSize: '0.55rem', cursor: 'pointer', opacity: 0.85, display: 'block', margin: '2px auto 0' }}
                                                >⬇ Todas</button>
                                              );
                                            })()}
                                          </th>
                                        ))}
                                      </tr>
                                    </th>
                                  )
                                ))}
                                {field.allowDeleteRows && <th style={{ padding: '4px 6px', textAlign: 'center', width: '36px', fontWeight: 600, color: '#374151', fontSize: '0.75rem', borderLeft: '1px solid #b0c4d8', background: 'linear-gradient(180deg, #e8eef4 0%, #dce4ec 100%)' }}>Acción</th>}
                              </tr>
                            </thead>
                            <tbody>
                              {Array.isArray(tableData) && tableData.length > 0 ? (
                                tableData.map((row, rowIndex) => {
                                  // 🔗 Pre-calcular fórmulas encadenadas para tablas en secciones
                                  const allTableRows = tableData || [];
                                  const crossTableRow = mergeCrossTableRow(row, rowIndex, bodyData);
                                  const computedRow = buildComputedRow(crossTableRow, field.columns || [], allTableRows, rowIndex);
                                  return (
                                  <tr 
                                    key={`row-${elementIndex}-${fieldIndex}-${rowIndex}`}
                                    style={{ borderBottom: '1px solid #c5d3e0', background: rowIndex % 2 === 0 ? '#ffffff' : '#f5f8fb' }}
                                  >
                                    <td style={{ padding: '2px 4px', textAlign: 'center', fontSize: '0.75rem', color: '#6b7280', fontWeight: 500, borderRight: '1px solid #c5d3e0', background: '#f0f4f8' }}>
                                      {rowIndex + 1}
                                    </td>
                                    {groupedColumns.map((group, groupIndex) =>
                                      group.columns.map((col, colIndex) => {
                                        const globalColIndex = (field.columns || []).indexOf(col);
                                        const cellKey = col.label || col.name;
                                        const cellValue = row?.[cellKey] || '';
                                        const isFormulaCol = col.type === 'formula' || col.type === 'calculated';
                                        const isPercentageCol = col.type === 'percentage';
                                        const isNotaCol = col.type === 'nota';
                                        const isEditable = col.editable !== false && !isFormulaCol && !isPercentageCol;

                                        // Calcular valor de fórmula/porcentaje en tiempo real
                                        let displayValue = cellValue;
                                        if (isFormulaCol && col.formula) {
                                          const rowAlias = buildGroupedRowAlias(computedRow, field.columns || [], globalColIndex >= 0 ? globalColIndex : 0);
                                          displayValue = evaluarFormula(col.formula, rowAlias, allTableRows, rowIndex) || '0.00';
                                        } else if (isPercentageCol && col.formula) {
                                          const rowAlias = buildGroupedRowAlias(computedRow, field.columns || [], globalColIndex >= 0 ? globalColIndex : 0);
                                          const rawResult = evaluarFormula(col.formula, rowAlias, allTableRows, rowIndex);
                                          if (rawResult && rawResult !== 'ERR' && rawResult !== '⚠️') {
                                            const numVal = Number.parseFloat(rawResult);
                                            displayValue = Number.isNaN(numVal) ? '0.00' : (numVal * 100).toFixed(2);
                                          } else {
                                            displayValue = '0.00';
                                          }
                                        }
                                        
                                        return (
                                          <td
                                            key={`cell-${rowIndex}-${groupIndex}-${colIndex}`}
                                            style={{
                                              padding: '1px 2px',
                                              borderRight: '1px solid #c5d3e0',
                                              ...(isFormulaCol ? { backgroundColor: '#f0fdf4', textAlign: 'right', fontWeight: 'bold', color: '#166534' } : {}),
                                              ...(isPercentageCol ? { backgroundColor: '#fef3c7', textAlign: 'right', fontWeight: 'bold', color: '#92400e' } : {})
                                            }}
                                          >
                                            {isFormulaCol || isPercentageCol ? (
                                              <span style={{ fontSize: '0.78rem', padding: '3px 4px', display: 'block' }}>
                                                {displayValue}{isPercentageCol ? '%' : ''}
                                              </span>
                                            ) : isEditable ? (
                                              isNotaCol ? (
                                                <textarea
                                                  value={cellValue}
                                                  rows={2}
                                                  onChange={(e) => {
                                                    const capturedValue = e.target.value;
                                                    const capturedCellKey = cellKey;
                                                    const capturedFieldLabel = field.label;
                                                    const capturedRowIndex = rowIndex;
                                                    const capturedElementIndex = elementIndex;
                                                    setBodyData(prev => {
                                                      const newBodyData = [...prev];
                                                      const elData = { ...newBodyData[capturedElementIndex] };
                                                      const dataObj = { ...elData.data };
                                                      if (!Array.isArray(dataObj[capturedFieldLabel])) {
                                                        dataObj[capturedFieldLabel] = [];
                                                      }
                                                      const rows = [...dataObj[capturedFieldLabel]];
                                                      rows[capturedRowIndex] = { ...rows[capturedRowIndex], [capturedCellKey]: capturedValue };
                                                      dataObj[capturedFieldLabel] = rows;
                                                      elData.data = dataObj;
                                                      newBodyData[capturedElementIndex] = elData;
                                                      return newBodyData;
                                                    });
                                                    setHasUnsavedChanges(true);
                                                  }}
                                                  placeholder={col.label || col.name}
                                                  style={{
                                                    width: '100%',
                                                    minWidth: '140px',
                                                    padding: '4px 6px',
                                                    border: '1px solid #c5d3e0',
                                                    borderRadius: '3px',
                                                    fontSize: '0.78rem',
                                                    fontFamily: 'inherit',
                                                    boxSizing: 'border-box',
                                                    background: '#fffbeb',
                                                    lineHeight: '1.4',
                                                    resize: 'vertical'
                                                  }}
                                                />
                                              ) : (
                                              <input
                                                type={col.type === 'date' ? 'date' : col.type === 'number' ? 'number' : 'text'}
                                                value={cellValue}
                                                onChange={(e) => {
                                                  const capturedValue = e.target.value;
                                                  const capturedCellKey = cellKey;
                                                  const capturedFieldLabel = field.label;
                                                  const capturedRowIndex = rowIndex;
                                                  const capturedElementIndex = elementIndex;
                                                  const capturedAllCols = field.columns || [];
                                                  setBodyData(prev => {
                                                    const newBodyData = [...prev];
                                                    const elData = { ...newBodyData[capturedElementIndex] };
                                                    const dataObj = { ...elData.data };
                                                    if (!Array.isArray(dataObj[capturedFieldLabel])) {
                                                      dataObj[capturedFieldLabel] = [];
                                                    }
                                                    const allRows = [...dataObj[capturedFieldLabel]];
                                                    const updatedRow = { ...allRows[capturedRowIndex], [capturedCellKey]: capturedValue };
                                                    allRows[capturedRowIndex] = updatedRow;
                                                    // Recalcular fórmulas en esta fila con alias para grupos
                                                    for (let pass = 0; pass < 3; pass++) {
                                                      capturedAllCols.forEach((c, ci) => {
                                                        const ck = c.label || c.name;
                                                        if ((c.type === 'formula' || c.type === 'calculated') && c.formula) {
                                                          const rowAlias = buildGroupedRowAlias(updatedRow, capturedAllCols, ci);
                                                          const res = evaluarFormula(c.formula, rowAlias, allRows, capturedRowIndex);
                                                          if (res !== '') updatedRow[ck] = res;
                                                        } else if (c.type === 'percentage' && c.formula) {
                                                          const rowAlias = buildGroupedRowAlias(updatedRow, capturedAllCols, ci);
                                                          const raw = evaluarFormula(c.formula, rowAlias, allRows, capturedRowIndex);
                                                          if (raw && raw !== 'ERR' && raw !== '⚠️') {
                                                            const n = Number.parseFloat(raw);
                                                            updatedRow[ck] = Number.isNaN(n) ? '0.00' : (n * 100).toFixed(2);
                                                          }
                                                        }
                                                      });
                                                    }
                                                    allRows[capturedRowIndex] = updatedRow;
                                                    dataObj[capturedFieldLabel] = allRows;
                                                    elData.data = dataObj;
                                                    newBodyData[capturedElementIndex] = elData;
                                                    return newBodyData;
                                                  });
                                                  setHasUnsavedChanges(true);
                                                }}
                                                placeholder={col.label || col.name}
                                                style={{
                                                  width: '100%',
                                                  padding: '3px 4px',
                                                  border: '1px solid #c5d3e0',
                                                  borderRadius: '0',
                                                  fontSize: '0.78rem',
                                                  fontFamily: 'inherit',
                                                  boxSizing: 'border-box',
                                                  background: 'transparent',
                                                  lineHeight: '1.3'
                                                }}
                                              />
                                              )
                                            ) : (
                                              <span style={{ color: '#374151' }}>{cellValue}</span>
                                            )}
                                          </td>
                                        );
                                      })
                                    )}
                                    {field.allowDeleteRows && (
                                      <td style={{ padding: '2px 4px', textAlign: 'center', borderLeft: '1px solid #c5d3e0' }}>
                                        <button
                                          onClick={() => {
                                            const capturedFieldLabel = field.label;
                                            const capturedRowIndex = rowIndex;
                                            const capturedElementIndex = elementIndex;
                                            setBodyData(prev => {
                                              const newBodyData = [...prev];
                                              const elData = { ...newBodyData[capturedElementIndex] };
                                              const dataObj = { ...elData.data };
                                              dataObj[capturedFieldLabel] = (dataObj[capturedFieldLabel] || []).filter((_, idx) => idx !== capturedRowIndex);
                                              elData.data = dataObj;
                                              newBodyData[capturedElementIndex] = elData;
                                              return newBodyData;
                                            });
                                            setHasUnsavedChanges(true);
                                          }}
                                          className="btn-delete-row"
                                          style={{
                                            background: '#ef4444',
                                            color: 'white',
                                            border: 'none',
                                            borderRadius: '2px',
                                            padding: '3px 6px',
                                            cursor: 'pointer',
                                            fontSize: '0.7rem'
                                          }}
                                        >
                                          🗑️
                                        </button>
                                      </td>
                                    )}
                                  </tr>
                                );})
                              ) : (
                                <tr>
                                  <td colSpan={groupedColumns.reduce((sum, g) => sum + g.columns.length, 0) + (field.allowDeleteRows ? 2 : 1)} style={{
                                    padding: '1rem',
                                    textAlign: 'center',
                                    color: '#6b7280',
                                    fontSize: '0.8rem'
                                  }}>
                                    Sin registros. Haz click en "Agregar Fila" para empezar.
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  }

                  // ✅ Para campos NO-tabla, renderizar normalmente
                  let displayValue = currentElementData.data[field.label];
                  if ((field.type === 'calculated' || field.type === 'formula' || field.type === 'percentage') && field.formula) {
                    const crossData = mergeCrossTableRow({}, 0, bodyData);
                    const rawResult = evaluarFormula(field.formula, crossData, [], 0);
                    if (rawResult && rawResult !== 'ERR' && rawResult !== '⚠️') {
                      if (field.type === 'percentage') {
                        const numVal = Number.parseFloat(rawResult);
                        displayValue = Number.isNaN(numVal) ? '0.00' : (numVal * 100).toFixed(2);
                      } else {
                        displayValue = rawResult;
                      }
                    } else {
                      displayValue = '0.00';
                    }
                  }

                  return (
                    <div key={field.label || `section-field-${elementIndex}-${fieldIndex}`} className="form-field">
                      <label>{field.label}{field.required && <span className="required">*</span>}</label>
                      {renderField(field, displayValue, value => handleSectionFieldChangeWithAutoSave(elementIndex, field.label, value))}
                      {renderAvisosCampo(field, displayValue, null)}
                    </div>
                  );
                })}
              </div>
              </AccordionSection>
            );
          }

          if (element.type === 'table') {
            const groupedColumns = processColumnGroups(element.columns);
            const rowCount = (currentElementData.data || []).filter(r => !r?._deleted).length;

            // 🔗 Con un solo lote, la columna de código padre no se dibuja: sería
            // el mismo lote del encabezado repetido en cada fila. Se llena sola.
            const ocultaLotePadre = ocultarColumnaLotePadre(
              element, headerData, camposLoteDeTemplate(selectedTemplate), { unLote: modoUnLote },
            );
            const columnaOculta = (col) => ocultaLotePadre && esColumnaLotePadre(col);

            // 📦 Paneles de Lotes Entrantes vinculados a esta tabla
            const loteRef = element.loteEntranteRef;
            // Soporta loteEntranteRefs (array) y loteEntranteRef (string legacy)
            const loteRefs = Array.isArray(element.loteEntranteRefs) && element.loteEntranteRefs.length > 0
              ? element.loteEntranteRefs
              : (loteRef ? [String(loteRef)] : []);

            const loteBannerList = loteRefs.map(ref => {
              if (typeof ref === 'string' && ref.startsWith('header:')) {
                const refKey = ref.slice(7);
                const hField = selectedTemplate.headerFields?.find(f => f.type === 'lote_entrante' && (f.id === refKey || f.label === refKey));
                if (hField) {
                  const rawVals = headerData[hField.label];
                  const entries = Array.isArray(rawVals) ? rawVals : (typeof rawVals === 'object' && rawVals !== null ? [rawVals] : [{}]);
                  return { title: hField.label, campos: hField.campos || [], entries };
                }
              } else {
                const leIdx = selectedTemplate.bodyElements?.findIndex(el => String(el.id) === String(ref));
                if (leIdx !== undefined && leIdx >= 0) {
                  const leEl = selectedTemplate.bodyElements[leIdx];
                  const rawData = bodyData[leIdx]?.data;
                  const entries = Array.isArray(rawData) ? rawData : (typeof rawData === 'object' && rawData !== null ? [rawData] : [{}]);
                  return { title: leEl.title || 'Lote Entrante', campos: leEl.campos || [], entries };
                }
              }
              return null;
            }).filter(Boolean);
            
            return (
              <AccordionSection
                key={element.id}
                title={element.title || 'Tabla'}
                icon="📊"
                badge={`${rowCount} filas`}
                isExpanded={expandedSections[`body_${elementIndex}`] !== false}
                onToggle={() => toggleBodySection(elementIndex)}
              >
                {/* 👁️ TOGGLE VISIBILIDAD */}
                <div style={{ padding: '8px 12px', background: currentElementData._isHidden ? '#fee2e2' : '#f0fdf4', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', borderTopLeftRadius: '6px', borderTopRightRadius: '6px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', color: currentElementData._isHidden ? '#dc2626' : '#16a34a' }}>
                    <input 
                      type="checkbox" 
                      checked={!currentElementData._isHidden} 
                      onChange={(e) => {
                        setBodyData(prev => {
                          const newBodyData = [...prev];
                          const elData = { ...newBodyData[elementIndex] };
                          elData._isHidden = !e.target.checked;
                          newBodyData[elementIndex] = elData;
                          return newBodyData;
                        });
                        setHasUnsavedChanges(true);
                      }} 
                    />
                    {currentElementData._isHidden ? '🚫 Tabla Oculta (No se mostrará en PDF/Excel/Ver)' : '👁️ Tabla Visible (Incluida en Reportes)'}
                  </label>
                </div>
                {/* 📦 Banners de lotes vinculados a esta tabla */}
                {loteBannerList.length > 0 && (
                  <div style={{ margin: '0 0 12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {loteBannerList.map((loteBannerData, bannerIdx) => (
                      <div key={bannerIdx} style={{ padding: '10px 14px', background: '#f0fdf4', border: '2px solid #86efac', borderRadius: '8px' }}>
                        <span style={{ fontWeight: 700, color: '#15803d', fontSize: '13px', display: 'block', marginBottom: '8px' }}>📦 {loteBannerData.title}</span>
                        {(loteBannerData.entries || []).map((vals, entryIdx) => (
                          <div key={entryIdx} style={{ marginBottom: entryIdx < (loteBannerData.entries.length - 1) ? '8px' : 0 }}>
                            {loteBannerData.entries.length > 1 && <span style={{ fontSize: '10px', fontWeight: 700, color: '#6b7280', display: 'block', marginBottom: '4px' }}>Lote #{entryIdx + 1}</span>}
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 20px', alignItems: 'flex-start' }}>
                              {(loteBannerData.campos || []).filter(c => c.activo !== false).map(campo => (
                                <div key={campo.key} style={{ display: 'flex', flexDirection: 'column', minWidth: '110px' }}>
                                  <span style={{ fontSize: '10px', color: '#6b7280', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{campo.label}</span>
                                  <span style={{ fontSize: '13px', color: vals[campo.key] ? '#111827' : '#9ca3af', fontWeight: vals[campo.key] ? 600 : 400 }}>
                                    {vals[campo.key] || '—'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
                <div className="table-header">
                  <div className="table-controls-left">
                    {/* 🎛️ Botones de la barra, configurables desde Editar
                        Plantilla. Van visibles salvo que la plantilla los
                        apague, así que lo ya guardado no cambia.
                        "Agregar Fila" no se puede apagar: sin él no hay forma
                        de cargar datos en una tabla vacía. */}
                    <button onClick={() => addTableRow(elementIndex)} className="btn-add-row">
                      + Agregar Fila
                    </button>
                    {element?.barraAgregarVarias !== false && (
                    <button onClick={() => addMultipleRows(elementIndex)} className="btn-add-row" style={{ background: 'linear-gradient(135deg, #667eea, #764ba2)' }} title="Agregar varias filas a la vez">
                      ++ Agregar Varias
                    </button>
                    )}
                    {element?.barraLimpiarVacias !== false && (
                    <button onClick={() => removeEmptyRows(elementIndex)} className="btn-add-row" style={{ background: 'linear-gradient(135deg, #f59e0b, #d97706)' }} title="Eliminar filas que están completamente vacías">
                      🧹 Limpiar Vacías
                    </button>
                    )}
                    {element?.barraRestaurarFilas !== false && (
                    <button onClick={() => restoreTableRows(elementIndex)} className="btn-add-row" style={{ background: 'linear-gradient(135deg, #ef4444, #dc2626)' }} title="Restaurar las filas predefinidas de la plantilla">
                      🔄 Restaurar Filas
                    </button>
                    )}
                    {/* 📦 Carga multi-recepción por IDs + toggle auto-lookup */}
                    {(() => {
                      const tableTempl = selectedTemplate?.bodyElements?.[elementIndex];
                      if (!tableTempl?.apiPorIdEndpoint && !tableTempl?.usaApiPorCodigo) return null;
                      const cabId = apiCabIdByTable[elementIndex];
                      const isLoading = !!apiPorIdLoadingTable[elementIndex];
                      const autoDisabled = !!disableAutoLookupByTable[elementIndex];
                      const manualInput = manualCabIdInputByTable[elementIndex] || '';
                      const loadedIds = multiCabIdsListByTable[elementIndex] || [];
                      const poolCodes = allCodesPoolByTable[elementIndex] || [];

                      return (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>

                          {/* Toggle auto-lookup */}
                          {tableTempl?.usaApiPorCodigo && (
                            <button
                              onClick={() => setDisableAutoLookupByTable(prev => ({ ...prev, [elementIndex]: !prev[elementIndex] }))}
                              className="btn-add-row"
                              style={{
                                background: autoDisabled
                                  ? 'linear-gradient(135deg, #ef4444, #dc2626)'
                                  : 'linear-gradient(135deg, #10b981, #059669)',
                                fontSize: '11px', padding: '3px 8px'
                              }}
                              title={autoDisabled ? 'Auto-búsqueda DESHABILITADA — clic para habilitar' : 'Deshabilitar auto-búsqueda por código (modo velocidad)'}
                            >
                              {autoDisabled ? '🚫 Auto OFF' : '⚡ Auto ON'}
                            </button>
                          )}

                          {/* Chips de IDs ya cargados */}
                          {loadedIds.length > 0 && (
                            <span style={{ display: 'inline-flex', gap: '3px', flexWrap: 'wrap', alignItems: 'center' }}>
                              {loadedIds.map(lid => (
                                <span key={lid} style={{
                                  background: '#dbeafe', color: '#1d4ed8', borderRadius: '12px',
                                  padding: '2px 6px', fontSize: '11px', fontWeight: 600,
                                  border: '1px solid #bfdbfe', display: 'inline-flex', alignItems: 'center', gap: '2px'
                                }}>
                                  <button
                                    title={`Cargar ID:${lid} con el rango/fila actuales`}
                                    onClick={() => handleApiPorIdLoad(elementIndex, tableTempl, lid, true, startRowByTable[elementIndex] || null)}
                                    disabled={isLoading}
                                    style={{
                                      background: isLoading ? '#9ca3af' : '#2563eb', color: '#fff',
                                      border: 'none', borderRadius: '8px', cursor: isLoading ? 'not-allowed' : 'pointer',
                                      fontSize: '10px', padding: '1px 5px', lineHeight: 1, fontWeight: 700
                                    }}
                                  >▶</button>
                                  ID:{lid}
                                  <button
                                    title="Quitar de la lista (no elimina filas cargadas)"
                                    onClick={() => setMultiCabIdsListByTable(prev => ({
                                      ...prev, [elementIndex]: loadedIds.filter(i => i !== lid)
                                    }))}
                                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', fontSize: '10px', padding: '0', lineHeight: 1 }}
                                  >✕</button>
                                </span>
                              ))}
                              <span style={{ fontSize: '10px', color: '#6b7280', whiteSpace: 'nowrap' }}>
                                {poolCodes.length} cód.
                              </span>
                            </span>
                          )}

                          {/* Input para agregar un nuevo ID de recepción */}
                          {tableTempl?.apiPorIdEndpoint && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                              <input
                                type="number"
                                min="1"
                                value={manualInput}
                                onChange={e => setManualCabIdInputByTable(prev => ({ ...prev, [elementIndex]: e.target.value }))}
                                placeholder="ID recepción…"
                                style={{
                                  width: '108px', fontSize: '12px', padding: '3px 6px',
                                  border: '1px solid #0ea5e9', borderRadius: '5px', outline: 'none'
                                }}
                                onKeyDown={e => {
                                  if (e.key === 'Enter' && manualInput.trim()) {
                                    const isAppend = loadedIds.length > 0;
                                    handleApiPorIdLoad(elementIndex, tableTempl, manualInput.trim(), isAppend, startRowByTable[elementIndex] || null);
                                    setManualCabIdInputByTable(prev => ({ ...prev, [elementIndex]: '' }));
                                  }
                                }}
                              />
                              <button
                                onClick={() => {
                                  if (!manualInput.trim()) return;
                                  const isAppend = loadedIds.length > 0;
                                  handleApiPorIdLoad(elementIndex, tableTempl, manualInput.trim(), isAppend, startRowByTable[elementIndex] || null);
                                  setManualCabIdInputByTable(prev => ({ ...prev, [elementIndex]: '' }));
                                }}
                                disabled={isLoading || !manualInput.trim()}
                                className="btn-add-row"
                                style={{
                                  background: (!isLoading && manualInput.trim())
                                    ? 'linear-gradient(135deg, #0ea5e9, #0284c7)'
                                    : '#e5e7eb',
                                  color: (!isLoading && manualInput.trim()) ? 'white' : '#9ca3af',
                                  fontSize: '11px'
                                }}
                                title={loadedIds.length > 0 ? 'Cargar este ID y añadir filas a las existentes' : 'Cargar filas de este ID'}
                              >
                                {isLoading ? '⏳' : loadedIds.length > 0 ? '➕ Añadir ID' : '📥 Cargar'}
                              </button>
                            </span>
                          )}

                          {/* Botón cargar ID detectado por escaneo (si no está ya en la lista) */}
                          {tableTempl?.apiPorIdEndpoint && cabId && !loadedIds.includes(String(cabId)) && (
                            <button
                              onClick={() => handleApiPorIdLoad(elementIndex, tableTempl, cabId, loadedIds.length > 0, startRowByTable[elementIndex] || null)}
                              disabled={isLoading}
                              className="btn-add-row"
                              style={{
                                background: isLoading ? '#e5e7eb' : 'linear-gradient(135deg, #0ea5e9, #0284c7)',
                                color: isLoading ? '#9ca3af' : 'white', fontSize: '11px'
                              }}
                              title={`Cargar todas las filas del movimiento ID ${cabId}`}
                            >
                              {isLoading ? '⏳ Cargando...' : `📥 Cargar ID: ${cabId}`}
                            </button>
                          )}

                          {/* 🔢 Filtro de rango Desde / Hasta */}
                          {tableTempl?.apiPorIdEndpoint && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                              <span style={{ fontSize: '10px', color: '#6b7280', whiteSpace: 'nowrap', fontWeight: 600 }}>↳ Fila</span>
                              <input
                                type="number" min="1"
                                value={startRowByTable[elementIndex] || ''}
                                onChange={e => setStartRowByTable(prev => ({ ...prev, [elementIndex]: e.target.value }))}
                                placeholder="1"
                                title="Fila de inicio donde se insertarán las filas cargadas (1 = primera fila)"
                                style={{ width: '46px', fontSize: '12px', padding: '3px 4px', border: '1px solid #86efac', borderRadius: '4px', outline: 'none', background: startRowByTable[elementIndex] ? '#f0fdf4' : 'white' }}
                              />
                              <span style={{ fontSize: '10px', color: '#6b7280', whiteSpace: 'nowrap' }}>Desde</span>
                              <input
                                type="number" min="1"
                                value={rangeFilterByTable[elementIndex]?.from || ''}
                                onChange={e => setRangeFilterByTable(prev => ({
                                  ...prev, [elementIndex]: { ...(prev[elementIndex] || {}), from: e.target.value }
                                }))}
                                placeholder="1"
                                style={{ width: '52px', fontSize: '12px', padding: '3px 4px', border: '1px solid #a5b4fc', borderRadius: '4px', outline: 'none' }}
                              />
                              <span style={{ fontSize: '10px', color: '#6b7280', whiteSpace: 'nowrap' }}>Hasta</span>
                              <input
                                type="number" min="1"
                                value={rangeFilterByTable[elementIndex]?.to || ''}
                                onChange={e => setRangeFilterByTable(prev => ({
                                  ...prev, [elementIndex]: { ...(prev[elementIndex] || {}), to: e.target.value }
                                }))}
                                placeholder="300"
                                style={{ width: '52px', fontSize: '12px', padding: '3px 4px', border: '1px solid #a5b4fc', borderRadius: '4px', outline: 'none' }}
                              />
                              {(rangeFilterByTable[elementIndex]?.from || rangeFilterByTable[elementIndex]?.to) && (
                                <button
                                  onClick={() => setRangeFilterByTable(prev => ({ ...prev, [elementIndex]: {} }))}
                                  title="Quitar filtro de rango"
                                  style={{ fontSize: '10px', background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '0 2px' }}
                                >✕</button>
                              )}
                            </span>
                          )}

                        </span>
                      );
                    })()}
                    {/* 📦 Botón de Agrupar / Crear Grupo */}
                    {element?.barraAgruparFilas === false ? null : !groupingMode[elementIndex] ? (
                      <button
                        onClick={() => toggleGroupingMode(elementIndex)}
                        className="btn-add-row"
                        style={{ background: 'linear-gradient(135deg, #8b5cf6, #6d28d9)' }}
                        title="Seleccionar filas para agrupar visualmente"
                      >
                        📦 Agrupar Filas
                      </button>
                    ) : (
                      <>
                        <button
                          onClick={() => createRowGroup(elementIndex)}
                          className="btn-add-row"
                          style={{ background: 'linear-gradient(135deg, #10b981, #059669)' }}
                          title="Crear grupo con las filas seleccionadas"
                          disabled={!(selectedRowsForGroup[elementIndex]?.size >= 2)}
                        >
                          ✅ Crear Grupo ({selectedRowsForGroup[elementIndex]?.size || 0})
                        </button>
                        <button
                          onClick={() => toggleGroupingMode(elementIndex)}
                          className="btn-add-row"
                          style={{ background: 'linear-gradient(135deg, #ef4444, #dc2626)' }}
                          title="Cancelar selección"
                        >
                          ✕ Cancelar
                        </button>
                      </>
                    )}
                    {/* 🎯 Mostrar botón "Recalcular Totales" SOLO si:
                        1. El formulario tiene auto-suma activado (15 TINAS o maestro)
                        2. La tabla tiene columnas PESO */}
                    {shouldEnableAutoSum() && element.columns?.some(col => {
                      const colId = (col.id || col.name || '').toUpperCase();
                      const colLabel = (col.label || col.header || '').toUpperCase();
                      return colId.includes('PESO') || colLabel.includes('PESO');
                    }) && (
                      <button onClick={recalcularTodosLosTotales} className="btn-recalcular" title="Recalcular todos los totales">
                        🔄 Recalcular Totales
                      </button>
                    )}
                  </div>
                  {/* SOLO aparece si hay ID (es edición) Y si el usuario es Admin o Supervisor */}
{/* Botones de estructura: Visibles para Admin/Supervisor siempre */}
{puede('plantillas.editar') && (
  <div className="table-controls-right" style={{ display: 'flex', gap: '10px', marginLeft: 'auto' }}>
    <button 
      type="button"
      onClick={() => addTableColumn(elementIndex)} 
      className="btn-add-column"
    >
      + Columna
    </button>
    <button 
      type="button"
      onClick={() => removeTableColumn(elementIndex)} 
      className="btn-remove-column"
    >
      − Columna
    </button>
    <button 
      type="button"
      onClick={async () => {
        const success = await saveTemplateToDatabase(selectedTemplate, true);
        if (success) alert("Estructura guardada");
      }} 
      className="btn-save-structure"
    >
      💾 Guardar Estructura
    </button>
    {/* Guardar Estructura cambia la PLANTILLA desde el llenado. Conviene
        poder apagarlo: un operario no debería modificar la estructura sin
        querer mientras carga datos. */}
  </div>
)}
                </div>

                {/* 📦 Panel de Grupos existentes */}
                {(rowGroups[elementIndex] || []).length > 0 && (
                  <div style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '8px',
                    padding: '8px 12px',
                    background: '#f5f3ff',
                    borderRadius: '8px',
                    marginBottom: '8px',
                    border: '1px solid #ddd6fe'
                  }}>
                    <span style={{ fontSize: '0.8rem', fontWeight: 600, color: '#6d28d9', alignSelf: 'center' }}>📦 Grupos:</span>
                    {(rowGroups[elementIndex] || []).map(group => (
                      <div key={group.id} style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        background: group.collapsed ? '#ede9fe' : 'white',
                        border: '1px solid #c4b5fd',
                        borderRadius: '6px',
                        padding: '4px 10px',
                        fontSize: '0.82rem'
                      }}>
                        <button
                          onClick={() => toggleGroupCollapse(elementIndex, group.id)}
                          style={{
                            background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontSize: '1rem'
                          }}
                          title={group.collapsed ? 'Expandir grupo' : 'Colapsar grupo'}
                        >
                          {group.collapsed ? '▶' : '▼'}
                        </button>
                        <span
                          onClick={() => renameRowGroup(elementIndex, group.id)}
                          style={{ fontWeight: 600, color: '#5b21b6', cursor: 'pointer' }}
                          title="Clic para renombrar"
                        >
                          {group.name}
                        </span>
                        <span style={{ color: '#7c3aed', fontSize: '0.75rem' }}>
                          ({group.rows.length} filas: {group.rows.map(r => r + 1).join(', ')})
                        </span>
                        <button
                          onClick={() => removeRowGroup(elementIndex, group.id)}
                          style={{
                            background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444',
                            fontSize: '0.85rem', padding: '0 2px', lineHeight: 1
                          }}
                          title="Desagrupar"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '4px' }}>
                  <button type="button"
                    onClick={() => setExpandedTables(p => ({ ...p, [elementIndex]: !p[elementIndex] }))}
                    className="btn-add-row"
                    style={{ background: expandedTables[elementIndex] ? 'linear-gradient(135deg, #64748b, #475569)' : 'linear-gradient(135deg, #0ea5e9, #0284c7)', fontSize: '11px' }}
                    title="Mostrar la tabla completa (sin scroll interno) o volver al tamaño normal">
                    {expandedTables[elementIndex] ? '🗕 Contraer tabla' : '⛶ Expandir tabla'}
                  </button>
                </div>
                <div className="table-wrapper excel-table-wrapper" style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: expandedTables[elementIndex] ? 'none' : '60vh', maxWidth: '100%', position: 'relative', resize: 'vertical' }}>
                  <table className={`data-table complex-header${element.celdasAnchas ? ' big-cells' : ''}`}>
                    <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
                      <tr>
                        {groupingMode[elementIndex] && <th rowSpan="2" style={{ width: '40px', background: '#ede9fe' }}>☑️</th>}
                        <th rowSpan="2" style={{ background: '#4b5563', color: 'white' }}>#</th>
                        {loteRefs.length > 0 && (
                          <th rowSpan="2" style={{ background: '#166534', color: 'white', minWidth: '120px', fontSize: '0.68rem', verticalAlign: 'middle', textAlign: 'center', whiteSpace: 'normal' }}>📦 Lote</th>
                        )}
                        {groupedColumns.map((group, index) => {
                          const visibles = group.columns.filter(c => !columnaOculta(c)).length;
                          if (visibles === 0) return null;
                          return <th key={index} colSpan={visibles}>{group.groupName}</th>;
                        })}
                        {selectedTemplate && isTrazaEnabled(selectedTemplate.templateID) && (
                          <>
                            <th rowSpan="2" style={{ background: '#064e3b', color: '#d1fae5', minWidth: '110px', whiteSpace: 'normal', fontSize: '0.68rem', verticalAlign: 'middle', textAlign: 'center' }}>Clasificación</th>
                            <th rowSpan="2" style={{ background: '#064e3b', color: '#d1fae5', minWidth: '110px', whiteSpace: 'normal', fontSize: '0.68rem', verticalAlign: 'middle', textAlign: 'center' }}>Producto</th>
                            <th rowSpan="2" style={{ background: '#064e3b', color: '#d1fae5', minWidth: '110px', whiteSpace: 'normal', fontSize: '0.68rem', verticalAlign: 'middle', textAlign: 'center' }}>Nuevo Lote</th>
                          </>
                        )}
                        {/* Un solo desplegable ⋮ en vez de tres botones apilados */}
                        <th rowSpan="2" style={{ background: '#4b5563', color: 'white', position: 'sticky', right: 0, zIndex: 12, minWidth: '56px', width: '56px', fontSize: '0.68rem' }}>Acciones</th>
                      </tr>
                      <tr>
                        {(element.columns || []).map((col, colIndex) => {
                          if (columnaOculta(col)) return null;   // 🔗 un solo lote
                          const headerText = col.label || col.header || `Col ${colIndex + 1}`;
                          const colType = (col.type || '').toLowerCase();
                          const isFormulaCol = colType === 'formula' || colType === 'calculated' || colType === 'percentage';
                          const isColEditable = col.editable !== false && !isFormulaCol;
                          const hasOptions = Array.isArray(col.options) && col.options.length > 0;
                          const isEspecieProductoCol =
                            col.apiEndpoint?.toUpperCase() === 'PRODUCTOS_POR_ESPECIE' ||
                            col.apiEndpoint?.toUpperCase() === 'PRODUCTOS';
                          // 📦🏷️ Una columna enlazada (inventario / producción /
                          // catálogo de clasificaciones) también se puede aplicar a
                          // todas las filas eligiendo de su propia lista, en vez de
                          // tener que escribir el valor a mano una y otra vez.
                          const opcionesEnlazadas = esColumnaInventario(col)
                            ? opcionesInventario(invDatos, element.columns || [], col, {})
                            : [];
                          const isSelectCol = colType === 'select'
                            || (col.apiEndpoint && !isEspecieProductoCol)
                            || hasOptions
                            || opcionesEnlazadas.length > 0;
                          const cellName = (element._columnNameMap instanceof Map ? element._columnNameMap.get(colIndex) : null) || col.label || col.header || col.id;
                          const rangePanelKey = `${elementIndex}-${colIndex}`;
                          const totalRowsCount = (element.data || []).filter(r => !r?._deleted).length;

                          // 🎛️ Ayudas del encabezado de columna, configurables por
                          // tabla desde Administrar Plantilla. Van visibles salvo
                          // que la plantilla las apague: así las tablas ya
                          // guardadas siguen igual que hasta ahora.
                          const verOcultar  = element?.ayudaOcultarCol   !== false;
                          const verTodas    = element?.ayudaAplicarTodas !== false;
                          const verImportar = element?.ayudaImportarCol  !== false;
                          // "Completar rango" se activa por apiEndpoint, y en el
                          // PD-04 la columna MATERIAL EMPAQUE / INSUMO usa el
                          // mismo endpoint que las de pescado, así que aparecía
                          // ahí aunque no tenga sentido para plásticos.
                          const verRango    = element?.ayudaCompletarRango !== false;
                          return (
                            <th
                              key={colIndex}
                              // Identifica la columna para que el CSS pueda darle
                              // el ancho que su contenido necesita: un código no
                              // se puede cortar, una clasificación sí.
                              data-col={String(headerText || '').toUpperCase()}
                              style={{
                                whiteSpace: 'normal', wordBreak: 'break-word', overflowWrap: 'break-word',
                                position: 'relative', verticalAlign: 'middle', textAlign: 'center', lineHeight: '1.3',
                                // El ancho lo decide el CSS, no un valor fijo acá.
                                // Con minWidth 85 / maxWidth 200 en línea, las
                                // columnas de texto se llevaban 340px y PESO
                                // quedaba en 90: ilegible y contra el borde.
                                padding: '6px 8px',
                              }}
                            >
                              {/* Los controles van en FILA, no apilados. Con
                                  flexDirection column el encabezado medía tres
                                  veces la altura de una fila de datos y se
                                  comía la pantalla en tablet. */}
                              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
                                <span style={{ fontSize: '0.72rem', fontWeight: 700, wordBreak: 'break-word', lineHeight: 1.25 }}>{headerText}</span>
                                <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: '5px', flexWrap: 'wrap' }}>

                                {/* 🚫 Ocultar esta columna en Ver/PDF/Excel (por registro) */}
                                {verOcultar && (() => {
                                  const hcKey = col.label || col.name || col.header;
                                  const hidden = !!(currentElementData?.hiddenColumns?.[hcKey]);
                                  return (
                                    <label title="No mostrar esta columna en Ver / PDF / Excel para este registro"
                                      style={{ display: 'flex', alignItems: 'center', gap: '3px', fontSize: '0.55rem', fontWeight: 400, color: hidden ? '#dc2626' : '#94a3b8', cursor: 'pointer', background: hidden ? '#fee2e2' : 'transparent', borderRadius: '3px', padding: '0 3px' }}>
                                      <input type="checkbox" checked={hidden} onChange={(e) => toggleHiddenColumn(elementIndex, hcKey, e.target.checked)} style={{ margin: 0, cursor: 'pointer' }} />
                                      {hidden ? '🚫 Oculta' : '🚫 Ocultar'}
                                    </label>
                                  );
                                })()}

                                {/* 🐟📦 Botón de rango para columnas PRODUCTOS_POR_ESPECIE (solo si es editable) */}
                                {verRango && isEspecieProductoCol && isColEditable && (
                                  <div style={{ position: 'relative', width: '100%' }}>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        if (activeRangePanel?.key === rangePanelKey) {
                                          setActiveRangePanel(null);
                                        } else {
                                          const rect = e.currentTarget.getBoundingClientRect();
                                          setActiveRangePanel({
                                            key: rangePanelKey,
                                            elementIndex,
                                            cellName,
                                            totalRows: totalRowsCount,
                                            x: rect.left,
                                            y: rect.bottom + 4,
                                          });
                                        }
                                      }}
                                      title={`Completar rango de filas con Especie → Producto`}
                                      style={{
                                        background: activeRangePanel?.key === rangePanelKey
                                          ? 'linear-gradient(135deg, #0369a1, #1e40af)'
                                          : 'linear-gradient(135deg, #0ea5e9, #0369a1)',
                                        color: 'white',
                                        border: 'none',
                                        borderRadius: 3,
                                        padding: '2px 5px',
                                        fontSize: '0.6rem',
                                        cursor: 'pointer',
                                        fontWeight: 700,
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      🐟 Completar rango
                                    </button>
                                  </div>
                                )}

                                {/* 🎯 Aplicar valor a todas las filas */}
                                {verTodas && !isFormulaCol && !isEspecieProductoCol && (
                                  isSelectCol ? (
                                    <select
                                      onChange={(e) => {
                                        if (e.target.value) {
                                          applyValueToAllRows(elementIndex, cellName, e.target.value);
                                          e.target.value = '';
                                        }
                                      }}
                                      title={`Aplicar a todas las filas de "${headerText}"`}
                                      style={{
                                        background: '#eef2ff',
                                        border: '1px solid #818cf8',
                                        borderRadius: '3px',
                                        padding: '1px 2px',
                                        fontSize: '0.58rem',
                                        cursor: 'pointer',
                                        color: '#4338ca',
                                        maxWidth: '80px',
                                        width: '100%'
                                      }}
                                    >
                                      <option value="">⬇ Todas</option>
                                      <option value="__VACIAR__">🚫 Vacío</option>
                                      {opcionesEnlazadas.length > 0
                                        ? opcionesEnlazadas.map((o) => (
                                            <option key={o.value} value={o.value}>{o.label}</option>
                                          ))
                                        : (col.options || []).map((opt, oi) => (
                                            <option key={oi} value={opt}>{opt}</option>
                                          ))}
                                    </select>
                                  ) : (
                                    <button
                                      onClick={() => {
                                        const firstRow = (currentElementData?.data || [])[0];
                                        const currentVal = firstRow?.[cellName] || '';
                                        const val = prompt(`Valor para aplicar a TODAS las filas de "${headerText}":`, currentVal);
                                        if (val !== null) applyValueToAllRows(elementIndex, cellName, val);
                                      }}
                                      title={`Aplicar un valor a todas las filas de "${headerText}"`}
                                      style={{
                                        background: 'linear-gradient(135deg, #6366f1, #818cf8)',
                                        color: 'white',
                                        border: 'none',
                                        borderRadius: '3px',
                                        padding: '1px 4px',
                                        fontSize: '0.58rem',
                                        cursor: 'pointer',
                                        opacity: 0.85,
                                        transition: 'all 0.2s',
                                        lineHeight: '1.2'
                                      }}
                                      onMouseOver={(e) => e.currentTarget.style.opacity = 1}
                                      onMouseOut={(e) => e.currentTarget.style.opacity = 0.85}
                                    >
                                      ⬇ Todas
                                    </button>
                                  )
                                )}
                                {/* 📥 Botón para importar columna de otro formulario */}
                                {verImportar && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openColumnImporter(elementIndex, colIndex, headerText);
                                  }}
                                  title={`Importar datos para "${headerText}" desde otro formulario`}
                                  style={{
                                    background: 'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)',
                                    color: 'white',
                                    border: 'none',
                                    borderRadius: '3px',
                                    padding: '1px 4px',
                                    fontSize: '0.65rem',
                                    cursor: 'pointer',
                                    opacity: 0.9,
                                    transition: 'all 0.2s',
                                    lineHeight: '1.2'
                                  }}
                                  onMouseOver={(e) => e.currentTarget.style.opacity = 1}
                                  onMouseOut={(e) => e.currentTarget.style.opacity = 0.9}
                                >
                                  📥
                                </button>
                                )}
                                </div>
                              </div>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                   <tbody>
  {/* LÓGICA DE NOMBRES (Mantenemos igual) */}
  {(() => {
    const columnNameMap = new Map();
    const seenLabels = new Map();
    (element.columns || []).forEach((col, colIndex) => {
      const label = col.label || col.header || col.id || col.name || `col_${colIndex}`;
      if (!seenLabels.has(label)) seenLabels.set(label, []);
      seenLabels.get(label).push(colIndex);
    });
    (element.columns || []).forEach((col, colIndex) => {
      const label = col.label || col.header || col.id || col.name || `col_${colIndex}`;
      if (seenLabels.get(label).length > 1) {
        columnNameMap.set(colIndex, `${label}_col${colIndex}`);
      } else {
        columnNameMap.set(colIndex, label);
      }
    });
    element._columnNameMap = columnNameMap;
    return null;
  })()}

  {/* RENDERIZADO DE FILAS */}
  {(() => {
    const allDataRows = Array.isArray(currentElementData?.data)
      ? currentElementData.data
      : (Array.isArray(currentElementData?.rows) ? currentElementData.rows : []);
    let visibleNum = 0;
    return allDataRows.map((row, rowIndex) => {
      if (row?._deleted) return null;
      visibleNum++;
      const displayNum = visibleNum;
      const capturedRowIndex = rowIndex; // Capturar índice para closures
    const templateRow = element.rows ? element.rows[rowIndex] : null;
    // 🔗 Pre-calcular todas las fórmulas de la fila para permitir encadenamiento entre columnas
    const allRowsForTable = currentElementData?.data || [];
    const crossTableRow = mergeCrossTableRow(row, rowIndex, bodyData);
    const computedRow = buildComputedRow(crossTableRow, element.columns || [], allRowsForTable, rowIndex);

    // Generar una key estable basada en contenido para evitar problemas de React
    const rowUniqueKey = row._predefinedIndex !== undefined
      ? `row-${elementIndex}-pi${row._predefinedIndex}-${rowIndex}`
      : `row-${elementIndex}-${rowIndex}-${allDataRows.length}`;

    // 📦 Construir opciones expandidas: una por cada entrada dentro de cada bloque lote
    const LOTE_PALETTE = ['#16a34a','#2563eb','#dc2626','#d97706','#7c3aed','#0891b2','#db2777','#65a30d'];
    const expandedLoteOpts = [];
    loteRefs.forEach((ref, blockIdx) => {
      let blockLabel = `Lote ${blockIdx + 1}`;
      let entries = [];
      if (typeof ref === 'string' && ref.startsWith('header:')) {
        const refKey = ref.slice(7);
        const hf = selectedTemplate.headerFields?.find(f => f.type === 'lote_entrante' && (f.id === refKey || f.label === refKey));
        if (hf) {
          blockLabel = hf.label;
          const rawVals = headerData[hf.label];
          entries = Array.isArray(rawVals) ? rawVals : (rawVals && typeof rawVals === 'object' ? [rawVals] : [{}]);
        }
      } else {
        const leIdx = selectedTemplate.bodyElements?.findIndex(el => String(el.id) === String(ref));
        if (leIdx !== undefined && leIdx >= 0) {
          const leEl = selectedTemplate.bodyElements[leIdx];
          blockLabel = leEl.title || 'Lote Entrante';
          const rawData = bodyData[leIdx]?.data;
          entries = Array.isArray(rawData) ? rawData : (rawData && typeof rawData === 'object' ? [rawData] : [{}]);
        }
      }
      if (entries.length === 0) entries = [{}];
      entries.forEach((entry, entryIdx) => {
        // Etiqueta: si hay >1 entrada añadir "#N"
        const entryLabel = entries.length > 1 ? `${blockLabel} #${entryIdx + 1}` : blockLabel;
        // Valor: blockRef:entryIdx
        expandedLoteOpts.push({ value: `${ref}:${entryIdx}`, label: entryLabel, blockIdx, color: LOTE_PALETTE[blockIdx % LOTE_PALETTE.length] });
      });
    });

    // Determinar bloque del lote asignado a esta fila (para color)
    const rowLoteOpt = row._loteRef ? expandedLoteOpts.find(o => o.value === row._loteRef) : null;
    // Backward-compat: si _loteRef no tiene ":entryIdx" (formato viejo = solo blockRef)
    const rowLoteOptFallback = (!rowLoteOpt && row._loteRef)
      ? expandedLoteOpts.find(o => {
          const parts = row._loteRef.split(':');
          const isLastNumeric = /^\d+$/.test(parts[parts.length - 1]);
          const base = isLastNumeric ? parts.slice(0, -1).join(':') : row._loteRef;
          return o.value.startsWith(base + ':');
        })
      : null;
    const activeOpt = rowLoteOpt || rowLoteOptFallback;
    const rowLoteColor = activeOpt ? activeOpt.color : null;

    return (
      <tr key={rowUniqueKey} style={{ background: row._hiddenRow ? '#fef2f2' : ((displayNum - 1) % 2 === 0 ? 'white' : '#f9fafb'), opacity: row._hiddenRow ? 0.55 : 1, borderLeft: rowLoteColor ? `4px solid ${rowLoteColor}` : undefined }}>
        <td style={{ fontWeight: 'bold', color: '#6b7280', textAlign: 'center' }}>{displayNum}</td>
        
        {/* 📦 Selector de Lote por fila */}
        {loteRefs.length > 0 && (
          <td style={{ padding: '2px 4px', verticalAlign: 'middle' }}>
            <select
              value={row._loteRef || ''}
              onChange={e => handleTableFieldChangeWithAutoSave(elementIndex, capturedRowIndex, '_loteRef', e.target.value)}
              style={{
                width: '100%', fontSize: '0.73rem', padding: '2px 4px',
                border: rowLoteColor ? `2px solid ${rowLoteColor}` : '1px solid #86efac',
                borderRadius: '4px', background: rowLoteColor ? '#f0fdf4' : 'white',
                color: rowLoteColor || '#166534', fontWeight: 600, cursor: 'pointer'
              }}
            >
              <option value="">— General —</option>
              {expandedLoteOpts.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </td>
        )}
        
        {/* RENDERIZADO DE CELDAS */}
        {(element.columns || []).map((col, colIndex) => {
          if (columnaOculta(col)) return null;   // 🔗 un solo lote: se llena sola

          // 🔗 SOPORTE FILAS PREDEFINIDAS CON COMBINACIÓN (rowSpan) — DIRECTO DESDE TEMPLATE
          const predefinedRows = element.predefinedRows || [];
          let cellRowSpan = undefined;
          if (predefinedRows.length > 0) {
            const colKey = col.label || col.header || col.name || col.id || `col_${colIndex}`;

            // Para filas dentro del rango predefinido: leer _rowSpan/_hidden directamente del template
            if (rowIndex < predefinedRows.length) {
              const predRow = predefinedRows[rowIndex];
              // Si esta celda está marcada como oculta (cubierta por rowSpan de fila anterior) → skip
              if (predRow._hidden?.[colKey]) return null;
              // Leer rowSpan directamente del template (sin heurística de valores)
              const span = predRow._rowSpan?.[colKey] || 1;
              if (span > 1) cellRowSpan = span;
            }

            // Si la celda tiene un valor predefinido fijo → mostrar como solo lectura
            const cellDataValue = row[colKey] || '';
            if (cellDataValue) {
              const thisPredefinedValue = rowIndex < predefinedRows.length
                ? (predefinedRows[rowIndex]?.[colKey] ?? '')
                : '';
              const isPredefinedCell = thisPredefinedValue !== '' && thisPredefinedValue !== null;
              if (isPredefinedCell) {
                return (
                  <td key={`${elementIndex}-${rowIndex}-${colIndex}`} rowSpan={cellRowSpan || undefined}
                    data-col={String(col?.label || col?.header || '').toUpperCase()}
                    style={{
                      fontWeight: 600, color: '#1f2937', background: '#f0f9ff',
                      verticalAlign: 'middle', textAlign: 'center', padding: '8px',
                      borderRight: '1px solid #e5e7eb', borderBottom: '1px solid #e5e7eb'
                    }}>
                    {cellDataValue}
                  </td>
                );
              }
            }
          }

          // 1. IDENTIFICACIÓN DEL FORMULARIO (CANDADO)
          // Verificamos por ID (38) O por nombre, por si cambiaste la BD
          const tId = Number(selectedTemplate?.TemplateID || selectedTemplate?.id);
          const tName = (selectedTemplate?.nombre || '').toUpperCase();
          const esFormulario15Tinas = tId === 38 || tName.includes('15 TINAS');

          // 🔒 FOR-PD-04 (Fileteo V2): los datos que llegan desde la API de recepción
          // (Código Materia Prima, Clasificación, Peso Materia Prima, etc.) no deben
          // poder editarse manualmente una vez cargados — evita discrepancias de peso
          // como la reportada (variación de 3 lb). El código/insumo de búsqueda queda
          // siempre editable, y Admin/Supervisor pueden seguir corrigiendo si hace falta.
          const esFileteoV2 = (selectedTemplate?.codigo || '').toUpperCase().includes('PD-04');

          // 2. Recuperar nombre de celda
          let cellName = (element._columnNameMap instanceof Map ? element._columnNameMap.get(colIndex) : null) || col.label || col.header || col.id;
          const colLabel = (col.label || col.header || '').toUpperCase();
          
          // Lógica de recuperación de nombres específicos
          if (esFormulario15Tinas) {
             const rowKeys = Object.keys(row);
             // Intentar encontrar el nombre exacto en el template
             const templateCellName = templateRow?.cells?.[colIndex]?.name;
             if (templateCellName && rowKeys.includes(templateCellName)) {
                cellName = templateCellName;
             } 
             // Fallback para columnas "PESO X" agregadas dinámicamente
             else if (colLabel.includes('PESO')) {
                 // Buscar en el row una clave que coincida
                 const matchingKey = rowKeys.find(k => k.toUpperCase().includes(colLabel) && !k.toUpperCase().includes('TOTAL'));
                 if (matchingKey) cellName = matchingKey;
             }
          }

          // 🔧 FIX CLAVE: Si el row no tiene la clave exacta, buscar coincidencia normalizada
          // Esto evita que ROLLO N° (u otras columnas) "desaparezcan" si el label del template
          // cambió de mayúsculas/acentos respecto a la clave guardada en bodyData
          let resolvedCellName = cellName;
          if (row[cellName] === undefined || row[cellName] === null) {
            const rowKeys = Object.keys(row);
            const normTarget = (cellName || '').toLowerCase()
              .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
              .replace(/\s+/g, ' ').trim();
            const matchedKey = rowKeys.find(k => {
              const normK = k.toLowerCase()
                .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                .replace(/\s+/g, ' ').trim();
              return normK === normTarget && k !== 'id' && k !== 'ID';
            });
            if (matchedKey) {
              resolvedCellName = matchedKey;
              // Solo logear en desarrollo para no spamear
              // console.log(`🔧 [cellName] "${cellName}" → "${matchedKey}"`);
            }
          }

          // 3. 🔥 CÁLCULO INTELIGENTE (SOLO 15 TINAS + COLUMNA TOTAL)
          // Solo aplica a columnas sin fórmula propia (auto-suma de PESO) o cuyo label incluye TOTAL
          const esColumnaTotal = colLabel.includes('TOTAL') || (col.type === 'calculated' && !col.formula);

          if (esFormulario15Tinas && esColumnaTotal) {
            
            // SUMA DINÁMICA: Ignora la fórmula, suma todo lo que sea PESO en esta fila
            let sumaFila = 0;
            Object.keys(row).forEach(key => {
                const keyUpper = key.toUpperCase();
                // Si la clave contiene "PESO" y NO contiene "TOTAL" -> SUMARLO
                if (keyUpper.includes('PESO') && !keyUpper.includes('TOTAL')) {
                    const val = parseFloat(row[key]);
                    if (!isNaN(val)) sumaFila += val;
                }
            });

            return (
              <td key={`${elementIndex}-${rowIndex}-${colIndex}-${cellName}`} rowSpan={cellRowSpan || undefined} className="p-2 border" style={{backgroundColor: '#e6fffa', textAlign: 'right', fontWeight: 'bold', fontSize: '1.1em'}}>
                {sumaFila > 0 ? sumaFila.toFixed(2) : '0.00'} <span style={{fontSize:'0.7em', color: '#6b7280'}}>kg</span>
              </td>
            );
          }

          // 3b. 🧮 COLUMNA CALCULATED CON FORMULA (aplica a TODOS los templates)
          if (col.type === 'calculated' && col.formula) {
            const allTableRows = allRowsForTable;
            // Resolver alias usando computedRow (tiene resultados de fórmulas anteriores encadenadas)
            const rowAlias = buildGroupedRowAlias(computedRow, element.columns, colIndex);
            const valorCalculado = calcularFormulaDinamica(col.formula, rowAlias, allTableRows, rowIndex);
            return (
              <td key={`${elementIndex}-${rowIndex}-${colIndex}-${cellName}`} rowSpan={cellRowSpan || undefined} className="p-2 border"
                  data-col={String(col?.label || col?.header || '').toUpperCase()}
                  style={{backgroundColor: '#e6fffa', textAlign: 'right', fontWeight: 'bold', color: '#1f5c1f'}}>
                {valorCalculado || row[cellName] || '0.00'}{col.unit && <span style={{ fontSize: '0.72rem', color: '#6b7280', marginLeft: '3px' }}>{col.unit}</span>}
              </td>
            );
          }

          // 3c. 🧮 COLUMNA TIPO "formula" (funciona en TODOS los templates)
          if (col.type === 'formula' && col.formula) {
            const allTableRows = allRowsForTable;
            // Para tablas con grupos de columnas y etiquetas duplicadas, resolver alias
            const rowAlias = buildGroupedRowAlias(computedRow, element.columns, colIndex);
            const valorCalculado = evaluarFormula(col.formula, rowAlias, allTableRows, rowIndex);
            return (
              <td key={`${elementIndex}-${rowIndex}-${colIndex}-${cellName}`} rowSpan={cellRowSpan || undefined} className="p-2 border"
                  data-col={String(col?.label || col?.header || '').toUpperCase()}
                  style={{backgroundColor: '#f0fdf4', textAlign: 'right', fontWeight: 'bold', color: '#166534'}}>
                {valorCalculado === "" ? "" : (valorCalculado || row[cellName] || '')}{col.unit && <span style={{ fontSize: '0.72rem', color: '#6b7280', marginLeft: '3px' }}>{col.unit}</span>}
              </td>
            );
          }

          // 3d. 📊 COLUMNA TIPO "percentage" (porcentaje = fórmula * 100)
          if (col.type === 'percentage' && col.formula) {
            const allTableRows = allRowsForTable;
            // Para tablas con grupos de columnas y etiquetas duplicadas, resolver alias
            const rowAlias = buildGroupedRowAlias(computedRow, element.columns, colIndex);
            const rawResult = evaluarFormula(col.formula, rowAlias, allTableRows, rowIndex);
            let displayVal = '0.00';
            if (rawResult && rawResult !== 'ERR' && rawResult !== '⚠️') {
              const numVal = Number.parseFloat(rawResult);
              displayVal = Number.isNaN(numVal) ? '0.00' : (numVal * 100).toFixed(2);
            }
            return (
              <td key={`${elementIndex}-${rowIndex}-${colIndex}-${cellName}`} rowSpan={cellRowSpan || undefined} className="p-2 border"
                  data-col={String(col?.label || col?.header || '').toUpperCase()}
                  style={{backgroundColor: '#fef3c7', textAlign: 'right', fontWeight: 'bold', color: '#92400e'}}>
                {displayVal}%{col.unit && col.unit !== '%' && <span style={{ fontSize: '0.72rem', color: '#6b7280', marginLeft: '3px' }}>{col.unit}</span>}
              </td>
            );
          }

          // 4. CASO NORMAL (Resto de formularios o columnas normales)
          const tableTemplateForApiCodigo = element.usaApiPorCodigo || element.apiCodigoUrl ? element : (Array.isArray(selectedTemplate?.bodyElements) ? selectedTemplate?.bodyElements?.[elementIndex] : (typeof selectedTemplate?.bodyElements === 'string' ? JSON.parse(selectedTemplate.bodyElements)[elementIndex] : null)) || element;
          // Una columna marcada como "solo escribir" (campoLibre) nunca dispara la
          // búsqueda por código: se escribe a mano y listo.
          const isApiCodigoTrigger = !col.campoLibre
            && tableTemplateForApiCodigo?.usaApiPorCodigo
            && col.label === tableTemplateForApiCodigo?.apiCodigoTriggerCol;
          const apiCodigoLoadKey = `${elementIndex}-${rowIndex}`;
          const isApiCodigoLoading = apiCodigoLoadingRows[apiCodigoLoadKey];

          // Calcular sugerencia secuencial por fila: cada fila vacía recibe el código siguiente al de la fila anterior vacía
          const pool = (allCodesPoolByTable[elementIndex] || []);
          const codesInTable = new Set(
            allRowsForTable.map(r => r[resolvedCellName] || r[cellName]).filter(Boolean)
          );
          // Calcula el siguiente código no usado del pool para esta fila vacía
          // Si hay pool, calcular cuántas filas vacías hay antes que ésta (para avanzar el puntero)
          const baseSuggestedCode = nextDetCodigoByTable[elementIndex];
          let nextSuggestedCode = baseSuggestedCode;
          if (isApiCodigoTrigger && baseSuggestedCode) {
            const emptyBefore = allRowsForTable.slice(0, rowIndex).filter(r => !r[resolvedCellName] && !r[cellName]).length;
            if (emptyBefore > 0) {
              const match = baseSuggestedCode.match(/^(.*?)(\d+)$/);
              if (match) {
                const num = parseInt(match[2], 10) + emptyBefore;
                nextSuggestedCode = match[1] + String(num).padStart(match[2].length, '0');
              }
            }
          }

          // Una sugerencia por recepción: el primer código del pool de esa recepción que no esté en la tabla
          const loadedIds = multiCabIdsListByTable[elementIndex] || [];
          const perCabIdCodes = codesPerCabIdByTable[elementIndex] || {};
          // Texto actualmente escrito en la celda, para filtrar chips mientras se escribe
          const typedForChips = (row[resolvedCellName] || '').toLowerCase();

          // 🔒 Bloqueo de campos cargados desde la API de recepción (solo FOR-PD-04)
          // Se bloquea la tabla completa (CONTROL / MATERIALES DE EMPAQUE E INSUMOS),
          // excepto la columna de búsqueda por código/producto, sin depender de que la
          // columna tenga configurado apiCodigo/apiMap (muchas veces no lo tienen).
          const tableTitleUpper = (element.title || tableTemplateForApiCodigo?.title || '').trim().toUpperCase();
          const esTablaBloqueablePorApi = esFileteoV2
            || element.usaApiPorCodigo
            || tableTemplateForApiCodigo?.usaApiPorCodigo
            || !!element.apiPorIdEndpoint
            || !!tableTemplateForApiCodigo?.apiPorIdEndpoint
            || tableTitleUpper.includes('CONTROL')
            || tableTitleUpper.includes('MATERIALES')
            || tableTitleUpper.includes('EMPAQUE')
            || tableTitleUpper.includes('INSUMO')
            || tableTitleUpper.includes('MATERIA')
            || tableTitleUpper.includes('RECEPCION')
            || tableTitleUpper.includes('RECEPCIÓN')
            || tableTitleUpper.includes('FILETEO')
            || tableTitleUpper.includes('DETALLE')
            || tableTitleUpper.includes('CODIGO')
            || tableTitleUpper.includes('CÓDIGO')
            || tableTitleUpper.includes('PRODUCTO');
          const esColumnaCodigoOBusqueda = colLabel.includes('CODIGO') || colLabel.includes('CÓDIGO') || colLabel.includes('INSUMO') || (colLabel.includes('PRODUCTO') && !esFileteoV2 && tableTitleUpper.includes('EMPAQUE'));
          // 🔒 Bloquear SOLO filas que realmente vienen de la API de recepción (tienen marcador
          // _apiCabId/_apiCodigoId). Esto NO cambia mientras el usuario escribe, así que las filas
          // manuales quedan siempre editables y no se pierde el foco al escribir el primer dígito.
          const rowCargadaDesdeApi = !!(row._apiCabId || row._apiCodigoId);
          const isLockedByRecepcionApi = esTablaBloqueablePorApi
            && !isApiCodigoTrigger
            && !esColumnaCodigoOBusqueda
            && rowCargadaDesdeApi;

          // 📦 COLUMNA DE INVENTARIO: desplegable con los lotes reales del Inventario de Lotes.
          //    Configurada en la plantilla (Tipo = "📦 Inventario"), no por nombre de columna.
          // 🔗 COLUMNA DE CÓDIGO PADRE: desplegable con los lotes del encabezado.
          //    Un formulario puede procesar varios lotes a la vez y cada fila
          //    tiene que decir de cuál sale.
          if (esColumnaLotePadre(col) && !col.campoLibre) {
            // El lote padre ES el lote de proceso: se ofrecen los del encabezado
            // y los lotes de proceso reales, según lo configurado en la plantilla.
            const cfgPadre = selectedTemplate?.bodyElements?.[elementIndex] || element;
            const { delEncabezado: lotesCab, deProceso: lotesProc } = opcionesLotePadre(
              cfgPadre, headerData, invLotes, prodCellOptions.lotes,
              camposLoteDeTemplate(selectedTemplate),
              // Con origen 'tabla' los lotes salen del cuadro de materia prima
              // de este mismo formulario, así que hay que darle las filas vivas.
              { bodyElements: selectedTemplate?.bodyElements, bodyRows: bodyData, col },
            );
            const valorAct = row[resolvedCellName] || '';
            const hayOpciones = lotesCab.length > 0 || lotesProc.length > 0;
            const fuera = valorAct
              && !lotesCab.includes(valorAct)
              && !lotesProc.some(o => o.value === valorAct);
            return (
              <td key={`${elementIndex}-${rowIndex}-${colIndex}-${cellName}`} rowSpan={cellRowSpan || undefined} className="p-2 border">
                {hayOpciones ? (
                  <select
                    value={valorAct}
                    onChange={e => handleTableFieldChangeWithAutoSave(elementIndex, rowIndex, resolvedCellName, e.target.value)}
                    required={col.required}
                    className="form-select table-input-expandable"
                    style={{ width: '100%', border: '1px solid #93c5fd', background: valorAct ? '#eff6ff' : 'white' }}
                    title="Lote de proceso (padre) al que pertenece esta fila"
                  >
                    <option value="">— Lote de proceso —</option>
                    {fuera && <option value={valorAct}>{valorAct} (fuera de la lista)</option>}
                    {hayOpciones && (
                      <optgroup label="🏭 Lotes de proceso">
                        {lotesCab.map(l => <option key={`cab-${l}`} value={l}>{l}</option>)}
                        {lotesProc.map(o => <option key={`proc-${o.value}`} value={o.value}>{o.label}</option>)}
                      </optgroup>
                    )}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={valorAct}
                    onChange={e => handleTableFieldChangeWithAutoSave(elementIndex, rowIndex, resolvedCellName, e.target.value)}
                    placeholder="Escriba el lote de proceso"
                    style={{ width: '100%', padding: '4px 8px', border: '1px dashed #93c5fd', borderRadius: '4px', fontSize: '13px', background: '#f8fafc' }}
                  />
                )}
              </td>
            );
          }

          // ✅ CHECK DE ENTRADA / SALIDA
          //
          // Dos casillas en una celda. Marcan dónde arranca y dónde termina un
          // flujo de trabajo, en vez de deducirlo de las horas: en planta no hay
          // turnos fijos de 8 horas, así que el sistema no puede adivinar si un
          // tramo cerró la jornada o sigue.
          //
          // El valor se guarda como texto ('inicio', 'cierre', 'inicio+cierre'
          // o vacío) para no tener que agregar columnas a la base.
          if (col.type === 'inicioCierre') {
            const val = String(row[resolvedCellName] || '');
            const tieneInicio = val.includes('inicio');
            const tieneCierre = val.includes('cierre');

            const alternar = (cual) => {
              const ini = cual === 'inicio' ? !tieneInicio : tieneInicio;
              const cie = cual === 'cierre' ? !tieneCierre : tieneCierre;
              const nuevo = [ini && 'inicio', cie && 'cierre'].filter(Boolean).join('+');
              handleTableFieldChangeWithAutoSave(elementIndex, rowIndex, resolvedCellName, nuevo);
            };

            const casilla = (activo, texto, cual, color) => (
              <label
                onClick={(e) => { e.preventDefault(); alternar(cual); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: '4px',
                  cursor: 'pointer', userSelect: 'none',
                  // 40px de alto para tocar con el dedo: esta tabla se llena en tablet.
                  minHeight: '40px', padding: '2px 6px', borderRadius: '6px',
                  background: activo ? `${color}18` : 'transparent',
                  border: `1.5px solid ${activo ? color : '#e2e8f0'}`,
                }}
              >
                <input type="checkbox" checked={activo} readOnly
                       style={{ width: '17px', height: '17px', accentColor: color, cursor: 'pointer', margin: 0 }} />
                <span style={{ fontSize: '11.5px', fontWeight: 700, color: activo ? color : '#94a3b8' }}>
                  {texto}
                </span>
              </label>
            );

            return (
              <td key={`${elementIndex}-${rowIndex}-${colIndex}`} rowSpan={cellRowSpan || undefined}
                  style={{ padding: '4px 6px', verticalAlign: 'middle' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                  {casilla(tieneInicio, 'Entrada', 'inicio', '#16a34a')}
                  {casilla(tieneCierre, 'Salida', 'cierre', '#dc2626')}
                </div>
              </td>
            );
          }

          // 📋 Columna de DETALLE: la celda guarda una lista y se edita en una
          // ventana. Reemplaza a tener columnas fijas como TAMAÑO y CANTIDAD,
          // que solo admiten un valor por renglón.
          if (col.type === 'detalle') {
            const campos = col.detalleCampos || [];
            const resumen = resumenDetalle(row[resolvedCellName], campos);
            return (
              <td key={`${elementIndex}-${rowIndex}-${colIndex}`} rowSpan={cellRowSpan || undefined}
                  data-col={String(col?.label || '').toUpperCase()}
                  style={{ padding: '4px 6px', verticalAlign: 'middle' }}>
                <button
                  type="button"
                  className={`df-celda ${resumen ? 'df-celda--con' : 'df-celda--vacia'}`}
                  onClick={() => abrirDetalleActual({
                    elementIndex, rowIndex, cellName: resolvedCellName, col,
                    valor: row[resolvedCellName],
                  })}
                  title={campos.length === 0
                    ? 'Esta columna no tiene campos configurados en la plantilla'
                    : 'Abrir para cargar las filas'}
                >
                  {resumen || '➕ Agregar detalle'}
                </button>
              </td>
            );
          }

          if (col.type === 'inventario' && !col.campoLibre) {
            const cfgTabla  = selectedTemplate?.bodyElements?.[elementIndex] || element;
            const colsTpl   = cfgTabla?.columns || element.columns || [];
            let   opciones  = opcionesInventario(invDatos, colsTpl, col, row);
            const valorAct  = row[resolvedCellName] || '';
            const esProd    = esColumnaProduccion(col);
            const campoCol  = col.invCampo || (esProd ? 'loteProceso' : 'numeroLote');
            const esColLote = campoCol === 'numeroLote' || campoCol === 'loteProceso';
            // ¿Esta celda está filtrada por la config «solo el lote de este
            // formulario»? Sirve también para el texto de la opción vacía: si
            // dice «— Producción —» el filtro NO está activo (build viejo o
            // plantilla sin el check) y así se ve de un vistazo.
            const soloLoteForm = !!cfgTabla?.loteSoloEncabezado && esColLote;
            // 🔒 «Mostrar solo el lote de este formulario» (config de la tabla):
            //    el desplegable del lote ofrece únicamente el lote que declara el
            //    encabezado de ESTE formulario, con su saldo, en vez de todo el
            //    inventario más los resúmenes de producción (decenas de lotes
            //    ajenos que al operario no le sirven y lo hacían perderse).
            //    Si el encabezado todavía no tiene lote se deja la lista completa:
            //    es preferible eso a un desplegable vacío.
            if (esColLote && cfgTabla?.loteSoloEncabezado) {
              const declarados = lotesDelForm;
              if (declarados.length > 0) {
                opciones = declarados.map(num => {
                  const loteInv = buscarLote(invLotes, num);
                  return {
                    value: num,
                    label: loteInv
                      ? `${num} — ${saldoDe(loteInv).toFixed(1)} lbs disp.`
                      : `${num} (no está en el inventario)`,
                    lote: loteInv,
                  };
                });
              } else {
                // Sin lote escrito todavía en el formulario: se ofrecen TODOS los
                // lotes que creó el formulario enlazado (el MT-10), reconocidos
                // por el templateId con el que se registraron. Quedan fuera los
                // de recepción, liberación y otras producciones.
                //
                // No se recorta por fecha ni se deja solo el último: el mismo
                // MT-10 genera varios lotes (uno por número de lote interno) y
                // el operario tiene que ver todos los de esa producción.
                const idsOrigen = new Set(
                  origenesDe(col)
                    .filter(o => esOrigenProduccion(o))
                    .map(o => String(templateIdDeOrigen(o) || ''))
                    .filter(Boolean)
                );
                // Las filas del resumen de producción ya vienen del formulario
                // enlazado; los lotes del inventario se reconocen por templateId.
                const delMismoFormulario = opciones.filter(o =>
                  o.fila || (o.lote && idsOrigen.has(String(o.lote.templateId || ''))));
                if (delMismoFormulario.length > 0) opciones = delMismoFormulario;
              }
              // Se muestran TODOS los lotes del formulario (tengan o no saldo):
              // el operario necesita ver los códigos aunque el lote todavía no
              // esté dado de alta; abajo de la celda se le avisa si no existe.

              // Lo ya escrito que no esté en la lista se sigue viendo.
              if (valorAct && !opciones.some(o => o.value === valorAct)) {
                const loteInv = buscarLote(invLotes, valorAct);
                opciones = [{ value: valorAct, label: valorAct, lote: loteInv }, ...opciones];
              }

              // 📊 En la lista se ve el CÓDIGO y el SALDO de cada lote, para
              // elegir de un vistazo el que tiene libras. El saldo se recalcula
              // con el inventario ya refrescado, así que a medida que los
              // formularios lo consumen el número baja (y en 0 se marca AGOTADO).
              // Los lotes con saldo van primero, de mayor a menor.
              // 🧮 Lo que ESTE FORMULARIO ya descuenta de cada lote (todas las
              // filas de la tabla, no solo esta): así el saldo que muestra la
              // lista es el que va a quedar después de guardar, y los lotes que
              // ya se consumieron en este mismo formulario se ven en 0.
              const consumidoEnTabla = {};
              if (cfgTabla?.descuentaInventario && cfgTabla?.descuentaLoteCol && cfgTabla?.descuentaCantidadCol) {
                (allDataRows || []).forEach(r => {
                  if (!r || r._deleted) return;
                  const loteR = String(leerCelda(r, cfgTabla.descuentaLoteCol) ?? '').trim();
                  const cantR = Number(String(leerCelda(r, cfgTabla.descuentaCantidadCol) ?? '').replace(',', '.'));
                  if (!loteR || !Number.isFinite(cantR) || cantR <= 0) return;
                  consumidoEnTabla[loteR] = (consumidoEnTabla[loteR] || 0) + cantR;
                });
              }
              const cantDeEstaFila = NaN;

              opciones = opciones
                .map(o => {
                  const loteInv = o.lote || buscarLote(invLotes, o.value);
                  let saldo = loteInv ? saldoDe(loteInv) : null;
                  if (saldo !== null) {
                    const yaUsado = consumidoEnTabla[String(o.value).trim()] || 0;
                    if (yaUsado > 0) saldo = saldo - yaUsado;
                  }
                  const etiqueta = saldo === null
                    ? String(o.value)
                    : (saldo > 0
                        ? `${o.value} — ${saldo.toFixed(1)} lbs`
                        : `${o.value} — 0 lbs (agotado)`);
                  return { ...o, label: etiqueta, saldo };
                })
                .sort((a, b) => {
                  const sa = a.saldo === null ? -1 : a.saldo;
                  const sb = b.saldo === null ? -1 : b.saldo;
                  if (sa !== sb) return sb - sa;
                  return String(a.value).localeCompare(String(b.value));
                });

              // 🚫 Los lotes AGOTADOS no se ofrecen: si el saldo quedó en 0 no
              // hay nada que consumir y solo ensucian la lista. Se deja el que ya
              // está elegido en la celda (para no borrar lo cargado) y, si no
              // queda ninguno con saldo, se muestra la lista completa.
              const conSaldo = opciones.filter(o => o.saldo === null || o.saldo > 0);
              const elegido = opciones.find(o => o.value === valorAct);
              const filtradas = elegido ? [elegido, ...conSaldo.filter(o => o.value !== valorAct)] : conSaldo;
              if (filtradas.length > 0) opciones = filtradas;
            }
            // Saldo a mostrar: con origen inventario es el lote elegido; con origen
            // de producción es el lote hijo real que resolvería el descuento.
            let loteSel = null;
            if (esColLote && valorAct) {
              loteSel = esProd
                ? (saldoDeFila(invLotes, cfgTabla, { ...row, [resolvedCellName]: valorAct })?.lote || null)
                : buscarLote(invLotes, valorAct);
            }
            // Si la tabla descuenta inventario, avisar cuando la cantidad supera el saldo.
            const cantDesc = cfgTabla?.descuentaInventario && loteSel
              ? Number(String(leerCelda(row, cfgTabla.descuentaCantidadCol) ?? '').replace(',', '.'))
              : NaN;
            const excedeSaldo = Number.isFinite(cantDesc) && cantDesc > saldoDe(loteSel);
            const fueraDeLista = valorAct && !opciones.some(o => o.value === valorAct);

            return (
              <td key={`${elementIndex}-${rowIndex}-${colIndex}-${cellName}`} rowSpan={cellRowSpan || undefined} className="p-2 border">
                {opciones.length > 0 ? (
                  <select
                    value={valorAct}
                    onChange={e => handleInventarioCellChange(elementIndex, rowIndex, resolvedCellName, e.target.value, col, row)}
                    required={col.required}
                    className="form-select table-input-expandable"
                    style={{ width: '100%', border: '1px solid #60a5fa', background: valorAct ? '#eff6ff' : 'white' }}
                    title={esProd ? 'Valor tomado del resumen de producción del formulario configurado' : 'Valor tomado del Inventario de Lotes'}
                  >
                    <option value="">
                      {campoCol === 'clasificacion'
                        ? '— Clasificación —'
                        : (soloLoteForm ? '— Lote del formulario —'
                           : (esProd ? '— Producción —' : '— Inventario —'))}
                    </option>
                    {fueraDeLista && <option value={valorAct}>{valorAct} (fuera de inventario)</option>}
                    {opciones.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                ) : (
                  // Sin opciones cargadas queda este campo de respaldo.
                  //
                  // Con `soloDesplegable` la plantilla lo bloquea: en tablet el
                  // operario podía tipear cualquier cosa y quedaba un valor que
                  // no existe en el inventario. En la computadora el desplegable
                  // suele resolverse solo, por eso el problema se veía únicamente
                  // en tablet.
                  col.soloDesplegable || element?.soloDesplegable ? (
                    <input
                      type="text"
                      value={valorAct}
                      readOnly
                      placeholder={esProd ? 'Sin producción registrada' : 'Sin lotes disponibles'}
                      title="Este campo solo admite valores de la lista. Si no aparece ninguno, avisá a supervisión."
                      style={{ width: '100%', padding: '4px 8px', border: '1px solid #cbd5e1', borderRadius: '4px', fontSize: '13px', background: '#f1f5f9', color: '#64748b', cursor: 'not-allowed' }}
                    />
                  ) : (
                  <input
                    type="text"
                    value={valorAct}
                    onChange={e => handleInventarioCellChange(elementIndex, rowIndex, resolvedCellName, e.target.value, col, row)}
                    placeholder={esProd ? 'Sin producción registrada — escriba manual' : 'Sin lotes en inventario — escriba manual'}
                    style={{ width: '100%', padding: '4px 8px', border: '1px dashed #60a5fa', borderRadius: '4px', fontSize: '13px', background: '#f8fafc' }}
                  />
                  )
                )}
                {loteSel && (
                  <div style={{ marginTop: '3px', fontSize: '10.5px', color: excedeSaldo ? '#b91c1c' : '#1d4ed8', fontWeight: 600 }}>
                    ⚖️ Saldo {saldoDe(loteSel).toFixed(2)} Lbs
                    {esProd && loteSel.numeroLote !== valorAct && ` · lote ${loteSel.numeroLote}`}
                    {loteSel.estado && loteSel.estado !== 'disponible' && ` · ${loteSel.estado}`}
                    {excedeSaldo && ` · ⚠️ se intenta restar ${cantDesc} Lbs`}
                  </div>
                )}
              </td>
            );
          }

          // 🏷️ Convertir LOTE DE PROCESO / TIPO DE PRODUCTO en <select> con la producción PD-04.
          //     Solo si hay opciones cargadas; si no, se deja el input normal (sin regresión).
          let colForRender = col;

          // 🔎 La columna que se está pintando puede venir de una copia vieja del
          //    formulario (borrador autoguardado o snapshot creado antes de tocar
          //    la plantilla), y ahí todavía no existe lo configurado después. Para
          //    "Búsqueda de producto" manda la plantilla actual, igual que ya se
          //    hace arriba con la API por código.
          const colDePlantilla = (elementosDe(selectedTemplate)?.[elementIndex]?.columns || [])[colIndex];
          if (
            colDePlantilla &&
            colDePlantilla.label === col.label &&
            colDePlantilla.busquedaProducto !== col.busquedaProducto
          ) {
            colForRender = { ...colForRender, busquedaProducto: colDePlantilla.busquedaProducto };
          }
          // La tabla puede apagar este atajo desde la plantilla (sinAutoProduccion):
          // entonces las columnas quedan como las definió la plantilla.
          const cfgAutoProd = selectedTemplate?.bodyElements?.[elementIndex] || element;
          if (!col.campoLibre && usaAutoProduccionLegacy(cfgAutoProd)) {
            const curVal = row[resolvedCellName];
            const withCur = (arr) => (curVal && !arr.includes(curVal) ? [curVal, ...arr] : arr);
            if (/lote\s*de\s*proceso/i.test(colLabel)) {
              // 🔗 Prioridad a los lotes escritos en el encabezado de ESTE formulario.
              // Si la plantilla lo pide (autoProduccionSoloEncabezado) NUNCA se cae al
              // listado completo; si no, ese listado sirve de respaldo cuando el
              // encabezado todavía no tiene ningún lote escrito.
              const lotesCabecera = lotesDelEncabezado(headerData, camposLoteDeTemplate(selectedTemplate));
              const soloEncabezado = !!cfgAutoProd?.autoProduccionSoloEncabezado;
              const listaLotes = (lotesCabecera.length > 0 || soloEncabezado)
                ? lotesCabecera
                : prodCellOptions.lotes;
              if (listaLotes.length > 0) {
                colForRender = { ...colForRender, type: 'select', options: withCur(listaLotes) };
              }
            } else if (/tipo\s*de\s*producto/i.test(colLabel)) {
              // 🔗 Desplegable dependiente: solo los productos del LOTE DE PROCESO elegido en ESTA fila.
              const loteKey = Object.keys(row).find(k => /lote\s*de\s*proceso/i.test(k));
              const loteVal = loteKey ? (row[loteKey] || '').trim() : '';
              const delLote = loteVal ? prodCellOptions.porLote[loteVal] : null;
              const prods = (Array.isArray(delLote) && delLote.length > 0) ? delLote : prodCellOptions.productos;
              if (prods.length > 0) {
                colForRender = { ...colForRender, type: 'select', options: withCur(prods) };
              }
            }
          }

          return (
            <td key={`${elementIndex}-${rowIndex}-${colIndex}-${cellName}`} rowSpan={cellRowSpan || undefined} className="p-2 border">
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <div style={{ flex: 1 }}>
                  {/* Siempre input con datalist cuando hay pool O es trigger */}
                  {isApiCodigoTrigger ? (() => {
                    const typed = row[resolvedCellName] || '';
                    const datalistId = `pool-${elementIndex}-${rowIndex}`;
                    // Filtrar: si hay algo escrito, mostrar coincidencias; si vacío, mostrar pool completo
                    const filtered = pool.length > 0
                      ? (typed ? pool.filter(c => c.toLowerCase().includes(typed.toLowerCase())) : pool)
                      : [];
                    return (
                      <>
                        <input
                          list={filtered.length > 0 ? datalistId : undefined}
                          value={typed}
                          onChange={e => {
                            const v = e.target.value;
                            handleTableFieldChangeWithAutoSave(elementIndex, rowIndex, resolvedCellName, v);
                            // 🧹 El peso y la clasificación que se ven son los del código
                            // anterior. En cuanto el código deja de ser ese se borran: la
                            // fila queda vacía hasta que la API confirme el nuevo código,
                            // nunca con un código y las libras de otro.
                            const llenadaPorApi = row._apiCodigoDe != null || !!row._apiCodigoId;
                            const codigoQueLaLleno = row._apiCodigoDe != null ? String(row._apiCodigoDe) : null;
                            if (llenadaPorApi && codigoQueLaLleno !== v) {
                              limpiarDerivadosApiPorCodigo(elementIndex, rowIndex, tableTemplateForApiCodigo);
                            }
                            // Si coincide exactamente con un código del pool → auto-lookup
                            if (v && pool.includes(v) && !disableAutoLookupByTable[elementIndex]) {
                              handleApiPorCodigoLookup(elementIndex, rowIndex, v, tableTemplateForApiCodigo);
                            }
                          }}
                          onBlur={e => {
                            const v = e.target.value?.trim();
                            if (v && !disableAutoLookupByTable[elementIndex]) {
                              handleApiPorCodigoLookup(elementIndex, rowIndex, v, tableTemplateForApiCodigo);
                            }
                          }}
                          placeholder={pool.length > 0 ? `Código… (${pool.length} disponibles)` : 'Código…'}
                          style={{
                            width: '100%', padding: '4px 8px',
                            border: `1px solid ${pool.length > 0 ? '#a78bfa' : '#d1d5db'}`,
                            borderRadius: '4px', fontSize: '13px', outline: 'none',
                            background: typed ? '#faf5ff' : 'white'
                          }}
                        />
                        {filtered.length > 0 && (
                          <datalist id={datalistId}>
                            {filtered.slice(0, 200).map(c => <option key={c} value={c} />)}
                          </datalist>
                        )}
                      </>
                    );
                  })() : isLockedByRecepcionApi ? (
                    <input
                      type="text"
                      value={row[resolvedCellName] || ''}
                      readOnly
                      disabled
                      title="Dato cargado desde la API de recepción — no editable"
                      style={{
                        width: '100%', padding: '4px 8px',
                        border: '1px solid #d1d5db', borderRadius: '4px', fontSize: '13px',
                        background: '#f3f4f6', color: '#374151', cursor: 'not-allowed'
                      }}
                    />
                  ) : (() => {
                    const nombreCelda = colForRender?.label || colForRender?.name || '';
                    const esFinHora = /hora/i.test(nombreCelda) && /fin|final|t[eé]rmino|salida/i.test(nombreCelda);
                    const avisoEspecie = colIndex === 0 ? avisoEspecieFila(element, row) : '';
                    return (
                      <>
                        {renderField(colForRender, row[resolvedCellName], (value) => handleTableFieldChangeWithAutoSave(elementIndex, rowIndex, resolvedCellName, value), rowIndex, row)}
                        {renderAvisosCampo(colForRender, row[resolvedCellName], esFinHora ? row : null)}
                        {avisoEspecie && (
                          <span style={{ display: 'block', marginTop: '2px', fontSize: '10.5px', fontWeight: 600, color: '#b45309', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '4px', padding: '2px 4px', whiteSpace: 'normal' }}>{avisoEspecie}</span>
                        )}
                      </>
                    );
                  })()}
                </div>
                {isApiCodigoTrigger && (
                  <button
                    type="button"
                    title="Buscar en API por este código"
                    onClick={() => handleApiPorCodigoLookup(elementIndex, rowIndex, row[resolvedCellName], tableTemplateForApiCodigo)}
                    disabled={isApiCodigoLoading || !row[resolvedCellName]}
                    style={{
                      padding: '4px 8px',
                      background: isApiCodigoLoading ? '#e5e7eb' : '#a855f7',
                      color: 'white', border: 'none', borderRadius: '6px',
                      cursor: isApiCodigoLoading || !row[resolvedCellName] ? 'not-allowed' : 'pointer',
                      fontSize: '14px', flexShrink: 0,
                      opacity: !row[resolvedCellName] ? 0.5 : 1,
                    }}
                  >
                    {isApiCodigoLoading ? '⏳' : '🔍'}
                  </button>
                )}
                {(() => {
                  // ➕ Calculadora: solo en celdas numéricas que el operario puede
                  // escribir. Las de fórmula, las de solo lectura y las que llegan
                  // bloqueadas desde la API de recepción no se tocan a mano, así
                  // que tampoco por calculadora.
                  const tipoCelda = colForRender.type || col.type || 'text';
                  const esNumerica = tipoCelda === 'number' || tipoCelda === 'temperature';
                  if (!esNumerica || col.editable === false || col.readonly) return null;
                  if (isLockedByRecepcionApi || isApiCodigoTrigger) return null;
                  // Si la celda ya se calculó, el botón se pinta lleno y el
                  // tooltip muestra la cuenta: de un vistazo se distingue lo
                  // calculado de lo escrito a mano.
                  const calcGuardado = calculoDeCelda(row, resolvedCellName);
                  return (
                    <button
                      type="button"
                      title={calcGuardado
                        ? `Calculado: ${resumenCalculo(calcGuardado)} — click para corregir`
                        : 'Calcular este valor a partir de varios números'}
                      onClick={() => setCalcCelda({
                        elementIndex,
                        rowIndex,
                        cellName: resolvedCellName,
                        titulo: `${element.title || element.label || 'Tabla'} · ${col.label || cellName} · fila ${rowIndex + 1}`,
                        valorInicial: String(row[resolvedCellName] ?? ''),
                        detalle: calcGuardado,
                      })}
                      style={{
                        padding: '4px 7px',
                        background: calcGuardado ? '#0891b2' : '#ecfeff',
                        color: calcGuardado ? 'white' : '#0e7490',
                        border: `1px solid ${calcGuardado ? '#0891b2' : '#a5f3fc'}`,
                        borderRadius: '6px',
                        cursor: 'pointer', fontSize: '13px', fontWeight: 700, flexShrink: 0, lineHeight: 1,
                      }}
                    >{calcGuardado ? 'Σ' : '+'}</button>
                  );
                })()}
                {col.unit && <span style={{ fontSize: '0.72rem', color: '#6b7280', whiteSpace: 'nowrap', fontWeight: 500 }}>{col.unit}</span>}
              </div>

              {/* ➖ Saldo proyectado: solo en la columna que descuenta inventario */}
              {(() => {
                const tablaCfg = selectedTemplate?.bodyElements?.[elementIndex] || element;
                if (!tablaCfg?.descuentaInventario) return null;
                if ((tablaCfg.descuentaCantidadCol || '') !== (col.label || '')) return null;

                const { numeroLote, lote, columna: loteColLabel } = resolverLoteDeFila(invLotes, tablaCfg, row);
                if (!numeroLote) return null;

                if (!lote) {
                  // En las tablas con «solo el lote de este formulario» el lote
                  // viene del propio formulario (MT-10 → MT-07) y es normal que
                  // todavía no esté dado de alta: no se avisa como error.
                  if (tablaCfg.loteSoloEncabezado) return null;
                  // Diagnóstico: casi siempre es que la columna de lote configurada
                  // apunta a otra columna (se lee la cantidad, un código, etc.).
                  const pareceCantidad = /^\d+([.,]\d+)?$/.test(numeroLote) && Number(numeroLote) < 10000;
                  return (
                    <div style={{ marginTop: '3px', fontSize: '10.5px', color: '#b45309', fontWeight: 600, lineHeight: 1.5 }}>
                      ⚠️ "{numeroLote}" (columna <em>{loteColLabel || '—'}</em>) no existe en el Inventario
                      de Lotes — esta fila no se descontará.
                      {pareceCantidad && (
                        <div style={{ color: '#b91c1c' }}>
                          Parece un número de cantidad, no un lote: revisá en la plantilla
                          «Columna con el número de lote».
                        </div>
                      )}
                    </div>
                  );
                }

                const aNumero = (v) => {
                  const n = Number(String(v ?? '').replace(',', '.'));
                  return Number.isFinite(n) ? n : 0;
                };
                const cantidad = aNumero(row[resolvedCellName]);
                // Otras filas de ESTA tabla que consumen el mismo lote también bajan el saldo
                const otrasFilas = (allRowsForTable || []).reduce((acc, r, ri) => {
                  if (ri === rowIndex || r?._deleted) return acc;
                  const otro = resolverLoteDeFila(invLotes, tablaCfg, r).numeroLote;
                  return otro === numeroLote ? acc + aNumero(leerCelda(r, col.label)) : acc;
                }, 0);

                const saldo = saldoDe(lote);
                const restante = Number((saldo - otrasFilas - cantidad).toFixed(2));
                const excede = restante < -0.0001;

                if (cantidad <= 0) {
                  return (
                    <div style={{ marginTop: '3px', fontSize: '10.5px', color: '#1d4ed8', fontWeight: 600, lineHeight: 1.5 }}>
                      ⚖️ Hay {(saldo - otrasFilas).toFixed(2)} Lbs del lote {numeroLote}
                      {otrasFilas > 0 && (
                        <span style={{ fontWeight: 500 }}> (ya comprometidas {otrasFilas.toFixed(2)} Lbs en otras filas)</span>
                      )}
                    </div>
                  );
                }
                return (
                  <div style={{
                    marginTop: '3px', fontSize: '10.5px', fontWeight: 700,
                    color: excede ? '#b91c1c' : '#15803d',
                    background: excede ? '#fee2e2' : 'transparent',
                    border: excede ? '1px solid #fca5a5' : 'none',
                    borderRadius: '4px', padding: excede ? '2px 5px' : 0,
                  }}>
                    {excede ? (
                      `⛔ Saldo insuficiente: hay ${(saldo - otrasFilas).toFixed(2)} Lbs del lote ${numeroLote} y se piden ${cantidad.toFixed(2)} Lbs`
                    ) : (
                      <>
                        ⚖️ Hay <strong>{saldo.toFixed(2)}</strong> → quedarán{' '}
                        <strong>{restante.toFixed(2)}</strong> Lbs al guardar
                        <div style={{ fontWeight: 500, color: '#166534' }}>
                          Lote {numeroLote} · −{cantidad.toFixed(2)} Lbs esta fila
                          {otrasFilas > 0 && ` · −${otrasFilas.toFixed(2)} Lbs otras filas`}
                        </div>
                      </>
                    )}
                  </div>
                );
              })()}

              {/* 💡 Sugerencias por recepción: una por cabId, filtradas por lo que se escribe */}
              {isApiCodigoTrigger && !row[resolvedCellName] && loadedIds.length > 0 && (
                <div style={{ marginTop: '3px', display: 'flex', flexWrap: 'wrap', gap: '3px' }}>
                  {loadedIds.map(lid => {
                    const lidCodes = perCabIdCodes[lid] || [];
                    // Candidato: primer código de esta recepción que cumpla:
                    // 1. No estar ya en la tabla
                    // 2. Si hay texto escrito → contener ese texto
                    const candidate = lidCodes.find(c =>
                      !codesInTable.has(c) &&
                      (typedForChips === '' || c.toLowerCase().includes(typedForChips))
                    );
                    if (!candidate) return null;
                    return (
                      <button
                        key={lid}
                        type="button"
                        title={`Usar ${candidate} (recepción ID ${lid})`}
                        onClick={() => {
                          handleTableFieldChangeWithAutoSave(elementIndex, rowIndex, resolvedCellName, candidate);
                          handleApiPorCodigoLookup(elementIndex, rowIndex, candidate, tableTemplateForApiCodigo);
                          const afterNext = getNextSequenceCode([candidate]);
                          if (afterNext) setNextDetCodigoByTable(prev => ({ ...prev, [elementIndex]: afterNext }));
                        }}
                        style={{
                          fontSize: '10px', color: '#7c3aed', background: '#ede9fe',
                          border: '1px solid #c4b5fd', borderRadius: '4px',
                          padding: '2px 8px', cursor: 'pointer', whiteSpace: 'nowrap',
                          fontWeight: 600
                        }}
                      >
                        💡 {candidate}
                      </button>
                    );
                  }).filter(Boolean)}
                  {/* Fallback: sugerencia secuencial si no hay pool por recepción todavía */}
                  {loadedIds.every(lid => !(perCabIdCodes[lid] || []).length) && nextSuggestedCode && (
                    <button
                      type="button"
                      title={`Usar siguiente código en secuencia: ${nextSuggestedCode}`}
                      onClick={() => {
                        handleTableFieldChangeWithAutoSave(elementIndex, rowIndex, resolvedCellName, nextSuggestedCode);
                        handleApiPorCodigoLookup(elementIndex, rowIndex, nextSuggestedCode, tableTemplateForApiCodigo);
                        const afterNext = getNextSequenceCode([nextSuggestedCode]);
                        if (afterNext) setNextDetCodigoByTable(prev => ({ ...prev, [elementIndex]: afterNext }));
                      }}
                      style={{
                        fontSize: '10px', color: '#0284c7', background: '#e0f2fe',
                        border: '1px solid #7dd3fc', borderRadius: '4px',
                        padding: '2px 8px', cursor: 'pointer', whiteSpace: 'nowrap'
                      }}
                    >
                      💡 {nextSuggestedCode}
                    </button>
                  )}
                </div>
              )}
              {/* Sugerencia secuencial cuando no hay recepciones registradas aún */}
              {isApiCodigoTrigger && !row[resolvedCellName] && loadedIds.length === 0 && nextSuggestedCode && (
                <div style={{ marginTop: '3px' }}>
                  <button
                    type="button"
                    title={`Usar siguiente código en secuencia: ${nextSuggestedCode}`}
                    onClick={() => {
                      handleTableFieldChangeWithAutoSave(elementIndex, rowIndex, resolvedCellName, nextSuggestedCode);
                      handleApiPorCodigoLookup(elementIndex, rowIndex, nextSuggestedCode, tableTemplateForApiCodigo);
                      const afterNext = getNextSequenceCode([nextSuggestedCode]);
                      if (afterNext) setNextDetCodigoByTable(prev => ({ ...prev, [elementIndex]: afterNext }));
                    }}
                    style={{
                      fontSize: '10px', color: '#0284c7', background: '#e0f2fe',
                      border: '1px solid #7dd3fc', borderRadius: '4px',
                      padding: '2px 8px', cursor: 'pointer', whiteSpace: 'nowrap'
                    }}
                  >
                    💡 {nextSuggestedCode}
                  </button>
                </div>
              )}
            </td>
          );
        })}
        
        {selectedTemplate && isTrazaEnabled(selectedTemplate.templateID) && (() => {
          const trazaRow = tableTrazaData?.[elementIndex]?.[capturedRowIndex] || {};
          return (
            <>
              <td style={{ padding: '2px 4px', minWidth: '110px' }}>
                <select
                  value={trazaRow._clasificacion || ''}
                  onChange={e => handleTableTrazaChange(elementIndex, capturedRowIndex, '_clasificacion', e.target.value)}
                  style={{ width: '100%', fontSize: '0.78rem', padding: '3px 4px', border: '1px solid #6ee7b7', borderRadius: '4px', background: '#f0fdf4' }}
                >
                  <option value="">--</option>
                  <option>Cabeza</option>
                  <option>Cola</option>
                  <option>Filete</option>
                  <option>Piel</option>
                  <option>Recorte</option>
                  <option>Merma</option>
                  <option>Otro</option>
                </select>
              </td>
              <td style={{ padding: '2px 4px', minWidth: '110px' }}>
                <input
                  value={trazaRow._producto || ''}
                  onChange={e => handleTableTrazaChange(elementIndex, capturedRowIndex, '_producto', e.target.value)}
                  placeholder="Producto..."
                  style={{ width: '100%', fontSize: '0.78rem', padding: '3px 4px', border: '1px solid #6ee7b7', borderRadius: '4px', background: '#f0fdf4' }}
                />
              </td>
              <td style={{ padding: '2px 4px', minWidth: '110px' }}>
                <input
                  value={trazaRow._nuevoLote || ''}
                  onChange={e => handleTableTrazaChange(elementIndex, capturedRowIndex, '_nuevoLote', e.target.value)}
                  placeholder="Nº lote..."
                  style={{ width: '100%', fontSize: '0.78rem', padding: '3px 4px', border: '1px solid #6ee7b7', borderRadius: '4px', background: '#f0fdf4' }}
                />
              </td>
            </>
          );
        })()}
        {(() => {
          const delRowIndex = capturedRowIndex;
          const oculta = !!row._hiddenRow;

          // 🧰 Las acciones de la fila van en un solo desplegable: tres botones
          //    sueltos se apilaban en la columna angosta y estiraban el alto de
          //    toda la fila. Se elige la acción y el desplegable vuelve a "⋮".
          const ejecutarAccion = (accion) => {
            if (accion === 'limpiar') {
              clearRowContent(elementIndex, delRowIndex);
              return;
            }
            if (accion === 'ocultar') {
              toggleHiddenRow(elementIndex, delRowIndex, !oculta);
              return;
            }
            if (accion === 'eliminar') {
              const totalRows = (currentElementData.data || []).filter(r => !r?._deleted).length;
              let msg = `¿Eliminar la fila ${displayNum}?`;
              if (totalRows - 1 <= 0) {
                msg += '\n\n⚠️ ¡ATENCIÓN! Esto eliminará TODAS las filas. Puedes restaurarlas con el botón "🔄 Restaurar Filas".';
              }
              if (window.confirm(msg)) removeTableRow(elementIndex, delRowIndex);
            }
          };

          return (
            <td style={{ textAlign: 'center', whiteSpace: 'nowrap', verticalAlign: 'middle', position: 'sticky', right: 0, background: (rowIndex % 2 === 0) ? 'white' : '#f9fafb', zIndex: 2, boxShadow: '-2px 0 4px rgba(0,0,0,0.1)', padding: '2px 4px' }}>
              <select
                value=""
                onChange={(e) => { const v = e.target.value; e.target.value = ''; if (v) ejecutarAccion(v); }}
                title={oculta
                  ? 'Fila oculta en Ver/PDF/Excel — acciones de la fila'
                  : 'Acciones de la fila (limpiar, ocultar, eliminar)'}
                style={{
                  width: '46px', padding: '2px', fontSize: '0.8rem', textAlign: 'center',
                  border: `1px solid ${oculta ? '#dc2626' : '#cbd5e1'}`, borderRadius: '4px',
                  background: oculta ? '#fee2e2' : 'white',
                  color: oculta ? '#b91c1c' : '#334155',
                  cursor: 'pointer', lineHeight: 1.2,
                }}
              >
                <option value="">{oculta ? '🚫' : '⋮'}</option>
                <option value="limpiar">🧹 Limpiar contenido</option>
                <option value="ocultar">
                  {oculta ? '👁️ Mostrar en Ver/PDF/Excel' : '🚫 Ocultar en Ver/PDF/Excel'}
                </option>
                <option value="eliminar">🗑️ Eliminar fila</option>
              </select>
            </td>
          );
        })()}
      </tr>
    );
  });
  })()}
</tbody>

{/* 📊 FILA DE TOTALES POR COLUMNA */}
{(() => {
  const templateCols = element.columns || [];
  const isTemplateAutoSum = selectedTemplate?.autoSumColumns === true || selectedTemplate?.AutoSumColumns === true;
  
  // Mostrar la fila de totales SOLAMENTE si hay al menos una columna que deba sumarse.
  // Una columna se suma si includeInSum es explícitamente true, 
  // o si (no es explícitamente false AND autoSumColumns está activado a nivel plantilla).
  const hasIncludedColumn = templateCols.some(c => 
    c.includeInSum === true || (isTemplateAutoSum && c.includeInSum !== false)
  );

  if (!hasIncludedColumn) return null;

  const rows = (currentElementData.data || []).filter(r => !r?._deleted);
  if (rows.length === 0) return null;

  // Obtener el mapeo de nombres de columnas
  const colNameMap = element._columnNameMap || new Map();

  return (
    <tfoot>
      <tr style={{ backgroundColor: '#eef2ff', fontWeight: 'bold', borderTop: '3px solid #6366f1' }}>
        <td style={{ textAlign: 'center', color: '#4338ca', fontWeight: '800', fontSize: '0.9em', padding: '8px 4px' }}>Σ</td>
        {templateCols.map((col, colIndex) => {
          const cellName = colNameMap.get(colIndex) || col.label || col.header || col.id || `col_${colIndex}`;
          const colLabel = (col.label || col.header || '').toUpperCase();
          const colType = (col.type || '').toLowerCase();

          // Si está explícitamente excluido → siempre mostrar —
          if (col.includeInSum === false) {
            return <td key={`total-${colIndex}`} style={{ padding: '8px 4px', textAlign: 'center', color: '#6b7280', fontSize: '0.8em' }}>—</td>;
          }

          // 🚫 NUNCA sumar identificadores o variables no sumativas por defecto
          if (
            colLabel.includes('LOTE') || colLabel.includes('BATCH') ||
            colLabel.includes('GLASEO') || colLabel.includes('CAPACIDAD') ||
            colLabel.includes('TEMPERATURA') || colLabel.includes('TEMP')
          ) {
            return <td key={`total-${colIndex}`} style={{ padding: '8px 4px', textAlign: 'center', color: '#6b7280', fontSize: '0.8em' }}>—</td>;
          }

          // Tipos de columna no numéricos: omitir SOLO si están explícitamente excluidos
          // (undefined y true = incluido; false = excluido)
          const tiposNoNumericos = ['select', 'multiselect', 'date', 'time', 'datetime', 'signature', 'image', 'checkbox', 'radio', 'label', 'nota'];
          if (tiposNoNumericos.includes(colType)) {
            return <td key={`total-${colIndex}`} style={{ padding: '8px 4px', textAlign: 'center', color: '#6b7280', fontSize: '0.8em' }}>—</td>;
          }

          // Solo sumar si es una columna numérica conocida o si fue forzada con includeInSum === true
          const isNumericCol = col.includeInSum === true ||
            colType === 'number' || colType === 'calculated' || colType === 'formula' || col.formula ||
            colLabel.includes('PESO') || colLabel.includes('TOTAL') || colLabel.includes('CANTIDAD') ||
            colLabel.includes('VOLUMEN');

          if (!isNumericCol && col.includeInSum !== true) {
            return <td key={`total-${colIndex}`} style={{ padding: '8px 4px', textAlign: 'center', color: '#6b7280', fontSize: '0.8em' }}>—</td>;
          }

          // Sumar todos los valores de esta columna
          let columnTotal = 0;
          let hasValues = false;

          // Para columnas TOTAL en formularios 15 Tinas, recalcular desde los PESO de cada fila
          const tId = Number(selectedTemplate?.TemplateID || selectedTemplate?.id);
          const tName = (selectedTemplate?.nombre || '').toUpperCase();
          const esFormulario15Tinas = tId === 38 || tName.includes('15 TINAS');
          const esColumnaTotal = colLabel.includes('TOTAL');

          if (esFormulario15Tinas && esColumnaTotal) {
            rows.forEach(row => {
              let sumaFila = 0;
              Object.keys(row).forEach(key => {
                const keyUpper = key.toUpperCase();
                if (keyUpper.includes('PESO') && !keyUpper.includes('TOTAL')) {
                  const val = parseFloat(row[key]);
                  if (!isNaN(val)) sumaFila += val;
                }
              });
              columnTotal += sumaFila;
              if (sumaFila > 0) hasValues = true;
            });
          } else if (col.type === 'calculated' && col.formula) {
            // Para columnas con fórmula, recalcular
            rows.forEach((row, ri) => {
              const val = parseFloat(calcularFormulaDinamica(col.formula, row, rows, ri));
              if (!isNaN(val)) {
                columnTotal += val;
                hasValues = true;
              }
            });
          } else {
            // Columna normal: sumar directamente los valores del row
            // Intentar también por apiCodigo como fallback si el label no encuentra nada
            rows.forEach(row => {
              let rawVal = row[cellName];
              if ((rawVal === undefined || rawVal === null || rawVal === '') && col.apiCodigo) {
                rawVal = row[col.apiCodigo];
              }
              const val = parseFloat(rawVal);
              if (!isNaN(val)) {
                columnTotal += val;
                hasValues = true;
              }
            });
          }

          return (
            <td key={`total-${colIndex}`} style={{
              padding: '8px 4px',
              textAlign: 'right',
              fontWeight: 'bold',
              fontSize: '1.05em',
              color: hasValues ? '#4338ca' : '#9ca3af',
              backgroundColor: hasValues ? '#e0e7ff' : 'transparent'
            }}>
              {hasValues ? columnTotal.toFixed(2) : '—'}
            </td>
          );
        })}
        <td style={{ textAlign: 'center', color: '#4338ca', fontSize: '0.75em', padding: '8px 4px' }}>TOTALES</td>
      </tr>
    </tfoot>
  );
})()}

                  </table>

                  {/* 📦 IMPACTO EN EL INVENTARIO: saldo de hoy → saldo proyectado, por lote */}
                  {(() => {
                    const tablaCfg = selectedTemplate?.bodyElements?.[elementIndex] || element;
                    if (!tablaCfg?.descuentaInventario) return null;
                    const cantCol = tablaCfg.descuentaCantidadCol;
                    if (!cantCol) return null;

                    const filas = (currentElementData?.data || []).filter(r => !r?._deleted);
                    if (filas.length === 0) return null;

                    const aNumero = (v) => {
                      const n = Number(String(v ?? '').replace(',', '.'));
                      return Number.isFinite(n) ? n : 0;
                    };

                    // Varias filas pueden consumir el mismo lote: se acumulan.
                    const porLote = new Map();
                    filas.forEach(r => {
                      const { numeroLote, lote } = resolverLoteDeFila(invLotes, tablaCfg, r);
                      if (!numeroLote) return;
                      const cant = aNumero(leerCelda(r, cantCol));
                      const acc = porLote.get(numeroLote) || { lote, pedido: 0 };
                      if (cant > 0) acc.pedido += cant;
                      porLote.set(numeroLote, acc);
                    });
                    if (porLote.size === 0) return null;

                    const items = [...porLote.entries()].map(([numeroLote, info]) => {
                      const saldo = info.lote ? saldoDe(info.lote) : null;
                      // ¿El lote existe pero separado por producto? El MT-10 con
                      // columna de producto crea "22W292125-<producto>" en vez de
                      // "22W292125", y entonces el descuento no encuentra el lote.
                      // Se detecta para poder decir qué hacer en vez de "no tiene".
                      const hijos = invLotes.filter(l => {
                        const n = String(l.numeroLote || l.lote || '').toUpperCase();
                        return n.startsWith(String(numeroLote).toUpperCase() + '-');
                      });
                      return {
                        numeroLote,
                        existe: !!info.lote,
                        saldo,
                        pedido: Number(info.pedido.toFixed(2)),
                        restante: saldo === null ? null : Number((saldo - info.pedido).toFixed(2)),
                        hijos: hijos.map(h => h.numeroLote || h.lote),
                        hijosSaldo: hijos.reduce((n, h) => n + saldoDe(h), 0),
                      };
                    });
                    const hayProblema = items.some(i =>
                      (i.existe ? false : !tablaCfg.loteSoloEncabezado)
                      || (i.restante !== null && i.restante < -0.0001));

                    return (
                      <div style={{
                        marginTop: '10px',
                        background: hayProblema ? '#fef2f2' : '#f0fdf4',
                        border: `1.5px solid ${hayProblema ? '#fca5a5' : '#86efac'}`,
                        borderRadius: '10px',
                        padding: '10px 12px',
                      }}>
                        <div style={{ fontSize: '12px', fontWeight: 700, color: hayProblema ? '#991b1b' : '#166534', marginBottom: '6px' }}>
                          📦 Impacto en el Inventario de Lotes al guardar
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {items.map(i => (
                            <div key={i.numeroLote} style={{ fontSize: '11.5px', display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'baseline' }}>
                              <strong style={{ color: '#0f172a', minWidth: '130px' }}>{i.numeroLote}</strong>
                              {!i.existe ? (
                                !tablaCfg.loteSoloEncabezado ? (
                                  <span style={{ color: '#b45309', fontWeight: 600 }}>
                                    no está en el inventario — no se descontará
                                  </span>
                                ) : i.hijos.length > 0 ? (
                                  <span style={{ color: '#b45309', fontWeight: 600, lineHeight: 1.6 }}>
                                    está registrado por producto ({i.hijos.slice(0, 2).join(', ')}
                                    {i.hijos.length > 2 ? '…' : ''} · {i.hijosSaldo.toFixed(2)} Lbs en total),
                                    no con este número. En la plantilla del MT-10 tildá
                                    <strong> «🔗 Un solo lote por número»</strong> y volvé a guardar el MT-10.
                                  </span>
                                ) : (
                                  <span style={{ color: '#475569' }}>
                                    todavía no está en el inventario — el movimiento queda anotado y
                                    se descuenta cuando el lote se dé de alta
                                  </span>
                                )
                              ) : (
                                <>
                                  <span style={{ color: '#475569' }}>
                                    hay <strong>{i.saldo.toFixed(2)}</strong> Lbs
                                  </span>
                                  <span style={{ color: '#475569' }}>− {i.pedido.toFixed(2)} Lbs</span>
                                  <span style={{
                                    fontWeight: 700,
                                    color: i.restante < -0.0001 ? '#b91c1c' : '#15803d',
                                  }}>
                                    → {i.restante < -0.0001
                                      ? `faltan ${Math.abs(i.restante).toFixed(2)} Lbs`
                                      : `quedarán ${i.restante.toFixed(2)} Lbs`}
                                  </span>
                                </>
                              )}
                            </div>
                          ))}
                        </div>
                        <div style={{ fontSize: '10.5px', color: '#64748b', marginTop: '6px' }}>
                          Proyección sobre el saldo de ahora. Si este formulario ya se guardó antes,
                          al volver a guardar solo se aplica la diferencia — nunca se descuenta dos veces.
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </AccordionSection>
            );
          }

          // Renderizar tinas (Control de Tinas)
          if (element.type === 'tinas') {
            const config = element.config || {};
            const groups = config.groups || [];
            const fields = config.fields || [];
            const cycles = config.cycles || 3;
            const tinasData = currentElementData?.data || {};

            // Build flat list of all tinas with group info
            const allTinas = groups.flatMap((g, gIdx) =>
              Array.from({ length: g.count }, (_, tIdx) => ({
                key: `g${gIdx}_t${tIdx}`,
                label: (g.labels || [])[tIdx] || `TINA ${tIdx + 1}`,
                groupName: g.name || `Grupo ${gIdx + 1}`,
                groupIdx: gIdx,
              }))
            );
            const totalTinas = allTinas.length;

            const handleTinaFieldChange = (tinaKey, cycleIdx, fieldLabel, value) => {
              setBodyData(prev => {
                const newBodyData = [...prev];
                const elData = { ...newBodyData[elementIndex] };
                const newTinasData = { ...elData.data };
                const newTinaData = { ...newTinasData[tinaKey] };
                const newCycleData = { ...(newTinaData[cycleIdx] || {}) };
                newCycleData[fieldLabel] = value;
                if (fieldLabel === 'SE CAMBIA AGUA' && value === 'SI' && !newCycleData['HORA']) {
                  const now = new Date();
                  const hours = String(now.getHours()).padStart(2, '0');
                  const mins = String(now.getMinutes()).padStart(2, '0');
                  newCycleData['HORA'] = `${hours}:${mins}`;
                }
                newTinaData[cycleIdx] = newCycleData;
                newTinasData[tinaKey] = newTinaData;
                elData.data = newTinasData;
                newBodyData[elementIndex] = elData;
                return newBodyData;
              });
              setHasUnsavedChanges(true);
            };

            return (
              <AccordionSection
                key={element.id}
                title={element.title || 'Control de Tinas'}
                icon="🧊"
                badge={`${totalTinas} tinas × ${cycles} ciclos`}
                isExpanded={expandedSections[`body_${elementIndex}`] !== false}
                onToggle={() => toggleBodySection(elementIndex)}
              >
                {/* 👁️ TOGGLE VISIBILIDAD */}
                <div style={{ padding: '8px 12px', background: currentElementData._isHidden ? '#fee2e2' : '#f0fdf4', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', borderTopLeftRadius: '6px', borderTopRightRadius: '6px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', color: currentElementData._isHidden ? '#dc2626' : '#16a34a' }}>
                    <input 
                      type="checkbox" 
                      checked={!currentElementData._isHidden} 
                      onChange={(e) => {
                        setBodyData(prev => {
                          const newBodyData = [...prev];
                          const elData = { ...newBodyData[elementIndex] };
                          elData._isHidden = !e.target.checked;
                          newBodyData[elementIndex] = elData;
                          return newBodyData;
                        });
                        setHasUnsavedChanges(true);
                      }} 
                    />
                    {currentElementData._isHidden ? '🚫 Tabla Oculta (No se mostrará en PDF/Excel/Ver)' : '👁️ Tabla Visible (Incluida en Reportes)'}
                  </label>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '4px' }}>
                  <button type="button"
                    onClick={() => setExpandedTables(p => ({ ...p, [elementIndex]: !p[elementIndex] }))}
                    className="btn-add-row"
                    style={{ background: expandedTables[elementIndex] ? 'linear-gradient(135deg, #64748b, #475569)' : 'linear-gradient(135deg, #0ea5e9, #0284c7)', fontSize: '11px' }}
                    title="Mostrar la tabla completa o volver al tamaño normal">
                    {expandedTables[elementIndex] ? '🗕 Contraer tabla' : '⛶ Expandir tabla'}
                  </button>
                </div>
                <div style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: expandedTables[elementIndex] ? 'none' : '60vh', WebkitOverflowScrolling: 'touch', position: 'relative', resize: 'vertical' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', minWidth: `${totalTinas * 200}px` }}>
                    <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
                      {/* Group headers row */}
                      <tr>
                        {groups.map((g, gIdx) => (
                          <th key={gIdx} colSpan={g.count} style={{
                            background: '#035b8d', color: 'white', padding: '8px 6px',
                            border: '1px solid #024a73', textAlign: 'center', fontWeight: 700, fontSize: '12px'
                          }}>
                            {g.name && g.name.includes('___') ? (
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
                                <input
                                  type="text"
                                  value={tinasData[`g${gIdx}_customName`] || ''}
                                  onChange={(e) => {
                                    setBodyData(prev => {
                                      const newBodyData = [...prev];
                                      const elData = { ...newBodyData[elementIndex] };
                                      const newTinasData = { ...elData.data };
                                      newTinasData[`g${gIdx}_customName`] = e.target.value;
                                      elData.data = newTinasData;
                                      newBodyData[elementIndex] = elData;
                                      return newBodyData;
                                    });
                                    setHasUnsavedChanges(true);
                                  }}
                                  style={{
                                    width: '35px', padding: '2px 4px', fontSize: '11px',
                                    textAlign: 'center', border: '1px solid #0ea5e9', borderRadius: '4px',
                                    color: '#000', background: '#fff'
                                  }}
                                  placeholder="#"
                                />
                                <span>{g.name.replace('___', '').trim()}</span>
                              </div>
                            ) : (
                              g.name
                            )}
                            {g.subtitle && (
                              <div style={{ fontSize: '10px', fontWeight: 400, opacity: 0.85, marginTop: '4px', whiteSpace: 'pre-wrap' }}>
                                {g.subtitle.split(/(___SELECT_CLORO_PEROX___|___SELECT_ANTES_DESPUES___|___INPUT___)/).map((part, idx) => {
                                  if (part === '___SELECT_CLORO_PEROX___') {
                                    return (
                                      <select
                                        key={idx}
                                        value={tinasData[`g${gIdx}_subtitle`] || ''}
                                        onChange={(e) => {
                                          setBodyData(prev => {
                                            const newBodyData = [...prev];
                                            const elData = { ...newBodyData[elementIndex] };
                                            const newTinasData = { ...elData.data };
                                            newTinasData[`g${gIdx}_subtitle`] = e.target.value;
                                            elData.data = newTinasData;
                                            newBodyData[elementIndex] = elData;
                                            return newBodyData;
                                          });
                                          setHasUnsavedChanges(true);
                                        }}
                                        style={{ color: '#000', padding: '2px', borderRadius: '4px', border: '1px solid #ccc', background: 'white', margin: '0 4px', fontSize: '10px' }}
                                      >
                                        <option value="">(Químico)</option>
                                        <option value="CLORO">CLORO</option>
                                        <option value="PEROXIACÉTICO">PEROXIACÉTICO</option>
                                      </select>
                                    );
                                  }
                                  if (part === '___SELECT_ANTES_DESPUES___') {
                                    return (
                                      <select
                                        key={idx}
                                        value={tinasData[`g${gIdx}_subtitle_antes`] || ''}
                                        onChange={(e) => {
                                          setBodyData(prev => {
                                            const newBodyData = [...prev];
                                            const elData = { ...newBodyData[elementIndex] };
                                            const newTinasData = { ...elData.data };
                                            newTinasData[`g${gIdx}_subtitle_antes`] = e.target.value;
                                            elData.data = newTinasData;
                                            newBodyData[elementIndex] = elData;
                                            return newBodyData;
                                          });
                                          setHasUnsavedChanges(true);
                                        }}
                                        style={{ color: '#000', padding: '2px', borderRadius: '4px', border: '1px solid #ccc', background: 'white', margin: '0 4px', fontSize: '10px' }}
                                      >
                                        <option value="">(Antes / Después)</option>
                                        <option value="DESPUÉS DE:">DESPUÉS DE:</option>
                                        <option value="ANTES DE:">ANTES DE:</option>
                                      </select>
                                    );
                                  }
                                  if (part === '___INPUT___') {
                                    return (
                                      <input
                                        key={idx}
                                        type="text"
                                        value={tinasData[`g${gIdx}_subtitle_input`] || ''}
                                        onChange={(e) => {
                                          setBodyData(prev => {
                                            const newBodyData = [...prev];
                                            const elData = { ...newBodyData[elementIndex] };
                                            const newTinasData = { ...elData.data };
                                            newTinasData[`g${gIdx}_subtitle_input`] = e.target.value;
                                            elData.data = newTinasData;
                                            newBodyData[elementIndex] = elData;
                                            return newBodyData;
                                          });
                                          setHasUnsavedChanges(true);
                                        }}
                                        style={{ color: '#000', padding: '2px 4px', borderRadius: '4px', border: '1px solid #ccc', background: 'white', margin: '0 4px', fontSize: '10px', width: '100px' }}
                                        placeholder="Escribir..."
                                      />
                                    );
                                  }
                                  return <span key={idx}>{part}</span>;
                                })}
                              </div>
                            )}
                          </th>
                        ))}
                      </tr>
                      {/* Individual tina labels */}
                      <tr>
                        {allTinas.map((tina) => (
                          <th key={tina.key} style={{
                            background: '#0284c7', color: 'white', padding: '6px 4px',
                            border: '1px solid #024a73', textAlign: 'center', fontSize: '11px', fontWeight: 600
                          }}>
                            {tina.label.includes('___') ? (
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
                                <input
                                  type="text"
                                  value={tinasData[tina.key]?._customLabel || ''}
                                  onChange={(e) => {
                                    setBodyData(prev => {
                                      const newBodyData = [...prev];
                                      const elData = { ...newBodyData[elementIndex] };
                                      const newTinasData = { ...elData.data };
                                      const newTinaData = { ...(newTinasData[tina.key] || {}) };
                                      newTinaData._customLabel = e.target.value;
                                      newTinasData[tina.key] = newTinaData;
                                      elData.data = newTinasData;
                                      newBodyData[elementIndex] = elData;
                                      return newBodyData;
                                    });
                                    setHasUnsavedChanges(true);
                                  }}
                                  style={{
                                    width: '35px', padding: '2px 4px', fontSize: '11px',
                                    textAlign: 'center', border: '1px solid #0ea5e9', borderRadius: '4px',
                                    color: '#000', background: '#fff'
                                  }}
                                  placeholder="#"
                                />
                                <span>{tina.label.replace('___', '').trim()}</span>
                              </div>
                            ) : (
                              tina.label
                            )}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: cycles }).map((_, cycleIdx) => (
                        <tr key={cycleIdx} style={{ borderBottom: '2px solid #cbd5e1' }}>
                          {allTinas.map((tina) => {
                            const cycleData = tinasData[tina.key]?.[cycleIdx] || {};
                            return (
                              <td key={`${tina.key}-${cycleIdx}`} style={{
                                border: '1px solid #e2e8f0', padding: '6px 8px', verticalAlign: 'top',
                                background: cycleIdx % 2 === 0 ? '#ffffff' : '#f8fafc'
                              }}>
                                {fields.map((field) => {
                                  const isMovil = (tina.groupName || tina.label || '').toUpperCase().includes('MOVIL') || 
                                                  (tina.groupName || tina.label || '').toUpperCase().includes('MÓVIL') || 
                                                  (tina.label || '').toUpperCase().includes('FILETEO');
                                  if (isMovil && ['Vol.', 'Resid. (I)', 'Dosif.'].includes(field.label)) {
                                    return null;
                                  }
                                  return (
                                    <div key={field.label} style={{ marginBottom: '6px' }}>
                                    <label style={{ fontSize: '10px', color: '#64748b', fontWeight: 600, display: 'block', marginBottom: '2px' }}>
                                      {field.label}{field.suffix ? ` (${field.suffix})` : ''}
                                    </label>
                                    {field.type === 'siNo' || field.type === 'radio' ? (
                                      <div style={{ display: 'flex', gap: '8px' }}>
                                        {(field.options || ['SI', 'NO']).map(opt => (
                                          <label key={opt} style={{ fontSize: '11px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '3px' }}>
                                            <input type="radio" name={`${element.id}-${tina.key}-${cycleIdx}-${field.label}`}
                                              checked={cycleData[field.label] === opt} onChange={() => handleTinaFieldChange(tina.key, cycleIdx, field.label, opt)}
                                            /> {opt}
                                          </label>
                                        ))}
                                      </div>
                                    ) : field.type === 'time' ? (
                                      <input type="time" value={cycleData[field.label] || ''}
                                        onChange={(e) => handleTinaFieldChange(tina.key, cycleIdx, field.label, e.target.value)}
                                        style={{ width: '100%', padding: '4px 6px', border: '1px solid #d1d5db', borderRadius: '4px', fontSize: '12px', boxSizing: 'border-box' }}
                                      />
                                    ) : field.type === 'number' ? (
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                        <input type="number" step="any" value={cycleData[field.label] || ''}
                                          onChange={(e) => handleTinaFieldChange(tina.key, cycleIdx, field.label, e.target.value)}
                                          style={{ flex: 1, padding: '4px 6px', border: '1px solid #d1d5db', borderRadius: '4px', fontSize: '12px', minWidth: 0 }}
                                        />
                                        {field.suffix && <span style={{ fontSize: '10px', color: '#94a3b8', whiteSpace: 'nowrap' }}>{field.suffix}</span>}
                                      </div>
                                    ) : (
                                      <input type="text" value={cycleData[field.label] || ''}
                                        onChange={(e) => handleTinaFieldChange(tina.key, cycleIdx, field.label, e.target.value)}
                                        style={{ width: '100%', padding: '4px 6px', border: '1px solid #d1d5db', borderRadius: '4px', fontSize: '12px', boxSizing: 'border-box' }}
                                      />
                                    )}
                                  </div>
                                );
                              })}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </AccordionSection>
            );
          }
          
          // Renderizar summary-section (TOTAL GENERAL)
          if (element.type === 'summary-section') {
            // Calcular el total sumando los valores de las fuentes especificadas
            const calculateSummary = () => {
              if (!element.calculation || !element.calculation.sources) return 0;
              
              let total = 0;
              element.calculation.sources.forEach(sourceName => {
                // Buscar el valor en los datos del body
                bodyData.forEach(bodyElement => {
                  if (bodyElement.type === 'table' && bodyElement.data) {
                    // Buscar en cada fila de la tabla
                    bodyElement.data.forEach(row => {
                      if (row[sourceName]) {
                        const value = parseFloat(row[sourceName]);
                        if (!isNaN(value)) {
                          total += value;
                        }
                      }
                    });
                  }
                });
              });
              
              return total;
            };
            
            const summaryValue = calculateSummary();
            const formattedValue = element.calculation?.format === '0.00' 
              ? summaryValue.toFixed(2) 
              : summaryValue;
            const unit = element.calculation?.unit || '';
            
            return (
              <div key={element.id} className="summary-section total-general">
                <h3>{element.title || '📊 Total General'}</h3>
                <div className="total-value">
                  <span className="total-number">{formattedValue}</span>
                  <span className="total-unit">{unit}</span>
                </div>
              </div>
            );
          }
          
          // Renderizar lote entrante (sección del cuerpo)
          if (element.type === 'lote_entrante') {
            const DEFAULT_LE = [
              { key: 'lote',          label: 'Lote',             activo: true },
              { key: 'proceso',       label: 'Proceso Entrante', activo: true },
              { key: 'clasificacion', label: 'Clasificación',    activo: true },
              { key: 'tipoProducto',  label: 'Tipo de Producto', activo: true },
              { key: 'producto',      label: 'Producto',         activo: true },
            ];
            const campos = (element.campos || DEFAULT_LE).filter(c => c.activo !== false);
            const rawData = currentElementData?.data;
            // Soporta formato antiguo (objeto) y nuevo (array)
            const entries = Array.isArray(rawData) ? rawData : (typeof rawData === 'object' && rawData !== null ? [rawData] : [{}]);
            const usaApi = element.usaApi === true;

            const updateEntry = (entryIdx, key, value) => {
              setBodyData(prev => {
                const bd = [...prev];
                const ed = { ...bd[elementIndex] };
                const newEntries = Array.isArray(ed.data) ? [...ed.data] : [ed.data || {}];
                newEntries[entryIdx] = { ...newEntries[entryIdx], [key]: value };
                ed.data = newEntries;
                bd[elementIndex] = ed;
                return bd;
              });
              setHasUnsavedChanges(true);
            };
            const addEntry = () => {
              const emptyEntry = {};
              campos.forEach(c => { emptyEntry[c.key] = ''; });
              setBodyData(prev => {
                const bd = [...prev];
                const ed = { ...bd[elementIndex] };
                ed.data = [...entries, emptyEntry];
                bd[elementIndex] = ed;
                return bd;
              });
              setHasUnsavedChanges(true);
            };
            const removeEntry = (entryIdx) => {
              if (entries.length <= 1) return;
              setBodyData(prev => {
                const bd = [...prev];
                const ed = { ...bd[elementIndex] };
                ed.data = entries.filter((_, i) => i !== entryIdx);
                bd[elementIndex] = ed;
                return bd;
              });
              setHasUnsavedChanges(true);
            };

            return (
              <AccordionSection key={element.id} title={element.title || 'Datos de Lote Entrante'} icon="📦"
                isExpanded={expandedSections[`body_${elementIndex}`] !== false} onToggle={() => toggleBodySection(elementIndex)}
              >
                <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {usaApi && (
                    <div style={{ padding: '10px 14px', background: '#f0fdf4', borderRadius: '8px', border: '1px solid #86efac', fontSize: '13px', color: '#166534' }}>
                      📡 Datos completados automáticamente al seleccionar el lote desde el ERP.
                    </div>
                  )}
                  {entries.map((entryVals, entryIdx) => (
                    <div key={entryIdx} style={{ padding: '12px', background: '#f0fdf4', borderRadius: '8px', border: '1px solid #bbf7d0', position: 'relative' }}>
                      {entries.length > 1 && (
                        <button onClick={() => removeEntry(entryIdx)} style={{ position: 'absolute', top: '8px', right: '10px', background: 'transparent', border: 'none', color: '#dc2626', fontSize: '15px', cursor: 'pointer', fontWeight: 700 }} title="Eliminar entrada">✕</button>
                      )}
                      {entries.length > 1 && <div style={{ fontSize: '11px', fontWeight: 700, color: '#6b7280', marginBottom: '8px' }}>Lote #{entryIdx + 1}</div>}
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: '12px' }}>
                        {campos.map(campo => (
                          <div key={campo.key} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <label style={{ fontSize: '12px', fontWeight: 600, color: '#374151' }}>{campo.label}</label>
                            <input type="text" value={entryVals[campo.key] || ''} onChange={(e) => updateEntry(entryIdx, campo.key, e.target.value)}
                              placeholder={usaApi ? `Desde lote (${campo.label.toLowerCase()})...` : `Ingrese ${campo.label.toLowerCase()}`}
                              style={{ padding: '7px 10px', border: `1px solid ${usaApi ? '#86efac' : '#d1d5db'}`, borderRadius: '6px', fontSize: '13px',
                                background: 'white', color: '#111827', cursor: 'text',
                                fontWeight: entryVals[campo.key] ? 600 : 'normal' }}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                    <button onClick={addEntry} style={{ background: '#16a34a', color: 'white', border: 'none', borderRadius: '6px', padding: '7px 16px', fontSize: '13px', cursor: 'pointer', fontWeight: 600 }}>
                      ➕ Añadir Lote
                    </button>
                    <button
                      onClick={() => guardarLoteEnInventario(entries, campos, element.title || 'Lote Entrante')}
                      style={{ background: 'linear-gradient(135deg, #0369a1, #0284c7)', color: 'white', border: 'none', borderRadius: '6px', padding: '7px 16px', fontSize: '13px', cursor: 'pointer', fontWeight: 600 }}
                      title="Enviar los datos de este lote al Inventario de Lotes"
                    >
                      💾 Guardar en Inventario
                    </button>
                  </div>
                </div>
              </AccordionSection>
            );
          }

          return null;
        })}
        
        {/* FIRMAS CON ACORDEÓN - REQUIERE REVISAR DOCUMENTO ANTES DE FIRMAR */}
        {selectedTemplate.firmas?.length > 0 && (
          <AccordionSection
            className="seccion-firmas"
            title="Firmas y Aprobaciones"
            icon="✍️"
            badge={
              selectedTemplate.firmas.some(f => tieneFirma(firmasData[f?.puesto]))
                ? `${selectedTemplate.firmas.length} firmas`
                : `⚠️ obligatorio · ${selectedTemplate.firmas.length} firmas`
            }
            isExpanded={expandedSections.signatures}
            onToggle={() => toggleSection('signatures')}
          >
            <div className="signatures-grid">
                  {selectedTemplate.firmas.map((firma, index) => {
                    // 🔐 OBTENER USUARIO ACTUAL DE LA SESIÓN
                    const currentUser = authService.getCurrentUser();
                    
                    const nombreAsignado = firma.nombreCompleto || '';
                    const currentUserName = (currentUser?.nombre || currentUser?.username || '').toLowerCase().trim();

                    // Normaliza nombres para comparar sin que una tilde, mayúscula o espacio de más
                    // rompa el reconocimiento (ej. "José" vs "Jose", "Juan  Pérez" vs "Juan Perez").
                    const normNombre = (s) => (s || '')
                      .toString()
                      .normalize('NFD').replace(/[̀-ͯ]/g, '') // quita tildes
                      .toLowerCase()
                      .replace(/\s+/g, ' ')
                      .trim();
                    const currentUserNorm = normNombre(currentUser?.nombre || currentUser?.username || '');

                    // ¿Es el titular?
                    const isCurrentUserSlot = !!nombreAsignado && !!currentUserNorm &&
                      normNombre(nombreAsignado) === currentUserNorm;

                    // ¿Está en la lista de reemplazos definidos en la plantilla?
                    // El reemplazo es ÚNICAMENTE quien figura en esta lista.
                    const reemplazosDefinidos = (firma.reemplazos || []).filter(Boolean);
                    const esReemplazoDefinido = reemplazosDefinidos.some(
                      r => normNombre(r) === currentUserNorm
                    );

                    // Puede firmar: titular, reemplazo definido, o slot sin titular
                    const puedeFiremar = isCurrentUserSlot || esReemplazoDefinido || !nombreAsignado;

                    const nombreUsuarioActual = currentUser?.nombre || currentUser?.username || '';
                    const yaTieneFirma = !!(firmasData[firma.puesto]?.firma?.url || firmasData[firma.puesto]?.firma?.base64);

                    // 🔑 Opciones de firmante: SOLO el titular y los reemplazos DEFINIDOS
                    // en la plantilla. El reemplazo es únicamente quien figura en esa lista.
                    const opcionesFirmantesPin = [nombreAsignado, ...reemplazosDefinidos.filter(
                      r => normNombre(r) !== normNombre(nombreAsignado)
                    )].filter(Boolean);

                    // Firmante activo del slot. Prioridad:
                    // 1) lo elegido a mano en la lista desplegable
                    // 2) el reemplazo que está en sesión, SI el puesto todavía no está firmado
                    // 3) quien ya firmó (formulario en edición)
                    // 4) el titular
                    //
                    // 🔧 FIX: el paso 2 iba después del nombre ya guardado. Como el slot viene precargado
                    // con el titular desde la plantilla, la lista se quedaba siempre en el titular y el
                    // reemplazo tenía que cambiarla a mano; si no se acordaba, firmaba y el registro
                    // quedaba a nombre del titular. Ahora, mientras nadie haya firmado, la lista se
                    // posiciona sola en el usuario que está en sesión (sin dejar de ser modificable).
                    // Si el puesto YA tiene firma se respeta el nombre guardado, para no reescribir
                    // la firma de otra persona por el solo hecho de abrir el formulario.
                    const reemplazoDeLista = reemplazosDefinidos.find(r => normNombre(r) === currentUserNorm);
                    const nombreYaGuardado = firmasData[firma.puesto]?.nombre || '';
                    const nombreGuardadoValido = opcionesFirmantesPin.some(
                      o => normNombre(o) === normNombre(nombreYaGuardado)
                    ) ? nombreYaGuardado : '';
                    const firmantePinSeleccionado = pinFirmanteByPuesto[firma.puesto]
                      || (!yaTieneFirma ? reemplazoDeLista : '')
                      || nombreGuardadoValido || reemplazoDeLista || nombreAsignado;
                    const esPinReemplazo = !!firmantePinSeleccionado && !!nombreAsignado &&
                      normNombre(firmantePinSeleccionado) !== normNombre(nombreAsignado);
                    const pinReemplazoInfo = esPinReemplazo ? {
                      reemplazandoA: nombreAsignado,
                      cargoFirmante: firma.cargoReemplazos?.[firmantePinSeleccionado.toLowerCase().trim()] || ''
                    } : null;
                    // Alias usados en el flujo "firmar con mi PIN" (el firmante activo es quien pone el PIN)
                    const pinPropioReemplazoInfo = pinReemplazoInfo;

                    // Nombre a mostrar: el del firmante activo (titular o reemplazo elegido)
                    const nombreParaMostrar = esPinReemplazo
                      ? firmantePinSeleccionado
                      : (nombreYaGuardado || nombreAsignado || '');

                    // ¿Hay más de un firmante posible? Entonces se muestra la lista desplegable.
                    const tieneReemplazosDisponibles = opcionesFirmantesPin.length > 1;

                    // Firmantes autorizados de este puesto: contra ellos se prueba el PIN, de modo
                    // que cada uno pone el suyo sin tener que seleccionarse antes en la lista.
                    const contextoPinDelPuesto = {
                      candidatos: opcionesFirmantesPin,
                      titular: nombreAsignado,
                      cargoReemplazos: firma.cargoReemplazos
                    };

                    // Estilo del box
                    let boxBorder = '1px solid #e5e7eb';
                    let boxBackground = !nombreAsignado ? '#fff' : '#f9fafb';
                    if (isCurrentUserSlot) {
                      boxBorder = '2px solid #3b82f6'; boxBackground = '#eff6ff';
                    } else if (esReemplazoDefinido) {
                      boxBorder = '2px solid #f59e0b'; boxBackground = '#fffbeb';
                    } else if (nombreAsignado) {
                      boxBorder = '2px solid #fca5a5'; boxBackground = '#fef2f2';
                    }

                    return (
                      <div key={index} className="signature-box" style={{
                        border: boxBorder,
                        background: boxBackground,
                        position: 'relative'
                      }}>
                        {/* Badge indicador */}
                        {isCurrentUserSlot && (
                          <div style={{ 
                            position: 'absolute', top: '-10px', right: '10px', 
                            background: '#3b82f6', color: '#fff', padding: '2px 10px', 
                            borderRadius: '10px', fontSize: '11px', fontWeight: 'bold' 
                          }}>
                            👤 Tu firma
                          </div>
                        )}
                        {esReemplazoDefinido && !isCurrentUserSlot && (
                          <div style={{ 
                            position: 'absolute', top: '-10px', right: '10px', 
                            background: '#f59e0b', color: '#fff', padding: '2px 10px', 
                            borderRadius: '10px', fontSize: '11px', fontWeight: 'bold' 
                          }}>
                            🔄 Reemplazo autorizado
                          </div>
                        )}
                        {nombreAsignado && !isCurrentUserSlot && !esReemplazoDefinido && (
                          <div style={{ 
                            position: 'absolute', top: '-10px', right: '10px', 
                            background: '#ef4444', color: '#fff', padding: '2px 10px', 
                            borderRadius: '10px', fontSize: '11px', fontWeight: 'bold' 
                          }}>
                            🔒 Asignado a otro usuario
                          </div>
                        )}
                        
                        <h4>{firma.puesto}</h4>
                        
                        {/* Campos de texto: Nombre y Fecha */}
                        <div className="signature-fields">
                          <div className="form-field">
                            <label>
                              Nombre:
                              {esPinReemplazo
                                ? <span className="lock-hint" style={{fontSize: '11px', color: '#92400e', marginLeft: '5px'}}>🔄 Firmando como reemplazo</span>
                                : tieneReemplazosDisponibles
                                  ? <span className="lock-hint" style={{fontSize: '11px', color: '#4b5563', marginLeft: '5px'}}>🔄 Titular o reemplazo</span>
                                  : <span className="lock-hint" style={{fontSize: '11px', color: '#4b5563', marginLeft: '5px'}}>🔒 Definido en plantilla</span>
                              }
                            </label>
                            {/* 🔄 Lista desplegable: permite cambiar el firmante al reemplazo
                                definido en la plantilla cuando el titular no está. */}
                            {tieneReemplazosDisponibles ? (
                              <select
                                value={firmantePinSeleccionado}
                                onChange={(e) => {
                                  const nuevo = e.target.value;
                                  const esReemp = normNombre(nuevo) !== normNombre(nombreAsignado);
                                  handleCambiarFirmante(firma.puesto, nuevo, esReemp ? {
                                    reemplazandoA: nombreAsignado,
                                    cargoFirmante: firma.cargoReemplazos?.[nuevo.toLowerCase().trim()] || ''
                                  } : null);
                                }}
                                style={{
                                  width: '100%',
                                  padding: '8px 10px',
                                  borderRadius: '6px',
                                  fontSize: '14px',
                                  backgroundColor: esPinReemplazo ? '#fef3c7' : '#ffffff',
                                  color: esPinReemplazo ? '#92400e' : '#1f2937',
                                  border: `1px solid ${esPinReemplazo ? '#f59e0b' : '#cbd5e1'}`,
                                  fontWeight: esPinReemplazo ? 'bold' : 'normal',
                                  cursor: 'pointer'
                                }}
                                title="Selecciona quién va a firmar: el titular o uno de sus reemplazos"
                              >
                                {opcionesFirmantesPin.map((nombre, oIdx) => (
                                  <option key={`firmante-${index}-${oIdx}`} value={nombre}>
                                    {oIdx === 0
                                      ? `${nombre} (Titular)`
                                      : `${nombre} (Reemplazo${firma.cargoReemplazos?.[nombre.toLowerCase().trim()] ? ' — ' + firma.cargoReemplazos[nombre.toLowerCase().trim()] : ''})`}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                value={nombreParaMostrar}
                                readOnly
                                disabled
                                style={{
                                  backgroundColor: esPinReemplazo ? '#fef3c7' : '#f5f5f5',
                                  color: esPinReemplazo ? '#92400e' : '#4b5563',
                                  borderColor: esPinReemplazo ? '#f59e0b' : '#ccc',
                                  cursor: 'not-allowed',
                                  fontWeight: esPinReemplazo ? 'bold' : 'normal'
                                }}
                              />
                            )}
                            {esPinReemplazo && (
                              <span style={{ fontSize: '11px', color: '#6b7280', marginTop: '2px', display: 'block' }}>
                                Reemplazando a: {nombreAsignado}
                              </span>
                            )}
                          </div>
                          {(firmasData[firma.puesto]?.fecha || firmasData[firma.puesto]?.hora) && (
                            <div style={{ display: 'flex', gap: '12px', marginTop: '4px', fontSize: '0.85em', color: '#4b5563' }}>
                              {firmasData[firma.puesto]?.fecha && firmasData[firma.puesto].fecha !== '-' && (
                                <span>📅 {new Date(firmasData[firma.puesto].fecha + 'T00:00:00').toLocaleDateString('es-EC')}</span>
                              )}
                              {firmasData[firma.puesto]?.hora && firmasData[firma.puesto].hora !== '-' && (
                                <span>🕐 {firmasData[firma.puesto].hora}</span>
                              )}
                            </div>
                          )}
                        </div>
                        {/* 🔐 Firma Digital */}
                        {puedeFiremar ? (
                          <>
                            <SignatureUploader
                              key={`${firma.puesto}-${nombreParaMostrar}`}
                              puesto={firma.puesto}
                              firmaData={{ ...firmasData[firma.puesto], nombre: nombreParaMostrar }}
                              onFirmaChange={(updatedData) => handleFirmaUpdate(firma.puesto, {
                                ...updatedData,
                                nombre: nombreParaMostrar,
                                ...(pinReemplazoInfo ? {
                                  esReemplazo: true,
                                  reemplazandoA: pinReemplazoInfo.reemplazandoA,
                                  cargoFirmante: pinReemplazoInfo.cargoFirmante
                                } : { esReemplazo: false, reemplazandoA: '', cargoFirmante: '' })
                              })}
                              cloudinaryCloudName={CLOUDINARY_CONFIG.cloudName}
                              cloudinaryUploadPreset={CLOUDINARY_CONFIG.uploadPreset}
                              currentUser={currentUser}
                              canSign={true}
                            />

                            {/* 🔑 Firmar con MI PIN: aplica la firma guardada de quien está autorizado
                                (titular, reemplazo o slot libre) sin tener que dibujarla otra vez. */}
                            {!yaTieneFirma && nombreUsuarioActual && (
                              <div style={{ marginTop: '10px', textAlign: 'center' }}>
                                {!pinOpenByPuesto[firma.puesto] ? (
                                  <button
                                    type="button"
                                    onClick={() => setPinOpenByPuesto(prev => ({ ...prev, [firma.puesto]: true }))}
                                    style={{
                                      background: 'linear-gradient(135deg, #6366f1, #4f46e5)', color: 'white',
                                      border: 'none', borderRadius: '8px', padding: '7px 14px', fontSize: '12px',
                                      fontWeight: 'bold', cursor: 'pointer'
                                    }}
                                  >
                                    🔑 Firmar con mi PIN
                                  </button>
                                ) : (
                                  <div style={{
                                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px',
                                    padding: '12px', background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: '8px'
                                  }}>
                                    <p style={{ fontSize: '11px', color: '#4b5563', margin: 0 }}>
                                      Ingresa tu PIN para aplicar tu firma guardada
                                      {tieneReemplazosDisponibles && (
                                        <><br /><span style={{ color: '#6b7280' }}>
                                          Sirve el PIN del titular o el de cualquiera de sus reemplazos;
                                          la firma se registra a nombre de quien lo ingresa.
                                        </span></>
                                      )}
                                    </p>
                                    <input
                                      type="password"
                                      inputMode="numeric"
                                      autoComplete="off"
                                      value={pinInputByPuesto[firma.puesto] || ''}
                                      onChange={(e) => setPinInputByPuesto(prev => ({ ...prev, [firma.puesto]: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
                                      onKeyDown={(e) => { if (e.key === 'Enter') handleFirmarConPin(firma.puesto, firmantePinSeleccionado || nombreUsuarioActual, pinPropioReemplazoInfo, contextoPinDelPuesto); }}
                                      placeholder="PIN"
                                      style={{
                                        padding: '8px 12px', border: '1px solid #cbd5e1', borderRadius: '8px',
                                        fontSize: '16px', letterSpacing: '4px', width: '130px', textAlign: 'center'
                                      }}
                                    />
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                      <button
                                        type="button"
                                        onClick={() => handleFirmarConPin(firma.puesto, firmantePinSeleccionado || nombreUsuarioActual, pinPropioReemplazoInfo, contextoPinDelPuesto)}
                                        disabled={pinLoadingByPuesto[firma.puesto]}
                                        style={{
                                          background: pinLoadingByPuesto[firma.puesto] ? '#9ca3af' : '#10b981', color: 'white',
                                          border: 'none', borderRadius: '8px', padding: '7px 14px', fontSize: '12px',
                                          fontWeight: 'bold', cursor: pinLoadingByPuesto[firma.puesto] ? 'not-allowed' : 'pointer'
                                        }}
                                      >
                                        {pinLoadingByPuesto[firma.puesto] ? '⏳...' : '✅ Aplicar mi firma'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => { setPinOpenByPuesto(prev => ({ ...prev, [firma.puesto]: false })); setPinInputByPuesto(prev => ({ ...prev, [firma.puesto]: '' })); }}
                                        style={{ background: '#e5e7eb', color: '#374151', border: 'none', borderRadius: '8px', padding: '7px 14px', fontSize: '12px', cursor: 'pointer' }}
                                      >
                                        Cancelar
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </>
                        ) : (firmasData[firma.puesto]?.firma?.url || firmasData[firma.puesto]?.firma?.base64) ? (
                          // ✅ Ya firmado por PIN: mostrar la firma aplicada (solo lectura)
                          <div style={{
                            padding: '16px', textAlign: 'center', background: '#f0fdf4',
                            border: '2px solid #86efac', borderRadius: '8px', marginTop: '10px'
                          }}>
                            <img
                              src={firmasData[firma.puesto].firma.url || firmasData[firma.puesto].firma.base64}
                              alt={`Firma de ${firmasData[firma.puesto]?.nombre || nombreAsignado}`}
                              style={{ maxHeight: '90px', maxWidth: '100%', objectFit: 'contain' }}
                            />
                            <p style={{ color: '#166534', fontWeight: 'bold', fontSize: '12px', margin: '8px 0 0 0' }}>
                              ✅ Firmado por {firmasData[firma.puesto]?.nombre || nombreAsignado} (con PIN)
                              {firmasData[firma.puesto]?.fecha ? ` — ${firmasData[firma.puesto].fecha} ${firmasData[firma.puesto].hora || ''}` : ''}
                            </p>
                            {firmasData[firma.puesto]?.esReemplazo && firmasData[firma.puesto]?.reemplazandoA && (
                              <p style={{ color: '#92400e', fontSize: '11px', margin: '4px 0 0 0' }}>
                                🔄 Reemplazo de: {firmasData[firma.puesto].reemplazandoA}
                              </p>
                            )}
                            <button
                              type="button"
                              onClick={() => handleFirmaUpdate(firma.puesto, { nombre: nombreAsignado, firma: null })}
                              style={{ marginTop: '8px', background: 'none', border: 'none', color: '#dc2626', fontSize: '11px', cursor: 'pointer', textDecoration: 'underline' }}
                            >
                              Quitar firma
                            </button>
                          </div>
                        ) : (
                          <div style={{
                            padding: '20px',
                            textAlign: 'center',
                            background: '#fef2f2',
                            border: '2px dashed #fca5a5',
                            borderRadius: '8px',
                            marginTop: '10px'
                          }}>
                            <div style={{ fontSize: '32px', marginBottom: '8px' }}>🔒</div>
                            <p style={{ color: '#dc2626', fontWeight: 'bold', margin: '0 0 4px 0' }}>
                              Firma bloqueada
                            </p>
                            <p style={{ color: '#4b5563', fontSize: '12px', margin: '0 0 12px 0' }}>
                              Asignado a <strong>{nombreAsignado}</strong>
                              {tieneReemplazosDisponibles && (
                                <span style={{ display: 'block', fontSize: '11px', color: '#92400e', marginTop: '4px' }}>
                                  🔄 Si no está, elige su reemplazo en la lista de arriba
                                </span>
                              )}
                            </p>

                            {!pinOpenByPuesto[firma.puesto] ? (
                              <button
                                type="button"
                                onClick={() => setPinOpenByPuesto(prev => ({ ...prev, [firma.puesto]: true }))}
                                style={{
                                  background: 'linear-gradient(135deg, #6366f1, #4f46e5)', color: 'white',
                                  border: 'none', borderRadius: '8px', padding: '8px 14px', fontSize: '13px',
                                  fontWeight: 'bold', cursor: 'pointer'
                                }}
                              >
                                🔑 Firmar con PIN
                              </button>
                            ) : (
                              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                                {/* El firmante se elige en la lista desplegable de "Nombre" (arriba) */}
                                <p style={{ fontSize: '11px', color: '#4b5563', margin: 0 }}>
                                  Pide a <strong>{firmantePinSeleccionado}</strong> que ingrese su PIN:
                                </p>
                                {esPinReemplazo && (
                                  <span style={{ fontSize: '10px', color: '#92400e', background: '#fef3c7', padding: '2px 8px', borderRadius: '8px' }}>
                                    🔄 Firmará como reemplazo de {nombreAsignado}
                                  </span>
                                )}
                                <input
                                  type="password"
                                  inputMode="numeric"
                                  autoComplete="off"
                                  value={pinInputByPuesto[firma.puesto] || ''}
                                  onChange={(e) => setPinInputByPuesto(prev => ({ ...prev, [firma.puesto]: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
                                  onKeyDown={(e) => { if (e.key === 'Enter') handleFirmarConPin(firma.puesto, firmantePinSeleccionado, pinReemplazoInfo); }}
                                  placeholder="PIN"
                                  style={{
                                    padding: '8px 12px', border: '1px solid #cbd5e1', borderRadius: '8px',
                                    fontSize: '16px', letterSpacing: '4px', width: '130px', textAlign: 'center'
                                  }}
                                />
                                <div style={{ display: 'flex', gap: '8px' }}>
                                  <button
                                    type="button"
                                    onClick={() => handleFirmarConPin(firma.puesto, firmantePinSeleccionado, pinReemplazoInfo)}
                                    disabled={pinLoadingByPuesto[firma.puesto]}
                                    style={{
                                      background: pinLoadingByPuesto[firma.puesto] ? '#9ca3af' : '#10b981', color: 'white',
                                      border: 'none', borderRadius: '8px', padding: '8px 14px', fontSize: '13px',
                                      fontWeight: 'bold', cursor: pinLoadingByPuesto[firma.puesto] ? 'not-allowed' : 'pointer'
                                    }}
                                  >
                                    {pinLoadingByPuesto[firma.puesto] ? '⏳...' : '✅ Aplicar firma'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => { setPinOpenByPuesto(prev => ({ ...prev, [firma.puesto]: false })); setPinInputByPuesto(prev => ({ ...prev, [firma.puesto]: '' })); setPinFirmanteByPuesto(prev => ({ ...prev, [firma.puesto]: '' })); }}
                                    style={{ background: '#e5e7eb', color: '#374151', border: 'none', borderRadius: '8px', padding: '8px 14px', fontSize: '13px', cursor: 'pointer' }}
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
          </AccordionSection>
        )}

        {/* 📦 Panel de Trazabilidad de Lotes — solo cuando está habilitado para este template */}
        {selectedTemplate && isTrazaEnabled(selectedTemplate.templateID) && (
          <LoteTrazabilidadPanel
            key={panelResetKey}
            onChange={setLoteTraza}
            initialData={loteTraza.loteOrigen ? loteTraza : undefined}
          />
        )}

        <div className="form-actions-bottom" style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
          {!id && (
            <button 
              onClick={handleSaveDraft} 
              disabled={draftSaving || formSaving}
              style={{
                background: 'linear-gradient(135deg, #f59e0b, #d97706)', color: '#ffffff', 
                border: '2px solid #b45309', padding: '12px 24px', borderRadius: '8px', 
                cursor: (draftSaving || formSaving) ? 'wait' : 'pointer', fontSize: '16px', 
                fontWeight: 'bold', opacity: (draftSaving || formSaving) ? 0.7 : 1,
                boxShadow: '0 2px 8px rgba(245, 158, 11, 0.4)', minHeight: '44px',
                display: 'inline-flex', alignItems: 'center', gap: '6px'
              }}
              title="Guardar como borrador para continuar después (dura 7 días)"
            >
              {draftSaving ? '⏳ Guardando borrador...' : '📋 Guardar Borrador'}
            </button>
          )}
          <button onClick={abrirPreviaGuardado} className="btn-primary btn-large" disabled={formSaving || draftSaving}
            style={{ opacity: (formSaving || draftSaving) ? 0.7 : 1, cursor: (formSaving || draftSaving) ? 'wait' : 'pointer' }}>
            {formSaving ? '⏳ Guardando...' : (id ? '💾 Guardar Cambios' : '💾 Guardar Formulario Completo')}
          </button>

        </div>
        {autoSaveStatus === 'draft-saved' && (
          <div style={{ 
            background: '#fef3c7', color: '#92400e', padding: '8px 16px', 
            borderRadius: '8px', fontSize: '14px', fontWeight: 'bold',
            textAlign: 'center', marginTop: '8px'
          }}>
            ✅ Borrador guardado en el servidor — disponible por 7 días en la sección "Mis Borradores"
          </div>
        )}
      </div>

      {/* 🔼🔽 Botones de scroll */}
      <ScrollButton />

      {/* ➕ Calculadora de celda */}
      <CalculadoraCelda
        abierta={!!calcCelda}
        titulo={calcCelda?.titulo || ''}
        valorInicial={calcCelda?.valorInicial || ''}
        detalleInicial={calcCelda?.detalle || null}
        onAplicar={(resultado, detalle) => {
          if (!calcCelda) return;
          const { elementIndex, rowIndex, cellName } = calcCelda;
          handleTableFieldChangeWithAutoSave(elementIndex, rowIndex, cellName, resultado);
          // El desglose se guarda como texto JSON: todo lo que recorre las filas
          // (autoguardado, guardado, verificación de códigos) trabaja con strings.
          handleTableFieldChangeWithAutoSave(elementIndex, rowIndex, claveCalculo(cellName), JSON.stringify(detalle));
        }}
        onCerrar={() => setCalcCelda(null)}
      />

      {/* 🐟 Panel Especie→Producto: renderizado fuera de la tabla para no sobreponerse */}
      {activeRangePanel && (
        <>
          {/* Capa oscura para cerrar al hacer clic fuera */}
          <div
            onClick={() => setActiveRangePanel(null)}
            style={{ position: 'fixed', inset: 0, zIndex: 19999 }}
          />
          <div style={{
            position: 'fixed',
            top: Math.min(activeRangePanel.y, window.innerHeight - 500),
            left: Math.min(activeRangePanel.x, window.innerWidth - 360),
            zIndex: 20000,
          }}>
            <EspecieProductoSelector
              rangeMode
              especiesData={
                especiesUnionData.length > 0
                  ? especiesUnionData
                  : apiCatalogData.especies || []
              }
              productosData={apiCatalogData.productos || []}
              getToken={ensureApiToken}
              totalRows={activeRangePanel.totalRows || 0}
              onRangeApply={(product, from, to) =>
                applyValueToRowRange(activeRangePanel.elementIndex, activeRangePanel.cellName, product, from, to)
              }
              onClose={() => setActiveRangePanel(null)}
            />
          </div>
        </>
      )}

      {/* 👁️ VISTA PREVIA ANTES DE GUARDAR
          Último momento para corregir la fecha: después hay que entrar a Ver
          Formularios a cambiarla. Muestra también quién llena y qué firmas
          faltan, que es lo que se revisa antes de dar por cerrado un registro. */}
      {previaGuardado && (
        <div
          onClick={() => setPreviaGuardado(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.55)', zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: '#fff', borderRadius: '14px', width: '100%', maxWidth: '1100px', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 20px 50px rgba(0,0,0,.3)' }}
          >
            <div style={{ background: 'linear-gradient(135deg,#0ea5e9,#2563eb)', color: '#fff', padding: '16px 20px', borderRadius: '14px 14px 0 0' }}>
              <div style={{ fontSize: '17px', fontWeight: 700 }}>👁️ Revisá antes de guardar</div>
              <div style={{ fontSize: '13px', opacity: .9, marginTop: '2px' }}>
                {selectedTemplate?.codigo} · {selectedTemplate?.nombre}
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 340px', gap: '16px', padding: '18px 20px' }}>
              {/* IZQUIERDA: confirmación y campos */}
              <div>
              {/* 📅 FECHA DEL REGISTRO — bloque propio, arriba de todo.
                  Es el dato que más se equivoca: el operario llena el
                  formulario del turno de ayer y la fecha queda con la de hoy.
                  Corregirlo después obliga a entrar a Ver Formularios, así que
                  este es el momento en que hay que verlo sí o sí. */}
              {(() => {
                const campoF = previaGuardado.campos.find((c) => (
                  (c?.type === 'date' || c?.label === previaGuardado.campoFecha)
                  && !/vencim|caduc|version|expir/i.test(String(c?.label || ''))
                ));
                if (!campoF) return null;

                const clave = campoF.label;
                const valor = String(previaGuardado.valores[clave] ?? '').split('T')[0];
                const original = String(headerData?.[clave] ?? '').split('T')[0];
                const cambiado = valor !== original;

                // Hoy en hora local. toISOString convierte a UTC y en Ecuador
                // (UTC-5) adelanta el día a partir de las 19:00.
                const d = new Date();
                const hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                const esHoy = valor === hoy;

                return (
                  <div style={{
                    background: cambiado ? '#fffbeb' : '#eff6ff',
                    border: `2.5px solid ${cambiado ? '#f59e0b' : '#3b82f6'}`,
                    borderRadius: '12px',
                    padding: '16px 18px',
                    marginBottom: '18px',
                    boxShadow: `0 0 0 4px ${cambiado ? 'rgba(245,158,11,.12)' : 'rgba(59,130,246,.12)'}`,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                      <span style={{ fontSize: '22px' }}>📅</span>
                      <span style={{ fontSize: '13px', fontWeight: 800, color: cambiado ? '#92400e' : '#1e40af', textTransform: 'uppercase', letterSpacing: '.4px' }}>
                        {clave}
                      </span>
                      {cambiado && (
                        <span style={{ fontSize: '11px', fontWeight: 700, background: '#f59e0b', color: '#fff', borderRadius: '999px', padding: '2px 9px' }}>
                          CORREGIDA
                        </span>
                      )}
                    </div>

                    <input
                      type="date"
                      value={valor}
                      onChange={(e) => setPreviaGuardado(p => ({
                        ...p, valores: { ...p.valores, [clave]: e.target.value },
                      }))}
                      style={{
                        width: '100%', maxWidth: '260px',
                        padding: '13px 15px',
                        fontSize: '22px', fontWeight: 800,
                        color: '#1e3a8a', background: '#fff',
                        border: `2.5px solid ${cambiado ? '#f59e0b' : '#60a5fa'}`,
                        borderRadius: '9px',
                        letterSpacing: '.5px',
                      }}
                    />

                    <div style={{ fontSize: '12.5px', color: cambiado ? '#92400e' : '#1e40af', marginTop: '9px', lineHeight: 1.5 }}>
                      {!valor
                        ? '⚠️ Falta la fecha. El registro se va a guardar sin ella.'
                        : cambiado
                          ? `Se va a guardar con esta fecha, no con la que tenía (${original || 'vacía'}).`
                          : esHoy
                            ? '👉 Es la fecha de HOY. Si el formulario es de otro día, corregila acá.'
                            : 'Confirmá que sea la fecha del registro.'}
                    </div>
                  </div>
                );
              })()}

              {/* Todos los campos del encabezado, editables: fecha, tipo de
                  proceso, turno, destino, lote. Es el último momento para
                  corregirlos sin entrar después a Ver Formularios.
                  Se respeta el tipo de cada uno: date con calendario, select
                  con sus opciones, el resto texto. */}
              {previaGuardado.campos.length === 0 ? (
                <div style={{ marginBottom: '16px', fontSize: '12.5px', color: '#64748b' }}>
                  Esta plantilla no tiene campos en el encabezado.
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: '10px', marginBottom: '16px' }}>
                  {previaGuardado.campos
                    // La fecha del registro no va acá: se dibuja arriba, en su
                    // propio bloque destacado. Mezclada con lote, especie y
                    // turno pasaba desapercibida, que es justo lo que no se
                    // quiere del dato que más se equivoca.
                    .filter((c) => !(
                      (c?.type === 'date' || c?.label === previaGuardado.campoFecha)
                      && !/vencim|caduc|version|expir/i.test(String(c?.label || ''))
                    ))
                    .map((campo) => {
                    const clave = campo.label;
                    const valor = previaGuardado.valores[clave] ?? '';
                    const cambiado = String(headerData?.[clave] ?? '') !== String(valor ?? '');
                    const esFecha = campo.type === 'date' || clave === previaGuardado.campoFecha;
                    const opciones = Array.isArray(campo.options) ? campo.options : [];

                    const setVal = (v) => setPreviaGuardado(p => ({
                      ...p, valores: { ...p.valores, [clave]: v },
                    }));

                    // Solo la fecha del REGISTRO se resalta, no las de
                    // vencimiento o versión.
                    const esPrincipal = esFecha && !/vencim|caduc|version|expir/i.test(clave);

                    // ¿Este campo aparece en alguna alerta/bloqueo? Se sombrea en rojo.
                    const enAlerta = [...(previaGuardado.bloqueos || []), ...(previaGuardado.avisos || [])]
                      .some(x => String(x).toLowerCase().includes(String(clave).toLowerCase()));

                    const estiloInput = {
                      width: '100%',
                      padding: esPrincipal ? '11px 12px' : '8px 10px',
                      fontSize: esPrincipal ? '17px' : '13.5px',
                      fontWeight: esPrincipal ? 800 : 600,
                      color: '#1e40af', background: '#fff',
                      border: (esPrincipal ? 2.5 : 2) + 'px solid ' + (cambiado ? '#f59e0b' : (esPrincipal ? '#60a5fa' : '#bfdbfe')),
                      borderRadius: '7px',
                    };

                    return (
                      <div
                        key={clave}
                        style={{
                          background: enAlerta ? '#fef2f2' : (cambiado ? '#fffbeb' : (esPrincipal ? '#eff6ff' : '#f8fafc')),
                          border: (esPrincipal ? 2 : 1) + 'px solid ' + (enAlerta ? '#ef4444' : (cambiado ? '#fcd34d' : (esPrincipal ? '#93c5fd' : '#e2e8f0'))),
                          borderRadius: '8px',
                          padding: esPrincipal ? '12px 14px' : '9px 11px',
                          // Fila entera: la fecha destaca sola y el calendario
                          // queda cómodo.
                          gridColumn: esPrincipal ? '1 / -1' : undefined,
                          boxShadow: enAlerta ? '0 0 0 3px rgba(239,68,68,.22)' : (esPrincipal && !cambiado ? '0 0 0 3px rgba(59,130,246,.10)' : undefined),
                        }}
                      >
                        <label style={{ display: 'block', fontSize: esPrincipal ? '11.5px' : '10.5px', fontWeight: 700, color: esPrincipal ? '#1e40af' : '#64748b', textTransform: 'uppercase', marginBottom: '5px' }}>
                          {esFecha ? '📅 ' : ''}{clave}
                          {cambiado && <span style={{ color: '#b45309', marginLeft: '5px' }}>• editado</span>}
                        </label>

                        {esFecha ? (
                          <input type="date" value={String(valor).split('T')[0]} onChange={(e) => setVal(e.target.value)} style={estiloInput} />
                        ) : campo.type === 'select' && opciones.length > 0 ? (
                          <select value={valor} onChange={(e) => setVal(e.target.value)} style={estiloInput}>
                            <option value="">— Sin elegir —</option>
                            {opciones.map((o) => {
                              const v = typeof o === 'object' ? (o.value ?? o.label) : o;
                              return <option key={v} value={v}>{typeof o === 'object' ? (o.label ?? v) : o}</option>;
                            })}
                          </select>
                        ) : campo.type === 'time' ? (
                          <input type="time" value={valor} onChange={(e) => setVal(e.target.value)} style={estiloInput} />
                        ) : (
                          <input type="text" value={valor} onChange={(e) => setVal(e.target.value)} style={estiloInput} />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: '10px', marginBottom: '16px' }}>
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px 12px' }}>
                  <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Lo llena</div>
                  <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#0f172a', marginTop: '2px' }}>
                    {previaGuardado.usuario}
                  </div>
                </div>
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px 12px' }}>
                  <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Filas cargadas</div>
                  <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#0f172a', marginTop: '2px' }}>
                    {previaGuardado.filas}
                  </div>
                </div>
              </div>

              {(selectedTemplate?.firmas || []).length > 0 && (
                <div>
                  <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '7px' }}>
                    Firmas ({(selectedTemplate.firmas || []).filter(f => firmasData?.[f.puesto]).length} de {(selectedTemplate.firmas || []).length})
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {(selectedTemplate.firmas || []).map((f) => {
                      const dato = firmasData?.[f.puesto];
                      const firmo = !!dato;
                      const quien = dato && typeof dato === 'object'
                        ? (dato.nombre || dato.nombreCompleto || dato.firmante || '')
                        : (typeof dato === 'string' ? dato : '');
                      return (
                        <div key={f.puesto} style={{ display: 'flex', alignItems: 'center', gap: '9px', background: firmo ? '#f0fdf4' : '#fffbeb', border: '1px solid ' + (firmo ? '#bbf7d0' : '#fde68a'), borderRadius: '7px', padding: '8px 11px' }}>
                          <span>{firmo ? '✅' : '⏳'}</span>
                          <span style={{ flex: 1, minWidth: 0 }}>
                            <span style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, color: '#334155' }}>{f.puesto}</span>
                            <span style={{ fontSize: '12px', color: firmo ? '#15803d' : '#92400e' }}>
                              {firmo ? (quien || f.nombreCompleto || 'Firmado') : 'Pendiente' + (f.nombreCompleto ? ' · ' + f.nombreCompleto : '')}
                            </span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              </div>

              {/* DERECHA: alertas y bloqueos */}
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '70vh', overflowY: 'auto' }}>
                <div style={{ fontSize: '12px', fontWeight: 800, color: '#475569', textTransform: 'uppercase' }}>
                  Alertas y bloqueos
                </div>
                {(() => {
                  const { avisos, bloqueos } = calcularAvisosPrevia();
                  if (bloqueos.length === 0 && avisos.length === 0) {
                    return <div style={{ color: '#15803d', fontSize: '13px', fontWeight: 600 }}>✅ Todo bien. No hay alertas ni bloqueos.</div>;
                  }
                  return (
                    <>
                      {bloqueos.map((b, i) => (
                        <div key={`bl-${i}`} style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: '6px', padding: '7px 9px', fontSize: '12.5px', fontWeight: 600 }}>{b}</div>
                      ))}
                      {avisos.map((a, i) => (
                        <div key={`av-${i}`} style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#b45309', borderRadius: '6px', padding: '7px 9px', fontSize: '12.5px', fontWeight: 600 }}>{a}</div>
                      ))}
                    </>
                  );
                })()}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', padding: '14px 20px', borderTop: '1px solid #f1f5f9' }}>
              <button
                type="button"
                onClick={() => setPreviaGuardado(null)}
                style={{ padding: '10px 18px', border: '1.5px solid #cbd5e1', background: '#fff', color: '#475569', borderRadius: '8px', fontWeight: 600, fontSize: '14px', cursor: 'pointer' }}
              >
                Seguir editando
              </button>
              {(() => {
                // Cuántos campos del encabezado se tocaron acá. Sirve para que
                // el operario vea que sus correcciones sí se van a guardar.
                const editados = Object.entries(previaGuardado.valores || {})
                  .filter(([k, v]) => String(headerData?.[k] ?? '') !== String(v ?? '')).length;
                return (
                  <button
                    type="button"
                    onClick={confirmarPreviaGuardado}
                    disabled={formSaving}
                    style={{ padding: '10px 22px', border: 'none', background: '#16a34a', color: '#fff', borderRadius: '8px', fontWeight: 700, fontSize: '14px', cursor: formSaving ? 'not-allowed' : 'pointer', opacity: formSaving ? .6 : 1 }}
                  >
                    {formSaving
                      ? 'Guardando…'
                      : `💾 Confirmar y guardar${editados > 0 ? ` (${editados} corregido${editados === 1 ? '' : 's'})` : ''}`}
                  </button>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* 📋 Ventana de detalle de una celda */}
      {detalleAbierto && (
        <DetalleFilas
          valor={detalleAbierto.valor}
          campos={detalleAbierto.campos || detalleAbierto.col?.detalleCampos || []}
          titulo={detalleAbierto.col?.label || 'Detalle'}
          // Los catálogos que el formulario ya trajo, por endpoint. Cada campo
          // de la ventana declara cuál usa y qué parte trae, así escribir el
          // código completa el material y al revés.
          catalogos={{
            INSUMOS: apiCatalogData?.insumos || [],
            PRODUCTOS: apiCatalogData?.productos || [],
            ESPECIES: apiCatalogData?.especies || [],
            BALANZAS: apiCatalogData?.balanzas || [],
            PROVEEDORES: apiCatalogData?.proveedores || [],
          }}
          // El token de la API externa: con él los campos que declaran búsqueda
          // consultan en vivo, igual que las columnas «Buscar por código…».
          getToken={ensureApiToken}
          onGuardar={(filas) => handleTableFieldChangeWithAutoSave(
            detalleAbierto.elementIndex,
            detalleAbierto.rowIndex,
            detalleAbierto.cellName,
            // Se guarda como JSON: la celda es una sola columna de texto en la
            // base, así el dato viaja completo sin cambiar el esquema.
            JSON.stringify(filas)
          )}
          onCerrar={() => setDetalleAbierto(null)}
        />
      )}
    </div>

  );
}

export default FillForm;