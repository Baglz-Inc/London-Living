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
- You can switch the map between Stations, Boroughs, and Postcodes.
- The station view draws a Voronoi zone around each station. The zone stops at 1.35 km and at the Greater London boundary. The app splits Greater London along the Thames centreline. It builds the zones on the north bank and the south bank separately. A zone stays on the bank of its station. Land on one bank belongs only to stations on that bank.
- You can switch the map between 2D and 3D. In 3D, the zone height follows the score range of the current candidates. The lowest open score is the short block. The highest open score is the tall block. The 3D view draws a thin rim on each block. The 3D view hides the station dots.
- Click a zone, a station, a borough, or a ranking row to open the details in the right sidebar. The map draws the routes from that place to the pins.
- When a place is selected, the map hides the other zones and the other station dots. The selected zone fill becomes lighter so the routes stay readable. Back or Esc returns to the previous sidebar tab and keeps that tab scroll position.
- Before you select a place, the right sidebar has six tabs: Candidates, Places, Priorities, Rent, Topology, and Presets. Candidates opens first and shows the open-place count. Each tab scrolls on its own. The map stays visible. The header has an info button. The button opens the sources and method dialog.
- The Candidates tab has a search box at the top of the list. The search filters as you type and does not recompute the scores. The search ignores case, accents, and punctuation. The words and and & match each other. In Stations view the search looks through every station, including stations after the first 80 rows. In Boroughs view the search looks through every borough. Each result keeps its original rank. Matching candidates appear first. Matching excluded places appear below, muted, with the main exclusion reason. Enter opens the top result. Esc clears the search. Back from a place keeps the search text. If nothing matches, the list shows No matches.
- Each candidate card uses the same layout. The card uses the same sans-serif font as the Groceries tab. The first row shows the rank, the station name, the Pareto badge, and the total score on the right. The rank number is small and muted. The station name uses a medium weight. The score sits in a tinted chip. The chip colour follows the score scale. The second row shows rent per bed in a medium weight, with the confidence chip beside it. The places follow in a two-column grid. The grid uses the place priority order. Each cell shows the place name in muted grey, the minutes in a medium weight, and a small muted mode icon for transit, walk, or cycle. An odd place count leaves one cell on the last row. A time over the place limit uses a warning colour. The cells stay in the same columns on every card. A long place name ends with an ellipsis. The full name shows on hover.
- The Topology tab shows the transit axes for the current pins. For each station, the app takes the fastest transit path to each pin and adds the pin priority weight to every station-to-station edge and every line on that path. The path uses transit even when cycling is faster, if transit is on for that pin. Candidates uses only the stations that pass the filters. All London uses every station. Weight by score multiplies each trip by the station score. The place chips limit the map to one pin. The ranked list shows the share of trips that use each line. Each list row keeps the line colour swatch. Bus trips group under Bus, and the tab lists the top bus routes. The tab also lists the busiest corridors and the most common interchange stations. Hover or click a line in the list or on the map. A selected line stays bright. The other lines become faint. The tab then lists the stations whose trips use that line. Each station row shows the name, the rank, and the score. Click a station row to open that station. In All London, the list shows the first 20 stations by rank. The map marks every station that uses the selected line. While the Topology tab is open, the map uses a dark basemap. The flow edges use a heat colour. The colour runs from faint blue for less used edges to bright red for most used edges. The colour range uses the edges in the current view. Hotter edges draw on top. A soft glow sits under each edge. Thicker edges carry more trips. The legend runs from Less used to Most used. The unused network is a faint line. The map fits the used edges. When you leave the Topology tab, the map returns to the light basemap. The Topology tab has three sub-tabs: Lines, Hubs, and Stats. The scope controls and the place chips stay above the sub-tabs and apply to every sub-tab. The Lines sub-tab lists the ranked lines. The Hubs sub-tab lists the key hubs. The Stats sub-tab lists the top bus routes, the busiest corridors, and the interchange stations. The app remembers the open sub-tab. A key hub is a station where at least one trip in the current view changes line or mode. A trip that only rides through a station does not make that station a hub. A change between two service patterns of the same line does not count when the trip stays on the same service. A short walk between nearby stations, or a walk to a bus, counts as a change. The app attributes that walk change to one station, and it prefers the rail station. Boarding at the origin and alighting at the destination do not count. The list ranks hubs by the weighted share of trips that change there. Each row shows the station, the lines involved in those changes, and the share of trips that change there. The list of stations that depend on a hub contains only the origins whose trips change at that hub. If no trip changes in the current view, the tab says so. The map marks the top hubs with gold rings. A larger ring means a larger share of trips that change there. The map labels hubs that sit far enough apart, and it skips a label that would overlap another hub label. Click a hub on the map to open the Hubs sub-tab and list the stations whose trips change there. That list opens directly under the selected hub. Click a line on the map to open the Lines sub-tab and list the stations that use that line. Click a line to keep bright only the hubs where trips change onto or off that line. While the app computes flow or hubs, the panel shows a spinner and the text Computing hubs, and the map shows a small indicator. The compute runs in a background worker, and the loading state paints before that work starts. The app stores flow and hub results in memory and in IndexedDB. The cache key uses the data version, the places that are on, the scope, the origin station ids, the focused place, and the score weight. The key includes station scores only when Weight by score is on. Hover, selection, the sub-tab, and the 2D or 3D switch do not recompute the results. The app reuses the transit search for each place. While the Topology tab is open, the map hides the station dots and does not show the station score tooltip.
- Focus results zooms to the qualifying stations and the pins. All London zooms out to Greater London.
- The map zooms to the results when you apply a preset, move a pin, or change a travel or budget limit.
- The map always draws the borough lines. An old address that turned the borough lines off does not hide them.
- Station dots show the candidate stations. The selected station and the hovered station also show. You can hide the station dots.
- The Strict rent switch is off at first. The address stores the switch. Rent uses only known listings. The typical rent is the median of the trimmed, time-adjusted listings of the chosen size. A station needs at least 4 listings of that size. Below that, the station stays excluded, and the reason names the listing count. The station stays searchable and openable, and its listings still show. The rent check uses the lower of the listing median and the lower quartile. When the switch is off, a station uses listings within 800 m. When the switch is on, a station uses a listing when the stored listing coordinate lies inside this station's zone. The 800 m radius does not apply in this mode. A district-only listing uses the same stored coordinate as in normal mode. If two stations share one zone, both stations may use that zone. The selection area is the only difference between the two modes.
- The map uses a light grey basemap and MapLibre GL JS. The Topology tab uses a dark grey basemap. The map does not need a map API key.
- The legend shows a red to amber to green score scale, the excluded colour, and the pin colour.
- You can add pins for the places you travel to.
- The Places search box finds London places from a local index. The app loads the index when you first focus the search box. The search stays on this computer. It does not call an online geocoder.
- The app index is a curated London place list. It holds TfL stations, OS Open Names areas and roads, Code-Point Open districts, sectors, and full postcodes, and selected OpenStreetMap, Overture, and Foursquare places. The build scores each place. A Wikipedia or Wikidata link gives a large boost. The score also uses Overture confidence, agreement between sources, a website, a phone number, opening hours, a brand, and the category. The build drops closed places, stale Foursquare places, low-confidence Overture places with no second source, generic names, and low-value categories such as cash machines, parking, and small offices. The full v22 extract stays in the build cache. The app does not load that extract.
- Type at least two characters. The list shows exact and prefix name matches first. Then it uses the category and the distance to the map centre. Each row shows a category icon, the name, the street or area, and the source.
- You can paste a latitude and longitude, a Google Maps link, or an Apple Maps link into the search box. You can also paste the same text when you place a pin. The app shows the point and asks you to confirm it before it adds the pin. A short `maps.app.goo.gl` or `goo.gl` link cannot open offline. The app then asks for the full link or the coordinates. A point outside London does not add a pin.
- Each pin has a maximum travel time in minutes, and three mode buttons: public transport, walking, and cycling.
- Each place is a card on the Places tab. The card shows the nearest station name when the pin is within 80 m of a station. Otherwise the card shows the pin coordinates. A 2 px border wraps the whole card, including the check strip. The border uses the accent colour when the place is on and a muted grey when the place is off. The strip sits flush inside the border. A solid circular badge shows the priority number. A full-height strip on the right of the card turns the place on or off. The strip shows a check when the place is on. The card contents stay dimmed when the place is off. The card keeps the commute-score percent. Compact arrow buttons move the place. A small cross button removes the place. The Candidates tab has a compact row of place chips that do the same switch. An off place stays in the list and keeps its settings. The map shows its pin faint.
- An off place does not affect limits, scoring, Pareto, routes, candidate rows, the Topology flow map, or the key hubs. The app recomputes the place weights over the places that are on. The URL stores the switch. An old URL turns every place on. A preset turns every place on. If every place is off, the score uses the other factors and the app shows a short note.
- The app keeps the transit search for each place. A switch does not recompute a search unless the place position or modes change.
- Drag the pins, or use the arrow buttons, to set place priority. The first place that is on has the highest weight.
- Drag the score factors, or use the Up and Down buttons, to set factor priority. You can turn a factor off.
- The default limit mode is minutes. You can switch the limit mode to km.
- The app uses the fastest allowed mode for the time limit and for the proximity score.
- The default household is a 3-bed shared by 3. You can also choose a room in a flatshare, a whole 1-bed flat, a 2-bed shared by 2, or a 4+ bed shared by 4 or more.
- The app shows rent per bed per month. It also shows the total monthly rent.
- You can set a maximum rent per bed per month. The app has no monthly rent cap.
- A rent cap keeps a place when the lower of the typical rent and the lower quartile is within the cap. The lower quartile is the cheaper quarter of the listings. If no quartile exists, the cap uses the typical rent.
- A numeric limit stays as a draft while you type. Enter applies the draft. The field also applies the draft when it loses focus. A blur does not apply the draft when the value is the same as the last applied value. Esc restores the last applied value. An empty field clears the limit.
- A change to a rent cap or a grocery walk limit does not rerun the transit search.
- You can sort the list by score or by rent per bed.
- A fresh load with no address settings opens the preset **Nurse @ St Thomas'**.
- Reset returns the app to this fresh-load default.
- The default factor order for an address that omits the factor list stays: Rent £/bed, Commute, Character & scenery, Safety, Zone 1 access, Groceries, Green cover. No factor is off.
- The preset **Liam's setup** sets these pins, in this priority order:
  - Work, latitude 51.50505, longitude -0.08622, maximum 30 minutes, all three modes on.
  - Hockey, latitude 51.59792, longitude -0.12023, maximum 60 minutes, public transport and walking on, cycling off.
  - Climbing, latitude 51.51541, longitude -0.22075, maximum 60 minutes, all three modes on.
  - Biking - (paddington), latitude 51.51647, longitude -0.17649, maximum 30 minutes, all three modes on.
