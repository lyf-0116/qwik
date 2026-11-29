import { component$, isBrowser, useSignal, useStylesScoped$, useTask$ } from '@qwik.dev/core';
import { Link, useLocation } from '@qwik.dev/router';

export default component$(() => {
  const location = useLocation();
  const isReplyVisible = useSignal(false);

  useTask$(({ cleanup, track }) => {
    const hash = track(() => location.url.hash);
    if (!isBrowser) {
      return;
    }
    isReplyVisible.value = false;
    if (hash === '#reply-42') {
      const timer = setTimeout(() => {
        isReplyVisible.value = true;
      }, 100);
      cleanup(() => clearTimeout(timer));
    }
  });

  useStylesScoped$(`
    .spacer {
      height: 1000px;
    }
  `);

  return (
    <main>
      <div id="top" />
      <h1>Late Hash</h1>
      <Link id="to-reply" href="#reply-42">
        To Reply 42
      </Link>
      <div class="spacer" />
      <Link id="to-top" class="nav-link" href="#top">
        To Top
      </Link>
      <div class="spacer" />
      {isReplyVisible.value && <p id="reply-42">Reply 42</p>}
      <div class="spacer" />
    </main>
  );
});
