/**
 * Tiny, dependency-free Markdown renderer for assistant replies.
 *
 * It builds DOM nodes instead of HTML strings, so model output can never
 * inject markup. Supported: fenced code blocks (with an optional insert
 * action), headings, paragraphs, bold/italic, inline code, links, lists,
 * blockquotes and horizontal rules — enough for explanations and reviews.
 */

export interface MarkdownActions {
  onInsertCode?: (code: string) => void;
}

export function renderMarkdown(source: string, actions: MarkdownActions = {}): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let index = 0;

  while (index < lines.length) {
    const trimmed = lines[index].trim();

    if (trimmed.length === 0) {
      index += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim();
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith('```')) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1;
      fragment.append(codeBlock(code.join('\n'), language, actions));
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (heading) {
      const element = document.createElement(`h${heading[1].length + 1}`);
      element.append(...inline(heading[2]));
      fragment.append(element);
      index += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      fragment.append(document.createElement('hr'));
      index += 1;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quote = document.createElement('blockquote');
      const parts: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith('>')) {
        parts.push(lines[index].trim().replace(/^>\s?/, ''));
        index += 1;
      }
      const paragraph = document.createElement('p');
      paragraph.append(...inline(parts.join(' ')));
      quote.append(paragraph);
      fragment.append(quote);
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      const list = document.createElement('ul');
      while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index])) {
        const item = document.createElement('li');
        item.append(...inline(lines[index].trim().replace(/^[-*+]\s+/, '')));
        list.append(item);
        index += 1;
      }
      fragment.append(list);
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const list = document.createElement('ol');
      while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index])) {
        const item = document.createElement('li');
        item.append(...inline(lines[index].trim().replace(/^\d+\.\s+/, '')));
        list.append(item);
        index += 1;
      }
      fragment.append(list);
      continue;
    }

    const paragraphLines: string[] = [];
    while (index < lines.length) {
      const current = lines[index].trim();
      if (
        current.length === 0 ||
        current.startsWith('```') ||
        current.startsWith('>') ||
        /^#{1,4}\s/.test(current) ||
        /^[-*+]\s+/.test(current) ||
        /^\d+\.\s+/.test(current)
      ) {
        break;
      }
      paragraphLines.push(current);
      index += 1;
    }
    const paragraph = document.createElement('p');
    paragraph.append(...inline(paragraphLines.join(' ')));
    fragment.append(paragraph);
  }

  return fragment;
}

function codeBlock(code: string, language: string, actions: MarkdownActions): HTMLElement {
  const figure = document.createElement('figure');
  figure.className = 'md-code';

  const head = document.createElement('div');
  head.className = 'md-code-head';

  const label = document.createElement('span');
  label.className = 'md-code-lang';
  label.textContent = language || 'code';
  head.append(label);

  if (actions.onInsertCode) {
    const insert = document.createElement('button');
    insert.type = 'button';
    insert.className = 'copy-button';
    insert.textContent = 'Insert';
    insert.title = 'Insert into the editor';
    insert.addEventListener('click', () => actions.onInsertCode?.(code));
    head.append(insert);
  }

  const pre = document.createElement('pre');
  const codeElement = document.createElement('code');
  codeElement.textContent = code;
  pre.append(codeElement);

  figure.append(head, pre);
  return figure;
}

const INLINE_RE = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\([^)]+\))/g;

function inline(text: string): Node[] {
  const nodes: Node[] = [];
  let last = 0;

  for (const match of text.matchAll(INLINE_RE)) {
    const start = match.index ?? 0;
    if (start > last) nodes.push(document.createTextNode(text.slice(last, start)));

    const token = match[0];
    if (token.startsWith('`')) {
      const code = document.createElement('code');
      code.textContent = token.slice(1, -1);
      nodes.push(code);
    } else if (token.startsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = token.slice(2, -2);
      nodes.push(strong);
    } else if (token.startsWith('*')) {
      const emphasis = document.createElement('em');
      emphasis.textContent = token.slice(1, -1);
      nodes.push(emphasis);
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      const anchor = document.createElement('a');
      if (link && /^https?:\/\//i.test(link[2])) {
        anchor.textContent = link[1];
        anchor.href = link[2];
        anchor.target = '_blank';
        anchor.rel = 'noreferrer';
        nodes.push(anchor);
      } else {
        nodes.push(document.createTextNode(token));
      }
    }
    last = start + token.length;
  }

  if (last < text.length) nodes.push(document.createTextNode(text.slice(last)));
  return nodes;
}
