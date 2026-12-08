import { docsFetch as fetch } from '../services/docsPermissions';
// Utilidades para manejo seguro de formularios llenados
import { API_BASE_URL } from "../apiConfig";
import { alinearClavesConPlantilla, mismoNombreDeColumna, aliasNoEnumerable } from "./nombresColumnas";

const API_URL_FILLED_FORMS = `${API_BASE_URL}/FilledForms`;
const API_URL_TEMPLATES = `${API_BASE_URL}/Templates`;

/**
 * Función segura para cargar un formulario llenado para edición
 * @param {number} formId - ID del formulario a cargar
 * @returns {Promise<object>} - Datos del formulario listos para edición
 */
export const loadFormForEdit = async (formId) => {
  try {
    console.log('🔍 Cargando formulario para edición. FormID:', formId);
    console.log('🌐 URL del endpoint:', `${API_URL_FILLED_FORMS}/${formId}`);
    
    // Usar el endpoint GET normal que ya incluye el Template
    const response = await fetch(`${API_URL_FILLED_FORMS}/${formId}`);
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error('❌ Error en respuesta del servidor:', {
        status: response.status,
        statusText: response.statusText,
        errorText
      });
      throw new Error(`Error del servidor: ${response.status} - ${errorText}`);
    }
    
    const data = await response.json();
    console.log('📦 DATOS COMPLETOS recibidos del servidor:', JSON.stringify(data, null, 2));
    
    // Validar que tengamos los datos necesarios
    if (!data) {
      throw new Error('No se recibieron datos del servidor');
    }
    
    // Ser más flexible con la validación del Template
    const template = data.Template || data.template;
    console.log('🔍 Buscando Template:', { 
      'data.Template': data.Template, 
      'data.template': data.template,
      'Template encontrado': template 
    });
    
    if (!template) {
      console.error('❌ Template no encontrado en la respuesta. Estructura completa:', data);
      // En lugar de fallar, crear un template básico temporal
      console.warn('⚠️ Creando template temporal para permitir edición...');
      const tempTemplate = {
        TemplateID: data.TemplateID,
        Codigo: 'TEMP-001',
        Nombre: 'Template Temporal',
        Version: '1.0',
        HeaderFields: '[]',
        BodyElements: '[]',
        Firmas: '[]'
      };
      
      return processFormData({ ...data, Template: tempTemplate });
    }
    
    console.log('✅ Template encontrado:', template);

    const result = processFormData(data);
    // 🔄 Para formularios seleccionados: refrescar opciones de los desplegables
    // con las de la plantilla ACTUAL (los formularios viejos usan el snapshot
    // histórico y no ven opciones agregadas después, ej. un termómetro nuevo)
    result.template = await mergeOpcionesActuales(result.template);
    return result;

  } catch (error) {
    console.error('❌ Error completo al cargar formulario:', error);
    throw new Error(`Error al cargar formulario para edición: ${error.message}`);
  }
};

// 📋 Formularios cuyas listas desplegables SIEMPRE muestran las opciones
// actuales de la plantilla (unión: primero las actuales, luego las históricas
// que ya no existan — para no romper valores viejos ya guardados)
const FORMS_CON_OPCIONES_ACTUALES = ['FOR-CC-41'];

