# MILKIFY V0.1 — Testing report

Two categories are kept strictly separate. **No physical bench test has been run yet**; no hardware was available to the build. Nothing below claims hardware performance.

## A. Automated tests (executed, passing)

| Suite | Command | Result |
|---|---|---|
| Calibration engine (TS) — 65 shared vectors + error cases | `npm test -w @milkify/calibration` | 72 / 72 pass |
| Protocol & framing | `npm test -w @milkify/connectivity` | 12 / 12 pass |
| Module registry (driver paths exist) | `npm test -w @milkify/modules` | 4 / 4 pass |
| Web app logic (freshness, formatting) | `npm test -w @milkify/web` | 8 / 8 pass |
| Backend broker/API: auth, roles, namespace isolation, expiry, BLE-only ops, rate limit, revocation kick | `npm test -w @milkify/backend` | 7 / 7 pass |
| Firmware core on host (g++ -Werror, simulated 1 ms clock): shared vectors, auto-OFF ±1 ms at 4 s, duplicate / expired / future / unsynced commands, exclusivity, STOP and STOP ALL, E-stop and abnormal-reset latching, confirm timeout, stepper 32 000 pulses @ 3 200 Hz, 26 667 pulses for 10 g, DC relay, stuck-output fault, measured stop, temperature interlock | `npm run test:firmware-host` | 118 / 118 pass |
| Typecheck (all workspaces), ESLint | `npm run typecheck && npm run lint` | clean |
| ESP32 firmware compile (PlatformIO, CI) | `pio run -d firmware/esp32` | builds: RAM 19.6 % (64 208 B), flash 61.6 % (1 211 917 B) |
| Android release APK (CI, Gradle + apksigner) | `ci.yml` → android | builds; signature verified (APK v2 + v3 schemes) |
| Live deployment smoke test (`smoke.yml`, GitHub Actions → https://milkify.onrender.com) | on every push + daily | `/api/health` db=true; site, PWA manifest and service worker served; `/api/me` without token → 401; HSTS + CSP present; MQTT over WSS with an invalid token refused (“Bad username or password”); TLS chain ends at GTS Root R4, which is in the firmware CA bundle |
| Web build + PWA service worker | `npm run build` | builds |
| Responsive render check (Playwright, 390 / 820 / 1440 px, all five tabs) | manual script | renders with no console errors |

All automated suites run in GitHub Actions on every push (`.github/workflows/ci.yml`).

## B. Physical bench validation (PENDING — not performed)

| # | Test | Acceptance (proposed) |
|---|---|---|
| 1 | Relay polarity and outputs OFF at power-up / reset / brown-out | No actuation at any boot phase |
| 2 | Hard-wired E-stop cuts 12 V actuator rail; GPIO14 fault latch | Immediate stop; restart blocked until cleared |
| 3 | Water flow calibration, pump 1 and 2 (≥ 10 trials each, 5 / 20 / 40 ml) | CV ≤ 2 %, mean error ≤ ±2 % |
| 4 | Auto-OFF timing vs. stopwatch / logic analyser | ±20 ms at 4 s |
| 5 | BLE disconnect / Wi-Fi loss during a job | Job completes and turns OFF on schedule |
| 6 | Stepper g/rev with surrogate powder (≥ 10 trials, 2 / 5 / 10 g) | CV ≤ 3 %; no missed steps at max RPM |
| 7 | DS18B20 vs. reference thermometer at 20 / 37 / 50 °C | ±0.5 °C after offset |
| 8 | Temperature interlock at 60 °C | Water start rejected |
| 9 | Watchdog / panic recovery | Fault latched, outputs OFF |
| 10 | Long-run thermal soak of relays, driver, PSU (1 h duty cycle) | No overheating |
| 11 | MQTT over TLS from device to the live broker; revocation | Connects; revoked device kicked |
| 12 | Android APK on ≥ 2 phones (Android 12+): pairing with passkey, control, reconnect | Works without crashes |

**Infant use remains prohibited** until hardware, dosing accuracy, food-contact hygiene and electrical safety are qualified and documented.
