#!/usr/bin/env bash
# Uso: ./arrancar.sh [auth]
cd "$(dirname "$0")/../config"
CONF=mosquitto.conf; [ "$1" = "auth" ] && CONF=mosquitto.auth.conf
exec mosquitto -c "$CONF" -v
