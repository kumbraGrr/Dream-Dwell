using Core.Geo;
using NetTopologySuite.Geometries;
using Xunit;

namespace DreamDwell.Tests;

/// <summary>
/// „Sadrži li zona ovu lokaciju" — JEDNO pravilo, tri pozivatelja.
///
/// ZAŠTO POSTOJI
/// ─────────────
/// Ista adresa davala je različitu ocjenu na `/map`, na `/analiza` i na ekranu
/// za ugađanje. Uzrok nije bila formula nego to što se na ovo pitanje
/// odgovaralo na dva mjesta, različito:
///
///   • `ConfigController.PolygonContainsLocation` — preklapanje tlocrta ≥ 50 %,
///   • `CustomerScoreService.PolygonContainsLocation` — samo točka u poligonu,
///     uz komentar „kupčeva analiza nema tlocrt".
///
/// Za zonske slojeve (buka, opasnosti, naselja) razlika je između „udaljenost
/// 0" i stvarne udaljenosti — a rizici nose 31 % ukupne težine, pa to mijenja
/// ocjenu za bodove.
///
/// Pravilo je 6. 9. 2026. preseljeno u <see cref="PolygonOverlap.ContainsLocation"/>;
/// oba pozivatelja su sada omotači. Ovi testovi čuvaju samo pravilo.
///
/// DOKAZI DA PADAJU (provjereni mutacijom i vraćeni):
///  • <see cref="TlocrtIspodPraga_AliCentroidUnutra_Sadrzi"/> — makni centroidnu
///    rezervu ispod praga: trodijelni tlocrt s 4,8 % preklapanja prestane
///    prolaziti iako mu je središte u zoni.
///
/// ⚠ ŠTO SE NIJE DALO DOKAZATI, I ZAŠTO
/// Podizanje praga na 0,9 NE obara <see cref="TlocrtIznadPraga_Sadrzi"/>. Nije
/// propust testa nego geometrija: kod konveksnog tlocrta preklapanje > 50 %
/// povlači da je i centroid unutar zone, pa centroidna rezerva uhvati slučaj
/// koji je prag ispustio. Prag se zato dokazuje odozdo
/// (<see cref="TlocrtIspodPraga_BezCentroida_NeSadrzi"/>, gdje goli
/// `Intersects` pada), a ne odozgo.
///
/// Iz toga slijedi i nalaz o samom pravilu: centroidna rezerva djeluje gotovo
/// isključivo ISPOD praga. Iznad njega je suvišna — ne šteti, ali ne treba je
/// nitko smatrati drugom linijom obrane.
///  • <see cref="TlocrtIspodPraga_BezCentroida_NeSadrzi"/> — zamijeni provjeru
///    praga golim `Intersects`: dodirivanje ruba postane sadržavanje.
///  • <see cref="BezTlocrta_PadaNaTocku"/> — makni zadnji redak (`Contains`):
///    bez tlocrta se prestane odgovarati uopće.
/// </summary>
public class PolygonContainmentSharedTests
{
    private static readonly GeometryFactory Gf3765 =
        NetTopologySuite.NtsGeometryServices.Instance.CreateGeometryFactory(3765);
    private static readonly GeometryFactory Gf4326 =
        NetTopologySuite.NtsGeometryServices.Instance.CreateGeometryFactory(4326);

    /// <summary>Kvadrat u HTRS96 metrima, zadan donjim lijevim uglom i stranicom.</summary>
    private static Polygon Kvadrat(double x, double y, double stranica)
        => Gf3765.CreatePolygon(new[]
        {
            new Coordinate(x, y),
            new Coordinate(x + stranica, y),
            new Coordinate(x + stranica, y + stranica),
            new Coordinate(x, y + stranica),
            new Coordinate(x, y),
        });

    private static Point Tocka3765(double x, double y) => Gf3765.CreatePoint(new Coordinate(x, y));
    private static Point Tocka4326(double lon, double lat) => Gf4326.CreatePoint(new Coordinate(lon, lat));

    // Zona: 100 × 100 m s uglom u (1000, 1000).
    private static Polygon Zona() => Kvadrat(1000, 1000, 100);

