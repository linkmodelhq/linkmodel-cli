const BASE_URL = 'https://server.linkmodel.ai/auroraai/v1';
const PAGE_SIZE = 100;

export async function request(path, fetchImpl = fetch) {
  const response = await fetchImpl(`${BASE_URL}${path}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
  const envelope = await response.json();
  if (!response.ok || envelope?.code !== 0 || envelope.data == null) {
    throw new Error(`Upstream request failed (HTTP ${response.status})`);
  }
  return envelope.data;
}

export function supportsMode(model, mode) {
  return [model.mode_type, model.mode, model.type].some(value => typeof value === 'string' && value.toLowerCase() === mode);
}

export async function fetchCatalog(fetchImpl = fetch) {
  const models = [];
  const names = new Set();
  let total;
  for (let page = 1; total === undefined || models.length < total; page++) {
    const data = await request(`/display-models?lang=en&page=${page}&page_size=${PAGE_SIZE}`, fetchImpl);
    const items = data?.items ?? data?.list ?? data?.models;
    if (!Number.isSafeInteger(data?.total) || data.total <= 0 || !Array.isArray(items) || items.length === 0
      || (total !== undefined && data.total !== total)
      || (data.page !== undefined && data.page !== page)
      || (data.page_size !== undefined && data.page_size !== PAGE_SIZE)) {
      throw new Error('Incomplete or invalid model catalog');
    }
    total = data.total;
    for (const model of items) {
      if (!model || typeof model.name !== 'string' || !model.name.trim() || names.has(model.name)
        || ![model.mode_type, model.mode, model.type].some(value => typeof value === 'string' && value.trim())) {
        throw new Error('Invalid or duplicate catalog model');
      }
      names.add(model.name);
      models.push(model);
    }
    if (models.length > total || (items.length < PAGE_SIZE && models.length !== total)) {
      throw new Error('Truncated model catalog');
    }
  }
  for (const mode of ['image', 'video']) {
    if (!models.some(model => supportsMode(model, mode))) throw new Error(`Catalog missing ${mode} models`);
  }
  return models;
}

export function fieldsForSchema(schema) {
  if (Array.isArray(schema?.fields)) return schema.fields;
  if (Array.isArray(schema?.parameters)) return schema.parameters;
  for (const key of ['data', 'schema']) {
    if (schema?.[key] && typeof schema[key] === 'object') return fieldsForSchema(schema[key]);
  }
  throw new Error('Invalid parameter schema structure');
}

export function validateSchema(schema, model) {
  const fields = fieldsForSchema(schema);
  if (!fields.length) throw new Error(`Empty parameter schema: ${model}`);
  const names = new Set();
  const numericKeys = ['min', 'minimum', 'max', 'maximum', 'min_length', 'max_length', 'array_min_length', 'array_max_length'];
  const checkConstraints = constraints => {
    if (!constraints || typeof constraints !== 'object' || Array.isArray(constraints)) throw new Error(`Invalid constraints: ${model}`);
    for (const key of numericKeys) {
      if (constraints[key] !== undefined && (typeof constraints[key] !== 'number' || !Number.isFinite(constraints[key]))) {
        throw new Error(`Invalid numeric constraint: ${model}/${key}`);
      }
    }
    if (constraints.regex !== undefined) {
      if (typeof constraints.regex !== 'string') throw new Error(`Invalid pattern: ${model}`);
      const pattern = constraints.regex.replace(/\\x\{([0-9a-f]+)\}/gi, '\\u{$1}').replace(/\[:space:\]/g, '\\t\\n\\v\\f\\r ');
      new RegExp(pattern.replace(/^\(\?s\)/, ''), pattern.startsWith('(?s)') ? 'us' : 'u');
    }
    if (constraints.enum_values !== undefined && (!Array.isArray(constraints.enum_values) || !constraints.enum_values.length
      || constraints.enum_values.some(value => !['string', 'number', 'boolean'].includes(typeof value) || (typeof value === 'number' && !Number.isFinite(value))))) {
      throw new Error(`Invalid enum: ${model}`);
    }
  };
  for (const field of fields) {
    if (!field || typeof field.name !== 'string' || !field.name || names.has(field.name)
      || !['string', 'int', 'integer', 'float', 'number', 'bool', 'boolean', 'array', 'object'].includes(field.type)) {
      throw new Error(`Invalid or unsupported field: ${model}/${field?.name}`);
    }
    names.add(field.name);
    checkConstraints(field);
    if (field.constraints !== undefined) checkConstraints(field.constraints);
    if (field.conditional_constraints !== undefined) {
      if (!Array.isArray(field.conditional_constraints)) throw new Error(`Invalid conditional constraints: ${model}`);
      for (const rule of field.conditional_constraints) {
        if (!rule?.if || typeof rule.if.field !== 'string' || !['eq', 'neq', 'in', 'not_in', 'empty', 'not_empty'].includes(rule.if.op)) {
          throw new Error(`Unsupported condition: ${model}/${field.name}`);
        }
        checkConstraints(rule.constraints);
      }
    }
  }
  if (schema.requirements !== undefined) {
    if (!Array.isArray(schema.requirements)) throw new Error(`Invalid requirements: ${model}`);
    for (const rule of schema.requirements) {
      if (!['mutually_exclusive', 'one_of_required'].includes(rule.type) || !Array.isArray(rule.fields) || rule.fields.length < 2
        || rule.fields.some(name => typeof name !== 'string')) throw new Error(`Unsupported requirement: ${model}`);
    }
  }
}

export async function fetchSchemas(models, fetchImpl = fetch) {
  const schemas = {};
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, models.length) }, async () => {
    while (cursor < models.length) {
      const model = models[cursor++];
      const schema = await request(`/display-models/${encodeURIComponent(model.name)}/parameter-schema?lang=en`, fetchImpl);
      if (supportsMode(model, 'image') || supportsMode(model, 'video')) validateSchema(schema, model.name);
      schemas[model.name] = schema;
    }
  }));
  return schemas;
}
