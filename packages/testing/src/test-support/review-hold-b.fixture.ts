import { holdInWorker } from './review-hold';

// Reviewer child-run fixture B (not matched by any testMatch; passed explicitly).
it('holds resources in a worker until killed', () => holdInWorker(), 900_000);
