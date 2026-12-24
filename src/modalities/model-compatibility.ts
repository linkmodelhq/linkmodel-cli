import { isEmptyValue, type ModelGenOptions, type ModelSchema, type ModelSpecData } from './model-schema.js';

const has = (opts: ModelGenOptions, key: string) => !isEmptyValue(opts[key]);
const count = (opts: ModelGenOptions, key: string) => Array.isArray(opts[key]) ? opts[key].length : 0;

function omitDefaults(opts: ModelGenOptions, raw: Record<string, unknown>, fields: Record<string, string>): void {
  for (const [name, rawKey] of Object.entries(fields)) {
    if (raw[rawKey] === undefined) delete opts[name];
  }
}

export function withImageCompatibility(schema: ModelSchema): ModelSchema {
  const models = { ...schema.models };
  const kling = models['kling-image-4.0'];
  if (kling) models['kling-image-4.0'] = {
    ...kling,
    normalize(opts, raw) {
      if (opts['extends.kling.long_image']) {
        omitDefaults(opts, raw, { size: 'size', quality: 'quality', max_images: 'maxImages' });
      } else {
        omitDefaults(opts, raw, { 'extends.kling.settings.skill': 'extendsKlingSettingsSkill' });
      }
      return opts;
    },
    validate(_prompt, opts) {
      const errors: string[] = [];
      const long = opts['extends.kling.long_image'] === true;
      if (long) {
        if (has(opts, 'size') || has(opts, 'quality') || has(opts, 'max_images')) errors.push('Long images require size, quality, and max_images to be omitted');
        const skill = opts['extends.kling.settings.skill'];
        if (skill === 'ecommerce' && (count(opts, 'images') < 1 || count(opts, 'images') > 3)) errors.push('Ecommerce long images require 1 to 3 reference images');
        if (skill !== 'ecommerce' && has(opts, 'extends.kling.settings.length')) errors.push('Page length is only supported for ecommerce long images');
        for (const key of ['extends.kling.style_image_index', 'extends.kling.subject_image_index']) {
          if (has(opts, key) && (skill !== 'webpage' || Number(opts[key]) > count(opts, 'images'))) errors.push(`${key} must reference an existing webpage input image`);
        }
      } else if (Object.keys(opts).some(key => key.startsWith('extends.kling.') && key !== 'extends.kling.long_image' && has(opts, key))) {
        errors.push('Long image settings require --extends-kling-long-image');
      }
      return errors;
    },
  };
  const seedream = models['seedream-5.5'];
  if (seedream) models['seedream-5.5'] = {
    ...seedream,
    normalize(opts, raw) {
      if (!opts['extends.layer_decomposition']) omitDefaults(opts, raw, {
        'extends.layer_decomposition_options.max_images': 'extendsLayerDecompositionOptionsMaxImages',
      });
      return opts;
    },
    validate(_prompt, opts) {
      if (!opts['extends.layer_decomposition'] && has(opts, 'extends.layer_decomposition_options.max_images')) return ['Layer options require --extends-layer-decomposition'];
      return [];
    },
  };
  const nano3 = models['gemini-nano-banana-3'];
  if (nano3) models['gemini-nano-banana-3'] = {
    ...nano3,
    validate(_prompt, opts) {
      const errors: string[] = [];
      if (has(opts, 'image_is_base64') && count(opts, 'image_is_base64') !== count(opts, 'images')) {
        errors.push('image_is_base64 must have one boolean per reference image');
      }
      const modalities = opts['extends.response_modalities'];
      if (has(opts, 'extends.response_modalities') && Array.isArray(modalities) && !modalities.includes('IMAGE')) {
        errors.push('Response modalities must include IMAGE');
      }
      return errors;
    },
  };
  const nano = models['gemini-nano-banana-2.1'];
  if (nano) models['gemini-nano-banana-2.1'] = {
    ...nano,
    fields: {
      ...nano.fields,
      'extends.videos': { ...nano.fields['extends.videos'], type: 'objectArray', flags: '--extends-videos <json...>' },
    },
    validate(_prompt, opts) {
      const errors: string[] = [];
      if (has(opts, 'image_is_base64') && count(opts, 'image_is_base64') !== count(opts, 'images')) errors.push('image_is_base64 must have one boolean per reference image');
      for (const item of Array.isArray(opts['extends.videos']) ? opts['extends.videos'] : []) {
        if (!item || typeof item !== 'object' || typeof item.url !== 'string' || (item.mime_type !== undefined && typeof item.mime_type !== 'string')) errors.push('Each legacy video reference must be a JSON object with url and optional mime_type');
      }
      return errors;
    },
  };
  return { ...schema, models };
}

