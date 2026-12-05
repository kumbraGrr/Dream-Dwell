# OSM tags by DreamDwell category (Id)

Reference for ETL, imports, and filters. Names align with `insert_categories_from_csv_with_adjusted_scores.sql` (includes **Ids 6 & 21**). **29** remains a placeholder row.

Notation:

- `key=value` — exact tag.
- `key=*` — any value (common in OSM).
- `key~value` — regex-style hint (e.g. multiple `shop=*` values).
- Some features use **only polygons** — see category notes.

---

## Id 1 — Cultural and Historical Sites

| Tags (primary) |
|------------------|
| `tourism=museum`, `tourism=gallery`, `tourism=artwork`, `tourism=attraction` |
| `historic=*` (e.g. `castle`, `ruins`, `archaeological_site`, `city_gate`, `memorial`, `monument`, `wayside_shrine`, `manor`, `fort`, `battlefield`, `tomb`) |
| `historic=memorial` + `memorial=*` |
| `heritage=*`, `heritage:operator=*` |
| `man_made=obelisk`, `historic=wayside_cross` |
| `information=board` on heritage sites (when mapped with historic/tourism context) |

---

## Id 2 — Shops and Commercial Buildings

| Tags |
|------|
| `shop=*` except where mapped to Id 22 (markets) or Id 10 (laundry): `supermarket`, `convenience`, `grocery`, `general`, `department_store`, `mall`, `clothes`, `shoes`, `bag`, `jewelry`, `electronics`, `computer`, `mobile_phone`, `furniture`, `interior_decoration`, `hardware`, `doityourself`, `florist`, `garden_centre`, `pet`, `toys`, `books`, `newsagent`, `gift`, `sports`, `outdoor`, `bicycle`, `car`, `motorcycle`, `tyres`, `car_repair` (if scored as commercial), `beauty`, `cosmetics`, `hairdresser`, `chemist` (non-pharmacy), `kiosk`, `variety_store`, `video`, `music`, `photo`, `copyshop`, `dry_cleaning` (or Id 10), `tailor`, `fabric`, `art`, `antiques`, `auction`, `charity`, `second_hand`, `trade`, `wholesale` |
| `building=commercial`, `building=retail` (polygon centroids) |

---

## Id 3 — ATMs and Banks

| Tags |
|------|
| `amenity=atm`, `amenity=bank`, `amenity=bureau_de_change`, `amenity=money_transfer` |
| `office=financial`, `office=insurance`, `office=accountant` (optional, weaker match) |

---

## Id 4 — Public Services

| Tags |
|------|
| `amenity=post_office`, `amenity=post_box`, `office=post_service` |
| `amenity=townhall`, `amenity=courthouse` |
| `office=government`, `office=diplomatic`, `office=political_party` |
| `amenity=public_bookcase` |
| `amenity=register_office` |

---

## Id 5 — Restaurants and Cafes

| Tags |
|------|
| `amenity=restaurant`, `amenity=cafe`, `amenity=fast_food`, `amenity=food_court` |
| `amenity=ice_cream`, `amenity=biergarten`, `amenity=bar` (if food-primary — else Id 7) |
| `amenity=pub` (meal-focused mapping — regional; may overlap Id 7) |

---

## Id 6 — Community & Social Services

| Tags |
|------|
| `amenity=community_centre` |
| `amenity=social_facility` + `social_facility=*` (e.g. `food_bank`, `shelter`, `day_centre`, `outreach`) |
| `office=association`, `office=ngo` (where tagged) |

---

## Id 7 — Nightlife & Entertainment

| Tags |
|------|
| `amenity=bar`, `amenity=pub`, `amenity=nightclub`, `amenity=stripclub`, `amenity=swingerclub` |
| `amenity=wine_bar`, `amenity=biergarten` (evening/social) |
| `amenity=karaoke_box`, `leisure=adult_gaming_centre`, `leisure=amusement_arcade` |
| `leisure=dance` |

---

## Id 8 — Recycling Services

| Tags |
|------|
| `amenity=recycling` + `recycling:*=*` |
| `amenity=waste_disposal` (small bring sites) |
| `amenity=container` |

---

## Id 9 — Recreational Facilities

| Tags |
|------|
| `leisure=playground`, `leisure=water_park`, `leisure=bowling_alley`, `leisure=miniature_golf`, `leisure=trampoline_park`, `leisure=escape_game`, `leisure=indoor_play` |
| `tourism=zoo`, `tourism=aquarium`, `tourism=theme_park` |
| `amenity=public_bath` (non-sport spa — regional) |

---

## Id 10 — Laundry Services

