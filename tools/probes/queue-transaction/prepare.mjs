import { newBoss, urls } from './db.mjs';

const boss = newBoss(urls.migrator, { migrate: true });
try {
  await boss.start();
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.log('queue schema migrated');
  } else {
    for (const arg of args) {
      const separator = arg.indexOf(':');
      if (separator <= 0) throw new Error(`invalid queue argument: ${arg}`);
      const name = arg.slice(0, separator);
      const options = JSON.parse(arg.slice(separator + 1));
      if (!options || typeof options !== 'object' || Array.isArray(options)) {
        throw new Error(`queue options must be a JSON object: ${name}`);
      }
      await boss.createQueue(name, options);
      console.log(`queue prepared: ${name}`);
    }
  }
  await boss.stop({ graceful: false, wait: true });
} catch (error) {
  console.error(error);
  try {
    await boss.stop({ graceful: false, wait: true });
  } catch (stopError) {
    console.error(stopError);
  }
  process.exitCode = 1;
}
