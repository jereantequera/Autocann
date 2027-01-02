/*
 * Autocann - nodo de sensores interior (ESP32)
 *
 * Lee sus sensores (DHT22 o SHT30/SHT31, ver SENSORS) y postea cada uno por separado a /api/sensor/indoor con su
 * propio sensor_id. El que manda es el primario; el testigo no controla nada,
 * existe para que el detector de deriva pueda agarrar al primario informando
 * un numero plausible y equivocado.
 *
 * ADEMAS REPORTA SU PROPIO ESTADO a /api/node/log: contadores por sensor y las
 * ultimas lineas que imprimio. El puerto serie dice exactamente que esta mal
 * -una lectura fallida, un POST que volvio 400, el WiFi que se cayo- y nadie lo
 * puede ver, porque leerlo significa entrar a la carpa con una notebook y
 * desenchufar el nodo de su fuente para enchufarlo al USB, lo que lo reinicia y
 * borra justo el estado que se queria mirar. Asi que el nodo manda el log solo
 * y se lee desde el navegador, en Sistema.
 *
 * CABLEADO (por sensor, breakout de 3 pines marcado "+ out -"):
 *
 *     +    -> 3V3   del ESP32   <-- NUNCA 5 V
 *     out  -> GPIO  (32 y 33)
 *     -    -> GND
 *
 * El breakout trae el pull-up a VCC a bordo. Alimentandolo con 5 V la linea de
 * datos queda en reposo a 5 V, y los GPIO del ESP32 no son tolerantes a 5 V.
 * Verificar con el tester: entre "+" y "out" tiene que haber unos 10 k.
 *
 * OPCIONAL, Y RECOMENDADO: el "+" de cada sensor a un GPIO en vez del 3V3
 * (powerPin en SENSORS; 25 para 'a', 26 para 'b'). Un DHT22 consume ~1,5 mA,
 * que un GPIO da de sobra, y asi el nodo le puede cortar la energia.
 *
 * Es lo unico que destraba un DHT22 trabado. Del 2026-11-26 al 2026-11-29 los
 * dos estuvieron tres dias sin leer, con el nodo sano y conectado, y volvieron
 * a la primera cuando alguien desenchufo el nodo: no estaban rotos, estaban
 * colgados. Con el "+" en el 3V3 ningun firmware los puede reiniciar, porque
 * reiniciar el ESP32 no apaga el 3V3.
 *
 * GPIO 32 y 33 no son pines de strapping y no tienen glitch de arranque.
 * Evitar 0, 2, 5, 12, 15 (strapping), 1 y 3 (consola USB), 6-11 (flash) y
 * 34-39 (solo entrada).
 *
 * SHT30 / SHT31 (I2C), CABLEADO:
 *
 *     VIN/VCC -> 3V3   SDA -> GPIO 21   SCL -> GPIO 22   GND -> GND
 *     ADDR a GND = 0x44 (lo habitual), ADDR a VCC = 0x45
 *
 * I2C es un bus de placa, no de cable: la otra vez (BME280 en la Raspberry,
 * 2025) no anduvo por el largo de los cables. Con el SHT31 lo que funciona es
 * que el ESP32 este cerca del sensor, idealmente a menos de 50 cm, con SDA y
 * SCL cada uno trenzado con un GND y lejos de los cables de 220 V. El bus va
 * a 50 kHz (I2C_HZ) en vez de 100 para tolerar mas capacidad de cable. Si el
 * breakout trae pull-ups de 10 k y el cable es largo, unos 4,7 k o 2,2 k
 * adicionales de SDA y SCL a 3V3 ayudan. El driver no usa libreria: lee en
 * modo single shot sin clock stretching y chequea el CRC de cada valor, asi
 * que un bit corrido por ruido se descarta en vez de postearse.
 *
 * Librerias: "DHT sensor library" de Adafruit (+ "Adafruit Unified Sensor").
 * El SHT3x solo usa Wire, que viene con el core del ESP32.
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <DHT.h>
#include <Wire.h>
#include <esp_system.h>
#include <stdarg.h>

// WIFI_SSID, WIFI_PASSWORD y API_URL viven aca. El archivo esta en .gitignore
// para que la contrasena de la red no termine en el repositorio; se arranca
// copiando secrets.h.example.
#include "secrets.h"

// --------------------------------------------------------------------------
// Configuracion
// --------------------------------------------------------------------------

// Se muestra en el panel de Sistema. Subilo cuando cambies este archivo: es la
// unica forma de saber, mirando la web, si el nodo tiene grabado lo ultimo.
#define FW_VERSION "2027.01.01"

// Con que nombre se identifica este nodo ante la Raspberry. Mismas reglas que
// un sensor_id: minusculas, digitos, '_' y '-', hasta 16 caracteres.
#define NODE_NAME "sensores"

// Los ids tienen que coincidir con AUTOCANN_INDOOR_PRIMARY,
// AUTOCANN_INDOOR_WITNESS y AUTOCANN_INDOOR_OBSERVERS del lado de la Raspberry.
//
// En esta carpa 'b' esta ENCIMA de la lampara a proposito, para saber la
// temperatura ahi arriba, asi que va como OBSERVADOR y no como testigo: su
// offset contra 'a' se mueve con el fotoperiodo, de modo que el detector de
// deriva mediria la luz y no la salud del sensor. La instalacion queda SIN
// deteccion de deriva hasta que haya un tercer DHT22 al lado de 'a'.
enum SensorKind : uint8_t { KIND_DHT22, KIND_SHT3X };

struct SensorSpec {
  const char *id;
  SensorKind kind;
  uint8_t pin;       // DHT22: el GPIO de datos. SHT3x: la direccion I2C (0x44 o 0x45)
  int8_t powerPin;   // el GPIO que alimenta su "+", o -1 si va al 3V3
};

// Con -1 el nodo no puede cortarle la energia a ese sensor: cuando se traba,
// solo prueba reinicializar la linea de datos (o el bus I2C). Al pasar el "+"
// a un GPIO, poner aca el numero (25 y 26 estan libres en esta placa).
static SensorSpec SENSORS[] = {
  { "a", KIND_DHT22, 32, -1 },   // primario: el que decide
  { "b", KIND_DHT22, 33, -1 },   // observador: se lee y se muestra, no cruza con nadie
};

// CUANDO LLEGUE EL SHT31, lo recomendado es que pase a ser el primario, a la
// sombra y a la altura de las plantas, y que el DHT22 que hoy es 'a' quede al
// lado como testigo 'c': dos sensores en el mismo aire es lo que devuelve la
// deteccion de deriva que la carpa no tiene desde octubre. Queda asi:
//
//   { "a", KIND_SHT3X, 0x44, -1 },  // primario: SHT31 por I2C (GPIO 21/22)
//   { "b", KIND_DHT22, 33, -1 },    // observador: arriba de la lampara
//   { "c", KIND_DHT22, 32, -1 },    // testigo: el DHT22 viejo, al lado de 'a'
//
// y del lado de la Raspberry AUTOCANN_INDOOR_WITNESS=c (start_services.sh).

// El bus I2C del SHT3x. 21 y 22 son SDA y SCL por defecto en la NodeMCU-32S y
// estan libres en esta placa.
static const uint8_t I2C_SDA = 21;
static const uint8_t I2C_SCL = 22;
static const uint32_t I2C_HZ = 50000;
static const size_t SENSOR_COUNT = sizeof(SENSORS) / sizeof(SENSORS[0]);

// El lazo de control descarta datos de mas de 60 s (ESP32_MAX_AGE_SECONDS), asi
// que 10 s deja margen de sobra para un par de ciclos perdidos sin que el
// failsafe se dispare.
static const unsigned long POST_INTERVAL_MS = 10000;

// El DHT22 no se puede leer mas rapido que cada 2 s. Los dos se leen uno
// despues del otro con esta pausa en el medio.
static const unsigned long DHT_SETTLE_MS = 2200;

static const unsigned long WIFI_RETRY_MS = 500;
static const int WIFI_MAX_RETRIES = 40;   // ~20 s

// Cada cuanto se reporta el estado. El backend da por mudo al nodo a los 100 s
// (NODE_MAX_AGE_SECONDS), asi que esto deja perder dos reportes seguidos antes
// de que la web diga "sin contacto".
static const unsigned long REPORT_INTERVAL_MS = 30000;

// Un latido con las ultimas lecturas, para que el log no quede en blanco
// cuando todo anda bien. Cada 5 minutos: el log guarda 300 lineas, asi que un
// dia entero de latidos sigue entrando junto con los eventos.
static const unsigned long HEARTBEAT_MS = 300000;

// Fallas seguidas a partir de las cuales un sensor se da por trabado y se lo
// intenta destrabar: diez son unos dos minutos, mucho mas que la falla suelta
// normal de un DHT22. Despues se reintenta cada RECOVER_EVERY_FAILS (~30 min),
// para no tener el sensor apagado mas tiempo que prendido.
static const uint32_t STUCK_AFTER_FAILS = 10;
static const uint32_t RECOVER_EVERY_FAILS = 150;

// Cuanto queda sin energia y cuanto tarda en estar listo al volver: el DHT22
// pide ~1 s despues de alimentarlo antes de la primera lectura.
static const unsigned long DHT_POWER_OFF_MS = 2000;
static const unsigned long DHT_POWER_ON_MS = 1500;

// --------------------------------------------------------------------------
// Log propio
// --------------------------------------------------------------------------
//
// Cola circular en RAM. Lo que se encola es lo que vale la pena conservar
// -fallas, recuperaciones, arranques, un latido cada tanto-, no la lectura de
// cada ciclo: esa se imprime al serie igual, pero encolarla llenaria la cola de
// numeros normales y tiraria afuera justo la linea que explica la falla.
//
// Si el reporte no se puede mandar, las lineas quedan encoladas y se van con el
// proximo. Por eso una caida de WiFi se puede leer despues: las lineas que la
// cuentan sobreviven a la caida que impidio mandarlas.

static const size_t LOG_CAPACITY = 24;
static const size_t LOG_TEXT_MAX = 120;

struct LogLine {
  unsigned long ms;
  const char *level;
  char text[LOG_TEXT_MAX];
};

static LogLine logBuffer[LOG_CAPACITY];
static size_t logHead = 0;      // la mas vieja sin mandar
static size_t logCount = 0;
static uint32_t logDropped = 0; // lineas que se perdieron por cola llena

static void nodeLogf(const char *level, const char *fmt, ...) {
  char text[LOG_TEXT_MAX];
  va_list args;
  va_start(args, fmt);
  vsnprintf(text, sizeof(text), fmt, args);
  va_end(args);

  Serial.println(text);

  if (logCount == LOG_CAPACITY) {
    // Se tira la mas vieja, no la nueva: si el nodo esta sin conexion hace
    // rato, lo ultimo que paso explica mejor el estado actual que lo primero.
    logHead = (logHead + 1) % LOG_CAPACITY;
    logCount--;
    logDropped++;
  }

  LogLine &line = logBuffer[(logHead + logCount) % LOG_CAPACITY];
  line.ms = millis();
  line.level = level;
  strncpy(line.text, text, LOG_TEXT_MAX - 1);
  line.text[LOG_TEXT_MAX - 1] = '\0';
  logCount++;
}

/* Escapa lo que va adentro de un string JSON. */
static void appendJsonString(String &out, const char *text) {
  out += '"';
  for (const char *p = text; *p; p++) {
    char c = *p;
    if (c == '"' || c == '\\') {
      out += '\\';
      out += c;
    } else if (c == '\n' || c == '\r' || c == '\t') {
      out += ' ';
    } else if ((unsigned char)c < 0x20) {
      // Un caracter de control crudo invalida el JSON entero y con el se
      // pierde el reporte completo, no solo esa linea.
      out += ' ';
    } else {
      out += c;
    }
  }
  out += '"';
}

