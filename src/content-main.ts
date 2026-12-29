// Runs in the main world of the Notion page, because only there can a script read the React props of a comment box.
// The isolated content script asks with an event on the comment box, and reads the answer from a data attribute.
// The props are Notion internals: when Notion renames one, the answer is null, and the comment box gets no clock button.

interface Fiber {
  memoizedProps?: Record<string, any>;
  return?: Fiber;
  type?: unknown;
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
  const fiber = ancestorWhere(fiberOf(box), (props) => Boolean(props.discussionInputStore));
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

const REVEAL_TIMEOUT_MS = 8000;
const REVEAL_POLL_MS = 200;
// Notion scrolls the page on its own while it loads, so the comment must stay in view for a second.
const REVEAL_STABLE_POLLS = 5;
const FOCUS_GUARD_MS = 500;
// A person who scrolls, clicks, or types in the page takes over. The content script drops a waiting reply on the same events.
const TAKEOVER_EVENTS = ['wheel', 'pointerdown', 'keydown'];

interface Thread {
  rootCommentStore?: { id: string };
  replyStores?: { id: string }[];
}

// The ids in a link of Notion have no dashes, and the ids of the records do.
const isSame = (id: string | undefined, compactId: string) => id?.replaceAll('-', '') === compactId;

const hasReply = ({ replyStores }: Thread, commentId: string) => Boolean(replyStores?.some(({ id }) => isSame(id, commentId)));

const fiberOf = (element: Element) => {
  const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$'));
  return key ? (element as unknown as Record<string, Fiber>)[key] : undefined;
};

// The nearest components around an element, up to the DOM element that contains it.
function ownProps(element: Element) {
  const props: Record<string, any>[] = [];
  for (let fiber = fiberOf(element)?.return; fiber && typeof fiber.type !== 'string'; fiber = fiber.return) {
    props.push(fiber.memoizedProps ?? {});
  }
  return props;
}

const findComment = (commentId: string) =>
  [...document.querySelectorAll('div')].find((div) => ownProps(div).some(({ commentStore }) => isSame(commentStore?.id, commentId)));

// A page discussion hides whole threads behind "3 more", and the replies of a thread behind "View replies". A thread in
// the margin cuts long comments and hides replies, and a click on the thread shows all of it.
function findClosedPart(discussionId: string, commentId: string) {
  const margin = [...document.querySelectorAll<HTMLElement>('.notion-margin-discussion-item')].find((item) =>
    [item, ...item.querySelectorAll('div')].some((element) =>
      ownProps(element).some(({ discussionData }) => isSame(discussionData?.id, discussionId)),
    ),
  );
  if (margin) {
    return margin;
  }
  return [...document.querySelectorAll<HTMLElement>('.notion-page-view-discussion [role=button]')].find((button) => {
    const threads = ancestorWhere(fiberOf(button), (props) => 'hiddenCommentThreads' in props || 'replyCount' in props);
    if (!threads) {
      return false;
    }
    const hidden: Thread[] | undefined = threads.memoizedProps!.hiddenCommentThreads;
    if (hidden) {
      return hidden.some((thread) => isSame(thread.rootCommentStore?.id, commentId) || hasReply(thread, commentId));
    }
    const thread = ancestorWhere(threads, (props) => 'thread' in props)?.memoizedProps!.thread;
    return button.getAttribute('aria-expanded') === 'false' && Boolean(thread) && hasReply(thread, commentId);
  });
}

// A long thread in the margin scrolls in a box of its own, so a comment can be inside the window and still be hidden.
const isInView = (element: Element) => {
  const { top, bottom } = element.getBoundingClientRect();
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const box = parent.getBoundingClientRect();
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY) && (top < box.top || bottom > box.bottom)) {
      return false;
    }
  }
  return top >= 0 && bottom <= innerHeight;
};

let focusGuard: ReturnType<typeof setTimeout> | undefined;

// Notion puts the caret in the reply box of a thread that opens, and the shortcut keys of the panel would type there.
// Nothing in an inert page takes the focus, and a click by a script still works.
function clickWithoutFocus(element: HTMLElement) {
  clearTimeout(focusGuard);
  document.body.inert = true;
  focusGuard = setTimeout(() => (document.body.inert = false), FOCUS_GUARD_MS);
  element.click();
}

let stopReveal = () => {};

function revealComment(discussionId: string, commentId: string, isReply: boolean) {
  stopReveal();
  const deadline = Date.now() + REVEAL_TIMEOUT_MS;
  const clicked = new Set<string>();
  let stablePolls = 0;
  let isShown = false;
  let hasScrolled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const showOnce = () => {
    if (!isShown) {
      isShown = true;
      document.dispatchEvent(new CustomEvent('enhanced-notion:comment-shown', { detail: commentId }));
    }
  };
  const stop = () => {
    clearTimeout(timer);
    TAKEOVER_EVENTS.forEach((type) => removeEventListener(type, stop, true));
  };
  const poll = () => {
    const part = findClosedPart(discussionId, commentId);
    const partKey = part && (part.classList.contains('notion-margin-discussion-item') ? 'margin' : part.textContent!);
    const comment = findComment(commentId);
    if (part && !clicked.has(partKey!)) {
      clicked.add(partKey!);
      if (isReply) {
        part.click();
      } else {
        clickWithoutFocus(part);
      }
    } else if (comment) {
      showOnce();
      const isReplying = Boolean(document.activeElement?.closest('.notion-discussion-input'));
      if (isInView(comment) || (isReplying && hasScrolled)) {
        stablePolls += 1;
      } else {
        stablePolls = 0;
        hasScrolled = true;
        comment.scrollIntoView({ block: 'center' });
      }
      if (stablePolls >= REVEAL_STABLE_POLLS) {
        stop();
        return;
      }
    }
    if (Date.now() >= deadline) {
      stop();
      showOnce();
      return;
    }
    timer = setTimeout(poll, REVEAL_POLL_MS);
  };
  stopReveal = stop;
  TAKEOVER_EVENTS.forEach((type) => addEventListener(type, stop, true));
  poll();
}

document.addEventListener('enhanced-notion:reveal-comment', (event) => {
  const { discussionId, commentId, isReply } = JSON.parse((event as CustomEvent<string>).detail);
  revealComment(discussionId, commentId, isReply);
});
