/**
 * Prikaz imena kategorije za korisnika: prvo UserFriendlyName / DisplayName (API), zatim tehničko ime.
 *
 * @param {{ categoryId?: number, categoryName?: string, CategoryName?: string, userFriendlyName?: string, UserFriendlyName?: string, displayName?: string, DisplayName?: string, name?: string, Name?: string, category?: string }} category
 * @param {(key: string, opts?: object) => string} [_t] - ostavljen radi kompatibilnosti poziva; ne koristi se za prevod naziva
 */
export function getCategoryDisplayName(category, _t) {
  const uf =
    category?.userFriendlyName ??
    category?.UserFriendlyName ??
    '';
  if (uf && String(uf).trim() !== '') return String(uf).trim();

  const disp =
    category?.displayName ??
    category?.DisplayName ??
    '';
  if (disp && String(disp).trim() !== '') return String(disp).trim();

  const name =
    category?.categoryName ??
    category?.CategoryName ??
    category?.name ??
    category?.Name ??
    category?.category ??
    '';
  return name || '—';
}

/** Prvi categoryId u grupi stavki (map marker / poligon). */
function firstCategoryIdFromItems(items) {
  const row = items?.find((i) => i?.categoryId != null || i?.CategoryId != null);
  return row?.categoryId ?? row?.CategoryId ?? null;
}

/**
 * Kratko ime iz `categoryMetaById` (isti prioritet kao {@link getCategoryDisplayName} na meta zapisu).
 * @param {Record<number, object>|null|undefined} categoryMetaById
 * @param {number|string|null|undefined} cid
 * @returns {string|null}
 */
export function getCategoryLabelFromMeta(categoryMetaById, cid) {
  if (cid == null || !categoryMetaById?.[cid]) return null;
  const n = getCategoryDisplayName(categoryMetaById[cid]);
  return n && n !== '—' ? n : null;
}

/**
 * Za share / PDF / DOCX: ako postoji meta za CategoryId, postavi `userFriendlyName` na prikazni naziv.
 */
export function enrichScoreWithCategoryMeta(score, categoryMetaById) {
  if (!score) return score;
  const label = getCategoryLabelFromMeta(categoryMetaById, score.categoryId ?? score.CategoryId);
  return label ? { ...score, userFriendlyName: label } : score;
}

/**
 * Ocjena (science / hex): meta konfiguracije po CategoryId, inače polja na samom redu ocjene.
 */
export function getScoreCategoryDisplayName(score, categoryMetaById) {
  if (!score) return '—';
  const fromMeta = getCategoryLabelFromMeta(categoryMetaById, score.categoryId ?? score.CategoryId);
  if (fromMeta) return fromMeta;
  return getCategoryDisplayName(score);
}

/**
 * Ključ grupe iz `groupItemsByCategory`: ako stavke nose categoryId, ime iz meta zapisa.
 */
export function getCategoryBucketLabel(bucketKey, items, categoryMetaById) {
  if (bucketKey != null && String(bucketKey).trim() !== '') {
    const fromMeta = getCategoryLabelFromMeta(categoryMetaById, firstCategoryIdFromItems(items));
    if (fromMeta) return fromMeta;
    return String(bucketKey);
  }
  return '—';
}

/**
 * Za „Pokrivenost po konfiguracijama”: vlastiti UF poligona, zatim meta kategorije, pa categoryName.
 * @returns {{ displayName: string, userFriendlyName: string|null }}
 */
export function polygonCoverageLabels(polygon, categoryMetaById) {
  const poly = String(polygon?.userFriendlyName ?? polygon?.UserFriendlyName ?? '').trim();
  if (poly) return { displayName: poly, userFriendlyName: poly };

  const fromMeta = getCategoryLabelFromMeta(
    categoryMetaById,
    polygon?.categoryId ?? polygon?.CategoryId
  );
  if (fromMeta) return { displayName: fromMeta, userFriendlyName: fromMeta };

  const cn = String(polygon?.categoryName ?? '').trim();
  if (cn) return { displayName: cn, userFriendlyName: null };
  return { displayName: '—', userFriendlyName: null };
}

/**
 * Tehnički naziv (`kliziste_ili_odron_poligoni`) → čitljiv („Kliziste ili odron").
 * Samo zadnja rezerva — dijakritiku ne može vratiti; pravi naziv se upisuje u
 * Manageru (userFriendlyName konfiguracije ili kategorije).
 */
export function humanizeTechnicalName(name) {
  const raw = String(name ?? '').trim();
  if (!raw || !/^[A-Za-z0-9_]+$/.test(raw) || !raw.includes('_')) return raw;
  const words = raw
    .replace(/_(poligoni|poligon|polygons|polygon|tocke|points|linije|lines)$/i, '')
    .split('_')
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : raw;
}

/**
 * Naziv stupca za tablicu atributa (1.9 Informativni slojevi). Prikazni naziv
 * stupca u konfiguraciji često je sam naziv iz izvornog shapefilea
 * (`Skupno_koristenja`, `VRSTA`) — ovo ga barem učini čitljivim. Naziv koji
 * je već ljudski (razmak, mala slova, dijakritika) prolazi nedirnut.
 */
export function humanizeColumnLabel(name) {
  const raw = String(name ?? '').trim();
  if (!raw) return raw;
  const technical = raw.includes('_') || (raw === raw.toUpperCase() && /[A-Z]/.test(raw) && raw.length > 3);
  if (!technical || raw.includes(' ')) return raw;
  const words = raw.split('_').filter(Boolean).join(' ').toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : raw;
}

/**
 * Naziv za „Napomene iz prostornih podataka". Isti redoslijed kao pokrivenost
 * (`polygonCoverageLabels`): naziv KONFIGURACIJE sloja pa meta kategorije.
 * Prije je išlo meta → sirovi `categoryName`, pa se preskakao userFriendlyName
 * konfiguracije i u izvještaj je izlazilo `nestabilna_podrucja_poligoni`.
 */
export function locationNoteLabel(entity, categoryMetaById) {
  const { displayName } = polygonCoverageLabels(entity, categoryMetaById);
  if (displayName && displayName !== '—') return humanizeTechnicalName(displayName);
  return humanizeTechnicalName(entity?.tableName) || '—';
}

/**
 * Ime kategorije za retke izvještaja (PDF / DOCX / dijeljenje): kao u UI — displayName prve stavke u grupi.
 * @param {{ category?: string, items?: unknown[] }} entry
 */
export function getCategoryEntryDisplayLabel(entry) {
  if (!entry) return '—';
  const { category, items } = entry;
  if (items?.length) return getCategoryDisplayName(items[0]);
  return getCategoryDisplayName({ categoryName: category });
}
