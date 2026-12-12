// MILKIFY ESP32 firmware V0.1 - TIERRA AUTOMATION
// Engineering bench release for water / surrogate-powder calibration only.
// NOT FOR INFANT USE. Physical E-stop and hardware interlocks remain mandatory.
#include <Arduino.h>
#include <ArduinoJson.h>
#include <esp_task_wdt.h>
#include <esp_system.h>
#include <sys/time.h>
#include <WiFi.h>
#include "config.h"
#include "job_controller.h"
#include "hal_esp32.h"
#include "storage.h"
#include "links.h"

using namespace mk;

static Esp32Hal hal;
static JobController jc(hal);
static NetConfig net;
static char deviceId[16];
static float benchTargetC = 37.0f;
static uint32_t lastDev = 0, lastCh[CH_COUNT] = {0, 0, 0};
static JobState prevSt[CH_COUNT];

// ---------------------------------------------------------- event log ----
struct LogEntry { uint32_t up; int64_t ts; char lvl[6]; char code[20]; char msg[72]; };
static LogEntry logRing[40];
static int logHead = 0, logCount = 0;

static void emit(const JsonDocument& d, const char* mqttSub, bool retain = false) {
  static char buf[900];
  size_t n = serializeJson(d, buf, sizeof buf);
  if (n == 0 || n >= sizeof buf) return;
  links::bleSend(buf);
  if (mqttSub) links::mqttPublish(mqttSub, buf, retain);
}

static void logEvent(const char* lvl, const char* code, const char* msg) {
  LogEntry& e = logRing[logHead];
  e.up = millis();
  e.ts = hal.epochMs();
  strncpy(e.lvl, lvl, sizeof e.lvl - 1); e.lvl[sizeof e.lvl - 1] = 0;
  strncpy(e.code, code, sizeof e.code - 1); e.code[sizeof e.code - 1] = 0;
  strncpy(e.msg, msg, sizeof e.msg - 1); e.msg[sizeof e.msg - 1] = 0;
  logHead = (logHead + 1) % 40;
  if (logCount < 40) logCount++;
  Serial.printf("[%lu] %s %s %s\n", (unsigned long)e.up, lvl, code, msg);
  JsonDocument d;
  d["t"] = "log"; d["lvl"] = e.lvl; d["code"] = e.code; d["msg"] = e.msg; d["up"] = e.up;
  if (e.ts) d["ts"] = e.ts;
  emit(d, "log");
}

// --------------------------------------------------------- telemetry ----
static void sendDev() {
  JsonDocument d;
  d["t"] = "dev";
  d["dev"] = deviceId;
  d["fw"] = MILKIFY_FW_VERSION;
  d["hw"] = MILKIFY_HW_REV;
  d["up"] = millis();
  d["ts"] = hal.epochMs();
  JsonObject w = d["wifi"].to<JsonObject>();
  w["st"] = links::wifiState();
  if (WiFi.status() == WL_CONNECTED) { w["rssi"] = links::wifiRssi(); w["ip"] = links::wifiIp(); }
  d["mqtt"] = links::mqttConnected() ? 1 : 0;
  d["ble"] = links::bleAuthenticated() ? 1 : 0;
  d["estop"] = hal.estopState();
  d["lc"] = jc.requireLocalConfirm ? 1 : 0;
  if (jc.faultLatched()) { JsonObject f = d["fault"].to<JsonObject>(); f["code"] = jc.faultCode(); f["msg"] = jc.faultMsg(); }
  else d["fault"] = nullptr;
  if (hal.tempValid()) { JsonObject t = d["temp"].to<JsonObject>(); t["c"] = round(hal.tempC() * 100) / 100.0; t["age"] = hal.tempAgeMs(); t["ok"] = 1; }
  else d["temp"] = nullptr;
  if (HX711_ENABLED && hal.scaleValid()) { JsonObject s = d["scale"].to<JsonObject>(); s["g"] = round(hal.scaleGrams() * 100) / 100.0; s["age"] = hal.scaleAgeMs(); s["ok"] = 1; }
  else d["scale"] = nullptr;
  d["bench"] = benchTargetC;
  JsonObject l = d["lim"].to<JsonObject>();
  l["ws"] = jc.lim.waterMaxMs / 1000.0; l["ps"] = jc.lim.powderMaxMs / 1000.0; l["rot"] = jc.lim.maxRotations; l["rpm"] = jc.lim.maxRpm;
  d["calv"] = jc.cal.ver;
  d["drv"] = jc.powder == PowderDriver::STEPPER ? "stepper" : jc.powder == PowderDriver::DC_RELAY ? "dc" : "none";
  emit(d, "dev", true);
  lastDev = millis();
}

