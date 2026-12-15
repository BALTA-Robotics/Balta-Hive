#!/bin/sh
# Self-update of the Balta Hive server: when the repository has a newer commit, pull it, install what it needs, restart Hive on it and check that it stays up.
# A version that fails the checks, or does not stay up, is rolled back to the one that ran before. Run by balta-update.timer (deploy/setup-update.sh installs it).
# Modelled on the door terminal's updater (lvgl_linux_project/deploy/update.sh).
#
#   update.sh           only when the remote has a newer commit
#   update.sh --force   also when there is nothing new (same pull, install, restart); a commit that failed before is tried again
#
# Hive keeps running while the new version is fetched and its packages are installed; only the restart at the end interrupts it. What is never touched: the
# data folder (balta.db, the WhatsApp session) and .env: they are not in git, and a rollback only resets tracked files.
#
# Safe by construction: only ever fast-forwards (a diverged checkout is left alone), never over uncommitted edits, one update at a time (flock), runs from a copy
# of itself (the update replaces this very file), runs git and npm as the checkout's owner, and remembers a commit that failed so it is not retried every few minutes.
#
# Settings (all optional), in /etc/default/balta-update:
#   BALTA_REPO        the checkout Hive runs from                (default: the folder above this script)
#   BALTA_SERVICE     the systemd unit                           (default: balta)
#   BALTA_BRANCH      the branch to follow                       (default: the branch the checkout is on)
#   BALTA_STATE       where it keeps its state files             (default: /var/lib/balta-update)
#   BALTA_STAY_UP     seconds the new version has to stay up     (default: 20)
#   BALTA_HEALTH_URL  the panel address probed after the restart (default: http://127.0.0.1:<PORT from .env, 8080>/giris; "none" = only check the unit)

if [ -z "${OTA_COPY:-}" ]; then
    copy=$(mktemp) && cp "$0" "$copy" && OTA_COPY=1 OTA_ORIGINAL="$0" exec sh "$copy" "$@"
fi

FORCE=0
[ "${1:-}" = "--force" ] && FORCE=1

SELF=${OTA_ORIGINAL:-$0}
REPO=${BALTA_REPO:-$(cd "$(dirname "$SELF")/.." && pwd)}
SERVICE=${BALTA_SERVICE:-balta}
STATE=${BALTA_STATE:-/var/lib/balta-update}
STAY_UP=${BALTA_STAY_UP:-20}
SYSTEMCTL=${SYSTEMCTL:-systemctl}
NPM=${NPM:-npm}
NODE=${NODE:-node}
BEEP=${BEEP:-/usr/local/bin/hive-beep}

as_owner() {
    OWNER=$(stat -c %U "$REPO" 2>/dev/null)
    if [ "$(id -u)" = 0 ] && [ -n "$OWNER" ] && [ "$OWNER" != root ] && command -v runuser >/dev/null 2>&1; then
        runuser -u "$OWNER" -- "$@"
    else
        "$@"
    fi
}
say() { printf '%s\n' "$*"; }
short() { printf '%s' "$1" | cut -c1-7; }
beep() { [ -x "$BEEP" ] && "$BEEP" "$1" >/dev/null 2>&1; return 0; }
record() { printf '%s %s\n' "$(date '+%F %T')" "$*" > "$STATE/last" 2>/dev/null; }

cd "$REPO" || exit 0
mkdir -p "$STATE" 2>/dev/null

# Only one update at a time (the timer can fire while an install is still going).
if command -v flock >/dev/null 2>&1; then
    exec 9>"$STATE/lock"
    flock -n 9 || exit 0
fi

BRANCH=${BALTA_BRANCH:-$(as_owner git rev-parse --abbrev-ref HEAD)}
[ -n "$BRANCH" ] && [ "$BRANCH" != HEAD ] || { say "update: the checkout is not on a branch, nothing to follow"; exit 0; }

# Asking the server is cheap; no network is simply "nothing new".
if ! as_owner timeout 60 git fetch --quiet origin "$BRANCH" 2>/dev/null; then
    [ "$FORCE" = 1 ] || exit 0
fi
OLD=$(as_owner git rev-parse HEAD)
NEW=$(as_owner git rev-parse "origin/$BRANCH" 2>/dev/null) || NEW=$OLD
[ "$OLD" != "$NEW" ] || [ "$FORCE" = 1 ] || exit 0

# Only ever move forward, and never over somebody's edits.
if [ "$OLD" != "$NEW" ] && ! as_owner git merge-base --is-ancestor "$OLD" "$NEW"; then
    say "update: this checkout and origin/$BRANCH have diverged: not updating"
    exit 0
fi
if ! as_owner git diff --quiet HEAD; then
    say "update: there are uncommitted changes in $REPO: not updating"
    exit 0
