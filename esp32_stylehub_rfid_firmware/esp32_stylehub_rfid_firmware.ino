/*
  StyleHub ESP32 + RC522 RFID Firmware (based on esp32_rfid_firmware_v2.ino)
  ---------------------------------------------------------------------------
  Verified Hardware Connections (ESP32 DevKit WROOM-32):
    - RC522 3.3V     -> ESP32 3V3 (NEVER 5V)
    - RC522 GND      -> GND
    - RC522 SDA / SS -> GPIO 5
    - RC522 SCK      -> GPIO 18
    - RC522 MOSI     -> GPIO 23
    - RC522 MISO     -> GPIO 19
    - RC522 RST      -> GPIO 22
    - RC522 IRQ      -> Not connected
    - Push Button    -> GPIO 27 and GND (INPUT_PULLUP, active LOW)
    - Green LED      -> GPIO 25 through 220 ohm resistor to GND
    - Red LED        -> GPIO 26 through 220 ohm resistor to GND
    - Buzzer         -> GPIO 32 through 1 kOhm to BC547 base (+ 10 kOhm to GND),
                        Buzzer + to 5V/VIN, Buzzer - to BC547 collector, flyback diode

  Modes Supported:
    1. Dashboard-Controlled / Direct-Tap Scan:
       Tap a tag on the RC522 reader while StyleHub is waiting for
       "Save & Assign RFID Tag" or "Scan RFID Tag" (or press the button).
    2. Physical Button Fallback:
       Press GPIO 27 push button to open a 4-second scan window.
    3. Serial Monitor Tag Write (preserved from v2):
       Type "Name,Size,Price" (e.g. Green T-Shirt,L,1999) with Newline ending,
       then tap a MIFARE Classic 1K/4K tag within 10 seconds.

  Required Arduino IDE Setup:
    - Board: ESP32 Dev Module
    - Library: MFRC522 (Arduino Library Manager)
    - Serial Monitor: 115200 baud, line ending: Newline
*/

#include <SPI.h>
#include <MFRC522.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <esp_system.h>
#include "secrets.h"

// ---------- CONFIG (credentials loaded from gitignored secrets.h) ----------
const char* WIFI_SSID    = SECRET_WIFI_SSID;
const char* WIFI_PASS    = SECRET_WIFI_PASS;
const char* SERVER_URL    = "https://rfid-i0bn.onrender.com/api/rfid/hardware/uid-scan";
const char* HEARTBEAT_URL = "https://rfid-i0bn.onrender.com/api/rfid/hardware/heartbeat";
const char* HEALTH_URL    = "https://rfid-i0bn.onrender.com/api/health";
const char* RFID_API_KEY = SECRET_RFID_API_KEY;
const char* DEVICE_ID    = SECRET_DEVICE_ID;
// ---------------------------------------------------------------------------------

