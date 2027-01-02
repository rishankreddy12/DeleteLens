#!/usr/bin/env bash
# Run on the stack as the same non-root user as start.sh, in a private terminal.
set +x
set -euo pipefail
umask 077
export LC_ALL=C
if [[ $# != 1 || ! $1 =~ ^(staging|production)$ || ! -t 0 || ! -t 1 ]]; then
  echo 'Use a private terminal and run bash configure-mail.sh staging or production.' >&2
  exit 1
fi
if [[ $EUID == 0 || ${HOME:-} != /* || $HOME == / || ! -O $HOME ]]; then
  echo 'Use the app user with a private home directory.' >&2
  exit 1
fi
dir="$HOME/.deletelens"
if [[ ! -e $dir ]]; then mkdir -m 700 -- "$dir"; fi
if [[ -L $dir || ! -d $dir || ! -O $dir || $(stat -c %a "$dir") != 700 ]]; then
  echo 'The mail directory must be private and owned by the application user.' >&2
  exit 1
fi
read -r -p "Sender email ($1): " sender
if [[ ! $sender =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]]; then
  echo 'Invalid sender email.' >&2
  exit 1
fi
IFS= read -rs -p 'Google app password (hidden): ' pass
printf '\n'
pass=${pass// /}
if [[ ! $pass =~ ^[A-Za-z0-9]{16}$ ]]; then
  echo 'Expected a 16-character app password. No settings changed.' >&2
  exit 1
fi
file=$(mktemp "$dir/.mail.XXXXXXXX")
trap 'rm -f -- "$file"' EXIT
printf '%s\n%s\n' "$sender" "$pass" > "$file"
unset pass
mv -fT -- "$file" "$dir/$1.smtp"
trap - EXIT
printf 'Saved SMTP settings for %s. Restart the matching service to apply them.\n' "$1"