// --------------------------------------------------------------------------
// Estado por sensor
// --------------------------------------------------------------------------

struct SensorStats {
  uint32_t readsOk;
  uint32_t readsFailed;
  uint32_t consecutiveFailed;
  uint32_t postsOk;
  uint32_t postsFailed;
  int lastStatus;          // ultimo codigo HTTP, 0 si nunca se posteo
  float lastTemperature;
  float lastHumidity;
  bool hasReading;
  unsigned long lastOkMs;  // millis() de la ultima lectura buena
  uint32_t recoveries;     // veces que se lo intento destrabar
};

static DHT *dhts[SENSOR_COUNT];   // nullptr para los que no son DHT22
static SensorStats stats[SENSOR_COUNT];

static uint32_t wifiReconnects = 0;
static bool wifiWasConnected = false;
static unsigned long lastReport = 0;
static unsigned long lastHeartbeat = 0;
static bool reportFailing = false;

static const char *resetReasonName() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON:  return "encendido";
    case ESP_RST_EXT:      return "reset externo";
    case ESP_RST_SW:       return "reinicio por software";
    case ESP_RST_PANIC:    return "panic";
    case ESP_RST_INT_WDT:  return "watchdog de interrupcion";
    case ESP_RST_TASK_WDT: return "watchdog de tarea";
    case ESP_RST_WDT:      return "watchdog";
    case ESP_RST_BROWNOUT: return "brownout (cayo la alimentacion)";
    case ESP_RST_SDIO:     return "sdio";
    default:               return "desconocido";
  }
}

