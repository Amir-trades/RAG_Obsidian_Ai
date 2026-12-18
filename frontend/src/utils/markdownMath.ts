const CODE_SEGMENT_REGEX = /(```[\s\S]*?```|`[^`\n]+`)/g;

/**
 * Normalizes LaTeX delimiters in Markdown outside of code blocks/inline code:
 * - Converts \[...\] into block $$...$$
 * - Converts \(...\) into inline $...$
 * - Moves inline-placed $$...$$ onto standalone block lines so remark-math
 *   renders display fractions and equations cleanly.
 */
export function normalizeLatexDelimiters(markdown: string): string {
  if (!markdown) return markdown;

  const segments = markdown.split(CODE_SEGMENT_REGEX);
  return segments
    .map((segment, index) => {
      // Odd indices are captured code fences / inline code spans — keep verbatim
      if (index % 2 === 1) {
        return segment;
      }

      let out = segment;

      // Convert \[ ... \] display math to fenced $$ block
      out = out.replace(/\\\[([\s\S]*?)\\\]/g, (_match, expr: string) => {
        const clean = expr.trim();
        return `\n\n$$\n${clean}\n$$\n\n`;
      });

      // Convert \( ... \) inline math to $...$
      out = out.replace(/\\\((.+?)\\\)/g, (_match, expr: string) => {
        return `$${expr.trim()}$`;
      });

      // Promote inline-placed $$...$$ (e.g. "Break-Even-Point: $$x = \frac{a}{b}$$")
      // onto standalone display math lines for remark-math
      out = out.replace(/\$\$([^\n$]+?)\$\$/g, (_match, expr: string) => {
        const clean = expr.trim();
        return `\n\n$$\n${clean}\n$$\n\n`;
      });

      return out;
    })
    .join('');
}
