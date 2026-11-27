// Pure helpers for the page URL. The comment box script loads this module at run time, and the panel and the worker import it.

const COMPACT_ID = /^[0-9a-f]{32}$/i;

export const pageIdOf = (pathname: string) => pathname.match(/[0-9a-f]{32}/gi)?.at(-1)?.toLowerCase();

export const dashedId = (compactId: string) =>
  [compactId.slice(0, 8), compactId.slice(8, 12), compactId.slice(12, 16), compactId.slice(16, 20), compactId.slice(20)].join('-');

export const markdownLink = (title: string, compactId: string) =>
  `[${title.replace(/[[\]\\]/g, '\\$&')}](https://app.notion.com/p/${compactId})`;

export function peekPageId(search: string) {
  const id = new URLSearchParams(search).get('p')?.replaceAll('-', '');
  return id && COMPACT_ID.test(id) ? id.toLowerCase() : undefined;
}

// Notion opens the discussion of d=, and expands the thread of the comment in c=, with the reply box of that thread.
export const threadQuery = (discussionId: string, commentId?: string) =>
  `?d=${discussionId.replaceAll('-', '')}${commentId ? `&c=${commentId.replaceAll('-', '')}` : ''}`;