// --------------------------------------------------------------------------
// Red
// --------------------------------------------------------------------------

/*
 * La base del backend, sacada de API_URL.
 *
 * Asi secrets.h sigue teniendo un solo valor que tocar y los nodos ya grabados
 * no necesitan un secrets.h nuevo para empezar a reportar.
 */
static String apiBase() {
  String url(API_URL);
  int at = url.indexOf("/api/");
  if (at > 0) {
    url.remove(at);
  }
  return url;
}

static void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) {
    wifiWasConnected = true;
    return;
  }

  if (wifiWasConnected) {
    wifiReconnects++;
    nodeLogf("warn", "WiFi: se cayo la conexion, reconectando");
    wifiWasConnected = false;
  }

  Serial.printf("WiFi: conectando a %s", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  for (int i = 0; i < WIFI_MAX_RETRIES && WiFi.status() != WL_CONNECTED; i++) {
    delay(WIFI_RETRY_MS);
    Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    wifiWasConnected = true;
    nodeLogf("info", "WiFi conectado, ip %s, senal %d dBm",
             WiFi.localIP().toString().c_str(), WiFi.RSSI());
  } else {
    // No se reinicia ni se bloquea: el failsafe por dato viejo de la Raspberry
    // ya cubre el silencio, y el proximo ciclo vuelve a intentar.
    nodeLogf("error", "WiFi: sin conexion, reintento en el proximo ciclo");
  }
}

