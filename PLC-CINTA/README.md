# PLC-CINTA · SCADA y API de la cinta (Siemens S7-1200)

Servicio web que se engancha al PLC de la cinta transportadora (TIA Portal V18), **lee sus entradas y salidas** y las comparte con dos clientes a la vez:

- el **SCADA** de esta carpeta (`/`): estado de la cinta, fotocélulas, mando y registro;
- el **Orquestador** (`../Orquestador`): sabe si la cinta está en marcha o parada, si hay pieza en la fotocélula final y cuándo avisar al UR3.

Los dos ven lo mismo y los dos pueden mandar (Start, Stop). El registro dice quién dio cada orden. El SCADA incluye el **GRAFCET** del programa con la etapa activa.

```
PLC S7-1200 ──(páginas AWP)── PLC-CINTA ──(API + SSE)──┬── SCADA (navegador)
                              :3400                     └── Orquestador (adaptador plc, protocol "cinta")
```

## Arranque

```
npm start                     # http://localhost:3400  (simulación)
npm test
node ../Orquestador/tools/set_orq_key.js   # reparte la clave ORCHESTRATOR_API_KEY (también a este .env)
copy .env.example .env
```

Sin dependencias: solo Node 20+. Por defecto escucha solo en este PC (`HOST=127.0.0.1`).

### Modo real (PLC)

1. `node tools/gen_awp.js` genera `awp/cinta.html` desde `config/signals.json`.
2. En TIA Portal, carga esa página en el servidor web del PLC (página de usuario con comandos AWP) y asigna cada variable (`S1`, `S2`, `Start`, `Stop`, `MIzq`, `MDer`, `ETAPA`, `START_HMI`, `STOP_HMI`) a su dirección real.
3. `.env`: `PLC_MODE=real`, `PLC_URL=http://<ip del PLC>`, `PLC_PAGE=/cinta.html`.

Si el servidor web del PLC pide usuario y contraseña, este servicio **todavía no inicia sesión**: habilita el acceso anónimo a esa página.

### SCADA dentro del servidor web del PLC

`public/index.html` no sirve tal cual en TIA: usa `/style.css`, `/app.js` y fuentes de Internet, y el PLC solo sirve los archivos que cargues. Genera una versión de **un solo archivo**:

```
node tools/build_plc_page.js --api http://<IP de este PC>:3400      # usa ORCHESTRATOR_API_KEY de .env (o --key)
```

Sale `plc-page/scada.html` (CSS y JS dentro). Cárgala en TIA como página de usuario (carpeta de páginas HTML del servidor web) y márcala como página de inicio. El servicio debe estar arrancado y accesible desde el navegador (`HOST=0.0.0.0` si no es el mismo PC) y admite CORS con clave. La clave queda escrita en la página: úsalo solo en la red de planta.

## Programa del PLC (FC1 «Funcionamiento CINTA») — provisional

> El proceso aún no está confirmado. El servicio y la simulación siguen el ladder actual; al Orquestador se le explicará cuando se confirme.

| Etapa | Entra con | Motor |
|---|---|---|
| 0 reposo | Stop, FirstScan o fin de ciclo | — |
| 1 | desde 0: flanco de Start con S1 y sin S2 | MDer |
| 2 | desde 1: S2 y no S1 | MIzq, hasta S1 → 0 |
| 3 | desde 0: flanco de Start con S2 y sin S1 | MIzq |
| 4 | desde 3: S1 y no S2 | MDer, hasta S2 → 0 |

Solo el ciclo que sale de S2 termina en S2, así que solo ese activa `pieza_lista` para el UR3.

### Mando desde la web

`START_HMI` (`%M100.2`) y `STOP_HMI` (`%M100.3`) van en paralelo con los pulsadores físicos, antes de su `P_TRIG`. El servicio las usa como pulsadores: escribe 1, espera 0,6 s y escribe 0.

## Variables (`config/signals.json`)

`id` (clave en la API), `var` (nombre exacto en TIA), `address`, `kind`, `type` y `writable`. Al añadir o cambiar una, ejecuta `node tools/gen_awp.js` y recarga la página en el PLC. Con `"enabled": false` no se lee y aparece en `absent`.

El servicio calcula además (`server/derive.js`), porque el Orquestador las usa y el programa no las tiene:

- `marcha`: ETAPA ≠ 0
- `paro`: Stop ∨ Stop_HMI
- `motor` / `conveyor`: MDer ∨ MIzq
- `pieza_lista`: el ciclo acaba de terminar en S2 (4 → 0)
- `count`: piezas retiradas de S2, desde que arranca el servicio

## API

Cabecera `X-Orchestrator-Key: <ORCHESTRATOR_API_KEY>` (la misma que el resto de programas). El propio SCADA, servido por este mismo servicio, entra sin clave. Sin clave configurada, el resto recibe 403. `X-Source: orquestador` hace que el registro lo anote.

| Método y ruta | Qué hace |
|---|---|
| `GET /api/state` | Estado: `mode`, `connected`, `error`, `last`, cada variable por `id` (`sensor_start`, `sensor_end`, `start`, `stop`, `mizq`, `mder`, `etapa`, `start_hmi`, `stop_hmi`) y las calculadas |
| `GET /api/signals` | Entradas, salidas y variables configuradas |
| `GET /api/events` | Últimos eventos (flancos del PLC y órdenes, con su origen) |
| `GET /api/stream` | Estado en vivo (Server-Sent Events) |
| `POST /api/write {name, value}` | Escribe una señal `writable` (1/0) |
| `POST /api/conveyor {run}` | `true` → pulso de Start · `false` → pulso de Stop |
| `POST /api/sim/spawn {at}` · `/api/sim/take` | Solo simulación: pone una pieza en `s1` o `s2` (por defecto) / la retira de S2 |
| `GET /health` | Sin clave: `{ok, mode}` |

## Con el Orquestador

En `Orquestador/project/spec.json`:

```json
"plc": { "mode": "real", "protocol": "cinta", "url": "http://localhost:3400" }
```

`mode: "real"` aquí significa «habla con este servicio» (que a su vez puede estar en simulación o con el PLC). Hoy `spec.json` sigue con `"mode": "sim"`: usa su propia cinta simulada, con la lógica antigua, y no este programa.

## Pendiente

- Confirmar el proceso, cargar la página AWP en el PLC y probar.
- Explicar el funcionamiento al Orquestador (spec, análisis y flujo `ciclo`).
- Inicio de sesión del servidor web del PLC.
- Probar con el PLC físico: hasta ahora todo se ha comprobado con la simulación y un PLC simulado por HTTP.
