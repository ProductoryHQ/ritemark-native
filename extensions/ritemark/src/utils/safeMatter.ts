/**
 * gray-matter with code-running front matter switched off.
 *
 * gray-matter reads `---js` and `---javascript` front matter by eval-ing it
 * (and `---coffee` through CoffeeScript), so a Markdown file someone sends
 * would run code in the extension host when Ritemark reads it. Every read of
 * front matter goes through `safeMatter`: YAML and JSON read as before; any
 * other language throws, which every caller already treats as "no readable
 * front matter". A test keeps gray-matter imports to this file.
 */
import matter from 'gray-matter';

const refuse = (language: string) => ({
  parse(): never {
    throw new Error(`front matter in "${language}" is not read`);
  },
  stringify(): never {
    throw new Error(`front matter in "${language}" is not written`);
  },
});

const ENGINES = {
  js: refuse('js'),
  javascript: refuse('javascript'),
  coffee: refuse('coffee'),
  coffeescript: refuse('coffeescript'),
  cson: refuse('cson'),
};

/**
 * Split front matter from text, like `matter(text, {})`: options are always
 * passed, so gray-matter keeps no copy of the text in its cache.
 */
export function safeMatter(text: string): matter.GrayMatterFile<string> {
  return matter(text, { engines: ENGINES } as unknown as Parameters<typeof matter>[1]);
}

/** Write front matter (YAML), as `matter.stringify`. */
export function stringifyFrontMatter(content: string, data: Record<string, unknown>): string {
  // matter.stringify parses a string body as front matter first: the engines
  // must reach that parse too, or a body that starts with `---js` would run.
  return matter.stringify(content, data, { engines: ENGINES } as unknown as Parameters<typeof matter.stringify>[2]);
}

/** gray-matter's own engines, for its YAML writer. */
export const matterEngines = (matter as unknown as { engines: Record<string, unknown> }).engines;
