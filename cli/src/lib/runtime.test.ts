import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';

import { createCliRuntime } from '@/lib/runtime.ts';

describe('default output sink', () => {
  const consoleError = spyOn(console, 'error').mockImplementation(() => {});

  afterEach(() => {
    consoleError.mockClear();
  });

  afterAll(() => {
    consoleError.mockRestore();
  });

  test('writes human status lines on stderr', () => {
    const { output } = createCliRuntime({
      debug: false,
      json: false,
      agent: false,
    });

    output.writeMetadata(['Refreshing lakehouse credentials...']);

    expect(consoleError).toHaveBeenCalledWith(
      'Refreshing lakehouse credentials...'
    );
  });

  test('keeps stderr JSON-only in JSON mode', () => {
    const runtime = createCliRuntime({
      debug: false,
      json: true,
      agent: false,
    });

    runtime.output.writeMetadata(['Refreshing lakehouse credentials...']);
    runtime.context = { debug: false, json: false, agent: false };
    runtime.output.writeMetadata(['After switching back to human output']);

    expect(consoleError.mock.calls).toEqual([
      ['After switching back to human output'],
    ]);
  });
});