- Liam's setup uses this factor order: Rent £/bed, Commute, Character & scenery, Zone 1 access, Green cover, Safety, Groceries. No factor is off.
- Liam's setup uses the 3-bed shared household and a maximum rent of £1,500 per bed. The grocery walk limits stay empty. The view is Stations. The limit mode is minutes. The sort is score. The map is 2D.
- The Rent tab uses short labels: Home size, Max per bed, Big supermarket, and Open late. An info mark shows the longer rule.
- The Presets tab shows four presets, in this order. Each preset has an icon, a name, and one line of description.
- **Nurse @ St Thomas'** uses Work at St Thomas' Hospital on Westminster Bridge Road, latitude 51.4991, longitude -0.11891, with a 30 minute limit. Groceries is first and Safety is second. The late-store walk limit is 15 minutes. It uses a 3-bed share and a £1,250 rent cap.
- **Software engineer @ King's Cross** uses Work at King's Cross with a 30 minute limit, and Climbing at Castle Climbing Centre. It uses a 3-bed share and a £1,300 rent cap.
- **Banker @ the City** uses Work at Bank with a 30 minute limit, and Rowing at London Rowing Club in Putney. It uses a whole 1-bed flat and a £2,500 rent cap. The grocery walk limits stay empty. The factor order is Commute, Safety, Character & scenery, Zone 1 access, Rent £/bed, Groceries, Green cover. No factor is off.
- **Liam's setup** keeps the four-place snapshot.
- A fresh load and Reset open **Nurse @ St Thomas'**. The Nurse preset uses one Work place.
- A shared address with settings keeps those settings. It does not switch to the Nurse preset.
- A shared address can override the default values. The app ignores an old `rent` address setting.
- The address stores a state version. An old address that still uses the previous default factor order loads the current default order. An old address with a custom factor order keeps that custom order.
- A preset sets its rent caps and grocery limits, or clears them when the preset leaves them empty.
- The address bar stores the current settings.

