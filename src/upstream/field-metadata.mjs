// @ts-check
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** @param {unknown} value */
function english(value) {
  return typeof value === 'string' && !cjk.test(value) ? value.trim() : '';
}

/** @param {unknown} values
 * @returns {(string | number | boolean)[] | undefined}
 */
function displayValues(values) {
  if (!Array.isArray(values)) return;
  const safe = values.filter(value => english(value) || Number.isFinite(value) || typeof value === 'boolean');
  return safe.length ? safe : undefined;
}

/** @param {import('./client.js').UpstreamField} field */
export function fieldMetadata(field) {
  const c = field.constraints;
  const ui = field.ui;
  const description = english(field.description) || english(ui?.label) || field.name;
  const help = english(ui?.help);
  const choices = Array.isArray(c?.enum_values) && c.enum_values.length ? c.enum_values : undefined;
  const presets = choices ? undefined : displayValues(ui?.presets);
  const examples = displayValues(ui?.examples) ?? presets;
  const conditions = field.conditional_constraints?.map(({ message, ...rule }) =>
    english(message) ? { ...rule, message: english(message) } : rule);
  return {
    description,
    ...(help && help !== description ? { help } : {}),
    ...(choices ? { choices } : {}),
    ...(presets ? { presets } : {}),
    ...(examples ? { examples } : {}),
    ...(conditions?.length ? { conditions } : {}),
  };
}
