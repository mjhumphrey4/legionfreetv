# LegionFreeTv

Fast, login-free live TV for ~12,000 free channels worldwide, built on the [iptv-org](https://iptv-org.github.io/) API.

- **Zero build step.** Vanilla JS frontend + a single dependency-free Node server (only `hls.js` is installed, and it is served locally).
- **Home screen built around you:** the visitor's country is auto-detected and its channels are shown first ("📍 Popular in …"), followed by favorites, continue watching, browse-by-country and category rails. The header country picker overrides detection (remembered in the browser).
- **While watching**, a "You might also like watching" rail appears right under the player (same categories / country, higher quality first). Prev/Next walk the rail or list you launched from.
- **Uniform cards:** every logo sits in the same 16:10 tile (letterboxed, `object-fit: contain`); missing or broken logos become colored initials tiles. Dark-green gradient theme, responsive, sticky player on phones.
- **Instant search** across name, network, alt-names, country and category; 12k channels filtered in a few ms, fully client-side.
- **Categories + country filter**, favorites, recently watched, deep links (`#cat=news&cc=FR&ch=France24.fr`).
- **Resilient player** (hls.js): adaptive bitrate, quality picker, multi-source failover, stall watchdog, PiP, fullscreen, media keys, keyboard shortcuts.
- **Smart routing:** tries the stream directly (zero server bandwidth); if it fails (no CORS / http mixed content / needs a Referer), it falls back to the built-in signed HLS proxy and remembers which hosts need it.
- Channel data is refreshed from iptv-org every 3 h, cached on disk, and served pre-compressed (~600 KB brotli).
- NSFW and closed channels are excluded.

## Production: Nginx + `/var/www/tv` (recommended)

Nginx serves everything static (frontend, pre-compressed, and the channel list); a small Node service only refreshes the channel list and proxies HLS for streams that can't play directly. Nginx also caches proxied segments, so many viewers of one channel cost a single upstream fetch.

```
Browser ──► Nginx :443 ──► /var/www/tv/*            (static, gzip/brotli_static)
                      ├──► /var/www/tv/api/data.json (written by Node every 3 h)
                      └──► 127.0.0.1:3000  /hls/* /seg/*   (Node, cached by Nginx)
```

On a Debian/Ubuntu server with Node 18+ and Nginx installed, copy this folder to the server and:

```bash
sudo ./deploy/install.sh tv.example.com          # HTTP stage; installs app, service, nginx
sudo apt install certbot
sudo certbot certonly --webroot -w /var/www/tv -d tv.example.com --deploy-hook 'systemctl reload nginx'
sudo ./deploy/install.sh tv.example.com          # re-run: enables HTTPS (also use for updates)
```

What it installs: app in `/opt/tvplayer`, frontend in `/var/www/tv`, systemd unit `tvplayer` (runs as an unprivileged user, env in `/etc/tvplayer.env`, generated `SECRET`), Nginx configs `conf.d/tv-http.conf`, `conf.d/tv.conf` and `snippets/tv-headers.conf` (sources in [deploy/](deploy/)). Check with `systemctl status tvplayer` and `curl localhost:3000/api/health`.

**HTTP only (no TLS):** `sudo ./deploy/install.sh tv.example.com --http` (use `_` or the server IP instead of a domain if you browse by IP). It installs [nginx-tv-http-only.conf](deploy/nginx-tv-http-only.conf) as `conf.d/tv.conf` with [nginx-headers-http.conf](deploy/nginx-headers-http.conf) as the headers snippet. Over HTTP, plain-`http://` streams can be played directly too, but browsers restrict some features on insecure origins, so HTTPS is still recommended.

Optional: install the Nginx brotli module and uncomment `brotli_static on;` in `tv.conf` (the `.br` files are already generated).

## Run standalone (no Nginx)

Requires Node 18+.

```bash
npm install --omit=dev
npm start                # http://0.0.0.0:3000
```

Docker:

```bash
docker build -t tvplayer .
docker run -d --restart=unless-stopped -p 3000:3000 -v tvdata:/data tvplayer
```

Put it behind HTTPS (Caddy example — automatic certificates):

```
tv.example.com {
    reverse_proxy localhost:3000
}
```

### Environment variables

| Var | Default | Purpose |
|---|---|---|
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Listen address |
| `PROXY` | on | `PROXY=off` disables the HLS proxy (direct playback only; saves bandwidth) |
| `MAX_PROXY_CONNS` | `500` | Concurrent proxied requests before returning 503 |
| `SECRET` | random per start | HMAC key for proxy URLs; set it so playback survives restarts / multiple instances |
| `REFRESH_HOURS` | `3` | Channel list refresh interval |
| `DATA_DIR` | app dir | Where `.data-cache.json` is stored |
| `WEB_ROOT` | unset | Production mode: Node stops serving static files, writes `api/data.json(.gz/.br)` here and listens on `127.0.0.1` |
| `PROBE` / `PROBE_CONCURRENCY` | on / `128` | `PROBE=off` disables the background stream checker (dead streams are hidden, region-restricted ones ranked last) |
| `GEOIP` | on | `GEOIP=off` stops `/api/geo` from looking up visitor IPs with `api.country.is` (CDN headers such as `CF-IPCountry` are still used; the browser then falls back to timezone/language) |
| `IPTV_API` | `https://iptv-org.github.io/api` | API base |

### Country auto-detection

Order: your saved choice → `/api/geo` (CDN country header, else a cached IP lookup of the visitor's IP; Nginx passes it via `X-Real-IP`) → browser timezone (`/tz.json`) → browser language. The IP lookup sends only the visitor IP to `api.country.is` and results are cached per /24 for 24 h.

### Notes

- The proxy only fetches URLs listed in the iptv-org data or found inside their playlists (HMAC-signed), and refuses private/internal IPs, so it is not an open proxy.
- Proxy traffic uses your server's bandwidth. Most HTTPS streams with CORS play directly from the viewer's browser.
- Many free streams are geo-restricted or go offline; the player automatically tries the channel's other sources.
- Shortcuts: `/` search · `space`/`k` play-pause · `m` mute · `f` fullscreen · `[` `]` prev/next channel · `↑` `↓` volume.
