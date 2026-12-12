# MILKIFY ESP32 firmware (V0.1)

PlatformIO project, Arduino-ESP32 2.0.17 (`espressif32@6.9.0`), NimBLE, esp-mqtt over TLS.

```
pip install platformio==6.1.18
pio run -d firmware/esp32                 # build
pio run -d firmware/esp32 -t upload       # flash over USB
pio device monitor -b 115200              # device ID + BLE passkey
```

Release images (GitHub release V0.1):

- `milkify-esp32-v0.1-factory.bin` — complete image, flash at **0x0**:
  `esptool.py --chip esp32 write_flash 0x0 milkify-esp32-v0.1-factory.bin`
- `milkify-esp32-v0.1-app.bin` — application only, at 0x10000.

Layout: `src/` hardware layer (HAL, BLE/Wi-Fi/MQTT links, NVS storage, command dispatch); `lib/milkify_core/` hardware-independent job state machine and calibration maths, unit-tested on the host in `tests/firmware-host/` (118 checks).
Review `src/config.h` against your hardware before powering actuators. See `docs/wiring.md`.
