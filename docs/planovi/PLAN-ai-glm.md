# AI komentar preko GLM-a — prijedlog

> Status: **prijedlog za probu.** AI je trenutno ugašen (`Ai__Enabled`), pa je
> ovo prvi model koji ulazi u pogon. Ništa još nije mijenjano u kodu.

---

## 1. Zašto GLM — i zašto je proba jeftina

Tvoja arhitektura je već spremna: `IAiInsightProvider` je zamjenjiv adapter, a
`OpenAiInsightProvider` govori OpenAI protokol. **GLM je OpenAI-kompatibilan**,
pa je prelazak promjena **tri env varijable, bez ijedne linije koda.**

```
AI__BASEURL=https://api.z.ai/api/paas/v4/
AI__MODEL=glm-4.6
AI__APIKEY=<ključ>
```

> **Dva računa, dva endpointa.** Pretplata (Coding Plan, chat) i pay-as-you-go
> su kod Z.ai odvojeni. Pretplata ne puni pay-as-you-go stanje, pa endpoint
> `/api/paas/v4/` vraća `429` s kodom `1113` „Insufficient balance" iako
> dashboard pokazuje aktivan plan i potrošnju.
>
> Pretplatnički endpoint je `/api/coding/paas/v4/` i prima samo GLM-5.2,
> GLM-5-Turbo i GLM-4.7. Po uvjetima je namijenjen alatima za kodiranje — za
> proizvod koji naplaćuješ ispravan put je nadoplata pay-as-you-go računa.

To je jedini razlog zbog kojeg vrijedi probati bez dugog razmišljanja: ako ne
valja, vraćanje je isto tako tri varijable.

**Što ne znamo dok ne probamo:** kvalitetu **hrvatskog**. GLM je jak na
engleskom i kineskom; hrvatski je mnogo manji udio u podacima. Deklinacija,
dijakritika i „stručan, nemarketinški ton" su upravo ono gdje modeli koji nisu
trenirani na hrvatskom omanu. To se ne procjenjuje iz specifikacije nego iz pet
pročitanih izlaza.

---

## 2. Što se šalje — payload

Odluka: **bez točne adrese.** Komentar se piše iz ocjena i konteksta; ulica ne
doprinosi kvaliteti, a izvoz točne lokacije nekretnine vanjskom pružatelju je
pitanje koje agencijski klijent prije ili kasnije postavi.

Umjesto današnjeg slijepljenog teksta, šalje se **strukturirani JSON**. Manje
dvosmislenosti, lakša validacija, i lako se usporedi između providera.

```json
{
  "shema": "dreamdwell.ai.insight/v2",
  "jezik": "hr",
  "lokacija": {
    "gradska_cetvrt": "Podsused - Vrapče",
    "naselje": "Stenjevec",
    "grad": "Zagreb"
  },
  "ocjena": {
    "naziv": "Dostupnost sadržaja",
    "vrijednost": 8.7,
    "skala": "1-10",
    "sto_mjeri": "gustoću i blizinu sadržaja; ne mjeri prestiž, mir, pogled ni kvalitetu gradnje",
    "percentil_ukupno": 93,
    "percentili_po_zoni": { "Grad Zagreb": 87 }
  },
  "kategorije": [
    { "naziv": "Dućani i komercijalne građevine", "ocjena": 10.0, "broj": 24, "najblize_m": 120 },
    { "naziv": "Restorani i kafići",              "ocjena": 10.0, "broj": 31, "najblize_m": 95 },
    { "naziv": "Javni prijevoz",                  "ocjena": 10.0, "broj": 18, "najblize_m": 140 },
    { "naziv": "Obrazovne ustanove",              "ocjena": 10.0, "broj": 9,  "najblize_m": 310 },
    { "naziv": "Zdravstvo",                       "ocjena": 10.0, "broj": 12, "najblize_m": 260 },
    { "naziv": "Parkovi",                         "ocjena": 2.8,  "broj": 2,  "najblize_m": 780 }
  ],
  "rizici": [
    { "naziv": "Poplave",  "razina": "Srednji",      "napomena": "primjenjuje se na ovu lokaciju" },
    { "naziv": "Klizišta", "razina": "Nema utjecaja", "napomena": "opasnost izvan dometa" }
  ],
  "pjesacki_doseg": { "ispunjeno": 6, "ukupno": 6, "opis": "esencijali u 15 minuta hoda" },
  "zelenilo_postotak": 14.6,
  "trziste": {
    "statistika": "medijan",
    "eur_po_m2": 3635,
    "razina": "gradska četvrt",
    "podrucje": "Podsused - Vrapče",
    "broj_oglasa": 59,
    "napomena": "tražene cijene iz oglasa, ne ostvarene transakcije"
  },
  "vec_izracunato": {
    "verdikt": "Prema dostupnosti sadržaja ovo je izvrsna lokacija (8.7/10). Bolja je od 93 % usporedivih lokacija.",
    "profil_korisnika": "Mladi profesionalci",
    "snage": ["Javni prijevoz", "Restorani i kafići", "Zdravstvo"],
    "slabosti": ["Parkovi"]
  }
}
```

### Zašto je `vec_izracunato` unutra

Da model **ne izmišlja sud**, nego ga razrađuje. Verdikt, profil i SWOT su već
deterministički izračunati i idu u izvještaj bez obzira na AI. Ako model dobije
drugačiji zaključak od onoga što piše dva odlomka niže, dokument sam sebi
proturječi.

