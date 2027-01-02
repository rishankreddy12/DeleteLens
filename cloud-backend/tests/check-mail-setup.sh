#!/usr/bin/env bash
# Offline smoke test. No host credentials or persistent volumes.
set -euo pipefail
export HOME
HOME=$(mktemp -d)
cd "$HOME"
cp /release/*.sh .
bash -n configure-mail.sh
sh -n start.sh
sha256sum start.sh configure-mail.sh > SHA256SUMS
cat > java <<'STUB'
#!/bin/sh
if [ "$1" = -version ]; then echo 'openjdk version "21.0.1"'; exit; fi
if [ "$DL_DEPLOYMENT" = production ]; then
  test -z "${GMAIL_APP_PASSWORD:-}"
else
  test "$GMAIL_APP_PASSWORD" = abcdefghijklmnop && test "$GMAIL_USER" = owner@example.test && test "$DL_MAIL_TRANSPORT" = smtp
fi
STUB
chmod 700 java
export PATH="$HOME:$PATH"
simulate() {
  { sleep 0.3; printf 'owner@example.test\n'; sleep 0.3; printf '%s\n' "$1"; } |
    script -qec 'bash configure-mail.sh staging' /dev/null > transcript
}
simulate 'abcd efgh ijkl mnop'
grep -q 'Saved SMTP settings for staging' transcript
if grep -q 'abcd' transcript; then exit 1; fi
echo 'Masked input passed'
export DL_DEPLOYMENT=staging
sh start.sh
if simulate 'bad'; then exit 1; fi
sh start.sh
DL_DEPLOYMENT=production sh start.sh
if GMAIL_USER=other@example.test sh start.sh; then exit 1; fi
chmod 644 .deletelens/staging.smtp
if sh start.sh; then exit 1; fi
echo 'Private storage, preservation, isolation and unsafe file rejection passed'
