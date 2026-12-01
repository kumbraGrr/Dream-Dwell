/**
 * Konfiguracija izvora visina (zasjenjenje terena na kupčevoj karti).
 *
 * Modul čita `process.env` pri UČITAVANJU, pa svaki test mora modul učitati
 * iznova s vlastitim okruženjem — `jest.resetModules()` + `require` unutar
 * `jest.isolateModules`. Obični `import` na vrhu datoteke bi zaledio prvu
 * pročitanu vrijednost i svi bi testovi mjerili istu stvar.
 */

/** Učitaj modul svjež, s okruženjem koje test zada. */
function loadWith(env) {
  const original = { ...process.env };
  Object.keys(env).forEach((k) => {
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  });
  let mod;
  jest.isolateModules(() => {
    // eslint-disable-next-line global-require
    mod = require('./terrainConfig');
  });
  process.env = original;
  return mod;
}

describe('izvor visina dolazi iz konfiguracije', () => {
  it('bez varijable ostaje zatečeni AWS izvor', () => {
    /* Ova izmjena mijenja GDJE se odluka donosi, ne KOJU. Da se promijenilo
       oboje odjednom, pri kvaru se ne bi znalo koje je od dvoje krivo.
       DOKAZ DA PADA: promijeni `DEFAULT_TERRAIN_TILES`. */
    const m = loadWith({ REACT_APP_TERRAIN_TILES_URL: undefined });
    expect(m.TERRAIN_TILES_URL).toContain('elevation-tiles-prod');
    expect(m.hasTerrainSource()).toBe(true);
  });

  it('vlastiti URL pregazi zadani', () => {
    const m = loadWith({ REACT_APP_TERRAIN_TILES_URL: 'https://dem.example/{z}/{x}/{y}.png' });
    expect(m.TERRAIN_TILES_URL).toBe('https://dem.example/{z}/{x}/{y}.png');
  });

  it('PRAZNA varijabla GASI zasjenjenje — to je izbor, ne kvar', () => {
    /* Razlika između „nitko nije odlučio" (nepostavljeno → zadano) i
       „odlučeno je da ga nema" (prazno → null). Bez nje se zasjenjenje ne bi
       dalo ugasiti drukčije nego izmjenom koda — a instalacija bez prava na
       DEM izvor mora moći isporučiti kartu bez njega.
       DOKAZ DA PADA: zamijeni čitanje s `process.env.X || DEFAULT` — prazan
       niz je falsy, pa bi se vratio zadani URL i gašenje ne bi postojalo. */
    const m = loadWith({ REACT_APP_TERRAIN_TILES_URL: '' });
    expect(m.TERRAIN_TILES_URL).toBeNull();
    expect(m.hasTerrainSource()).toBe(false);
  });

  it('sami razmaci se čitaju kao prazno', () => {
    const m = loadWith({ REACT_APP_TERRAIN_TILES_URL: '   ' });
    expect(m.hasTerrainSource()).toBe(false);
  });

  it('kodiranje se može promijeniti, zadano je terrarium', () => {
    // Krivo kodiranje daje brda ondje gdje su doline — mora biti podesivo uz URL.
    expect(loadWith({}).TERRAIN_ENCODING).toBe('terrarium');
    expect(loadWith({ REACT_APP_TERRAIN_ENCODING: 'mapbox' }).TERRAIN_ENCODING).toBe('mapbox');
  });

  it('smeće u maxzoomu pada na 14, ne na NaN', () => {
    /* Maplibre s `NaN` maxzoomom prestane tražiti pločice BEZ ijedne poruke —
       zasjenjenje tiho nestane, a konfiguracija izgleda ispravno.
       DOKAZ DA PADA: zamijeni provjeru s `parseInt(...) || 14` i pošalji `0`;
       ili makni `Number.isFinite` i pošalji „abc" — vrijednost postane NaN. */
    expect(loadWith({ REACT_APP_TERRAIN_MAXZOOM: 'abc' }).TERRAIN_MAXZOOM).toBe(14);
    expect(loadWith({ REACT_APP_TERRAIN_MAXZOOM: '0' }).TERRAIN_MAXZOOM).toBe(14);
    expect(loadWith({ REACT_APP_TERRAIN_MAXZOOM: '-3' }).TERRAIN_MAXZOOM).toBe(14);
    expect(loadWith({ REACT_APP_TERRAIN_MAXZOOM: '12' }).TERRAIN_MAXZOOM).toBe(12);
  });
});
