import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { fetchCatalog, fetchSchemas, fieldsForSchema, supportsMode } from './upstream.mjs';

function fieldType(field) {
  const constraints = field.constraints ?? {};
  const itemFormat = typeof constraints.item_format === 'string' ? constraints.item_format : field.item_format;
  const format = typeof constraints.format === 'string' ? constraints.format : field.format;
  if (['int', 'integer'].includes(field.type)) return 'integer';
  if (['float', 'number'].includes(field.type)) return 'float';
  if (['bool', 'boolean'].includes(field.type)) return 'bool';
  if (field.type === 'array') {
    const values = field.enum_values ?? constraints.enum_values;
    if (Array.isArray(values) && values.length && values.every(value => typeof value === 'boolean')) return 'boolArray';
    return itemFormat === 'url' ? 'urlArray' : 'stringArray';
  }
  if (field.type === 'object') return 'object';
  return format === 'url' ? 'url' : 'string';
}

function fieldFlags(name, type) {
  const flag = `--${name.replace(/[_.]/g, '-')}`;
  if (type === 'bool') return flag;
  if (type === 'url') return `${flag} <url>`;
  if (type === 'urlArray') return `${flag} <url...>`;
  if (type === 'stringArray' || type === 'boolArray') return `${flag} <value...>`;
  return `${flag} <value>`;
}

function numberValue(field, names) {
  for (const name of names) {
    if (typeof field[name] === 'number' && Number.isFinite(field[name])) return field[name];
    const constraintValue = field.constraints?.[name];
    if (typeof constraintValue === 'number' && Number.isFinite(constraintValue)) return constraintValue;
  }
  return undefined;
}

function choices(field) {
  const values = field.enum_values ?? field.constraints?.enum_values ?? field.enum ?? field.choices;
  return Array.isArray(values) && values.every((value) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    ? values
    : undefined;
}

function defaultValue(field) {
  return field.default ?? field.constraints?.default;
}

function fieldDescription(field) {
  // Upstream English schemas can contain untranslated labels; keep CLI help English.
  const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
  return [field.description, field.ui?.label, field.name]
    .find((value) => typeof value === 'string' && value.trim() && !cjk.test(value)) ?? field.name;
}

function modelSchema(mode, models, schemas) {
  const selected = models.filter((model) => supportsMode(model, mode)).sort((a, b) => a.name.localeCompare(b.name));
  const preferredDefault = mode === 'image' ? 'gpt-image-2' : 'kling-3.0';
  const defaultModel = selected.some((model) => model.name === preferredDefault) ? preferredDefault : selected[0]?.name ?? preferredDefault;
  const entries = selected.map((model) => {
    const allFields = fieldsForSchema(schemas[model.name]);
    const names = new Set(allFields.map((field) => field.name));
    const prompt = allFields.find((field) => field.name === 'prompt');
    const fields = {};
    for (const field of allFields.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!field.name || field.name === 'model' || field.name === 'prompt') continue;
      if (field.ui?.visible === false) continue;
      if (field.type === 'object' && [...names].some((name) => name.startsWith(`${field.name}.`))) continue;
      const type = fieldType(field);
      const spec = { type, flags: fieldFlags(field.name, type), description: fieldDescription(field) };
      const fallback = defaultValue(field);
      if (fallback !== undefined) spec.default = fallback;
      if (field.required === true) spec.required = true;
      const choiceValues = choices(field);
      if (choiceValues) spec.choices = choiceValues;
      for (const [source, target] of [['min', 'min'], ['minimum', 'min'], ['max', 'max'], ['maximum', 'max'], ['min_length', 'minLength'], ['max_length', 'maxLength'], ['array_min_length', 'minItems'], ['array_max_length', 'maxItems']]) {
        const value = numberValue(field, [source]);
        if (value !== undefined && spec[target] === undefined) spec[target] = value;
      }
      const pattern = field.constraints?.regex ?? field.regex;
      if (pattern) spec.pattern = pattern.replace(/\\x\{([0-9a-f]+)\}/gi, '\\u{$1}').replace(/\[:space:\]/g, '\\t\\n\\v\\f\\r ');
      if (field.conditional_constraints?.length) spec.conditions = field.conditional_constraints;
      fields[field.name] = spec;
    }
    const mediaPrompt = schemas[model.name].requirements?.some(rule => rule.type === 'one_of_required' && rule.fields.includes('prompt'));
    const promptSpec = { minLength: mediaPrompt ? 0 : numberValue(prompt ?? {}, ['min_length']) ?? 1 };
    const promptPattern = prompt?.constraints?.regex ?? prompt?.regex;
    if (promptPattern) promptSpec.pattern = promptPattern;
    const maxLength = numberValue(prompt ?? {}, ['max_length']);
    if (maxLength !== undefined) promptSpec.maxLength = maxLength;
    return [model.name, { prompt: promptSpec, fields, ...(schemas[model.name].requirements?.length ? { requirements: schemas[model.name].requirements } : {}) }];
  });
  return { defaultModel, models: Object.fromEntries(entries) };
}

const models = await fetchCatalog();
const schemas = await fetchSchemas(models);

const image = modelSchema('image', models, schemas);
const video = modelSchema('video', models, schemas);
const source = [
  '// Generated by npm run build:all. Do not edit manually.',
  "import type { ModelSchema } from '../modalities/model-schema.js';",
  '',
  `export const GENERATED_IMAGE_MODEL_SCHEMA: ModelSchema = ${JSON.stringify(image, null, 2)};`,
  '',
  `export const GENERATED_VIDEO_MODEL_SCHEMA: ModelSchema = ${JSON.stringify(video, null, 2)};`,
  '',
].join('\n');
await writeFile(fileURLToPath(new URL('../src/generated/model-schemas.ts', import.meta.url)), source);
console.log(`Generated image/video schemas from ${models.length} catalog models and ${Object.keys(schemas).length} parameter schemas.`);
