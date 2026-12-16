/**
 * Default canvases ("presets").
 *
 * Six ready-made character days ship with ModelDeck: one base portrait
 * node, five scene stills anchored to that single portrait (anchor, never
 * chain — chained outputs drift), and one video node animated from a
 * still. The same face and the same dress hold across every node in a
 * canvas; only location, atmosphere, time of day and pose change.
 *
 * Presets are seeded per user (on boot for existing accounts, at register
 * for new ones) and are ordinary canvases afterwards: edit them freely,
 * seeding never overwrites a user's canvas (matched by `seedKey`).
 */

import type { Canvas, CanvasNode, CanvasStore } from "./canvases.js";

export interface CanvasPreset {
  seedKey: string;
  name: string;
  nodes: CanvasNode[];
}

interface PresetSpec {
  seedKey: string;
  name: string;
  /** Invariant identity facts, named in every prompt. */
  identity: string;
  /** The one outfit for the whole canvas. */
  dress: string;
  /** Base-portrait scene. */
  baseScene: string;
  /** Five downstream scenes (location/time/pose changes only). */
  scenes: string[];
  /** Index into scenes whose still the video node animates. */
  videoFrom: number;
  videoPrompt: string;
}

const BASE_MODEL = "hiapi-nano-3";
const EDIT_MODEL = "hiapi-nano-3-edit";
const VIDEO_MODEL = "hiapi-grok-1-5";

/**
 * Short lock line for downstream stills. The reference image already shows
 * the face, hair and body — re-describing them in words only invites drift
 * (the model matches words instead of the image). What changes per node —
 * dress (unless carried by the base still), pose, place, light — is all
 * the prompt needs to add.
 */
const lockPrefix = (spec: PresetSpec): string =>
  `Keep the exact same woman from the reference image: identical face and body. Wearing ${spec.dress}.`;

const stillNode = (
  id: string,
  x: number,
  y: number,
  prompt: string,
  sourceNodeIds: string[] = [],
): CanvasNode => ({
  id,
  kind: "image",
  x,
  y,
  data: {
    model: EDIT_MODEL,
    prompt,
    aspect: "3:4",
    quality: "2K",
    sourceNodeIds,
    status: "idle",
    error: null,
  },
});

const buildPreset = (spec: PresetSpec): CanvasPreset => {
  const baseId = `${spec.seedKey}-base`;
  const nodes: CanvasNode[] = [
    {
      id: baseId,
      kind: "image",
      x: 40,
      y: 560,
      data: {
        model: BASE_MODEL,
        prompt: `Editorial portrait of a ${spec.identity}, wearing ${spec.dress}. ${spec.baseScene}. 85mm f/1.8 lens, soft natural light, clean background, photorealistic, true-to-life skin texture`,
        aspect: "3:4",
        quality: "2K",
        sourceNodeIds: [],
        status: "idle",
        error: null,
      },
    },
  ];
  spec.scenes.forEach((scene, i) => {
    nodes.push(
      stillNode(`${spec.seedKey}-s${i + 1}`, 400 + i * 300, 140, `${lockPrefix(spec)} ${scene} Photorealistic, natural skin texture.`, [
        baseId,
      ]),
    );
  });
  const videoSource = `${spec.seedKey}-s${spec.videoFrom + 1}`;
  nodes.push({
    id: `${spec.seedKey}-v1`,
    kind: "video",
    x: 400 + (spec.videoFrom + 1) * 300,
    y: 760,
    data: {
      model: VIDEO_MODEL,
      prompt: spec.videoPrompt,
      aspect: "9:16",
      quality: "480p",
      duration: "5",
      sourceNodeIds: [videoSource],
      status: "idle",
      error: null,
    },
  });
  return { seedKey: spec.seedKey, name: spec.name, nodes };
};