// GlobalSign Root CA (verified root for rfid-i0bn.onrender.com TLS chain, valid until Jan 2028)
const char* ROOT_CA_CERT = R"EOF(
-----BEGIN CERTIFICATE-----
MIIDdTCCAl2gAwIBAgILBAAAAAABFUtaw5QwDQYJKoZIhvcNAQEFBQAwVzELMAkG
A1UEBhMCQkUxGTAXBgNVBAoTEEdsb2JhbFNpZ24gbnYtc2ExEDAOBgNVBAsTB1Jv
b3QgQ0ExGzAZBgNVBAMTEkdsb2JhbFNpZ24gUm9vdCBDQTAeFw05ODA5MDExMjAw
MDBaFw0yODAxMjgxMjAwMDBaMFcxCzAJBgNVBAYTAkJFMRkwFwYDVQQKExBHbG9i
YWxTaWduIG52LXNhMRAwDgYDVQQLEwdSb290IENBMRswGQYDVQQDExJHbG9iYWxT
aWduIFJvb3QgQ0EwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDaDuaZ
jc6j40+Kfvvxi4Mla+pIH/EqsLmVEQS98GPR4mdmzxzdzxtIK+6NiY6arymAZavp
xy0Sy6scTHAHoT0KMM0VjU/43dSMUBUc71DuxC73/OlS8pF94G3VNTCOXkNz8kHp
1Wrjsok6Vjk4bwY8iGlbKk3Fp1S4bInMm/k8yuX9ifUSPJJ4ltbcdG6TRGHRjcdG
snUOhugZitVtbNV4FpWi6cgKOOvyJBNPc1STE4U6G7weNLWLBYy5d4ux2x8gkasJ
U26Qzns3dLlwR5EiUWMWea6xrkEmCMgZK9FGqkjWZCrXgzT/LCrBbBlDSgeF59N8
9iFo7+ryUp9/k5DPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIBBjAPBgNVHRMBAf8E
BTADAQH/MB0GA1UdDgQWBBRge2YaRQ2XyolQL30EzTSo//z9SzANBgkqhkiG9w0B
AQUFAAOCAQEA1nPnfE920I2/7LqivjTFKDK1fPxsnCwrvQmeU79rXqoRSLblCKOz
yj1hTdNGCbM+w6DjY1Ub8rrvrTnhQ7k4o+YviiY776BQVvnGCv04zcQLcFGUl5gE
38NflNUVyRRBnMRddWQVDf9VMOyGj/8N7yy5Y0b2qvzfvGn9LhJIZJrglfCm7ymP
AbEVtQwdpf5pLGkkeB6zpxxxYu7KyJesF12KwvhHhm4qxFYxldBniYUr+WymXUad
DKqC5JlR3XC321Y9YeRq4VzW9v493kHMB65jUr9TU/Qr6cf9tveCX4XSQRjbgbME
HMUfpIBvFSDJ3gyICh3WZlXi/EjJKSZp4A==
-----END CERTIFICATE-----
)EOF";

const unsigned long HTTP_TIMEOUT_MS       = 45000;
const unsigned long HEALTH_TIMEOUT_MS     = 15000;
const unsigned long HEARTBEAT_INTERVAL_MS = 3000;
const unsigned long MAX_INTENT_DURATION_MS = 180000;

// Verified GPIO Pin Mapping (preserved)
#define SS_PIN     5
#define RST_PIN    22
#define BTN_PIN    27
#define LED_GREEN  25
#define LED_RED    26
#define BUZZER_PIN 32

// MIFARE Classic 1K Sector 1 Blocks (preserved from v2)
const byte BLK_NAME    = 4;
const byte BLK_SIZE    = 5;
const byte BLK_PRICE   = 6;
const byte TRAILER_BLK = 7;

const unsigned long SCAN_WINDOW_MS  = 4000;
const unsigned long WRITE_WINDOW_MS = 10000;
const unsigned long DEBOUNCE_MS     = 50;
const unsigned long AUTO_COOLDOWN_MS = 2500;

MFRC522 rfid(SS_PIN, RST_PIN);
MFRC522::MIFARE_Key key;

String lastAutoUid = "";
unsigned long lastAutoScanMs = 0;

// ---------- helpers ----------
void beep(int ms) {
  digitalWrite(BUZZER_PIN, HIGH);
  delay(ms);
  digitalWrite(BUZZER_PIN, LOW);
}

void flash(int pin, int ms) {
  digitalWrite(pin, HIGH);
  delay(ms);
  digitalWrite(pin, LOW);
}

void feedbackRegistered() {
  for (int i = 0; i < 2; i++) {
    digitalWrite(LED_GREEN, HIGH);
    digitalWrite(BUZZER_PIN, HIGH);
    delay(110);
    digitalWrite(LED_GREEN, LOW);
    digitalWrite(BUZZER_PIN, LOW);
    delay(80);
  }
}

void feedbackIdentified() {
  flash(LED_GREEN, 300);
  beep(100);
}

void feedbackConflict() {
  for (int i = 0; i < 2; i++) {
    digitalWrite(LED_RED, HIGH);
    digitalWrite(BUZZER_PIN, HIGH);
    delay(180);
    digitalWrite(LED_RED, LOW);
    digitalWrite(BUZZER_PIN, LOW);
    delay(100);
  }
}

void feedbackNotFound() {
  flash(LED_RED, 400);
  beep(250);
}

void feedbackError() {
  flash(LED_RED, 600);
  beep(400);
}

void connectWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("[WiFi] Connecting to SSID: ");
  Serial.print(WIFI_SSID);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
    delay(300);
    Serial.print(".");
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\n[WiFi] Connected. IP: %s | RSSI: %d dBm\n",
                  WiFi.localIP().toString().c_str(), WiFi.RSSI());
  } else {
    Serial.printf("\n[WiFi] Connection failed (status=%d). Check 2.4 GHz SSID/password.\n",
                  WiFi.status());
  }
}

String uidToString(MFRC522::Uid *uid) {
  String s = "";
  for (byte i = 0; i < uid->size; i++) {
    if (uid->uidByte[i] < 0x10) s += "0";
    s += String(uid->uidByte[i], HEX);
  }
  s.toUpperCase();
  return s;
}

String clean(String s, unsigned int maxLen) {
  s.trim();
  s.replace("\"", "");
  s.replace("\\", "");
  if (s.length() > maxLen) s = s.substring(0, maxLen);
  return s;
}

// ---------- tag memory access (preserved from v2) ----------
bool isClassic() {
  MFRC522::PICC_Type t = rfid.PICC_GetType(rfid.uid.sak);
  return t == MFRC522::PICC_TYPE_MIFARE_1K || t == MFRC522::PICC_TYPE_MIFARE_4K;
}

bool authSector() {
  MFRC522::StatusCode st = rfid.PCD_Authenticate(
    MFRC522::PICC_CMD_MF_AUTH_KEY_A, TRAILER_BLK, &key, &(rfid.uid)
  );
  if (st != MFRC522::STATUS_OK) {
    Serial.print("Auth failed: ");
    Serial.println(rfid.GetStatusCodeName(st));
    return false;
  }
  return true;
}

bool writeText(byte blk, const String& text) {
  if (blk != BLK_NAME && blk != BLK_SIZE && blk != BLK_PRICE) return false;
  byte buf[16];
  memset(buf, 0, 16);
  for (unsigned int i = 0; i < 16 && i < text.length(); i++) buf[i] = (byte)text[i];
  MFRC522::StatusCode st = rfid.MIFARE_Write(blk, buf, 16);
  if (st != MFRC522::STATUS_OK) {
    Serial.print("Write failed: ");
    Serial.println(rfid.GetStatusCodeName(st));
    return false;
  }
  return true;
}

bool readText(byte blk, String& out) {
  byte buf[18];
  byte len = sizeof(buf);
  MFRC522::StatusCode st = rfid.MIFARE_Read(blk, buf, &len);
  if (st != MFRC522::STATUS_OK) return false;
  out = "";
  for (byte i = 0; i < 16 && buf[i] != 0; i++) out += (char)buf[i];
  return true;
}

bool readTagData(String& name, String& size, String& price) {
  if (!isClassic()) return false;
  if (!authSector()) return false;
  return readText(BLK_NAME, name) && readText(BLK_SIZE, size) && readText(BLK_PRICE, price);
}

bool rc522Connected = false;
bool serverConnected = false;
bool scanningEnabled = false;
String activeIntentId = "";
String activeScanMode = "";
unsigned long intentEnabledAtMs = 0;

String extractJsonString(const String& json, const String& key) {
  String needle = "\"" + key + "\":\"";
  int start = json.indexOf(needle);
  if (start < 0) return "";
  start += needle.length();
  int end = json.indexOf("\"", start);
  if (end < 0) return "";
  return json.substring(start, end);
}

void updateScanStateFromJson(const String& resp) {
  bool isActive = (resp.indexOf("\"active\":true") >= 0);
  if (isActive) {
    String nextIntent = extractJsonString(resp, "intentId");
    String nextMode = extractJsonString(resp, "mode");
    if (nextIntent.length() > 0 && (!scanningEnabled || nextIntent != activeIntentId)) {
      scanningEnabled = true;
      activeIntentId = nextIntent;
      activeScanMode = nextMode;
      intentEnabledAtMs = millis();
      Serial.printf("[RFID] Scan ENABLED by dashboard (mode=%s, intent=%s) — Waiting for RFID tag...\n",
                    activeScanMode.c_str(), activeIntentId.c_str());
    }
  } else {
    if (scanningEnabled) {
      Serial.println("[RFID] Scan session ended/cancelled — returning to IDLE.");
    }
    scanningEnabled = false;
    activeIntentId = "";
    activeScanMode = "";
    intentEnabledAtMs = 0;
  }
}

