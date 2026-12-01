# Prijedlog: kategorije i težine

Odgovor na „imaš li prijedlog za razdvajanje kategorija ili nešto drugo".

**Kratko: razdvajanje je manji dio priče.** Izmjerio sam raspodjelu težina nad
tvojih 35 kategorija i glavni problem je obrnut — nekoliko parova mjeri istu
stvar, pa im se težine **zbrajaju**. Jedno razdvajanje ipak ima smisla, i ono
se ne izvodi iz ukusa nego iz same mehanike ocjenjivanja.

Sve brojke ispod su iz tvog izvoza `Categories`, izračunate istom formulom
kojom ih računa `ComputeTotalScore`.

---

## 1. Gdje težina zapravo završava

Ukupna težina svih kategorija: **120,6**.

| tema | težina | udio | sastavnice |
|---|---|---|---|
| **Rekreacija + parkovi** | 18,0 | **14,9 %** | Parkovi (8) + Rekreacijski sadržaji (5) + Sport i rekreacija (5) |
| **Zdravlje** | 12,0 | **10,0 %** | Zdravstvo (7) + Zdravstvene ustanove (5) |
| **Trgovina** | 10,0 | 8,3 % | Dućani i komercijalne građevine (7) + Tržnice i komercijalna mjesta (3) |
| Javni prijevoz | 9,0 | 7,5 % | jedna kategorija |
| Obrazovne ustanove | 8,0 | 6,6 % | jedna kategorija |
| Kultura | 6,0 | 5,0 % | Kulturna i povijesna mjesta (2) + Kultura i umjetnost (3) + Vjerski (1) |
| Javne / socijalne | 5,0 | 4,1 % | Javne usluge (3) + Zajednica i socijalne usluge (2) |

**Rekreacija nosi dvostruko više od javnog prijevoza i više nego prijevoz i
obrazovanje zajedno.** Nitko to nije odlučio — nastalo je zbrajanjem tri
kategorije koje opisuju isti dio života.

To je isti obrazac koji smo tjednima čistili iz izvještaja („ista tvrdnja
izgovorena tri puta"), samo ovdje u aritmetici umjesto u prozi. Razlika je što
se u prozi vidi, a ovdje ne vidi nitko.

### Negativne kategorije: 27,3 % težine

| kategorija | težina | smije zaključati ukupnu ocjenu? |
|---|---|---|
| Prirodne opasnosti | 8,0 | **da** |
| Klizišta | 8,0 | **da** |
| Buka | 6,0 | **da** |
| Prerada i odlaganje otpada | 6,0 | **da** |
| Zatvori | 5,0 | ne (prag je težina ≥ 6) |

Uz udio u prosjeku, četiri od njih mogu aktivirati **gornju granicu** iz
`ComputeTotalScore` (5,5 pri kvaliteti < 0,2; 7,0 pri < 0,4) — što nije
oduzimanje bodova nego **zaključavanje cijele ocjene**, bez obzira na sve
ostalo. Vrijedi znati da je više od četvrtine težine u riziku prije nego se
raspravlja o tome zašto su ocjene niske.

---

## 2. Prijedlog A — spoji dvojnike (najveći učinak)

Ne razdvajanje nego suprotno. Po parovima, s preporučenom težinom spojene
kategorije:

| spoji | u | težina sada | preporuka |
|---|---|---|---|
| 15 Parkovi + 9 Rekreacijski sadržaji + 26 Sport i rekreacija | **Zelene i rekreacijske površine** | 18,0 | **8** |
| 13 Zdravstvo + 16 Zdravstvene ustanove | **Zdravstvo** | 12,0 | **8** |
| 4 Javne usluge + 6 Zajednica i socijalne usluge | **Javne i socijalne usluge** | 5,0 | **3** |
| 1 Kulturna i povijesna mjesta + 12 Kultura i umjetnost | **Kultura** | 5,0 | **3** |
| 18 Parking… + 25 Benzinske postaje | **Promet — infrastruktura** | 0,6 | **0** |

Nakon spajanja ukupna težina pada sa 120,6 na ~93, a udjeli postaju ono što
si vjerojatno i mislio da jesu: zdravstvo 8,6 %, prijevoz 9,7 %, obrazovanje
8,6 %, zelenilo 8,6 %.

**Spajanje ne mora značiti brisanje kategorije.** Dovoljno je jednoj ostaviti
težinu, a drugima je staviti na 0 — tada i dalje postoje za prikaz, ali se
ne broje dvaput. To je i povratna operacija, za razliku od brisanja.

### Prije nego spojiš: provjeri broje li doista iste objekte

Težine se zbrajaju sigurno — to se vidi iz izvoza. Broje li **iste POI-je**
dvaput, ovisi o konfiguracijama, a to iz `Categories` ne vidim:

```sql
SELECT c."TableName",
       count(*)                                        AS konfiguracija,
       array_agg(DISTINCT cat."UserFriendlyName")       AS kategorije
FROM "Configuration" c
JOIN "Categories" cat ON cat."Id" = c."CategoryId"
WHERE c."TableName" IS NOT NULL
GROUP BY c."TableName"
HAVING count(DISTINCT c."CategoryId") > 1
ORDER BY count(*) DESC;
```

Svaki redak koji ovo vrati je tablica koju čitaju **dvije različite
kategorije** — tada se isti objekt boduje dvaput, s obje težine. Ako je popis
prazan, dvojnici su samo tematski i spajanje je pitanje raspodjele težine, ne
ispravnosti.

---

## 3. Prijedlog B — jedno razdvajanje, i to po mehanici

Algoritam poznaje **točno dvije vrste sadržaja**, a bira ih `TopNPois`:

| vrsta | pravilo | primjeri | `TopNPois` |
|---|---|---|---|
| **prag** — „jedan je dovoljan" | prisutnost je cilj, gustoća ne dodaje | tržnica, pošta, ljekarna, škola, knjižnica | 1–2 |
| **gustoća** — „više je bolje" | gustoća JEST kvaliteta | dućani, kafići, stajališta, parkovi | 5–10 |

**Kategorija koja miješa obje vrste ne može se ispravno ocijeniti nijednom
vrijednošću `TopNPois`.** To je jedini kriterij razdvajanja koji ne ovisi o
ukusu, jer izlazi iz same formule.

Dvije tvoje kategorije to miješaju, i obje u nazivu:

- **Id 22 „Tržnice i komercijalna mjesta"** — tržnica je prag (jedna je
  dovoljna), komercijalni prostori su gustoća. Danas: zasićenje 5, pa jedna
  tržnica daje 2,80.
