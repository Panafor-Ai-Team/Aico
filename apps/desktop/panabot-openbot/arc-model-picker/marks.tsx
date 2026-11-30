// Adapted from the supplied Arc UI Pro model picker. Arc Pro licensed: https://uiarc.dev/license
import { type SVGProps, useId } from 'react';
import { siClaude, siDeepseek, siGooglegemini, siMeta, siQwen } from 'simple-icons';

export interface MarkProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  /** Mark id: claude, openai, gemini, grok, mistral, deepseek, meta, qwen or dot. */
  name: string;
}

const mono: Record<string, { d: string; viewBox: string }> = {
  openai: {
    d: 'M22.282 9.821a6 6 0 0 0-.516-4.91a6.05 6.05 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a6 6 0 0 0-3.998 2.9a6.05 6.05 0 0 0 .743 7.097a5.98 5.98 0 0 0 .51 4.911a6.05 6.05 0 0 0 6.515 2.9A6 6 0 0 0 13.26 24a6.06 6.06 0 0 0 5.772-4.206a6 6 0 0 0 3.997-2.9a6.06 6.06 0 0 0-.747-7.073M13.26 22.43a4.48 4.48 0 0 1-2.876-1.04l.141-.081l4.779-2.758a.8.8 0 0 0 .392-.681v-6.737l2.02 1.168a.07.07 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494M3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085l4.783 2.759a.77.77 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646M2.34 7.896a4.5 4.5 0 0 1 2.366-1.973V11.6a.77.77 0 0 0 .388.677l5.815 3.354l-2.02 1.168a.08.08 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.08.08 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667m2.01-3.023l-.141-.085l-4.774-2.782a.78.78 0 0 0-.785 0L9.409 9.23V6.897a.07.07 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.8.8 0 0 0-.393.681zm1.097-2.365l2.602-1.5l2.607 1.5v2.999l-2.597 1.5l-2.607-1.5Z',
    viewBox: '0 0 24 24',
  },
  grok: {
    d: 'M63.83 56.843c27.469-27.48 67.635-34.865 101.712-21.87l2.314.917c7.645 2.844 14.309 6.89 19.507 10.651l-28.857 13.342c-26.869-11.286-57.649-3.609-76.435 15.2c-25.405 25.414-30.539 69.484-.764 97.96L0 245.764c4.296-5.923 9.457-11.573 14.75-17.178l5.815-6.13l2.608-2.774c15.53-16.655 28.81-33.77 20.496-56.709l-.766-1.98c-14.592-35.497-6.094-77.096 20.928-104.15m156.956-21.587L256 0l-10.128 14.069c-21.094 29.716-30.456 48.424-21.11 88.659l-.065-.065c7.23 30.728-.503 64.803-25.472 89.802c-31.478 31.538-81.852 38.558-123.336 10.17l28.923-13.407c26.476 10.41 55.442 5.839 76.26-15.003c20.818-20.844 25.493-51.2 15.03-76.462c-1.989-4.79-7.952-5.992-12.125-2.909L98.87 157.755L220.786 35.147z',
    viewBox: '0 0 256 246',
  },
};

const tinted: Record<string, { d: string; color: string }> = {
  deepseek: { d: siDeepseek.path, color: '#4D6BFE' },
  meta: { d: siMeta.path, color: '#0467DF' },
  qwen: { d: siQwen.path, color: '#6950EF' },
};

/** The mark a model shows: its own, or its provider's. */
export function markName(model: { mark?: string }, provider?: { mark: string }) {
  return model.mark ?? provider?.mark ?? 'dot';
}

function Gemini(props: SVGProps<SVGSVGElement>) {
  const gradientId = useId().replaceAll(/[^\w-]/g, '');
  const d = siGooglegemini.path;
  return (
    <svg viewBox="0 0 24 24" {...props}>
      <defs>
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={`${gradientId}g`}
          x1="7"
          x2="11"
          y1="15.5"
          y2="12"
        >
          <stop stopColor="#08B962" />
          <stop offset="1" stopColor="#08B962" stopOpacity="0" />
        </linearGradient>
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={`${gradientId}r`}
          x1="8"
          x2="11.5"
          y1="5.5"
          y2="11"
        >
          <stop stopColor="#F94543" />
          <stop offset="1" stopColor="#F94543" stopOpacity="0" />
        </linearGradient>
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={`${gradientId}y`}
          x1="3.5"
          x2="17.5"
          y1="13.5"
          y2="12"
        >
          <stop stopColor="#FABC12" />
          <stop offset=".46" stopColor="#FABC12" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={d} fill="#3186FF" />
      <path d={d} fill={`url(#${gradientId}g)`} />
      <path d={d} fill={`url(#${gradientId}r)`} />
      <path d={d} fill={`url(#${gradientId}y)`} />
    </svg>
  );
}

/** Mistral's block M, drawn cell by cell. */
function Mistral(props: SVGProps<SVGSVGElement>) {
  const rows: { y: number; cols: number[]; fill: string }[] = [
    { y: 0, cols: [0, 4], fill: '#FFD800' },
    { y: 1, cols: [0, 1, 3, 4], fill: '#FF8105' },
    { y: 2, cols: [0, 1, 2, 3, 4], fill: '#FF5000' },
    { y: 3, cols: [0, 2, 4], fill: '#FF5000' },
    { y: 4, cols: [0, 2, 4], fill: '#E10500' },
    { y: 5, cols: [0, 2, 4], fill: '#E10500' },
  ];
  return (
    <svg viewBox="0 0 24 24" {...props}>
      {rows.map((row) =>
        row.cols.map((col) => (
          <rect
            fill={row.fill}
            height={4}
            key={`${row.y}-${col}`}
            width={4}
            x={2 + col * 4}
            y={row.y * 4}
          />
        )),
      )}
    </svg>
  );
}

function Dot(props: SVGProps<SVGSVGElement>) {
  return (
    <svg fill="currentColor" viewBox="0 0 24 24" {...props}>
      <circle cx="12" cy="12" r="5" />
    </svg>
  );
}

/** A brand mark, decorative next to a model name. Sized by its parent. */
export function Mark({ name, ...rest }: MarkProps) {
  if (name === 'claude') {
    return (
      <svg fill="currentColor" style={{ color: '#D97757' }} viewBox="0 0 24 24" {...rest}>
        <path d={siClaude.path} />
      </svg>
    );
  }
  if (name === 'gemini') return <Gemini {...rest} />;
  if (name === 'mistral') return <Mistral {...rest} />;
  if (mono[name]) {
    return (
      <svg fill="currentColor" viewBox={mono[name].viewBox} {...rest}>
        <path d={mono[name].d} />
      </svg>
    );
  }
  if (tinted[name]) {
    return (
      <svg fill="currentColor" style={{ color: tinted[name].color }} viewBox="0 0 24 24" {...rest}>
        <path d={tinted[name].d} />
      </svg>
    );
  }
  return <Dot {...rest} />;
}
