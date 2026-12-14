import { Module } from '@nestjs/common';
import { readSlice, storageSlice } from '@document-translator/config';
import { createFileStore, freeSpaceFloorOptions, type FileStore } from '@document-translator/storage';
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
          const storage = readSlice(storageSlice, process.env);
          return (store ??= createFileStore({ root: storage.STORAGE_RESULT_ROOT, ...freeSpaceFloorOptions(storage) }));
        };
      },
    },
  ],
})
export class JobsModule {}
