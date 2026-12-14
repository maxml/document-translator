describe('registerTranslateStages', () => {
  it('declares the engine stage by itself, so a worker that makes this one call can reserve', () => {
    jest.isolateModules(() => {
      const { requireStage } = require('../../ledger/src/stages');
      const { registerTranslateStages } = require('./index');
      expect(() => requireStage('engine')).toThrow(/unknown stage/);
      const deps = { marker: true };
      expect(registerTranslateStages(deps)).toBe(deps);
      expect(requireStage('engine')).toMatchObject({ name: 'engine', onUnknownOutcome: 'resend' });
      expect(() => registerTranslateStages(deps)).not.toThrow();
    });
  });
});
