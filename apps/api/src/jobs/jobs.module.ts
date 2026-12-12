import { Module, type OnApplicationShutdown, Inject } from '@nestjs/common';
import { IdempotencyModule } from '@nestjs/idempotency';
import { createDbClient, type DbClient } from '@document-translator/db';
import { createFileStore, type FileStore } from '@document-translator/storage';
import { JobsController } from './jobs.controller';
import { IntakeModule } from './intake.providers';
import { JOBS_DB, RESULT_STORE } from './tokens';

@Module({
  imports: [
    IntakeModule,
    // A stored response lives 24 hours (set on the route). The store is in memory: one API process, and the
    // database refuses a second job for one key as the second line.
    IdempotencyModule.forRoot({ allowInMemoryStorage: true, replayHeaders: ['location'] }),
  ],
  controllers: [JobsController],
  providers: [
    {
      provide: JOBS_DB,
      useFactory: (): DbClient => {
        const url = process.env.DATABASE_URL;
        if (!url) throw new Error('DATABASE_URL is not set');
        return createDbClient({ url, poolSize: 3 });
      },
    },
    {
      provide: RESULT_STORE,
      useFactory: (): (() => Promise<FileStore>) => {
        let store: Promise<FileStore> | undefined;
        return () => {
          const root = process.env.STORAGE_RESULT_ROOT;
          if (!root) throw new Error('STORAGE_RESULT_ROOT is not set');
          store ??= createFileStore({ root });
          return store;
        };
      },
    },
  ],
})
export class JobsModule implements OnApplicationShutdown {
  constructor(@Inject(JOBS_DB) private readonly db: DbClient) {}

  async onApplicationShutdown(): Promise<void> {
    await this.db.$disconnect();
  }
}