## Score method

The app computes one score from 0 to 100.

1. Proximity. For each pin, the app computes walking time, cycling time, and transit time when that mode is on. It keeps the fastest allowed time. It converts that time with `1 / (1 + minutes / 20)`. It then takes a weighted mean across pins.
2. Affordability. The app uses rent per bed per month. Lower rent gives a higher score after min-max normalisation. The score uses the typical rent. A rent cap uses the lower of the typical rent and the lower quartile.
3. Character & scenery. The factor id stays `wellbeing`. The build computes the score for each station zone. Heritage is 40 percent. It uses the density of Historic England listed buildings per square kilometre. Grade I counts 3, Grade II* counts 2, and Grade II counts 1. The build uses `log1p` of that density before it scales the value from 0 to 1. Conservation is 30 percent. It is the percent of the zone inside a conservation area. Scenic is 30 percent. It is the mean predicted scenicness of points inside the zone. If a zone has no scenic points, the build uses points within 500 m. If none exist, the scenic input stays neutral. The build scales each input from 0 to 1 across stations, then combines them. The app then min-maxes the combined value. A borough uses the same method on the borough boundary.
4. Safety. A station uses the ward crime rate when the ward offence count and the ward population are both available. If either value is missing, the station uses the borough rate. The detail panel shows the grain.
5. Green cover. The build computes the score for each station zone. Green share is the percent of the zone classed as tree cover, shrubland, grassland, or herbaceous wetland in ESA WorldCover 10 m 2021. Park access is the walk from the station to the nearest access point of a public park, playing field, play space, or other sports facility of at least 2 hectares. The walk uses straight-line distance times 1.25 at 4.8 km/h. If a site has no access point, the walk uses the site edge. The park score is `1 / (1 + minutes / 10)`. The build scales green share and park access from 0 to 1 across stations. The raw score is half green share and half park access. A borough uses the same method. The borough park walk starts at the borough centroid.
6. Zone 1 access. The factor id stays `transit`. The build stores the result in `public/data/london/zone1-access.json`. For each station, the build runs the rail and bus graph to every Zone 1 station. The search uses the same waits and change penalties as journeys. It starts at the station. A walk-only path does not count. A station is in Zone 1 when its TfL fare zone includes 1, including a Zone 1 and Zone 2 boundary. The raw score is 70 percent inverted mean minutes and 30 percent the share of Zone 1 stations reachable within 30 minutes. The build scales both parts from 0 to 1 across stations. A borough uses the average of its stations.
7. Grocery index. The app scores nearby grocery stores from 0 to 100.

