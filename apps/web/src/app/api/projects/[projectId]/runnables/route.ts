import { prisma } from "@nexux/db";
import { NextRequest, NextResponse } from "next/server";

import { expandHome } from "@nexux/storage";

import { readRunnables } from "@/lib/runnables";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

/** What the project's repositories can run on this Mac (spec 39), for the project card. */
export async function GET(_req: NextRequest, { params }: Params) {
  const { projectId } = await params;
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { repositories: { select: { name: true, localPath: true, isMain: true }, orderBy: { isMain: "desc" } } },
  });
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  const items = project.repositories.flatMap((r) => (r.localPath ? readRunnables(r.name, expandHome(r.localPath)) : []));
  return NextResponse.json(items);
}
