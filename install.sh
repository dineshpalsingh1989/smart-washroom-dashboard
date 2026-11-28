#!/usr/bin/env bash
# Smart Washroom box installer for Linux, Raspberry Pi and macOS. Run again later to update (your data and passwords are kept).
#   curl -fsSL https://raw.githubusercontent.com/dineshpalsingh1989/smart-washroom-dashboard/main/install.sh | bash
# Options (environment variables): APP_DIR (program folder), DATA_HOME (data folder), ZIP_URL (another package).
set -euo pipefail
REPO=dineshpalsingh1989/smart-washroom-dashboard
APP=${APP_DIR:-$HOME/smart-washroom}
DATA=${DATA_HOME:-$HOME/smart-washroom-data}
ZIP_URL=${ZIP_URL:-https://github.com/$REPO/releases/latest/download/smart-washroom-box.zip}
SUDO=$([ "$(id -u)" = 0 ] && echo "" || echo sudo)

node_ok() { command -v node >/dev/null 2>&1 && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; }

echo "== Smart Washroom box installer =="
if ! node_ok; then
  echo "Installing Node.js 24..."
  if command -v apt-get >/dev/null; then curl -fsSL https://deb.nodesource.com/setup_24.x | $SUDO -E bash - && $SUDO apt-get install -y nodejs
  elif command -v dnf >/dev/null; then curl -fsSL https://rpm.nodesource.com/setup_24.x | $SUDO bash - && $SUDO dnf install -y nodejs
  elif command -v brew >/dev/null; then brew install node
  else echo "Please install Node.js 22.13 or newer from https://nodejs.org, then run this again."; exit 1; fi
  node_ok || { echo "Node.js is still too old. Install 22.13 or newer from https://nodejs.org."; exit 1; }
fi
command -v unzip >/dev/null || { command -v apt-get >/dev/null && $SUDO apt-get install -y unzip; } || { echo "Please install unzip, then run this again."; exit 1; }

echo "Downloading the box..."
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
curl -fsSL "$ZIP_URL" -o "$tmp/box.zip"
unzip -q "$tmp/box.zip" -d "$tmp"
mkdir -p "$APP" "$DATA"
cp -R "$tmp/smart-washroom-box/." "$APP/"
# where the data lives (the setup page can move it to another drive later)
[ -f "$APP/data-location.json" ] || printf '{ "dir": "%s" }\n' "$DATA" > "$APP/data-location.json"

ENV="$DATA/box.env"
if [ ! -f "$ENV" ]; then
  pw() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 14; }
  umask 077
  cat > "$ENV" <<EOF
ADMIN_PASSWORD=$(pw)
MQTT_USER=gateway
MQTT_PASS=$(pw)
SERVICE=1
EOF
fi

if command -v systemctl >/dev/null && [ -d /run/systemd/system ]; then
  $SUDO tee /etc/systemd/system/smart-washroom.service >/dev/null <<EOF
[Unit]
Description=Smart Washroom box (MQTT broker, agents, dashboard)
After=network-online.target
Wants=network-online.target

[Service]
EnvironmentFile=$ENV
WorkingDirectory=$APP/server
ExecStart=$(command -v node) $APP/server/index.js
Restart=always
RestartSec=3
User=$(id -un)

[Install]
WantedBy=multi-user.target
EOF
  $SUDO systemctl daemon-reload
  $SUDO systemctl enable smart-washroom >/dev/null 2>&1
  $SUDO systemctl restart smart-washroom
  STARTED="It runs in the background and starts by itself after a reboot (service: smart-washroom)."
else
  cat > "$APP/start-box.sh" <<EOF
#!/usr/bin/env bash
set -a; . "$ENV"; set +a
cd "$APP/server" && while true; do node "$APP/server/index.js"; sleep 3; done
EOF
  chmod +x "$APP/start-box.sh"
  pkill -f "$APP/start-box.sh" 2>/dev/null || true; pkill -f "$APP/server/index.js" 2>/dev/null || true # an older copy: restart on the new version
  nohup "$APP/start-box.sh" >"$DATA/box.log" 2>&1 &
  STARTED="Started now. After a reboot start it again with: $APP/start-box.sh"
fi

IP=$( (hostname -I 2>/dev/null || ipconfig getifaddr en0 2>/dev/null || echo localhost) | awk '{print $1}')
. "$ENV"
cat <<EOF

== Done ==
$STARTED
Open:            http://$IP:8080   (user: admin, password: $ADMIN_PASSWORD)
Live floor:      http://$IP:8080/index.html?live=1
Gateway MQTT:    $IP port 1883, user $MQTT_USER, password $MQTT_PASS
Data:            $DATA   (passwords are in $ENV)
To update later: run the same install command again.
EOF
