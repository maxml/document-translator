import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, formatLine, isPrivateAddress } from '../helpers/summarize-capture.mjs';

const dns = (qname, count = 1) => ({ kind: 'dns', qname, qtype: 1, server: '127.0.0.11', count });
const tcp = (dst, port, count = 1) => ({ kind: 'tcp', dst, port, count });
const sni = (host, dst) => ({ kind: 'sni', host, dst, port: 443, count: 2 });

test('private and loopback addresses are not external', () => {
  for (const a of ['10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.144.2', '127.0.0.1']) {
    assert.equal(isPrivateAddress(a), true, a);
  }
  for (const a of ['74.151.238.138', '1.1.1.1', '172.32.0.1', '8.8.8.8']) {
    assert.equal(isPrivateAddress(a), false, a);
  }
});

test('only the translator is contacted on an internal network', () => {
  const s = summarize([dns('lt', 27), dns('telemetry.example.net', 12), tcp('192.168.128.2', 5000, 27)]);
  assert.deepEqual(s.externalHosts, []);
  assert.deepEqual(s.failedLookups, ['telemetry.example.net']);
  assert.equal(formatLine('internal', s, 'identical'), 'internal: external_hosts=0 output=identical');
});

test('a connection to a public address is named by its TLS server name', () => {
  const s = summarize([dns('lt'), dns('telemetry.example.net'), tcp('192.168.144.2', 5000), tcp('74.151.238.138', 443), sni('telemetry.example.net', '74.151.238.138')]);
  assert.deepEqual(s.externalHosts, ['telemetry.example.net']);
  assert.deepEqual(s.failedLookups, []);
  assert.equal(formatLine('open', s, 'identical'), 'open: external_hosts=1 output=identical');
});

test('a public address without a server name is reported by address', () => {
  const s = summarize([tcp('1.1.1.1', 443)]);
  assert.deepEqual(s.externalHosts, ['1.1.1.1']);
});

test('the internal name list can be changed', () => {
  const s = summarize([dns('translator'), dns('x.example.net')], { internalNames: ['translator'] });
  assert.deepEqual(s.failedLookups, ['x.example.net']);
});