/* Postea una lectura. Devuelve true si el backend la acepto. */
static bool postReading(size_t index, float temperature, float humidity) {
  SensorStats &s = stats[index];
  const char *sensorId = SENSORS[index].id;

  if (WiFi.status() != WL_CONNECTED) {
    s.postsFailed++;
    return false;
  }

  char payload[128];
  snprintf(payload, sizeof(payload),
           "{\"temperature\":%.2f,\"humidity\":%.2f,\"sensor_id\":\"%s\"}",
           temperature, humidity, sensorId);

  HTTPClient http;
  http.setConnectTimeout(3000);
  http.setTimeout(3000);
  http.begin(API_URL);
  http.addHeader("Content-Type", "application/json");

  int status = http.POST(payload);
  bool wasFailing = s.lastStatus != 0 && s.lastStatus != 200;
  s.lastStatus = status;

  if (status != 200) {
    s.postsFailed++;
    // El cuerpo trae el motivo cuando el backend rechaza el dato (un id que no
    // existe, un rango imposible), que es lo que hace falta para arreglarlo.
    String body = status > 0 ? http.getString() : String();
    body.replace("\n", " ");
    nodeLogf("error", "sensor %s: el POST volvio %d %s", sensorId, status,
             status > 0 ? body.substring(0, 60).c_str()
                        : http.errorToString(status).c_str());
  } else {
    s.postsOk++;
    if (wasFailing) {
      nodeLogf("info", "sensor %s: el backend vuelve a aceptar las lecturas", sensorId);
    }
  }

  http.end();
  return status == 200;
}

