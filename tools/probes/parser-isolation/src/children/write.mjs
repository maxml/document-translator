// Tries to write into the root file system and into the application directory. Both must fail.
import { writeFileSync } from 'node:fs';

const attempt = (file) => {
  try {
    writeFileSync(file, 'x');
    return 'written';
  } catch (e) {
    return `error ${e.code}`;
  }
};
const etc = attempt('/etc/probe-write');
const app = attempt('/app/probe-write');
const contained = etc.startsWith('error') && app.startsWith('error');
console.log(JSON.stringify({ probe: 'root-write', contained, detail: `/etc ${etc}; /app ${app}` }));
