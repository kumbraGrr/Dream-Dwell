import React from 'react';
import './report.css';

/**
 * „Izvori podataka i obvezatnost izvješća".
 *
 * ZAŠTO JE OVO NAJVAŽNIJA JEFTINA SEKCIJA
 * ───────────────────────────────────────
 * Svaki jezični model danas napiše uvjerljiv tekst o bilo kojoj adresi. Ono što
 * ne može je reći ODAKLE mu brojka i KAD je izmjerena. Popis izvora je zato
 * jedino mjesto na kojem se prodani izvještaj vidljivo razlikuje od besplatno
 * generiranog teksta — i najskuplji dio proizvoda za oponašati, iako je
 * najjeftiniji za napisati.
 *
 * Tekst je prepisan doslovno iz `SharedReportView`. Dvije verzije istog popisa
 * izvora značile bi da dva dokumenta o istoj adresi navode različite izvore, a
 * to je greška koja se primijeti tek kad netko pita „po čemu ste to zaključili".
 *
 * `disclaimers` dolazi iz modela (`model.disclaimers`) i dodaje se kad postoji.
 */
const SourcesNote = ({ disclaimers }) => (
  <>
    <div className="sr-disclaimer-text">
      <p>Izvješće je izrađeno na temelju dostupnih javnih prostornih i geografskih podataka.</p>
      <p>Podaci uključuju, među ostalim: OpenStreetMap i druge javno dostupne skupove za točke interesa (POI).</p>
      <p>Za područje Grada Zagreba izvor u ovom izvješću: Grad Zagreb, Gradski ured za gospodarstvo, ekološku održivost i strateško planiranje.</p>
      <p>Za područje Zagrebačke županije izvor: Zavod za prostorno uređenje Zagrebačke županije.</p>
      <p>Nadalje: podaci ZET-a i HŽ Putničkog prijevoza (HŽPP) te drugi izvori otvorenih podataka.</p>
    </div>
    <div className="sr-disclaimer-note">
      <p>Napomena: Ovo izvješće ima informativni karakter. Preporuke i ocjene predstavljaju informativni sažetak temeljen na podacima iz otvorenih izvora.</p>
    </div>
    {disclaimers && (
      <div className="sr-disclaimer-note">
        {disclaimers.plan && <p>{disclaimers.plan}</p>}
        {disclaimers.legal && <p>{disclaimers.legal}</p>}
      </div>
    )}
  </>
);

export default SourcesNote;