bool checkServerHealth() {
  if (WiFi.status() != WL_CONNECTED) {
    serverConnected = false;
    return false;
  }

  WiFiClientSecure secureClient;
  secureClient.setCACert(ROOT_CA_CERT);
  secureClient.setTimeout(HEALTH_TIMEOUT_MS / 1000);

  HTTPClient http;
  if (!http.begin(secureClient, HEALTH_URL)) {
    serverConnected = false;
    return false;
  }
  http.setTimeout(HEALTH_TIMEOUT_MS);
  int code = http.GET();
  http.end();

  serverConnected = (code == 200);
  return serverConnected;
}

bool sendDeviceHeartbeat() {
  if (WiFi.status() != WL_CONNECTED) {
    serverConnected = false;
    return false;
  }

  WiFiClientSecure secureClient;
  secureClient.setCACert(ROOT_CA_CERT);
  secureClient.setTimeout(HEALTH_TIMEOUT_MS / 1000);

  HTTPClient http;
  if (!http.begin(secureClient, HEARTBEAT_URL)) {
    serverConnected = false;
    return false;
  }
  http.setTimeout(HEALTH_TIMEOUT_MS);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-RFID-API-Key", RFID_API_KEY);

  String payload = "{\"deviceId\":\"" + String(DEVICE_ID) +
                   "\",\"rc522Connected\":" + String(rc522Connected ? "true" : "false") +
                   ",\"rssi\":" + String(WiFi.RSSI()) + "}";
  int code = http.POST(payload);
  String resp = (code > 0) ? http.getString() : "";
  http.end();

  serverConnected = (code == 200);
  if (serverConnected && resp.length() > 0) {
    updateScanStateFromJson(resp);
  } else if (!serverConnected) {
    Serial.printf("[Heartbeat] POST -> HTTP %d (SERVER OFFLINE)\n", code);
  }
  return serverConnected;
}

void printDeviceStatusBanner() {
  bool wifiOk = (WiFi.status() == WL_CONNECTED);
  bool online = rc522Connected && wifiOk && serverConnected;
  Serial.println("=========================================");
  Serial.println("STYLEHUB RFID DEVICE");
  Serial.printf("RC522 STATUS: %s\n", rc522Connected ? "CONNECTED" : "OFFLINE");
  Serial.printf("WIFI STATUS: %s\n", wifiOk ? "CONNECTED" : "OFFLINE");
  Serial.printf("SERVER STATUS: %s\n", serverConnected ? "CONNECTED" : "OFFLINE");
  Serial.printf("DEVICE STATUS: %s\n", online ? "ONLINE" : "OFFLINE");
  Serial.printf("FREE HEAP: %u bytes\n", ESP.getFreeHeap());
  Serial.println("=========================================");
}

bool isTransientHttpError(int code) {
  return (code <= 0 || code == 502 || code == 503 || code == 504);
}

