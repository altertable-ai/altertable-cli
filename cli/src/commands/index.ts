import { apiCommand } from '@/commands/api/index.ts';
import { appCommand } from '@/commands/app/index.ts';
import { appendCommand } from '@/commands/append/index.ts';
import { catalogCommand, catalogsCommand } from '@/commands/catalogs/index.ts';
import { createCompletionCommand } from '@/commands/completion/index.ts';
import { doctorCommand } from '@/commands/doctor/index.ts';
import { duckdbCommand } from '@/commands/duckdb/index.ts';
import { loginCommand } from '@/commands/login/index.ts';
import { logoutCommand } from '@/commands/logout/index.ts';
import { profileCommand } from '@/commands/profile/index.ts';
import { queryCommand } from '@/commands/query/index.ts';
import { schemaCommand } from '@/commands/schema/index.ts';
import { createUpdateCommand } from '@/commands/update/index.ts';
import { uploadCommand } from '@/commands/upload/index.ts';
import { upsertCommand } from '@/commands/upsert/index.ts';
import type { Command } from '@/lib/command.ts';

export function buildTopLevelCommands(
  getMainCommand: () => Command
): Record<string, Command> {
  return {
    login: loginCommand,
    logout: logoutCommand,
    profile: profileCommand,
    catalog: catalogCommand,
    catalogs: catalogsCommand,
    query: queryCommand,
    schema: schemaCommand,
    duckdb: duckdbCommand,
    append: appendCommand,
    upload: uploadCommand,
    upsert: upsertCommand,
    api: apiCommand,
    doctor: doctorCommand,
    app: appCommand,
    update: createUpdateCommand(getMainCommand),
    completion: createCompletionCommand(getMainCommand),
  };
}
