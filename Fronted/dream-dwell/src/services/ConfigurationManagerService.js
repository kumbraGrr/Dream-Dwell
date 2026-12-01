/**
 * ConfigurationManagerService.js
 * Service for managing ConfigurationTypedModel entities
 * Handles CRUD operations for typed configurations
 */

import {
  getEffectiveScoringConfig,
  normalizeHexLocationToScienceResult,
} from '../config/scoringConfig';

import API_BASE_URL from '../config/api';

/**
 * Filtar POI vizualizatora → query string.
 *
 * Prazna vrijednost i `'all'` se NE šalju: backend tada ne dodaje uvjet, pa je
 * „bez filtra" jedno stanje, a ne tri različita upita koja slučajno vraćaju
 * isto. Vrijednosti prolaze kroz `encodeURIComponent` — dolaze iz korisnikova
 * unosa, a ne iz našeg koda.
 */
function poiFilterQuery(filters) {
  if (!filters) return '';
  const parts = [];
  const add = (key, value) => {
    if (value === null || value === undefined || value === '' || value === 'all') return;
    parts.push(`${key}=${encodeURIComponent(value)}`);
  };
  add('fclass', filters.fclass);
  add('search', filters.search);
  if (typeof filters.validated === 'boolean') parts.push(`validated=${filters.validated}`);
  return parts.length > 0 ? `&${parts.join('&')}` : '';
}

class ConfigurationManagerService {
  constructor() {
    this.baseUrl = `${API_BASE_URL}/Configuration`;
  }

  /**
   * Serialize configuration payload for backend API
   * - Removes fields that break model binding (category, icon, image, iconUrl)
   * - Normalizes IDs to integers
   */
  serializeConfigurationForApi(configuration, id) {
    const toIntOrNull = (v) => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(v);
      return Number.isNaN(n) ? null : n;
    };

