import { docsFetch as fetch } from './docsPermissions';
// ====================================
// SERVICIO DE FIRMAS - FRIGOLAB
// ====================================

import { API_BASE_URL } from '../apiConfig';
import { toLocalISOString } from '../utils/dateUtils';

const API_URL_SIGNATURES = `${API_BASE_URL}/Signatures`;

const signatureService = {
  /**
   * Obtener todos los formularios pendientes de firma
   */
  async getPendingSignatures() {
    try {
      const response = await fetch(`${API_URL_SIGNATURES}/pending`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });
      
      if (!response.ok) {
        throw new Error('Error al obtener formularios pendientes de firma');
      }
      
      const data = await response.json();
      return data.$values || data || [];
    } catch (error) {
      console.error('Error en getPendingSignatures:', error);
      throw error;
    }
  },

  /**
   * Firmar un formulario individual
   */
  async signForm(formId, signatureData) {
    try {
      const response = await fetch(`${API_URL_SIGNATURES}/sign/${formId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          formId: formId,
          signatureImage: signatureData.signatureImage,
          signedBy: signatureData.signedBy,
          signedDate: signatureData.signedDate || toLocalISOString(),
          comments: signatureData.comments || '',
          signerNombre: signatureData.signerNombre || '',
          targetPuesto: signatureData.targetPuesto || null,
        }),
      });
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Error al firmar el formulario');
      }
      
      return await response.json();
    } catch (error) {
      console.error('Error en signForm:', error);
      throw error;
    }
  },

  /**
   * Firmar múltiples formularios de forma masiva
   */
  async signMultipleForms(formIds, signatureData) {
    try {
      const response = await fetch(`${API_URL_SIGNATURES}/sign-multiple`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          formIds: formIds,
          signatureImage: signatureData.signatureImage,
          signedBy: signatureData.signedBy,
          signedDate: signatureData.signedDate || toLocalISOString(),
          comments: signatureData.comments || '',
          signerNombre: signatureData.signerNombre || '',
          targetPuesto: signatureData.targetPuesto || null,
          // Puesto exacto por formulario: { "12": "Jefe de Calidad", "13": "Supervisor" }.
          // Cada formulario puede tener un puesto distinto para el mismo firmante.
          targetPuestos: signatureData.targetPuestos || null,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Error al firmar los formularios');
      }
      
      return await response.json();
    } catch (error) {
      console.error('Error en signMultipleForms:', error);
      throw error;
    }
  },

  /**
   * Ocultar en masa formularios de la bandeja de pendientes de firma.
   * No borra el formulario: queda registrado como "hidden" y deja de aparecer
   * para todos los firmantes. Reversible con unhideMultipleForms.
   */
  async hideMultipleForms(formIds, hiddenBy, reason) {
    try {
      const response = await fetch(`${API_URL_SIGNATURES}/hide-multiple`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          formIds,
          hiddenBy: hiddenBy || 'Admin',
          reason: reason || null,
        }),
      });
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Error al ocultar los formularios');
      }
      return await response.json();
    } catch (error) {
      console.error('Error en hideMultipleForms:', error);
      throw error;
    }
  },

  /** Deshacer el ocultado: los formularios vuelven a pendientes de firma. */
  async unhideMultipleForms(formIds) {
    try {
      const response = await fetch(`${API_URL_SIGNATURES}/unhide-multiple`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ formIds }),
      });
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Error al restaurar los formularios');
      }
      return await response.json();
    } catch (error) {
      console.error('Error en unhideMultipleForms:', error);
      throw error;
    }
  },

  /**
   * Habilitar múltiples formularios bloqueados (>36h) para que puedan ser firmados
   */
  async unlockMultipleForms(formIds, unlockedBy) {
    try {
      const response = await fetch(`${API_URL_SIGNATURES}/unlock-multiple`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          formIds: formIds,
          unlockedBy: unlockedBy || 'Admin'
        }),
      });
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Error al habilitar los formularios');
      }
      
      return await response.json();
    } catch (error) {
      console.error('Error en unlockMultipleForms:', error);
      throw error;
    }
  },

  /**
   * Obtener historial de firmas de un formulario
   */
  async getSignatureHistory(formId) {
    try {
      const response = await fetch(`${API_URL_SIGNATURES}/history/${formId}`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });
      
      if (!response.ok) {
        throw new Error('Error al obtener el historial de firmas');
      }
      
      const data = await response.json();
      return data.$values || data || [];
    } catch (error) {
      console.error('Error en getSignatureHistory:', error);
      throw error;
    }
  },

  /**
   * Obtener estadísticas de firmas
   */
  async getSignatureStats() {
    try {
      const response = await fetch(`${API_URL_SIGNATURES}/stats`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      });
      
      if (!response.ok) {
        throw new Error('Error al obtener estadísticas de firmas');
      }
      
      return await response.json();
    } catch (error) {
      console.error('Error en getSignatureStats:', error);
      throw error;
    }
  },

  /**
   * Rechazar un formulario (requiere SGI)
   */
  async rejectForm(formId, rejectData) {
    try {
      const response = await fetch(`${API_URL_SIGNATURES}/reject/${formId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          formId: formId,
          rejectedBy: rejectData.rejectedBy,
          reason: rejectData.reason,
          rejectedDate: rejectData.rejectedDate || toLocalISOString(),
        }),
      });
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Error al rechazar el formulario');
      }
      
      return await response.json();
    } catch (error) {
      console.error('Error en rejectForm:', error);
      throw error;
    }
  },

  /**
   * Modificar fecha de firma (solo SGI)
   */
  async updateSignatureDate(signatureId, newDate) {
    try {
      const response = await fetch(`${API_URL_SIGNATURES}/update-date/${signatureId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          signatureId: signatureId,
          newDate: newDate,
        }),
      });
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.message || 'Error al actualizar la fecha de firma');
      }
      
      return await response.json();
    } catch (error) {
      console.error('Error en updateSignatureDate:', error);
      throw error;
    }
  },

  /**
   * Obtener reporte de tiempos de firma
   */
  async getTimingReport(days = 30) {
    try {
      const response = await fetch(`${API_URL_SIGNATURES}/timing-report?days=${days}`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) throw new Error('Error al obtener reporte de tiempos');
      const data = await response.json();
      // Unwrap $values de ReferenceHandler.Preserve
      if (data && data.details && data.details.$values) {
        data.details = data.details.$values;
      }
      return data;
    } catch (error) {
      console.error('Error en getTimingReport:', error);
      throw error;
    }
  },

  /**
   * Obtener lista de rechazos con motivos
   */
  async getRejections(days = 30) {
    try {
      const response = await fetch(`${API_URL_SIGNATURES}/rejections?days=${days}`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!response.ok) throw new Error('Error al obtener rechazos');
      const data = await response.json();
      return data.$values || data || [];
    } catch (error) {
      console.error('Error en getRejections:', error);
      throw error;
    }
  },
};

export default signatureService;
