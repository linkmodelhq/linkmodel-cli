import { Option } from 'commander';

export interface PromptSpec {
  pattern?: string;
  minLength?: number;
  maxLength?: number;
}

type FieldType =
  | 'string'
  | 'integer'
  | 'float'
  | 'bool'
  | 'stringArray'
  | 'boolArray'
  | 'objectArray'
  | 'url'
  | 'urlArray'
  | 'object';

export interface ConditionalConstraint {
  if: { field: string; op: 'eq' | 'neq' | 'in' | 'not_in' | 'empty' | 'not_empty'; value?: unknown };
  constraints: { enum_values?: (string | number | boolean)[]; min?: number; max?: number; min_length?: number; max_length?: number; array_min_length?: number; array_max_length?: number; regex?: string };
  message?: string;
}

export interface ModelRequirement {
  type: 'mutually_exclusive' | 'one_of_required';
  fields: string[];
  message?: string;
}

export interface BaseFieldSpec {
  type: FieldType;
  flags: string;
  description: string;
  help?: string;
  presets?: readonly (string | number | boolean)[];
  examples?: readonly (string | number | boolean)[];
  /** Key parsed by Commander; inferred from flags by default. */
  rawKey?: string;
  /** API request body field name; defaults to the key in fields. */
  apiName?: string;
  default?: unknown;
  choices?: readonly (string | number | boolean)[];
  required?: boolean;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  conditions?: ConditionalConstraint[];
  validate?: (value: unknown) => string | null;
}

export type ModelFieldSpec = BaseFieldSpec;

export interface ModelSpecData {
  prompt: PromptSpec;
  fields: Record<string, ModelFieldSpec>;
  apiModel?: string;
  requirements?: ModelRequirement[];
  normalize?: (opts: ModelGenOptions, raw: Record<string, unknown>) => ModelGenOptions;
  validate?: (prompt: string, opts: ModelGenOptions) => string[];
  promptMinLength?: (opts: ModelGenOptions) => number;
}

export interface ModelSchema {
  defaultModel: string;
  models: Record<string, ModelSpecData>;
  /** When true, unknown models reuse default model validation for legacy arbitrary model passthrough. */
  allowUnknownModel?: boolean;
}

export type ModelGenOptions = Record<string, unknown> & { model: string };

function isArrayField(field: ModelFieldSpec): boolean {
  return ['stringArray', 'urlArray', 'boolArray', 'objectArray'].includes(field.type);
}

const collect = (value: string, previous: string[]): string[] => previous.concat([value]);

