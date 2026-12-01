namespace Core.Models;

/// <summary>
/// Jedna građevina za 3D scenu — tlocrt i visina.
///
/// OBLIK JE PREPISAN IZ FRONTENDA, NE IZMIŠLJEN
/// ────────────────────────────────────────────
/// `utils/osmBuildings.js` već proizvodi točno ovakav objekt iz Overpassa, a
/// `buildSceneSnapshot` ga prima. Da ovaj odgovor ima svoj oblik, postojala bi
/// dva gradioca scene i dvije definicije toga što je „zgrada" — pa bi ista
/// adresa iz baze i iz OSM-a dala različito izgledajuću scenu.
///
/// Zato: `Ring` (a ne GeoJSON geometrija), `Height` (a ne `ZDelta`),
/// `HeightIsEstimated` (koji za ovaj izvor uvijek `false`).
/// </summary>
public class BuildingHeightNearDto
{
    public long Id { get; set; }

    /// <summary>
    /// Vanjski prsten u WGS84, kao <c>[[lon, lat], …]</c> i ZATVOREN
    /// (zadnja točka = prva) — isti oblik koji vraća `elementToBuilding`.
    ///
    /// Rupe se NE šalju: 3D blok se crta ekstruzijom vanjskog obrisa, a
    /// unutarnje dvorište na toj razini prikaza nitko ne razlikuje. Slanje
    /// rupa značilo bi da ih i sjena mora poštovati, a `buildingShadowPolygons`
    /// radi nad jednim prstenom.
    /// </summary>
    public List<double[]> Ring { get; set; } = new();

    /// <summary>Visina objekta u metrima (`z_delta`).</summary>
    public double Height { get; set; }

    /// <summary>
    /// Apsolutna visina najniže točke (m n.m.). Danas se ne koristi; ide van
    /// jer je ovo jedini trenutak u kojem je besplatna, a treba za sjene na
    /// kosom terenu.
    /// </summary>
    public double? BaseElevationM { get; set; }

    /// <summary>
    /// Tlocrtna površina iz <c>ST_Area(geom)</c> — NE iz stupca `s_area`,
    /// koji je 3D površina plašta i promašuje 2,5×.
    /// </summary>
    public double AreaM2 { get; set; }

    public double CLat { get; set; }

    public double CLon { get; set; }

    /// <summary>Udaljenost od tražene točke do najbližeg dijela tlocrta (m).</summary>
    public double DistM { get; set; }

    /// <summary>
    /// Uvijek <c>false</c>: ovo je izmjerena visina, ne procjena iz broja
    /// katova. Polje ipak postoji da oblik bude isti kao kod OSM puta, gdje
    /// razlika stvarno postoji.
    /// </summary>
    public bool HeightIsEstimated { get; set; }
}