export function withVideoCompatibility(schema: ModelSchema): ModelSchema {
  const models = { ...schema.models };
  // GenOpt upscales a source video and has no prompt parameter.
  if (models.genopt) models.genopt = { ...models.genopt, prompt: { minLength: 0, maxLength: 0 } };
  // Seedance still names legacy fields in its media-only requirements.
  for (const name of ['seedance-2-5', 'seedance-2-5-genopt']) {
    const model = models[name];
    if (!model) continue;
    const aliases: Record<string, string> = { image_list: 'images', video_list: 'videos' };
    models[name] = {
      ...model,
      requirements: model.requirements?.map(rule => ({
        ...rule, fields: rule.fields.map(field => aliases[field] ?? field),
      })),
    };
  }
  const omni = models['gemini-omni-1.2-flash'];
  if (omni) models['gemini-omni-1.2-flash'] = {
    ...omni,
    promptMinLength: opts => opts['extends.omni.task'] === 'upscale' ? 0 : 1,
    normalize(opts, raw) {
      const task = opts['extends.omni.task'];
      if (['edit', 'extend', 'upscale'].includes(String(task)) || (!task && has(opts, 'videos'))) {
        omitDefaults(opts, raw, { size: 'size' });
        if (task !== 'extend') omitDefaults(opts, raw, { duration: 'duration' });
      }
      if (task === 'upscale') omitDefaults(opts, raw, { resolution: 'resolution' });
      return opts;
    },
    validate(_prompt, opts) {
      const errors: string[] = [];
      const task = opts['extends.omni.task'];
      const videos = count(opts, 'videos');
      const images = count(opts, 'images');
      const frames = has(opts, 'first_frame_image') || has(opts, 'last_frame_image');
      if (has(opts, 'last_frame_image') && !has(opts, 'first_frame_image')) errors.push('A last frame requires a first frame');
      if (frames && (images || videos)) errors.push('First/last frames cannot be combined with reference images or videos');
      if (['edit', 'extend', 'upscale'].includes(String(task))) {
        if (videos !== 1) errors.push(`${task} requires exactly one source video`);
        if (has(opts, 'size')) errors.push(`${task} requires size to be omitted`);
        if (task !== 'extend' && has(opts, 'duration')) errors.push(`${task} requires duration to be omitted`);
        if (images > (task === 'upscale' ? 0 : 2)) errors.push(`${task} accepts at most ${task === 'upscale' ? 0 : 2} reference images`);
      } else if (!task && videos && (has(opts, 'size') || has(opts, 'duration'))) errors.push('Automatic video mode requires size and duration to be omitted');
      if (task === 'upscale' && !['720P', '1080P', '4K'].includes(String(opts.resolution))) errors.push('Upscale requires an explicit 720P, 1080P, or 4K resolution');
      if ((task === 'extend' || has(opts, 'last_frame_image')) && Number(opts.duration) > 10) errors.push('Extend and interpolation support at most 10 seconds');
      if (task === 'text_to_video' && (frames || images || videos)) errors.push('text_to_video does not accept reference media');
      if (task === 'image_to_video' && !has(opts, 'first_frame_image')) errors.push('image_to_video requires a first frame');
      if (task === 'reference_to_video' && !images) errors.push('reference_to_video requires reference images');
      return errors;
    },
  };
  for (const name of ['seedance-2-5-flash', 'kling-4.0', 'kling-4.5-preview']) {
    const model = models[name];
    if (!model) continue;
    models[name] = {
      ...model,
      ...(name === 'kling-4.0' ? { promptMinLength: (opts: ModelGenOptions) => has(opts, 'first_frame_image') ? 0 : 1 } : {}),
      validate(_prompt, opts) {
        const errors: string[] = [];
        if (has(opts, 'last_frame_image') && !has(opts, 'first_frame_image')) errors.push('A last frame requires a first frame');
        if (name === 'kling-4.0' && count(opts, 'images') && (has(opts, 'first_frame_image') || has(opts, 'last_frame_image'))) errors.push('Reference images cannot be combined with first/last frames');
        return errors;
      },
    };
  }
  for (const name of ['gemini-omni-1.2-flash', 'gemini-omni-flash-preview', 'magi-2']) {
    const model = models[name];
    if (!model) continue;
    const aliases: Record<string, string> = { image_list: 'images', video_list: 'videos' };
    if (name === 'magi-2') aliases.audio_list = 'audios';
    const fields = { ...model.fields };
    for (const [alias, canonical] of Object.entries(aliases)) {
      if (fields[canonical]) fields[alias] = {
        ...fields[canonical], flags: `--${alias.replace('_', '-')} <value...>`,
        description: `Legacy alias for --${canonical}`, apiName: canonical,
      };
    }
    models[name] = {
      ...model, fields,
      normalize(opts, raw) {
        for (const [alias, canonical] of Object.entries(aliases)) {
          if (!fields[canonical]) continue;
          opts[canonical] = [
            ...(Array.isArray(opts[canonical]) ? opts[canonical] : []),
            ...(Array.isArray(opts[alias]) ? opts[alias] : []),
          ];
          delete opts[alias];
        }
        return model.normalize?.(opts, raw) ?? opts;
      },
    };
  }
  for (const [alias, canonical] of Object.entries({ 'kling-v3': 'kling-3.0', 'Kling4.0': 'kling-4.0' })) {
    const target: ModelSpecData | undefined = models[canonical];
    if (target) models[alias] = { ...target, apiModel: canonical };
  }
  return { ...schema, models };
}
