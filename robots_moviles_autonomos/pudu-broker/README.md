# PUDU Broker

Broker MQTT (Mosquitto) para que los robots PUDU T300 y los portátiles del aula hablen por VDA 5050.
Está pensado para instalarse **en otro equipo** y que los compañeros se conecten a él.

Guía técnica del protocolo: `../pudu-screen-bridge/files/VDA5050_CONEXION.md`.

## Opción 1: el `.exe` (la más fácil, para el profesor)

1. Copia `dist/PuduBroker.exe` al equipo que hará de servidor. No hay que instalar nada: Mosquitto va dentro.
2. Doble clic. Windows pide permisos de administrador (para abrir el puerto 1883 en el firewall).
3. Pulsa **Iniciar broker**. La ventana muestra la IP del equipo y quién se conecta.
4. Cada compañero pone esa IP en su robot (`mqtt_host`) y en su `config.ini` (`[mqtt] host = IP`).

El `.exe` no se sube a git (está en `.gitignore`). Se genera con `construir_exe.bat`, en un PC que
tenga Python y Mosquitto instalados (`scripts/instalar.bat`).

## Opción 2: scripts (Windows)

```bat
scripts\instalar.bat      :: como administrador: instala Mosquitto y abre el firewall
scripts\ver_ip.bat        :: la IP que tienen que usar los compañeros
scripts\arrancar.bat      :: arranca el broker (Ctrl+C para parar)
scripts\probar.bat IP     :: prueba de ida y vuelta
```

## Opción 3: Docker o Linux

```bash
docker compose up -d                   # Docker
sudo scripts/instalar.sh && scripts/arrancar.sh   # Linux (Debian/Ubuntu)
```

## Datos del robot

| Dato | Valor |
|---|---|
| IP del robot | `10.10.70.240` (**fija**, ya viene puesta en la ventana; se puede editar) |
| Puerto ADB | `5555` |
| Wi-Fi | `WiFi-Talleres0_1-3` |
| Topics VDA | `VDA/V2.0.0/T300/001/robot/...` |

## Cómo se conectan los compañeros

1. Mismo Wi-Fi o red que el equipo del broker (comprobar con ping).
2. En el robot, `mqtt_host` de `/sdcard/pudu/vda/config.ini` = IP del broker. Se hace con el puente:
   `run.bat` lo cambia solo, o a mano con `adb` (ver la guía).
3. En el robot, reabrir la app VDA5050 y pulsar **连接Mqtt**.
4. En el broker aparece el robot conectado.

## Modos

| Modo | Fichero | Cuándo |
|---|---|---|
| **Sin usuarios** (por defecto) | `config/mosquitto.conf` | Aula de confianza. Es el probado con el T300. |
| **Con usuarios** | `config/mosquitto.auth.conf` | Cada compañero con su usuario y acceso solo a su robot. `scripts/usuario.bat NOMBRE SERIAL`, y `scripts/arrancar.bat auth`. |

## Avisos

- **Un robot por `serialNumber`.** Los topics son `VDA/V2.0.0/T300/<serial>/robot/...`. Si dos robots
  usan el mismo serial (`001`), sus mensajes se mezclan. **[sin verificar]** si el serial del T300 se
  puede cambiar. Si no se puede, cada robot necesita su propio broker.
- **[sin verificar]** El modo con usuarios: no se ha probado que el adaptador VDA 5050 del T300 acepte
  usuario y contraseña. El modo sin usuarios sí está probado con el T300 (24-11-2026).
  El robot ya envía `mqtt_username = pd`: en el modo con usuarios hay que crear ese usuario (`scripts/usuario.bat pd 001`)
  con la contraseña que tenga el robot en su `config.ini`.
- Sin usuarios, **cualquiera en la red puede publicar órdenes** al robot. Úsalo solo en una red de confianza.
- Si el puerto 1883 está ocupado (otro Mosquitto, o su servicio de Windows), el `.exe` lo avisa y no arranca.
- El `.exe` no está probado en un equipo limpio. Pídele a alguien que lo abra una vez antes de la clase.
