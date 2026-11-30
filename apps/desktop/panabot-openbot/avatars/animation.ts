import {
  autoInk,
  BOT_AVATAR_OVERSCAN,
  BOT_AVATAR_RISE,
  type BotAvatarDrawConfig,
  botAvatarParts,
  type BotAvatarPose,
  botAvatarPresets,
  botAvatarShapes,
  BotAvatarSim,
  type BotAvatarState,
  drawBotAvatarFrame,
  restPose,
  shade,
} from 'bot-avatars';

import { restoreClip, saveClip } from './clipStorage';
import type { avatarLook } from './look';
import { animatedWebp, encodeWebpFrame } from './webp';

type Look = ReturnType<typeof avatarLook>;
type Theme = 'dark' | 'light';

const BODY_SIZE = 48;
const FRAME_SIZE = BODY_SIZE * BOT_AVATAR_OVERSCAN;
const FPS = 20;
const FRAME_MS = 56;
const MAX_CLIPS = 12;
const FRAME_COUNTS = { default: 192, sleeping: 120, working: 120 } satisfies Record<
  BotAvatarState,
  number
>;

interface Clip {
  ready: Promise<string | undefined>;
  references: number;
  url?: string;
}

const clips = new Map<string, Clip>();
const builds = new Set<() => boolean>();
let buildPending = false;

function startBuilding() {
  if (buildPending || !builds.size) return;
  buildPending = true;
  window.setTimeout(() => {
    window.requestIdleCallback(
      () => {
        buildPending = false;
        const next = builds.values().next().value;
        if (next) {
          builds.delete(next);
          if (!next()) builds.add(next);
        }
        startBuilding();
      },
      { timeout: 150 },
    );
  }, 20);
}

function evict(key: string, clip: Clip) {
  clips.delete(key);
  if (clip.url) URL.revokeObjectURL(clip.url);
}

function pruneClips() {
  for (const [key, clip] of clips) {
    if (clips.size <= MAX_CLIPS) return;
    if (!clip.references) evict(key, clip);
  }
}

function configFor(look: Look, theme: Theme): BotAvatarDrawConfig {
  const preset = botAvatarPresets[look.type];
  const color = shade(
    preset.color,
    ((preset.brightness ?? 1) - 1) * 0.35,
    (Math.min(1.5, preset.saturation ?? 1.5) - 1) * 0.5,
  );
  return {
    color,
    dpr: 1,
    face: look.face,
    faceScale: preset.faceScale,
    faceX: preset.faceX,
    faceY: preset.faceY,
    ink: autoInk(color),
    parts: botAvatarParts[look.type]
      ?.split(/(?=M)/)
      .filter(Boolean)
      .map((path) => new Path2D(path)),
    path: new Path2D(botAvatarShapes[look.type]),
    shading: 'fabric',
    still: true,
    theme,
    typeKey: look.type,
    vivid: Math.max(0, (preset.saturation ?? 1.5) - 1.5),
    wear: {
      bowTie: look.bowTie,
      color: '#27272b',
      fabric: true,
      glasses: look.glasses,
      hat: look.hat,
      headphones: look.headphones,
    },
  };
}

function makeSim(seed: number, state: BotAvatarState) {
  const simulation = new BotAvatarSim(seed, state);
  simulation.setJump({ every: 5.5 });
  return simulation;
}

function poseChanged(before: BotAvatarPose, now: BotAvatarPose) {
  return (
    Math.abs(before.yaw - now.yaw) + Math.abs(before.pitch - now.pitch) > 0.14 ||
    Math.abs(before.roll - now.roll) > 0.085 ||
    Math.abs(before.y - now.y) > 3 ||
    Math.abs(before.sx - now.sx) + Math.abs(before.sy - now.sy) > 0.12 ||
    Math.abs(before.lookX - now.lookX) + Math.abs(before.lookY - now.lookY) > 2.7 ||
    Math.abs(before.blinkL - now.blinkL) > 0.2 ||
    Math.abs(before.blinkR - now.blinkR) > 0.2 ||
    Math.abs(before.laugh - now.laugh) > 0.2
  );
}

function generateClip(
  config: BotAvatarDrawConfig,
  seed: number,
  state: BotAvatarState,
  wanted: () => boolean,
) {
  const frames = FRAME_COUNTS[state];
  const surface = document.createElement('canvas');
  surface.width = surface.height = FRAME_SIZE;
  const texture = surface.getContext('2d')!;
  const encoded: { frame: number; image: Promise<ArrayBuffer[]> }[] = [];
  const sim = makeSim(seed, state);
  const rest = restPose(state);
  const { w, ...restNumbers } = rest;
  const poseKeys = Object.keys(restNumbers) as (keyof typeof restNumbers)[];
  let frame = 0;
  let lastPose = rest;

  return new Promise<Blob | undefined>((resolve) => {
    builds.add(() => {
      if (!wanted()) {
        resolve(undefined);
        return true;
      }
      const start = performance.now();
      // Draw lighting once in small idle slices, then use the same pixels for every copy.
      do {
        if (frame) sim.update(FRAME_MS / 1000);
        const blend = Math.min(1, Math.min(frame, frames - 1 - frame) / (FPS * 0.4));
        const pose: BotAvatarPose = { ...restNumbers, w };
        for (const field of poseKeys) pose[field] += (sim.pose[field] - rest[field]) * blend;
        const tick = frame++;
        // Keep the timeline and the fast gestures. Reuse a frame while the change
        // is too small to resolve at avatar size.
        if (tick && tick - encoded.at(-1)!.frame < 6 && !poseChanged(lastPose, pose)) continue;
        lastPose = pose;
        drawBotAvatarFrame(texture, BODY_SIZE, pose, config);
        const image = new Promise<Blob>((resolve, reject) => {
          surface.toBlob(
            (blob) => {
              if (blob) resolve(blob);
              else reject(new Error('Unable to encode a portrait frame.'));
            },
            'image/webp',
            0.88,
          );
        }).then(encodeWebpFrame);
        void image.catch(() => undefined);
        encoded.push({ frame: tick, image });
      } while (frame < frames && performance.now() - start < 10);
      if (frame < frames) return false;
      void Promise.all(
        encoded.map(async ({ frame, image }, index) => ({
          duration: ((encoded[index + 1]?.frame ?? frames) - frame) * FRAME_MS,
          parts: await image,
        })),
      )
        .then((images) => animatedWebp(FRAME_SIZE, images))
        .then(resolve, () => resolve(undefined));
      return true;
    });
    startBuilding();
  });
}

