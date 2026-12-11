// Allocates and touches memory in 64 MiB steps up to 2 GiB. The memory limit of the service is 256 MiB,
// so the kernel must kill this process; the line below is never printed when the limit works.
const chunks = [];
for (let i = 0; i < 32; i++) chunks.push(Buffer.alloc(64 * 1024 * 1024, 1));
console.log(JSON.stringify({ probe: 'memory', contained: false, detail: `${chunks.length * 64} MiB allocated without being killed` }));
