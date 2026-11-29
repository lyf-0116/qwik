import type { NavigationType, ScrollState } from './types';
import { isSamePath } from './utils';

type RestoreScrollCallback = () => Promise<void>;
type CancelScrollRestore = () => void;

export function callRestoreScrollOnDocument(): Promise<void> | undefined {
  const restore = (document as any).__q_scroll_restore__ as RestoreScrollCallback | undefined;
  const cancel = (document as any).__q_scroll_restore_cancel__ as CancelScrollRestore | undefined;
  (document as any).__q_scroll_restore_cancel__ = undefined;
  cancel?.();
  if (restore) {
    (document as any).__q_scroll_restore__ = undefined;
    return restore();
  }
}

export const restoreScroll = (
  type: NavigationType,
  toUrl: URL,
  fromUrl: URL,
  scroller: Element,
  scrollState?: ScrollState
): Promise<void> => {
  if (type === 'popstate' && scrollState) {
    return restoreScrollPosition(scroller, scrollState);
  } else if (type === 'link' || type === 'form') {
    const hashResult = hashScroll(toUrl, fromUrl, scroller);
    if (hashResult === false) {
      scroller.scrollTo(0, 0);
    } else if (hashResult instanceof Promise) {
      return hashResult;
    }
  }
  return Promise.resolve();
};

const restoreScrollPosition = (scroller: Element, scrollState: ScrollState): Promise<void> => {
  if (hasEnoughHeight(scroller, scrollState)) {
    scroller.scrollTo(scrollState.x, scrollState.y);
    return Promise.resolve();
  }
  if (typeof ResizeObserver === 'undefined') {
    scroller.scrollTo(scrollState.x, scrollState.y);
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let resizeObserver: ResizeObserver | undefined;
    let removeUserScrollListeners: (() => void) | undefined;
    let isDone = false;
    let cancel: () => void;

    const cleanup = () => {
      resizeObserver?.disconnect();
      removeUserScrollListeners?.();
      if ((document as any).__q_scroll_restore_cancel__ === cancel) {
        (document as any).__q_scroll_restore_cancel__ = undefined;
      }
    };
    const finish = (shouldRestore: boolean) => {
      if (isDone) {
        return;
      }
      isDone = true;
      cleanup();
      if (shouldRestore) {
        scroller.scrollTo(scrollState.x, scrollState.y);
      }
      resolve();
    };
    cancel = () => finish(false);
    const restoreWhenTallEnough = () => {
      if (hasEnoughHeight(scroller, scrollState)) {
        finish(true);
      }
    };

    resizeObserver = new ResizeObserver(restoreWhenTallEnough);
    resizeObserver.observe(scroller);
    if (scroller === document.documentElement && document.body) {
      resizeObserver.observe(document.body);
    }
    removeUserScrollListeners = listenForUserScroll(cancel);
    (document as any).__q_scroll_restore_cancel__ = cancel;
  });
};

const hasEnoughHeight = (scroller: Element, scrollState: ScrollState) => {
  const currentState = currentScrollState(scroller);
  const maxScrollTop = currentState.h - scroller.clientHeight;
  return currentState.h >= scrollState.h || scrollState.y <= maxScrollTop;
};

const listenForUserScroll = (cancel: () => void) => {
  const listenerOptions: AddEventListenerOptions = { passive: true };
  window.addEventListener('wheel', cancel, listenerOptions);
  window.addEventListener('touchstart', cancel, listenerOptions);
  window.addEventListener('pointerdown', cancel, listenerOptions);
  window.addEventListener('keydown', cancel);

  return () => {
    window.removeEventListener('wheel', cancel);
    window.removeEventListener('touchstart', cancel);
    window.removeEventListener('pointerdown', cancel);
    window.removeEventListener('keydown', cancel);
  };
};

const hashScroll = (toUrl: URL, fromUrl: URL, scroller: Element): true | false | Promise<void> => {
  const elmId = toUrl.hash.slice(1);
  // Firefox complains about empty ids.
  const elm = elmId && document.getElementById(elmId);

  if (elm) {
    elm.scrollIntoView();
    return true;
  } else if (elmId) {
    // Non-existent (but non-empty) hashes will not scroll in browsers.
    // However, cross-page non-existent hashes will scroll to top.
    if (!isSamePath(toUrl, fromUrl)) {
      scroller.scrollTo(0, 0);
    }
    return waitForHashTarget(elmId);
  }

  return false;
};

const waitForHashTarget = (elmId: string): Promise<void> => {
  return new Promise((resolve) => {
    let mutationObserver: MutationObserver | undefined;
    let removeUserScrollListeners: (() => void) | undefined;
    let isDone = false;
    let cancel: () => void;

    const cleanup = () => {
      mutationObserver?.disconnect();
      removeUserScrollListeners?.();
      if ((document as any).__q_scroll_restore_cancel__ === cancel) {
        (document as any).__q_scroll_restore_cancel__ = undefined;
      }
    };
    const finish = (elm?: HTMLElement) => {
      if (isDone) {
        return;
      }
      isDone = true;
      cleanup();
      elm?.scrollIntoView();
      resolve();
    };
    cancel = () => finish();
    const scrollWhenTargetAppears = () => {
      const elm = document.getElementById(elmId);
      if (elm) {
        finish(elm);
      }
    };

    mutationObserver = new MutationObserver(scrollWhenTargetAppears);
    mutationObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['id'],
      childList: true,
      subtree: true,
    });
    removeUserScrollListeners = listenForUserScroll(cancel);
    (document as any).__q_scroll_restore_cancel__ = cancel;
  });
};

export const currentScrollState = (elm: Element): ScrollState => {
  return {
    x: elm.scrollLeft,
    y: elm.scrollTop,
    w: Math.max(elm.scrollWidth, elm.clientWidth),
    h: Math.max(elm.scrollHeight, elm.clientHeight),
  };
};

export const getScrollHistory = () => {
  const state = history.state as ScrollHistoryState;
  return state?._qRouterScroll;
};

export const saveScrollHistory = (scrollState: ScrollState) => {
  const state: ScrollHistoryState = history.state || {};
  state._qRouterScroll = scrollState;
  history.replaceState(state, '');
};

export interface ScrollHistoryState {
  /** @deprecated Use "_qRouterScroll" instead. Will be removed in V3 */
  _qCityScroll?: ScrollState;
  _qRouterScroll?: ScrollState;
}
