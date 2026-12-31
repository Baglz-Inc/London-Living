# London Living: where should I live?

An interactive map that helps you pick where to live in London. It scores every station neighbourhood on the things you care about, including your commute to the places you go, rent per bed, safety, groceries, character, green space and Zone 1 access. You choose what matters most.

Everything runs in the browser from open public data, with no paid APIs, no API keys and no backend.

![Overview: stations scored for a commute to St Thomas'](docs/screenshots/overview.png)

## Features

- **Your places, your limits.** Add work, a gym, a climbing wall or a friend's flat, and set a time limit and travel modes for each. Commute times come from a local transit, walk and cycle model.
- **Search anywhere in London.** An offline index of about 200k places and every postcode covers restaurants, gyms, venues, roads and postcodes. You can also paste a Google Maps link or coordinates.
- **Rank what matters.** Drag 7 factors into priority order and rank-order centroid weights turn that order into a score.
- **Rent from real listings.** Medians come from trimmed, time-adjusted listings per station zone, for a whole flat or for a room in a flatshare. A strict mode counts only listings inside the zone.
- **Three map views.** Stations (Voronoi zones split along the Thames), Boroughs, and Postcodes (rental data only), each in 2D or 3D.
- **Score tab.** Shows the distribution of each factor across All London or your shortlist, with medians and ranks, in Compound or Individual mode.
- **Neighbourhood detail.** Includes routes with step-by-step itineraries, groceries with 24-hour opening bars, Culture with listed buildings and conservation areas on the map, and rent listings.
- **Topology.** Shows which lines and interchanges carry trips from your shortlist to your places.
- **Presets and share links.** Includes ready-made personas, and the whole setup lives in the URL.

| Candidates | Score | Culture | Search |
| --- | --- | --- | --- |
| ![Candidates](docs/screenshots/candidates.png) | ![Score tab](docs/screenshots/score.png) | ![Culture tab](docs/screenshots/culture.png) | ![Place search](docs/screenshots/search.png) |

## Run it locally

You need Node.js 18 or later.

```bash
npm install
npm run dev          # http://127.0.0.1:5173
```

To make a production build:

```bash
npm run build
npm run preview
```

The processed data is already in `public/data/london/`. The scripts that rebuild it from source are in `scripts/`.

## How the score works

| Factor | What it measures |
| --- | --- |
| Rent £/bed | Median of trimmed listings for your home size, with a cap check against the lower quartile |
| Commute | Fastest allowed time to each place, weighted by place priority |
| Character & scenery | Listed-building density by grade, conservation area share, and scenic ratings |
| Safety | Ward crime per 1,000 residents |
| Zone 1 access | Average transit minutes to all Zone 1 stations, and the share reachable within 30 min |
| Groceries | Big supermarket, discounter, late opening, and chain variety within walking distance |
| Green cover | Green share of the zone plus the walk to the nearest park of about 2 ha or more |

Each factor is scaled across candidates, and the factor order sets the weights. Hard limits (commute time and rent cap) filter places out rather than lowering their score. The full method, with every rule and edge case, is in [docs/GUIDE.md](docs/GUIDE.md).

## Tech

React, TypeScript, Vite, MapLibre GL, d3-delaunay and polygon-clipping. Heavy computation such as transit search, topology and place search runs in Web Workers, with an IndexedDB cache.

## Data and attribution

The app uses open data from TfL, ONS, GLA, the Home Office, Nomis, Historic England, Ordnance Survey (Open Names, Code-Point Open, Open Greenspace), ESA WorldCover, scenic predictions (Seresinhe et al. 2017, CC0), Geolytix Retail Points, OpenStreetMap, Overture Maps and Foursquare Open Source Places. Basemap tiles are Esri Canvas, and rendering is by MapLibre.

Contains OS data © Crown copyright and database right 2026. © OpenStreetMap contributors (ODbL). © Overture Maps Foundation. Retail Points © Geolytix copyright and database right 2026. Full source and licence notes are in [docs/GUIDE.md](docs/GUIDE.md#data-sources).
