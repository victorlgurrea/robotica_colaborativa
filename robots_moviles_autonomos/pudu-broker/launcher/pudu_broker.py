"""PUDU Broker: arranca un broker MQTT (Mosquitto) con un clic, sin instalar nada.

Mosquitto va dentro del .exe. El programa:
- abre el puerto 1883 en el firewall de Windows (pide permisos de administrador al ejecutarlo),
- escribe una configuración sin usuarios (la probada en clase),
- muestra las IPs del equipo: la que tienen que poner los compañeros como mqtt_host en su robot,
- lleva una lista EDITABLE de compañeros (nombre + IP) y dice quién se conecta y se desconecta,
- opcionalmente solo deja pasar (firewall) a las IPs de la lista.
"""

from __future__ import annotations

import ctypes
import ipaddress
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import tkinter as tk
from ctypes import wintypes
from pathlib import Path
from tkinter import messagebox, scrolledtext

PUERTO = 1883
IP_ROBOT = "10.10.70.240"  # IP fija del PUDU T300 del aula (se puede editar en la ventana)
NOMBRE_REGLA = "PUDU broker MQTT 1883"
SIN_VENTANA = getattr(subprocess, "CREATE_NO_WINDOW", 0)
C = {"fondo": "#0f172a", "tarjeta": "#1e293b", "texto": "#e2e8f0", "suave": "#94a3b8",
     "verde": "#22c55e", "rojo": "#ef4444", "azul": "#3b82f6", "log": "#0b1220", "ambar": "#f59e0b"}

CONFIG = """listener {PUERTO} 0.0.0.0
allow_anonymous true
log_dest file {LOG}
log_type error
log_type warning
log_type notice
connection_messages true
"""


def carpeta_mosquitto() -> Path:
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
    return base / "mosquitto"


def carpeta_datos() -> Path:
    d = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "PuduBroker"
    d.mkdir(parents=True, exist_ok=True)
    return d


def ips_locales() -> list[tuple[str, str]]:
    """[(adaptador, IPv4)] de las interfaces reales (sin 127.x ni 169.254.x)."""
    res: list[tuple[str, str]] = []
    try:
        out = subprocess.run(["ipconfig"], capture_output=True, text=True, encoding="oem", errors="replace",
                             creationflags=SIN_VENTANA).stdout
        adaptador = ""
        for linea in out.splitlines():
            if linea.strip() and not linea[0].isspace() and linea.rstrip().endswith(":"):
                adaptador = re.sub(r"^(Ethernet adapter|Wireless LAN adapter|Adaptador de Ethernet|"
                                   r"Adaptador de LAN inal\S+)\s*", "", linea.strip().rstrip(":"))
                continue
            m = re.search(r"IPv4[^:]*:\s*(\d+\.\d+\.\d+\.\d+)", linea)
            if m and not m.group(1).startswith(("127.", "169.254.")):
                res.append((adaptador or "Red", m.group(1)))
    except OSError:
        pass
    # Fuera los adaptadores virtuales (WSL, Hyper-V, VirtualBox…): el robot no puede llegar por ahí
    virtuales = ("vethernet", "wsl", "virtualbox", "vmware", "docker", "hyper-v", "host-only", "loopback")
    reales = [(a, ip) for a, ip in res if not any(v in a.lower() for v in virtuales)]
    res = reales or res
    if not res:
        try:
            res.append(("Red", socket.gethostbyname(socket.gethostname())))
        except OSError:
            pass
    return res


def ip_valida(texto: str) -> bool:
    try:
        return isinstance(ipaddress.ip_address(texto.strip()), ipaddress.IPv4Address)
    except ValueError:
        return False


def puerto_libre() -> bool:
    with socket.socket() as s:
        return s.connect_ex(("127.0.0.1", PUERTO)) != 0


def quien_usa_puerto() -> tuple[int, str] | None:
    """(PID, nombre del proceso) que escucha en el puerto del broker, o None si no se encuentra."""
    try:
        out = subprocess.run(["netstat", "-ano", "-p", "TCP"], capture_output=True, text=True, errors="replace",
                             creationflags=SIN_VENTANA).stdout
        for linea in out.splitlines():
            partes = linea.split()
            if len(partes) >= 5 and partes[3] == "LISTENING" and partes[1].endswith(f":{PUERTO}"):
                pid = int(partes[4])
                lista = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"], capture_output=True,
                                       text=True, errors="replace", creationflags=SIN_VENTANA).stdout
                nombre = lista.split('","')[0].strip('"') if lista.strip().startswith('"') else "desconocido"
                return pid, nombre
    except (OSError, ValueError):
        pass
    return None