| Tags |
|------|
| `shop=laundry`, `shop=dry_cleaning` |
| `amenity=laundry` |

---

## Id 11 — Accommodation

| Tags |
|------|
| `tourism=hotel`, `tourism=motel`, `tourism=guest_house`, `tourism=hostel`, `tourism=chalet`, `tourism=apartment`, `tourism=camp_site`, `tourism=caravan_site`, `tourism=wilderness_hut`, `tourism=alpine_hut` |

---

## Id 12 — Arts & Culture

| Tags |
|------|
| `amenity=theatre`, `amenity=cinema`, `amenity=arts_centre`, `amenity=conference_centre` (cultural events) |
| `amenity=music_venue`, `amenity=studio` (performance) |
| `tourism=museum` (overlap Id 1 — pick one category per import rule) |

---

## Id 13 — Health & Medical

| Tags |
|------|
| `amenity=hospital`, `amenity=clinic` |
| `healthcare=*` where not dental-only: `hospital`, `clinic`, `centre`, `doctor`, `nurse`, `midwife` |
| `amenity=social_facility` + `social_facility=nursing_home`, `assisted_living` |

---

## Id 14 — Personal Services

| Tags |
|------|
| `shop=hairdresser`, `shop=beauty`, `shop=tattoo`, `shop=cosmetics` |
| `amenity=spa`, `amenity=tanning_salon` |
| `shop=massage`, `shop=optician` |

---

## Id 15 — Outdoors & Parks

| Tags |
|------|
| `leisure=park`, `leisure=garden`, `leisure=dog_park` |
| `landuse=village_green`, `landuse=recreation_ground` |
| `natural=wood`, `natural=scrub`, `natural=grassland` (urban green — policy-dependent) |
| `boundary=protected_area` (local parks, not national — see Id 32) |

---

## Id 16 — Medical Services

| Tags |
|------|
| `amenity=doctors`, `amenity=dentist`, `amenity=veterinary` |
| `healthcare=*`: `dentist`, `physiotherapist`, `psychotherapist`, `laboratory`, `alternative`, `podiatrist`, `optometrist`, `speech_therapist`, `occupational_therapist` |
| `amenity=pharmacy`, `healthcare=pharmacy` |

---

## Id 17 — Emergency Services

| Tags |
|------|
| `amenity=police`, `amenity=fire_station` |
| `emergency=ambulance_station`, `emergency=disaster_response` |
| `emergency=lifeboat_station`, `emergency=mountain_rescue` |
| `amenity=ranger` (park rangers — optional) |

---

## Id 18 — Parking & Electric Charging

| Tags |
|------|
| `amenity=parking`, `parking=*`, `amenity=motorcycle_parking`, `amenity=bicycle_parking` |
| `amenity=charging_station`, `amenity=ev_charging` |

*(Fuel pumps → Id 25. Avoid double-counting parking vs fuel.)*

---

## Id 19 — Public Transportation

| Tags |
|------|
| `public_transport=station`, `public_transport=stop_position`, `public_transport=platform`, `public_transport=stop_area` |
| `highway=bus_stop`, `railway=station`, `railway=halt`, `railway=tram_stop`, `railway=subway_entrance` |
| `amenity=bus_station`, `amenity=taxi`, `amenity=ferry_terminal` |
| `aeroway=terminal`, `aeroway=gate` (optional) |
| `route=ferry` endpoints |

---

## Id 20 — Natural Hazards (negative)

| Tags |
|------|
| `hazard=*`, `hazard=erosion`, `hazard=flood`, `hazard=landslide`, `hazard=avalanche`, `hazard=nuclear` |
| `natural=cliff` + steep drops, `natural=volcano` |
| `waterway=dam` (downstream risk — policy) |
| `man_made=pipeline` + hazardous (rare) |

Point-scale landslide risk features may instead use **Id 34**.

---

## Id 21 — Tourism & Visitor Services

| Tags |
|------|
| `tourism=information`, `tourism=visitor_centre` |
| `information=office`, `information=map`, `information=board` (general visitor / city info, not only heritage) |

---

## Id 22 — Markets and Commercial Spaces

| Tags |
|------|
| `amenity=marketplace` |
| `shop=market`, `shop=greengrocer` (open-air market stalls — regional) |

---

## Id 23 — Religious & Spiritual Sites

| Tags |
|------|
| `amenity=place_of_worship`, `building=church`, `building=mosque`, `building=temple`, `building=synagogue`, `building=cathedral` |
| `historic=church`, `religion=*` |
| `amenity=monastery` |

---

## Id 24 — Educational Institutions

