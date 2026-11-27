// Runs in the main world of the Notion page, because only there can a script read the React props of a comment box.
// The isolated content script asks with an event on the comment box, and reads the answer from a data attribute.
// The props are Notion internals: when Notion renames one, the answer is null, and the comment box gets no clock button.

interface Fiber {
  memoizedProps?: Record<string, any>;
  return?: Fiber;
}

type Draft = [string, unknown[]?][];

const quoteOf = (blockId: string) =>
  [...document.querySelectorAll(`[data-block-id="${blockId}"] .notion-temporary-comment`)]
    .map(({ textContent }) => textContent)
    .join('') || undefined;

const ancestorWhere = (fiber: Fiber | undefined, matches: (props: Record<string, any>) => boolean) => {
  while (fiber && !(fiber.memoizedProps && matches(fiber.memoizedProps))) {
    fiber = fiber.return;
  }
  return fiber;
};

// The box at the end of the page comments adds a root comment to the discussion of the page, which an ancestor holds
// for the same page block. On a page without comments, that discussion is empty, and the comment starts a discussion on
// the page. A box for a comment on a block has no such ancestor.
function readTarget(box: Element) {
  const key = Object.keys(box).find((name) => name.startsWith('__reactFiber$'));
  const fiber = ancestorWhere(key ? (box as unknown as Record<string, Fiber>)[key] : undefined, (props) => Boolean(props.discussionInputStore));
  if (!fiber) {
    return null;
  }
  const { inReplyToDiscussionId, rootCommentId, blockStore, discussionInputStore } = fiber.memoizedProps!;
  const discussionId: string | undefined =
    inReplyToDiscussionId ??
    ancestorWhere(fiber, (props) => 'targetDiscussionStore' in props && props.store?.id === blockStore.id)?.memoizedProps!.targetDiscussionStore?.id;
  const userId: string | undefined = discussionInputStore.environment.currentUser._id;
  const spaceId: string | undefined = discussionInputStore.spaceId;
  if (!userId || !spaceId || !(discussionId || blockStore.id)) {
    return null;
  }
  const draft: Draft = discussionInputStore.instanceState.textStore.getValue() ?? [];
  return {
    userId,
    spaceId,
    ...(discussionId
      ? { discussionId, ...(rootCommentId && { rootCommentId }) }
      : { blockId: blockStore.id, quote: quoteOf(blockStore.id) }),
    // The textbox shows a mention by name, and the draft shows only a mention token.
    text: box.querySelector<HTMLElement>('[role=textbox]')?.innerText.trim() || draft.map(([text]) => text).join(''),
    richText: draft,
  };
}

document.addEventListener('enhanced-notion:read-target', ({ target }) => {
  const box = target as HTMLElement;
  let answer = null;
  try {
    answer = readTarget(box);
  } catch (error) {
    console.debug('Enhanced Notion cannot read the comment box', error);
  }
  box.dataset.enhancedNotionTarget = JSON.stringify(answer);
});
