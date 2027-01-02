#!/bin/sh
set +x
set -eu
cd "$(dirname "$0")"
case "${DL_DEPLOYMENT:-}" in
  staging|production) ;;
  *) echo "Set DL_DEPLOYMENT to staging or production." >&2; exit 1 ;;
esac
if [ "${DL_INTEGRATION_TEST+x}${DL_TEST_SQLITE_DIR+x}" != "" ]; then
  echo "Remove local fixture settings before deployment." >&2
  exit 1
fi
if ! java -version 2>&1 | grep -Eq 'version "21([."]|$)'; then
  echo "Select Java 21." >&2
  exit 1
fi
sha256sum -c SHA256SUMS
# A managed credential takes precedence. Never execute a secrets file as shell code.
if [ "${DL_MAIL_TRANSPORT:-smtp}" = smtp ] && [ -z "${GMAIL_APP_PASSWORD:-}" ] && [ -n "${HOME:-}" ]; then
  mail_dir="$HOME/.deletelens"
  mail_file="$mail_dir/$DL_DEPLOYMENT.smtp"
  if [ -e "$mail_file" ]; then
    uid=$(id -u)
    if [ -L "$mail_dir" ] || [ -L "$mail_file" ] || [ ! -f "$mail_file" ] ||
       [ "$(stat -c %u:%a "$mail_dir")" != "$uid:700" ] ||
       [ "$(stat -c %u:%a "$mail_file")" != "$uid:600" ]; then
      echo 'Refusing unsafe SMTP file permissions or ownership.' >&2
      exit 1
    fi
    {
      IFS= read -r mail_sender
      IFS= read -r GMAIL_APP_PASSWORD
    } < "$mail_file"
    if [ "${GMAIL_USER:-$mail_sender}" != "$mail_sender" ]; then
      echo 'SMTP sender does not match GMAIL_USER.' >&2
      exit 1
    fi
    export GMAIL_USER="$mail_sender" GMAIL_APP_PASSWORD DL_MAIL_TRANSPORT=smtp
  fi
fi
exec java @jvm.options -jar deletelens-cloud.jar
