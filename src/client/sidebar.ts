// The recipe page's catalogue sidebar: sections expand and collapse smoothly, and the
// current recipe is kept in view. Without the script, `<details>` toggles natively.

const SECTION_MS = 320;
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

const running = new WeakMap<HTMLDetailsElement, Animation>();

/**
 * Animates a section's list between collapsed and expanded, starting from wherever it
 * currently is, so a second click mid-way reverses smoothly. A collapsing section keeps
 * `open` until the animation ends and is marked `data-closing` meanwhile.
 */
function toggleSection(section: HTMLDetailsElement, list: HTMLElement) {
  const closing = section.open && !('closing' in section.dataset);
  const style = getComputedStyle(list);
  const from = section.open
    ? { height: style.height, marginTop: style.marginTop }
    : { height: '0px', marginTop: '0px' };
  running.get(section)?.cancel();
  section.open = true;
  const to = closing
    ? { height: '0px', marginTop: '0px' }
    : { height: `${list.offsetHeight}px`, marginTop: getComputedStyle(list).marginTop };
  if (closing) section.dataset.closing = '';
  else delete section.dataset.closing;

  const animation = list.animate([from, to], { duration: SECTION_MS, easing: EASE_OUT });
  running.set(section, animation);
  section.dataset.moving = '';
  animation.addEventListener('finish', () => {
    if (running.get(section) !== animation) return;
    running.delete(section);
    delete section.dataset.moving;
    if (closing) {
      section.open = false;
      delete section.dataset.closing;
    }
  });
}

export function animateSidebarSections(reducedMotion: MediaQueryList) {
  document.addEventListener('click', (event) => {
    if (reducedMotion.matches || !(event.target instanceof Element)) return;
    const summary = event.target.closest('.sidegroup > summary');
    const section = summary?.parentElement;
    const list = section?.querySelector<HTMLElement>('.recipe-list');
    if (!(section instanceof HTMLDetailsElement) || !list) return;
    event.preventDefault();
    toggleSection(section, list);
  });
}

/**
 * Browsers drop :hover while a view transition runs, which would slide a clicked link
 * back and out again. A clicked link keeps its hover look (`data-held`) until the pointer
 * first moves after the transition, when real :hover has taken over again.
 */
export function holdClickedLinks() {
  document.addEventListener('click', (event) => {
    const link =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('.sidegroup .recipe-link')
        : null;
    if (link) link.dataset.held = '';
  });
  document.addEventListener('pointermove', () => {
    if ('motion' in document.documentElement.dataset) return;
    for (const link of document.querySelectorAll<HTMLElement>('[data-held]')) {
      delete link.dataset.held;
    }
  });
}

export function openSidebarSections(): Set<string> {
  return new Set(
    [...document.querySelectorAll<HTMLElement>('.sidegroup[open]:not([data-closing])')].map(
      (section) => section.dataset.section ?? '',
    ),
  );
}

/** Moves the current-recipe marker within a kept sidebar and opens that recipe's section. */
export function markCurrentRecipe(id: string) {
  for (const link of document.querySelectorAll<HTMLElement>('.sidegroup .recipe-link')) {
    if (link.dataset.id === id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  const section = document
    .querySelector(`.sidegroup .recipe-link[data-id="${CSS.escape(id)}"]`)
    ?.closest('details');
  if (section) {
    running.get(section)?.cancel();
    delete section.dataset.closing;
    delete section.dataset.moving;
    section.open = true;
  }
}

/** Scrolls the sidebar, not the page, just enough to show the current recipe. */
export function revealCurrentRecipe() {
  const sidebar = document.querySelector('.sideinner');
  const current = sidebar?.querySelector('[aria-current="page"]');
  if (!sidebar || !current) return;
  const item = current.getBoundingClientRect();
  const frame = sidebar.getBoundingClientRect();
  if (item.top < frame.top) sidebar.scrollTop += item.top - frame.top - 12;
  else if (item.bottom > frame.bottom) sidebar.scrollTop += item.bottom - frame.bottom + 12;
}
