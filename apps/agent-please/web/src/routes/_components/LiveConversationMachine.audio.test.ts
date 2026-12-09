import { describe, expect, test } from 'vitest';
import {
  downsampleLinear,
  encodePcm16Bytes,
  floatToPcm16,
  pcm16ToFloat32
} from './LiveConversationMachine.js';

describe('live audio helpers', () => {
  test('converts floating point samples to clamped PCM16', () => {
    const pcm = floatToPcm16(
      new Float32Array([-2, -1, -0.5, 0, 0.5, 1, 2])
    );

    expect(Array.from(pcm)).toEqual([
      -32768,
      -32768,
      -16384,
      0,
      16384,
      32767,
      32767
    ]);
  });

  test('round-trips PCM16 through floating point', () => {
    const pcm = new Int16Array([-32768, -12345, 0, 12345, 32767]);
    const floats = pcm16ToFloat32(pcm);
    const roundTripped = floatToPcm16(floats);

    expect(Array.from(roundTripped)).toEqual(Array.from(pcm));
  });

  test('downsamples linearly to the target rate', () => {
    const input = new Float32Array([0, 0.25, 0.5, 0.75, 1, 0.5, 0, -0.5]);
    const output = downsampleLinear(input, 48_000, 24_000);

    expect(output.length).toBe(4);
    expect(output[0]).toBeCloseTo(0);
    expect(output[1]).toBeCloseTo(0.5);
    expect(output[2]).toBeCloseTo(1);
    expect(output[3]).toBeCloseTo(0);
  });

  test('returns a copy when the sample rate is unchanged', () => {
    const input = new Float32Array([0.1, -0.1]);
    const output = downsampleLinear(input, 24_000, 24_000);

    expect(output).not.toBe(input);
    expect(Array.from(output)).toEqual(Array.from(input));
  });

  test('rejects invalid sample rates', () => {
    expect(() => downsampleLinear(new Float32Array([0]), 0, 24_000)).toThrow(
      'Sample rates must be positive.'
    );
  });

  test('encodes 48kHz float audio as 24kHz PCM16 bytes', () => {
    const samples = new Float32Array(48);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = Math.sin((index / 48) * Math.PI * 2);
    }

    const bytes = encodePcm16Bytes(samples, 48_000);
    const pcm = new Int16Array(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength / 2
    );
    const decoded = pcm16ToFloat32(pcm);

    expect(bytes.length).toBe(48);
    expect(decoded.length).toBe(24);
    expect(decoded[0]).toBeCloseTo(0, 3);
    expect(decoded[6]).toBeCloseTo(1, 2);
  });
});