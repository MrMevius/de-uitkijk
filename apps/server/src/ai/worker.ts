import { spawn } from 'node:child_process';
import type { Camera } from '@uitkijk/shared';
import { RESELECT_S } from '../highlights/importer.ts';
import type { HighlightStore, StoredCandidate } from '../highlights/store.ts';
import { realPlates } from '../questions/vehicles.ts';
import { detailRegion, personPlace, type AiVerdict, type Describer } from './codex.ts';
import { checkVerdict, knownPlates, plateCertainties, plateMatches, type Register } from './knowledge.ts';
import type { Paths } from './movement.ts';

export interface AiWorkerOptions {
  cameras: Camera[];
  intervalMs?: number;
  /** Upper bound on AI calls per day, to stay well inside the plan's usage limits. */
  dailyCap?: number;
  maxAttempts?: number;
  /** Epoch seconds. */
  now?: () => number;
  log?: (msg: string) => void;
  /** Shown in the status. */
  model?: string;
  /** Household facts for the prompt. */
  facts?: () => string[];
  /** The household register: plates Frigate read are matched against it and the answer is checked (since 0.30.0). */
  register?: () => Register;
  /** A better still for the AI (full-resolution recording frame); falls back to the stored thumbnail. */
  still?: (c: StoredCandidate) => Promise<Uint8Array | undefined>;
  /** Whether the vehicle arrives or leaves (since 0.46.0) and how the person walked (since 0.49.0), from Frigate's paths. */
  paths?: (c: StoredCandidate) => Promise<Paths>;
  /** Converts the stored WebP thumbnail to JPEG; override in tests. */
  toJpeg?: (webp: Uint8Array) => Promise<Uint8Array>;
  /** Crops the enlarged detail around a small person; override in tests (since 0.39.2). */
  crop?: (jpeg: Uint8Array, region: number[]) => Promise<Uint8Array>;
  /** AI calls logged today per purpose (the AI log), so the cap survives a restart (since 0.31.0). */
  callsToday?: () => Record<'beschrijving' | 'feit' | 'huishouden', number>;
}

export interface AiStatus {
  enabled: true;
  provider: 'codex';
  model: string;
  callsToday: number;
  dailyCap: number;
  lastSuccessAt: number | null;
  lastError: string | null;
  pending: number;
  /** Until when the worker waits after the plan's usage limit (epoch seconds), since 0.51.1. */
  pausedUntil?: number | null;
  /** Other AI calls today, outside the description cap: facts from answers and household bundling. */
  otherCallsToday?: { feit: number; huishouden: number };
}

/** Crops a region ([x, y, w, h] fractions) out of a JPEG and scales it to at most 1024 px wide, with ffmpeg. */
export const ffmpegCrop = (jpeg: Uint8Array, region: number[]): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    const [x, y, w, h] = region as [number, number, number, number];
    const vf = `crop=iw*${w}:ih*${h}:iw*${x}:ih*${y},scale='min(1024,iw)':-2`;
    const proc = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vf', vf, '-f', 'mjpeg', '-q:v', '3', 'pipe:1']);
    const out: Buffer[] = [];
    proc.stdout.on('data', (d: Buffer) => out.push(d));
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg exited ${code}`))));
    proc.stdin.end(Buffer.from(jpeg));
  });

/** WebP → JPEG with ffmpeg through pipes (no files). */
export const ffmpegToJpeg = (webp: Uint8Array): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-f', 'mjpeg', '-q:v', '3', 'pipe:1']);
    const out: Buffer[] = [];
    proc.stdout.on('data', (d: Buffer) => out.push(d));
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg exited ${code}`))));
    proc.stdin.end(Buffer.from(webp));
  });

/** Codex's answer when the ChatGPT plan's usage limit is reached ("You've hit your usage limit"). */
export const USAGE_LIMIT = /usage limit/i;
/** How long the worker waits after hitting it (since 0.51.1). */
export const USAGE_PAUSE_S = 3600;

const dayFormat = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'short', timeZone: 'Europe/Amsterdam' });
const timeFormat = new Intl.DateTimeFormat('nl-NL', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Amsterdam',
});

/**
 * Adds AI descriptions to highlights, one at a time, after rule-based selection (AI-1). Failures are
 * logged and retried a few times; they never affect live video, alerts or rule-based highlights (AI-7).
 */
export class AiWorker {
  private readonly store: HighlightStore;
  private readonly describe: Describer;
  private readonly opts: Required<Omit<AiWorkerOptions, 'cameras'>>;
  private readonly names: Map<string, string>;
  private readonly scenes: Map<string, string>;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private day = '';
  private callsToday = 0;
  private lastSuccessAt: number | null = null;
  private lastError: string | null = null;
  /** No calls before this moment (epoch seconds): the ChatGPT plan's usage limit was hit (since 0.51.1). */
  private pausedUntil = 0;

  constructor(store: HighlightStore, describe: Describer, options: AiWorkerOptions) {
    this.store = store;
    this.describe = describe;
    this.names = new Map(options.cameras.map((c) => [c.id, c.name]));
    this.scenes = new Map(options.cameras.flatMap((c) => (c.scene ? [[c.id, c.scene] as const] : [])));
    this.opts = {
      intervalMs: 120_000,
      dailyCap: 60,
      maxAttempts: 3,
      now: () => Date.now() / 1000,
      log: () => {},
      model: 'standaard',
      facts: () => [],
      register: () => ({ people: [], vehicles: [] }),
      still: async () => undefined,
      paths: async () => ({ movement: null, route: null }),
      toJpeg: ffmpegToJpeg,
      crop: ffmpegCrop,
      callsToday: () => ({ beschrijving: 0, feit: 0, huishouden: 0 }),
      ...options,
    };
  }