export async function mergeOpcionesActuales(templateProcesado) {
  try {
    const codigo = (templateProcesado?.codigo || templateProcesado?.Codigo || '').toUpperCase().trim();
    if (!FORMS_CON_OPCIONES_ACTUALES.includes(codigo)) return templateProcesado;
    const tplId = templateProcesado.templateID || templateProcesado.TemplateID;
    if (!tplId) return templateProcesado;

    const resp = await fetch(`${API_URL_TEMPLATES}/${tplId}`);
    if (!resp.ok) return templateProcesado;
    const actual = await resp.json();

    // Indexar opciones actuales por nombre de campo/columna (normalizado)
    const opcionesActuales = {};
    const indexar = (campo) => {
      const key = (campo?.label || campo?.name || '').toLowerCase().trim();
      if (key && Array.isArray(campo.options) && campo.options.length > 0) {
        opcionesActuales[key] = campo.options;
      }
    };
    safeParseJSON(actual.HeaderFields || actual.headerFields, []).forEach(indexar);
    safeParseJSON(actual.BodyElements || actual.bodyElements, []).forEach(el => {
      (el.columns || []).forEach(indexar);
      (el.fields || []).forEach(indexar);
    });

    // Fusionar en el snapshot: opciones actuales primero + históricas que ya no existen
    const fusionar = (campo) => {
      const key = (campo?.label || campo?.name || '').toLowerCase().trim();
      const nuevas = opcionesActuales[key];
      if (!nuevas) return;
      const viejas = Array.isArray(campo.options) ? campo.options : [];
      campo.options = [...nuevas, ...viejas.filter(v => !nuevas.includes(v))];
    };
    (templateProcesado.headerFields || []).forEach(fusionar);
    (templateProcesado.bodyElements || []).forEach(el => {
      (el.columns || []).forEach(fusionar);
      (el.fields || []).forEach(fusionar);
    });

    console.log(`🔄 ${codigo}: desplegables actualizados con las opciones de la plantilla actual`);
  } catch (e) {
    console.warn('⚠️ No se pudieron refrescar las opciones actuales:', e);
  }
  return templateProcesado;
}

// El backend usa ReferenceHandler.Preserve (Program.cs): una lista de C# puede
// llegar como {"$id":"3","$values":[...]} en vez de [...]. Con eso la pantalla
// de edición reventaba con "bodyElements.map is not a function" (form #2369).
// Se desenvuelve para trabajar siempre con listas normales.
export const quitarMetadatosNet = (v) => {
  if (Array.isArray(v)) return v.map(quitarMetadatosNet);
  if (v && typeof v === 'object') {
    if (Array.isArray(v.$values)) return v.$values.map(quitarMetadatosNet);
    const limpio = {};
    for (const [k, val] of Object.entries(v)) {
      if (k !== '$id') limpio[k] = quitarMetadatosNet(val);
    }
    return limpio;
  }
  return v;
};

// Parsear los datos JSON de forma segura
const safeParseJSON = (jsonString, fallback = {}) => {
  try {
    if (jsonString === null || jsonString === undefined || jsonString === 'null' || jsonString === '') {
      return fallback;
    }
    // Puede llegar ya como objeto (cuando el backend lo manda deserializado).
    let parsed = typeof jsonString === 'object' ? jsonString : JSON.parse(jsonString);
    // JSON guardado dos veces ("\"{...}\""): al primer parse queda un texto.
    // Sin esto el formulario se abría vacío y parecía que se había perdido.
    if (typeof parsed === 'string') {
      try { parsed = JSON.parse(parsed); } catch { /* era texto de verdad */ }
    }
    if (parsed === null || parsed === undefined) return fallback;
    parsed = quitarMetadatosNet(parsed);
    // El tipo tiene que coincidir con el esperado: un objeto donde se espera
    // una lista (o al revés) rompía los .map() de la pantalla de edición.
    if (Array.isArray(fallback) !== Array.isArray(parsed) || typeof parsed !== 'object') {
      console.warn('⚠️ JSON con forma inesperada, usando fallback:', parsed);
      return fallback;
    }
    return parsed;
  } catch (error) {
    console.warn('⚠️ Error parsing JSON, usando fallback:', { jsonString, error });
    return fallback;
  }
};

