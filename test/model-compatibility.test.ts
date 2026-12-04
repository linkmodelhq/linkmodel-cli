import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Command } from 'commander';
import { IMAGE_MODEL_SCHEMA, imageModality, resolveImageExtension } from '../src/modalities/image.js';
import { VIDEO_MODEL_SCHEMA, videoModality } from '../src/modalities/video.js';
import { buildModelGenOptionsForModel, parseModelGenOptions, validateModelGen, buildModelCreateRequest } from '../src/modalities/model-schema.js';

const image = (raw: Record<string, unknown>) => parseModelGenOptions(IMAGE_MODEL_SCHEMA, raw);
const video = (raw: Record<string, unknown>) => parseModelGenOptions(VIDEO_MODEL_SCHEMA, raw);

test('Seedance integer and boolean aliases serialize with native JSON types and support disabling audio', () => {
  const command = new Command();
  for (const option of buildModelGenOptionsForModel(VIDEO_MODEL_SCHEMA, 'seedance-2-5-flash')) command.addOption(option);
  command.parse(['--duration', '5', '--no-extends-audio'], { from: 'user' });
  const opts = video(command.opts());
  const body = buildModelCreateRequest(VIDEO_MODEL_SCHEMA, 'A landscape', opts);
  assert.equal(body.duration, 5);
  assert.equal((body.extends as Record<string, unknown>).audio, false);
  assert.deepEqual(validateModelGen(VIDEO_MODEL_SCHEMA, 'A landscape', opts), []);
  assert.ok(validateModelGen(VIDEO_MODEL_SCHEMA, 'A landscape', video({ model: 'seedance-2-5-flash', duration: '5.5' })).length);
  assert.ok(validateModelGen(VIDEO_MODEL_SCHEMA, 'A landscape', video({ model: 'seedance-2-5-flash', firstFrameImage: 'https://x/first.png', images: ['https://x/ref.png'] })).length);
});

test('legacy Kling aliases use canonical request models and the canonical default exists', () => {
  assert.equal(VIDEO_MODEL_SCHEMA.defaultModel, 'kling-3.0');
  for (const [alias, canonical] of [['kling-v3', 'kling-3.0'], ['Kling4.0', 'kling-4.0']]) {
    const opts = video({ model: alias });
    assert.deepEqual(validateModelGen(VIDEO_MODEL_SCHEMA, 'A landscape', opts), []);
    assert.equal(buildModelCreateRequest(VIDEO_MODEL_SCHEMA, 'A landscape', opts).model, canonical);
  }
});

test('Omni upscale allows media-only input and omits defaults forbidden by its mode', () => {
  const opts = video({ model: 'gemini-omni-1.2-flash', extendsOmniTask: 'upscale', videoList: ['https://x/source.mp4'], resolution: '4K' });
  assert.deepEqual(validateModelGen(VIDEO_MODEL_SCHEMA, '', opts), []);
  const body = buildModelCreateRequest(VIDEO_MODEL_SCHEMA, '', opts);
  assert.equal(body.duration, undefined);
  assert.equal(body.size, undefined);
  assert.equal(body.resolution, '4K');
  assert.ok(validateModelGen(VIDEO_MODEL_SCHEMA, '', video({ model: 'gemini-omni-1.2-flash', extendsOmniTask: 'upscale', videoList: ['https://x/source.mp4'] })).some(error => error.includes('explicit')));
  assert.ok(validateModelGen(VIDEO_MODEL_SCHEMA, '', { ...opts, duration: 5 }).some(error => error.includes('duration')));
  assert.ok(validateModelGen(VIDEO_MODEL_SCHEMA, '', { ...opts, video_list: [] }).some(error => error.includes('one source')));
  assert.ok(validateModelGen(VIDEO_MODEL_SCHEMA, 'A landscape', video({ model: 'gemini-omni-1.2-flash', extendsOmniTask: 'extend', videoList: ['https://x/source.mp4'], duration: 11 })).length);
});

