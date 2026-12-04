// A minimal HTML template tag: interpolated values are escaped unless they are
// already `Html`; arrays are concatenated; `false`, `null` and `undefined` render nothing.

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

export class Html {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
}

export type Part = Html | string | number | false | null | undefined | readonly Part[];

function serialize(part: Part): string {
  if (part instanceof Html) return part.value;
  if (Array.isArray(part)) return part.map(serialize).join('');
  if (part === false || part === null || part === undefined) return '';
  return escapeHtml(String(part));
}

export function html(strings: TemplateStringsArray, ...parts: Part[]): Html {
  let out = strings[0] ?? '';
  parts.forEach((part, i) => {
    out += serialize(part) + (strings[i + 1] ?? '');
  });
  return new Html(out);
}
