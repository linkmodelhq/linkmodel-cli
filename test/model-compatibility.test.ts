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
  assert.ok(validateModelGen(VIDEO_MODEL_SCHEMA, '', { ...opts, videos: [] }).some(error => error.includes('one source')));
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

test('every built-in model accepts its minimal inputs and every generated pattern compiles during validation', () => {
  for (const schema of [IMAGE_MODEL_SCHEMA, VIDEO_MODEL_SCHEMA]) {
    for (const name of Object.keys(schema.models)) {
      const prompt = name === 'genopt' ? '' : 'A landscape';
      const inputs = name === 'genopt' ? { resolution: '4K', videos: ['https://x/source.mp4'] } : {};
      const opts = parseModelGenOptions(schema, { model: name, ...inputs });
      assert.deepEqual(validateModelGen(schema, prompt, opts), [], name);
      assert.equal(typeof buildModelCreateRequest(schema, prompt, opts).model, 'string');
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
  assert.equal('audio_list' in body, false);
  assert.deepEqual(body.audios, ['https://example.com/audio.mp3']);
  assert.ok(validateModelGen(VIDEO_MODEL_SCHEMA, 'A landscape', { ...magi, duration: 31 }).length);
  assert.ok(validateModelGen(VIDEO_MODEL_SCHEMA, 'A landscape', { ...magi, audios: ['not-a-url'] }).length);
});

test('MiniMax H3 Image rejects prompts containing only upstream whitespace', () => {
  const opts = image({ model: 'MiniMax-H3-Image' });
  assert.ok(validateModelGen(IMAGE_MODEL_SCHEMA, '\u0085', opts).length);
  assert.deepEqual(validateModelGen(IMAGE_MODEL_SCHEMA, '\u0085A landscape', opts), []);
});


test('Omni canonical and legacy media flags serialize only current API fields', () => {
  for (const flag of ['--videos', '--video-list']) {
    const command = new Command();
    for (const option of buildModelGenOptionsForModel(VIDEO_MODEL_SCHEMA, 'gemini-omni-1.2-flash')) command.addOption(option);
    command.parse([flag, 'https://x/source.mp4', '--extends-omni-task', 'upscale', '--resolution', '4K'], { from: 'user' });
    const raw = Object.fromEntries(Object.entries(command.opts()).filter(([key]) => key === 'model' || command.getOptionValueSource(key) !== 'default'));
    const opts = video(raw);
    assert.deepEqual(validateModelGen(VIDEO_MODEL_SCHEMA, '', opts), []);
    const body = buildModelCreateRequest(VIDEO_MODEL_SCHEMA, '', opts);
    assert.deepEqual(body.videos, ['https://x/source.mp4']);
    assert.equal('video_list' in body, false);
    assert.equal('duration' in body, false);
    assert.equal('size' in body, false);
  }
  for (const model of ['gemini-omni-1.2-flash', 'gemini-omni-flash-preview']) {
    const opts = video({ model, images: ['https://x/a.png'], imageList: ['https://x/b.png'] });
    assert.deepEqual(validateModelGen(VIDEO_MODEL_SCHEMA, 'A scene', opts), []);
    const body = buildModelCreateRequest(VIDEO_MODEL_SCHEMA, 'A scene', opts);
    assert.deepEqual(body.images, ['https://x/a.png', 'https://x/b.png']);
    assert.equal('image_list' in body, false);
    assert.ok(validateModelGen(VIDEO_MODEL_SCHEMA, 'A scene', video({ model, images: Array(10).fill('https://x/a.png'), imageList: ['https://x/b.png'] })).length);
  }
});


test('Nano Banana 3 parses CLI options and builds native media and nested fields', () => {
  const command = new Command();
  for (const option of buildModelGenOptionsForModel(IMAGE_MODEL_SCHEMA, 'gemini-nano-banana-3')) command.addOption(option);
  command.parse(['--quality', '8K', '--size', '21x9', '--output-format', 'svg', '--background', 'transparent',
    '--images', 'https://x/ref.png', '--image-is-base64', 'false', '--videos', 'gs://bucket/ref.mp4',
    '--extends-response-modalities', 'TEXT', '--extends-response-modalities', 'IMAGE', '--extends-thinking-level', 'HIGH'], { from: 'user' });
  const opts = image(command.opts());
  assert.deepEqual(imageModality.validateGen('A landscape', opts), []);
  assert.deepEqual(imageModality.buildCreateRequest('A landscape', opts), {
    model: 'gemini-nano-banana-3', prompt: 'A landscape', quality: '8K', size: '21x9', output_format: 'svg',
    background: 'transparent', images: ['https://x/ref.png'], image_is_base64: [false], videos: ['gs://bucket/ref.mp4'],
    max_images: 1, extends: { response_modalities: ['TEXT', 'IMAGE'], thinking_level: 'HIGH' },
  });
});

test('Nano Banana 3 enforces media limits, encoding alignment, and image output', () => {
  const model = 'gemini-nano-banana-3';
  const defaults = image({ model });
  assert.deepEqual(imageModality.validateGen('A landscape', defaults), []);
  assert.equal(defaults.quality, '1K');
  assert.equal(defaults.max_images, 1);
  assert.deepEqual(imageModality.validateGen('A landscape', image({ model, images: Array(14).fill('https://x/ref.png'), videos: Array(10).fill('gs://bucket/ref.mp4') })), []);
  for (const raw of [
    { images: Array(15).fill('https://x/ref.png') }, { videos: Array(11).fill('gs://bucket/ref.mp4') },
    { images: ['https://x/ref.png'], imageIsBase64: ['false', 'true'] },
    { imageIsBase64: ['true'] }, { extendsResponseModalities: ['TEXT'] },
    { quality: '16K' }, { maxImages: '2' }, { outputCompression: '101' },
  ]) assert.ok(imageModality.validateGen('A landscape', image({ model, ...raw })).length, JSON.stringify(raw));
});

test('GenOpt requires one source video and a resolution, with no prompt in the payload', () => {
  const raw = { model: 'genopt', resolution: '4K', videos: ['https://x/source.mp4'] };
  assert.deepEqual(buildModelCreateRequest(VIDEO_MODEL_SCHEMA, '', video(raw)), raw);
  assert.ok(videoModality.validateGen('unexpected', video(raw)).length);
  for (const override of [{ resolution: undefined }, { videos: [] }, { videos: ['bad'] }, { videos: [...raw.videos, ...raw.videos] }]) {
    assert.ok(videoModality.validateGen('', video({ ...raw, ...override })).length);
  }
});

test('Seedance accepts media-only requests and enforces frame exclusions', () => {
  for (const model of ['seedance-2-5', 'seedance-2-5-genopt', 'seedance-2-6', 'seedance-2-6-flash']) {
    assert.ok(videoModality.validateGen('', video({ model })).length, model);
    const opts = video({ model, images: ['https://x/a.png'] });
    assert.deepEqual(videoModality.validateGen('', opts), [], model);
    if (model.startsWith('seedance-2-6')) {
      assert.ok(videoModality.validateGen('', { ...opts, first_frame_image: 'https://x/b.png' }).length);
    }
  }
});

test('Kling 4.5 requires a first frame when a last frame is specified', () => {
  const raw = { model: 'kling-4.5-preview', lastFrameImage: 'https://x/end.png' };
  assert.ok(videoModality.validateGen('Pan', video(raw)).length);
  assert.deepEqual(videoModality.validateGen('Pan', video({ ...raw, firstFrameImage: 'https://x/start.png' })), []);
});
