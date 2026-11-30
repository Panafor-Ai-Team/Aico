import { type CSSProperties, Fragment, type ReactNode, useEffect, useId, useRef } from 'react';

/**
 * Extra accessories for a bot, on top of the ones the bot-avatars package
 * draws itself (hats, glasses, headphones, bow tie).
 *
 * The package paints each avatar on a canvas, so these are SVG layers laid
 * over and under it instead. Each one floats around the bot, sits behind
 * it or rests beneath it, rather than being fixed to the head, so it reads
 * correctly while the bot hops, turns and flips.
 *
 * Everything is drawn in the avatar's own 100 x 100 body box and scales
 * with it. Coordinates outside 0-100 sit outside the body.
 */

export type ExtraId =
  | 'halo'
  | 'wings'
  | 'aura'
  | 'shadow'
  | 'sparkles'
  | 'hearts'
  | 'notes'
  | 'zzz'
  | 'bolts'
  | 'orbit'
  | 'thought'
  | 'nameplate';

export const EXTRAS: { id: ExtraId; label: string }[] = [
  { id: 'halo', label: 'Halo' },
  { id: 'wings', label: 'Wings' },
  { id: 'aura', label: 'Aura' },
  { id: 'shadow', label: 'Shadow' },
  { id: 'sparkles', label: 'Sparkles' },
  { id: 'hearts', label: 'Hearts' },
  { id: 'notes', label: 'Music' },
  { id: 'zzz', label: 'Zzz' },
  { id: 'bolts', label: 'Zaps' },
  { id: 'orbit', label: 'Orbit' },
  { id: 'thought', label: 'Thinking' },
  { id: 'nameplate', label: 'Name tag' },
];

/** Drawn under the bot; everything else is drawn over it. */
const BEHIND = new Set<ExtraId>(['aura', 'shadow', 'wings']);

/** How far each hat lifts the halo, so it floats clear of it. */
const HAT_LIFT: Record<string, number> = { none: 0, beret: 7, beanie: 11, party: 22, crown: 12 };

/** Staggers the loop of one element: read by `animation` in bots.css. */
const delay = (seconds: number) => ({ '--d': `${seconds}s` }) as CSSProperties;

/* ── Shapes ────────────────────────────────────────────────── */

const SPARKLE =
  'M0 -6C0.8 -2.2 2.2 -0.8 6 0C2.2 0.8 0.8 2.2 0 6C-0.8 2.2 -2.2 0.8 -6 0C-2.2 -0.8 -0.8 -2.2 0 -6Z';
const HEART = 'M0 4.5C-7 -0.5 -5 -7 0 -3.5C5 -7 7 -0.5 0 4.5Z';
const BOLT = 'M2 -8L-3.2 1L0.4 1L-2.2 8L4 -2L0.4 -2Z';
const ORBIT_PATH = 'M-8 48a58 17 0 1 0 116 0a58 17 0 1 0 -116 0';

/** x, y, scale, delay */
const SPARKLES: [number, number, number, number][] = [
  [-8, 16, 1, 0],
  [108, 22, 1.25, 0.5],
  [104, 74, 0.9, 1.1],
  [-6, 66, 1.1, 1.6],
  [50, -16, 0.8, 0.9],
];

/** x, y, delay */
const HEARTS: [number, number, number][] = [
  [80, 10, 0],
  [93, 20, 1.1],
  [68, 2, 2.1],
];

/** x, y, delay, side-to-side lean */
const NOTES: [number, number, number][] = [
  [-4, 30, 0],
  [106, 40, 1.2],
  [-10, 6, 2.3],
];

/** x, y, size, delay */
const ZEDS: [number, number, number, number][] = [
  [72, 8, 9, 0],
  [82, -6, 12, 0.9],
  [93, -21, 15, 1.8],
];

/** x, y, tilt, scale, delay */
const BOLTS: [number, number, number, number, number][] = [
  [0, 24, -18, 1.1, 0],
  [101, 38, 16, 1.3, 0.55],
  [96, 80, -10, 0.95, 1.05],
  [3, 76, 14, 1, 1.4],
];

/** Rotation, length and width of each feather, back to front. */
const FEATHERS: [number, number, number][] = [
  [-64, 19, 6.4],
  [-42, 22, 6.8],
  [-20, 21, 6.6],
  [0, 17, 6],
];

/* ── One accessory ─────────────────────────────────────────── */

function Wing({ mirrored }: { mirrored?: boolean }) {
  return (
    <g transform={mirrored ? 'translate(14 54) scale(-1 1)' : 'translate(86 54)'}>
      <g className="bx-flap">
        {FEATHERS.map(([turn, length, width]) => (
          <ellipse
            cx={length * 0.9}
            cy={0}
            key={turn}
            rx={length}
            ry={width}
            transform={`rotate(${turn})`}
          />
        ))}
      </g>
    </g>
  );
}

