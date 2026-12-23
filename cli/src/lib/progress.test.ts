import { describe, expect, spyOn, test, beforeEach, afterEach } from 'bun:test';

import {
  createUploadProgressReporter,
  formatProgressStatus,
  formatUploadProgress,
  shouldShowProgress,
  startProgress,
} from '@/lib/progress.ts';
import { setCliContext } from '@/lib/runtime.ts';
import { setTerminalColorMode } from '@/ui/terminal/styles.ts';

describe('shouldShowProgress', () => {
  const originalStderrIsTTY = process.stderr.isTTY;

  afterEach(() => {
    setTerminalColorMode(undefined);
    Object.defineProperty(process.stderr, 'isTTY', {
      value: originalStderrIsTTY,
      configurable: true,
    });
    setCliContext({ debug: false, json: false, agent: false });
  });

  test('returns false when json mode is enabled', () => {
    setCliContext({ debug: false, json: true, agent: false });
    Object.defineProperty(process.stderr, 'isTTY', {
      value: true,
      configurable: true,
    });
    expect(shouldShowProgress()).toBe(false);
  });

  test('returns false when stderr is not a TTY', () => {
    setCliContext({ debug: false, json: false, agent: false });
    Object.defineProperty(process.stderr, 'isTTY', {
      value: false,
      configurable: true,
    });
    expect(shouldShowProgress()).toBe(false);
  });
});

describe('formatUploadProgress', () => {
  const originalStderrIsTTY = process.stderr.isTTY;

  afterEach(() => {
    Object.defineProperty(process.stderr, 'isTTY', {
      value: originalStderrIsTTY,
      configurable: true,
    });
    setCliContext({ debug: false, json: false, agent: false });
  });

  test('shows percent for partial upload', () => {
    expect(formatUploadProgress(512, 1024)).toContain('50');
    expect(formatUploadProgress(512, 1024)).toContain('512/1024');
  });

  test('disabled when json mode is enabled', () => {
    setCliContext({ debug: false, json: true, agent: false });
    Object.defineProperty(process.stderr, 'isTTY', {
      value: true,
      configurable: true,
    });
    expect(shouldShowProgress()).toBe(false);
  });
});

describe('createUploadProgressReporter', () => {
  test('redraws at a bounded rate and always shows completion', () => {
    const write = spyOn(process.stderr, 'write').mockReturnValue(true);
    const clock = spyOn(performance, 'now').mockReturnValue(1_000);
    try {
      const { report } = createUploadProgressReporter(1_000);
      for (let sentBytes = 1; sentBytes < 1_000; sentBytes += 1) {
        report(sentBytes);
      }
      expect(write).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(1_080);
      report(500);
      report(1_000);
      expect(write).toHaveBeenCalledTimes(3);
      expect(write.mock.lastCall?.[0]).toContain('100%');
    } finally {
      clock.mockRestore();
      write.mockRestore();
    }
  });
});

describe('formatProgressStatus', () => {
  beforeEach(() => {
    setTerminalColorMode(undefined);
  });

  afterEach(() => {
    setTerminalColorMode(undefined);
  });

  test('formats semantic progress states', () => {
    expect(formatProgressStatus('active', 'Working')).toContain('Working');
    expect(formatProgressStatus('success', 'Done')).toContain('Done');
    expect(formatProgressStatus('error', 'Failed')).toContain('Failed');
  });
});

describe('startProgress', () => {
  beforeEach(() => {
    setCliContext({ debug: false, json: true, agent: false });
  });

  test('does nothing without an interactive terminal', () => {
    const stopProgress = startProgress('Working');
    expect(() => stopProgress('Done')).not.toThrow();
  });
});
