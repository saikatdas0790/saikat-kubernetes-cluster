import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compile } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';

const filename = fileURLToPath(
  new URL('./AgentPFace.svelte', import.meta.url)
);
const source = readFileSync(filename, 'utf8');
const { css } = compile(source, { filename });

describe('AgentPFace', () => {
  it('does not clip the head to a rounded frame', () => {
    const faceRule = css?.code.match(/\.agent-p-face[^{]*\{([^}]*)\}/)?.[1];

    expect(faceRule).toBeDefined();
    expect(faceRule).not.toMatch(/border-radius/);
    expect(faceRule).not.toMatch(/overflow\s*:\s*hidden/);
  });
});