The app does not use typed factor weights. It converts the factor priority list into weights with the rank-order centroid method. For `n` factors that are on, the weight of rank `i` is `(1 / n) * sum(1 / k for k from i to n)`. The same method sets the pin weights from the pin order. A factor that is off has weight 0.

If a factor has no published value, the app uses a neutral score of 0.5 for that factor and keeps the factor weight.

A place is Pareto-optimal when no other open place is at least as good on every active factor and strictly better on one factor.

## Travel times

The ranking uses a straight-line walking time and a straight-line cycling time. Walking uses 4.8 km/h. Cycling uses 15.5 km/h. Both times multiply the straight-line distance by 1.25.

When you open a place, the Routes tab asks a public street router for the walking path and the cycling path. The app tries Valhalla at `valhalla1.openstreetmap.de` first. If that request fails, the app tries BRouter. The itinerary uses the routed duration. The pass badge tooltip names the router. If both requests fail, the map draws an approximate path. The app caches a successful street route in the browser.

Transit time uses Dijkstra search on `public/data/london/transit-graph.json` and `public/data/london/bus-graph.json`.

- A station hub journey adds 6 minutes to reach the station. This is the midpoint of a 5 to 10 minute walk.
- The first boarding adds 2 minutes.
- A line change adds 4 minutes.
- The journey ends with a walk from the arrival stop to the pin.
- Tube edges use TfL FOI inter-station running times from 2011 when both station names match.
- National Rail edges use weekday calling patterns from the Planar Network GTFS feed. The feed lists the stations where a train calls. A train that passes a station does not create a stop there.
- Each National Rail calling pattern stays separate. A change to another pattern of the same operator adds the interchange time and a wait.
- The National Rail wait is half the median weekday headway for trains that make that hop. The wait stays between 1.5 and 25 minutes.
- National Rail running times are the median times from that feed for Wednesday 6 January 2027.
- An express hop that skips a station still draws along the track. The path includes the stations that the train passes.
- Bus edges use TfL route sequences. The ride time uses the stop-to-stop distance at 14 km/h.
- A rail station links to bus stops within 320 m.

The map draws the transit path along OpenStreetMap track geometry. The TfL Unified API route sequences are schematic. Victoria has 16 points for the whole line. TfL does not publish detailed Underground shapefiles. The bundled file `public/data/london/line-shapes.json` uses stitched OpenStreetMap route relations. Some of those relations arrive as separate fragments. The bundled file `public/data/london/edge-shapes.json` stores one track path for each graph edge. The build joins the fragments of one line into ordered branches. A join keeps the travel direction. The build trims a short reverse stub at a fragment end. It then projects the boarding station and the alighting station onto the correct branch. It cuts the branch between those two points in the travel direction. It snaps the ends to the station coordinates. It drops a zero-length stub. The Routes tab joins the edge paths for each ride. The Topology tab uses the same edge paths. If one edge has no stored path, only that edge uses a straight fallback. The fallback is a solid line in the line colour. The 31 December 2026 build covers the Tube lines, the Elizabeth line, the DLR, the six Overground lines, Tramlink, the National Rail operators in the station graph, and all 673 bus routes in the bus graph. The build simplifies each shape with an 8 m tolerance. Each rail line uses its official colour on the Routes tab. A bus leg uses TfL bus red. A walk leg is dashed. A white dot marks a change. The Routes tab has an All chip and one chip for each pin. A pin chip shows that pin and fits the map to its visible routes. The route legend names the line colours, the bus colour, the walk style, the cycle style, and the approximate style.

