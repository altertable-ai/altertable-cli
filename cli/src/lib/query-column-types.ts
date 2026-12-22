export type QueryDataType =
  | 'null'
  | 'boolean'
  | 'number'
  | 'string'
  | 'uuid'
  | 'timestamp';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export function isTimestampValue(value: string): boolean {
  return TIMESTAMP_PATTERN.test(value);
}

/** The declared SQL type decides how strings read; other values speak for themselves. */
export function queryDataType(value: unknown, sqlType?: string): QueryDataType {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number' || typeof value === 'bigint') return 'number';
  if (typeof value !== 'string') return 'string';
  if (sqlType) return sqlDataType(sqlType);
  if (UUID_PATTERN.test(value)) return 'uuid';
  return isTimestampValue(value) ? 'timestamp' : 'string';
}

export function sqlDataType(sqlType: string): QueryDataType {
  if (/UUID/i.test(sqlType)) return 'uuid';
  if (/BOOL/i.test(sqlType)) return 'boolean';
  if (/INT(?!ERVAL)|FLOAT|DOUBLE|DECIMAL|NUMERIC|REAL/i.test(sqlType)) {
    return 'number';
  }
  return /DATE|TIME/i.test(sqlType) ? 'timestamp' : 'string';
}
