import React from 'react';
import { getCategoryDisplayName } from '../../utils/categoryLabel';
import { categoryShowsNegativeImpact, hiddenInReport } from '../../utils/scoreCategoryFlags';
import { formatScoreCategoryMetaHr } from '../../utils/locationScoreFormat';
import { getScoreColor, formatScore } from './scoreScale';
import './report.css';

/**
 * Ocjene po kategorijama — kartice s trakom, brojem sadržaja i najbližom
 * udaljenošću.
 *
 * FILTER JE OVDJE, NE U STRANICI
 * ──────────────────────────────
 * `includeInTotals !== false` odsijeca kategorije koje ne ulaze u ukupnu
 * ocjenu. To je pravilo prikaza ocjena, ne svojstvo jedne stranice — da svaka
 * stranica filtrira sama, prva koja to zaboravi pokazala bi kategoriju koja u
 * zbroju ne sudjeluje, uz ukupnu ocjenu koja je ne sadrži. Idempotentno je, pa
 * je bezopasno i kad pozivatelj proslijedi već filtriran popis.
 *
 * Podnosi oba oblika ključeva (`score`/`Score`, `count`/`Count`…) jer snimke
 * starijih izvještaja nose PascalCase iz C#-a, a živi odgovor camelCase.
 *
 * @param {Array}    categories  retci ocjena iz modela
 * @param {Function} [t]         i18n prevoditelj za nazive kategorija (interni
 *                               alat ga ima; kupčeva stranica nema i ne treba)
 * @param {object}   [scoreReach] doseg od 15 min hoda iz modela
 *                               (`utils/walkReach15.js`); bez njega linija
 *                               ostaje broj iz ocjene (stare snimke)
 * @param {number[]} [hiddenCategoryIds] kategorije koje izvještaj ne prikazuje
 *                               (`Categories.ShowInReport`, iz modela:
 *                               `categoryDisplay.hiddenCategoryIds`). Ocjena ih
 *                               i dalje sadrži; ovo je samo prikaz.
 */
const ScoreGrid = ({ categories, t, scoreReach = null, hiddenCategoryIds = null }) => {
  const rows = (categories || []).filter(
    (c) => c?.includeInTotals !== false && !hiddenInReport(c, hiddenCategoryIds)
  );
  if (rows.length === 0) return null;

  return (
    <div className="sr-score-grid">
      {rows.map((cat, i) => {
        const score = cat.score ?? cat.Score ?? 0;
        return (
          <div key={cat.categoryId ?? cat.CategoryId ?? i} className="sr-score-item">
            <div className="sr-score-item-header">
              <span className="sr-score-name">{getCategoryDisplayName(cat, t)}</span>
              {/* Kod negativnih kategorija visoka ocjena znači da je izvor
                  rizika DALEKO. Bez ove oznake čitatelj pročita obrnuto. */}
              {categoryShowsNegativeImpact(cat) && (
                <span className="sr-negative-badge">rizik</span>
              )}
            </div>
            <div className="sr-score-bar">
              <div
                className="sr-score-bar-fill"
                style={{ width: `${(score / 10) * 100}%`, backgroundColor: getScoreColor(score) }}
              />
            </div>
            <div className="sr-score-footer">
              <span style={{ fontSize: '0.75rem', color: '#9ca3af' }}>
                {formatScoreCategoryMetaHr(cat, scoreReach)}
              </span>
              <span style={{ fontSize: '0.9375rem', fontWeight: 700, color: getScoreColor(score) }}>
                {formatScore(score)}/10
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
};

export default ScoreGrid;
