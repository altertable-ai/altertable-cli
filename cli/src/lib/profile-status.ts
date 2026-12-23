import { ConfigurationError, errorMessage } from '@/lib/errors.ts';
import type { ExecutionContext } from '@/lib/execution-context.ts';
import { sendHttp } from '@/lib/http-request.ts';
import { buildLakehouseVerifyRequest } from '@/lib/lakehouse/query.ts';
import {
  formatWhoamiPrincipalLine,
  type WhoamiResponse,
} from '@/lib/management/whoami.ts';
import { configGet } from '@/lib/profile-store.ts';
import { formatProgressStatus, startProgress } from '@/lib/progress.ts';

export type ConfigureAuthPlane = 'management' | 'lakehouse';

export type ConfigureVerifyError = {
  plane: ConfigureAuthPlane;
  message: string;
};

export type ConfigureVerifyResult = {
  profile: string;
  configured: ConfigureAuthPlane[];
  verified: Record<ConfigureAuthPlane, boolean>;
  errors: ConfigureVerifyError[];
};

type ConfigureVerifier = {
  progressLabel: string;
  failureLabel: string;
  /** Resolves to the message shown on success. */
  verify: (execution: ExecutionContext) => Promise<string>;
};

const CONFIGURE_VERIFIERS: Record<ConfigureAuthPlane, ConfigureVerifier> = {
  management: {
    progressLabel: 'Verifying management API key',
    failureLabel: 'Management API key verification failed.',
    async verify(execution) {
      const body = await sendHttp(
        { plane: 'management', method: 'GET', endpoint: '/whoami' },
        execution
      );
      return `Management API key verified (${describePrincipal(body)}).`;
    },
  },
  lakehouse: {
    progressLabel: 'Verifying lakehouse credentials',
    failureLabel: 'Lakehouse credentials verification failed.',
    async verify(execution) {
      await sendHttp(buildLakehouseVerifyRequest(), execution);
      return 'Lakehouse credentials verified.';
    },
  },
};

function describePrincipal(body: string): string {
  try {
    return formatWhoamiPrincipalLine(JSON.parse(body) as WhoamiResponse);
  } catch {
    return 'authenticated';
  }
}

export async function configureVerify(
  planes: ConfigureAuthPlane[],
  execution: ExecutionContext
): Promise<ConfigureVerifyResult> {
  const result: ConfigureVerifyResult = {
    profile: execution.profile,
    configured: [...planes],
    verified: { management: false, lakehouse: false },
    errors: [],
  };

  // The planes are independent, so verify them together and report in order.
  const verifications = planes.map(plane => ({
    plane,
    outcome: Promise.allSettled([CONFIGURE_VERIFIERS[plane].verify(execution)]),
  }));
  for (const { plane, outcome } of verifications) {
    const { progressLabel, failureLabel } = CONFIGURE_VERIFIERS[plane];
    const stopProgress = startProgress(progressLabel);
    const [verification] = await outcome;
    if (verification.status === 'fulfilled') {
      stopProgress(formatProgressStatus('success', verification.value));
      result.verified[plane] = true;
    } else {
      stopProgress(formatProgressStatus('error', failureLabel));
      result.errors.push({
        plane,
        message: errorMessage(verification.reason),
      });
    }
  }

  return result;
}

/** Verifies credentials before work that is slow or hard to diagnose without them. */
export async function requireVerifiedPlanes(
  planes: ConfigureAuthPlane[],
  execution: ExecutionContext
): Promise<void> {
  const { errors } = await configureVerify(planes, execution);
  if (errors[0]) throw new ConfigurationError(errors[0].message);
}

export function formatConfigureVerifyRemediation(
  plane: ConfigureAuthPlane,
  profileName: string
): string {
  if (plane === 'management') {
    const env = configGet('api_key_env', profileName) || '<name>';
    return `Check your API key and environment. Run: altertable profile configure --scope management or altertable profile configure --api-key atm_xxx --env ${env}`;
  }
  return 'Check your lakehouse username and password. Run: altertable profile configure --scope lakehouse or altertable profile configure --user <u> --password <p>';
}