// ---------- StyleHub Backend Communication ----------
void sendUidToStyleHub(const String& uid, const String& trigger, const String& requestId, const String& intentId) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[WiFi] Disconnected — attempting reconnect...");
    connectWiFi();
  }
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("SERVER RESPONSE: 0");
    Serial.println("SCAN RESULT: FAILED (Wi-Fi not connected)");
    serverConnected = false;
    feedbackError();
    return;
  }

  Serial.println("SENDING TO STYLEHUB");

  String body = "{\"uid\":\"" + uid +
                "\",\"deviceId\":\"" + String(DEVICE_ID) +
                "\",\"trigger\":\"" + trigger +
                "\",\"requestId\":\"" + requestId + "\"";
  if (intentId.length() > 0) {
    body += ",\"intentId\":\"" + intentId + "\"";
  }
  body += "}";

  int code = -1;
  String resp = "";
  const int maxAttempts = 2;

  for (int attempt = 1; attempt <= maxAttempts; attempt++) {
    WiFiClientSecure secureClient;
    secureClient.setCACert(ROOT_CA_CERT);
    secureClient.setTimeout(HTTP_TIMEOUT_MS / 1000);

    HTTPClient http;
    Serial.printf("[HTTPS] Attempt %d/%d (req=%s) -> %s\n", attempt, maxAttempts, requestId.c_str(), SERVER_URL);
    if (!http.begin(secureClient, SERVER_URL)) {
      Serial.println("[HTTPS] Failed to initialize HTTPS client (check URL or TLS root CA).");
      continue;
    }

    http.setTimeout(HTTP_TIMEOUT_MS);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-RFID-API-Key", RFID_API_KEY);

    code = http.POST(body);
    resp = (code > 0) ? http.getString() : "";

    if (isTransientHttpError(code)) {
      char tlsErr[128] = {0};
      secureClient.lastError(tlsErr, sizeof(tlsErr));
      Serial.printf("[HTTPS] Transient error: code=%d (%s)\n", code, http.errorToString(code).c_str());
      if (tlsErr[0] != '\0') {
        Serial.printf("[HTTPS] TLS/Certificate error: %s\n", tlsErr);
      } else if (code == HTTPC_ERROR_READ_TIMEOUT) {
        Serial.println("[HTTPS] Request timed out (45s exceeded; Render cold start or slow network).");
      }
      http.end();
      if (attempt < maxAttempts) {
        Serial.println("[HTTPS] Retrying with same requestId in 1s...");
        delay(1000);
      }
      continue;
    }

    http.end();
    break;
  }

  Serial.printf("SERVER RESPONSE: %d\n", code);

  if (code <= 0) {
    serverConnected = false;
    Serial.println("SCAN RESULT: FAILED");
    feedbackError();
    return;
  }

  serverConnected = true;
  if (resp.length() > 0) {
    Serial.println("[HTTP] Response body: " + resp);
  }

  if (code == 200 || code == 201) {
    Serial.println("SCAN RESULT: SUCCESS");
    if (resp.indexOf("\"status\":\"confirmation_pending\"") >= 0) {
      Serial.println("[StyleHub] UID detected — waiting for administrator confirmation in dashboard.");
      feedbackRegistered();
    } else if (resp.indexOf("\"mode\":\"register\"") >= 0) {
      Serial.println("[StyleHub] Product RFID tag registered.");
      feedbackRegistered();
    } else {
      Serial.println("[StyleHub] Product identified.");
      feedbackIdentified();
    }
  } else if (code == 400) {
    Serial.println("SCAN RESULT: FAILED (400 Invalid payload)");
    feedbackError();
  } else if (code == 401 || code == 403) {
    Serial.println("SCAN RESULT: FAILED (401/403 Authentication failed — verify X-RFID-API-Key matches Render RFID_API_KEY)");
    feedbackError();
  } else if (code == 409 && resp.indexOf("NO_ACTIVE_SCAN_INTENT") >= 0) {
    Serial.println("SCAN RESULT: REJECTED (409 Scan intent expired or cancelled — start a new scan from dashboard)");
    feedbackError();
  } else if (code == 409 || resp.indexOf("UID_ALREADY_ASSIGNED") >= 0) {
    Serial.println("SCAN RESULT: FAILED (409 UID already assigned to another product)");
    feedbackConflict();
  } else if (code == 404 && resp.indexOf("\"code\":\"UID_NOT_FOUND\"") >= 0) {
    Serial.println("SCAN RESULT: NOT REGISTERED (404 Unregistered UID logged)");
    feedbackNotFound();
  } else if (code == 404) {
    Serial.println("SCAN RESULT: FAILED (404 Endpoint not found)");
    feedbackError();
  } else if (code >= 500) {
    Serial.printf("SCAN RESULT: FAILED (Server error %d)\n", code);
    feedbackError();
  } else {
    Serial.printf("SCAN RESULT: FAILED (HTTP %d)\n", code);
    feedbackError();
  }
}

void processDetectedCard(const String& trigger) {
  String uid = uidToString(&rfid.uid);
  String requestId = String(DEVICE_ID) + "-" + String(millis()) + "-" + String(esp_random(), HEX);
  String intentToSend = activeIntentId;

  // Stop scanning immediately after detection
  scanningEnabled = false;
  activeIntentId = "";
  activeScanMode = "";
  intentEnabledAtMs = 0;

  Serial.println("RFID CARD DETECTED");
  Serial.println("UID: " + uid);

  String name = "", size = "", price = "";
  bool hasData = readTagData(name, size, price);
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();

  if (hasData && name.length() > 0) {
    Serial.println("[RFID] Local tag blocks: " + name + " | " + size + " | " + price);
  }

  sendUidToStyleHub(uid, trigger, requestId, intentToSend);
}

