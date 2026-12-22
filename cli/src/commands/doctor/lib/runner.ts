import type {
  DoctorCheck,
  DoctorCheckContext,
  DoctorCheckOutcome,
  DoctorCheckResult,
  DoctorCheckStatus,
  DoctorReport,
  DoctorSummary,
} from '@/commands/doctor/lib/model.ts';
import { serializeCliError } from '@/lib/errors.ts';

export async function runDoctorChecks(
  checks: readonly DoctorCheck[],
  context: DoctorCheckContext
): Promise<DoctorReport> {
  validateCheckSequence(checks);

  const pendingResults = new Map<string, Promise<DoctorCheckResult>>();
  for (const check of checks) {
    const dependencies = (check.requires ?? []).map(id =>
      pendingResults.get(id)!
    );
    pendingResults.set(
      check.id,
      Promise.all(dependencies).then(results =>
        runDoctorCheck(check, context, results)
      )
    );
  }

  const checkResults = await Promise.all(pendingResults.values());
  const summary = summarizeCheckResults(checkResults);
  return {
    healthy: summary.failed === 0,
    profile: context.execution.profile,
    summary,
    checks: checkResults,
  };
}

function validateCheckSequence(checks: readonly DoctorCheck[]): void {
  const precedingIds = new Set<string>();
  for (const check of checks) {
    if (precedingIds.has(check.id)) {
      throw new Error(`Duplicate doctor check id: ${check.id}`);
    }
    for (const dependencyId of check.requires ?? []) {
      if (!precedingIds.has(dependencyId)) {
        throw new Error(
          `Doctor check ${check.id} requires unknown or later check ${dependencyId}.`
        );
      }
    }
    precedingIds.add(check.id);
  }
}

async function runDoctorCheck(
  { id, label, skip, run, remediation }: DoctorCheck,
  context: DoctorCheckContext,
  dependencies: readonly DoctorCheckResult[]
): Promise<DoctorCheckResult> {
  const blocker = dependencies.find(
    ({ status }) => status === 'fail' || status === 'skipped'
  );
  const skipReason = blocker
    ? `Blocked by ${blocker.label.toLowerCase()}.`
    : skip?.(context);
  if (skipReason) return { id, label, status: 'skipped', message: skipReason };

  const startedAt = performance.now();
  let outcome: DoctorCheckOutcome;
  try {
    outcome = await run(context);
  } catch (error) {
    const { message, code, status, details } = serializeCliError(error);
    outcome = {
      status: 'fail',
      message,
      code,
      http_status: status,
      details,
      remediation: remediation?.(context),
    };
  }
  return {
    ...outcome,
    id,
    label,
    duration_ms: Math.round(performance.now() - startedAt),
  };
}

function summarizeCheckResults(
  checks: readonly DoctorCheckResult[]
): DoctorSummary {
  const count = (status: DoctorCheckStatus) =>
    checks.filter(check => check.status === status).length;
  return {
    passed: count('pass'),
    warnings: count('warn'),
    failed: count('fail'),
    skipped: count('skipped'),
  };
}
