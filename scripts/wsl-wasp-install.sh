#!/usr/bin/env bash
set -euo pipefail
export HOME=/root
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
cd /root/projects/open-saas-interview/template/app

node -e '
const fs = require("fs");
const p = "package.json";
let t = fs.readFileSync(p, "utf8");
t = t.replace("\"react-router\": \"^7.12.0\"", "\"react-router\": \"^8.0.1\"");
t = t.replace("\"vite\": \"^7.0.6\"", "\"vite\": \"^8.1.0\"");
t = t.replace("\"vitest\": \"^4.0.16\"", "\"vitest\": \"^4.1.9\"");
fs.writeFileSync(p, t);
console.log("patched package.json");
'

wasp install
wasp db migrate-dev --name add-ai-call-log
echo "==> migrate done"