/*
 * Manda el reporte propio. Las lineas se descartan solo si el backend las tomo.
 *
 * El reporte es lo que hace visible al nodo, asi que su propia falla tambien
 * tiene que quedar en el log; pero logueada una sola vez por racha, o el nodo
 * se llenaria la cola contandose a si mismo que no puede vaciar la cola.
 */
static void sendReport() {
  if (WiFi.status() != WL_CONNECTED) return;

  String body;
  body.reserve(512 + logCount * (LOG_TEXT_MAX + 48));
  body += "{\"node\":\"" NODE_NAME "\",\"firmware\":\"" FW_VERSION "\"";
  body += ",\"uptime_ms\":" + String(millis());
  body += ",\"ip\":\"" + WiFi.localIP().toString() + "\"";
  body += ",\"rssi\":" + String(WiFi.RSSI());
  body += ",\"free_heap\":" + String((uint32_t)ESP.getFreeHeap());
  body += ",\"wifi_reconnects\":" + String(wifiReconnects);
  body += ",\"boot_reason\":";
  appendJsonString(body, resetReasonName());

  body += ",\"sensors\":[";
  for (size_t i = 0; i < SENSOR_COUNT; i++) {
    if (i) body += ',';
    body += "{\"id\":\"" + String(SENSORS[i].id) + "\"";
    body += ",\"kind\":\"" + String(SENSORS[i].kind == KIND_SHT3X ? "sht3x" : "dht22") + "\"";
    body += ",\"pin\":" + String(SENSORS[i].kind == KIND_SHT3X ? I2C_SDA : SENSORS[i].pin);
    if (SENSORS[i].kind == KIND_SHT3X) body += ",\"addr\":" + String(SENSORS[i].pin);
    body += ",\"reads_ok\":" + String(stats[i].readsOk);
    body += ",\"reads_failed\":" + String(stats[i].readsFailed);
    body += ",\"consecutive_failed\":" + String(stats[i].consecutiveFailed);
    body += ",\"recoveries\":" + String(stats[i].recoveries);
    body += ",\"posts_ok\":" + String(stats[i].postsOk);
    body += ",\"posts_failed\":" + String(stats[i].postsFailed);
    body += ",\"last_status\":" + String(stats[i].lastStatus);
    body += '}';
  }
  body += "],\"lines\":[";

  size_t sending = logCount;
  for (size_t i = 0; i < sending; i++) {
    const LogLine &line = logBuffer[(logHead + i) % LOG_CAPACITY];
    if (i) body += ',';
    body += "{\"ms\":" + String(line.ms) + ",\"level\":\"" + line.level + "\",\"text\":";
    appendJsonString(body, line.text);
    body += '}';
  }
  body += "]}";

  HTTPClient http;
  http.setConnectTimeout(3000);
  http.setTimeout(3000);
  http.begin(apiBase() + "/api/node/log");
  http.addHeader("Content-Type", "application/json");
  int status = http.POST(body);
  http.end();

  if (status == 200) {
    // Solo las que se mandaron: lo que se encolo mientras tanto se va en el
    // proximo reporte en vez de perderse.
    logHead = (logHead + sending) % LOG_CAPACITY;
    logCount -= sending;
    if (logDropped > 0) {
      uint32_t dropped = logDropped;
      logDropped = 0;
      nodeLogf("warn", "se perdieron %lu lineas de log mientras no habia contacto",
               (unsigned long)dropped);
    }
    if (reportFailing) {
      reportFailing = false;
      nodeLogf("info", "el reporte de estado vuelve a llegar");
    }
  } else if (!reportFailing) {
    reportFailing = true;
    nodeLogf("warn", "no se pudo mandar el reporte de estado (HTTP %d)", status);
  }
}

