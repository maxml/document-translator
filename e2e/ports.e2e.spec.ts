// The e2e stacks must not publish a fixed host port. The first full resilience run failed because the web service
// asked for port 3000, which another stack on the same host already held. This reads the compose configuration only:
// no image is built and no container starts.
import { allocateHostPorts, hostPortEnv, publishedHostPorts } from './support/stack';

describe('host ports of the e2e stack', () => {
  it('publishes exactly the ports the harness chose, none of the compose defaults', async () => {
    await allocateHostPorts();
    const chosen = Object.values(hostPortEnv()).map(Number);
    expect(new Set(chosen).size).toBe(3);
    const published = publishedHostPorts().sort((a, b) => a - b);
    expect(published).toEqual([...chosen].sort((a, b) => a - b));
    for (const fixed of [3000, 3100, 4000]) expect(published).not.toContain(fixed);
  });
});
