# MILKIFY V0.1 — Architecture

```
 Android app (Capacitor) ─┐            ┌── Supabase Auth (users, email verify)
 PWA / website ───────────┼─ HTTPS ──► Render web service (Node 24, Express 5)
                          │            │   /api   REST: devices, roles, history, calibration
                          │            │   /mqtt  MQTT over WSS (aedes broker, ACLs, rate limits)
                          │            └── Supabase Postgres (RLS on, backend-only role)
                          │                         ▲ wss + TLS (device secret)
                          └── BLE (bonded, passkey, encrypted) ──► ESP32 firmware
```

| Package | Role |
|---|---|
| `calibration/` | Shared calibration engine (TS) — mirrored in C++ in `firmware/esp32/lib/milkify_core`; both are tested against the same 65 vectors |
| `connectivity/` | Protocol v1 (zod schemas), BLE and MQTT transports, ack correlation |
| `modules/` | Add-on registry (active / optional / planned) |
| `apps/web/` | React 19 + Vite + Tailwind 4 + Motion; PWA; Android via Capacitor 9 |
| `backend/` | Express API + aedes broker + Postgres recorder |
| `firmware/esp32/` | PlatformIO firmware |
| `supabase/migrations/` | Schema, RLS, backend role |

## Command path

1. App builds `{v,id,ts,ttl,src,op,args}` with a random 128-bit `id` and 8 s TTL.
2. Over MQTT the broker re-validates the envelope, the user's role for that device, BLE-only ops and expiry, and rate-limits per user.
3. The ESP32 validates again: schema, limits, duplicate ID (last 48), expiry vs. its NTP/app-synced clock, interlocks (E-stop, fault, temperature, exclusivity), then waits for the local CONFIRM button.
4. A job runs from a hardware timer (water) or timer-ISR pulse train (stepper). Auto-OFF is independent of the network. After OFF the controller verifies the output read-back (`OUTPUT_STUCK` fault otherwise).
5. Telemetry: `dev` (2 s active / 10 s idle, retained), `ch` (500 ms while active), `ack`, `log`. The app labels data live / stale / unavailable by age; nothing is synthesised.

## Add-on structure

New hardware is added as a module: a descriptor in `modules/src/index.ts` (status, firmware driver, config flag, validation requirement), a driver behind the `Hal` interface in firmware, a channel in `connectivity/src/protocol.ts`, and a panel in the app. Planned: PT100/MAX31865, level sensors, leak detection, heater safety system, five-bottle indexer, automatic capper — all disabled until validated.
