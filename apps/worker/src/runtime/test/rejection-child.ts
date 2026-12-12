// Loads the worker's modules (and with them every library the worker process loads), then leaves a promise
// rejection unhandled. The worker must still crash loudly: a non-zero exit and the reason on stderr.
import '../../main';

const marker = process.env.REJECTION_MARKER ?? 'unhandled-rejection-marker';

setTimeout(() => {
  void Promise.reject(new Error(marker));
}, 10);

// Keep the process alive long enough that an exit comes from the rejection, not from an empty event loop.
setTimeout(() => {
  process.stdout.write('STILL_ALIVE\n');
}, 20_000);
