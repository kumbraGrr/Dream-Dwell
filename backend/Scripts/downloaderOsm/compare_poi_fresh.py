"""
Compare a fresh POI download with the live POI_fresh table — READ ONLY.

Answers, before anyone runs an import: "how different is today's OSM/Overture
from what the app scores with, and would a refresh lose anything?"

It builds the fresh dataset with exactly the pipeline's code
(`poi_pipeline.build_merged`: same tag filters, same clip, same dedup) into
its own cache directory, reads POI_fresh and the configurations that read it,
and writes nothing to the database.

Usage:
    python compare_poi_fresh.py                       # osm + overture fresh, geoapify/geonames from _poi_cache
    python compare_poi_fresh.py --sources osm         # only OSM
    python compare_poi_fresh.py --report report.md    # also write a markdown report
    python compare_poi_fresh.py --force               # re-download (ignore _poi_cache_compare)

Needs APP_DB_PASSWORD (and optionally APP_DB_HOST/PORT/NAME/USER) in the
environment, like poi_pipeline.py.
"""

import argparse
import logging
import shutil
from pathlib import Path

import geopandas as gpd
import pandas as pd
from sqlalchemy import text

import poi_pipeline as pp

log = logging.getLogger("compare_poi_fresh")

HERE = Path(__file__).parent
MATCH_DISTANCE_M = 50   # same as the pipeline's cross-source dedup radius


def read_live(engine) -> gpd.GeoDataFrame:
    live = gpd.read_postgis(
        'SELECT id_0, fclass, name, source, osm_id, geom FROM public."POI_fresh"',
        engine, geom_col="geom",
    )
    live["fclass_lc"] = live["fclass"].str.lower()
    return live


def read_configs(engine) -> pd.DataFrame:
    with engine.connect() as conn:
        rows = conn.execute(text(
            'SELECT "Id", "CategoryId", "UserFriendlyName", "TypeValues" '
            'FROM "Configuration" WHERE "TableName" = \'POI_fresh\' ORDER BY "CategoryId", "Id"'
        )).fetchall()
    return pd.DataFrame(
        [{
            "config_id": r[0],
            "category_id": r[1],
            "name": r[2],
            "values": {str(v).lower() for v in (r[3] or []) if v is not None},
        } for r in rows]
    )


def spatial_match(a: gpd.GeoDataFrame, b: gpd.GeoDataFrame) -> pd.Series:
    """For each row of `a`: is there a row of `b` with the same fclass within 50 m?"""
    if a.empty:
        return pd.Series(dtype=bool)
    if b.empty:
        return pd.Series(False, index=a.index)
    joined = gpd.sjoin_nearest(
        a[["fclass_lc", "geometry"]], b[["fclass_lc", "geometry"]],
        how="left", max_distance=MATCH_DISTANCE_M, distance_col="_d",
    )
    hit = joined[joined["fclass_lc_left"] == joined["fclass_lc_right"]]
    # sjoin_nearest only returns the nearest point, which may have another
    # fclass; retry the leftovers per fclass so a café next to a bar still matches.
    matched = set(hit.index)
    rest = a.loc[~a.index.isin(matched)]
    for fc, grp in rest.groupby("fclass_lc"):
        pool = b[b["fclass_lc"] == fc]
        if pool.empty:
            continue
        j = gpd.sjoin_nearest(grp[["geometry"]], pool[["geometry"]], how="left",
                              max_distance=MATCH_DISTANCE_M, distance_col="_d")
        matched.update(j.index[j["_d"].notna()])
    return pd.Series(a.index.isin(matched), index=a.index)


