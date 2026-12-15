#!/usr/bin/env bash
# Installs the sounds of the headless Hive server (the PC speaker is its only output): the hive-beep program, the boot / shutdown / Wi-Fi / service / health hooks and
# the sudo rule that lets Hive itself (running as an ordinary user) make a sound. Safe to run again; hive-beep itself is kept current by the self-updater.
#   sudo bash deploy/setup-beep.sh              add --ssh-login to also tick on every SSH login (off by default: automation logs in a lot)
# Hear them all: sudo hive-beep demo      Read them: hive-beep help
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo: sudo bash deploy/setup-beep.sh"; exit 1; }
DIR="$(cd "$(dirname "$0")/.." && pwd)"
OWNER=$(stat -c %U "$DIR")
BIN=/usr/local/bin/hive-beep
install -m 755 "$DIR/deploy/hive-beep" "$BIN"

# the sudo rule: the service user may run exactly this program (it only knows fixed sound names)
echo "$OWNER ALL=(root) NOPASSWD: $BIN *" > /etc/sudoers.d/hive-beep
chmod 440 /etc/sudoers.d/hive-beep
visudo -cq || { rm -f /etc/sudoers.d/hive-beep; echo "sudoers check failed, rule removed"; exit 1; }

# where Hive writes the status file the boot report reads (WhatsApp / superapp state)
echo "HIVE_STATUS_FILE=$DIR/data/status.env" > /etc/hive-beep.conf

cat > /etc/systemd/system/hive-beep-boot.service <<'U'
[Unit]
Description=Hive sounds: started, then the status report
After=multi-user.target network-online.target balta.service ollama.service
Wants=network-online.target
[Service]
Type=oneshot
ExecStart=/usr/local/bin/hive-beep boot
# give WhatsApp a little time to connect, then say what is up (1 network, 2 ollama, 3 balta, 4 WhatsApp, 5 superapp)
ExecStart=/bin/sleep 45
ExecStart=/usr/local/bin/hive-beep report
[Install]
WantedBy=multi-user.target
U
cat > /etc/systemd/system/hive-beep-shutdown.service <<'U'
[Unit]
Description=Hive sounds: shutting down
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/true
ExecStop=/usr/local/bin/hive-beep shutdown
[Install]
WantedBy=multi-user.target
U
cat > /etc/systemd/system/hive-beep-health.service <<'U'
[Unit]
Description=Hive sounds: warn about a full disk, low memory or heat
[Service]
Type=oneshot
ExecStart=/usr/local/bin/hive-beep health
U
cat > /etc/systemd/system/hive-beep-health.timer <<'U'
[Unit]
Description=Hive sounds: health check every 5 minutes
[Timer]
OnBootSec=5min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
U

# balta and ollama: a sound when they come up, and when they stop badly (the "+" runs these as root: the service user may not use the console)
for svc in balta ollama; do
  mkdir -p /etc/systemd/system/$svc.service.d
  cat > /etc/systemd/system/$svc.service.d/beep.conf <<U
[Service]
ExecStartPost=-+/usr/local/bin/hive-beep svc-up
ExecStopPost=-+/bin/sh -c 'case "\$SERVICE_RESULT" in success) ;; *) /usr/local/bin/hive-beep svc-down ;; esac'
U
done

# Wi-Fi up / down
if [ -d /etc/NetworkManager/dispatcher.d ]; then
  cat > /etc/NetworkManager/dispatcher.d/90-hive-beep <<'U'
#!/bin/sh
case "$2" in
  up)   case "$1" in lo) ;; *) ( /usr/local/bin/hive-beep net-up & ) ;; esac ;;
  down) case "$1" in lo) ;; *) ( /usr/local/bin/hive-beep net-down & ) ;; esac ;;
esac
exit 0
U
  chmod 755 /etc/NetworkManager/dispatcher.d/90-hive-beep
fi

# optional: a tick on every SSH login
if [ "${1:-}" = "--ssh-login" ] && ! grep -q hive-beep /etc/pam.d/sshd; then
  echo 'session optional pam_exec.so quiet type=open_session /usr/local/bin/hive-beep ssh-login' >> /etc/pam.d/sshd
  echo "ssh-login tick: on"
fi

systemctl daemon-reload
systemctl enable hive-beep-boot.service hive-beep-shutdown.service hive-beep-health.timer
systemctl start hive-beep-shutdown.service hive-beep-health.timer
echo "Sounds installed. Hear them: sudo hive-beep demo   Legend: hive-beep help   Quiet hours: hive-beep mute"
