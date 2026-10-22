/**
 * Prompts for the local vision LLM (Ollama), one per capture mode:
 *
 *  - single-image  → is this ONE photo a good input for Hunyuan3D-2 (image-to-3D)?
 *  - photogrammetry → coaching for the 3 rings × 12 shots photo set (Apple Object Capture).
 *
 * Precision comes from four things:
 *  1. The model is told exactly what the downstream 3D step needs, and every
 *     output field and issue code is defined (small 2–4B models guess otherwise).
 *  2. A per-mode JSON schema with enums constrains decoding (Ollama `format`).
 *  3. What the phone measured natively (sharpness, exposure, object size, cut-off
 *     edges) is passed as exact facts, so the LLM only judges what it's good at:
 *     what the object is, its material, background and viewpoint.
 *  4. The answer is validated against those facts afterwards (contradicting tips
 *     dropped, measured issues added, suitability made consistent).
 */
import {
  ASSIST_ISSUES,
  type AssistContext,
  type AssistIssue,
  type AssistResponse,
  type AssistSuitability,
  type AssistViewAngle,
  type AssistMode,
  type ImageEdge,
} from '@threed/contracts';

export const VIEW_ANGLES: readonly AssistViewAngle[] = ['front', 'three-quarter', 'side', 'back', 'top', 'other'];
const SUITABILITY: readonly AssistSuitability[] = ['good', 'fair', 'poor'];
const EDGES: readonly ImageEdge[] = ['left', 'right', 'top', 'bottom'];
export const MAX_TIPS = 3;
const MAX_TIP_CHARS = 110;

/** JSON schema handed to Ollama's structured outputs (`format`) for each mode. */
export function assistSchema(mode: AssistMode) {
  return {
    type: 'object',
    properties: {
      objectName: {type: 'string', maxLength: 40},
      tags: {type: 'array', items: {type: 'string', maxLength: 20}, maxItems: 5},
      ...(mode === 'single-image' ? {viewAngle: {type: 'string', enum: VIEW_ANGLES}} : {}),
      issues: {type: 'array', items: {type: 'string', enum: ASSIST_ISSUES[mode]}, maxItems: 4},
      // Order matters: the model writes its reason before the verdict and the tips (a short chain of thought).
      reason: {type: 'string', maxLength: 140},
      suitability: {type: 'string', enum: SUITABILITY},
      tips: {type: 'array', items: {type: 'string', maxLength: MAX_TIP_CHARS}, maxItems: MAX_TIPS},
    },
    required: ['objectName', 'tags', ...(mode === 'single-image' ? ['viewAngle'] : []), 'issues', 'reason', 'suitability', 'tips'],
  } as const;
}

/** Definition of each issue code, as the model reads it. */
const ISSUE_DEFINITIONS: Record<AssistIssue, string> = {
  'cut-off': 'part of the object is outside the photo',
  occluded: 'a hand or another thing covers part of the object',
  'multiple-objects': 'two or more objects compete to be the main one',
  'flat-view': 'a straight front, side or top view that hides the depth',
  'blends-in': 'the object has almost the same colour as the background, so the cut-out may fail',
  transparent: 'glass, clear plastic or other see-through material',
  reflective: 'shiny, glossy, mirror-like or chrome surface that shows reflections',
  'thin-parts': 'wires, strings, straps, hair or parts thinner than a pencil',
  textureless: 'large areas of one plain colour with no pattern or marks',
  'plain-surface': 'the object stands on a plain, featureless table or floor',
  'cluttered-background': 'other objects or people close behind or around the object',
  'hard-shadows': 'harsh direct light or strong dark shadows',
  deformable: 'soft or moving object (cloth, plant, pet, person) that changes shape between photos',
};

const FIELD_RULES = (mode: AssistMode) =>
  [
    'Fill every JSON field:',
    '- objectName: the main object in 1-4 lowercase words (for example "leather boot", "toy robot", "ceramic vase").',
    '- tags: up to 5 single lowercase words: category, material, colour.',
    mode === 'single-image' ? '- viewAngle: how the camera sees the object: front, three-quarter, side, back, top or other.' : null,
    '- issues: only problems you can SEE in this photo, using these codes (empty list if none):',
    ...ASSIST_ISSUES[mode].map(code => `  ${code} = ${ISSUE_DEFINITIONS[code]}`),
    mode === 'single-image'
      ? '- reason: one short sentence on how well this photo will work, based on the issues.'
      : '- reason: one short sentence on how well this object and setup will work, based on the issues.',
    mode === 'single-image'
      ? '- suitability: good = no issues or only minor ones; fair = it will work but lose detail; poor = the 3D shape will likely be wrong.'
      : '- suitability: good = expect a detailed model; fair = it will work with some holes or noise; poor = reconstruction will likely fail.',
    `- tips: at most ${MAX_TIPS}, each one short imperative sentence (max 12 words) about THIS object, fixing the listed issues first.`,
    mode === 'single-image'
      ? '  If there are no issues, give one tip that would make the 3D shape even better.'
      : '  Include one tip for the current ring if useful.',
    'Facts marked "measured on the phone" are exact. Never contradict them and never give tips about things they say are fine.',
    'Do not invent details you cannot see. Answer only with the JSON object.',
  ]
    .filter(Boolean)
    .join('\n');

