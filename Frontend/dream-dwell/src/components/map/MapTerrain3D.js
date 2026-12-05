import React, { useEffect } from 'react';
import { Source, useMap } from 'react-map-gl/maplibre';
import {
  TERRAIN_3D_SOURCE_ID,
  TERRAIN_EXAGGERATION,
  hasTerrainSource,
  terrainDemSourceProps,
} from '../../config/terrainConfig';

/**
 * Čita li teren iz izvora koji više nije izvor trenutnog stila?
 *
 * Viđeno u pregledniku (maplibre 4.7, zamjena podloge): dok se novi stil
 * učitava, `getTerrain()` i dalje vraća `{ source: 'dd-terrain-3d' }`, a teren
 * drži predmemoriju pločica STAROG stila — bez greške i bez događaja. U
 * uobičajenom tijeku maplibre pri učitavanju stila sam skine teren i ova ga
 * komponenta vrati (provjereno: Positron → Dark Matter → Positron, visina
 * ostaje ista). Ova provjera je OBRANA za tijek u kojem stil ne prolazi kroz
 * puno učitavanje (uspješan diff), pa bi usporedba po imenu izvora propustila
 * zastarjelu vezu; usporedba po instanci je ne propušta.
 *
 * Gleda unutrašnjost maplibrea (4.x: `map.terrain.sourceCache.sourceCache`).
 * Ako je ona drukčija u nekoj budućoj verziji, vraća `false` i ostaje rezerva:
 * ponovno vezanje nakon `style.load` (v. `MapTerrain3D`).
 */
export function terrainBoundToStaleSource(map, sourceId) {
  try {
    const bound = map?.terrain?.sourceCache?.sourceCache;
    const live = map?.style?.sourceCaches?.[sourceId];
    return bound !== undefined && live !== undefined && bound !== live;
  } catch {
    return false;
  }
}

/**
 * Postavi (ili skini) 3D teren na karti — SAMO kad se stanje stvarno mijenja.
 *
 * ZAŠTO NE `terrain` PROP IZ `react-map-gl`
 * ────────────────────────────────────────
 * react-map-gl 7.1 na SVAKI `sourcedata` događaj zove `setTerrain`, a
 * maplibre 4.7 pri svakom pozivu gradi novi `Terrain` i novu render-teksturu.
 * `sourcedata` stiže za svaku učitanu pločicu — teren bi se rušio i gradio
 * desetke puta u sekundi (treperenje, pad performansi). Ovdje se uspoređuje s
 * `map.getTerrain()` i zove samo kad je drukčije.
 *
 * Ponovna primjena na `styledata`/`sourcedata` ostaje: promjena podloge na
 * internoj karti briše sve izvore, pa teren treba vratiti čim se izvor
 * visina ponovno doda.
 *
 * @returns {boolean} je li teren uključen (za testove i pozivatelje)
 */
export function applyTerrain(map, {
  enabled,
  sourceId = TERRAIN_3D_SOURCE_ID,
  exaggeration = TERRAIN_EXAGGERATION,
  force = false,
}) {
  if (!map || typeof map.setTerrain !== 'function') return false;
  try {
    const current = typeof map.getTerrain === 'function' ? map.getTerrain() : null;
    if (!enabled) {
      if (current) map.setTerrain(null);
      return false;
    }
    if (!map.getSource(sourceId)) {
      /* Zamjena podloge zna maknuti izvor dok ga teren još drži (maplibre
         tada crta iz uništene predmemorije pločica). Skini teren odmah;
         vratit će se čim react-map-gl ponovno doda izvor (`sourcedata`). */
      if (current && current.source === sourceId) map.setTerrain(null);
      return false;
    }
    if (
      !force
      && current
      && current.source === sourceId
      && current.exaggeration === exaggeration
      && !terrainBoundToStaleSource(map, sourceId)
    ) {
      return true;
    }
    map.setTerrain({ source: sourceId, exaggeration });
    return true;
  } catch {
    // Stil usred zamjene (podloga se mijenja) — sljedeći `styledata` pokuša opet.
    return false;
  }
}

/**
 * Izvor visina + 3D teren, za bilo koju `react-map-gl` kartu. Stavlja se kao
 * dijete `<Map>`. Izvor ostaje montiran i kad je teren ugašen: maplibre ne
 * vuče pločice izvora kojeg ništa ne koristi, a skidanje izvora koji teren još
 * drži bi bacilo grešku.
 *
 * Samo PRIKAZ. Sjene i osunčanost računaju se za ravno tlo (v. `solarMath`) —
 * zato teren nije uvjet ni za jedan broj u izvještaju.
 */
export default function MapTerrain3D({ enabled = true, exaggeration = TERRAIN_EXAGGERATION }) {
  const { current: mapRef } = useMap();
  const map = mapRef && typeof mapRef.getMap === 'function' ? mapRef.getMap() : null;
  const on = enabled && hasTerrainSource();

  useEffect(() => {
    if (!map) return undefined;
    /* NAKON NOVOG STILA TEREN SE VEŽE NANOVO — rezerva uz
       `terrainBoundToStaleSource`, za slučaj da se unutrašnjost maplibrea
       promijeni pa provjera po instanci više ne vidi ništa. */
    let stale = false;
    const onStyleLoad = () => { stale = true; };
    const sync = () => {
      if (applyTerrain(map, { enabled: on, exaggeration, force: stale && on })) stale = false;
    };
    sync();
    map.on('style.load', onStyleLoad);
    map.on('styledata', sync);
    map.on('sourcedata', sync);
    return () => {
      map.off('style.load', onStyleLoad);
      map.off('styledata', sync);
      map.off('sourcedata', sync);
      // Skida se PRIJE izvora (roditelj se čisti prije djeteta).
      applyTerrain(map, { enabled: false });
    };
  }, [map, on, exaggeration]);

  if (!hasTerrainSource()) return null;
  return <Source id={TERRAIN_3D_SOURCE_ID} {...terrainDemSourceProps()} />;
}
