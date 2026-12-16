import type { AuditActorCandidate } from "#lib/audit";

export type SearchAuditActorsResult =
  | { ok: true; actors: AuditActorCandidate[] }
  | { ok: false; actors: AuditActorCandidate[]; message: string };
