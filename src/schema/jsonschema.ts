/**
 * Validator for the JSON Schema subset Galley data schemas may use
 * (a profile of draft 2020-12): type, properties, required, items, enum,
 * const, min/maxLength, pattern, minimum/maximum, min/maxItems, format
 * (date, date-time, time, email, uri), additionalProperties.
 * Keywords outside the subset are reported, not silently ignored.
 */
import type { JsonSchema } from '../model/types.ts';

export interface SchemaIssue {
  path: string;
  message: string;
}

const SUPPORTED = new Set([
  '$schema', '$id', 'type', 'title', 'description', 'properties', 'required', 'items', 'enum', 'const',
  'minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'minItems', 'maxItems', 'format',
  'default', 'additionalProperties', 'examples', 'x-galley', '$comment',
]);

const FORMATS: Record<string, RegExp> = {
  date: /^\d{4}-\d{2}-\d{2}$/,
  'date-time': /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/,
  time: /^\d{2}:\d{2}(:\d{2})?$/,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  uri: /^[a-z][a-z0-9+.-]*:\S+$/i,
};

export function checkSchemaSubset(schema: JsonSchema, path = '#'): SchemaIssue[] {
  const out: SchemaIssue[] = [];
  for (const k of Object.keys(schema)) if (!SUPPORTED.has(k)) out.push({ path, message: `Unsupported schema keyword "${k}"` });
  for (const [k, s] of Object.entries(schema.properties ?? {})) out.push(...checkSchemaSubset(s, `${path}/properties/${k}`));
  if (schema.items) out.push(...checkSchemaSubset(schema.items, `${path}/items`));
  if (schema.pattern) {
    if (schema.pattern.length > 256) out.push({ path, message: 'pattern longer than 256 characters' });
    try { new RegExp(schema.pattern, 'u'); } catch { out.push({ path, message: `Invalid pattern ${schema.pattern}` }); }
  }
  return out;
}

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

export function validateData(schema: JsonSchema, value: unknown, path = ''): SchemaIssue[] {
  const out: SchemaIssue[] = [];
  const at = path || '/';
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const t = typeOf(value);
    if (!types.includes(t) && !(t === 'integer' && types.includes('number'))) {
      out.push({ path: at, message: `Expected ${types.join(' | ')}, got ${t}` });
      return out;
    }
  }
  if (schema.const !== undefined && value !== schema.const) out.push({ path: at, message: `Must equal ${JSON.stringify(schema.const)}` });
  if (schema.enum && !schema.enum.some((e) => e === value)) out.push({ path: at, message: `Must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}` });
  if (typeof value === 'string') {
    const len = [...value].length;
    if (schema.minLength !== undefined && len < schema.minLength) out.push({ path: at, message: `Shorter than ${schema.minLength} characters` });
    if (schema.maxLength !== undefined && len > schema.maxLength) out.push({ path: at, message: `Longer than ${schema.maxLength} characters` });
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) out.push({ path: at, message: `Does not match ${schema.pattern}` });
    if (schema.format && FORMATS[schema.format] && !FORMATS[schema.format].test(value)) out.push({ path: at, message: `Not a valid ${schema.format}` });
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) out.push({ path: at, message: `Less than ${schema.minimum}` });
    if (schema.maximum !== undefined && value > schema.maximum) out.push({ path: at, message: `Greater than ${schema.maximum}` });
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) out.push({ path: at, message: `Fewer than ${schema.minItems} items` });
    if (schema.maxItems !== undefined && value.length > schema.maxItems) out.push({ path: at, message: `More than ${schema.maxItems} items` });
    if (schema.items) value.forEach((v, i) => out.push(...validateData(schema.items!, v, `${path}/${i}`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const r of schema.required ?? []) if (obj[r] === undefined) out.push({ path: `${path}/${r}`, message: 'Required field is missing' });
    for (const [k, v] of Object.entries(obj)) {
      const sub = schema.properties?.[k];
      if (sub) out.push(...validateData(sub, v, `${path}/${k}`));
      else if (schema.additionalProperties === false) out.push({ path: `${path}/${k}`, message: 'Unknown field' });
      else if (typeof schema.additionalProperties === 'object') out.push(...validateData(schema.additionalProperties, v, `${path}/${k}`));
    }
  }
  return out;
}

/** Look up the sub-schema for a dotted / pointer path such as "deceased.fullName". */
export function schemaAt(schema: JsonSchema | undefined, path: string): JsonSchema | undefined {
  let s = schema;
  for (const part of path.split(/[./]/).filter(Boolean)) {
    if (!s) return undefined;
    if (s.type === 'array' || (Array.isArray(s.type) && s.type.includes('array'))) s = /^\d+$/.test(part) ? s.items : undefined;
    else s = s.properties?.[part];
  }
  return s;
}

export interface FieldInfo {
  path: string;
  type: string;
  title?: string;
  description?: string;
  required: boolean;
  kind?: string;
  enum?: unknown[];
  format?: string;
  maxLength?: number;
}

/** Flatten a schema into the list of editable leaf fields (arrays reported as one field). */
export function listFields(schema: JsonSchema | undefined, prefix = '', required = false): FieldInfo[] {
  if (!schema) return [];
  const t = Array.isArray(schema.type) ? schema.type.join('|') : schema.type ?? 'any';
  if (t === 'object' && schema.properties) {
    const out: FieldInfo[] = [];
    for (const [k, s] of Object.entries(schema.properties)) out.push(...listFields(s, prefix ? `${prefix}.${k}` : k, (schema.required ?? []).includes(k)));
    return out;
  }
  return [{
    path: prefix, type: t, title: schema.title, description: schema.description, required,
    kind: schema['x-galley']?.kind, enum: schema.enum, format: schema.format, maxLength: schema.maxLength,
  }];
}