The map draws a route only for a mode that is on for that pin. The Hockey pin has cycling off, so the map draws no cycle route to Alexandra Palace.

The Routes tab has an All view and one view for each pin. All shows only the fastest allowed mode for each pin. A single pin shows every allowed mode. A mode appears only when its displayed time is within the pin time limit. The displayed time is the street-route time for walking and cycling when that route is available. Otherwise it is the journey time. A 3 hour walk does not appear when the pin limit is 45 minutes. The app does not fetch a street route when the straight-line lower bound is already over the limit. If no mode is within the limit, the panel shows one line: Nothing is within the time limit. The map then draws no route for that pin. If a pin has no time limit, All still shows only the fastest mode, and the pin view shows every allowed mode. This display rule does not change the score.

Each journey is an itinerary. The header shows the destination, the total time, the mode, the number of changes, and a pass badge for the time limit. A strip shows the walk, cycle, and line steps. All shows that strip for each place. A click on a card opens that place and shows the other allowed modes. A chevron on the left of a public transport card opens the steps under the card. The chevron does not open the place. A walk card and a cycle card have no chevron. The card stays in line with the other cards. A single place shows every allowed mode. The steps list the start near the origin, the access walk, each ride, each wait or change, and the final walk. A ride shows the line, the boarding station, the alighting station, the terminus in the direction of travel, the stop count, and the ride minutes. When a branch has two or three termini, the ride names those termini. The app omits the direction when it cannot derive the termini. You can open the intermediate stops. The step minutes add up to the total time. A walk or cycle journey shows the time and the distance. Hover a step to mark that station on the map when the station is visible. The source note is on the pass badge tooltip.

## Detail panel

The details open in the right sidebar when you click a zone, a station, a borough, or a ranking row. The sidebar replaces the main tabs. The details have five tabs. Routes is the first tab. Back or Esc restores the previous main tab. The five detail tabs are larger than the controls inside a tab. The detail tabs stay on one row at the default sidebar width.

- Routes shows the journeys and the pin chips.
- Groceries lists stores within 1.2 km. The grocery index still uses stores within 800 m.
- Score shows the overall score, the rank, and one comparison row for each factor.
- Culture shows listed buildings and conservation areas for the selected place.
- Rent shows the household rent, the listing evidence, and the other place data. The tab label is Rent. The tab keeps the same content as before.

A borough panel also lists the best stations in that borough.

The Score tab keeps the overall score and the rank at the top. One pill switch chooses the population: All London or Shortlist. Shortlist is the default. Shortlist is the current candidates. A second pill switch chooses Compound or Individual. Compound is the default. Both pill switches apply to every factor. Both pill switches are smaller than the detail tabs. Each pill switch is only as wide as its labels. Each factor row shows a rank badge. Rank 1 is the best value for that factor in the chosen population. The row also shows the factor weight and the points that the factor adds to the total. Each factor uses real units. The chart keeps the raw values in their natural order. A low rent sits on the left. A low crime rate sits on the left. Each chart draws a smoothed density curve of the chosen population. The chart domain stays inside the lowest and highest values of that population. The domain does not go below 0 for a value that cannot be negative. The curve stays inside the chart. A vertical line and a dot mark this place. The chart raises the station name and the value above the curve. A labelled tick marks the median of the chosen population. The tick shows the median value. The chart labels the minimum and the maximum at the ends. Hover an end to see the station name. A short label marks the better end.

- Rent £/bed shows the price on a density chart. The cheap end is on the left.
- Commute shows a large minutes value and a status chip. The chip says Within limit or Over limit. Compound uses the weighted average minutes of the places that are on. The weights are the place weights. One density chart shows that weighted average across the population. Small chips under the chart list each place and its minutes. A chip is green when the place is within its limit. A chip is amber when the place is over its limit. Individual shows one dropdown. The dropdown chooses one place. The chart shows that place only. The chart marks the place time limit. The row also shows the travel mode. The app keeps the Compound or Individual choice, and the chosen place, for the session.
- Character & scenery in Compound shows one chart of the combined character score from 0 to 100. The score uses the same blend as the total score. Individual shows three charts: listed buildings per square kilometre, conservation area percent, and scenic rating.
- Safety shows offences per 1,000. A low rate is better.
- Zone 1 access in Compound shows one chart of the combined Zone 1 score. Individual shows average minutes to Zone 1, where a low time is better, and the count of Zone 1 stations within 30 minutes.
- Groceries in Compound shows the grocery score distribution and a checklist. The checklist uses an icon for a big store, a discounter, late opening, and distinct chains. Each item shows a tick or a cross. The first three items show the walk minutes to the nearest store. Individual shows walk minutes to the nearest big store, discounter, and late store, and the distinct chain count. The Groceries score stays the same as before.
- Green cover in Compound shows one chart of the combined green score. Individual shows green percent, where a high share is better, and walk minutes to the nearest qualifying park, with the park name.

