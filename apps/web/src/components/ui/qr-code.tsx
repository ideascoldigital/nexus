"use client";

// A QR code as an SVG, drawn by lib/qr (no dependency). Always dark on white
// with its quiet zone, whatever the theme: phone cameras read that best.

import { useMemo } from "react";

import { encodeQr, qrSvgPath, type Ecl } from "@/lib/qr";
import { cn } from "@/lib/utils";

export function QrCode({ value, size = 160, ecl = "M", className, label }: { value: string; size?: number; ecl?: Ecl; className?: string; label?: string }) {
  const qr = useMemo(() => {
    try {
      return encodeQr(value, { ecl });
    } catch {
      return null;
    }
  }, [value, ecl]);
  if (!qr) return null;
  const border = 4;
  const side = qr.size + border * 2;
  return (
    <svg
      role="img"
      aria-label={label ?? value}
      viewBox={`0 0 ${side} ${side}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className={cn("rounded-md", className)}
    >
      <rect width={side} height={side} fill="#fff" />
      <path d={qrSvgPath(qr, border)} fill="#000" />
    </svg>
  );
}
