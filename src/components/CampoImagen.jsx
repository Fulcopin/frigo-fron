import React, { useRef, useState } from 'react';
import { CLOUDINARY_CONFIG } from '../config/cloudinary.config';

/**
 * 📷 CAMPO DE IMAGEN (con reemplazo)
 *
 * Muestra la imagen ya cargada y permite **eliminarla** y **subir otra**.
 * Antes, al editar un formulario, los campos de imagen no tenían caso propio:
 * caían en el campo de texto y lo único que se veía era la URL de Cloudinary,
 * así que no había forma de sacar una foto vieja y poner la nueva.
 *
 * La subida va a Cloudinary y en el formulario se guarda solo la URL.
 */
export default function CampoImagen({
  value,
  onChange,
  disabled = false,
  label = 'imagen',
  staticImage = null,
  maxMB = 5,
}) {
  const inputRef = useRef(null);
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState(null);

  // Imagen fija definida en la plantilla: solo se muestra.
  if (staticImage) {
    return (
      <img
        src={staticImage}
        alt={label}
        style={{ maxWidth: '100%', maxHeight: '300px', borderRadius: '6px', border: '1px solid #e5e7eb', display: 'block' }}
      />
    );
  }

  const url = String(value || '').trim();
  const esEnNube = url.startsWith('http');

  const subir = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > maxMB * 1024 * 1024) {
      setError(`La imagen es muy grande. Máximo ${maxMB} MB.`);
      return;
    }
    setError(null);
    setSubiendo(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('upload_preset', CLOUDINARY_CONFIG.uploadPreset);
      formData.append('folder', 'frigo-formularios');
      const respuesta = await fetch(
        `https://api.cloudinary.com/v1_1/${CLOUDINARY_CONFIG.cloudName}/image/upload`,
        { method: 'POST', body: formData }
      );
      if (!respuesta.ok) throw new Error(`Cloudinary respondió ${respuesta.status}`);
      const data = await respuesta.json();
      onChange(data.secure_url);
    } catch (err) {
      console.error('Error subiendo la imagen:', err);
      setError('No se pudo subir la imagen. Revisá la conexión y probá de nuevo.');
    } finally {
      setSubiendo(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {url && url !== '__uploading__' && (
        <div style={{ position: 'relative', display: 'inline-block' }}>
          <img
            src={url}
            alt={label}
            style={{ maxWidth: '100%', maxHeight: '300px', borderRadius: '6px', border: '1px solid #e5e7eb', display: 'block' }}
          />
          {esEnNube && (
            <span style={{
              position: 'absolute', top: '5px', left: '5px', background: 'rgba(16,185,129,.9)',
              color: '#fff', padding: '3px 8px', borderRadius: '4px', fontSize: '11px', fontWeight: 600,
            }}>☁️ En la nube</span>
          )}
        </div>
      )}

      {!url && !subiendo && (
        <div style={{
          padding: '14px', border: '2px dashed #cbd5e1', borderRadius: '8px',
          textAlign: 'center', color: '#64748b', fontSize: '0.85rem',
        }}>
          Sin imagen cargada
        </div>
      )}

      {subiendo && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '14px', background: '#eff6ff', borderRadius: '8px', border: '1px solid #bfdbfe' }}>
          <div style={{ width: '20px', height: '20px', border: '3px solid #3b82f6', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
          <span style={{ color: '#1d4ed8', fontWeight: 600 }}>☁️ Subiendo imagen…</span>
        </div>
      )}

      {error && (
        <div style={{ color: '#b91c1c', fontSize: '0.82rem', fontWeight: 600 }}>⚠️ {error}</div>
      )}

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          capture="environment"
          disabled={disabled || subiendo}
          onChange={subir}
          style={{ display: 'none' }}
        />
        <button
          type="button"
          disabled={disabled || subiendo}
          onClick={() => inputRef.current?.click()}
          style={{
            padding: '8px 14px', borderRadius: '8px', border: 'none',
            background: url ? '#2563eb' : '#16a34a', color: '#fff', fontWeight: 700,
            cursor: disabled || subiendo ? 'not-allowed' : 'pointer', fontSize: '0.85rem',
          }}
        >
          {url ? '🔄 Cambiar imagen' : '📷 Cargar imagen'}
        </button>
        {url && (
          <button
            type="button"
            disabled={disabled || subiendo}
            onClick={() => { if (window.confirm('¿Eliminar la imagen actual?')) onChange(''); }}
            style={{
              padding: '8px 14px', borderRadius: '8px', border: '1px solid #fecaca',
              background: '#fef2f2', color: '#b91c1c', fontWeight: 700,
              cursor: disabled || subiendo ? 'not-allowed' : 'pointer', fontSize: '0.85rem',
            }}
          >
            🗑️ Eliminar imagen
          </button>
        )}
      </div>
    </div>
  );
}