export const SYSTEM_PROMPTS: Record<AssistMode, string> = {
  'single-image': [
    'You check ONE photo that will be turned into a 3D model by an image-to-3D AI (Hunyuan3D-2).',
    'How it works: the phone cuts the main object out of the photo and centres it on white; the AI then builds the',
    'whole 3D shape from that single view and invents the sides it cannot see. It makes the shape only, no colours.',
    'A good input: one solid object, entirely inside the photo, nothing covering it, seen from a three-quarter angle',
    '(front and one side visible, camera a little above), standing out clearly from a plain background.',
    '',
    FIELD_RULES('single-image'),
    'Tip style example (use the real object): "Turn the <object> so one side shows too".',
  ].join('\n'),
  photogrammetry: [
    'You coach someone photographing a physical object for photogrammetry (Apple Object Capture).',
    'How it works: it finds the same surface details in many overlapping photos and triangulates them. It needs a',
    'still, rigid, matte object with visible texture, soft even light, a textured surface under the object, and photos',
    'all around it in 3 rings of 12 shots about 30 degrees apart: ring 1 at eye level, ring 2 from about 30 degrees',
    'above, ring 3 low, looking slightly up.',
    '',
    FIELD_RULES('photogrammetry'),
    'Tip style example (use the real object): "Lay a newspaper under the <object> for texture".',
  ].join('\n'),
};

const RING_VIEWS = ['at eye level', 'from about 30 degrees above', 'from low down, looking slightly up'];
const int = (v: unknown, min: number, max: number) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
};

/** Parses and sanitises the phone's `context` field. Old app builds send none: photo-set mode. */
export function parseAssistContext(raw: string | undefined): AssistContext {
  let o: Record<string, any> = {};
  try {
    o = raw ? (JSON.parse(raw) as Record<string, any>) : {};
  } catch {
    o = {};
  }
  const mode: AssistMode = o.mode === 'single-image' ? 'single-image' : 'photogrammetry';
  const m = (o.measured ?? {}) as Record<string, unknown>;
  const area = typeof m.objectArea === 'number' && m.objectArea >= 0 && m.objectArea <= 1 ? m.objectArea : undefined;
  const measured: NonNullable<AssistContext['measured']> = {
    sharp: typeof m.sharp === 'boolean' ? m.sharp : undefined,
    exposure: m.exposure === 'ok' || m.exposure === 'dark' || m.exposure === 'bright' ? m.exposure : undefined,
    texture: m.texture === 'ok' || m.texture === 'low' ? m.texture : undefined,
    objectFound: typeof m.objectFound === 'boolean' ? m.objectFound : undefined,
    objectArea: area,
    cutOff: Array.isArray(m.cutOff) ? EDGES.filter(e => (m.cutOff as unknown[]).includes(e)) : undefined,
    objects: int(m.objects, 0, 100),
  };
  const ctx: AssistContext = {mode, measured};
  if (mode === 'photogrammetry') {
    ctx.rings = int(o.rings, 1, 10) ?? 3;
    ctx.perRing = int(o.perRing, 1, 72) ?? 12;
    ctx.ring = int(o.ring, 1, ctx.rings);
    ctx.shotInRing = int(o.shotInRing, 1, ctx.perRing);
    ctx.shotsTaken = int(o.shotsTaken, 0, 1000);
  }
  return ctx;
}

