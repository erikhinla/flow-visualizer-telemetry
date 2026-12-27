// DATA-01 export: append-only, PII-free benchmark rows for PROOF/BACK builds.
// New fields only. Scope B/C wire keys are not renamed. No email, name, agency
// name, session id, Stripe key, IP or user agent is written here.
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { DATA_DIR } from "./fulfil";

export const EXPORT_DIR = path.join(DATA_DIR, "export");

export type BenchmarkRow = {
  schema_version: "1";
  row_id: string;
  captured_at: string;
  surface: "proof" | "back";
  department_count: number;
  handoff_count: number;
  answer_scores: Record<string, string>;
  result: string | null;
  modeled_hourly_cost: number | null;
  modeled_annual_cost: number | null;
  currency: string | null;
  build_status: "generated" | "failed" | "skipped";
  utm: { source: string; medium: string; campaign: string; content: string } | null;
};

export function profileFromAnswers(answers: Record<string, string>): { raw: number; profile: string } {
  let raw = 0;
  for (const v of Object.values(answers)) {
    const m = /-c(\d+)$/.exec(String(v));
    if (m) raw += Math.max(0, Math.min(2, Number(m[1]) - 1));
  }
  const profile = raw <= 7 ? 'FRAGMENTED' : raw <= 14 ? 'STALLED' : raw <= 22 ? 'SCALING' : 'COMPOUNDING';
  return { raw, profile };
}

export function appendBenchmarkRow(row: BenchmarkRow): string {
  fs.mkdirSync(EXPORT_DIR, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  const file = path.join(EXPORT_DIR, `benchmark-${day}.jsonl`);
  const line = JSON.stringify(row) + "\n";
  fs.appendFileSync(file, line);
  return file;
}

export function makeBenchmarkRow(args: {
  surface: "proof" | "back";
  intake: any;
  answers: Record<string, string>;
  buildStatus: "generated" | "failed" | "skipped";
  utm?: Record<string, string> | null;
  result?: string | null;
  hourly?: number | null;
  annual?: number | null;
  currency?: string | null;
}): BenchmarkRow {
  const departments = Array.isArray(args.intake?.departments) ? args.intake.departments : [];
  const handoffs = Array.isArray(args.intake?.handoffs) ? args.intake.handoffs : [];
  const utm = args.utm
    ? {
        source: String(args.utm.source || ""),
        medium: String(args.utm.medium || ""),
        campaign: String(args.utm.campaign || ""),
        content: String(args.utm.content || ""),
      }
    : null;
  return {
    schema_version: "1",
    row_id: randomUUID(),
    captured_at: new Date().toISOString(),
    surface: args.surface,
    department_count: departments.length,
    handoff_count: handoffs.length,
    answer_scores: args.answers || {},
    result: args.result ?? null,
    modeled_hourly_cost: args.hourly ?? null,
    modeled_annual_cost: args.annual ?? null,
    currency: args.currency ?? null,
    build_status: args.buildStatus,
    utm,
  };
}
