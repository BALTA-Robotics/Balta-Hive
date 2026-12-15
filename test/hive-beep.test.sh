#!/bin/sh
# deploy/hive-beep against a fake console (a file) with stubbed system commands: every sound plays, unknown names are refused, quiet hours keep only the urgent ones,
# the same sound is not repeated at once, and the boot report says ok / not ok per part in the documented order.
HERE=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fails=0
ok() { printf 'ok   - %s\n' "$1"; }
bad() { printf 'FAIL - %s\n' "$1"; fails=$((fails + 1)); }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }

mkdir -p "$T/bin" "$T/state"
export HIVE_BEEP_NOROOT=1 HIVE_BEEP_TTY="$T/tty" HIVE_BEEP_STATE="$T/state" HIVE_MUTE_FILE="$T/mute" HIVE_STATUS_FILE="$T/status.env" HIVE_BEEP_CONF=/nonexistent HIVE_BEEP_SLEEP=true
export PATH="$T/bin:$PATH"
# stubs for the report: network ok, ollama ok, balta ok unless told otherwise
cat > "$T/bin/ip" <<'S'
#!/bin/sh
echo "default via 10.0.0.1 dev wlan0"
S
cat > "$T/bin/ping" <<'S'
#!/bin/sh
[ -e "$STUB_NET_DOWN" ]  && exit 1; exit 0
S
cat > "$T/bin/systemctl" <<'S'
#!/bin/sh
# systemctl is-active --quiet <unit>
for last; do :; done
[ -e "$STUB_DOWN_PREFIX$last" ] && exit 3; exit 0
S
cat > "$T/bin/curl" <<'S'
#!/bin/sh
exit 0
S
chmod +x "$T/bin/"*
export STUB_NET_DOWN="$T/net-down" STUB_DOWN_PREFIX="$T/down-"
B="sh $HERE/deploy/hive-beep"
# only real tones (a pitch followed by a duration and the bell), not the "restore the default pitch" at the end
freqs() { grep -aoP '\[10;\K[0-9]+(?=\]\x1b\[11;[0-9]+\]\x07)' "$T/tty" | tr '\n' ' '; }
: > "$T/tty"

for e in boot shutdown net-up net-down svc-up svc-down wa-qr wa-ok wa-lost wa-logout emergency-high emergency-critical emergency-resolved sync-fail sync-ok update-start update-ok update-fail warn; do
  : > "$T/tty"; rm -f "$T/state/last-$e" "$T/state/quiet-until"
  HIVE_BEEP_FORCE=1 $B $e
  check "$e makes a sound" '[ -s "$T/tty" ]'
done
# net-up / svc-up are skipped in the first minute or two of a boot (the report covers them): not testable by uptime, covered by FORCE only

: > "$T/tty"; $B nonsense 2>/dev/null; rc=$?
check "an unknown sound is refused" '[ $rc -eq 2 ] && [ ! -s "$T/tty" ]'

# shapes: rising = good, falling = bad
: > "$T/tty"; HIVE_BEEP_FORCE=1 $B wa-ok;  set -- $(freqs); a=$1; e=$5; check "wa-ok rises" '[ "$a" -lt "$e" ]'
: > "$T/tty"; HIVE_BEEP_FORCE=1 $B svc-down; set -- $(freqs); a=$1; b=$2; c=$3; check "svc-down falls" '[ "$a" -gt "$b" ] && [ "$b" -gt "$c" ]'
: > "$T/tty"; HIVE_BEEP_FORCE=1 $B emergency-critical; check "critical is longer than high" '[ "$(freqs | wc -w)" -gt 15 ]'
: > "$T/tty"; HIVE_BEEP_FORCE=1 $B emergency-high; check "high is the short siren (8 tones)" '[ "$(freqs | wc -w)" -eq 8 ]'

# quiet hours
$B mute >/dev/null
: > "$T/tty"; $B wa-ok;               check "muted: ordinary sounds are silent" '[ ! -s "$T/tty" ]'
: > "$T/tty"; $B emergency-critical;  check "muted: an emergency still plays" '[ -s "$T/tty" ]'
: > "$T/tty"; $B svc-down;            check "muted: a service down still plays" '[ -s "$T/tty" ]'
$B unmute >/dev/null

# the same sound is not repeated at once
rm -f "$T/state/last-wa-lost"
: > "$T/tty"; $B wa-lost; first=$(wc -c < "$T/tty")
: > "$T/tty"; $B wa-lost
check "a repeat within the cooldown is skipped" '[ "$first" -gt 0 ] && [ ! -s "$T/tty" ]'

# an update silences the restarts it causes
rm -f "$T/state/"*; : > "$T/tty"; $B update-start; : > "$T/tty"; HIVE_BEEP_FORCE= $B svc-up
check "svc-up is quiet right after update-start" '[ ! -s "$T/tty" ]'

# the report: 1 network, 2 ollama, 3 balta, 4 WhatsApp, 5 superapp, then the chime
rep() { : > "$T/tty"; $B report; set -- $(freqs); echo "$*"; }
printf 'whatsapp=linked\nsuperapp=ok\n' > "$T/status.env"
all=$(rep); check "report: all ok = five high ticks then a rising chime" '[ "$all" = "880 880 880 880 880 784 1047" ]'
printf 'whatsapp=qr\nsuperapp=ok\n' > "$T/status.env"
qr=$(rep);  check "report: WhatsApp waiting for the QR = a low fourth tone and a falling chime" '[ "$qr" = "880 880 880 330 880 659 415 349" ]'
printf 'whatsapp=linked\nsuperapp=off\n' > "$T/status.env"
off=$(rep); check "report: superapp not set up is skipped (four ticks)" '[ "$off" = "880 880 880 880 784 1047" ]'
: > "$T/down-ollama"; printf 'whatsapp=linked\nsuperapp=fail\n' > "$T/status.env"
two=$(rep); check "report: ollama down and superapp failing = low second and fifth tones" '[ "$two" = "880 330 880 880 330 659 415 349" ]'
rm -f "$T/down-ollama"; : > "$T/net-down"
net=$(rep); check "report: network down = low first tone" '[ "$(echo $net | cut -d" " -f1)" = 330 ]'

# health: warns once per problem
rm -f "$T/net-down"
cat > "$T/bin/df" <<'S'
#!/bin/sh
printf 'Use%%\n 95%%\n'
S
chmod +x "$T/bin/df"; rm -f "$T/state/warn-"*
: > "$T/tty"; $B health; check "health: a full disk warns" '[ -s "$T/tty" ]'
: > "$T/tty"; $B health; check "health: ...and only once until it clears" '[ ! -s "$T/tty" ]'

[ "$fails" -eq 0 ] && echo "all hive-beep checks passed" || { echo "$fails hive-beep check(s) failed"; exit 1; }
