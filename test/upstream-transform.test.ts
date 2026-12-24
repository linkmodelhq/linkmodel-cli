import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DisplayModel, UpstreamParameterSchema } from '../src/upstream/client.js';
import { toModelSchema } from '../src/upstream/transform.js';

const models: DisplayModel[] = [
  { name: 'gpt-image-2', mode_type: 'image', provider: 'openai', task_types: ['text-to-image', 'image-to-image'] },
  { name: 'kling-v3', mode_type: 'video', provider: 'kling', task_types: ['text-to-video', 'image-to-video'] },
];

const schemas: Record<string, UpstreamParameterSchema> = {
  'gpt-image-2': {
    fields: [
      { name: 'model', type: 'string' },
      { name: 'prompt', type: 'string', min_length: 1, max_length: 32000 },
      { name: 'images', type: 'array', constraints: { item_format: 'url', array_max_length: 10 }, ui: { label: 'Reference images' } },
      { name: 'quality', type: 'string', constraints: { enum_values: ['high', 'low', 'medium'], default: 'medium' } },
      { name: 'hidden_option', type: 'string', default: 'invalid-default', ui: { visible: false } },
    ],
  },
  'kling-v3': {
    fields: [
      { name: 'model', type: 'string' },
      { name: 'prompt', type: 'string' },
      { name: 'extends', type: 'object' },
      { name: 'extends.cfg_scale', type: 'float', min: 0, max: 1, ui: { label: 'CFG scale' } },
      { name: 'first_frame_image', type: 'string', format: 'url' },
    ],
  },
};

test('untranslated upstream descriptions fall back to English labels or field names', () => {
  const schema = toModelSchema('image', models, {
    'gpt-image-2': { fields: [
      { name: 'videos', type: 'array', description: '\u89c6\u9891\u53c2\u8003', ui: { label: 'Video references' } },
      { name: 'images', type: 'array', description: '\u56fe\u7247', ui: { label: '\u56fe\u7247' } },
    ] },
  });
  assert.equal(schema.models['gpt-image-2'].fields.videos.description, 'Video references');
  assert.equal(schema.models['gpt-image-2'].fields.images.description, 'images');
});

test('transforms image parameter constraints and excludes model/prompt fields', () => {
  const schema = toModelSchema('image', models, schemas);
  assert.equal(schema.defaultModel, 'gpt-image-2');
  assert.deepEqual(schema.models['gpt-image-2'].prompt, { minLength: 1, maxLength: 32000 });
  assert.equal(schema.models['gpt-image-2'].fields.model, undefined);
  assert.equal(schema.models['gpt-image-2'].fields.prompt, undefined);
  assert.equal(schema.models['gpt-image-2'].fields.hidden_option, undefined);
  assert.equal(schema.models['gpt-image-2'].fields.images.type, 'urlArray');
  assert.equal(schema.models['gpt-image-2'].fields.images.maxItems, 10);
  assert.deepEqual(schema.models['gpt-image-2'].fields.quality.choices, ['high', 'low', 'medium']);
  assert.equal(schema.models['gpt-image-2'].fields.quality.default, 'medium');
  assert.equal(schema.models['kling-v3'], undefined, 'image-to-video task type must not make a model an image modality');
});

test('transforms dotted video fields into raw CLI flags', () => {
  const schema = toModelSchema('video', models, schemas);
  assert.equal(schema.defaultModel, 'kling-v3');
  assert.equal(schema.models['kling-v3'].fields.extends, undefined);
  assert.deepEqual(schema.models['kling-v3'].fields['extends.cfg_scale'], {
    type: 'float',
    flags: '--extends-cfg-scale <value>',
    description: 'CFG scale',
    min: 0,
    max: 1,
  });
  assert.equal(schema.models['kling-v3'].fields.first_frame_image.flags, '--first-frame-image <url>');
});

test('canonical field types, conditional constraints, and media alternatives survive transformation', () => {
  const schema = toModelSchema('video', [{ name: 'kling-3.0', mode_type: 'video' }], {
    'kling-3.0': {
      fields: [
        { name: 'prompt', type: 'string' },
        { name: 'first_frame_image', type: 'string', format: 'url' },
        { name: 'duration', type: 'integer', constraints: { min: 3, max: 30 } },
        { name: 'audio', type: 'boolean', default: true },
        { name: 'encoding', type: 'array', enum_values: [false, true] },
        { name: 'size', type: 'string', conditional_constraints: [{ if: { field: 'first_frame_image', op: 'not_empty' }, constraints: { max_length: 0 } }] },
      ],
      requirements: [{ type: 'one_of_required', fields: ['prompt', 'first_frame_image'] }],
    },
  });
  assert.equal(schema.defaultModel, 'kling-3.0');
  assert.equal(schema.models['kling-3.0'].fields.duration.type, 'integer');
  assert.equal(schema.models['kling-3.0'].fields.audio.type, 'bool');
  assert.equal(schema.models['kling-3.0'].fields.encoding.type, 'boolArray');
  assert.equal(schema.models['kling-3.0'].fields.size.conditions?.length, 1);
  assert.equal(schema.models['kling-3.0'].prompt.minLength, 0);
  assert.equal(schema.models['kling-3.0'].requirements?.length, 1);
});

test('POSIX whitespace patterns retain ASCII and Unicode whitespace semantics', () => {
  const schema = toModelSchema('image', models, {
    'gpt-image-2': { fields: [{ name: 'size', type: 'string', constraints: { regex: String.raw`^[[:space:]\p{Z}\x{0085}]*1x1$` } }] },
  });
  const pattern = new RegExp(schema.models['gpt-image-2'].fields.size.pattern!, 'u');
  for (const whitespace of [' ', '\t', '\n', '\v', '\f', '\r', '\u0085', '\u00a0', '\u2028']) {
    assert.ok(pattern.test(`${whitespace}1x1`));
  }
  assert.equal(pattern.test('a1x1'), false);
  assert.equal(pattern.test('\ufeff1x1'), false);
});

test('only constraint enums restrict input, while English hints remain optional', () => {
  const schema = toModelSchema('image', models, {
    'gpt-image-2': { fields: [
      { name: 'size', type: 'string', enum_values: ['old'], default: 'old', constraints: { enum_values: [], default: 'auto' },
        ui: { presets: ['auto'], examples: ['1280x720'], help: 'Choose dimensions.' } },
      { name: 'format', type: 'string', constraints: { enum_values: ['png'] }, ui: { presets: ['jpg'], help: '\u4e2d' } },
      { name: 'seconds', type: 'integer', ui: { presets: [5, 10] } },
    ] },
  });
  const { size, format, seconds } = schema.models['gpt-image-2'].fields;
  assert.equal(size.choices, undefined);
  assert.equal(size.default, 'auto');
  assert.deepEqual(size.presets, ['auto']);
  assert.deepEqual(size.examples, ['1280x720']);
  assert.equal(size.help, 'Choose dimensions.');
  assert.deepEqual(format.choices, ['png']);
  assert.equal(format.presets, undefined);
  assert.equal(format.help, undefined);
  assert.equal(seconds.default, undefined);
  assert.deepEqual(seconds.examples, [5, 10]);
});
