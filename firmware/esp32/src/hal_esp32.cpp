#include "hal_esp32.h"
#include <OneWire.h>
#include <DallasTemperature.h>
#include <esp_timer.h>
#include <sys/time.h>
#include <driver/gpio.h>
#include "config.h"
#include "hx711.h"

using namespace mk;

static OneWire oneWire(TEMP_DS18B20_PIN);
static DallasTemperature ds(&oneWire);
#if HX711_ENABLED
static Hx711 hx(HX711_DOUT_PIN, HX711_SCK_PIN);
#endif

static esp_timer_handle_t autoOffTimer[3] = {nullptr, nullptr, nullptr};
static volatile bool autoOffFired[3] = {false, false, false};

// ---------------- stepper pulse generator (hardware timer ISR) --------------
static hw_timer_t* stepTimer = nullptr;
static portMUX_TYPE stepMux = portMUX_INITIALIZER_UNLOCKED;
static volatile uint32_t stepTarget = 0, stepCount = 0;
static volatile bool stepLevel = false, stepActive = false;

static inline void stepperEnable(bool en) {
  digitalWrite(STEPPER_EN_PIN, (STEPPER_EN_ACTIVE_LOW ? !en : en) ? HIGH : LOW);
}

static void IRAM_ATTR onStepTimer() {
  portENTER_CRITICAL_ISR(&stepMux);
  if (stepActive) {
    if (!stepLevel) {
      if (stepCount >= stepTarget) {
        stepActive = false;
      } else {
        GPIO.out_w1ts = (1UL << STEPPER_STEP_PIN);
        stepLevel = true;
      }
    } else {
      GPIO.out_w1tc = (1UL << STEPPER_STEP_PIN);
      stepLevel = false;
      stepCount = stepCount + 1;
      if (stepCount >= stepTarget) stepActive = false;
    }
  }
  portEXIT_CRITICAL_ISR(&stepMux);
}

static void autoOffCb(void* arg) {
  int ch = (int)(intptr_t)arg;
  int pin = ch == 0 ? WATER1_RELAY_PIN : ch == 1 ? WATER2_RELAY_PIN :
#if POWDER_DRIVER == POWDER_DC_RELAY
    POWDER_DC_RELAY_PIN;
#else
    -1;
#endif
  if (pin >= 0) relayForceOffFromTimer(pin);
  autoOffFired[ch] = true;
}

void relayForceOffFromTimer(int pin) {
  gpio_set_level((gpio_num_t)pin, RELAY_ACTIVE_LOW ? 1 : 0);
}

int Esp32Hal::relayPin(Channel ch) {
  if (ch == CH_WATER1) return WATER1_RELAY_PIN;
  if (ch == CH_WATER2) return WATER2_RELAY_PIN;
#if POWDER_DRIVER == POWDER_DC_RELAY
  return POWDER_DC_RELAY_PIN;
#else
  return -1;
#endif
}

void Esp32Hal::writeRelay(int pin, bool on) {
  if (pin < 0) return;
  gpio_set_level((gpio_num_t)pin, (RELAY_ACTIVE_LOW ? !on : on) ? 1 : 0);
}

static void configRelayPin(int pin) {
  if (pin < 0) return;
  // Drive the OFF level before enabling the output to avoid a start-up pulse.
  gpio_set_level((gpio_num_t)pin, RELAY_ACTIVE_LOW ? 1 : 0);
  gpio_config_t c = {};
  c.pin_bit_mask = 1ULL << pin;
  c.mode = GPIO_MODE_INPUT_OUTPUT;  // allows read-back of the driven level
  gpio_config(&c);
  gpio_set_level((gpio_num_t)pin, RELAY_ACTIVE_LOW ? 1 : 0);
}