// ---------- modes ----------
void scanOnce() {
  if (!scanningEnabled || activeIntentId.length() == 0) {
    Serial.println("[RFID] Button ignored: IDLE (start a scan from the StyleHub dashboard first).");
    flash(LED_RED, 150);
    return;
  }
  Serial.println("Button pressed: scanning for tag (4 s)...");
  unsigned long start = millis();
  while (millis() - start < SCAN_WINDOW_MS) {
    if (rfid.PICC_IsNewCardPresent()) {
      Serial.println("[RFID] RFID card detected");
      if (rfid.PICC_ReadCardSerial()) {
        processDetectedCard("button");
        return;
      }
      Serial.println("[RFID] Card detected, but UID read failed (hold card steady on antenna).");
    }
    delay(20);
  }
  Serial.println("No tag found");
  flash(LED_RED, 200);
}

void checkAutoTap() {
  if (!scanningEnabled || activeIntentId.length() == 0) return;
  if (!rfid.PICC_IsNewCardPresent()) return;

  Serial.println("[RFID] RFID card detected");
  if (!rfid.PICC_ReadCardSerial()) {
    Serial.println("[RFID] Card detected, but UID read failed (hold card steady on antenna).");
    return;
  }

  String uid = uidToString(&rfid.uid);
  unsigned long now = millis();
  if (uid == lastAutoUid && (now - lastAutoScanMs) < AUTO_COOLDOWN_MS) {
    rfid.PICC_HaltA();
    rfid.PCD_StopCrypto1();
    return;
  }
  lastAutoUid = uid;
  lastAutoScanMs = now;
  processDetectedCard("auto");
}

void doWrite(const String& name, const String& size, const String& price) {
  Serial.println("Writing: " + name + " | " + size + " | " + price);
  Serial.println("Hold the tag on the reader now (10 s)...");
  digitalWrite(LED_RED, HIGH);
  unsigned long start = millis();
  while (millis() - start < WRITE_WINDOW_MS) {
    if (rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial()) {
      String uid = uidToString(&rfid.uid);
      bool ok = false;
      if (!isClassic()) {
        Serial.println("Unsupported tag type (need MIFARE Classic 1K/4K)");
      } else if (authSector()) {
        ok = writeText(BLK_NAME, name) && writeText(BLK_SIZE, size) && writeText(BLK_PRICE, price);
        if (ok) {
          String n, s, p;
          ok = readText(BLK_NAME, n) && readText(BLK_SIZE, s) && readText(BLK_PRICE, p)
               && n == name && s == size && p == price;
        }
      }
      rfid.PICC_HaltA();
      rfid.PCD_StopCrypto1();
      digitalWrite(LED_RED, LOW);

      if (ok) {
        Serial.println("WRITE OK on tag " + uid);
        flash(LED_GREEN, 400);
        beep(150);
      } else {
        Serial.println("WRITE FAILED");
        flash(LED_RED, 600);
        beep(500);
      }
      return;
    }
    delay(20);
  }
  digitalWrite(LED_RED, LOW);
  Serial.println("Write timed out - no tag detected");
}

void handleSerial() {
  if (!Serial.available()) return;
  String line = Serial.readStringUntil('\n');
  line.trim();
  if (line.length() == 0) return;

  int c1 = line.indexOf(',');
  int c2 = (c1 >= 0) ? line.indexOf(',', c1 + 1) : -1;
  if (c1 < 0 || c2 < 0) {
    Serial.println("Format: Name,Size,Price  example: Green T-Shirt,L,1999");
    return;
  }
  String name  = clean(line.substring(0, c1), 16);
  String size  = clean(line.substring(c1 + 1, c2), 16);
  String price = clean(line.substring(c2 + 1), 16);
  if (name.length() == 0) {
    Serial.println("Name cannot be empty");
    return;
  }
  doWrite(name, size, price);
}

