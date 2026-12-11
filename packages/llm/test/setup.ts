// Shared setup of every test of the llm package: no test may open a socket to a non-local host.
// Loaded lazily: a missing production file fails the tests, never the configuration.
beforeAll(() => {
  require('../testing').installNetworkGuard();
});

afterEach(() => {
  require('../testing').assertNoRemoteConnection();
});
