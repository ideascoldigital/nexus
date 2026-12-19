import matter from "gray-matter";

/**
 * Front matter of a markdown file, YAML or JSON only.
 *
 * gray-matter picks its parser from the opening fence, and `---js` (or
 * `---javascript`) hands the block to `eval`. Skills, agents and teams are read
 * from registries, other people's repositories and API calls, so a file's own
 * first line must never choose that parser: here it yields no data.
 */
const noCode = { parse: () => ({}), stringify: () => "" };

export function parseFrontmatter(source: string): matter.GrayMatterFile<string> {
  return matter(source, { engines: { javascript: noCode, js: noCode } });
}
