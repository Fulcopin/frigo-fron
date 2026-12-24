"use client"
import { docsFetch as fetch } from '../services/docsPermissions';

import { useState, useEffect } from "react"
import AvisoCondicion from '../components/AvisoCondicion';
import AvisoOpciones from '../components/AvisoOpciones'
import "./CreateTemplate.css"
import { API_BASE_URL, API_EXTERNAL_BASE_URL } from "../apiConfig"; 
// --- NUEVO: Importar los campos de la API ---
import { MAPPABLE_API_FIELDS, API_CODIGO_ENDPOINTS, API_CODIGO_JSON_FIELDS } from "../api/apiMappings";
import UserSelector from "../components/UserSelector";
import { fetchUsers } from "../services/userService";
import { listarBloques, obtenerBloque, crearBloque } from "../services/bloquesService";
import { InventarioColumnaConfig, InventarioAutoCompletar, InventarioTablaConfig, CampoLoteEncabezadoConfig, ColumnaLotePadreConfig } from "../components/InventarioConfig";
import BusquedaProductoSelect from "../components/BusquedaProductoSelect";
import SelectorActividadesProceso from "../components/SelectorActividadesProceso";
import EditorOpciones from "../components/EditorOpciones";
import EditorTextoEnriquecido from "../components/EditorTextoEnriquecido";
import TextoEnriquecido from "../components/TextoEnriquecido";
import TituloNota from "../components/TituloNota";
import { TIPOS_CAMPO_DETALLE, TIPOS_CON_OPCIONES } from "../utils/tiposCampoDetalle";

const API_URL = `${API_BASE_URL}/Templates`;

// 🎛️ Opciones generales del formulario (ayudas del encabezado y botones de la
// barra). Se guardan en cada elemento del cuerpo para que queden en el JSON de
// la plantilla, pero mientras la plantilla todavía no tiene elementos se
// guardan también en el estado raíz y se heredan al agregar el primero.
const CAMPOS_CONFIG_GENERAL = [
  'ayudaOcultarCol', 'ayudaAplicarTodas', 'ayudaImportarCol', 'ayudaCompletarRango',
  'barraAgregarVarias', 'barraLimpiarVacias', 'barraRestaurarFilas', 'barraAgruparFilas',
  'barraCopiarDato', 'soloDesplegable',
];

