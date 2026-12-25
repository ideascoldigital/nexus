import { prisma } from "@nexux/db";
import { expandHome } from "@nexux/storage";
import fs from "fs";
import { NextRequest, NextResponse } from "next/server";

import {
  FileConflictError,
  listAllProjectFiles,
  listProjectDir,
  ProjectFileError,
  readProjectFile,
  saveProjectFile,
  searchProjectFiles,
} from "@/lib/project-files";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ projectId: string }> };

/**
 * The Files surface on this Mac (spec 39): the project's repositories as they
 * are checked out here. No `repo`: which ones there are. `repo` + `path`
 * lists a folder in it, `repo` + `file` reads a text file, `repo` + `q` finds
 * files by name and lines by content, `repo` + `all` lists every file (⌘P) —
 * inside the repo only, and never a secret (.env, keys, credentials, .git),
 * as for the chat.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const { projectId } = await params;
  const repos = await checkedOutRepos(projectId);
  if (!repos) return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const q = req.nextUrl.searchParams;
  const repoName = q.get("repo");
  if (!repoName) return NextResponse.json({ repos });
  const repo = repos.find((r) => r.name === repoName);
  if (!repo) return NextResponse.json({ error: `"${repoName}" is not checked out on this machine` }, { status: 404 });
  try {
    const file = q.get("file");
    if (file !== null) return NextResponse.json(await readProjectFile(repo.path, file));
    if (q.get("all") !== null) return NextResponse.json(await listAllProjectFiles(repo.path));
    const search = q.get("q");
    if (search !== null) return NextResponse.json(await searchProjectFiles(repo.path, search));
    return NextResponse.json(await listProjectDir(repo.path, q.get("path") ?? "."));
  } catch (err) {
    const status = err instanceof ProjectFileError ? 400 : 500;
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not read" }, { status });
  }
}

/**
 * Save a file edited in the Files surface: `{ repo, file, content, version }`.
 * `version` is what the read returned; when the file changed since, nothing
 * is written (409) unless it is left out.
 */
export async function PUT(req: NextRequest, { params }: Params) {
  const { projectId } = await params;
  const body = (await req.json().catch(() => null)) as { repo?: unknown; file?: unknown; content?: unknown; version?: unknown } | null;
  if (!body || typeof body.repo !== "string" || typeof body.file !== "string" || typeof body.content !== "string") {
    return NextResponse.json({ error: "repo, file and content are required" }, { status: 400 });
  }
  const repos = await checkedOutRepos(projectId);
  if (!repos) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  const repo = repos.find((r) => r.name === body.repo);
  if (!repo) return NextResponse.json({ error: `"${body.repo}" is not checked out on this machine` }, { status: 404 });
  try {
    const version = typeof body.version === "string" ? body.version : null;
    return NextResponse.json(await saveProjectFile(repo.path, body.file, body.content, version));
  } catch (err) {
    const status = err instanceof FileConflictError ? 409 : err instanceof ProjectFileError ? 400 : 500;
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not save" }, { status });
  }
}

/** The project's repositories that are on this machine, or null when there is no such project. */
async function checkedOutRepos(projectId: string) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { repositories: { orderBy: [{ isMain: "desc" }, { createdAt: "asc" }], select: { name: true, localPath: true } } },
  });
  if (!project) return null;
  return project.repositories
    .filter((r) => r.localPath)
    .map((r) => ({ name: r.name, path: expandHome(r.localPath!) }))
    .filter((r) => fs.existsSync(r.path));
}
