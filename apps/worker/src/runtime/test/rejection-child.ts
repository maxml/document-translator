// Loads the worker's modules (and with them every library the worker process loads), then leaves a promise
// rejection unhandled, or throws outside any handler when CRASH_MODE=throw. The worker must still crash loudly:
// a non-zero exit and the reason on stderr.
import '../../main';

const marker = process.env.REJECTION_MARKER ?? 'unhandled-rejection-marker';

// A named frame, so the test can tell that the stack reached the log and not only the message.
function crashSiteForStack(): void {
  if (process.env.CRASH_MODE === 'throw') {
    throw new Error(marker);
  }
  void Promise.reject(new Error(marker));
}

setTimeout(() => {
  crashSiteForStack();
}, 10);

// Keep the process alive long enough that an exit comes from the crash, not from an empty event loop.
setTimeout(() => {
  process.stdout.write('STILL_ALIVE\n');
}, 20_000);
