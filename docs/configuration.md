# MILKIFY V0.1 — Configuration

## Accounts and roles (cloud)

- Sign-up/sign-in uses **Supabase Auth** (email + password, email verification required). Firebase was not used because no Firebase credentials were available.
- **Administrator**: emails listed in the backend env var `BOOTSTRAP_ADMIN_EMAILS` become admins on first sign-in (stored in `app_admins`). Admins register devices, grant roles and revoke devices.
- Per-device roles: **viewer** (read-only telemetry/history), **operator** (start/stop), **engineer** (calibration, limits, fault clear, bench target). New accounts have no access until granted.
- A bonded Bluetooth session is the local engineering path: anyone holding the device passkey and physically present can operate and calibrate over BLE.

## First-time device setup

1. Flash the firmware (see `firmware/esp32/README.md` or the release `…-factory.bin` at offset 0x0 with esptool / ESP Web flasher).
2. Read the serial log (115200 baud): `device MLK-XXXXXX` and `BLE pairing passkey: NNNNNN`. The passkey is random per device and stored in NVS.
3. In the app: **Bluetooth → Scan & connect**, choose `MILKIFY-XXXXXX`, enter the passkey when Android/Chrome asks. The app sets the device clock and reads state.
4. (Cloud) An admin signs in, **Settings → Register a device** with the ID → a device secret is shown once.
5. **Settings → Provision Wi-Fi** (over the same BLE link): SSID, password, broker URL `wss://<site>/mqtt`, device secret. The device connects over TLS and appears online.
6. Grant users roles in **Settings → Access control**. Users can then pick **Wi-Fi** in the connection bar.

## Firmware options (`firmware/esp32/src/config.h`)

| Setting | Default | Meaning |
|---|---|---|
| `POWDER_DRIVER` | `POWDER_STEPPER` | `POWDER_DC_RELAY` (time-based estimate only) or `POWDER_NONE` |
| `REQUIRE_LOCAL_CONFIRM` | 1 | Every start waits up to 15 s for the CONFIRM button |
| `ESTOP_ENABLED` | 1 | Monitor the E-stop input |
| `TEMP_INTERLOCK_C` | 60 | Reject water starts above this reading |
| `HX711_ENABLED` | 0 | Enable the load cell |
| `LIMIT_WATER_MAX_MS` / `LIMIT_POWDER_MAX_MS` | 60 s / 120 s | Hard runtime ceilings |
| `LIMIT_MAX_ROTATIONS` / `LIMIT_MAX_RPM` | 100 / 200 | Powder limits |
| `MAX_CONCURRENT_JOBS` | 1 | Exclusive operation |

## Backend environment (Render)

| Variable | Purpose |
|---|---|
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Token verification |
| `DATABASE_URLS` | `|`-separated Postgres URLs for role `milkify_backend` (pooler). Secret |
| `BOOTSTRAP_ADMIN_EMAILS` | Comma-separated admin emails. Secret-ish, never committed |
| `PUBLIC_URL` | Public https origin (falls back to `RENDER_EXTERNAL_URL`) |

The web build reads `VITE_SUPABASE_URL`, `VITE_SUPABASE_KEY` and (Android only) `VITE_BACKEND_URL`.

## Calibration

Use **Calibration** with at least two bench trials per value. The mean is written to the ESP32 (NVS, CRC-protected, version incremented) and, when signed in, a record with trials and statistics is stored in `calibration_records`.
