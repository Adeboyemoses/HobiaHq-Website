/*
 * The article body editor: Tiptap limited to what the public renderer supports (headings 2 and 3, bold,
 * italic, lists, quote, divider, link, image), loaded from and saved to Markdown with tiptap-markdown.
 *
 * Safety: tiptap-markdown runs with html:false, so raw HTML in Markdown or pasted text is kept as text,
 * never as markup. Pasted rich HTML goes through the editor schema, which drops every node and mark it does
 * not know (script, underline, code, tables...). Links must pass isAllowedHref; images must be /media keys.
 * injectCSS is off because the admin CSP forbids inline styles; the base rules live in styles.css.
 */
import { Editor, Node } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import { Markdown } from 'tiptap-markdown';
import { isAllowedHref, isMediaSrc } from '../lib/links.js';
import { escapeHtmlInMarkdown, escapeMarkdownTitle } from '../lib/markdown.js';

/*
 * The text node, with its own Markdown serializer. tiptap-markdown's default turns every < and > into
 * &lt; and &gt;, which then show up verbatim in the .md copies ("revenue &gt; costs"). This keeps typed
 * characters as they are and only backslash-escapes a < or & that could read as HTML ("\<script>"),
 * which every Markdown renderer shows as the literal text.
 */
const MarkdownText = Node.create({
  name: 'text',
  group: 'inline',
  addStorage() {
    return {
      markdown: {
        serialize(state, node) {
          const inline = state.inlineContext;
          const startOfLine = inline ? inline.start && !inline.text : false;
          state.text(escapeHtmlInMarkdown(state.esc(node.text, startOfLine)), false);
        },
        parse: {}
      }
    };
  }
});

const SafeImage = Image.extend({
  parseHTML() {
    return [{ tag: 'img[src]', getAttrs: (el) => (isMediaSrc(el.getAttribute('src')) ? null : false) }];
  },
  addStorage() {
    return {
      markdown: {
        // A block image is its own paragraph in Markdown: ![alt](src "caption"), then a blank line.
        serialize(state, node) {
          const { src, alt, title } = node.attrs;
          state.write(`![${state.esc(alt || '')}](${String(src).replace(/[()]/g, '\\$&')}${title ? ` "${escapeMarkdownTitle(title)}"` : ''})`);
          state.closeBlock(node);
        },
        parse: {}
      }
    };
  }
});

/*
 * Pasted HTML is parsed by ProseMirror in a detached document (nothing runs there, and the schema drops
 * unknown nodes). Stripping scripts and on* attributes first means even that parse never sees a handler.
 * DOMParser documents are inert: no scripts run, no images load.
 */
function cleanPastedHTML(html) {
  // Chrome reports a CSP violation for an on* attribute even in an inert document, so the common forms
  // are cut from the string first; the DOM pass below removes anything that slipped through.
  const pre = String(html).replace(/<script[\s\S]*?<\/script\s*>/gi, '').replace(/[\s/]on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]*)/gi, ' ');
  const doc = new DOMParser().parseFromString(pre, 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,link,meta,template,noscript,svg,math').forEach((el) => el.remove());
  for (const el of doc.body.querySelectorAll('*')) {
    for (const { name } of [...el.attributes]) if (/^on/i.test(name) || name === 'style' || name === 'srcset') el.removeAttribute(name);
  }
  return doc.body.innerHTML;
}

export function createBodyEditor({ element, markdown, label, onUpdate, onSelection }) {
  return new Editor({
    element,
    injectCSS: false,
    content: markdown || '',
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        code: false, codeBlock: false, strike: false, underline: false, hardBreak: false, link: false, text: false
      }),
      MarkdownText,
      Link.configure({
        openOnClick: false,
        autolink: false,
        linkOnPaste: false,
        HTMLAttributes: { target: null, rel: null },
        isAllowedUri: (url) => isAllowedHref(url)
      }),
      SafeImage.configure({ inline: false, allowBase64: false }),
      Markdown.configure({ html: false, tightLists: true, bulletListMarker: '-', linkify: false, breaks: false, transformPastedText: true, transformCopiedText: false })
    ],
    editorProps: {
      transformPastedHTML: cleanPastedHTML,
      attributes: { class: 'prose editor__surface', 'aria-label': label, 'aria-multiline': 'true', spellcheck: 'true' }
    },
    onUpdate: ({ editor }) => onUpdate?.(editor),
    onSelectionUpdate: ({ editor }) => onSelection?.(editor),
    onTransaction: ({ editor }) => onSelection?.(editor)
  });
}

export const getMarkdown = (editor) => editor.storage.markdown.getMarkdown();
