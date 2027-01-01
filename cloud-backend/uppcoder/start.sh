#!/bin/sh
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
exec java @jvm.options -jar deletelens-cloud.jar
