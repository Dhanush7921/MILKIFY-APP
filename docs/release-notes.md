**MILKIFY V0.1 — engineering release (TIERRA AUTOMATION). NOT FOR INFANT USE.**

Assets
- `milkify-v0.1-android.apk` — Android app (Capacitor, Android 8+; Bluetooth LE and Wi-Fi/cloud control). Enable “install unknown apps”. This build is signed with a temporary CI key; a later build signed with the permanent release key will need this one uninstalled first.
- `milkify-esp32-v0.1-factory.bin` — full ESP32 image, flash at 0x0; `milkify-esp32-v0.1-app.bin` — app at 0x10000
- `milkify-v0.1-docs.zip` — wiring, configuration, architecture, security, testing report
- `SHA256SUMS-all.txt`

Live web app / PWA: https://milkify.onrender.com

Highlights
- Independent water control (Valve/Pump 1 and 2) by time or volume, powder control by rotations, grams or time with stepper pulse planning, device-side auto-OFF, local CONFIRM, E-stop monitoring, fault latching.
- Bluetooth LE (bonded passkey) and Wi-Fi via MQTT over TLS with per-device roles, revocation, replay protection and rate limiting.
- Calibration from bench trials with statistics, stored on the device and logged in the cloud.

Automated tests pass (see `docs/testing-report.md`). **All physical bench validation is still pending.**
