import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';

const CREDENTIAL = /(PASSWORD|PASSWD|SECRET|TOKEN|API_KEY|PRIVATE_KEY)/i;
const CREDENTIAL_SUFFIX = /_(?:PASSWORD|SECRET|TOKEN)$/i;
const BARE_REFERENCE = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
const HTTP_PROBE = /^http:\/\/[a-z0-9._-]+:\d+\/\S*$/;
const NAMED_PROBE = /^check:[a-z][a-z0-9_]*$/;
const DEFAULT_INTERPOLATION = /\$\{([A-Za-z_][A-Za-z0-9_]*):?[-=?+][^}]*\}/g;
const URL_PASSWORD = /[a-z][a-z0-9+.-]*:\/\/[^\s:@\/]+:([^\s@\/]+)@/gi;
const ASSIGNMENT = /(password|passwd|pwd|secret|token|api[_-]?key|private[_-]?key)\s*[=:]\s*(\S+)/gi;
const SECRET_FLAG = /^--?(password|passwd|token|secret|api-key)$/i;
const REFERENCE = /^\$?\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
const SHELL_REFERENCE = /^(?:\$?\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$[A-Za-z_][A-Za-z0-9_]*)$/;
const ROOT_NAMES = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml'];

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

function includeEntries(document) {
  if (!isMapping(document) || !Array.isArray(document.include)) return [];
  const paths = [];
  for (const item of document.include) {
    if (typeof item === 'string') {
      paths.push(item);
    } else if (isMapping(item) && typeof item.path === 'string') {
      paths.push(item.path);
    } else if (isMapping(item) && Array.isArray(item.path)) {
      paths.push(...item.path.filter((entry) => typeof entry === 'string'));
    }
  }
  return paths;
}

// Load every file in `start` plus everything reachable through include: entries.
function loadFiles(start, errors) {
  const loaded = new Map();
  const queue = start.map((path) => ({ path: resolve(path) }));
  while (queue.length > 0) {
    const { path, from, entry } = queue.shift();
    if (loaded.has(path)) continue;
    const item = { path, file: basename(path), document: undefined, failure: undefined };
    let text;
    try {
      text = readFileSync(path, 'utf8');
    } catch (error) {
      if (from !== undefined) {
        errors.push(`${basename(from)}: -: cannot read included file ${entry}`);
        continue;
      }
      item.failure = errorDetail(error);
    }
    if (text !== undefined) {
      try {
        item.document = parse(text);
      } catch (error) {
        item.failure = errorDetail(error);
      }
    }
    loaded.set(path, item);
    for (const include of includeEntries(item.document)) {
      queue.push({ path: resolve(dirname(path), include), from: path, entry: include });
    }
  }
  return [...loaded.values()];
}

function findRoot(stackDir) {
  for (const name of ROOT_NAMES) {
    const path = join(stackDir, name);
    if (existsSync(path)) return resolve(path);
  }
  return undefined;
}

// Collect every string value below a definition; mapping keys are never visited.
function collectStrings(value, found = [], seen = new Set()) {
  if (typeof value === 'string') {
    found.push(value);
  } else if (value !== null && typeof value === 'object') {
    if (seen.has(value)) return found;
    seen.add(value);
    for (const child of Object.values(value)) {
      collectStrings(child, found, seen);
    }
  }
  return found;
}

function checkConnectionStrings(service, report) {
  for (const text of collectStrings(service)) {
    for (const match of text.matchAll(URL_PASSWORD)) {
      if (REFERENCE.test(match[1])) continue;
      report('connection string with a password literal');
    }
  }
}

function commandItems(value) {
  if (typeof value === 'string') return [value];
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item !== null && typeof item !== 'object')
    .map(String);
}

function checkCommands(service, report) {
  const probe = isMapping(service.healthcheck) ? service.healthcheck.test : undefined;
  for (const field of [service.command, service.entrypoint, probe]) {
    const items = commandItems(field);
    items.forEach((item, index) => {
      for (const match of item.matchAll(ASSIGNMENT)) {
        if (match[2] === '' || SHELL_REFERENCE.test(match[2])) continue;
        report('credential literal in command');
      }
      if (!SECRET_FLAG.test(item) || index + 1 >= items.length) return;
      const next = items[index + 1];
      if (next !== '' && !SHELL_REFERENCE.test(next)) {
        report('credential literal in command');
      }
    });
  }
}

function readSubmodules(stackDir) {
  let text;
  try {
    text = readFileSync(join(stackDir, '.gitmodules'), 'utf8');
  } catch {
    return [];
  }
  const modules = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*path\s*=\s*(.+?)\s*$/.exec(line);
    if (match) modules.push({ path: match[1], absolute: resolve(stackDir, match[1]) });
  }
  return modules;
}

function isLocalPath(value) {
  return typeof value === 'string'
    && value !== ''
    && !value.includes('://')
    && !value.startsWith('docker-image:');
}

