/*
 * Text typed in the editor is stored as Markdown. A "<" that could open a tag, autolink or comment, and an "&"
 * that would read as an entity, get a backslash so they stay literal characters ("\<script>" renders as the
 * text <script>). Everything else ("a < b", "revenue > costs", "R&D") is stored as typed.
 */
/** An image caption as a Markdown title: backslash first, then the quote, so a trailing \ cannot close the title. */
export const escapeMarkdownTitle = (title) => String(title ?? '').replace(/[\\"]/g, '\\$&');

export const escapeHtmlInMarkdown = (text) => String(text ?? '')
  .replace(/<(?=[A-Za-z/!?])/g, '\\<')
  .replace(/&(?=#?[A-Za-z0-9]+;)/g, '\\&');
