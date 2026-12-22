// Recipe presets: ready-made job documents for the three things ShotKit is
// asked for most often. A recipe only builds a job document; `shotkit run`
// still executes it through the frozen schema and manifest contract, so every
// preset is validated by the same parser as a hand-written job file.
import { MAX_DURATION_MS, MIN_DURATION_MS, UsageError } from './jobdoc.js';

// Every record job a preset emits uses the shared default recording profile
// (MP4 + libx264, veryfast, CRF 23, yuv420p, 30 fps, -g 60) defined in
// bundle.js; hardware encoders remain an opt-in fallback.
export { RECORDING_DEFAULT, recordingProfile } from './bundle.js';

const URL_PATTERN = /^https?:\/\//;

const RECIPES = {
  article: {
    description: 'Article screenshots: a full-page desktop still and a mobile still of one page.',
    allowsDevice: false,
    allowsDuration: false,
    jobs({ url }) {
      return [
        {
          id: 'article-desktop',
          target: 'web',
          mode: 'screenshot',
          url,
          viewport: { width: 1280, height: 800 },
          fullPage: true,
        },
        {
          id: 'article-mobile',
          target: 'web',
          mode: 'screenshot',
          url,
          viewport: { width: 390, height: 844 },
        },
      ];
    },
  },
  'app-demo': {
    description: 'App demo: a web still and clip, plus Android still and clip when --device is given.',
    allowsDevice: true,
    allowsDuration: true,
    defaultDurationMs: 5000,
    jobs({ url, device, durationMs }) {
      const jobs = [
        {
          id: 'web-still',
          target: 'web',
          mode: 'screenshot',
          url,
          viewport: { width: 1280, height: 800 },
        },
        {
          id: 'web-clip',
          target: 'web',
          mode: 'record',
          url,
          durationMs,
          viewport: { width: 1280, height: 800 },
        },
      ];
      if (device !== undefined) {
        jobs.push(
          { id: 'android-still', target: 'android', mode: 'screenshot', device },
          { id: 'android-clip', target: 'android', mode: 'record', device, durationMs },
        );
      }
      return jobs;
    },
  },
  'ci-smoke': {
    description: 'CI smoke evidence: a web still and a short web clip for one URL.',
    allowsDevice: false,
    allowsDuration: true,
    defaultDurationMs: 3000,
    jobs({ url, durationMs }) {
      return [
        {
          id: 'smoke-still',
          target: 'web',
          mode: 'screenshot',
          url,
          viewport: { width: 1280, height: 720 },
        },
        {
          id: 'smoke-clip',
          target: 'web',
          mode: 'record',
          url,
          durationMs,
          viewport: { width: 1280, height: 720 },
        },
      ];
    },
  },
};

export const RECIPE_NAMES = Object.freeze(Object.keys(RECIPES));

/** One recipe's description line, for docs or a future list command. */
export function recipeDescription(name) {
  return RECIPES[name]?.description ?? '';
}

/**
 * Build the job document for a preset.
 * @param {string} name one of RECIPE_NAMES
 * @param {{url?: string, device?: string, durationMs?: number}} options
 * @returns {{schemaVersion: 1, jobs: object[]}}
 * @throws {UsageError} on an unknown recipe or an option the recipe cannot use.
 */
export function buildRecipe(name, options = {}) {
  const recipe = RECIPES[name];
  if (recipe === undefined) {
    throw new UsageError(`unknown recipe "${name}"; choose one of ${RECIPE_NAMES.join(', ')}`);
  }
  const { url, device, durationMs } = options;
  if (typeof url !== 'string' || !URL_PATTERN.test(url)) {
    throw new UsageError('recipe --url must be an http(s) URL');
  }
  if (recipe.allowsDevice !== true && device !== undefined) {
    throw new UsageError(`recipe "${name}" does not take --device`);
  }
  if (recipe.allowsDuration !== true && durationMs !== undefined) {
    throw new UsageError(`recipe "${name}" does not take --duration`);
  }
  if (device !== undefined && (typeof device !== 'string' || device.trim() === '')) {
    throw new UsageError('recipe --device must be a non-empty adb serial');
  }
  const finalDuration = recipe.allowsDuration === true ? (durationMs ?? recipe.defaultDurationMs) : durationMs;
  if (recipe.allowsDuration === true) {
    if (
      !Number.isInteger(finalDuration) ||
      finalDuration < MIN_DURATION_MS ||
      finalDuration > MAX_DURATION_MS
    ) {
      throw new UsageError(`recipe --duration must be an integer between ${MIN_DURATION_MS} and ${MAX_DURATION_MS}`);
    }
  }
  return {
    schemaVersion: 1,
    jobs: recipe.jobs({ url, device, durationMs: finalDuration }),
  };
}