test('Kling long images omit standard defaults and validate conditional settings', () => {
  const opts = image({ model: 'kling-image-4.0', extendsKlingLongImage: true });
  assert.deepEqual(validateModelGen(IMAGE_MODEL_SCHEMA, 'A product page', opts), []);
  const body = buildModelCreateRequest(IMAGE_MODEL_SCHEMA, 'A product page', opts);
  assert.equal(body.size, undefined);
  assert.equal(body.quality, undefined);
  assert.equal(body.max_images, undefined);
  const standard = image({ model: 'kling-image-4.0' });
  assert.deepEqual(validateModelGen(IMAGE_MODEL_SCHEMA, 'A landscape', standard), []);
  assert.equal((buildModelCreateRequest(IMAGE_MODEL_SCHEMA, 'A landscape', standard).extends as { kling: Record<string, unknown> }).kling.settings, undefined);
  assert.ok(validateModelGen(IMAGE_MODEL_SCHEMA, 'A product page', { ...opts, quality: '2K' }).length);
  assert.ok(validateModelGen(IMAGE_MODEL_SCHEMA, 'A product page', { ...opts, 'extends.kling.settings.skill': 'ecommerce' }).length);
  assert.ok(validateModelGen(IMAGE_MODEL_SCHEMA, 'A product page', { ...opts, 'extends.kling.settings.resolution': '8K' }).length);
  assert.ok(validateModelGen(IMAGE_MODEL_SCHEMA, 'A product page', { ...standard, size: 'invalid' }).length);
});

test('Seedream layer defaults apply only to decomposition and respect layer bounds', () => {
  const standard = image({ model: 'seedream-5.5' });
  assert.equal(standard['extends.layer_decomposition_options.max_images'], undefined);
  assert.deepEqual(validateModelGen(IMAGE_MODEL_SCHEMA, 'A landscape', standard), []);
  const layers = image({ model: 'seedream-5.5', extendsLayerDecomposition: true, images: ['https://x/input.png'] });
  assert.equal(layers['extends.layer_decomposition_options.max_images'], 30);
  assert.deepEqual(validateModelGen(IMAGE_MODEL_SCHEMA, 'Separate layers', layers), []);
  assert.ok(validateModelGen(IMAGE_MODEL_SCHEMA, 'Separate layers', { ...layers, 'extends.layer_decomposition_options.max_images': 101 }).length);
});

test('SVG output preserves its extension and enforces upstream text-only constraints', () => {
  assert.equal(resolveImageExtension('https://x/no-extension', 'image/svg+xml; charset=utf-8'), '.svg');
  assert.equal(resolveImageExtension('https://x/image.svg', null), '.svg');
  const opts = image({ model: 'gpt-image-2.6-flare', outputFormat: 'svg' });
  assert.deepEqual(validateModelGen(IMAGE_MODEL_SCHEMA, 'A logo', opts), []);
  assert.ok(validateModelGen(IMAGE_MODEL_SCHEMA, 'A logo', { ...opts, images: ['https://x/image.png'] }).length);
});

test('boolean and legacy object arrays preserve request item types', () => {
  const opts = image({ model: 'gemini-nano-banana-2.1', images: ['https://x/image.png'], imageIsBase64: ['false'], extendsVideos: ['{"url":"https://x/video.mp4","mime_type":"video/mp4"}'] });
  assert.deepEqual(validateModelGen(IMAGE_MODEL_SCHEMA, 'A landscape', opts), []);
  const body = buildModelCreateRequest(IMAGE_MODEL_SCHEMA, 'A landscape', opts);
  assert.deepEqual(body.image_is_base64, [false]);
  assert.deepEqual((body.extends as Record<string, unknown>).videos, [{ url: 'https://x/video.mp4', mime_type: 'video/mp4' }]);
  assert.ok(validateModelGen(IMAGE_MODEL_SCHEMA, 'A landscape', { ...opts, image_is_base64: ['false'] }).length);
  assert.ok(validateModelGen(IMAGE_MODEL_SCHEMA, 'A landscape', { ...opts, videos: ['https://x/other.mp4'] }).length);
});