def liberar_puerto(pid: int) -> bool:
    """Para el servicio de Windows «mosquitto» y, si sigue ocupado, el proceso. Hacen falta permisos de admin."""
    subprocess.run(["net", "stop", "mosquitto"], capture_output=True, creationflags=SIN_VENTANA)
    for _ in range(6):
        if puerto_libre():
            return True
        time.sleep(0.5)
    subprocess.run(["taskkill", "/F", "/PID", str(pid)], capture_output=True, creationflags=SIN_VENTANA)
    time.sleep(1)
    return puerto_libre()


# --- ADB hacia el robot ---------------------------------------------------------------------------
VDA_CONFIG = "/sdcard/pudu/vda/config.ini"
VDA_BACKUP = VDA_CONFIG + ".bak-hub"  # mismo nombre que usa el puente: conserva el original una sola vez
PUERTO_SERVIDOR_ADB = "5038"  # servidor adb propio: no pisa el adb del puente ni el de scrcpy


def adb_exe() -> str | None:
    propio = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent)) / "adb" / "adb.exe"
    if not propio.exists():
        propio = Path(__file__).resolve().parent.parent / "build_adb" / "adb.exe"
    return str(propio) if propio.exists() else shutil.which("adb")


def adb(*args: str, timeout: float = 20.0) -> tuple[int, str]:
    exe = adb_exe()
    if not exe:
        return 127, "No se encuentra adb"
    env = {**os.environ, "ANDROID_ADB_SERVER_PORT": PUERTO_SERVIDOR_ADB}
    try:
        p = subprocess.run([exe, *args], capture_output=True, timeout=timeout, env=env,
                           creationflags=SIN_VENTANA)
    except subprocess.TimeoutExpired:
        return 124, "Tiempo de espera agotado"
    return p.returncode, ((p.stdout or b"") + (p.stderr or b"")).decode("utf-8", errors="replace")


def mqtt_host_de(ini: str) -> str:
    m = re.search(r"^mqtt_host\s*=\s*(\S+)", ini, re.M)
    return m.group(1) if m else ""


def ip_para_robot(robot_ip: str) -> str:
    """IP de este equipo que el robot puede alcanzar: la de su misma red /24; si no, la primera."""
    locales = [ip for _a, ip in ips_locales()]
    base = robot_ip.rsplit(".", 1)[0]
    return next((ip for ip in locales if ip.rsplit(".", 1)[0] == base), locales[0] if locales else "")


def texto_para_input(texto: str) -> str:
    """Prepara texto para `adb shell input text` (solo ASCII imprimible)."""
    if any(ord(c) > 126 or ord(c) < 32 for c in texto):
        raise ValueError("La contraseña solo puede llevar caracteres ASCII (sin tildes ni ñ)")
    return "".join("%s" if c == " " else "\\%" if c == "%" else c if c.isalnum() else "\\" + c for c in texto)


