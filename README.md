# Smart Washroom Dashboard · v1.1

**Clean toilets before anyone complains.** Milesight sensors watch every toilet: people counter, odour sensor and tissue sensor. A smart agent per toilet decides when it needs cleaning and sends the right cleaner. Then it checks with the sensors that the job was really done.

**[▶ Try the online demo](https://dineshpalsingh1989.github.io/smart-washroom-dashboard/)** · **[⬇ Install](#-install-in-3-steps)** · **[🆕 What's new](#-whats-new-in-v11)** · **[📦 Releases](https://github.com/dineshpalsingh1989/smart-washroom-dashboard/releases)**

![The Data centre running on real sensors](docs/live-datacentre.png)

## 💡 The idea in one picture

![How it works](docs/how-it-works.svg)

1. **The toilet.** A **VS350** above the door counts people, a **GS301** smells the air (NH₃ and H₂S) and a **WS201** in each dispenser measures the tissue roll.
2. **The gateway.** Your Milesight LoRaWAN gateway passes their messages on over **MQTT**.
3. **The box.** One program on a PC, a Raspberry Pi or Docker. It has its own MQTT broker, one **agent per toilet** and a **manager agent**, and it stores everything.
4. **People.** Cleaners get jobs on their phone, the control room watches the Data centre, and the supervisor gets reports.

## ⬇ Install in 3 steps

![Get running in 3 steps](docs/install-steps.svg)

**Step 1: run one command.** The installer first **looks for Docker** on the device:
- **Docker installed and running:** it downloads the ready-made Docker package and runs the box as a container that starts with Docker.
- **No Docker:** it installs Node.js if needed and runs the box as a service (Linux/Pi) or with a start-at-login shortcut (Windows).

Either way, the installer:
- creates logins
- makes the box start by itself after a reboot
- prints the address and passwords

Run the same command again to **update**; your data and passwords are kept, even if you switch between Docker and no Docker. To choose yourself, set `USE_DOCKER=1` (always Docker) or `USE_DOCKER=0` (never) before the command (Windows: run `$env:USE_DOCKER='0'` first).

| Device | Command |
|---|---|
| **Windows 10/11**: open PowerShell | `irm https://raw.githubusercontent.com/dineshpalsingh1989/smart-washroom-dashboard/main/install.ps1 \| iex` |
| **Raspberry Pi / Linux / macOS**: open a Terminal | `curl -fsSL https://raw.githubusercontent.com/dineshpalsingh1989/smart-washroom-dashboard/main/install.sh \| bash` |
| **Docker** (any OS) | `docker run -d --name washroom --restart unless-stopped -p 8080:8080 -p 1883:1883 -v washroom-data:/data ghcr.io/dineshpalsingh1989/smart-washroom-dashboard:latest` |
| **Download** | [smart-washroom-box.zip](https://github.com/dineshpalsingh1989/smart-washroom-dashboard/releases/latest/download/smart-washroom-box.zip): unzip, then run `node server/index.js` (needs Node.js 22.13+) |

**Step 2: point the gateway.**
1. Open the printed address and log in as user `admin` with the printed password.
2. The **Gateway connection** card shows exactly what to type into the Milesight gateway: the box's IP address, port 1883 and the gateway login.
3. The card turns green when the first message arrives.

**Step 3: power on the sensors.** Each one appears under **New devices**. Pick its toilet and spot and press **Assign**. That toilet's agent starts watching it straight away.

The Docker image is in this repository's **[Packages](https://github.com/dineshpalsingh1989/smart-washroom-dashboard/pkgs/container/smart-washroom-dashboard)**, for PCs (amd64) and Raspberry Pi (arm64).

## 👥 Who uses what

![Who uses what](docs/who-uses-what.svg)

### 🖥 Control room: Data centre and Live floor
Open `http://<box>:8080/index.html?live=1`.

**Data centre:**
- **Agents at their desks:** each desk is a toilet's agent, with a bubble saying what it is doing (green: all good, amber: cleaning, blue: checking the sensors, red: sensor problem).
- **The manager:** the walking supervisor is the manager agent, and its reports are pinned on the **"Manager → you"** board.
- **Memory bar:** the 💾 bar in the header shows how full the storage is.

![Live Data centre](docs/live-datacentre.png)

**Live floor:**
- **Real people:** every +1 from a real people counter sends one person walking into that toilet.
- **Real cleaners:** when a cleaner accepts a job, their figure walks over with the cart and the wet-floor sign.
- **Your floor plan:** the floor is drawn from your setup, with any number of toilets (male, female or unisex/OKU) on any number of levels.
- **Your sensors:** only installed sensors are shown, with the tissue level on each cubicle. Press **✥ Move sensors** to drag them to where they really are.

![Live floor on real data](docs/live-floor-real.png)

### 🧑‍💼 Supervisor: agents page and Telegram
Open `http://<box>:8080`.

- **The manager's numbers:** visitors, jobs, average response time, average cleaning time, first-time-right % and escalations.
- **What it learned about each cleaner:** how fast they usually answer and clean.
- **Every report:** the manager's reports feed.
- **One card per toilet agent:** its sensors, readings, what it learned ("busiest around 12:00, ~40 visitors an hour") and a log of every decision.
- **Telegram:** the supervisor gets escalations, maintenance calls, sensor problems and a **daily report** after closing.

![Agents page](docs/agents-page.png)

### 🔧 Installer: setup page
- **Gateway connection card:** what to type into the gateway.
- **Customer MQTT broker:** when the gateway already sends to the customer's own broker (for example Beaver IoT), type its address, port, login and uplink topic. The box logs in there, subscribes, and shows whether it is connected. The broker must let the box's IP in.
- **New devices:** assign each sensor to its toilet and spot.
- **Photos:** 📷 add a photo of where each sensor is installed (a phone opens its camera).
- **Toilets and cleaners:** add toilets and set their type and level; tick which cleaners cover which toilet.
- **Telegram:**
  1. paste the bot token from @BotFather;
  2. press **Find chat IDs** to pick each person's chat;
  3. press **Test** to check it works.
- **Messages sent:** every message the box tried to send, and what happened to it.
- **Storage card:**
  - disk use, and how many days the disk lasts at the current rate
  - the drives on the device, with **Move data here** (for example a USB disk on a Raspberry Pi)

![Setup](docs/setup-page.png)

### 📱 Cleaner: phone
Each cleaner opens their own link, `http://<box>:8080/?cleaner=Name`, and presses **Accept → Start cleaning → Done**. With Telegram set up, they also get a message for each job:
- 🔴 urgent
- 🟡 can wait
- ✅ "confirmed clean, thank you"
- ↩ "not clean yet, please recheck"

<img src="docs/cleaner-phone.png" alt="Cleaner phone view" width="300">

## 🧠 How smart are the agents?

![Inside a toilet agent's head](docs/smart-agent.svg)

Each **toilet agent**:
- **learns its toilet's usual traffic** for every hour of the day, and keeps learning every day.
- **cleans before the rush**: half an hour before a usually busy hour, it asks for a clean *now* if any of these is true:
  - the air is already half-way to the limit
  - a roll is below 40%
  - the room is half-way to its usage limit
- **sees problems coming**: it follows the trend of the smell and of each roll, for example "will pass the limit in ~10 min".
- **knows a smell is not always dirt**: a smell with almost nobody inside is flagged as a possible drain or leak.
- **checks the cleaner's work**: after **Done** it waits for fresh readings, and only then closes the job.
- **checks its own sensors**: it reports a sensor that is silent, has a low battery or a weak signal, a people counter that counts nobody at lunchtime, or an odour sensor stuck on one value.

The **manager agent**:
- **picks the best cleaner:** free, covers this toilet, works on this level, usually answers fast. It writes the reason on the job, for example "covers M1, free, usually answers in ~3 min".
- **puts urgent jobs first:** real problems escalate after 10 minutes, warnings after 20.
- **escalates:** when everyone has been asked, it tells the supervisor once.
- **calls maintenance** when cleaning twice didn't fix the smell.
- **reports to the supervisor:** the daily report, plus anything that needs a person.

### A cleaning job, start to finish
1. **Agent:** "NH₃ 5.4 ppm, over the limit." It asks the manager for a cleaner.
2. **Manager:** "Sent to Kumar (covers M1, free)." Telegram: 🔴 *Please clean L1 Male*.
3. **Kumar presses Accept.** On the Live floor his figure walks over with the cart.
4. **Kumar presses Done.** The agent waits for the next odour reading…
5. …the air is back to normal, so the job is **verified**. The manager reports: "response 3 min, cleaning 12 min, by Kumar". If the air were still bad, the job would go back to Kumar.

The supervisor can always **close a job by hand**, for example when a sensor is broken.

## 🔧 Inside the box

![Inside the box](docs/architecture.svg)

**Where the data lives:**
- **Folder:** `SmartWashroomData` (Windows installer), `~/smart-washroom-data` (Linux/Pi installer), `/data` (Docker) or `./data` (manual).
- **Files:** `washroom.db` (readings, jobs, reports, messages), `site.json` (setup), `photos/` and `box.env` (passwords, installers only).
- **History:** readings and reports are kept for 90 days. When the disk is almost full the box keeps less and tells the supervisor.

**Settings** (environment variables; the installers fill in the logins for you):

| Env | Effect |
|---|---|
| `ADMIN_PASSWORD` | The web pages ask for a login (user `admin`) |
| `MQTT_USER` / `MQTT_PASS` | The gateway must log in with these |
| `TELEGRAM_BOT_TOKEN` | Telegram bot (or set it on the setup page) |
| `MQTT_PORT`, `HTTP_PORT` | Ports (default 1883 and 8080) |
| `DATA_DIR` | Data folder (when set, the Storage card cannot move it) |
| `KEEP_DAYS` | Days of readings and reports to keep (default 90; jobs are kept for good) |

Alert limits, opening hours, the escalation time and each sensor's report interval are in `site.json`. **Set the report intervals to match your devices**: the agents use them to tell when a sensor has gone silent.

> 🔒 Set `ADMIN_PASSWORD` and `MQTT_USER`/`MQTT_PASS` before putting the box on a shared network. The installers do this for you; the box warns you when they are missing.

**Other ways to run it:**

```
docker compose up -d                     # from this repository, uses the published image
cd server && npm install && npm start    # Node.js 22.13+
npm run demo -- --assign=M1,F1,M2        # fake gateway with 4 toilets x 4 sensors, to try it without hardware
npm test                                 # self-check
```

Gateway message formats understood: Milesight UG6x, ChirpStack v3/v4 and TTN v3.

## 🆕 What's new in v1.1

- **Smarter agents:**
  - learn each toilet's traffic and clean *before* a rush
  - spot drain or leak smells
  - catch blocked or stuck sensors
  - explain what they learned
- **Smarter manager:**
  - picks the best cleaner and says why, and learns each cleaner's speed
  - escalates urgent jobs first, calls maintenance
  - sends a daily report
- **Telegram on the setup page:** bot token, chat IDs, **Find chat IDs** and **Test** buttons, and a log of every message with its result.
- **Storage (memory) bar:**
  - disk use and days left
  - the drives on the device, with **Move data here**
  - automatic trimming when the disk is almost full
- **Gateway connection card**, **sensor photos**, and **drag sensors** on the Live floor.
- **One-command installers**, a download zip and a Docker package, built automatically for every release.
- **20 fixes** from a full code review:
  - a bad request can no longer crash the box
  - no script injection
  - jobs cannot get stuck
  - open jobs survive restarts
  - old history is cleaned up

## ▶ The online demo (simulation)

**https://dineshpalsingh1989.github.io/smart-washroom-dashboard/**: a simulated mall with 4 washrooms. Everything you see there is simulated, but the sensor messages follow the official [Milesight decoders](https://github.com/Milesight-IoT/SensorDecoders) byte for byte.

<details>
<summary>Demo screenshots and options</summary>

![Data centre](docs/dashboard.png)
![Screen pop-up](docs/screen-popup.png)
![Live floor](docs/live-floor.png)
![Washroom pop-up](docs/washroom-popup.png)
![Level close-up](docs/level-closeup.png)

**What you see:**
- **Shoppers:** they walk the mall corridor, cross the VS350 counting line (`+1 IN` / `+1 OUT`), use urinals and cubicles, wash their hands and leave.
- **Cleaners:** they respond to alerts with a cart and a wet-floor sign, mop and refill the rolls.
- **Sensor messages:** each message shows its raw hex and its decoded values.

| URL option | Example | Effect |
|---|---|---|
| `t` | `?t=19:30` | Start at a time of day (MYT) |
| `speed` | `?speed=10` | Simulation speed: 0, 1, 2, 5, 10, 30 or 60 |
| `mode` | `?mode=live` | Open the full-screen Live floor |
| `view` | `?view=L1` | `ALL`, `L1` or `L2` |
| `screen` | `?screen=net` | Open a Data centre screen pop-up (`kpi`, `wr`, `foot`, `nh3`, `net`, `wo`, `live`) |
| `wr` | `?wr=F1` | Open a washroom's pop-up |
| `device` | `?device=PSENSOR-012` | Open a sensor's payload panel |
| `selftest` | `?selftest` | Run the codec self-test (result in the console) |
| `live` | `?live=1` | Use the box's real data (only when served by the box) |

</details>

## 📡 Sensor messages (payload anatomy)

Click any sensor to see its photo, live values, history and a byte-by-byte breakdown of its last message.

![Sensor payload drawer](docs/payload-drawer.png)

| Sensor | Channels (fPort 85) |
|---|---|
| GS301 | `01 75` battery · `02 67` temperature (int16/10) · `03 68` humidity (uint8/2) · `04 7D` NH₃ (uint16/100) · `06 7D` H₂S (uint16/1000) |
| WS201 | `01 75` battery · `03 82` distance mm (uint16) · `04 D6` remaining % |
| VS350 | `01 75` battery · `03 67` temperature (int16/10) · `04 CC` total in/out · `05 CC` period in/out |

The encoder was cross-checked against the official decoders: 6,000 random payloads decoded identically.

## 📁 Files

```
index.html          Data centre + Live floor (simulation, or live with ?live=1)
ops.html            Agents, manager, jobs, setup, Telegram, storage and the cleaner phone view
js/                 codec, floor layout, simulation, live mode, renderer, operations room, UI
server/index.js     the box: MQTT broker, web server, setup API
server/agents.js    toilet agents and the manager agent
server/storage.js   storage use, drives, moving the data
server/demo.js      fake gateway for trying it without hardware
server/test.js      self-check (npm test)
install.ps1         Windows installer       install.sh   Linux / Raspberry Pi / macOS installer
Dockerfile, docker-compose.yml, .github/workflows/release.yml (builds the zip and the Docker package)
assets/             installation photos      docs/        README pictures
```

## Known limits (v1.1)

- **Toilet size:** every toilet of a type is drawn the same size (male: 3 cubicles + 4 urinals; female and unisex: 5 cubicles).
- **Second door:** the floor animates one people counter per toilet. A second door's counts are added to the numbers.
- **Cleaners per level:** up to 3 cleaners wait in each level's janitor room.
- **Learning takes time:** an agent needs about a day of real counts before it knows the busy hours.
- **Not yet tested on site:** a real Milesight gateway and a real Telegram bot (the formats follow their documentation and are tested with stand-ins).
