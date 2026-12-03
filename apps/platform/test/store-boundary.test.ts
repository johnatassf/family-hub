// Contrato da loja com o resto do app (#2): a loja só usa o núcleo (core, ui, shared) e bibliotecas;
// nunca o financeiro pessoal. E o financeiro, o núcleo e a interface comum nunca importam a loja.
import { describe, expect, it } from 'vitest';

const store = import.meta.glob('../../../packages/store/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const others = import.meta.glob(['../../../packages/{finance,core,ui,shared}/src/**/*.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const imports = (src: string) => [...src.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);
const ALLOWED_FAMILIA = new Set(['@familia/core', '@familia/ui', '@familia/shared']);

describe('fronteira do pacote da loja', () => {
  it('encontra os arquivos', () => {
    expect(Object.keys(store).length).toBeGreaterThan(20);
    expect(Object.keys(others).length).toBeGreaterThan(20);
  });

  it('a loja só importa o núcleo, bibliotecas e os próprios arquivos', () => {
    const bad: string[] = [];
    for (const [file, src] of Object.entries(store)) {
      for (const spec of imports(src)) {
        if (spec.startsWith('.')) {
          // Caminho relativo não pode sair do pacote.
          const depth = file.replace(/^.*packages\/store\/src\//, '').split('/').length - 1;
          const ups = spec.split('/').filter((p) => p === '..').length;
          if (ups > depth) bad.push(`${file}: ${spec}`);
        } else if (spec.startsWith('@familia/') && !ALLOWED_FAMILIA.has(spec)) bad.push(`${file}: ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('ninguém do núcleo ou do financeiro importa a loja', () => {
    const bad = Object.entries(others).flatMap(([file, src]) => imports(src).filter((s) => s.startsWith('@familia/store') || s.includes('packages/store')).map((s) => `${file}: ${s}`));
    expect(bad).toEqual([]);
  });
});
