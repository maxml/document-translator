import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const sources = readdirSync(__dirname)
  .filter((name) => name.endsWith('.ts') && !/\.spec\.ts$/.test(name))
  .map((name) => ({ name, text: readFileSync(join(__dirname, name), 'utf8') }));

const ALLOWED = [
  /^\.\.\/jobs\//,
  /^\.\.\/problem$/,
  /^\.\/translator\.tools$/,
  /^@nestjs\/(common|mcp)$/,
  /^@modelcontextprotocol\/server$/,
  // shared-types holds the error catalogue the problem module reads too; the door only reads the words of a code.
  /^@document-translator\/(auth|storage|shared-types)$/,
  /^node:(stream|crypto)$/,
  /^zod$/,
];

function importsOf(text: string): string[] {
  return [...text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+'([^']+)'/g)].map((m) => m[1]!);
}

describe('the MCP door is a second front door on the intake port and holds no rule of its own', () => {
  test('the module and the tools are there', () => {
    expect(sources.map((s) => s.name).sort()).toEqual(['mcp.module.ts', 'translator.tools.ts']);
  });

  test.each(sources.map((s) => [s.name, s] as const))('%s imports the port, the problem catalogue and the MCP package only', (_name, source) => {
    for (const from of importsOf(source.text)) expect([from, ALLOWED.some((rule) => rule.test(from))]).toEqual([from, true]);
    expect(source.text).not.toMatch(/@prisma\/client|from 'pg'|node:fs|@document-translator\/(db|queue|intake)\b|\.\.\/db'/);
  });

  test('the tools are registered through the Nest MCP package, not a hand-written JSON-RPC controller', () => {
    const module = sources.find((s) => s.name === 'mcp.module.ts')!.text;
    const tools = sources.find((s) => s.name === 'translator.tools.ts')!.text;
    expect(module).toContain('McpModule.forRoot');
    expect(tools.match(/@Tool\(/g)).toHaveLength(3);
    expect(tools).not.toMatch(/jsonrpc|@Post\(|@Controller\(/);
  });

  test('the account is never an argument of a tool', () => {
    const tools = sources.find((s) => s.name === 'translator.tools.ts')!.text;
    expect(tools).not.toMatch(/account_id|accountId:\s*z\./);
  });
});
