import { useDocsPermissions } from '../services/docsPermissions';
"use client"
import { docsFetch as fetch } from '../services/docsPermissions';

import React, { useState, useEffect } from "react"
import { useNavigate, useLocation } from "react-router-dom"
import FormHeader from "../components/FormHeader"

import { descargarImagen } from '../utils/descargarImagen';
import { urlImagen } from '../utils/urlImagen';
import VersionIndicator from "../components/VersionIndicator"
import ScrollButton from "../components/ScrollButton"
import SignatureUploader from "../components/SignatureUploader"
import TextoEnriquecido from "../components/TextoEnriquecido"
import TituloNota from "../components/TituloNota"
import CompararRegistros from '../components/CompararRegistros';
import { loadFormWithVersionInfo, updateFilledForm } from "../utils/filledFormsUtils"
import { exportFormToPDF } from "../services/pdfExportService"
import { exportFormToExcel } from "../services/excelExportService"
import { CLOUDINARY_CONFIG } from "../config/cloudinary.config"
import "./ViewForms.css"
import { API_BASE_URL } from "../apiConfig"; 
import authService from "../services/authService";
// 🔍 Auditoría: qué valores se modificaron después de guardado el formulario.
import {
  getCambiosFormulario, indexarCambios, textoCambio,
  claveEncabezado, claveCeldaTabla, claveCampoSeccion,
} from "../services/cambiosFormularioService";
import { evaluarFormula, buildGroupedRowAlias, buildComputedRow, mergeCrossTableRow } from "../utils/formulaEngine";
import {
  cargarUmbralBloqueo,
  estaBloqueadoParaFirma,
  mensajeBloqueoFirma,
  UMBRAL_BLOQUEO_POR_DEFECTO,
} from "../utils/bloqueoFirma";
import { ordenarFormularios, etiquetaFormulario } from "../utils/ordenFormularios";
import { entraEnRango, fechaDeBusqueda, fechaDifiereDeGuardado } from "../utils/fechaFormulario";
import VisorImagen from '../components/VisorImagen';

// ── Caché del listado ────────────────────────────────────────────────────────
// La pantalla recargaba TODO cada vez que se navegaba a ella (incluso al volver
// con el botón atrás), porque el efecto dependía de location.key. Con ~1900
// formularios eso era una espera de varios segundos por cada visita.
//
// Vive fuera del componente para sobrevivir al desmontaje. Se refresca solo si
// pasó el tiempo de vida o si el usuario aprieta "Actualizar".
const cacheListado = { forms: null, templates: null, ts: 0 };
const CACHE_VIDA_MS = 3 * 60 * 1000;   // 3 minutos

export function invalidarCacheFormularios() {
  cacheListado.forms = null;
  cacheListado.templates = null;
  cacheListado.ts = 0;
}

//const API_URL_TEMPLATES = "http://localhost:5074/api/Templates";
//const API_URL_FILLED_FORMS = "http://localhost:5074/api/FilledForms";
const API_URL_TEMPLATES = `${API_BASE_URL}/Templates`;
const API_URL_FILLED_FORMS = `${API_BASE_URL}/FilledForms`;

// Parser seguro: si ya es objeto lo devuelve tal cual, si es string lo parsea, si falla devuelve fallback
const safeParse = (val, fallback) => {
  if (val === null || val === undefined) return fallback;
  if (typeof val !== 'string') return val;
  try { return JSON.parse(val); } catch { return fallback; }
};

const normalizarTextoBusqueda = (valor) =>
  String(valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const textoFormularioBusqueda = (form) => {
  const valoresHeader = form?.headerData && typeof form.headerData === 'object'
    ? Object.values(form.headerData)
    : [];

  return normalizarTextoBusqueda([
    form?.formID,
    form?.templateCodigo,
    form?.templateNombre,
    form?.filledBy,
    form?.proceso,
    form?.tipoProducto,
    ...valoresHeader,
  ].join(' '));
};

// 🖼️ Helper: detectar si un valor es URL de imagen y renderizar apropiadamente
const isImageUrl = (val) => {
  if (typeof val !== 'string') return false;
  const lower = val.toLowerCase();
  return (
    lower.includes('cloudinary.com') ||
    lower.includes('res.cloudinary') ||
    lower.startsWith('data:image/') ||
    /\.(png|jpg|jpeg|gif|webp|svg|bmp)(\?.*)?$/i.test(val)
  );
};

const renderCellValue = (value, fieldType, campos) => {
  if (value === undefined || value === null) return '-';

  // 📋 DETALLE: la celda guarda varias filas como JSON. Sin esto se veía el
  // texto crudo —[{"c1":"12x16","c2":"120"}]— que no dice nada a quien revisa.
  if (fieldType === 'detalle') return <CeldaDetalle valor={value} campos={campos} />;

  // Cualquier otro valor que sea un JSON de filas también se dibuja como tabla:
  // hay celdas guardadas así antes de que existiera el tipo.
  if (typeof value === 'string') {
    const t = value.trim();
    if (t.startsWith('[{') && t.endsWith('}]')) {
      try {
        const filas = JSON.parse(t);
        if (Array.isArray(filas) && filas.length > 0 && typeof filas[0] === 'object') {
          return <CeldaDetalle valor={filas} campos={campos} />;
        }
      } catch { /* no era JSON de filas: sigue como texto */ }
    }
  }

  if (typeof value === 'object') return <CeldaDetalle valor={value} campos={campos} />;
  const strVal = String(value);

  // ── CHECKBOX: manejar ANTES del check genérico de vacío/guión ──
  if (fieldType === 'checkbox') {
    // Vacío o sin selección
    if (!strVal.trim() || strVal.trim() === '-' || strVal.trim() === '') {
      return <span style={{ color: '#9ca3af' }}>—</span>;
    }
    const upper = strVal.toUpperCase().trim()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, ''); // quitar tildes para comparar
    if (upper === 'SI' || upper === 'YES' || upper === 'TRUE' || upper === '1' || upper === 'SÍ') {
      return <span style={{ color: '#059669', fontWeight: '700', fontSize: '1.1em' }}>✓</span>;
    }
    if (upper === 'NO' || upper === 'FALSE' || upper === '0') {
      return <span style={{ color: '#9ca3af' }}>—</span>;
    }
    // Multi-selección: "Opción A, Opción B, Opción C"
    const selectedValues = strVal.split(',').map(v => v.trim()).filter(Boolean);
    if (selectedValues.length > 1 || (selectedValues.length === 1 && !['SI','NO','SÍ','YES','TRUE','FALSE','0','1','-'].includes(selectedValues[0].toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')))) {
      return (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '2px' }}>
          {selectedValues.map((v, i) => (
            <span key={i} style={{
              background: '#d1fae5',
              color: '#065f46',
              padding: '2px 8px',
              borderRadius: '12px',
              fontSize: '0.82em',
              fontWeight: '600',
              border: '1px solid #6ee7b7'
            }}>✓ {v}</span>
          ))}
        </div>
      );
    }
    return strVal;
  }

  if (!strVal.trim() || strVal === '-' || strVal === '') return '-';

  // Formatear fechas ISO (quitar la "T" y mostrar bonito)
  // Detecta: 2026-03-18T16:03, 2026-03-18T16:03:00, etc.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(strVal)) {
    const d = new Date(strVal);
    if (!Number.isNaN(d.getTime())) {
      const fecha = d.toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric' });
      const hora = d.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit', hour12: false });
      return `${fecha}  ${hora}`;
    }
  }
  // Detecta fecha sola: 2026-03-18
  if (/^\d{4}-\d{2}-\d{2}$/.test(strVal)) {
    const [y, m, day] = strVal.split('-');
    return `${day}/${m}/${y}`;
  }
  
  if (isImageUrl(strVal)) {
    console.log('🖼️ renderCellValue: detectada imagen →', strVal.substring(0, 80));
    return (
      <div style={{ padding: '8px 0' }}>
        <img 
          src={strVal} 
          alt="Imagen" 
          style={{ 
            maxWidth: '300px', 
            maxHeight: '250px', 
            borderRadius: '8px', 
            border: '2px solid #e5e7eb',
            cursor: 'pointer',
            objectFit: 'contain',
            display: 'block',
            boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
          }}
          onClick={() => window.open(strVal, '_blank')}
          title="Click para ver en tamaño completo"
        />
      </div>
    );
  }
  return strVal;
};

// Error boundary para proteger el renderizado de secciones y evitar pantalla blanca
class FormSectionErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    console.error("❌ Error en sección del formulario ViewForms:", error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '16px', background: '#fef2f2', border: '1.5px solid #ef4444', borderRadius: '8px', margin: '12px 0', color: '#991b1b' }}>
          <h4 style={{ margin: '0 0 8px 0', fontWeight: 'bold' }}>⚠️ Error al renderizar esta sección ({this.props.sectionTitle || 'Sección'})</h4>
          <p style={{ margin: 0, fontSize: '13px' }}>{this.state.error?.message || 'Error desconocido al procesar datos del formulario'}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

