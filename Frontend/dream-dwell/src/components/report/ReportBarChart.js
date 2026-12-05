import React from 'react';
import './report.css';

/**
 * Vodoravne trake iz opisa `utils/reportCharts.js` (`kind: 'bars'`).
 *
 * Komponenta samo CRTA: retke, redoslijed, tekst uz traku i ljestvicu bira
 * opis, isti koji crtaju Word i PDF. Ovdje se ne zaokružuje i ne bira ništa.
 *
 * Stupac vrijednosti ima stalnu širinu, da sve trake dijele istu os — traka
 * koja završava ranije jer joj je natpis dulji pokazala bi krivi omjer.
 * Vrijednost je uvijek ispisana uz traku; boja ne nosi podatak sama.
 */
const hex = (c) => `#${c}`;
const pct = (v, max) => `${Math.max(0, Math.min(1, (Number(v) || 0) / max)) * 100}%`;

const Legend = ({ items }) => (
  <div className="rc-legend">
    {items.map((s) => (
      <span key={s.key} className="rc-legend-item">
        <span className="rc-swatch" style={{ background: hex(s.color) }} aria-hidden="true" />
        {s.label}
      </span>
    ))}
  </div>
);

const ReportBarChart = ({ chart }) => {
  if (chart?.kind !== 'bars' || !chart.rows?.length || !chart.series?.length) return null;
  const { series, rows, max, layout } = chart;
  const nested = layout === 'nested';
  const outer = series[0];

  return (
    <figure className={`rc-chart ${nested ? 'rc-chart-nested' : 'rc-chart-grouped'}`}>
      <figcaption className="rc-title">{chart.title}</figcaption>
      {chart.legend?.length > 1 && <Legend items={chart.legend} />}
      <div className="rc-rows">
        {rows.map((row) => (
          <div key={row.label} className="rc-row">
            <div className="rc-label">{row.label}</div>
            {nested ? (
              <div className="rc-line">
                <div className="rc-track">
                  {/* Najšira serija prva, uže preko nje — 5 min leži unutar 10 min. */}
                  {/* Nula se ne crta: traka minimalne širine bi nulu pokazala kao „malo". */}
                  {series.map((s, i) => (row.values[s.key] > 0 ? (
                    <div
                      key={s.key}
                      className={`rc-bar${i > 0 ? ' rc-bar-inner' : ''}`}
                      style={{ width: pct(row.values[s.key], max), background: hex(s.color) }}
                      title={`${s.label}: ${row.texts[s.key]}`}
                    />
                  ) : null))}
                </div>
                <span className="rc-value">{row.texts[outer.key]}</span>
              </div>
            ) : (
              <div className="rc-group">
                {series.map((s) => (
                  <div key={s.key} className="rc-line">
                    <div className="rc-track">
                      {row.values[s.key] > 0 && (
                        <div
                          className="rc-bar"
                          style={{ width: pct(row.values[s.key], max), background: hex(s.color) }}
                          title={`${s.label}: ${row.texts[s.key]}`}
                        />
                      )}
                    </div>
                    <span className="rc-value">{row.texts[s.key]}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      {chart.caption && <p className="rc-caption">{chart.caption}</p>}
    </figure>
  );
};

export default ReportBarChart;
