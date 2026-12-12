# MILKIFY — TIERRA AUTOMATION (V0.1)

> **Engineering bench release. NOT FOR INFANT USE.** Infant feeding use is restricted until qualified hardware, dosing accuracy, food-contact hygiene and electrical safety validation are complete.

Control system for a two-column dispensing mechanism: **water** (two independent valve/pump channels, time or volume) and **powder** (auger by rotations, grams or time). Web app + installable PWA + Android app, ESP32 firmware, and a cloud backend with roles and history.

| | |
|---|---|
| Web app / PWA | React 19, Vite, Tailwind 4, Motion — `apps/web` |
| Android | Capacitor 9 — `apps/web/android` |
| Backend | Node 24, Express 5, MQTT over WSS (aedes), Supabase Auth + Postgres — `backend`, `supabase/migrations` |
| Firmware | ESP32, PlatformIO, NimBLE, esp-mqtt/TLS, NVS — `firmware/esp32` |
| Shared | `calibration` (engine + vectors), `connectivity` (protocol, transports), `modules` (add-ons) |

## Develop

```
npm ci
npm run build:packages
npm run typecheck && npm run lint && npm test && npm run test:firmware-host
npm run build && npm start          # serves the site, /api and /mqtt on $PORT
```

Docs: [wiring](docs/wiring.md) · [configuration](docs/configuration.md) · [architecture](docs/architecture.md) · [security](docs/security.md) · [testing report](docs/testing-report.md) · [firmware](firmware/esp32/README.md)
