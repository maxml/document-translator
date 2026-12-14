#!/usr/bin/env bash
# Probe for record 0006: the same two pages (a sign-in page and a protected page that shows progress from an event
# stream) built in three options: Next.js, a single-page app served by the API, and server-rendered templates.
# Prints per option whether the protected page is refused before any script runs without a session cookie, the size of
# the client JavaScript, and the build time. Dependencies are installed in this folder. Output goes to stdout and to
# output/run-output.txt. The script refuses to start when the load average is above 20.

set -u
set -o pipefail

cd "$(dirname "$0")" || exit 1

read -r load _ < /proc/loadavg
if [ "${load%%.*}" -ge 20 ]; then
  echo "FAILED: load above 20 ($load), not starting"
  exit 1
fi

if [ -f package-lock.json ]; then
  npm ci --no-audit --no-fund >/dev/null || { echo "FAILED: npm ci"; exit 1; }
else
  npm install --no-audit --no-fund >/dev/null || { echo "FAILED: npm install"; exit 1; }
fi

mkdir -p output
{
  echo "installed versions (registry read $(date +%F)):"
  node -e "
    const fs = require('fs');
    for (const name of Object.keys(require('./package.json').dependencies).sort()) {
      console.log('  ' + name + ' ' + JSON.parse(fs.readFileSync('node_modules/' + name + '/package.json', 'utf8')).version);
    }"
  node measure.mjs
} 2>&1 | tee output/run-output.txt
exit "${PIPESTATUS[0]}"
