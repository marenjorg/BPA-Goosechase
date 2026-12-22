#!/bin/bash
set -eu
install -d -m 700 -o webapp -g webapp /var/lib/scout
node --test server.test.js auth.test.js
