'use strict';
// Runs before "npm start": installs dependencies the first time.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = path.join(__dirname, '..');
if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error(`This app needs Node.js 22 or newer. You have ${process.version}. Download it from https://nodejs.org`);
  process.exit(1);
}
const { dependencies } = require('../package.json');
const installed = name => fs.existsSync(path.join(root, 'node_modules', name, 'package.json'));
if (!Object.keys(dependencies).every(installed)) {
  console.log('First run: installing what the app needs (internet required)...');
  // --ignore-scripts: the database package ships ready-built, so nothing needs compiling.
  execSync('npm ci --ignore-scripts --no-audit --no-fund', { cwd: root, stdio: 'inherit' });
}
