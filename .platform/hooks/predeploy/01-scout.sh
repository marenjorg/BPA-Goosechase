#!/bin/bash
set -eu
install -d -m 700 -o webapp -g webapp /var/lib/scout
if [ ! -s /etc/scout/rds-ca.pem ]; then
  install -d -m 755 /etc/scout
  curl -fsS --retry 3 https://truststore.pki.rds.amazonaws.com/us-east-2/us-east-2-bundle.pem -o /etc/scout/rds-ca.pem
fi
node --test server.test.js auth.test.js
