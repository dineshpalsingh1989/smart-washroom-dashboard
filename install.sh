#!/usr/bin/env bash
# Smart Washroom box installer for Linux, Raspberry Pi and macOS. Run again later to update (your data and passwords are kept).
#   curl -fsSL https://raw.githubusercontent.com/dineshpalsingh1989/smart-washroom-dashboard/main/install.sh | bash
# It looks for Docker first: if Docker is installed and running, the box runs as a Docker container;
# otherwise it installs Node.js (if needed) and runs the box as a service.
# Options (environment variables): USE_DOCKER=1 (must use Docker) / USE_DOCKER=0 (never), APP_DIR (program folder),
# DATA_HOME (data folder), ZIP_URL (another package), IMAGE (another Docker image).
set -euo pipefail
REPO=dineshpalsingh1989/smart-washroom-dashboard
APP=${APP_DIR:-$HOME/smart-washroom}
DATA=${DATA_HOME:-$HOME/smart-washroom-data}
ZIP_URL=${ZIP_URL:-https://github.com/$REPO/releases/latest/download/smart-washroom-box.zip}
IMAGE=${IMAGE:-ghcr.io/$REPO:latest}
CONTAINER=smart-washroom
SUDO=$([ "$(id -u)" = 0 ] && echo "" || echo sudo)

NODE_BIN=$(command -v node 2>/dev/null || true)
node_ok() { [ -n "$NODE_BIN" ] && "$NODE_BIN" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; }
# Docker usable: installed and its engine running (with sudo if this user is not in the docker group).
DOCKER=""
if command -v docker >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1; then DOCKER=docker
  elif [ -n "$SUDO" ] && sudo -n docker info >/dev/null 2>&1; then DOCKER="sudo docker"; fi
fi

echo "== Smart Washroom box installer =="
case "${USE_DOCKER:-auto}" in
  1) [ -n "$DOCKER" ] || { echo "USE_DOCKER=1 but Docker is not installed or not running."; exit 1; }; MODE=docker ;;
  0) MODE=node ;;
  *) if [ -n "$DOCKER" ]; then MODE=docker
     else
       MODE=node
       command -v docker >/dev/null 2>&1 && echo "Docker is installed but not running (or needs sudo): installing without it. Start Docker and run this again to use it."
     fi ;;
esac
echo "Installing with: $( [ "$MODE" = docker ] && echo "Docker (found on this device)" || echo "Node.js (no Docker found)" )"

# Data folder and logins, shared by both ways, so switching between Docker and Node.js keeps everything.
mkdir -p "$DATA"
ENV="$DATA/box.env"
if [ ! -f "$ENV" ]; then
  pw() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 14 || true; }
  (umask 077; printf 'ADMIN_PASSWORD=%s\nMQTT_USER=gateway\nMQTT_PASS=%s\nSERVICE=1\n' "$(pw)" "$(pw)" > "$ENV")
fi

stop_node_copy() {
  if command -v systemctl >/dev/null && [ -f /etc/systemd/system/smart-washroom.service ]; then $SUDO systemctl disable --now smart-washroom >/dev/null 2>&1 || true; fi
  pkill -f "$APP/start-box.sh" 2>/dev/null || true; pkill -f "$APP/server/index.js" 2>/dev/null || true
}

if [ "$MODE" = docker ]; then
  stop_node_copy
  echo "Downloading the Docker image..."
  $DOCKER pull "$IMAGE" || $DOCKER image inspect "$IMAGE" >/dev/null 2>&1 || { echo "Could not download $IMAGE."; exit 1; }
  $DOCKER rm -f "$CONTAINER" >/dev/null 2>&1 || true
  $DOCKER run -d --name "$CONTAINER" --restart unless-stopped -p 8080:8080 -p 1883:1883 -v "$DATA:/data" --env-file "$ENV" "$IMAGE" >/dev/null
  STARTED="It runs in Docker (container: $CONTAINER) and starts by itself after a reboot."
else
  [ -n "$DOCKER" ] && $DOCKER rm -f "$CONTAINER" >/dev/null 2>&1 || true # an earlier Docker install: replace it
  if ! node_ok; then
    echo "Installing Node.js 24..."
    if command -v apt-get >/dev/null; then curl -fsSL https://deb.nodesource.com/setup_24.x | $SUDO -E bash - && $SUDO apt-get install -y nodejs
    elif command -v dnf >/dev/null; then curl -fsSL https://rpm.nodesource.com/setup_24.x | $SUDO bash - && $SUDO dnf install -y nodejs
    elif command -v brew >/dev/null; then brew install node
    else echo "Please install Node.js 22.13 or newer from https://nodejs.org (or Docker), then run this again."; exit 1; fi
    # an older Node.js earlier on the PATH (for example in /usr/local/bin) must not hide the new one
    for n in "$(command -v node 2>/dev/null)" /usr/bin/node /opt/homebrew/bin/node /usr/local/bin/node; do NODE_BIN=$n; node_ok && break; done
    node_ok || { echo "Node.js is still too old. Install 22.13 or newer from https://nodejs.org."; exit 1; }
  fi
  command -v unzip >/dev/null || { command -v apt-get >/dev/null && $SUDO apt-get install -y unzip; } || { echo "Please install unzip, then run this again."; exit 1; }

  echo "Downloading the box..."
  tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
  curl -fsSL "$ZIP_URL" -o "$tmp/box.zip"
  unzip -q "$tmp/box.zip" -d "$tmp"
  mkdir -p "$APP"
  cp -R "$tmp/smart-washroom-box/." "$APP/"
  # where the data lives (the setup page can move it to another drive later)
  [ -f "$APP/data-location.json" ] || printf '{ "dir": "%s" }\n' "$DATA" > "$APP/data-location.json"

  if command -v systemctl >/dev/null && [ -d /run/systemd/system ]; then
    $SUDO tee /etc/systemd/system/smart-washroom.service >/dev/null <<EOF
[Unit]
Description=Smart Washroom box (MQTT broker, agents, dashboard)
After=network-online.target
Wants=network-online.target

[Service]
EnvironmentFile=$ENV
WorkingDirectory=$APP/server
ExecStart=$NODE_BIN $APP/server/index.js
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
cd "$APP/server" && while true; do "$NODE_BIN" "$APP/server/index.js"; sleep 3; done
EOF
    chmod +x "$APP/start-box.sh"
    stop_node_copy # an older copy: restart on the new version
    nohup "$APP/start-box.sh" >"$DATA/box.log" 2>&1 &
    STARTED="Started now. After a reboot start it again with: $APP/start-box.sh"
  fi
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
