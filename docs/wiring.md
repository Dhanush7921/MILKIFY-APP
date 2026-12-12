# MILKIFY V0.1 — Wiring (bench prototype "bench-P0")

> **Engineering bench use only. Not for infant use.** Verify every connection against your actual modules before applying actuator power. Pin assignments live in `firmware/esp32/src/config.h`; change them there, not here.

## Pin map (ESP32-DevKitC / ESP32-WROOM-32)

| Function | GPIO | Direction | Notes |
|---|---|---|---|
| Water valve/pump 1 relay IN1 | 26 | out | Relay module active **LOW** (`RELAY_ACTIVE_LOW 1`) |
| Water valve/pump 2 relay IN2 | 27 | out | Active LOW |
| Stepper STEP | 16 | out | Hardware-timer pulses. GPIO16/17 are not usable on WROVER (PSRAM) boards — move them if needed |
| Stepper DIR | 17 | out | Forward = LOW |
| Stepper EN | 13 | out | Active LOW (A4988 / DRV8825 / TMC2209) |
| Powder DC motor relay (alt.) | 32 | out | Only when `POWDER_DRIVER = POWDER_DC_RELAY` |
| E-stop monitor | 14 | in, pull-up | **NC** contact to GND. Open circuit = tripped |
| Local CONFIRM button | 0 | in, pull-up | On-board BOOT button. Strapping pin: never hold low during reset/power-up |
| DS18B20 data | 4 | 1-Wire | 4.7 kΩ pull-up to 3.3 V |
| HX711 DOUT (optional) | 34 | in | Input-only pin. Disabled by default (`HX711_ENABLED 0`) |
| HX711 SCK (optional) | 25 | out | |
| Status LED | 2 | out | On-board LED |
| Relay feedback (optional) | — | in | `WATER1/2_FEEDBACK_PIN`, -1 = not fitted (UI shows “unavailable”) |

## Power

- **12 V supply** for valves, pumps and the stepper driver, sized for the sum of inrush currents with margin. Fuse the 12 V rail.
- ESP32 powered from USB or a separate 5 V buck converter. **Common ground** between the 12 V rail, relay module, driver and ESP32 logic.
- **Flyback diode** (e.g. 1N4007 / SS14) across every solenoid valve and DC pump/motor, cathode to +12 V. Many relay boards only protect their own coil.
- Relay modules: use opto-isolated boards; remove the JD-VCC jumper and power the coil side separately where supported.
- Stepper driver: set the current limit before connecting the motor; add a 100 µF electrolytic across VMOT close to the driver. Never disconnect the motor while powered.

## Emergency stop (mandatory hardware cut)

The firmware *monitors* GPIO14, but the software is **not** the safety function:

1. Wire a latching mushroom E-stop with two NC contacts.
2. Contact A **breaks the 12 V actuator rail** (valves, pumps, stepper VMOT) directly — this is the real stop.
3. Contact B goes GPIO14 → GND so the ESP32 latches a fault and rejects new jobs.

The in-app **STOP ALL** is a software request and cannot replace the hard-wired cut.

## Sensors

- DS18B20 waterproof probe: red 3.3 V, black GND, yellow data → GPIO4 with 4.7 kΩ to 3.3 V. Readings outside −10…100 °C, jumps > 5 °C/s or older than 5 s are reported as unavailable, never substituted.
- HX711 + load cell (optional): enable `HX711_ENABLED`, tare and span-calibrate with traceable weights in the Calibration tab.

## Bring-up order

1. ESP32 alone on USB → flash → open serial at 115200 → note the **device ID** and **BLE passkey**.
2. Add relay board **without** 12 V; start a 1 s water job; confirm relay clicks and auto-OFF.
3. Add the E-stop loop; open it and confirm the app shows the E-stop banner and starts are rejected.
4. Apply 12 V with valves/pumps on a catch tray; run calibration trials.
5. Stepper: test with no auger load first, then surrogate powder.
