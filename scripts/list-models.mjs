import { fetchCatalog } from './upstream.mjs';

const models = await fetchCatalog();
for (const model of models) {
  const taskTypes = Array.isArray(model.task_types) ? model.task_types.join(',') : '';
  const mode = typeof model.mode_type === 'string'
    ? model.mode_type
    : typeof model.mode === 'string'
      ? model.mode
      : '';
  const provider = typeof model.provider === 'string'
    ? model.provider
    : typeof model.provider?.name === 'string'
      ? model.provider.name
      : '';
  if (mode === 'image' || mode === 'video') {
    console.log([mode, model.name, provider, taskTypes].join('\t'));
  }
}
