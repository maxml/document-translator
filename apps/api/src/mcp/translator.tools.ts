import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import { Tool, type McpContext } from '@nestjs/mcp';
import { z } from 'zod';
import { AuthError } from '@document-translator/auth';
import type { FileStore } from '@document-translator/storage';
import { INTAKE } from '../jobs/intake.providers';
import type { IntakePort } from '../jobs/intake.port';
import { openOutput } from '../jobs/open-output';
import { statusView } from '../jobs/status.view';
import { RESULT_STORE } from '../jobs/tokens';
import { ProblemError, problemOf } from '../problem';

/** The environment variable the person exports once; the editor config and the upload command both read it. */
export const TOKEN_ENV = 'DOCUMENT_TRANSLATOR_TOKEN';

/** The most text a tool result carries; a longer or binary result is a download command instead. */
const DEFAULT_INLINE_LIMIT_BYTES = 50_000;

interface CallRequest {
  principal?: { accountId: string };
  headers: Record<string, string | string[] | undefined>;
  protocol?: string;
}

const target = z.string().min(1).describe('Target language code, for example "uk", "de" or "en".');
const source = z
  .string()
  .optional()
  .describe('Source language code of the document, for example "en". Give it: the service does not detect the language yet, and a call without it is refused with source_language_required.');

const translateInput = z.object({
  target_language: target,
  source_language: source,
  text: z
    .string()
    .optional()
    .describe('The document text itself, for a short Markdown or plain-text document. Leave it out for a file on disk (a PDF, or any large file): the result then holds the one shell command that uploads it.'),
  file_name: z.string().optional().describe('A name for the text, for example "notes.md". Only used with text.'),
});

const statusInput = z.object({ job_id: z.string().min(1).describe('The id that translate_document returned.') });

const listInput = z.object({
  limit: z.number().int().min(1).max(50).optional().describe('How many recent translations to list, newest first. Default 10.'),
});

function inlineLimit(): number {
  const raw = Number(process.env.MCP_INLINE_RESULT_BYTES);
  return Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_INLINE_LIMIT_BYTES;
}

function json(value: unknown) {
  return { type: 'text' as const, text: JSON.stringify(value, null, 2) };
}