void Esp32Hal::begin() {
  configRelayPin(WATER1_RELAY_PIN);
  configRelayPin(WATER2_RELAY_PIN);
#if POWDER_DRIVER == POWDER_DC_RELAY
  configRelayPin(POWDER_DC_RELAY_PIN);
#endif
#if POWDER_DRIVER == POWDER_STEPPER
  digitalWrite(STEPPER_EN_PIN, STEPPER_EN_ACTIVE_LOW ? HIGH : LOW);
  pinMode(STEPPER_EN_PIN, OUTPUT);
  stepperEnable(false);
  digitalWrite(STEPPER_STEP_PIN, LOW);
  pinMode(STEPPER_STEP_PIN, OUTPUT);
  pinMode(STEPPER_DIR_PIN, OUTPUT);
  stepTimer = timerBegin(0, 80, true);  // 1 MHz tick
  timerAttachInterrupt(stepTimer, &onStepTimer, true);
#endif
  if (WATER1_FEEDBACK_PIN >= 0) pinMode(WATER1_FEEDBACK_PIN, INPUT_PULLUP);
  if (WATER2_FEEDBACK_PIN >= 0) pinMode(WATER2_FEEDBACK_PIN, INPUT_PULLUP);
  pinMode(CONFIRM_PIN, INPUT_PULLUP);
#if ESTOP_ENABLED
  pinMode(ESTOP_PIN, INPUT_PULLUP);
  estopStable_ = digitalRead(ESTOP_PIN) == HIGH ? 1 : 0;
#endif
  pinMode(STATUS_LED_PIN, OUTPUT);
  for (int i = 0; i < 3; i++) {
    esp_timer_create_args_t a = {};
    a.callback = &autoOffCb;
    a.arg = (void*)(intptr_t)i;
    a.dispatch_method = ESP_TIMER_TASK;
    a.name = "autooff";
    esp_timer_create(&a, &autoOffTimer[i]);
  }
  ds.begin();
  ds.setResolution(12);
  ds.setWaitForConversion(false);
  tempPresent_ = ds.getDeviceCount() > 0;
#if HX711_ENABLED
  hx.begin();
#endif
}

uint64_t Esp32Hal::nowMs() { return (uint64_t)(esp_timer_get_time() / 1000ULL); }

int64_t Esp32Hal::epochMs() {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  if (tv.tv_sec < 1735689600) return 0;  // before 2025-01-01: clock not synchronised
  return (int64_t)tv.tv_sec * 1000LL + tv.tv_usec / 1000;
}

void Esp32Hal::setOutput(Channel ch, bool on, bool reverse) {
  if (ch == CH_POWDER) {
#if POWDER_DRIVER == POWDER_STEPPER
    if (!on) stepperStop();
    return;
#elif POWDER_DRIVER == POWDER_DC_RELAY
    (void)reverse;
    writeRelay(POWDER_DC_RELAY_PIN, on);
    return;
#else
    (void)reverse;
    return;
#endif
  }
  (void)reverse;
  writeRelay(relayPin(ch), on);
}

void Esp32Hal::armAutoOff(Channel ch, uint32_t ms) {
  autoOffFired[ch] = false;
  esp_timer_stop(autoOffTimer[ch]);
  esp_timer_start_once(autoOffTimer[ch], (uint64_t)ms * 1000ULL);
}
void Esp32Hal::cancelAutoOff(Channel ch) { esp_timer_stop(autoOffTimer[ch]); }

bool Esp32Hal::outputReadback(Channel ch) {
  int pin = relayPin(ch);
  if (pin < 0) return false;
  int lvl = gpio_get_level((gpio_num_t)pin);
  return RELAY_ACTIVE_LOW ? lvl == 0 : lvl == 1;
}

int Esp32Hal::outputFeedback(Channel ch) {
  int pin = ch == CH_WATER1 ? WATER1_FEEDBACK_PIN : ch == CH_WATER2 ? WATER2_FEEDBACK_PIN : -1;
  if (pin < 0) return -1;
  return digitalRead(pin) == LOW ? 1 : 0;
}

void Esp32Hal::stepperStart(uint32_t pulses, double hz, bool reverse) {
#if POWDER_DRIVER == POWDER_STEPPER
  if (pulses == 0 || hz <= 0) return;
  digitalWrite(STEPPER_DIR_PIN, reverse ? HIGH : LOW);
  stepperEnable(true);
  delayMicroseconds(5);  // DIR/EN setup time
  uint64_t halfUs = (uint64_t)(500000.0 / hz);
  if (halfUs < 25) halfUs = 25;
  portENTER_CRITICAL(&stepMux);
  stepTarget = pulses;
  stepCount = 0;
  stepLevel = false;
  stepActive = true;
  portEXIT_CRITICAL(&stepMux);
  timerAlarmWrite(stepTimer, halfUs, true);
  timerWrite(stepTimer, 0);
  timerAlarmEnable(stepTimer);
#else
  (void)pulses; (void)hz; (void)reverse;
#endif
}

