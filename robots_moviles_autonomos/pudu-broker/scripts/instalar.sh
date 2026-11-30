#!/usr/bin/env bash
# Linux (Debian/Ubuntu): instala Mosquitto y abre el puerto. Uso: sudo ./instalar.sh
set -e
apt-get update && apt-get install -y mosquitto mosquitto-clients
ufw allow 1883/tcp 2>/dev/null || true
echo "Arranca con: ./arrancar.sh   · IP: hostname -I"
