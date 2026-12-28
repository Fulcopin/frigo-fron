import { useDocsPermissions } from '../services/docsPermissions';
"use client"
import { docsFetch as fetch } from '../services/docsPermissions';

import { useState, useEffect } from "react"
import { useParams, useNavigate } from "react-router-dom"
import FormHeader from "../components/FormHeader"
import SignatureUploader from "../components/SignatureUploader"
import TextoEnriquecido from "../components/TextoEnriquecido"
import UserSelector from "../components/UserSelector"
import { CLOUDINARY_CONFIG } from "../config/cloudinary.config"
import CampoImagen from "../components/CampoImagen"
import { fetchUsers, filterUsersByPuesto } from "../services/userService"
import authService from "../services/authService"
import "./FillForm.css" // Reutilizamos los estilos de FillForm
import { loadFormForEdit, updateFilledForm, autosaveForm } from "../utils/filledFormsUtils"
import { registrarAvisosConfigurados } from "../utils/avisosFormulario"
import { validarHorariosFormulario } from "../utils/validarHorarios"
import { revisarCoherenciaHoraria } from "../utils/coherenciaHoraria"
import FirmaCelda from "../components/FirmaCelda"
import UsuarioAutocomplete from "../components/UsuarioAutocomplete"
import { usaBusquedaUsuario } from "../utils/busquedaUsuario"
import { recalcularFormulasBodyData, recalcularFilas } from "../utils/recalcularFormulas"
import { API_BASE_URL, API_EXTERNAL_BASE_URL } from "../apiConfig"
import ProductoAutocomplete from "../components/ProductoAutocomplete"
import { modoBusquedaProducto, destinoColumnaProducto } from "../utils/busquedaProducto"
import ComparacionCritica from "../components/ComparacionCritica"
import { advertenciasDe } from "../utils/comparacionCritica"
import {
  cargarUmbralBloqueo,
  estaBloqueadoParaFirma,
  mensajeBloqueoFirma,
  UMBRAL_BLOQUEO_POR_DEFECTO,
} from "../utils/bloqueoFirma"

// Configuración para autoguardado
const AUTOSAVE_INTERVAL = 30000; // 30 segundos
const AUTOSAVE_KEY_PREFIX = 'autosave_edit_form_';

// ── Saneamiento de datos guardados ─────────────────────────────────────
// Un arreglo con huecos se guarda en JSON como null. Una fila null hacía
// reventar toda la pantalla (Object.keys(null) / row._apiCabId) y aparecía
// el "Oops! Algo salió mal" en cada recarga.
const esObjetoPlano = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sanearFilas = (rows) =>
  Array.isArray(rows) ? rows.filter(esObjetoPlano) : rows;
const sanearBodyData = (bodyData) =>
  Array.isArray(bodyData)
    ? bodyData.map(item => {
        if (!(esObjetoPlano(item) && Array.isArray(item.rows))) return item;
        const filas = sanearFilas(item.rows);
        // "rows" y "data" tienen que ser la MISMA lista (ver bodyDataParaGuardar).
        return { ...item, rows: filas, data: filas };
      })
    : [];

/**
 * ⚠️ Cuerpo listo para guardar: en cada tabla "data" = "rows".
 * Esta pantalla edita "rows"; PDF, Excel, reportes y el backend leen "data".
 * Si quedaban distintos, las filas agregadas aquí no salían en los reportes y
 * las quitadas seguían apareciendo: parecía que el sistema borraba datos.
 */
const bodyDataParaGuardar = (bodyData) =>
  (Array.isArray(bodyData) ? bodyData : []).map(item =>
    (esObjetoPlano(item) && Array.isArray(item.rows))
      ? { ...item, rows: item.rows, data: item.rows }
      : item);
/** Texto seguro para .trim()/.toUpperCase(): los ids y etiquetas pueden venir como número. */
const txt = (v) => (v === null || v === undefined ? '' : String(v));