// Función helper para procesar los datos del formulario
function processFormData(data) {
  console.log('🔧 Procesando datos del formulario:', data);

  // Encontrar el template (puede venir como Template o template)
  const template = data.Template || data.template;
  
  if (!template) {
    throw new Error('Template no encontrado en los datos procesados');
  }

  console.log('🔧 Template a procesar:', template);

  const result = {
    formInfo: {
      formID: data.FormID || data.formID,
      templateID: data.TemplateID || data.templateID,
      createdAt: data.CreatedAt || data.createdAt,
      updatedAt: data.UpdatedAt || data.updatedAt,
      // 🎯 NUEVOS CAMPOS PARA VERSIONAMIENTO POR FECHA
      versionUsada: data.VersionUsada || data.versionUsada || null,
      versionCorrecta: data.VersionCorrecta !== undefined ? data.VersionCorrecta : (data.versionCorrecta !== undefined ? data.versionCorrecta : null)
    },
    versionInfo: {
      templateVersion: data.TemplateVersion || data.templateVersion || null,
      isHistorical: data.IsHistorical || data.isHistorical || false
    },
    template: {
      templateID: template.TemplateID || template.templateID,
      codigo: template.Codigo || template.codigo || 'N/A',
      nombre: template.Nombre || template.nombre || 'Sin nombre',
      version: template.Version || template.version || '1.0',
      objetivo: template.Objetivo || template.objetivo || '',
      proceso: template.Proceso || template.proceso || '',
      cuandoSeUsa: template.CuandoSeUsa || template.cuandoSeUsa || '',
      quienLoLlena: template.QuienLoLlena || template.quienLoLlena || '',
      headerFields: safeParseJSON(template.HeaderFields || template.headerFields, []),
      bodyElements: safeParseJSON(template.BodyElements || template.bodyElements, []),
      firmas: safeParseJSON(template.Firmas || template.firmas, [])
    },
    formData: {
      headerData: safeParseJSON(data.HeaderData || data.headerData, {}),
      bodyData: processBodyData(data.BodyData || data.bodyData),
      firmasData: safeParseJSON(data.FirmasData || data.firmasData, {}),
      observaciones: data.Observaciones || data.observaciones || ""
    }
  };
  
  console.log('✅ Datos procesados correctamente:', result);

  // 🏷️ La columna se pudo renombrar en la plantilla DESPUÉS de llenar el
  // formulario: las filas guardadas quedaron con la llave vieja y la vista (y
  // el PDF) buscaban el nombre nuevo, así que la celda salía vacía aunque el
  // dato estuviera ahí. Antes de dibujar, se reetiquetan las llaves con el
  // nombre actual de la plantilla.
  try {
    const alineado = alinearClavesConPlantilla(
      result.formData.bodyData,
      result.template.bodyElements
    );
    result.formData.bodyData = alineado.bodyData;

    // Lo mismo para el encabezado: los campos se guardan por su etiqueta.
    const camposHdr = Array.isArray(result.template.headerFields) ? result.template.headerFields : [];
    const hdr = result.formData.headerData;
    if (camposHdr.length > 0 && hdr && typeof hdr === 'object' && !Array.isArray(hdr)) {
      const etiquetasHdr = camposHdr.map(f => String(f?.label || f?.name || f?.id || '')).filter(Boolean);
      const copiaHdr = { ...hdr };
      let tocadoHdr = false;
      etiquetasHdr.forEach(etiqueta => {
        if (copiaHdr[etiqueta] !== undefined) return;
        const candidatas = Object.keys(copiaHdr).filter(k =>
          !k.startsWith('_') && !etiquetasHdr.includes(k) && mismoNombreDeColumna(k, etiqueta));
        if (candidatas.length === 1 && copiaHdr[candidatas[0]] !== undefined) {
          // Alias y no copia: el encabezado también se audita al guardar.
          aliasNoEnumerable(copiaHdr, etiqueta, candidatas[0]);
          tocadoHdr = true;
        }
      });
      if (tocadoHdr) {
        result.formData.headerData = copiaHdr;
        console.warn('🔗 Campos del encabezado realineados con la plantilla');
      }
    }
  } catch (e) {
    console.warn('⚠️ No se pudieron realinear los nombres de columna:', e);
  }

  return result;
}