function baseUrlOf(request: CallRequest): string {
  const configured = process.env.PUBLIC_API_URL;
  if (configured !== undefined && configured !== '') return configured.replace(/\/+$/, '');
  const header = (name: string): string | undefined => {
    const value = request.headers[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const proto = header('x-forwarded-proto') ?? request.protocol ?? 'http';
  return `${proto}://${header('host') ?? 'localhost:4000'}`;
}

function declaredTypeOf(name: string): string | undefined {
  const lower = name.toLowerCase();
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'text/markdown';
  return undefined;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

async function readUpTo(stream: Readable, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > limit) {
      stream.destroy();
      return null;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

/**
 * The tools of the MCP door. Each one calls the same intake port as the REST routes, as the account of the bearer
 * token the guard resolved; a refusal comes back with the code, message and next step REST gives for it.
 */
@Injectable()
export class TranslatorTools {
  constructor(
    @Inject(INTAKE) private readonly intake: IntakePort,
    @Inject(RESULT_STORE) private readonly results: () => Promise<FileStore>,
  ) {}

  @Tool({
    name: 'translate_document',
    description:
      'Start translating a document and return a job id at once; the translation takes minutes, so do not wait for it. ' +
      'For short text pass text. For a file on disk (PDF or any large file) omit text: the result holds one shell command that uploads the file and prints the job id. ' +
      'Then call get_translation with the job id until it is done.',
    inputSchema: translateInput,
    annotations: { readOnlyHint: false, openWorldHint: false },
  })
  async translate(input: z.infer<typeof translateInput>, ctx: McpContext<CallRequest>) {
    return this.guarded(ctx, async (account, request) => {
      const language = {
        targetLanguage: input.target_language,
        ...(input.source_language !== undefined && input.source_language.trim() !== '' ? { sourceLanguage: input.source_language } : {}),
      };
      const idempotencyKey = randomUUID();
      if (input.text === undefined) {
        // The file travels outside the tool call: a model cannot carry a binary file in an argument, and a long text
        // would not fit the output limit of the editor. The same route as the web door takes it, under the same token.
        const query = new URLSearchParams({ targetLanguage: language.targetLanguage });
        if (language.sourceLanguage !== undefined) query.set('sourceLanguage', language.sourceLanguage);
        const url = `${baseUrlOf(request)}/jobs?${query.toString()}`;
        const command =
          `curl -sS -X POST -H "Authorization: Bearer $${TOKEN_ENV}" -H ${shellQuote(`Idempotency-Key: ${idempotencyKey}`)} ` +
          `-F file=@<PATH_TO_FILE> ${shellQuote(url)}`;
        return {
          content: [
            json({
              state: 'upload_required',
              instruction:
                `Replace <PATH_TO_FILE> with the path of the document and run the command. It prints {"id": ...}; pass that id to get_translation. ` +
                `The variable ${TOKEN_ENV} must be set in the shell. Running it twice with this same command does not start a second translation.`,
              command,
            }),
          ],
        };
      }
      const name = input.file_name ?? 'document.md';
      const started = await this.intake.submit(account, {
        stream: Readable.from([Buffer.from(input.text, 'utf8')]),
        declaredName: name,
        // Only a name the product accepts is declared as text; any other name goes to the intake undeclared, so the
        // intake refuses it as it refuses the same name sent as a file.
        declaredType: declaredTypeOf(name),
        ...language,
        idempotencyKey,
      });
      return {
        content: [
          json({
            job_id: started.jobId,
            state: 'queued',
            next: 'Call get_translation with this job_id. A translation takes minutes: check again later instead of waiting.',
          }),
        ],
      };
    });
  }

  @Tool({
    name: 'get_translation',
    description:
      'Status of a translation, and its result once it is done. A short result is returned as text; a long or binary one (a PDF) comes back as one shell command that downloads it.',
    inputSchema: statusInput,
    annotations: { readOnlyHint: true, openWorldHint: false },
  })
  async get(input: z.infer<typeof statusInput>, ctx: McpContext<CallRequest>) {
    return this.guarded(ctx, async (account, request) => {
      const status = await this.intake.getStatus(account, input.job_id);
      // Another account's job and a job that does not exist are the same answer.
      if (status === null) throw new ProblemError('job_not_found', 'No job with this id exists for your account.');
      const view = statusView(input.job_id, status);
      if (status.state !== 'succeeded') {
        return { content: [json({ ...view, next: status.state === 'failed' ? 'The translation failed; see error_code.' : 'Not done yet. Check again later.' })] };
      }
      const limit = inlineLimit();
      const opened = await openOutput(this.intake, this.results, account, input.job_id);
      const isText = opened.contentType.startsWith('text/');
      const body = isText ? await readUpTo(opened.stream, limit) : (opened.stream.destroy(), null);
      if (body !== null) {
        return { content: [json({ ...view, result: 'inline', filename: opened.filename }), { type: 'text' as const, text: body.toString('utf8') }] };
      }
      const url = `${baseUrlOf(request)}${view.links.output}`;
      const command = `curl -sS -H "Authorization: Bearer $${TOKEN_ENV}" -o ${shellQuote(opened.filename)} ${shellQuote(url)}`;
      return {
        content: [
          json({
            ...view,
            result: 'download',
            filename: opened.filename,
            content_type: opened.contentType,
            reason: isText ? `The result is longer than ${limit} bytes.` : 'The result is a binary file.',
            command,
          }),
        ],
      };
    });
  }

  @Tool({
    name: 'list_translations',
    description: 'The most recent translations of this account, newest first, to find an earlier one.',
    inputSchema: listInput,
    annotations: { readOnlyHint: true, openWorldHint: false },
  })
  async list(input: z.infer<typeof listInput>, ctx: McpContext<CallRequest>) {
    return this.guarded(ctx, async (account) => {
      const jobs = await this.intake.listRecent(account, input.limit ?? 10);
      return {
        content: [
          json({
            translations: jobs.map((job) => ({
              job_id: job.jobId,
              state: job.state,
              target_language: job.targetLanguage,
              source_language: job.sourceLanguage,
              error_code: job.errorCode,
              created_at: job.createdAt.toISOString(),
            })),
          }),
        ],
      };
    });
  }

  // The account is the one the guard put on the request of this call, never an argument of the tool.
  private async guarded<T>(
    ctx: McpContext<CallRequest>,
    work: (account: { accountId: string }, request: CallRequest) => Promise<T>,
  ): Promise<T | { isError: true; content: Array<{ type: 'text'; text: string }> }> {
    try {
      const request = ctx.request;
      const accountId = request?.principal?.accountId;
      if (request === undefined || !accountId) throw new AuthError('unauthenticated');
      return await work({ accountId }, request);
    } catch (error) {
      const { problem } = problemOf(error, randomUUID());
      // The same code, message and next step the REST routes answer with.
      const { type: _type, title: _title, ...shown } = problem;
      return { isError: true, content: [json(shown)] };
    }
  }
}