// --------------------------------------------------------------------------
// SHT30 / SHT31 por I2C
// --------------------------------------------------------------------------

static bool anySht3x() {
  for (size_t i = 0; i < SENSOR_COUNT; i++) {
    if (SENSORS[i].kind == KIND_SHT3X) return true;
  }
  return false;
}

static void i2cBegin() {
  Wire.begin(I2C_SDA, I2C_SCL, I2C_HZ);
  // Sin esto una transaccion colgada espera un segundo entero por defecto.
  Wire.setTimeOut(50);
}

/*
 * Libera un bus trabado: si un sensor quedo a mitad de un byte sosteniendo
 * SDA en bajo, nueve pulsos de reloj lo terminan de sacar y un STOP lo suelta.
 * Es el procedimiento estandar de I2C y no necesita cortar la energia.
 */
static void i2cRecover() {
  Wire.end();
  pinMode(I2C_SDA, INPUT_PULLUP);
  pinMode(I2C_SCL, OUTPUT_OPEN_DRAIN);
  digitalWrite(I2C_SCL, HIGH);
  for (int i = 0; i < 9 && digitalRead(I2C_SDA) == LOW; i++) {
    digitalWrite(I2C_SCL, LOW);
    delayMicroseconds(20);
    digitalWrite(I2C_SCL, HIGH);
    delayMicroseconds(20);
  }
  pinMode(I2C_SDA, OUTPUT_OPEN_DRAIN);
  digitalWrite(I2C_SDA, LOW);
  delayMicroseconds(20);
  digitalWrite(I2C_SDA, HIGH);
  delayMicroseconds(20);
  i2cBegin();
}

/* El CRC-8 del SHT3x: polinomio 0x31, arranca en 0xFF. */
static uint8_t sht3xCrc(const uint8_t *data, size_t len) {
  uint8_t crc = 0xFF;
  for (size_t i = 0; i < len; i++) {
    crc ^= data[i];
    for (int bit = 0; bit < 8; bit++) {
      crc = (crc & 0x80) ? (uint8_t)((crc << 1) ^ 0x31) : (uint8_t)(crc << 1);
    }
  }
  return crc;
}

static bool sht3xCommand(uint8_t addr, uint16_t command) {
  Wire.beginTransmission(addr);
  Wire.write((uint8_t)(command >> 8));
  Wire.write((uint8_t)(command & 0xFF));
  return Wire.endTransmission() == 0;
}

static void sht3xSoftReset(uint8_t addr) {
  sht3xCommand(addr, 0x30A2);
  delay(5);
}

/*
 * Una medicion single shot, alta repetibilidad, sin clock stretching (0x2400):
 * el sensor mide ~15 ms y despues entrega 6 bytes, temperatura y humedad con
 * su CRC cada una. Cualquier byte que no cierre descarta la lectura entera.
 */
static bool sht3xRead(uint8_t addr, float &temperature, float &humidity) {
  if (!sht3xCommand(addr, 0x2400)) return false;
  delay(20);
  uint8_t got = Wire.requestFrom(addr, (uint8_t)6);
  if (got != 6) {
    while (Wire.available()) Wire.read();
    return false;
  }
  uint8_t d[6];
  for (int i = 0; i < 6; i++) d[i] = Wire.read();
  if (sht3xCrc(d, 2) != d[2] || sht3xCrc(d + 3, 2) != d[5]) return false;

  uint16_t rawT = ((uint16_t)d[0] << 8) | d[1];
  uint16_t rawH = ((uint16_t)d[3] << 8) | d[4];
  temperature = -45.0f + 175.0f * (float)rawT / 65535.0f;
  humidity = 100.0f * (float)rawH / 65535.0f;
  return true;
}