void Esp32Hal::stepperStop() {
#if POWDER_DRIVER == POWDER_STEPPER
  portENTER_CRITICAL(&stepMux);
  stepActive = false;
  portEXIT_CRITICAL(&stepMux);
  if (stepTimer) timerAlarmDisable(stepTimer);
  GPIO.out_w1tc = (1UL << STEPPER_STEP_PIN);
  stepperEnable(false);
#endif
}

uint32_t Esp32Hal::stepperDone() { return stepCount; }
bool Esp32Hal::stepperRunning() { return stepActive; }

int Esp32Hal::estopState() {
#if ESTOP_ENABLED
  return estopStable_;
#else
  return -1;
#endif
}
bool Esp32Hal::estopActive() { return estopState() == 1; }

bool Esp32Hal::confirmPressedEdge() {
  bool e = confirmEdge_;
  confirmEdge_ = false;
  return e;
}

bool Esp32Hal::tempValid() { return tempOk_ && tempAgeMs() < TEMP_STALE_MS; }
double Esp32Hal::tempC() { return tempC_; }
uint32_t Esp32Hal::tempAgeMs() { return tempAt_ ? millis() - tempAt_ : UINT32_MAX; }
uint32_t Esp32Hal::scaleAgeMs() { return scaleAt_ ? millis() - scaleAt_ : UINT32_MAX; }
bool Esp32Hal::scaleValid() { return HX711_ENABLED && scaleRawOk_ && scaleFactor != 0 && scaleAgeMs() < SCALE_STALE_MS; }
double Esp32Hal::scaleGrams() { return scaleFactor != 0 ? (double)(scaleRaw_ - scaleTare) / scaleFactor : NAN; }

void Esp32Hal::poll() {
  uint32_t now = millis();
  // E-stop: 20 ms debounce, NC contact to GND => LOW is healthy.
#if ESTOP_ENABLED
  int raw = digitalRead(ESTOP_PIN) == HIGH ? 1 : 0;
  if (raw != estopStable_) {
    if (raw == 1) estopStable_ = 1;  // trip immediately
    else if (now - estopChangeAt_ > 20) estopStable_ = 0;
  } else {
    estopChangeAt_ = now;
  }
#endif
  // Local confirm: falling edge with 30 ms debounce.
  bool c = digitalRead(CONFIRM_PIN) == HIGH;
  if (c != confirmLast_ && now - confirmChangeAt_ > 30) {
    confirmChangeAt_ = now;
    if (!c) confirmEdge_ = true;
    confirmLast_ = c;
  }
  // DS18B20: non-blocking conversion every TEMP_PERIOD_MS with plausibility checks.
  if (!tempPending_ && now - tempReqAt_ >= TEMP_PERIOD_MS) {
    if (!tempPresent_) { ds.begin(); tempPresent_ = ds.getDeviceCount() > 0; }
    if (tempPresent_) { ds.requestTemperatures(); tempPending_ = true; }
    tempReqAt_ = now;
  } else if (tempPending_ && now - tempReqAt_ >= 800) {
    tempPending_ = false;
    float t = ds.getTempCByIndex(0);
    bool ok = t != DEVICE_DISCONNECTED_C && t > TEMP_MIN_C && t < TEMP_MAX_C && t != 85.0f;  // 85 C = power-on reset value
    if (ok && !isnan(lastTemp_) && tempAt_ && fabs(t - lastTemp_) / ((now - tempAt_) / 1000.0 + 1e-3) > TEMP_MAX_RATE_C_PER_S) ok = false;
    if (ok) {
      tempRaw_ = t;
      mk::CalResult r = mk::correctTemperature(t, tempOffset);
      tempC_ = r.ok ? r.value : t;
      lastTemp_ = t;
      tempAt_ = now;
      tempOk_ = true;
    } else {
      tempOk_ = false;
      if (t == DEVICE_DISCONNECTED_C) tempPresent_ = false;
    }
  }
#if HX711_ENABLED
  if (hx.ready()) {
    scaleRaw_ = hx.read();
    scaleRawOk_ = true;
    scaleAt_ = now;
  }
#endif
}