def main():
    ap = argparse.ArgumentParser(description="Compare a fresh POI download with POI_fresh (read-only)")
    ap.add_argument("--sources", nargs="+", default=["osm", "overture", "geoapify", "geonames"],
                    help="Sources to merge (default = the four present in POI_fresh)")
    ap.add_argument("--refresh", nargs="+", default=["osm", "overture"],
                    help="Sources to download fresh; the others are read from _poi_cache")
    ap.add_argument("--cache-dir", default=str(HERE / "_poi_cache_compare"))
    ap.add_argument("--force", action="store_true", help="Re-download the --refresh sources")
    ap.add_argument("--report", help="Write a markdown report to this path")
    ap.add_argument("--area", choices=["live", "boundary"], default="live",
                    help="live = only the area POI_fresh covers today (convex hull + 500 m); "
                         "boundary = everything inside Zagreb_boundary as it is now")
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s  %(levelname)-8s  %(message)s", datefmt="%H:%M:%S")

    # ── fresh data, in its own cache so the import cache is left alone ──────────
    cache = Path(args.cache_dir)
    cache.mkdir(exist_ok=True)
    for src in args.sources:
        f = f"{src}_pois.parquet"
        if src in args.refresh:
            if args.force and (cache / f).exists():
                (cache / f).unlink()
        elif not (cache / f).exists() and (pp.CACHE_DIR / f).exists():
            shutil.copy2(pp.CACHE_DIR / f, cache / f)   # e.g. geoapify without an API key
    pp.CACHE_DIR = cache

    overture_release = None
    if "overture" in args.refresh:
        try:
            from overturemaps.core import get_latest_release
            overture_release = get_latest_release()
        except Exception as e:  # informational only
            log.warning("Could not read the latest Overture release: %s", e)

    fresh = pp.build_merged(args.sources)
    fresh = fresh.to_crs(pp.CRS_HTRS96).reset_index(drop=True)
    fresh["fclass_lc"] = fresh["fclass"].str.lower()

    # ── live table ─────────────────────────────────────────────────────────────
    engine = pp.get_db_engine()
    live = read_live(engine).rename_geometry("geometry")
    configs = read_configs(engine)
    area_note = "cijela današnja Zagreb_boundary"
    if args.area == "live" and not live.empty:
        # Zagreb_boundary may have grown since the last import (it did: city →
        # city + county). Compare like with like unless asked otherwise.
        hull = live.geometry.union_all().convex_hull.buffer(500)
        before = len(fresh)
        fresh = fresh[fresh.geometry.within(hull)].reset_index(drop=True)
        area_note = f"područje koje POI_fresh danas pokriva (izostavljeno {before - len(fresh)} svježih točaka izvan njega)"
    configured = set().union(*configs["values"]) if len(configs) else set()

    out = []
    p = out.append
    p("# POI_fresh — usporedba sa svježim podacima\n")
    p(f"- Izvori spojeni: {', '.join(args.sources)}; svježe preuzeto: {', '.join(args.refresh)}")
    if overture_release:
        p(f"- Overture release: `{overture_release}`")
    p(f"- Područje: {area_note}")
    p(f"- Uparivanje: isti fclass unutar {MATCH_DISTANCE_M} m\n")

    # 1. Totals by source
    p("## 1. Ukupno po izvoru\n")
    p("| Izvor | Baza | Svježe | Razlika |")
    p("|---|---:|---:|---:|")
    by_live = live.groupby("source").size()
    by_fresh = fresh.groupby("source").size()
    for src in sorted(set(by_live.index) | set(by_fresh.index)):
        a, b = int(by_live.get(src, 0)), int(by_fresh.get(src, 0))
        p(f"| {src} | {a} | {b} | {b - a:+d} |")
    p(f"| **ukupno** | **{len(live)}** | **{len(fresh)}** | **{len(fresh) - len(live):+d}** |\n")

    # 2. Per configuration — what the score actually reads
    live_cfg = live[live["fclass_lc"].isin(configured)].copy()
    fresh_cfg = fresh[fresh["fclass_lc"].isin(configured)].copy()
    live_cfg["_match"] = spatial_match(live_cfg, fresh_cfg)
    fresh_cfg["_match"] = spatial_match(fresh_cfg, live_cfg)

    p("## 2. Po konfiguraciji (ono što ulazi u ocjenu)\n")
    p("| Kat. | Konfiguracija | Baza | Svježe | Isti | Nestaje | Novo |")
    p("|---:|---|---:|---:|---:|---:|---:|")
    for _, c in configs.iterrows():
        lv = live_cfg[live_cfg["fclass_lc"].isin(c["values"])]
        fr = fresh_cfg[fresh_cfg["fclass_lc"].isin(c["values"])]
        p(f"| {c['category_id']} | {c['name']} (#{c['config_id']}) | {len(lv)} | {len(fr)} | "
          f"{int(lv['_match'].sum())} | {int((~lv['_match']).sum())} | {int((~fr['_match']).sum())} |")
    p(f"\nUkupno u ocjeni: baza {len(live_cfg)}, svježe {len(fresh_cfg)}; "
      f"nestaje {int((~live_cfg['_match']).sum())}, novo {int((~fresh_cfg['_match']).sum())}.\n")

    # 3. Vocabulary
    live_vals = set(live["fclass_lc"])
    fresh_vals = set(fresh["fclass_lc"])
    lost = sorted(v for v in configured if v in live_vals and v not in fresh_vals)
    p("## 3. fclass vrijednosti\n")
    p(f"- Konfigurirane vrijednosti koje postoje u bazi, a NEMA ih u svježim podacima: "
      f"{', '.join(lost) if lost else 'nema'}")
    never = sorted(v for v in configured if v not in live_vals and v not in fresh_vals)
    p(f"- Konfigurirane vrijednosti kojih nema ni u bazi ni u svježim podacima: {len(never)}"
      + (f" (npr. {', '.join(never[:15])})" if never else ""))
    unscored = (
        fresh[~fresh["fclass_lc"].isin(configured)]
        .groupby("fclass_lc").size().sort_values(ascending=False).head(25)
    )
    p("- Najčešće svježe fclass vrijednosti koje NIJEDNA konfiguracija ne čita:")
    p("  " + ", ".join(f"{k} ({v})" for k, v in unscored.items()) + "\n")

    # 4. OSM identity
    lo = live[live["source"] == "osm"]
    fo = fresh[fresh["source"] == "osm"]
    lo_ids, fo_ids = set(lo["osm_id"].dropna()), set(fo["osm_id"].dropna())
    both = lo_ids & fo_ids
    lk = lo.drop_duplicates("osm_id").set_index("osm_id")
    fk = fo.drop_duplicates("osm_id").set_index("osm_id")
    common = sorted(both)
    fclass_changed = int((lk.loc[common, "fclass_lc"] != fk.loc[common, "fclass_lc"]).sum()) if common else 0
    name_changed = int((lk.loc[common, "name"].fillna("") != fk.loc[common, "name"].fillna("")).sum()) if common else 0
    p("## 4. OSM po osm_id\n")
    p(f"- U oba: {len(both)}  ·  samo u bazi (obrisano/prekategorizirano u OSM-u): {len(lo_ids - fo_ids)}  ·  "
      f"novo u OSM-u: {len(fo_ids - lo_ids)}")
    p(f"- Od zajedničkih: promijenjen fclass {fclass_changed}, promijenjeno ime {name_changed}\n")

    # 5. Samples
    p("## 5. Primjeri (po 8)\n")
    for label, df in (("Nestaje iz ocjene", live_cfg[~live_cfg["_match"]]),
                      ("Novo u ocjeni", fresh_cfg[~fresh_cfg["_match"]])):
        sample = df[df["name"].notna()].head(8)
        p(f"**{label}:** " + "; ".join(f"{r['name']} ({r['fclass']}, {r['source']})" for _, r in sample.iterrows()))
    report = "\n".join(out)
    print(report)
    if args.report:
        Path(args.report).write_text(report, encoding="utf-8")
        log.info("Report written to %s", args.report)


if __name__ == "__main__":
    main()