// Función específica para procesar bodyData y asegurar estructura correcta
function processBodyData(bodyDataString) {
  console.log('🔧 Procesando bodyData:', bodyDataString);
  
  try {
    if (!bodyDataString || bodyDataString === 'null' || bodyDataString === '' || bodyDataString === '[]') {
      console.warn('⚠️ BodyData vacío, devolviendo array vacío');
      return [];
    }
    
    let parsed;
    if (typeof bodyDataString === 'string') {
      parsed = JSON.parse(bodyDataString);
      // BodyData guardado dos veces como texto: se decodifica otra vez.
      if (typeof parsed === 'string') parsed = JSON.parse(parsed);
    } else {
      parsed = bodyDataString; // Ya es un objeto
    }
    parsed = quitarMetadatosNet(parsed);
    
    console.log('🔧 BodyData parseado:', parsed);
    console.log('🔧 BodyData tipo:', typeof parsed);
    console.log('🔧 BodyData es array:', Array.isArray(parsed));
    
    // CASO 1: Si está vacío o es null
    if (!parsed || (Array.isArray(parsed) && parsed.length === 0)) {
      console.log('🔄 BodyData vacío, devolviendo array vacío');
      return [];
    }
    
    // CASO 2: Si es un array de objetos con estructura {rows: [...]}
    if (Array.isArray(parsed)) {
      // Verificar si cada item tiene la estructura correcta
      const processedArray = parsed.map((item, index) => {
        if (item && typeof item === 'object') {
          // 🔧 FIX: Si el item tiene un type definido (section, observaciones, tinas, etc.), 
          // preservar su estructura original completa para que ViewForms pueda leerla
          if (item.type && (item.type === 'section' || item.type === 'observaciones' || item.type === 'tinas')) {
            console.log(`✅ Item ${index} es tipo '${item.type}', preservando estructura original`);
            return item; // Preservar tal cual: {id, type:"section"|"tinas", data:{...}}
          }
          // Si ya tiene .rows, está correcto
          if (item.rows && Array.isArray(item.rows)) {
            console.log(`✅ Item ${index} ya tiene estructura correcta`);
            return item;
          }
          // Si tiene formato legacy {data: [...]} para tablas
          else if (item.data && Array.isArray(item.data)) {
            console.log(`🔄 Item ${index} es formato legacy tabla, convirtiendo {data} -> {rows}`);
            // Se descartan filas null: vienen de arreglos con huecos y
            // reventaban la tabla al editar.
            return { ...item, rows: item.data.filter(r => r && typeof r === 'object' && !Array.isArray(r)) };
          }
          // Si tiene type:table pero sin data ni rows, preservar
          else if (item.type === 'table') {
            console.log(`✅ Item ${index} es tabla sin datos, preservando`);
            return item;
          }
          // Si es un objeto pero no tiene .rows ni .type, podría ser una fila directa
          else {
            console.log(`🔄 Item ${index} parece ser una fila directa, envolviéndola`);
            // Extraer metadatos para mantenerlos en la raíz y no enterrarlos en la fila
            const rootProps = {};
            const rowData = { ...item };
            
            if (rowData.hiddenFields !== undefined) { rootProps.hiddenFields = rowData.hiddenFields; delete rowData.hiddenFields; }
            if (rowData.hiddenColumns !== undefined) { rootProps.hiddenColumns = rowData.hiddenColumns; delete rowData.hiddenColumns; }
            if (rowData._isHidden !== undefined) { rootProps._isHidden = rowData._isHidden; delete rowData._isHidden; }
            if (rowData.id !== undefined) { rootProps.id = rowData.id; delete rowData.id; }
            
            return { ...rootProps, rows: [rowData] };
          }
        }
        return { rows: [] };
      });
      
      console.log('✅ Array procesado:', processedArray);
      return processedArray;
    }
    
    // CASO 3: Si es un objeto único
    if (typeof parsed === 'object') {
      if (parsed.rows && Array.isArray(parsed.rows)) {
        console.log('🔄 Objeto único con .rows, envolviéndolo en array');
        return [parsed];
      } else {
        console.log('🔄 Objeto único sin .rows, tratándolo como una fila');
        const rootProps = {};
        const rowData = { ...parsed };
        
        if (rowData.hiddenFields !== undefined) { rootProps.hiddenFields = rowData.hiddenFields; delete rowData.hiddenFields; }
        if (rowData.hiddenColumns !== undefined) { rootProps.hiddenColumns = rowData.hiddenColumns; delete rowData.hiddenColumns; }
        if (rowData._isHidden !== undefined) { rootProps._isHidden = rowData._isHidden; delete rowData._isHidden; }
        if (rowData.id !== undefined) { rootProps.id = rowData.id; delete rowData.id; }
        
        return [{ ...rootProps, rows: [rowData] }];
      }
    }
    
    console.warn('⚠️ Formato no reconocido, devolviendo array vacío');
    return [];
    
  } catch (error) {
    console.warn('⚠️ Error parsing bodyData:', error);
    return [];
  }
}