static void sendCh(Channel c) {
  const ChannelStatus& s = jc.status(c);
  JsonDocument d;
  d["t"] = "ch";
  d["ch"] = channelName(c);
  d["st"] = stateName(s.st);
  if (s.job[0]) d["job"] = s.job;
  if (s.mode != Mode::NONE) { d["mode"] = modeName(s.mode); d["tgt"] = s.target; }
  d["out"] = s.out ? 1 : 0;
  d["fb"] = hal.outputFeedback(c);
  d["el"] = jc.elapsedMs(c);
  d["rem"] = jc.remainingMs(c);
  if (s.estUnit[0]) { d["est"] = round(jc.estimate(c) * 100) / 100.0; d["eu"] = s.estUnit; }
  double m;
  if (jc.measurement(c, m)) { d["meas"] = round(m * 100) / 100.0; d["mu"] = "g"; } else d["meas"] = nullptr;
  if (c == CH_POWDER && s.useStepper) { d["pd"] = hal.stepperDone(); d["pt"] = s.pulses; }
  if (s.why[0]) d["why"] = s.why;
  char sub[16];
  snprintf(sub, sizeof sub, "ch/%s", channelName(c));
  emit(d, sub, true);
  lastCh[c] = millis();
  jc.mutableStatus(c).dirty = false;
}

static void sendCal() {
  JsonDocument d;
  const Calibration& c = jc.cal;
  d["t"] = "cal"; d["ver"] = c.ver; d["ts"] = c.ts; d["op"] = c.op;
  d["flow1"] = c.flow[0]; d["flow2"] = c.flow[1]; d["gpr"] = c.gpr; d["rpm"] = c.rpm;
  d["fsr"] = c.fsr; d["micro"] = c.micro; d["gear"] = c.gear; d["toff"] = c.toff; d["sf"] = c.sf;
  emit(d, "cal", true);
}

static void ack(Src src, const char* id, bool ok, const char* code, const char* msg = nullptr, const char* job = nullptr) {
  JsonDocument d;
  d["t"] = "ack"; d["id"] = id; d["ok"] = ok; d["code"] = code;
  if (msg && *msg) d["msg"] = msg;
  if (job) d["job"] = job;
  static char buf[256];
  size_t n = serializeJson(d, buf, sizeof buf);
  if (n == 0 || n >= sizeof buf) return;
  // Acks go to the originating transport (MQTT acks are also seen by the backend audit log).
  if (src == Src::BLE) links::bleSend(buf);
  else links::mqttPublish("ack", buf, false);
}

// ---------------------------------------------------------- commands ----
static uint32_t rateWindow[2] = {0, 0};
static uint8_t rateCount[2] = {0, 0};

static bool rateOk(Src s) {
  uint32_t now = millis();
  int i = (int)s;
  if (now - rateWindow[i] > 1000) { rateWindow[i] = now; rateCount[i] = 0; }
  return ++rateCount[i] <= CMD_RATE_PER_SEC;
}

static void applyCalibration() {
  hal.tempOffset = jc.cal.toff;
  hal.scaleFactor = jc.cal.sf;
  hal.scaleTare = jc.cal.tare;
}