function getClip(key: string, config: BotAvatarDrawConfig, seed: number, state: BotAvatarState) {
  let clip = clips.get(key);
  if (!clip) {
    const entry: Clip = {
      references: 0,
      ready: Promise.resolve().then(async () => {
        const saved = await restoreClip(key).catch(() => undefined);
        if (!entry.references) return;
        const image =
          saved ?? (await generateClip(config, seed, state, () => entry.references > 0));
        if (!image || clips.get(key) !== entry) return;
        entry.url = URL.createObjectURL(image);
        if (!saved) void saveClip(key, image).catch(() => undefined);
        return entry.url;
      }),
    };
    clips.set(key, entry);
    clip = entry;
  }
  clip.references++;
  pruneClips();
  return clip;
}

function seedFor(key: string) {
  let hash = 2166136261;
  for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0) / 0xffffffff;
}

export function playPortrait(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  look: Look,
  state: BotAvatarState,
  theme: Theme,
  staticOnly: boolean,
) {
  const context = canvas.getContext('2d')!;
  canvas.width = canvas.height = FRAME_SIZE;
  const config = configFor(look, theme);
  const key = JSON.stringify([look, state, theme]);
  const seed = seedFor(key);
  const surface = canvas.closest('.agent-avatar') ?? canvas;
  let live: BotAvatarSim | undefined;
  let liveUntil = 0;
  let pointer: { x: number; y: number } | undefined;
  let timer: number | undefined;
  let clipReady = false;
  let disposed = false;

  const show = (mode: 'still' | 'loading' | 'clip' | 'tracking') => {
    canvas.dataset.avatarPlayback = mode;
    // Opacity preserves layout, so cursor targets and avatar overscan never shift.
    canvas.style.opacity = mode === 'clip' ? '0' : '1';
    image.style.opacity = mode === 'clip' ? '1' : '0';
  };
  const drawStill = () => drawBotAvatarFrame(context, BODY_SIZE, restPose(state), config);
  drawStill();
  show(staticOnly ? 'still' : 'loading');
  if (staticOnly) return () => undefined;

  const clip = getClip(key, config, seed, state);
  void clip.ready
    .then(async (url) => {
      if (!url || disposed) return;
      image.src = url;
      await image.decode();
      if (disposed) return;
      clipReady = true;
      if (!live) show('clip');
    })
    .catch(() => undefined);

  const tick = () => {
    const now = performance.now();
    if (now >= liveUntil) {
      window.clearInterval(timer);
      timer = undefined;
      live = undefined;
      if (clipReady) show('clip');
      else {
        drawStill();
        show('loading');
      }
      return;
    }
    const bounds = surface.getBoundingClientRect();
    const x = pointer ? (pointer.x - bounds.x - bounds.width / 2) / bounds.width : 0;
    const y = pointer
      ? (pointer.y - bounds.y - bounds.height * (0.5 + BOT_AVATAR_RISE)) / bounds.height
      : 0;
    live!.setPointer(x, y, pointer ? 1 : 0);
    live!.update(1 / FPS);
    drawBotAvatarFrame(context, BODY_SIZE, live!.pose, config);
  };
  const react = (duration: number, jump = false) => {
    liveUntil = Math.max(liveUntil, performance.now() + duration);
    live ??= makeSim(seed, state);
    if (jump) live.poke();
    if (timer === undefined) {
      show('tracking');
      tick();
      timer = window.setInterval(tick, 1000 / FPS);
    }
  };
  const aim = (event: Event) => {
    if (!(event instanceof PointerEvent)) return;
    pointer = { x: event.clientX, y: event.clientY };
    react(650);
  };
  const release = () => {
    pointer = undefined;
  };
  const jump = () => react(1300, true);
  const row = surface.closest('.agent-row');
  const focus = () => {
    if (row?.matches(':focus-visible')) jump();
  };
  surface.addEventListener('pointerenter', aim);
  surface.addEventListener('pointermove', aim);
  surface.addEventListener('pointerleave', release);
  surface.addEventListener('click', jump);
  row?.addEventListener('focus', focus);

  return () => {
    disposed = true;
    surface.removeEventListener('pointerenter', aim);
    surface.removeEventListener('pointermove', aim);
    surface.removeEventListener('pointerleave', release);
    surface.removeEventListener('click', jump);
    row?.removeEventListener('focus', focus);
    window.clearInterval(timer);
    image.removeAttribute('src');
    clip.references--;
    if (!clip.references && !clip.url) evict(key, clip);
    else {
      clips.delete(key);
      clips.set(key, clip);
      pruneClips();
    }
  };
}
