import { buildReportModel } from './reportModel';
import { getEffectiveScoringConfig } from '../config/scoringConfig';
import { getDisabledReportSectionKeys } from '../config/reportSections';
import { ensureNoiseDataForReport } from './noiseAutoFetch';
import { dropDuplicateEducationItems } from './educationBuckets';
import { categoryEntryLooksEducational } from './categoryKeywordMatch';

/**
 * Build the single report model + the shared generator argument bag used by BOTH
 * the PDF and the DOCX export.
 *
 * `generatePdf` and `generateDocx` in Details.js used to be near-identical ~55
 * line functions — same `buildCategoryEntriesForExport()`, same
 * `getEffectiveScoringConfig()`, same `ensureNoiseDataForReport()`, the SAME
 * `buildReportModel({...})` with the same 13 fields, and the SAME generator arg
 * bag (17 fields). The only thing that differed was which generator they called
 * and which `*Generating` flag they toggled. This function is that duplication
 * factored out — behaviour is identical to the two originals.
 *
 * NOTE: the shared-web-report flow (`shareReport` in Details.js) deliberately
 * does NOT use this. It enriches every score with category meta and passes
 * `closestServices`, which the PDF/DOCX path does not. Keep them separate.
 *
 * @param {object} inputs - see field list below; all supplied by Details.js.
 * @returns {Promise<{ reportModel: object, generatorArgs: object, categoryEntries: Array }>}
 */
export async function buildReportContext(inputs) {
  const {
    selectedLocation,
    selectedAddress,
    selectedAddressDetails,
    configPolygons,
    scoresData,
    coverageByConfiguration,
    locationNotesByEntity,
    commuteJobs,
    groupItemsByCategory,
    totalItems,
    contours,
    zagrebSkbWmsInfo,
    categoryMetaById,
    reportPropertyType,
    compareA,
    compareB,
    compareC,
    mapInstance,
    showPedestrianContours,
    showCarContours,
    includeMapInPdf,
    t,
    buildCategoryEntries,
    solarReport,
    buildingGeometry = null,
  } = inputs;

  // Same three setup steps both generators ran, in the same order.
  const cfg = await getEffectiveScoringConfig();
  // Which report podnaslovi are switched off in Manager (DB overrides).
  const disabledReportSections = await getDisabledReportSectionKeys();
  // Auto-fetch noise data for Zagreb locations if not already loaded (report-only, no UI sync)
  const noise = await ensureNoiseDataForReport(
    zagrebSkbWmsInfo,
    selectedLocation?.lat,
    selectedLocation?.lon
  );
  /* Isto pravilo koje model primjenjuje na svom ulazu: ista ustanova iz dvije
     obrazovne tablice (glazbena škola u `ElementarySchool` i `High_school`) je
     JEDNA ustanova. Bez ovoga su generatori brojali sirove kante, pa je 1.4
     pisala „Srednje škole 2, najbliža 869 m" uz 1.5 „Srednje škole 1, 1019 m".
     Brojke u dosegu (1.4, 4.1, 1.5) generatori ionako čitaju iz MODELA
     (`walkReachTable`, `education`); ovo drži isti skup i za ono malo što
     generatori još čitaju iz `categoryEntries`. */
  const categoryEntries = dropDuplicateEducationItems(
    buildCategoryEntries(),
    (entry) => categoryEntryLooksEducational(entry, categoryMetaById),
    categoryMetaById
  );

  // The model resolves the market context (settlement → gradska četvrt → šire
  // područje, per the MarketPriceLevels chain) so PDF and DOCX quote the same
  // figure the screen shows — never three prices for one address.
  const reportModel = await buildReportModel({
    selectedLocation,
    selectedAddress,
    selectedAddressDetails,
    configPolygons,
    scoresData,
    coverageByConfiguration,
    locationNotesByEntity,
    commuteJobs,
    groupItemsByCategory,
    totalItems,
    contours,
    zagrebSkbWmsInfo: noise,
    categoryMetaById,
    propertyType: reportPropertyType,
    solar: solarReport ?? null,
  });

  // The argument bag handed to generateDetailsPdf / generateDetailsDocx.
  const generatorArgs = {
    reportModel,
    selectedLocation,
    selectedAddress,
    selectedAddressDetails,
    scoresData,
    commuteJobs,
    compareA,
    compareB,
    compareC,
    categoryEntries,
    configPolygons,
    contours,
    coverageByConfiguration,
    locationNotesByEntity,
    mapInstance,
    showPedestrianContours,
    showCarContours,
    totalItems,
    zagrebSkbWmsInfo: noise,
    zoneRanking: cfg?.zoneRanking ?? null,
    includeMapInPdf,
    disabledReportSections,
    t,
    categoryMetaById,
    buildingGeometry,
  };

  return { reportModel, generatorArgs, categoryEntries };
}
