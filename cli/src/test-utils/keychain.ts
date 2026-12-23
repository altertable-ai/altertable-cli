import { createSecretStore, type SecretStore } from '@/lib/secrets.ts';

type FakeKeychain = {
  store: SecretStore;
  calls: string[][];
  values: Map<string, string>;
  failingWrites: Set<string>;
  failingReads: Set<string>;
  failingDeletes: Set<string>;
};

function argumentAfter(args: string[], flag: string): string {
  const index = args.indexOf(flag);
  return index >= 0 ? (args[index + 1] ?? '') : '';
}

export function createFakeKeychain(): FakeKeychain {
  const calls: string[][] = [];
  const values = new Map<string, string>();
  const failingWrites = new Set<string>();
  const failingReads = new Set<string>();
  const failingDeletes = new Set<string>();

  const store = createSecretStore({
    platform: 'darwin',
    which: command => `/usr/bin/${command}`,
    spawnSync(_command, args) {
      calls.push([...args]);
      const account = argumentAfter(args, '-a');
      if (args.includes('add-generic-password')) {
        if (failingWrites.has(account))
          return { status: 1, stdout: Buffer.from('') };
        values.set(account, argumentAfter(args, '-w'));
        return { status: 0, stdout: Buffer.from('') };
      }
      if (args.includes('find-generic-password')) {
        if (failingReads.has(account))
          return { status: 1, stdout: Buffer.from('') };
        const value = values.get(account);
        return value === undefined
          ? { status: 44, stdout: Buffer.from('') }
          : { status: 0, stdout: Buffer.from(value) };
      }
      if (args.includes('delete-generic-password')) {
        if (failingDeletes.has(account))
          return { status: 1, stdout: Buffer.from('') };
        if (!values.has(account))
          return { status: 44, stdout: Buffer.from('') };
        values.delete(account);
        return { status: 0, stdout: Buffer.from('') };
      }
      return { status: 1, stdout: Buffer.from('') };
    },
  });

  return { store, calls, values, failingWrites, failingReads, failingDeletes };
}