  start(): void {
    const loop = async () => {
      await this.runOnce().catch((err: Error) => this.opts.log(`ai: ${err.message}`));
      if (this.running) this.timer = setTimeout(loop, this.opts.intervalMs);
    };
    this.running = true;
    this.timer = setTimeout(loop, 10_000);
  }

  stop(): void {
    this.running = false;
    clearTimeout(this.timer);
  }

  status(): AiStatus {
    const logged = this.opts.callsToday();
    return {
      enabled: true,
      provider: 'codex',
      model: this.opts.model,
      callsToday: Math.max(logged.beschrijving, this.day === dayFormat.format(this.opts.now() * 1000) ? this.callsToday : 0),
      dailyCap: this.opts.dailyCap,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      pending: this.store.aiPending(this.opts.now() - RESELECT_S, this.opts.maxAttempts).length,
      otherCallsToday: { feit: logged.feit, huishouden: logged.huishouden },
      pausedUntil: this.pausedUntil > this.opts.now() ? this.pausedUntil : null,
    };
  }

  /**
   * The AI's checked verdict on one highlight, without storing it: the same still, enlargement, knowledge, prompt
   * and server checks as a real description. Used by the worker and by the evaluation (since 0.41.0), which leaves the
   * administrator's answer out (`withAnswer: false`) so it can be compared with it.
   */
  async verdictFor(c: StoredCandidate, { withAnswer = true }: { withAnswer?: boolean } = {}): Promise<{ raw: AiVerdict; verdict: AiVerdict }> {
    const webp = this.store.thumbnail(c.id);
    const still = await this.opts.still(c).catch(() => undefined);
    if (!still && !webp) throw new Error('no image');
    const register = this.opts.register();
    const facts = this.opts.facts();
    const plates = realPlates(c.plates);
    const matches = plateMatches(plates, register);
    const objects = c.labels.map((l) => l.replace(/-verified$/, ''));
    const annotation = withAnswer ? c.annotation : null;
    const image = still ?? (await this.opts.toJpeg(webp!));
    // A small person: an enlargement of where Frigate saw them, so the AI can tell a person from things (2026-11-17).
    const region = c.personBox && objects.includes('person') ? detailRegion(c.personBox) : null;
    const detail = region ? await this.opts.crop(image, region).catch(() => undefined) : undefined;
    const { movement, route } = await this.opts.paths(c).catch(() => ({ movement: null, route: null }));
    const answer = await this.describe(
      image,
      {
        cameraName: this.names.get(c.camera) ?? c.camera,
        ...(this.scenes.has(c.camera) ? { scene: this.scenes.get(c.camera)! } : {}),
        time: timeFormat.format(c.startTime * 1000),
        objects,
        recognized: c.subLabels,
        facts,
        ...(annotation ? { annotation } : {}),
        ...(plates.length ? { plates } : {}),
        ...(matches.length ? { certain: plateCertainties(matches, register) } : {}),
        ...(c.personBox && objects.includes('person') ? { personPlace: personPlace(c.personBox) } : {}),
        ...(movement ? { movement } : {}),
        ...(route && objects.includes('person') ? { route } : {}),
      },
      detail?.length ? detail : undefined,
    );
    // An administrator's answer outranks face recognition: no name is put in for it then.
    const verdict = checkVerdict(answer, {
      recognized: annotation ? [] : c.subLabels,
      // Older highlights were not counted: one person when Frigate reported one, as before 0.34.0.
      persons: c.personCount ?? (objects.includes('person') ? 1 : 0),
      matches,
      knownPlates: knownPlates(register, facts),
      vehicles: register.vehicles,
      people: register.people,
      plates,
      objects,
    });
    return { raw: answer, verdict };
  }

  /** Describes at most one highlight. Returns true when one was attempted. */
  async runOnce(): Promise<boolean> {
    const now = this.opts.now();
    const today = dayFormat.format(now * 1000);
    if (today !== this.day) {
      this.day = today;
      // After a restart the calls made earlier today still count.
      this.callsToday = this.opts.callsToday().beschrijving;
    }
    if (this.callsToday >= this.opts.dailyCap) return false;
    if (now < this.pausedUntil) return false;
    const next = this.store.aiPending(now - RESELECT_S, this.opts.maxAttempts)[0];
    if (!next) return false;
    if (!this.store.thumbnail(next.id)) return false;
    this.callsToday++;
    try {
      const { verdict } = await this.verdictFor(next);
      this.store.setAiResult(
        next.id,
        verdict.description,
        verdict.realEvent,
        now,
        verdict.vehicle ?? null,
        verdict.vehicleKnown ?? false,
        verdict.personMarker ?? null,
        verdict.vehicles ?? [],
        verdict.personSeen ?? null,
      );
      this.lastSuccessAt = now;
      this.lastError = null;
    } catch (err) {
      this.lastError = (err as Error).message.slice(0, 300);
      // The plan's usage limit (2026-11-30): three tries two minutes apart left four highlights without a description
      // for good. Now the worker waits an hour and the attempt does not count.
      if (USAGE_LIMIT.test(this.lastError)) this.pausedUntil = now + USAGE_PAUSE_S;
      else this.store.setAiFailure(next.id, this.opts.maxAttempts, now);
      this.opts.log(`ai: highlight ${next.id}: ${this.lastError}`);
    }
    return true;
  }
}