fi
# A commit that failed is not tried again every few minutes; a newer commit is.
if [ "$FORCE" = 1 ]; then rm -f "$STATE/failed-$NEW"; elif [ -e "$STATE/failed-$NEW" ]; then exit 0; fi

# ------------------------------------------------------------------------------------------------ go
beep update-start
if [ "$OLD" = "$NEW" ]; then say "update: re-installing $(short "$OLD") (forced)"; else say "update: $(short "$OLD") -> $(short "$NEW")"; fi
PREV_MODULES="$REPO/node_modules.previous"
rm -rf "$PREV_MODULES"
SNAPSHOT=0

roll_back() {
    reason=$1
    say "update FAILED ($reason). Going back to $(short "$OLD")."
    as_owner git reset --hard --quiet "$OLD"
    if [ "$SNAPSHOT" = 1 ] && [ -d "$PREV_MODULES" ]; then rm -rf "$REPO/node_modules"; as_owner mv "$PREV_MODULES" "$REPO/node_modules"; fi
    [ "$OLD" = "$NEW" ] || : > "$STATE/failed-$NEW"
    $SYSTEMCTL daemon-reload
    $SYSTEMCTL restart "$SERVICE"
    record "rolled back to $(short "$OLD") ($reason)"
    beep update-fail
    exit 1
}

PACKAGES_CHANGED=0
if [ "$OLD" != "$NEW" ]; then
    if as_owner git diff --name-only "$OLD" "$NEW" | grep -qE '^package(-lock)?\.json$'; then PACKAGES_CHANGED=1; fi
    as_owner git merge --ff-only --quiet "origin/$BRANCH" || roll_back "could not pull"
fi
[ -d "$REPO/node_modules" ] || PACKAGES_CHANGED=1

if [ "$PACKAGES_CHANGED" = 1 ]; then
    # keep the old packages (hard links: quick, no extra space) so a rollback does not need the network
    if [ -d "$REPO/node_modules" ]; then as_owner cp -al "$REPO/node_modules" "$PREV_MODULES" && SNAPSHOT=1; fi
    say "update: installing packages"
    as_owner "$NPM" ci --omit=dev --no-audit --no-fund >"$STATE/install.log" 2>&1 || { tail -n 10 "$STATE/install.log"; roll_back "npm ci failed, log: $STATE/install.log"; }
fi

# The new code has to at least parse before the running Hive is stopped for it.
as_owner "$NODE" --check "$REPO/src/index.js" >"$STATE/check.log" 2>&1 || { tail -n 10 "$STATE/check.log"; roll_back "the new code does not parse"; }

# The unit is a copy made by setup (the checkout's path is filled in); re-render it when the template changed.
if [ -f "$REPO/balta.service" ] && [ -f "/etc/systemd/system/$SERVICE.service" ] && [ "$OLD" != "$NEW" ] && as_owner git diff --name-only "$OLD" "$NEW" | grep -qx 'balta.service'; then
    sed "s#__USER__#$(stat -c %U "$REPO")#; s#__DIR__#$REPO#" "$REPO/balta.service" > "$STATE/unit.new" && cp "$STATE/unit.new" "/etc/systemd/system/$SERVICE.service"
    say "update: the service unit changed and was re-installed"
fi
# The sound program is part of the repository: when the update changed it, the installed copy follows (deploy/setup-beep.sh put it there the first time).
if [ -f "$REPO/deploy/hive-beep" ] && [ -x "$BEEP" ] && ! cmp -s "$REPO/deploy/hive-beep" "$BEEP"; then
    install -m 755 "$REPO/deploy/hive-beep" "$BEEP" && say "update: hive-beep was updated"
fi
$SYSTEMCTL daemon-reload

say "update: restarting $SERVICE on the new version"
$SYSTEMCTL restart "$SERVICE"
sleep "$STAY_UP"
$SYSTEMCTL is-active --quiet "$SERVICE" || roll_back "the new version did not stay up"
HEALTH=${BALTA_HEALTH_URL:-}
if [ -z "$HEALTH" ]; then
    PORT=$(grep -E '^PORT=' "$REPO/.env" 2>/dev/null | cut -d= -f2 | tr -d '\r ')
    HEALTH="http://127.0.0.1:${PORT:-8080}/giris"
fi
if [ "$HEALTH" != none ] && command -v curl >/dev/null 2>&1; then
    code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$HEALTH" 2>/dev/null)
    case "$code" in 2* | 3*) ;; *) roll_back "the panel did not answer ($HEALTH gave '$code')" ;; esac
fi
rm -rf "$PREV_MODULES"
record "updated to $(short "$NEW")"
say "update: now running $(short "$NEW")"
beep update-ok
exit 0