# --- Contraseña guardada con DPAPI (solo la descifra este usuario de Windows en este equipo) -------
class _Blob(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _dpapi(datos: bytes, proteger: bool) -> bytes:
    buf = ctypes.create_string_buffer(datos, len(datos))
    entrada = _Blob(len(datos), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
    salida = _Blob()
    f = ctypes.windll.crypt32.CryptProtectData if proteger else ctypes.windll.crypt32.CryptUnprotectData
    if not f(ctypes.byref(entrada), None, None, None, None, 0, ctypes.byref(salida)):
        raise OSError("DPAPI no pudo procesar la contraseña")
    try:
        return ctypes.string_at(salida.pbData, salida.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(salida.pbData)


def abrir_firewall(permitidas: list[str] | None = None) -> bool:
    """Abre el puerto. Con `permitidas`, solo acepta conexiones desde esas IPs (y este equipo)."""
    cmd = ["netsh", "advfirewall", "firewall"]
    subprocess.run(cmd + ["delete", "rule", f"name={NOMBRE_REGLA}"], capture_output=True,
                   creationflags=SIN_VENTANA)
    args = ["add", "rule", f"name={NOMBRE_REGLA}", "dir=in", "action=allow", "protocol=TCP",
            f"localport={PUERTO}", "profile=any"]
    if permitidas is not None:
        remoto = ["127.0.0.1"] + [ip for _a, ip in ips_locales()] + list(permitidas)
        args.append("remoteip=" + ",".join(dict.fromkeys(remoto)))
    r = subprocess.run(cmd + args, capture_output=True, creationflags=SIN_VENTANA)
    return r.returncode == 0


class App:
    def __init__(self) -> None:
        self.proc: subprocess.Popen | None = None
        self.clientes: dict[str, str] = {}  # id de cliente MQTT -> IP desde la que se conecta
        self.fichero_comp = carpeta_datos() / "companeros.json"
        self.filas: list[dict] = []  # una por compañero: variables editables y etiquetas de estado
        self.raiz = tk.Tk()
        self.raiz.title("PUDU Broker")
        self.raiz.configure(bg=C["fondo"])
        self.raiz.geometry("700x1100")
        self.raiz.minsize(640, 960)
        self.raiz.protocol("WM_DELETE_WINDOW", self.cerrar)
        self._ui()
        self.log("Listo. Pulsa «Iniciar broker».")

    # --- Interfaz ---------------------------------------------------------------------------------
    def _ui(self) -> None:
        f = ("Segoe UI", 10)
        tk.Label(self.raiz, text="PUDU Broker", bg=C["fondo"], fg=C["texto"],
                 font=("Segoe UI", 18, "bold")).pack(anchor="w", padx=18, pady=(16, 0))
        tk.Label(self.raiz, text="Broker MQTT para el VDA 5050 de los robots", bg=C["fondo"],
                 fg=C["suave"], font=f).pack(anchor="w", padx=18)

        t = tk.Frame(self.raiz, bg=C["tarjeta"])
        t.pack(fill="x", padx=18, pady=14)
        self.estado = tk.Label(t, text="● Parado", bg=C["tarjeta"], fg=C["rojo"], font=("Segoe UI", 13, "bold"))
        self.estado.pack(anchor="w", padx=14, pady=(12, 0))
        tk.Label(t, text="Pon esto en cada robot (mqtt_host):", bg=C["tarjeta"], fg=C["suave"],
                 font=f).pack(anchor="w", padx=14, pady=(10, 0))
        self.ips = ips_locales()
        for adaptador, ip in self.ips or [("", "sin red")]:
            fila = tk.Frame(t, bg=C["tarjeta"])
            fila.pack(fill="x", padx=14, pady=2)
            tk.Label(fila, text=ip, bg=C["tarjeta"], fg=C["texto"], font=("Consolas", 15, "bold")).pack(side="left")
            tk.Label(fila, text=adaptador, bg=C["tarjeta"], fg=C["suave"], font=("Segoe UI", 9)).pack(
                side="left", padx=10)
            tk.Button(fila, text="Copiar", command=lambda i=ip: self._copiar(i), bg=C["fondo"], fg=C["texto"],
                      relief="flat", padx=10).pack(side="right")
        tk.Label(t, text=f"Puerto {PUERTO} · sin usuario · solo en una red de confianza",
                 bg=C["tarjeta"], fg=C["suave"], font=("Segoe UI", 9)).pack(anchor="w", padx=14, pady=(2, 12))

        self._ui_robot()
        self.boton = tk.Button(self.raiz, text="Iniciar broker", command=self.alternar, bg=C["azul"],
                               fg="white", relief="flat", font=("Segoe UI", 12, "bold"), pady=8)
        self.boton.pack(fill="x", padx=18)
        self._ui_companeros()
        self.ultima = tk.Label(self.raiz, text="Última conexión: ninguna todavía", bg=C["fondo"], fg=C["suave"],
                               font=("Segoe UI", 11, "bold"))
        self.ultima.pack(anchor="w", padx=18, pady=(12, 0))
        self.lbl_clientes = tk.Label(self.raiz, text="Conectados: 0", bg=C["fondo"], fg=C["texto"],
                                     font=("Consolas", 10), justify="left")
        self.lbl_clientes.pack(anchor="w", padx=18, pady=(4, 2))
        self.txt = scrolledtext.ScrolledText(self.raiz, bg=C["log"], fg=C["texto"], font=("Consolas", 9),
                                             relief="flat", height=9, state="disabled")
        self.txt.pack(fill="both", expand=True, padx=18, pady=(0, 18))

    # --- Robot: IP, puerto ADB y contraseña (editables) -------------------------------------------
    def _ui_robot(self) -> None:
        t = tk.Frame(self.raiz, bg=C["tarjeta"])
        t.pack(fill="x", padx=18, pady=(0, 14))
        tk.Label(t, text="Robot PUDU", bg=C["tarjeta"], fg=C["texto"], font=("Segoe UI", 11, "bold")).pack(
            anchor="w", padx=14, pady=(10, 4))
        datos = self._cargar_robot()
        self.v_r_ip = tk.StringVar(value=datos.get("ip", IP_ROBOT))
        self.v_r_puerto = tk.StringVar(value=datos.get("puerto", "5555"))
        self.v_r_recordar = tk.BooleanVar(value=bool(datos.get("recordar")))
        self.v_r_pw = tk.StringVar(value=self._leer_pw() if datos.get("recordar") else "")
        fila = tk.Frame(t, bg=C["tarjeta"])
        fila.pack(fill="x", padx=14)
        for etiqueta, var, ancho, oculto in (("IP", self.v_r_ip, 15, ""), ("Puerto ADB", self.v_r_puerto, 6, ""),
                                             ("Contraseña", self.v_r_pw, 12, "•")):
            tk.Label(fila, text=etiqueta, bg=C["tarjeta"], fg=C["suave"], font=("Segoe UI", 9)).pack(side="left")
            tk.Entry(fila, textvariable=var, width=ancho, show=oculto, bg=C["log"], fg=C["texto"],
                     insertbackground=C["texto"], relief="flat", font=("Consolas", 10)).pack(
                side="left", padx=(4, 10), ipady=4)
        tk.Checkbutton(fila, text="Recordar", variable=self.v_r_recordar, bg=C["tarjeta"], fg=C["suave"],
                       selectcolor=C["log"], activebackground=C["tarjeta"], activeforeground=C["texto"],
                       font=("Segoe UI", 9)).pack(side="left")
        botones = tk.Frame(t, bg=C["tarjeta"])
        botones.pack(fill="x", padx=14, pady=(8, 2))
        for texto, cmd in (("Probar conexión", self.robot_probar), ("Apuntar el robot a este broker", self.robot_apuntar),
                           ("Escribir contraseña", self.robot_contrasena)):
            tk.Button(botones, text=texto, command=cmd, bg=C["fondo"], fg=C["texto"], relief="flat",
                      padx=10, pady=3).pack(side="left", padx=(0, 8))
        self.lbl_robot = tk.Label(t, text="Sin probar.", bg=C["tarjeta"], fg=C["suave"], font=("Segoe UI", 9),
                                  justify="left", wraplength=580)
        self.lbl_robot.pack(anchor="w", padx=14, pady=(4, 2))
        self.lbl_robot_broker = tk.Label(t, text="", bg=C["tarjeta"], fg=C["suave"], font=("Segoe UI", 9, "bold"))
        self.lbl_robot_broker.pack(anchor="w", padx=14, pady=(0, 10))
        for v in (self.v_r_ip, self.v_r_puerto, self.v_r_pw, self.v_r_recordar):
            v.trace_add("write", lambda *_: self._guardar_robot())

    def _fichero_robot(self) -> Path:
        return carpeta_datos() / "robot.json"

    def _fichero_pw(self) -> Path:
        return carpeta_datos() / "robot.pw"

    def _cargar_robot(self) -> dict:
        try:
            return json.loads(self._fichero_robot().read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def _leer_pw(self) -> str:
        try:
            return _dpapi(self._fichero_pw().read_bytes(), False).decode("utf-8")
        except (OSError, ValueError):
            return ""

    def _guardar_robot(self) -> None:
        try:
            self._fichero_robot().write_text(json.dumps({
                "ip": self.v_r_ip.get().strip(), "puerto": self.v_r_puerto.get().strip(),
                "recordar": self.v_r_recordar.get()}, indent=2), encoding="utf-8")
            if self.v_r_recordar.get() and self.v_r_pw.get():
                self._fichero_pw().write_bytes(_dpapi(self.v_r_pw.get().encode("utf-8"), True))
            else:
                self._fichero_pw().unlink(missing_ok=True)  # sin «Recordar», la contraseña no se guarda
        except OSError:
            pass
        self._refrescar()

    def _robot(self) -> tuple[str, str] | None:
        """(ip, serial ip:puerto) validados, o None avisando del error."""
        ip, puerto = self.v_r_ip.get().strip(), self.v_r_puerto.get().strip()
        if not ip_valida(ip):
            self._estado_robot("Escribe la IP del robot (por ejemplo 10.10.70.240).", C["rojo"])
            return None
        if not (puerto.isdigit() and 0 < int(puerto) < 65536):
            self._estado_robot("El puerto ADB debe ser un número (normalmente 5555).", C["rojo"])
            return None
        return ip, f"{ip}:{int(puerto)}"

    def _estado_robot(self, texto: str, color: str = C["suave"]) -> None:
        self.raiz.after(0, lambda: self.lbl_robot.configure(text=texto, fg=color))

    def _en_hilo(self, fn) -> None:
        def tarea() -> None:
            try:
                fn()
            except Exception as exc:  # noqa: BLE001 — un fallo con el robot no debe cerrar el programa
                self._estado_robot(f"Error: {exc}", C["rojo"])
        threading.Thread(target=tarea, daemon=True).start()

    def _conectar_adb(self, ip: str, serial: str) -> str | None:
        """adb connect; devuelve el serial listo para usar o None (y deja el motivo en pantalla)."""
        puerto = int(serial.rpartition(":")[2])
        with socket.socket() as s:
            s.settimeout(2.5)
            if s.connect_ex((ip, puerto)) != 0:
                self._estado_robot(f"No se llega a {ip}:{puerto}. Comprueba que estáis en la misma Wi-Fi y que "
                                   "en el robot está activo «Wifi Debug model».", C["rojo"])
                return None
        salida, estado = "", ""
        for _intento in range(12):  # tras conectar pasa un momento en «authorizing»/«connecting»/«offline»
            _rc, salida = adb("connect", serial)
            _rc, lista = adb("devices")
            estado = next((l.split()[1] for l in lista.splitlines() if l.startswith(serial) and len(l.split()) > 1), "")
            if estado in ("device", "unauthorized"):
                break
            time.sleep(1)
        if estado == "unauthorized":
            self._estado_robot("El robot pide autorizar este equipo: acepta el aviso de depuración en su pantalla "
                               "(«Permitir siempre»).", C["ambar"])
            return None
        if estado == "authorizing":
            self._estado_robot("El robot no ha autorizado a este equipo todavía (ADB «authorizing»). Mira su pantalla "
                               "por si hay un aviso de depuración y acéptalo con «Permitir siempre»; si no sale "
                               "ninguno, hace falta la autorización de Pudu para este equipo.", C["ambar"])
            return None
        if estado != "device":
            self._estado_robot(f"ADB no conecta ({estado or salida.strip() or 'sin respuesta'}).", C["rojo"])
            return None
        return serial

    def robot_probar(self) -> None:
        robot = self._robot()
        if not robot:
            return
        ip, serial = robot

        def tarea() -> None:
            self._estado_robot(f"Comprobando {serial}…")
            if not self._conectar_adb(ip, serial):
                return
            _rc, ini = adb("-s", serial, "shell", f"cat {VDA_CONFIG}")
            host, mio = mqtt_host_de(ini), ip_para_robot(ip)
            if not host:
                self._estado_robot("ADB conectado, pero no se pudo leer la config VDA 5050 del robot.", C["ambar"])
            elif host == mio:
                self._estado_robot(f"ADB conectado. El robot ya apunta a este equipo (mqtt_host = {host}).", C["verde"])
            else:
                self._estado_robot(f"ADB conectado. El robot apunta a {host}, no a este equipo ({mio}). "
                                   "Usa «Apuntar el robot a este broker».", C["ambar"])
            self.log(f"Robot {serial}: ADB correcto · mqtt_host = {host or '?'}")
        self._en_hilo(tarea)

    def robot_apuntar(self) -> None:
        robot = self._robot()
        if not robot:
            return
        ip, serial = robot
        mio = ip_para_robot(ip)
        if not mio:
            self._estado_robot("Este equipo no tiene IP en la red del robot.", C["rojo"])
            return
        if not messagebox.askyesno("Apuntar el robot", f"Se cambiará mqtt_host del robot {serial} a {mio} "
                                   "(copia de seguridad la primera vez).\\n\\nDespués hay que reabrir VDA5050 "
                                   "en el robot y pulsar «连接Mqtt».\\n\\n¿Continuar?".replace("\\n", "\n")):
            return

        def tarea() -> None:
            if not self._conectar_adb(ip, serial):
                return
            _rc, ini = adb("-s", serial, "shell", f"cat {VDA_CONFIG}")
            antes = mqtt_host_de(ini)
            if not antes:
                self._estado_robot(f"No se pudo leer {VDA_CONFIG} (¿tiene el adaptador VDA 5050?).", C["rojo"])
                return
            adb("-s", serial, "shell", f"[ -f {VDA_BACKUP} ] || cp -p {VDA_CONFIG} {VDA_BACKUP}")
            adb("-s", serial, "shell", f"sed -i 's/^mqtt_host = [0-9A-Za-z._-]*/mqtt_host = {mio}/' {VDA_CONFIG}")
            adb("-s", serial, "shell", f"sed -i 's/^mqtt_port = [0-9]*/mqtt_port = {PUERTO}/' {VDA_CONFIG}")
            _rc, ini = adb("-s", serial, "shell", f"cat {VDA_CONFIG}")
            despues = mqtt_host_de(ini)
            if despues != mio:
                self._estado_robot(f"El robot no aceptó el cambio (mqtt_host = {despues}).", C["rojo"])
                return
            self._estado_robot(f"Hecho: mqtt_host {antes} → {despues}. Ahora, en el robot, reabre VDA5050 y pulsa "
                               "«连接Mqtt».", C["verde"])
            self.log(f"Robot {serial}: mqtt_host {antes} → {despues} (copia {VDA_BACKUP})")
        self._en_hilo(tarea)

    def robot_contrasena(self) -> None:
        robot = self._robot()
        if not robot:
            return
        ip, serial = robot
        clave = self.v_r_pw.get()
        if not clave:
            self._estado_robot("Escribe primero la contraseña de depuración.", C["rojo"])
            return
        try:
            texto = texto_para_input(clave)
        except ValueError as exc:
            self._estado_robot(str(exc), C["rojo"])
            return
        if not messagebox.askokcancel("Escribir contraseña", "En el robot, abre Ajustes → Depurar y toca el campo "
                                      "de la contraseña.\n\nLuego pulsa Aceptar: se escribirá allí sin mostrarla."):
            return

        def tarea() -> None:
            if not self._conectar_adb(ip, serial):
                return
            adb("-s", serial, "shell", f"input text {texto}")
            self._estado_robot("Contraseña escrita en el robot.", C["verde"])
            self.log(f"Robot {serial}: contraseña escrita (no se guarda en el registro)")
        self._en_hilo(tarea)

    def _ui_companeros(self) -> None:
        t = tk.Frame(self.raiz, bg=C["tarjeta"])
        t.pack(fill="x", padx=18, pady=(14, 0))
        cab = tk.Frame(t, bg=C["tarjeta"])
        cab.pack(fill="x", padx=14, pady=(10, 4))
        tk.Label(cab, text="Compañeros", bg=C["tarjeta"], fg=C["texto"],
                 font=("Segoe UI", 11, "bold")).pack(side="left")
        tk.Label(cab, text="  nombre e IP del robot o portátil que se conecta (editable)", bg=C["tarjeta"],
                 fg=C["suave"], font=("Segoe UI", 9)).pack(side="left")
        tk.Button(cab, text="+ Añadir", command=lambda: self._nueva_fila("", ""), bg=C["azul"], fg="white",
                  relief="flat", padx=10).pack(side="right")
        self.contenedor = tk.Frame(t, bg=C["tarjeta"])
        self.contenedor.pack(fill="x", padx=14)
        self.solo_lista = tk.BooleanVar(value=False)
        tk.Checkbutton(t, text="Aceptar solo las IPs de la lista (firewall)", variable=self.solo_lista,
                       command=self._aplicar_filtro, bg=C["tarjeta"], fg=C["suave"], selectcolor=C["log"],
                       activebackground=C["tarjeta"], activeforeground=C["texto"], font=("Segoe UI", 9)
                       ).pack(anchor="w", padx=10, pady=(6, 10))
        guardados = self._cargar_companeros()
        for c in guardados or [{"nombre": "", "ip": ""}]:
            self._nueva_fila(c["nombre"], c["ip"], guardar=False)

    def _nueva_fila(self, nombre: str, ip: str, guardar: bool = True) -> None:
        marco = tk.Frame(self.contenedor, bg=C["tarjeta"])
        marco.pack(fill="x", pady=2)
        v_nombre, v_ip = tk.StringVar(value=nombre), tk.StringVar(value=ip)
        punto = tk.Label(marco, text="●", bg=C["tarjeta"], fg=C["suave"], font=("Segoe UI", 12), width=2)
        punto.pack(side="left")
        e_nombre = tk.Entry(marco, textvariable=v_nombre, width=18, bg=C["log"], fg=C["texto"],
                            insertbackground=C["texto"], relief="flat", font=("Segoe UI", 10))
        e_nombre.pack(side="left", padx=(4, 6), ipady=4)
        e_ip = tk.Entry(marco, textvariable=v_ip, width=16, bg=C["log"], fg=C["texto"],
                        insertbackground=C["texto"], relief="flat", font=("Consolas", 10))
        e_ip.pack(side="left", padx=(0, 8), ipady=4)
        estado = tk.Label(marco, text="", bg=C["tarjeta"], fg=C["suave"], font=("Segoe UI", 9))
        estado.pack(side="left")
        fila = {"marco": marco, "nombre": v_nombre, "ip": v_ip, "punto": punto, "estado": estado, "e_ip": e_ip}
        tk.Button(marco, text="✕", command=lambda: self._quitar(fila), bg=C["tarjeta"], fg=C["suave"],
                  relief="flat", padx=6).pack(side="right")
        self.filas.append(fila)
        # se guarda solo al escribir; el firewall se actualiza al terminar de editar la IP
        v_nombre.trace_add("write", lambda *_: self._cambio())
        v_ip.trace_add("write", lambda *_: self._cambio())
        e_ip.bind("<FocusOut>", lambda _e: self._aplicar_filtro())
        e_ip.bind("<Return>", lambda _e: self._aplicar_filtro())
        if guardar:
            e_nombre.focus_set()
        self._refrescar()

    def _quitar(self, fila: dict) -> None:
        fila["marco"].destroy()
        self.filas.remove(fila)
        self._cambio()
        self._aplicar_filtro()

    def _cambio(self) -> None:
        self._guardar_companeros()
        self._refrescar()

    def _lista(self) -> list[dict[str, str]]:
        return [{"nombre": f["nombre"].get().strip(), "ip": f["ip"].get().strip()} for f in self.filas]

    def _cargar_companeros(self) -> list[dict[str, str]]:
        try:
            datos = json.loads(self.fichero_comp.read_text(encoding="utf-8"))
            return [{"nombre": str(d.get("nombre", "")), "ip": str(d.get("ip", ""))} for d in datos]
        except (OSError, ValueError, AttributeError, TypeError):
            return []

    def _guardar_companeros(self) -> None:
        try:
            self.fichero_comp.write_text(json.dumps(self._lista(), ensure_ascii=False, indent=2),
                                         encoding="utf-8")
        except OSError:
            pass

    def _refrescar(self) -> None:
        """Pone verde a quien está conectado y rojo a las IPs mal escritas (sin rehacer las filas)."""
        conectadas = set(self.clientes.values())
        if hasattr(self, "lbl_clientes"):
            self._pintar_conectados()
        if hasattr(self, "lbl_robot_broker"):
            rip = self.v_r_ip.get().strip()
            if rip and rip in conectadas:
                self.lbl_robot_broker.configure(text="● El robot está conectado a este broker", fg=C["verde"])
            else:
                self.lbl_robot_broker.configure(text="○ El robot no está conectado a este broker" if rip else "",
                                                fg=C["suave"])
        for f in self.filas:
            ip = f["ip"].get().strip()
            if ip and not ip_valida(ip):
                f["e_ip"].configure(fg=C["rojo"])
                f["punto"].configure(fg=C["rojo"])
                f["estado"].configure(text="IP no válida", fg=C["rojo"])
                continue
            f["e_ip"].configure(fg=C["texto"])
            if ip in conectadas:
                f["punto"].configure(fg=C["verde"])
                f["estado"].configure(text="conectado", fg=C["verde"])
            else:
                f["punto"].configure(fg=C["suave"])
                f["estado"].configure(text="esperando" if ip else "", fg=C["suave"])

    def _nombre_de(self, ip: str) -> str | None:
        for c in self._lista():
            if c["ip"] == ip:
                return c["nombre"] or ip
        return None

    def _ips_permitidas(self) -> list[str] | None:
        if not self.solo_lista.get():
            return None
        robot = self.v_r_ip.get().strip()  # el robot siempre puede entrar
        return [c["ip"] for c in self._lista() if ip_valida(c["ip"])] + ([robot] if ip_valida(robot) else [])

    def _aplicar_filtro(self) -> None:
        if not self.proc:
            return
        lista = self._ips_permitidas()
        if not abrir_firewall(lista):
            self.log("AVISO: no se pudo cambiar el firewall")
        elif lista is None:
            self.log("Firewall: acepta cualquier IP")
        else:
            self.log("Firewall: solo aceptan " + (", ".join(lista) or "(nadie de la lista)"))

    def _copiar(self, ip: str) -> None:
        self.raiz.clipboard_clear()
        self.raiz.clipboard_append(ip)
        self.log(f"Copiada la IP {ip}")

    def log(self, texto: str) -> None:
        def poner() -> None:
            self.txt.configure(state="normal")
            self.txt.insert("end", texto.rstrip() + "\n")
            self.txt.see("end")
            self.txt.configure(state="disabled")
        self.raiz.after(0, poner)

    # --- Broker -----------------------------------------------------------------------------------
    def alternar(self) -> None:
        self.parar() if self.proc else self.iniciar()

    def iniciar(self) -> None:
        exe = carpeta_mosquitto() / "mosquitto.exe"
        if not exe.exists():
            self.log(f"ERROR: falta {exe}")
            return
        if not puerto_libre():
            dueno = quien_usa_puerto()
            if not dueno:
                self.log(f"ERROR: el puerto {PUERTO} ya está en uso y no se sabe por quién. Cierra el programa "
                         "que lo use y vuelve a intentarlo.")
                return
            pid, nombre = dueno
            self.log(f"El puerto {PUERTO} lo tiene {nombre} (PID {pid}).")
            if "mosquitto" not in nombre.lower():  # nunca se para algo que no sea un Mosquitto
                self.log(f"No es un Mosquitto: ciérralo tú ({nombre}) y vuelve a intentarlo.")
                return
            if not messagebox.askyesno("Puerto ocupado", f"Otro Mosquitto ({nombre}, PID {pid}) está usando el puerto "
                                       f"{PUERTO}. Probablemente es el servicio de Windows.\n\n¿Pararlo para usar este "
                                       "broker?\n\nLos robots conectados a él perderán la conexión unos segundos."):
                self.log("Cancelado: el broker no arranca mientras el otro Mosquitto use el puerto.")
                return
            if not liberar_puerto(pid):
                self.log("ERROR: no se pudo liberar el puerto. Ejecuta el programa como administrador o para "
                         "el servicio a mano (net stop mosquitto).")
                return
            self.log(f"Parado {nombre}: puerto {PUERTO} libre.")
        lista = self._ips_permitidas()
        ok = abrir_firewall(lista)
        self.log(("Firewall: puerto abierto" + (" solo para la lista" if lista is not None else "")) if ok
                 else "AVISO: no se pudo abrir el firewall (¿sin permisos de administrador?)")
        conf = carpeta_datos() / "mosquitto.conf"
        registro = carpeta_datos() / "mosquitto.log"
        registro.write_text("", encoding="utf-8")
        conf.write_text(CONFIG.replace("{PUERTO}", str(PUERTO)).replace("{LOG}", registro.as_posix()),
                        encoding="utf-8")
        self.proc = subprocess.Popen([str(exe), "-c", str(conf)], cwd=str(exe.parent),
                                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                     creationflags=SIN_VENTANA)
        threading.Thread(target=self._leer, args=(self.proc, registro), daemon=True).start()
        self.estado.configure(text="● Funcionando", fg=C["verde"])
        self.boton.configure(text="Parar broker", bg=C["rojo"])
        self.log("Broker iniciado.")

    def _lineas(self, proc: subprocess.Popen, registro: Path):
        """Sigue el fichero de log mientras el broker vive (mosquitto no vacía stdout por tuberías)."""
        with open(registro, encoding="utf-8", errors="replace") as f:
            while True:
                linea = f.readline()
                if linea:
                    yield linea
                elif proc.poll() is not None or self.proc is not proc:
                    return
                else:
                    time.sleep(0.2)

    def _leer(self, proc: subprocess.Popen, registro: Path) -> None:
        for linea in self._lineas(proc, registro):
            m = re.search(r"New client connected from (\S+):\d+ as (\S+)", linea)
            if m:  # la interfaz (hilo principal) procesa el evento: aquí solo se lee el log
                self.raiz.after(0, lambda ip=m.group(1), cid=m.group(2): self._conexion(ip, cid, True))
                continue
            m = re.search(r"Client (\S+) .*disconnected", linea) or re.search(r"Client (\S+) closed", linea)
            if m:
                self.raiz.after(0, lambda cid=m.group(1): self._conexion("", cid, False))
                continue
            if re.search(r"error|warning", linea, re.I):
                self.log(linea)
        if self.proc is proc:  # murió solo
            self.proc = None
            self.raiz.after(0, self._parado)
            self.log("El broker se ha detenido.")

    def _quien(self, ip: str) -> tuple[str, bool]:
        """(nombre, conocido): robot PUDU, compañero de la lista, este equipo o IP desconocida."""
        if ip and ip == self.v_r_ip.get().strip():
            return "Robot PUDU", True
        nombre = self._nombre_de(ip)
        if nombre:
            return nombre, True
        if ip.startswith("127.") or ip in [i for _a, i in self.ips]:
            return "este equipo", True
        return "IP desconocida", False

    def _conexion(self, ip: str, cid: str, entra: bool) -> None:
        """Se conecta o desconecta un cliente MQTT: lo dice con su IP en el registro y en el panel."""
        if entra:
            self.clientes[cid] = ip
            nombre, conocido = self._quien(ip)
            hora = time.strftime("%H:%M:%S")
            if conocido:
                self.log(f"{hora}  + CONECTADO  {ip}  ·  {nombre}  ·  cliente {cid}")
            else:
                self.log(f"{hora}  ? CONECTADO  {ip}  ·  IP DESCONOCIDA (no está en la lista)  ·  cliente {cid}")
            self.ultima.configure(text=f"Última conexión: {ip} · {nombre} · {hora}",
                                  fg=C["verde"] if conocido else C["ambar"])
        else:
            ip = self.clientes.pop(cid, "")
            self.log(f"{time.strftime('%H:%M:%S')}  - desconectado  {ip or '?'}  ·  "
                     f"{self._quien(ip)[0] if ip else cid}")
        self._refrescar()

    def _pintar_conectados(self) -> None:
        if not self.clientes:
            self.lbl_clientes.configure(text="Conectados: 0")
            return
        lineas = [f"   {ip:<16} {self._quien(ip)[0]:<16} cliente {cid}" for cid, ip in self.clientes.items()]
        self.lbl_clientes.configure(text=f"Conectados: {len(self.clientes)}\n" + "\n".join(lineas))

    def _parado(self) -> None:
        self.clientes.clear()
        self.lbl_clientes.configure(text="Conectados: 0")
        self.estado.configure(text="● Parado", fg=C["rojo"])
        self.boton.configure(text="Iniciar broker", bg=C["azul"])
        self._refrescar()

    def parar(self) -> None:
        p, self.proc = self.proc, None
        if p:
            p.terminate()
            try:
                p.wait(3)
            except subprocess.TimeoutExpired:
                p.kill()
        self._parado()
        self.log("Broker parado.")

    def cerrar(self) -> None:
        if self.proc:
            self.parar()
        self.raiz.destroy()


def _dpi() -> None:
    try:  # pantallas con escala > 100 %: sin esto Windows emborrona la ventana
        import ctypes
        ctypes.windll.shcore.SetProcessDpiAwareness(1)
    except (AttributeError, OSError):
        pass


if __name__ == "__main__":
    _dpi()
    App().raiz.mainloop()