function renderExtra(id: ExtraId, color: string, layerId: string, lift: number): ReactNode {
  switch (id) {
    case 'aura': {
      return (
        <>
          <defs>
            <radialGradient id={`${layerId}-aura`}>
              <stop offset="0" stopColor={color} stopOpacity="0.55" />
              <stop offset="0.6" stopColor={color} stopOpacity="0.18" />
              <stop offset="1" stopColor={color} stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle className="bx-pulse" cx="50" cy="50" fill={`url(#${layerId}-aura)`} r="68" />
        </>
      );
    }

    case 'shadow': {
      return (
        <ellipse
          cx="50"
          cy="97"
          fill="#000"
          opacity="0.55"
          rx="34"
          ry="5"
          style={{ filter: 'blur(2.2px)' }}
        />
      );
    }

    case 'wings': {
      return (
        <g className="bx-edge" fill="#f6f6fb" stroke="rgba(20,20,30,0.14)" strokeWidth="0.6">
          <Wing mirrored />
          <Wing />
        </g>
      );
    }

    case 'halo': {
      return (
        <g className="bx-bob" style={{ filter: 'drop-shadow(0 0 3px rgba(255, 214, 90, 0.8))' }}>
          <ellipse
            cx="50"
            cy={-7 - lift}
            fill="none"
            rx="21"
            ry="5.8"
            stroke="#ffd85a"
            strokeWidth="3.4"
          />
          <ellipse
            cx="50"
            cy={-8.2 - lift}
            fill="none"
            opacity="0.8"
            rx="21"
            ry="5.8"
            stroke="#fff3bf"
            strokeWidth="1"
          />
        </g>
      );
    }

    case 'sparkles': {
      return SPARKLES.map(([x, y, scale, d], i) => (
        <g className="bx-edge" key={i} transform={`translate(${x} ${y}) scale(${scale})`}>
          <path
            className="bx-twinkle"
            d={SPARKLE}
            fill={i % 2 ? color : '#ffffff'}
            style={delay(d)}
          />
        </g>
      ));
    }

    case 'hearts': {
      return HEARTS.map(([x, y, d]) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <path className="bx-rise" d={HEART} fill="#ff6f91" style={delay(d)} />
        </g>
      ));
    }

    case 'notes': {
      return NOTES.map(([x, y, d]) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <g className="bx-rise" style={delay(d)}>
            <ellipse cx="0" cy="0" fill={color} rx="3.4" ry="2.5" transform="rotate(-22)" />
            <path
              d="M3 -1V-12C3 -8.6 9 -9.6 8.4 -5"
              fill="none"
              stroke={color}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.7"
            />
          </g>
        </g>
      ));
    }

    case 'zzz': {
      return ZEDS.map(([x, y, size, d]) => (
        <text
          className="bx-rise"
          fill="#cfd6ff"
          fontFamily="Inter, system-ui, sans-serif"
          fontSize={size}
          fontWeight={700}
          key={x}
          style={delay(d)}
          x={x}
          y={y}
        >
          Z
        </text>
      ));
    }

    case 'bolts': {
      return BOLTS.map(([x, y, tilt, scale, d]) => (
        <g key={`${x}-${y}`} transform={`translate(${x} ${y}) rotate(${tilt}) scale(${scale})`}>
          <path
            className="bx-zap"
            d={BOLT}
            fill="#ffd23f"
            stroke="#ff9f1c"
            strokeLinejoin="round"
            strokeWidth="0.8"
            style={delay(d)}
          />
        </g>
      ));
    }

    case 'orbit': {
      return (
        <>
          <path
            d={ORBIT_PATH}
            fill="none"
            stroke={color}
            strokeDasharray="1.5 3.2"
            strokeOpacity="0.3"
            strokeWidth="0.9"
          />
          <g>
            <ellipse
              cx="0"
              cy="0"
              fill="none"
              rx="8.2"
              ry="2.3"
              stroke="#ffffff"
              strokeOpacity="0.8"
              strokeWidth="1"
              transform="rotate(-18)"
            />
            <circle fill={color} r="4.4" />
            <circle cx="-1.4" cy="-1.5" fill="#ffffff" opacity="0.55" r="1.4" />
            <animateMotion dur="6s" path={ORBIT_PATH} repeatCount="indefinite" rotate="0" />
          </g>
        </>
      );
    }

    case 'thought': {
      return (
        <g className="bx-bob bx-edge" fill="#f5f5f8">
          <rect height="22" rx="11" width="42" x="64" y="-30" />
          <circle cx="62" cy="-3" r="3.4" />
          <circle cx="56" cy="4" r="2" />
          {[78, 85, 92].map((x, i) => (
            <circle
              className="bx-dot"
              cx={x}
              cy="-19"
              fill="#3a3a46"
              key={x}
              r="2.3"
              style={delay(i * 0.22)}
            />
          ))}
        </g>
      );
    }

    case 'nameplate': {
      return null;
    } // an HTML chip, not SVG: see ExtrasLayer
  }
}

/* ── A layer of them ───────────────────────────────────────── */

interface ExtrasLayerProps {
  /** The bot's body colour, which some extras borrow. */
  color: string;
  extras: ExtraId[];
  /** The hat being worn, which the halo floats above. */
  hat: string;
  layer: 'behind' | 'front';
  name: string;
  paused: boolean;
}

/** One SVG over or under the avatar, holding that side's extras. */
export function ExtrasLayer({ layer, extras, color, name, paused, hat }: ExtrasLayerProps) {
  const svg = useRef<SVGSVGElement>(null);
  const layerId = useId().replaceAll(/[^a-z0-9]/gi, '');
  const mine = extras.filter((id) => id !== 'nameplate' && BEHIND.has(id) === (layer === 'behind'));
  const showName = layer === 'front' && extras.includes('nameplate');

  // The orbit is animated by SMIL, which CSS cannot pause or switch off, so
  // hold the whole SVG timeline still for Pause and for reduced motion.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const still = paused || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still) el.pauseAnimations();
    else el.unpauseAnimations();
  }, [paused, mine.length]);

  return (
    <>
      {mine.length > 0 ? (
        <svg
          aria-hidden="true"
          className={`bx-layer bx-${layer}${paused ? ' bx-paused' : ''}`}
          ref={svg}
          viewBox="0 0 100 100"
        >
          {mine.map((id) => (
            <Fragment key={id}>{renderExtra(id, color, layerId, HAT_LIFT[hat] ?? 0)}</Fragment>
          ))}
        </svg>
      ) : null}
      {showName ? <span className="bx-name">{name}</span> : null}
    </>
  );
}
