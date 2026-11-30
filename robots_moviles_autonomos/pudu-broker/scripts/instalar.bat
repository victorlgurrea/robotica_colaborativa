@echo off
REM Instala Mosquitto (winget) y abre el puerto 1883 en el firewall. Ejecutar como ADMINISTRADOR.
net session >nul 2>&1 || (echo Abre esta ventana como Administrador. & pause & exit /b 1)
if not exist "%ProgramFiles%\mosquitto\mosquitto.exe" (
  winget install --exact --id EclipseFoundation.Mosquitto --accept-package-agreements --accept-source-agreements
)
netsh advfirewall firewall delete rule name="PUDU broker MQTT 1883" >nul 2>&1
netsh advfirewall firewall add rule name="PUDU broker MQTT 1883" dir=in action=allow protocol=TCP localport=1883 profile=private,domain
echo.
echo Listo. Arranca el broker con arrancar.bat y mira tu IP con ver_ip.bat
pause