function buildInputs(build) {
  if (typeof build === 'string') return [build].filter(isLocalPath);
  if (!isMapping(build)) return [];
  const inputs = [];
  if (typeof build.context === 'string') inputs.push(build.context);
  if (typeof build.dockerfile === 'string') {
    const context = typeof build.context === 'string' ? build.context : '.';
    if (isAbsolute(build.dockerfile)) {
      inputs.push(build.dockerfile);
    } else if (isLocalPath(context)) {
      inputs.push(join(context, build.dockerfile));
    }
  }
  const extra = build.additional_contexts;
  if (isMapping(extra)) {
    inputs.push(...Object.values(extra));
  } else if (Array.isArray(extra)) {
    for (const item of extra) {
      const equals = typeof item === 'string' ? item.indexOf('=') : -1;
      if (equals >= 0) inputs.push(item.slice(equals + 1));
    }
  }
  return inputs.filter(isLocalPath);
}

function checkBuildInputs(build, directory, submodules, report) {
  for (const input of buildInputs(build)) {
    const target = resolve(directory, input);
    for (const submodule of submodules) {
      const inside = relative(submodule.absolute, target);
      if (inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) continue;
      report(
        `build input ${input} lies inside submodule ${submodule.path}: a clone without submodules has an empty directory there and nothing at build time may read it (use a pinned image digest instead)`,
      );
      break;
    }
  }
}

// A host path as the source of a volume (short syntax `./x:/y`, `/x:/y`, `~/x:/y`, or long syntax with type bind) is a
// bind mount. A file of the checkout mounted into a container is read there with the modes of the clone, and a clone
// made under a umask of 077 is readable by its owner only, so a service that does not run as that user cannot read it.
// What a service needs from the checkout is copied into its image instead.
function bindSource(volume) {
  if (typeof volume === 'string') {
    const colon = volume.indexOf(':');
    const source = colon < 0 ? '' : volume.slice(0, colon);
    return /^(?:\.|\/|~|\$)/.test(source) ? source : undefined;
  }
  if (isMapping(volume) && volume.type === 'bind') return String(volume.source ?? '');
  return undefined;
}

function checkMounts(service, report) {
  if (!Array.isArray(service.volumes)) return;
  for (const volume of service.volumes) {
    const source = bindSource(volume);
    if (source === undefined) continue;
    report(
      `bind mount of ${source}: a mounted file of the checkout keeps the modes of the clone and a service may not read it; copy it into the image instead`,
    );
  }
}

// The override files under compose/overrides are added to the root file with -f; their services start from the same
// clone, so they hold the same rule on mounts.
function checkOverrides(dir, errors) {
  const overrides = join(dir, 'overrides');
  if (!existsSync(overrides)) return;
  for (const entry of readdirSync(overrides, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.ya?ml$/.test(entry.name)) continue;
    let document;
    try {
      document = parse(readFileSync(join(overrides, entry.name), 'utf8'));
    } catch (error) {
      errors.push(`overrides/${entry.name}: -: cannot read or parse override: ${errorDetail(error)}`);
      continue;
    }
    const services = isMapping(document) && isMapping(document.services) ? document.services : {};
    for (const [name, definition] of Object.entries(services)) {
      if (!isMapping(definition)) continue;
      checkMounts(definition, (message) => errors.push(`overrides/${entry.name}: ${name}: ${message}`));
    }
  }
}

export function checkCompose(dir) {
  const errors = [];
  const records = [];
  let files;
  try {
    files = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.ya?ml$/.test(entry.name))
      .map((entry) => join(dir, entry.name))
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
  const stackDir = join(dir, '..');
  const rootPath = findRoot(stackDir);
  const submodules = readSubmodules(stackDir);
  const loaded = loadFiles(rootPath ? [...files, rootPath] : files, errors);
  const judged = loaded.filter((item) => item.path !== rootPath);
  const root = rootPath ? loaded.find((item) => item.path === rootPath) : undefined;
  if (root && root.failure !== undefined) {
    errors.push(`${root.file}: -: cannot read or parse fragment: ${root.failure}`);
  }
  if (root && isMapping(root.document) && isMapping(root.document.services)) {
    for (const name of Object.keys(root.document.services)) {
      errors.push(
        `${root.file}: ${name}: service declared in the root file; it belongs in its own fragment under compose/`,
      );
    }
  }
  let serviceCount = 0;
  for (const item of judged) {
    const file = item.file;
    const directory = dirname(item.path);
    const report = (service, message) => {
      errors.push(`${file}: ${service}: ${message}`);
    };
    if (item.failure !== undefined) {
      report('-', `cannot read or parse fragment: ${item.failure}`);
      continue;
    }
    const fragment = item.document;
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
      checkConnectionStrings(service, serviceReport);
      checkCommands(service, serviceReport);
      checkMounts(service, serviceReport);
      if (service.build !== undefined && service.build !== null) {
        if (typeof service.image === 'string' && !service.image.includes('${')) {
          serviceReport(
            `fixed image name ${service.image} on a built service; leave image out so each compose project tags its own build`,
          );
        }
        checkBuildInputs(service.build, directory, submodules, serviceReport);
      }
    }
  }
  checkOverrides(dir, errors);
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
  return { errors, services: serviceCount, fragments: judged.length };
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