/**
 * Usuario logueado, en el formato que espera el backend para la auditoría de
 * cambios. Si no hay sesión se manda vacío: el backend lo anota como
 * "(sin identificar)" en vez de perder el registro.
 * @returns {{filledBy?: string, filledByEmail?: string, filledByRole?: string}}
 */
function usuarioQueModifica() {
  try {
    const bruto = localStorage.getItem('fishcort_user');
    if (!bruto) return {};
    const u = JSON.parse(bruto);
    return {
      filledBy: u?.nombre || u?.nombreCompleto || u?.username || u?.email || '',
      filledByEmail: u?.email || '',
      filledByRole: u?.rol || '',
    };
  } catch {
    return {};
  }
}

/**
 * Función para actualizar un formulario llenado
 * @param {number} formId - ID del formulario a actualizar
 * @param {object} formData - Datos del formulario
 * @returns {Promise<object>} - Respuesta del servidor
 */
export const updateFilledForm = async (formId, formData) => {
  try {
    const payload = {
      templateID: formData.templateID,
      headerData: JSON.stringify(formData.headerData),
      bodyData: JSON.stringify(formData.bodyData),
      firmasData: JSON.stringify(formData.firmasData),
      observaciones: formData.observaciones,
      // 🔍 Quién está modificando: el backend lo guarda en el historial de
      // cambios para poder decir después "esto lo tocó Fulano tal día".
      ...usuarioQueModifica(),
    };

    const response = await fetch(`${API_URL_FILLED_FORMS}/${formId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const errorText = await response.text();
      // El backend rechaza con { message: "..." } (por ejemplo el bloqueo por antigüedad).
      // Ese texto está escrito para el usuario, así que se muestra tal cual en vez del JSON crudo.
      let mensaje = `Error del servidor: ${response.status} - ${errorText}`;
      let esMensajeParaElUsuario = false;
      try {
        const cuerpo = JSON.parse(errorText);
        if (cuerpo?.message) {
          mensaje = cuerpo.message;
          esMensajeParaElUsuario = true;
        }
      } catch { /* no era JSON: queda el texto crudo */ }

      const err = new Error(mensaje);
      err.mensajeParaElUsuario = esMensajeParaElUsuario;
      throw err;
    }

    // El nuevo endpoint devuelve confirmación con datos útiles
    return await response.json();
    
  } catch (error) {
    // Si el backend ya explicó el motivo en castellano, se pasa tal cual: envolverlo
    // en "Error al actualizar formulario: ..." solo ensucia el aviso al usuario.
    if (error.mensajeParaElUsuario) throw error;
    throw new Error(`Error al actualizar formulario: ${error.message}`);
  }
};

/**
 * Función para autoguardado parcial
 * @param {number} formId - ID del formulario
 * @param {object} partialData - Solo los campos que cambiaron
 * @returns {Promise<object>} - Respuesta del autoguardado
 */
export const autosaveForm = async (formId, partialData) => {
  try {
    const payload = {};
    
    // Solo incluir campos que tienen datos
    if (partialData.headerData !== undefined) {
      payload.headerData = JSON.stringify(partialData.headerData);
    }
    if (partialData.bodyData !== undefined) {
      payload.bodyData = JSON.stringify(partialData.bodyData);
    }
    if (partialData.firmasData !== undefined) {
      payload.firmasData = JSON.stringify(partialData.firmasData);
    }
    if (partialData.observaciones !== undefined) {
      payload.observaciones = partialData.observaciones;
    }
    // 🔍 El autoguardado también modifica valores ya guardados: va firmado.
    Object.assign(payload, usuarioQueModifica());

    const response = await fetch(`${API_URL_FILLED_FORMS}/${formId}/autosave`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Error en autoguardado: ${response.status} - ${errorText}`);
    }

    return await response.json();
    
  } catch (error) {
    throw new Error(`Error en autoguardado: ${error.message}`);
  }
};

