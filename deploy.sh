#!/bin/bash
set -euo pipefail
cd /opt/scout-source
# The EC2 action runs as root. Run all repository code as an unprivileged user.
id scout >/dev/null 2>&1 || useradd --system --home /var/lib/scout --shell /sbin/nologin scout
install -d -m 700 -o scout -g scout /var/lib/scout
install -d -m 755 /opt/scout
release=$(mktemp -d /opt/scout/release.XXXXXXXX)
cp -R package.json package-lock.json public auth.js database.js photo-storage.js server.js server.test.js "$release/"
chown -R scout:scout "$release"
cd "$release"
runuser -u scout -- npm ci --omit=dev --ignore-scripts --no-audit --no-fund
runuser -u scout -- node --test server.test.js
chown -R root:root "$release"
chmod -R u=rwX,go=rX "$release"
cat >/etc/systemd/system/scout.service <<'UNIT'
[Unit]
Description=Scout photo scavenger hunts
After=network.target
[Service]
User=scout
WorkingDirectory=/opt/scout/current
Environment=SCOUT_DATA_DIR=/var/lib/scout
ExecStart=/usr/bin/node server.js
Restart=on-failure
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/scout
ProtectHome=true
IPAddressDeny=any
IPAddressAllow=localhost
[Install]
WantedBy=multi-user.target
UNIT
previous=$(readlink /opt/scout/current || true)
ln -sfn "$release" /opt/scout/current
systemctl daemon-reload
systemctl enable scout
systemctl restart scout
if ! curl -fsS --retry 8 --retry-connrefused --retry-delay 2 http://127.0.0.1:3000/ | grep -q 'Scout'; then
  if [ -n "$previous" ]; then
    ln -sfn "$previous" /opt/scout/current
    systemctl restart scout
  fi
  exit 1
fi
for dir in /opt/scout/release.*; do
  if [[ "$dir" != "$previous" && "$dir" != "$release" ]]; then rm -rf -- "$dir"; fi
done
