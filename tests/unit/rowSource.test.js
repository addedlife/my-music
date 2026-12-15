import { describe, it, expect } from 'vitest';
import { rowSource } from '../../src/utils/normalize.js';

describe('rowSource: the short source form on Library list rows', () => {
  it('shows the model and the SG path, without the engine', () => {
    expect(rowSource('Suno 4.5 (chirp-auk / SG Fusion)')).toBe('Suno 4.5 (via SG Fusion)');
    expect(rowSource('Suno 4.5+ (chirp-bluejay / SG FusionPlus)')).toBe('Suno 4.5+ (via SG FusionPlus)');
    expect(rowSource('Suno 4.5 (SG Fusion)')).toBe('Suno 4.5 (via SG Fusion)');
  });
  it('keeps the current short model for anything else, and shows nothing for no model', () => {
    expect(rowSource('Model Alpha (demo)')).toBe('Model Alpha');
    expect(rowSource('Suno 4.5')).toBe('Suno 4.5');
    expect(rowSource('')).toBe('');
    expect(rowSource(undefined)).toBe('');
  });
});
