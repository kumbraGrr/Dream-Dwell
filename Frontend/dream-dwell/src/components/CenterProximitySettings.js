import React, { useState, useEffect } from 'react';
import './CategoryManager.css';

import API_BASE_URL from '../config/api';
const API_URL = `${API_BASE_URL}/CenterProximityConfig`;

const CenterProximitySettings = () => {
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);

  const [form, setForm] = useState({
    enabled: false,
    latitude: 45.8131,
    longitude: 15.9775,
    decayKm: 2.0,
    weight: 0.1
  });

  const getHeaders = () => ({
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${window.keycloak?.token || ''}`
  });

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(API_URL, { headers: getHeaders() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setConfig(data);
      setForm({
        enabled: data.enabled ?? data.Enabled ?? false,
        latitude: data.latitude ?? data.Latitude ?? 45.8131,
        longitude: data.longitude ?? data.Longitude ?? 15.9775,
        decayKm: data.decayKm ?? data.DecayKm ?? 2.0,
        weight: data.weight ?? data.Weight ?? 0.1
      });
    } catch (err) {
      setError(`Greška pri učitavanju: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (success || error) {
      const t = setTimeout(() => { setSuccess(null); setError(null); }, 4000);
      return () => clearTimeout(t);
    }
  }, [success, error]);

  const handleChange = (field, value) => {
    setForm(prev => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        id: 1,
        enabled: form.enabled,
        latitude: Number(form.latitude),
        longitude: Number(form.longitude),
        decayKm: Math.max(0.1, Number(form.decayKm)),
        weight: Math.max(0, Math.min(1, Number(form.weight)))
      };
      const res = await fetch(API_URL, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSuccess('Postavke spremljene.');
      load();
    } catch (err) {
      setError(`Greška: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="category-manager">
      <div className="category-header">
        <h2>Blizina centru – scoring</h2>
        <p>Doprinos blizine centru grada ukupnoj ocjeni lokacije (1–10)</p>
      </div>

      {error && (
        <div className="alert alert-error">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="alert-close">×</button>
        </div>
      )}
      {success && (
        <div className="alert alert-success">
          <span>{success}</span>
          <button onClick={() => setSuccess(null)} className="alert-close">×</button>
        </div>
      )}

      {loading ? (
        <div className="loading">Učitavanje...</div>
      ) : (
        <form onSubmit={handleSubmit} className="category-form-container">
          <div className="form-group">
            <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={e => handleChange('enabled', e.target.checked)}
              />
              Uključeno
            </label>
            <small style={{ color: '#666', marginTop: '4px', display: 'block', marginLeft: '28px' }}>
              Kad je uključeno, blizina centru grada doprinosi ukupnoj ocjeni.
            </small>
          </div>

          <div className="form-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            <div className="form-group">
              <label>Latitude centra</label>
              <input
                type="number"
                step="any"
                value={form.latitude}
                onChange={e => handleChange('latitude', e.target.value)}
                placeholder="45.8131"
              />
            </div>
            <div className="form-group">
              <label>Longitude centra</label>
              <input
                type="number"
                step="any"
                value={form.longitude}
                onChange={e => handleChange('longitude', e.target.value)}
                placeholder="15.9775"
              />
            </div>
          </div>
          <small style={{ color: '#666', marginBottom: '16px', display: 'block' }}>
            Zadano: Trg bana Jelačića, Zagreb (45.8131, 15.9775)
          </small>

          <div className="form-group">
            <label>Decay (km)</label>
            <input
              type="number"
              step="0.1"
              min="0.1"
              value={form.decayKm}
              onChange={e => handleChange('decayKm', e.target.value)}
              placeholder="2.0"
            />
            <small style={{ color: '#666', marginTop: '4px', display: 'block' }}>
              exp(-udaljenost / decay). Manji decay = više naglašena blizina (npr. 1–2 km).
            </small>
          </div>

          <div className="form-group">
            <label>Težina (0–1)</label>
            <input
              type="number"
              step="0.05"
              min="0"
              max="1"
              value={form.weight}
              onChange={e => handleChange('weight', e.target.value)}
              placeholder="0.1"
            />
            <small style={{ color: '#666', marginTop: '4px', display: 'block' }}>
              0.1 = 10% ukupne ocjene dolazi od blizine centru, 90% od kategorija.
            </small>
          </div>

          <div className="form-actions" style={{ marginTop: '20px' }}>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Spremanje...' : 'Spremi'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};

export default CenterProximitySettings;