/**
 * Función para crear un nuevo formulario llenado (POST)
 * @param {object} formData - Datos del formulario a crear
 * @param {number} formData.templateID - ID de la plantilla
 * @param {object} formData.headerData - Datos del encabezado
 * @param {array} formData.bodyData - Datos del cuerpo (tabla)
 * @param {object} formData.firmasData - Datos de firmas
 * @param {string} formData.observaciones - Observaciones opcionales
 * @returns {Promise<object>} - Respuesta del servidor con el formulario creado
 */
export const createFilledForm = async (formData) => {
  try {
    console.log('📝 Creando nuevo formulario llenado...');
    console.log('🌐 URL del endpoint:', API_URL_FILLED_FORMS);
    
    const payload = {
      templateID: formData.templateID,
      headerData: JSON.stringify(formData.headerData || {}),
      bodyData: JSON.stringify(formData.bodyData || []),
      firmasData: JSON.stringify(formData.firmasData || {}),
      observaciones: formData.observaciones || ''
    };

    console.log('📦 Payload a enviar:', payload);

    const response = await fetch(API_URL_FILLED_FORMS, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('❌ Error del servidor:', {
        status: response.status,
        statusText: response.statusText,
        errorText
      });
      throw new Error(`Error del servidor: ${response.status} - ${errorText}`);
    }

    const result = await response.json();
    console.log('✅ Formulario creado exitosamente:', result);
    
    return result;
    
  } catch (error) {
    console.error('❌ Error al crear formulario:', error);
    throw new Error(`Error al crear formulario: ${error.message}`);
  }
};

/**
 * ============================================
 * FUNCIONES PARA VERSIONAMIENTO DE PLANTILLAS
 * ============================================
 */

/**
 * Cargar formulario con información de versionamiento
 * Incluye datos sobre si usa plantilla histórica o actual
 * @param {number} formId - ID del formulario
 * @returns {Promise<object>} - Formulario con datos de versión
 */