// Igual que en FillForm: agrupa columnas consecutivas por su propiedad `group`
const processColumnGroups = (columns = []) => {
  if (!Array.isArray(columns) || !columns.length) return [];
  const result = [];
  const namedGroups = {};
  columns.forEach((col) => {
    const groupName = col && col.group ? String(col.group).trim() : '';
    if (!groupName) {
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

/**
 * Una celda de tipo DETALLE guarda varias filas como JSON.
 *
 * Mostrada en crudo se ve así: [{"c1":"12x16","c2":"120"},...] — ilegible para
 * quien revisa el registro. Acá se dibuja como una lista con los nombres de
 * campo que definió la plantilla.
 */
function CeldaDetalle({ valor, campos }) {
  let filas = valor;
  if (typeof filas === 'string') {
    try { filas = JSON.parse(filas); } catch { return <span>{String(valor)}</span>; }
  }
  if (!Array.isArray(filas) || filas.length === 0) return <span style={{ color: '#94a3b8' }}>—</span>;

  const cols = (campos && campos.length > 0)
    ? campos
    // Sin configuración a la vista se usan las claves del propio dato: es
    // preferible mostrar algo a dejar el JSON crudo.
    : Object.keys(filas[0] || {}).map(k => ({ key: k, label: k }));

  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
      <thead>
        <tr>
          {cols.map(c => (
            <th key={c.key || c.label} style={{ textAlign: 'left', padding: '2px 5px', borderBottom: '1px solid #e2e8f0', color: '#64748b', fontSize: '10.5px', textTransform: 'uppercase' }}>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {filas.map((f, i) => (
          <tr key={i}>
            {cols.map(c => (
              <td key={c.key || c.label} style={{ padding: '2px 5px', borderBottom: '1px solid #f1f5f9' }}>
                {f?.[c.key || c.label] ?? ''}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ViewForms() {
  const navigate = useNavigate();
  const location = useLocation();
  
  // 🔐 Usuario actual y permisos
  const currentUser = authService.getCurrentUser();
  const { modo, puede } = useDocsPermissions();
  const canEdit = puede('formularios.editar_lista') && puede('formularios.editar');
  const canDuplicate = puede('formularios.duplicar');
  const canQuickEdit = puede('formularios.editar_rapido');
  const canExport = puede('formularios.exportar');
  const canEmail = puede('formularios.enviar');
  const canDelete = puede('formularios.eliminar');

  // 🎯 NUEVO: Obtener formId pre-seleccionado desde el state de navegación
  const preSelectedFormId = location.state?.viewFormId;
  
  const [forms, setForms] = useState([])
  const [templates, setTemplates] = useState([])
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [selectedForm, setSelectedForm] = useState(null)
  const [selectedFormVersionInfo, setSelectedFormVersionInfo] = useState(null)
  // 🔍 Comparar con otro registro del mismo formulario (cargas duplicadas)
  const [compararAbierto, setCompararAbierto] = useState(false)

  // 🔍 Valores modificados después de guardado (solo Admin y Costos).
  //    cambiosIdx: Map clave-de-celda → { antes, despues, porQuien, ... }
  const [cambiosIdx, setCambiosIdx] = useState(new Map())
  const [cambiosTandas, setCambiosTandas] = useState([])
  const [verPanelCambios, setVerPanelCambios] = useState(false)
  const puedeVerCambios = puede('formularios.cambios')
  const [filterTemplate, setFilterTemplate] = useState("")
  const [searchCode, setSearchCode] = useState("") // 🔍 Búsqueda por texto (código o nombre)
  
  // 📅 NUEVO: Estados para filtro por rango de fechas
  const [startDate, setStartDate] = useState("")
  const [endDate, setEndDate] = useState("")

  // 📄 Paginación
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 15;

  // 📧 NUEVO: Estados para enviar formulario por correo
  const [showEmailModal, setShowEmailModal] = useState(false)
  const [emailTo, setEmailTo] = useState("")
  const [sendingEmail, setSendingEmail] = useState(false)
  const [emailFormTarget, setEmailFormTarget] = useState(null)

  // ⚡ NUEVO: Estado para vista previa rápida
  const [previewForm, setPreviewForm] = useState(null)

  // 🖼️ Imagen abierta a pantalla completa. Para revisar un registro de verdad
  // hay que poder ver la foto grande; en miniatura no se distingue nada.
  const [imagenAmpliada, setImagenAmpliada] = useState(null)

  // 🖼️ Al cambiar de formulario o volver a la lista se cierra la imagen
  //    ampliada: si quedaba abierta, tapaba la lista entera y parecía que el
  //    botón «← Volver a la lista» no funcionaba.
  //
  //    Se mira el NÚMERO del formulario, no el objeto: al recargar sus datos se
  //    crea un objeto nuevo con el mismo registro, y eso cerraba la imagen
  //    apenas se abría.
  const numeroFormularioAbierto = selectedForm?.formID ?? selectedForm?.id ?? null
  useEffect(() => { setImagenAmpliada(null) }, [numeroFormularioAbierto])
  // Vista rápida editable: se trabaja sobre una copia y solo se manda al guardar.
  const [previewEdits, setPreviewEdits] = useState({})
  const [previewGuardando, setPreviewGuardando] = useState(false)

  // 🔐 Estado para firmas interactivas en vista
  const [viewFirmasData, setViewFirmasData] = useState({})
  const [savingSignature, setSavingSignature] = useState(false)
  // 🔒 Umbral de horas para bloqueo (configurable por admin en Gestión de Alertas). Fallback 36.
  const [lockThreshold, setLockThreshold] = useState(UMBRAL_BLOQUEO_POR_DEFECTO)

  useEffect(() => {
    cargarUmbralBloqueo(API_BASE_URL).then(setLockThreshold);
  }, []);

  /**
   * Guarda los cambios del encabezado hechos en la Vista Rápida.
   *
   * Va por /autosave, que ya deja registro de auditoría de quién cambió qué:
   * cambiar la fecha de un registro firmado tiene que quedar asentado.
   */
  const guardarVistaRapida = async () => {
    if (!previewForm || !canQuickEdit) return;

    const cambios = Object.entries(previewEdits).filter(
      ([k, v]) => String(previewForm.headerData?.[k] ?? '') !== String(v ?? '')
    );
    if (cambios.length === 0) {
      setPreviewForm(null);
      return;
    }

    const detalle = cambios
      .map(([k, v]) => `  · ${k}: "${previewForm.headerData?.[k] ?? '(vacío)'}" → "${v || '(vacío)'}"`)
      .join('\n');
    if (!window.confirm(`Se van a guardar ${cambios.length} cambio(s) en el formulario #${previewForm.formID}:\n\n${detalle}\n\n¿Confirmás?`)) return;

    try {
      setPreviewGuardando(true);
      const nuevoHeader = { ...(previewForm.headerData || {}), ...previewEdits };

      const resp = await fetch(`${API_URL_FILLED_FORMS}/${previewForm.formID}/${modo === 'Enforce' ? 'vista-rapida' : 'autosave'}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          headerData: JSON.stringify(nuevoHeader),
          filledBy: currentUser?.nombre || currentUser?.nombreCompleto || '',
          filledByEmail: currentUser?.email || '',
          filledByRole: currentUser?.rol || '',
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => null);
        throw new Error(err?.message || 'No se pudo guardar');
      }

      // La lista y la caché se actualizan en el momento: sin esto habría que
      // apretar Actualizar para ver el cambio.
      setForms(prev => {
        const siguiente = prev.map(f =>
          f.formID === previewForm.formID ? { ...f, headerData: nuevoHeader } : f
        );
        cacheListado.forms = siguiente;
        return siguiente;
      });

      setPreviewForm(null);
      setPreviewEdits({});
    } catch (e) {
      alert(`No se pudo guardar: ${e.message}`);
    } finally {
      setPreviewGuardando(false);
    }
  };

  const loadData = async ({ forzar = false } = {}) => {
    // Caché vigente: se pinta al instante y no se pide nada. Es lo que evita
    // la espera al volver de ver un formulario.
    const fresco = cacheListado.forms && (Date.now() - cacheListado.ts) < CACHE_VIDA_MS;
    if (!forzar && fresco) {
      setForms(cacheListado.forms);
      setTemplates(cacheListado.templates);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [formsResponse, templatesResponse] = await Promise.all([
        // Listado liviano: sin BodyData. Al abrir un formulario igual se pide
        // el completo a /{id}, así que traerlo acá era descargarlo para nada.
        fetch(`${API_URL_FILLED_FORMS}/lista?tamano=0`),
        fetch(API_URL_TEMPLATES)
      ]);
      if (!formsResponse.ok || !templatesResponse.ok) throw new Error('No se pudieron cargar los datos.');

      let formsDataResponse = await formsResponse.json();
      let templatesDataResponse = await templatesResponse.json();

      // El endpoint nuevo devuelve { total, items }; el viejo, un array pelado.
      // Se aceptan las dos formas para poder volver atrás sin tocar nada.
      const crudo = formsDataResponse?.items ?? formsDataResponse;
      const formsArray = Array.isArray(crudo) ? crudo : crudo?.$values || [];
      const templatesArray = Array.isArray(templatesDataResponse) ? templatesDataResponse : templatesDataResponse.$values || [];

      // CORREGIDO: Parsear bodyElements, headerFields y firmas en las plantillas
      const parsedTemplates = templatesArray.map(t => ({
        ...t,
        bodyElements: safeParse(t.bodyElements, []),
        headerFields: safeParse(t.headerFields, []),
        firmas: safeParse(t.firmas, []),
      }));
      
      // CORREGIDO: Parsear bodyData en los formularios llenados
      const parsedForms = formsArray.map(form => {
        const tpl = parsedTemplates.find(t => t.templateID === form.templateID);
        const isObsolete = tpl?.isObsolete ?? form.templateObsoleta;
        const baseNombre = tpl?.nombre || form.templateNombre || 'Plantilla Desconocida';
        return {
          ...form,
          templateNombre: isObsolete ? `${baseNombre} (OBSOLETA)` : baseNombre,
          templateCodigo: tpl?.codigo || form.templateCodigo || 'N/A',
          headerData: safeParse(form.headerData, {}),
          // El listado liviano no manda bodyData: queda vacío y se llena al
          // abrir el formulario, que es el único momento en que se usa.
          bodyData: safeParse(form.bodyData, []),
          firmasData: safeParse(form.firmasData, {}),
        };
      });

      // Ordenar las plantillas numéricamente por código (ej: FOR-CC-01 antes que FOR-CC-18)
      const sortedTemplates = parsedTemplates.sort((a, b) => {
        const codA = String(a.codigo || '');
        const codB = String(b.codigo || '');
        return codA.localeCompare(codB, undefined, { numeric: true, sensitivity: 'base' });
      });

      const ordenados = parsedForms.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      cacheListado.forms = ordenados;
      cacheListado.templates = sortedTemplates;
      cacheListado.ts = Date.now();

      setForms(ordenados);
      setTemplates(sortedTemplates); 
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Se carga una sola vez. Antes dependía de location.key, así que volver
  // atrás desde un formulario disparaba una recarga completa.
  // Para traer datos nuevos está el botón Actualizar.
  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 🎯 NUEVO: Auto-abrir formulario si viene desde Home
  useEffect(() => {
    const openPreSelectedForm = async () => {
      if (preSelectedFormId && forms.length > 0 && !selectedForm) {
        console.log('🎯 Auto-abriendo formulario desde Home:', preSelectedFormId);
        const formToView = forms.find(f => f.formID === preSelectedFormId);
        if (formToView) {
          await viewFormWithVersion(formToView);
          // Limpiar el state para que no se auto-abra de nuevo
          globalThis.history.replaceState({}, document.title);
        }
      }
    };
    
    openPreSelectedForm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preSelectedFormId, forms.length]); // Solo depende de preSelectedFormId y cantidad de forms

  const deleteForm = async (formId) => {
    if (window.confirm("¿Estás seguro de eliminar este formulario?")) {
      try {
        const response = await fetch(`${API_URL_FILLED_FORMS}/${formId}`, { method: 'DELETE' });
        if (!response.ok) throw new Error('No se pudo eliminar el formulario.');
        setForms(prev => {
          const siguiente = prev.filter(f => f.formID !== formId);
          cacheListado.forms = siguiente;   // la caché tiene que reflejar el borrado
          return siguiente;
        });
        setSelectedForm(null);
      } catch (err) {
        alert(err.message);
      }
    }
  };

  const editForm = (formId) => {
    navigate(`/edit-filled-form/${formId}`);
  };

  // 📋 Duplicar/Copiar formulario como uno nuevo
  const duplicateForm = async (form) => {
    if (!canDuplicate || !window.confirm('¿Deseas crear una copia de este formulario?')) return;
    try {
      // Obtener datos completos del formulario
      const response = await fetch(`${API_URL_FILLED_FORMS}/${form.formID}`);
      if (!response.ok) throw new Error('No se pudo obtener el formulario');
      const data = await response.json();

      const currentUser = authService.getCurrentUser();
      const payload = {
        templateID: data.templateID,
        headerData: data.headerData,
        bodyData: data.bodyData,
        firmasData: '{}',
        filledBy: currentUser?.nombre || currentUser?.username || 'Usuario desconocido',
        filledByEmail: currentUser?.email || '',
        filledByRole: currentUser?.rol || '',
        proceso: data.proceso || '',
        area: data.area || '',
      };

      const createResponse = await fetch(modo === 'Enforce' ? `${API_URL_FILLED_FORMS}/${form.formID}/duplicar` : API_URL_FILLED_FORMS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!createResponse.ok) throw new Error('No se pudo duplicar el formulario');
      const newForm = await createResponse.json();
      alert('✅ Formulario duplicado exitosamente');
      // Recargar lista con parseo correcto
      await loadData();
      // Abrir el nuevo formulario para editar
      navigate(`/edit-filled-form/${newForm.formID || newForm.FormID}`);
    } catch (err) {
      alert('❌ Error al duplicar: ' + err.message);
    }
  };

  // NUEVO: Función para ver formulario con información de versión
  const viewFormWithVersion = async (form) => {
    try {
      console.log('📋 Cargando formulario con versión:', form.formID);
      const formWithVersion = await loadFormWithVersionInfo(form.formID);
      
      // 🔧 FIX: Usar los datos del formData descargado para asegurar que bodyData esté correcto
      const formData = formWithVersion.formData;
      
      // Mantener compatibilidad con el código existente,
      // pero sobrescribir bodyData/headerData/firmasData con los parseados frescos
      const enrichedForm = {
        ...form,
        headerData: formData?.headerData ?? form.headerData,
        bodyData: formData?.bodyData ?? form.bodyData,
        firmasData: formData?.firmasData ?? form.firmasData,
        versionInfo: formWithVersion.versionInfo
      };
      
      setSelectedForm(enrichedForm);
      setSelectedFormVersionInfo(formWithVersion.versionInfo);
      
      console.log('✅ Información de versión cargada:', formWithVersion.versionInfo);
      console.log('📦 bodyData listo:', Array.isArray(enrichedForm.bodyData) ? enrichedForm.bodyData.length + ' elementos' : typeof enrichedForm.bodyData);
    } catch (error) {
      console.error('❌ Error al cargar versión:', error);
      // Si falla, mostrar el formulario sin información de versión
      setSelectedForm(form);
      setSelectedFormVersionInfo(null);
    }
  };

  // 🔐 Sincronizar viewFirmasData cuando se selecciona un formulario
  useEffect(() => {
    if (selectedForm?.firmasData) {
      setViewFirmasData({ ...selectedForm.firmasData });
    }
  }, [selectedForm]);

  // 🔍 Traer qué valores se modificaron después de guardado. Solo lo ven Admin
  //    y Costos; para el resto la pantalla queda exactamente igual que antes.
  useEffect(() => {
    if (!selectedForm?.formID || !puedeVerCambios) {
      setCambiosIdx(new Map());
      setCambiosTandas([]);
      return;
    }
    let cancelado = false;
    getCambiosFormulario(selectedForm.formID).then(({ tandas }) => {
      if (cancelado) return;
      setCambiosTandas(tandas);
      setCambiosIdx(indexarCambios(tandas));
    });
    return () => { cancelado = true; };
  }, [selectedForm?.formID, puedeVerCambios]);

  /**
   * Busca si una celda fue modificada. Se prueban varias claves porque el dato
   * puede estar guardado con la etiqueta de la columna, su id, o el sufijo
   * "_colN" de las tablas con columnas repetidas.
   */
  const buscarCambio = (...claves) => {
    if (cambiosIdx.size === 0) return null;
    for (const clave of claves) {
      if (!clave) continue;
      const encontrado = cambiosIdx.get(clave);
      if (encontrado) return encontrado;
    }
    return null;
  };

  /** Envuelve un valor mostrado marcándolo si fue modificado. */
  const marcarSiCambio = (contenido, cambio) => {
    if (!cambio) return contenido;
    return (
      <span className="valor-modificado" title={textoCambio(cambio)}>
        {contenido}
        <span className="valor-modificado-icono">✏️</span>
        <span className="valor-modificado-antes">antes: {String(cambio.antes ?? '').trim() || '(vacío)'}</span>
      </span>
    );
  };

  // ✍️ Handler para actualizar firma desde la vista
  const handleViewFirmaUpdate = async (puesto, firmaData) => {
    console.log('✍️ Actualizando firma en vista para:', puesto);

    // 🔒 El registro puede haberse pasado del límite mientras la pantalla estaba abierta.
    // El backend igual lo rechaza, pero así se avisa antes de perder la firma cargada.
    if (firmaData.firma && estaBloqueadoParaFirma(selectedForm, lockThreshold)) {
      alert(mensajeBloqueoFirma(lockThreshold));
      return;
    }

    // Auto-captura de fecha y hora
    let updatedFirmaData = { ...firmaData };
    if (firmaData.firma) {
      const now = new Date();
      // 🔧 FIX: Usar fecha LOCAL (no UTC) para evitar desfase de día en zona horaria Ecuador (UTC-5)
      const fechaActual = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
      const horaActual = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
      // 🔧 FIX: SIEMPRE capturar fecha/hora actual al firmar (no usar fallback de fecha vieja)
      updatedFirmaData = {
        ...firmaData,
        fecha: fechaActual,
        hora: horaActual,
        fechaHoraCapturada: true
      };
    }
    
    const newFirmasData = { ...viewFirmasData, [puesto]: updatedFirmaData };
    setViewFirmasData(newFirmasData);

    // Guardar automáticamente en el backend
    try {
      setSavingSignature(true);
      await updateFilledForm(selectedForm.formID, {
        templateID: selectedForm.templateID,
        headerData: selectedForm.headerData,
        bodyData: selectedForm.bodyData,
        firmasData: newFirmasData,
        observaciones: selectedForm.observaciones
      });
      
      // Actualizar el formulario en el estado local
      setSelectedForm(prev => ({
        ...prev,
        firmasData: newFirmasData
      }));
      
      // Actualizar en la lista de formularios
      setForms(prev => prev.map(f => 
        f.formID === selectedForm.formID 
          ? { ...f, firmasData: newFirmasData }
          : f
      ));
      
      console.log('✅ Firma guardada exitosamente');
    } catch (error) {
      console.error('❌ Error al guardar firma:', error);
      alert('❌ Error al guardar la firma: ' + error.message);
    } finally {
      setSavingSignature(false);
    }
  };

  const printForm = () => window.print();
  
  const exportToJSON = (form) => {
    if (!canExport) return;
    const dataStr = JSON.stringify(form, null, 2); 
    const dataBlob = new Blob([dataStr], { type: "application/json" }); 
    const url = URL.createObjectURL(dataBlob); 
    const link = document.createElement("a"); 
    link.href = url; 
    link.download = `${form.templateCodigo}_${new Date(form.createdAt).toISOString().split("T")[0]}.json`; 
    link.click();
  };

  // NUEVO: Exportar a PDF usando endpoint /with-template
  const handleExportPDF = async (form) => {
    if (!canExport) return;
    try {
      console.log('📄 Exportando formulario a PDF...', form);
      
      // Usar el endpoint /with-template que parsea todos los datos
      const response = await fetch(`${API_URL_FILLED_FORMS}/${form.formID}/with-template`);
      if (!response.ok) {
        throw new Error(`Error ${response.status}: No se pudo cargar los datos del formulario`);
      }
      
      const formData = await response.json();
      console.log('📦 Datos completos recibidos:', formData);
      console.log('� DEBUG createdAt:', {
        'formData.createdAt': formData.createdAt,
        'formData.CreatedAt': formData.CreatedAt,
        'type': typeof formData.createdAt
      });
      console.log('�📊 formData.data.body:', JSON.stringify(formData.data.body, null, 2));
      console.log('📋 formData.template.structure.bodyElements:', JSON.stringify(formData.template.structure.bodyElements, null, 2));
      
      // Transformar estructura del endpoint al formato esperado por el servicio PDF
      const fechaVersionPDF = formData.template?.fechaVersion || formData.template?.FechaVersion || formData.fechaVersion || formData.FechaVersion || null;
      const transformedData = {
        formID: formData.formID,
        templateID: formData.templateID,
        createdAt: formData.createdAt || formData.CreatedAt || formData.created_at,
        fechaVersion: fechaVersionPDF,
        templateCreatedAt: formData.template?.CreatedAt || formData.template?.createdAt || null,
        tipoProducto: formData.tipoProducto,
        observaciones: formData.observaciones,
        templateCodigo: formData.template.codigo,
        templateNombre: formData.template.nombre,
        version: formData.template.version,
        headerData: formData.data.header,
        bodyData: formData.data.body,
        firmasData: formData.data.firmas
      };
      
      const templateStructure = {
        codigo: formData.template?.codigo,
        nombre: formData.template?.nombre,
        version: formData.template?.version,
        fechaVersion: fechaVersionPDF,
        bodyElements: formData.template?.structure?.bodyElements,
        headerFields: formData.template?.structure?.headerFields,
        firmas: formData.template?.structure?.firmas
      };
      
      console.log('🔄 Datos transformados:', { transformedData, templateStructure });
      
      // Los datos ya vienen parseados desde el backend
      const result = await exportFormToPDF(transformedData, templateStructure);
      if (result.success) {
        alert(`✅ PDF generado exitosamente: ${result.fileName}`);
      }
    } catch (error) {
      console.error('❌ Error al exportar PDF:', error);
      alert(`❌ Error al generar PDF: ${error.message}`);
    }
  };

  // NUEVO: Exportar a Excel usando endpoint /with-template
  const handleExportExcel = async (form) => {
    if (!canExport) return;
    try {
      console.log('📊 Exportando formulario a Excel...', form);
      
      // Usar el endpoint /with-template que parsea todos los datos
      const response = await fetch(`${API_URL_FILLED_FORMS}/${form.formID}/with-template`);
      if (!response.ok) {
        throw new Error(`Error ${response.status}: No se pudo cargar los datos del formulario`);
      }
      
      const formData = await response.json();
      console.log('📦 Datos completos recibidos:', formData);
      
      // Transformar estructura del endpoint al formato esperado por el servicio Excel
      const fechaVersionExcel = formData.template?.fechaVersion || formData.template?.FechaVersion || formData.fechaVersion || formData.FechaVersion || null;
      const transformedData = {
        formID: formData.formID,
        templateID: formData.templateID,
        createdAt: formData.createdAt || formData.CreatedAt || formData.created_at,
        fechaVersion: fechaVersionExcel,
        templateCreatedAt: formData.template?.CreatedAt || formData.template?.createdAt || null,
        tipoProducto: formData.tipoProducto,
        observaciones: formData.observaciones,
        templateCodigo: formData.template.codigo,
        templateNombre: formData.template.nombre,
        version: formData.template.version,
        headerData: formData.data.header,
        bodyData: formData.data.body,
        firmasData: formData.data.firmas
      };
      
      const templateStructure = {
        codigo: formData.template?.codigo,
        nombre: formData.template?.nombre,
        version: formData.template?.version,
        fechaVersion: fechaVersionExcel,
        bodyElements: formData.template?.structure?.bodyElements,
        headerFields: formData.template?.structure?.headerFields,
        firmas: formData.template?.structure?.firmas
      };
      
      console.log('🔄 Datos transformados:', { transformedData, templateStructure });
      
      // Los datos ya vienen parseados desde el backend
      const result = await exportFormToExcel(transformedData, templateStructure);
      if (result.success) {
        alert(`✅ Excel generado exitosamente: ${result.fileName}`);
      }
    } catch (error) {
      console.error('Error al exportar Excel:', error);
      alert(`❌ Error al generar Excel: ${error.message}`);
    }
  };

  // 📧 NUEVO: Enviar formulario por correo electrónico
  const openEmailModal = (form) => {
    if (!canEmail) return;
    setEmailFormTarget(form);
    // 🆕 Pre-llenar destinatarios con emails de los firmantes
    const firmaEmails = [];
    if (form.firmasData && typeof form.firmasData === 'object') {
      Object.values(form.firmasData).forEach(data => {
        if (data && data.email && data.email.includes('@')) {
          firmaEmails.push(data.email);
        }
      });
    }
    setEmailTo(firmaEmails.length > 0 ? firmaEmails.join(', ') : '');
    setShowEmailModal(true);
  };

  const handleSendEmail = async () => {
    if (!canEmail) return;
    if (!emailTo || !emailTo.includes('@')) {
      alert('⚠️ Ingresa un email válido');
      return;
    }

    setSendingEmail(true);
    try {
      const form = emailFormTarget;
      const correspondingTpl = templates.find(t => t.templateID === form.templateID);

      // Construir header data
      const headerData = {};
      if (form.headerData && typeof form.headerData === 'object') {
        Object.entries(form.headerData).forEach(([key, value]) => {
          headerData[key] = value || '';
        });
      }

      // Construir body sections
      const bodySections = [];
      if (correspondingTpl && form.bodyData && Array.isArray(form.bodyData)) {
        form.bodyData.forEach((elementData, idx) => {
          const templateElement = correspondingTpl.bodyElements?.[idx];
          if (!templateElement) return;

          if (templateElement.type === 'table') {
            let tableRows = [];
            if (elementData?.rows && Array.isArray(elementData.rows)) {
              tableRows = elementData.rows;
            } else if (elementData?.data && Array.isArray(elementData.data)) {
              tableRows = elementData.data;
            } else if (Array.isArray(elementData)) {
              tableRows = elementData;
            }

            const columns = (templateElement.columns || []).map(col => col.label || col.header || col.name || col.id || '');
            
            // Mapear rows a columnas correctas
            const mappedRows = tableRows.map(row => {
              const safeRow = row || {};
              const mapped = {};
              columns.forEach(colLabel => {
                // Buscar valor con lógica similar a la de renderizado
                let val = safeRow[colLabel];
                if (val === undefined || val === null || val === '') {
                  const foundKey = Object.keys(safeRow).find(k => 
                    k.toUpperCase().replace(/[^A-Z0-9]/g, '') === colLabel.toUpperCase().replace(/[^A-Z0-9]/g, '')
                  );
                  if (foundKey) val = safeRow[foundKey];
                }
                mapped[colLabel] = val !== undefined && val !== null ? String(val) : '-';
              });
              return mapped;
            });

            bodySections.push({
              title: templateElement.title || `Tabla ${idx + 1}`,
              type: 'table',
              columns: columns,
              rows: mappedRows,
            });
          } else if (templateElement.type === 'section') {
            const sectionData = elementData?.data || {};
            bodySections.push({
              title: templateElement.title || `Sección ${idx + 1}`,
              type: 'section',
              data: sectionData,
            });
          }
        });
      }

      // Construir firmas
      const firmas = [];
      if (form.firmasData && typeof form.firmasData === 'object') {
        Object.entries(form.firmasData).forEach(([puesto, data]) => {
          firmas.push({
            puesto: puesto,
            nombre: data?.nombre || null,
            fecha: data?.fecha || null,
            tieneFirma: !!(data?.firma?.url || data?.firma?.base64),
          });
        });
      }

      const requestBody = {
        email: emailTo,
        formName: form.templateNombre || 'Formulario',
        formCode: form.templateCodigo || 'N/A',
        createdAt: new Date(form.createdAt).toLocaleString('es-EC'),
        observaciones: form.observaciones || '',
        headerData: headerData,
        bodySections: bodySections,
        firmas: firmas,
      };

      console.log('📧 Enviando formulario por correo:', requestBody);

      const response = await fetch(`${API_BASE_URL}/Alerts/send-form`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });

      const result = await response.json();

      if (response.ok && result.success) {
        alert(`✅ ${result.message}`);
        setShowEmailModal(false);
        setEmailTo('');
      } else {
        alert(`❌ ${result.message || 'Error al enviar el correo'}`);
      }
    } catch (error) {
      console.error('❌ Error al enviar email:', error);
      alert(`❌ Error al enviar el correo: ${error.message}`);
    } finally {
      setSendingEmail(false);
    }
  };

  // 🔍 FILTRADO MEJORADO: Template + Rango de Fechas
  const filteredForms = forms.filter((form) => {
    // Filtro por template (dropdown)
    const matchesTemplate = filterTemplate ? form.templateCodigo === filterTemplate : true;

    // 🔍 Filtro por búsqueda de texto (código o nombre)
    const textoBusqueda = normalizarTextoBusqueda(searchCode);
    const matchesSearch = textoBusqueda ? textoFormularioBusqueda(form).includes(textoBusqueda) : true;
    
    // Filtro por rango de fechas: manda la FECHA ESCRITA DENTRO del formulario.
    // Un registro del día 30 que se guardó al otro día salía como "31" y no lo
    // encontraba ninguna de las dos búsquedas. Se compara texto 'YYYY-MM-DD'
    // contra 'YYYY-MM-DD', así que no hay corrimientos de zona horaria.
    const matchesDateRange = entraEnRango(form, startDate, endDate);
    
    return matchesTemplate && matchesSearch && matchesDateRange;
  });

  // 📄 Lógica de Paginación
  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentItems = filteredForms.slice(indexOfFirstItem, indexOfLastItem);
  const totalPages = Math.ceil(filteredForms.length / itemsPerPage);

  const nextPage = () => setCurrentPage((prev) => Math.min(prev + 1, totalPages));
  const prevPage = () => setCurrentPage((prev) => Math.max(prev - 1, 1));
  const goToPage = (page) => setCurrentPage(page);

  if (loading) return <div className="view-forms"><h1>Cargando formularios...</h1></div>;
  if (error) return <div className="view-forms"><h1 className="error-message">Error: {error}</h1></div>;

  if (selectedForm) {
    // Usar el snapshot del template si está disponible (versión histórica)
    // Si no, buscar el template actual de la lista
    let correspondingTemplate;
    // El template actual (con defaultValues actualizados)
    const currentTemplate = templates.find(t => String(t.templateID) === String(selectedForm.templateID));

    if (selectedFormVersionInfo && selectedFormVersionInfo.templateSnapshot) {
      // Usar el snapshot para bodyElements (estructura del formulario cuando fue llenado)
      // pero fusionar con los headerFields actuales para mostrar los campos con defaultValue correctamente
      console.log('📸 Usando snapshot de template (versión histórica)');
      const snapshot = selectedFormVersionInfo.templateSnapshot;

      const rawSnapshotBe = Array.isArray(snapshot?.bodyElements) ? snapshot.bodyElements : (typeof snapshot?.bodyElements === 'string' ? safeParse(snapshot.bodyElements, []) : []);
      const rawCurrentBe = Array.isArray(currentTemplate?.bodyElements) ? currentTemplate.bodyElements : (typeof currentTemplate?.bodyElements === 'string' ? safeParse(currentTemplate.bodyElements, []) : []);

      // 🔧 FIX: Fusionar campos 'nota' del template actual en las secciones del snapshot
      // Los campos nota son estáticos (no dependen de datos guardados) y pueden haberse añadido
      // al template después de que el formulario fue llenado.
      const mergedBodyElements = rawSnapshotBe.map((snapshotEl, idx) => {
        // Emparejar con el bloque actual por id o por título (antes solo se
        // buscaban secciones, así que las tablas no se fusionaban).
        const currentEl = rawCurrentBe.find(
          el => el?.type === snapshotEl?.type && (el.id === snapshotEl.id || el.title === snapshotEl.title)
        ) || rawCurrentBe?.[idx];

        // 📐 TABLAS: si el snapshot no trae la unidad de una columna porque se
        // agregó después (ej. "°C" en temperatura), se toma la de la plantilla
        // actual. Antes el visor mostraba "-20" sin el "°C".
        if (snapshotEl?.type === 'table' && currentEl?.type === 'table') {
          const parseCols = (v) => Array.isArray(v) ? v : (typeof v === 'string' ? safeParse(v, []) : []);
          const colsSnapshot = parseCols(snapshotEl.columns);
          const colsActual = parseCols(currentEl.columns);
          if (colsSnapshot.length > 0) {
            const cols = colsSnapshot.map(c => {
              const actual = colsActual.find(x =>
                String(x.label || x.name || '').trim() === String(c.label || c.name || '').trim());
              return { ...c, unit: c.unit || actual?.unit || '' };
            });
            return { ...snapshotEl, columns: cols };
          }
        }

        if (snapshotEl?.type !== 'section') return snapshotEl;
        if (!currentEl || currentEl.type !== 'section') return snapshotEl;
        // Agregar campos nota del template actual que no existen en el snapshot
        const rawSnapshotFields = Array.isArray(snapshotEl.fields) ? snapshotEl.fields : (typeof snapshotEl.fields === 'string' ? safeParse(snapshotEl.fields, []) : []);
        const rawCurrentFields = Array.isArray(currentEl.fields) ? currentEl.fields : (typeof currentEl.fields === 'string' ? safeParse(currentEl.fields, []) : []);
        const existingLabels = new Set(rawSnapshotFields.map(f => f?.label));
        const notaFieldsToAdd = rawCurrentFields.filter(
          f => f?.type === 'nota' && !existingLabels.has(f.label)
        );
        if (notaFieldsToAdd.length === 0) return { ...snapshotEl, fields: rawSnapshotFields };
        return { ...snapshotEl, fields: [...rawSnapshotFields, ...notaFieldsToAdd] };
      });

      const rawCurrentHf = Array.isArray(currentTemplate?.headerFields) ? currentTemplate.headerFields : (typeof currentTemplate?.headerFields === 'string' ? safeParse(currentTemplate.headerFields, []) : []);
      const rawSnapshotHf = Array.isArray(snapshot?.headerFields) ? snapshot.headerFields : (typeof snapshot?.headerFields === 'string' ? safeParse(snapshot.headerFields, []) : []);

      // Las firmas del snapshot pueden venir como TEXTO JSON en vez de array,
      // según cómo se haya guardado ese formulario. Sin normalizarlas, el
      // .map() de la sección de firmas rompía la pantalla entera con
      // "templateFirmas.map is not a function".
      const normalizarFirmas = (v) => {
        if (Array.isArray(v)) return v;
        if (typeof v === 'string') {
          const parsed = safeParse(v, []);
          return Array.isArray(parsed) ? parsed : [];
        }
        return [];
      };
      const firmasSnapshot = normalizarFirmas(snapshot?.firmas);
      const firmasActuales = normalizarFirmas(currentTemplate?.firmas);

      correspondingTemplate = {
        ...snapshot,
        // Las del snapshot son las que valían cuando se llenó el formulario;
        // si ese no las trae, se usan las de la plantilla actual.
        firmas: firmasSnapshot.length > 0 ? firmasSnapshot : firmasActuales,

        // Si el snapshot quedó SIN bodyElements —pasa con formularios guardados
        // antes de que se empezara a versionar la estructura— se usan los de la
        // plantilla actual. Sin este respaldo el formulario se abría mostrando
        // solo el encabezado y las firmas: las tablas de MATERIA PRIMA y
        // Producción simplemente no se dibujaban, y parecía un registro vacío.
        bodyElements: mergedBodyElements.length > 0 ? mergedBodyElements : rawCurrentBe,
        // Usar headerFields del template actual si tiene más campos (p.ej. campos con defaultValue añadidos después)
        headerFields: rawCurrentHf.length >= rawSnapshotHf.length ? rawCurrentHf : rawSnapshotHf,
        // Siempre usar fechaVersion del template actual (es la fecha de versión registrada en la plantilla)
        fechaVersion: currentTemplate?.fechaVersion || snapshot?.fechaVersion || null,
      };
    } else {
      // Buscar el template actual en la lista (comparar como string para evitar Number vs String mismatch)
      console.log('📋 Usando template actual de la lista');
      correspondingTemplate = {
        ...currentTemplate,
        // Idem: puede venir como texto JSON según cómo se cargó la plantilla.
        firmas: Array.isArray(currentTemplate?.firmas)
          ? currentTemplate.firmas
          : (typeof currentTemplate?.firmas === 'string' ? safeParse(currentTemplate.firmas, []) : []),
      };
    }

    return (
      <FormSectionErrorBoundary sectionTitle="Visor Completo de Formulario">
      <div className="view-forms">
        <div className="form-viewer-header">
          <button onClick={() => setSelectedForm(null)} className="btn-back">← Volver a la lista</button>
          <div className="viewer-actions">
            <button onClick={printForm} className="btn-secondary">🖨️ Imprimir</button>
            <button
              onClick={() => setCompararAbierto(true)}
              className="btn-secondary"
              title="Comparar este registro con otro del mismo formulario (para detectar cargas duplicadas)"
            >🔍 Comparar</button>
            {(() => {
              // Verificar si todas las firmas requeridas están completas
              const requiredFirmas = Array.isArray(correspondingTemplate?.firmas) ? correspondingTemplate.firmas : (typeof correspondingTemplate?.firmas === 'string' ? safeParse(correspondingTemplate.firmas, []) : []);
              const firmasData = selectedForm?.firmasData || {};
              const allSigned = requiredFirmas.length === 0 || requiredFirmas.every(f => {
                const d = firmasData[f.puesto];
                return d && (d.imagenUrl || d.imagen || d.firma || d.nombre);
              });
              return (
                <button
                  hidden={!canExport} onClick={() => handleExportPDF(selectedForm)}
                  className="btn-pdf"
                  title={allSigned ? 'Exportar a PDF' : 'Firmas pendientes — el PDF se habilita al completar todas las firmas'}
                  disabled={!allSigned}
                  style={!allSigned ? { opacity: 0.5, cursor: 'not-allowed' } : {}}
                >
                  📄 PDF{!allSigned ? ' 🔒' : ''}
                </button>
              );
            })()}
            {canExport && <button onClick={() => handleExportExcel(selectedForm)} className="btn-excel" title="Exportar a Excel">📊 Excel</button>}
            {canEmail && <button onClick={() => openEmailModal(selectedForm)} className="btn-email" title="Enviar por correo">📧 Correo</button>}
            {canExport && <button onClick={() => exportToJSON(selectedForm)} className="btn-secondary">📥 JSON</button>}
            {canDuplicate && (
              <button onClick={() => duplicateForm(selectedForm)} className="btn-secondary" title="Duplicar formulario">📋 Copiar</button>
            )}
            {canEdit && (
              <button onClick={() => editForm(selectedForm.formID)} className="btn-primary">✏️ Editar</button>
            )}
            {canDelete && (
              <button onClick={() => deleteForm(selectedForm.formID)} className="btn-danger">🗑️ Eliminar</button>
            )}
          </div>
        </div>
        <FormSectionErrorBoundary sectionTitle="Documento Principal">
        <div className="form-viewer-document">
          {(() => {
            // 📅 FECHA: Usar fechaVersion del template (fecha de versión de la plantilla)
            const rawFecha = correspondingTemplate?.fechaVersion || correspondingTemplate?.FechaVersion
                          || correspondingTemplate?.createdAt || correspondingTemplate?.CreatedAt;
            const fechaFinal = rawFecha ? new Date(rawFecha).toLocaleDateString("es-EC") : "Sin fecha";
            
            return (
              <FormHeader 
                title={selectedForm.templateNombre} 
                code={selectedForm.templateCodigo} 
                version={selectedFormVersionInfo?.currentVersion || selectedForm.version || correspondingTemplate?.version || "1"} 
                date={fechaFinal}
                tipoProducto={selectedForm.tipoProducto} // 🦐🐟 NUEVO: Pasar tipo de producto
              />
            );
          })()}
          
          {/* NUEVO: Indicador de versión de plantilla */}
          {selectedFormVersionInfo && (
            <VersionIndicator 
              versionInfo={selectedFormVersionInfo}
              templateInfo={{ nombre: selectedForm.templateNombre, codigo: selectedForm.templateCodigo }}
            />
          )}
          
          {/* 🔍 AVISO DE MODIFICACIONES (solo Admin y Costos) */}
          {puedeVerCambios && cambiosIdx.size > 0 && (
            <div className="aviso-modificado">
              <div className="aviso-modificado-cabecera">
                <span className="aviso-modificado-titulo">
                  ✏️ Este reporte fue modificado después de guardado —{' '}
                  <strong>{cambiosIdx.size} valor{cambiosIdx.size !== 1 ? 'es' : ''}</strong>
                </span>
                <button
                  type="button"
                  className="aviso-modificado-btn"
                  onClick={() => setVerPanelCambios(v => !v)}
                >
                  {verPanelCambios ? '▲ Ocultar detalle' : '▼ Ver detalle'}
                </button>
              </div>
              <div className="aviso-modificado-sub">
                Los valores tocados quedan marcados con ✏️ dentro del formulario, con lo que decían antes.
                {cambiosTandas.length > 0 && (
                  <> Última modificación:{' '}
                    <strong>{cambiosTandas[0].changedBy || '(sin identificar)'}</strong>
                    {cambiosTandas[0].updatedAt && ` · ${new Date(cambiosTandas[0].updatedAt).toLocaleString('es-ES')}`}
                  </>
                )}
              </div>

              {verPanelCambios && (
                <div className="aviso-modificado-tabla-wrap">
                  <table className="aviso-modificado-tabla">
                    <thead>
                      <tr>
                        <th>Quién</th>
                        <th>Cuándo</th>
                        <th>Dónde</th>
                        <th>Antes</th>
                        <th>Ahora</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cambiosTandas.map((tanda) => {
                        const detalle = tanda?.cambios?.['$values'] ?? tanda?.cambios ?? [];
                        return (Array.isArray(detalle) ? detalle : []).map((c, i) => (
                          <tr key={`${tanda.id}-${i}`}>
                            <td>
                              {tanda.changedBy || '(sin identificar)'}
                              {tanda.changedByRole && (
                                <span className="aviso-modificado-rol">{tanda.changedByRole}</span>
                              )}
                            </td>
                            <td>{tanda.updatedAt ? new Date(tanda.updatedAt).toLocaleString('es-ES') : '—'}</td>
                            <td>
                              {c.ambito === 'encabezado'
                                ? 'Encabezado'
                                : c.ambito === 'tabla'
                                  ? `Tabla ${Number(c.elemento) + 1} · fila ${Number(c.fila) + 1}`
                                  : `Sección ${Number(c.elemento) + 1}`}
                              {' · '}<strong>{c.campo}</strong>
                            </td>
                            <td className="aviso-modificado-antes-celda">{String(c.antes ?? '').trim() || '(vacío)'}</td>
                            <td className="aviso-modificado-ahora-celda">{String(c.despues ?? '').trim() || '(vacío)'}</td>
                          </tr>
                        ));
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Campos del Header usando el template */}
          {(() => {
            const rawHf = Array.isArray(correspondingTemplate?.headerFields) ? correspondingTemplate.headerFields : (typeof correspondingTemplate?.headerFields === 'string' ? safeParse(correspondingTemplate.headerFields, []) : []);
            return rawHf.length > 0 ? (
            <div className="data-section">
              <h3>Información General</h3>
              <div className="data-grid">
                {(() => {
                  const normalizeString = (str) => str?.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
                  // Render all template-defined fields
                  const renderedKeys = new Set();
                  const items = rawHf.map((field, index) => {
                    let value = selectedForm.headerData?.[field.label] 
                             || selectedForm.headerData?.[field.name] 
                             || selectedForm.headerData?.[field.id];
                    
                    if (!value) {
                      const normalizedFieldLabel = normalizeString(field.label);
                      const matchingKey = Object.keys(selectedForm.headerData || {}).find(key => 
                        normalizeString(key) === normalizedFieldLabel
                      );
                      if (matchingKey) renderedKeys.add(matchingKey);
                      // Usar el valor guardado solo si no está vacío; si está vacío usar defaultValue
                      const savedVal = matchingKey ? selectedForm.headerData[matchingKey] : undefined;
                      if (savedVal) {
                        value = savedVal;
                      } else if (field.defaultValue) {
                        value = field.defaultValue;
                      }
                    } else {
                      renderedKeys.add(field.label);
                      renderedKeys.add(field.name);
                      renderedKeys.add(field.id);
                    }
                    
                    const isImg = typeof value === 'string' && isImageUrl(value);
                    const isTextarea = field.type === 'textarea' || (typeof value === 'string' && value.length > 60);
                    // Siempre pasar por renderCellValue para formatear fechas ISO (quita la T)
                    const displayValue = renderCellValue(value, field.type);
                    // 🔍 ¿Este valor del encabezado fue modificado después?
                    const cambio = buscarCambio(
                      claveEncabezado(field.label), claveEncabezado(field.name), claveEncabezado(field.id),
                    );
                    return (
                      <div key={index} className={`data-item ${isImg ? 'data-item-image' : ''}`} style={isImg ? { gridColumn: '1 / -1' } : {}}>
                        <span className="data-label">{field.label || field.name || field.id}:</span>
                        {isTextarea && !isImg ? (
                          <div style={{
                            border: '1.5px solid #7c3aed', borderRadius: '6px', padding: '8px 10px',
                            background: '#faf5ff', color: '#4c1d95', fontSize: '0.875rem',
                            lineHeight: '1.5', whiteSpace: 'pre-wrap', minHeight: '36px'
                          }}>{marcarSiCambio(displayValue, cambio)}</div>
                        ) : (
                          <div className="data-value">{marcarSiCambio(displayValue, cambio)}</div>
                        )}
                      </div>
                    );
                  });
                  // Also render any extra fields stored in headerData but not in template definition
                  const extraItems = Object.entries(selectedForm.headerData || {})
                    .filter(([key, val]) => val && !renderedKeys.has(key) && !String(key).toLowerCase().startsWith('unlock'))
                    .map(([key, val], i) => {
                      const displayValue = renderCellValue(val, 'text');
                      const isImg = typeof val === 'string' && isImageUrl(val);
                      return (
                        <div key={`extra-${i}`} className={`data-item ${isImg ? 'data-item-image' : ''}`} style={isImg ? { gridColumn: '1 / -1' } : {}}>
                          <span className="data-label">{key}:</span>
                          <div className="data-value">{displayValue}</div>
                        </div>
                      );
                    });
                  const supervisaVal = correspondingTemplate?.supervisa || selectedForm?.supervisa;
                  if (supervisaVal) {
                    extraItems.push(
                      <div key="supervisa" className="data-item">
                        <span className="data-label">Proceso - Productivo:</span>
                        <div className="data-value">{supervisaVal}</div>
                      </div>
                    );
                  }
                  return [...items, ...extraItems];
                })()}
              </div>
            </div>
          ) : selectedForm.headerData && Object.keys(selectedForm.headerData).some(k => selectedForm.headerData[k]) ? (
            <div className="data-section">
              <h3>Información General</h3>
              <div className="data-grid">
                {Object.entries(selectedForm.headerData)
                  .filter(([key, val]) => val && !String(key).toLowerCase().startsWith('unlock'))
                  .map(([key, val], i) => {
                    const displayValue = renderCellValue(val, 'text');
                    const isImg = typeof val === 'string' && isImageUrl(val);
                    return (
                      <div key={i} className={`data-item ${isImg ? 'data-item-image' : ''}`} style={isImg ? { gridColumn: '1 / -1' } : {}}>
                        <span className="data-label">{key}:</span>
                        <div className="data-value">{displayValue}</div>
                      </div>
                    );
                  })}
                {(correspondingTemplate?.supervisa || selectedForm?.supervisa) && (
                  <div className="data-item">
                    <span className="data-label">Proceso - Productivo:</span>
                    <div className="data-value">{correspondingTemplate?.supervisa || selectedForm?.supervisa}</div>
                  </div>
                )}
              </div>
            </div>
          ) : null;
          })()}

          {/* --- NUEVO: RENDERIZADO DEL CUERPO DINÁMICO --- */}
          {(() => {
            const rawBodyElements = Array.isArray(correspondingTemplate?.bodyElements) ? correspondingTemplate.bodyElements : (typeof correspondingTemplate?.bodyElements === 'string' ? safeParse(correspondingTemplate.bodyElements, []) : []);
            const savedBodyData = Array.isArray(selectedForm?.bodyData) ? selectedForm.bodyData : (typeof selectedForm?.bodyData === 'string' ? safeParse(selectedForm.bodyData, []) : []);

            // Sin estructura no se puede dibujar nada, pero devolver null a secas
            // hacía que el formulario se viera "completo" con solo encabezado y
            // firmas: nadie podía saber que faltaban las tablas.
            if (!rawBodyElements.length) {
              const tieneDatos = savedBodyData.some(bd => {
                const filas = bd?.data ?? bd?.rows;
                return Array.isArray(filas) ? filas.length > 0 : !!filas;
              });
              return (
                <div className="data-section" style={{ background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '8px', padding: '14px 16px' }}>
                  <div style={{ fontWeight: 700, color: '#92400e', marginBottom: '4px' }}>
                    ⚠️ No se pudo cargar la estructura del formulario
                  </div>
                  <div style={{ fontSize: '13px', color: '#78350f', lineHeight: 1.6 }}>
                    {tieneDatos
                      ? 'El formulario TIENE datos guardados, pero falta la definición de sus tablas, así que no se pueden mostrar. Los datos no se perdieron.'
                      : 'Esta plantilla no tiene tablas ni secciones definidas.'}
                  </div>
                </div>
              );
            }

            return rawBodyElements.map((templateElement, elementIndex) => {
              if (!templateElement) return null;
              // Buscar el dato correspondiente por ID primero (robusto ante re-ordenamiento), luego por índice
              let elementData = null;
              if (templateElement.id !== undefined && templateElement.id !== null) {
                const byId = savedBodyData.find(bd =>
                  bd !== null && bd !== undefined &&
                  (bd.id === templateElement.id || String(bd.id) === String(templateElement.id))
                );
                elementData = byId !== undefined ? byId : (savedBodyData[elementIndex] ?? null);
              } else {
                elementData = savedBodyData[elementIndex] ?? null;
              }
              
              // 👁️ Ocultar tabla/sección completa si está marcada como hidden (3 variantes, igual que PDF/Excel)
              if (elementData?.data?._isHidden || elementData?.rows?._isHidden || elementData?._isHidden) {
                return null;
              }

              // Renderizar una SECCIÓN
              if (templateElement.type === 'section') {
                // 🔧 FIX: Soportar tanto elementData.data como elementData.rows para secciones
                const sectionData = (elementData && (elementData.data || elementData.rows)) ? (elementData.data || elementData.rows) : {};
                const rawFields = Array.isArray(templateElement.fields) ? templateElement.fields : (typeof templateElement.fields === 'string' ? safeParse(templateElement.fields, []) : []);
                return (
                  <div key={templateElement.id} className="data-section">
                    <h3>{templateElement.title}</h3>
                    <div className="data-grid">
                      {rawFields.map((fieldDef) => {
                        if (elementData?.hiddenFields?.[fieldDef.label || fieldDef.name] || fieldDef.isHidden) return null;
                      // Nota estática: mostrar como advertencia, no como dato llenado
                      if (fieldDef.type === 'nota') {
                        const texto = fieldDef.staticContent || '';
                        if (!texto) return null;
                        return (
                          <div key={fieldDef.label} style={{ gridColumn: '1 / -1', borderLeft: '5px solid #f59e0b', background: '#fffbeb', border: '1.5px solid #f59e0b', borderRadius: '6px', padding: '10px 14px', fontSize: '0.88rem', lineHeight: '1.7', color: '#78350f', margin: '4px 0' }}>
                            <span style={{ fontWeight: 700, marginRight: '6px' }}>⚠️ {fieldDef.label}:</span>
                            <TextoEnriquecido texto={texto} enLinea />
                          </div>
                        );
                      }
                      // Imagen estática: mostrar la imagen fija
                      if (fieldDef.type === 'image' && fieldDef.staticImage) {
                        return (
                          <div key={fieldDef.label} style={{ gridColumn: '1 / -1' }}>
                            <span className="data-label">{fieldDef.label}:</span>
                            <img
                              src={fieldDef.staticImage}
                              alt={fieldDef.label}
                              className="vi-miniatura"
                              onClick={() => descargarImagen(fieldDef.staticImage, fieldDef.label)}
                              title="Clic para descargarla"
                              style={{ maxWidth: '100%', maxHeight: '650px', borderRadius: '6px', display: 'block', marginTop: '6px' }}
                            />
                          </div>
                        );
                      }
                      // Campo normal: buscar el valor llenado
                      const key = fieldDef.label;
                      const value = sectionData[key];
                      // Imagen subida por usuario
                      if (fieldDef.type === 'image' && value) {
                        return (
                          <div key={key} style={{ gridColumn: '1 / -1' }}>
                            <span className="data-label">{key}:</span>
                            <img
                              src={urlImagen(value)}
                              alt={key}
                              className="vi-miniatura"
                              onClick={() => descargarImagen(value, key)}
                              title="Clic para descargarla"
                              style={{ maxWidth: '100%', maxHeight: '650px', borderRadius: '6px', display: 'block', marginTop: '6px', border: '1px solid #e5e7eb' }}
                            />
                          </div>
                        );
                      }
                      // ── Checkbox con opciones múltiples ──
                      if ((fieldDef.type === 'checkbox' || fieldDef.type === 'radio') && fieldDef.options && fieldDef.options.length > 0) {
                        const strVal = value != null ? String(value).trim() : '';
                        const upperVal = strVal.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                        // Multi-selección: parsear valores separados por coma
                        let selectedValues = (strVal && strVal !== '-' && !['SI','SÍ','YES','TRUE','1','NO','FALSE','0'].includes(upperVal))
                          ? strVal.split(',').map(v => v.trim()).filter(Boolean)
                          : [];
                        const isSingleTrue = upperVal === 'SI' || upperVal === 'SÍ' || upperVal === 'YES' || upperVal === 'TRUE' || upperVal === '1';
                        // Compatibilidad: si no hay valor en la clave única, buscar opciones como claves individuales en sectionData (estructura antigua)
                        if (!isSingleTrue && selectedValues.length === 0) {
                          const fromIndividualKeys = fieldDef.options.filter(opt => {
                            const v = sectionData[opt];
                            if (v == null) return false;
                            const u = String(v).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
                            return u === 'SI' || u === 'SÍ' || u === 'YES' || u === 'TRUE' || u === '1';
                          });
                          selectedValues = fromIndividualKeys;
                        }
                        return (
                          <div key={key} style={{ gridColumn: '1 / -1' }}>
                            <span className="data-label" style={{ display: 'block', marginBottom: '6px' }}>{key}:</span>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', paddingLeft: '4px' }}>
                              {fieldDef.options.map((opt, oi) => {
                                const checked = isSingleTrue || selectedValues.includes(opt);
                                return (
                                  <span key={oi} style={{
                                    display: 'inline-flex', alignItems: 'center', gap: '5px',
                                    padding: '3px 10px', borderRadius: '14px', fontSize: '0.83em',
                                    fontWeight: checked ? '700' : '400',
                                    background: checked ? '#d1fae5' : '#f3f4f6',
                                    color: checked ? '#065f46' : '#9ca3af',
                                    border: checked ? '1px solid #6ee7b7' : '1px solid #e5e7eb',
                                  }}>
                                    {checked ? '✓' : '☐'} {opt}
                                  </span>
                                );
                              })}
                              {selectedValues.length === 0 && !isSingleTrue && (
                                <span style={{ color: '#9ca3af', fontSize: '0.85em', fontStyle: 'italic' }}>— Sin selección</span>
                              )}
                            </div>
                          </div>
                        );
                      }
                      const isImg = typeof value === 'string' && isImageUrl(value);
                      const cambioCampo = buscarCambio(claveCampoSeccion(elementIndex, key));
                      return (
                        <div key={key} className={`data-item ${isImg ? 'data-item-image' : ''}`} style={isImg ? { gridColumn: '1 / -1' } : {}}>
                          <span className="data-label">{key}:</span>
                          <div className="data-value">{marcarSiCambio(renderCellValue(value, fieldDef.type), cambioCampo)}</div>
                        </div>
                      );
                    }) || Object.entries(sectionData).map(([key, value]) => {
                      const isImg = typeof value === 'string' && isImageUrl(value);
                      const cambioCampo = buscarCambio(claveCampoSeccion(elementIndex, key));
                      return (
                        <div key={key} className={`data-item ${isImg ? 'data-item-image' : ''}`} style={isImg ? { gridColumn: '1 / -1' } : {}}>
                          <span className="data-label">{key}:</span>
                          <div className="data-value">{marcarSiCambio(renderCellValue(value, null), cambioCampo)}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            }

            // Renderizar una TABLA
            if (templateElement.type === 'table') {
              // Manejo seguro de datos de tabla con múltiples formatos
              let tableRows = [];
              
              if (elementData) {
                // Formato nuevo: {rows: [...]}
                if (elementData.rows && Array.isArray(elementData.rows)) {
                  tableRows = elementData.rows;
                }
                // Formato legacy: {data: [...]}
                else if (elementData.data && Array.isArray(elementData.data)) {
                  tableRows = elementData.data;
                }
                // Si elementData es directamente un array
                else if (Array.isArray(elementData)) {
                  tableRows = elementData;
                }
              }

              // 🚫 Quitar filas marcadas como ocultas (_hiddenRow) para este registro.
              // Se guarda el índice ORIGINAL de cada fila: la auditoría de cambios
              // numera las filas como están guardadas, no como se muestran.
              let idxOriginalDeFila = [];
              if (Array.isArray(tableRows)) {
                const conIndice = tableRows
                  .map((r, i) => ({ fila: r, i }))
                  .filter(({ fila }) => !(fila && fila._hiddenRow));
                tableRows = conIndice.map(({ fila }) => fila);
                idxOriginalDeFila = conIndice.map(({ i }) => i);
              }

              {
                const hiddenColsMap = elementData?.hiddenColumns || {};
                const rawCols = Array.isArray(templateElement.columns) ? templateElement.columns : (typeof templateElement.columns === 'string' ? safeParse(templateElement.columns, []) : []);
                const visibleColumns = rawCols.map((col, originalIndex) => ({...col, originalIndex})).filter(c => !hiddenColsMap[c.label || c.name || c.header] && !c.isHidden);
                const vfGroupedCols = processColumnGroups(visibleColumns);
                return (
                <FormSectionErrorBoundary key={templateElement.id || elementIndex} sectionTitle={templateElement.title || 'Tabla de Datos'}>
                <div className="data-section">
                  <h3>{templateElement.title}</h3>
                  <div className="table-wrapper excel-table-wrapper" style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: '70vh' }}>
                    <table className="data-table view-data-table">
                      <thead>
                        {/* Fila 1: grupos y columnas sin grupo (igual que FillForm) */}
                        <tr>
                          <th rowSpan={2}>#</th>
                          {vfGroupedCols.map((group, gi) => (
                            group.columns.length === 1
                              ? <th key={`g-${gi}`} rowSpan={2}>
                                  {group.columns[0].label || group.columns[0].header || group.columns[0].name}
                                  {group.columns[0].unit && <span style={{ display: 'block', fontSize: '0.6rem', fontWeight: 400, opacity: 0.8 }}>{group.columns[0].unit}</span>}
                                </th>
                              : <th key={`g-${gi}`} colSpan={group.columns.length}>{group.groupName}</th>
                          ))}
                        </tr>
                        {/* Fila 2: sub-columnas de grupos (columnas sin grupo ya tienen rowSpan=2) */}
                        <tr>
                          {vfGroupedCols.filter(g => g.columns.length > 1).flatMap((group, gi) =>
                            group.columns.map((col, ci) => (
                              <th key={`sg-${gi}-${ci}`}>
                                {col.label || col.header || col.name}
                                {col.unit && <span style={{ display: 'block', fontSize: '0.6rem', fontWeight: 400, opacity: 0.8 }}>{col.unit}</span>}
                              </th>
                            ))
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {tableRows.map((row, rowIndex) => {
                          const safeRow = row || {};
                          // Obtener la fila del template para mapear nombres de celdas
                          const rawTemplateRows = Array.isArray(templateElement.rows) ? templateElement.rows : (typeof templateElement.rows === 'string' ? safeParse(templateElement.rows, []) : []);
                          const templateRow = rawTemplateRows[rowIndex] || null;
                          // Pre-calcular fórmulas para permitir encadenamiento entre columnas
                          const computedRow = buildComputedRow(mergeCrossTableRow(safeRow, rowIndex, selectedForm.bodyData), rawCols, tableRows, rowIndex);
                          
                          return (
                            <tr key={`row-${rowIndex}`}>
                              <td>{rowIndex + 1}</td>
                             {visibleColumns.map((col) => {
                              const rowKeys = Object.keys(safeRow);
                              // 🔗 Rowspan desde filas predefinidas del template
                              let vfRowSpan = undefined;
                              const vfPredRows = Array.isArray(templateElement.predefinedRows) ? templateElement.predefinedRows : (typeof templateElement.predefinedRows === 'string' ? safeParse(templateElement.predefinedRows, []) : []);
                              if (vfPredRows.length > 0 && rowIndex < vfPredRows.length) {
                                const vfColKey = String(col.label || col.header || col.name || col.id || `col_${col.originalIndex}`).trim();
                                const vfPredRow = vfPredRows[rowIndex];
                                if (vfPredRow && vfPredRow._hidden?.[vfColKey]) return null;
                                const vfSpan = vfPredRow?._rowSpan?.[vfColKey] || 1;
                                if (vfSpan > 1) vfRowSpan = vfSpan;
                              }
                              const colLabel = String(col.label || col.header || "").trim();
                              const colId = String(col.id || col.name || "").trim();
                              const colIdUpper = colId.toUpperCase();
                              const colLabelUpper = colLabel.toUpperCase();

                              // 1. 🔑 PRIORIDAD MÁXIMA: clave exacta _colN (igual que hace el PDF)
                              // Para tablas agrupadas con etiquetas duplicadas, FillForm guarda
                              // "Termómetro_col2", "Termómetro_col6", etc. La búsqueda por sufijo
                              // es la más precisa porque usa el índice exacto de la columna.
                              const preciseKey = rowKeys.find(k => String(k).endsWith(`_col${col.originalIndex}`));
                              let cellValue = preciseKey !== undefined ? safeRow[preciseKey] : undefined;

                              // 2. 🎯 BÚSQUEDA DIRECTA EXACTA (etiquetas únicas sin sufijo)
                              if (cellValue === undefined || cellValue === null || cellValue === "") {
                                cellValue = safeRow[colLabel] ?? safeRow[col.header] ?? safeRow[colId] ?? safeRow[col.name];
                              }

                              // 3. 🔍 BÚSQUEDA NORMALIZADA (caracteres especiales, acentos, espacios)
                              if (cellValue === undefined || cellValue === null || cellValue === "") {
                                const targetClean = colLabelUpper.replace(/[^A-Z0-9]/g, "");
                                const foundKey = rowKeys.find(key => {
                                  const keyClean = String(key).toUpperCase().replace(/[^A-Z0-9]/g, "");
                                  // Solo coincidencia limpia exacta: evita que "TERMÓMETRO" coincida
                                  // con "TERMÓMETRO_COL2" (diferente grupo) via includes()
                                  return keyClean === targetClean && targetClean !== "";
                                });
                                if (foundKey) cellValue = safeRow[foundKey];
                              }

                              // 4. ⚖️ LÓGICA ESPECÍFICA PARA PESOS/TINAS
                              if (cellValue === undefined || cellValue === null || cellValue === "") {
                                const isPesoColumn = colIdUpper.includes('PESO') || colLabelUpper.includes('PESO');
                                const isTotalColumn = colIdUpper.includes('TOTAL') || colLabelUpper.includes('TOTAL');

                                if (isPesoColumn) {
                                  const pesoMatch = String(colId || colLabel).match(/\d+/);
                                  const pesoNum = pesoMatch ? pesoMatch[0] : '';
                                  const pesoKey = rowKeys.find(k => String(k).toUpperCase().includes(`PESO${pesoNum}`) && !String(k).toUpperCase().includes('TOTAL'));
                                  if (pesoKey) cellValue = safeRow[pesoKey];
                                } 
                                else if (isTotalColumn) {
                                  // ⚠️ Solo se acepta la MISMA columna escrita distinto
                                  // (tildes, espacios, guiones). Antes se tomaba la primera
                                  // llave que contuviera "TOTAL", así que en el PD-10 el
                                  // REEMPAQUE y el SUBPRODUCTO vacíos mostraban el valor del
                                  // SUBTOTAL (8, 226…) y parecía que el sistema los había
                                  // cargado solo. Una celda vacía debe verse vacía.
                                  const objetivo = colLabelUpper.replace(/[^A-Z0-9]/g, '');
                                  const totalKey = objetivo
                                    ? rowKeys.find(k => String(k).toUpperCase().replace(/[^A-Z0-9]/g, '') === objetivo)
                                    : null;
                                  if (totalKey) cellValue = safeRow[totalKey];
                                }
                              }

                              // 5. 🧮 Columnas de fórmula: recalcular con computedRow (encadenamiento habilitado)
                              if ((col.type === 'formula' || col.type === 'calculated') && col.formula) {
                                const rowAlias = buildGroupedRowAlias(computedRow, rawCols, col.originalIndex);
                                const calculado = evaluarFormula(col.formula, rowAlias, tableRows, rowIndex);
                                if (calculado && calculado !== '⚠️' && calculado !== 'ERR') {
                                  cellValue = calculado;
                                }
                              }

                              // 🔍 ¿Esta celda fue modificada después de guardada?
                              const filaOriginal = idxOriginalDeFila[rowIndex] ?? rowIndex;
                              const cambioCelda = buscarCambio(
                                preciseKey ? claveCeldaTabla(elementIndex, filaOriginal, preciseKey) : null,
                                claveCeldaTabla(elementIndex, filaOriginal, colLabel),
                                claveCeldaTabla(elementIndex, filaOriginal, col.header),
                                claveCeldaTabla(elementIndex, filaOriginal, colId),
                                claveCeldaTabla(elementIndex, filaOriginal, col.name),
                              );

                              return (
                                <td
                                  key={`cell-${rowIndex}-${col.originalIndex}`}
                                  rowSpan={vfRowSpan || undefined}
                                  className={cambioCelda ? 'celda-modificada' : undefined}
                                  style={{ textAlign: 'center', verticalAlign: 'middle', minWidth: rawCols.length > 12 ? '60px' : rawCols.length > 8 ? '75px' : '100px' }}
                                >
                                  {/* Se pasan los campos configurados para que el
                                      detalle muestre los nombres reales y no las
                                      claves internas. */}
                                  {marcarSiCambio(renderCellValue(cellValue, col.type, col.detalleCampos), cambioCelda)}
                                  {col.unit && cellValue !== undefined && cellValue !== null && cellValue !== '' && cellValue !== '-' ? <span style={{ fontSize: '0.72rem', color: '#6b7280', marginLeft: '2px' }}>{col.unit}</span> : null}
                                </td>
                              );
                            })}
                            </tr>
                          );
                        })}
                        {tableRows.length === 0 && (
                          <tr><td colSpan={rawCols.length + 1}>No hay datos</td></tr>
                        )}
                      </tbody>
                      
                      {/* 📊 FILA DE TOTALES POR COLUMNA */}
                      {tableRows.length > 0 && (
                        (correspondingTemplate?.autoSumColumns === true || correspondingTemplate?.AutoSumColumns === true) || 
                        rawCols.some(c => c.includeInSum !== false)
                      ) && (
                        <tfoot>
                          <tr style={{ backgroundColor: '#eef2ff', fontWeight: 'bold', borderTop: '3px solid #6366f1' }}>
                            <td style={{ textAlign: 'center', color: '#4338ca', fontWeight: '800', fontSize: '0.9em', padding: '8px 4px' }}>Σ</td>
                            {visibleColumns.map((col, colIndex) => {
                              const colLabel = String(col.label || col.header || '').toUpperCase();
                              const colId = String(col.id || col.name || '').toUpperCase();
                              const colType = String(col.type || '').toLowerCase();

                              // Respetar exclusiones explícitas
                              if (col.includeInSum === true) {
                                // Proceder a sumar sin restricciones heurísticas
                              } else if (col.includeInSum === false) {
                                return <td key={`total-${colIndex}`} style={{ padding: '8px 4px', textAlign: 'center', color: '#6b7280' }}>—</td>;
                              } else {
                                // 🚫 NUNCA sumar identificadores o variables no sumativas por defecto
                                if (
                                  colLabel.includes('LOTE') || colId.includes('LOTE') || colLabel.includes('BATCH') ||
                                  colLabel.includes('GLASEO') || colId.includes('GLASEO') ||
                                  colLabel.includes('CAPACIDAD') || colId.includes('CAPACIDAD') ||
                                  colLabel.includes('TEMPERATURA') || colId.includes('TEMPERATURA') || colLabel.includes('TEMP')
                                ) {
                                  return <td key={`total-${colIndex}`} style={{ padding: '8px 4px', textAlign: 'center', color: '#6b7280' }}>—</td>;
                                }

                                const tiposNoNumericos = ['select', 'multiselect', 'date', 'time', 'datetime', 'signature', 'image', 'checkbox', 'radio', 'label', 'nota'];
                                if (tiposNoNumericos.includes(colType)) {
                                  return <td key={`total-${colIndex}`} style={{ padding: '8px 4px', textAlign: 'center', color: '#6b7280' }}>—</td>;
                                }

                                // Solo sumar si es una columna numérica conocida
                                const isNumericCol = colType === 'number' || colType === 'calculated' || colType === 'formula' || col.formula ||
                                  colLabel.includes('PESO') || colId.includes('PESO') || colLabel.includes('TOTAL') || colId.includes('TOTAL') || 
                                  colLabel.includes('CANTIDAD') || colLabel.includes('VOLUMEN');

                                if (!isNumericCol) {
                                  return <td key={`total-${colIndex}`} style={{ padding: '8px 4px', textAlign: 'center', color: '#6b7280' }}>—</td>;
                                }
                              }

                              // Sumar valores de esta columna en todas las filas
                              let columnTotal = 0;
                              let hasValues = false;

                              tableRows.forEach(row => {
                                const safeRow = row || {};
                                const rowKeys = Object.keys(safeRow);
                                const colLabelSearch = String(col.label || col.header || "").trim();
                                const colIdSearch = String(col.id || col.name || "").trim();

                                // Buscar valor igual que en el renderizado
                                let cellValue = safeRow[colLabelSearch] ?? safeRow[col.header] ?? safeRow[colIdSearch] ?? safeRow[col.name];

                                // Fallback por apiCodigo (datos cargados desde API externa)
                                if ((cellValue === undefined || cellValue === null || cellValue === "") && col.apiCodigo) {
                                  cellValue = safeRow[col.apiCodigo];
                                }

                                if (cellValue === undefined || cellValue === null || cellValue === "") {
                                  const targetClean = colLabel.replace(/[^A-Z0-9]/g, "");
                                  const foundKey = rowKeys.find(key => {
                                    const keyClean = String(key).toUpperCase().replace(/[^A-Z0-9]/g, "");
                                    if (keyClean === targetClean && targetClean !== "") return true;
                                    if (String(key).toUpperCase().includes(colLabel) && colLabel !== "") return true;
                                    return false;
                                  });
                                  if (foundKey) cellValue = row[foundKey];
                                }

                                // Para PESO/TOTAL buscar específicamente
                                if (cellValue === undefined || cellValue === null || cellValue === "") {
                                  if (colLabel.includes('PESO') || colId.includes('PESO')) {
                                    const pesoMatch = String(col.id || col.label || '').match(/\d+/);
                                    const pesoNum = pesoMatch ? pesoMatch[0] : '';
                                    const pesoKey = rowKeys.find(k => String(k).toUpperCase().includes(`PESO${pesoNum}`) && !String(k).toUpperCase().includes('TOTAL'));
                                    if (pesoKey) cellValue = row[pesoKey];
                                  } else if (colLabel.includes('TOTAL') || colId.includes('TOTAL')) {
                                    // Solo la MISMA columna escrita distinto (ver nota en el otro
                                    // bloque): copiar "la primera que diga TOTAL" hacía que en el
                                    // PD-10 el REEMPAQUE/SUBPRODUCTO vacíos mostraran el SUBTOTAL.
                                    const objetivoVf = String(colLabel || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
                                    const totalKey = objetivoVf
                                      ? rowKeys.find(k => String(k).toUpperCase().replace(/[^A-Z0-9]/g, '') === objetivoVf)
                                      : null;
                                    if (totalKey) cellValue = row[totalKey];
                                  }
                                }

                                // Si existe un valor, intentar sumarlo
                                if (cellValue !== undefined && cellValue !== null && cellValue !== "") {
                                  let valStr = String(cellValue).trim().replace(',', '.');
                                  let valNum = parseFloat(valStr);
                                  if (!isNaN(valNum)) {
                                    columnTotal += valNum;
                                    hasValues = true;
                                  }
                                }
                              });

                              return (
                                <td key={`total-${colIndex}`} style={{
                                  textAlign: 'center',
                                  fontWeight: 'bold',
                                  fontSize: '1.05em',
                                  padding: '8px 4px',
                                  color: hasValues ? '#4338ca' : '#9ca3af',
                                  backgroundColor: hasValues ? '#e0e7ff' : 'transparent'
                                }}>
                                  {hasValues ? columnTotal.toFixed(2) : '—'}
                                </td>
                              );
                            })}
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                </div>
                </FormSectionErrorBoundary>
                );
              }
            }

            // Renderizar NOTA ESTÁTICA
            if (templateElement.type === 'nota_estatica') {
              const texto = templateElement.contenido || '';
              const renderNota = (text) => <TextoEnriquecido texto={text} />;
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
                    <img src={templateElement.imagen} alt="Imagen de la nota" style={{ maxWidth: '100%', maxHeight: '300px', borderRadius: '4px', marginBottom: '10px', display: 'block' }} />
                  )}
                  {renderNota(texto)}
                </div>
              );
            }

            // Renderizar TINAS (Control de Tinas)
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
                <div key={templateElement.id} className="data-section">
                  <h3>🧊 {templateElement.title || 'Control de Tinas'}</h3>
                  <div className="table-wrapper">
                    <table className="view-table" style={{ fontSize: '12px' }}>
                      <thead>
                        <tr>
                          <th rowSpan={2} style={{ background: '#035b8d', color: 'white', minWidth: '56px' }}>Ciclo</th>
                          {groups.map((g, gIdx) => (
                            <th key={gIdx} colSpan={g.count} style={{ background: '#035b8d', color: 'white', textAlign: 'center' }}>
                              {g.name && g.name.includes('___') ? (
                                <span><strong>{tinasData[`g${gIdx}_customName`] || '___'}</strong> {g.name.replace('___', '').trim()}</span>
                              ) : (
                                g.name
                              )}
                              {g.subtitle && (
                                <div style={{ fontSize: '10px', fontWeight: 400, opacity: 0.85, whiteSpace: 'pre-wrap' }}>
                                  {g.subtitle.split(/(___SELECT_CLORO_PEROX___|___SELECT_ANTES_DESPUES___|___INPUT___)/).map((part, idx) => {
                                    if (part === '___SELECT_CLORO_PEROX___') {
                                      return <strong key={idx}>{tinasData[`g${gIdx}_subtitle`] || '(Sin Seleccionar)'}</strong>;
                                    }
                                    if (part === '___SELECT_ANTES_DESPUES___') {
                                      return <strong key={idx}>{tinasData[`g${gIdx}_subtitle_antes`] || '(Sin Seleccionar)'}</strong>;
                                    }
                                    if (part === '___INPUT___') {
                                      return <strong key={idx}><u>{tinasData[`g${gIdx}_subtitle_input`] || '________________'}</u></strong>;
                                    }
                                    return <span key={idx}>{part}</span>;
                                  })}
                                </div>
                              )}
                            </th>
                          ))}
                        </tr>
                        <tr>
                          {allTinas.map(tina => {
                            const customLabel = tinasData[tina.key]?._customLabel;
                            const displayLabel = tina.label.includes('___')
                              ? `${customLabel || '___'} ${tina.label.replace('___', '').trim()}`
                              : tina.label;
                            return (
                              <th key={tina.key} style={{ background: '#0284c7', color: 'white', textAlign: 'center', fontSize: '11px' }}>
                                {displayLabel}
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {/* 🧊 Vista FIEL al llenado: una fila por ciclo y en cada celda el mini-formulario apilado (solo lectura) */}
                        {Array.from({ length: cycles }).map((_, cycleIdx) => (
                          <tr key={cycleIdx} style={{ borderBottom: '2px solid #cbd5e1' }}>
                            <td style={{ fontWeight: 700, fontSize: '11px', textAlign: 'center', verticalAlign: 'middle', background: '#eef4f9' }}>
                              Ciclo {cycleIdx + 1}
                            </td>
                            {allTinas.map(tina => {
                              const cycleData = tinasData[tina.key]?.[cycleIdx] || {};
                              const isMovil = (tina.groupName || tina.label || '').toUpperCase().includes('MOVIL') ||
                                              (tina.groupName || tina.label || '').toUpperCase().includes('MÓVIL') ||
                                              (tina.label || '').toUpperCase().includes('FILETEO');
                              return (
                                <td key={`${tina.key}-${cycleIdx}`} style={{ verticalAlign: 'top', padding: '6px 8px', background: cycleIdx % 2 === 0 ? '#ffffff' : '#f8fafc' }}>
                                  {fields.map(field => {
                                    if (isMovil && ['Vol.', 'Resid. (I)', 'Dosif.'].includes(field.label)) return null;
                                    const val = cycleData[field.label];
                                    const tieneVal = val !== undefined && val !== null && String(val) !== '';
                                    return (
                                      <div key={field.label} style={{ marginBottom: '5px' }}>
                                        <span style={{ fontSize: '9px', color: '#64748b', fontWeight: 600, display: 'block', marginBottom: '1px' }}>
                                          {field.label}{field.suffix ? ` (${field.suffix})` : ''}
                                        </span>
                                        <span style={{ fontSize: '12px', color: tieneVal ? '#111827' : '#cbd5e1' }}>
                                          {tieneVal ? renderCellValue(val, field.type) : '—'}
                                        </span>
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
                </div>
              );
            }

            // Renderizar OBSERVACIONES (texto libre del usuario)
            if (templateElement.type === 'observaciones') {
              const obsData = elementData && elementData.data ? elementData.data : {};
              const obsText = obsData.texto ?? elementData?.texto ?? elementData?.value ?? '';
              return (
                <div key={templateElement.id || elementIndex} className="data-section">
                  <h3>{templateElement.title || 'Observaciones'}</h3>
                  <div className="observations-box" style={{ minHeight: '60px', background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: '6px', padding: '12px 16px', color: '#374151', whiteSpace: 'pre-wrap' }}>
                    {obsText ? obsText : <span style={{ color: '#9ca3af', fontStyle: 'italic' }}>Sin observaciones</span>}
                  </div>
                </div>
              );
            }

            return null;
            });
          })()}


          {selectedForm.observaciones && (
            <div className="data-section"><h3>Observaciones</h3><div className="observations-box">{selectedForm.observaciones}</div></div>
          )}

         {Object.keys(viewFirmasData).length > 0 && (
            <div className="data-section">
              <h3>Firmas y Aprobaciones {savingSignature && <span style={{ fontSize: '12px', color: '#1976d2' }}>💾 Guardando...</span>}</h3>
              <div className="signatures-grid">
                {(() => {
                  // 🔧 FILTRAR: Solo mostrar firmas que existen en la plantilla actual
                  // Red de seguridad: aunque arriba ya se normaliza, este .map()
                  // rompía la pantalla completa si llegaba cualquier otra cosa.
                  // Vale más mostrar la sección vacía que perder el formulario.
                  const firmasCrudas = correspondingTemplate?.firmas;
                  const templateFirmas = Array.isArray(firmasCrudas)
                    ? firmasCrudas
                    : (typeof firmasCrudas === 'string' ? (safeParse(firmasCrudas, []) || []) : []);
                  const puestosValidos = templateFirmas.map(f => f?.puesto).filter(Boolean);

                  // Comparación tolerante de nombres: unifica tildes (ñ/Ñ pueden venir compuestas o
                  // precompuestas según el teclado), mayúsculas y espacios repetidos. Con la comparación
                  // estricta anterior, un nombre visualmente idéntico podía no reconocerse.
                  const normNombre = (v) => (v || '')
                    .normalize('NFC')
                    .toLowerCase()
                    .replace(/\s+/g, ' ')
                    .trim();
                  
                  // Filtrar firmasData para solo incluir puestos que están en la plantilla
                  const firmasFiltradas = Object.entries(viewFirmasData)
                    .filter(([puesto]) => puestosValidos.includes(puesto));
                  
                  if (firmasFiltradas.length === 0) {
                    return <p style={{ color: '#4b5563', fontStyle: 'italic' }}>No hay firmas registradas</p>;
                  }
                  
                  return firmasFiltradas.map(([puesto, data]) => {
                    // 🔐 Verificar si el usuario logueado es el asignado a este puesto
                    const nombreAsignado = normNombre(data.nombre);
                    const currentUserName = normNombre(currentUser?.nombre || currentUser?.username);
                    const currentUserEmail = (currentUser?.email || '').toLowerCase().trim();
                    const isCurrentUserSlot = nombreAsignado && currentUserName && nombreAsignado === currentUserName;
                    const yaFirmado = !!(data.firma && (data.firma.url || data.firma.base64));

                    // 🔄 Verificar si el usuario es REEMPLAZO/SUPLENTE para este puesto
                    const templateFirmaConfig = templateFirmas.find(tf => tf.puesto === puesto);
                    const reemplazosDefinidos = (templateFirmaConfig?.reemplazos || []).filter(Boolean);
                    const esReemplazoDefinido = reemplazosDefinidos.some(
                      r => normNombre(r) === currentUserName
                    );

                    // El usuario puede firmar si: es su slot O es reemplazo, Y aún no ha firmado
                    const isTimeLockedView = estaBloqueadoParaFirma(selectedForm, lockThreshold);
                    const canSignHere = (isCurrentUserSlot || esReemplazoDefinido) && !yaFirmado && !isTimeLockedView;
                    
                    console.log(`🔐 [${puesto}] Validación de firma:`, {
                      nombreAsignado,
                      currentUserName,
                      isCurrentUserSlot,
                      esReemplazoDefinido,
                      yaFirmado,
                      canSignHere
                    });

                    // Nombre que se debe usar al firmar.
                    // 🔧 FIX: en esta pantalla firma SIEMPRE el usuario en sesión (no existe aquí el
                    // flujo de PIN donde otra persona puede firmar con su clave), así que el nombre sale
                    // de la sesión igual que el email.
                    // Antes esto dependía de esReemplazoDefinido: si el sistema no lograba confirmar que
                    // el usuario era reemplazo (nombre escrito distinto en la plantilla, tildes, etc.),
                    // caía al nombre del TITULAR y se guardaba el nombre de una persona junto al email
                    // de otra, atribuyendo la firma a quien no firmó.
                    const nombreDelUsuarioEnSesion = (currentUser?.nombre || currentUser?.username || '').trim();
                    const nombreParaFirmar = nombreDelUsuarioEnSesion || (data.nombre || '');

                    // Titular que tenía asignado el puesto, para dejar constancia de a quién se reemplaza.
                    const titularDelPuesto = data.nombre || templateFirmaConfig?.nombreCompleto || '';
                    const firmaEsDeUnReemplazo = !!titularDelPuesto &&
                      normNombre(titularDelPuesto) !== normNombre(nombreParaFirmar);
                    
                    return (
                      <div key={puesto} className="signature-box-view" style={{
                        border: isCurrentUserSlot ? '2px solid #1976d2' 
                             : esReemplazoDefinido && !yaFirmado ? '2px solid #f59e0b' 
                             : undefined,
                        borderRadius: '8px',
                        position: 'relative'
                      }}>
                        {isCurrentUserSlot && (
                          <div style={{
                            position: 'absolute',
                            top: '-10px',
                            right: '10px',
                            backgroundColor: '#1976d2',
                            color: 'white',
                            padding: '2px 10px',
                            borderRadius: '10px',
                            fontSize: '11px',
                            fontWeight: 'bold'
                          }}>
                            👤 Tu firma
                          </div>
                        )}
                        {esReemplazoDefinido && !isCurrentUserSlot && (
                          <div style={{
                            position: 'absolute',
                            top: '-10px',
                            right: '10px',
                            backgroundColor: '#f59e0b',
                            color: 'white',
                            padding: '2px 10px',
                            borderRadius: '10px',
                            fontSize: '11px',
                            fontWeight: 'bold'
                          }}>
                            🔄 Reemplazo autorizado
                          </div>
                        )}
                        {/* 🔄 Si el firmante es reemplazo y tiene cargoFirmante, mostrarlo como título */}
                        <h4>{data.esReemplazo && data.cargoFirmante ? data.cargoFirmante : puesto}</h4>
                        {data.esReemplazo && data.cargoFirmante && (
                          <p style={{ fontSize: '11px', color: '#6b7280', marginTop: '-6px', marginBottom: '6px', fontStyle: 'italic' }}>
                            En representación de: {puesto}
                          </p>
                        )}
                        <div className="signature-data">
                          {/* Mostrar imagen si ya firmó */}
                          {yaFirmado ? (
                            <div className="signature-image-container" style={{ textAlign: 'center', marginBottom: '10px' }}>
                              <img 
                                src={urlImagen(data.firma.url || data.firma.base64)} 
                                alt={`Firma ${puesto}`} 
                                className="vi-miniatura"
                                onClick={() => descargarImagen(data.firma.url || data.firma.base64, `Firma - ${puesto}`)}
                                title="Clic para descargarla"
                                style={{ 
                                  maxHeight: '150px', 
                                  maxWidth: '100%', 
                                  minHeight: '60px',
                                  objectFit: 'contain',
                                  border: '1px solid #eee',
                                  padding: '5px',
                                  backgroundColor: 'white',
                                  borderRadius: '4px'
                                }} 
                              />
                              <div style={{ 
                                fontSize: '10px', 
                                color: '#4b5563', 
                                marginTop: '4px',
                                fontStyle: 'italic'
                              }}>
                                {data.firma.provider === 'cloudinary' && '☁️ Firma subida'}
                                {data.firma.provider === 'base64' && '💾 Firma subida (local)'}
                                {data.firma.provider === 'base64-drawn' && '✍️ Firma dibujada'}
                                {data.firma.provider === 'mysignature-auto' && '🔄 Firma automática'}
                              </div>
                            </div>
                          ) : canSignHere ? (
                            /* 🔓 Si es el slot del usuario actual o reemplazo y no ha firmado → mostrar SignatureUploader */
                            <SignatureUploader
                              puesto={puesto}
                              firmaData={{ ...data, nombre: nombreParaFirmar }}
                              onFirmaChange={(updatedData) => handleViewFirmaUpdate(puesto, {
                                ...updatedData,
                                nombre: nombreParaFirmar,
                                email: currentUser?.email || updatedData.email || '',
                                // Se marca como reemplazo comparando quién firma contra el titular real,
                                // no según si figuraba en la lista de la plantilla.
                                ...(firmaEsDeUnReemplazo ? {
                                  esReemplazo: true,
                                  reemplazandoA: titularDelPuesto,
                                  cargoFirmante: templateFirmaConfig?.cargoReemplazos?.[nombreParaFirmar.toLowerCase().trim()] || ''
                                } : {})
                              })}
                              cloudinaryCloudName={CLOUDINARY_CONFIG.cloudName}
                              cloudinaryUploadPreset={CLOUDINARY_CONFIG.uploadPreset}
                              currentUser={currentUser}
                              canSign={true}
                            />
                          ) : (isCurrentUserSlot || esReemplazoDefinido) && !yaFirmado && isTimeLockedView ? (
                            <div style={{ padding: '12px', background: '#fef2f2', border: '1px dashed #ef4444', borderRadius: '8px', textAlign: 'center', margin: '8px 0' }}>
                              <span style={{ fontSize: '18px' }}>🔒</span>
                              <p style={{ color: '#b91c1c', fontWeight: 'bold', fontSize: '12px', margin: '4px 0 0 0' }}>
                                Bloqueado (&gt;{lockThreshold}h)
                              </p>
                              <p style={{ color: '#7f1d1d', fontSize: '10px', margin: '2px 0 0 0' }}>
                                Un Administrador debe habilitarlo en Supervisión General
                              </p>
                            </div>
                          ) : (
                            <p style={{ fontStyle: 'italic', color: '#6b7280' }}>(Sin firma digital)</p>
                          )}
                          
                          {/* Nombre bloqueado (readonly) */}
                          <p><strong>Nombre:</strong> {data.nombre || "-"}</p>
                          {data.esReemplazo && data.reemplazandoA && (
                            <p style={{ fontSize: '12px', color: '#92400e' }}>🔄 Reemplazo de: {data.reemplazandoA}</p>
                          )}
                          {data.email && (
                            <p><strong>📧 Email:</strong> <a href={`mailto:${data.email}`} style={{ color: '#1976d2' }}>{data.email}</a></p>
                          )}
                          <p><strong>Fecha:</strong> {data.fecha && data.fecha !== '-' ? new Date(data.fecha + 'T00:00:00').toLocaleDateString('es-EC') : "-"}</p>
                          {data.hora && data.hora !== '-' && (
                            <p><strong>Hora:</strong> {data.hora}</p>
                          )}
                          <p style={{ marginTop: '4px' }}>
                            {yaFirmado
                              ? <span style={{ color: '#2e7d32', fontWeight: 'bold' }}>✅ Firmado</span>
                              : <span style={{ color: '#e65100' }}>⏳ Pendiente de firma</span>
                            }
                          </p>
                        </div>
                        <div className="signature-line">Firma: _______________________</div>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
          )}
        </div>
        </FormSectionErrorBoundary>
      </div>
      </FormSectionErrorBoundary>
    );
  }

  // La vista para la lista de formularios mejorada con botón de editar
  return (
    <div className="view-forms">
      <div className="page-header">
        <h1>📋 Formularios Guardados</h1>
        
        {/* 🔍 SECCIÓN DE FILTROS MEJORADA */}
        <div className="filters-container-view">
          <div className="filter-row">
            <div className="filter-group">
              <label>🔍 Buscar:</label>
              <input
                placeholder="Código, nombre, lote, # o usuario (ej: PD-04, 1482)..."
                value={searchCode}
                onChange={(e) => { setSearchCode(e.target.value); setCurrentPage(1); }}
                style={{ minWidth: '200px' }}
              />
            </div>
            <div className="filter-group">
              <label>�📂 Plantilla:</label>
              <select value={filterTemplate} onChange={(e) => { setFilterTemplate(e.target.value); setCurrentPage(1); }}>
                <option value="">Todas las plantillas</option>
                {/* Ordenados por número de formulario: PD-04 antes que PD-14 */}
                {ordenarFormularios(templates).map((t) => (
                  <option key={t.templateID} value={t.codigo}>
                    {etiquetaFormulario(t)}
                  </option>
                ))}
              </select>
            </div>
            
            <div className="filter-group">
              <label>📅 Desde:</label>
              <input 
                type="date" 
                value={startDate} 
                onChange={(e) => { setStartDate(e.target.value); setCurrentPage(1); }}
                max={endDate || undefined}
              />
            </div>
            
            <div className="filter-group">
              <label>📅 Hasta:</label>
              <input 
                type="date" 
                value={endDate} 
                onChange={(e) => { setEndDate(e.target.value); setCurrentPage(1); }}
                min={startDate || undefined}
              />
            </div>
            
            <button 
              className="btn-clear-filters" 
              onClick={() => {
                setFilterTemplate("");
                setSearchCode("");
                setStartDate("");
                setEndDate("");
                setCurrentPage(1);
              }}
              title="Limpiar todos los filtros"
            >
              🔄 Limpiar
            </button>
            <button
              className="btn-secondary"
              onClick={() => loadData({ forzar: true })}
              title="Recargar formularios desde el servidor"
              style={{ marginLeft: '8px' }}
            >
              ↻ Recargar
            </button>
          </div>
          
          {/* Contador de resultados */}
          <div className="results-count">
            {filteredForms.length} formulario{filteredForms.length !== 1 ? 's' : ''} encontrado{filteredForms.length !== 1 ? 's' : ''}
            {(filterTemplate || searchCode || startDate || endDate) && ` (filtrado de ${forms.length} total${forms.length !== 1 ? 'es' : ''})`}
          </div>
        </div>
      </div>

      {(!filterTemplate && !searchCode && !startDate && !endDate) ? (
        <div className="empty-state-card" style={{ padding: '40px 20px', textAlign: 'center', background: '#f8fafc', borderRadius: '12px', border: '2px dashed #cbd5e1' }}>
          <div style={{ fontSize: '48px', marginBottom: '16px' }}>🔍</div>
          <h2 style={{ color: '#334155', marginBottom: '8px' }}>Usa los filtros para buscar formularios</h2>
          <p style={{ color: '#64748b' }}>Selecciona una plantilla o un rango de fechas en la parte superior para mostrar resultados.</p>
        </div>
      ) : filteredForms.length === 0 ? (
        <div className="empty-state-card">
          <p>No hay formularios guardados con los filtros seleccionados.</p>
          <button 
            className="btn-secondary" 
            onClick={() => {
              setFilterTemplate("");
              setStartDate("");
              setEndDate("");
              setCurrentPage(1);
            }}
          >
            Limpiar filtros
          </button>
        </div>
      ) : (
        <>
          <div className="forms-list">
            {currentItems.map((form) => (
              <div key={form.formID} className="form-card">
                <div className="form-card-header">
                  <div>
                    <span className="form-code">{form.templateCodigo}</span>
                    {/* 🔢 Número del registro: es como se lo nombra al pedirlo
                        ("revisá el 1482"), así que va junto al código. */}
                    <span className="form-num" title={`Registro N° ${form.formID}`}>
                      # {form.formID}
                    </span>
                    <h3>{form.templateNombre}</h3>
                  </div>
                  <div className="form-card-actions">
                    <button 
                      onClick={() => setPreviewForm(form)} 
                      className="btn-view"
                      title="Vista Rápida"
                      style={{ background: '#f59e0b', color: 'white', marginRight: '4px' }}
                    >
                      ⚡ Rápida
                    </button>
                    <button 
                      onClick={() => viewFormWithVersion(form)} 
                      className="btn-view"
                      title="Ver detalles completos"
                    >
                      👁️ Ver
                    </button>
                    {canEdit && (
                    <button 
                      onClick={() => editForm(form.formID)} 
                      className="btn-edit"
                      title="Editar este formulario"
                    >
                      ✏️ Editar
                    </button>
                    )}
                    {canExport && <button
                      onClick={() => handleExportPDF(form)} 
                      className="btn-pdf"
                      title="Exportar a PDF"
                    >
                      📄 PDF
                    </button>}
                    {canExport && <button
                      onClick={() => handleExportExcel(form)} 
                      className="btn-excel"
                      title="Exportar a Excel"
                    >
                      📊 Excel
                    </button>}
                    {canEmail && <button
                      onClick={() => openEmailModal(form)} 
                      className="btn-email"
                      title="Enviar por correo"
                    >
                      📧
                    </button>}
                    {canExport && <button
                      onClick={() => exportToJSON(form)} 
                      className="btn-export"
                      title="Exportar a JSON"
                    >
                      📥
                    </button>}
                    {canDuplicate && (
                    <button 
                      onClick={() => duplicateForm(form)} 
                      className="btn-edit"
                      title="Duplicar formulario"
                    >
                      📋
                    </button>
                    )}
                    {canDelete && (
                    <button 
                      onClick={() => deleteForm(form.formID)} 
                      className="btn-delete"
                      title="Eliminar formulario"
                    >
                      🗑️
                    </button>
                    )}
                  </div>
                </div>
                <div className="form-card-meta">
                  <span title="Número de este registro">🔢 # Form {form.formID}</span>
                  {/* 📅 La fecha que vale es la del formulario. Si se guardó otro
                      día, se aclara — antes se veía solo la de guardado y no
                      coincidía con lo que decía el registro por dentro. */}
                  <span title="Fecha escrita en el formulario (es la que se busca)">
                    📅 {new Date(`${fechaDeBusqueda(form)}T00:00:00`).toLocaleDateString("es-EC")}
                  </span>
                  {fechaDifiereDeGuardado(form) && (
                    <span
                      className="form-card-guardado"
                      title="El formulario se guardó un día distinto al que dice adentro"
                    >
                      💾 guardado {new Date(form.createdAt).toLocaleString("es-EC")}
                    </span>
                  )}
                  <span>👤 {form.filledBy || 'No registrado'}</span>
                  {(() => {
                    const template = templates.find(t => t.templateID === form.templateID);
                    const proceso = form.proceso || template?.proceso;
                    return proceso ? <span>🏢 {proceso}</span> : null;
                  })()}
                  {(() => {
                    const template = templates.find(t => t.templateID === form.templateID);
                    const rawFecha = template?.fechaVersion || template?.FechaVersion;
                    if (!rawFecha) return null;
                    const fechaFinal = new Date(rawFecha).toLocaleDateString("es-EC");
                    return <span>🗓️ v{template?.version || '1'} · {fechaFinal}</span>;
                  })()}
                  {form.updatedAt && form.updatedAt !== form.createdAt && (
                    <span className="updated-badge">🔄 Editado</span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* 📄 CONTROLES DE PAGINACIÓN */}
          {totalPages > 1 && (
            <div className="pagination-controls" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '10px', marginTop: '30px', marginBottom: '20px' }}>
              <button 
                onClick={prevPage} 
                disabled={currentPage === 1}
                style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #cbd5e1', background: currentPage === 1 ? '#f1f5f9' : 'white', cursor: currentPage === 1 ? 'not-allowed' : 'pointer', color: currentPage === 1 ? '#94a3b8' : '#334155', fontWeight: 'bold' }}
              >
                ← Anterior
              </button>
              
              <div style={{ display: 'flex', gap: '5px' }}>
                {Array.from({ length: totalPages }, (_, i) => i + 1)
                  // Mostrar primera, última y algunas cercanas a la actual
                  .filter(p => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 2)
                  .map((page, index, array) => (
                    <React.Fragment key={page}>
                      {index > 0 && page - array[index - 1] > 1 && (
                        <span style={{ padding: '8px', color: '#64748b' }}>...</span>
                      )}
                      <button
                        onClick={() => goToPage(page)}
                        style={{
                          padding: '8px 14px',
                          borderRadius: '8px',
                          border: page === currentPage ? 'none' : '1px solid #cbd5e1',
                          background: page === currentPage ? '#0284c7' : 'white',
                          color: page === currentPage ? 'white' : '#334155',
                          fontWeight: page === currentPage ? 'bold' : 'normal',
                          cursor: 'pointer'
                        }}
                      >
                        {page}
                      </button>
                    </React.Fragment>
                  ))}
              </div>

              <button 
                onClick={nextPage} 
                disabled={currentPage === totalPages}
                style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #cbd5e1', background: currentPage === totalPages ? '#f1f5f9' : 'white', cursor: currentPage === totalPages ? 'not-allowed' : 'pointer', color: currentPage === totalPages ? '#94a3b8' : '#334155', fontWeight: 'bold' }}
              >
                Siguiente →
              </button>
            </div>
          )}
        </>
      )}

      {/* 📧 MODAL: Enviar formulario por correo */}
      {showEmailModal && (
        <div className="email-modal-overlay" onClick={() => !sendingEmail && setShowEmailModal(false)}>
          <div className="email-modal" onClick={(e) => e.stopPropagation()}>
            <div className="email-modal-header">
              <h3>📧 Enviar Formulario por Correo</h3>
              <button 
                className="email-modal-close" 
                onClick={() => !sendingEmail && setShowEmailModal(false)}
                disabled={sendingEmail}
              >
                ✕
              </button>
            </div>
            <div className="email-modal-body">
              <div className="email-form-info">
                <p><strong>📋 Formulario:</strong> {emailFormTarget?.templateNombre}</p>
                <p><strong>🔖 Código:</strong> {emailFormTarget?.templateCodigo}</p>
                <p><strong>📅 Fecha:</strong> {emailFormTarget ? new Date(emailFormTarget.createdAt).toLocaleString('es-EC') : ''}</p>
              </div>
              <div className="email-input-group">
                <label htmlFor="emailTo">📧 Correo del destinatario:</label>
                <input
                  id="emailTo"
                  type="email"
                  value={emailTo}
                  onChange={(e) => setEmailTo(e.target.value)}
                  placeholder="ejemplo@correo.com"
                  disabled={sendingEmail}
                  autoFocus
                />
              </div>
              <p className="email-modal-note">
                💡 Se enviará un resumen completo del formulario con todos sus datos, tablas y firmas al correo indicado.
              </p>
            </div>
            <div className="email-modal-footer">
              <button 
                className="btn-secondary" 
                onClick={() => setShowEmailModal(false)}
                disabled={sendingEmail}
              >
                Cancelar
              </button>
              <button 
                className="btn-email-send" 
                onClick={handleSendEmail}
                disabled={sendingEmail || !emailTo}
              >
                {sendingEmail ? '⏳ Enviando...' : '📧 Enviar Correo'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ⚡ MODAL: Vista rápida de cabecera */}
      {previewForm && (
        <div className="email-modal-overlay" onClick={() => { setPreviewForm(null); setPreviewEdits({}); }}>
          <div className="email-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '760px', width: '92%' }}>
            <div className="email-modal-header" style={{ background: '#f59e0b' }}>
              <h3>⚡ Vista Rápida - {previewForm.templateCodigo} · # Form {previewForm.formID}</h3>
              <button className="email-modal-close" onClick={() => { setPreviewForm(null); setPreviewEdits({}); }}>✕</button>
            </div>
            <div className="email-modal-body" style={{ maxHeight: '65vh', overflowY: 'auto', padding: '20px' }}>
              <h4 style={{ marginBottom: '15px', color: '#1e293b', borderBottom: '2px solid #e2e8f0', paddingBottom: '10px', fontSize: '1.1rem' }}>
                {previewForm.templateNombre}
              </h4>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '12px' }}>
                <div style={{ background: '#f1f5f9', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
                  <strong style={{ display: 'block', fontSize: '11px', color: '#475569', textTransform: 'uppercase', marginBottom: '4px' }}>🔢 # Form</strong>
                  <span style={{ color: '#0f172a', fontWeight: '700', fontSize: '14px' }}>{previewForm.formID}</span>
                </div>
                <div style={{ background: '#f1f5f9', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
                  <strong style={{ display: 'block', fontSize: '11px', color: '#475569', textTransform: 'uppercase', marginBottom: '4px' }}>👤 Creado por</strong>
                  <span style={{ color: '#0f172a', fontWeight: '600', fontSize: '14px' }}>{previewForm.filledBy || 'Desconocido'}</span>
                </div>
                <div style={{ background: '#f1f5f9', padding: '12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
                  <strong style={{ display: 'block', fontSize: '11px', color: '#475569', textTransform: 'uppercase', marginBottom: '4px' }}>📅 Fecha de Creación</strong>
                  <span style={{ color: '#0f172a', fontWeight: '600', fontSize: '14px' }}>{new Date(previewForm.createdAt).toLocaleString('es-EC')}</span>
                </div>
                {previewForm.headerData && Object.entries(previewForm.headerData)
                  // La FECHA primero: es el dato que más se revisa y el único
                  // que suele corregirse. Enterrada entre lote, especie y tipo
                  // hay que buscarla con la vista.
                  .sort(([a], [b]) => {
                    const esF = (k) => /fecha/i.test(k) && !/vencim|caduc|version|expir/i.test(k);
                    return (esF(b) ? 1 : 0) - (esF(a) ? 1 : 0);
                  })
                  .map(([key, value]) => {
                  if (typeof value === 'object') return null; // Saltar objetos complejos
                  if (key.includes('_')) return null; // Omitir IDs internos
                  if (String(key).toLowerCase().startsWith('unlock')) return null; // Ocultar campos técnicos de desbloqueo

                  // Los campos de fecha van con selector de calendario. Se detectan
                  // por el nombre y por la forma del valor: así funciona igual
                  // aunque el campo se llame FECHA, Fecha de proceso, etc.
                  const esFecha = /fecha/i.test(key) || /^\d{4}-\d{2}-\d{2}/.test(String(value || ''));
                  // Se resalta la fecha del REGISTRO, no las de vencimiento o
                  // versión, que también dicen "fecha" pero no se tocan.
                  const esFechaPrincipal = esFecha && !/vencim|caduc|version|expir/i.test(key);
                  const valorEditado = previewEdits[key] !== undefined ? previewEdits[key] : (value ?? '');
                  const cambiado = previewEdits[key] !== undefined
                    && String(previewEdits[key]) !== String(value ?? '');

                  const setVal = (v) => setPreviewEdits(prev => ({ ...prev, [key]: v }));

                  return (
                    <div
                      key={key}
                      style={{
                        background: cambiado ? '#fffbeb' : (esFechaPrincipal ? '#eff6ff' : '#f8fafc'),
                        padding: '12px',
                        borderRadius: '8px',
                        border: `1px solid ${cambiado ? '#fcd34d' : (esFechaPrincipal ? '#93c5fd' : '#e2e8f0')}`,
                        // La fecha ocupa la fila entera: destaca sola y el
                        // calendario queda cómodo de usar.
                        gridColumn: esFechaPrincipal ? '1 / -1' : undefined,
                        boxShadow: esFechaPrincipal && !cambiado ? '0 0 0 3px rgba(59,130,246,.08)' : undefined,
                      }}
                    >
                      <strong style={{ display: 'block', fontSize: '11px', color: esFechaPrincipal ? '#1e40af' : '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>
                        {esFechaPrincipal && '📅 '}
                        {key.replace(/([A-Z])/g, ' $1').trim()}
                        {esFechaPrincipal && (
                          <span style={{ fontWeight: 400, textTransform: 'none', color: '#3b82f6', marginLeft: 6 }}>
                            fecha del registro
                          </span>
                        )}
                        {cambiado && <span style={{ color: '#b45309', marginLeft: 6 }}>• editado</span>}
                      </strong>

                      {canQuickEdit ? (
                        <input
                          type={esFecha ? 'date' : 'text'}
                          value={esFecha ? String(valorEditado).split('T')[0] : valorEditado}
                          onChange={(e) => setVal(e.target.value)}
                          style={{
                            width: esFechaPrincipal ? 'auto' : '100%',
                            minWidth: esFechaPrincipal ? '190px' : undefined,
                            padding: esFechaPrincipal ? '9px 12px' : '6px 8px',
                            fontSize: esFechaPrincipal ? '16px' : '14px',
                            fontWeight: esFechaPrincipal ? 700 : 600,
                            color: '#1e40af', background: '#fff',
                            border: `${esFechaPrincipal ? 2 : 1}px solid ${cambiado ? '#f59e0b' : (esFechaPrincipal ? '#93c5fd' : '#cbd5e1')}`,
                            borderRadius: esFechaPrincipal ? '7px' : '5px',
                          }}
                        />
                      ) : (
                        <span style={{ color: '#1e40af', fontWeight: '600', fontSize: '14px' }}>{value || '-'}</span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* ✍️ Quién firmó. Solo lectura: una firma no se cambia desde acá. */}
              {(() => {
                const firmas = previewForm.firmasData && typeof previewForm.firmasData === 'object'
                  ? Object.entries(previewForm.firmasData)
                  : [];
                if (firmas.length === 0) {
                  return (
                    <div style={{ marginTop: '16px', fontSize: '13px', color: '#64748b' }}>
                      ✍️ Sin firmas registradas.
                    </div>
                  );
                }
                return (
                  <div style={{ marginTop: '18px' }}>
                    <strong style={{ display: 'block', fontSize: '12px', color: '#475569', textTransform: 'uppercase', marginBottom: '8px' }}>
                      ✍️ Firmas ({firmas.length})
                    </strong>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '10px' }}>
                      {firmas.map(([puesto, datos]) => {
                        const d = datos && typeof datos === 'object' ? datos : {};
                        const nombre = d.nombre || d.nombreCompleto || d.firmante || (typeof datos === 'string' ? datos : '');
                        const cuando = d.fecha || d.fechaFirma || '';
                        return (
                          <div key={puesto} style={{ background: nombre ? '#f0fdf4' : '#f8fafc', border: `1px solid ${nombre ? '#bbf7d0' : '#e2e8f0'}`, borderRadius: '8px', padding: '10px 12px' }}>
                            <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>{puesto}</div>
                            <div style={{ fontSize: '13.5px', color: nombre ? '#15803d' : '#94a3b8', fontWeight: 600 }}>
                              {nombre || 'Pendiente'}
                            </div>
                            {cuando && (
                              <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                                {String(cuando).split('T')[0]}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
            <div className="email-modal-footer">
              <button className="btn-secondary" onClick={() => { setPreviewForm(null); setPreviewEdits({}); }}>
                Cancelar
              </button>

              {canQuickEdit && (() => {
                const pendientes = Object.entries(previewEdits).filter(
                  ([k, v]) => String(previewForm.headerData?.[k] ?? '') !== String(v ?? '')
                ).length;
                return (
                  <button
                    className="btn-primary"
                    onClick={guardarVistaRapida}
                    disabled={previewGuardando || pendientes === 0}
                    style={{ background: pendientes > 0 ? '#16a34a' : undefined, opacity: pendientes === 0 ? 0.5 : 1 }}
                    title={pendientes === 0 ? 'No hay cambios para guardar' : `Guardar ${pendientes} cambio(s)`}
                  >
                    {previewGuardando ? 'Guardando…' : `💾 Guardar${pendientes > 0 ? ` (${pendientes})` : ''}`}
                  </button>
                );
              })()}

              <button className="btn-primary" onClick={() => { viewFormWithVersion(previewForm); setPreviewForm(null); setPreviewEdits({}); }}>
                👁️ Ver Formulario Completo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🖼️ Visor de imágenes a pantalla completa. Va acá, al final, para que
          quede por encima de todo lo demás. */}
      {imagenAmpliada && (
        <VisorImagen
          src={imagenAmpliada.src}
          titulo={imagenAmpliada.titulo}
          onClose={() => setImagenAmpliada(null)}
        />
      )}

      {/* 🔍 COMPARAR CON OTRO REGISTRO (mismo formulario) */}
      {compararAbierto && selectedForm && (
        <CompararRegistros
          actual={selectedForm}
          candidatos={(forms || []).filter(f =>
            String(f.templateID) === String(selectedForm.templateID) &&
            Number(f.formID) !== Number(selectedForm.formID))}
          onCerrar={() => setCompararAbierto(false)}
        />
      )}

      {/* 🔼🔽 Botones de scroll */}
      <ScrollButton />
    </div>
  );
}

export default ViewForms;