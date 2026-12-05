# LegionFreeTv

Fast, login-free live TV for ~12,000 free channels worldwide, built on the [iptv-org](https://iptv-org.github.io/) API.

- **React + Tailwind frontend** (built with Vite) and a single dependency-free Node server; `hls.js` is bundled into the player chunk.
- **Playable channels first, always.** Every stream is tested from the machine running the server. In every list (home rails, categories, countries, search, favorites, history) channels that cannot play for the viewer, region-locked ones and then offline ones, are sorted last and shown dimmed with a badge.
- **Per-viewer geo logic.** The server's test result is only valid for the country it ran from, so the browser combines it with the viewer's detected country, the upstream geo-blocked flag, the channel's home country, what this browser has played before and what other viewers from the same country reported (see "How playability is decided").
- **Live program guide.** "Now / Up next" with a progress bar on cards, rows and the player, from public XMLTV feeds (kanya.io, epg.pw) streamed and cached by the server.
- **Home screen built around you:** the visitor's country is auto-detected and its channels are shown first, followed by favorites, continue watching and category rails.
- **Instant client-side search**, categories, country filter, favorites, history, deep links (`#cat=news&cc=FR&ch=France24.fr`).
- **Resilient player** (hls.js): adaptive bitrate, quality picker, multi-source failover (best source for the viewer first), stall watchdog, PiP, fullscreen, keyboard shortcuts.
- **Smart routing:** tries the stream directly (zero server bandwidth); if it fails (no CORS / mixed content / needs a Referer), it falls back to the built-in signed HLS proxy.
- Channel data is refreshed from iptv-org every 3 h, cached on disk and served pre-compressed. NSFW and closed channels are excluded.

## How playability is decided

1. **Server test (your own connection).** `server.js` fetches playlist, variant and first segment bytes of every stream (`PROBE_CONCURRENCY` in parallel) and stores `ok`, `restricted` (401/403/451), `dead`, with the country it tested from (`/api/health` shows progress and totals). Run the server on your own machine (`npm start`) to test with your connection; copy `.health-cache.json` to a production `DATA_DIR` to reuse the result. Results measured from a different country are discarded automatically.
2. **Per viewer** ([src/data/reach.ts](src/data/reach.ts)): each stream gets a tier for the visitor, a channel takes its best stream.

| Tier | Meaning |
|---|---|
| verified | worked from the visitor's country (same country as the test, played in this browser, or reported by other viewers there) |
| likely | worked from the test country and is not geo-flagged, or geo-flagged but the viewer is in the channel's home country |
| unknown | not tested yet |
| region-locked | restricted/flagged for the viewer's country, or failed for viewers there |
| offline | dead from the test country |

3. **Learning.** When playback succeeds or every route of a source fails, the browser stores it locally and sends it to `/api/report`. The server keeps it per visitor country (a source needs two distinct reporters to be marked unplayable) and returns it from `/api/reach`, so the ordering gets better for each country over time. Visitors on the server's own machine/LAN are treated as being in the server's country.

## Production: Nginx + `/var/www/tv` (recommended)

Nginx serves everything static (frontend, pre-compressed, and the channel list); a small Node service refreshes and tests the channel list, serves the program guide and playability APIs, and proxies HLS for streams that can't play directly. Nginx also caches proxied segments, so many viewers of one channel cost a single upstream fetch.

```
Browser ──► Nginx :443 ──► /var/www/tv/*            (static, gzip/brotli_static)
                      ├──► /var/www/tv/api/data.json (written by Node every 3 h)
                      └──► 127.0.0.1:3000  /hls/* /seg/* /api/{geo,reach,report,epg/batch,health}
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
npm install
npm run build            # Vite build -> dist/
npm start                # http://0.0.0.0:3000 (starts testing every stream right away)
```

Development with hot reload: run `npm start` in one terminal and `npm run dev` in another (Vite proxies `/api`, `/hls`, `/seg` to port 3000).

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
| `DATA_DIR` | app dir | Where `.data-cache.json`, `.health-cache.json` and `.reach-cache.json` are stored |
| `WEB_ROOT` | unset | Production mode: Node stops serving static files, writes `api/data.json(.gz/.br)` here and listens on `127.0.0.1` |
| `PROBE` / `PROBE_CONCURRENCY` | on / `64` | `PROBE=off` disables the background stream tester (streams are then ordered by the geo flag only) |
| `PROBE_COUNTRY` | auto | Country the server tests from (auto-detected with `api.country.is`; set it if that lookup is blocked) |
| `STATIC_DIR` | `dist` | Folder with the built frontend |
| `GEOIP` | on | `GEOIP=off` stops `/api/geo` from looking up visitor IPs with `api.country.is` (CDN headers such as `CF-IPCountry` are still used; the browser then falls back to timezone/language) |
| `IPTV_API` | `https://iptv-org.github.io/api` | API base |

### Country auto-detection

Order: your saved choice → `/api/reach` (CDN country header, else a cached IP lookup of the visitor's IP; Nginx passes it via `X-Real-IP`) → browser timezone (`/tz.json`) → browser language. The IP lookup sends only the visitor IP to `api.country.is` and results are cached per /24 for 24 h.

### Notes

- The proxy only fetches URLs listed in the iptv-org data or found inside their playlists (HMAC-signed), and refuses private/internal IPs, so it is not an open proxy.
- Proxy traffic uses your server's bandwidth. Most HTTPS streams with CORS play directly from the viewer's browser.
- Many free streams are geo-restricted or go offline; they are listed last and the player automatically tries the channel's other sources.
- Program guides are only as good as the public feeds: coverage varies by country and many small channels have no guide.
- Shortcuts: `/` search · `space`/`k` play-pause · `m` mute · `f` fullscreen · `[` `]` prev/next channel · `↑` `↓` volume.
