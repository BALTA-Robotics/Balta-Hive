#!/bin/sh
# deploy/update.sh against a throwaway git remote, with a fake systemctl and npm: pulls and restarts, stays put when there is nothing new, rolls back a
# commit that does not parse or does not stay up (and does not retry it), refuses diverged / edited checkouts, restores packages on a rollback.
HERE=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fails=0
ok() { printf 'ok   - %s\n' "$1"; }
bad() { printf 'FAIL - %s\n' "$1"; fails=$((fails + 1)); }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }

cat > "$T/systemctl" <<'SH'
#!/bin/sh
echo "$*" >> "$FAKE_LOG"
case "$1" in
  is-active) [ ! -e "$FAKE_DOWN" ] ;;
  restart) [ -e "$FAKE_CRASH_ON" ] && grep -q "$(cat "$FAKE_CRASH_ON")" "$FAKE_REPO/src/index.js" && touch "$FAKE_DOWN" || rm -f "$FAKE_DOWN"; true ;;
  *) true ;;
esac
SH
cat > "$T/npm" <<'SH'
#!/bin/sh
echo "npm $*" >> "$FAKE_LOG"
mkdir -p node_modules && echo "$(git rev-parse --short HEAD)" > node_modules/.installed
SH
cat > "$T/beep" <<'SH'
#!/bin/sh
echo "$1" >> "$FAKE_BEEPS"
SH
chmod +x "$T/systemctl" "$T/npm" "$T/beep"

export FAKE_BEEPS="$T/beeps.log" FAKE_LOG="$T/calls.log" FAKE_DOWN="$T/down" FAKE_CRASH_ON="$T/crash-on" FAKE_REPO="$T/work"
git -c init.defaultBranch=main init -q --bare "$T/origin.git"
git clone -q "$T/origin.git" "$T/work" 2>/dev/null
cd "$T/work" && git config user.email t@t && git config user.name t && git checkout -q -b main 2>/dev/null
mkdir -p src deploy data && cp "$HERE/deploy/update.sh" deploy/update.sh
echo '{"name":"x"}' > package.json; echo '{"lock":1}' > package-lock.json
echo "console.log('v1')" > src/index.js
printf 'node_modules/\ndata/\n.env\nnode_modules.previous/\n' > .gitignore
git add -A && git commit -qm v1 && git push -q -u origin main 2>/dev/null
echo "session" > data/wa-session; echo "PANEL_PASSWORD=x" > .env
mkdir -p node_modules && echo v1 > node_modules/.installed

# a second clone that "the developer" pushes from
git clone -q "$T/origin.git" "$T/dev" 2>/dev/null && (cd "$T/dev" && git config user.email t@t && git config user.name t)
push() { (cd "$T/dev" && git pull -q origin main 2>/dev/null; eval "$1"; git add -A && git commit -qm "$2" && git push -q origin main); }

run() { : > "$FAKE_LOG"; : > "$FAKE_BEEPS"; BALTA_REPO="$T/work" BALTA_STATE="$T/state" BALTA_STAY_UP=0 BALTA_HEALTH_URL=none BEEP="$T/beep" SYSTEMCTL="$T/systemctl" NPM="$T/npm" sh "$T/work/deploy/update.sh" "$@" > "$T/out.log" 2>&1; }
head_of() { git -C "$T/work" rev-parse --short HEAD; }

run
check "nothing new: no restart, nothing touched" '! grep -q restart "$FAKE_LOG" && [ ! -e "$T/state/last" ]'

push "echo \"console.log('v2')\" > src/index.js" v2
run
check "a new commit is pulled and Hive restarted" 'grep -q "restart balta" "$FAKE_LOG" && grep -q v2 "$T/work/src/index.js" && grep -q "updated to" "$T/state/last"'
check "the update says so: start, then ok" '[ "$(cat "$FAKE_BEEPS")" = "update-start
update-ok" ]'
check "packages are not reinstalled when only code changed" '! grep -q "^npm" "$FAKE_LOG"'
check "the data folder and .env are untouched" '[ "$(cat "$T/work/data/wa-session")" = session ] && [ "$(cat "$T/work/.env")" = PANEL_PASSWORD=x ]'

GOOD=$(head_of)
push "echo 'this is not (valid js' > src/index.js" broken
run
check "a commit that does not parse is rolled back" '[ "$(head_of)" = "$GOOD" ] && grep -q "rolled back" "$T/state/last"'
check "...and the failure is announced" 'grep -qx update-fail "$FAKE_BEEPS"'
check "...and Hive is restarted on the old version" 'grep -q "restart balta" "$FAKE_LOG"'
run
check "...and a failed commit is not tried again" '! grep -q restart "$FAKE_LOG"'

push "echo \"console.log('v3 CRASHES')\" > src/index.js" crashing
echo "CRASHES" > "$T/crash-on"
run
check "a version that does not stay up is rolled back" '[ "$(head_of)" = "$GOOD" ] && grep -q "did not stay up" "$T/out.log"'
rm -f "$T/crash-on" "$T/down"

push "echo '{\"lock\":2}' > package-lock.json; echo \"console.log('v4')\" > src/index.js" v4
run
check "a changed lockfile reinstalls the packages" 'grep -q "^npm ci" "$FAKE_LOG" && grep -q updated "$T/state/last"'
check "the old packages snapshot is cleaned up after a good update" '[ ! -d "$T/work/node_modules.previous" ]'

GOOD4=$(head_of)
# the sound program travels with the repository: a changed deploy/hive-beep replaces the installed copy
push "mkdir -p deploy; echo '#!/bin/sh' > deploy/hive-beep; echo 'echo new >> \"\$FAKE_BEEPS\"' >> deploy/hive-beep" beep-v2
run
check "an updated hive-beep replaces the installed one" 'cmp -s "$T/work/deploy/hive-beep" "$T/beep" && grep -q "hive-beep was updated" "$T/out.log"'
printf '#!/bin/sh\necho "$1" >> "$FAKE_BEEPS"\n' > "$T/beep"; GOOD4=$(head_of)
push "echo '{\"lock\":3}' > package-lock.json; echo 'syntax error here (' > src/index.js" v5-bad
run
check "a rollback after an install brings the old packages back" '[ "$(head_of)" = "$GOOD4" ] && [ -f "$T/work/node_modules/.installed" ] && [ ! -d "$T/work/node_modules.previous" ]'

echo "local edit" >> "$T/work/src/index.js"
push "echo \"console.log('v6')\" > src/other.js" v6
run
check "uncommitted edits stop the update" '! grep -q restart "$FAKE_LOG" && grep -q uncommitted "$T/out.log"'
git -C "$T/work" checkout -q -- src/index.js

run --force
check "--force retries a commit that failed before" 'grep -q "restart balta" "$FAKE_LOG"'

if [ "$fails" -eq 0 ]; then echo "all update checks passed"; else echo "$fails update check(s) failed"; cat "$T/out.log"; exit 1; fi