    return {
      ...(id !== undefined ? { id } : {}),
      tableName: configuration.tableName,
      userFriendlyName: configuration.userFriendlyName?.trim?.() || null,
      typeColumn: configuration.typeColumn || null,
      columnNames: Array.isArray(configuration.columnNames) ? configuration.columnNames : [],
      columnDisplayNames: Array.isArray(configuration.columnDisplayNames) ? configuration.columnDisplayNames : [],
      geomType: configuration.geomType,
      typeValues: Array.isArray(configuration.typeValues) 
        ? (configuration.typeValues.length === 0 || 
           (configuration.typeValues.length === 1 && (configuration.typeValues[0] === null || configuration.typeValues[0] === '')))
          ? null // Send null to backend when empty or contains only null/empty
          : configuration.typeValues.filter(v => v !== null && v !== '') // Filter out nulls and empty strings
        : null, // Send null if not an array
      iconId: toIntOrNull(configuration.iconId),
      categoryId: toIntOrNull(configuration.categoryId),
      color: configuration.geomType === 'Polygon' ? (configuration.color || null) : null, // Only include color for Polygon type
      showToClient: configuration.showToClient !== false, // Default true if omitted
      includeInTotals: configuration.includeInTotals !== false, // Default true; when false, counts excluded from totals but coverage still computed
      isInformationOnly: configuration.isInformationOnly === true, // Default false; when true, data is shown but not included in scoring
      onlyCountWhenContainsLocation: configuration.onlyCountWhenContainsLocation === true, // Only for Polygon; default false
      analysisRadiusMeters: configuration.geomType === 'Polygon' ? toIntOrNull(configuration.analysisRadiusMeters) : null, // Radius in m for coverage %; Polygon only
      noteWhenContainsLocation: configuration.geomType === 'Polygon'
        ? (configuration.noteWhenContainsLocation || null)
        : null,
      noteWhenNotContainsLocation: configuration.geomType === 'Polygon'
        ? (configuration.noteWhenNotContainsLocation || null)
        : null,
      overridesGenericFclasses:
        Array.isArray(configuration.overridesGenericFclasses) && configuration.overridesGenericFclasses.length > 0
          ? configuration.overridesGenericFclasses.filter(v => v !== null && v !== '')
          : null
      // Intentionally omit: category, Category, icon, Icon, image, iconUrl
    };
  }

  /**
   * Get all configurations with icons and categories
   * @returns {Promise<Object>} Object containing configurations, icons, and categories
   */
  async getAllConfigurations() {
    try {
      const response = await fetch(this.baseUrl, {
        method: 'GET',
        headers: this.getHeaders()
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const data = await response.json();
      
      // Create lookup dictionaries for categories and icons
      const categoryLookup = (data.categories || []).reduce((acc, cat) => {
        acc[cat.Id || cat.id] = cat;
        return acc;
      }, {});

      const iconLookup = (data.icons || []).reduce((acc, icon) => {
        acc[icon.Id || icon.id] = icon;
        return acc;
      }, {});
      
      // Return the unified data structure with processed configurations
      const processedConfigurations = (data.configurations || []).map(config => {
        // Look up category and icon by ID (for fallback)
        const category = config.categoryId ? categoryLookup[config.categoryId] : null;
        const icon = config.iconId ? iconLookup[config.iconId] : null;
        
        const processedConfig = {
          ...config,
          userFriendlyName: config.userFriendlyName ?? config.UserFriendlyName ?? '',
          noteWhenContainsLocation: config.noteWhenContainsLocation ?? config.NoteWhenContainsLocation ?? '',
          noteWhenNotContainsLocation: config.noteWhenNotContainsLocation ?? config.NoteWhenNotContainsLocation ?? '',
          // Use the Category and Icon objects directly from the backend response, fallback to lookup
          category: config.Category
            ? (config.Category.displayName ??
                config.Category.DisplayName ??
                config.Category.userFriendlyName ??
                config.Category.UserFriendlyName ??
                config.Category.Name ??
                config.Category.name)
            : category
              ? (category.displayName ??
                  category.DisplayName ??
                  category.userFriendlyName ??
                  category.UserFriendlyName ??
                  category.Name ??
                  category.name)
              : null,
          image: config.Icon ? (config.Icon.Image || config.Icon.image) : 
                 (icon ? (icon.Image || icon.image) : null),
          iconUrl: config.Icon ? (config.Icon.Image || config.Icon.image) : 
                   (icon ? (icon.Image || icon.image) : null)
        };
        
        return processedConfig;
      });

      // Client-only sort (no DB column): table name A–Z, then id
      const sorted = [...processedConfigurations].sort((a, b) => {
        const an = String(a.tableName ?? a.TableName ?? '').toLowerCase();
        const bn = String(b.tableName ?? b.TableName ?? '').toLowerCase();
        const c = an.localeCompare(bn, undefined, { sensitivity: 'base' });
        if (c !== 0) return c;
        return Number(a.id ?? a.Id ?? 0) - Number(b.id ?? b.Id ?? 0);
      });
      
      return {
        configurations: sorted,
        icons: data.icons || [],
        categories: data.categories || []
      };
    } catch (error) {
      throw error;
    }
  }

  /**
   * Get configurations filtered by geometry type (points)
   * @returns {Promise<Array>} Array of point configurations
   */
  async getPointConfigurations() {
    try {
      const response = await fetch(`${this.baseUrl}/points`, {
        method: 'GET',
        headers: this.getHeaders()
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Get configurations filtered by geometry type (polygon points)
   * @returns {Promise<Array>} Array of polygon point configurations
   */
  async getPolygonPointConfigurations() {
    try {
      const response = await fetch(`${this.baseUrl}/polygonpoints`, {
        method: 'GET',
        headers: this.getHeaders()
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Get configuration by ID
   * @param {number} id - Configuration ID
   * @returns {Promise<Object>} Configuration object
   */
  async getConfigurationById(id) {
    try {
      const response = await fetch(`${this.baseUrl}/${id}`, {
        method: 'GET',
        headers: this.getHeaders()
      });

      if (!response.ok) {
        if (response.status === 404) {
          throw new Error('Configuration not found');
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Create new configuration
   * @param {Object} configuration - Configuration object
   * @returns {Promise<Object>} Created configuration
   */
  async createConfiguration(configuration) {
    try {
      const payload = this.serializeConfigurationForApi(configuration);
      const response = await fetch(this.baseUrl, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Update existing configuration
   * @param {number} id - Configuration ID
   * @param {Object} configuration - Updated configuration object
   * @returns {Promise<Object>} Updated configuration
   */
  async updateConfiguration(id, configuration) {
    try {
      const configurationData = this.serializeConfigurationForApi(configuration, id);
      
      const response = await fetch(`${this.baseUrl}/${id}`, {
        method: 'PUT',
        headers: this.getHeaders(),
        body: JSON.stringify(configurationData)
      });

      if (!response.ok) {
        if (response.status === 404) {
          throw new Error('Configuration not found');
        }
        const errorText = await response.text();
        throw new Error(`HTTP error! status: ${response.status} - ${errorText}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Delete configuration
   * @param {number} id - Configuration ID
   * @returns {Promise<boolean>} Success status
   */
  async deleteConfiguration(id) {
    try {
      const response = await fetch(`${this.baseUrl}/${id}`, {
        method: 'DELETE',
        headers: this.getHeaders()
      });

      if (!response.ok) {
        if (response.status === 404) {
          throw new Error('Configuration not found');
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return true;
    } catch (error) {
      throw error;
    }
  }

  /**
   * Get authentication token from localStorage or context
   * @returns {string} Auth token
   */
  getAuthToken() {
    // Get token from Keycloak context or localStorage
    const keycloak = window.keycloak;
    if (keycloak && keycloak.token) {
      return keycloak.token;
    }
    return localStorage.getItem('authToken') || '';
  }

  /**
   * Get headers for API requests
   * @returns {Object} Headers object
   */
  getHeaders() {
    const token = this.getAuthToken();
    return {
      'Content-Type': 'application/json',
      'Authorization': token ? `Bearer ${token}` : ''
    };
  }

  /**
   * Validate configuration object
   * @param {Object} config - Configuration to validate
   * @returns {Object} Validation result with isValid and errors
   */
  validateConfiguration(config) {
    const errors = [];

    if (!config.tableName || config.tableName.trim() === '') {
      errors.push('Table name is required');
    }

    // typeColumn is optional

    if (!config.columnNames || !Array.isArray(config.columnNames) || config.columnNames.length === 0) {
      errors.push('Column names are required and must be an array');
    }

    if (!config.columnDisplayNames || !Array.isArray(config.columnDisplayNames) || config.columnDisplayNames.length === 0) {
      errors.push('Column display names are required and must be an array');
    }

    if (!config.geomType || config.geomType.trim() === '') {
      errors.push('Geometry type is required');
    }

    // Image/Icon is only required for non-Polygon geometry types
    if (config.geomType !== 'Polygon' && (!config.image || config.image.trim() === '')) {
      errors.push('Image is required for Point and PolygonPoint geometry types');
    }

    // Color is required for Polygon geometry types
    if (config.geomType === 'Polygon') {
      if (!config.color || config.color.trim() === '') {
        errors.push('Color is required for Polygon geometry types');
      } else if (!/^#[0-9A-Fa-f]{6}$/.test(config.color)) {
        errors.push('Color must be a valid hex color code (e.g., #FF5733)');
      }
    }

    // typeValues are optional

    // category is optional (we rely on categoryId if selected)

    return {
      isValid: errors.length === 0,
      errors: errors
    };
  }

  /**
   * Get all unique type columns from configurations
   * @returns {Promise<Array<string>>} Array of unique type columns
   */
  async getTypeColumns() {
    try {
      const response = await fetch(`${this.baseUrl}/type-columns`, {
        method: 'GET',
        headers: this.getHeaders()
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Get type columns with usage statistics
   * @returns {Promise<Array<object>>} Array of type columns with stats
   */
  async getTypeColumnsStats() {
    try {
      const response = await fetch(`${this.baseUrl}/type-columns/stats`, {
        method: 'GET',
        headers: this.getHeaders()
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  // POI Data Management Methods
  /**
   * Get POI data from a specific table
   * @param {string} tableName - Name of the table
   * @param {number} limit - Maximum number of records (default: 100)
   * @param {number} offset - Number of records to skip (default: 0)
   * @param {{fclass?: string, search?: string, validated?: boolean|null}} [filters]
   *        Filtar se primjenjuje U BAZI. Prije je postojao samo u pregledniku,
   *        nad vec dohvacenom stranicom — pa nad `POI_fresh` (stotine tisuca
   *        redaka, stranica 2000) nije nalazio gotovo nista.
   * @returns {Promise<Array<object>>} Array of POI data records
   */
  async getPoiData(tableName, limit = 100, offset = 0, filters = null) {
    try {
      const response = await fetch(
        `${this.baseUrl}/poi-data/${tableName}?limit=${limit}&offset=${offset}${poiFilterQuery(filters)}`,
        {
          method: 'GET',
          headers: this.getHeaders()
        }
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        if (response.status === 404 && errorData.error && errorData.error.includes('does not exist')) {
          // Suggest alternative table names
          const suggestions = this.getTableNameSuggestions(tableName);
          throw new Error(`Table '${tableName}' does not exist. ${suggestions}`);
        }
        throw new Error(`HTTP error! status: ${response.status}${errorData.error ? ': ' + errorData.error : ''}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Get available tables from the database
   * @returns {Promise<Array<string>>} Array of available table names
   */
  async getAvailableTables() {
    try {
      const response = await fetch(`${this.baseUrl}/available-tables`, {
        method: 'GET',
        headers: this.getHeaders()
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  async deletePoiRecord(tableName, id) {
    try {
      const response = await fetch(`${this.baseUrl}/poi-data/${tableName}/${id}`, {
        method: 'DELETE',
        headers: this.getHeaders()
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(`HTTP error! status: ${response.status}${errorData.message ? ': ' + errorData.message : ''}`);
      }

      return true;
    } catch (error) {
      throw error;
    }
  }

  /**
   * Get table name suggestions when a table doesn't exist
   * @param {string} requestedTable - The requested table name
   * @returns {string} Suggestion message
   */
  getTableNameSuggestions(requestedTable) {
    const suggestions = [];
    
    if (requestedTable.includes('polygon')) {
      suggestions.push('Try POI_point instead of POI_polygon');
    }
    
    if (requestedTable.includes('POI')) {
      suggestions.push('Available POI tables: POI_point');
    }
    
    return suggestions.length > 0 ? `Suggestions: ${suggestions.join(', ')}` : 'Please check the table name.';
  }

  /**
   * Get POI data within a polygon area
   * @param {string} tableName - Name of the table
   * @param {string} polygonWkt - WKT polygon string
   * @returns {Promise<Array<object>>} Array of POI data records within polygon
   */
  /**
   * Koliko redaka odgovara filtru — STVARAN broj, ne pogodak.
   *
   * Preglednik je dosad dohvaćao jedan redak više od stranice i iz toga
   * zaključivao „ima još". Ukupan broj nikad nije bio poznat, pa ni broj
   * stranica; s uključenim filtrom pogotovo.
   *
   * Vraća `null` kad se broj ne može dobiti — tablica tada ostaje na starom,
   * procijenjenom ponašanju umjesto da prikaže izmišljenu nulu.
   */
  async getPoiDataCount(tableName, filters = null) {
    try {
      const q = poiFilterQuery(filters).replace(/^&/, '');
      const response = await fetch(
        `${this.baseUrl}/poi-data/${tableName}/count${q ? `?${q}` : ''}`,
        { method: 'GET', headers: this.getHeaders() }
      );
      if (!response.ok) return null;
      const data = await response.json();
      return Number.isFinite(Number(data?.total)) ? Number(data.total) : null;
    } catch {
      return null;
    }
  }

  async getPoiDataWithinPolygon(tableName, polygonWkt) {
    try {
      const response = await fetch(`${this.baseUrl}/poi-data/${tableName}/within-polygon`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(polygonWkt)
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  // NOTE: deletePoiRecord previously had a duplicate definition here that
  // silently overrode the better implementation higher up in this class
  // (which parses errorData.message for actionable error reporting).
  // Removed — see the canonical version above.

  /**
   * Update a POI record
   * @param {string} tableName - Name of the table
   * @param {number} id - ID of the record to update
   * @param {object} recordData - Updated record data
   * @returns {Promise<object>} Updated record
   */
  async updatePoiRecord(tableName, id, recordData) {
    try {
      const response = await fetch(`${this.baseUrl}/poi-data/${tableName}/${id}`, {
        method: 'PUT',
        headers: this.getHeaders(),
        body: JSON.stringify(recordData)
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Get the polygon WKT used for filtering POIs (same as used by get-points and get-polygons)
   * @param {Object} location - Location with Lat and Lon
   * @returns {Promise<string>} Polygon WKT string
   */
  async getPolygonWkt(location) {
    try {
      const response = await fetch(`${API_BASE_URL}/Config/get-polygon-wkt`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ Lat: location.lat, Lon: location.lon })
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.text();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Calculate category scores — izvor određuje konfiguracija (env ili appsettings ClientScoring):
   * - "api": POST /Score/calculate-science (POI s klijenta)
   * - "hex": GET /hexscore/location (precomputed tablica hex_scores)
   * - "hybrid": paralelno API (kategorije) + hex (ukupna ocjena, zone)
   *
   * @param {Object} request - Score calculation request with POI data (za api način)
   * @param {Object} request.location - Location with latitude and longitude (obavezno za oba načina)
   * @param {Array} request.pointPois - Array of point POI groups by category
   * @param {Array} request.polygonPois - Array of polygon POI groups by category
   * @param {Object} [opts] - Opcije poziva
   * @param {string} [opts.source] - Prisili izvor ('api' | 'hex' | 'hybrid') umjesto
   *        efektivne konfiguracije. ScoreTuner šalje 'api': hex je precomputed i
   *        NE reagira na klizače — ugađanje bi tiho radilo ništa.
   * @returns {Promise<Object>} Object with categories, totalScore, penaltyApplied (isti oblik)
   */
  /**
   * Ocjena za koordinatu — POI-je sastavlja SERVER.
   *
   * ⚠ RAZLIKA PREMA `calculateScoresFromData`: ondje pozivatelj šalje gotove
   * POI grupe, pa svaki ekran ima vlastito pravilo što u njih ulazi. Upravo je
   * to bio uzrok da ista adresa daje različitu ocjenu na `/map`, `/analiza` i
   * na ekranu za ugađanje (v. `NALAZ-cetiri-ocjene.md`). Ovdje ulaz gradi
   * `CustomerScoreService` — isti kod koji hrani kupčevu ocjenu.
   *
   * `buildingGeometry` (GeoJSON tlocrta) uključuje preklapanje poligon-na-poligon
   * umjesto točke: klik uz rub zgrade inače zna pasti u susjednu zonu.
   *
   * Uvijek ide na znanstveni model — hex je precomputed i ne reagira na
   * klizače, pa ga ovaj put ni ne dodiruje.
   */
  async scoreForLocation({ lat, lon, buildingGeometry, categoryOverrides, categoryImportance }, { signal } = {}) {
    const response = await fetch(`${API_BASE_URL}/Score/for-location`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        lat,
        lon,
        buildingGeometry: buildingGeometry ?? null,
        categoryOverrides: categoryOverrides ?? null,
        categoryImportance: categoryImportance ?? null,
      }),
      signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    return response.json();
  }

  /**
   * Ocjena za koordinatu + percentili iz hexa — ono što karta prikazuje.
   *
   * Ocjena UVIJEK dolazi iz znanstvenog modela (`for-location`); hex daje samo
   * ono što samo on ima: `percentileRank`, `zonePercentiles`, `primaryZoneKey`,
   * `h3Index`. To je cijela svrha „hybrid" načina i razlog zašto se ne smije
   * vratiti na `hexNorm.totalScore` — hex je osam makrogrupa jednake važnosti i
   * ne čita nijednu težinu iz `Categories`, pa se zbroj prikazanih kategorija ne
   * bi slagao s prikazanom ukupnom ocjenom.
   *
   * `source` koji NIJE 'hybrid' preskače hex u cijelosti — nema što spojiti.
   */
  async scoreForLocationWithZones(
    { lat, lon, buildingGeometry, categoryOverrides, categoryImportance },
    { source, signal } = {}
  ) {
    const cfg = await getEffectiveScoringConfig();
    const effectiveSource = source || cfg.locationScoreSource;

    const scorePromise = this.scoreForLocation(
      { lat, lon, buildingGeometry, categoryOverrides, categoryImportance },
      { signal }
    );

    if (effectiveSource !== 'hybrid') {
      return { ...(await scorePromise), _source: effectiveSource };
    }

    const params = new URLSearchParams({
      lat: String(lat),
      lon: String(lon),
      resolution: String(cfg.hexResolution),
    });
    if (cfg.hexScoringVersion) params.set('version', cfg.hexScoringVersion);

    const [scoreJson, hexRes] = await Promise.all([
      scorePromise,
      /* ⚠ HEX PAD NE SMIJE SRUŠITI OCJENU. Prije je 404 (nema precomputed hexa
         za tu lokaciju) bacao grešku i lokacija nije dobila NIKAKVU ocjenu.
         Sada percentili izostanu — „izvještaj ih izostavi, ne procijeni". */
      fetch(`${API_BASE_URL}/hexscore/location?${params}`, {
        method: 'GET',
        headers: this.getHeaders(),
        signal,
      }).catch((err) => {
        if (err?.name === 'AbortError') throw err;
        console.warn('hexscore/location nedostupan — ocjena ide bez percentila', err);
        return null;
      }),
    ]);

    let hexNorm = null;
    if (hexRes && hexRes.ok) {
      try {
        hexNorm = normalizeHexLocationToScienceResult(await hexRes.json());
      } catch {
        hexNorm = null; // neispravan hex zapis nije razlog da nema ocjene
      }
    }

    // `totalScore` se NE prepisuje — dolazi iz API-ja, kao i kategorije.
    return {
      ...scoreJson,
      primaryZoneKey: hexNorm?.primaryZoneKey ?? scoreJson?.primaryZoneKey ?? null,
      zonePercentiles: hexNorm?.zonePercentiles ?? scoreJson?.zonePercentiles ?? null,
      percentileRank: hexNorm?.percentileRank ?? scoreJson?.percentileRank ?? null,
      h3Index: hexNorm?.h3Index ?? scoreJson?.h3Index ?? null,
      _source: 'hybrid',
      _imputedMeta: hexNorm?._imputedMeta ?? scoreJson?._imputedMeta ?? null,
    };
  }

  async calculateScoresFromData(request, { source } = {}) {
    try {
      const cfg = await getEffectiveScoringConfig();
      const effectiveSource = source || cfg.locationScoreSource;

      if (effectiveSource === 'hex') {
        const loc = request?.location;
        if (loc == null || loc.latitude == null || loc.longitude == null) {
          throw new Error('Location (latitude/longitude) is required for hex score');
        }
        const params = new URLSearchParams({
          lat: String(loc.latitude),
          lon: String(loc.longitude),
          resolution: String(cfg.hexResolution),
        });
        if (cfg.hexScoringVersion) {
          params.set('version', cfg.hexScoringVersion);
        }
        const response = await fetch(`${API_BASE_URL}/hexscore/location?${params}`, {
          method: 'GET',
          headers: this.getHeaders(),
        });

        if (!response.ok) {
          const text = await response.text().catch(() => '');
          throw new Error(
            response.status === 404
              ? 'Nema precomputed hex podataka za ovu lokaciju. Pokrenite precompute skriptu.'
              : `HTTP error! status: ${response.status} ${text}`.trim()
          );
        }

        const dto = await response.json();
        return normalizeHexLocationToScienceResult(dto);
      }

      if (effectiveSource === 'hybrid') {
        const loc = request?.location;
        if (loc == null || loc.latitude == null || loc.longitude == null) {
          throw new Error('Location (latitude/longitude) is required for hybrid score');
        }
        const params = new URLSearchParams({
          lat: String(loc.latitude),
          lon: String(loc.longitude),
          resolution: String(cfg.hexResolution),
        });
        if (cfg.hexScoringVersion) {
          params.set('version', cfg.hexScoringVersion);
        }
        const hexUrl = `${API_BASE_URL}/hexscore/location?${params}`;
        const apiUrl = `${API_BASE_URL}/Score/calculate-science`;
        const [apiRes, hexRes] = await Promise.all([
          fetch(apiUrl, {
            method: 'POST',
            headers: this.getHeaders(),
            body: JSON.stringify(request),
          }),
          fetch(hexUrl, {
            method: 'GET',
            headers: this.getHeaders(),
          }),
        ]);

        if (!apiRes.ok) {
          throw new Error(`HTTP error! status: ${apiRes.status}`);
        }

        /* ⚠ OCJENA DOLAZI IZ API-ja, PERCENTILI IZ HEXA — i to je cijela svrha
           „hybrid" načina.

           Prije je `total` bio `hexNorm.totalScore`, dakle 15-minutni gradski
           indeks, dok su kategorije dolazile iz znanstvenog modela. To su DVA
           RAZLIČITA ALGORITMA (v. `HEX_SCORE_V2_REFERENCE.md`): hex je osam
           makrogrupa jednake važnosti i ne čita nijednu težinu iz `Categories`.
           Posljedica je bila da se zbroj prikazanih kategorija ne slaže s
           prikazanom ukupnom ocjenom, i da operater na `/map` prosuđuje lokaciju
           po metrici koju kupac nikad ne vidi — kupčev put
           (`POST /api/customer/score`) uvijek koristi znanstveni model.

           Hex ostaje za ono što samo on ima: percentile i zonu.

           ⚠ I NJEGOV PAD VIŠE NE RUŠI OCJENU. Prije je 404 (nema precomputed
           hexa za tu lokaciju) bacao grešku i lokacija nije dobila NIKAKVU
           ocjenu. Sada ocjena stigne iz API-ja, a percentili se izostave —
           „izvještaj ih izostavi, ne procijeni". */
        const apiJson = await apiRes.json();

        let hexNorm = null;
        if (hexRes.ok) {
          try {
            hexNorm = normalizeHexLocationToScienceResult(await hexRes.json());
          } catch {
            hexNorm = null;   // neispravan hex zapis nije razlog da nema ocjene
          }
        }

        if (apiJson && Array.isArray(apiJson)) {
          // Goli niz nema ukupnu ocjenu; nju u tom obliku ionako računa pozivatelj.
          return {
            categories: apiJson,
            penaltyApplied: null,
            primaryZoneKey: hexNorm?.primaryZoneKey ?? null,
            zonePercentiles: hexNorm?.zonePercentiles ?? null,
            percentileRank: hexNorm?.percentileRank ?? null,
            h3Index: hexNorm?.h3Index ?? null,
            _source: 'hybrid',
            _imputedMeta: hexNorm?._imputedMeta ?? null,
          };
        }
        if (apiJson && apiJson.categories) {
          // `totalScore` se NE prepisuje — dolazi iz API-ja, kao i kategorije.
          return {
            ...apiJson,
            primaryZoneKey: hexNorm?.primaryZoneKey ?? apiJson.primaryZoneKey ?? null,
            zonePercentiles: hexNorm?.zonePercentiles ?? apiJson.zonePercentiles ?? null,
            percentileRank: hexNorm?.percentileRank ?? apiJson.percentileRank ?? null,
            h3Index: hexNorm?.h3Index ?? apiJson.h3Index ?? null,
            _source: 'hybrid',
            _imputedMeta: hexNorm?._imputedMeta ?? apiJson._imputedMeta ?? null,
          };
        }
        return apiJson;
      }

      const response = await fetch(`${API_BASE_URL}/Score/calculate-science`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(request)
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Calculate a single aggregated location score (1–10) from POI data.
   * This calls the lightweight /Score/location-score-from-data endpoint which
   * uses the new LocationScoringService on the backend.
   *
   * @param {Object} request - Location score calculation request
   * @param {Array} request.pointPois - Array of point POI groups by category.
   * Each POI should include `distanceMeters` (and optionally `areaSquareMeters`).
   * @param {number} request.maxDistanceMeters - Max distance in meters (optional).
   * @param {number} request.parkAreaScaleFactor - Area scoring scale factor (optional).
   * @returns {Promise<Object>} Object with a single `score` field.
   */
  async calculateLocationScoreFromData(request) {
    try {
      const response = await fetch(`${API_BASE_URL}/Score/location-score-from-data`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(request)
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Forward geocode a free-text address string into coordinates (Lat, Lon).
   * Uses the backend GeocodingController.
   * @param {string} address
   * @returns {Promise<{lat: number, lon: number}>}
   */
  async forwardGeocode(address) {
    try {
      const response = await fetch(`${API_BASE_URL}/Geocoding/forward`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(address)
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Get a car route between a list of locations (CoordinateModel: { lat, lon }).
   * Returns the raw Valhalla RouteResponse; caller can read trip.summary.length/time.
   * @param {Array<{lat: number, lon: number}>} locations
   */
  async getCarRoute(locations) {
    try {
      const response = await fetch(`${API_BASE_URL}/Routing/car-route`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ locations })
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Get a TomTom car route between locations with traffic-aware predictions.
   * @param {Array<{lat: number, lon: number}>} locations
   * @param {string|null} departAt - Optional ISO datetime string
   */
  async getTomTomCarRoute(locations, departAt = null) {
    try {
      const payload = { locations };
      if (departAt) {
        payload.departAt = departAt;
      }

      const response = await fetch(`${API_BASE_URL}/Routing/car-route-tomtom`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Get a pedestrian route between a list of locations (CoordinateModel: { lat, lon }).
   * @param {Array<{lat: number, lon: number}>} locations
   */
  async getPedestrianRoute(locations) {
    try {
      const response = await fetch(`${API_BASE_URL}/Routing/pedestrian-route`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ locations })
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }

  /**
   * Get a transit trip plan from OpenTripPlanner (OTP v2 GraphQL proxy).
   * @param {Object} request
   * @param {number} request.fromLat
   * @param {number} request.fromLon
   * @param {number} request.toLat
   * @param {number} request.toLon
   * @param {string} [request.modes] - CSV string of modes, e.g. "WALK,TRANSIT"
   * @param {string} [request.date] - YYYY-MM-DD
   * @param {string} [request.time] - HH:mm
   * @param {boolean} [request.arriveBy]
   */
  async getOtpTripPlan(request) {
    try {
      const response = await fetch(`${API_BASE_URL}/otp2/trip-plan`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(request)
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      throw error;
    }
  }
  // ── Shapefile Import ────────────────────────────────────────────────────────

  /**
   * Import WGS84 lon/lat GeoJSON into a new PostGIS table (geometry SRID 3765).
   *
   * @param {{ tableName, geometryType, selectedFields: Array<{name,type}>, features: Array }} payload
   * @returns {Promise<{success: boolean, tableName: string, recordsInserted: number, geometryType: string, message: string}>}
   */
  async importShapefile(payload) {
    const response = await fetch(`${API_BASE_URL}/ShapefileImport/import`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`Import failed (${response.status}): ${text}`);
    }

    return await response.json();
  }
}

export default ConfigurationManagerService;
