# Where should I live? London

This is a static web app. It scores London station hubs and boroughs. It helps you choose where to live.

The app uses local public data. It does not call a paid API at runtime. It does not need an API key.

## Run the app on your computer

You need Node.js 18 or later.

```bash
npm install
npm run dev
```

Then open the local address that Vite prints. The default address is `http://127.0.0.1:5173`.

To make a production build:

```bash
npm run build
npm run preview
```

## What the app does

- The main view scores station hubs. A hub is a station and the area within a 5 to 10 minute walk.
- You can switch the map between Stations and Boroughs.
- The station view draws a Voronoi zone around each station. The zone stops at 1.35 km and at the Greater London boundary.
- You can switch the map between 2D and 3D. In 3D, the zone height follows the score.
- Click a zone, a station, a borough, or a ranking row to open the detail panel. The map moves to that place.
- Focus results zooms to the qualifying stations and the pins. All London zooms out to Greater London.
- The map zooms to the results when you apply a preset, move a pin, or change a travel or budget limit.
- You can show or hide the borough lines and the station dots.
- The map uses a light grey basemap and MapLibre GL JS. It does not need a map API key.
- The legend shows a red to amber to green score scale, the excluded colour, and the pin colour.
- You can add pins for the places you travel to.
- Each pin has a maximum travel time in minutes, and three mode buttons: public transport, walking, and cycling.
- Drag the pins, or use the Up and Down buttons, to set place priority. The first pin has the highest weight.
- Drag the score factors, or use the Up and Down buttons, to set factor priority. You can turn a factor off.
- The default limit mode is minutes. You can switch the limit mode to km.
- The app uses the fastest allowed mode for the time limit and for the proximity score.
- You can choose a home size: a room, or a home for 1, 2, 3, or 4 or more people.
- The app shows rent per bed per month. It also shows the total monthly rent.
- You can set a maximum rent per bed and a maximum monthly rent.
- You can sort the list by score or by rent per bed.
- The preset **London Bridge + Ally Pally** sets these pins:
  - Work at London Bridge, maximum 15 minutes, all three modes on.
  - Hockey at Alexandra Palace, maximum 45 minutes, public transport and walking on, cycling off.
  - Paddington, maximum 30 minutes, all three modes on.
- The address bar stores the current settings.

## Score method

The app computes one score from 0 to 100.

1. Proximity. For each pin, the app computes walking time, cycling time, and transit time when that mode is on. It keeps the fastest allowed time. It converts that time with `1 / (1 + minutes / 20)`. It then takes a weighted mean across pins.
2. Affordability. The app uses rent per bed per month. Lower rent gives a higher score after min-max normalisation.
3. Wellbeing. The app uses the ONS borough wellbeing scores. A station uses the wellbeing scores of its borough.
4. Safety. A station uses the ward crime rate when the ward offence count and the ward population are both available. If either value is missing, the station uses the borough rate. The detail panel shows the grain.
5. Green cover. The app uses the borough green-cover percentage.
6. Public transport. A station uses the number of lines in the bundled graph. A borough uses the borough average PTAL index.
7. Grocery index. The app scores nearby grocery stores from 0 to 100.

The app does not use typed factor weights. It converts the factor priority list into weights with the rank-order centroid method. For `n` factors that are on, the weight of rank `i` is `(1 / n) * sum(1 / k for k from i to n)`. The same method sets the pin weights from the pin order. A factor that is off has weight 0.

If a factor has no published value, the app uses a neutral score of 0.5 for that factor and keeps the factor weight.

A place is Pareto-optimal when no other open place is at least as good on every active factor and strictly better on one factor.

## Travel times

Walking time uses 4.8 km/h. Cycling time uses 15.5 km/h. Both times multiply the straight-line distance by 1.25.

Transit time uses Dijkstra search on `public/data/london/transit-graph.json`.

- A station hub journey adds 6 minutes to reach the station. This is the midpoint of a 5 to 10 minute walk.
- The first boarding adds 2 minutes.
- A line change adds 4 minutes.
- The journey ends with a walk from the arrival station to the pin.
- Tube edges use TfL FOI inter-station running times from 2011 when both station names match.
- Other edges use straight-line distance and a documented mode speed. Those times are estimates. They are not a timetable and not a live journey plan.

The detail panel shows each allowed mode, the best mode, the minute limit, and a pass or fail result. For public transport it shows the line summary, the changes, and the walk legs.

## Detail panel

The detail panel opens when you click a zone, a station, a borough, or a ranking row.

- Getting to your places shows the travel time for each allowed mode.
- Why this score shows the raw value, the 0 to 100 sub-score, the derived weight, the points, and the London median. The points add up to the score.
- Groceries lists stores within 800 m, with size, walk time, and today's hours.
- Data behind it shows rent, crime, wellbeing, green cover, PTAL, and the source and date of each dataset. The panel marks estimates and fallbacks.

A borough panel also lists the best stations in that borough.

## Grocery index

The grocery file is `public/data/london/groceries.json`.

