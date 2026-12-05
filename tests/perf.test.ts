import { describe, it, expect } from 'vitest';
import {
  summarizeFrames, recommendQuality, describeSample, MIN_MS,
  FPS_HIGH, FPS_MEDIUM, P95_HIGH_MS, P95_MEDIUM_MS,
} from '../client/src/perf';

const frames = (ms: number, n: number): number[] => new Array(n).fill(ms);

describe('mesure de performance', () => {
  it('summarizeFrames : FPS moyen cohérent', () => {
    const s = summarizeFrames(frames(16.7, 60)); // ~60 fps
    expect(s.frames).toBe(60);
    expect(s.avgFps).toBeCloseTo(59.9, 0);
    expect(s.p95Ms).toBeCloseTo(16.7, 1);
    expect(s.worstMs).toBeCloseTo(16.7, 1);
  });

  it('summarizeFrames : le p95 révèle les à-coups que la moyenne cache', () => {
    const stuttery = [...frames(10, 95), ...frames(120, 5)]; // 5 frames à 120 ms
    const s = summarizeFrames(stuttery);
    expect(s.p95Ms).toBe(120);
    expect(s.worstMs).toBe(120);
    expect(s.avgFps).toBeGreaterThan(40); // la moyenne est trompeuse…
    expect(s.p95Ms).toBeGreaterThan(P95_HIGH_MS); // …le p95 non
  });

  it('summarizeFrames : échantillon vide ou dégénéré', () => {
    expect(summarizeFrames([])).toEqual({ frames: 0, totalMs: 0, avgFps: 0, p95Ms: 0, worstMs: 0 });
    expect(summarizeFrames([0, 0]).avgFps).toBe(0); // division par zéro évitée
  });

  it('recommendQuality : trois paliers cohérents', () => {
    expect(recommendQuality(summarizeFrames(frames(16, 120)))).toBe('high');
    expect(recommendQuality(summarizeFrames(frames(24, 120)))).toBe('medium');
    expect(recommendQuality(summarizeFrames(frames(50, 120)))).toBe('low');
  });

  it('recommendQuality : ne surestime pas quand le matériel rame', () => {
    // 65 fps moyens mais ~7 % de frames à 90 ms -> pas la qualité haute
    const s = summarizeFrames([...frames(10, 112), ...frames(90, 8)]);
    expect(s.avgFps).toBeGreaterThan(FPS_HIGH);
    expect(recommendQuality(s)).not.toBe('high');
  });

  it('recommendQuality : mesure trop courte -> on ne conclut pas', () => {
    const short = summarizeFrames(frames(10, 5)); // 50 ms de mesure : inexploitable
    expect(short.totalMs).toBeLessThan(MIN_MS);
    expect(recommendQuality(short)).toBe('medium');
    expect(recommendQuality(summarizeFrames([]))).toBe('medium');
  });

  it('recommendQuality : très peu de frames sur une vraie durée = machine qui rame', () => {
    // 3 s à ~2 fps : seulement 6 frames, mais la conclusion est claire -> basse
    const slow = summarizeFrames(frames(500, 6));
    expect(slow.totalMs).toBeGreaterThanOrEqual(MIN_MS);
    expect(recommendQuality(slow)).toBe('low');
  });

  it('les seuils sont ordonnés (médium entre les deux)', () => {
    expect(FPS_MEDIUM).toBeLessThan(FPS_HIGH);
    expect(P95_MEDIUM_MS).toBeGreaterThan(P95_HIGH_MS);
  });

  it('describeSample : résumé lisible', () => {
    expect(describeSample(summarizeFrames([]))).toMatch(/aucune/);
    expect(describeSample(summarizeFrames(frames(16, 30)))).toMatch(/fps/);
  });
});