static void handle(const InMsg& m) {
  JsonDocument d;
  if (deserializeJson(d, m.data, m.len)) { logEvent("warn", "BAD_JSON", "malformed command dropped"); return; }
  const char* id = d["id"] | "";
  const char* op = d["op"] | "";
  if (d["v"] != 1 || strlen(id) < 16 || strlen(id) > 32) { ack(m.src, id, false, "INVALID", "bad envelope"); return; }
  if (!rateOk(m.src)) { ack(m.src, id, false, "RATE_LIMITED"); return; }
  int64_t ts = d["ts"] | (int64_t)0;
  uint32_t ttl = d["ttl"] | 0;
  JsonVariant a = d["args"];
  bool viaBle = m.src == Src::BLE;

  // STOP requests are always honoured, from any authenticated transport, without expiry checks.
  if (!strcmp(op, "stop_all")) { jc.stopAll(); ack(m.src, id, true, "DONE"); logEvent("warn", "STOP_ALL", viaBle ? "stop all (BLE)" : "stop all (Wi-Fi)"); return; }
  if (!strcmp(op, "stop")) {
    Channel c;
    if (!parseChannel(a["ch"] | "", c)) { ack(m.src, id, false, "INVALID", "channel"); return; }
    jc.stop(c); ack(m.src, id, true, "DONE"); logEvent("info", "STOP", channelName(c)); return;
  }
  if (!strcmp(op, "ping")) { ack(m.src, id, true, "DONE"); return; }
  if (!strcmp(op, "get_state")) { ack(m.src, id, true, "DONE"); sendDev(); for (int i = 0; i < CH_COUNT; i++) sendCh((Channel)i); return; }
  if (!strcmp(op, "get_cal")) { ack(m.src, id, true, "DONE"); sendCal(); return; }
  if (!strcmp(op, "get_log")) {
    ack(m.src, id, true, "DONE");
    for (int i = 0; i < logCount; i++) {
      const LogEntry& e = logRing[(logHead - logCount + i + 40) % 40];
      JsonDocument l; l["t"] = "log"; l["lvl"] = e.lvl; l["code"] = e.code; l["msg"] = e.msg; l["up"] = e.up; if (e.ts) l["ts"] = e.ts;
      emit(l, nullptr);
    }
    return;
  }
  if (!strcmp(op, "set_time")) {
    if (!viaBle) { ack(m.src, id, false, "UNAUTHORIZED", "set_time is BLE-only"); return; }
    double epoch = a["epoch"] | 0.0;
    if (epoch < 1735689600000.0 || epoch > 4102444800000.0) { ack(m.src, id, false, "INVALID", "epoch"); return; }
    if (WiFi.status() == WL_CONNECTED && hal.epochMs() > 0) { ack(m.src, id, true, "DONE", "NTP time kept"); return; }
    struct timeval tv; tv.tv_sec = (time_t)(epoch / 1000.0); tv.tv_usec = (suseconds_t)fmod(epoch, 1000.0) * 1000;
    settimeofday(&tv, nullptr);
    ack(m.src, id, true, "DONE");
    return;
  }

  // All remaining operations are subject to replay protection and expiry.
  if (jc.seen(id)) { ack(m.src, id, false, "DUPLICATE"); return; }

  if (!strcmp(op, "start")) {
    StartRequest r{};
    strncpy(r.id, id, 32);
    r.ts = ts; r.ttl = ttl;
    const char* ch = a["ch"] | "";
    const char* mode = a["mode"] | "";
    if (!parseChannel(ch, r.ch) || !parseMode(mode, r.mode)) { jc.remember(id); ack(m.src, id, false, "INVALID", "channel/mode"); return; }
    r.value = a["value"].is<double>() ? a["value"].as<double>() : NAN;
    r.rpm = a["rpm"] | 0.0;
    r.reverse = strcmp(a["dir"] | "fwd", "rev") == 0;
    const char* detail = "";
    Ack res = jc.start(r, &detail);
    bool ok = res == Ack::ACCEPTED;
    ack(m.src, id, ok, ackName(res), detail, ok ? r.id : nullptr);
    char msg[72];
    snprintf(msg, sizeof msg, "%s %s %.3g via %s: %s", channelName(r.ch), modeName(r.mode), r.value, viaBle ? "BLE" : "Wi-Fi", ackName(res));
    logEvent(ok ? "info" : "warn", ok ? "START" : "REJECT", msg);
    sendCh(r.ch);
    return;
  }

  jc.remember(id);
  int64_t now = hal.epochMs();
  if (now > 0 && (now > ts + (int64_t)ttl || ts > now + 5000)) { ack(m.src, id, false, "EXPIRED"); return; }

  if (!strcmp(op, "clear_fault")) {
    Ack r = jc.clearFault();
    ack(m.src, id, r == Ack::DONE, ackName(r));
    if (r == Ack::DONE) logEvent("info", "FAULT_CLEARED", viaBle ? "via BLE" : "via Wi-Fi");
    sendDev();
    return;
  }
  if (jc.anyActive()) { ack(m.src, id, false, "BUSY", "configuration locked while running"); return; }

  if (!strcmp(op, "set_cal")) {
    Calibration c = jc.cal;
    auto pos = [&](const char* k, double& dst, double max) -> bool {
      if (!a[k].is<double>()) return true;
      double v = a[k].as<double>();
      if (!isfinite(v) || v <= 0 || v > max) return false;
      dst = v; return true;
    };
    bool ok = pos("flow1", c.flow[0], limits::maxFlowMlPerSec) && pos("flow2", c.flow[1], limits::maxFlowMlPerSec) &&
              pos("gpr", c.gpr, limits::maxGramsPerRev) && pos("rpm", c.rpm, jc.lim.maxRpm) && pos("fsr", c.fsr, limits::maxFullSteps) &&
              pos("micro", c.micro, limits::maxMicrostep) && pos("gear", c.gear, limits::maxGearRatio);
    if (ok && (floor(c.fsr) != c.fsr || floor(c.micro) != c.micro)) ok = false;
    if (ok && a["toff"].is<double>()) { double t = a["toff"].as<double>(); if (!isfinite(t) || fabs(t) > limits::maxTempOffsetC) ok = false; else c.toff = t; }
    if (!ok) { ack(m.src, id, false, "INVALID", "calibration value rejected"); return; }
    c.ver++;
    c.ts = hal.epochMs();
    strncpy(c.op, a["op"] | "unknown", sizeof c.op - 1);
    c.op[sizeof c.op - 1] = 0;
    if (!storage::saveCalibration(c)) { ack(m.src, id, false, "INVALID", "NVS write failed"); return; }
    jc.cal = c;
    applyCalibration();
    ack(m.src, id, true, "DONE");
    char msg[72]; snprintf(msg, sizeof msg, "calibration v%lu by %s", (unsigned long)c.ver, c.op);
    logEvent("info", "CAL_SAVED", msg);
    sendCal(); sendDev();
    return;
  }
  if (!strcmp(op, "tare") || !strcmp(op, "scale_cal")) {
    if (!HX711_ENABLED || !hal.scaleRawValid()) { ack(m.src, id, false, "NOT_FITTED", "load cell not fitted"); return; }
    Calibration c = jc.cal;
    if (!strcmp(op, "tare")) c.tare = hal.scaleRaw();
    else {
      CalResult f = loadCellFactor(hal.scaleRaw(), c.tare, a["mass"] | 0.0);
      if (!f.ok) { ack(m.src, id, false, "INVALID", calErrName(f.err)); return; }
      c.sf = f.value;
    }
    c.ver++; c.ts = hal.epochMs();
    storage::saveCalibration(c);
    jc.cal = c; applyCalibration();
    ack(m.src, id, true, "DONE"); logEvent("info", "SCALE_CAL", op); sendCal();
    return;
  }
  if (!strcmp(op, "set_bench")) {
    double c = a["c"] | -1.0;
    if (!(c >= 0 && c <= 45)) { ack(m.src, id, false, "INVALID", "0..45 C"); return; }
    benchTargetC = c; storage::setBenchTargetC(c);
    ack(m.src, id, true, "DONE"); sendDev();
    return;
  }
  if (!strcmp(op, "wifi_set")) {
    if (!viaBle) { ack(m.src, id, false, "UNAUTHORIZED", "provisioning is BLE-only"); return; }
    NetConfig n;
    strncpy(n.ssid, a["ssid"] | "", sizeof n.ssid - 1);
    strncpy(n.pass, a["pass"] | "", sizeof n.pass - 1);
    strncpy(n.url, a["url"] | "", sizeof n.url - 1);
    strncpy(n.secret, a["secret"] | "", sizeof n.secret - 1);
    if (!n.valid() || strncmp(n.url, "wss://", 6) != 0 || strlen(n.secret) < 16) { ack(m.src, id, false, "INVALID", "ssid/url(wss)/secret"); return; }
    storage::saveNet(n);
    net = n;
    ack(m.src, id, true, "DONE");
    logEvent("info", "WIFI_SET", n.ssid);
    links::restartNet(net);
    return;
  }
  if (!strcmp(op, "wifi_clear")) {
    if (!viaBle) { ack(m.src, id, false, "UNAUTHORIZED", "BLE-only"); return; }
    storage::clearNet(); net = NetConfig(); links::stopNet();
    ack(m.src, id, true, "DONE"); logEvent("info", "WIFI_CLEAR", "credentials erased");
    return;
  }
  ack(m.src, id, false, "UNKNOWN_OP", op);
}