function rawKeyFromFlags(flags: string): string {
  const long = flags
    .split(/[,\s]+/)
    .find((part) => part.startsWith('--'))
    ?.replace(/^--no-/, '')
    .replace(/^--/, '')
    .replace(/[<[].*$/, '');
  if (!long) throw new Error(`Option flags must include a long flag: ${flags}`);
  return long.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

function defaultForField(field: ModelFieldSpec): unknown {
  if (field.default !== undefined) return field.default;
  if (isArrayField(field)) return [];
  return undefined;
}

function fieldChoicesAsStrings(field: ModelFieldSpec): string[] | undefined {
  return field.choices?.map(String);
}

function mergeFieldForCommander(current: ModelFieldSpec, next: ModelFieldSpec): ModelFieldSpec {
  if (!current.choices && !next.choices) return current;
  const choices = new Set<string>();
  for (const choice of current.choices ?? []) choices.add(String(choice));
  for (const choice of next.choices ?? []) choices.add(String(choice));
  return { ...current, choices: [...choices] };
}

export function fieldHints(field: ModelFieldSpec): string[] {
  const hints: string[] = [];
  if (field.help) hints.push(field.help);
  if (field.presets?.length) hints.push('Common presets: ' + field.presets.join(', '));
  for (const rule of field.conditions ?? []) {
    const { field: name, op, value } = rule.if;
    const when = [name, op, value].filter(part => part !== undefined).join(' ');
    hints.push(rule.message || `When ${when}, apply ${JSON.stringify(rule.constraints)}`);
  }
  return hints;
}

export function buildModelGenOptions(schema: ModelSchema): Option[] {
  return buildModelGenOptionsForFields(schema, collectFieldsForCommander(schema));
}

export function buildModelGenOptionsForModel(schema: ModelSchema, model: string): Option[] {
  const modelSpec = schema.models[model] ?? schema.models[schema.defaultModel];
  const optionDefault = schema.models[model] ? model : schema.defaultModel;
  return buildModelGenOptionsForFields(schema, modelSpec.fields, optionDefault);
}

function buildModelGenOptionsForFields(
  schema: ModelSchema,
  fieldsForCommand: Record<string, ModelFieldSpec> | Map<string, ModelFieldSpec>,
  modelDefault: string = schema.defaultModel,
): Option[] {
  const modelNames = Object.keys(schema.models);
  const options: Option[] = [
    new Option('-m, --model <model>', 'model name').default(modelDefault),
  ];
  if (!schema.allowUnknownModel) options[0].choices(modelNames);

  const fields =
    fieldsForCommand instanceof Map ? fieldsForCommand : new Map(Object.entries(fieldsForCommand));
  for (const field of fields.values()) {
    const lines = [field.description];
    if (field.min !== undefined && field.max !== undefined) lines.push(`Range: ${field.min}–${field.max}`);
    lines.push(...fieldHints(field));
    const option = new Option(field.flags, lines.join('  '));
    const choices = fieldChoicesAsStrings(field);
    if (choices) option.choices(choices);
    const fallback = defaultForField(field);
    if (fallback !== undefined) option.default(fallback);
    if (isArrayField(field)) option.argParser(collect);
    options.push(option);
    if (field.type === 'bool') {
      const flag = field.flags.split(/[,\s]+/).find(part => part.startsWith('--'));
      options.push(new Option(`--no-${flag!.slice(2)}`, `disable ${field.description}`));
    }
  }
  return options;
}

function collectFieldsForCommander(schema: ModelSchema): Map<string, ModelFieldSpec> {
  const fields = new Map<string, ModelFieldSpec>();
  for (const model of Object.values(schema.models)) {
    for (const [key, field] of Object.entries(model.fields)) {
      const current = fields.get(key);
      fields.set(key, current ? mergeFieldForCommander(current, field) : field);
    }
  }
  return fields;
}

export function parseModelGenOptions(schema: ModelSchema, raw: Record<string, unknown>): ModelGenOptions {
  const model = String(raw.model ?? schema.defaultModel);
  const modelSpec = schema.models[model] ?? schema.models[schema.defaultModel];
  const parsed: ModelGenOptions = { model };
  for (const [key, field] of Object.entries(modelSpec.fields)) {
    const rawKey = field.rawKey ?? rawKeyFromFlags(field.flags);
    const value = raw[rawKey] ?? defaultForField(field);
    if (field.type === 'integer' || field.type === 'float') {
      parsed[key] = value === undefined || value === null || value === '' ? undefined : Number(value);
    } else if (field.type === 'bool') {
      parsed[key] = value === 'true' ? true : value === 'false' ? false : value === undefined ? false : value;
    } else if (isArrayField(field)) {
      parsed[key] = Array.isArray(value) ? value.map(item => {
        if (field.type === 'boolArray') return item === 'true' ? true : item === 'false' ? false : item;
        if (field.type === 'objectArray') return parseJson(item);
        return item;
      }) : [];
    } else if (field.type === 'object') {
      parsed[key] = parseJson(value);
    } else if (typeof value === 'string') {
      const trimmed = value.trim();
      parsed[key] = trimmed.length > 0 ? trimmed : undefined;
    } else {
      parsed[key] = value;
    }
  }
  return modelSpec.normalize?.(parsed, raw) ?? parsed;
}

function compilePattern(pattern: string): RegExp {
  return new RegExp(pattern.replace(/^\(\?s\)/, '').replace(/\\x\{([0-9a-f]+)\}/gi, '\\u{$1}').replace(/\[:space:\]/g, '\\t\\n\\v\\f\\r '), pattern.startsWith('(?s)') ? 'us' : 'u');
}

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

export function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === '' || (typeof value === 'string' && !value.trim())
    || (Array.isArray(value) && !value.length);
}

function matchesCondition(rule: ConditionalConstraint['if'], values: Record<string, unknown>): boolean {
  const value = values[rule.field];
  const equal = (a: unknown, b: unknown) => a === b || (a != null && b != null && String(a) === String(b));
  switch (rule.op) {
    case 'eq': return equal(value, rule.value);
    case 'neq': return !equal(value, rule.value);
    case 'in': return Array.isArray(rule.value) && rule.value.some(item => equal(value, item));
    case 'not_in': return Array.isArray(rule.value) && !rule.value.some(item => equal(value, item));
    case 'empty': return isEmptyValue(value);
    case 'not_empty': return !isEmptyValue(value);
  }
}

function isValidUrl(value: string): boolean {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

export function validateModelGen(
  schema: ModelSchema,
  prompt: string,
  opts: ModelGenOptions,
): string[] {
  const errors: string[] = [];
  const modelSpec = schema.models[opts.model];
  const effectiveSpec = modelSpec ?? schema.models[schema.defaultModel];

  const minLength = effectiveSpec.promptMinLength?.(opts) ?? effectiveSpec.prompt.minLength ?? 1;
  if (prompt.trim().length < minLength) errors.push('Prompt must not be empty');
  if (effectiveSpec.prompt.pattern && (prompt.length > 0 || minLength > 0) && !compilePattern(effectiveSpec.prompt.pattern).test(prompt)) errors.push('Prompt has an invalid format');
  const maxLength = effectiveSpec.prompt.maxLength;
  if (maxLength !== undefined && prompt.length > maxLength) {
    errors.push(`Prompt is too long (${prompt.length} chars, max ${maxLength})`);
  }
  const modelName = opts.model.trim();
  if (!modelName) errors.push('Model must not be empty');
  if (modelName && !modelSpec && !schema.allowUnknownModel) {
    errors.push(`Unknown model: ${opts.model}`);
  }

  for (const [key, field] of Object.entries(effectiveSpec.fields)) {
    const value = opts[key];
    const name = field.apiName ?? key;
    const isEmpty = isEmptyValue(value);
    if (field.required && isEmpty) errors.push(`${name} is required`);
    const choiceValues = Array.isArray(value) ? value : [value];
    const choices = field.choices?.map(String);
    if (choices && value !== undefined && choiceValues.some((item) => !choices.includes(String(item)))) {
      errors.push(`${key} must be one of: ${choices.join(', ')}`);
    }
    if ((field.type === 'integer' || field.type === 'float') && value !== undefined
      && (typeof value !== 'number' || !Number.isFinite(value) || (field.type === 'integer' && !Number.isInteger(value)))) {
      errors.push(`${name} must be a finite ${field.type === 'integer' ? 'integer' : 'number'}`);
    }
    if (field.type === 'bool' && value !== undefined && typeof value !== 'boolean') errors.push(`${name} must be a boolean`);
    if (field.type === 'boolArray' && Array.isArray(value) && value.some(item => typeof item !== 'boolean')) errors.push(`${name} must contain only booleans`);
    if (field.type === 'object' && value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) errors.push(`${name} must be a JSON object`);
    if (field.type === 'objectArray' && Array.isArray(value) && value.some(item => !item || typeof item !== 'object' || Array.isArray(item))) errors.push(`${name} must contain only JSON objects`);
    if (typeof value === 'number') {
      if (field.min !== undefined && value < field.min) errors.push(`${key} must be >= ${field.min}`);
      if (field.max !== undefined && value > field.max) errors.push(`${key} must be <= ${field.max}`);
    }
    if (typeof value === 'string') {
      if (field.minLength !== undefined && value.length < field.minLength) {
        errors.push(`${key} must be at least ${field.minLength} characters`);
      }
      if (field.maxLength !== undefined && value.length > field.maxLength) {
        errors.push(`${key} must be at most ${field.maxLength} characters`);
      }
    }
    if (field.type === 'url' && typeof value === 'string' && !isValidUrl(value)) {
      errors.push(`${name} must be a valid URL`);
    }
    if (isArrayField(field) && Array.isArray(value)) {
      if (!isEmpty && field.minItems !== undefined && value.length < field.minItems) {
        errors.push(`Too few ${name}: min ${field.minItems}, got ${value.length}`);
      }
      if (field.maxItems !== undefined && value.length > field.maxItems) {
        errors.push(`Too many ${name}: max ${field.maxItems}, got ${value.length}`);
      }
      if (field.type === 'urlArray') {
        for (const item of value) {
          if (typeof item !== 'string' || !isValidUrl(item)) {
            errors.push(`${name} must contain only valid URLs: ${String(item)}`);
          }
        }
      }
    }
    if (field.pattern && typeof value === 'string' && !compilePattern(field.pattern).test(value)) errors.push(`${name} has an invalid format`);
    for (const condition of field.conditions ?? []) {
      if (!matchesCondition(condition.if, { ...opts, prompt })) continue;
      const c = condition.constraints;
      if (isEmpty && !c.array_min_length) continue;
      const invalid = (!!c.array_min_length && isEmpty) || (c.enum_values && !(Array.isArray(value) ? value : [value]).every(item => c.enum_values!.map(String).includes(String(item))))
        || (typeof value === 'number' && ((c.min !== undefined && value < c.min) || (c.max !== undefined && value > c.max)))
        || (typeof value === 'string' && ((c.min_length !== undefined && value.length < c.min_length) || (c.max_length !== undefined && value.length > c.max_length)))
        || (Array.isArray(value) && ((c.array_min_length !== undefined && value.length < c.array_min_length) || (c.array_max_length !== undefined && value.length > c.array_max_length)));
      if (invalid || (c.regex && typeof value === 'string' && !compilePattern(c.regex).test(value))) errors.push(condition.message ?? `${name} is invalid for the selected options`);
    }
    const customError = field.validate?.(value);
    if (customError) errors.push(customError);
  }
  for (const rule of effectiveSpec.requirements ?? []) {
    const present = rule.fields.filter(name => !isEmptyValue(name === 'prompt' ? prompt : opts[name]));
    if ((rule.type === 'mutually_exclusive' && present.length > 1) || (rule.type === 'one_of_required' && !present.length)) {
      errors.push(rule.message ?? `${rule.fields.join(', ')}: ${rule.type}`);
    }
  }
  errors.push(...(effectiveSpec.validate?.(prompt, opts) ?? []));
  return errors;
}

function setNested(body: Record<string, unknown>, key: string, value: unknown): void {
  const parts = key.split('.');
  const finalKey = parts.pop();
  if (!finalKey) return;

  let target = body;
  for (const part of parts) {
    const current = target[part];
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      target[part] = {};
    }
    target = target[part] as Record<string, unknown>;
  }
  target[finalKey] = value;
}

export function buildModelCreateRequest(
  schema: ModelSchema,
  prompt: string,
  opts: ModelGenOptions,
): Record<string, unknown> {
  const modelSpec = schema.models[opts.model] ?? schema.models[schema.defaultModel];
  const body: Record<string, unknown> = { model: modelSpec.apiModel ?? opts.model };
  if (modelSpec.prompt.maxLength !== 0) body.prompt = prompt;
  for (const [key, field] of Object.entries(modelSpec.fields)) {
    const value = opts[key];
    if (value === undefined) continue;
    if (typeof value === 'number' && Number.isNaN(value)) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    setNested(body, field.apiName ?? key, value);
  }
  return body;
}
