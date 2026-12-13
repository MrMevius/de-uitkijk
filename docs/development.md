# Development

## Requirements

- Docker with Compose v2.24 or newer, for the full stack.
- Node.js 24 or newer with npm, for tests and hot-reload development.

No cameras, Frigate or internet access are needed in mock mode, apart from pulling images and packages.

## Quick start (mock mode)

```bash
docker compose up --build
```

- Dashboard: <http://127.0.0.1:8080>, with display profiles `/?profile=shop` and `/?profile=bedroom`.
- Scenario panel: <http://127.0.0.1:8080/dev>. Switch scenarios while the dashboard is open in another window or TV.
- Health: <http://127.0.0.1:8080/api/health>.

The default scenario `demo` loops through single, multiple and re-activated alerts. Nine cameras:

```bash
UITKIJK_CAMERA_FILE=cameras-9.mock.json UITKIJK_MOCK_SCENARIO=nine-cameras docker compose up --build
```

Mock video comes from go2rtc (`go2rtc/mock.yaml`): a test pattern with stream name and wall-clock time, started only while somebody watches. `*_sub` streams are H.264 640x360 at 6 fps and play in every browser. `*_main` streams are H.265 1280x720, useful for checking HEVC support.

## Hot-reload development

```bash
npm install
docker compose up -d go2rtc          # mock video only
npm run dev:server                   # backend on :3000 (mock mode, demo scenario)
npm run dev:web                      # Vite on http://127.0.0.1:5173, proxies /api and /stream/ws
```

go2rtc has no host port in `compose.yaml`. For hot reload, publish it on localhost with an override file (not committed):

```yaml
# compose.override.yaml
services:
  go2rtc:
    ports: ["127.0.0.1:1984:1984"]
```

Server environment variables (all optional in mock mode):

| Variable | Default | Meaning |
| --- | --- | --- |
| `UITKIJK_MODE` | `mock` | `mock` or `live` |
| `UITKIJK_CAMERA_CONFIG` | `config/cameras.json` | Camera list; array order is the shared order |
| `UITKIJK_MOCK_SCENARIO` | `demo` | Start scenario (mock) |
| `UITKIJK_DEV_API` | `true` in mock | Set `false` to disable `/api/dev/*` |
| `UITKIJK_HOLD_MS` | `15000` | Focus hold per camera |
| `FRIGATE_URL` | – | Required in live mode, without credentials |
| `FRIGATE_POLL_MS` | `2000` | Review poll interval (minimum 1000) |
| `FRIGATE_MAX_ALERT_AGE_S` | `1800` | Ignore open alerts older than this |
| `GO2RTC_URL` | – | Internal go2rtc URL for the health probe |
| `UITKIJK_KNOWN_PLATES` | on | `off` stops keeping Frigate's `lpr.known_plates` equal to the household register (live mode with `FRIGATE_AUTH_FILE`, admin role) |
| `PORT`, `HOST` | `3000`, `0.0.0.0` | Listen address |

## Live mode (trusted development network only)

1. `cp .env.example .env` and fill in `UITKIJK_MODE=live`, `FRIGATE_URL`, `GO2RTC_CONFIG_PATH=./go2rtc/live.yaml`, the camera account and the camera host addresses.
2. `cp go2rtc/live.example.yaml go2rtc/live.yaml`. It contains only `${VAR}` references.
3. `docker compose up --build`.

Live mode reads Frigate (read-only) for alerts, camera availability and camera-name validation. go2rtc connects to the cameras directly. Both `.env` and `go2rtc/live.yaml` are git-ignored.

Alerts only, without video: leave `GO2RTC_CONFIG_PATH` at `./go2rtc/mock.yaml`. Tiles then show mock video while focus follows real Frigate alerts.

## Camera configuration

`config/cameras.json`:

```json
{ "cameras": [ { "id": "oprit", "name": "Oprit / Pad", "frigateCamera": "Vriezenveen_oprit",
                 "streams": { "main": "oprit_main", "sub": "oprit_sub" } } ] }
```

- `id`: stable, `[a-z0-9_]`, never derived from the name.
- `streams.*`: go2rtc stream names; the only stream reference a browser sees.
- `street` (optional, since 0.46.0): boxes `[x0, y0, x1, y1]` (fractions of the frame) where vehicles come from or go to the street. A vehicle whose Frigate path starts there arrives, one whose path ends there leaves; the AI is told which ([ai.md](ai.md)). Set for Oprit / Pad (the far end of the path) and Achter het huis 1 (the bottom edge and bottom right), from 14 days of car paths.
- `scene` (optional, since 0.49.0): one or two Dutch sentences on how the camera hangs and what it looks at, with which way is the house and which the street ("naar de camera toe is naar het huis"). It goes into every description prompt as *Situatie* ([ai.md](ai.md)). Written for all four cameras from the operator's site map of 2026-12-13. At most 600 characters.
- `spots` (optional, since 0.51.0): named places in the view, `{ "name": "de carport", "box": [x0, y0, x1, y1] }` (fractions of the frame). A person's Frigate path that starts or ends in one is worded with its name in the AI prompt ("kwam vanaf het huis en liep naar de carport"); the first box that holds the point wins, so list overlapping smaller spots first. Drawn on 2026-12-13 from daylight stills; shown over each camera's newest daylight snapshot on Beheer → Situatie for checking. Names go into descriptions nearly word for word: "het eind van de oprit, bij de straat en de voordeur" became "loopt naar de straat en de voordeur", so a spot is one place and the scene sentence explains what lies there.
- At most nine cameras. Changing the order changes it for every client.

## Display profiles

Defined in `packages/shared/src/display.ts` (`default`, `shop`, `bedroom`) and selected with `?profile=`. A profile sets overlay scale, stream quality, minimum size of non-focused tiles and tile gap. Per-device configuration from the backend comes with TV pairing.

## Useful commands

```bash
npm test              # all automated tests (shared, server, web)
npm run typecheck     # TypeScript, all workspaces
npm run build         # production build of the dashboard
docker compose logs -f server
docker compose down
```