/** The user turn: what the photo is for, where the user is, and the exact measurements. */
export function buildUserMessage(ctx: AssistContext): string {
  const lines: string[] = [];
  if (ctx.mode === 'single-image') lines.push('This is the photo for a single-photo 3D model.');
  else {
    const where = ctx.ring ? `ring ${ctx.ring} of ${ctx.rings} (camera ${RING_VIEWS[ctx.ring - 1] ?? 'around the object'})` : 'the photo set';
    const shot = ctx.shotInRing ? `, shot ${ctx.shotInRing} of ${ctx.perRing}` : '';
    const total = ctx.shotsTaken !== undefined ? `; ${ctx.shotsTaken} good photos so far` : '';
    lines.push(`This photo is from ${where}${shot}${total}.`);
  }
  const m = ctx.measured ?? {};
  const facts: string[] = [];
  if (m.sharp !== undefined) facts.push(`sharp: ${m.sharp ? 'yes' : 'no'}`);
  if (m.exposure) facts.push(`exposure: ${m.exposure}`);
  if (m.texture) facts.push(`surface texture contrast: ${m.texture}`);
  if (m.objectFound === false) facts.push('main object: not found');
  else if (m.objectArea !== undefined) facts.push(`main object fills ${Math.round(m.objectArea * 100)}% of the photo`);
  if (m.cutOff) facts.push(m.cutOff.length ? `object cut off at the ${m.cutOff.join(' and ')} edge` : 'object fully inside the photo');
  if (m.objects !== undefined && m.objects >= 3) facts.push('several separate shapes were found');
  if (facts.length) lines.push(`Measured on the phone: ${facts.join('; ')}.`);
  lines.push('Fill the JSON for this photo.');
  return lines.join('\n');
}

/** Topics a tip may not raise when the phone measured them as fine. */
const CONTRADICTIONS: Array<{when: (c: AssistContext) => boolean; pattern: RegExp}> = [
  {when: c => c.measured?.sharp === true, pattern: /\b(blur|blurr?y|out of focus|focus|sharp(er)?|steady|shak)/i},
  {when: c => c.measured?.exposure === 'ok', pattern: /\b(too dark|darker|brighter|too bright|under-?exposed|over-?exposed|exposure)\b/i},
  {when: c => c.measured?.cutOff?.length === 0, pattern: /\b(cut off|cropped|whole object|entire object|fit (the )?(whole|entire)|in frame|inside the (frame|photo))\b/i},
  {
    when: c => (c.measured?.objectArea ?? 0) >= 0.08 && (c.measured?.objectArea ?? 1) <= 0.7,
    pattern: /\b(move|get|step) (a bit |much )?(closer|back|further)|fill (more of )?the (frame|photo)|too (far|close|small)\b/i,
  },
];

/** Suitability can't be better than the worst issue allows. */
const CAP: Record<AssistMode, Partial<Record<AssistIssue, AssistSuitability>>> = {
  'single-image': {'cut-off': 'fair', occluded: 'fair', 'multiple-objects': 'fair', transparent: 'poor', 'blends-in': 'fair', reflective: 'fair', 'thin-parts': 'fair'},
  photogrammetry: {transparent: 'poor', reflective: 'fair', textureless: 'fair', deformable: 'poor', 'plain-surface': 'fair', 'thin-parts': 'fair', 'cluttered-background': 'fair'},
};
const RANK: Record<AssistSuitability, number> = {good: 0, fair: 1, poor: 2};

/** Tips the gateway adds when the model raised an issue without a tip for it (small models often do). */
const FALLBACK_TIPS: Record<AssistMode, Partial<Record<AssistIssue, string>>> = {
  'single-image': {
    'cut-off': 'Step back so the whole object fits with a small margin.',
    occluded: 'Move your hand and other things away from the object.',
    'multiple-objects': 'Leave only the object you want on the table.',
    'flat-view': 'Shoot from a three-quarter angle, a little above the object.',
    'blends-in': 'Put the object on a background of a contrasting colour.',
    transparent: 'Transparent objects come out wrong; pick a solid object.',
    reflective: 'Use soft, indirect light to cut down reflections.',
    'thin-parts': 'Thin parts may be lost; turn them towards the camera.',
  },
  photogrammetry: {
    reflective: 'Use soft, indirect light; shiny spots confuse matching.',
    transparent: 'Transparent objects fail; pick a solid, matte object.',
    textureless: 'Add texture: lay a patterned cloth or newspaper underneath.',
    'plain-surface': 'Lay a newspaper or patterned cloth under the object.',
    'cluttered-background': 'Clear the area around the object before the next ring.',
    'hard-shadows': 'Avoid direct sun or flash; use soft, even light.',
    'thin-parts': 'Shoot thin parts from closer with extra overlap.',
    deformable: 'Keep the object completely still between photos.',
    'multiple-objects': 'Leave only the object you want in the scene.',
  },
};

