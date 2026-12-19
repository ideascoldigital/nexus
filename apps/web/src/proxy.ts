import { NextResponse, type NextRequest } from "next/server";

import { apiRequestRejection } from "@/lib/request-guard";

export function proxy(req: NextRequest) {
  const reason = apiRequestRejection(
    { method: req.method, pathname: req.nextUrl.pathname, headers: req.headers },
    {
      NEXUX_WEB_ORIGIN: process.env.NEXUX_WEB_ORIGIN,
      NEXUX_ALLOWED_HOSTS: process.env.NEXUX_ALLOWED_HOSTS,
    },
  );
  if (reason) return NextResponse.json({ error: reason }, { status: 403 });
  return NextResponse.next();
}

export const config = { matcher: "/api/:path*" };
