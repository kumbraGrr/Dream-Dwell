"""
Parsiranje HTML stranice s listom oglasa na Njuškalu (npr. prodaja stanova po županiji).

Neovisno o price_scraper.py — koristi se za eksport JSON-a, testiranje selektora
ili obradu spremljenog HTML-a.

Primjeri:
  python njuskalo_list_parser.py --url "https://www.njuskalo.hr/prodaja-stanova/zagrebacka"
  python njuskalo_list_parser.py snimljena-stranica.html
  python njuskalo_list_parser.py --file snimljena-stranica.html --pretty
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import asdict, dataclass, field
from typing import Any, Optional
from urllib.parse import urljoin, urlparse

BASE = "https://www.njuskalo.hr"

try:
    from bs4 import BeautifulSoup
except ImportError as e:
    raise SystemExit(
        "Treba beautifulsoup4: pip install beautifulsoup4\n" + str(e)
    ) from e


@dataclass
class NjuskaloListItem:
    ad_id: str | None
    title: str
    url: str | None
    price_display: str | None
    price_eur: float | None
    area_m2: float | None
    location: str | None
    description_text: str | None
    published_iso: str | None
    published_display: str | None
    image_url: str | None
    list_row_kind: str | None  # npr. Regular, VauVau, FeaturedStore
    group_title: str | None  # npr. "Njuškalo oglasi"
    flags: list[str] = field(default_factory=list)
    features: dict[str, bool] = field(default_factory=dict)


def _text(el) -> str:
    return el.get_text(" ", strip=True) if el else ""


def _abs_url(href: str | None) -> str | None:
    if not href:
        return None
    href = href.strip()
    if href.startswith("http"):
        return href
    return urljoin(BASE + "/", href.lstrip("/"))


def _parse_price_eur(raw: str | None) -> tuple[float | None, str | None]:
    """Vraća (broj_eur, izvorni_tekst). HR format: 184.800 €, 362.851,23 €."""
    if not raw:
        return None, None
    display = raw.replace("\xa0", " ").strip()
    t = display.replace(" ", "")
    t = re.sub(r"[€EUReur]", "", t)
    t = t.replace(".", "").replace(",", ".")
    m = re.search(r"[\d]+(?:\.[\d]+)?", t)
    if not m:
        return None, display
    val = float(m.group())
    if val < 50:
        return None, display
    return round(val, 2), display


def _extract_ad_id(url: str | None, name_attr: str | None) -> str | None:
    if name_attr and name_attr.isdigit():
        return name_attr
    if url:
        m = re.search(r"-oglas-(\d+)", url)
        if m:
            return m.group(1)
    return None


def _normalize_hr_m2(token: str | None) -> float | None:
    """HR format za m²: 80.28, 78,91, 184, rijetko tisuće."""
    if not token:
        return None
    t = token.strip().replace(" ", "")
    if not t:
        return None
    if re.match(r"^\d{1,3}(\.\d{3})+$", t):
        return float(t.replace(".", ""))
    if re.match(r"^\d{1,3}(\.\d{3})+,\d{1,2}$", t):
        return float(t.replace(".", "").replace(",", "."))
    if re.match(r"^\d+,\d{1,2}$", t):
        return float(t.replace(",", "."))
    if re.match(r"^\d+\.\d{1,2}$", t) and not re.match(r"^\d{1,3}\.\d{3}\.\d{3}", t):
        return float(t)
    if re.match(r"^\d+$", t):
        return float(t)
    loose = re.search(r"(\d+(?:[.,]\d+)?)", t)
    if loose and loose.group(1) != t:
        return _normalize_hr_m2(loose.group(1))
    return None


_AREA_LABEL_RE = [
    re.compile(r"Stambena\s+površina:\s*([\d.,]+)\s*m", re.I),
    re.compile(r"Korisna\s+površina:\s*([\d.,]+)\s*m", re.I),
    re.compile(r"Korisna\s+površina\s+([\d.,]+)\s*m", re.I),
    re.compile(r"\bNKP\s*([\d.,]+)\s*m", re.I),
    re.compile(r"\bNKP\s+([\d.,]+)(?=\s|,|m|\)|\*|$)", re.I),
    re.compile(r"Površina:\s*([\d.,]+)\s*m", re.I),
    re.compile(r"Ukupna\s+površina:\s*([\d.,]+)\s*m", re.I),
    re.compile(r"površina\s+stana:\s*([\d.,]+)\s*m", re.I),
    re.compile(r"Stambena\s+površina\s+([\d.,]+)\s*m", re.I),
]


def _extract_area_m2_from_blob(blob: str) -> float | None:
    """Površina u m² iz opisa i/ili naslova."""
    if not blob or not blob.strip():
        return None
    for rx in _AREA_LABEL_RE:
        m = rx.search(blob)
        if m:
            v = _normalize_hr_m2(m.group(1))
            if v is not None and 8 <= v <= 8000:
                return round(v, 2)
    legacy = re.search(r"Stambena\s+površina:\s*([\d]+[,.]?\d*)\s*m", blob, re.I)
    if legacy:
        v = _normalize_hr_m2(legacy.group(1))
        if v is not None and 8 <= v <= 8000:
            return round(v, 2)
    best: float | None = None
    for m in re.finditer(
        r"([\d]{1,3}(?:[.,]\d{1,3})?)\s*m[²2]\b", blob, re.I
    ):
        v = _normalize_hr_m2(m.group(1))
        if v is None or not (8 <= v <= 8000):
            continue
        if 1900 <= v <= 2100 and v == int(v):
            continue
        if best is None:
            best = v
    return round(best, 2) if best is not None else None


def _area_and_location(
    desc_text: str, title_text: str = ""
) -> tuple[float | None, str | None]:
    blob = "\n".join(x for x in (desc_text, title_text) if x)
    area = _extract_area_m2_from_blob(blob)
    loc = None
    if desc_text:
        m2 = re.search(r"Lokacija:\s*([^\n<]+)", desc_text, re.I)
        if m2:
            loc = m2.group(1).strip().rstrip(",").strip()
    return area, loc


_PRICE_SELECTORS = [
    ".entity-prices strong.price",
    ".entity-prices .price-item strong",
    ".entity-prices li.price-item .price",
    ".entity-prices li.price-item strong",
    ".entity-prices .price-item .price",
    ".entity-prices .price",
    ".entity-prices strong",
    ".price-items .price",
    ".price-items strong.price",
    ".entity-price strong",
    ".entity-price .price",
]


def _extract_price_from_root(el) -> tuple[float | None, str | None]:
    """Cijena u .entity-prices ili regex uz € u tekstu bloka."""
    if not el:
        return None, None
    for sel in _PRICE_SELECTORS:
        node = el.select_one(sel)
        if node:
            pe, pd = _parse_price_eur(_text(node))
            if pe is not None:
                return pe, pd
    prices_only = el.select_one(".entity-prices")
    blob = _text(prices_only) if prices_only else _text(el)
    fallback_pe: float | None = None
    fallback_pd: str | None = None
    for m in re.finditer(
        r"(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:,\d{1,2})?)\s*€",
        blob,
    ):
        pe, pd = _parse_price_eur(m.group(0))
        if pe is None:
            continue
        if pe >= 500:
            return pe, pd
        if fallback_pe is None:
            fallback_pe, fallback_pd = pe, pd
    return (fallback_pe, fallback_pd)


def _parse_article_block(
    article,
    *,
    list_row_kind: str | None,
    group_title: str | None,
    price_fallback: Optional[Any] = None,
) -> NjuskaloListItem | None:
    title_a = article.select_one(
        "h3.entity-title a, h3.entity-subitem-title a"
    )
    if not title_a:
        return None
    title = _text(title_a)
    href = title_a.get("href") or title_a.get("data-href")
    url = _abs_url(href)
    ad_id = _extract_ad_id(url, title_a.get("name"))

    price_eur, price_display = _extract_price_from_root(article)
    if price_eur is None and price_fallback is not None:
        price_eur, price_display = _extract_price_from_root(price_fallback)

    desc = article.select_one(".entity-description")
    desc_text = _text(desc) if desc else None
    area_m2, location = _area_and_location(desc_text or "", title)

    time_el = article.select_one("time.date[datetime], time[datetime]")
    published_iso = time_el.get("datetime") if time_el else None
    published_display = _text(time_el) if time_el else None

    img = article.select_one("img.entity-thumbnail-img, img.img.entity-thumbnail-img")
    image_url = None
    if img and img.get("src"):
        image_url = _abs_url(img["src"])

    flags: list[str] = []
    for li in article.select(".entity-flag-list .entity-flag .flag"):
        flags.append(_text(li))

    features = {
        "map": bool(article.select_one(".feature--Map")),
        "ground_plan": bool(article.select_one(".feature--GroundPlan")),
        "video": bool(article.select_one(".feature--Video")),
        "private_seller": bool(
            article.select_one('.feature--User[title*="nije trgovac"]')
        ),
    }

    return NjuskaloListItem(
        ad_id=ad_id,
        title=title,
        url=url,
        price_display=price_display,
        price_eur=price_eur,
        area_m2=area_m2,
        location=location,
        description_text=desc_text,
        published_iso=published_iso,
        published_display=published_display,
        image_url=image_url,
        list_row_kind=list_row_kind,
        group_title=group_title,
        flags=flags,
        features=features,
    )


def _li_row_kind(li_classes: list[str]) -> str | None:
    for c in li_classes:
        if c.startswith("EntityList-item--") and c != "EntityList-item--banner":
            return c.replace("EntityList-item--", "")
    return None


def parse_njuskalo_listing_html(html: str) -> dict[str, Any]:
    """
    Parsira HTML liste oglasa. Vraća rječnik s metapodacima i poljem ``listings``.

    Struktura odgovora:
      - page_title, total_ad_count, form_action, canonical_path (ako postoje)
      - listings: lista dictova (NjuskaloListItem kao dict)
    """
    soup = BeautifulSoup(html, "html.parser")

    h1 = soup.select_one("h1.ContentHeader-title, h1")
    page_title = _text(h1) if h1 else None

    count_el = soup.select_one("strong.entities-count")
    total_ad_count = None
    if count_el:
        m = re.search(r"\d+", _text(count_el))
        if m:
            total_ad_count = int(m.group())

    form = soup.select_one("form#detailedSearch")
    form_action = form.get("action") if form else None

    listings: list[NjuskaloListItem] = []
    seen_urls: set[str] = set()

    for section in soup.select("section.EntityList"):
        group_title_el = section.select_one("h2.EntityList-groupTitle")
        group_title = _text(group_title_el) if group_title_el else None

        for li in section.select(":scope > ul.EntityList-items > li.EntityList-item"):
            classes = li.get("class") or []
            if "EntityList-item--banner" in classes:
                continue

            row_kind = _li_row_kind(classes)

            subitems = li.select("li.entity-subitem")
            if subitems:
                article_parent = li.select_one("article.entity-body")
                price_fb = article_parent if len(subitems) == 1 else None
                for sub in subitems:
                    item = _parse_article_block(
                        sub,
                        list_row_kind=row_kind,
                        group_title=group_title,
                        price_fallback=price_fb,
                    )
                    if item and item.url and item.url not in seen_urls:
                        seen_urls.add(item.url)
                        listings.append(item)
                continue

            article = li.select_one("article.entity-body")
            if not article:
                continue
            item = _parse_article_block(
                article,
                list_row_kind=row_kind,
                group_title=group_title,
            )
            if item:
                if item.url and item.url in seen_urls:
                    continue
                if item.url:
                    seen_urls.add(item.url)
                listings.append(item)

    return {
        "page_title": page_title,
        "total_ad_count": total_ad_count,
        "form_action": form_action,
        "listings_count": len(listings),
        "listings": [asdict(x) for x in listings],
    }


def _fetch_url(url: str) -> str:
    try:
        import requests
    except ImportError as e:
        raise SystemExit(
            "Za --url treba requests: pip install requests\n" + str(e)
        ) from e
    if not urlparse(url).scheme:
        url = "https://" + url
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        ),
        "Accept-Language": "hr-HR,hr;q=0.9,en;q=0.8",
    }
    r = requests.get(url, headers=headers, timeout=60)
    r.raise_for_status()
    r.encoding = r.apparent_encoding
    return r.text


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

    ap = argparse.ArgumentParser(description="Parsiranje Njuškalo liste oglasa iz HTML-a.")
    ap.add_argument(
        "path",
        nargs="?",
        help="Lokalna .html datoteka (ako nije --url)",
    )
    ap.add_argument("--url", "-u", help="Dohvati stranicu s URL-a (treba requests).")
    ap.add_argument(
        "--file",
        "-f",
        dest="file",
        help="Isto kao positional path (eksplicitno).",
    )
    ap.add_argument(
        "--pretty",
        action="store_true",
        help="JSON s uvlakom (čitljivo).",
    )
    args = ap.parse_args()

    path = args.file or args.path
    if args.url and path:
        print("Koristi ili --url ili datoteku, ne oboje.", file=sys.stderr)
        sys.exit(2)
    if not args.url and not path:
        ap.print_help()
        sys.exit(2)

    if args.url:
        html = _fetch_url(args.url)
    else:
        with open(path, encoding="utf-8", errors="replace") as f:
            html = f.read()

    data = parse_njuskalo_listing_html(html)
    indent = 2 if args.pretty else None
    print(json.dumps(data, ensure_ascii=False, indent=indent))


if __name__ == "__main__":
    main()