/** Defensive parsing + validation against the phone's measurements. */
export function normaliseAssist(content: string, ctx: AssistContext = {mode: 'photogrammetry'}): Omit<AssistResponse, 'model'> {
  const mode = ctx.mode;
  const match = content.match(/\{[\s\S]*\}/);
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(match ? match[0] : content) as Record<string, unknown>;
  } catch {
    raw = {};
  }
  const strings = (v: unknown) =>
    (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map(s => s.trim().replace(/\s+/g, ' '));

  // Issues: only codes allowed for this mode, plus what the phone measured, minus what it ruled out.
  const allowed = new Set<AssistIssue>(ASSIST_ISSUES[mode]);
  const issues = new Set(strings(raw.issues).filter((i): i is AssistIssue => allowed.has(i as AssistIssue)));
  const m = ctx.measured ?? {};
  if (m.cutOff?.length && allowed.has('cut-off')) issues.add('cut-off');
  if (m.cutOff?.length === 0) issues.delete('cut-off');
  if (m.texture === 'low' && allowed.has('textureless')) issues.add('textureless');
  if ((m.objects ?? 0) >= 3) issues.add(mode === 'single-image' ? 'multiple-objects' : 'cluttered-background');
  const issueList = [...issues].slice(0, 4);

  // Tips: deduplicated, short, no contradiction of exact measurements, an answer for each issue.
  const objectWord = typeof raw.objectName === 'string' && raw.objectName.trim() ? raw.objectName.trim().toLowerCase().split(' ').slice(-1)[0]! : 'object';
  const banned = CONTRADICTIONS.filter(c => c.when(ctx)).map(c => c.pattern);
  const seen = new Set<string>();
  const tips: string[] = [];
  for (let tip of strings(raw.tips)) {
    tip = tip.replace(/^[-*•\d.)\s]+/, '').replace(/<\s*object\s*>/gi, objectWord);
    if (!tip) continue;
    tip = tip.length > MAX_TIP_CHARS ? `${tip.slice(0, MAX_TIP_CHARS - 1).replace(/\s+\S*$/, '')}…` : tip;
    const key = tip.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seen.has(key) || banned.some(b => b.test(tip))) continue;
    seen.add(key);
    tips.push(tip);
  }
  for (const issue of issueList) {
    const fallback = FALLBACK_TIPS[mode][issue];
    if (tips.length >= MAX_TIPS) break;
    if (fallback && !tips.some(t => mentions(t, issue))) tips.push(fallback);
  }

  // Suitability: the model's view, never better than its worst issue allows.
  let suitability: AssistSuitability = SUITABILITY.includes(raw.suitability as AssistSuitability) ? (raw.suitability as AssistSuitability) : issueList.length ? 'fair' : 'good';
  for (const issue of issueList) {
    const cap = CAP[mode][issue];
    if (cap && RANK[cap] > RANK[suitability]) suitability = cap;
  }
  if (m.objectFound === false) suitability = 'poor';

  const name = typeof raw.objectName === 'string' ? raw.objectName.trim().replace(/[."]+$/, '') : '';
  const viewAngle = VIEW_ANGLES.includes(raw.viewAngle as AssistViewAngle) ? (raw.viewAngle as AssistViewAngle) : undefined;
  const pgBlockers: AssistIssue[] = ['transparent', 'reflective', 'textureless', 'deformable'];
  return {
    mode,
    objectName: name ? name.charAt(0).toUpperCase() + name.slice(1, 40) : 'Unknown object',
    tags: [...new Set(strings(raw.tags).map(t => t.toLowerCase()))].slice(0, 5),
    ...(mode === 'single-image' && viewAngle ? {viewAngle} : {}),
    issues: issueList,
    suitability,
    tips: tips.slice(0, MAX_TIPS),
    photogrammetryFriendly: mode === 'photogrammetry' ? suitability !== 'poor' : !issueList.some(i => pgBlockers.includes(i)),
    reason: typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 140) : '',
  };
}

const ISSUE_WORDS: Record<AssistIssue, RegExp> = {
  'cut-off': /whole|fit|step back|margin|cut/i,
  occluded: /hand|cover|block|away/i,
  'multiple-objects': /only|other (objects|things)|remove|clear/i,
  'flat-view': /angle|three-quarter|3\/4|above|turn|rotate/i,
  'blends-in': /background|contrast|colou?r/i,
  transparent: /transparent|glass|clear|solid/i,
  reflective: /reflect|shin|gloss|glare|matte|soft.*light|diffuse/i,
  'thin-parts': /thin|wire|string|strap|handle/i,
  textureless: /textur|pattern|newspaper|cloth/i,
  'plain-surface': /surface|newspaper|cloth|pattern|underneath|under the/i,
  'cluttered-background': /clear|background|around|remove|tidy/i,
  'hard-shadows': /shadow|light|sun|flash/i,
  deformable: /still|move|wind|steady/i,
};
const mentions = (tip: string, issue: AssistIssue) => ISSUE_WORDS[issue].test(tip);
