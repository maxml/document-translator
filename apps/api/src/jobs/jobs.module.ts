import { Module } from '@nestjs/common';
import { readSlice, storageSlice } from '@document-translator/config';
import { createFileStore, type FileStore } from '@document-translator/storage';
import { JobsController } from './jobs.controller';
import { IntakeModule } from './intake.providers';
import { RESULT_STORE } from './tokens';

@Module({
  imports: [IntakeModule],
  controllers: [JobsController],
  exports: [RESULT_STORE],
  providers: [
    {
      provide: RESULT_STORE,
      useFactory: (): (() => Promise<FileStore>) => {
        let store: Promise<FileStore> | undefined;
        return () => {
          // The same slice the composition root reads, so the two agree on the root.
          const root = readSlice(storageSlice, process.env).STORAGE_RESULT_ROOT;
          return (store ??= createFileStore({ root }));
        };
      },
    },
  ],
})
export class JobsModule {}
