import {
  component$,
  isBrowser,
  useSignal,
  useStylesScoped$,
  useVisibleTask$,
} from '@qwik.dev/core';
import { Link } from '@qwik.dev/router';

export default component$(() => {
  const itemCount = useSignal(isBrowser ? 0 : 300);

  useVisibleTask$(({ cleanup }) => {
    if (itemCount.value === 300) {
      return;
    }
    const timer = setTimeout(() => {
      itemCount.value = 300;
    }, 100);
    cleanup(() => clearTimeout(timer));
  });

  useStylesScoped$(`
    .container {
      position: relative;
    }

    .item {
      height: 30px;
    }
  `);
  return (
    <>
      <Link
        id="to-page-short"
        class="nav-link"
        href="/qwikrouter-test/scroll-restoration/page-short/"
      >
        To Page Short
      </Link>
      <div class="container">
        <h1>Page Long</h1>
        <ol id="items">
          {Array.from({ length: itemCount.value }, (_, index) => (
            <li class="item" key={index}>
              Item {index + 1}
            </li>
          ))}
        </ol>
      </div>
    </>
  );
});
