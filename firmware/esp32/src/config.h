// MILKIFY firmware configuration. Review against the ACTUAL hardware before
// powering actuators (relay polarity, driver enable level, pin strapping).
#pragma once

#ifndef MILKIFY_FW_VERSION
#define MILKIFY_FW_VERSION "0.1.0"
#endif
#define MILKIFY_HW_REV "bench-P0"

// ---------------- Water: 2-channel relay module (12 V valve / pump each) -----
#define WATER1_RELAY_PIN 26
#define WATER2_RELAY_PIN 27
// Most opto-isolated 2-channel relay boards are ACTIVE-LOW (IN=LOW -> relay ON).
// Set to 0 for active-high modules. Outputs are driven OFF before pinMode.
#define RELAY_ACTIVE_LOW 1
// Optional physical feedback inputs (e.g. auxiliary contact / flow switch). -1 = not fitted.
#define WATER1_FEEDBACK_PIN -1
#define WATER2_FEEDBACK_PIN -1

// ---------------- Powder auger ----------------------------------------------
#define POWDER_NONE 0
#define POWDER_STEPPER 1
#define POWDER_DC_RELAY 2
#ifndef POWDER_DRIVER
#define POWDER_DRIVER POWDER_STEPPER
#endif
#define STEPPER_STEP_PIN 16
#define STEPPER_DIR_PIN 17
#define STEPPER_EN_PIN 13          // A4988/DRV8825/TMC2209 EN is active LOW
#define STEPPER_EN_ACTIVE_LOW 1
#define POWDER_DC_RELAY_PIN 32     // only when POWDER_DRIVER == POWDER_DC_RELAY

// ---------------- Safety inputs ---------------------------------------------
// E-stop MONITOR input: wire a normally-closed E-stop auxiliary contact between
// this pin and GND. Open circuit (pressed or broken wire) = STOP. The physical
// E-stop must ALSO cut actuator power in hardware; this input is not a substitute.
#define ESTOP_PIN 14
#define ESTOP_ENABLED 1
// Local operator confirmation button (DevKit BOOT button = GPIO0, active LOW).
#define CONFIRM_PIN 0
#define REQUIRE_LOCAL_CONFIRM 1
#define CONFIRM_WINDOW_MS 15000

// ---------------- Sensors ---------------------------------------------------
#define TEMP_DS18B20_PIN 4         // 4.7 k pull-up to 3.3 V
#define TEMP_PERIOD_MS 1000
#define TEMP_STALE_MS 5000
#define TEMP_MIN_C -10.0
#define TEMP_MAX_C 100.0
#define TEMP_MAX_RATE_C_PER_S 5.0
#define TEMP_INTERLOCK_C 60.0      // reject water start above this reading

#define HX711_ENABLED 0            // set 1 when a load cell + HX711 is fitted
#define HX711_DOUT_PIN 34
#define HX711_SCK_PIN 25
#define SCALE_STALE_MS 2000

#define STATUS_LED_PIN 2

// Reserved for future modules (do not reuse): MAX31865 SPI SCK18 MISO19 MOSI23 CS5,
// chamber HX711 DOUT32/SCK33 (if DC relay powder unused), leak sensor GPIO36, I2C 21/22.

// ---------------- Firmware-enforced limits ----------------------------------
#define LIMIT_WATER_MAX_MS 60000UL
#define LIMIT_POWDER_MAX_MS 120000UL
#define LIMIT_MAX_ROTATIONS 100.0
#define LIMIT_MAX_RPM 200.0
#define MAX_CONCURRENT_JOBS 1

// ---------------- Connectivity ----------------------------------------------
#define BLE_NAME_PREFIX "MILKIFY-"
#define MQTT_KEEPALIVE_S 30
#define HEARTBEAT_IDLE_MS 10000
#define TELEMETRY_ACTIVE_MS 500
#define WATCHDOG_TIMEOUT_S 8
#define CMD_RATE_PER_SEC 5         // command rate limit per transport