// ------------------------------------------------------------- setup ----
static const char* resetName(esp_reset_reason_t r) {
  switch (r) {
    case ESP_RST_POWERON: return "POWERON";
    case ESP_RST_SW: return "SOFTWARE";
    case ESP_RST_PANIC: return "PANIC";
    case ESP_RST_INT_WDT: return "INT_WDT";
    case ESP_RST_TASK_WDT: return "TASK_WDT";
    case ESP_RST_WDT: return "WDT";
    case ESP_RST_BROWNOUT: return "BROWNOUT";
    case ESP_RST_DEEPSLEEP: return "DEEPSLEEP";
    case ESP_RST_EXT: return "EXTERNAL";
    default: return "UNKNOWN";
  }
}

void setup() {
  hal.begin();  // outputs driven OFF first
  Serial.begin(115200);
  delay(50);
  storage::begin();
  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_WIFI_STA);
  snprintf(deviceId, sizeof deviceId, "MLK-%02X%02X%02X", mac[3], mac[4], mac[5]);

  jc.lim.waterMaxMs = LIMIT_WATER_MAX_MS;
  jc.lim.powderMaxMs = LIMIT_POWDER_MAX_MS;
  jc.lim.maxRotations = LIMIT_MAX_ROTATIONS;
  jc.lim.maxRpm = LIMIT_MAX_RPM;
  jc.lim.confirmWindowMs = CONFIRM_WINDOW_MS;
  jc.lim.tempInterlockC = TEMP_INTERLOCK_C;
  jc.lim.maxConcurrent = MAX_CONCURRENT_JOBS;
  jc.requireLocalConfirm = REQUIRE_LOCAL_CONFIRM;
  jc.requireTimeSync = true;
  jc.powder = POWDER_DRIVER == POWDER_STEPPER ? PowderDriver::STEPPER : POWDER_DRIVER == POWDER_DC_RELAY ? PowderDriver::DC_RELAY : PowderDriver::NONE;
  bool calLoaded = storage::loadCalibration(jc.cal);
  applyCalibration();
  benchTargetC = storage::benchTargetC();

  esp_reset_reason_t rr = esp_reset_reason();
  bool abnormal = rr == ESP_RST_PANIC || rr == ESP_RST_INT_WDT || rr == ESP_RST_TASK_WDT || rr == ESP_RST_WDT || rr == ESP_RST_BROWNOUT;
  jc.begin(abnormal, resetName(rr));
  for (int i = 0; i < CH_COUNT; i++) prevSt[i] = JobState::IDLE;

  uint32_t passkey = storage::blePasskey();
  Serial.println();
  Serial.println("==============================================");
  Serial.printf(" MILKIFY firmware %s  device %s\n", MILKIFY_FW_VERSION, deviceId);
  Serial.printf(" BLE pairing passkey: %06lu\n", (unsigned long)passkey);
  Serial.println(" ENGINEERING BENCH USE ONLY - NOT FOR INFANT USE");
  Serial.println("==============================================");

  storage::loadNet(net);
  links::begin(deviceId, passkey, net);

  esp_task_wdt_init(WATCHDOG_TIMEOUT_S, true);
  esp_task_wdt_add(NULL);

  logEvent(abnormal ? "error" : "info", "BOOT", resetName(rr));
  if (!calLoaded) logEvent("warn", "CAL_DEFAULT", "using example calibration (not verified)");
}

