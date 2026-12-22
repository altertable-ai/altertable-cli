import type {
  DoctorCheckResult,
  DoctorCheckStatus,
  DoctorReport,
} from '@/commands/doctor/lib/model.ts';
import { span, type DisplayTextStyle } from '@/ui/document.ts';
import { renderDisplayText } from '@/ui/terminal/styles.ts';

export function formatDoctorReport(report: DoctorReport): string {
  const labelWidth = Math.max(
    ...report.checks.map(check => check.label.length)
  );
  return [
    renderDisplayText([span('Altertable CLI doctor', 'heading')]),
    '',
    ...report.checks.flatMap(check => formatCheckResult(check, labelWidth)),
    '',
    formatSummary(report),
  ].join('\n');
}

const STATUS_DISPLAY: Record<
  DoctorCheckStatus,
  { icon: string; style: DisplayTextStyle }
> = {
  pass: { icon: '✓', style: 'success' },
  warn: { icon: '!', style: 'warning' },
  fail: { icon: '✗', style: 'error' },
  skipped: { icon: '-', style: 'muted' },
};

function formatCheckResult(
  check: DoctorCheckResult,
  labelWidth: number
): string[] {
  const { icon, style } = STATUS_DISPLAY[check.status];
  const notes = [
    ...(check.http_status === undefined
      ? []
      : [`HTTP status: ${check.http_status}`]),
    ...(typeof check.details === 'string' ? [`Details: ${check.details}`] : []),
    ...(check.remediation ?? []),
  ];
  const indent = ' '.repeat(labelWidth + 4);
  return [
    renderDisplayText([
      span(icon, style),
      span(` ${check.label.padEnd(labelWidth)}  `, 'strong'),
      span(check.message, check.status === 'skipped' ? 'muted' : undefined),
    ]),
    ...notes.map(note =>
      renderDisplayText([span(`${indent}${note}`, 'muted')])
    ),
  ];
}

function formatSummary({ healthy, summary }: DoctorReport): string {
  const counts = [
    `${summary.passed} passed`,
    summary.warnings > 0 && `${summary.warnings} warned`,
    summary.failed > 0 && `${summary.failed} failed`,
    summary.skipped > 0 && `${summary.skipped} skipped`,
  ].filter(Boolean);
  return renderDisplayText([
    span('Result: ', 'strong'),
    span(healthy ? 'healthy' : 'unhealthy', healthy ? 'success' : 'error'),
    span(` · ${counts.join(', ')}`, 'muted'),
  ]);
}
