// Ingredient checks: kept for the browser session and shared by all languages of a
// recipe, because every edition of a publication has the same ingredient lists. Checks
// are stored with the publication's content version and dropped when it changes, since
// a new publication may list different ingredients at the same positions.

import { documentVersion, type Route } from './route.ts';

const STORAGE_KEY = 'canteen:checks';

/** Checked ingredient positions per recipe ID. */
type Checks = Record<string, number[]>;

function readChecks(): Checks {
  let stored: unknown;
  try {
    stored = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}');
  } catch {
    return {};
  }
  const checks: Checks = {};
  if (!stored || typeof stored !== 'object') return checks;
  const { version, checks: saved } = stored as { version?: unknown; checks?: unknown };
  if (version !== documentVersion || !saved || typeof saved !== 'object') return checks;
  for (const [id, positions] of Object.entries(saved)) {
    if (Array.isArray(positions)) checks[id] = positions.filter((n) => typeof n === 'number');
  }
  return checks;
}

function writeChecks(checks: Checks) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ version: documentVersion, checks }));
  } catch {
    // Storage may be unavailable; checks then last only for this page view.
  }
}

const inputs = () => [...document.querySelectorAll<HTMLInputElement>('[data-ingredient]')];

function saveChecks(id: string) {
  const checks = readChecks();
  const done = inputs()
    .filter((input) => input.checked)
    .map((input) => Number(input.dataset.ingredient));
  if (done.length > 0) checks[id] = done;
  else delete checks[id];
  writeChecks(checks);
}

function updateProgress(route: Route) {
  const all = inputs();
  const done = all.filter((input) => input.checked).length;
  const progress = document.querySelector('[data-progress]');
  if (progress) progress.textContent = `${done} ${route.language.ui.of} ${all.length}`;
  const reset = document.querySelector<HTMLButtonElement>('[data-reset]');
  if (reset) reset.disabled = done === 0;
}

/** Applies the stored checks to a freshly rendered recipe and shows the progress line. */
export function restoreIngredients(route: Route) {
  if (!route.id) return;
  const checked = new Set(readChecks()[route.id]);
  for (const input of inputs()) input.checked = checked.has(Number(input.dataset.ingredient));
  document.querySelector<HTMLElement>('.progress')?.removeAttribute('hidden');
  updateProgress(route);
}

/** Keeps checks and progress in step with the page shown by `currentRoute`. */
export function trackIngredients(currentRoute: () => Route | undefined) {
  document.addEventListener('change', (event) => {
    const route = currentRoute();
    if (
      !route?.id ||
      !(event.target instanceof Element) ||
      !event.target.matches('[data-ingredient]')
    ) {
      return;
    }
    saveChecks(route.id);
    updateProgress(route);
  });
  document.addEventListener('click', (event) => {
    const route = currentRoute();
    if (!route?.id || !(event.target instanceof Element) || !event.target.closest('[data-reset]')) {
      return;
    }
    const all = inputs();
    for (const input of all) input.checked = false;
    saveChecks(route.id);
    updateProgress(route);
    all[0]?.focus();
  });
}
