import React from 'react';
import { decHr } from '../../utils/hrFormat';
import './report.css';

/**
 * „Informativni slojevi" (1.7 u web izvještaju).
 *
 * ŠTO SU TO
 * ─────────
 * Slojevi koje je operater označio kao informativne: NE ulaze u ocjenu, ali
 * nose kontekst koji mijenja odluku — namjena prostora, status zone, klizišta,
 * napomene uz sloj. Do sada su postojali samo u prodanom izvještaju; kupčeva
 * stranica ih nije imala jer joj model nije dobivao poligone.
 *
 * ZNAČKA „NE UTJEČE NA OCJENU" NIJE UKRAS
 * ──────────────────────────────────────
 * Bez nje čitatelj vidi zonu klizišta ispod ocjene 7,4 i zaključi da je ocjena
 * pogrešna. Značka odgovara na pitanje prije nego se postavi.
 *
 * UDALJENOST SE PIŠE SAMO ZA TOČKE. Za poligon je odgovor „unutar zone" ili
 * „izvan zone" — udaljenost do težišta velike nepravilne zone je broj koji ne
 * znači ništa (težište može biti kilometrima od ruba uz samu parcelu).
 *
 * Tekstovi su prepisani doslovno iz `SharedReportView`, uključujući i to da su
 * zadane vrijednosti prijevoda hrvatske: kupčeva stranica nema `i18n` kontekst
 * pa bi ključ bez zadane vrijednosti ispisao sam ključ.
 *
 * PODJELA PO ZONAMA (`multiZoneSummary`)
 * ─────────────────────────────────────
 * „60 % M1 - mješovita, 40 % Z1 - zaštitno zelenilo" za parcelu koja leži preko
 * dvije namjene. Model je to računao od početka, a nijedan renderer nije
 * prikazivao — i uvijek je bilo `null`, jer je backend `overlapRatio` računao
 * pa bacao. Sada ga šalje (`PolygonGenericConfigTypedModel.OverlapRatio`), a
 * ova komponenta ga crta na OBA ekrana odjednom.
 *
 * Ostaje `null` kad tlocrt zgrade nije poslan (`BuildingGeometry`) — tada se
 * omjer nema s čime računati i rečenica izostane. To je točno: izmišljen
 * postotak namjene je gori od izostale rečenice.
 */

const HINT = 'Slojevi označeni kao informativni — ne ulaze u izračun ocjene, ali nose kontekstualne podatke za lokaciju (npr. namjena prostora, status zone, napomene).';
const BADGE = 'INFO · ne utječe na ocjenu';

const fmtDistance = (m) => (m < 1000 ? `${m} m` : `${decHr(m / 1000, 2)} km`);

const InfoLayers = ({ layers, hint = HINT, badge = BADGE, insideLabel = 'Unutar zone', outsideLabel = 'Izvan zone' }) => {
  if (!Array.isArray(layers) || layers.length === 0) return null;

  return (
    <>
      <p className="sr-body-muted" style={{ marginTop: 0, marginBottom: 12, fontSize: '0.8rem' }}>
        {hint}
      </p>
      <div className="sr-info-layers">
        {layers.map((layer, li) => (
          <div key={`${layer.rawCategory || layer.category}-${li}`} className="sr-info-layer-block">
            <div className="sr-info-layer-header">
              <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#0f172a' }}>
                {layer.category}
              </div>
              <span className="sr-info-badge">{badge}</span>
            </div>
            {layer.multiZoneSummary && (
              <p className="sr-body-muted" style={{ margin: '4px 0 8px', fontSize: '0.8rem' }}>
                Podjela po zonama: {layer.multiZoneSummary}
              </p>
            )}
            {layer.items.map((item, ii) => (
              <div key={ii} className="sr-info-layer-item">
                <div className="sr-info-layer-item-header">
                  <div style={{ fontWeight: 600, color: '#111827', fontSize: '0.875rem', flex: 1, minWidth: 0 }}>
                    {item.title}
                  </div>
                  {item.isPolygon && item.containsSearchedLocation === true && (
                    <span style={{ fontSize: '0.7rem', color: '#15803d', fontWeight: 600, whiteSpace: 'nowrap' }}>
                      {insideLabel}
                    </span>
                  )}
                  {item.isPolygon && item.containsSearchedLocation === false && (
                    <span style={{ fontSize: '0.7rem', color: '#64748b', whiteSpace: 'nowrap' }}>
                      {outsideLabel}
                    </span>
                  )}
                  {!item.isPolygon && item.distanceM != null && (
                    <span style={{ fontSize: '0.7rem', color: '#64748b', whiteSpace: 'nowrap' }}>
                      {fmtDistance(item.distanceM)}
                    </span>
                  )}
                </div>
                {item.columns?.length > 0 && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 10px', fontSize: '0.78rem' }}>
                    {item.columns.map((col, ci) => (
                      <React.Fragment key={ci}>
                        <span style={{ color: '#64748b' }}>{col.name}:</span>
                        <span style={{ color: '#0f172a', wordBreak: 'break-word' }}>{col.value}</span>
                      </React.Fragment>
                    ))}
                  </div>
                )}
                {item.locationNote && (
                  <div className="sr-info-layer-note">{item.locationNote}</div>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
    </>
  );
};

export default InfoLayers;
