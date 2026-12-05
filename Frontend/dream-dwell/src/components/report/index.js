/**
 * Zajedničke prikazne komponente izvještaja (faza E iz ROADMAP-customer-portal).
 *
 * TVRDO PRAVILO — komponente su ČISTO PRIKAZNE
 * ───────────────────────────────────────────
 * Nijedna ne dohvaća podatke. Dohvat ostaje u stranici, jer čim komponenta sama
 * nešto dohvati, dvije stranice prestaju biti usporedive, a brava na sekcijama
 * može se zaobići iz komponente — kupčeva stranica bi kroz nju dosegla ono što
 * joj je operater ugasio.
 *
 * Kriterij je izvršan: `report.purity.test.js` pada ako se u ovoj mapi pojavi
 * ijedan mrežni poziv ili uvoz osnovice API-ja — popis uzoraka je u testu.
 * (Namjerno se ovdje ne nabrajaju doslovno: kriterij iz ROADMAP-a je obična
 * `grep` naredba nad ovom mapom, pa bi ih ova rečenica sama pokrenula.)
 *
 * Koriste ih `/report/:id` (SharedReportView) i kupčeva `/analiza`
 * (CustomerResultScreen). Isti model, isti prikaz — to je i bio smisao.
 */

export { default as SubSection } from './SubSection';
export { default as ScoreGrid } from './ScoreGrid';
export { default as WalkabilityTable } from './WalkabilityTable';
export { default as SwotGrid } from './SwotGrid';
export { default as ProfilesTable } from './ProfilesTable';
export { default as SolarMonthlyBars } from './SolarMonthlyBars';
export { default as ReadOnlyMap } from './ReadOnlyMap';
export { default as SunExposurePanel } from './SunExposurePanel';
export { default as AudienceFit } from './AudienceFit';
export { default as ZonePercentiles } from './ZonePercentiles';
export { default as SourcesNote } from './SourcesNote';
export { default as TransitStops } from './TransitStops';
export { default as TransitScheduleTable } from './TransitScheduleTable';
export { default as ZonesAndRisks } from './ZonesAndRisks';
export { default as PlannedProjects } from './PlannedProjects';
export { default as ClosestServices } from './ClosestServices';
export { default as GreenCoverage } from './GreenCoverage';
export { default as InfoLayers } from './InfoLayers';
export { default as TrafficForecastTable } from './TrafficForecastTable';
export { default as CityConnections } from './CityConnections';
export { default as ReportBarChart } from './ReportBarChart';
export { default as PriceRangeChart } from './PriceRangeChart';
export { default as KeyFindings } from './KeyFindings';
export { getScoreColor, getScoreGrade } from './scoreScale';