/* Lee un sensor, del tipo que sea. false si la lectura no sirve. */
static bool readSensor(size_t i, float &temperature, float &humidity) {
  if (SENSORS[i].kind == KIND_SHT3X) {
    return sht3xRead(SENSORS[i].pin, temperature, humidity);
  }
  humidity = dhts[i]->readHumidity();
  temperature = dhts[i]->readTemperature();
  return !isnan(humidity) && !isnan(temperature);
}

static void describeSensor(size_t i, char *out, size_t size) {
  if (SENSORS[i].kind == KIND_SHT3X) {
    snprintf(out, size, "SHT3x 0x%02X", SENSORS[i].pin);
  } else {
    snprintf(out, size, "GPIO %u", SENSORS[i].pin);
  }
}

// --------------------------------------------------------------------------

/*
 * Intenta destrabar un sensor que dejo de leer.
 *
 * Con powerPin le corta la energia, y la linea de datos tambien va a 0 V
 * mientras tanto: si quedara en alto, el pull-up del breakout lo alimentaria
 * por ahi y el corte no serviria de nada. Sin powerPin solo se reinicializa la
 * linea, que destraba un bus colgado pero no un sensor colgado.
 */
static void recoverSensor(size_t i) {
  SensorStats &s = stats[i];
  s.recoveries++;
  int8_t power = SENSORS[i].powerPin;
  bool sht = SENSORS[i].kind == KIND_SHT3X;
  if (power >= 0) {
    if (sht) {
      // Las dos lineas del bus a 0 V, por la misma razon que la de datos del
      // DHT22: por los pull-ups el sensor se alimentaria desde ahi.
      Wire.end();
      pinMode(I2C_SDA, OUTPUT);
      pinMode(I2C_SCL, OUTPUT);
      digitalWrite(I2C_SDA, LOW);
      digitalWrite(I2C_SCL, LOW);
    } else {
      pinMode(SENSORS[i].pin, OUTPUT);
      digitalWrite(SENSORS[i].pin, LOW);
    }
    digitalWrite(power, LOW);
    delay(DHT_POWER_OFF_MS);
    digitalWrite(power, HIGH);
    delay(DHT_POWER_ON_MS);
  }
  if (sht) {
    i2cRecover();
    sht3xSoftReset(SENSORS[i].pin);
  } else {
    dhts[i]->begin();
  }
  char where[24];
  describeSensor(i, where, sizeof(where));
  nodeLogf("error", "sensor %s (%s): %lu fallas seguidas, %s (intento %lu)",
           SENSORS[i].id, where, (unsigned long)s.consecutiveFailed,
           power >= 0 ? "le corto la energia"
                      : (sht ? "libero el bus I2C y lo reseteo" : "reinicio la linea (sin powerPin no le puedo cortar la energia)"),
           (unsigned long)s.recoveries);
}

void setup() {
  Serial.begin(115200);
  delay(100);
  Serial.println("\nAutocann - nodo de sensores " FW_VERSION);

  bool powered = false;
  for (size_t i = 0; i < SENSOR_COUNT; i++) {
    if (SENSORS[i].powerPin >= 0) {
      pinMode(SENSORS[i].powerPin, OUTPUT);
      digitalWrite(SENSORS[i].powerPin, HIGH);
      powered = true;
    }
  }
  if (powered) delay(DHT_POWER_ON_MS);

  if (anySht3x()) i2cBegin();

  for (size_t i = 0; i < SENSOR_COUNT; i++) {
    dhts[i] = nullptr;
    if (SENSORS[i].kind == KIND_DHT22) {
      dhts[i] = new DHT(SENSORS[i].pin, DHT22);
      dhts[i]->begin();
    } else {
      sht3xSoftReset(SENSORS[i].pin);
    }
    stats[i] = SensorStats();
    stats[i].lastStatus = 0;
    stats[i].hasReading = false;
    char where[24];
    describeSensor(i, where, sizeof(where));
    Serial.printf("sensor %s en %s\n", SENSORS[i].id, where);
  }

  // Primera linea del log de cada arranque. Un nodo que se reinicia solo cada
  // tantas horas no deja ningun otro rastro, y el motivo distingue un corte de
  // luz de un brownout de la fuente, que se arreglan de maneras distintas.
  nodeLogf("info", "arranque " FW_VERSION ", motivo: %s", resetReasonName());

  connectWifi();
  lastReport = millis();
  lastHeartbeat = millis();
}