| Tags |
|------|
| `amenity=kindergarten`, `amenity=school`, `amenity=college`, `amenity=university`, `amenity=research_institute` |
| `amenity=driving_school`, `amenity=language_school`, `amenity=music_school`, `amenity=dancing_school` |
| `amenity=library` (education context) |

---

## Id 25 — Gas Stations

| Tags |
|------|
| `amenity=fuel` |

---

## Id 26 — Sports & Recreation

| Tags |
|------|
| `leisure=sports_centre`, `leisure=fitness_centre`, `leisure=stadium`, `leisure=pitch`, `leisure=track`, `leisure=swimming_pool`, `leisure=golf_course`, `leisure=ice_rink`, `leisure=horse_riding`, `leisure=skatepark`, `leisure=marina` |
| `sport=*` on pitch/track/stadium |
| `leisure=hackerspace` (weak) |

---

## Id 27 — Traffic Noise (negative)

| Tags |
|------|
| `highway=motorway`, `highway=trunk`, `highway=primary` (buffer-based scoring, not point POIs) |
| `railway=rail`, `railway=subway` (linear proximity) |
| `aeroway=runway`, `aeroway=taxiway` (airport noise — polygon/buffer) |

---

## Id 28 — Planning & Environmental Restrictions (polygon-only)

| Tags |
|------|
| `boundary=*` + planning/zoning local extensions |
| `landuse=*` restricted zones, `protect_class=*` (local overlays) |
| Often **custom keys** from national imports — not universal OSM |

---

## Id 29 — Planning Placeholder

| Tags |
|------|
| — |

---

## Id 30 — Waste Management Facilities (negative)

| Tags |
|------|
| `landuse=landfill`, `amenity=waste_transfer_station`, `amenity=waste_disposal` (large) |
| `industrial=waste_management`, `man_made=works` + waste |

---

## Id 31 — Prisons (negative)

| Tags |
|------|
| `amenity=prison`, `amenity=correctional_facility` |

---

## Id 32 — National & Forest Parks (polygon-only)

| Tags |
|------|
| `boundary=national_park`, `leisure=nature_reserve` |
| `boundary=protected_area` + `protect_class=1` / `2` (policy-dependent) |
| `boundary=aboriginal_lands` (regional) |

---

## Id 33 — Administrative (polygon-only)

| Tags |
|------|
| `boundary=administrative` |
| `border_type=*`, `admin_level=*` |

---

## Id 34 — Landslide Risk Points (negative)

| Tags |
|------|
| `hazard=landslide` (point / mapped risk nodes), `geological=*` |
| `natural=cliff` (where used as landslide proxy — policy) |

---

## Overlaps and import rules

| Feature | Typical conflict | Suggestion |
|---------|------------------|------------|
| `tourism=museum` | Id 1 vs 12 | One row per config: **culture/history → 1**, **performing venue cluster → 12** |
| `amenity=library` | Id 4 vs 24 | **Education → 24**; civic “library” as public service → 4 |
| `amenity=community_centre` | Id 6 vs 9 | **Default → 6**; leisure-focused venue → **9** |
| `tourism=information` | Id 1 vs 21 | **Heritage site board → 1**; city/visitor info → **21** |
| `amenity=fuel` | Id 18 vs 25 | **Prefer Id 25** for fuel; Id 18 for parking/charging only |
| `shop=supermarket` inside mall | Id 2 vs 22 | **shop tag wins → 2**; `amenity=marketplace` → 22 |

---

## Lifestyle profiles (obitelj / student / profesionalac)

Per-tag importance by **family**, **student**, and **professional** profiles (numeric scale **3** = `+++`, **2** = `++`, **1** = `+`, **0** = `~`, **−1** = `−`).

- **`osm_tags_lifestyle_profiles.json`** — full tables, including **Ids 6, 21, 25, 34** and “Ostalo” (ATMs, post, worship, hotel, laundry).
- Groups match your spec: prijevoz (19), obrazovanje (24), trgovina (2, 22), zdravstvo (13, 16), parkovi (15, 32), hrana (5), noćni život (7), kultura (1, 12), sport (9, 26), javne službe (4, 17), negativne (20, 27, 30, 31, 34), plus **Community & Social (6)**, **Tourism & Visitor (21)**, **Parking/Charging (18)**, **Gas (25)**, **Recycling (8)**, **Personal (14)**, **Administrative (33)**.

---

## Machine-readable export

- `osm_tags_by_category.json` — OSM `key=value` lists per **category Id**.
- `osm_tags_lifestyle_profiles.json` — profile weights per tag (see **Lifestyle profiles** above).