The weights stay in the collapsed note How the total is calculated. The Add to compare button stays under the tabs.

## Culture

The Culture tab uses Historic England listed-building points and Greater London conservation areas. The build stores the result in `public/data/london/culture.json`. The app loads that file only when you open the Culture tab.

- A station uses the listed buildings whose points lie inside the station zone.
- A borough uses the listed buildings whose points lie inside the borough boundary.
- Walk distance is the straight-line distance times 1.25. A station walk starts at the station. A borough walk starts at the borough centroid.
- The map shows the listed buildings only while the Culture tab is open. Each building uses a small icon marker. The icon is a church, a house, or a landmark when the name shows that type. Other buildings use a grade-coloured pin. A Grade I pin shows a star. A hover enlarges the marker. Dense groups form soft rounded cluster badges. The badge colour blends the warm grade colours. The badge shows a small column icon and the count. A click on a cluster zooms in.
- A click on a building marker opens a popup and selects that building in the table. The popup is a rounded card. It shows the grade chip, the building name, the walk distance, and a link that says View on Historic England. The table highlights the row and scrolls it into view. The map highlights the marker.
- A click on a table row selects the building, highlights the marker, moves the map to that building, and opens the popup.
- The map draws the conservation areas that overlap the zone or the borough as a soft sand fill with a dashed outline. At moderate zoom, the map shows each conservation area name in italic at the area centre. A click shows the same card style with a Conservation area tag. In Culture mode, the station zone fill uses a lower opacity so the conservation fill stays clear. The map also draws the zone outline or the borough outline.
- The Culture tab shows grade chips and count bars for Grade I, Grade II*, and Grade II. It shows a conservation share bar and a scenic score bar against the London scenic range. A table lists the buildings. Each row shows a small building-type icon, a grade chip, and the walk distance. You can sort the table by name, grade, or walk distance. The table header stays visible while the table scrolls.
- The place tabs stay on one row. The rent tab label is Rent.

## Grocery index

The grocery file is `public/data/london/groceries.json`.

- Store points, fascia, and size band come from Geolytix UK Retail Points, December 2026.
- A large store is a supermarket or superstore. Aldi and Lidl count as large stores and as discounters. Express, Local, Metro, Little Waitrose, and other convenience fascias count as small stores. A store in the smallest size band also counts as small, unless it is Aldi or Lidl.
- Opening hours come from OpenStreetMap `shop=supermarket` and `shop=convenience` points. The build matches a point to a Geolytix store by distance and brand.
- If OpenStreetMap has no usable hours, the store uses typical brand hours. The panel labels those hours as estimated.
- A late store stays open until midnight or later. A 24 hour store is open all day.
- Walk time uses 4.8 km/h and the 1.25 route factor. The nearby list uses a 400 m ring and an 800 m ring.
- The grocery index gives weight 0.45 to the walk to the nearest large store, 0.20 to a nearby discounter, 0.15 to store variety, and 0.20 to late-night access.
- Grocery markers appear only while the Groceries tab is open. The map shows stores within 1.2 km. Each known chain uses its brand colour and a letter. A big store uses a larger marker. An unknown store uses a grey marker. The legend lists the brands in view and the big and small sizes.
- The Groceries tab shows a brand badge, the store name, the walk time, and a 24 hour bar for today. The bar uses London time. A hatched fill marks estimated hours. You can sort the list. A click on a map marker opens that store row. A hover on a row marks the store on the map.
- You can require a large supermarket within a walk time, and a store that stays open until midnight or later within a walk time.

## Rent

The household control sets the bedroom count and the number of people.

- Room in a flatshare uses the room rent and divides by 1.
- Whole 1-bed flat (just me) divides by 1.
- 2-bed shared by 2 divides by 2.
- 3-bed shared by 3 divides by 3.
- 4+ bed shared by 4+ uses listings with 4 or more bedrooms and divides by 4.

The listing bedroom count sets the home size. A share or room listing with rent at or below £2,500 counts as a room. A studio or a listing with 0 or 1 bedroom counts as a whole 1-bed flat.

Station rent and borough rent use public listing files only.

