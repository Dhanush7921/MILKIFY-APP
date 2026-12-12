#include "links.h"
#include <NimBLEDevice.h>
#include <WiFi.h>
#include <mqtt_client.h>
#include "config.h"
#include "ca_certs.h"

static const char* SVC_UUID = "6d696c6b-0001-4c1f-9a2b-7469657272a1";
static const char* RX_UUID = "6d696c6b-0002-4c1f-9a2b-7469657272a1";
static const char* TX_UUID = "6d696c6b-0003-4c1f-9a2b-7469657272a1";

static QueueHandle_t inQ;
static char devId[24];
static NimBLEServer* server = nullptr;
static NimBLECharacteristic* txChar = nullptr;
static volatile bool bleConn = false, bleAuth = false;
static volatile uint16_t bleMtu = 23;
static String rxLine;
static portMUX_TYPE rxMux = portMUX_INITIALIZER_UNLOCKED;

static esp_mqtt_client_handle_t mqtt = nullptr;
static volatile bool mqttConn = false;
static NetConfig netCfg;
static bool netEnabled = false;
static char topicBase[48];
static char statusTopic[64];
static char cmdTopic[64];

static void enqueue(Src src, const char* data, size_t len) {
  if (len == 0 || len >= sizeof(InMsg::data)) return;  // oversize commands are dropped
  InMsg m;
  m.src = src;
  m.len = len;
  memcpy(m.data, data, len);
  m.data[len] = 0;
  xQueueSend(inQ, &m, 0);  // drop if full (rate limiting downstream)
}

// ---------------------------------------------------------------- BLE ----
class ServerCB : public NimBLEServerCallbacks {
  void onConnect(NimBLEServer* s, ble_gap_conn_desc* desc) override {
    bleConn = true;
    bleAuth = false;
    bleMtu = 23;
    NimBLEDevice::startSecurity(desc->conn_handle);  // request pairing immediately
  }
  void onDisconnect(NimBLEServer* s) override {
    bleConn = false;
    bleAuth = false;
    NimBLEDevice::startAdvertising();
  }
  void onMTUChange(uint16_t mtu, ble_gap_conn_desc* desc) override { bleMtu = mtu; }
  uint32_t onPassKeyRequest() override { return storage::blePasskey(); }
  bool onConfirmPIN(uint32_t pin) override { return pin == storage::blePasskey(); }
  void onAuthenticationComplete(ble_gap_conn_desc* desc) override {
    // Only an encrypted, MITM-authenticated (passkey) bonded link may control the device.
    bleAuth = desc->sec_state.encrypted && desc->sec_state.authenticated;
    if (!bleAuth) NimBLEDevice::getServer()->disconnect(desc->conn_handle);
  }
};

class RxCB : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic* c) override {
    if (!bleAuth) return;
    std::string v = c->getValue();
    for (char ch : v) {
      if (ch == '\n') {
        portENTER_CRITICAL(&rxMux);
        String line = rxLine;
        rxLine = "";
        portEXIT_CRITICAL(&rxMux);
        enqueue(Src::BLE, line.c_str(), line.length());
      } else if (rxLine.length() < 700) {
        rxLine += ch;
      } else {
        rxLine = "";  // runaway input
      }
    }
  }
};

void links::bleSend(const char* json) {
  if (!bleConn || !bleAuth || !txChar) return;
  size_t len = strlen(json);
  size_t chunk = bleMtu > 23 ? bleMtu - 3 : 20;
  String framed = String(json) + "\n";
  len = framed.length();
  for (size_t off = 0; off < len; off += chunk) {
    size_t n = len - off < chunk ? len - off : chunk;
    txChar->setValue((const uint8_t*)framed.c_str() + off, n);
    txChar->notify();
  }
}

bool links::bleConnected() { return bleConn; }
bool links::bleAuthenticated() { return bleAuth; }

// --------------------------------------------------------------- MQTT ----
static void mqttEvent(void* args, esp_event_base_t base, int32_t id, void* data) {
  esp_mqtt_event_handle_t e = (esp_mqtt_event_handle_t)data;
  switch ((esp_mqtt_event_id_t)id) {
    case MQTT_EVENT_CONNECTED:
      mqttConn = true;
      esp_mqtt_client_subscribe(mqtt, cmdTopic, 1);
      esp_mqtt_client_publish(mqtt, statusTopic, "online", 0, 1, 1);
      break;
    case MQTT_EVENT_DISCONNECTED:
      mqttConn = false;
      break;
    case MQTT_EVENT_DATA:
      if (e->total_data_len == e->data_len && e->topic_len == (int)strlen(cmdTopic) && strncmp(e->topic, cmdTopic, e->topic_len) == 0)
        enqueue(Src::MQTT, e->data, e->data_len);
      break;
    default:
      break;
  }
}

