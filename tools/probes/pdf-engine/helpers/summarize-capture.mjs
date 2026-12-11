#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function isPrivateAddress(ip) {
  if (ip.includes(':')) {
    const lower = ip.toLowerCase();
    return lower === '::1' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80');
  }

  const [first, second] = ip.split('.').map(Number);
  return first === 10 ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
}

export function summarize(records, options = {}) {
  const internalNames = new Set(options.internalNames ?? ['lt']);
  const tcpDestinations = new Set();
  const sniNames = new Map();
  const contactNames = new Set();
  const lookupNames = new Set();
  let privateConnections = 0;

  for (const record of records) {
    if (record.kind === 'tcp') {
      if (isPrivateAddress(record.dst)) {
        privateConnections += record.count;
      } else {
        tcpDestinations.add(record.dst);
      }
    } else if (record.kind === 'sni') {
      if (!isPrivateAddress(record.dst)) {
        contactNames.add(record.host);
        if (!sniNames.has(record.dst)) {
          sniNames.set(record.dst, record.host);
        }
      }
    } else if (record.kind === 'dns') {
      lookupNames.add(record.qname);
    }
  }

  for (const destination of tcpDestinations) {
    contactNames.add(sniNames.get(destination) ?? destination);
  }

  const failedLookups = [...lookupNames].filter((name) =>
    !internalNames.has(name) && !contactNames.has(name)
  ).sort();

  return {
    externalHosts: [...contactNames].sort(),
    failedLookups,
    privateConnections,
  };
}

export function formatLine(label, summary, outputState) {
  return `${label}: external_hosts=${summary.externalHosts.length} output=${outputState}`;
}

export function formatHosts(label, summary) {
  const hosts = summary.externalHosts.join(',') || 'none';
  const failed = summary.failedLookups.join(',') || 'none';
  return `${label} hosts=${hosts}\n` +
    `${label} failed_lookups=${failed}\n` +
    `${label} private_connections=${summary.privateConnections}\n`;
}

function readCapture(path) {
  const records = [];
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === '') continue;
    try {
      records.push(JSON.parse(line));
    } catch (error) {
      console.error(`Invalid JSON at line ${index + 1}: ${error.message}`);
      process.exitCode = 2;
      return null;
    }
  }
  return records;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [label, outputState, capturePath] = process.argv.slice(2);
  const records = readCapture(capturePath);
  if (records) {
    const summary = summarize(records);
    console.log(formatLine(label, summary, outputState));
    process.stdout.write(formatHosts(label, summary));
  }
}