test('new models expose model-specific flags and validate their defaults', () => {
  for (const name of ['kling-image-4.0', 'seedream-5.5']) {
    const opts = image({ model: name });
    assert.deepEqual(imageModality.validateGen('A landscape', opts), [], name);
  }
  for (const name of ['gemini-omni-1.2-flash', 'kling-3.0', 'kling-4.0', 'seedance-2-5-flash', 'wan3.0-video-prime']) {
    const opts = video({ model: name });
    assert.deepEqual(videoModality.validateGen('A landscape', opts), [], name);
    assert.ok(videoModality.genOptionsForModel!(name).some(option => option.long === '--duration'), name);
  }
});

test('every built-in model has usable defaults and every generated pattern compiles during validation', () => {
  for (const schema of [IMAGE_MODEL_SCHEMA, VIDEO_MODEL_SCHEMA]) {
    for (const name of Object.keys(schema.models)) {
      const opts = parseModelGenOptions(schema, { model: name });
      assert.deepEqual(validateModelGen(schema, 'A landscape', opts), [], name);
      assert.equal(typeof buildModelCreateRequest(schema, 'A landscape', opts).model, 'string');
    }
  }
});

test('MiniMax H3 Image accepts upstream aspect ratios and rejects malformed sizes', () => {
  for (const size of ['1x1', '\u0085+01 X 2', '\t16x9\n']) {
    const opts = image({ model: 'MiniMax-H3-Image', size, outputFormat: 'webp' });
    assert.deepEqual(validateModelGen(IMAGE_MODEL_SCHEMA, 'A landscape', opts), []);
    const body = buildModelCreateRequest(IMAGE_MODEL_SCHEMA, 'A landscape', opts);
    assert.equal(body.size, size.trim());
    assert.equal(body.output_format, 'webp');
    assert.equal(body.max_images, 1);
  }
  for (const size of ['0x1', '1:1', 'a1x1']) {
    assert.ok(validateModelGen(IMAGE_MODEL_SCHEMA, 'A landscape', image({ model: 'MiniMax-H3-Image', size })).length);
  }
});

test('new video models validate limits and serialize nested options', () => {
  const flash = video({ model: 'kling-4.0-flash', duration: '20', extendsReferType: 'feature' });
  assert.deepEqual(validateModelGen(VIDEO_MODEL_SCHEMA, 'A landscape', flash), []);
  assert.equal((buildModelCreateRequest(VIDEO_MODEL_SCHEMA, 'A landscape', flash).extends as Record<string, unknown>).refer_type, 'feature');
  assert.ok(validateModelGen(VIDEO_MODEL_SCHEMA, 'A landscape', { ...flash, duration: 21 }).length);
  const kling = video({ model: 'kling-4.0', resolution: '4K', extendsKlingDynamicRange: 'hdr' });
  assert.deepEqual(validateModelGen(VIDEO_MODEL_SCHEMA, 'A landscape', kling), []);
  assert.deepEqual(buildModelCreateRequest(VIDEO_MODEL_SCHEMA, 'A landscape', kling).extends, { kling: { dynamic_range: 'hdr' } });
  const magi = video({ model: 'magi-2', duration: '30', extendsAudio: true, audioList: ['https://example.com/audio.mp3'] });
  assert.deepEqual(validateModelGen(VIDEO_MODEL_SCHEMA, 'A landscape', magi), []);
  const body = buildModelCreateRequest(VIDEO_MODEL_SCHEMA, 'A landscape', magi);
  assert.equal(body.duration, 30);
  assert.deepEqual(body.extends, { audio: true });
  assert.deepEqual(body.audio_list, ['https://example.com/audio.mp3']);
  assert.ok(validateModelGen(VIDEO_MODEL_SCHEMA, 'A landscape', { ...magi, duration: 31 }).length);
  assert.ok(validateModelGen(VIDEO_MODEL_SCHEMA, 'A landscape', { ...magi, audio_list: ['not-a-url'] }).length);
});

test('MiniMax H3 Image rejects prompts containing only upstream whitespace', () => {
  const opts = image({ model: 'MiniMax-H3-Image' });
  assert.ok(validateModelGen(IMAGE_MODEL_SCHEMA, '\u0085', opts).length);
  assert.deepEqual(validateModelGen(IMAGE_MODEL_SCHEMA, '\u0085A landscape', opts), []);
});
