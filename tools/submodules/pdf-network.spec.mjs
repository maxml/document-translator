import { test, expect } from '@jest/globals';
import { pdfNetworkProblems, renderCompose } from './pdf-network.mjs';

const repo = process.cwd();

test('with the defaults the worker address is in the subnet and outside the automatic range, and no address is shared', () => {
  const rendered = renderCompose(repo);
  expect(pdfNetworkProblems(rendered)).toEqual([]);
  const pool = rendered.networks['pdf-internal'].ipam.config[0];
  expect(pool.ip_range).toBeDefined();
});

test('with a changed range and worker address the same holds', () => {
  const rendered = renderCompose(repo, {
    PDF_NETWORK_SUBNET: '10.99.7.0/24',
    PDF_NETWORK_WORKER_ADDRESS: '10.99.7.2',
    PDF_NETWORK_AUTO_RANGE: '10.99.7.64/26',
  });
  expect(pdfNetworkProblems(rendered)).toEqual([]);
  expect(rendered.networks['pdf-internal'].ipam.config[0]).toMatchObject({ subnet: '10.99.7.0/24', ip_range: '10.99.7.64/26' });
});

test('a worker address inside the automatic range is refused with the names of the settings', () => {
  const rendered = renderCompose(repo, { PDF_NETWORK_WORKER_ADDRESS: '10.88.88.200' });
  const problems = pdfNetworkProblems(rendered);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toMatch(/PDF_NETWORK_WORKER_ADDRESS/);
  expect(problems[0]).toMatch(/PDF_NETWORK_AUTO_RANGE/);
});

test('a range outside the subnet, and a subnet changed without its range, are refused', () => {
  const outside = pdfNetworkProblems(renderCompose(repo, { PDF_NETWORK_AUTO_RANGE: '10.77.0.0/25' }));
  expect(outside.join('\n')).toMatch(/PDF_NETWORK_AUTO_RANGE 10\.77\.0\.0\/25 is not inside PDF_NETWORK_SUBNET/);
  const subnetOnly = pdfNetworkProblems(renderCompose(repo, { PDF_NETWORK_SUBNET: '10.99.7.0/24', PDF_NETWORK_WORKER_ADDRESS: '10.99.7.2' }));
  expect(subnetOnly.join('\n')).toMatch(/is not inside PDF_NETWORK_SUBNET/);
});

test('the checker itself: two services with one fixed address, and the first address of the subnet, are refused', () => {
  const network = { ipam: { config: [{ subnet: '10.1.0.0/24', ip_range: '10.1.0.128/25' }] } };
  const fixed = (address) => ({ networks: { 'pdf-internal': { ipv4_address: address } } });
  expect(pdfNetworkProblems({ networks: { 'pdf-internal': network }, services: { a: fixed('10.1.0.2'), b: fixed('10.1.0.2') } }).join('\n')).toMatch(/same fixed address 10\.1\.0\.2/);
  expect(pdfNetworkProblems({ networks: { 'pdf-internal': network }, services: { a: fixed('10.1.0.0') } }).join('\n')).toMatch(/first address of the subnet/);
  expect(pdfNetworkProblems({ networks: { 'pdf-internal': { ipam: { config: [{ subnet: '10.1.0.0/24' }] } } }, services: { a: fixed('10.1.0.2') } }).join('\n')).toMatch(/no automatic range/);
});