void printResetReason() {
  esp_reset_reason_t reason = esp_reset_reason();
  Serial.printf("[ESP32] Reset reason code: %d", (int)reason);
  if (reason == ESP_RST_BROWNOUT) {
    Serial.println(" (BROWNOUT RESET DETECTED! Use a stronger USB cable/5V supply)");
  } else if (reason == ESP_RST_POWERON) {
    Serial.println(" (Power-on reset)");
  } else if (reason == ESP_RST_SW) {
    Serial.println(" (Software reset)");
  } else if (reason == ESP_RST_WDT || reason == ESP_RST_TASK_WDT || reason == ESP_RST_INT_WDT) {
    Serial.println(" (Watchdog reset)");
  } else {
    Serial.println("");
  }
}

bool initMfrc522() {
  Serial.println("[MFRC522] Starting MFRC522...");
  rfid.PCD_Init();
  delay(50);
  rfid.PCD_SetAntennaGain(rfid.RxGain_max);

  byte rc522Version = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  Serial.printf("[MFRC522] RC522 version: 0x%02X\n", rc522Version);
  if (rc522Version == 0x00 || rc522Version == 0xFF) {
    Serial.println("[MFRC522] Reader communication failure! Check 3.3V power and SPI wiring (SS=5, SCK=18, MOSI=23, MISO=19, RST=22).");
    rc522Connected = false;
    return false;
  }
  Serial.println("[MFRC522] Reader initialized successfully (max antenna gain).");
  rc522Connected = true;
  return true;
}

void setup() {
  Serial.begin(115200);
  delay(300);
  printResetReason();

  pinMode(BTN_PIN, INPUT_PULLUP);
  pinMode(LED_GREEN, OUTPUT);
  pinMode(LED_RED, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);

  for (byte i = 0; i < 6; i++) key.keyByte[i] = 0xFF;

  SPI.begin(18, 19, 23, SS_PIN);
  initMfrc522();

  connectWiFi();

  // Re-verify RC522 after Wi-Fi TX startup surge; re-init if needed
  byte postWifiVer = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  if (postWifiVer == 0x00 || postWifiVer == 0xFF) {
    Serial.println("[MFRC522] Reader communication failure after Wi-Fi init — attempting re-initialization...");
    initMfrc522();
  } else {
    rfid.PCD_SetAntennaGain(rfid.RxGain_max);
    rc522Connected = true;
    Serial.printf("[MFRC522] Post-WiFi check OK (RC522 version: 0x%02X)\n", postWifiVer);
  }

  checkServerHealth();
  printDeviceStatusBanner();

  flash(LED_GREEN, 150);
  Serial.println("Ready (StyleHub ESP32 + RC522).");
  Serial.println(" - State: IDLE (press Start Scan in StyleHub dashboard to enable RFID scanning).");
  Serial.println(" - Or type Name,Size,Price here and press Enter to write a tag.");
}

void loop() {
  handleSerial();

  static bool lastState = HIGH;
  static unsigned long lastChange = 0;
  bool state = digitalRead(BTN_PIN);
  if (state != lastState && millis() - lastChange > DEBOUNCE_MS) {
    lastChange = millis();
    lastState = state;
    if (state == LOW) scanOnce();
  }

  static unsigned long lastWifiRetryMs = 0;
  if (WiFi.status() != WL_CONNECTED && millis() - lastWifiRetryMs >= 15000) {
    lastWifiRetryMs = millis();
    Serial.println("[WiFi] Reconnecting in background...");
    connectWiFi();
  }

  static unsigned long lastHeartbeatMs = 0;
  if (millis() - lastHeartbeatMs >= HEARTBEAT_INTERVAL_MS) {
    lastHeartbeatMs = millis();
    byte ver = rfid.PCD_ReadRegister(MFRC522::VersionReg);
    if (ver == 0x00 || ver == 0xFF) {
      rc522Connected = false;
      Serial.println("[MFRC522] Reader communication failure — attempting re-init...");
      initMfrc522();
    } else {
      rc522Connected = true;
    }
    sendDeviceHeartbeat();
    if (scanningEnabled && intentEnabledAtMs > 0 && (millis() - intentEnabledAtMs >= MAX_INTENT_DURATION_MS)) {
      Serial.println("[RFID] Local scan intent safety timeout reached — returning to IDLE.");
      scanningEnabled = false;
      activeIntentId = "";
      activeScanMode = "";
      intentEnabledAtMs = 0;
    }
    if (scanningEnabled) {
      Serial.println("[RFID] State: SCANNING — Waiting for RFID card...");
    }
  }

  checkAutoTap();
  delay(10);
}
