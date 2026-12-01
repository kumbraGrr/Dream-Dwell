import React from 'react';
import './report.css';

/**
 * Raspon traženih cijena P25–P75 s oznakom sredine — iz opisa
 * `utils/reportCharts.js` (`kind: 'range'`), istog koji crtaju Word i PDF.
 *
 * Os ne počinje od nule namjerno: pitanje je „gdje je sredina unutar
 * uobičajenog raspona", a od nule bi cijeli raspon bio uska traka na kraju.
 * Zato su krajevi raspona uvijek ispisani brojkom.
 */
const hex = (c) => `#${c}`;

const PriceRangeChart = ({ chart }) => {
  if (chart?.kind !== 'range') return null;
  const span = chart.axisMax - chart.axisMin;
  if (!(span > 0)) return null;
  const at = (v) => ((v - chart.axisMin) / span) * 100;
  const { low, mid, high, colors } = chart;

  return (
    <figure className="rc-chart">
      <figcaption className="rc-title">{chart.title}</figcaption>
      <div className="rc-range" role="img" aria-label={`${low.label} ${low.text}, ${mid.label} ${mid.text}, ${high.label} ${high.text}`}>
        {/* Natpis sredine je stegnut uz rubove, da na uskom ekranu ne ispadne. */}
        <div className="rc-range-mid" style={{ left: `clamp(5em, ${at(mid.value)}%, calc(100% - 5em))` }}>
          <span className="rc-range-k">{mid.label}</span> {mid.text}
        </div>
        <div className="rc-range-track" style={{ background: hex(colors.track) }}>
          <div
            className="rc-range-band"
            style={{ left: `${at(low.value)}%`, width: `${at(high.value) - at(low.value)}%`, background: hex(colors.band) }}
          />
          <div className="rc-range-tick" style={{ left: `${at(mid.value)}%`, background: hex(colors.mid) }} />
        </div>
        <div className="rc-range-ends">
          <span className="rc-range-end" style={{ left: `${at(low.value)}%` }}>
            <span className="rc-range-k">{low.label}</span>
            {low.text}
          </span>
          <span className="rc-range-end rc-range-end-high" style={{ left: `${at(high.value)}%` }}>
            <span className="rc-range-k">{high.label}</span>
            {high.text}
          </span>
        </div>
      </div>
      {chart.caption && <p className="rc-caption">{chart.caption}</p>}
    </figure>
  );
};

export default PriceRangeChart;
