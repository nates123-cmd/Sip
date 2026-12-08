#!/bin/zsh
# One-time setup for the wine.com <-> Sip sync on Nate's Mac. Safe to re-run:
# it refreshes the installed scripts and keeps the existing key and login.
#
#   zsh sync/setup.sh
#
# 1. Copies the sync into ~/Library/Application Support/sip-winecom/app and
#    installs Playwright there (no browser download: it drives real Chrome).
# 2. Writes .env with Sip's Supabase service key, fetched through the
#    supabase CLI you are already logged in to. Never printed.
# 3. Opens Chrome on wine.com for you to Sign in with Apple, once.
# 4. Installs launchd job com.nate.sip-winecom: once a day at 9 AM (a run
#    missed while the Mac sleeps fires on wake).
# 5. Runs a dry pass and shows what the first real pass will do.
set -euo pipefail

HERE=${0:A:h}
APP="$HOME/Library/Application Support/sip-winecom"
REF=xsmnfcmtbpeaccnyinkr
URL="https://$REF.supabase.co"
NODE=/opt/homebrew/bin/node
PLIST="$HOME/Library/LaunchAgents/com.nate.sip-winecom.plist"
LOGDIR="$HOME/.local/state/sip-winecom"

mkdir -p "$APP/app" "$LOGDIR"
chmod 700 "$APP"

echo "1/5 installing the sync"
cp "$HERE/winecom-sync.mjs" "$HERE/winecom-login.mjs" "$HERE/package.json" "$APP/app/"
( cd "$APP/app" && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --silent --no-audit --no-fund )

if [[ -f "$APP/.env" ]]; then
  echo "2/5 key already saved, keeping it"
else
  echo "2/5 fetching Sip's service key from the supabase CLI"
  KEY=$(supabase projects api-keys --project-ref $REF -o json 2>/dev/null \
    | /usr/bin/python3 -c "import json,sys; print(next(k['api_key'] for k in json.load(sys.stdin) if k.get('name')=='service_role'))")
  if [[ -z "$KEY" ]]; then echo "could not read the key (run: supabase login), stopping"; exit 1; fi
  # Owner = whoever owns the October wine.com import rows (Nate). Also proves the key works.
  OWNER=$(curl -sf "$URL/rest/v1/sip_tastings?select=user_id&source=eq.import&category=eq.wine&limit=1" \
    -H "apikey: $KEY" -H "Authorization: Bearer $KEY" \
    | /usr/bin/python3 -c "import json,sys; d=json.load(sys.stdin); print(d[0]['user_id'] if d else '')")
  if [[ -z "$OWNER" ]]; then echo "key did not work against Sip, stopping"; exit 1; fi
  umask 077
  printf 'SUPABASE_URL=%s\nSUPABASE_SERVICE_KEY=%s\nSIP_OWNER_ID=%s\n' "$URL" "$KEY" "$OWNER" > "$APP/.env"
  unset KEY
  echo "    saved (owner ${OWNER:0:8}...)"
fi

if [[ -d "$APP/chrome-profile/Default" ]]; then
  echo "3/5 Chrome profile exists. To sign in again: $NODE \"$APP/app/winecom-login.mjs\""
else
  echo "3/5 Chrome opens on wine.com: Sign in with Apple, check MyWine, then CLOSE the window"
  "$NODE" "$APP/app/winecom-login.mjs"
fi

echo "4/5 installing launchd job (once a day, 9 AM)"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.nate.sip-winecom</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>$APP/app/winecom-sync.mjs</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>9</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>$LOGDIR/launchd.out.log</string>
  <key>StandardErrorPath</key><string>$LOGDIR/launchd.err.log</string>
</dict>
</plist>
PL

echo "5/5 dry run (writes nothing)"
"$NODE" "$APP/app/winecom-sync.mjs" --dry-run | tail -40

launchctl bootout gui/$(id -u)/com.nate.sip-winecom 2>/dev/null || true
launchctl bootstrap gui/$(id -u) "$PLIST"
launchctl kickstart gui/$(id -u)/com.nate.sip-winecom
echo
echo "Done. The first real pass starts now and then runs once a day at 9 AM. Log: $LOGDIR/sync.log"