1. The build collects listings within 800 m of the station for the selected bedroom count. When Strict rent is on, the build collects listings inside this station's zone instead. A borough uses listings whose stored coordinate lies inside the borough.
2. The build moves older asking rents to November 2026 with the ONS London private rent price.
3. The build removes outlier rents.
4. The rent figure is the median of the remaining listings. The Rent tab shows that same figure.
5. A place needs at least 4 listings of the chosen size. Below that, the place stays excluded.

The Rent tab for a station has a size switch: Room, 1, 2, 3, 4+, and All. The switch starts at the household size. It resets when you open another station. The switch changes only the listings on this tab and on the map. It does not change the household, the ranking, or the address. When Strict rent is on, the counts say that they are inside this station's zone.

The tab shows a summary for the selected size: typical rent per bed, the range, the typical total, the listing count, and the confidence. A table lists each listing. You can sort the table by beds, rent per bed, total, date, source, or distance. A studio shows as Studio. A room shows as Room.

When you open Rent for a station, the map plots the same listings that the table uses. The table header stays visible while the table scrolls. The app loads `public/data/london/rent-listings.json` only when you open that tab. Each exact listing is a price pill in rent per bed, with the bedroom label. Green is cheaper. Red is dearer. In All, the colour uses rent per bed across every size. The per-bed figure uses the same divisor as the rent model. Listings at the same point form one pill with a count and a price range. A listing known only to a postcode district uses one dashed area mark. The dashed ring is the 800 m search radius. Strict rent hides the dashed ring and frames the station zone. These marks hide when you leave the tab.

A click on a pill opens a card. The card shows rent per bed, the bedroom label, the total at November 2026 prices, the asking price, the listing month, and the source name with a link. The card names the location only when the location is not exact. A cluster card and a district card list each home. The card stays above the pills. A hover on a table row marks the pill. A click on a pill moves the table to that listing.

Both modes use the listing median and the 4 listing minimum. The other place facts and the method note sit below the table. The method note starts closed.

The Postcodes view is a map of rental listings. It does not change scores, commutes, ranking, or candidates. It shows the 218 postcode districts that contain a station. Each district uses the median rent per bed of the trimmed, time-adjusted listings whose stored coordinate lies inside the district. A district with fewer than 4 listings stays grey. A size switcher sets the home size for this view. The map labels each district with its code. Thin unfilled lines show the station zones. A toggle hides those lines. Hover or click a district to see the code, the median per bed, the interquartile range, the listing count, and the stations inside. Strict rent does not apply in this view. The district outlines come from Wikipedia, via the missinglink/uk-postcode-polygons GeoJSON dump, under the Creative Commons Attribution-ShareAlike 3.0 licence. The build simplifies the outlines.

The app shows a confidence mark: High, Medium, or Low. The mark uses listing count, listing date, and rent spread. Where at least 4 listings exist, the app shows the £/bed interquartile range.

A listing with only a postcode district uses the district centroid from postcodes.io. That point is less precise than a listing coordinate.

The source list is `public/data/london/rent-sources.json`. The listing map file is `public/data/london/rent-listings.json`. The export keeps lat, lon, home size, bedrooms, time-adjusted rent, asking rent, month, source id, location precision, and the station zones that contain the listing. `scripts/rebuild_listing_rents.py` writes the station rents, the strict station rents, and the borough listing rents with the same trim. The build uses existing public dataset files. The build does not scrape listing sites. `scripts/export_rent_listings.py` writes the map file from the combined listing cache.

## Data sources

The files in `public/data/london/` come from `scripts/fetch-london-data.py` and `scripts/build_stations.py`.

