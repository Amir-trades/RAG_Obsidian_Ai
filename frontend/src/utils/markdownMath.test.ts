import { describe, expect, it } from 'vitest';
import { normalizeLatexDelimiters } from './markdownMath';

describe('normalizeLatexDelimiters', () => {
  it('normalizes inline-placed display math $$...$$ onto block lines so remark-math renders display fractions cleanly', () => {
    const input =
      'Kritische Menge ($x_{\\text{krit}}$): $$x_{\\text{krit}} = \\frac{K_{f,2} - K_{f,1}}{k_{v,1} - k_{v,2}}$$';
    const output = normalizeLatexDelimiters(input);
    expect(output).toContain('Kritische Menge ($x_{\\text{krit}}$):');
    expect(output).toContain(
      '\n\n$$\nx_{\\text{krit}} = \\frac{K_{f,2} - K_{f,1}}{k_{v,1} - k_{v,2}}\n$$\n\n',
    );
  });

  it('converts \\(...\\) and \\[...\\] delimiters while leaving code blocks and inline code untouched', () => {
    const input = [
      'Inline \\(a^2 + b^2 = c^2\\) und Block:',
      '\\[',
      'x_{\\text{BEP}} = \\frac{K_f}{p - k_v}',
      '\\]',
      'Inline code `\\(nicht umwandeln\\)` bleibt roh.',
      '```tex',
      '\\[nicht umwandeln\\]',
      '```',
    ].join('\n');

    const output = normalizeLatexDelimiters(input);
    expect(output).toContain('Inline $a^2 + b^2 = c^2$ und Block:');
    expect(output).toContain('$$\nx_{\\text{BEP}} = \\frac{K_f}{p - k_v}\n$$');
    expect(output).toContain('`\\(nicht umwandeln\\)`');
    expect(output).toContain('```tex\n\\[nicht umwandeln\\]\n```');
  });

  it('leaves standard single-dollar inline formulas unchanged', () => {
    const input = 'Stückkosten: $k(x) = \\frac{K(x)}{x} = \\frac{K_f}{x} + k_v$';
    expect(normalizeLatexDelimiters(input)).toBe(input);
  });
});
