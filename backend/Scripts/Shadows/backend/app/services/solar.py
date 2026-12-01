import pandas as pd
import pvlib

def get_solar_positions(lat, lon, date):
    times = pd.date_range(
        start=f"{date} 06:00",
        end=f"{date} 18:00",
        freq="1h",
        tz="Europe/Zagreb"
    )

    solpos = pvlib.solarposition.get_solarposition(times, lat, lon)
    return times, solpos