| Topic | Source | Vintage |
| --- | --- | --- |
| Borough boundaries | ONS Local Authority Districts | December 2025 |
| Ward boundaries | ONS Wards | December 2025 |
| MSOA population-weighted centroids | ONS Open Geography | December 2021 |
| Station postcode district | postcodes.io reverse lookup at build time | Download date of the data build |
| Borough crime | Metropolitan Police and Home Office | December 2025 to November 2026, and year ending June 2026 for the City of London |
| Ward crime | Metropolitan Police ward file, London Datastore | December 2025 to November 2026 |
| Ward population | Nomis / ONS small-area population estimates | Mid-2025 |
| Green share | ESA WorldCover 10 m 2021 v200 | 2021 |
| Public parks and access points | OS Open Greenspace | October 2026 |
| Fare zones | TfL StopPoint | Download date of the data build |
| Listed buildings | Historic England National Heritage List for England | Download date of the data build |
| Conservation areas | GLA London conservation areas | December 2025 |
| Scenic predictions | Seresinhe, Preis and Moat, Dryad | 2017 |
| Station coordinates and line links | TfL route sequences | Download date of the data build |
| National Rail calling patterns and running times | Planar Network GB rail GTFS, from the Network Rail timetable | Feed of 30 December 2026, weekday 6 January 2027 |
| Bus stops and route sequences | TfL Unified API | Download date of the data build |
| Rail and bus track geometry | OpenStreetMap route relations via Overpass | 30 December 2026 |
| Tube running times | TfL FOI inter-station database | 2011 |
| Listing asking rents | Combined public Rightmove, Zoopla, OpenRent, SpareRoom, and OnTheMarket files | March 2023 to December 2026 |
| Postcode district outlines | Wikipedia, via missinglink/uk-postcode-polygons | Download date of the data build |
| London private rent price index | ONS Price Index of Private Rents | November 2026 |
| Grocery stores | Geolytix UK Retail Points | December 2026 |
| Grocery opening hours | OpenStreetMap via Overpass | Download date of the data build |
| Place search: named places, roads, stations | OS Open Names | Download date of the gazetteer build |
| Place search: postcodes and districts | OS Code-Point Open | Download date of the gazetteer build |
| Place search: curated named places | OpenStreetMap Greater London extract | 27 December 2026 |
| Place search: commercial places | Overture Maps Places | Release 2026-12-16.0 |
| Place search: commercial places | Foursquare Open Source Places | Public release 2025-02-06 |

The scripts do not invent missing values.

- The Metropolitan Police ward file does not include the City of London. City stations use the borough crime rate.
- If a station zone has no scenic point inside it and none within 500 m, the scenic input stays neutral.
- If a factor has no published value, the app uses a neutral score of 0.5 for that factor.
- Some City of London wards have no Nomis population in the mid-2025 ward table. Those stations use the borough crime rate.
- Crime totals exclude fraud.

To rebuild the local data files:

```bash
python3 -m pip install -r scripts/requirements.txt
python3 scripts/fetch-london-data.py
python3 scripts/build_green_access.py
python3 scripts/build_zone1_access.py
python3 scripts/build_character.py
python3 scripts/build_culture.py
python3 scripts/build_gazetteer.py
python3 scripts/build_line_geometry.py
python3 scripts/build_edge_geometry.py
python3 scripts/check_edge_geometry.py
```

The gazetteer build writes `public/data/london/gazetteer.json.gz`. The app loads that file. The full v22 place extract stays in `scripts/.cache/gazetteer/v22-full`. The app does not load that extract.

The rebuild needs network access. After the rebuild, the site still runs with no runtime data API.

## Add another city later

The London files follow a city schema:

- `public/data/<city>/city.json` holds metadata, sources, borough metrics, and search places.
- `public/data/<city>/boroughs.geojson` holds borough boundaries.
- `public/data/<city>/stations.json` holds station hubs.
- `public/data/<city>/transit-graph.json` holds the station graph.
- `public/data/<city>/bus-graph.json` holds bus stops, bus edges, and station links.
- `public/data/<city>/line-shapes.json` holds OpenStreetMap track geometry for the route draw.
- `public/data/<city>/edge-shapes.json` holds one track path for each graph edge.
- `public/data/<city>/groceries.json` holds grocery stores and opening hours.
- `public/data/<city>/rent-sources.json` lists the rental listing datasets.
- `public/data/<city>/green-access.json` holds green share and park access.
- `public/data/<city>/zone1-access.json` holds Zone 1 access.
- `public/data/<city>/character.json` holds Character & scenery.
- `public/data/<city>/culture.json` holds listed buildings and conservation areas for the Culture tab.

## Licence notes

ONS, GLA, TfL, Home Office, Nomis, Historic England, OS Open Greenspace, OS Open Names, and OS Code-Point Open files use the Open Government Licence unless a source note says otherwise. The OS place and postcode files need this attribution: Contains OS data © Crown copyright and database right 2026. Boundary files and the conservation areas also contain Ordnance Survey data. ESA WorldCover uses the Creative Commons Attribution 4.0 licence. The scenic predictions use CC0. Postcode district outlines come from Wikipedia and use the Creative Commons Attribution-ShareAlike 3.0 licence. Each rental listing dataset keeps the licence stated on its source page. Some source pages state no licence. Geolytix Retail Points uses CC0. The required attribution is: Retail Points © Geolytix copyright and database right 2026. OpenStreetMap data uses the Open Database Licence. The required attribution is: © OpenStreetMap contributors. Overture Maps Places uses CDLA-Permissive-2.0. The required attribution is: © Overture Maps Foundation. Foursquare Open Source Places uses the Apache License 2.0. Map tiles come from Esri World Light Gray Canvas and Esri World Dark Gray Canvas. Those tile sets stop at zoom 16. Past that zoom, the map enlarges the zoom 16 tiles. The map renderer is MapLibre GL JS.