function CreateTemplate() {
  const initialState = {
    codigo: "",
    nombre: "",
    version: "1",
    fechaVersion: null, // ✅ NUEVO: Fecha efectiva de la versión
    supervisa: "Proceso - Productivo",
    proceso: "",
    cuandoSeUsa: "Proceso - Productivo",
    quienLoLlena: "Proceso - Productivo",
    frecuencia: "", // ✅ NUEVO: Frecuencia de llenado
    isMasterForm: false, // ✅ Auto-suma de FILAS (PESO → TOTAL por fila)
    autoSumColumns: false, // ✅ Auto-suma de COLUMNAS (totales al pie de tabla)
    headerFields: [],
    bodyElements: [],
    firmas: [],
  };

  const [template, setTemplate] = useState(initialState);
  const [showSuccess, setShowSuccess] = useState(false);
  const [error, setError] = useState(null);
  const [isDraft, setIsDraft] = useState(false); // ✅ NUEVO: Estado de borrador
  const [showPreview, setShowPreview] = useState(false);
  const [puestosDisponibles, setPuestosDisponibles] = useState([]); // ✅ NUEVO: Puestos desde API de firmas
  const [loadingPuestos, setLoadingPuestos] = useState(false); // ✅ Loading state
  const [allUsers, setAllUsers] = useState([]);
  const [catalogoFirmas, setCatalogoFirmas] = useState([]);
  const [apiToken, setApiToken] = useState(null);

  const fieldTypes = [
    { value: "text", label: "Texto" },
    { value: "number", label: "Número" },
    { value: "percentage", label: "Porcentaje" },
    { value: "date", label: "Fecha" },
    { value: "time", label: "Hora" },
    { value: "datetime", label: "Fecha y Hora" },
    { value: "temperature", label: "Temperatura (°C)" },
    { value: "select", label: "📋 Selección (Menú Desplegable)" },
    { value: "radio", label: "🔘 Casillas (Radio - Máx 3 opciones)" }, 
    { value: "checkbox", label: "☑️ Casillas Múltiples (Checkbox)" }, 
    { value: "textarea", label: "Área de texto" },
    { value: "nota", label: "📝 Nota / Observación" },
    { value: "image", label: "📷 Imagen (Foto/Captura)" },
    { value: "formula", label: "🧮 Fórmula (Cálculo automático)" },
  ];

  // Tipos de campo para secciones (incluye imagen y fórmula)
  const sectionFieldTypes = fieldTypes.filter(t => true);
  
  // Tipos de campo para tablas (SIN imagen, CON fórmula, CON inventario)
  const tableFieldTypes = [
    ...fieldTypes.filter(t => t.value !== "image"),
    { value: "inventario", label: "📦 Inventario (Lista desplegable de lotes)" },
    { value: "lotePadre", label: "🔗 Código padre (lote del encabezado)" },
    { value: "lotePadreTabla", label: "📥 Código padre (desde Materia Prima)" },
    // Guarda VARIAS filas en una sola celda, en una ventana aparte. Reemplaza a
    // tener columnas fijas como TAMAÑO y CANTIDAD, que solo admiten un valor
    // por renglón: si se usaron fundas de tres tamaños había que repetir toda
    // la fila de producción.
    { value: "detalle", label: "📋 Detalle en ventana (varias filas por celda)" },
    // Dos casillas en una sola celda: marcan dónde ARRANCA y dónde CIERRA un
    // flujo de trabajo. Reemplaza a la tercera columna de horas, que obligaba a
    // deducir el cierre de la jornada cuando no hay turnos fijos de 8 horas.
    { value: "inicioCierre", label: "✅ Check de Entrada / Salida" },
    // Firma con PIN: la celda queda "Firmado digitalmente por: …" con código
    // de verificación y, si se elige, la imagen de la firma (FirmaCelda.jsx).
    { value: "firmaPin", label: "✍️ Firma con PIN (firmado digitalmente)" },
  ];

  // Campos por defecto de Lote Entrante (5 campos)
  const DEFAULT_LE_CAMPOS = [
    { key: 'lote',          label: 'Lote',             activo: true, apiMap: 'cabId' },
    { key: 'proceso',       label: 'Proceso Entrante', activo: true, apiMap: 'cabTipo' },
    { key: 'clasificacion', label: 'Clasificación',    activo: true, apiMap: 'cabEstado' },
    { key: 'tipoProducto',  label: 'Tipo de Producto', activo: true, apiMap: 'detEspecie' },
    { key: 'producto',      label: 'Producto',         activo: true, apiMap: 'detProducto' },
  ];

  // ✅ NUEVO: Cargar puestos desde la API de Signatures
  useEffect(() => {
    const fetchPuestos = async () => {
      setLoadingPuestos(true);
      try {
        const response = await fetch(`${API_BASE_URL}/Signatures/puestos`);
        if (response.ok) {
          const data = await response.json();
          setPuestosDisponibles(data);
          console.log("✅ Puestos cargados desde API:", data);
        }
      } catch (error) {
        console.error("Error al cargar puestos:", error);
      } finally {
        setLoadingPuestos(false);
      }
    };
    fetchPuestos();
  }, []);

  // 🔐 Cargar usuarios desde API externa (para selector de firmantes)
  useEffect(() => {
    const loadUsers = async () => {
      try {
        const authRes = await fetch(`${API_EXTERNAL_BASE_URL}/Auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: "l-admin", password: "Infor-Web001" }),
        });
        if (authRes.ok) {
          const authData = await authRes.json();
          if (authData.token) {
            setApiToken(authData.token);
            const users = await fetchUsers(authData.token);
            setAllUsers(users);
            console.log(`✅ ${users.length} usuarios cargados en CreateTemplate`);
          }
        }
      } catch (err) {
        console.warn('⚠️ No se pudieron cargar usuarios:', err);
      }
    };
    loadUsers();
  }, []);

  // 📋 Cargar catálogo de firmas
  useEffect(() => {
    const loadCatalogo = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/CatalogoFirmas?soloActivos=true`);
        if (response.ok) {
          const data = await response.json();
          const firmasArray = Array.isArray(data) ? data : data.$values || [];
          setCatalogoFirmas(firmasArray);
          console.log(`📋 ${firmasArray.length} firmas del catálogo cargadas en CreateTemplate`);
        }
      } catch (err) {
        console.warn('⚠️ No se pudo cargar catálogo de firmas:', err);
      }
    };
    loadCatalogo();
  }, []);

  const handleInputChange = (field, value) => {
    setTemplate((prev) => ({ ...prev, [field]: value }));
  };

  // --- MODIFICADO: Añadir 'apiMap' y 'apiEndpoint' por defecto ---
  const addHeaderField = () => setTemplate((prev) => ({ ...prev, headerFields: [...prev.headerFields, { label: "", type: "text", required: false, options: [], apiMap: "", apiEndpoint: "" }] }));
  const updateHeaderField = (index, field, value) => setTemplate((prev) => ({ ...prev, headerFields: prev.headerFields.map((item, i) => (i === index ? { ...item, [field]: value } : item)) }));
  const removeHeaderField = (index) => setTemplate((prev) => ({ ...prev, headerFields: prev.headerFields.filter((_, i) => i !== index) }));
  const addLoteEntranteToHeader = () => setTemplate(prev => ({ ...prev, headerFields: [...prev.headerFields, {
    id: `le_h_${Date.now()}`, type: 'lote_entrante', label: 'Lote Entrante', usaApi: false,
    campos: [
      { key: 'lote',          label: 'Lote',             activo: true, apiMap: 'cabId' },
      { key: 'proceso',       label: 'Proceso Entrante', activo: true, apiMap: 'cabTipo' },
      { key: 'clasificacion', label: 'Clasificación',    activo: true, apiMap: 'cabEstado' },
      { key: 'tipoProducto',  label: 'Tipo de Producto', activo: true, apiMap: 'detEspecie' },
      { key: 'producto',      label: 'Producto',         activo: true, apiMap: 'detProducto' },
    ]
  }] }));

  const addBodyElement = (type) => {
    let newElement = {
      id: Date.now(),
      type: type,
      title: type === 'section' ? 'Nueva Sección de Campos' : type === 'observaciones' ? 'Observaciones' : type === 'tinas' ? 'Control de Tinas' : type === 'nota_estatica' ? 'NOTA' : type === 'lote_entrante' ? 'Datos de Lote Entrante' : 'Nueva Tabla de Datos',
    };
    if (type === 'section') {
      newElement.fields = [];
    } else if (type === 'observaciones') {
      // no extra data
    } else if (type === 'nota_estatica') {
      newElement.contenido = '';
    } else if (type === 'tinas') {
      newElement.config = {
        groups: [{ name: 'GRUPO 1', subtitle: '', count: 2, labels: ['TINA 1', 'TINA 2'] }],
        fields: [
          { label: 'SE CAMBIA AGUA', type: 'siNo' },
          { label: 'HORA', type: 'time' },
          { label: 'Vol.', suffix: 'lts', type: 'number' },
          { label: 'Resid (I)', suffix: 'ppm', type: 'number' },
          { label: 'Dosif.', suffix: 'ml', type: 'number' },
          { label: 'Resid (F)', suffix: 'ppm', type: 'number' },
        ],
        cycles: 3,
      };
    } else if (type === 'lote_entrante') {
      newElement.usaApi = false;
      newElement.campos = [
        { key: 'lote',          label: 'Lote',             activo: true, apiMap: 'cabId' },
        { key: 'proceso',       label: 'Proceso Entrante', activo: true, apiMap: 'cabTipo' },
        { key: 'clasificacion', label: 'Clasificación',    activo: true, apiMap: 'cabEstado' },
        { key: 'tipoProducto',  label: 'Tipo de Producto', activo: true, apiMap: 'detEspecie' },
        { key: 'producto',      label: 'Producto',         activo: true, apiMap: 'detProducto' },
      ];
    } else {
      newElement.columns = [];
      newElement.defaultRows = 5;
    }
    setTemplate(prev => {
      // Heredar la configuración general elegida antes de crear el elemento:
      // en una plantilla nueva todavía no hay dónde guardarla.
      for (const campo of CAMPOS_CONFIG_GENERAL) {
        if (prev[campo] !== undefined) newElement[campo] = prev[campo];
      }
      return { ...prev, bodyElements: [...prev.bodyElements, newElement] };
    });
  };

  const updateBodyElement = (elementIndex, field, value) => setTemplate(prev => ({ ...prev, bodyElements: prev.bodyElements.map((el, i) => i === elementIndex ? { ...el, [field]: value } : el) }));
  const removeBodyElement = (elementIndex) => setTemplate(prev => ({ ...prev, bodyElements: prev.bodyElements.filter((_, i) => i !== elementIndex) }));

  // ── Mover bloques y preguntas arriba/abajo ───────────────────────────────
  const moverBodyElement = (index, delta) => {
    setTemplate(prev => {
      const j = index + delta;
      if (!prev?.bodyElements || j < 0 || j >= prev.bodyElements.length) return prev;
      const arr = [...prev.bodyElements];
      [arr[index], arr[j]] = [arr[j], arr[index]];
      return { ...prev, bodyElements: arr };
    });
  };

  const moverFieldEnSeccion = (elementIndex, fieldIndex, delta) => {
    setTemplate(prev => {
      const el = prev?.bodyElements?.[elementIndex];
      if (!el || !Array.isArray(el.fields)) return prev;
      const j = fieldIndex + delta;
      if (j < 0 || j >= el.fields.length) return prev;
      const fields = [...el.fields];
      [fields[fieldIndex], fields[j]] = [fields[j], fields[fieldIndex]];
      return { ...prev, bodyElements: prev.bodyElements.map((e, i) => (i === elementIndex ? { ...e, fields } : e)) };
    });
  };

  /** Mueve una COLUMNA de la tabla (las "preguntas" de una tabla). */
  const moverColumna = (elementIndex, colIndex, delta) => {
    setTemplate(prev => {
      const el = prev?.bodyElements?.[elementIndex];
      if (!el || !Array.isArray(el.columns)) return prev;
      const j = colIndex + delta;
      if (j < 0 || j >= el.columns.length) return prev;
      const cols = [...el.columns];
      [cols[colIndex], cols[j]] = [cols[j], cols[colIndex]];
      return { ...prev, bodyElements: prev.bodyElements.map((e, i) => (i === elementIndex ? { ...e, columns: cols } : e)) };
    });
  };

  // Botones de mover: chicos, azules y con la flecha bien visible. Antes usaban
  // el estilo rojo de "Eliminar" y parecían botones de borrar, así que nadie
  // los encontraba ("no puedo mover las preguntas").
  const btnMover = (disabled) => ({
    width: '26px', height: '26px', padding: 0, lineHeight: 1,
    borderRadius: '6px', border: '1px solid #93c5fd',
    background: disabled ? '#f1f5f9' : '#eff6ff',
    color: disabled ? '#cbd5e1' : '#1d4ed8',
    fontWeight: 800, fontSize: '13px',
    cursor: disabled ? 'not-allowed' : 'pointer',
  });

  // ── Copiar / duplicar / pegar bloques ────────────────────────────────────
  // El "Control del Personal", los procesos y la materia prima suelen ser
  // idénticos en varias plantillas. Antes había que rearmar el bloque a mano;
  // ahora se copia a un portapapeles (localStorage) y se pega donde haga falta,
  // o se duplica al lado con un clic.
  const clonarBloque = (el) => {
    const copia = JSON.parse(JSON.stringify(el));
    copia.id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    return copia;
  };

  const duplicarBodyElement = (elementIndex) => {
    setTemplate(prev => {
      const original = prev.bodyElements[elementIndex];
      if (!original) return prev;
      const elementos = [...prev.bodyElements];
      elementos.splice(elementIndex + 1, 0, clonarBloque(original));
      return { ...prev, bodyElements: elementos };
    });
  };

  const copiarBodyElement = (elementIndex) => {
    const original = template.bodyElements[elementIndex];
    if (!original) return;
    try {
      localStorage.setItem('frigolab.bloque.copiado', JSON.stringify(original));
    } catch { /* sin storage */ }
    alert(`📋 Bloque "${original.title || 'sin título'}" copiado.\nPegalo en otra plantilla con "📥 Pegar bloque".`);
  };

  const pegarBodyElement = () => {
    let copia = null;
    try {
      const raw = localStorage.getItem('frigolab.bloque.copiado');
      if (!raw) { alert('No hay ningún bloque copiado todavía.'); return; }
      copia = clonarBloque(JSON.parse(raw));
    } catch {
      alert('No se pudo pegar el bloque (portapapeles dañado).');
      return;
    }
    setTemplate(prev => ({ ...prev, bodyElements: [...prev.bodyElements, copia] }));
  };

  // ── Biblioteca compartida (backend) ──────────────────────────────────────
  const guardarEnBiblioteca = async (elementIndex) => {
    const original = template.bodyElements[elementIndex];
    if (!original) return;
    const nombre = window.prompt('Nombre para guardar este bloque en la biblioteca:', original.title || 'Bloque sin título');
    if (!nombre) return;
    try {
      await crearBloque({ nombre, tipo: original.type || 'section', contenido: JSON.stringify(original) });
      alert('✅ Bloque guardado en la biblioteca compartida.');
    } catch (e) {
      alert('No se pudo guardar en la biblioteca: ' + (e?.message || e));
    }
  };

  const insertarDeBiblioteca = async () => {
    try {
      const lista = await listarBloques();
      if (lista.length === 0) { alert('La biblioteca está vacía. Guardá un bloque primero.'); return; }
      const opciones = lista.map((b, i) => `${i + 1}. ${b.nombre} (${b.tipo})`).join('\n');
      const resp = window.prompt(`Elegí el número del bloque a insertar:\n\n${opciones}`);
      const idx = Number(resp) - 1;
      if (!Number.isInteger(idx) || idx < 0 || idx >= lista.length) return;
      const full = await obtenerBloque(lista[idx].id);
      const copia = clonarBloque(JSON.parse(full.contenido));
      setTemplate(prev => ({ ...prev, bodyElements: [...prev.bodyElements, copia] }));
    } catch (e) {
      alert('No se pudo cargar la biblioteca: ' + (e?.message || e));
    }
  };
  
  // --- MODIFICADO: Añadir 'apiMap' y 'apiEndpoint' a los campos de sección ---
  const addFieldToSection = (elementIndex) => {
    const newField = { label: "", type: "text", required: false, options: [], apiMap: "", apiEndpoint: "", formula: "" };
    setTemplate(prev => ({ ...prev, bodyElements: prev.bodyElements.map((el, i) => (i === elementIndex ? { ...el, fields: [...el.fields, newField] } : el)) }));
  };

  // --- MODIFICADO: Añadir 'apiMap' y 'apiEndpoint' por defecto ---
  const addColumnToTable = (elementIndex) => {
    const newColumn = { label: "", type: "text", required: false, options: [], apiMap: "", apiEndpoint: "", formula: "", unit: "", includeInSum: true };
    setTemplate(prev => ({ ...prev, bodyElements: prev.bodyElements.map((el, i) => (i === elementIndex ? { ...el, columns: [...el.columns, newColumn] } : el)) }));
  };
  
  const updateFieldInSection = (elementIndex, fieldIndex, property, value) => setTemplate(prev => ({ ...prev, bodyElements: prev.bodyElements.map((el, i) => (i === elementIndex ? { ...el, fields: el.fields.map((field, j) => (j === fieldIndex ? { ...field, [property]: value } : field)) } : el)) }));
  const updateColumnInTable = (elementIndex, colIndex, property, value) => setTemplate(prev => ({
    ...prev,
    bodyElements: prev.bodyElements.map((el, i) => {
      if (i !== elementIndex) return el;
      return {
        ...el,
        columns: el.columns.map((col, j) => {
          if (j !== colIndex) return col;

          // 📝 Al renombrar una columna se guarda el nombre viejo.
          //
          // Los formularios ya llenados tienen el nombre anterior adentro, así
          // que al Descargar Datos aparecían como una columna aparte y el
          // histórico quedaba partido en dos.
          if (property !== 'label') return { ...col, [property]: value };

          const anterior = String(col.label || '').trim();
          const nombre = String(value || '').trim();
          if (!anterior || anterior === nombre) return { ...col, label: value };

          const previos = Array.isArray(col.nombresAnteriores) ? col.nombresAnteriores : [];
          const historial = [...new Set([...previos, anterior])].filter(n => n !== nombre);

          return { ...col, label: value, nombresAnteriores: historial };
        }),
      };
    }),
  }));
  const removeFieldFromSection = (elementIndex, fieldIndex) => setTemplate(prev => ({ ...prev, bodyElements: prev.bodyElements.map((el, i) => (i === elementIndex ? { ...el, fields: el.fields.filter((_, j) => j !== fieldIndex) } : el)) }));
  const removeColumnFromTable = (elementIndex, colIndex) => setTemplate(prev => ({
    ...prev,
    bodyElements: prev.bodyElements.map((el, i) => {
      if (i !== elementIndex) return el;
      const removedCol = el.columns[colIndex];
      const removedKey = removedCol
        ? (removedCol.label || removedCol.header || removedCol.name || removedCol.id || `col_${colIndex}`)
        : null;
      const newColumns = el.columns.filter((_, j) => j !== colIndex);
      const newPredefinedRows = (el.predefinedRows || []).map(row => {
        if (!removedKey) return row;
        const newRow = { ...row };
        delete newRow[removedKey];
        newRow._rowSpan = { ...(row._rowSpan || {}) };
        delete newRow._rowSpan[removedKey];
        newRow._hidden = { ...(row._hidden || {}) };
        delete newRow._hidden[removedKey];
        return newRow;
      });
      return { ...el, columns: newColumns, predefinedRows: newPredefinedRows };
    })
  }));

  const addFirma = () => setTemplate((prev) => ({ ...prev, firmas: [...prev.firmas, { puesto: "", nombreCompleto: "", capturaFecha: true, capturaHora: true, reemplazos: [], jefeAlerta: [] }] }));
  const updateFirma = (index, field, value) => setTemplate((prev) => ({ ...prev, firmas: prev.firmas.map((item, i) => (i === index ? { ...item, [field]: value } : item)) }));
  const removeFirma = (index) => setTemplate((prev) => ({ ...prev, firmas: prev.firmas.filter((_, i) => i !== index) }));

  const handleSaveTemplate = async () => {
    console.log("💾 Guardando plantilla. isDraft =", isDraft); // DEBUG
    
    if (!template.codigo || !template.nombre) {
      alert("Por favor completa al menos el código y nombre del formulario");
      return;
    }
    setError(null);

    const payload = {
      ...template,
      isDraft: isDraft, // ✅ NUEVO: Marcar como borrador
      headerFields: JSON.stringify(template.headerFields),
      bodyElements: JSON.stringify(template.bodyElements),
      firmas: JSON.stringify(template.firmas),
    };
    delete payload.tableColumns;

    try {
      const response = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Error del servidor: ${response.status} - ${errorText}`);
      }
      setShowSuccess(true);
      setTimeout(() => setShowSuccess(false), 3000);
      setTemplate(initialState);
      // ✅ NO resetear isDraft - mantener el estado visible
      // setIsDraft(false); 
    } catch (error) {
      console.error("Hubo un error al guardar la plantilla:", error);
      setError(`No se pudo guardar la plantilla. Detalle: ${error.message}`);
    }
  };

  // 👁️ Vista previa usando el estado actual del formulario
  const handlePreview = () => {
    if (!template.nombre && !template.codigo) {
      alert('Define al menos un nombre o código antes de previsualizar.');
      return;
    }
    setShowPreview(true);
  };

  // ✅ NUEVO: Guardar como borrador
  const handleSaveAsDraft = async () => {
    console.log("📝 Guardando como BORRADOR - ANTES:", isDraft); // DEBUG
    
    // Primero activar el modo borrador
    setIsDraft(true);
    
    console.log("📝 isDraft activado - DESPUÉS:", true); // DEBUG
    
    // Esperar un momento para que React actualice el estado
    await new Promise(resolve => setTimeout(resolve, 50));
    
    // Luego guardar
    handleSaveTemplate();
  };

  const loadExistingTemplate = () => {
    alert("Funcionalidad de cargar desde la base de datos está pendiente de implementación.");
  };

  return (
    <div className="create-template">
      <div className="page-header">
        <h1>
          Crear Plantilla de Formulario
          {isDraft && (
            <span style={{
              marginLeft: '15px',
              padding: '6px 12px',
              background: '#fbbf24',
              color: '#78350f',
              borderRadius: '6px',
              fontSize: '14px',
              fontWeight: 'bold',
              border: '2px solid #f59e0b',
              display: 'inline-block',
              verticalAlign: 'middle'
            }}>
              📝 BORRADOR
            </span>
          )}
        </h1>
        <div className="header-actions">
          
          
          <button
            onClick={handlePreview}
            className="btn-secondary"
            style={{ background: '#0ea5e9', color: 'white', border: 'none' }}
            title="Vista previa del formulario"
          >
            👁️ Vista Previa
          </button>

          <button onClick={handleSaveAsDraft} className="btn-secondary" title="Guardar como borrador (no publicado)">
            📝 Guardar Borrador
          </button>
          <button onClick={handleSaveTemplate} className="btn-primary">💾 Guardar Plantilla</button>
        </div>
      </div>
      
      {/* ✅ NUEVO: Banner de borrador */}
      {isDraft && (
        <div style={{
          background: 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)',
          border: '2px solid #f59e0b',
          borderRadius: '8px',
          padding: '15px 20px',
          marginBottom: '20px',
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          boxShadow: '0 2px 8px rgba(245, 158, 11, 0.2)'
        }}>
          <span style={{ fontSize: '24px' }}>📝</span>
          <div style={{ flex: 1 }}>
            <strong style={{ color: '#78350f', fontSize: '16px', display: 'block', marginBottom: '4px' }}>
              Modo Borrador Activo
            </strong>
            <span style={{ color: '#92400e', fontSize: '14px' }}>
              Esta plantilla se guardará como borrador y no estará disponible para llenar formularios hasta que sea publicada.
            </span>
          </div>
        </div>
      )}
      
      {showSuccess && <div className="success-message">
        ✅ Plantilla {isDraft ? 'guardada como borrador' : 'guardada exitosamente'} en la base de datos.
      </div>}
      {error && <div className="error-message">❌ {error}</div>}

      <div className="form-section">
        <h2>Información General</h2>
        <div className="form-grid">
          <div className="form-group"><label>Código *</label><input type="text" value={template.codigo} onChange={(e) => handleInputChange("codigo", e.target.value)} placeholder="Ej: FOR-CA-1"/></div>
          <div className="form-group"><label>Versión</label><input type="text" value={template.version} onChange={(e) => handleInputChange("version", e.target.value)} placeholder="Ej: 1, 2, 1.1"/></div>
          <div className="form-group">
            <label>📅 Fecha de Versión</label>
            <input 
              type="date" 
              value={template.fechaVersion ? template.fechaVersion.split('T')[0] : ''} 
              onChange={(e) => handleInputChange("fechaVersion", e.target.value ? new Date(e.target.value).toISOString() : null)} 
              placeholder="Fecha efectiva de esta versión"
            />
            <small style={{display: 'block', marginTop: '4px', color: '#6b7280', fontSize: '0.75rem'}}>
              Fecha a partir de la cual esta versión es efectiva
            </small>
          </div>
          <div className="form-group full-width"><label>Nombre del Registro *</label><input type="text" value={template.nombre} onChange={(e) => handleInputChange("nombre", e.target.value)} placeholder="Ej: CONTROL DE TEMPERATURA DE TÚNELES"/></div>
          <div className="form-group full-width">
            <label>Proceso - Productivo</label>
            {/* Multi-selección sobre el catálogo completo (pescado + camarón): una
                plantilla puede cubrir varias actividades. Se guarda como texto
                separado por comas, igual que antes, así que la vista de
                formularios, el PDF y el Excel lo siguen imprimiendo tal cual. */}
            <SelectorActividadesProceso
              value={template.supervisa}
              onChange={(v) => handleInputChange("supervisa", v)}
            />
          </div>
          <div className="form-group"><label>Proceso</label><input type="text" value={template.proceso} onChange={(e) => handleInputChange("proceso", e.target.value)} placeholder="Ej: Producción, Calidad, Recepción"/></div>
          <div className="form-group"><label>Cuándo se usa</label><input type="text" value={template.cuandoSeUsa} onChange={(e) => handleInputChange("cuandoSeUsa", e.target.value)} placeholder="Ej: Posterior a congelación"/></div>
          <div className="form-group"><label>Quién lo llena</label><input type="text" value={template.quienLoLlena} onChange={(e) => handleInputChange("quienLoLlena", e.target.value)} placeholder="Ej: Asistente de Cámara"/></div>
          
          {/* ✅ NUEVO: Frecuencia de llenado */}
          <div className="form-group">
            <label>📅 Frecuencia de Llenado</label>
            <select 
              value={template.frecuencia || ""} 
              onChange={(e) => handleInputChange("frecuencia", e.target.value)}
              style={{
                padding: '0.75rem',
                border: '2px solid #3b82f6',
                borderRadius: '6px',
                fontSize: '0.95rem',
                background: 'white',
                fontWeight: '500'
              }}
            >
              <option value="">-- Seleccione frecuencia --</option>
              <option value="Diaria">📆 Diaria</option>
              <option value="Semanal">📅 Semanal</option>
              <option value="Quincenal">🗓️ Quincenal</option>
              <option value="Mensual">📊 Mensual</option>
              <option value="Trimestral">📈 Trimestral</option>
              <option value="Semestral">📉 Semestral</option>
              <option value="Anual">📕 Anual</option>
              <option value="Ocasional">🔀 Ocasional</option>
            </select>
          </div>

          {/* 🎛️ Ayudas del encabezado de columna — configuración GENERAL.
              Es una decisión de cómo se usa el formulario, no de cada tabla, así
              que el control es uno solo y se escribe en todas las tablas de la
              plantilla. Se guarda dentro de bodyElements para no tener que
              agregar columnas nuevas a la tabla Templates. */}
          <div className="form-group full-width" style={{ padding: '14px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
            <div style={{ fontWeight: 700, fontSize: '14px', color: '#334155', marginBottom: '4px' }}>
              🎛️ Ayudas en el encabezado de las columnas
            </div>
            <div style={{ fontSize: '12.5px', color: '#64748b', marginBottom: '12px', lineHeight: 1.5 }}>
              Atajos que ve el operario arriba de cada columna al llenar el formulario.
              Aplica a todas las tablas de esta plantilla.
            </div>

            {[
              { campo: 'ayudaOcultarCol',   etiqueta: '🚫 Ocultar columna',  detalle: 'Deja la columna fuera del Ver / PDF / Excel de ese registro.' },
              { campo: 'ayudaAplicarTodas', etiqueta: '⬇ Aplicar a todas',   detalle: 'Copia un valor a todas las filas de la columna.' },
              { campo: 'ayudaImportarCol',  etiqueta: '📥 Importar columna',  detalle: 'Trae los datos de esa columna desde otro formulario.' },
              { campo: 'ayudaCompletarRango', etiqueta: '🐟 Completar rango', detalle: 'Llena un rango de filas con Especie → Producto.' },
            ].map(({ campo, etiqueta, detalle }) => {
              // Apagada si algún elemento del cuerpo la tiene en false. Si la
              // plantilla todavía no tiene elementos, manda el valor guardado en
              // la raíz (antes no se podía destildar hasta crear una tabla).
              const elementos = template.bodyElements || [];
              const conValor = elementos.filter(el => el && el[campo] !== undefined);
              const activa = conValor.length > 0
                ? !conValor.some(el => el[campo] === false)
                : template[campo] !== false;
              return (
                <div key={campo} style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', marginBottom: '10px' }}>
                  <input
                    type="checkbox"
                    id={`gen-${campo}`}
                    checked={activa}
                    onChange={(e) => {
                      const valor = e.target.checked;
                      setTemplate(prev => ({
                        ...prev,
                        [campo]: valor,
                        bodyElements: (prev.bodyElements || []).map(el =>
                          el ? { ...el, [campo]: valor } : el
                        ),
                      }));
                    }}
                    style={{ width: '18px', height: '18px', cursor: 'pointer', accentColor: '#0ea5e9', marginTop: '1px' }}
                  />
                  <label htmlFor={`gen-${campo}`} style={{ cursor: 'pointer', margin: 0, lineHeight: 1.4 }}>
                    <span style={{ fontWeight: 600, color: activa ? '#0369a1' : '#94a3b8', fontSize: '13.5px' }}>{etiqueta}</span>
                    <br />
                    <span style={{ fontSize: '12px', color: '#64748b' }}>{detalle}</span>
                  </label>
                </div>
              );
            })}
          </div>

          {/* 🧰 Botones de la barra de cada tabla al llenar el formulario.
              Son atajos útiles, pero varios modifican la estructura o borran
              filas: en manos de un operario nuevo hacen daño. Se apagan acá,
              para todas las tablas de la plantilla a la vez.
              "Agregar Fila" no está en la lista a propósito: sin él no hay
              forma de cargar datos en una tabla vacía. */}
          <div className="form-group full-width" style={{ padding: '14px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
            <div style={{ fontWeight: 700, fontSize: '14px', color: '#334155', marginBottom: '4px' }}>
              🧰 Botones de la barra de las tablas
            </div>
            <div style={{ fontSize: '12.5px', color: '#64748b', marginBottom: '12px', lineHeight: 1.5 }}>
              Los que ve el operario arriba de cada tabla al llenar el formulario.
              Aplica a todas las tablas de esta plantilla.
            </div>
            <div style={{ fontSize: '12px', color: '#1d4ed8', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '6px', padding: '8px 10px', marginBottom: '12px', lineHeight: 1.55 }}>
              📥 <strong>Importar columna</strong> y 🚫 <strong>Ocultar columna</strong> son ayudas de
              <strong> las columnas</strong> y se configuran más arriba, en
              «🎛️ Ayudas en el encabezado de las columnas».
            </div>

            {[
              { campo: 'barraAgregarVarias',  etiqueta: '++ Agregar Varias',  detalle: 'Agrega varias filas de una vez.' },
              { campo: 'barraLimpiarVacias',  etiqueta: '🧹 Limpiar Vacías',  detalle: 'Borra las filas que quedaron sin llenar.' },
              { campo: 'barraRestaurarFilas', etiqueta: '🔄 Restaurar Filas', detalle: 'Vuelve a las filas predefinidas. Descarta lo cargado.' },
              { campo: 'barraAgruparFilas',   etiqueta: '📦 Agrupar Filas',   detalle: 'Agrupa filas visualmente.' },
              { campo: 'barraCopiarDato',     etiqueta: '📋 Copiar dato guardado',  detalle: 'Botón morado junto a cada campo del encabezado: trae un valor de otro formulario ya guardado.' },
              { campo: 'soloDesplegable',     etiqueta: '🔒 Solo permitir valores de la lista', detalle: 'Bloquea la escritura manual en las columnas de inventario. En tablet el operario podía tipear un lote que no existe.' },
            ].map(({ campo, etiqueta, detalle }) => {
              // Apagado si algún elemento del cuerpo lo tiene en false. Si la
              // plantilla todavía no tiene elementos, manda el valor guardado en
              // la raíz (antes no se podía destildar hasta crear una tabla).
              const elementos = template.bodyElements || [];
              const conValor = elementos.filter(el => el && el[campo] !== undefined);
              const activa = conValor.length > 0
                ? !conValor.some(el => el[campo] === false)
                : template[campo] !== false;
              return (
                <div key={campo} style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', marginBottom: '10px' }}>
                  <input
                    type="checkbox"
                    id={`gen-${campo}`}
                    checked={activa}
                    onChange={(e) => {
                      const valor = e.target.checked;
                      setTemplate(prev => ({
                        ...prev,
                        [campo]: valor,
                        bodyElements: (prev.bodyElements || []).map(el =>
                          el ? { ...el, [campo]: valor } : el
                        ),
                      }));
                    }}
                    style={{ width: '18px', height: '18px', cursor: 'pointer', accentColor: '#0ea5e9', marginTop: '1px' }}
                  />
                  <label htmlFor={`gen-${campo}`} style={{ cursor: 'pointer', margin: 0, lineHeight: 1.4 }}>
                    <span style={{ fontWeight: 600, color: activa ? '#0369a1' : '#94a3b8', fontSize: '13.5px' }}>{etiqueta}</span>
                    <br />
                    <span style={{ fontSize: '12px', color: '#64748b' }}>{detalle}</span>
                  </label>
                </div>
              );
            })}
          </div>

          {/* 📎 Enlace de ayuda: el instructivo de esta plantilla.
              Se guarda la URL y no el archivo, así el documento se actualiza
              donde ya vive (Drive, SharePoint, la red) sin volver a cargarlo. */}
          <div className="form-group full-width" style={{ padding: '14px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px' }}>
            <div style={{ fontWeight: 700, fontSize: '14px', color: '#1e40af', marginBottom: '4px' }}>
              📎 Documento de ayuda
            </div>
            <div style={{ fontSize: '12.5px', color: '#475569', marginBottom: '12px', lineHeight: 1.5 }}>
              Enlace al instructivo, a un ejemplo del formulario lleno o a una tabla de referencia.
              El operario lo abre desde el formulario, en otra pestaña.
            </div>

            <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: '260px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#1e40af', marginBottom: '4px' }}>
                  🔗 Enlace (PDF, imagen o página)
                </label>
                <input
                  type="url"
                  value={template.ayudaUrl || ''}
                  onChange={(e) => handleInputChange('ayudaUrl', e.target.value)}
                  placeholder="https://drive.google.com/... o https://intranet/instructivos/PD-04.pdf"
                  style={{ width: '100%', padding: '8px 10px', border: '1.5px solid #93c5fd', borderRadius: '6px', fontSize: '13px', color: '#0f172a', background: '#fff' }}
                />
              </div>

              {/* Probar antes de guardar: un enlace mal copiado no se descubre
                  hasta que un operario lo necesita en planta. */}
              <button
                type="button"
                onClick={() => {
                  const u = String(template.ayudaUrl || '').trim();
                  if (!u) return;
                  window.open(u, '_blank', 'noopener,noreferrer');
                }}
                disabled={!String(template.ayudaUrl || '').trim()}
                style={{
                  marginTop: '22px', padding: '8px 16px', border: 'none', borderRadius: '6px',
                  background: String(template.ayudaUrl || '').trim() ? '#2563eb' : '#cbd5e1',
                  color: '#fff', fontWeight: 600, fontSize: '13px',
                  cursor: String(template.ayudaUrl || '').trim() ? 'pointer' : 'not-allowed',
                }}
                title="Abrir el enlace para comprobar que funciona"
              >
                🔍 Probar
              </button>
            </div>

            {/* Aviso de enlaces que no van a abrir. No se bloquea el guardado:
                puede ser una ruta interna válida que este navegador no resuelve. */}
            {(() => {
              const u = String(template.ayudaUrl || '').trim();
              if (!u) return null;
              if (/^https?:\/\//i.test(u)) return null;
              return (
                <div style={{ marginTop: '8px', fontSize: '12px', color: '#b45309', background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '6px', padding: '7px 10px' }}>
                  ⚠️ El enlace debería empezar con <strong>http://</strong> o <strong>https://</strong>.
                  Una ruta como <code>C:\\carpeta\\archivo.pdf</code> no se abre desde el navegador.
                </div>
              );
            })()}

            <div style={{ marginTop: '10px' }}>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#1e40af', marginBottom: '4px' }}>
                📝 Nota (opcional)
              </label>
              <input
                type="text"
                value={template.ayudaNota || ''}
                onChange={(e) => handleInputChange('ayudaNota', e.target.value)}
                placeholder="Ej: Instructivo de fileteo — ver el paso 3 antes de llenar la tabla"
                maxLength={500}
                style={{ width: '100%', padding: '8px 10px', border: '1.5px solid #93c5fd', borderRadius: '6px', fontSize: '13px', color: '#0f172a', background: '#fff' }}
              />
            </div>
          </div>

          {/* ✅ Auto-suma de FILAS (PESO → TOTAL por fila) */}
          <div className="form-group full-width" style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px', backgroundColor: template.isMasterForm ? '#f0fdf4' : '#f8f9fa', borderRadius: '8px', border: template.isMasterForm ? '2px solid #22c55e' : '1px solid #e2e8f0' }}>
            <input 
              type="checkbox" 
              id="isMasterForm" 
              checked={template.isMasterForm || false} 
              onChange={(e) => handleInputChange("isMasterForm", e.target.checked)} 
              style={{ width: '20px', height: '20px', cursor: 'pointer' }}
            />
            <label htmlFor="isMasterForm" style={{ cursor: 'pointer', margin: 0, fontWeight: '600', color: template.isMasterForm ? '#166534' : '#4a5568' }}>
              🧮 Auto-suma de Filas (PESO → TOTAL por fila)
            </label>
            {template.isMasterForm && <span style={{ fontSize: '0.85em', color: '#16a34a', fontWeight: '500' }}>✅ Las columnas TOTAL se calcularán sumando los PESO de cada fila</span>}
          </div>

          {/* ✅ Auto-suma de COLUMNAS (totales al pie de tabla) */}
          <div className="form-group full-width" style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px', backgroundColor: template.autoSumColumns ? '#eff6ff' : '#f8f9fa', borderRadius: '8px', border: template.autoSumColumns ? '2px solid #6366f1' : '1px solid #e2e8f0' }}>
            <input 
              type="checkbox" 
              id="autoSumColumns" 
              checked={template.autoSumColumns || false} 
              onChange={(e) => handleInputChange("autoSumColumns", e.target.checked)} 
              style={{ width: '20px', height: '20px', cursor: 'pointer' }}
            />
            <label htmlFor="autoSumColumns" style={{ cursor: 'pointer', margin: 0, fontWeight: '600', color: template.autoSumColumns ? '#4338ca' : '#4a5568' }}>
              📊 Auto-suma de Columnas (totales al pie de tabla)
            </label>
            {template.autoSumColumns && <span style={{ fontSize: '0.85em', color: '#4f46e5', fontWeight: '500' }}>✅ Se mostrará una fila de totales al final de cada tabla</span>}
          </div>

          {/* ✅ NUEVO: Usa API Externa */}
          <div className="form-group full-width" style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px', backgroundColor: template.usaApi ? '#eff6ff' : '#f8f9fa', borderRadius: '8px', border: template.usaApi ? '2px solid #3b82f6' : '1px solid #e2e8f0' }}>
            <input 
              type="checkbox" 
              id="usaApi" 
              checked={template.usaApi || false} 
              onChange={(e) => handleInputChange("usaApi", e.target.checked)} 
              style={{ width: '20px', height: '20px', cursor: 'pointer' }}
            />
            <label htmlFor="usaApi" style={{ cursor: 'pointer', margin: 0, fontWeight: '600', color: template.usaApi ? '#1e40af' : '#4a5568' }}>
              📡 Usa API Externa (Cargar datos del ERP)
            </label>
            {template.usaApi && <span style={{ fontSize: '0.85em', color: '#2563eb', fontWeight: '500' }}>✅ Al llenar este formulario se mostrará la pantalla de selección de lotes</span>}
          </div>
        </div>
      </div>

      <div className="form-section">
        <div className="section-header">
          <h2>Campos del Encabezado</h2>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button onClick={addHeaderField} className="btn-add">+ Agregar Campo</button>
            <button onClick={addLoteEntranteToHeader} className="btn-add" style={{ background: '#16a34a', borderColor: '#16a34a' }}>📦 + Lote Entrante</button>
          </div>
        </div>
        {template.headerFields.map((field, index) => (
          <div key={index} className="field-item">

            {/* ═══ LAYOUT ESPECIAL LOTE ENTRANTE EN ENCABEZADO ═══ */}
            {field.type === 'lote_entrante' ? (
              <div style={{ background: '#f0fdf4', border: '2px solid #86efac', borderRadius: '12px', padding: '16px', width: '100%', boxSizing: 'border-box' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
                  <strong style={{ color: '#15803d', fontSize: '14px' }}>📦 Lote Entrante — Encabezado</strong>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <input type="text" value={field.label} onChange={(e) => updateHeaderField(index, 'label', e.target.value)}
                      placeholder="Nombre del bloque" style={{ padding: '5px 8px', border: '1px solid #86efac', borderRadius: '6px', fontSize: '13px', minWidth: '160px' }} />
                    <button onClick={() => removeHeaderField(index)} className="btn-remove" title="Eliminar">🗑️</button>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px', padding: '8px 12px', background: field.usaApi !== false ? '#dcfce7' : '#f3f4f6', borderRadius: '6px', border: `1px solid ${field.usaApi !== false ? '#86efac' : '#d1d5db'}` }}>
                  <input type="checkbox" id={`h-usaApi-${index}`} checked={field.usaApi !== false} onChange={(e) => updateHeaderField(index, 'usaApi', e.target.checked)} style={{ width: '16px', height: '16px', cursor: 'pointer' }} />
                  <label htmlFor={`h-usaApi-${index}`} style={{ cursor: 'pointer', fontWeight: 600, color: field.usaApi !== false ? '#15803d' : '#4a5568', fontSize: '13px', margin: 0 }}>📡 Usa API Externa (autocompletar desde ERP)</label>
                </div>
                {/* ─── Vincular con todas las tablas (desde encabezado) ─── */}
                <div style={{ marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    onClick={() => {
                      const refVal = `header:${field.id || field.label}`;
                      setTemplate(prev => ({ ...prev, bodyElements: prev.bodyElements.map(el => {
                        if (el.type !== 'table') return el;
                        const refs = Array.isArray(el.loteEntranteRefs) ? el.loteEntranteRefs : (el.loteEntranteRef ? [String(el.loteEntranteRef)] : []);
                        const next = refs.includes(refVal) ? refs : [...refs, refVal];
                        return { ...el, loteEntranteRefs: next, loteEntranteRef: next[0] };
                      })}));
                    }}
                    style={{ background: 'linear-gradient(135deg, #16a34a, #15803d)', color: 'white', border: 'none', borderRadius: '7px', padding: '6px 14px', fontSize: '12px', cursor: 'pointer', fontWeight: 600 }}
                  >
                    🔗 Vincular con TODAS las tablas
                  </button>
                  <button
                    onClick={() => {
                      const refVal = `header:${field.id || field.label}`;
                      setTemplate(prev => ({ ...prev, bodyElements: prev.bodyElements.map(el => {
                        if (el.type !== 'table') return el;
                        const refs = Array.isArray(el.loteEntranteRefs) ? el.loteEntranteRefs : (el.loteEntranteRef ? [String(el.loteEntranteRef)] : []);
                        const next = refs.filter(r => r !== refVal);
                        return { ...el, loteEntranteRefs: next, loteEntranteRef: next[0] || null };
                      })}));
                    }}
                    style={{ background: '#f3f4f6', color: '#6b7280', border: '1px solid #d1d5db', borderRadius: '7px', padding: '6px 12px', fontSize: '12px', cursor: 'pointer' }}
                  >
                    ✂️ Desvincular todas
                  </button>
                  <span style={{ fontSize: '11px', color: '#6b7280' }}>
                    Vinculadas: <strong style={{ color: '#15803d' }}>{template.bodyElements.filter(el => el.type === 'table' && (Array.isArray(el.loteEntranteRefs) ? el.loteEntranteRefs : (el.loteEntranteRef ? [String(el.loteEntranteRef)] : [])).includes(`header:${field.id || field.label}`)).length}</strong> / {template.bodyElements.filter(el => el.type === 'table').length}
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {(field.campos || DEFAULT_LE_CAMPOS).map((campo, cIdx) => (
                    <div key={campo.key} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '7px 12px', background: campo.activo !== false ? 'white' : '#f9fafb', borderRadius: '6px', border: `1px solid ${campo.activo !== false ? '#86efac' : '#e5e7eb'}`, flexWrap: 'wrap' }}>
                      <input type="checkbox" checked={campo.activo !== false} onChange={(e) => {
                        const base = field.campos || DEFAULT_LE_CAMPOS;
                        updateHeaderField(index, 'campos', base.map((c, i) => i === cIdx ? { ...c, activo: e.target.checked } : c));
                      }} style={{ width: '14px', height: '14px', cursor: 'pointer', flexShrink: 0 }} />
                      <input type="text" value={campo.label} onChange={(e) => {
                        const base = field.campos || DEFAULT_LE_CAMPOS;
                        updateHeaderField(index, 'campos', base.map((c, i) => i === cIdx ? { ...c, label: e.target.value } : c));
                      }} style={{ flex: '1', minWidth: '120px', padding: '4px 7px', border: '1px solid #d1d5db', borderRadius: '5px', fontSize: '12px' }} />
                      {field.usaApi !== false && (
                        <input type="text" value={campo.apiMap || ''} onChange={(e) => {
                          const base = field.campos || DEFAULT_LE_CAMPOS;
                          updateHeaderField(index, 'campos', base.map((c, i) => i === cIdx ? { ...c, apiMap: e.target.value } : c));
                        }} placeholder="apiMap" style={{ width: '130px', padding: '4px 7px', border: '1px solid #86efac', borderRadius: '5px', fontSize: '11px', background: '#f0fdf4' }} />
                      )}
                      <span style={{ fontSize: '11px', color: campo.activo !== false ? '#16a34a' : '#9ca3af', fontWeight: 500 }}>{campo.activo !== false ? '✅' : '⬜'}</span>
                    </div>
                  ))}
                </div>
              </div>

            ) : /* ═══ LAYOUT ESPECIAL PARA NOTA EN ENCABEZADO ═══ */
            field.type === "nota" ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <div style={{ flex: '2', minWidth: '160px' }}>
                    <label style={{ fontSize: '0.8rem', color: '#6b7280', display: 'block', marginBottom: '4px' }}>Etiqueta</label>
                    <input type="text" value={field.label} onChange={(e) => updateHeaderField(index, "label", e.target.value)} placeholder="Ej: Aviso" style={{ width: '100%', padding: '8px 10px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '0.9rem', boxSizing: 'border-box' }} />
                  </div>
                  <div style={{ flex: '1.5', minWidth: '140px' }}>
                    <label style={{ fontSize: '0.8rem', color: '#6b7280', display: 'block', marginBottom: '4px' }}>Tipo</label>
                    <select value={field.type} onChange={(e) => updateHeaderField(index, "type", e.target.value)} style={{ width: '100%', padding: '8px 10px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '0.9rem' }}>
                      {fieldTypes.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                  </div>
                  <button onClick={() => removeHeaderField(index)} className="btn-remove" title="Eliminar campo" style={{ marginTop: '20px' }}>🗑️</button>
                </div>
                <div style={{ background: '#faf5ff', border: '2px solid #7c3aed', borderRadius: '8px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <p style={{ margin: 0, fontWeight: 700, color: '#5b21b6', fontSize: '0.88rem' }}>📝 Escribe el texto de advertencia (aparece fijo en el formulario)</p>
                  <div style={{ background: '#ede9fe', borderRadius: '6px', padding: '7px 10px', fontSize: '0.76rem', color: '#5b21b6' }}>
                    💡 Usa la barra de formato: <strong>N</strong> negrita, <em>C</em> cursiva, <u>S</u> subrayado, <strong>Título</strong> y <strong>Subtítulo</strong>. También puedes escribir <code>**texto**</code>, <code>*texto*</code>, <code>__texto__</code>, <code># Título</code> o <code>- viñeta</code>.
                  </div>
                  <EditorTextoEnriquecido
                    value={field.staticContent}
                    onChange={(v) => updateHeaderField(index, 'staticContent', v)}
                    placeholder="Escribe la advertencia o nota que se verá al llenar el formulario..."
                    rows={3}
                    style={{ border: '1.5px solid #a78bfa', background: 'white', padding: '10px' }}
                  />
                  {field.staticContent && (
                    <div style={{ borderLeft: '4px solid #7c3aed', background: '#ede9fe', borderRadius: '4px', padding: '10px 14px', fontSize: '0.88rem', lineHeight: '1.7' }}>
                      <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#5b21b6', textTransform: 'uppercase', display: 'block', marginBottom: '4px' }}>Vista previa:</span>
                      <TextoEnriquecido texto={field.staticContent} />
                    </div>
                  )}
                </div>
              </div>

            ) : field.type === "image" ? (
            /* ═══ LAYOUT ESPECIAL PARA IMAGEN EN ENCABEZADO ═══ */
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <div style={{ flex: '2', minWidth: '160px' }}>
                    <label style={{ fontSize: '0.8rem', color: '#6b7280', display: 'block', marginBottom: '4px' }}>Etiqueta</label>
                    <input type="text" value={field.label} onChange={(e) => updateHeaderField(index, "label", e.target.value)} placeholder="Ej: Foto del producto" style={{ width: '100%', padding: '8px 10px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '0.9rem', boxSizing: 'border-box' }} />
                  </div>
                  <div style={{ flex: '1.5', minWidth: '140px' }}>
                    <label style={{ fontSize: '0.8rem', color: '#6b7280', display: 'block', marginBottom: '4px' }}>Tipo</label>
                    <select value={field.type} onChange={(e) => updateHeaderField(index, "type", e.target.value)} style={{ width: '100%', padding: '8px 10px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '0.9rem' }}>
                      {fieldTypes.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '20px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.85rem', cursor: 'pointer' }}>
                      <input type="checkbox" checked={field.required} onChange={(e) => updateHeaderField(index, "required", e.target.checked)} />
                      Requerido
                    </label>
                    <button onClick={() => removeHeaderField(index)} className="btn-remove" title="Eliminar campo">🗑️</button>
                  </div>
                </div>
                <div style={{ background: '#e0f2fe', border: '2px solid #0ea5e9', borderRadius: '8px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <p style={{ margin: 0, fontWeight: 700, color: '#0369a1', fontSize: '0.88rem' }}>📷 Imagen estática (opcional)</p>
                  <p style={{ margin: 0, fontSize: '0.76rem', color: '#0369a1' }}>Sube una imagen fija que se mostrará en el formulario. Si no subes ninguna, el usuario podrá subir la suya.</p>
                  <input type="file" accept="image/*" onChange={(e) => { const file = e.target.files[0]; if (!file) return; const reader = new FileReader(); reader.onload = (ev) => updateHeaderField(index, 'staticImage', ev.target.result); reader.readAsDataURL(file); }} style={{ fontSize: '0.85rem' }} />
                  {field.staticImage && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <img src={field.staticImage} alt="preview" style={{ maxHeight: '90px', borderRadius: '6px', border: '2px solid #0ea5e9' }} />
                      <button type="button" onClick={() => updateHeaderField(index, 'staticImage', '')} style={{ fontSize: '0.8rem', color: '#dc2626', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600 }}>🗑️ Quitar</button>
                    </div>
                  )}
                </div>
              </div>

            ) : (
            /* ═══ LAYOUT NORMAL ═══ */
            <div className="field-grid">
              <div className="form-group"><label>Etiqueta</label><input type="text" value={field.label} onChange={(e) => updateHeaderField(index, "label", e.target.value)} placeholder="Ej: Fecha, Lote, Turno"/></div>
              <div className="form-group"><label>Tipo</label><select value={field.type} onChange={(e) => updateHeaderField(index, "type", e.target.value)}>{fieldTypes.map((type) => (<option key={type.value} value={type.value}>{type.label}</option>))}</select></div>
              
              {/* --- DROPDOWN 1: API LOTES --- */}
              <div className="form-group">
                <label>🔄 API Lotes (Autocompletar desde Movimientos)</label>
                <select value={field.apiMap || ""} onChange={(e) => {
                  updateHeaderField(index, "apiMap", e.target.value);
                  if (e.target.value) updateHeaderField(index, "apiEndpoint", "");
                }}>
                  <optgroup label="📋 Datos de Cabecera (Lote Principal)">
                    {MAPPABLE_API_FIELDS.header.map(apiField => (
                      <option key={apiField.value} value={apiField.value}>{apiField.label}</option>
                    ))}
                  </optgroup>
                  <optgroup label="📦 Datos de Detalles (Items del Lote)">
                    {MAPPABLE_API_FIELDS.details.map(apiField => (
                      <option key={apiField.value} value={apiField.value}>{apiField.label}</option>
                    ))}
                  </optgroup>
                </select>
              </div>
              <div className="form-group">
                <label>📚 API Catálogos (Opciones desde API Externa)</label>
                <select value={field.apiEndpoint || ""} onChange={(e) => {
                  updateHeaderField(index, "apiEndpoint", e.target.value);
                  if (e.target.value) updateHeaderField(index, "apiMap", "");
                }}>
                  {MAPPABLE_API_FIELDS.catalogs.map(apiField => (
                    <option key={apiField.value} value={apiField.value}>{apiField.label}</option>
                  ))}
                </select>
              </div>
              <div className="form-group checkbox-group">
                <label><input type="checkbox" checked={field.required} onChange={(e) => updateHeaderField(index, "required", e.target.checked)}/>Requerido</label>
              </div>
              <div className="form-group checkbox-group"><label title="Activa la búsqueda en línea de productos (solo aplica si es columna de código o producto)"><input type="checkbox" checked={field.usaApiAutocomplete !== false} onChange={(e) => updateHeaderField(index, "usaApiAutocomplete", e.target.checked)}/>🌐 API Búsqueda</label></div>
              {field.type === "date" && (
                <div className="form-group checkbox-group">
                  <label title="Generar lote automáticamente en formato AAMMDD">
                    <input type="checkbox" checked={field.autoGenerarLote || false} onChange={(e) => updateHeaderField(index, "autoGenerarLote", e.target.checked)}/>
                    🔄 Auto-generar Lote
                  </label>
                </div>
              )}
              <BusquedaProductoSelect valor={field.busquedaProducto} onChange={(v) => updateHeaderField(index, "busquedaProducto", v)} />
              <button onClick={() => removeHeaderField(index)} className="btn-remove" title="Eliminar campo">🗑️</button>
            </div>
            )}

            {/* 🔗 Campo que guarda los lotes de proceso del formulario */}
            <CampoLoteEncabezadoConfig
              field={field}
              bodyElements={template.bodyElements}
              onChange={(prop, val) => updateHeaderField(index, prop, val)}
              onColumnasTabla={(elementIndex, cols) => updateBodyElement(elementIndex, 'columns', cols)}
            />

            {/* 📝 OPCIONES MANUALES: Para select, radio y checkbox (si no tiene API) */}
            {(field.type === "select" || field.type === "radio" || field.type === "checkbox") && !field.apiMap && !field.apiEndpoint && (
              <div style={{ 
                width: '100%',
                marginTop: '25px',
                marginBottom: '15px'
              }}>
                <div style={{ 
                  background: 'linear-gradient(135deg, #eff6ff, #dbeafe)', 
                  padding: '20px', 
                  borderRadius: '12px',
                  border: '2px solid #3b82f6',
                  boxShadow: '0 2px 8px rgba(59, 130, 246, 0.1)'
                }}>
                  <label style={{ 
                    color: '#1e40af', 
                    fontWeight: '600',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    marginBottom: '12px',
                    fontSize: '15px'
                  }}>
                    {field.type === "radio" && "🔘 Opciones (Radio - Máximo 3)"}
                    {field.type === "checkbox" && "☑️ Opciones (Checkbox - Selección Múltiple)"}
                    {field.type === "select" && "📋 Opciones del menú desplegable"}
                    <span style={{ fontSize: '22px' }}>📝</span>
                    Opciones Personalizadas
                  </label>
                  
                  <input 
                    type="text" 
                    defaultValue={field.options?.join(", ") || ""}
                    key={`hf-opts-${index}-${field.options?.length}`}
                    onChange={(e) => {/* escritura libre */}}
                    onBlur={(e) => updateHeaderField(index, "options", e.target.value.split(",").map((o) => o.trim()).filter(Boolean))}
                    placeholder="Ejemplo: Opción 1, Opción 2, Opción 3"
                    style={{
                      width: '100%',
                      padding: '12px',
                      fontSize: '14px',
                      border: '2px solid #60a5fa',
                      borderRadius: '8px',
                      background: 'white',
                      boxSizing: 'border-box',
                      transition: 'all 0.3s ease'
                    }}
                  />
                  
                  <p style={{ 
                    fontSize: '12px', 
                    color: '#64748b', 
                    marginTop: '8px',
                    marginBottom: '0'
                  }}>
                    💡 Separa cada opción con una coma
                  </p>
                          <AvisoOpciones opciones={field.options} seleccionadas={field.avisoOpciones} mensaje={field.avisoMensaje} onChange={(campo, valor) => updateHeaderField(index, campo, valor)} />
                        {['number','temperature','percentage'].includes(field.type) && (
                          <AvisoCondicion condicion={field.avisoCondicion} mensaje={(field.avisoCondicion && field.avisoCondicion.mensaje) || field.avisoMensaje}
                            onChange={(nueva) => updateHeaderField(index, 'avisoCondicion', nueva)} />
                        )}
                </div>
                
                {/* 🔍 DEBUG: Mostrar qué opciones se detectaron */}
                {field.options && field.options.length > 0 && (
                  <div style={{ 
                    marginTop: '15px',
                    padding: '12px',
                    background: 'linear-gradient(135deg, #fef3c7, #fde68a)',
                    borderRadius: '8px',
                    fontSize: '13px',
                    color: '#92400e',
                    border: '1px solid #fbbf24'
                  }}>
                    ✅ <strong>Detectadas {field.options.filter(opt => opt.trim()).length} opciones:</strong> {field.options.filter(opt => opt.trim()).join(', ')}
                  </div>
                )}
                
                {field.options && field.options.length > 0 && (
                  <div style={{ 
                    marginTop: '15px', 
                    padding: '15px',
                    background: 'white',
                    borderRadius: '8px',
                    border: '2px solid #e5e7eb',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
                  }}>
                    <strong style={{ 
                      color: '#374151', 
                      fontSize: '14px',
                      display: 'block',
                      marginBottom: '10px'
                    }}>
                      👁️ Vista previa del selector:
                    </strong>
                    
                    {/* SELECT FUNCIONAL */}
                    <select 
                      style={{ 
                        width: '100%', 
                        padding: '10px',
                        fontSize: '14px',
                        borderRadius: '6px',
                        border: '2px solid #3b82f6',
                        background: 'white',
                        boxSizing: 'border-box',
                        cursor: 'pointer'
                      }}
                      onChange={(e) => console.log('Opción seleccionada:', e.target.value)}
                    >
                      <option value="">-- Seleccione una opción --</option>
                      {field.options.filter(opt => opt && opt.trim()).map((opt, i) => (
                        <option key={i} value={opt.trim()}>{opt.trim()}</option>
                      ))}
                    </select>
                    
                    {/* LISTA VISUAL DE OPCIONES */}
                    <div style={{ 
                      marginTop: '12px',
                      padding: '10px',
                      background: '#f0f9ff',
                      borderRadius: '6px',
                      border: '1px solid #bfdbfe'
                    }}>
                      <strong style={{ fontSize: '12px', color: '#1e40af' }}>
                        📋 Opciones disponibles:
                      </strong>
                      <ul style={{ 
                        margin: '8px 0 0 0',
                        paddingLeft: '20px',
                        fontSize: '13px',
                        color: '#334155'
                      }}>
                        {field.options.filter(opt => opt && opt.trim()).map((opt, i) => (
                          <li key={i} style={{ marginBottom: '4px' }}>
                            {i + 1}. <strong>{opt.trim()}</strong>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
        {template.headerFields.length === 0 && (<p className="empty-state">No hay campos de encabezado. Agrega al menos uno.</p>)}
      </div>

      <div className="form-section">
        <div className="section-header">
          <h2>Cuerpo del Formulario</h2>
          <div className="header-actions">
            <button onClick={() => addBodyElement('section')} className="btn-secondary">+ Añadir Sección de Campos</button>
            <button onClick={() => addBodyElement('table')} className="btn-secondary">+ Añadir Tabla de Datos</button>
            <button onClick={() => addBodyElement('observaciones')} className="btn-secondary" style={{ background: '#6366f1' }}>📝 Añadir Observaciones</button>
            <button onClick={() => addBodyElement('nota_estatica')} className="btn-secondary" style={{ background: '#d97706' }}>📌 Añadir Nota/Aviso</button>
            <button onClick={() => addBodyElement('tinas')} className="btn-secondary" style={{ background: '#0891b2' }}>🧊 Añadir Control de Tinas</button>
            <button onClick={() => addBodyElement('lote_entrante')} className="btn-secondary" style={{ background: '#16a34a' }}>📦 Añadir Lote Entrante</button>
            <button onClick={pegarBodyElement} className="btn-secondary" style={{ background: '#7c3aed' }} title="Pegar el último bloque copiado (Control del Personal, procesos, etc.)">📥 Pegar bloque copiado</button>
            <button onClick={insertarDeBiblioteca} className="btn-secondary" style={{ background: '#0f766e' }} title="Insertar un bloque guardado en la biblioteca compartida">📚 Biblioteca</button>
          </div>
        </div>
        {template.bodyElements.map((element, elementIndex) => (
          <div key={element.id} className="body-element-container">
            <div className="body-element-header">
              <input type="text" value={element.title} onChange={(e) => updateBodyElement(elementIndex, 'title', e.target.value)} className="section-title-input" placeholder="Título del bloque"/>
              <button onClick={() => moverBodyElement(elementIndex, -1)} style={btnMover(elementIndex === 0)} title="Subir este bloque" disabled={elementIndex === 0}>↑</button>
              <button onClick={() => moverBodyElement(elementIndex, 1)} style={{ ...btnMover(elementIndex === template.bodyElements.length - 1), marginRight: '6px' }} title="Bajar este bloque" disabled={elementIndex === template.bodyElements.length - 1}>↓</button>
              <button onClick={() => duplicarBodyElement(elementIndex)} className="btn-remove" title="Duplicar este bloque (misma configuración)" style={{ marginRight: '6px' }}>⧉</button>
              <button onClick={() => copiarBodyElement(elementIndex)} className="btn-remove" title="Copiar este bloque para pegarlo en otra plantilla" style={{ marginRight: '6px' }}>📋</button>
              <button onClick={() => guardarEnBiblioteca(elementIndex)} className="btn-remove" title="Guardar este bloque en la biblioteca compartida" style={{ marginRight: '6px' }}>💾</button>
              <button onClick={() => removeBodyElement(elementIndex)} className="btn-remove" title="Eliminar este bloque completo">🗑️</button>
            </div>
            {element.type === 'observaciones' && (
              <div className="body-element-content" style={{
                background: 'linear-gradient(135deg, #f5f3ff, #ede9fe)',
                border: '2px dashed #a78bfa',
                borderRadius: '8px',
                padding: '16px 20px',
                color: '#5b21b6',
                fontSize: '0.95rem',
                display: 'flex',
                alignItems: 'center',
                gap: '10px'
              }}>
                <span style={{ fontSize: '1.5rem' }}>📝</span>
                <div>
                  <strong>Sección de Observaciones</strong>
                  <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem', color: '#7c3aed' }}>
                    Al llenar el formulario aparecerá un área de texto libre bajo el título "<em>{element.title}</em>".
                  </p>
                </div>
              </div>
            )}
            {element.type === 'nota_estatica' && (
              <div className="body-element-content" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {/* Hint */}
                <div style={{ background: '#fef3c7', border: '2px solid #d97706', borderRadius: '6px', padding: '10px 14px', fontSize: '0.85rem', color: '#92400e', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '1.2rem' }}>📌</span>
                  <span>Selecciona el texto y usa la barra: <strong>N</strong> negrita, <em>C</em> cursiva, <u>S</u> subrayado, <strong>Título</strong>/<strong>Subtítulo</strong> para encabezados y <strong>• Viñeta</strong> para listas. El texto respeta los saltos de línea.</span>
                </div>
                {/* Textarea de contenido */}
                <EditorTextoEnriquecido
                  value={element.contenido}
                  onChange={(v) => updateBodyElement(elementIndex, 'contenido', v)}
                  placeholder={'Escribe o pega el texto de la nota.\nEjemplo:\n# Título de la nota\n## Subtítulo\n**NOTA:** Cuando el inspector de Aseg. de Calidad evidencie cualquier peligro inminente...\n- Primer punto\n- Segundo punto'}
                  rows={6}
                />
                {/* Imagen opcional */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <label style={{ fontSize: '0.82rem', fontWeight: 600, color: '#78350f' }}>📷 Imagen opcional (se mostrará arriba del texto)</label>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const file = e.target.files[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = (ev) => updateBodyElement(elementIndex, 'imagen', ev.target.result);
                      reader.readAsDataURL(file);
                    }}
                    style={{ fontSize: '0.82rem' }}
                  />
                  {element.imagen && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <img src={element.imagen} alt="preview" style={{ maxHeight: '80px', borderRadius: '4px', border: '1px solid #d97706' }} />
                      <button onClick={() => updateBodyElement(elementIndex, 'imagen', '')} style={{ fontSize: '0.75rem', color: '#dc2626', background: 'none', border: 'none', cursor: 'pointer' }}>🗑️ Quitar imagen</button>
                    </div>
                  )}
                </div>
                {/* Vista previa en vivo */}
                {element.contenido && (
                  <div>
                    <p style={{ margin: '0 0 4px', fontSize: '0.75rem', fontWeight: 600, color: '#78350f', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Vista previa:</p>
                    <div style={{ border: '1.5px solid #92400e', borderLeft: '5px solid #d97706', borderRadius: '4px', background: '#fffbeb', padding: '10px 14px', fontSize: '0.88rem', color: '#1c1917', lineHeight: '1.6' }}>
                      <TituloNota title={element.title} />
                      {element.imagen && <img src={element.imagen} alt="img" style={{ maxWidth: '100%', maxHeight: '200px', borderRadius: '4px', marginBottom: '8px', display: 'block' }} />}
                      <TextoEnriquecido texto={element.contenido} />
                    </div>
                  </div>
                )}
              </div>
            )}
            {element.type === 'section' && (
              <div className="body-element-content">
                <div className="section-header-inner"><h4>Campos de la Sección</h4><button onClick={() => addFieldToSection(elementIndex)} className="btn-add-small">+ Agregar Campo</button></div>
                {element.fields.map((field, fieldIndex) => (
                  <div key={fieldIndex} className="field-item">

                    {/* ═══ LAYOUT ESPECIAL PARA NOTA / OBSERVACIÓN ═══ */}
                    {field.type === "nota" ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        {/* Fila superior: Etiqueta + Tipo + botón eliminar */}
                        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <div style={{ flex: '2', minWidth: '160px' }}>
                            <label style={{ fontSize: '0.8rem', color: '#6b7280', display: 'block', marginBottom: '4px' }}>Etiqueta</label>
                            <input type="text" value={field.label} onChange={(e) => updateFieldInSection(elementIndex, fieldIndex, "label", e.target.value)} placeholder="Ej: Observación" style={{ width: '100%', padding: '8px 10px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '0.9rem', boxSizing: 'border-box' }} />
                          </div>
                          <div style={{ flex: '1.5', minWidth: '140px' }}>
                            <label style={{ fontSize: '0.8rem', color: '#6b7280', display: 'block', marginBottom: '4px' }}>Tipo</label>
                            <select value={field.type} onChange={(e) => updateFieldInSection(elementIndex, fieldIndex, "type", e.target.value)} style={{ width: '100%', padding: '8px 10px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '0.9rem' }}>
                              {sectionFieldTypes.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                            </select>
                          </div>
                          <button onClick={() => moverFieldEnSeccion(elementIndex, fieldIndex, -1)} style={{ ...btnMover(fieldIndex === 0), marginTop: '20px', marginRight: '4px' }} title="Subir esta pregunta" disabled={fieldIndex === 0}>↑</button>
                          <button onClick={() => moverFieldEnSeccion(elementIndex, fieldIndex, 1)} style={{ ...btnMover(fieldIndex === (element.fields?.length || 0) - 1), marginTop: '20px', marginRight: '4px' }} title="Bajar esta pregunta" disabled={fieldIndex === (element.fields?.length || 0) - 1}>↓</button>
                          <button onClick={() => removeFieldFromSection(elementIndex, fieldIndex)} className="btn-remove" title="Eliminar campo" style={{ marginTop: '20px' }}>🗑️</button>
                        </div>
                        {/* Cuerpo: textarea de contenido */}
                        <div style={{ background: '#faf5ff', border: '2px solid #7c3aed', borderRadius: '8px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          <p style={{ margin: 0, fontWeight: 700, color: '#5b21b6', fontSize: '0.88rem' }}>📝 Escribe el texto de la nota (aparecerá fijo en el formulario)</p>
                          <div style={{ background: '#ede9fe', borderRadius: '6px', padding: '7px 10px', fontSize: '0.76rem', color: '#5b21b6' }}>
                            💡 Usa la barra de formato: <strong>N</strong> negrita, <em>C</em> cursiva, <u>S</u> subrayado, <strong>Título</strong>, <strong>Subtítulo</strong> y <strong>• Viñeta</strong>. Enter = nueva línea.
                          </div>
                          <EditorTextoEnriquecido
                            value={field.staticContent}
                            onChange={(v) => updateFieldInSection(elementIndex, fieldIndex, 'staticContent', v)}
                            placeholder="Escribe aquí el texto que se mostrará al llenar el formulario..."
                            rows={4}
                            style={{ border: '1.5px solid #a78bfa', background: 'white', padding: '10px' }}
                          />
                          {field.staticContent && (
                            <>
                              <p style={{ margin: '4px 0 2px', fontSize: '0.73rem', fontWeight: 700, color: '#5b21b6', textTransform: 'uppercase' }}>Vista previa:</p>
                              <div style={{ borderLeft: '4px solid #7c3aed', background: '#ede9fe', borderRadius: '4px', padding: '10px 14px', fontSize: '0.88rem', lineHeight: '1.7' }}>
                                <TextoEnriquecido texto={field.staticContent} />
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                    ) : field.type === "image" ? (
                    /* ═══ LAYOUT ESPECIAL PARA IMAGEN ═══ */
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        {/* Fila superior: Etiqueta + Tipo + botón eliminar */}
                        <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <div style={{ flex: '2', minWidth: '160px' }}>
                            <label style={{ fontSize: '0.8rem', color: '#6b7280', display: 'block', marginBottom: '4px' }}>Etiqueta</label>
                            <input type="text" value={field.label} onChange={(e) => updateFieldInSection(elementIndex, fieldIndex, "label", e.target.value)} placeholder="Ej: Foto del producto" style={{ width: '100%', padding: '8px 10px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '0.9rem', boxSizing: 'border-box' }} />
                          </div>
                          <div style={{ flex: '1.5', minWidth: '140px' }}>
                            <label style={{ fontSize: '0.8rem', color: '#6b7280', display: 'block', marginBottom: '4px' }}>Tipo</label>
                            <select value={field.type} onChange={(e) => updateFieldInSection(elementIndex, fieldIndex, "type", e.target.value)} style={{ width: '100%', padding: '8px 10px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '0.9rem' }}>
                              {sectionFieldTypes.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                            </select>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '20px' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.85rem', cursor: 'pointer' }}>
                              <input type="checkbox" checked={field.required} onChange={(e) => updateFieldInSection(elementIndex, fieldIndex, "required", e.target.checked)} />
                              Requerido
                            </label>
                            <button onClick={() => moverFieldEnSeccion(elementIndex, fieldIndex, -1)} style={{ ...btnMover(fieldIndex === 0), marginRight: '4px' }} title="Subir esta pregunta" disabled={fieldIndex === 0}>↑</button>
                            <button onClick={() => moverFieldEnSeccion(elementIndex, fieldIndex, 1)} style={{ ...btnMover(fieldIndex === (element.fields?.length || 0) - 1), marginRight: '4px' }} title="Bajar esta pregunta" disabled={fieldIndex === (element.fields?.length || 0) - 1}>↓</button>
                            <button onClick={() => removeFieldFromSection(elementIndex, fieldIndex)} className="btn-remove" title="Eliminar campo">🗑️</button>
                          </div>
                        </div>
                        {/* Cuerpo: subir imagen estática */}
                        <div style={{ background: '#e0f2fe', border: '2px solid #0ea5e9', borderRadius: '8px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          <p style={{ margin: 0, fontWeight: 700, color: '#0369a1', fontSize: '0.88rem' }}>📷 Imagen estática (opcional)</p>
                          <p style={{ margin: 0, fontSize: '0.76rem', color: '#0369a1' }}>
                            Sube una imagen fija que se mostrará en el formulario. Si no subes ninguna, el usuario podrá capturar o subir su propia foto al llenar.
                          </p>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => {
                              const file = e.target.files[0];
                              if (!file) return;
                              const reader = new FileReader();
                              reader.onload = (ev) => updateFieldInSection(elementIndex, fieldIndex, 'staticImage', ev.target.result);
                              reader.readAsDataURL(file);
                            }}
                            style={{ fontSize: '0.85rem' }}
                          />
                          {field.staticImage && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                              <img src={field.staticImage} alt="preview" style={{ maxHeight: '90px', borderRadius: '6px', border: '2px solid #0ea5e9' }} />
                              <button type="button" onClick={() => updateFieldInSection(elementIndex, fieldIndex, 'staticImage', '')} style={{ fontSize: '0.8rem', color: '#dc2626', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600 }}>🗑️ Quitar imagen</button>
                            </div>
                          )}
                        </div>
                      </div>

                    ) : (
                    /* ═══ LAYOUT NORMAL PARA TODOS LOS DEMÁS TIPOS ═══ */
                    <div className="field-grid">
                      <div className="form-group"><label>Etiqueta</label><input type="text" value={field.label} onChange={(e) => updateFieldInSection(elementIndex, fieldIndex, "label", e.target.value)} placeholder="Ej: Observación"/></div>
                      <div className="form-group">
                        <label>Tipo</label>
                        <select value={field.type} onChange={(e) => updateFieldInSection(elementIndex, fieldIndex, "type", e.target.value)}>
                          {sectionFieldTypes.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                        </select>
                      </div>
                      <div className="form-group">
                        <label>🔄 API Lotes (Autocompletar desde Movimientos)</label>
                        <select value={field.apiMap || ""} onChange={(e) => {
                          updateFieldInSection(elementIndex, fieldIndex, "apiMap", e.target.value);
                          if (e.target.value) updateFieldInSection(elementIndex, fieldIndex, "apiEndpoint", "");
                        }}>
                          <option value="">-- Ninguno --</option>
                          <optgroup label="📋 Datos de Cabecera (Info General del Lote)">
                            {MAPPABLE_API_FIELDS.header.map(apiField => (
                              <option key={apiField.value} value={apiField.value}>{apiField.label}</option>
                            ))}
                          </optgroup>
                          <optgroup label="📦 Datos de Detalles (Items del Lote)">
                            {MAPPABLE_API_FIELDS.details.map(apiField => (
                              <option key={apiField.value} value={apiField.value}>{apiField.label}</option>
                            ))}
                          </optgroup>
                        </select>
                      </div>
                      <div className="form-group">
                        <label>📚 API Catálogos (Opciones desde API Externa)</label>
                        <select value={field.apiEndpoint || ""} onChange={(e) => {
                          updateFieldInSection(elementIndex, fieldIndex, "apiEndpoint", e.target.value);
                          if (e.target.value) updateFieldInSection(elementIndex, fieldIndex, "apiMap", "");
                        }}>
                          {MAPPABLE_API_FIELDS.catalogs.map(apiField => (
                            <option key={apiField.value} value={apiField.value}>{apiField.label}</option>
                          ))}
                        </select>
                      </div>
                      <div className="form-group checkbox-group"><label><input type="checkbox" checked={field.required} onChange={(e) => updateFieldInSection(elementIndex, fieldIndex, "required", e.target.checked)}/>Requerido</label></div>
                      <div className="form-group checkbox-group"><label title="Activa la búsqueda en línea de productos (solo aplica si es columna de código o producto)"><input type="checkbox" checked={field.usaApiAutocomplete !== false} onChange={(e) => updateFieldInSection(elementIndex, fieldIndex, "usaApiAutocomplete", e.target.checked)}/>🌐 API Búsqueda</label></div>
                      <BusquedaProductoSelect valor={field.busquedaProducto} onChange={(v) => updateFieldInSection(elementIndex, fieldIndex, "busquedaProducto", v)} />
                      <button onClick={() => moverFieldEnSeccion(elementIndex, fieldIndex, -1)} style={{ ...btnMover(fieldIndex === 0), marginRight: '4px' }} title="Subir esta pregunta" disabled={fieldIndex === 0}>↑</button>
                      <button onClick={() => moverFieldEnSeccion(elementIndex, fieldIndex, 1)} style={{ ...btnMover(fieldIndex === (element.fields?.length || 0) - 1), marginRight: '4px' }} title="Bajar esta pregunta" disabled={fieldIndex === (element.fields?.length || 0) - 1}>↓</button>
                      <button onClick={() => removeFieldFromSection(elementIndex, fieldIndex)} className="btn-remove" title="Eliminar campo">🗑️</button>
                    </div>
                    )}

                    {/* 🆕 OPCIONES PERSONALIZADAS: Para select, radio y checkbox (si NO tiene API) */}
                    {(field.type === "select" || field.type === "radio" || field.type === "checkbox") && !field.apiMap && !field.apiEndpoint && (
                      <div style={{ 
                        width: '100%',
                        marginTop: '25px',
                        marginBottom: '15px'
                      }}>
                        <div style={{ 
                          background: 'linear-gradient(135deg, #eff6ff, #dbeafe)', 
                          padding: '20px', 
                          borderRadius: '12px',
                          border: '2px solid #3b82f6',
                          boxShadow: '0 2px 8px rgba(59, 130, 246, 0.1)'
                        }}>
                          <label style={{ 
                            color: '#1e40af', 
                            fontWeight: '600',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            marginBottom: '12px',
                            fontSize: '15px'
                          }}>
                            <span style={{ fontSize: '22px' }}>
                              {field.type === "radio" && "�"}
                              {field.type === "checkbox" && "☑️"}
                              {field.type === "select" && "�📝"}
                            </span>
                            {field.type === "radio" && "Opciones (Máx 3 - Selección Única)"}
                            {field.type === "checkbox" && "Opciones (Selección Múltiple)"}
                            {field.type === "select" && "Opciones Personalizadas"}
                          </label>
                          <input 
                            type="text" 
                            defaultValue={field.options?.join(", ") || ""}
                            key={`sf-opts-${elementIndex}-${fieldIndex}-${field.options?.length}`}
                            onChange={(e) => {/* escritura libre */}}
                            onBlur={(e) => updateFieldInSection(elementIndex, fieldIndex, "options", e.target.value.split(",").map((o) => o.trim()).filter(Boolean))}
                            placeholder={field.type === "radio" ? "Ejemplo: Sí, No" : "Ejemplo: Opción 1, Opción 2, Opción 3"}
                            style={{ 
                              width: '100%',
                              padding: '12px',
                              fontSize: '14px',
                              border: '2px solid #60a5fa',
                              borderRadius: '8px',
                              background: 'white',
                              boxSizing: 'border-box',
                              transition: 'all 0.3s ease'
                            }}
                          />
                          <p style={{ 
                            fontSize: '12px', 
                            color: '#64748b', 
                            marginTop: '8px',
                            marginBottom: '0'
                          }}>
                            💡 Separa cada opción con una coma
                          </p>
                          <AvisoOpciones opciones={field.options} seleccionadas={field.avisoOpciones} mensaje={field.avisoMensaje} onChange={(campo, valor) => updateFieldInSection(elementIndex, fieldIndex, campo, valor)} />
                        {['number','temperature','percentage'].includes(field.type) && (
                          <AvisoCondicion condicion={field.avisoCondicion} mensaje={(field.avisoCondicion && field.avisoCondicion.mensaje) || field.avisoMensaje}
                            onChange={(nueva) => updateFieldInSection(elementIndex, fieldIndex, 'avisoCondicion', nueva)} />
                        )}
                        </div>
                        
                        {field.options && field.options.length > 0 && (
                          <div style={{ 
                            marginTop: '15px',
                            padding: '12px',
                            background: 'linear-gradient(135deg, #fef3c7, #fde68a)',
                            borderRadius: '8px',
                            fontSize: '13px',
                            color: '#92400e',
                            border: '1px solid #fbbf24'
                          }}>
                            ✅ <strong>Detectadas {field.options.filter(opt => opt.trim()).length} opciones:</strong> {field.options.filter(opt => opt.trim()).join(', ')}
                          </div>
                        )}
                        
                        {field.options && field.options.length > 0 && (
                          <div style={{ 
                            marginTop: '15px', 
                            padding: '15px',
                            background: 'white',
                            borderRadius: '8px',
                            border: '2px solid #e5e7eb',
                            boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
                          }}>
                            <strong style={{ 
                              color: '#374151', 
                              fontSize: '14px',
                              display: 'block',
                              marginBottom: '10px'
                            }}>
                              👁️ Vista previa del selector:
                            </strong>
                            
                            {/* SELECT FUNCIONAL */}
                            <select 
                              style={{ 
                                width: '100%', 
                                padding: '10px',
                                fontSize: '14px',
                                borderRadius: '6px',
                                border: '2px solid #3b82f6',
                                background: 'white',
                                boxSizing: 'border-box',
                                cursor: 'pointer'
                              }}
                              onChange={(e) => console.log('Opción seleccionada:', e.target.value)}
                            >
                              <option value="">-- Seleccione una opción --</option>
                              {field.options.filter(opt => opt && opt.trim()).map((opt, i) => (
                                <option key={i} value={opt.trim()}>{opt.trim()}</option>
                              ))}
                            </select>
                            
                            {/* LISTA VISUAL DE OPCIONES */}
                            <div style={{ 
                              marginTop: '12px',
                              padding: '10px',
                              background: '#f0f9ff',
                              borderRadius: '6px',
                              border: '1px solid #bfdbfe'
                            }}>
                              <strong style={{ fontSize: '12px', color: '#1e40af' }}>
                                📋 Opciones disponibles:
                              </strong>
                              <ul style={{ 
                                margin: '8px 0 0 0',
                                paddingLeft: '20px',
                                fontSize: '13px',
                                color: '#334155'
                              }}>
                                {field.options.filter(opt => opt && opt.trim()).map((opt, i) => (
                                  <li key={i} style={{ marginBottom: '4px' }}>
                                    {i + 1}. <strong>{opt.trim()}</strong>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    {/* 📊 CONFIG DE PORCENTAJE: Solo si el tipo es 'percentage' */}
                    {field.type === "percentage" && (
                      <div style={{ width: '100%', marginTop: '25px', marginBottom: '15px' }}>
                        <div style={{ background: 'linear-gradient(135deg, #ecfdf5, #d1fae5)', padding: '20px', borderRadius: '12px', border: '2px solid #10b981', boxShadow: '0 2px 8px rgba(16,185,129,0.15)' }}>
                          <label style={{ color: '#065f46', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', fontSize: '15px' }}>
                            <span style={{ fontSize: '22px' }}>%</span> Número Base (opcional)
                          </label>
                          <input
                            type="number"
                            value={field.percentBase || ""}
                            onChange={(e) => updateFieldInSection(elementIndex, fieldIndex, "percentBase", e.target.value !== "" ? Number(e.target.value) : "")}
                            placeholder="Ej: 500 (para mostrar % de 500)"
                            style={{ width: '100%', padding: '12px', fontSize: '14px', border: '2px solid #10b981', borderRadius: '8px', background: 'white', boxSizing: 'border-box' }}
                          />
                          <div style={{ marginTop: '10px', fontSize: '12px', color: '#065f46' }}>
                            <p style={{ margin: '0 0 4px 0' }}>💡 Opcional. Si defines un número base, al llenar el formulario se mostrará el resultado calculado.</p>
                            <p style={{ margin: 0 }}>Ejemplo: Base = <strong>500</strong> → usuario escribe <strong>75%</strong> → se muestra <strong>75% de 500 = 375</strong></p>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* 🧮 UI DE FÓRMULA PARA CAMPOS DE SECCIÓN */}
                    {field.type === "formula" && (
                      <div style={{ 
                        width: '100%',
                        marginTop: '25px',
                        marginBottom: '15px'
                      }}>
                        <div style={{ 
                          background: 'linear-gradient(135deg, #fef9c3, #fef08a)', 
                          padding: '20px', 
                          borderRadius: '12px',
                          border: '2px solid #eab308',
                          boxShadow: '0 2px 8px rgba(234, 179, 8, 0.15)'
                        }}>
                          <label style={{ 
                            color: '#854d0e', 
                            fontWeight: '600',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            marginBottom: '12px',
                            fontSize: '15px'
                          }}>
                            <span style={{ fontSize: '22px' }}>🧮</span>
                            Fórmula de Cálculo
                          </label>
                          <input 
                            type="text" 
                            value={field.formula || ""}
                            onChange={(e) => updateFieldInSection(elementIndex, fieldIndex, "formula", e.target.value)}
                            placeholder="Ej: Peso Neto * Porcentaje / 100"
                            style={{ 
                              width: '100%',
                              padding: '12px',
                              fontSize: '14px',
                              border: '2px solid #eab308',
                              borderRadius: '8px',
                              background: 'white',
                              boxSizing: 'border-box',
                              fontFamily: 'monospace'
                            }}
                          />
                          <div style={{ marginTop: '10px', fontSize: '12px', color: '#713f12' }}>
                            <p style={{ margin: '0 0 6px 0' }}>💡 <strong>Operaciones:</strong> <code>+</code> (suma), <code>-</code> (resta), <code>*</code> (multiplicación), <code>/</code> (división)</p>
                            <p style={{ margin: '0 0 6px 0' }}>📝 <strong>Misma fila:</strong> Usa nombres de campos. Ej: <code>Peso Bruto - Peso Tara</code></p>
                            <p style={{ margin: '0 0 6px 0' }}>📊 <strong>Números fijos:</strong> <code>Peso * 2.5</code></p>
                            <p style={{ margin: '0 0 6px 0' }}>🔢 <strong>Paréntesis:</strong> <code>(Precio * Cantidad) - Descuento</code></p>
                          </div>
                          <div style={{ 
                              marginTop: '12px',
                              padding: '10px',
                              background: 'white',
                              borderRadius: '8px',
                              border: '1px solid #fde68a'
                            }}>
                              <strong style={{ fontSize: '12px', color: '#854d0e' }}>🏷️ Campos disponibles para la fórmula:</strong>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
                                {element.fields.filter((f, fi) => fi !== fieldIndex).map((f, fi) => {
                                  const nombre = f.label || `Campo ${fi + 1}`;
                                  return (
                                  <span key={fi} style={{
                                    background: f.type === 'formula' || f.type === 'calculated' ? '#ecfdf5' : '#fef9c3',
                                    border: `1px solid ${f.type === 'formula' || f.type === 'calculated' ? '#6ee7b7' : '#eab308'}`,
                                    borderRadius: '6px',
                                    padding: '3px 8px',
                                    fontSize: '11px',
                                    fontFamily: 'monospace',
                                    color: f.type === 'formula' || f.type === 'calculated' ? '#065f46' : '#854d0e',
                                    cursor: f.label ? 'pointer' : 'default',
                                    opacity: f.label ? 1 : 0.5,
                                    maxWidth: '160px',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                    display: 'inline-block',
                                    verticalAlign: 'middle',
                                    lineHeight: '1.4'
                                  }}
                                  onClick={() => {
                                    if (!f.label) return;
                                    const current = field.formula || '';
                                    updateFieldInSection(elementIndex, fieldIndex, "formula", current + (current ? ' + ' : '') + f.label);
                                  }}
                                  title={f.label ? (f.type === 'formula' || f.type === 'calculated' ? 'Campo de fórmula — clic para agregar' : 'Clic para agregar a la fórmula') : 'Sin nombre aún'}
                                  >
                                    {f.type === 'formula' || f.type === 'calculated' ? '🧮 ' : ''}{nombre}
                                  </span>
                                  );
                                })}
                                {element.fields.filter((f, fi) => fi !== fieldIndex).length === 0 && (
                                  <span style={{ fontSize: '12px', color: '#9ca3af', fontStyle: 'italic' }}>Agrega más campos para usarlos aquí</span>
                                )}
                              </div>
                            </div>
                        </div>
                      </div>
                    )}
                  </div>
                ))}

              </div>
            )}
            {element.type === 'tinas' && (
              <div className="body-element-content" style={{ background: '#f0fdfa', border: '2px solid #99f6e4', borderRadius: '12px', padding: '20px' }}>
                <div style={{ marginBottom: '16px' }}>
                  <strong style={{ color: '#0f766e', fontSize: '15px' }}>🧊 Configuración de Control de Tinas</strong>
                  <p style={{ color: '#6b7280', fontSize: '13px', margin: '4px 0 0' }}>Define los grupos de tinas, los campos de medición por ciclo, y cuántos ciclos de medición.</p>
                </div>

                {/* Ciclos */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
                  <label style={{ fontWeight: 600, color: '#0f766e' }}>Ciclos de medición:</label>
                  <input type="number" min="1" max="10" value={element.config?.cycles || 3}
                    onChange={(e) => {
                      const newConfig = { ...element.config, cycles: parseInt(e.target.value) || 3 };
                      updateBodyElement(elementIndex, 'config', newConfig);
                    }}
                    style={{ width: '70px', padding: '6px 10px', border: '2px solid #99f6e4', borderRadius: '8px', fontSize: '14px' }}
                  />
                </div>

                {/* Grupos */}
                <div style={{ marginBottom: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                    <h4 style={{ color: '#0f766e', margin: 0 }}>📦 Grupos de Tinas</h4>
                    <button onClick={() => {
                      const groups = [...(element.config?.groups || [])];
                      groups.push({ name: `GRUPO ${groups.length + 1}`, subtitle: '', count: 2, labels: ['TINA 1', 'TINA 2'] });
                      updateBodyElement(elementIndex, 'config', { ...element.config, groups });
                    }} className="btn-add-small">+ Agregar Grupo</button>
                  </div>
                  {(element.config?.groups || []).map((group, gIdx) => (
                    <div key={gIdx} style={{ background: 'white', border: '1px solid #d1d5db', borderRadius: '10px', padding: '14px', marginBottom: '10px' }}>
                      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'end', marginBottom: '10px' }}>
                        <div style={{ flex: 2 }}>
                          <label style={{ fontSize: '12px', fontWeight: 600, color: '#374151' }}>Nombre del grupo</label>
                          <input type="text" value={group.name} onChange={(e) => {
                            const groups = [...element.config.groups];
                            groups[gIdx] = { ...groups[gIdx], name: e.target.value };
                            updateBodyElement(elementIndex, 'config', { ...element.config, groups });
                          }} style={{ width: '100%', padding: '6px 10px', border: '1px solid #d1d5db', borderRadius: '6px' }} />
                        </div>
                        <div style={{ flex: 2 }}>
                          <label style={{ fontSize: '12px', fontWeight: 600, color: '#374151' }}>Subtítulo (ej: AGUA + HIELO...)</label>
                          <input type="text" value={group.subtitle || ''} onChange={(e) => {
                            const groups = [...element.config.groups];
                            groups[gIdx] = { ...groups[gIdx], subtitle: e.target.value };
                            updateBodyElement(elementIndex, 'config', { ...element.config, groups });
                          }} style={{ width: '100%', padding: '6px 10px', border: '1px solid #d1d5db', borderRadius: '6px' }} />
                        </div>
                        <div style={{ flex: 1 }}>
                          <label style={{ fontSize: '12px', fontWeight: 600, color: '#374151' }}>Nº Tinas</label>
                          <input type="number" min="1" max="20" value={group.count} onChange={(e) => {
                            const groups = [...element.config.groups];
                            const newCount = parseInt(e.target.value) || 1;
                            const labels = [...(groups[gIdx].labels || [])];
                            while (labels.length < newCount) labels.push(`TINA ${labels.length + 1}`);
                            groups[gIdx] = { ...groups[gIdx], count: newCount, labels: labels.slice(0, newCount) };
                            updateBodyElement(elementIndex, 'config', { ...element.config, groups });
                          }} style={{ width: '100%', padding: '6px 10px', border: '1px solid #d1d5db', borderRadius: '6px' }} />
                        </div>
                        <button onClick={() => {
                          const groups = element.config.groups.filter((_, i) => i !== gIdx);
                          updateBodyElement(elementIndex, 'config', { ...element.config, groups });
                        }} style={{ background: '#fee2e2', border: '1px solid #fca5a5', borderRadius: '6px', padding: '6px 10px', cursor: 'pointer', color: '#dc2626' }}>🗑️</button>
                      </div>
                      <div style={{ marginTop: '6px' }}>
                        <label style={{ fontSize: '12px', fontWeight: 600, color: '#374151' }}>Etiquetas de cada tina (separadas por coma)</label>
                        <input type="text" value={(group.labels || []).join(', ')} onChange={(e) => {
                          const groups = [...element.config.groups];
                          const newLabels = e.target.value.split(',').map(l => l.trim());
                          groups[gIdx] = { ...groups[gIdx], labels: newLabels, count: newLabels.filter(Boolean).length || groups[gIdx].count };
                          updateBodyElement(elementIndex, 'config', { ...element.config, groups });
                        }} style={{ width: '100%', padding: '6px 10px', border: '1px solid #d1d5db', borderRadius: '6px' }} />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Campos de medición */}
                <div style={{ marginBottom: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                    <h4 style={{ color: '#0f766e', margin: 0 }}>📏 Campos por Ciclo de Medición</h4>
                    <button onClick={() => {
                      const fields = [...(element.config?.fields || [])];
                      fields.push({ label: 'Nuevo Campo', type: 'text', suffix: '' });
                      updateBodyElement(elementIndex, 'config', { ...element.config, fields });
                    }} className="btn-add-small">+ Agregar Campo</button>
                  </div>
                  {(element.config?.fields || []).map((field, fIdx) => (
                    <div key={fIdx} style={{ display: 'flex', gap: '8px', alignItems: 'end', marginBottom: '6px', background: 'white', padding: '8px 10px', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                      <div style={{ flex: 2 }}>
                        <label style={{ fontSize: '11px', color: '#6b7280' }}>Etiqueta</label>
                        <input type="text" value={field.label} onChange={(e) => {
                          const fields = [...element.config.fields];
                          fields[fIdx] = { ...fields[fIdx], label: e.target.value };
                          updateBodyElement(elementIndex, 'config', { ...element.config, fields });
                        }} style={{ width: '100%', padding: '5px 8px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px' }} />
                      </div>
                      <div style={{ flex: 1 }}>
                        <label style={{ fontSize: '11px', color: '#6b7280' }}>Tipo</label>
                        <select value={field.type} onChange={(e) => {
                          const fields = [...element.config.fields];
                          fields[fIdx] = { ...fields[fIdx], type: e.target.value };
                          updateBodyElement(elementIndex, 'config', { ...element.config, fields });
                        }} style={{ width: '100%', padding: '5px 8px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px' }}>
                          <option value="text">Texto</option>
                          <option value="number">Número</option>
                          <option value="time">Hora</option>
                          <option value="siNo">Sí / No</option>
                          <option value="select">Selección</option>
                        </select>
                      </div>
                      <div style={{ flex: 1 }}>
                        <label style={{ fontSize: '11px', color: '#6b7280' }}>Sufijo</label>
                        <input type="text" value={field.suffix || ''} onChange={(e) => {
                          const fields = [...element.config.fields];
                          fields[fIdx] = { ...fields[fIdx], suffix: e.target.value };
                          updateBodyElement(elementIndex, 'config', { ...element.config, fields });
                        }} placeholder="ej: lts, ppm, ml" style={{ width: '100%', padding: '5px 8px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px' }} />
                      </div>
                      <button onClick={() => {
                        const fields = element.config.fields.filter((_, i) => i !== fIdx);
                        updateBodyElement(elementIndex, 'config', { ...element.config, fields });
                      }} style={{ background: '#fee2e2', border: '1px solid #fca5a5', borderRadius: '6px', padding: '4px 8px', cursor: 'pointer', color: '#dc2626', fontSize: '12px' }}>🗑️</button>
                    </div>
                  ))}
                </div>

                {/* Botones rápidos para agregar tinas */}
                <div style={{ marginBottom: '16px', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '10px', padding: '14px' }}>
                  <h4 style={{ color: '#065f46', margin: '0 0 10px', fontSize: '14px' }}>⚡ Agregar tinas rápido a grupos existentes</h4>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                    {(element.config?.groups || []).map((group, gIdx) => (
                      <button key={gIdx} onClick={() => {
                        const groups = [...element.config.groups];
                        const g = { ...groups[gIdx] };
                        const labels = [...(g.labels || [])];
                        labels.push(`TINA ${labels.length + 1}`);
                        g.count = labels.length;
                        g.labels = labels;
                        groups[gIdx] = g;
                        updateBodyElement(elementIndex, 'config', { ...element.config, groups });
                      }} style={{
                        background: '#0d9488', color: 'white', border: 'none', borderRadius: '8px',
                        padding: '8px 14px', cursor: 'pointer', fontSize: '13px', fontWeight: 600
                      }}>
                        + Tina en "{group.name}" ({group.count} → {group.count + 1})
                      </button>
                    ))}
                  </div>
                </div>

                {/* Vista previa */}
                <div style={{ background: 'white', border: '1px solid #d1d5db', borderRadius: '10px', padding: '14px', overflowX: 'auto' }}>
                  <strong style={{ color: '#374151', fontSize: '13px', marginBottom: '8px', display: 'block' }}>👁️ Vista previa:</strong>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px' }}>
                    <thead>
                      <tr>
                        {(element.config?.groups || []).map((g, gIdx) => (
                          <th key={gIdx} colSpan={g.count} style={{ background: '#0f766e', color: 'white', padding: '6px', border: '1px solid #0d9488', textAlign: 'center' }}>
                            {g.name}
                            {g.subtitle && <div style={{ fontSize: '9px', fontWeight: 'normal', opacity: 0.8 }}>{g.subtitle}</div>}
                          </th>
                        ))}
                      </tr>
                      <tr>
                        {(element.config?.groups || []).flatMap((g) =>
                          (g.labels || []).slice(0, g.count).map((label, lIdx) => (
                            <th key={`${g.name}-${lIdx}`} style={{ background: '#14b8a6', color: 'white', padding: '4px', border: '1px solid #0d9488', textAlign: 'center', fontSize: '10px' }}>
                              {label}
                            </th>
                          ))
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: element.config?.cycles || 3 }).map((_, cIdx) => (
                        <tr key={cIdx}>
                          {(element.config?.groups || []).flatMap((g) =>
                            Array.from({ length: g.count }).map((_, tIdx) => (
                              <td key={`${g.name}-${tIdx}-${cIdx}`} style={{ border: '1px solid #e5e7eb', padding: '4px', verticalAlign: 'top', fontSize: '9px', color: '#6b7280' }}>
                                {(element.config?.fields || []).map(f => f.label).join(', ')}
                              </td>
                            ))
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {/* 📦 LOTE ENTRANTE */}
            {element.type === 'lote_entrante' && (
              <div className="body-element-content" style={{ background: '#f0fdf4', border: '2px solid #86efac', borderRadius: '12px', padding: '20px' }}>
                <div style={{ marginBottom: '16px' }}>
                  <strong style={{ color: '#15803d', fontSize: '15px' }}>📦 Sección de Lote Entrante</strong>
                  <p style={{ color: '#6b7280', fontSize: '13px', margin: '4px 0 0' }}>Campos para registrar información del lote de entrada. Al llenar el formulario, estos datos se vinculan con el lote seleccionado.</p>
                </div>

                {/* Toggle Usa API */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '18px', padding: '12px 16px', background: element.usaApi !== false ? '#dcfce7' : '#f3f4f6', borderRadius: '8px', border: `2px solid ${element.usaApi !== false ? '#86efac' : '#d1d5db'}` }}>
                  <input
                    type="checkbox"
                    id={`usaApi-le-${elementIndex}`}
                    checked={element.usaApi !== false}
                    onChange={(e) => updateBodyElement(elementIndex, 'usaApi', e.target.checked)}
                    style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                  />
                  <label htmlFor={`usaApi-le-${elementIndex}`} style={{ cursor: 'pointer', fontWeight: '600', color: element.usaApi !== false ? '#15803d' : '#4a5568', fontSize: '14px', margin: 0 }}>
                    📡 Usa API Externa (autocompletar desde ERP)
                  </label>
                  {element.usaApi !== false
                    ? <span style={{ fontSize: '12px', color: '#16a34a', marginLeft: 'auto' }}>✅ Los datos vendrán del lote seleccionado</span>
                    : <span style={{ fontSize: '12px', color: '#6b7280', marginLeft: 'auto' }}>✏️ El usuario ingresa manualmente</span>
                  }
                </div>

                {/* Campos configurables */}
                <strong style={{ display: 'block', marginBottom: '10px', color: '#166534', fontSize: '13px' }}>Campos de la sección:</strong>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {(element.campos || DEFAULT_LE_CAMPOS).map((campo, campoIdx) => (
                    <div key={campo.key} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 14px', background: campo.activo !== false ? 'white' : '#f9fafb', borderRadius: '8px', border: `1px solid ${campo.activo !== false ? '#86efac' : '#e5e7eb'}`, flexWrap: 'wrap' }}>
                      <input
                        type="checkbox"
                        checked={campo.activo !== false}
                        onChange={(e) => {
                          const base = element.campos || DEFAULT_LE_CAMPOS;
                          const newCampos = base.map((c, i) => i === campoIdx ? { ...c, activo: e.target.checked } : c);
                          updateBodyElement(elementIndex, 'campos', newCampos);
                        }}
                        style={{ width: '16px', height: '16px', cursor: 'pointer', flexShrink: 0 }}
                      />
                      <div style={{ flex: '1', minWidth: '140px' }}>
                        <label style={{ fontSize: '11px', color: '#6b7280', display: 'block', marginBottom: '2px' }}>Etiqueta del campo</label>
                        <input
                          type="text"
                          value={campo.label}
                          onChange={(e) => {
                            const base = element.campos || DEFAULT_LE_CAMPOS;
                            const newCampos = base.map((c, i) => i === campoIdx ? { ...c, label: e.target.value } : c);
                            updateBodyElement(elementIndex, 'campos', newCampos);
                          }}
                          style={{ padding: '5px 8px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px', width: '100%', boxSizing: 'border-box' }}
                        />
                      </div>
                      {element.usaApi !== false && (
                        <div style={{ minWidth: '160px' }}>
                          <label style={{ fontSize: '11px', color: '#16a34a', display: 'block', marginBottom: '2px' }}>🔗 API Map (campo del lote)</label>
                          <input
                            type="text"
                            value={campo.apiMap || ''}
                            onChange={(e) => {
                              const base = element.campos || DEFAULT_LE_CAMPOS;
                              const newCampos = base.map((c, i) => i === campoIdx ? { ...c, apiMap: e.target.value } : c);
                              updateBodyElement(elementIndex, 'campos', newCampos);
                            }}
                            placeholder="Ej: cabId, cabTipo..."
                            style={{ padding: '5px 8px', border: '1px solid #86efac', borderRadius: '6px', fontSize: '12px', width: '100%', boxSizing: 'border-box', background: '#f0fdf4' }}
                          />
                        </div>
                      )}
                      <span style={{ fontSize: '12px', color: campo.activo !== false ? '#16a34a' : '#9ca3af', fontWeight: 500, whiteSpace: 'nowrap' }}>
                        {campo.activo !== false ? '✅ Activo' : '⬜ Inactivo'}
                      </span>
                    </div>
                  ))}
                </div>

                <div style={{ marginTop: '14px', padding: '10px 14px', background: '#f0fdf4', borderRadius: '6px', border: '1px solid #bbf7d0', fontSize: '12px', color: '#166534' }}>
                  💡 <strong>Lote:</strong> Número del lote &nbsp;|&nbsp;
                  <strong>Proceso Entrante:</strong> Tipo de movimiento &nbsp;|&nbsp;
                  <strong>Clasificación:</strong> Estado/calidad &nbsp;|&nbsp;
                  <strong>Tipo de Producto:</strong> Especie/tipo &nbsp;|&nbsp;
                  <strong>Producto:</strong> Producto del detalle
                </div>

                {/* ─── Vincular con todas las tablas ─── */}
                <div style={{ marginTop: '12px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    onClick={() => {
                      const refVal = String(element.id);
                      setTemplate(prev => ({ ...prev, bodyElements: prev.bodyElements.map(el => {
                        if (el.type !== 'table') return el;
                        const refs = Array.isArray(el.loteEntranteRefs) ? el.loteEntranteRefs : (el.loteEntranteRef ? [String(el.loteEntranteRef)] : []);
                        const next = refs.includes(refVal) ? refs : [...refs, refVal];
                        return { ...el, loteEntranteRefs: next, loteEntranteRef: next[0] };
                      })}));
                    }}
                    style={{ background: 'linear-gradient(135deg, #16a34a, #15803d)', color: 'white', border: 'none', borderRadius: '7px', padding: '7px 16px', fontSize: '13px', cursor: 'pointer', fontWeight: 600 }}
                    title="Vincula automáticamente este lote con TODAS las tablas del formulario"
                  >
                    🔗 Vincular con TODAS las tablas
                  </button>
                  <button
                    onClick={() => {
                      const refVal = String(element.id);
                      setTemplate(prev => ({ ...prev, bodyElements: prev.bodyElements.map(el => {
                        if (el.type !== 'table') return el;
                        const refs = Array.isArray(el.loteEntranteRefs) ? el.loteEntranteRefs : (el.loteEntranteRef ? [String(el.loteEntranteRef)] : []);
                        const next = refs.filter(r => r !== refVal);
                        return { ...el, loteEntranteRefs: next, loteEntranteRef: next[0] || null };
                      })}));
                    }}
                    style={{ background: '#f3f4f6', color: '#6b7280', border: '1px solid #d1d5db', borderRadius: '7px', padding: '7px 14px', fontSize: '13px', cursor: 'pointer' }}
                    title="Quitar la vinculación de este lote en todas las tablas"
                  >
                    ✂️ Desvincular todas
                  </button>
                  <span style={{ fontSize: '11px', color: '#6b7280' }}>
                    Tablas vinculadas: <strong style={{ color: '#15803d' }}>{template.bodyElements.filter(el => el.type === 'table' && (Array.isArray(el.loteEntranteRefs) ? el.loteEntranteRefs : (el.loteEntranteRef ? [String(el.loteEntranteRef)] : [])).includes(String(element.id))).length}</strong> de <strong>{template.bodyElements.filter(el => el.type === 'table').length}</strong>
                  </span>
                </div>
              </div>
            )}

            {element.type === 'table' && (
              <div className="body-element-content">
                <div className="section-header-inner">
                  <h4>Configuración de la Tabla</h4>
                  <div className="table-config">
                    <div className="form-group">
                      <label>Filas por defecto</label>
                      <input type="number" value={element.defaultRows || 5} onChange={(e) => updateBodyElement(elementIndex, 'defaultRows', parseInt(e.target.value) || 5)} min="1" max="50"/>
                    </div>
                  </div>
                </div>

                {/* ─── Relacionar con Lote(s) Entrante(s) ─── */}
                {(template.bodyElements.some(el => el.type === 'lote_entrante') || template.headerFields.some(f => f.type === 'lote_entrante')) && (() => {
                  // Construir lista de todos los lotes disponibles
                  const allLotes = [
                    ...template.headerFields.filter(f => f.type === 'lote_entrante').map(f => ({ val: `header:${f.id || f.label}`, label: `📌 ${f.label || 'Lote Entrante'} (Encabezado)` })),
                    ...template.bodyElements.filter(el => el.type === 'lote_entrante').map(le => ({ val: String(le.id), label: `📦 ${le.title || 'Datos de Lote Entrante'} (Cuerpo)` })),
                  ];
                  const refs = Array.isArray(element.loteEntranteRefs) ? element.loteEntranteRefs
                    : element.loteEntranteRef ? [String(element.loteEntranteRef)] : [];
                  const toggleRef = (val) => {
                    const next = refs.includes(val) ? refs.filter(r => r !== val) : [...refs, val];
                    updateBodyElement(elementIndex, 'loteEntranteRefs', next);
                    updateBodyElement(elementIndex, 'loteEntranteRef', next[0] || null);
                  };
                  return (
                    <div style={{ margin: '0 0 16px', padding: '12px 16px', background: '#f0fdf4', border: '2px solid #86efac', borderRadius: '10px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                        <span style={{ fontSize: '14px', fontWeight: 700, color: '#15803d' }}>📦 Lotes Entrantes vinculados a esta tabla</span>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button onClick={() => { updateBodyElement(elementIndex, 'loteEntranteRefs', allLotes.map(l => l.val)); updateBodyElement(elementIndex, 'loteEntranteRef', allLotes[0]?.val || null); }}
                            style={{ background: '#16a34a', color: 'white', border: 'none', borderRadius: '6px', padding: '4px 10px', fontSize: '12px', cursor: 'pointer', fontWeight: 600 }}>Todos</button>
                          <button onClick={() => { updateBodyElement(elementIndex, 'loteEntranteRefs', []); updateBodyElement(elementIndex, 'loteEntranteRef', null); }}
                            style={{ background: '#f3f4f6', color: '#6b7280', border: '1px solid #d1d5db', borderRadius: '6px', padding: '4px 10px', fontSize: '12px', cursor: 'pointer' }}>Ninguno</button>
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {allLotes.map(lote => (
                          <label key={lote.val} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 10px', background: refs.includes(lote.val) ? '#dcfce7' : 'white', borderRadius: '6px', border: `1px solid ${refs.includes(lote.val) ? '#86efac' : '#e5e7eb'}`, cursor: 'pointer', fontSize: '13px', fontWeight: refs.includes(lote.val) ? 600 : 400 }}>
                            <input type="checkbox" checked={refs.includes(lote.val)} onChange={() => toggleRef(lote.val)} style={{ width: '15px', height: '15px', cursor: 'pointer', accentColor: '#16a34a' }} />
                            {lote.label}
                          </label>
                        ))}
                        {allLotes.length === 0 && <span style={{ fontSize: '12px', color: '#9ca3af' }}>No hay bloques de Lote Entrante en este formulario.</span>}
                      </div>
                      {refs.length > 0 && <div style={{ marginTop: '8px', fontSize: '12px', color: '#16a34a' }}>✅ {refs.length} lote(s) vinculado(s) — el operario verá sus datos junto a esta tabla</div>}
                    </div>
                  );
                })()}

                {/* ─── 📦 Restar del Inventario de Lotes ─── */}
                <InventarioTablaConfig
                  element={element}
                  onChange={(prop, val) => updateBodyElement(elementIndex, prop, val)}
                />

                {/* ─────────── PANEL: API POR CÓDIGO ─────────── */}
                <div style={{
                  background: element.usaApiPorCodigo ? 'linear-gradient(135deg, #fdf4ff, #fae8ff)' : '#f9fafb',
                  border: `2px solid ${element.usaApiPorCodigo ? '#a855f7' : '#e5e7eb'}`,
                  borderRadius: '12px',
                  padding: '14px 16px',
                  marginBottom: '16px'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <input
                      type="checkbox"
                      id={`usaApiPorCodigo-${elementIndex}`}
                      checked={element.usaApiPorCodigo || false}
                      onChange={(e) => updateBodyElement(elementIndex, 'usaApiPorCodigo', e.target.checked)}
                      style={{ width: '18px', height: '18px', cursor: 'pointer', accentColor: '#a855f7' }}
                    />
                    <label htmlFor={`usaApiPorCodigo-${elementIndex}`} style={{ cursor: 'pointer', fontWeight: '600', color: element.usaApiPorCodigo ? '#7e22ce' : '#4a5568', fontSize: '14px', margin: 0 }}>
                      🔍 API por Código (autocompletar fila al escanear/ingresar un código)
                    </label>
                  </div>


                  {element.usaApiPorCodigo && (
                    <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                      <div style={{ background: '#fdf4ff', border: '1px solid #d8b4fe', borderRadius: '8px', padding: '10px 12px', fontSize: '12px', color: '#6b21a8' }}>
                        💡 Al llenar el formulario, cuando el operario ingrese un código en la columna gatillo, se llamará automáticamente a esta API y se completarán las demás columnas con el resultado.
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <label style={{ fontSize: '12px', fontWeight: 600, color: '#7e22ce' }}>🌐 Endpoint de la API</label>
                        <select
                          value={element.apiCodigoUrl || ''}
                          onChange={(e) => updateBodyElement(elementIndex, 'apiCodigoUrl', e.target.value)}
                          style={{ padding: '8px 10px', border: '1.5px solid #d8b4fe', borderRadius: '6px', fontSize: '13px', background: 'white' }}
                        >
                          {API_CODIGO_ENDPOINTS.map(ep => (
                            <option key={ep.value} value={ep.value}>{ep.label}</option>
                          ))}
                        </select>
                        {element.apiCodigoUrl && (
                          <div style={{ fontSize: '11px', color: '#7e22ce', marginTop: '2px', wordBreak: 'break-all' }}>
                            🔗 Se usará: <code style={{ background: '#f3e8ff', padding: '1px 4px', borderRadius: '3px' }}>{import.meta.env.VITE_API_EXTERNAL_URL}/{element.apiCodigoUrl}&lt;código&gt;</code>
                          </div>
                        )}
                      </div>

                      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                        <div style={{ flex: 1, minWidth: '180px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <label style={{ fontSize: '12px', fontWeight: 600, color: '#7e22ce' }}>🎯 Columna gatillo (donde se escribe el código)</label>
                          <select
                            value={element.apiCodigoTriggerCol || ''}
                            onChange={(e) => updateBodyElement(elementIndex, 'apiCodigoTriggerCol', e.target.value)}
                            style={{ padding: '8px 10px', border: '1.5px solid #d8b4fe', borderRadius: '6px', fontSize: '13px', background: 'white' }}
                          >
                            <option value="">-- Seleccionar columna --</option>
                            {(element.columns || []).filter(c => c.label).map((col, ci) => (
                              <option key={ci} value={col.label}>{col.label}</option>
                            ))}
                          </select>
                        </div>

                        <div style={{ flex: 1, minWidth: '160px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <label style={{ fontSize: '12px', fontWeight: 600, color: '#7e22ce' }}>🔒 Campo ID oculto del JSON</label>
                          <select
                            value={element.apiCodigoHiddenField || ''}
                            onChange={(e) => updateBodyElement(elementIndex, 'apiCodigoHiddenField', e.target.value)}
                            style={{ padding: '8px 10px', border: '1.5px solid #d8b4fe', borderRadius: '6px', fontSize: '13px', background: 'white' }}
                          >
                            {API_CODIGO_JSON_FIELDS.map(f => (
                              <option key={f.value} value={f.value}>{f.label}</option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {/* ─── CONTROL DE ESPECIE ─── */}
                      <div style={{ borderTop: '1px solid #d8b4fe', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <input
                            type="checkbox"
                            id={`validarEspecieCodigo-${elementIndex}`}
                            checked={element.validarEspecieCodigo || false}
                            onChange={(e) => updateBodyElement(elementIndex, 'validarEspecieCodigo', e.target.checked)}
                            style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: '#b45309' }}
                          />
                          <label htmlFor={`validarEspecieCodigo-${elementIndex}`} style={{ cursor: 'pointer', fontWeight: 600, fontSize: '12px', color: element.validarEspecieCodigo ? '#b45309' : '#4b5563', margin: 0 }}>
                            🐟 Validar que el código sea de la especie del encabezado
                          </label>
                        </div>

                        {element.validarEspecieCodigo && (
                          <>
                            <div style={{ fontSize: '11px', color: '#92400e', background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '6px', padding: '6px 10px' }}>
                              Al cargar un código se compara la especie del encabezado con la del código (campo <code>detEspecie</code> y, si no viene, la columna <strong>Clasificación</strong>). Basta con que compartan una palabra: “Mahi Mahi” acepta “Mahi Entero 12up frizado”. Si no coinciden, se borra el código con todo lo que trajo y se avisa al operario.
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxWidth: '340px' }}>
                              <label style={{ fontSize: '12px', fontWeight: 600, color: '#b45309' }}>🐟 Campo del encabezado con la especie</label>
                              <select
                                value={element.especieHeaderField || ''}
                                onChange={(e) => updateBodyElement(elementIndex, 'especieHeaderField', e.target.value)}
                                style={{ padding: '8px 10px', border: '1.5px solid #fcd34d', borderRadius: '6px', fontSize: '13px', background: 'white' }}
                              >
                                <option value="">-- Detectar automáticamente (campo que diga “Especie”) --</option>
                                {(template.headerFields || []).filter(f => f.label).map((f, fi) => (
                                  <option key={fi} value={f.label}>{f.label}</option>
                                ))}
                              </select>
                            </div>
                          </>
                        )}
                      </div>

                      {(element.columns || []).some(c => c.apiCodigo) && (
                        <div style={{ background: 'white', border: '1px solid #e9d5ff', borderRadius: '6px', padding: '8px 12px', fontSize: '12px', color: '#4a5568' }}>
                          <strong style={{ color: '#7e22ce' }}>🗺️ Mapeo configurado:</strong>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '6px' }}>
                            {(element.columns || []).filter(c => c.apiCodigo).map((c, i) => (
                              <span key={i} style={{ background: '#fdf4ff', border: '1px solid #d8b4fe', borderRadius: '20px', padding: '2px 10px', fontSize: '11px', color: '#7e22ce', fontWeight: 600 }}>
                                {c.label} ← <code style={{ fontFamily: 'monospace' }}>{c.apiCodigo}</code>
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* ─── CARGA MASIVA POR ID DE CABECERA ─── */}
                      <div style={{ borderTop: '1px solid #d8b4fe', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <div style={{ fontSize: '12px', fontWeight: 700, color: '#7e22ce' }}>📥 Cargar todas las filas por ID de cabecera</div>
                        <div style={{ fontSize: '11px', color: '#6b21a8', background: '#fdf4ff', border: '1px solid #d8b4fe', borderRadius: '6px', padding: '6px 10px' }}>
                          Al escanear un código se captura automáticamente el ID de cabecera (ej: <code>detCabId</code>). Luego aparecerá un botón para cargar TODAS las filas del movimiento de una vez y sugerir el siguiente código en secuencia.
                        </div>
                        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                          <div style={{ flex: 1, minWidth: '180px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <label style={{ fontSize: '12px', fontWeight: 600, color: '#7e22ce' }}>🗝️ Campo del JSON = ID de cabecera</label>
                            <select
                              value={element.apiCabIdJsonField || 'detCabId'}
                              onChange={(e) => updateBodyElement(elementIndex, 'apiCabIdJsonField', e.target.value)}
                              style={{ padding: '8px 10px', border: '1.5px solid #d8b4fe', borderRadius: '6px', fontSize: '13px', background: 'white' }}
                            >
                              {API_CODIGO_JSON_FIELDS.filter(f => f.value).map(f => (
                                <option key={f.value} value={f.value}>{f.label}</option>
                              ))}
                            </select>
                          </div>
                          <div style={{ flex: 1, minWidth: '180px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <label style={{ fontSize: '12px', fontWeight: 600, color: '#7e22ce' }}>🌐 Endpoint de carga masiva</label>
                            <select
                              value={element.apiPorIdEndpoint || ''}
                              onChange={(e) => updateBodyElement(elementIndex, 'apiPorIdEndpoint', e.target.value)}
                              style={{ padding: '8px 10px', border: '1.5px solid #d8b4fe', borderRadius: '6px', fontSize: '13px', background: 'white' }}
                            >
                              {API_CODIGO_ENDPOINTS.map(ep => (
                                <option key={ep.value} value={ep.value}>{ep.label}</option>
                              ))}
                            </select>
                            {element.apiPorIdEndpoint && (
                              <div style={{ fontSize: '11px', color: '#7e22ce', marginTop: '2px', wordBreak: 'break-all' }}>
                                🔗 Se usará: <code style={{ background: '#f3e8ff', padding: '1px 4px', borderRadius: '3px' }}>{import.meta.env.VITE_API_EXTERNAL_URL}/{element.apiPorIdEndpoint}&lt;cabId&gt;</code>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="section-header-inner">
                  <h4>Columnas de la Tabla</h4>
                  <button onClick={() => addColumnToTable(elementIndex)} className="btn-add-small">+ Agregar Columna</button>
                </div>

                {/* ─────────── PANEL Σ AUTO-SUMA: selector rápido de columnas ─────────── */}
                {(template.autoSumColumns) && element.columns.length > 0 && (
                  <div style={{
                    background: 'linear-gradient(135deg, #eef2ff, #e0e7ff)',
                    border: '2px solid #6366f1',
                    borderRadius: '12px',
                    padding: '14px 16px',
                    marginBottom: '16px'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                      <strong style={{ color: '#3730a3', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        Σ Columnas que se suman en la fila de totales:
                      </strong>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button type="button"
                          onClick={() => element.columns.forEach((_, ci) => updateColumnInTable(elementIndex, ci, 'includeInSum', true))}
                          style={{ fontSize: '11px', padding: '3px 10px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 600 }}
                        >✔ Todas</button>
                        <button type="button"
                          onClick={() => element.columns.forEach((_, ci) => updateColumnInTable(elementIndex, ci, 'includeInSum', false))}
                          style={{ fontSize: '11px', padding: '3px 10px', background: '#e5e7eb', color: '#374151', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 600 }}
                        >✖ Ninguna</button>
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      {element.columns.map((col, ci) => {
                        const included = col.includeInSum !== false;
                        return (
                          <button
                            key={ci}
                            type="button"
                            onClick={() => updateColumnInTable(elementIndex, ci, 'includeInSum', !included)}
                            title={included ? 'Clic para excluir de la suma' : 'Clic para incluir en la suma'}
                            style={{
                              display: 'flex', alignItems: 'center', gap: '5px',
                              padding: '5px 11px',
                              borderRadius: '20px',
                              border: included ? '2px solid #4f46e5' : '2px solid #d1d5db',
                              background: included ? '#4f46e5' : '#f9fafb',
                              color: included ? 'white' : '#6b7280',
                              fontWeight: included ? 700 : 400,
                              fontSize: '12px',
                              cursor: 'pointer',
                              transition: 'all 0.15s'
                            }}
                          >
                            <span style={{ fontSize: '13px' }}>{included ? 'Σ' : '—'}</span>
                            {col.label || `Col ${ci + 1}`}
                          </button>
                        );
                      })}
                    </div>
                    <p style={{ margin: '8px 0 0', fontSize: '11px', color: '#6366f1' }}>
                      💡 Columnas en <strong>azul Σ</strong> aparecen sumadas. Clic para activar/desactivar.
                    </p>
                  </div>
                )}

                {/* 📦 VISTA PREVIA DE GRUPOS DE COLUMNAS */}
                {element.columns.some(col => col.group) && (
                  <div style={{
                    background: 'linear-gradient(135deg, #f0fdf4, #dcfce7)',
                    border: '2px solid #86efac',
                    borderRadius: '12px',
                    padding: '16px',
                    marginBottom: '16px'
                  }}>
                    <strong style={{ color: '#166534', fontSize: '14px', display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '10px' }}>
                      📦 Grupos de Columnas Configurados:
                    </strong>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      {(() => {
                        const groups = {};
                        element.columns.forEach(col => {
                          const g = col.group || 'Sin grupo';
                          if (!groups[g]) groups[g] = [];
                          groups[g].push(col.label || 'Sin nombre');
                        });
                        return Object.entries(groups).map(([groupName, cols]) => (
                          <div key={groupName} style={{
                            background: 'white',
                            border: '1px solid #bbf7d0',
                            borderRadius: '8px',
                            padding: '10px 14px',
                            minWidth: '140px'
                          }}>
                            <div style={{ fontWeight: '600', color: '#15803d', fontSize: '13px', marginBottom: '4px' }}>
                              📊 {groupName}
                            </div>
                            <div style={{ fontSize: '12px', color: '#4b5563' }}>
                              {cols.join(', ')} ({cols.length} col{cols.length > 1 ? 's' : ''})
                            </div>
                          </div>
                        ));
                      })()}
                    </div>
                  </div>
                )}

                {element.columns.map((column, colIndex) => (
                  <div key={colIndex} className="field-item">
                    {/* ↕️ Mover la columna dentro de la tabla. Faltaba: se podía
                        crear, editar y borrar columnas, pero no cambiarlas de
                        lugar sin borrarlas y volver a cargarlas. */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                      <strong style={{ fontSize: '12px', color: '#1e40af', textTransform: 'uppercase', letterSpacing: '.3px' }}>
                        Columna {colIndex + 1}: {column.label || '(sin nombre)'}
                      </strong>
                      <button
                        type="button"
                        onClick={() => moverColumna(elementIndex, colIndex, -1)}
                        style={btnMover(colIndex === 0)}
                        title="Mover esta columna a la izquierda"
                        disabled={colIndex === 0}
                      >←</button>
                      <button
                        type="button"
                        onClick={() => moverColumna(elementIndex, colIndex, 1)}
                        style={btnMover(colIndex === element.columns.length - 1)}
                        title="Mover esta columna a la derecha"
                        disabled={colIndex === element.columns.length - 1}
                      >→</button>
                    </div>
                    <div className="field-grid">
                      <div className="form-group"><label>Nombre de Columna</label><input type="text" value={column.label} onChange={(e) => updateColumnInTable(elementIndex, colIndex, "label", e.target.value)} placeholder="Ej: Hora, Temperatura"/></div>
                      <div className="form-group"><label>📐 Unidad (opcional)</label><input type="text" value={column.unit || ""} onChange={(e) => updateColumnInTable(elementIndex, colIndex, "unit", e.target.value)} placeholder="Ej: °C, kg, %, m³" style={{ maxWidth: '120px' }}/></div>
                      <div className="form-group">
                        <label>Tipo</label>
                        <select value={column.type} onChange={(e) => updateColumnInTable(elementIndex, colIndex, "type", e.target.value)}>
                          {tableFieldTypes.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                        </select>
                      </div>
                      <div className="form-group">
                        <label>∑ Total de la columna</label>
                        <select
                          value={column.totalOp || (column.includeInSum === false ? 'ninguno' : 'suma')}
                          onChange={(e) => {
                            const op = e.target.value;
                            updateColumnInTable(elementIndex, colIndex, 'totalOp', op);
                            // Se mantiene includeInSum en sincronía: el resto del
                            // sistema (PDF, reportes, exportaciones) sigue leyendo
                            // ese campo para saber si la columna lleva total.
                            updateColumnInTable(elementIndex, colIndex, 'includeInSum', op !== 'ninguno');
                          }}
                        >
                          <option value="suma">Σ Suma</option>
                          <option value="promedio">⌀ Promedio</option>
                          <option value="maximo">↑ Máximo</option>
                          <option value="minimo">↓ Mínimo</option>
                          <option value="conteo"># Conteo (cuántos)</option>
                          <option value="porcentaje">% Porcentaje del total</option>
                          <option value="ninguno">— Sin total</option>
                        </select>
                        <small style={{ fontSize: '11px', color: '#6b7280', display: 'block', marginTop: '3px' }}>
                          Qué se muestra en la FILA DE TOTALES de la tabla. Para una columna de
                          porcentaje, «% Porcentaje del total» muestra la suma de los % (debería dar 100 %).
                        </small>
                      </div>

                      {/* 🏷️ QUÉ REPRESENTA ESTA COLUMNA
                          Marca explícita para los reportes. Sin ella el sistema
                          adivina por el nombre, y cada vez que alguien inventa
                          uno nuevo —"N° Personas Frigolab", "Cuadrilla"— esa
                          columna deja de contarse sin que nadie se entere.
                          Marcada, el nombre puede ser cualquiera. */}
                      <div className="form-group">
                        <label>🏷️ Qué representa (para reportes)</label>
                        <select
                          value={column.rol || ''}
                          onChange={(e) => updateColumnInTable(elementIndex, colIndex, 'rol', e.target.value)}
                        >
                          <option value="">— Detectar por el nombre —</option>
                          <option value="personalPropio">👷 Personal propio (planta)</option>
                          <option value="personalContratado">🤝 Personal contratado (eventual)</option>
                          <option value="pesoProducido">⚖️ Peso producido</option>
                          <option value="pesoMateriaPrima">📥 Peso de materia prima</option>
                          <option value="horaInicio">🕐 Hora de inicio</option>
                          <option value="horaFin">🕐 Hora de fin</option>
                          <option value="procesoProductivo">⚙️ Proceso productivo</option>
                          <option value="producto">🐟 Producto</option>
                          <option value="observacion">📝 Observación</option>
                          <option value="ignorar">🚫 No usar en reportes</option>
                        </select>
                        <small style={{ fontSize: '11px', color: '#6b7280', display: 'block', marginTop: '3px' }}>
                          {column.rol
                            ? 'El reporte usa esta marca, sin importar cómo se llame la columna.'
                            : 'Sin marcar, el reporte intenta reconocerla por el nombre.'}
                        </small>
                      

                      {/* ⚠️ Aviso por umbral (columnas numéricas) */}
                      <AvisoCondicion
                        condicion={column.avisoCondicion}
                        mensaje={(column.avisoCondicion && column.avisoCondicion.mensaje) || column.avisoMensaje}
                        onChange={(nueva) => updateColumnInTable(elementIndex, colIndex, 'avisoCondicion', nueva)}
                      /></div>

                      {/* 📊 TOTAL EN PERSONAL
                          Check explícito: marca ESTA columna como «Peso producido»
                          para que su total aparezca como «Total producido (Lbs)»
                          en el menú de Personal. Es la MISMA marca del desplegable
                          de arriba («Qué representa»), solo que en un clic: se
                          guarda dentro de la columna, así que no cambia el nombre,
                          el orden ni los datos ya llenados de la tabla. */}
                      <div className="form-group">
                        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', margin: 0, fontWeight: '600', color: column.rol === 'pesoProducido' ? '#0f766e' : '#4a5568' }}>
                          <input
                            type="checkbox"
                            checked={column.rol === 'pesoProducido'}
                            onChange={(e) => updateColumnInTable(elementIndex, colIndex, 'rol', e.target.checked ? 'pesoProducido' : (column.rol === 'pesoProducido' ? '' : column.rol))}
                            style={{ width: '18px', height: '18px', accentColor: '#0d9488', cursor: 'pointer' }}
                          />
                          📊 Mostrar total en Personal
                        </label>
                        <small style={{ fontSize: '11px', color: '#0d9488', display: 'block', marginTop: '3px' }}>
                          {column.rol === 'pesoProducido'
                            ? 'El total de esta columna se verá como «Total producido (Lbs)» en el menú de Personal.'
                            : 'Marcala para que el total de esta columna se vea en el menú de Personal.'}
                        </small>
                      </div>

                      {/* 📋 Campos de la ventana de detalle.
                          Son las columnas que va a tener la tabla emergente:
                          por ejemplo Tamaño y Cantidad, o Código, Material,
                          Cantidad y Unidad. Se configuran una vez y valen para
                          todas las filas de la tabla. */}
                      {column.type === 'detalle' && (
                        <div className="form-group full-width" style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px', padding: '12px', marginTop: '8px' }}>
                          <div style={{ fontWeight: 700, fontSize: '13px', color: '#1e40af', marginBottom: '3px' }}>
                            📋 Campos de la ventana
                          </div>
                          <div style={{ fontSize: '12px', color: '#475569', marginBottom: '10px', lineHeight: 1.5 }}>
                            El operario va a poder agregar y quitar filas con estos campos. Siempre queda una fila cargada.
                          </div>

                          {(column.detalleCampos || []).map((campo, ci) => (
                            <div key={ci} style={{ display: 'flex', gap: '6px', alignItems: 'flex-end', marginBottom: '7px' }}>
                              <div style={{ flex: 2 }}>
                                <label style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 600 }}>Nombre</label>
                                <input
                                  type="text"
                                  value={campo.label || ''}
                                  onChange={(e) => {
                                    const campos = [...(column.detalleCampos || [])];
                                    // Solo el NOMBRE. La clave se asigna al crear el campo y
                                    // no se toca nunca más.
                                    //
                                    // Antes se hacía `key: campos[ci].key || e.target.value` y
                                    // se congelaba con la PRIMERA LETRA tecleada: se escribía
                                    // "Tamaño" y la clave quedaba "T". Los datos se guardaban
                                    // como {"T":"12x16"} y no había forma de volver a leerlos.
                                    campos[ci] = { ...campos[ci], label: e.target.value };
                                    updateColumnInTable(elementIndex, colIndex, 'detalleCampos', campos);
                                  }}
                                  placeholder="Ej: Tamaño"
                                  style={{ width: '100%', padding: '6px 8px', border: '1px solid #93c5fd', borderRadius: '5px', fontSize: '13px' }}
                                />
                              </div>
                              <div style={{ flex: 1 }}>
                                <label style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 600 }}>Tipo</label>
                                <select
                                  value={campo.type || 'text'}
                                  onChange={(e) => {
                                    const campos = [...(column.detalleCampos || [])];
                                    campos[ci] = { ...campos[ci], type: e.target.value };
                                    updateColumnInTable(elementIndex, colIndex, 'detalleCampos', campos);
                                  }}
                                  style={{ width: '100%', padding: '6px 8px', border: '1px solid #93c5fd', borderRadius: '5px', fontSize: '13px' }}
                                >
                                  {/* Los mismos tipos que una columna normal (Selección, Casillas, Fecha…). */}
                                  {TIPOS_CAMPO_DETALLE.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                                </select>
                              </div>
                              {TIPOS_CON_OPCIONES.has(campo.type) && (
                                <div style={{ flex: 2 }}>
                                  <label style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 600 }}>Opciones</label>
                                  <EditorOpciones
                                    opciones={(campo.options || [])}
                                    titulo={campo.label}
                                    onChange={(nuevas) => {
                                      const campos = [...(column.detalleCampos || [])];
                                      campos[ci] = { ...campos[ci], options: nuevas };
                                      updateColumnInTable(elementIndex, colIndex, 'detalleCampos', campos);
                                    }}
                                  />
                                </div>
                              )}
                              {/* Búsqueda contra la API externa, la misma que usan
                                  las columnas «Buscar por código…» de la tabla.
                                  Con un campo en Código y otro en Nombre, elegir
                                  un artículo completa los dos de una vez. */}
                              <div style={{ flex: 1.3 }}>
                                <label style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 600 }}>🔍 Búsqueda API</label>
                                <select
                                  value={TIPOS_CON_OPCIONES.has(campo.type) ? '' : (campo.busqueda || '')}
                                  // Selección y casillas usan sus opciones; la búsqueda no aplica.
                                  disabled={TIPOS_CON_OPCIONES.has(campo.type)}
                                  title={TIPOS_CON_OPCIONES.has(campo.type) ? 'No aplica: este campo usa las opciones escritas' : undefined}
                                  onChange={(e) => {
                                    const campos = [...(column.detalleCampos || [])];
                                    campos[ci] = { ...campos[ci], busqueda: e.target.value };
                                    updateColumnInTable(elementIndex, colIndex, 'detalleCampos', campos);
                                  }}
                                  style={{ width: '100%', padding: '6px 8px', border: '1px solid #93c5fd', borderRadius: '5px', fontSize: '13px' }}
                                >
                                  <option value="">— Sin búsqueda —</option>
                                  <option value="codigoErp">🔢 Buscar por código</option>
                                  <option value="nombreProducto">🏷️ Buscar por nombre</option>
                                </select>
                              </div>

                              <button
                                type="button"
                                onClick={() => updateColumnInTable(elementIndex, colIndex, 'detalleCampos',
                                  (column.detalleCampos || []).filter((_, i) => i !== ci))}
                                style={{ background: '#fee2e2', border: '1px solid #fca5a5', borderRadius: '5px', padding: '6px 9px', cursor: 'pointer', color: '#dc2626' }}
                                title="Quitar este campo"
                              >🗑️</button>
                            </div>
                          ))}

                          <button
                            type="button"
                            onClick={() => updateColumnInTable(elementIndex, colIndex, 'detalleCampos',
                              [...(column.detalleCampos || []), {
                                label: '',
                                // Clave estable, fijada al crear el campo. No depende del
                                // nombre, así que renombrarlo no deja huérfanos los datos
                                // ya cargados.
                                key: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
                                type: 'text',
                              }])}
                            style={{ background: '#dbeafe', border: '1px dashed #60a5fa', borderRadius: '6px', padding: '7px 14px', cursor: 'pointer', fontSize: '13px', color: '#1e40af', fontWeight: 600 }}
                          >
                            ➕ Agregar campo
                          </button>

                          {(column.detalleCampos || []).length === 0 && (
                            <div style={{ fontSize: '12px', color: '#b45309', marginTop: '8px' }}>
                              ⚠️ Sin campos, la ventana se abre vacía. Agregá al menos uno.
                            </div>
                          )}
                        </div>
                      )}

                      {/* 📦 GRUPO DE COLUMNA */}
                      <div className="form-group">
                        <label>📦 Grupo de Columna</label>
                        <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                          <input 
                            type="text" 
                            value={column.group || ""} 
                            onChange={(e) => updateColumnInTable(elementIndex, colIndex, "group", e.target.value)} 
                            placeholder="Ej: Temperatura, Presión"
                            list={`group-suggestions-${elementIndex}`}
                            style={{
                              flex: 1,
                              borderColor: column.group ? '#22c55e' : undefined,
                              background: column.group ? '#f0fdf4' : undefined
                            }}
                          />
                          {column.group && (
                            <button
                              type="button"
                              onClick={() => updateColumnInTable(elementIndex, colIndex, "group", "")}
                              title="Quitar del grupo (desunir columna)"
                              style={{ background: '#fee2e2', border: '1px solid #fca5a5', borderRadius: '6px', padding: '4px 8px', cursor: 'pointer', color: '#dc2626', fontSize: '12px', whiteSpace: 'nowrap' }}
                            >
                              ✕ Desunir
                            </button>
                          )}
                        </div>
                        <datalist id={`group-suggestions-${elementIndex}`}>
                          {[...new Set(element.columns.map(c => c.group).filter(Boolean))].map(g => (
                            <option key={g} value={g} />
                          ))}
                        </datalist>
                      </div>
                      
                      {/* --- DROPDOWN 1: API LOTES (DATOS DE DETALLES DE MOVIMIENTOS) --- */}
                      <div className="form-group">
                        <label>🔄 API Lotes (Lista desde Movimientos)</label>
                        <select value={column.apiMap || ""} onChange={(e) => {
                          updateColumnInTable(elementIndex, colIndex, "apiMap", e.target.value);
                          if (e.target.value) updateColumnInTable(elementIndex, colIndex, "apiEndpoint", "");
                        }}>
                          {MAPPABLE_API_FIELDS.details.map(apiField => (
                            <option key={apiField.value} value={apiField.value}>{apiField.label}</option>
                          ))}
                        </select>
                      </div>

                      {/* 🆕 DROPDOWN 2: API CATÁLOGOS (DATOS DE API EXTERNA) --- */}
                      <div className="form-group">
                        <label>📚 API Catálogos (Opciones desde API Externa)</label>
                        <select value={column.apiEndpoint || ""} onChange={(e) => {
                          updateColumnInTable(elementIndex, colIndex, "apiEndpoint", e.target.value);
                          if (e.target.value) updateColumnInTable(elementIndex, colIndex, "apiMap", "");
                        }}>
                          {MAPPABLE_API_FIELDS.catalogs.map(apiField => (
                            <option key={apiField.value} value={apiField.value}>{apiField.label}</option>
                          ))}
                        </select>
                      </div>

                      {/* 🔍 API POR CÓDIGO: campo del JSON que se mapea a esta columna */}
                      {element.usaApiPorCodigo && (
                        <div className="form-group" style={{ background: '#fdf4ff', border: '1.5px solid #d8b4fe', borderRadius: '6px', padding: '6px 10px' }}>
                          <label style={{ color: '#7e22ce', fontWeight: 600, fontSize: '12px' }}>🔍 Campo del JSON → esta columna</label>
                          <select
                            value={column.apiCodigo || ''}
                            onChange={(e) => updateColumnInTable(elementIndex, colIndex, 'apiCodigo', e.target.value)}
                            style={{ padding: '6px 8px', border: '1px solid #d8b4fe', borderRadius: '6px', fontSize: '12px', background: 'white', width: '100%', marginTop: '4px' }}
                          >
                            {API_CODIGO_JSON_FIELDS.map(f => (
                              <option key={f.value} value={f.value}>{f.label}</option>
                            ))}
                          </select>
                          {column.apiCodigo && (
                            <div style={{ marginTop: '4px', fontSize: '11px', color: '#7e22ce' }}>
                              ✅ <strong>{column.label || 'Esta columna'}</strong> ← <code style={{ fontFamily: 'monospace', background: '#f3e8ff', padding: '1px 4px', borderRadius: '3px' }}>{column.apiCodigo}</code>
                            </div>
                          )}
                        </div>
                      )}

                      {/* 📦 Autocompletar esta columna desde el lote elegido en la fila */}
                      <InventarioAutoCompletar
                        column={column}
                        columnas={element.columns || []}
                        onChange={(prop, val) => updateColumnInTable(elementIndex, colIndex, prop, val)}
                      />

                      <ColumnaLotePadreConfig
                        column={column}
                        columnas={element.columns || []}
                        onChange={(prop, val) => updateColumnInTable(elementIndex, colIndex, prop, val)}
                        onColumnas={(cols) => updateBodyElement(elementIndex, 'columns', cols)}
                        element={element}
                        bodyElements={template.bodyElements}
                      />

                      <div className="form-group checkbox-group"><label><input type="checkbox" checked={column.required} onChange={(e) => updateColumnInTable(elementIndex, colIndex, "required", e.target.checked)}/>Requerido</label></div>
                      <div className="form-group checkbox-group"><label title="Activa la búsqueda en línea de productos (solo aplica si es columna de código o producto)"><input type="checkbox" checked={column.usaApiAutocomplete !== false} onChange={(e) => updateColumnInTable(elementIndex, colIndex, "usaApiAutocomplete", e.target.checked)}/>🌐 API Búsqueda</label></div>
                      <BusquedaProductoSelect valor={column.busquedaProducto} onChange={(v) => updateColumnInTable(elementIndex, colIndex, "busquedaProducto", v)} />
                      <div className="form-group checkbox-group"><label title="El operario escribe a mano: sin desplegables, sin catálogo, sin API y sin las listas automáticas de producción"><input type="checkbox" checked={column.campoLibre || false} onChange={(e) => updateColumnInTable(elementIndex, colIndex, "campoLibre", e.target.checked)}/>✏️ Solo escribir</label></div>
                      <button onClick={() => removeColumnFromTable(elementIndex, colIndex)} className="btn-remove" title="Eliminar columna">🗑️</button>
                    </div>

                    {/* 📦 Config de columna alimentada por el Inventario de Lotes */}
                    <InventarioColumnaConfig
                      column={column}
                      onChange={(prop, val) => updateColumnInTable(elementIndex, colIndex, prop, val)}
                    />

                    {/* 🆕 OPCIONES PERSONALIZADAS PARA SELECT: Solo si NO tiene API */}
                    {(column.type === "select" || column.type === "radio" || column.type === "checkbox") && !column.apiMap && !column.apiEndpoint && (
                      <div style={{ 
                        width: '100%',
                        marginTop: '25px',
                        marginBottom: '15px'
                      }}>
                        <div style={{ 
                          background: 'linear-gradient(135deg, #eff6ff, #dbeafe)', 
                          padding: '20px', 
                          borderRadius: '12px',
                          border: '2px solid #3b82f6',
                          boxShadow: '0 2px 8px rgba(59, 130, 246, 0.1)'
                        }}>
                          <label style={{ 
                            color: '#1e40af', 
                            fontWeight: '600',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            marginBottom: '12px',
                            fontSize: '15px'
                          }}>
                            <span style={{ fontSize: '22px' }}>
                              {column.type === "radio" && "�"}
                              {column.type === "checkbox" && "☑️"}
                              {column.type === "select" && "�📝"}
                            </span>
                            {column.type === "radio" && "Opciones (Máx 3 - Selección Única)"}
                            {column.type === "checkbox" && "Opciones (Selección Múltiple)"}
                            {column.type === "select" && "Opciones Personalizadas"}
                          </label>
                          <input 
                            type="text" 
                            defaultValue={column.options?.join(", ") || ""}
                            key={`col-opts-${elementIndex}-${colIndex}-${column.options?.length}`}
                            onChange={(e) => {/* escritura libre */}}
                            onBlur={(e) => updateColumnInTable(elementIndex, colIndex, "options", e.target.value.split(",").map((o) => o.trim()).filter(Boolean))}
                            placeholder={column.type === "radio" ? "Ejemplo: Sí, No" : "Ejemplo: Opción 1, Opción 2, Opción 3"}
                            style={{ 
                              width: '100%',
                              padding: '12px',
                              fontSize: '14px',
                              border: '2px solid #60a5fa',
                              borderRadius: '8px',
                              background: 'white',
                              boxSizing: 'border-box',
                              transition: 'all 0.3s ease'
                            }}
                          />
                          <p style={{ 
                            fontSize: '12px', 
                            color: '#64748b', 
                            marginTop: '8px',
                            marginBottom: '0'
                          }}>
                            💡 Separa cada opción con una coma
                          </p>
                          <AvisoOpciones opciones={column.options} seleccionadas={column.avisoOpciones} mensaje={column.avisoMensaje} onChange={(campo, valor) => updateColumnInTable(elementIndex, colIndex, campo, valor)} />
                        </div>
                        
                        {column.options && column.options.length > 0 && (
                          <div style={{ 
                            marginTop: '15px',
                            padding: '12px',
                            background: 'linear-gradient(135deg, #fef3c7, #fde68a)',
                            borderRadius: '8px',
                            fontSize: '13px',
                            color: '#92400e',
                            border: '1px solid #fbbf24'
                          }}>
                            ✅ <strong>Detectadas {column.options.filter(opt => opt.trim()).length} opciones:</strong> {column.options.filter(opt => opt.trim()).join(', ')}
                          </div>
                        )}
                        
                        {column.options && column.options.length > 0 && (
                          <div style={{ 
                            marginTop: '15px', 
                            padding: '15px',
                            background: 'white',
                            borderRadius: '8px',
                            border: '2px solid #e5e7eb',
                            boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
                          }}>
                            <strong style={{ 
                              color: '#374151', 
                              fontSize: '14px',
                              display: 'block',
                              marginBottom: '10px'
                            }}>
                              👁️ Vista previa del selector:
                            </strong>
                            
                            {/* SELECT FUNCIONAL */}
                            <select 
                              style={{ 
                                width: '100%', 
                                padding: '10px',
                                fontSize: '14px',
                                borderRadius: '6px',
                                border: '2px solid #3b82f6',
                                background: 'white',
                                boxSizing: 'border-box',
                                cursor: 'pointer'
                              }}
                              onChange={(e) => console.log('Opción seleccionada:', e.target.value)}
                            >
                              <option value="">-- Seleccione una opción --</option>
                              {column.options.filter(opt => opt && opt.trim()).map((opt, i) => (
                                <option key={i} value={opt.trim()}>{opt.trim()}</option>
                              ))}
                            </select>
                            
                            {/* LISTA VISUAL DE OPCIONES */}
                            <div style={{ 
                              marginTop: '12px',
                              padding: '10px',
                              background: '#f0f9ff',
                              borderRadius: '6px',
                              border: '1px solid #bfdbfe'
                            }}>
                              <strong style={{ fontSize: '12px', color: '#1e40af' }}>
                                📋 Opciones disponibles:
                              </strong>
                              <ul style={{ 
                                margin: '8px 0 0 0',
                                paddingLeft: '20px',
                                fontSize: '13px',
                                color: '#334155'
                              }}>
                                {column.options.filter(opt => opt && opt.trim()).map((opt, i) => (
                                  <li key={i} style={{ marginBottom: '4px' }}>
                                    {i + 1}. <strong>{opt.trim()}</strong>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* 📊 CONFIG DE PORCENTAJE EN COLUMNA DE TABLA */}
                    {column.type === "percentage" && (
                      <div style={{ width: '100%', marginTop: '25px', marginBottom: '15px' }}>
                        <div style={{ background: 'linear-gradient(135deg, #ecfdf5, #d1fae5)', padding: '20px', borderRadius: '12px', border: '2px solid #10b981', boxShadow: '0 2px 8px rgba(16,185,129,0.15)' }}>
                          <label style={{ color: '#065f46', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', fontSize: '15px' }}>
                            <span style={{ fontSize: '22px' }}>%</span> Número Base (opcional)
                          </label>
                          <input
                            type="number"
                            value={column.percentBase || ""}
                            onChange={(e) => updateColumnInTable(elementIndex, colIndex, "percentBase", e.target.value !== "" ? Number(e.target.value) : "")}
                            placeholder="Ej: 1000 (para mostrar % de 1000)"
                            style={{ width: '100%', padding: '12px', fontSize: '14px', border: '2px solid #10b981', borderRadius: '8px', background: 'white', boxSizing: 'border-box' }}
                          />
                          <div style={{ marginTop: '10px', fontSize: '12px', color: '#065f46' }}>
                            <p style={{ margin: '0 0 4px 0' }}>💡 Opcional. Si defines un número base, cada celda mostrará el resultado calculado.</p>
                            <p style={{ margin: 0 }}>Ejemplo: Base = <strong>1000</strong> → usuario escribe <strong>20%</strong> → se muestra <strong>20% de 1000 = 200</strong></p>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* 🧮 UI DE FÓRMULA: Solo si el tipo es 'formula' o 'calculated' */}
                    {(column.type === "formula" || column.type === "calculated") && (
                      <div style={{ 
                        width: '100%',
                        marginTop: '25px',
                        marginBottom: '15px'
                      }}>
                        <div style={{ 
                          background: 'linear-gradient(135deg, #fef9c3, #fef08a)', 
                          padding: '20px', 
                          borderRadius: '12px',
                          border: '2px solid #eab308',
                          boxShadow: '0 2px 8px rgba(234, 179, 8, 0.15)'
                        }}>
                          <label style={{ 
                            color: '#854d0e', 
                            fontWeight: '600',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            marginBottom: '12px',
                            fontSize: '15px'
                          }}>
                            <span style={{ fontSize: '22px' }}>🧮</span>
                            Fórmula de Cálculo
                          </label>
                          <input 
                            type="text" 
                            value={column.formula || ""}
                            onChange={(e) => updateColumnInTable(elementIndex, colIndex, "formula", e.target.value)}
                            placeholder="Ej: [Peso Neto] * [Porcentaje] / 100"
                            style={{ 
                              width: '100%',
                              padding: '12px',
                              fontSize: '14px',
                              border: '2px solid #eab308',
                              borderRadius: '8px',
                              background: 'white',
                              boxSizing: 'border-box',
                              fontFamily: 'monospace'
                            }}
                          />
                          <div style={{ marginTop: '10px', fontSize: '12px', color: '#713f12' }}>
                            <p style={{ margin: '0 0 6px 0' }}>💡 <strong>Operaciones:</strong> <code>+</code>, <code>-</code>, <code>*</code>, <code>/</code>, y condicionales (ej. <code>_ROW_ == 0 ? 10 : 20</code>)</p>
                            <p style={{ margin: '0 0 6px 0' }}>📝 <strong>Variables Simples:</strong> Escribe el nombre entre corchetes. Ej: <code>[Peso Bruto] - [Peso Tara]</code></p>
                            <p style={{ margin: '0 0 6px 0' }}>📊 <strong>Otra fila:</strong> <code>[Columna[Nº fila]]</code>. Ej: <code>[Precio[1]] * [Cantidad[2]]</code></p>
                            <p style={{ margin: '0 0 6px 0' }}>🔢 <strong>Agregaciones Globales:</strong> Suma: <code>[Columna[*]]</code> | Máximo: <code>[Columna[max]]</code> | Mínimo: <code>[Columna[min]]</code></p>
                            <p style={{ margin: '0 0 6px 0' }}>📁 <strong>Paréntesis:</strong> <code>([Precio] * 2.5) - [Descuento]</code></p>
                            <p style={{ margin: '0 0 6px 0' }}>🐟 <strong>Conteo:</strong> <code>[Columna[count]]</code> cuenta cuántos valores hay</p>
                            <p style={{ margin: '0 0 6px 0' }}>📊 <strong>Porcentaje del total:</strong> <code>( [Columna] / [Columna[*]] ) * 100</code></p>
                            <p style={{ margin: '0 0 6px 0' }}>⚖️ <strong>Promedio ponderado / porcentaje ponderado:</strong> <code>PONDERADO(Columna; Peso)</code> — pesa cada fila según otra columna. Con un tercer valor <code>100</code> lo muestra en % si el dato es una fracción.</p>
                            <p style={{ margin: '0 0 0 0' }}>🧮 <strong>Promedio simple:</strong> <code>[Columna[*]] / [Columna[count]]</code></p>
                          </div>
                          <div style={{ 
                              marginTop: '12px',
                              padding: '10px',
                              background: 'white',
                              borderRadius: '8px',
                              border: '1px solid #fde68a'
                            }}>
                              <strong style={{ fontSize: '12px', color: '#854d0e' }}>🏷️ Columnas disponibles para usar en la fórmula:</strong>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
                                {(() => {
                                  const allCols = template.bodyElements.flatMap((el, ei) =>
                                    (el.columns || []).map((c, ci) => ({ c, ci, el, ei }))
                                  ).filter(({ ei, ci }) => !(ei === elementIndex && ci === colIndex));
                                  if (allCols.length === 0) return (
                                    <span style={{ fontSize: '12px', color: '#9ca3af', fontStyle: 'italic' }}>Agrega columnas a cualquier tabla para usarlas aquí</span>
                                  );
                                  return allCols.map(({ c, ci, el, ei }) => {
                                    const nombre = c.label || `Columna ${ci + 1}`;
                                    return (
                                      <span key={`${ei}-${ci}`} style={{
                                        background: c.type === 'formula' || c.type === 'calculated' ? '#ecfdf5' : '#fef9c3',
                                        border: `1px solid ${c.type === 'formula' || c.type === 'calculated' ? '#6ee7b7' : '#eab308'}`,
                                        borderRadius: '6px',
                                        padding: '3px 8px',
                                        fontSize: '11px',
                                        fontFamily: 'monospace',
                                        color: c.type === 'formula' || c.type === 'calculated' ? '#065f46' : '#854d0e',
                                        cursor: c.label ? 'pointer' : 'default',
                                        opacity: c.label ? 1 : 0.5,
                                        maxWidth: '160px',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                        display: 'inline-block',
                                        verticalAlign: 'middle',
                                        lineHeight: '1.4'
                                      }}
                                      onClick={() => {
                                        if (!c.label) return;
                                        const current = column.formula || '';
                                        updateColumnInTable(elementIndex, colIndex, "formula", current + (current ? ' + ' : '') + c.label);
                                      }}
                                      title={c.label ? (c.type === 'formula' || c.type === 'calculated' ? 'Columna de fórmula — clic para agregar' : 'Clic para agregar a la fórmula') : 'Sin nombre aún — ponle un nombre para usarla'}
                                      >
                                        {c.type === 'formula' || c.type === 'calculated' ? '🧮 ' : ''}{nombre}
                                      </span>
                                    );
                                  });
                                })()}
                              </div>
                            </div>
                        </div>
                      </div>
                    )}
                  </div>
                ))}

                {/* 🔗 FILAS PREDEFINIDAS CON COMBINACIÓN DE CELDAS */}
                <div style={{
                  marginTop: '20px',
                  padding: '16px',
                  background: 'linear-gradient(135deg, #eff6ff, #dbeafe)',
                  border: '2px solid #60a5fa',
                  borderRadius: '12px'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                    <strong style={{ color: '#1e40af', fontSize: '14px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      🔗 Filas Predefinidas (con combinación de celdas)
                    </strong>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        onClick={() => {
                          const existingRows = element.predefinedRows || [];
                          const newRowIndex = existingRows.length;
                          const newRow = {};
                          (element.columns || []).forEach(col => { newRow[col.label || 'col'] = ''; });
                          newRow._rowSpan = {};
                          newRow._hidden = {};
                          // Marcar como _hidden si alguna fila existente tiene rowSpan que cubre este índice
                          existingRows.forEach((existingRow, existingIdx) => {
                            Object.entries(existingRow._rowSpan || {}).forEach(([colKey, span]) => {
                              if (existingIdx + span > newRowIndex) {
                                newRow._hidden[colKey] = true;
                              }
                            });
                          });
                          const rows = [...existingRows, newRow];
                          updateBodyElement(elementIndex, 'predefinedRows', rows);
                        }}
                        style={{
                          padding: '6px 12px', borderRadius: '6px', border: '1px solid #3b82f6',
                          background: '#3b82f6', color: 'white', cursor: 'pointer', fontSize: '0.85rem', fontWeight: 500
                        }}
                      >
                        + Agregar Fila
                      </button>
                      <button
                        onClick={() => {
                          if (element.predefinedRows?.length >= 2) {
                            updateBodyElement(elementIndex, 'defaultRows', element.predefinedRows.length);
                          }
                        }}
                        style={{
                          padding: '6px 12px', borderRadius: '6px', border: '1px solid #059669',
                          background: '#059669', color: 'white', cursor: 'pointer', fontSize: '0.85rem', fontWeight: 500
                        }}
                        title="Igualar filas por defecto al número de filas predefinidas"
                      >
                        📐 Sync Filas ({(element.predefinedRows || []).length})
                      </button>
                    </div>
                  </div>

                  {(element.predefinedRows || []).length === 0 ? (
                    <p style={{ color: '#6b7280', fontSize: '0.85rem', fontStyle: 'italic', margin: 0 }}>
                      Sin filas predefinidas. Agrega filas para definir contenido fijo y combinar celdas como en la imagen.
                    </p>
                  ) : (
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                        <thead>
                          <tr style={{ background: '#dbeafe' }}>
                            <th style={{ padding: '6px 8px', border: '1px solid #93c5fd', width: '40px' }}>#</th>
                            {(element.columns || []).map((col, ci) => (
                              <th key={ci} style={{ padding: '6px 8px', border: '1px solid #93c5fd' }}>
                                {col.label || `Col ${ci+1}`}
                              </th>
                            ))}
                            <th style={{ padding: '6px 8px', border: '1px solid #93c5fd', width: '80px' }}>Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(element.predefinedRows || []).map((pRow, ri) => (
                            <tr key={ri} style={{ background: ri % 2 === 0 ? 'white' : '#f0f7ff' }}>
                              <td style={{ padding: '4px 8px', border: '1px solid #bfdbfe', textAlign: 'center', fontWeight: 600, color: '#6b7280' }}>{ri + 1}</td>
                              {(element.columns || []).map((col, ci) => {
                                const colKey = col.label || `col_${ci}`;
                                const isHidden = pRow._hidden?.[colKey];
                                if (isHidden) return null;
                                const span = pRow._rowSpan?.[colKey] || 1;
                                return (
                                  <td key={ci} rowSpan={span} style={{ padding: '4px', border: '1px solid #bfdbfe', verticalAlign: 'top' }}>
                                    <input
                                      type="text"
                                      value={pRow[colKey] || ''}
                                      onChange={(e) => {
                                        const rows = [...(element.predefinedRows || [])];
                                        rows[ri] = { ...rows[ri], [colKey]: e.target.value };
                                        updateBodyElement(elementIndex, 'predefinedRows', rows);
                                      }}
                                      placeholder="Texto fijo..."
                                      style={{
                                        width: '100%', padding: '4px 6px', border: '1px solid #d1d5db',
                                        borderRadius: '4px', fontSize: '0.85rem', boxSizing: 'border-box'
                                      }}
                                    />
                                    <div style={{ display: 'flex', gap: '4px', marginTop: '4px', flexWrap: 'wrap' }}>
                                      <button
                                        onClick={() => {
                                          const maxSpan = (element.predefinedRows || []).length - ri;
                                          const currentSpan = pRow._rowSpan?.[colKey] || 1;
                                          const newSpan = currentSpan < maxSpan ? currentSpan + 1 : 1;
                                          const rows = [...(element.predefinedRows || [])].map((r, idx) => ({...r, _rowSpan: {...(r._rowSpan || {})}, _hidden: {...(r._hidden || {})}}));
                                          rows.forEach((r, idx) => { if (idx > ri) r._hidden[colKey] = false; });
                                          rows[ri]._rowSpan[colKey] = newSpan;
                                          for (let s = 1; s < newSpan; s++) {
                                            if (rows[ri + s]) rows[ri + s]._hidden[colKey] = true;
                                          }
                                          updateBodyElement(elementIndex, 'predefinedRows', rows);
                                        }}
                                        style={{
                                          padding: '2px 6px', borderRadius: '4px', border: '1px solid #8b5cf6',
                                          background: (pRow._rowSpan?.[colKey] || 1) > 1 ? '#8b5cf6' : '#f5f3ff',
                                          color: (pRow._rowSpan?.[colKey] || 1) > 1 ? 'white' : '#6d28d9',
                                          cursor: 'pointer', fontSize: '0.75rem', fontWeight: 500
                                        }}
                                        title={`Combinar filas hacia abajo (actual: ${pRow._rowSpan?.[colKey] || 1} filas)`}
                                      >
                                        🔗 {pRow._rowSpan?.[colKey] || 1}
                                      </button>
                                      {(pRow._rowSpan?.[colKey] || 1) > 1 && (
                                        <button
                                          onClick={() => {
                                            const currentSpan = pRow._rowSpan?.[colKey] || 1;
                                            const rows = [...(element.predefinedRows || [])].map((r) => ({...r, _rowSpan: {...(r._rowSpan || {})}, _hidden: {...(r._hidden || {})}}));
                                            for (let s = 1; s < currentSpan; s++) {
                                              if (rows[ri + s]) rows[ri + s]._hidden[colKey] = false;
                                            }
                                            rows[ri]._rowSpan[colKey] = 1;
                                            updateBodyElement(elementIndex, 'predefinedRows', rows);
                                          }}
                                          style={{
                                            padding: '2px 6px', borderRadius: '4px', border: '1px solid #dc2626',
                                            background: '#fee2e2', color: '#dc2626',
                                            cursor: 'pointer', fontSize: '0.75rem', fontWeight: 600
                                          }}
                                          title="Desunir / separar filas fusionadas"
                                        >
                                          ✕ Desunir
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                );
                              })}
                              <td style={{ padding: '4px', border: '1px solid #bfdbfe', textAlign: 'center' }}>
                                <button
                                  onClick={() => {
                                    const rows = (element.predefinedRows || []).filter((_, idx) => idx !== ri);
                                    // Recalculate hidden/span after deletion
                                    rows.forEach(r => {
                                      Object.keys(r._rowSpan || {}).forEach(key => {
                                        if (r._rowSpan[key] > 1) {
                                          const rowIdx = rows.indexOf(r);
                                          const maxSpan = rows.length - rowIdx;
                                          if (r._rowSpan[key] > maxSpan) r._rowSpan[key] = maxSpan;
                                          for (let s = 1; s < r._rowSpan[key]; s++) {
                                            if (rows[rowIdx + s]) rows[rowIdx + s]._hidden[key] = true;
                                          }
                                        }
                                      });
                                    });
                                    updateBodyElement(elementIndex, 'predefinedRows', rows);
                                  }}
                                  style={{
                                    background: '#fee2e2', border: '1px solid #fca5a5', borderRadius: '4px',
                                    padding: '2px 8px', cursor: 'pointer', color: '#dc2626', fontSize: '0.8rem'
                                  }}
                                >
                                  🗑️
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <p style={{ color: '#6b7280', fontSize: '0.78rem', marginTop: '8px', margin: '8px 0 0' }}>
                        💡 Escribe texto fijo en cada celda. Usa <strong>🔗</strong> para fusionar celdas hacia abajo; el número indica cuántas filas cubre. Usa <strong>✕ Desunir</strong> para separar celdas ya fusionadas.
                      </p>
                    </div>
                  )}
                </div>

              </div>
            )}
          </div>
        ))}
      </div>

      <div className="form-section">
        <div className="section-header">
          <h2>Firmas</h2>
          <button onClick={addFirma} className="btn-add">+ Agregar Firma</button>
        </div>
        {template.firmas.map((firma, index) => (
          <div key={index} className="field-item">
            <div className="field-grid">
              <div className="form-group">
                <label>Puesto *</label>
                <input 
                  type="text" 
                  value={firma.puesto} 
                  onChange={(e) => updateFirma(index, "puesto", e.target.value)} 
                  placeholder="Ej: Supervisor de Calidad"
                />
                
                {/* ✅ Selector desde API de Signatures - SOLO para ayudar a llenar */}
                {puestosDisponibles.length > 0 && (
                  <div style={{ marginTop: '8px' }}>
                    <select 
                      onChange={(e) => {
                        if (e.target.value) {
                          const selected = puestosDisponibles.find(p => 
                            p.puesto === e.target.value
                          );
                          if (selected) {
                            updateFirma(index, "puesto", selected.puesto);
                            if (selected.nombreCompleto) {
                              updateFirma(index, "nombreCompleto", selected.nombreCompleto);
                            }
                          }
                          e.target.value = ""; // Resetear selector
                        }
                      }}
                      style={{
                        width: '100%',
                        padding: '8px',
                        border: '1px solid #3b82f6',
                        borderRadius: '4px',
                        fontSize: '13px',
                        background: '#eff6ff',
                        color: '#1e40af'
                      }}
                    >
                      <option value="">💡 O selecciona de puestos existentes...</option>
                      {puestosDisponibles.map((p, i) => (
                        <option key={`puesto-${i}-${p.puesto}`} value={p.puesto}>
                          {p.puesto}{p.nombreCompleto ? ` - ${p.nombreCompleto}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* --- NOMBRE DEL FIRMANTE - Selector con autocompletado --- */}
              <div className="form-group">
                <label>👤 Nombre del Firmante</label>
                {(() => {
                  const firmasCatalogo = catalogoFirmas.map(f => ({
                    id: `cat-${f.id || f.catalogoFirmaId}`,
                    nombreCompleto: f.nombreCompleto || f.nombre,
                    email: f.email || '',
                    rol: 'Catálogo de Firmas',
                    nombreEmpresa: f.empresa || '',
                    userName: f.nombreCompleto || f.nombre
                  }));
                  const seen = new Set();
                  const uniqueUsers = [...allUsers, ...firmasCatalogo].filter(u => {
                    const key = u.nombreCompleto?.toLowerCase();
                    if (!key || seen.has(key)) return false;
                    seen.add(key);
                    return true;
                  });
                  return (
                    <UserSelector
                      users={uniqueUsers}
                      value={firma.nombreCompleto || ''}
                      onChange={(nombre) => updateFirma(index, "nombreCompleto", nombre)}
                      placeholder="Buscar o escribir nombre del firmante..."
                      puesto={firma.puesto}
                    />
                  );
                })()}
                {firma.nombreCompleto && (
                  <small style={{ color: '#16a34a', marginTop: '4px', display: 'block' }}>✅ Firmante asignado: {firma.nombreCompleto}</small>
                )}
              </div>

              {/* 👥 REEMPLAZOS - Para cada firma */}
              {true && (
                <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                  <label style={{ fontWeight: '600', color: '#7c3aed', marginBottom: '8px', display: 'block' }}>
                    👥 Reemplazos (personas que pueden firmar en su ausencia)
                  </label>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {/* Tantos casilleros como reemplazos haya, mínimo 3.
                        Para agregar más está el botón de abajo: antes la lista
                        era [0,1,2,3,4] fija y no se podía pasar de cinco. */}
                    {Array.from(
                      { length: Math.max((firma.reemplazos || []).length, 3) },
                      (_, k) => k
                    ).map((rIdx) => {
                      const reemplazos = firma.reemplazos || [];
                      return (
                        <div key={`reemplazo-${index}-${rIdx}`} style={{ display: 'flex', gap: '8px', alignItems: 'flex-start' }}>
                          <span style={{ fontSize: '13px', color: '#6b7280', minWidth: '90px', paddingTop: '6px' }}>Reemplazo {rIdx + 1}:</span>
                          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {(() => {
                            const firmasCat = catalogoFirmas.map(f => ({
                              id: `cat-${f.id || f.catalogoFirmaId}`,
                              nombreCompleto: f.nombreCompleto || f.nombre,
                              email: f.email || '',
                              rol: 'Catálogo de Firmas',
                              nombreEmpresa: f.empresa || '',
                              userName: f.nombreCompleto || f.nombre
                            }));
                            const seen2 = new Set();
                            const uniqueUsers2 = [...allUsers, ...firmasCat].filter(u => {
                              const key2 = u.nombreCompleto?.toLowerCase();
                              if (!key2 || seen2.has(key2)) return false;
                              seen2.add(key2);
                              return true;
                            });
                            return (
                              <div style={{ flex: 1 }}>
                                <UserSelector
                                  users={uniqueUsers2}
                                  value={reemplazos[rIdx] || ''}
                                  onChange={(nombre) => {
                                    const newReemplazos = [...reemplazos];
                                    while (newReemplazos.length <= rIdx) newReemplazos.push('');
                                    newReemplazos[rIdx] = nombre;
                                    updateFirma(index, 'reemplazos', newReemplazos);
                                  }}
                                  placeholder={`Nombre del reemplazo ${rIdx + 1}...`}
                                  puesto={firma.puesto}
                                />
                              </div>
                            );
                          })()}
                          {/* Cargo del reemplazo */}
                          {reemplazos[rIdx] && (
                            <input
                              type="text"
                              placeholder={`Cargo de ${reemplazos[rIdx].split(' ')[0]}... (opcional)`}
                              value={(firma.cargoReemplazos || {})[reemplazos[rIdx].toLowerCase().trim()] || ''}
                              onChange={(e) => {
                                const newCargos = { ...(firma.cargoReemplazos || {}) };
                                const key = reemplazos[rIdx].toLowerCase().trim();
                                if (e.target.value) newCargos[key] = e.target.value;
                                else delete newCargos[key];
                                updateFirma(index, 'cargoReemplazos', newCargos);
                              }}
                              style={{ fontSize: '12px', padding: '3px 7px', border: '1px solid #c4b5fd', borderRadius: '4px', color: '#6b21a8', background: '#faf5ff' }}
                            />
                          )}
                          </div>
                          {reemplazos[rIdx] && (
                            <button
                              type="button"
                              onClick={() => {
                                // Se saca del array, no se deja en '': con la
                                // lista de largo dinámico un hueco en el medio
                                // correría los índices de los que siguen.
                                const newCargos = { ...(firma.cargoReemplazos || {}) };
                                delete newCargos[reemplazos[rIdx]?.toLowerCase().trim()];
                                updateFirma(index, 'cargoReemplazos', newCargos);
                                const newReemplazos = reemplazos.filter((_, k) => k !== rIdx);
                                updateFirma(index, 'reemplazos', newReemplazos);
                              }}
                              style={{ background: '#fee2e2', border: '1px solid #fca5a5', borderRadius: '4px', padding: '4px 8px', cursor: 'pointer', fontSize: '12px', color: '#dc2626', marginTop: '2px' }}
                              title="Quitar reemplazo"
                            >✕</button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => updateFirma(index, 'reemplazos', [...(firma.reemplazos || []), ''])}
                    style={{ marginTop: '8px', background: '#f5f3ff', border: '1px dashed #a78bfa', borderRadius: '6px', padding: '6px 14px', cursor: 'pointer', fontSize: '13px', color: '#6d28d9', fontWeight: 600 }}
                  >
                    ➕ Agregar otro reemplazo
                  </button>
                  <small style={{ color: '#6b7280', marginTop: '6px', display: 'block', fontSize: '0.75rem' }}>
                    Estas personas podrán firmar cuando el titular no esté disponible. No hay límite.
                  </small>
                </div>
              )}

              {/* 🔔 JEFES / SUPERIORES para alertas */}
              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label style={{ fontWeight: '600', color: '#dc2626', marginBottom: '8px', display: 'block' }}>
                  🔔 Jefes/Superiores (Alertas de escalamiento)
                </label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {Array.from(
                    { length: Math.max(
                      (Array.isArray(firma.jefeAlerta) ? firma.jefeAlerta : [firma.jefeAlerta].filter(Boolean)).length,
                      2
                    ) },
                    (_, k) => k
                  ).map((jIdx) => {
                    const jefes = Array.isArray(firma.jefeAlerta) ? firma.jefeAlerta : (firma.jefeAlerta ? [firma.jefeAlerta] : []);
                    return (
                      <div key={`jefe-${index}-${jIdx}`} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <span style={{ fontSize: '13px', color: '#6b7280', minWidth: '90px' }}>Jefe {jIdx + 1}:</span>
                        {(() => {
                          const firmasCat3 = catalogoFirmas.map(f => ({
                            id: `cat-${f.id || f.catalogoFirmaId}`,
                            nombreCompleto: f.nombreCompleto || f.nombre,
                            email: f.email || '',
                            rol: 'Catálogo de Firmas',
                            nombreEmpresa: f.empresa || '',
                            userName: f.nombreCompleto || f.nombre
                          }));
                          const seen3 = new Set();
                          const uniqueUsers3 = [...allUsers, ...firmasCat3].filter(u => {
                            const key3 = u.nombreCompleto?.toLowerCase();
                            if (!key3 || seen3.has(key3)) return false;
                            seen3.add(key3);
                            return true;
                          });
                          return (
                            <div style={{ flex: 1 }}>
                              <UserSelector
                                users={uniqueUsers3}
                                value={jefes[jIdx] || ''}
                                onChange={(nombre) => {
                                  const newJefes = [...jefes];
                                  while (newJefes.length <= jIdx) newJefes.push('');
                                  newJefes[jIdx] = nombre;
                                  updateFirma(index, 'jefeAlerta', newJefes);
                                }}
                                placeholder={`Jefe/superior ${jIdx + 1} para alertas...`}
                                puesto={firma.puesto}
                              />
                            </div>
                          );
                        })()}
                        {jefes[jIdx] && (
                          <button
                            type="button"
                            onClick={() => {
                              const newJefes = [...jefes];
                              newJefes[jIdx] = '';
                              updateFirma(index, 'jefeAlerta', newJefes);
                            }}
                            style={{ background: '#fee2e2', border: '1px solid #fca5a5', borderRadius: '4px', padding: '4px 8px', cursor: 'pointer', fontSize: '12px', color: '#dc2626' }}
                            title="Quitar jefe"
                          >✕</button>
                        )}
                      </div>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const actuales = Array.isArray(firma.jefeAlerta)
                      ? firma.jefeAlerta
                      : (firma.jefeAlerta ? [firma.jefeAlerta] : []);
                    updateFirma(index, 'jefeAlerta', [...actuales, '']);
                  }}
                  style={{ marginTop: '8px', background: '#fef2f2', border: '1px dashed #fca5a5', borderRadius: '6px', padding: '6px 14px', cursor: 'pointer', fontSize: '13px', color: '#b91c1c', fontWeight: 600 }}
                >
                  ➕ Agregar otro jefe
                </button>
                {(() => {
                  const jefes = Array.isArray(firma.jefeAlerta) ? firma.jefeAlerta : (firma.jefeAlerta ? [firma.jefeAlerta] : []);
                  const jefesActivos = jefes.filter(j => j && j.trim());
                  return jefesActivos.length > 0 ? (
                    <small style={{ color: '#dc2626', marginTop: '4px', display: 'block' }}>🔔 Alertas irán a: {jefesActivos.join(', ')}</small>
                  ) : null;
                })()}
                <small style={{ color: '#6b7280', marginTop: '2px', display: 'block', fontSize: '0.72rem' }}>
                  Si esta persona no firma en 24h, se enviará alerta a estos jefes + SGI.
                </small>
              </div>

              {/* ✅ Opciones de Captura Fecha y Hora */}
              <div className="form-group checkbox-group" style={{ display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                  <input 
                    type="checkbox" 
                    checked={firma.capturaFecha !== false} 
                    onChange={(e) => updateFirma(index, "capturaFecha", e.target.checked)}
                  />
                  📅 Captura Fecha
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                  <input 
                    type="checkbox" 
                    checked={firma.capturaHora !== false} 
                    onChange={(e) => updateFirma(index, "capturaHora", e.target.checked)}
                  />
                  🕐 Captura Hora
                </label>
              </div>

              <button onClick={() => removeFirma(index)} className="btn-remove" title="Eliminar firma">🗑️</button>
            </div>
          </div>
        ))}
        {template.firmas.length === 0 && <p className="empty-state">No hay firmas definidas.</p>}
      </div>

      <div className="form-actions">
        <button onClick={handleSaveTemplate} className="btn-primary btn-large">💾 Guardar Plantilla</button>
      </div>

      {/* ========== MODAL: VISTA PREVIA ========== */}
      {showPreview && (
        <div className="modal-overlay" onClick={() => setShowPreview(false)}>
          <div className="modal-preview" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header-preview">
              <div>
                <h2>👁️ Vista Previa del Formulario</h2>
                <p className="modal-subtitle-mh">{template.codigo || '—'} — {template.nombre || 'Sin nombre'} (v{template.version || '1'})</p>
              </div>
              <button className="modal-close-mh" onClick={() => setShowPreview(false)}>✕</button>
            </div>

            <div className="preview-content">
              {template.cuandoSeUsa && (
                <div className="preview-info-box">
                  <strong>¿Cuándo se usa?</strong> {template.cuandoSeUsa}
                </div>
              )}

              {/* Encabezado */}
              {template.headerFields.length > 0 && (
                <div className="preview-section">
                  <h3>📝 Encabezado</h3>
                  <table className="preview-table">
                    <tbody>
                      {template.headerFields.map((f, i) => (
                        <tr key={i}>
                          <td className="preview-label">{f.label || 'Campo'}</td>
                          <td className="preview-value">
                            {f.type === 'select' ? (
                              <select disabled><option>— Seleccionar —</option>{(f.options || []).map((o, j) => <option key={j}>{o}</option>)}</select>
                            ) : f.type === 'date' ? (
                              <input type="date" disabled />
                            ) : f.type === 'time' ? (
                              <input type="time" disabled />
                            ) : f.type === 'textarea' ? (
                              <textarea disabled placeholder={f.label} rows={2} />
                            ) : (
                              <input type={f.type || 'text'} disabled placeholder={f.label} />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Cuerpo */}
              {template.bodyElements.map((el, idx) => (
                <div key={idx} className="preview-section">
                  <h3>{el.type === 'table' ? '📊' : '📝'} {el.title || 'Sección'}</h3>

                  {el.type === 'table' && (
                    <div className="preview-table-wrapper">
                      <table className="preview-table preview-table-body">
                        <thead>
                          <tr>{(el.columns || []).map((c, ci) => <th key={ci}>{c.label || `Col ${ci + 1}`}</th>)}</tr>
                        </thead>
                        <tbody>
                          {[0, 1, 2].map(rowIdx => (
                            <tr key={rowIdx}>
                              {(el.columns || []).map((c, ci) => (
                                <td key={ci}>
                                  {c.type === 'select' ? (
                                    <select disabled style={{ width: '100%' }}><option>—</option>{(c.options || []).map((o, j) => <option key={j}>{o}</option>)}</select>
                                  ) : (
                                    <input type={c.type || 'text'} disabled placeholder="..." style={{ width: '100%' }} />
                                  )}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {el.type === 'section' && (
                    <table className="preview-table">
                      <tbody>
                        {(el.fields || []).map((f, fi) => (
                          <tr key={fi}>
                            <td className="preview-label">{f.label || 'Campo'}</td>
                            <td className="preview-value"><input type={f.type || 'text'} disabled placeholder={f.label} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}

                  {el.type === 'observaciones' && (
                    <textarea disabled placeholder="Observaciones..." rows={3} style={{ width: '100%' }} />
                  )}
                </div>
              ))}

              {/* Firmas */}
              {template.firmas.length > 0 && (
                <div className="preview-section">
                  <h3>✍️ Firmas</h3>
                  <div className="preview-firmas">
                    {template.firmas.map((f, i) => (
                      <div key={i} className="preview-firma-box">
                        <div className="preview-firma-area">Firma</div>
                        <div className="preview-firma-puesto">{f.puesto || 'Cargo'}</div>
                        <div className="preview-firma-fields">
                          <span>Nombre: ____________</span>
                          <span>Fecha: __/__/____</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {template.headerFields.length === 0 && template.bodyElements.length === 0 && template.firmas.length === 0 && (
                <div style={{ textAlign: 'center', padding: '40px', color: '#6b7280' }}>
                  <p>📋 No hay campos definidos aún.</p>
                  <p style={{ fontSize: '0.85rem' }}>Agrega campos de encabezado, secciones o tablas para verlos aquí.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default CreateTemplate