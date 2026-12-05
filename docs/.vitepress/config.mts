/**
 * Phantom's documentation site: the Markdown in docs/ (this folder), published to GitHub Pages at
 * https://infusionset.github.io/Phantom/ by .github/workflows/pages.yml.
 *
 * The pages stay plain Markdown that reads the same on GitHub. Two things make that work here:
 * a README.md becomes its folder's index page, and a link to anything that is not a page of the
 * site (a file outside docs/, a data file, the research notes) is sent to that file on GitHub
 * instead.
 */
import path from 'node:path';
import { defineConfig } from 'vitepress';

const REPO = 'https://github.com/InfusionSet/Phantom';
const BLOB = `${REPO}/blob/main`;
/** Folders of docs/ kept off the site (raw notes that are not written as pages). */
const REPO_ONLY = ['research/'];

/** Rewrites a relative link that leaves docs/, or points at a non-page file, to GitHub. */
function linksToGitHub(md: {
  core: { ruler: { push: (name: string, fn: (state: unknown) => void) => void } };
}): void {
  md.core.ruler.push('links-to-github', (raw) => {
    const state = raw as {
      env: { relativePath?: string };
      tokens: {
        children:
          | {
              type: string;
              attrGet: (n: string) => string | null;
              attrSet: (n: string, v: string) => void;
            }[]
          | null;
      }[];
    };
    const from = state.env.relativePath ?? '';
    for (const block of state.tokens) {
      for (const t of block.children ?? []) {
        if (t.type !== 'link_open') continue;
        const href = t.attrGet('href');
        if (href === null || /^[a-z]+:|^#|^\//i.test(href)) continue;
        const [file = '', hash] = href.split('#');
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(from), file));
        const outside = target.startsWith('../');
        const repoOnly = REPO_ONLY.some((p) => target.startsWith(p));
        const page = /\.md$/.test(file) || file === '';
        if (!outside && !repoOnly && page) continue;
        const repoPath = outside ? target.replace(/^\.\.\//, '') : `docs/${target}`;
        t.attrSet('href', `${BLOB}/${repoPath}${hash !== undefined ? `#${hash}` : ''}`);
      }
    }
  });
}

export default defineConfig({
  title: 'Phantom',
  description:
    'A simulated type-1 diabetic patient for bench-testing AndroidAPS through Nightscout.',
  lang: 'en',
  base: '/Phantom/',
  cleanUrls: true,
  srcExclude: REPO_ONLY.map((p) => `${p}**`),
  rewrites: { 'guide/README.md': 'guide/index.md' },
  head: [['link', { rel: 'icon', type: 'image/svg+xml', href: '/Phantom/phantom.svg' }]],
  vite: {
    // The ghost in docs/assets is the logo and the favicon.
    publicDir: path.resolve(import.meta.dirname, '../assets'),
  },
  markdown: {
    config: (md) => linksToGitHub(md as unknown as Parameters<typeof linksToGitHub>[0]),
  },
  themeConfig: {
    logo: '/phantom.svg',
    nav: [
      { text: 'Guide', link: '/guide/' },
      { text: 'Reference', link: '/api' },
      { text: 'Container', link: 'https://github.com/InfusionSet/Phantom/pkgs/container/phantom' },
    ],
    sidebar: [
      {
        text: 'Using Phantom',
        items: [
          { text: 'Overview', link: '/guide/' },
          { text: '1. Install', link: '/guide/install' },
          { text: '2. First start', link: '/guide/first-start' },
          { text: '3. Watch', link: '/guide/watch' },
          { text: '4. Act', link: '/guide/act' },
          { text: '5. Tune', link: '/guide/tune' },
          { text: '6. Connect', link: '/guide/connect' },
          { text: '7. AndroidAPS', link: '/guide/androidaps' },
          { text: '8. Safety gates', link: '/guide/safety' },
          { text: '9. Troubleshooting', link: '/guide/troubleshooting' },
          { text: 'Words used', link: '/guide/glossary' },
        ],
      },
      {
        text: 'Reference',
        items: [
          { text: 'REST API', link: '/api' },
          { text: 'The patient model', link: '/model' },
          { text: 'AndroidAPS client control', link: '/aaps-client-control' },
          { text: 'Design', link: '/design' },
          { text: 'Research notes', link: `${BLOB}/docs/research/README.md` },
        ],
      },
    ],
    socialLinks: [{ icon: 'github', link: REPO }],
    search: { provider: 'local' },
    editLink: { pattern: `${REPO}/edit/main/docs/:path`, text: 'Edit this page on GitHub' },
    outline: [2, 3],
    footer: {
      message:
        'Bench testing only. Phantom is not a medical device: never use it, or anything it shows, to make treatment decisions for a person.',
      copyright: 'MIT licence',
    },
  },
});
