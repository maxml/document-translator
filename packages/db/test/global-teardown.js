'use strict';

const fs = require('node:fs');
const { stopContainer } = require('./global-setup.js');

module.exports = async function globalTeardown() {
  const file = process.env.DT_TEST_CONTAINER_ID_FILE;
  if (!file || !fs.existsSync(file)) return;
  const id = fs.readFileSync(file, 'utf8').trim();
  if (/^[0-9a-f]{12,64}$/.test(id)) stopContainer(id);
  fs.rmSync(file, { force: true });
};
