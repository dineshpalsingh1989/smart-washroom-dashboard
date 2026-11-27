# Atria Smart Washroom — Live Dashboard (Milesight LoRaWAN demo)

A live, animated digital-twin dashboard of the Milesight smart washroom deployment at **Atria Shopping Gallery, Petaling Jaya**: four washrooms (2 male, 2 female) monitored by **GS301** odour detectors, **WS201** tissue fill-level sensors and **VS350** people counters over LoRaWAN.

**▶ Live demo:** https://dineshpalsingh1989.github.io/atria-smart-washroom-dashboard/

> All people, readings and uplinks are **simulated**. The payload bytes follow the official [Milesight decoders](https://github.com/Milesight-IoT/SensorDecoders) exactly.

The app has two pages, switched with the tabs at the top:

**Data centre** (default): the facility operations room. Staff sit at desks with monitors, a supervisor walks the floor, and a video wall shows live monitoring screens: washroom status, NH₃, footfall, the live digital-twin feed, key indicators, LoRaWAN uplinks and work orders. A red beacon flashes when a new alert comes in. Click any wall screen or desk monitor to pop up its full live data.

![Data centre](docs/dashboard.png)

Clicking a screen opens its panel full size, live:

![Screen pop-up](docs/screen-popup.png)

**Live floor**: full screen and clean, like the real place: people and washrooms only, no numbers on screen. Tap any washroom to pop up its live data.

![Live floor](docs/live-floor.png)

The washroom pop-up shows every live value for that washroom: people inside, visitors today and this hour, NH₃, H₂S, temperature, humidity, tissue level per cubicle, each sensor's latest uplink (click for the payload), work orders and the NH₃ trend.

![Washroom pop-up](docs/washroom-popup.png)

## What you see

- **Live floor view.** A cutaway of both levels. Shoppers walk the mall corridor, turn into the washrooms, cross the VS350 counting line (`+1 IN` / `+1 OUT`), use urinals and cubicles (the door lock shows red when occupied), wash their hands, use the dryer and leave. Visitors include women in tudung, parents with children and people carrying shopping bags.
- **Sensors at their real mount points.** VS350 on the ceiling above each entrance, GS301 on the pillar by the cubicles, WS201 inside every jumbo-roll dispenser.
- **Cleaners respond to alerts.** A cleaner pushes a cart over, puts out a wet-floor sign, mops and refills rolls, then closes the work order.
- **LoRaWAN uplink stream.** Each message shows its raw hex (colour-coded by channel), decoded values, fCnt, RSSI/SNR, SF and frequency (AS923-1), and expands to a ChirpStack-style JSON event.
- **KPIs and charts.** Visitors today, people inside now, footfall per hour (male vs female), NH₃ trend with the alert line, tissue level per cubicle, sensors online.
- **Alerts and work orders.** Odour high, tissue low and usage-based cleaning orders move from open to dispatched, on site and resolved, with response times.

![Level close-up](docs/level-closeup.png)

## Payload anatomy

Click any sensor to see its installation photo, live values, history and a byte-by-byte breakdown of its last uplink.

![Sensor payload drawer](docs/payload-drawer.png)

| Sensor | Uplink channels (fPort 85) |
|---|---|
| GS301 | `01 75` battery · `02 67` temperature (int16/10) · `03 68` humidity (uint8/2) · `04 7D` NH₃ (uint16/100) · `06 7D` H₂S (uint16/1000) |
| WS201 | `01 75` battery · `03 82` distance mm (uint16) · `04 D6` remaining % |
| VS350 | `01 75` battery · `03 67` temperature (int16/10) · `04 CC` total in/out · `05 CC` period in/out |

The encoder was cross-checked against the official decoders: 6,000 random payloads decoded identically.

## Run it

Open `index.html` in a browser. No build step and no server needed.

URL options:

| Parameter | Example | Effect |
|---|---|---|
| `t` | `?t=19:30` | Start at a time of day (MYT). Default is the real Malaysia time during mall hours, otherwise 12:35. |
| `speed` | `?speed=10` | Simulation speed: 0, 1, 2, 5, 10, 30 or 60 |
| `mode` | `?mode=live` | Open the full-screen Live floor page instead of the Data centre |
| `view` | `?view=L1` | `ALL`, `L1` or `L2` |
| `screen` | `?screen=net` | Open a Data centre screen pop-up (`kpi`, `wr`, `foot`, `nh3`, `net`, `wo`, `live`) |
| `wr` | `?wr=F1` | Open a washroom's live pop-up (`M1`, `F1`, `M2`, `F2`) |
| `device` | `?device=PSENSOR-012` | Open a sensor's payload panel |
| `selftest` | `?selftest` | Run the codec round-trip self-test (result in the console) |

## Configure

Edit `CONFIG` in [`js/world.js`](js/world.js): washroom names, alert thresholds (NH₃ 5 ppm, H₂S 0.2 ppm, tissue 25 %), reporting intervals, cleaner names and gateway.

Assumptions not stated in the case study: the gateway model (UG65), the fixture counts (male: 3 cubicles + 4 urinals; female: 5 cubicles) and the reporting intervals (VS350 1 min, GS301 5 min, WS201 10 min).

## Files

```
index.html       layout and styles
js/codec.js      Milesight GS301 / WS201 / VS350 encoder + decoder
js/world.js      site config, floor layout, people appearance
js/sim.js        visitors, cleaners, odour/tissue model, uplinks, alert rules
js/render.js     2.5D cutaway renderer (canvas)
js/office.js     operations-room scene with the video wall
js/ui.js         KPIs, stream, drawer, charts, work orders, pop-ups
assets/          installation photos from site
docs/            README screenshots
```