static void startMqtt() {
  if (mqtt || !netCfg.valid() || WiFi.status() != WL_CONNECTED) return;
  esp_mqtt_client_config_t cfg = {};
  cfg.uri = netCfg.url;
  cfg.client_id = devId;
  cfg.username = devId;
  cfg.password = netCfg.secret;
  cfg.cert_pem = MQTT_CA_PEM;  // TLS server verification (wss://)
  cfg.keepalive = MQTT_KEEPALIVE_S;
  cfg.lwt_topic = statusTopic;
  cfg.lwt_msg = "offline";
  cfg.lwt_qos = 1;
  cfg.lwt_retain = 1;
  cfg.reconnect_timeout_ms = 5000;
  cfg.network_timeout_ms = 15000;
  cfg.buffer_size = 1024;
  cfg.out_buffer_size = 1536;
  mqtt = esp_mqtt_client_init(&cfg);
  if (!mqtt) return;
  esp_mqtt_client_register_event(mqtt, (esp_mqtt_event_id_t)ESP_EVENT_ANY_ID, mqttEvent, nullptr);
  esp_mqtt_client_start(mqtt);
}

void links::mqttPublish(const char* sub, const char* json, bool retain) {
  if (!mqtt || !mqttConn) return;
  char t[96];
  snprintf(t, sizeof t, "%s/%s", topicBase, sub);
  esp_mqtt_client_publish(mqtt, t, json, 0, 1, retain ? 1 : 0);
}
bool links::mqttConnected() { return mqttConn; }

const char* links::wifiState() {
  if (!netEnabled) return "unprovisioned";
  switch (WiFi.status()) {
    case WL_CONNECTED: return "connected";
    case WL_NO_SSID_AVAIL: return "no_ssid";
    case WL_CONNECT_FAILED: return "auth_failed";
    case WL_DISCONNECTED: return "disconnected";
    default: return "connecting";
  }
}
int links::wifiRssi() { return WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0; }
String links::wifiIp() { return WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : String(""); }

void links::stopNet() {
  if (mqtt) {
    if (mqttConn) esp_mqtt_client_publish(mqtt, statusTopic, "offline", 0, 1, 1);
    esp_mqtt_client_stop(mqtt);
    esp_mqtt_client_destroy(mqtt);
    mqtt = nullptr;
  }
  mqttConn = false;
  WiFi.disconnect(true);
  netEnabled = false;
}

void links::restartNet(const NetConfig& n) {
  stopNet();
  netCfg = n;
  if (!netCfg.valid()) return;
  netEnabled = true;
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(netCfg.ssid, netCfg.pass);
  configTime(0, 0, "pool.ntp.org", "time.google.com");
}

void links::loop() {
  if (netEnabled && !mqtt && WiFi.status() == WL_CONNECTED) startMqtt();
}

bool links::receive(InMsg& out) { return xQueueReceive(inQ, &out, 0) == pdTRUE; }

void links::begin(const char* id, uint32_t passkey, const NetConfig& net) {
  strncpy(devId, id, sizeof devId - 1);
  snprintf(topicBase, sizeof topicBase, "milkify/%s", devId);
  snprintf(statusTopic, sizeof statusTopic, "%s/status", topicBase);
  snprintf(cmdTopic, sizeof cmdTopic, "%s/cmd", topicBase);
  inQ = xQueueCreate(6, sizeof(InMsg));

  char name[32];
  snprintf(name, sizeof name, "%s%s", BLE_NAME_PREFIX, devId);
  NimBLEDevice::init(name);
  NimBLEDevice::setMTU(517);
  NimBLEDevice::setSecurityAuth(true, true, true);  // bonding, MITM, LE Secure Connections
  NimBLEDevice::setSecurityPasskey(passkey);
  NimBLEDevice::setSecurityIOCap(BLE_HS_IO_DISPLAY_ONLY);
  server = NimBLEDevice::createServer();
  server->setCallbacks(new ServerCB());
  NimBLEService* svc = server->createService(SVC_UUID);
  NimBLECharacteristic* rx = svc->createCharacteristic(RX_UUID, NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_ENC | NIMBLE_PROPERTY::WRITE_AUTHEN);
  rx->setCallbacks(new RxCB());
  txChar = svc->createCharacteristic(TX_UUID, NIMBLE_PROPERTY::NOTIFY | NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::READ_ENC | NIMBLE_PROPERTY::READ_AUTHEN);
  svc->start();
  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  adv->addServiceUUID(SVC_UUID);
  adv->setScanResponse(true);
  adv->setName(name);
  adv->start();

  if (net.valid()) restartNet(net);
}
