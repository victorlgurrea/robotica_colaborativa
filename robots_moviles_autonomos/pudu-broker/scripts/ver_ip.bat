@echo off
REM IP de este equipo: es el valor de mqtt_host que van a poner los compañeros en su robot.
echo Direcciones IPv4 de este equipo:
ipconfig | findstr /i "IPv4"
echo.
echo Los compañeros deben usar la de la red a la que se conecta su robot.
pause
