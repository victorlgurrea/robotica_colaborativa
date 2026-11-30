@echo off
REM Genera dist\PuduBroker.exe (un solo fichero, con Mosquitto dentro). Se hace UNA vez, en tu PC.
REM Requiere Python 3 y Mosquitto instalado aqui (para copiarlo dentro del exe).
cd /d "%~dp0"
set "MOSQ=%ProgramFiles%\mosquitto"
if not exist "%MOSQ%\mosquitto.exe" (echo Instala Mosquitto en este PC primero: scripts\instalar.bat & pause & exit /b 1)
if exist build_mosquitto rmdir /s /q build_mosquitto
mkdir build_mosquitto
for %%F in (mosquitto.exe mosquitto.dll mosquitto_common.dll mosquitto_signal.exe cjson.dll libcrypto-3-x64.dll libssl-3-x64.dll libmicrohttpd-dll.dll pthreadVC3.dll sqlite3.dll uv.dll websockets.dll zlib1.dll mosquitto_acl_file.dll mosquitto_password_file.dll mosquitto_persist_sqlite.dll mosquitto_dynamic_security.dll mosquitto_sparkplug_aware.dll mosquittopp.dll mosquitto_passwd.exe mosquitto_pub.exe mosquitto_sub.exe epl-v20 edl-v10 NOTICE.md) do copy "%MOSQ%\%%F" build_mosquitto\ >nul 2>&1
if not exist .buildvenv python -m venv .buildvenv
.buildvenv\Scripts\python.exe -m pip install -q pyinstaller
.buildvenv\Scripts\python.exe -m PyInstaller --noconfirm --onefile --windowed --uac-admin --name PuduBroker --add-data "build_mosquitto;mosquitto" launcher\pudu_broker.py
echo.
echo Listo: dist\PuduBroker.exe
pause
