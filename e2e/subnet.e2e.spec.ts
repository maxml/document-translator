// The range chosen for the PDF engine network never overlaps a network the host already has. Starts nothing.
import { overlaps, pickPdfNetwork } from './support/subnet';

describe('PDF engine network range of the e2e stack', () => {
  it('knows when two ranges share an address', () => {
    expect(overlaps('10.88.88.0/24', '10.88.88.0/24')).toBe(true);
    expect(overlaps('10.88.0.0/16', '10.88.88.0/24')).toBe(true);
    expect(overlaps('10.88.88.0/24', '10.88.89.0/24')).toBe(false);
    expect(overlaps('172.17.0.0/16', '10.88.88.0/24')).toBe(false);
    expect(overlaps('fd00::/64', '10.88.88.0/24')).toBe(false);
  });

  it('skips every range the host holds and answers the worker address inside the chosen range', () => {
    // A random source that proposes the same range first, then another: the first is taken by a wide network.
    const proposals = [64, 5, 64, 6];
    const random = (): number => {
      const next = proposals.shift();
      if (next === undefined) throw new Error('more proposals than expected');
      return next === 64 ? 0 : next / 256;
    };
    const chosen = pickPdfNetwork(['10.64.0.0/16'], random);
    expect(chosen.PDF_NETWORK_SUBNET).not.toMatch(/^10\.64\./);
    expect(overlaps('10.64.0.0/16', chosen.PDF_NETWORK_SUBNET)).toBe(false);
    const base = chosen.PDF_NETWORK_SUBNET.replace(/\.0\/24$/, '');
    expect(chosen.PDF_NETWORK_WORKER_ADDRESS).toBe(`${base}.2`);
  });

  it('sets the three settings together: the automatic range is inside the subnet and does not hold the worker', () => {
    const chosen = pickPdfNetwork([]);
    const base = chosen.PDF_NETWORK_SUBNET.replace(/\.0\/24$/, '');
    expect(chosen.PDF_NETWORK_AUTO_RANGE).toBe(`${base}.128/25`);
    expect(overlaps(chosen.PDF_NETWORK_SUBNET, chosen.PDF_NETWORK_AUTO_RANGE)).toBe(true);
    expect(overlaps(chosen.PDF_NETWORK_AUTO_RANGE, `${chosen.PDF_NETWORK_WORKER_ADDRESS}/32`)).toBe(false);
  });

  it('refuses to answer when every range is taken', () => {
    expect(() => pickPdfNetwork(['10.0.0.0/8'])).toThrow(/No free address range/);
  });

  it('never proposes the default range of the compose files', () => {
    for (let i = 0; i < 200; i += 1) expect(pickPdfNetwork([]).PDF_NETWORK_SUBNET).not.toBe('10.88.88.0/24');
  });
});
