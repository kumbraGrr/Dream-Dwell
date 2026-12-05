/**
 * Helpers for configuration-driven semantic tags on Categories.
 * Source of truth: category.SemanticTags from backend Category configuration.
 */

function normalizeTag(tag) {
  return String(tag || '').trim().toLowerCase();
}

function parseSemanticTags(raw) {
  if (Array.isArray(raw)) {
    return raw.map(normalizeTag).filter(Boolean);
  }
  if (typeof raw === 'string') {
    // defensive fallback if API returns CSV text
    return raw.split(',').map(normalizeTag).filter(Boolean);
  }
  return [];
}

function firstCategoryIdFromEntry(entry) {
  if (!entry) return null;
  const direct = entry.categoryId ?? entry.CategoryId;
  if (direct != null) return Number(direct);
  const fromItems = (entry.items || []).find((it) => it?.categoryId != null || it?.CategoryId != null);
  const cid = fromItems ? (fromItems.categoryId ?? fromItems.CategoryId) : null;
  return cid != null ? Number(cid) : null;
}

function getCategoryMetaById(categoryMetaById, categoryId) {
  if (categoryMetaById == null || categoryId == null) return null;
  if (categoryMetaById instanceof Map) return categoryMetaById.get(categoryId) ?? null;
  return categoryMetaById[categoryId] ?? null;
}

export function getSemanticTagsForCategoryId(categoryId, categoryMetaById) {
  const meta = getCategoryMetaById(categoryMetaById, categoryId);
  if (!meta) return [];
  return parseSemanticTags(meta.semanticTags ?? meta.SemanticTags);
}

export function getSemanticTagsForEntry(entry, categoryMetaById) {
  const cid = firstCategoryIdFromEntry(entry);
  if (cid == null) return [];
  return getSemanticTagsForCategoryId(cid, categoryMetaById);
}

export function entryHasSemanticTag(entry, categoryMetaById, tag) {
  const cid = firstCategoryIdFromEntry(entry);
  if (cid == null) return false;
  const tags = getSemanticTagsForCategoryId(cid, categoryMetaById);
  const wanted = normalizeTag(tag);
  return wanted !== '' && tags.includes(wanted);
}

export function entryHasAnySemanticTag(entry, categoryMetaById, tags) {
  const cid = firstCategoryIdFromEntry(entry);
  if (cid == null) return false;
  const current = new Set(getSemanticTagsForCategoryId(cid, categoryMetaById));
  return (tags || []).map(normalizeTag).filter(Boolean).some((t) => current.has(t));
}

