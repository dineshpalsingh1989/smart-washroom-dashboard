# Smart Washroom Dashboard (Milesight LoRaWAN) · v1.1

A live, animated smart-washroom system for a shopping mall, built on Milesight sensors over LoRaWAN:
**VS350** people counters, **GS301** odour detectors (NH₃ / H₂S) and **WS201** tissue fill-level sensors.

It comes in two forms:

| | **Online demo** | **Live box** |
|---|---|---|
| What | A simulated mall with 4 washrooms | Your real sensors, your real washrooms |
| Data | Simulated people, readings and uplinks | Real uplinks from your Milesight gateway |
| Who decides | Built-in alert rules | A **smart agent per toilet** and a **manager agent** |
| Run | **▶ [Open the demo](https://dineshpalsingh1989.github.io/smart-washroom-dashboard/)** | One command, below |

## ⬇ Install the box (one command)

Each installer:
- installs Node.js if it is missing
- downloads the box
- creates logins
- starts it automatically after a reboot
- prints the address and passwords

Run the same command again to **update**; your data and passwords are kept.

| Device | Command |
|---|---|
| **Windows 10/11** (PowerShell) | `irm https://raw.githubusercontent.com/dineshpalsingh1989/smart-washroom-dashboard/main/install.ps1 \| iex` |
| **Raspberry Pi / Linux / macOS** | `curl -fsSL https://raw.githubusercontent.com/dineshpalsingh1989/smart-washroom-dashboard/main/install.sh \| bash` |
| **Docker** (any OS) | `docker run -d --name washroom --restart unless-stopped -p 8080:8080 -p 1883:1883 -v washroom-data:/data ghcr.io/dineshpalsingh1989/smart-washroom-dashboard:latest` |
| **Manual download** | [smart-washroom-box.zip](https://github.com/dineshpalsingh1989/smart-washroom-dashboard/releases/latest/download/smart-washroom-box.zip): unzip, then run `node server/index.js` (Node.js 22.13+) |

Then:
1. Open the address it prints (user `admin` and the printed password).
2. Point the Milesight gateway at the box using the **Gateway connection** card.
3. Power on your sensors.

The Docker image is in this repository's **[Packages](https://github.com/dineshpalsingh1989/smart-washroom-dashboard/pkgs/container/smart-washroom-dashboard)**, for PCs (amd64) and Raspberry Pi (arm64). Every version is listed under **[Releases](https://github.com/dineshpalsingh1989/smart-washroom-dashboard/releases)**.

## What's new in v1.1

- **Smarter agents.**
  - **Learning:** each toilet agent learns its usual visitors per hour, cleans *before* a rush, and spots smells that are a drain or leak rather than dirt.
  - **Self-checks:** it catches a blocked people counter or a stuck odour sensor.
  - **Explaining:** it says what it learned in one line.
- **Smarter manager.**
  - **Dispatch:** it picks the best cleaner (free, covers the toilet, same level, answers fast) and says why, and it learns each cleaner's speed.
  - **Priorities and escalation:** urgent jobs come first. It calls maintenance when cleaning doesn't help, and tells the supervisor when nobody responds.
  - **Daily report:** sent to the supervisor after closing.
- **Telegram set-up on the page.**
  - Bot token, supervisor chat, and each cleaner's chat.
  - **Find chat IDs** and **Test** buttons.
  - A log of every message with its result: sent, failed and why, or not sent and why.
- **Storage (memory) bar.**
  - Shows how full the disk is, what the box uses, and how many days it lasts at the current rate.
  - Lists the device's drives (for example a USB disk on a Raspberry Pi), with **Move data here**.
  - Keeps less history when the disk is almost full.
- **Gateway connection card.** The box's IP, port and login, the last message received, and a Milesight checklist.
- **Sensor photos.** Add a photo of where each sensor is installed (a phone camera works).
- **Live floor.**
  - Only installed sensors are drawn.
  - Tissue badges are always visible.
  - **Drag sensors** to where they really are.
- **Safer and sturdier** (20 fixes from a full code review):
  - a bad request can no longer crash the box
  - no script injection
  - another website cannot change your setup
  - jobs cannot get stuck
  - open jobs survive restarts
  - old history is cleaned up
  - clean shutdown
- **One-command installers, a download zip and a Docker package**, built automatically for every release.

## How it works

![How it works](docs/how-it-works.svg)

1. **The toilet.** The VS350 above the door counts people in and out, the GS301 smells the air, and a WS201 in each dispenser measures the tissue roll.
2. **The gateway.** Your Milesight gateway receives the LoRaWAN radio messages and publishes them over **MQTT**.
3. **The box.** One PC (or Docker container) with a **built-in MQTT broker**, so there is nothing else to install. Every reading is stored. Each toilet has its **own agent** watching its sensors. A **manager agent** hands out jobs, chases them and keeps the records.
4. **People.** Cleaners get jobs on their phone. The Data centre and Live floor show everything as it happens. You get the manager's reports.

### A cleaning job, start to finish

1. **The agent notices a problem.** For example: "NH₃ 5.4 ppm, over the 5 ppm limit". It also spots problems coming, such as "odour rising, will pass the limit in ~10 min" or "Cubicle 2 roll runs out in ~30 min".
2. **The manager sends the least busy cleaner** who covers that toilet. If nobody accepts within 10 minutes, it **escalates** to the next cleaner. When everyone has been asked, it tells you once that the job **needs a supervisor**.
3. **The cleaner accepts on their phone.** On the Live floor, their figure pushes the cart over, puts out the wet-floor sign, mops and refills the rolls.
4. **The cleaner presses Done, and the agent checks the sensors.** It does not just trust the button. It waits for fresh readings: air back under the limit, rolls refilled.
5. **The job closes only when the sensors confirm it.** If the air is still bad, the job goes back to the cleaner. When it is verified, the manager reports to you, for example: "verified clean, response 3 min, cleaning 12 min, by Kumar".

The manager (you) can also **close a job by hand** on the agents page, for example when a sensor is broken and can never confirm it.

### How smart are the agents?

Each **toilet agent**:
- **learns the toilet's usual traffic** for every hour of the day, and updates it every day.
- **cleans before the rush**: half an hour before a usually busy hour, if the air is already half-way to the limit, a roll is below 40% or the room is half-way to its usage limit, it asks for a clean *now*.
- **predicts** odour passing the limit and rolls running out from their trend.
- **spots smells that aren't dirt**: odour with almost nobody using the room is flagged as a possible drain or leak.
- **checks its own sensors**: silent, low battery, weak signal, a people counter that counts nobody at a usually busy time, an odour sensor stuck on one value.
- **explains itself**: every decision is written in its log, with a one-line summary of what it has learned.

The **manager agent**:
- **picks the best cleaner**: free, covers this toilet, works on this level, usually answers fast. The reason is written on the job, for example "covers M1, free, usually answers in ~3 min".
- **learns each cleaner's** usual response and cleaning time.
- **gives urgent jobs priority**: real problems (odour, empty roll) escalate after 10 min, warnings after 20.
- **calls maintenance** when cleaning twice didn't fix the smell, or the room smells while unused.
- **sends the supervisor** escalations, maintenance calls, sensor problems and a **daily report** 15 minutes after closing.

The agents also watch the sensors themselves. They report a sensor that goes silent, has a low battery or a weak radio signal, and report again when it is fixed.

## The live box, screen by screen

### Data centre: agents at their desks, the manager reporting to you

Each desk is a toilet's agent, with a speech bubble saying what it is doing right now: green is all good, amber is cleaning, blue is checking the sensors, red is a sensor problem. The walking supervisor is the **manager**, and his reports to you are pinned on the **"Manager → you"** board. The video wall shows washroom status, NH₃, footfall, the live floor, key numbers, the raw LoRaWAN uplinks and the work orders.

![Live Data centre](docs/live-datacentre.png)

### Live floor: real people counts, real cleaners

Every +1 from a real VS350 sends one person into that toilet. Only the sensors you installed are drawn, including the tissue level on each cubicle. Press **✥ Move sensors** and drag any sensor to where it really is; the box remembers it. Double-click a sensor to put it back. When a cleaner accepts a job, their figure walks over with the cart and the wet-floor sign. The floor is **drawn from your setup**: any number of toilets, male, female or unisex/OKU, on any number of levels.

![Live floor on real data](docs/live-floor-real.png)

### Agents page: the manager, every agent and every job

The manager's numbers (visitors, jobs, average response time, average cleaning time, first-time-right %, escalations), the reports feed, one card per toilet agent (its sensors, readings and a log of what it decided and why), and the cleaning jobs.

![Agents page](docs/agents-page.png)

### Plug-and-play setup

The **Gateway connection** card shows exactly what to type into the Milesight gateway: the box's IP address, port and login. It also has a step-by-step checklist, and turns green when the first message arrives.

Power on a sensor and it appears under **New devices**, with its model guessed from its data. Pick the toilet and the spot, click **Assign**, and that toilet's agent starts watching it. Add toilets and set their type and level; the Live floor redraws itself. Tick which cleaners cover which toilet. Press **📷** on a sensor to add a photo of where it is installed (a phone opens its camera). The photo shows on the agents page and in the sensor's panel on the Live floor.

![Setup](docs/setup-page.png)

### Telegram

On the setup page:
- paste the bot token from @BotFather;
- press **Find chat IDs** to pick each cleaner's and the supervisor's chat;
- press **Test** to check it works.

**Messages sent** lists every message the box tried to send and what happened to it: sent, failed with Telegram's reason, or not sent with the reason.

### Cleaner's phone

Each cleaner opens their own link: **Accept → Start cleaning → Done**. With a Telegram bot set up on the box, they also get a message for every job.

<img src="docs/cleaner-phone.png" alt="Cleaner phone view" width="320">

## Install the live box: more options

The one-command installers above are the easy way. Other ways:

**Docker Compose** (from this repository):

```
docker compose up -d
```

- Dashboard: `http://<box-ip>:8080` (setup and agents), Live floor and Data centre at `http://<box-ip>:8080/index.html?live=1`
- Gateway: in the Milesight gateway, set the MQTT uplink to `<box-ip>:1883`. Milesight UG6x, ChirpStack v3/v4 and TTN v3 message formats are understood.
- Data is kept in `./data`: `site.json` (toilets, sensors, cleaners, limits), `washroom.db` (every reading, job, report and message) and `photos/`.
- The installers keep data in `SmartWashroomData` (Windows) or `~/smart-washroom-data` (Linux), with the passwords in `box.env` there. The **Storage** card can move it to another drive.

**With Node.js 22.13+:**

```
cd server
npm install
npm start
```

**Try it without hardware:** run a fake gateway with 4 toilets × 4 sensors. Those listed in `--assign` are installed straight away. The rest wait under New devices for you to assign.

```
npm run demo -- --assign=M1,F1,M2
```

**Settings** (environment variables):

| Env | Effect |
|---|---|
| `MQTT_USER` / `MQTT_PASS` | The gateway must log in with these |
| `ADMIN_PASSWORD` | The web pages ask for a login (user `admin`) |
| `TELEGRAM_BOT_TOKEN` | Cleaners with a Telegram chat ID get job messages |
| `MQTT_PORT`, `HTTP_PORT`, `DATA_DIR` | Ports (default 1883 / 8080) and data folder (when set, the Storage card cannot move it) |
| `KEEP_DAYS` | How long readings and reports are kept (default 90 days; jobs are kept for good) |

Alert limits, the escalation time (10 min) and each sensor model's report interval are in `data/site.json`. **Set the intervals to match your devices**, because the agents use them to tell when a sensor has gone silent.

> Set `MQTT_USER`/`MQTT_PASS` and `ADMIN_PASSWORD` before connecting the box to a shared network. Without them, anyone on that network can send data or change the setup. The box warns about this when it starts and on the agents page.

## The online demo (simulation)

**▶ https://dineshpalsingh1989.github.io/smart-washroom-dashboard/**

All people, readings and uplinks in the demo are **simulated**. The payload bytes follow the official [Milesight decoders](https://github.com/Milesight-IoT/SensorDecoders) exactly.

**Data centre** (default): the facility operations room. Staff sit at desks with monitors, a supervisor walks the floor, and a video wall shows the live monitoring screens. A red beacon flashes when a new alert comes in. Click any wall screen or desk monitor to pop up its full live data.

![Data centre](docs/dashboard.png)

![Screen pop-up](docs/screen-popup.png)

**Live floor**: full screen and clean, like the real place: people and washrooms only. Tap any washroom to pop up its live data.

![Live floor](docs/live-floor.png)

The washroom pop-up shows every live value for that washroom: people inside, visitors today and this hour, NH₃, H₂S, temperature, humidity, tissue level per cubicle, each sensor's latest uplink (click for the payload), work orders and the NH₃ trend.

![Washroom pop-up](docs/washroom-popup.png)

### What you see

- **Live floor view.** A cutaway of both levels. Shoppers walk the mall corridor, turn into the washrooms, cross the VS350 counting line (`+1 IN` / `+1 OUT`), use urinals and cubicles (the door lock shows red when occupied), wash their hands, use the dryer and leave. Visitors include women in tudung, parents with children and people carrying shopping bags.
- **Sensors at their real mount points.** VS350 on the ceiling above each entrance, GS301 on the pillar by the cubicles, WS201 inside every jumbo-roll dispenser.
- **Cleaners respond to alerts.** A cleaner pushes a cart over, puts out a wet-floor sign, mops and refills rolls, then closes the work order.
- **LoRaWAN uplink stream.** Each message shows its raw hex (colour-coded by channel), decoded values, fCnt, RSSI/SNR, SF and frequency (AS923-1), and expands to a ChirpStack-style JSON event.
- **KPIs and charts.** Visitors today, people inside now, footfall per hour (male vs female), NH₃ trend with the alert line, tissue level per cubicle, sensors online.
- **Alerts and work orders.** Odour high, tissue low and usage-based cleaning orders move from open to dispatched, on site and resolved, with response times.

![Level close-up](docs/level-closeup.png)

### Demo URL options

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
| `live` | `?live=1` | Run on the live box's real data instead of the simulation (only when served by the box) |

The demo's washroom names, thresholds, intervals and cleaners are in `CONFIG` in [`js/world.js`](js/world.js). Assumptions not stated in the case study: the gateway model (UG65), the fixture counts (male: 3 cubicles + 4 urinals; female: 5 cubicles) and the reporting intervals (VS350 1 min, GS301 5 min, WS201 10 min).

## Payload anatomy

Click any sensor to see its installation photo, live values, history and a byte-by-byte breakdown of its last uplink.

![Sensor payload drawer](docs/payload-drawer.png)

| Sensor | Uplink channels (fPort 85) |
|---|---|
| GS301 | `01 75` battery · `02 67` temperature (int16/10) · `03 68` humidity (uint8/2) · `04 7D` NH₃ (uint16/100) · `06 7D` H₂S (uint16/1000) |
| WS201 | `01 75` battery · `03 82` distance mm (uint16) · `04 D6` remaining % |
| VS350 | `01 75` battery · `03 67` temperature (int16/10) · `04 CC` total in/out · `05 CC` period in/out |

The encoder was cross-checked against the official decoders: 6,000 random payloads decoded identically.

## Files

```
index.html          Data centre + Live floor (simulation, or live with ?live=1)
ops.html            Agents, manager, jobs, setup and cleaner phone view (served by the box)
js/codec.js         Milesight GS301 / WS201 / VS350 encoder + decoder
js/world.js         floor layout (built from your setup), people appearance, demo config
js/sim.js           visitors, cleaners, odour/tissue model, uplinks, alert rules
js/live.js          live mode: real uplinks, real counts, real jobs, agents in the Data centre
js/render.js        2.5D cutaway renderer (canvas)
js/office.js        operations room: video wall, agents at desks, manager board
js/ui.js            KPIs, stream, drawer, charts, work orders, pop-ups
server/index.js     the box: MQTT broker, web server, setup API, storage
server/agents.js    washroom agents and the manager agent
server/demo.js      fake gateway for trying it without hardware
server/test.js      self-check (npm test)
Dockerfile, docker-compose.yml
assets/             installation photos from site
docs/               README pictures
```

## Known limits (v1.0)

- Every toilet of the same type is drawn the same size (male: 3 cubicles + 4 urinals; female and unisex: 5 cubicles), whatever the real room has.
- The floor animates one people counter per toilet. A second door's counts are added to the numbers, but don't send extra people walking in.
- Up to 3 cleaners wait per level's janitor room. A cleaner who covers two levels waits on the first one.
- The gateway message formats were written from documentation and tested with the fake gateway, not yet with a real gateway.
