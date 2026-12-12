import { Module } from '@nestjs/common';
import { McpModule as NestMcpModule } from '@nestjs/mcp';
import { localhostAllowedOrigins } from '@modelcontextprotocol/server';
import { IntakeModule } from '../jobs/intake.providers';
import { JobsModule } from '../jobs/jobs.module';
import { TranslatorTools } from './translator.tools';

// Browsers are the only clients that send an Origin; an editor, a command line client or a hosted connector sends none.
// The default allows the local machine; MCP_ALLOWED_ORIGINS adds hostnames, comma separated.
function allowedOrigins(): string[] {
  const extra = (process.env.MCP_ALLOWED_ORIGINS ?? '').split(',').map((entry) => entry.trim()).filter((entry) => entry !== '');
  return [...localhostAllowedOrigins(), ...extra];
}

@Module({
  imports: [
    IntakeModule,
    JobsModule,
    NestMcpModule.forRoot({
      name: 'document-translator',
      version: '1.0.0',
      instructions:
        'Translate documents. Start with translate_document, which returns a job id at once; check it with get_translation; find earlier ones with list_translations.',
      http: { allowedOrigins: allowedOrigins() },
    }),
  ],
  providers: [TranslatorTools],
})
export class McpFeatureModule {}
