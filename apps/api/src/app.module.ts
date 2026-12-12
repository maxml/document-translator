import { Global, Module, type DynamicModule, type Type } from '@nestjs/common';
import { AUTH, AUTH_ORIGINS, DATABASE, PLANS } from './app.tokens';
import type { Auth } from '@document-translator/auth';
import type { Plans } from '@document-translator/plans';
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
  auth: Auth;
  origins: { user: string; admin: string };
  plans: Plans;
}

@Global()
@Module({})
class AppDependenciesModule {
  static register(
    database: AppDatabase,
    auth: Auth,
    origins: { user: string; admin: string },
    plans: Plans,
  ): DynamicModule {
    return {
      module: AppDependenciesModule,
      providers: [
        { provide: DATABASE, useValue: database },
        { provide: AUTH, useValue: auth },
        { provide: AUTH_ORIGINS, useValue: origins },
        { provide: PLANS, useValue: plans },
      ],
      exports: [DATABASE, AUTH, AUTH_ORIGINS, PLANS],
    };
  }
}

@Module({})
class AppModule {}

export function createAppModule(deps: AppModuleDeps): DynamicModule {
  return {
    module: AppModule,
    imports: [
      AppDependenciesModule.register(
        deps.database,
        deps.auth,
        deps.origins,
        deps.plans,
      ),
      ...featureModuleClasses,
    ],
  };
}
