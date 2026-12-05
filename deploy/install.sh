#!/usr/bin/env bash
# Idempotent installer for Debian/Ubuntu (run as root from the project directory):
#   sudo ./deploy/install.sh tv.example.com
# Re-run after obtaining the TLS certificate, and again for every update.
set -euo pipefail

DOMAIN="${1:?usage: sudo ./deploy/install.sh <domain|_|ip> [--http]}"
MODE=https
[ "${2:-}" = "--http" ] && MODE=http
SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/tvplayer
WEB=/var/www/tv
DATA=/var/lib/tvplayer

[ "$(id -u)" = 0 ] || { echo "Run as root (sudo)."; exit 1; }
command -v node >/dev/null || { echo "Node.js 18+ is required (https://nodejs.org or NodeSource)."; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 18 ] || { echo "Node.js 18+ is required."; exit 1; }
command -v nginx >/dev/null || { echo "Nginx is required: apt install nginx"; exit 1; }

id tvplayer >/dev/null 2>&1 || useradd --system --home-dir "$APP" --shell /usr/sbin/nologin tvplayer

# Build the frontend (needs dev dependencies; the runtime itself has none)
(cd "$SRC" && npm ci --no-audit --no-fund && npm run build)

# Application (Node: channel list refresher, stream tester, HLS proxy, program guide)
mkdir -p "$APP/scripts" "$WEB/api" "$DATA"
install -m 644 "$SRC/server.js" "$SRC/epg.js" "$SRC/package.json" "$APP/"
install -m 644 "$SRC/scripts/build.js" "$APP/scripts/"
rm -rf "$APP/dist" && cp -r "$SRC/dist" "$APP/dist"

# Static frontend -> /var/www/tv (pre-compressed)
(cd "$APP" && node scripts/build.js "$WEB")
chown -R root:root "$APP"
chown tvplayer:tvplayer "$WEB/api" "$DATA"
chmod 755 "$WEB" "$WEB/api"

# Service config (SECRET is generated once so proxy links survive restarts)
if [ ! -f /etc/tvplayer.env ]; then
  cat > /etc/tvplayer.env <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
WEB_ROOT=$WEB
DATA_DIR=$DATA
SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
EOF
  chmod 600 /etc/tvplayer.env
fi
install -m 644 "$SRC/deploy/tvplayer.service" /etc/systemd/system/tvplayer.service
systemctl daemon-reload
systemctl enable tvplayer >/dev/null
systemctl restart tvplayer

# Nginx
mkdir -p /etc/nginx/snippets
if [ "$MODE" = http ]; then
  install -m 644 "$SRC/deploy/nginx-headers-http.conf" /etc/nginx/snippets/tv-headers.conf
  rm -f /etc/nginx/conf.d/tv-http.conf
  sed "s/__DOMAIN__/$DOMAIN/g" "$SRC/deploy/nginx-tv-http-only.conf" > /etc/nginx/conf.d/tv.conf
  HTTPS=0
else
  install -m 644 "$SRC/deploy/nginx-headers.conf" /etc/nginx/snippets/tv-headers.conf
  sed "s/__DOMAIN__/$DOMAIN/g" "$SRC/deploy/nginx-http.conf" > /etc/nginx/conf.d/tv-http.conf
  if [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
    sed "s/__DOMAIN__/$DOMAIN/g" "$SRC/deploy/nginx-tv.conf" > /etc/nginx/conf.d/tv.conf
    HTTPS=1
  else
    rm -f /etc/nginx/conf.d/tv.conf
    HTTPS=0
  fi
fi
nginx -t
systemctl reload nginx

echo
if [ "$MODE" = http ]; then
  echo "Done (plain HTTP): http://$DOMAIN"
  [ -e /etc/nginx/sites-enabled/default ] && echo "Note: if you browse by IP, remove /etc/nginx/sites-enabled/default (it owns the default port-80 server)."
elif [ "$HTTPS" = 1 ]; then
  echo "Done: https://$DOMAIN"
else
  echo "HTTP stage installed. Next:"
  echo "  apt install certbot && certbot certonly --webroot -w $WEB -d $DOMAIN --deploy-hook 'systemctl reload nginx'"
  echo "  sudo ./deploy/install.sh $DOMAIN      # re-run to enable HTTPS"
fi