- **Id 2 „Dućani i komercijalne građevine"** — dućan je svakodnevna potreba,
  komercijalna građevina nije sadržaj nego namjena zgrade.

Prijedlog:

```
22 Tržnice i komercijalna mjesta
   → Tržnice                     TopNPois 1,  težina 3   (walkability-shops)
   → (komercijalni prostori)     spoji u Id 2 ili ugasi

2  Dućani i komercijalne građevine
   → Dućani i svakodnevna opskrba TopNPois 8, težina 7   (walkability-shops)
   → (komercijalne građevine)     informativno, težina 0
```

**„Komercijalne građevine" nisu sadržaj.** Poslovna zgrada u susjedstvu nije
razlog da netko ondje kupi stan, a danas ulazi u ocjenu s najvećom težinom u
skupini.

Isti test primijeni i na ostale kad ih budeš dirao: **je li kategoriji jedan
primjerak dovoljan?** Ako je odgovor „za neke stvari u njoj da, za druge ne",
kategorija je preširoka.

---

## 4. Prijedlog C — „nešto drugo", i po meni najvažnije

Prije bilo kakvog spajanja i razdvajanja stoji jedno pitanje na koje
konfiguracija ne može odgovoriti:

**Kategorija koja u krugu nema nijedan sadržaj ne ulazi u ocjenu.** Ne dobiva
lošu ocjenu — nestaje, a izbacivanje niskog broja iz prosjeka taj prosjek
podiže. Detalji i brojke: `PLAN-ocjena-odsutnih-kategorija.md`.

Zašto to dolazi prije težina: **dizanje težine kategoriji koja često nedostaje
nema učinka.** Ako tržnice nema, kategorija nije u prosjeku i njezina težina
ne postoji. Podesiš težine, izmjeriš, ništa se ne pomakne — i pomisliš da
težine ne rade.

Zato redoslijed:

1. `tune-scoring-config.sql` — zasićenja i pokvaren pad (spremno, čeka `COMMIT`)
2. odsutne kategorije — `PLAN-ocjena-odsutnih-kategorija.md`
3. spajanje dvojnika (A) i razdvajanje (B)
4. tek onda fino podešavanje težina

---

## 5. Što bih ostavio na miru

- **Dućani (zasićenje 10), Restorani (10), Noćni život (10)** — ondje gustoća
  doista jest kvaliteta.
- **Vjerski sadržaji (težina 1)** — mala težina, i za dio kupaca je stvarno
  važno. Nema razloga dirati.
- **Klizišta i Prirodne opasnosti** — dok netko ne odluči smiju li zaključati
  ocjenu. To je proizvodna odluka o odgovornosti, ne podešavanje.

---

## Jedna mjera prije svega

Prije nego išta od ovoga napraviš, uzmi **pet stvarnih adresa koje dobro
poznaješ** — jednu odličnu, jednu prosječnu, jednu lošu, i dvije o kojima
imaš mišljenje — i zapiši im današnje ocjene.

Cilj nije da brojke narastu nego da **poredak tih pet adresa odgovara tvom
osjećaju**. Ako danas ne odgovara, znaš u kojem smjeru podešavaš. Ako
odgovara, a brojke su ti niske, onda je problem u ljestvici, a ne u
konfiguraciji — i to je posve druga izmjena.
