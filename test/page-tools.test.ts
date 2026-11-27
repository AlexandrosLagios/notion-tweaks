import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageIdOf, dashedId, markdownLink, peekPageId, threadQuery } from '../src/page-tools.ts';

const ID = 'a1b000000000400080000000000000c2';

test('the page id is the last 32-character id of the path, in each Notion URL form', () => {
  assert.equal(pageIdOf(`/p/${ID}`), ID);
  assert.equal(pageIdOf(`/p/workspace/${ID}`), ID);
  assert.equal(pageIdOf(`/workspace/Some-Title-${ID}`), ID);
  assert.equal(pageIdOf('/'), undefined);
});

test('the page id with dashes is the form of the Notion API', () => {
  assert.equal(dashedId(ID), 'a1b00000-0000-4000-8000-0000000000c2');
});

test('the Markdown link escapes brackets in the title', () => {
  assert.equal(markdownLink('Plan [draft]', ID), `[Plan \\[draft\\]](https://app.notion.com/p/${ID})`);
});

test('the peek id comes from the p parameter, with or without dashes', () => {
  assert.equal(peekPageId(`?v=v1&p=${ID}&pm=s`), ID);
  assert.equal(peekPageId(`?p=${dashedId(ID)}`), ID);
  assert.equal(peekPageId('?v=v1'), undefined);
  assert.equal(peekPageId('?p=not-an-id'), undefined);
});

test('threadQuery opens a discussion, and the thread of a comment when the comment is known', () => {
  const discussion = 'd1000000-0000-4000-8000-000000000001';
  const comment = 'c1000000-0000-4000-8000-000000000001';
  assert.equal(threadQuery(discussion), '?d=d1000000000040008000000000000001');
  assert.equal(threadQuery(discussion, comment), '?d=d1000000000040008000000000000001&c=c1000000000040008000000000000001');
});
