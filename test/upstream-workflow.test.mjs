import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchCatalog, validateSchema } from '../scripts/upstream.mjs';

const response = data => new Response(JSON.stringify({ code: 0, data }), { status: 200 });
const image = { name: 'image-model', mode_type: 'image' };
const video = { name: 'video-model', mode_type: 'video' };

test('catalog rejects empty, truncated, duplicate, and unknown pagination results', async () => {
  for (const data of [
    { items: [], total: 0 },
    { items: [image, video], total: 3 },
    { items: [image, image], total: 2 },
    [image, video],
    { items: [image, video], total: 2, page: 2 },
    { items: [image, video], total: 2, page_size: 10 },
  ]) await assert.rejects(fetchCatalog(async () => response(data)));
});

test('catalog consumes every page and rejects a missing or repeated final page', async () => {
  const first = Array.from({ length: 100 }, (_, i) => ({ name: `model-${i}`, mode_type: i ? 'image' : 'video' }));
  let calls = 0;
  assert.equal((await fetchCatalog(async () => response({ items: ++calls === 1 ? first : [image], total: 101, page: calls }))).length, 101);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(fetchCatalog(async () => response({ items: ++calls === 1 ? first : [], total: 101 })));
  await assert.rejects(fetchCatalog(async () => response({ items: first, total: 101 })));
});

test('schema audit rejects invalid fields, constraints, and unhandled requirements', () => {
  for (const schema of [
    {}, { fields: [] }, { fields: [{ name: 'duration', type: 'mystery' }] },
    { fields: [{ name: 'duration', type: 'int', constraints: { max: '30' } }] },
    { fields: [{ name: 'duration', type: 'int' }], requirements: [{ type: 'unknown', fields: ['a', 'b'] }] },
  ]) assert.throws(() => validateSchema(schema, 'test-model'));
  validateSchema({ fields: [{ name: 'duration', type: 'integer' }, { name: 'audio', type: 'boolean' }, { name: 'encoding', type: 'array', enum_values: [true, false] }] }, 'test-model');
});

test('HTTP and envelope failures do not produce a catalog', async () => {
  await assert.rejects(fetchCatalog(async () => new Response('{"code":0,"data":{}}', { status: 503 })));
  await assert.rejects(fetchCatalog(async () => new Response('{"code":1,"data":{}}')));
  await assert.rejects(fetchCatalog(async () => new Response('not json')));
});

test('generator leaves the checked-in output untouched when any schema is invalid', async () => {
  const { mkdtemp, mkdir, copyFile, writeFile, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const dir = await mkdtemp(join(tmpdir(), 'lkm-generator-'));
  try {
    await mkdir(join(dir, 'scripts'));
    await mkdir(join(dir, 'src/generated'), { recursive: true });
    for (const file of ['build-model-schemas.mjs', 'upstream.mjs']) {
      await copyFile(new URL(`../scripts/${file}`, import.meta.url), join(dir, 'scripts', file));
    }
    await mkdir(join(dir, 'src/upstream'));
    await copyFile(new URL('../src/upstream/field-metadata.mjs', import.meta.url), join(dir, 'src/upstream/field-metadata.mjs'));
    const output = join(dir, 'src/generated/model-schemas.ts');
    await writeFile(output, 'existing schemas');
    const preload = join(dir, 'mock.mjs');
    await writeFile(preload, `globalThis.fetch = async url => new Response(JSON.stringify({code:0,data:
      url.includes('parameter-schema') ? {fields:[]} : {items:[{name:'image',mode_type:'image'},{name:'video',mode_type:'video'}],total:2,page:1,page_size:100}
    }));`);
    const result = spawnSync(process.execPath, ['--import', preload, join(dir, 'scripts/build-model-schemas.mjs')], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Empty parameter schema/);
    assert.equal(await readFile(output, 'utf8'), 'existing schemas');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('schema audit accepts POSIX whitespace while rejecting unsupported character classes', () => {
  validateSchema({ fields: [{ name: 'size', type: 'string', constraints: { regex: String.raw`^[[:space:]\p{Z}\x{0085}]*[1-9][0-9]*x[1-9][0-9]*$` } }] }, 'MiniMax-H3-Image');
  assert.throws(() => validateSchema({ fields: [{ name: 'size', type: 'string', constraints: { regex: '[[:unknown:]]' } }] }, 'invalid'));
});
