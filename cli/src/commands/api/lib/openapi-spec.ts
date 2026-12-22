import { parse } from 'yaml';

// The bundled asset lives outside src/, so the @ alias cannot resolve it.
// oxlint-disable-next-line no-relative-import-paths/no-relative-import-paths
import openapiYaml from '../../../../openapi/openapi.yaml' with { type: 'text' };

export function getOpenapiSpecYaml(): string {
  // The bundled copy starts with comments for maintainers of this repository.
  return openapiYaml.replace(/^# AUTO-GENERATED[^\n]*\n(?:# [^\n]*\n)*/, '');
}

export function getOpenapiSpecJson(): string {
  return JSON.stringify(parse(openapiYaml), null, 2);
}
