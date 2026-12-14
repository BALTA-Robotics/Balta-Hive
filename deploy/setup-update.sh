#!/usr/bin/env bash
# Installs the self-updater (deploy/update.sh) for this checkout: the service + timer units, the state folder and a settings file. Safe to run again.
#   sudo bash deploy/setup-update.sh
# Follows the branch this checkout is on, from the remote called "origin": to follow your own fork, set it first:
#   git remote set-url origin https://github.com/<you>/Balta-Hive.git && git checkout <branch> && git branch -u origin/<branch>
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo: sudo bash deploy/setup-update.sh"; exit 1; }
DIR="$(cd "$(dirname "$0")/.." && pwd)"
STATE=/var/lib/balta-update
for unit in balta-update.service balta-update.timer; do
  sed "s#__DIR__#$DIR#" "$DIR/deploy/$unit" > "/etc/systemd/system/$unit"
done
mkdir -p "$STATE"
if [ ! -f /etc/default/balta-update ]; then
  cat > /etc/default/balta-update <<CONF
# Settings for deploy/update.sh (all optional, see the top of that file)
#BALTA_BRANCH=main
#BALTA_STAY_UP=20
#BALTA_HEALTH_URL=none
CONF
fi
systemctl daemon-reload
systemctl enable --now balta-update.timer
echo "Self-update is on: it follows origin/$(git -C "$DIR" rev-parse --abbrev-ref HEAD) of $(git -C "$DIR" remote get-url origin)"
echo "  check now:   sudo systemctl start balta-update    watch: journalctl -u balta-update -f    last result: cat $STATE/last"
