import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import { Marked } from 'marked';
import { markedHighlight } from 'marked-highlight';
import { memo, type MouseEvent, useDeferredValue, useMemo } from 'react';
import { brahma } from '../bridge';

const marked = new Marked(
  markedHighlight({
    langPrefix: 'language-',
    highlight: (code, language) => (hljs.getLanguage(language) ? hljs.highlight(code, { language }).value : escape(code)),
  }),
  {
    gfm: true,
    breaks: true,
    renderer: {
      code({ text, lang }) {
        const name = (lang ?? '').replace(/[^\w+#-]/g, '');
        return `<figure class="code"><figcaption>${name || 'text'}<button type="button" data-copy>Copy</button></figcaption><pre><code>${text}</code></pre></figure>`;
      },
      table(token) {
        const row = (cells: typeof token.header, tag: string) =>
          `<tr>${cells.map((cell) => `<${tag}${cell.align ? ` align="${cell.align}"` : ''}>${this.parser.parseInline(cell.tokens)}</${tag}>`).join('')}</tr>`;
        return `<div class="table"><table><thead>${row(token.header, 'th')}</thead><tbody>${token.rows.map((cells) => row(cells, 'td')).join('')}</tbody></table></div>`;
      },
      // Pictures could call home from inside an answer, so only their description is shown.
      image: ({ text, href }) => `<a href="${encodeURI(href)}">${escape(text || 'Picture')}</a>`,
    },
  },
);

const escape = (text: string) => text.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);

const clean = (html: string) =>
  DOMPurify.sanitize(html, { FORBID_TAGS: ['img', 'style', 'form', 'textarea', 'select', 'svg', 'math'], FORBID_ATTR: ['style', 'id'] });

/** What an agent wrote, set as proper text: headings, lists, tables and code. */
export const Prose = memo(function Prose({ text, live = false }: { text: string; live?: boolean }) {
  // While an answer streams in, typing and scrolling come first.
  const shown = useDeferredValue(text);
  const html = useMemo(() => clean(marked.parse(shown, { async: false })), [shown]);

  const click = (event: MouseEvent) => {
    const target = event.target as HTMLElement;
    const link = target.closest('a');
    if (link) {
      event.preventDefault();
      void brahma.openLink(link.href);
    }
    const copy = target.closest<HTMLElement>('[data-copy]');
    if (copy) {
      void brahma.copy(copy.closest('figure')!.querySelector('pre')!.innerText);
      copy.textContent = 'Copied';
      setTimeout(() => (copy.textContent = 'Copy'), 1600);
    }
  };
  return <div className="prose" data-live={live} onClick={click} dangerouslySetInnerHTML={{ __html: html }} />;
});
