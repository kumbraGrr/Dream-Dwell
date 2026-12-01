#!/usr/bin/env python3
"""
Koliko još dana GTFS feed stvarno vozi.

ZAŠTO NE GLEDAMO feed_end_date
──────────────────────────────
ZET-ov feed od 9. 4. 2026. deklarira `feed_info.feed_end_date = 20301231`, a
stvarni dani vožnje u `calendar_dates.txt` prestaju **14. 6. 2026.** Svaka
provjera koja vjeruje deklariranom datumu propustila bi da je feed mrtav dva
mjeseca — točno kako se i dogodilo.

Zato računamo **stvarni horizont**: zadnji datum za koji postoji barem jedno
putovanje. To je jedini broj koji odgovara na pitanje „hoće li OTP naći rutu".

Podržana su oba GTFS obrasca:
  - calendar.txt sa zastavicama dana + start/end raspon
  - calendar_dates.txt s eksplicitnim danima (exception_type 1 = vozi, 2 = ne)

Izlazni kod:
  0  feed vozi i ima još dovoljno rezerve
  1  UPOZORENJE — horizont ispod praga (zadano 30 dana)
  2  KRITIČNO — feed danas ne vozi nijedno putovanje
  3  datoteka se ne može pročitati

Uporaba:
  python3 check-gtfs-horizon.py data/otp/zet-gtfs.zip data/otp/hz-gtfs.zip
  python3 check-gtfs-horizon.py --warn-days 45 --json data/otp/*.zip
"""

import argparse
import csv
import datetime
import io
import json
import sys
import zipfile

DOW = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']


def _rows(z, name):
    if name not in z.namelist():
        return []
    return list(csv.DictReader(io.TextIOWrapper(z.open(name), 'utf-8-sig')))


def service_days(z):
    """Skup datuma (YYYYMMDD) na koje vozi barem jedan servis."""
    days = {}

    for r in _rows(z, 'calendar.txt'):
        try:
            start = datetime.datetime.strptime(r['start_date'], '%Y%m%d').date()
            end = datetime.datetime.strptime(r['end_date'], '%Y%m%d').date()
        except (KeyError, ValueError):
            continue
        flags = [r.get(d) == '1' for d in DOW]
        if not any(flags):
            continue  # ZET obrazac: sve nule, dani dolaze iz calendar_dates
        d = start
        while d <= end:
            if flags[d.weekday()]:
                days.setdefault(d.strftime('%Y%m%d'), set()).add(r['service_id'])
            d += datetime.timedelta(days=1)

    for r in _rows(z, 'calendar_dates.txt'):
        date, sid, ex = r.get('date'), r.get('service_id'), r.get('exception_type')
        if not date or not sid:
            continue
        if ex == '1':
            days.setdefault(date, set()).add(sid)
        elif ex == '2' and date in days:
            days[date].discard(sid)
            if not days[date]:
                del days[date]

    return days


def analyse(path, today):
    with zipfile.ZipFile(path) as z:
        trips = _rows(z, 'trips.txt')
        by_service = {}
        for t in trips:
            by_service[t['service_id']] = by_service.get(t['service_id'], 0) + 1

        days = service_days(z)
        # Dan se broji samo ako njegovi servisi stvarno imaju putovanja.
        live = {d: sum(by_service.get(s, 0) for s in sids)
                for d, sids in days.items()}
        live = {d: n for d, n in live.items() if n > 0}

        ts = today.strftime('%Y%m%d')
        future = sorted(d for d in live if d >= ts)
        last = max(live) if live else None
        declared = None
        for r in _rows(z, 'feed_info.txt'):
            declared = r.get('feed_end_date') or None

        horizon = None
        if future:
            horizon = (datetime.datetime.strptime(future[-1], '%Y%m%d').date() - today).days

        return {
            'file': path,
            'trips_total': len(trips),
            'trips_today': live.get(ts, 0),
            'last_service_day': last,
            'declared_feed_end_date': declared,
            'days_remaining': horizon,
        }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('files', nargs='+')
    ap.add_argument('--warn-days', type=int, default=30)
    ap.add_argument('--json', action='store_true')
    args = ap.parse_args()

    today = datetime.date.today()
    results, worst = [], 0

    for path in args.files:
        try:
            r = analyse(path, today)
        except Exception as ex:                      # noqa: BLE001 — izvještavamo, ne rušimo
            results.append({'file': path, 'error': str(ex)})
            worst = max(worst, 3)
            continue

        if r['trips_today'] == 0:
            r['status'] = 'KRITICNO'
            worst = max(worst, 2)
        elif r['days_remaining'] is not None and r['days_remaining'] < args.warn_days:
            r['status'] = 'UPOZORENJE'
            worst = max(worst, 1)
        else:
            r['status'] = 'OK'
        results.append(r)

    if args.json:
        print(json.dumps(results, indent=2, ensure_ascii=False))
    else:
        print(f'GTFS horizont — {today:%d.%m.%Y.}\n')
        for r in results:
            if 'error' in r:
                print(f"  [GRESKA]   {r['file']}: {r['error']}")
                continue
            note = ''
            if r['declared_feed_end_date'] and r['last_service_day'] \
                    and r['declared_feed_end_date'] > r['last_service_day']:
                note = (f"  (feed_info tvrdi {r['declared_feed_end_date']}, "
                        f"a stvarno prestaje {r['last_service_day']} — ne vjeruj deklaraciji)")
            print(f"  [{r['status']:<10}] {r['file']}")
            print(f"               putovanja danas: {r['trips_today']}, "
                  f"zadnji dan vožnje: {r['last_service_day']}, "
                  f"preostalo dana: {r['days_remaining']}{note}")

    return worst


if __name__ == '__main__':
    sys.exit(main())
