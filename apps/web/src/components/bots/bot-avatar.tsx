// A bot's face: one of the generated shapes in the bot's color, with two eyes.
//
// At rest a bot leans a little and glances up to one side; when you point at
// it (hovering the avatar or any `.group` around it, or `looking`) it turns to
// face you with a small spring. Its `mood` (lib/bot-mood) moves it a little
// on top of that: a bob while it works, a hop when it waits for you, a blink
// when idle, slow breathing asleep. The motion is CSS (`.bot-face` in
// globals.css) on plain HTML boxes — body and eyes are stacked SVGs inside
// spans — because WebKit (the desktop app's webview) does not reliably animate
// CSS transforms on SVG <g> elements.

import type { BotMood } from "@/lib/bot-mood";
import { BOT_SHAPE_PATHS, BOT_SHAPE_TILT, isBotShape, type BotShape } from "@/lib/bot-shapes";
import { cn } from "@/lib/utils";

const EYE = "#18181b";

export function BotAvatar({
  shape,
  color,
  size = 36,
  sleeping = false,
  mood,
  looking = false,
  className,
}: {
  shape: BotShape | string;
  color: string;
  size?: number;
  /** Eyes shut and still: the same as `mood="sleeping"`. */
  sleeping?: boolean;
  /** What it is doing now; none: a still face. */
  mood?: BotMood;
  /** Face forward regardless of hover (e.g. the selected bot). */
  looking?: boolean;
  className?: string;
}) {
  const s: BotShape = isBotShape(shape) ? shape : "blob";
  const tilt = BOT_SHAPE_TILT[s] ?? 0;
  const shown = sleeping ? "sleeping" : mood;
  const asleep = shown === "sleeping";
  // Faces side by side do not blink or hop in step: each starts at its own point of the loop.
  const delay = `${-((hash(shape + color) % 4000) / 1000)}s`;
  return (
    <span
      className={cn("bot-face relative inline-block shrink-0", className)}
      style={{ width: size, height: size, ["--bot-delay" as string]: delay }}
      data-looking={looking ? "" : undefined}
      data-mood={shown}
      aria-hidden
    >
      <span className="bot-motion absolute inset-0 block">
      <span className="bot-body absolute inset-0 block">
        <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full overflow-visible">
          <g transform={tilt ? `rotate(${tilt} 50 50)` : undefined}>
            <path d={BOT_SHAPE_PATHS[s]} fill={color} />
          </g>
        </svg>
        <span className="bot-eyes absolute inset-0 block">
        <span className="bot-glance absolute inset-0 block">
        <svg viewBox="0 0 100 100" className="bot-blink absolute inset-0 h-full w-full overflow-visible">
          {asleep ? (
            <g stroke={EYE} strokeWidth={4} strokeLinecap="round" fill="none">
              <path d="M36 50 q5 4 10 0" />
              <path d="M54 50 q5 4 10 0" />
            </g>
          ) : shown === "error" ? (
            <g fill={EYE}>
              <rect x={38.5} y={46} width={7} height={7} rx={3.5} />
              <rect x={54.5} y={46} width={7} height={7} rx={3.5} />
            </g>
          ) : (
            <g fill={EYE}>
              <rect x={38.5} y={38} width={7} height={15} rx={3.5} />
              <rect x={54.5} y={38} width={7} height={15} rx={3.5} />
              <circle cx={42} cy={41.5} r={1.6} fill="#fff" opacity={0.85} />
              <circle cx={58} cy={41.5} r={1.6} fill="#fff" opacity={0.85} />
            </g>
          )}
        </svg>
        </span>
        </span>
      </span>
      </span>
    </span>
  );
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}
