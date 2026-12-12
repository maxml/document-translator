export type PlanLimits = {
  maxPdfBytes: number;
  maxTextBytes: number;
  maxPdfPages: number;
  maxTranslationsAtOnce: number;
};
export type AccountLimits = PlanLimits & { plan: string };
// What both a `pg` Pool and a connected `pg` Client offer; the readers accept either.
export type Queryable = {
  query(text: string, values?: unknown[]): Promise<{ rows: any[] }>;
};
