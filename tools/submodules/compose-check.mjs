import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';

const CREDENTIAL = /(PASSWORD|PASSWD|SECRET|TOKEN|API_KEY|PRIVATE_KEY)/i;
const CREDENTIAL_SUFFIX = /_(?:PASSWORD|SECRET|TOKEN)$/i;
const BARE_REFERENCE = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
const HTTP_PROBE = /^http:\/\/[a-z0-9._-]+:\d+\/\S*$/;
const NAMED_PROBE = /^check:[a-z][a-z0-9_]*$/;
const DEFAULT_INTERPOLATION = /\$\{([A-Za-z_][A-Za-z0-9_]*):?[-=?+][^}]*\}/g;

function isMapping(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCredentialName(name) {
  return CREDENTIAL.test(name) || CREDENTIAL_SUFFIX.test(name);
}

function errorDetail(error) {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0];
}

function probeLabel(labels) {
  if (isMapping(labels) && Object.hasOwn(labels, 'health.probe')) {
    return { found: true, value: labels['health.probe'] };
  }
  if (Array.isArray(labels)) {
    for (const item of labels) {
      if (typeof item !== 'string') continue;
      const equals = item.indexOf('=');
      if (equals < 0 || item.slice(0, equals) !== 'health.probe') continue;
      return { found: true, value: item.slice(equals + 1) };
    }
  }
  return { found: false };
}

function checkEnvironment(environment, report) {
  const entries = [];
  if (isMapping(environment)) {
    entries.push(...Object.entries(environment));
  } else if (Array.isArray(environment)) {
    for (const item of environment) {
      if (typeof item !== 'string') continue;
      const equals = item.indexOf('=');
      entries.push(
        equals < 0
          ? [item, null]
          : [item.slice(0, equals), item.slice(equals + 1)],
      );
    }
  }
  for (const [key, value] of entries) {
    if (!isCredentialName(key)) continue;
    if (value === null || value === undefined || value === '') continue;
    if (typeof value === 'string' && BARE_REFERENCE.test(value)) continue;
    report(`environment key ${key} has a literal credential value`);
  }
}

// Recursively inspect every string in the service definition.
function credentialDefaults(value, found = [], seen = new Set()) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(DEFAULT_INTERPOLATION)) {
      if (isCredentialName(match[1])) found.push(match[1]);
    }
  } else if (value !== null && typeof value === 'object') {
    if (seen.has(value)) return found;
    seen.add(value);
    for (const child of Object.values(value)) {
      credentialDefaults(child, found, seen);
    }
  }
  return found;
}

export function checkCompose(dir) {
  const errors = [];
  const records = [];
  let files;
  try {
    files = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.yml'))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    return {
      errors: [
        `${basename(dir) || dir}: -: cannot read compose directory: ${errorDetail(error)}`,
      ],
      services: 0,
      fragments: 0,
    };
  }
  let serviceCount = 0;
  for (const file of files) {
    const report = (service, message) => {
      errors.push(`${file}: ${service}: ${message}`);
    };
    let fragment;
    try {
      fragment = parse(readFileSync(join(dir, file), 'utf8'));
    } catch (error) {
      report('-', `cannot read or parse fragment: ${errorDetail(error)}`);
      continue;
    }
    if (!isMapping(fragment)) {
      report('-', 'fragment is not a YAML mapping');
      continue;
    }
    const serviceMap = isMapping(fragment.services) ? fragment.services : {};
    for (const [name, definition] of Object.entries(serviceMap)) {
      serviceCount += 1;
      const service = isMapping(definition) ? definition : {};
      const record = { file, name, service, oneShot: false };
      records.push(record);
      const serviceReport = (message) => report(name, message);
      if (!isMapping(service.healthcheck) || !Object.hasOwn(service.healthcheck, 'test')) {
        serviceReport('no healthcheck mapping with a test');
      }
      const label = probeLabel(service.labels);
      if (!label.found) {
        serviceReport('no health.probe label');
      } else {
        const value = String(label.value);
        if (!HTTP_PROBE.test(value) && !NAMED_PROBE.test(value) && value !== 'one-shot') {
          serviceReport(`invalid health.probe label ${JSON.stringify(value)}`);
        }
        record.oneShot = value === 'one-shot';
      }
      checkEnvironment(service.environment, serviceReport);
      for (const nameWithDefault of credentialDefaults(definition)) {
        serviceReport(`credential interpolation ${nameWithDefault} must not define a default`);
      }
    }
  }
  // One-shot wiring is checked after all fragments have been read.
  for (const record of records.filter((candidate) => candidate.oneShot)) {
    const completed = records.some((candidate) => {
      if (candidate.name !== 'api') return false;
      const dependencies = candidate.service.depends_on;
      if (!isMapping(dependencies) || !Object.hasOwn(dependencies, record.name)) {
        return false;
      }
      const dependency = dependencies[record.name];
      return isMapping(dependency)
        && dependency.condition === 'service_completed_successfully';
    });
    if (!completed) {
      errors.push(
        `${record.file}: ${record.name}: one-shot service ${record.name} must be a dependency of api with condition service_completed_successfully (completed successfully)`,
      );
    }
  }
  return { errors, services: serviceCount, fragments: files.length };
}

function runCli() {
  const args = process.argv.slice(2);
  const flag = args.indexOf('--dir');
  const dir = flag >= 0 && args[flag + 1] ? args[flag + 1] : 'compose';
  const result = checkCompose(dir);
  if (result.errors.length > 0) {
    for (const error of result.errors) console.log(error);
    process.exitCode = 1;
    return;
  }
  console.log(`compose-check: ok (${result.services} services in ${result.fragments} fragments)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli();
}