function EditFilledForm() {
  const { id } = useParams(); // ID del formulario llenado
  const navigate = useNavigate();
  const currentUser = authService.getCurrentUser();
  const { puede } = useDocsPermissions();
  const isAdmin = puede('firmas.corregir');
  
  const [template, setTemplate] = useState(null);
  const [filledForm, setFilledForm] = useState(null);
  const [formData, setFormData] = useState({
    headerData: {},
    bodyData: [],
    firmasData: {},
    observaciones: ""
  });
  const [formCreatedAt, setFormCreatedAt] = useState(null); // ✅ Fecha de creación del formulario
  // 🔒 Umbral de horas para bloqueo de firma (lo configura el admin en Gestión de Alertas).
  const [lockThreshold, setLockThreshold] = useState(UMBRAL_BLOQUEO_POR_DEFECTO);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showSuccess, setShowSuccess] = useState(false);
  // ⚖️ Revisión de datos críticos antes de guardar (materia prima vs PT, etc.)
  const [revision, setRevision] = useState(null);
  // ⚖️ Consulta libre: comparar sin guardar (botón "Comparar datos").
  const [consultaCritica, setConsultaCritica] = useState(false);
  
  // Estados para autoguardado
  const [autoSaveStatus, setAutoSaveStatus] = useState('') // 'saving', 'saved', 'error'
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [globalUseProductApi, setGlobalUseProductApi] = useState(true); // 🌐 Toggle para activar/desactivar la API de productos

  // Estados para usuarios y firmas
  const [allUsers, setAllUsers] = useState([]);
  const [catalogoFirmas, setCatalogoFirmas] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [usersError, setUsersError] = useState(null);
  const [apiToken, setApiToken] = useState(null);

  // 🔍 Búsqueda de otros formularios para navegar mientras se edita
  const [showFormSearch, setShowFormSearch] = useState(false);
  const [allForms, setAllForms] = useState([]);
  const [formSearchText, setFormSearchText] = useState('');
  const [loadingFormSearch, setLoadingFormSearch] = useState(false);

  // 🔓 Filas desbloqueadas manualmente para edición: { [elementIndex]: Set<rowIndex> }
  const [unlockedRows, setUnlockedRows] = useState({});

  const toggleRowLock = (elementIndex, rowIndex) => {
    setUnlockedRows(prev => {
      const set = new Set(prev[elementIndex] || []);
      if (set.has(rowIndex)) set.delete(rowIndex); else set.add(rowIndex);
      return { ...prev, [elementIndex]: set };
    });
  };

  // 🔐 Obtener token de autenticación para la API externa
  const ensureApiToken = async () => {
    if (apiToken) {
      return apiToken;
    }
    
    console.log('🔐 Autenticando con API externa...');
    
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
      
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Error ${response.status}: ${errorText || 'Credenciales inválidas'}`);
      }
      
      const data = await response.json();
      
      if (!data.token) {
        throw new Error('La respuesta de autenticación no contiene un token');
      }
      
      console.log('✅ Token de API obtenido correctamente');
      setApiToken(data.token);
      return data.token;
    } catch (err) {
      console.error('❌ Error de autenticación:', err);
      return null;
    }
  };

  // Cargar usuarios para el selector de firmas (CON TOKEN)
  useEffect(() => {
    const loadUsers = async () => {
      try {
        setLoadingUsers(true);
        
        // 🔐 Obtener token primero
        const token = await ensureApiToken();
        if (!token) {
          throw new Error('No se pudo obtener token de autenticación');
        }
        
        const users = await fetchUsers(token);
        setAllUsers(users);
        console.log(`✅ ${users.length} usuarios cargados en EditFilledForm`);
      } catch (err) {
        console.warn('⚠️ No se pudieron cargar usuarios:', err);
        setUsersError('No se pudieron cargar');
      } finally {
        setLoadingUsers(false);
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
          console.log(`📋 ${firmasArray.length} firmas del catálogo cargadas en EditFilledForm`);
        }
      } catch (err) {
        console.warn('⚠️ No se pudo cargar catálogo de firmas:', err);
      }
    };
    loadCatalogo();
  }, []);

  // 🔒 Umbral de bloqueo por antigüedad
  useEffect(() => {
    cargarUmbralBloqueo(API_BASE_URL).then(setLockThreshold);
  }, []);

  // Cargar el formulario llenado existente
  useEffect(() => {
    // Resetear estado al cambiar de formulario
    setTemplate(null);
    setFilledForm(null);
    setFormData({ headerData: {}, bodyData: [], firmasData: {}, observaciones: "" });
    setError(null);
    setShowSuccess(false);
    setHasUnsavedChanges(false);
    setAutoSaveStatus('');

    const loadFilledForm = async () => {
      try {
        setLoading(true);
        console.log('🔄 Iniciando carga de formulario con ID:', id);
        
        // Usar la utilidad para cargar de forma segura
        const { formInfo, template, formData } = await loadFormForEdit(id);

        console.log('✅ Datos cargados exitosamente:', { formInfo, template, formData });
        
        setTemplate(template);
        setFilledForm(formInfo);
        setFormData({ ...formData, bodyData: sanearBodyData(formData.bodyData) });
        setFormCreatedAt(formInfo.createdAt); // ✅ Guardar fecha de creación
        
        console.log('📅 Formulario cargado - CreatedAt:', formInfo.createdAt);
        
        // 🔍 DEBUG: Verificar estructura de bodyData
        console.log('🔍 DEBUG - FormData cargado:', formData);
        console.log('🔍 DEBUG - BodyData estructura:', formData.bodyData);
        console.log('🔍 DEBUG - Template bodyElements:', template.bodyElements);
        
        // Verificar si bodyData tiene la estructura correcta
        if (formData.bodyData && Array.isArray(formData.bodyData)) {
          formData.bodyData.forEach((item, index) => {
            console.log(`🔍 DEBUG - BodyData[${index}]:`, item);
          });
        }

        // 🔧 CORRECCIÓN: Asegurar que bodyData tenga la estructura correcta para cada tabla
        const bodyDataGuardado = formData.bodyData ? [...formData.bodyData] : [];

        // ── EMPAREJAR POR ID, NO POR POSICIÓN ────────────────────────────
        //
        // Antes se hacía bodyDataCopy[index], asumiendo que la tabla N de la
        // plantilla se corresponde con el dato N del formulario. Deja de ser
        // cierto en cuanto alguien edita la plantilla: si se agrega, borra o
        // mueve una tabla, todo lo posterior queda corrido una posición.
        //
        // En el FOR-PD-05 eso hacía que la tabla de PRODUCCIÓN mostrara los
        // datos de MATERIA PRIMA —una sola fila, con otras columnas— y que las
        // columnas que sí tenían datos no aparecieran.
        //
        // El id de cada tabla no cambia al reordenar, así que es el vínculo
        // confiable. La posición queda de respaldo para los formularios viejos
        // que se guardaron sin id.
        const porId = new Map();
        bodyDataGuardado.forEach(d => {
          const id = d?.id != null ? String(d.id) : null;
          if (id && !porId.has(id)) porId.set(id, d);
        });
        const usados = new Set();
        const datosUsados = new Set();   // por referencia, para detectar huérfanos
        const idsPlantilla = new Set(
          (template.bodyElements || []).map(el => el?.id).filter(v => v != null).map(String)
        );

        const bodyDataCopy = (template.bodyElements || []).map((element, index) => {
          const id = element?.id != null ? String(element.id) : null;

          if (id && porId.has(id)) {
            usados.add(id);
            datosUsados.add(porId.get(id));
            return porId.get(id);
          }

          // Sin id coincidente: se cae a la posición, pero solo si ese dato no
          // fue reclamado ya por otra tabla vía id. Si no, se le estarían
          // asignando a dos tablas los mismos datos.
          const porPos = bodyDataGuardado[index];
          const idPos = porPos?.id != null ? String(porPos.id) : null;
          // Un dato cuyo id es de OTRA tabla de la plantilla no se toma por posición.
          if (porPos && !datosUsados.has(porPos) && (!idPos || !idsPlantilla.has(idPos))) {
            if (idPos) usados.add(idPos);
            datosUsados.add(porPos);
            return porPos;
          }

          return undefined;
        });

        // Si bodyData está vacío pero el template tiene tablas, inicializar
        if (template.bodyElements && template.bodyElements.length > 0) {
          template.bodyElements.forEach((element, index) => {
            if (element.type === 'table') {
              console.log(`🔧 Procesando tabla ${index}:`, element?.title, '| id', element?.id,
                          '→ datos id', bodyDataCopy[index]?.id ?? '(ninguno)');
              
              // Si no existe bodyData para este índice, crear estructura vacía
              if (!bodyDataCopy[index]) {
                console.log(`🔧 Creando estructura vacía para tabla ${index}`);
                bodyDataCopy[index] = { rows: [] };
              }
              // Si existe pero no tiene .rows, ajustar estructura
              else if (!bodyDataCopy[index].rows) {
                console.log(`🔧 Ajustando estructura para tabla ${index}:`, bodyDataCopy[index]);
                
                // CASO 1: Si es un array directo, envolver en .rows
                if (Array.isArray(bodyDataCopy[index])) {
                  console.log(`🔄 Caso 1: Array directo -> {rows: array}`);
                  bodyDataCopy[index] = { rows: bodyDataCopy[index] };
                }
                // CASO 2: Si es un objeto con formato legacy {id, type, data}
                else if (bodyDataCopy[index].data && Array.isArray(bodyDataCopy[index].data)) {
                  console.log(`🔄 Caso 2: Formato legacy con .data -> {rows: data}`);
                  const rootProps = {};
                  const oldData = bodyDataCopy[index];
                  if (oldData.hiddenFields) rootProps.hiddenFields = oldData.hiddenFields;
                  if (oldData.hiddenColumns) rootProps.hiddenColumns = oldData.hiddenColumns;
                  if (oldData._isHidden !== undefined) rootProps._isHidden = oldData._isHidden;
                  
                  bodyDataCopy[index] = { ...rootProps, rows: oldData.data };
                }
                // CASO 3: Si es un objeto que parece ser una fila directa, O es un array transformado a objeto por error
                else if (typeof bodyDataCopy[index] === 'object' && !Array.isArray(bodyDataCopy[index])) {
                  // Revisar si el objeto fue envenenado (índices numéricos como llaves)
                  const keys = Object.keys(bodyDataCopy[index]);
                  const hasNumericKeys = keys.some(k => !isNaN(parseInt(k)) && k === String(parseInt(k)));
                  
                  if (hasNumericKeys) {
                    console.log(`🔄 Caso 3.5: Arreglo convertido en objeto detectado -> {rows: array}`);
                    const extractedRows = [];
                    keys.forEach(k => {
                      if (!isNaN(parseInt(k)) && k === String(parseInt(k))) {
                        extractedRows[parseInt(k)] = bodyDataCopy[index][k];
                      }
                    });
                    
                    const rootProps = {};
                    const oldData = bodyDataCopy[index];
                    if (oldData.hiddenFields) rootProps.hiddenFields = oldData.hiddenFields;
                    if (oldData.hiddenColumns) rootProps.hiddenColumns = oldData.hiddenColumns;
                    if (oldData._isHidden !== undefined) rootProps._isHidden = oldData._isHidden;
                    
                    bodyDataCopy[index] = { 
                      ...rootProps,
                      rows: extractedRows.filter(Boolean)
                    };
                  } else {
                    console.log(`🔄 Caso 3: Objeto directo -> {rows: [objeto]}`);
                    const rootProps = {};
                    const rowData = { ...bodyDataCopy[index] };
                    
                    if (rowData.hiddenFields !== undefined) { rootProps.hiddenFields = rowData.hiddenFields; delete rowData.hiddenFields; }
                    if (rowData.hiddenColumns !== undefined) { rootProps.hiddenColumns = rowData.hiddenColumns; delete rowData.hiddenColumns; }
                    if (rowData._isHidden !== undefined) { rootProps._isHidden = rowData._isHidden; delete rowData._isHidden; }
                    if (rowData.id !== undefined) { rootProps.id = rowData.id; delete rowData.id; }
                    
                    bodyDataCopy[index] = { ...rootProps, rows: [rowData] };
                  }
                }
                // CASO 4: Fallback
                else {
                  console.log(`🔄 Caso 4: Fallback -> {rows: []}`);
                  bodyDataCopy[index] = { rows: [] };
                }
              }
              
              console.log(`✅ Tabla ${index} estructura final:`, bodyDataCopy[index]);
            }
          });
          
          // ⚠️ DATOS SIN TABLA EN ESTA VERSIÓN DE LA PLANTILLA
          // Si la plantilla que llegó (versión vigente por fecha) no tiene una
          // tabla que el formulario sí tiene —ej. Control de Personal agregado
          // después—, antes esos datos se descartaban y AL GUARDAR SE BORRABAN
          // de la base. Se conservan al final: la pantalla no los muestra
          // (recorre solo la plantilla) pero se guardan intactos.
          const huerfanos = bodyDataGuardado.filter(d => d != null && !datosUsados.has(d));
          if (huerfanos.length > 0) {
            console.warn(`⚠️ ${huerfanos.length} bloque(s) guardados no existen en esta versión de la plantilla; se conservan sin mostrarse:`,
              huerfanos.map(h => h?.id));
            bodyDataCopy.push(...huerfanos);
          }

          console.log('🔧 BodyData final inicializado:', bodyDataCopy);
          
          // Actualizar formData con la estructura corregida
          setFormData(prev => ({
            ...prev,
            bodyData: sanearBodyData(bodyDataCopy)
          }));
          
          // 🔧 TEMPORAL: Forzar creación de filas por defecto para debugging
          setTimeout(() => {
            console.log('🔧 Verificando filas después de inicialización...');
            setFormData(current => {
              const updated = [...current.bodyData];
              template.bodyElements.forEach((element, index) => {
                if (element.type === 'table' && (!updated[index] || !updated[index].rows || updated[index].rows.length === 0)) {
                  console.log(`🔧 Forzando fila por defecto para tabla ${index}`);
                  if (!updated[index]) updated[index] = { rows: [] };
                  if (!updated[index].rows) updated[index].rows = [];
                  
                  // Crear una fila con valores por defecto
                  const defaultRow = {};
                  element.columns?.forEach(col => {
                    defaultRow[col.label] = (col.type === 'number' || col.type === 'temperature') ? 0 : '';
                  });
                  updated[index].rows.push(defaultRow);
                }
              });
              console.log('🔧 FormData después de forzar filas:', updated);
              return { ...current, bodyData: updated };
            });
          }, 100);
        }

        // Recuperar autoguardado si existe
        const key = `${AUTOSAVE_KEY_PREFIX}${formInfo.formID}`;
        const saved = localStorage.getItem(key);
        if (saved) {
          try {
            const savedData = JSON.parse(saved);
            // ⚠️ Antes el autoguardado del navegador REEMPLAZABA los datos de la
            // base sin revisar nada. Si se guardó con otra versión de la
            // plantilla, o quedó corrupto (bodyData null, filas null), la
            // pantalla reventaba en cada recarga y parecía que el formulario se
            // había perdido. Ahora solo se usa si su estructura coincide con la
            // plantilla actual; si no, se descarta y quedan los datos de la base.
            const elementos = template.bodyElements || [];
            const bodyOk = Array.isArray(savedData?.bodyData)
              && savedData.bodyData.length >= elementos.length
              && elementos.every((el, i) =>
                   el?.type !== 'table' || Array.isArray(savedData.bodyData[i]?.rows));

            if (esObjetoPlano(savedData) && bodyOk) {
              console.log('🔄 Recuperando autoguardado:', savedData);
              setFormData(prev => ({
                ...prev,
                ...(esObjetoPlano(savedData.headerData) ? { headerData: savedData.headerData } : {}),
                bodyData: sanearBodyData(savedData.bodyData),
                ...(esObjetoPlano(savedData.firmasData) ? { firmasData: savedData.firmasData } : {}),
                ...(typeof savedData.observaciones === 'string' ? { observaciones: savedData.observaciones } : {}),
              }));
              setHasUnsavedChanges(true);
            } else {
              console.warn('⚠️ Autoguardado incompatible con la plantilla actual: se descarta', savedData);
              localStorage.removeItem(key);
            }
          } catch (e) {
            console.warn('⚠️ Autoguardado ilegible: se descarta', e);
            localStorage.removeItem(key);
          }
        }

      } catch (err) {
        console.error('❌ Error al cargar formulario:', err);
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    if (id) {
      loadFilledForm();
    }
  }, [id]);

  // Funciones para manejar cambios en los datos con autoguardado
  const updateHeaderData = (fieldLabel, value) => {
    setFormData(prev => ({
      ...prev,
      headerData: { ...prev.headerData, [fieldLabel]: value }
    }));
    setHasUnsavedChanges(true);
  };

  const addRowToTable = (elementIndex) => {
    setFormData(prev => {
      const newBodyData = [...prev.bodyData];
      if (!newBodyData[elementIndex]) {
        newBodyData[elementIndex] = { rows: [] };
      }
      if (!newBodyData[elementIndex].rows) {
        newBodyData[elementIndex].rows = [];
      }
      
      // Crear nueva fila con valores vacíos para cada columna
      const element = template.bodyElements[elementIndex];
      const newRow = {};
      for (const col of element.columns || []) {
        newRow[col.label] = "";
      }
      
      newBodyData[elementIndex].rows.push(newRow);
      return { ...prev, bodyData: newBodyData };
    });
    setHasUnsavedChanges(true);
  };

  const updateTableCell = (elementIndex, rowIndex, columnLabel, value, columnas = []) => {
    setFormData(prev => {
      const newBodyData = [...prev.bodyData];
      if (!esObjetoPlano(newBodyData[elementIndex])) newBodyData[elementIndex] = { rows: [] };
      if (!Array.isArray(newBodyData[elementIndex].rows)) newBodyData[elementIndex] = { ...newBodyData[elementIndex], rows: [] };
      if (!esObjetoPlano(newBodyData[elementIndex].rows[rowIndex])) newBodyData[elementIndex].rows[rowIndex] = {};

      const fila = newBodyData[elementIndex].rows[rowIndex];

      // Autocompletado bidireccional: al elegir en el buscador llega un objeto
      // con el producto entero, no un texto. Se escribe la celda tocada y su
      // pareja (código ↔ nombre). Sin esto la celda guardaría "[object Object]".
      if (value && typeof value === 'object' && value.isProductUpdate) {
        fila[columnLabel] = value.selectedValue;

        columnas.forEach((col, ci) => {
          const etiqueta = col?.label || col?.header || col?.name;
          if (!etiqueta) return;

          // La fila puede guardar la columna con sufijo ("PRODUCTO_col7"):
          // hay que escribir en la clave real o el valor no se ve.
          const clave = Object.prototype.hasOwnProperty.call(fila, etiqueta)
            ? etiqueta
            : Object.keys(fila).find(k => k === `${etiqueta}_col${ci}`) || etiqueta;

          const destino = destinoColumnaProducto(col, etiqueta);
          if (destino === 'codigo' && value.codigoErp !== undefined) {
            fila[clave] = value.codigoErp;
          } else if (destino === 'nombre' && value.nombreProducto !== undefined) {
            fila[clave] = value.nombreProducto;
          }
        });
      } else {
        fila[columnLabel] = value;
      }

      // 🧮 Las columnas de fórmula (ej. TOTAL Lbs NETAS) se actualizan al
      // cambiar sus datos; antes quedaban con el valor viejo.
      const columnasTabla = template?.bodyElements?.[elementIndex]?.columns;
      const { filas, cambios } = recalcularFilas(newBodyData[elementIndex].rows, columnasTabla);
      if (cambios > 0) {
        newBodyData[elementIndex] = { ...newBodyData[elementIndex], rows: filas, data: filas };
      }

      return { ...prev, bodyData: newBodyData };
    });
    setHasUnsavedChanges(true);
  };

  const removeTableRow = (elementIndex, rowIndex) => {
    setFormData(prev => {
      const newBodyData = [...prev.bodyData];
      if (newBodyData[elementIndex] && newBodyData[elementIndex].rows) {
        newBodyData[elementIndex].rows.splice(rowIndex, 1);
      }
      return { ...prev, bodyData: newBodyData };
    });
    setHasUnsavedChanges(true);
  };

  const updateSectionField = (elementIndex, fieldLabel, value) => {
    setFormData(prev => {
      const newBodyData = [...prev.bodyData];
      if (!newBodyData[elementIndex]) newBodyData[elementIndex] = { type: 'section', data: {} };
      // Section data is stored under .data (same format as FillForm)
      if (!newBodyData[elementIndex].data) newBodyData[elementIndex] = { ...newBodyData[elementIndex], data: {} };
      newBodyData[elementIndex] = {
        ...newBodyData[elementIndex],
        data: { ...newBodyData[elementIndex].data, [fieldLabel]: value }
      };
      return { ...prev, bodyData: newBodyData };
    });
    setHasUnsavedChanges(true);
  };

  const updateFirma = (puesto, field, value) => {
    setFormData(prev => ({
      ...prev,
      firmasData: { 
        ...prev.firmasData, 
        [puesto]: {
          ...(typeof prev.firmasData[puesto] === 'object' ? prev.firmasData[puesto] : {}),
          [field]: value
        }
      }
    }));
    setHasUnsavedChanges(true);
  };

  // 🔒 ¿El registro ya pasó el límite de horas para poder firmarse?
  // Solo frena la FIRMA: corregir los datos de un registro viejo se sigue pudiendo.
  // El unlocked36h que escribe el Administrador viaja dentro de headerData.
  const firmaBloqueadaPorAntiguedad = estaBloqueadoParaFirma(
    { createdAt: formCreatedAt, headerData: formData.headerData },
    lockThreshold
  );

  // Actualizar firma completa (con imagen desde SignatureUploader)
  const handleFirmaUpdate = (puesto, firmaData) => {
    if (firmaData.firma && firmaBloqueadaPorAntiguedad) {
      alert(mensajeBloqueoFirma(lockThreshold));
      return;
    }

    let updatedFirmaData = { ...firmaData };

    // 🔧 FIX: Auto-capturar fecha y hora al firmar (antes no se capturaba)
    if (firmaData.firma) {
      const ahora = new Date();
      const fechaActual = ahora.getFullYear() + '-' + String(ahora.getMonth() + 1).padStart(2, '0') + '-' + String(ahora.getDate()).padStart(2, '0');
      const horaActual = String(ahora.getHours()).padStart(2, '0') + ':' + String(ahora.getMinutes()).padStart(2, '0');
      updatedFirmaData = {
        ...firmaData,
        fecha: fechaActual,
        hora: horaActual,
        fechaHoraCapturada: true
      };
      console.log(`📅 ✅ CAPTURA AUTOMÁTICA en EditFilledForm para ${puesto}: fecha=${fechaActual}, hora=${horaActual}`);
    }
    
    setFormData(prev => ({
      ...prev,
      firmasData: { ...prev.firmasData, [puesto]: updatedFirmaData }
    }));
    setHasUnsavedChanges(true);
  };

  const updateObservaciones = (value) => {
    setFormData(prev => ({ ...prev, observaciones: value }));
    setHasUnsavedChanges(true);
  };

  /**
   * 📝 Bloque "Observaciones" de la plantilla (tipo "observaciones").
   * Llenar formulario y Ver Formularios guardan y leen el texto en
   * bodyData[i].data.texto; esta pantalla no dibujaba ese bloque y el texto no
   * se podía corregir.
   */
  const textoObservacionBloque = (elementIndex) => {
    const d = formData.bodyData?.[elementIndex];
    if (!esObjetoPlano(d)) return '';
    const t = d.data?.texto ?? d.texto ?? d.value ?? '';
    return typeof t === 'string' ? t : txt(t);
  };

  const updateObservacionBloque = (elementIndex, texto) => {
    setFormData(prev => {
      const bodyData = Array.isArray(prev.bodyData) ? [...prev.bodyData] : [];
      const actual = esObjetoPlano(bodyData[elementIndex]) ? bodyData[elementIndex] : {};
      const elemento = template?.bodyElements?.[elementIndex];
      bodyData[elementIndex] = {
        ...actual,
        id: actual.id ?? elemento?.id,
        type: 'observaciones',
        data: { ...(esObjetoPlano(actual.data) ? actual.data : {}), texto },
      };
      return { ...prev, bodyData };
    });
    setHasUnsavedChanges(true);
  };

  const tieneBloqueObservaciones = (template?.bodyElements || []).some(el => el?.type === 'observaciones');

  // Funciones de autoguardado
  const saveToLocalStorage = () => {
    if (!filledForm) return;
    
    const autosaveData = {
      ...formData,
      timestamp: new Date().toISOString()
    };
    
    const key = `${AUTOSAVE_KEY_PREFIX}${filledForm.formID}`;
    localStorage.setItem(key, JSON.stringify(autosaveData));
    setAutoSaveStatus('saved');
    setTimeout(() => setAutoSaveStatus(''), 2000);
  };

  // Effect para autoguardado automático
  useEffect(() => {
    if (!filledForm || !hasUnsavedChanges) return;

    const autoSaveInterval = setInterval(() => {
      setAutoSaveStatus('saving');
      saveToLocalStorage();
    }, AUTOSAVE_INTERVAL);

    return () => clearInterval(autoSaveInterval);
  }, [filledForm, hasUnsavedChanges, formData]);

  // Función para guardar los cambios
  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);

    console.log('💾 Guardando formulario con datos:', formData);
    console.log('💾 TemplateID:', filledForm.templateID);

    // 🧮 Fórmulas al día y ⏱️ horarios válidos antes de enviar.
    const { bodyData: bodyCalculado } = recalcularFormulasBodyData(
      bodyDataParaGuardar(formData.bodyData), template?.bodyElements);
    const horarios = validarHorariosFormulario(bodyCalculado, template?.bodyElements);
    if (!horarios.esValido) {
      setError(horarios.mensaje);
      alert(horarios.mensaje);
      return;
    }

    // ⏰ Mismo aviso que al llenar: horas que todavía no ocurrieron.
    const coherencia = revisarCoherenciaHoraria({
      headerData: formData.headerData,
      bodyData: bodyCalculado,
      bodyElements: template?.bodyElements,
    });
    if (coherencia.hayAvisos && !window.confirm(coherencia.mensaje)) return;

    const updateData = {
      templateID: filledForm.templateID,
      headerData: formData.headerData,
      bodyData: bodyDataParaGuardar(bodyCalculado),
      firmasData: formData.firmasData,
      observaciones: formData.observaciones
    };

    // ⚖️ Si alguna regla de datos críticos no se cumple, se avisa antes de
    // guardar (solo advertencia). Si todo cuadra, se guarda directo.
    const avisos = advertenciasDe(
      template?.codigo, updateData.bodyData, template?.bodyElements);

    if (avisos.length > 0) {
      setRevision({ updateData });
      return;
    }

    ejecutarGuardado(updateData);
  };

  // Guardado real, una vez revisada la comparación.
  const ejecutarGuardado = async (updateData) => {
    setRevision(null);
    console.log('💾 Datos a enviar:', updateData);

    try {
      // Usar la utilidad para actualizar
      const result = await updateFilledForm(id, updateData);

      // Limpiar autoguardado después de guardar exitosamente
      const key = `${AUTOSAVE_KEY_PREFIX}${filledForm.formID}`;
      localStorage.removeItem(key);
      setHasUnsavedChanges(false);

      setShowSuccess(true);
      setTimeout(() => {
        navigate('/view-forms');
      }, 3000);

      console.log('✅ Formulario actualizado:', result);

      // ⚠️ Avisos configurados en la plantilla (opción / umbral). Antes solo
      // los registraba Llenar Formulario: al EDITAR un formulario existente
      // no se creaba ninguna alerta (por eso editar con 6 no salía).
      registrarAvisosConfigurados({
        apiBase: API_BASE_URL,
        template,
        headerData: updateData.headerData,
        bodyData: updateData.bodyData,
        formId: filledForm.formID || id,
      }).catch(() => {});

    } catch (err) {
      console.error('❌ Error al actualizar:', err);
      setError(`No se pudo actualizar el formulario: ${err.message}`);
    }
  };

  const handleCancel = () => {
    navigate('/view-forms');
  };

  // 🔍 Buscador para saltar a otro registro sin salir de la edición.
  // La búsqueda la hace el servidor: bajarse todos los formularios al navegador
  // para filtrarlos acá se volvió inusable con la cantidad de registros que hay.
  const buscarFormularios = async (texto) => {
    setLoadingFormSearch(true);
    try {
      const q = texto.trim() ? `?q=${encodeURIComponent(texto.trim())}` : '';
      const res = await fetch(`${API_BASE_URL}/FilledForms/buscar${q}`);
      if (!res.ok) throw new Error(`Error ${res.status}`);
      const data = await res.json();
      setAllForms(Array.isArray(data) ? data : data.$values || []);
    } catch (e) {
      console.error('Error buscando formularios:', e);
      setAllForms([]);
    } finally {
      setLoadingFormSearch(false);
    }
  };

  const handleOpenFormSearch = () => {
    if (showFormSearch) {
      setShowFormSearch(false);
      return;
    }
    setShowFormSearch(true);
    setFormSearchText('');
    buscarFormularios('');   // arranca mostrando los últimos
  };

  // Se busca mientras se escribe, esperando a que la persona pare de tipear
  // para no disparar una consulta por cada tecla.
  useEffect(() => {
    if (!showFormSearch) return;
    const t = setTimeout(() => buscarFormularios(formSearchText), 350);
    return () => clearTimeout(t);
  }, [formSearchText, showFormSearch]);

  // El servidor ya devuelve filtrado y ordenado por fecha; acá solo se suben
  // los del mismo código que el que se está editando, que es lo más probable
  // que se esté buscando.
  const filteredSearchForms = [...allForms].sort((a, b) => {
    const mismoA = (a.codigo || '') === (template?.codigo || '') ? 0 : 1;
    const mismoB = (b.codigo || '') === (template?.codigo || '') ? 0 : 1;
    return mismoA - mismoB;
  });

  // Renderizar campo según su tipo
  const renderField = (field, value, onChange, disabled = false, rowIndex = null) => {
    // 👤 Búsqueda de personas (misma regla que al llenar).
    if (usaBusquedaUsuario(field)) {
      return (
        <UsuarioAutocomplete
          value={value || ''}
          onChange={onChange}
          origen={field.busquedaUsuario}
          disabled={disabled || !!field.readonly}
          placeholder="Buscar persona…"
          className={rowIndex !== null && rowIndex !== undefined ? 'table-input-expandable' : ''}
        />
      );
    }

    // ✍️ Firma con PIN: va primero, ninguna otra regla aplica a esta celda.
    if (field?.type === 'firmaPin') {
      return (
        <FirmaCelda
          value={value}
          onChange={onChange}
          disabled={disabled || !!field.readonly}
          campo={field.label || field.header}
          fila={rowIndex}
          formId={id}
          templateId={template?.templateID}
        />
      );
    }

    const isTableContext = rowIndex !== null && rowIndex !== undefined;
    const tableInputClass = isTableContext ? "table-input-expandable" : "";

    // Un valor guardado como objeto/arreglo no se puede mostrar en un input.
    if (value !== null && typeof value === 'object') {
      value = value.selectedValue ?? value.value ?? value.nombre ?? '';
    }

    // 3a. SELECTOR PRODUCTO (bidireccional por API externa)
    // El sentido lo decide la plantilla; si no se configuró, se deduce del nombre.
    const searchType = modoBusquedaProducto(field, { apiActiva: globalUseProductApi });

    if (searchType) {
      const isCodigo = searchType === 'codigoErp';
      return (
        <ProductoAutocomplete
          value={txt(value)}
          onChange={onChange}
          searchType={searchType}
          getToken={ensureApiToken}
          placeholder={isCodigo ? 'Buscar por código...' : `Buscar ${txt(field.label || 'producto').toLowerCase()}...`}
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

    // 🕐 ¿ESTA COLUMNA ES UNA HORA?
    // En el PD-06 «HORA INICIO» quedó guardada con tipo "date" en la plantilla
    // (la de al lado, «HORA FIN», con tipo "time"): al editar salía el calendario
    // "dd/mm/aaaa" en vez del reloj. Se decide por el NOMBRE y por el VALOR.
    const etiquetaCampo = String(field.label || field.name || field.header || '');
    const valorCrudo = String(value ?? '').trim();
    const esHoraSola =
      (/hora/i.test(etiquetaCampo) && !/fecha|vencim|caduc|d[ií]a/i.test(etiquetaCampo))
      || /^\d{1,2}:\d{2}(:\d{2})?$/.test(valorCrudo);

    /** Deja solo HH:MM, venga "01:00", "01:00:00" o "2026-11-25T01:00:00". */
    const valorHora = (v) => {
      const s = String(v ?? '').trim();
      if (!s) return '';
      const m = s.match(/(\d{1,2}):(\d{2})/);
      return m ? `${m[1].padStart(2, '0')}:${m[2]}` : s;
    };

    switch (field.type) {
      case "date":
        return esHoraSola ? (
          <input
            type="time"
            value={valorHora(value)}
            onChange={(e) => onChange(e.target.value)}
            required={field.required}
            disabled={disabled}
            className={tableInputClass}
          />
        ) : (
          <input
            type="date"
            value={value || ""}
            onChange={(e) => onChange(e.target.value)}
            required={field.required}
            disabled={disabled}
            className={tableInputClass}
          />
        );
      case "time":
        return (
          <input
            type="time"
            value={valorHora(value)}
            onChange={(e) => onChange(e.target.value)}
            required={field.required}
            disabled={disabled}
            className={tableInputClass}
          />
        );
      case "datetime":
        return (
          <input
            type={esHoraSola ? "time" : "datetime-local"}
            value={esHoraSola ? valorHora(value) : (value || "")}
            onChange={(e) => onChange(e.target.value)}
            required={field.required}
            disabled={disabled}
            className={tableInputClass}
          />
        );
      case "number":
      case "temperature":
        return (
          <input
            type="number"
            value={value || ""}
            onChange={(e) => onChange(e.target.value)}
            required={field.required}
            placeholder={field.type === "temperature" ? "°C" : ""}
            disabled={disabled}
            className={tableInputClass}
          />
        );
      case "percentage": {
        // txt(): si el valor se guardó como número (ej. % GLASEO = 3) el
        // .replace() no existe y la pantalla entera reventaba.
        const _pctNum = parseFloat(txt(value).replace('%', ''));
        const _pctBase = field.percentBase ? Number(field.percentBase) : null;
        const _pctResult = _pctBase && !isNaN(_pctNum) ? ((_pctNum / 100) * _pctBase) : null;
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <input
              type="text"
              value={value || ""}
              onChange={(e) => {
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

                const parsed = Number.parseFloat(normalized);
                if (Number.isNaN(parsed)) {
                  onChange('');
                  return;
                }

                const clamped = Math.max(0, Math.min(100, parsed));
                onChange(`${clamped}%`);
              }}
              required={field.required}
              placeholder={field.placeholder || "Ej: 20%"}
              disabled={disabled}
              className={tableInputClass}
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
      case "select":
        return (
          <select
            value={value || ""}
            onChange={(e) => onChange(e.target.value)}
            required={field.required}
            disabled={disabled}
            className={tableInputClass}
          >
            <option value="">Seleccione...</option>
            {field.options?.map((option, index) => (
              <option key={index} value={option}>{option}</option>
            ))}
          </select>
        );
      case "formula":
      case "calculated":
        // Se calcula sola al cambiar los datos de la fila: escribir aquí se
        // perdería en el próximo recálculo.
        return (
          <input
            type="text"
            value={value ?? ""}
            readOnly
            title="Valor calculado automáticamente"
            className={tableInputClass}
            style={{ backgroundColor: '#f0fdf4', fontWeight: 'bold', cursor: 'not-allowed' }}
          />
        );
      // 📷 Imagen: se ve la que está y se puede eliminar o cambiar por otra.
      // Antes caía en el campo de texto y solo mostraba la URL de Cloudinary.
      case "image":
        return (
          <CampoImagen
            value={value}
            onChange={onChange}
            disabled={disabled}
            label={field.label || field.name || "imagen"}
            staticImage={field.staticImage || null}
          />
        );
      case "textarea":
        return (
          <textarea
            value={value || ""}
            onChange={(e) => onChange(e.target.value)}
            required={field.required}
            disabled={disabled}
          />
        );
      default: // text
        return (
          <input
            type="text"
            value={value || ""}
            onChange={(e) => onChange(e.target.value)}
            required={field.required}
            disabled={disabled}
            className={tableInputClass}
          />
        );
    }
  };

  if (loading) {
    return (
      <div className="fill-form">
        <h1>Cargando formulario...</h1>
      </div>
    );
  }

  if (error && !template) {
    return (
      <div className="fill-form">
        <h1 className="error-message">Error: {error}</h1>
        <button onClick={() => navigate('/view-forms')} className="btn-secondary">
          Volver a Formularios
        </button>
      </div>
    );
  }

  return (
    <div className="fill-form">
      {/* 🔧 BOTÓN TEMPORAL DE DEBUG */}
      <button
        type="button"
        onClick={() => {
          console.log('=== DEBUG COMPLETO ===');
          console.log('FormData:', formData);
          console.log('Template:', template);
          console.log('FilledForm:', filledForm);
          alert(`DEBUG INFO:
Template: ${template?.nombre}
- Template bodyElements: ${template?.bodyElements?.length || 0} elementos
- FormData.bodyData: ${formData?.bodyData?.length || 0} elementos
- Estructura: ${JSON.stringify(formData?.bodyData?.[0] || 'vacío', null, 2)}`);
        }}
        style={{position: 'fixed', top: '10px', right: '10px', zIndex: 9999, background: 'red', color: 'white', padding: '10px'}}
      >
        🔧 DEBUG
      </button>

      <div className="page-header">
        <h1>Editar Formulario: {template?.nombre}</h1>
        <div className="header-actions">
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
          <div className="autosave-status">
            {autoSaveStatus === 'saving' && <span className="status-saving">💾 Guardando...</span>}
            {autoSaveStatus === 'saved' && <span className="status-saved">✅ Autoguardado</span>}
            {hasUnsavedChanges && !autoSaveStatus && <span className="status-unsaved">📝 Sin guardar</span>}
          </div>
          <button onClick={handleCancel} className="btn-secondary">
            Cancelar
          </button>
          <button onClick={handleOpenFormSearch} className="btn-secondary" title="Buscar otro formulario para editar"
            style={{ background: showFormSearch ? '#0369a1' : undefined, color: showFormSearch ? 'white' : undefined }}
          >
            {showFormSearch ? '✕ Cerrar búsqueda' : '🔍 Buscar otro formulario'}
          </button>
          <button
            type="button"
            onClick={() => setConsultaCritica(true)}
            className="btn-secondary"
            title="Comparar los pesos del formulario sin guardar"
          >
            ⚖️ Comparar datos
          </button>
          <button onClick={handleSubmit} className="btn-primary">
            💾 Actualizar Formulario
          </button>
        </div>
      </div>

      {/* 🔍 PANEL DE BÚSQUEDA DE OTROS FORMULARIOS */}
      {showFormSearch && (
        <div style={{
          background: '#f0f9ff',
          border: '2px solid #0ea5e9',
          borderRadius: '10px',
          padding: '16px',
          marginBottom: '20px',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '10px' }}>
            <strong style={{ color: '#0369a1', whiteSpace: 'nowrap' }}>🔍 Cambiar formulario:</strong>
            <input
              type="text"
              placeholder="Buscar por código, nombre, lote o quién lo llenó (ej: PD-04)..."
              value={formSearchText}
              onChange={(e) => setFormSearchText(e.target.value)}
              autoFocus
              style={{ flex: 1, padding: '8px 12px', borderRadius: '6px', border: '2px solid #0ea5e9', fontSize: '14px' }}
            />
            {formSearchText && (
              <button type="button" onClick={() => setFormSearchText('')} style={{
                background: '#e5e7eb', color: '#374151', border: 'none', borderRadius: '6px',
                padding: '8px 12px', cursor: 'pointer', fontWeight: 'bold'
              }}>🗑 Limpiar</button>
            )}
          </div>
          {loadingFormSearch && <p style={{ color: '#0369a1' }}>⏳ Cargando formularios...</p>}
          {!loadingFormSearch && formSearchText && filteredSearchForms.length === 0 && (
            <p style={{ color: '#dc2626', fontWeight: 'bold' }}>❌ No se encontraron formularios con "{formSearchText}"</p>
          )}
          {!loadingFormSearch && (
            <div style={{ maxHeight: '300px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {filteredSearchForms.map(f => {
                const fid = f.formID || f.FormID;
                const isCurrent = String(fid) === String(id);
                return (
                  <button
                    type="button"
                    key={fid}
                    onClick={() => {
                      if (isCurrent) return;
                      // Saltar a otro registro descarta lo que no se guardó
                      if (hasUnsavedChanges &&
                          !window.confirm('Tenés cambios sin guardar en este formulario.\n\n¿Abrir el otro registro igual? Se pierden los cambios.')) {
                        return;
                      }
                      setFormSearchText('');
                      navigate(`/edit-filled-form/${fid}`);
                    }}
                    style={{
                      textAlign: 'left',
                      background: isCurrent ? '#dbeafe' : 'white',
                      border: isCurrent ? '2px solid #3b82f6' : '1px solid #e0f2fe',
                      borderRadius: '6px',
                      padding: '10px 14px',
                      cursor: isCurrent ? 'default' : 'pointer',
                      display: 'flex',
                      gap: '12px',
                      alignItems: 'center',
                      fontSize: '13px',
                      opacity: isCurrent ? 0.8 : 1,
                    }}
                  >
                    <span style={{ fontWeight: 'bold', color: '#0369a1', minWidth: '90px' }}>{f.codigo}</span>
                    <span style={{ color: '#374151', flex: 1 }}>{f.templateName}</span>
                    {/* Lote y quién lo llenó: sin esto dos registros de la misma
                        plantilla se ven idénticos y no se sabe cuál abrir */}
                    {f.lote && (
                      <span style={{
                        color: '#065f46', background: '#d1fae5', borderRadius: '4px',
                        padding: '2px 8px', fontSize: '12px', whiteSpace: 'nowrap'
                      }}>
                        Lote {f.lote}
                      </span>
                    )}
                    {f.filledBy && (
                      <span style={{ color: '#6b7280', fontSize: '12px', whiteSpace: 'nowrap' }}>
                        {f.filledBy}
                      </span>
                    )}
                    <span style={{ color: '#9ca3af', fontSize: '12px', whiteSpace: 'nowrap' }}>
                      #{fid} · {f.createdAt ? new Date(f.createdAt).toLocaleDateString('es-ES') : ''}
                    </span>
                    {isCurrent && <span style={{ color: '#3b82f6', fontWeight: 'bold', fontSize: '11px' }}>← ACTUAL</span>}
                  </button>
                );
              })}
              {filteredSearchForms.length === 0 && !loadingFormSearch && !formSearchText && (
                <p style={{ color: '#6b7280', fontSize: '13px', padding: '8px' }}>No hay formularios disponibles.</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* ⚖️ CONSULTA DE DATOS CRÍTICOS (sin guardar) */}
      <ComparacionCritica
        abierto={consultaCritica}
        modo="consulta"
        codigo={template?.codigo}
        nombre={template?.nombre}
        headerData={formData?.headerData}
        bodyData={consultaCritica ? bodyDataParaGuardar(formData?.bodyData || []) : []}
        bodyElements={template?.bodyElements}
        onCancelar={() => setConsultaCritica(false)}
      />

      {/* ⚖️ REVISIÓN DE DATOS CRÍTICOS ANTES DE GUARDAR */}
      <ComparacionCritica
        abierto={Boolean(revision)}
        codigo={template?.codigo}
        nombre={template?.nombre}
        headerData={revision?.updateData?.headerData}
        bodyData={revision?.updateData?.bodyData}
        bodyElements={template?.bodyElements}
        onCancelar={() => setRevision(null)}
        onGuardar={() => revision && ejecutarGuardado(revision.updateData)}
      />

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
              ¡Formulario Actualizado!
            </h2>
            <p style={{ margin: 0, fontSize: '16px', opacity: 0.9 }}>
              Los datos se han guardado exitosamente
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="error-message">
          ❌ {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="form-container">
        <div className="form-document">
          {(() => {
            // Usar fecha de creación si existe, sino fecha actual
            const fechaFinal = formCreatedAt 
              ? new Date(formCreatedAt).toLocaleDateString("es-EC")
              : new Date().toLocaleDateString("es-EC");
            
            console.log('🗓️ Fecha en EditFilledForm:', {
              formCreatedAt,
              fechaFinal
            });
            
            return (
              <>
                <FormHeader 
                  title={template?.nombre}
                  code={template?.codigo}
                  version={template?.version}
                  date={fechaFinal}
                />
                
                {/* 🎯 Indicador de Versión Histórica - OCULTO por solicitud del usuario */}
                {/* {filledForm?.versionUsada && filledForm?.versionUsada !== template?.version && (
                  <div className="version-indicator warning">
                    <div className="version-indicator-icon">⚠️</div>
                    <div className="version-indicator-content">
                      <strong>Versión Histórica:</strong> Este formulario fue creado con la versión <strong>{filledForm.versionUsada}</strong> 
                      (vigente el {new Date(formCreatedAt).toLocaleDateString("es-EC")}).
                      La versión actual de la plantilla es <strong>{template?.version}</strong>.
                    </div>
                  </div>
                )} */}
                
                {/* ✅ Indicador de Versión Correcta - OCULTO por solicitud del usuario */}
                {/* {filledForm?.versionCorrecta === true && (
                  <div className="version-indicator success">
                    <div className="version-indicator-icon">✅</div>
                    <div className="version-indicator-content">
                      <strong>Versión Correcta:</strong> Este formulario está usando la versión <strong>{template?.version}</strong> 
                      que estaba vigente en la fecha de creación.
                    </div>
                  </div>
                )} */}
              </>
            );
          })()}

          {/* Campos del Encabezado */}
          {Array.isArray(template?.headerFields) && template.headerFields.length > 0 && (
            <div className="form-section">
              <div className="header-fields">
                {template.headerFields.map((field, index) => (
                  <div key={index} className="field-group">
                    <label>{field.label}{field.required && " *"}</label>
                    {renderField(
                      field,
                      formData.headerData?.[field.label],
                      (value) => updateHeaderData(field.label, value)
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Elementos del Cuerpo */}
          {(Array.isArray(template?.bodyElements) ? template.bodyElements : []).map((element, elementIndex) => (
            <div key={element.id} className="form-section">
              <h3>{typeof element.title === 'object' ? '' : element.title}</h3>

              {element.type === "observaciones" && (
                <textarea
                  value={textoObservacionBloque(elementIndex)}
                  onChange={(e) => updateObservacionBloque(elementIndex, e.target.value)}
                  placeholder={`Escriba las ${typeof element.title === 'string' && element.title ? element.title.toLowerCase() : 'observaciones'} aquí...`}
                  rows={4}
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    padding: '12px',
                    fontSize: '0.95rem',
                    border: '2px solid #c4b5fd',
                    borderRadius: '8px',
                    resize: 'vertical',
                    fontFamily: 'inherit',
                  }}
                />
              )}

              {element.type === "section" && (
                <div className="section-fields">
                  {element.fields?.map((field, fieldIndex) => {
                    // nota fields are static display-only — skip input rendering
                    if (field.type === 'nota') {
                      return (
                        <div key={fieldIndex} style={{ gridColumn: '1 / -1', borderLeft: '4px solid #7c3aed', background: '#faf5ff', border: '1px solid #c4b5fd', borderRadius: '6px', padding: '10px 14px', fontSize: '0.88rem', color: '#3b1d72', margin: '4px 0' }}>
                          <strong>{field.label}:</strong> <TextoEnriquecido texto={field.staticContent} enLinea />
                        </div>
                      );
                    }
                    return (
                      <div key={fieldIndex} className="field-group">
                        <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                          <span>{field.label || field.name}{field.required && " *"}</span>
                          <span style={{ fontSize: '10px', color: formData.bodyData[elementIndex]?.hiddenFields?.[field.label || field.name] ? '#dc2626' : '#9ca3af', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 'normal', background: formData.bodyData[elementIndex]?.hiddenFields?.[field.label || field.name] ? '#fee2e2' : 'transparent', padding: '2px 6px', borderRadius: '4px' }}>
                            <input 
                              type="checkbox" 
                              checked={formData.bodyData[elementIndex]?.hiddenFields?.[field.label || field.name] || false}
                              onChange={(e) => {
                                setFormData(prev => {
                                  const newBodyData = [...prev.bodyData];
                                  if (!newBodyData[elementIndex]) newBodyData[elementIndex] = { type: 'section', data: {} };
                                  if (!newBodyData[elementIndex].hiddenFields) newBodyData[elementIndex].hiddenFields = {};
                                  newBodyData[elementIndex].hiddenFields = {
                                    ...newBodyData[elementIndex].hiddenFields,
                                    [field.label || field.name]: e.target.checked
                                  };
                                  return { ...prev, bodyData: newBodyData };
                                });
                                setHasUnsavedChanges(true);
                              }}
                              style={{ margin: 0, cursor: 'pointer' }}
                            />
                            🚫 Ocultar Campo
                          </span>
                        </label>
                        {renderField(
                          field,
                          // Section data stored under .data (same format as FillForm)
                          formData.bodyData[elementIndex]?.data?.[field.label || field.name] ?? formData.bodyData[elementIndex]?.[field.label || field.name],
                          (value) => updateSectionField(elementIndex, field.label || field.name, value)
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {element.type === "table" && (
                <div style={{ padding: '8px 12px', background: formData.bodyData[elementIndex]?._isHidden ? '#fee2e2' : '#f0fdf4', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', borderTopLeftRadius: '6px', borderTopRightRadius: '6px', marginBottom: '10px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', color: formData.bodyData[elementIndex]?._isHidden ? '#dc2626' : '#16a34a' }}>
                    <input 
                      type="checkbox" 
                      checked={!formData.bodyData[elementIndex]?._isHidden} 
                      onChange={(e) => {
                        setFormData(prev => {
                          const newBodyData = [...prev.bodyData];
                          if (!newBodyData[elementIndex]) {
                            newBodyData[elementIndex] = { rows: [] };
                          }
                          newBodyData[elementIndex] = {
                            ...newBodyData[elementIndex],
                            _isHidden: !e.target.checked
                          };
                          return { ...prev, bodyData: newBodyData };
                        });
                        setHasUnsavedChanges(true);
                      }} 
                    />
                    {formData.bodyData[elementIndex]?._isHidden ? '🚫 Tabla Oculta (No se mostrará en PDF/Excel/Ver)' : '👁️ Tabla Visible (Incluida en Reportes)'}
                  </label>
                </div>
              )}
              {element.type === "table" && (
                <div className="table-wrapper" style={{ overflowX: 'auto', maxWidth: '100%' }}>
                  <div className="table-actions" style={{ marginBottom: '0.5rem' }}>
                    <button 
                      type="button" 
                      onClick={() => addRowToTable(elementIndex)}
                      className="btn-add-row"
                    >
                      ➕ Agregar Fila
                    </button>
                  </div>
                  
                  <table className="data-table">
                    <thead>
                      <tr>
                        {element.columns?.map((column, colIndex) => {
                          const colKey = column.label || column.name || column.header;
                          return (
                          <th key={colIndex}>
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                              <span>{colKey}{column.required && " *"}</span>
                              <label style={{ fontSize: '9px', color: formData.bodyData[elementIndex]?.hiddenColumns?.[colKey] ? '#dc2626' : '#6b7280', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '3px', fontWeight: 'normal', background: formData.bodyData[elementIndex]?.hiddenColumns?.[colKey] ? '#fee2e2' : '#f3f4f6', padding: '2px 6px', borderRadius: '4px' }}>
                                <input 
                                  type="checkbox" 
                                  checked={formData.bodyData[elementIndex]?.hiddenColumns?.[colKey] || false}
                                  onChange={(e) => {
                                    setFormData(prev => {
                                      const newBodyData = [...prev.bodyData];
                                      if (!newBodyData[elementIndex]) newBodyData[elementIndex] = { rows: [] };
                                      if (!newBodyData[elementIndex].hiddenColumns) newBodyData[elementIndex].hiddenColumns = {};
                                      newBodyData[elementIndex].hiddenColumns = {
                                        ...newBodyData[elementIndex].hiddenColumns,
                                        [colKey]: e.target.checked
                                      };
                                      return { ...prev, bodyData: newBodyData };
                                    });
                                    setHasUnsavedChanges(true);
                                  }}
                                  style={{ margin: 0, cursor: 'pointer' }}
                                />
                                🚫 Ocultar Col.
                              </label>
                            </div>
                          </th>
                        )})}
                        <th>Acciones</th>
                      </tr>
                    </thead>
                    <tbody>
  {/* 1. Primero recorremos cada FILA (row) de la tabla */}
  {formData.bodyData[elementIndex]?.rows?.map((row, rowIndex) => {
    if (!esObjetoPlano(row)) return null;   // fila null/corrupta: no revienta la tabla
    // Determinar si la fila viene de la API (para el botón de desbloquear)
    const rowCargadaDesdeApiRow = !!(row._apiCabId || row._apiCodigoId);
    return (
    <tr key={rowIndex}>
      {/* 2. Luego recorremos cada COLUMNA del template */}
      {element.columns?.map((column, colIndex) => {
        const rowKeys = Object.keys(row);
        const colLabel = txt(column.label || column.header).trim();
        
        // 🎯 LÓGICA DE RESCATE: ¿Cómo se llama esta celda en la base de datos?
        let cellName = column.label; // Por defecto el nombre normal

        // Si el valor está vacío o no existe, buscamos el nombre con sufijo (ej: _col7)
        if (!row.hasOwnProperty(cellName) || row[cellName] === "" || row[cellName] === null) {
          const suffix = `_col${colIndex}`;
          const foundKey = rowKeys.find(k => k.endsWith(suffix));
          
          if (foundKey) {
            cellName = foundKey;
          } else if (colLabel.toUpperCase().includes("TOTAL")) {
            // Solo la MISMA columna con otro escapado (tildes/espacios/guiones).
            // Antes tomaba cualquier llave con "TOTAL" y en el PD-10 el REEMPAQUE
            // y el SUBPRODUCTO vacíos se llenaban con el valor del SUBTOTAL.
            const objetivoEd = String(colLabel || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
            const totalKey = objetivoEd
              ? rowKeys.find(k => String(k).toUpperCase().replace(/[^A-Z0-9]/g, '') === objetivoEd)
              : null;
            if (totalKey) cellName = totalKey;
          }
        }

        // Determinar si es columna de solo lectura (totales calculados)
        const colLabelUpper = colLabel.toUpperCase();
        const tableTienePeso = element.columns?.some(c => txt(c?.id || c?.label).toUpperCase().includes('PESO'));
        const isTotalColumn = tableTienePeso && colLabelUpper.includes('TOTAL') && !colLabelUpper.includes('PESO');

        // 🔒 FOR-PD-04 (Fileteo V2): los datos de las tablas CONTROL / MATERIALES DE
        // EMPAQUE E INSUMOS no deben poder editarse manualmente al editar un formulario
        // ya guardado — evita discrepancias de peso como la reportada (variación de 3 lb).
        // Se bloquea la tabla completa (sin depender de apiCodigo/apiMap por columna, ya
        // que muchas veces esos campos son de texto libre). El código/insumo de búsqueda
        // queda siempre editable, y Admin/Supervisor pueden seguir corrigiendo si hace falta.
        const esFileteoV2 = txt(template?.codigo).toUpperCase().includes('PD-04');
        const tableTitleUpper = txt(element.title).trim().toUpperCase();
        const esTablaBloqueablePorApi = esFileteoV2
          || element.usaApiPorCodigo
          || !!element.apiPorIdEndpoint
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
        const esColumnaCodigoOBusqueda = colLabelUpper.includes('CODIGO') || colLabelUpper.includes('CÓDIGO') || colLabelUpper.includes('INSUMO') || (colLabelUpper.includes('PRODUCTO') && !esFileteoV2 && tableTitleUpper.includes('EMPAQUE'));
        const isApiCodigoTrigger = element.usaApiPorCodigo && colLabelUpper === txt(element.apiCodigoTriggerCol).trim().toUpperCase();
        // 🔒 Bloquear SOLO filas que realmente vienen de la API de recepción (marcador
        // _apiCabId/_apiCodigoId). No cambia mientras se escribe, así que las filas manuales
        // quedan siempre editables y no se pierde el foco al escribir.
        const rowCargadaDesdeApi = rowCargadaDesdeApiRow;
        const isLockedByRecepcionApi = esTablaBloqueablePorApi
          && !isApiCodigoTrigger
          && !esColumnaCodigoOBusqueda
          && rowCargadaDesdeApi
          && !(unlockedRows[elementIndex]?.has(rowIndex));

        return (
          <td key={colIndex}>
            {isTotalColumn ? (
              <input
                type="text"
                value={row[cellName] || '0.00'}
                readOnly
                className="total-readonly"
                style={{ backgroundColor: '#f0fdf4', fontWeight: 'bold', cursor: 'not-allowed', border: '1px solid #bbf7d0' }}
              />
            ) : isLockedByRecepcionApi ? (
              <input
                type="text"
                value={row[cellName] || ''}
                readOnly
                disabled
                title="Dato cargado desde la API de recepción — no editable"
                style={{ backgroundColor: '#f3f4f6', color: '#374151', cursor: 'not-allowed', border: '1px solid #d1d5db' }}
              />
            ) : (
              renderField(
                column,
                row[cellName],
                (value) => updateTableCell(elementIndex, rowIndex, cellName, value, element.columns),
                false,
                rowIndex
              )
            )}
          </td>
        );
      })}

      {/* 3. Columna de acción (Editar / Eliminar fila) */}
      <td style={{ whiteSpace: 'nowrap' }}>
        {rowCargadaDesdeApiRow && (
          <button
            type="button"
            onClick={() => toggleRowLock(elementIndex, rowIndex)}
            title={unlockedRows[elementIndex]?.has(rowIndex) ? 'Bloquear fila (descartar edición)' : 'Desbloquear fila para editar'}
            style={{
              marginRight: '4px',
              background: unlockedRows[elementIndex]?.has(rowIndex) ? '#fef3c7' : '#eff6ff',
              border: `1px solid ${unlockedRows[elementIndex]?.has(rowIndex) ? '#f59e0b' : '#3b82f6'}`,
              borderRadius: '4px',
              padding: '4px 8px',
              cursor: 'pointer',
              fontSize: '14px',
            }}
          >
            {unlockedRows[elementIndex]?.has(rowIndex) ? '🔒' : '✏️'}
          </button>
        )}
        <button
          type="button"
          onClick={() => removeTableRow(elementIndex, rowIndex)}
          className="btn-remove-row"
        >
          🗑️
        </button>
      </td>
    </tr>
    );
  })}

  {/* 4. Si la tabla está vacía, mostramos el mensaje */}
  {(!formData.bodyData[elementIndex]?.rows || formData.bodyData[elementIndex].rows.length === 0) && (
    <tr>
      <td colSpan={element.columns?.length + 1} className="no-data">
        No hay datos. Haga clic en "Agregar Fila" para comenzar.
      </td>
    </tr>
  )}
</tbody>
                  </table>
                </div>
              )}
            </div>
          ))}

          {/* Firmas - Misma interfaz que FillForm */}
          {Array.isArray(template?.firmas) && template.firmas.length > 0 && (
            <div className="form-section">
              <h3>✍️ Firmas y Aprobaciones</h3>
              <div className="signatures-grid">
                {template.firmas.map((firma, index) => {
                  // Asegurar que firmasData[puesto] sea un objeto
                  // typeof null === 'object': una firma guardada como null
                  // dejaba firmaObj en null.
                  const firmaGuardada = formData.firmasData?.[firma.puesto];
                  const firmaObj = esObjetoPlano(firmaGuardada)
                    ? firmaGuardada
                    : { nombre: '', fecha: '' };
                  
                  // 📋 Combinar usuarios API + Catálogo de firmas
                  const filteredUsers = filterUsersByPuesto(allUsers, firma.puesto);
                  const firmasCatalogo = catalogoFirmas
                    // Una firma del catálogo sin puesto reventaba la pantalla.
                    .filter(f => f?.puesto && firma?.puesto && (
                                 txt(f.puesto).toLowerCase().includes(txt(firma.puesto).toLowerCase()) ||
                                 txt(firma.puesto).toLowerCase().includes(txt(f.puesto).toLowerCase())))
                    .map(f => ({
                      id: `catalogo-${f.catalogoFirmaID}`,
                      nombreCompleto: f.nombreCompleto || f.puesto,
                      email: f.correo || '',
                      rol: f.puesto,
                      nombreEmpresa: f.area || 'Catálogo de Firmas',
                      puesto: f.puesto,
                      area: f.area || '',
                      source: 'catalogo'
                    }));
                  const combinedUsers = [...filteredUsers, ...firmasCatalogo];
                  const uniqueUsers = Array.from(
                    new Map(combinedUsers.map(u => [u.nombreCompleto?.toLowerCase() || u.id, u])).values()
                  );
                  
                  return (
                    <div key={index} className="signature-box">
                      {/* Mostrar cargoFirmante si está disponible (reemplazo), sino mostrar puesto */}
                      <h4>{firmaObj?.esReemplazo && firmaObj?.cargoFirmante ? firmaObj.cargoFirmante : firma.puesto}</h4>
                      {firmaObj?.esReemplazo && firmaObj?.cargoFirmante && (
                        <p style={{ fontSize: '11px', color: '#6b7280', marginTop: '-8px', marginBottom: '6px', fontStyle: 'italic' }}>
                          En representación de: {firma.puesto}
                        </p>
                      )}
                      
                      {/* Campos de texto: Nombre y Fecha */}
                      <div className="signature-fields">
                        <div className="form-field">
                          <label>
                            Nombre:
                            {loadingUsers && <span style={{fontSize:'11px',color: '#6b7280'}}> (Cargando...)</span>}
                          </label>
                          <UserSelector
                            users={uniqueUsers}
                            value={typeof firmaObj?.nombre === 'string' ? firmaObj.nombre : ''}
                            onChange={(nombreCompleto, email) => {
                              setFormData(prev => ({
                                ...prev,
                                firmasData: {
                                  ...prev.firmasData,
                                  [firma.puesto]: {
                                    ...(typeof prev.firmasData[firma.puesto] === 'object' ? prev.firmasData[firma.puesto] : {}),
                                    nombre: nombreCompleto,
                                    ...(email ? { email } : {})
                                  }
                                }
                              }));
                              setHasUnsavedChanges(true);
                            }}
                            placeholder={loadingUsers ? "Cargando..." : "Buscar o escribir nombre..."}
                            disabled={loadingUsers}
                            puesto={firma.puesto}
                          />
                        </div>
                        {/* 📅 Fecha y Hora: solo visibles/editables para admin */}
                        {isAdmin && (
                          <>
                            <div className="form-field">
                              <label>Fecha: <span style={{fontSize:'11px',color:'#e67e22'}}>🔧 Solo admin</span></label>
                              <input 
                                type="date" 
                                value={firmaObj?.fecha || ""} 
                                onChange={(e) => updateFirma(firma.puesto, "fecha", e.target.value)} 
                              />
                            </div>
                            <div className="form-field">
                              <label>Hora: <span style={{fontSize:'11px',color:'#e67e22'}}>🔧 Solo admin</span></label>
                              <input 
                                type="time" 
                                value={firmaObj?.hora || ""} 
                                onChange={(e) => updateFirma(firma.puesto, "hora", e.target.value)} 
                              />
                            </div>
                            {/* 🔄 Cargo del firmante (para reemplazos) */}
                            <div className="form-field">
                              <label>
                                Cargo del firmante:
                                <span style={{fontSize:'11px',color:'#7c3aed',marginLeft:'5px'}}>🔄 Reemplazo</span>
                              </label>
                              <input
                                type="text"
                                placeholder={`Ej: Asistente de Calidad (deja vacío para usar "${firma.puesto}")`}
                                value={firmaObj?.cargoFirmante || ""}
                                onChange={(e) => {
                                  const cargo = e.target.value;
                                  setFormData(prev => ({
                                    ...prev,
                                    firmasData: {
                                      ...prev.firmasData,
                                      [firma.puesto]: {
                                        ...(typeof prev.firmasData[firma.puesto] === 'object' ? prev.firmasData[firma.puesto] : {}),
                                        cargoFirmante: cargo,
                                        esReemplazo: cargo ? true : (firmaObj?.esReemplazo || false)
                                      }
                                    }
                                  }));
                                  setHasUnsavedChanges(true);
                                }}
                              />
                              <small style={{ color: '#6b7280', display: 'block', marginTop: '2px' }}>
                                Si este firmante es un reemplazo, ingresa su cargo real aquí para que aparezca en la firma.
                              </small>
                            </div>
                          </>
                        )}
                        {!isAdmin && (firmaObj?.fecha || firmaObj?.hora) && (
                          <div style={{ display: 'flex', gap: '12px', marginTop: '4px', fontSize: '0.85em', color: '#4b5563' }}>
                            {firmaObj?.fecha && firmaObj.fecha !== '-' && <span>📅 {new Date(txt(firmaObj.fecha).slice(0, 10) + 'T00:00:00').toLocaleDateString('es-EC')}</span>}
                            {firmaObj?.hora && firmaObj.hora !== '-' && <span>🕐 {txt(firmaObj.hora)}</span>}
                          </div>
                        )}
                      </div>

                      {/* Componente de carga de firma PNG.
                          🔒 Si el registro está bloqueado por antigüedad no se muestra: antes por
                          acá se podía firmar un registro que Gestión de Firmas ya no dejaba tocar.
                          Las firmas que YA estaban se siguen viendo. */}
                      {firmaBloqueadaPorAntiguedad && !(firmaObj?.firma?.url || firmaObj?.firma?.base64) ? (
                        <div style={{
                          padding: '12px',
                          background: '#fef2f2',
                          border: '1px dashed #ef4444',
                          borderRadius: '8px',
                          textAlign: 'center',
                          margin: '8px 0'
                        }}>
                          <span style={{ fontSize: '18px' }}>🔒</span>
                          <p style={{ color: '#b91c1c', fontWeight: 'bold', fontSize: '12px', margin: '4px 0 0 0' }}>
                            Bloqueado (&gt;{lockThreshold}h)
                          </p>
                          <p style={{ color: '#7f1d1d', fontSize: '10px', margin: '2px 0 0 0' }}>
                            Un Administrador debe habilitarlo en Supervisión General
                          </p>
                        </div>
                      ) : (
                        <SignatureUploader
                          puesto={firma.puesto}
                          firmaData={firmaObj}
                          onFirmaChange={(updatedData) => handleFirmaUpdate(firma.puesto, updatedData)}
                          cloudinaryCloudName={CLOUDINARY_CONFIG.cloudName}
                          cloudinaryUploadPreset={CLOUDINARY_CONFIG.uploadPreset}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Observaciones generales del registro (columna Observaciones).
              Si la plantilla tiene su propio bloque de observaciones, se usa
              ese (arriba) y este cuadro solo aparece si ya tenía algo escrito. */}
          {(!tieneBloqueObservaciones || formData.observaciones) && (
            <div className="form-section">
              <h3>{tieneBloqueObservaciones ? 'Observaciones generales' : 'Observaciones'}</h3>
              <textarea
                value={formData.observaciones || ''}
                onChange={(e) => updateObservaciones(e.target.value)}
                placeholder="Escriba aquí cualquier observación adicional..."
                rows="4"
              />
            </div>
          )}
        </div>

        {/* Botones de acción al final */}
        <div className="form-actions">
          <button type="button" onClick={handleCancel} className="btn-secondary">
            Cancelar
          </button>
          <button type="submit" className="btn-primary">
            💾 Actualizar Formulario
          </button>
        </div>
      </form>
    </div>
  );
}

export default EditFilledForm;