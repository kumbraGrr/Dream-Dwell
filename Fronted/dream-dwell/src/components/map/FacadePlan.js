import React, { useMemo } from 'react';

/**
 * Mini tlocrt zgrade sa stranama svijeta.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Birač fasada je prvo bio samo niz kratica — „S · JZ · I". Kratica ti kaže
 * IME strane, ali ne i KOJA je to strana ove konkretne zgrade, pa čovjek ne
 * može povezati gumb s onim što vidi na karti.
 *
 * Ovaj tlocrt to zatvara: sjever je gore, pročelja su nacrtana na svojim
 * mjestima, slovo stoji izvan zida na koji se odnosi, a žuta zraka pokazuje
 * gdje je Sunce u odabranom trenutku. Odnos „ovo pročelje ↔ ovaj gumb ↔ ovaj
 * zid na karti" postaje vidljiv umjesto da se pamti.
 *
 * Tlocrt je i sam birač — klik na zid bira tu stranu.
 */

const SIZE = 168;
/** Rub za slova i strelicu sjevera; bez njega labeli izlaze iz viewBoxa. */
const PAD = 26;
const RAD = Math.PI / 180;

/** Smjer prema van (jedinični vektor u lokalnim metrima) za dani azimut. */
function outward(azDeg) {
  return { x: Math.sin(azDeg * RAD), y: Math.cos(azDeg * RAD) };
}

const FacadePlan = ({ ring, lat, facades, facadeAz, onPick, sunAzimuth = null, sunUp = false }) => {
  const plan = useMemo(() => {
    if (!Array.isArray(ring) || ring.length < 4 || !facades?.length) return null;

    const mPerLon = 111132 * Math.cos(lat * RAD);
    const lon0 = ring.reduce((s, p) => s + p[0], 0) / ring.length;
    const lat0 = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    const toLocal = (lon, la) => ({ x: (lon - lon0) * mPerLon, y: (la - lat0) * 111132 });

    const pts = ring.map((p) => toLocal(p[0], p[1]));
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const spanM = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 4);
    const scale = (SIZE - 2 * PAD) / spanM;

    // Ekran: x desno = istok, y dolje = JUG, pa se sjever mora invertirati.
    const proj = (p) => ({ x: SIZE / 2 + p.x * scale, y: SIZE / 2 - p.y * scale });

    const outline = pts.map((p) => proj(p));

    const walls = facades.map((f) => {
      const mid = proj(toLocal(f.mid.lon, f.mid.lat));
      const n = outward(f.azimuth);
      // Zid je okomit na vanjsku normalu.
      const along = { x: -n.y, y: n.x };
      const halfPx = (f.lengthM / 2) * scale;
      return {
        az: f.azimuth,
        compass: f.compass,
        short: f.short,
        label: f.label,
        lengthM: f.lengthM,
        x1: mid.x + along.x * halfPx,
        y1: mid.y - along.y * halfPx,
        x2: mid.x - along.x * halfPx,
        y2: mid.y + along.y * halfPx,
        // Slovo i strelica idu IZVAN zida, u smjeru u koji pročelje gleda.
        lx: mid.x + n.x * 15,
        ly: mid.y - n.y * 15,
        tx: mid.x + n.x * 9,
        ty: mid.y - n.y * 9,
        mx: mid.x,
        my: mid.y,
      };
    });

    let sunRay = null;
    if (sunAzimuth != null && sunUp) {
      const s = outward(sunAzimuth);
      sunRay = {
        x: SIZE / 2 + s.x * (SIZE / 2 - 6),
        y: SIZE / 2 - s.y * (SIZE / 2 - 6),
      };
    }

    return { outline, walls, sunRay };
  }, [ring, lat, facades, facadeAz, sunAzimuth, sunUp]);

  if (!plan) return null;

  return (
    <svg className="sl-plan" viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label="Tlocrt zgrade sa stranama svijeta">
      {/* Sjever gore — jedina orijentacija koju čovjek ne mora provjeravati. */}
      <g className="sl-plan-north">
        <line x1={SIZE / 2} y1={10} x2={SIZE / 2} y2={2} />
        <polygon points={`${SIZE / 2},0 ${SIZE / 2 - 4},7 ${SIZE / 2 + 4},7`} />
        <text x={SIZE / 2 + 8} y={9}>S</text>
      </g>

      {plan.sunRay && (
        <g className="sl-plan-sun">
          <line x1={SIZE / 2} y1={SIZE / 2} x2={plan.sunRay.x} y2={plan.sunRay.y} />
          <circle cx={plan.sunRay.x} cy={plan.sunRay.y} r={5} />
        </g>
      )}

      <polygon
        className="sl-plan-outline"
        points={plan.outline.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
      />

      {plan.walls.map((w) => {
        const on = facadeAz === w.az;
        return (
          <g
            key={w.az}
            className={`sl-plan-wall${on ? ' sl-plan-on' : ''}`}
            onClick={() => onPick(w.az)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onPick(w.az); }}
          >
            <title>{`${w.label} · ${w.lengthM} m pročelja · azimut ${w.az}°`}</title>
            {/* Široka nevidljiva linija: pogoditi 2 px zid mišem je mučenje. */}
            <line className="sl-plan-hit" x1={w.x1} y1={w.y1} x2={w.x2} y2={w.y2} />
            <line className="sl-plan-edge" x1={w.x1} y1={w.y1} x2={w.x2} y2={w.y2} />
            <line className="sl-plan-tick" x1={w.mx} y1={w.my} x2={w.tx} y2={w.ty} />
            <text className="sl-plan-lbl" x={w.lx} y={w.ly}>{w.short}</text>
          </g>
        );
      })}
    </svg>
  );
};

export default FacadePlan;
