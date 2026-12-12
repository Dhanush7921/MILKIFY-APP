#include "storage.h"
#include <Preferences.h>
#include <esp_random.h>
#include <esp_crc.h>

static Preferences prefs;

struct CalBlob {
  uint16_t magic;
  uint16_t size;
  mk::Calibration cal;
  uint32_t crc;
};

void storage::begin() { prefs.begin("milkify", false); }

bool storage::loadCalibration(mk::Calibration& c) {
  CalBlob b;
  if (prefs.getBytesLength("cal") != sizeof(b)) return false;
  prefs.getBytes("cal", &b, sizeof(b));
  uint32_t crc = esp_crc32_le(0, (const uint8_t*)&b, offsetof(CalBlob, crc));
  if (b.magic != 0x4D4B || b.size != sizeof(mk::Calibration) || crc != b.crc) return false;
  c = b.cal;
  return true;
}

bool storage::saveCalibration(const mk::Calibration& c) {
  CalBlob b;
  memset(&b, 0, sizeof(b));
  b.magic = 0x4D4B;
  b.size = sizeof(mk::Calibration);
  b.cal = c;
  b.crc = esp_crc32_le(0, (const uint8_t*)&b, offsetof(CalBlob, crc));
  return prefs.putBytes("cal", &b, sizeof(b)) == sizeof(b);
}

bool storage::loadNet(NetConfig& n) {
  if (!prefs.isKey("ssid")) return false;
  prefs.getString("ssid", n.ssid, sizeof n.ssid);
  prefs.getString("pass", n.pass, sizeof n.pass);
  prefs.getString("url", n.url, sizeof n.url);
  prefs.getString("secret", n.secret, sizeof n.secret);
  return n.valid();
}

bool storage::saveNet(const NetConfig& n) {
  return prefs.putString("ssid", n.ssid) && prefs.putString("pass", n.pass) >= 0 && prefs.putString("url", n.url) && prefs.putString("secret", n.secret);
}

void storage::clearNet() {
  prefs.remove("ssid");
  prefs.remove("pass");
  prefs.remove("url");
  prefs.remove("secret");
}

uint32_t storage::blePasskey() {
  uint32_t pk = prefs.getUInt("passkey", 0);
  if (pk < 100000 || pk > 999999) {
    pk = 100000 + (esp_random() % 900000);
    prefs.putUInt("passkey", pk);
  }
  return pk;
}

float storage::benchTargetC() { return prefs.getFloat("bench", 37.0f); }
void storage::setBenchTargetC(float c) { prefs.putFloat("bench", c); }