    [Fact]
    public void TlocrtIznadPraga_Sadrzi()
    {
        /* Zgrada 10 × 10 m, pomaknuta tako da 8 × 8 m leži u zoni → 64 % > 50 %.
           ⚠ Ovaj test NE izolira prag — kod konveksnog tlocrta preklapanje
           iznad 50 % znači i centroid unutra, pa bi prošao i preko rezerve.
           Prag čuva `TlocrtIspodPraga_BezCentroida_NeSadrzi`. */
        var tlocrt = Kvadrat(1092, 1092, 10);
        var centroid = Tocka3765(1097, 1097);

        Assert.True(PolygonOverlap.ContainsLocation(
            Zona(), tlocrt, centroid,
            Tocka4326(15.98, 45.81),
            Tocka3765(1097, 1097)));
    }

    [Fact]
    public void TlocrtIspodPraga_BezCentroida_NeSadrzi()
    {
        /* Zgrada 10 × 10 m kojoj samo 2 × 10 m ulazi u zonu → 20 % < 50 %,
           a centroid je IZVAN. Puki `Intersects` bi ovdje rekao „sadrži" —
           i upravo zato prag postoji. */
        var tlocrt = Kvadrat(1098, 1020, 10);
        var centroid = Tocka3765(1103, 1025);   // x > 1100 → izvan zone

        Assert.False(PolygonOverlap.ContainsLocation(
            Zona(), tlocrt, centroid,
            Tocka4326(15.98, 45.81),
            Tocka3765(1103, 1025)));
    }

    [Fact]
    public void TlocrtIspodPraga_AliCentroidUnutra_Sadrzi()
    {
        /* Rezerva po centroidu: preklapanje je ispod praga (4,8 %), ali središte
           zgrade JEST u zoni.

           ⚠ Tlocrt je namjerno TRODIJELAN. Kod jednostavnog konveksnog oblika
           ovaj se slučaj ne može konstruirati: preklapanje ispod 50 % ondje
           povlači da je i centroid izvan zone. Prva verzija ovog testa imala je
           kvadrat posve UNUTAR zone (100 % preklapanja), pa je prolazila preko
           praga i mutacija koja miče rezervu je nije obarala — test je tvrdio
           nešto što nije provjeravao.

           Ovdje dva bloka izvan zone leže simetrično lijevo i desno, pa se
           njihovo povlačenje poništava i centroid pada u zonu. To je i jedini
           razred oblika u kojem ova grana uopće nešto radi — MultiPolygon
           tlocrti postoje (`TryParseBuildingFootprint` ih podržava), ali su
           rijetki. */
        var lijevo  = Kvadrat(900, 1040, 50);    // izvan zone, lijevo
        var desno   = Kvadrat(1150, 1040, 50);   // izvan zone, desno
        var sredina = Kvadrat(1045, 1045, 10);   // unutar zone, malen

        var tlocrt = Gf3765.CreateMultiPolygon(new[] { lijevo, desno, sredina });
        var centroid = Tocka3765(1050, 1065);    // unutar zone (x, y < 1100)

        Assert.True(tlocrt.Area > 0);
        Assert.True(PolygonOverlap.ContainsLocation(
            Zona(), tlocrt, centroid,
            Tocka4326(15.98, 45.81),
            Tocka3765(1200, 1200)));   // gola točka je IZVAN — prolaz mora doći od centroida
    }

    [Fact]
    public void BezTlocrta_PadaNaTocku()
    {
        // Kupčev put nema odabranu zgradu — mora i dalje odgovarati po točki.
        Assert.True(PolygonOverlap.ContainsLocation(
            Zona(), null, null,
            Tocka4326(15.98, 45.81),
            Tocka3765(1050, 1050)));

        Assert.False(PolygonOverlap.ContainsLocation(
            Zona(), null, null,
            Tocka4326(15.98, 45.81),
            Tocka3765(5000, 5000)));
    }

    [Fact]
    public void TlocrtDalekoOdZone_NeSadrzi()
    {
        /* Jeftino odbijanje po okviru: zgrada kilometar dalje ne smije proći ni
           preko centroidne rezerve. */
        var tlocrt = Kvadrat(9000, 9000, 10);
        var centroid = Tocka3765(9005, 9005);

        Assert.False(PolygonOverlap.ContainsLocation(
            Zona(), tlocrt, centroid,
            Tocka4326(15.98, 45.81),
            Tocka3765(9005, 9005)));
    }

    [Fact]
    public void PragJeStroziOdPragaZaSpominjanje()
    {
        /* Dva praga postoje namjerno i ne smiju se izjednačiti: 10 % je dovoljno
           da se zona SPOMENE u izvještaju („30 % Park"), 50 % da se tvrdi kako
           zgrada u njoj JEST. */
        Assert.True(PolygonOverlap.SubstantialOverlapThreshold > PolygonOverlap.MinimumOverlapRatio);
    }
}
