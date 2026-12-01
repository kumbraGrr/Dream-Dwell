# DreamDwell AI insight → Claude (vanjsko generiranje)

Isti podaci kao **`POST /api/ai/insight`**: kopiraj **Request payload** iz DevTools (Network) kad klikneš „Zatraži AI tumačenje”, ili sastavi JSON prema `AiInsightRequest` u `AiInsightDtos.cs`.

## 1) Spremi payload

```bash
# insight.json = isključivo JSON tijelo koje šalje frontend (kao u Network tabu)
```

## 2) Poziv Anthropic Messages API

Zamijeni model u skladu s [dokumentacijom](https://docs.anthropic.com/en/api/messages).

**Linux / macOS** (građenje tijela s `jq`):

```bash
export ANTHROPIC_API_KEY="sk-ant-api03-..."

jq -n \
  --arg sys "Ti si urbanistički analitičar za grad Zagreb i Zagrebačku županiju.
Pišeš obogaćeni, ali stvaran zaključak na temelju strukturiranih podataka.
Pravila: piši hrvatski ako je u podacima language=hr; oko 5 kratkih odlomaka, 200–280 riječi;
koristi točno polje name za nazive kategorija; možeš povezivati teme (škole, prijevoz, zelenilo, buka, rizik) bez izmišljanja konkretnih objekata; ako postoje itemCount/nearestKm spomeni jednom;
razlikuj grad vs županiju kad se percentili razlikuju; ako postoji interpretationSummary, produbi ga bez doslovnog prepisivanja; bez marketinga; završi rečenicom za koga je lokacija dobra ili što provjeriti." \
  --rawfile data insight.json \
  '{
    model: "claude-sonnet-4-20250514",
    max_tokens: 2048,
    temperature: 0.4,
    system: $sys,
    messages: [{
      role: "user",
      content: ("Ispod je JSON iz DreamDwell analize lokacije. Napravi profesionalni zaključak za korisnika.\n\n" + $data)
    }]
  }' \
| curl -sS "https://api.anthropic.com/v1/messages" \
    -H "content-type: application/json" \
    -H "x-api-key: ${ANTHROPIC_API_KEY}" \
    -H "anthropic-version: 2023-06-01" \
    -d @-
```

**Windows (PowerShell)**: umetni sadržaj `insight.json` u Claude projekt / ručno u [`claude.ai`](https://claude.ai) zajedno s istim **system** uputama iz `--arg sys` iznad.

## Polja JSON-a (kratko)

| Polje | Smisao |
|--------|--------|
| `language` | `hr` / `en` |
| `address`, `settlement` | Lokacija |
| `totalScore`, `overallPercentile` | Ocjena, percentil |
| `primaryZoneKey`, `primaryZoneLabel` | Zona |
| `zonePercentiles`, `zoneDisplayLabels` | Percentili + nazivi |
| `interpretationSummary`, `percentileGapNote` | Zaključak iz UI-a, grad vs županija |
| `scoredCategoriesOverview` | `name`, `score`, `itemCount`, `nearestKm`, `categoryKey` |
| `topCategories`, `weakCategories` | Akcenti |
| `riskCategories` | Okolišni rizici |
| `approximatePoiCount` | POI na karti |

## Docker: Ollama se ne podiže po defaultu

Servis `ollama` koristi Compose **profil** `ollama`. Ručno:

`docker compose --env-file .env.mapzez -f docker-compose.mapzez.yml --profile ollama up -d ollama`

Običan `docker compose up -d` **ne** starta Ollamu. Backend više nema `depends_on: ollama`.
