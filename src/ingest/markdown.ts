// Parses one section file of the Russian source. The format is controlled, so the
// parser is strict: any unexpected structure or inline markup is an error with its line.
// Text is taken verbatim from the source by position, never re-serialised.
//
//   ## Section title
//
//   ### Recipe title
//   *Порций: 4 (8 изделий) | Время: 30–40 минут*
//   **Ингредиенты:**
//   - item …
//   **Оборудование:** optional text.
//   **Инструкция:**
//   1. step …
//   **Хранение:** text.

import type { Heading, List, Paragraph, PhrasingContent, RootContent } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';

export interface SourceRecipe {
  readonly title: string;
  readonly servings: string;
  readonly duration: string;
  readonly ingredients: readonly string[];
  readonly equipment?: string;
  readonly steps: readonly string[];
  readonly storage: string;
}

export interface SourceSection {
  /** The file name without `.md`; the first segment of recipe IDs. */
  readonly id: string;
  readonly title: string;
  readonly recipes: readonly SourceRecipe[];
}

const LABEL = {
  ingredients: 'Ингредиенты:',
  equipment: 'Оборудование:',
  steps: 'Инструкция:',
  storage: 'Хранение:',
} as const;
const METADATA = /^Порций: (.+?) \| Время: (.+)$/;
/** Longest text of one title, item or field; bounds the work later checks do per text. */
const MAX_TEXT = 4_000;

type Node = RootContent | PhrasingContent;

export function parseSection(fileName: string, markdown: string): SourceSection {
  const nodes = fromMarkdown(markdown).children;
  let index = 0;

  const fail = (message: string, node?: Node): never => {
    const line = node?.position?.start.line ?? markdown.split('\n').length;
    throw new Error(`${fileName}:${line}: ${message}`);
  };

  /** The exact source text of a single plain-text run: no markup, escapes or line breaks. */
  const verbatim = (children: readonly PhrasingContent[], parent: Node): string => {
    const [text, ...rest] = children;
    if (!text || rest.length > 0 || text.type !== 'text') {
      return fail('expected plain text without formatting', parent);
    }
    const start = text.position?.start.offset ?? 0;
    const raw = markdown.slice(start, text.position?.end.offset ?? start);
    if (/[\r\n]/.test(raw)) return fail('expected the text on a single line', text);
    if (raw !== text.value) return fail('escapes and character references are not supported', text);
    if (raw.length > MAX_TEXT) return fail(`expected at most ${MAX_TEXT} characters of text`, text);
    return raw;
  };

  const next = <T extends RootContent['type']>(type: T, expected: string) => {
    const node = nodes[index];
    if (node?.type !== type) return fail(`expected ${expected}`, node);
    index++;
    return node as Extract<RootContent, { type: T }>;
  };

  const heading = (depth: 2 | 3, expected: string): string => {
    const node: Heading = next('heading', expected);
    if (node.depth !== depth) fail(`expected ${expected}`, node);
    return verbatim(node.children, node).trim();
  };

  /** A paragraph starting with a bold label; returns the text after it ('' if none). */
  const labelled = (paragraph: Paragraph, label: string): string | undefined => {
    const [first, ...rest] = paragraph.children;
    if (first?.type !== 'strong' || verbatim(first.children, first) !== label) return undefined;
    return rest.length === 0 ? '' : verbatim(rest, paragraph).trim();
  };

  const isLabelled = (label: string) => {
    const node = nodes[index];
    return node?.type === 'paragraph' && labelled(node, label) !== undefined;
  };

  const field = (label: string, withText: boolean): string => {
    const paragraph = next('paragraph', `**${label}**`);
    const text = labelled(paragraph, label);
    if (text === undefined) return fail(`expected **${label}**`, paragraph);
    if (withText && !text) fail(`expected text after **${label}**`, paragraph);
    if (!withText && text) fail(`expected nothing after **${label}**`, paragraph);
    return text;
  };

  const items = (ordered: boolean, expected: string): string[] => {
    const list: List = next('list', expected);
    if (Boolean(list.ordered) !== ordered) fail(`expected ${expected}`, list);
    return list.children.map((item) => {
      const [paragraph, ...rest] = item.children;
      if (paragraph?.type !== 'paragraph' || rest.length > 0 || item.checked != null) {
        return fail('expected each list item to be a single line of text', item);
      }
      return verbatim(paragraph.children, paragraph).trim();
    });
  };

  const recipe = (): SourceRecipe => {
    const title = heading(3, 'a recipe heading (###)');
    const meta = next('paragraph', '*Порций: … | Время: …*');
    const [emphasis, ...extra] = meta.children;
    const metadata =
      emphasis?.type === 'emphasis' && extra.length === 0
        ? METADATA.exec(verbatim(emphasis.children, emphasis))
        : null;
    if (!metadata) return fail('expected *Порций: … | Время: …*', meta);
    field(LABEL.ingredients, false);
    const ingredients = items(false, 'a bulleted ingredient list');
    const equipment = isLabelled(LABEL.equipment) ? field(LABEL.equipment, true) : undefined;
    field(LABEL.steps, false);
    const steps = items(true, 'a numbered list of steps');
    const storage = field(LABEL.storage, true);
    return {
      title,
      servings: (metadata[1] ?? '').trim(),
      duration: (metadata[2] ?? '').trim(),
      ingredients,
      ...(equipment === undefined ? {} : { equipment }),
      steps,
      storage,
    };
  };

  const title = heading(2, 'the section heading (##) first');
  const recipes: SourceRecipe[] = [];
  while (index < nodes.length) recipes.push(recipe());
  if (recipes.length === 0) fail('expected at least one recipe');
  return { id: fileName.replace(/\.md$/, ''), title, recipes };
}