const SPECS: PresetSpec[] = [
  {
    seedKey: "gym-consistency",
    name: "Gym Day Consistency",
    identity:
      "28-year-old athletic woman, sun-kissed tan skin, strong jawline, dark brown eyes, black hair in a high tight ponytail, small silver stud earrings, light freckles across her nose",
    dress:
      "black seamless high-waist leggings and a matching black sports bra, white training sneakers and black fingerless gym gloves",
    baseScene:
      "Standing in a bright modern gym holding a water bottle, confident relaxed smile, mirrors and racks softly behind her",
    scenes: [
      "Full-body photo running on a treadmill, mid-stride, focused expression, bright morning gym light, sports machines in soft focus behind her.",
      "Standing with dumbbells doing controlled bicep curls, large gym mirrors behind her reflecting the room, determined expression.",
      "Seated at a cable row machine pulling the handle towards her waist, strong posture, focused face, gym equipment softly blurred behind.",
      "Standing at a squat rack preparing to lift, barbell resting on her shoulders, confident stance, chalk dust in the light.",
      "Full-body photo sitting on a yoga mat stretching one leg open, relaxed cooldown smile, foam roller and water bottle beside her.",
    ],
    videoFrom: 1,
    videoPrompt:
      "She slowly curls the dumbbells up and down with controlled motion, subtle breathing, ponytail swaying slightly, gym mirrors softly blurred behind, photorealistic, natural handheld camera",
  },
  {
    seedKey: "day-in-her-life",
    name: "A Day in Her Life",
    identity:
      "25-year-old woman, warm olive skin, oval face, small beauty mark just below her left eye, deep brown almond eyes, shoulder-length dark brown wavy hair with a centre part and subtle caramel balayage, tiny gold hoop earrings and a thin layered gold necklace",
    dress: "a cream knit sweater, beige wide-leg trousers and white minimalist sneakers",
    baseScene:
      "Standing by a sunlit apartment window holding a coffee cup, gentle morning smile, soft golden light",
    scenes: [
      "Full-body photo on her apartment balcony at sunrise, holding a coffee cup, warm first light, city waking below, peaceful mood.",
      "Candid photo at a bright co-working desk with a laptop, laughing softly at something off-camera, midday window light.",
      "Walking through a sunny flower market holding a small bouquet, tote bag on her arm, colour stalls behind her, relaxed smile.",
      "Golden-hour street-style photo crossing a city crosswalk, warm backlight, hair moving in the breeze, cinematic candid mood.",
      "Night photo on a rooftop café under string lights holding a cappuccino, city lights behind her, cosy evening atmosphere, soft smile.",
    ],
    videoFrom: 4,
    videoPrompt:
      "She lifts her cappuccino and takes a gentle sip, then lowers it with a soft smile; warm rooftop string lights twinkle behind her, subtle natural motion, cinematic handheld camera",
  },
  {
    seedKey: "morning-jog",
    name: "Morning Jog",
    identity:
      "26-year-old fit woman, medium wheatish skin, fresh no-makeup look, dark brown eyes, black hair in a high ponytail, small nose stud and black wireless earbuds",
    dress:
      "teal running leggings with a matching teal zip-up running jacket, white running shoes and a white cap worn forwards",
    baseScene:
      "Standing on a park jogging path at sunrise holding a water bottle, ready to run, energised smile, mist over the grass",
    scenes: [
      "Full-body photo stretching her arms overhead on the jogging path at dawn, pink-orange sky through the trees.",
      "Jogging towards the camera on a tree-lined path, legs in motion with slight blur, morning sun filtering through leaves, focused happy expression.",
      "Crouching down tying her shoelace on the path, cap shading her eyes, early golden light on the pavement.",
      "Sitting on a park bench after the run with a towel around her neck drinking water, cool blue morning shade, satisfied tired smile.",
      "Sprint finish with arms pumping near the park gate, sunrise flare behind her, powerful joyful expression.",
    ],
    videoFrom: 1,
    videoPrompt:
      "She jogs steadily towards the camera along the tree-lined path, ponytail bouncing, morning light through the leaves, photorealistic tracking shot",
  },
  {
    seedKey: "office-day",
    name: "Office Day",
    identity:
      "27-year-old professional woman, fair-medium skin, refined features, dark brown eyes, black hair in a neat low bun, small pearl stud earrings, minimal natural makeup",
    dress:
      "a charcoal tailored blazer over a white blouse, matching charcoal pencil skirt, black low heels and a slim leather tote bag",
    baseScene:
      "Standing in a bright modern office lobby holding a folder, confident polite smile, glass walls behind her",
    scenes: [
      "Candid photo working at a desk with a laptop, focused thoughtful expression, bright office window light, notebook and coffee beside her.",
      "Presenting at a whiteboard in a meeting room, colleagues softly blurred in the foreground, confident speaking gesture.",
      "Walking confidently down a bright office corridor carrying her tote bag, mid-stride, glass meeting rooms behind her.",
      "Coffee break by a tall office window holding a cup, relaxed smile looking out over the city.",
      "End-of-day photo packing a laptop into her tote at her desk, warm evening office lights, tired satisfied smile.",
    ],
    videoFrom: 2,
    videoPrompt:
      "She walks confidently down the office corridor carrying her tote bag, blazer moving naturally with her stride, colleagues softly blurred in the background, steady tracking shot",
  },
  {
    seedKey: "night-out",
    name: "Night Out",
    identity:
      "24-year-old glamorous woman, warm golden skin, arched brows, smoky eye makeup, nude glossy lips, long dark brown glossy waves swept over one shoulder, small diamond stud earrings",
    dress:
      "a red satin slip dress with thin straps, strappy black high heels and a small black clutch bag",
    baseScene:
      "Standing under warm lounge lights holding a cocktail glass, glamorous confident smile, softly lit bar behind her",
    scenes: [
      "Full-body night photo posing on a neon-lit city street, wet pavement reflections, dress shimmering under coloured signs.",
      "Sitting elegantly on a bar stool in a cocktail lounge holding a drink, warm amber lights behind the bar, playful smile.",
      "Laughing candidly at a rooftop party under string lights, city skyline glowing behind her, holding her clutch.",
      "Arriving at a stylish club entrance at night, stepping out onto the pavement, streetlights catching the satin dress, excited smile.",
      "Mid-dance on a warmly lit dance floor, joyful candid moment, dress flowing with the movement, soft motion in her hair.",
    ],
    videoFrom: 1,
    videoPrompt:
      "She raises her cocktail glass slightly and smiles at the camera with a subtle head tilt, satin dress shimmering under warm lounge lights, cinematic slow motion",
  },
  {
    seedKey: "beach-day",
    name: "Beach Day",
    identity:
      "25-year-old woman, sun-kissed golden skin, natural freckles, relaxed smile, long wavy light-brown hair with sun highlights, small shell earrings",
    dress:
      "a white flowy sundress and simple sandals, a straw sun hat in her hand and a woven beach tote on her arm",
    baseScene:
      "Standing on white sand holding her straw hat, turquoise sea behind her, bright midday sun, laughing at the camera",
    scenes: [
      "Walking barefoot along the shoreline with small waves washing the sand, sundress flowing in the sea breeze, looking back over her shoulder smiling.",
      "Sitting under palm tree shade on the sand reading a book, hat resting beside her, dappled sunlight through leaves.",
      "Sitting at a beach café table holding a fresh coconut drink with a straw, ocean behind her, relaxed holiday smile.",
      "Standing on wet sand at sunset, golden sky reflecting on the shoreline, hat in hand, serene happy expression.",
      "Sitting cross-legged on a beach towel laughing candidly, sunglasses pushed up on her head, tote bag and sandals beside her.",
    ],
    videoFrom: 0,
    videoPrompt:
      "She walks slowly along the shoreline, sundress flowing in the sea breeze, gentle waves washing over the sand, golden sunlight, dreamy tracking shot",
  },
];

export const DEFAULT_CANVAS_PRESETS: CanvasPreset[] = SPECS.map(buildPreset);

/** Test/dev accounts get no seeded canvases; real accounts always do. */
export const isSeedableEmail = (email: string): boolean =>
  !/(@modeldeck\.test|@example\.com|^smoke-|^flow-)/i.test(email.trim());

/** Create any missing preset canvases for the given users (idempotent). */
export const seedCanvasesForUsers = (
  store: CanvasStore,
  userIds: string[],
): Canvas[] =>
  userIds.flatMap((userId) =>
    DEFAULT_CANVAS_PRESETS.map((preset) =>
      store.seedDefault(userId, preset),
    ).filter((canvas): canvas is Canvas => Boolean(canvas)),
  );