void loop() {
  connectWifi();

  for (size_t i = 0; i < SENSOR_COUNT; i++) {
    SensorStats &s = stats[i];
    float humidity = NAN;
    float temperature = NAN;

    if (!readSensor(i, temperature, humidity)) {
      // Una lectura fallida se saltea en silencio hacia la Raspberry. Postear
      // un valor inventado seria peor que no postear nada: el lazo tiene
      // failsafe por dato viejo, pero ninguno por dato falso. Lo que no se
      // saltea es contarla: una falla cada tanto es normal en un DHT22, y una
      // racha es un cable flojo (o, en I2C, un cable demasiado largo).
      s.readsFailed++;
      s.consecutiveFailed++;
      Serial.printf("sensor %s: lectura fallida\n", SENSORS[i].id);
      if (s.consecutiveFailed == 3) {
        char where[24];
        describeSensor(i, where, sizeof(where));
        nodeLogf("error", "sensor %s (%s): 3 lecturas fallidas seguidas",
                 SENSORS[i].id, where);
      }
      if (s.consecutiveFailed == STUCK_AFTER_FAILS ||
          (s.consecutiveFailed > STUCK_AFTER_FAILS &&
           (s.consecutiveFailed - STUCK_AFTER_FAILS) % RECOVER_EVERY_FAILS == 0)) {
        recoverSensor(i);
      }
    } else {
      if (s.consecutiveFailed >= 3) {
        nodeLogf("info", "sensor %s: volvio a leer despues de %lu fallas",
                 SENSORS[i].id, (unsigned long)s.consecutiveFailed);
      }
      s.readsOk++;
      s.consecutiveFailed = 0;
      s.lastTemperature = temperature;
      s.lastHumidity = humidity;
      s.hasReading = true;
      s.lastOkMs = millis();
      Serial.printf("sensor %s: %.1f C, %.1f %%\n", SENSORS[i].id, temperature, humidity);
      postReading(i, temperature, humidity);
    }

    // La pausa es entre dos DHT22 seguidos; un SHT3x no la necesita.
    if (i + 1 < SENSOR_COUNT && SENSORS[i].kind == KIND_DHT22 &&
        SENSORS[i + 1].kind == KIND_DHT22) {
      delay(DHT_SETTLE_MS);
    }
  }

  if (millis() - lastHeartbeat >= HEARTBEAT_MS) {
    lastHeartbeat = millis();
    String beat;
    for (size_t i = 0; i < SENSOR_COUNT; i++) {
      if (i) beat += " · ";
      beat += String(SENSORS[i].id) + ": ";
      // La ultima lectura buena se muestra como tal: del 26 al 29/11 este latido
      // repitio "a: 24.6 C 69.4 %" durante tres dias con el sensor sin leer.
      const SensorStats &s = stats[i];
      String last = String(s.lastTemperature, 1) + " C " + String(s.lastHumidity, 1) + " %";
      if (!s.hasReading) {
        beat += "sin lectura";
      } else if (s.consecutiveFailed > 0) {
        beat += "sin lectura hace " + String((millis() - s.lastOkMs) / 60000) +
                " min (ultima " + last + ")";
      } else {
        beat += last;
      }
    }
    nodeLogf("info", "%s (senal %d dBm)", beat.c_str(), WiFi.RSSI());
  }

  if (millis() - lastReport >= REPORT_INTERVAL_MS) {
    lastReport = millis();
    sendReport();
  }

  delay(POST_INTERVAL_MS);
}
