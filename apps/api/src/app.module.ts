import { Global, Module, type DynamicModule, type Type } from '@nestjs/common';
import { AUTH, DATABASE } from './app.tokens';
import type { AuthService } from './auth';
import type { AppDatabase } from './db';
import { featureModules } from './generated/modules';

// Every module file the generator discovers (<feature>/<feature>.module.ts) reaches the running api
// through the barrel, so adding a feature module needs no edit here.
const featureModuleClasses: Type<unknown>[] = featureModules.flatMap((entry) =>
  (Object.values(entry.module) as unknown[]).filter(
    (value): value is Type<unknown> => typeof value === 'function',
  ),
);

export interface AppModuleDeps {
  database: AppDatabase;
  auth: AuthService;
}

@Global()
@Module({})
class AppDependenciesModule {
  static register(
    database: AppDatabase,
    auth: AuthService,
  ): DynamicModule {
    return {
      module: AppDependenciesModule,
      providers: [
        { provide: DATABASE, useValue: database },
        { provide: AUTH, useValue: auth },
      ],
      exports: [DATABASE, AUTH],
    };
  }
}

@Module({})
class AppModule {}

export function createAppModule(deps: AppModuleDeps): DynamicModule {
  return {
    module: AppModule,
    imports: [
      AppDependenciesModule.register(deps.database, deps.auth),
      ...featureModuleClasses,
    ],
  };
}