### Zašto `sto_mjeri` ide u payload

Bez toga model napiše „izvrsna lokacija" i čitatelj pomisli da je ocijenjena
kvaliteta življenja. Ocjena mjeri dostupnost sadržaja — to mora znati i model.

---

## 3. Sistemski prompt

```
Ti si urbanistički analitičar. Pišeš kratak stručni komentar lokacije na
temelju JSON podataka koje dobivaš.

APSOLUTNO PRAVILO — SAMO PREOBLIKUJ, NIKAD NE DODAJ:
- Ne spominji nijedan objekt, ulicu, ustanovu ni broj kojih nema u ulaznom JSON-u.
- Ne procjenjuj, ne uspoređuj s drugim četvrtima, ne predviđaj kretanje cijena.
- Ako ti neki podatak nedostaje, preskoči temu. Ne pretpostavljaj.

Sadržaj:
- Hrvatski, 3–4 kratka odlomka, 150–220 riječi.
- Nazivi kategorija TOČNO kako su zadani.
- Ocjena mjeri dostupnost sadržaja — nikad je ne predstavljaj kao ocjenu
  kvalitete življenja, mira ili prestiža.
- Uskladi se s `vec_izracunato.verdikt`; razradi ga, ne proturječi mu.
- Cijenu uvijek navedi s razinom i brojem oglasa. Nikad kao procjenu vrijednosti
  konkretne nekretnine.
- Rizik s razinom „Nema utjecaja" NIJE problem — ne navodi ga kao rizik.
- Ton neutralan i stručan. Bez marketinških floskula.
- Završi jednom rečenicom o tome kome lokacija odgovara.
```

Zadnje tri stavke nisu stilske — svaka pokriva grešku koju smo već imali u
generatorima: krivo tumačenje ocjene, nekvalificirana cijena, i rizik s obrnutom
skalom naveden kao problem.

---

## 4. Provjera izmišljenih tvrdnji

Model ovdje piše u dokument na temelju kojeg netko kupuje nekretninu. Zato izlaz
prolazi provjeru prije nego se spremi:

| Provjera | Ako ne prođe |
|---|---|
| Svaki **broj** u tekstu postoji u ulaznom JSON-u (uz toleranciju zaokruživanja) | odbaci |
| Nema imena ulica ni ustanova kojih nema u ulazu | odbaci |
| Nema riječi „procjena vrijednosti", „isplativo ulaganje", „garantira" | odbaci |
| Duljina 100–350 riječi | odbaci |

**Odbačen komentar znači da izvještaj ide bez njega.** Sve ostalo u sekciji 4 je
deterministički izračunato i stoji samo za sebe — nema praznine. Radije bez
komentara nego s izmišljenim.

Svako odbacivanje se logira s razlogom i modelom, pa nakon tjedan dana znaš je
li GLM pouzdan ili stalno pada na istoj stvari.

---

## 5. Konfiguracija

Dodano u `.env.example`. Za probu se mijenjaju samo ove:

```bash
AI__ENABLED=true
AI__PROVIDER=OpenAI          # protokol, ne dobavljač — GLM govori isti
AI__BASEURL=https://api.z.ai/api/paas/v4/
AI__MODEL=glm-4.6
AI__APIKEY=<ključ s z.ai>
AI__MAXTOKENS=700
AI__TEMPERATURE=0.3          # niže od zadanog: manje slobode = manje izmišljanja
AI__TIMEOUTSECONDS=30
AI__CACHETTLHOURS=24
AI__PROMPTVERSION=v2-glm     # mijenjaj pri svakoj izmjeni prompta da cache ne servira stari tekst
```

`AI__PROMPTVERSION` je dio ključa cachea. Ako ga ne promijeniš pri izmjeni
prompta, 24 sata ćeš gledati stari tekst i misliti da promjena nije primljena.

---

## 6. Što gledati u probi

Pet lokacija različitog profila (gusti centar, mirno predgrađe, lokacija s
rizikom, lokacija bez cijene, lokacija sa slabim parkovima). Za svaku:

1. Je li hrvatski **prirodan** — deklinacija, dijakritika, red riječi?
2. Je li ijedna tvrdnja izmišljena? (provjera bi trebala uhvatiti, ali čitaj i sam)
3. Proturječi li verdiktu ili SWOT-u iz istog izvještaja?
4. Zvuči li kao analitičar ili kao oglas?
5. Koliko puta je provjera odbacila izlaz?

Ako hrvatski ne valja, sljedeći korak nije popravljati prompt do besvijesti nego
probati model koji je bolji na europskim jezicima. Prelazak je opet tri
varijable.

---

## 7. Otvoreno

- ❓ **Gdje se obrađuju podaci.** Bez adrese je rizik malen, ali i dalje šalješ
  profil lokacije vanjskom pružatelju izvan EU. Ako ideš prema agencijama, to
  spada u obavijest o privatnosti prije nego prvi klijent pita.
- ❓ **Trošak po izvještaju** — izmjeri nakon probe (tokeni × cijena), pa odluči
  je li cache od 24 h dovoljan ili treba dulji.
- ❓ Ostaje li Ollama kao rezerva kad vanjski API padne, ili izvještaj tada
  jednostavno ide bez komentara. (Preporuka: bez komentara — jednostavnije i
  konzistentno s pravilom „radije ništa nego krivo".)