void loop() {
  esp_task_wdt_reset();
  hal.poll();
  links::loop();
  InMsg m;
  int n = 0;
  while (n++ < 4 && links::receive(m)) handle(m);
  bool faultBefore = jc.faultLatched();
  jc.tick();
  if (!faultBefore && jc.faultLatched()) { logEvent("error", jc.faultCode(), jc.faultMsg()); sendDev(); }
  // Independent E-stop monitoring even when idle.
  static int lastEstop = -2;
  int es = hal.estopState();
  if (es != lastEstop) { if (es == 1) { jc.stopAll("ESTOP"); logEvent("error", "ESTOP", "emergency stop input active"); } lastEstop = es; sendDev(); }

  uint32_t now = millis();
  bool active = jc.anyActive();
  for (int i = 0; i < CH_COUNT; i++) {
    const ChannelStatus& s = jc.status((Channel)i);
    if (s.st != prevSt[i]) {
      if (s.st == JobState::COMPLETED || s.st == JobState::STOPPED || s.st == JobState::TIMEOUT || s.st == JobState::FAULT || s.st == JobState::REJECTED) {
        char msg[72];
        snprintf(msg, sizeof msg, "%s %s el=%lums est=%.2f%s (%s)", channelName((Channel)i), stateName(s.st), (unsigned long)jc.elapsedMs((Channel)i), jc.estimate((Channel)i), s.estUnit, s.why);
        logEvent(s.st == JobState::COMPLETED ? "info" : "warn", "JOB_END", msg);
      }
      prevSt[i] = s.st;
    }
    if (s.dirty || (isActive(s.st) && now - lastCh[i] >= TELEMETRY_ACTIVE_MS) || now - lastCh[i] >= HEARTBEAT_IDLE_MS * 3) sendCh((Channel)i);
  }
  if (now - lastDev >= (active ? 2000 : HEARTBEAT_IDLE_MS)) sendDev();
  digitalWrite(STATUS_LED_PIN, active ? ((now / 150) % 2) : (links::bleAuthenticated() || links::mqttConnected()));
  delay(2);
}
