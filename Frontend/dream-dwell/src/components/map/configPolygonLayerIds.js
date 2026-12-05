/**
 * Sublayer ids for ConfigPolygonLayer — must stay in sync with ConfigPolygonLayer.js
 */
export function getConfigPolygonLayerIds(baseId) {
  return [
    baseId,
    `${baseId}-white-border`,
    `${baseId}-boundary`,
    `${baseId}-stroke`,
    `${baseId}-highlight`,
  ];
}