- Store points, fascia, and size band come from Geolytix UK Retail Points, December 2026.
- A large store is a supermarket or superstore. Aldi and Lidl count as large stores and as discounters. Express, Local, Metro, Little Waitrose, and other convenience fascias count as small stores. A store in the smallest size band also counts as small, unless it is Aldi or Lidl.
- Opening hours come from OpenStreetMap `shop=supermarket` and `shop=convenience` points. The build matches a point to a Geolytix store by distance and brand.
- If OpenStreetMap has no usable hours, the store uses typical brand hours. The panel labels those hours as estimated.
- A late store stays open until midnight or later. A 24 hour store is open all day.
- Walk time uses 4.8 km/h and the 1.25 route factor. The nearby list uses a 400 m ring and an 800 m ring.
- The grocery index gives weight 0.45 to the walk to the nearest large store, 0.20 to a nearby discounter, 0.15 to store variety, and 0.20 to late-night access.
- You can show grocery markers on the map. Large and small stores use different sizes. Late and 24 hour stores use a separate colour.
- You can require a large supermarket within a walk time, and a store that stays open until midnight or later within a walk time.

## Rent

The home-size control sets the bedroom count and the number of people.

- Room in a flatshare uses the room rent and divides by 1.
- 1 bed divides by 1.
- 2 bed divides by 2.
- 3 bed divides by 3.
- 4+ bed uses the ONS four-or-more bedroom median and divides by 4.

Station rent uses public listing files and official baselines.

1. The build collects listings within 800 m of the station for the selected bedroom count.
2. The build moves older asking rents to November 2026 with the ONS London private rent price.
3. The build removes outlier rents.
4. The build blends the listing median toward the district baseline. The listing weight is `n / (n + 6)`, where `n` is the listing count. A small sample stays close to the baseline.
5. If no listing lies within 800 m, the app uses the ONS postcode-district median, then the MSOA-scaled estimate, then the borough median.

The app shows a confidence mark: High, Medium, or Low. The mark uses listing count, listing date, and rent spread. Where at least 4 listings exist, the app shows the £/bed interquartile range.

A listing with only a postcode district uses the district centroid from postcodes.io. That point is less precise than a listing coordinate.

The source list is `public/data/london/rent-sources.json`. The build uses existing public dataset files. The build does not scrape listing sites.

The MSOA-scaled figure is an estimate. It is not an official station rent.

## Data sources

The files in `public/data/london/` come from `scripts/fetch-london-data.py` and `scripts/build_stations.py`.

| Topic | Source | Vintage |
| --- | --- | --- |
| Borough boundaries | ONS Local Authority Districts | December 2025 |
| Ward boundaries | ONS Wards | December 2025 |
| Median private rent by borough, postcode district, and bedroom count | ONS Private rental market in London | April 2025 to March 2026 |
| MSOA median price paid | ONS House Price Statistics for Small Areas | Year ending March 2026 |
| MSOA population-weighted centroids | ONS Open Geography | December 2021 |
| Station postcode district | postcodes.io reverse lookup at build time | Download date of the data build |
| Happiness, life satisfaction, worthwhile, anxiety | ONS Personal well-being | April 2022 to March 2023 |
| Borough crime | Metropolitan Police and Home Office | December 2025 to November 2026, and year ending June 2026 for the City of London |
| Ward crime | Metropolitan Police ward file, London Datastore | December 2025 to November 2026 |
| Ward population | Nomis / ONS small-area population estimates | Mid-2025 |
| Green cover | GLA Green Cover | 2024 |
| Borough PTAL | TfL | 2015 |
| Station coordinates and line links | TfL route sequences | Download date of the data build |
| Tube running times | TfL FOI inter-station database | 2011 |
| Listing asking rents | Combined public Rightmove, Zoopla, OpenRent, SpareRoom, and OnTheMarket files | March 2023 to December 2026 |
| London private rent price index | ONS Price Index of Private Rents | November 2026 |
| Grocery stores | Geolytix UK Retail Points | December 2026 |
| Grocery opening hours | OpenStreetMap via Overpass | Download date of the data build |

The scripts do not invent missing values.

- ONS does not publish every rent median. A missing median stays empty.
- ONS suppresses City of London wellbeing estimates. Those fields stay empty.
- The Metropolitan Police ward file does not include the City of London. City stations use the borough crime rate.
- Some City of London wards have no Nomis population in the mid-2025 ward table. Those stations use the borough crime rate.
- Crime totals exclude fraud.

To rebuild the local data files:

```bash
python3 -m pip install -r scripts/requirements.txt
python3 scripts/fetch-london-data.py
```

The rebuild needs network access. After the rebuild, the site still runs with no runtime data API.

## Add another city later

The London files follow a city schema:

- `public/data/<city>/city.json` holds metadata, sources, borough metrics, and search places.
- `public/data/<city>/boroughs.geojson` holds borough boundaries.
- `public/data/<city>/stations.json` holds station hubs.
- `public/data/<city>/transit-graph.json` holds the station graph.
- `public/data/<city>/groceries.json` holds grocery stores and opening hours.
- `public/data/<city>/rent-sources.json` lists the rental listing datasets.

## Licence notes

ONS, GLA, TfL, Home Office, and Nomis files use the Open Government Licence unless a source note says otherwise. Boundary files also contain Ordnance Survey data. Each rental listing dataset keeps the licence stated on its source page. Some source pages state no licence. Geolytix Retail Points uses CC0. The required attribution is: Retail Points © Geolytix copyright and database right 2026. OpenStreetMap data uses the Open Database Licence. Map tiles come from Esri World Light Gray Canvas. The map renderer is MapLibre GL JS.
