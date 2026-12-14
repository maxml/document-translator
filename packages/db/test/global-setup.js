'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const KEYS = [
  'POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD',
  'MIGRATOR_DB_USER', 'MIGRATOR_DB_PASSWORD',
  'APP_DB_USER', 'APP_DB_PASSWORD',
];
const URL_VARS = ['DT_TEST_ADMIN_URL', 'DT_TEST_MIGRATOR_URL', 'DT_TEST_APP_URL'];

function docker(args) {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// The image of the compose database (compose/postgres/Dockerfile: the pinned image with the role script copied in). It
// is built, not run with the script mounted, so the modes of the clone's files do not matter. The build gets a Docker
// configuration directory of its own: the builder writes its state there, and the home directory may be read-only.
function buildImage() {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-pg-docker-'));
  let out;
  try {
    out = execFileSync('docker', ['build', '-q', path.join(ROOT, 'compose', 'postgres')], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, DOCKER_CONFIG: config },
    });
  } finally {
    fs.rmSync(config, { recursive: true, force: true });
  }
  const id = out.trim().split('\n').pop();
  if (!/^sha256:[0-9a-f]{64}$/.test(id)) throw new Error('cannot build the postgres image of compose/postgres: ' + id);
  return id;
}

function readEnv() {
  const text = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  const env = {};
  for (const key of KEYS) {
    const m = new RegExp('^' + key + '=(.*)$', 'm').exec(text);
    if (!m) throw new Error('missing ' + key + ' in .env.example');
    env[key] = m[1].trim();
  }
  return env;
}

function stopContainer(id) {
  for (const args of [['stop', id], ['rm', '-v', id]]) {
    try { docker(args); } catch (e) { /* ignore errors */ }
  }
  console.log('stopped container ' + id);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isReady(id, env) {
  const { POSTGRES_USER: user, POSTGRES_DB: db, APP_DB_USER: app } = env;
  try {
    docker(['exec', id, 'pg_isready', '-h', '127.0.0.1', '-U', user, '-d', db]);
  } catch (e) {
    return false;
  }
  try {
    const sql = "select 1 from pg_roles where rolname='" + app.replace(/'/g, "''") + "'";
    return docker(['exec', id, 'psql', '-U', user, '-d', db, '-tAc', sql]).trim() === '1';
  } catch (e) {
    return false;
  }
}

async function globalSetup() {
  if (URL_VARS.every((name) => process.env[name])) return;
  const image = buildImage();
  const env = readEnv();
  const envArgs = KEYS.flatMap((key) => ['-e', key + '=' + env[key]]).concat(['-e', 'TZ=UTC']);
  const id = docker([
    'run', '-d', '-p', '127.0.0.1::5432', ...envArgs,
    image, 'postgres', '-c', 'timezone=UTC', '-c', 'max_connections=200',
  ]).trim();
  const idFile = path.join(os.tmpdir(), 'dt020-pg-container-' + process.pid + '.id');
  fs.writeFileSync(idFile, id);
  process.env.DT_TEST_CONTAINER_ID_FILE = idFile;
  try {
    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) {
      ready = isReady(id, env);
      if (!ready) await sleep(1000);
    }
    if (!ready) throw new Error('postgres container ' + id + ' not ready after 60 tries');
    const first = docker(['port', id, '5432/tcp']).split('\n')[0].trim();
    const port = first.slice(first.lastIndexOf(':') + 1);
    if (!/^\d+$/.test(port)) throw new Error('cannot parse host port from "' + first + '"');
    const url = (u, p) => 'postgres://' + encodeURIComponent(u) + ':' + encodeURIComponent(p) + '@127.0.0.1:' + port + '/postgres';
    process.env.DT_TEST_ADMIN_URL = url(env.POSTGRES_USER, env.POSTGRES_PASSWORD);
    process.env.DT_TEST_MIGRATOR_URL = url(env.MIGRATOR_DB_USER, env.MIGRATOR_DB_PASSWORD);
    process.env.DT_TEST_APP_URL = url(env.APP_DB_USER, env.APP_DB_PASSWORD);
  } catch (err) {
    stopContainer(id);
    fs.rmSync(idFile, { force: true });
    delete process.env.DT_TEST_CONTAINER_ID_FILE;
    throw err;
  }
}

module.exports = globalSetup;
module.exports.stopContainer = stopContainer;