export const loadFormWithVersionInfo = async (formId) => {
  try {
    console.log('📦 Cargando formulario con información de versión. FormID:', formId);
    
    const response = await fetch(`${API_URL_FILLED_FORMS}/${formId}`);
    
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Error del servidor: ${response.status} - ${errorText}`);
    }
    
    const data = await response.json();
    console.log('📋 Datos recibidos:', data);
    console.log('🏷️ Versión de plantilla:', data.templateVersion || data.TemplateVersion || 'Sin versión');
    console.log('📜 Es versión histórica:', data.isHistorical || data.IsHistorical);
    
    // Procesar datos y agregar información de versionamiento
    const processedData = processFormData(data);
    
    // Agregar información de versión CON el snapshot del template
    // 🔧 FIX: Soportar tanto data.template (minúsculas) como data.Template (PascalCase)
    const tpl = data.template || data.Template;
    
    processedData.versionInfo = {
      templateVersion: data.templateVersion || data.TemplateVersion || null,
      isHistorical: data.isHistorical || data.IsHistorical || false,
      createdAt: data.createdAt || data.CreatedAt,
      updatedAt: data.updatedAt || data.UpdatedAt,
      // Guardar el snapshot del template (con estructura parseada)
      templateSnapshot: tpl ? {
        ...tpl,
        templateID: tpl.templateID || tpl.TemplateID,
        codigo: tpl.codigo || tpl.Codigo || 'N/A',
        nombre: tpl.nombre || tpl.Nombre || 'Sin nombre',
        version: tpl.version || tpl.Version || '1',
        fechaVersion: tpl.fechaVersion || tpl.FechaVersion || null,
        headerFields: safeParseJSON(tpl.headerFields || tpl.HeaderFields, []),
        bodyElements: safeParseJSON(tpl.bodyElements || tpl.BodyElements, []),
        firmas: safeParseJSON(tpl.firmas || tpl.Firmas, [])
      } : null
    };
    
    console.log('✅ Datos procesados con versión:', processedData);
    console.log('📸 Template snapshot incluido:', !!processedData.versionInfo.templateSnapshot);
    if (processedData.versionInfo.templateSnapshot) {
      console.log('   - Columns:', processedData.versionInfo.templateSnapshot.bodyElements?.[0]?.columns?.length);
    }
    
    return processedData;
    
  } catch (error) {
    console.error('❌ Error al cargar formulario con versión:', error);
    throw error;
  }
};

/**
 * Comparar versiones de plantillas
 * @param {string} version1 - Primera versión (ej: "02-01")
 * @param {string} version2 - Segunda versión
 * @returns {number} -1 si v1 < v2, 0 si iguales, 1 si v1 > v2
 */
export const compareVersions = (version1, version2) => {
  if (!version1 || !version2) return 0;
  
  // Extraer números de versiones (ej: "02-01" -> [2, 1])
  const v1Parts = version1.split('-').map(num => parseInt(num, 10));
  const v2Parts = version2.split('-').map(num => parseInt(num, 10));
  
  // Comparar cada parte
  for (let i = 0; i < Math.max(v1Parts.length, v2Parts.length); i++) {
    const v1 = v1Parts[i] || 0;
    const v2 = v2Parts[i] || 0;
    
    if (v1 < v2) return -1;
    if (v1 > v2) return 1;
  }
  
  return 0;
};

/**
 * Formatear fecha de snapshot
 * @param {string} dateString - Fecha ISO
 * @returns {string} Fecha formateada legible
 */
export const formatSnapshotDate = (dateString) => {
  if (!dateString) return '';
  
  try {
    const date = new Date(dateString);
    return date.toLocaleDateString('es-ES', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch (error) {
    console.warn('Error formateando fecha:', error);
    return dateString;
  }
};

/**
 * Determinar si una plantilla es más nueva que otra
 * @param {string} currentVersion - Versión actual
 * @param {string} historicVersion - Versión histórica
 * @returns {boolean} true si la versión actual es más nueva
 */
export const isNewerVersion = (currentVersion, historicVersion) => {
  return compareVersions(currentVersion, historicVersion) > 0;
};

/**
 * Generar mensaje explicativo sobre la versión del formulario
 * @param {object} versionInfo - Información de versión
 * @returns {string} Mensaje explicativo
 */
export const getVersionMessage = (versionInfo) => {
  if (!versionInfo) return '';
  
  const { templateVersion, isHistorical, createdAt } = versionInfo;
  
  if (isHistorical && templateVersion) {
    const formattedDate = formatSnapshotDate(createdAt);
    return `Este formulario fue creado con la versión ${templateVersion} de la plantilla (${formattedDate}). Se muestra con el formato original aunque la plantilla haya sido actualizada.`;
  }
  
  if (templateVersion) {
    return `Este formulario usa la versión ${templateVersion} de la plantilla.`;
  }
  
  return 'Este formulario usa la versión actual de la plantilla.';
};