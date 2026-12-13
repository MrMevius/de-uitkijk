import type { Camera, CameraSpot } from '@uitkijk/shared';
import {
  buildBaseline,
  FEEDBACK_WINDOW_S,
  feedbackAdjustment,
  feedbackKey,
  groupItems,
  KNOWN_FACTOR,
  plainLabels,
  scoreGroup,
  selectHighlights,
  SELECTION,
  type Baseline,
  type Candidate,
  type ReviewItem,
} from './selection.ts';
import { realPlates } from '../questions/vehicles.ts';
import type { CandidateRecord, HighlightStore, StoredCandidate } from './store.ts';
import { NEAR_S, visitIdentity } from '../questions/visit.ts';

export interface ImporterOptions {
  frigateUrl: string;
  cameras: Camera[];
  intervalMs?: number;
  /** Wait this long after an alert ends before importing it, so neighbouring alerts can be grouped. */
  settleS?: number;
  fetch?: typeof fetch;
  /** Epoch seconds. */
  now?: () => number;
  log?: (msg: string) => void;
  /**
   * Thumbnail from the recording (WebP) when Frigate no longer has a snapshot of any of the highlight's
   * detections: Frigate drops short tracked objects, its recordings stay much longer (2026-11-09).
   */
  recordingThumbnail?: (c: StoredCandidate) => Promise<Uint8Array | undefined>;
}

interface FrigateReview {
  id: string;
  camera: string;
  start_time: number;
  end_time: number | null;
  severity: string;
  data: { objects?: string[]; sub_labels?: string[]; detections?: string[]; thumb_time?: number };
}

export interface FrigateEvent {
  id: string;
  top_score?: number | null;
  /** For a vehicle with a known plate (`lpr.known_plates`): its name. */
  sub_label?: string | [string, number] | null;
  label?: string;
  camera?: string;
  start_time?: number;
  data?: {
    top_score?: number | null;
    recognized_license_plate?: string | null;
    box?: number[];
    path_data?: [[number, number], number][];
  };
}

/**
 * The moment the AI still is taken from when the group has a person: where that person stood closest to their
 * best detection (path points are the bottom centre over time). A car's thumbnail time can be before the
 * person walked into view (2026-11-09: "a parked hatchback" while somebody walked past it).
 */
const bestPerson = (events: FrigateEvent[], camera: string) =>
  events
    .filter((e) => e.label === 'person' && e.camera === camera && e.data?.path_data?.length)
    .sort((a, b) => (b.data?.top_score ?? 0) - (a.data?.top_score ?? 0))[0];

export function personMoment(events: FrigateEvent[], camera: string): number | undefined {
  const best = bestPerson(events, camera);
  if (!best) return undefined;
  const bottom = (best.data!.box?.[1] ?? 0) + (best.data!.box?.[3] ?? 1);
  return [...best.data!.path_data!].sort((a, b) => Math.abs(a[0][1] - bottom) - Math.abs(b[0][1] - bottom))[0]![1];
}

/**
 * Start of the 30-second clip: where the person (seen best) appears, else the representative detection, never before
 * the alert. An alert can start long before the interesting part: on 2026-11-11 a parked car opened one at 07:44 and
 * the person walked by 75 s later, outside the clip. The AI still (`frameTime`) always falls inside the clip.
 */
export function clipStartFor(events: FrigateEvent[], camera: string, repEvent: string, alertStart: number, frameTime: number): number {
  const anchor = (bestPerson(events, camera) ?? events.find((e) => e.id === repEvent))?.start_time ?? alertStart;
  const start = Math.max(alertStart, anchor) - 2;
  return frameTime > start + 25 ? frameTime - 15 : start;
}

/**
 * Height of the largest person box on this camera as a fraction of the frame (Frigate's boxes are relative), 0 when
 * no person was detected there. A person far away (a few percent of the picture) cannot be recognised on the still.
 */
export function personSize(events: FrigateEvent[], camera: string): number {
  const heights = events.filter((e) => e.label === 'person' && e.camera === camera).map((e) => e.data?.box?.[3] ?? 0);
  return Math.round(Math.max(0, ...heights) * 1000) / 1000;
}

/**
 * Box of the person seen best on this camera ([x, y, width, height], fractions of the frame), the one the AI still is
 * taken for (since 0.39.0): the AI is told where to look, so it can say whether somebody really stands there.
 */
export function personBox(events: FrigateEvent[], camera: string): number[] | null {
  const box = bestPerson(events, camera)?.data?.box;
  return box?.length === 4 ? box.map((v) => Math.round(v * 1000) / 1000) : null;
}

/** How far the bottom centre of a detection moved, as the larger of its horizontal and vertical extent (fractions). */
const pathSpan = (e: FrigateEvent) => {
  const p = e.data?.path_data ?? [];
  if (!p.length) return 1;
  const xs = p.map((q) => q[0][0]);
  const ys = p.map((q) => q[0][1]);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
};

/** Box of a car that hardly moved, per Frigate camera (since 0.40.0). */
export type CarSpot = { camera: string; box: number[] };

/** Below this path span a car stood still (fraction of the frame); cars driving on or off moved more (0.43–0.84). */
const STILL_SPAN = 0.4;
/** A spot is a parking place when a car stood there in at least this many events the AI called noise. */
const PARKING_HITS = 2;
const PARKING_IOU = 0.7;
export const PARKING_DAYS = 7;
/** Score penalty for a car standing on a parking place, without a person (since 0.40.0). */
export const PARKING_PENALTY = 2;

/** Whether a vehicle arrives or leaves, from Frigate's path on a camera that sees the way to the street. */
export type Movement = 'komt aan' | 'vertrekt';

const VEHICLE_LABELS = new Set(['car', 'motorcycle', 'bicycle']);
/** A vehicle that moved at least this far drove (fraction of the frame); departures on the Oprit move about 0.38. */
const MOVED_SPAN = 0.2;

/**
 * Arrival or departure of the vehicles in a group (since 0.46.0): a path that starts at the camera's street side and
 * ends elsewhere arrives, the other way round leaves. Null when no vehicle moved that way or they disagree. On
 * 2026-12-09 the AI described a car leaving at 19:12 and coming back at 21:14 nearly the same ("rijdt over de oprit").
 */
export function vehicleMovement(events: FrigateEvent[], streetOf: (frigateCamera: string) => number[][] | undefined): Movement | null {
  const found = new Set<Movement>();
  for (const e of events) {
    const street = e.camera ? streetOf(e.camera) : undefined;
    const path = e.data?.path_data ?? [];
    if (!street?.length || !VEHICLE_LABELS.has(e.label ?? '') || path.length < 2 || pathSpan(e) < MOVED_SPAN) continue;
    const at = ([x, y]: [number, number]) => street.some(([x0, y0, x1, y1]) => x >= x0! && x <= x1! && y >= y0! && y <= y1!);
    const from = at(path[0]![0]);
    const to = at(path.at(-1)![0]);
    if (from && !to) found.add('komt aan');
    if (to && !from) found.add('vertrekt');
  }
  return found.size === 1 ? [...found][0]! : null;
}

/** Below this path span a person hardly moved: no route (fraction of the frame). */
const ROUTE_SPAN = 0.15;
/** A path point this close to the border is where the person came into or went out of view. */
const EDGE = 0.03;
const PLACES = [
  ['linksboven', 'boven in het midden', 'rechtsboven'],
  ['links in het midden', 'in het midden', 'rechts in het midden'],
  ['linksonder', 'onder in het midden', 'rechtsonder'],
];

/**
 * How the person the still is taken for moved through the picture, in words for the prompt (since 0.49.0): "kwam
 * rechtsonder het beeld in en liep naar boven in het midden, van de camera af". The AI sees one still; on 2026-12-12
 * at the front door it wrote "loopt naar de voordeur" for somebody walking away from the camera above that door.
 * Image terms, because at Achter het huis 1 the bottom edge is the street for cars but the house for people; since
 * 0.51.0 a start or end in one of the camera's named spots says that place instead ("kwam vanaf het huis en liep naar
 * de carport").
 */
export function personRoute(events: FrigateEvent[], camera: string, spots: CameraSpot[] = []): string | null {
  const person = bestPerson(events, camera);
  const path = person?.data?.path_data ?? [];
  if (path.length < 3 || pathSpan(person!) < ROUTE_SPAN) return null;
  const third = (v: number) => Math.min(2, Math.max(0, Math.floor(v * 3)));
  const place = ([x, y]: [number, number]) => PLACES[third(y)]![third(x)]!;
  const spot = ([x, y]: [number, number]) => spots.find(({ box: [x0, y0, x1, y1] }) => x >= x0! && x <= x1! && y >= y0! && y <= y1!)?.name;
  const edge = ([x, y]: [number, number]) => x <= EDGE || x >= 1 - EDGE || y <= EDGE || y >= 1 - EDGE;
  const from = path[0]![0];
  const to = path.at(-1)![0];
  const dy = to[1] - from[1];
  const depth = dy > 0.1 ? 'naar de camera toe' : dy < -0.1 ? 'van de camera af' : '';
  const [fromSpot, toSpot] = [spot(from), spot(to)];
  // Staying in one spot, or within one ninth of the picture: only the depth says something.
  if (fromSpot && fromSpot === toSpot) return depth ? `bleef bij ${fromSpot} en liep ${depth}` : null;
  const start = fromSpot ? `kwam vanaf ${fromSpot}` : edge(from) ? `kwam ${place(from)} het beeld in` : `begon ${place(from)} in beeld`;
  if (!fromSpot && !toSpot && place(from) === place(to)) return depth ? `${start} en liep ${depth}` : null;
  const end = toSpot ? `liep naar ${toSpot}` : edge(to) ? `liep ${place(to)} het beeld uit` : `liep naar ${place(to).replace(/^in het midden$/, 'het midden')}`;
  return `${start} en ${end}${depth ? `, ${depth}` : ''}`;
}

/** Cars of the group with their boxes; `still` is false when any of them moved. */
export function carSpots(events: FrigateEvent[]): { spots: CarSpot[]; still: boolean } {
  const cars = events.filter((e) => e.label === 'car' && e.camera && e.data?.box?.length === 4);
  return {
    spots: cars.map((e) => ({ camera: e.camera!, box: e.data!.box!.map((v) => Math.round(v * 1000) / 1000) })),
    still: cars.length > 0 && cars.every((e) => pathSpan(e) < STILL_SPAN),
  };
}

const iou = (a: number[], b: number[]) => {
  const [ax, ay, aw, ah] = a as [number, number, number, number];
  const [bx, by, bw, bh] = b as [number, number, number, number];
  const ix = Math.max(0, Math.min(ax + aw, bx + bw) - Math.max(ax, bx));
  const iy = Math.max(0, Math.min(ay + ah, by + bh) - Math.max(ay, by));
  const inter = ix * iy;
  const union = aw * ah + bw * bh - inter;
  return union > 0 ? inter / union : 0;
};

/**
 * A car that stood still where cars stood in at least two earlier events the AI called noise (a parking place).
 * Measured on 2026-11-04..17 (147 car-only events the AI judged): 39 of 92 noise events, 1 of 55 real ones, no 👍.
 * The path span alone did not separate them: far-away moving cars hardly move in the picture.
 */
export function onParkingPlace(spots: CarSpot[], noiseSpots: CarSpot[]): boolean {
  return spots.some((s) => noiseSpots.filter((n) => n.camera === s.camera && iou(n.box, s.box) >= PARKING_IOU).length >= PARKING_HITS);
}

/**
 * How many people Frigate tracked at most on one camera of the group (since 0.34.0). A name from face recognition is
 * only put in the description when there was one; the labels say "person" once however many there were.
 */
export function personCount(events: FrigateEvent[]): number {
  const perCamera = new Map<string, number>();
  for (const e of events) if (e.label === 'person') perCamera.set(e.camera ?? '', (perCamera.get(e.camera ?? '') ?? 0) + 1);
  return Math.max(0, ...perCamera.values());
}

/** Names Frigate put on non-person detections: a known plate's name ("Tesla Model 3 van Mark"), not a face. */
export function vehicleNames(events: FrigateEvent[]): Set<string> {
  const names = new Set<string>();
  for (const e of events) {
    if (e.label === 'person' || !e.sub_label) continue;
    names.add(Array.isArray(e.sub_label) ? e.sub_label[0] : e.sub_label);
  }
  return names;
}

/** Plates Frigate's LPR read on these detections, upper case without spaces or dashes, deduplicated. */
export function platesOf(events: FrigateEvent[]): string[] {
  return realPlates(events.map((e) => e.data?.recognized_license_plate ?? ''));
}

/** Selection, feedback and known factors are recalculated over this period; older highlights stay as they are. */
export const RESELECT_S = 2 * 86400;

/** How long a settled group waits for a neighbouring alert that is still running (since 0.34.0). */
export const HOLD_S = 10 * 60;

/**
 * A stored candidate as the selection sees it. Noise and 👎 only hold back candidates with nothing new; 👍 and
 * answered highlights stay highlights (since 0.34.0).
 */
export const asCandidate = (c: StoredCandidate): Candidate => ({
  id: c.id,
  startTime: c.startTime,
  cameras: c.cameras,
  score: c.score,
  labels: plainLabels(c.labels),
  rejected: c.aiRealEvent === false || c.feedback === -1,
  pinned: c.selected && (c.feedback === 1 || c.annotation !== null),
});

/**
 * A person in the event nobody identified: Frigate recognised no face and no administrator named anyone. A known
 * vehicle does not make such an event known (since 0.34.0: "Een persoon loopt langs de rode Tesla" counted low).
 */
const unknownPerson = (c: StoredCandidate) =>
  plainLabels(c.labels).includes('person') && c.subLabels.length === 0 && !c.annotationKnown;

const AMSTERDAM_HOUR =new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Amsterdam' });
export const hourInAmsterdam = (epochS: number) => Number(AMSTERDAM_HOUR.format(epochS * 1000));

const OBJECT_NL: Record<string, string> = { person: 'Persoon', car: 'Auto' };

/** Short Dutch description from rules (AI descriptions are a later phase). */
export function describe(items: ReviewItem[], cameraName: (frigate: string) => string): string {
  const names = [...new Set(items.flatMap((i) => i.subLabels))];
  const objects = [...new Set(items.flatMap((i) => i.objects.map((o) => o.replace(/-verified$/, ''))))];
  const subject = names.length
    ? names.join(' en ')
    : objects.map((o, n) => (n === 0 ? OBJECT_NL[o] ?? o : (OBJECT_NL[o] ?? o).toLowerCase())).join(' en ') || 'Beweging';
  const places = [...new Set(items.map((i) => cameraName(i.camera)))];
  const where = places.length === 1 ? `bij ${places[0]}` : `bij ${places[0]}, daarna ${places.slice(1).join(', ')}`;
  const hour = hourInAmsterdam(items[0]!.startTime);
  return `${subject} ${where}${hour >= 23 || hour < 6 ? ", 's nachts" : ''}`;
}

/**
 * Turns Frigate alerts into highlight candidates.
 *
 * - Starts at the first activation (never imports older events) and keeps a cursor, so alerts missed
 *   during an outage are caught up; processed review ids make every import idempotent.
 * - Groups alerts across cameras, scores them, picks the representative camera by the best detection
 *   score, then re-runs selection over the last two days and fetches thumbnails for new highlights.
 */
export class HighlightImporter {
  private readonly store: HighlightStore;
  private readonly opts: Required<Omit<ImporterOptions, 'cameras' | 'recordingThumbnail'>> & Pick<ImporterOptions, 'recordingThumbnail'>;
  private readonly byFrigate: Map<string, Camera>;
  private baseline: Baseline = new Map();
  private baselineAt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  /** For monitoring: last successful import cycle (epoch seconds) and last error. */
  lastOkAt: number | null = null;
  lastError: string | null = null;

  constructor(store: HighlightStore, options: ImporterOptions) {
    this.store = store;
    this.byFrigate = new Map(options.cameras.filter((c) => c.frigateCamera).map((c) => [c.frigateCamera!, c]));
    this.opts = {
      intervalMs: 60_000,
      settleS: 60,
      fetch: globalThis.fetch,
      now: () => Date.now() / 1000,
      log: () => {},
      ...options,
      frigateUrl: options.frigateUrl.replace(/\/$/, ''),
    };
  }

  start(): void {
    const loop = async () => {
      await this.runOnce().then(
        () => {
          this.lastOkAt = this.opts.now();
          this.lastError = null;
        },
        (err: Error) => {
          this.lastError = err.message.slice(0, 200);
          this.opts.log(`highlights: ${err.message}`);
        },
      );
      if (this.running) this.timer = setTimeout(loop, this.opts.intervalMs);
    };
    this.running = true;
    void loop();
  }

  stop(): void {
    this.running = false;
    clearTimeout(this.timer);
  }

  private async get<T>(path: string): Promise<T> {
    const res = await this.opts.fetch(`${this.opts.frigateUrl}${path}`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Frigate ${path.split('?')[0]} HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  private toItem(r: FrigateReview): ReviewItem {
    return {
      id: r.id,
      camera: r.camera,
      startTime: r.start_time,
      endTime: r.end_time ?? r.start_time,
      // "person-verified" (a recognised face) is a person: one spelling for scores, prompts and questions (0.34.0).
      objects: plainLabels(r.data.objects ?? []),
      subLabels: r.data.sub_labels ?? [],
      detections: r.data.detections ?? [],
      ...(typeof r.data.thumb_time === 'number' ? { thumbTime: r.data.thumb_time } : {}),
    };
  }

  private async refreshBaseline(now: number): Promise<void> {
    if (now - this.baselineAt < 3600 && this.baseline.size) return;
    const after = now - SELECTION.baselineDays * 86400;
    const items = await this.get<FrigateReview[]>(`/api/review?severity=alert&after=${after}&before=${now}&limit=10000`);
    this.baseline = buildBaseline(
      items.filter((r) => this.byFrigate.has(r.camera)).map((r) => ({ camera: r.camera, startTime: r.start_time })),
      hourInAmsterdam,
    );
    this.baselineAt = now;
  }

  /** One import cycle. Returns the number of new candidates. */
  async runOnce(): Promise<number> {
    const now = this.opts.now();
    let activated = Number(this.store.getMeta('activated_at'));
    if (!activated) {
      activated = now;
      this.store.setMeta('activated_at', String(now));
      this.opts.log(`highlights: activated at ${new Date(now * 1000).toISOString()}; earlier events are not imported`);
    }
    const cursor = Math.max(activated, Number(this.store.getMeta('cursor')) || activated);

    await this.refreshBaseline(now);
    const reviews = await this.get<FrigateReview[]>(
      `/api/review?severity=alert&after=${cursor - 300}&before=${now}&limit=2000`,
    );
    const relevant = reviews.filter((r) => this.byFrigate.has(r.camera) && r.start_time >= activated);
    const settled = relevant.filter((r) => r.end_time !== null && r.end_time < now - this.opts.settleS);
    const pending = settled.filter((r) => !this.store.isProcessed(r.id)).map((r) => this.toItem(r));
    const unsettled = relevant.filter((r) => r.end_time === null || r.end_time >= now - this.opts.settleS);

    let created = 0;
    const waiting: number[] = [];
    for (const group of groupItems(pending)) {
      // An alert still running that started before this group ended (+30 s) belongs to it: wait for it, at most
      // `HOLD_S` after the group ended. Until 0.34.0 the group was imported without it, so one visit gave two
      // highlights (46 of 353 candidates in the week to 2026-11-13).
      const groupStart = Math.min(...group.map((i) => i.startTime));
      const groupEnd = Math.max(...group.map((i) => i.endTime));
      const joins = unsettled.some((r) => r.start_time <= groupEnd + SELECTION.groupGapS);
      if (joins && now - groupEnd < HOLD_S) {
        waiting.push(groupStart);
        continue;
      }
      await this.importGroup(group);
      created++;
    }

    // Next time start from the oldest alert that could not be processed yet.
    const open = [...unsettled.map((r) => r.start_time), ...waiting];
    const nextCursor = open.length ? Math.min(...open) : now - this.opts.settleS;
    if (nextCursor > cursor) this.store.setMeta('cursor', String(nextCursor));

    await this.reselect(now);
    return created;
  }

  private async importGroup(group: ReviewItem[]): Promise<void> {
    const detectionIds = group.flatMap((i) => i.detections);
    // One request per detection: Frigate's /api/events has no id filter (an `ids` parameter is ignored and
    // returns the latest events of all cameras; found 2026-11-09). A detection Frigate removed is skipped.
    const events = (
      await Promise.all(detectionIds.map((id) => this.get<FrigateEvent>(`/api/events/${encodeURIComponent(id)}`).catch(() => undefined)))
    ).filter((e): e is FrigateEvent => e !== undefined);
    // Names Frigate put on vehicles (known plates, synced from the register since 0.35.0) are no faces.
    const vehicles = vehicleNames(events);
    const items = vehicles.size ? group.map((i) => ({ ...i, subLabels: i.subLabels.filter((n) => !vehicles.has(n)) })) : group;
    const scored = scoreGroup(items, this.baseline, hourInAmsterdam);
    // Parked cars that keep becoming alerts (since 0.40.0): a car-only group on a known parking place counts low.
    const cars = carSpots(events);
    if (cars.still && !events.some((e) => e.label === 'person' || e.label === 'bicycle' || e.label === 'motorcycle')) {
      const since = Math.min(...group.map((i) => i.startTime)) - PARKING_DAYS * 86400;
      if (onParkingPlace(cars.spots, this.store.noiseCarSpots(since))) {
        scored.score = Math.round((scored.score - PARKING_PENALTY) * 100) / 100;
        scored.reasons.push('auto op vaste parkeerplek');
      }
    }
    // Representative: the alert with the most confident detection, a person before anything else (since 0.34.0: a
    // parked car at 0.9 won from a person at 0.8 on another camera); on a tie the longer one.
    const hasPerson = events.some((e) => e.label === 'person');
    const scoreOf = new Map(
      events.map((e) => [e.id, (e.data?.top_score ?? e.top_score ?? 0) - (hasPerson && e.label !== 'person' ? 1 : 0)]),
    );
    let rep = items[0]!;
    let repEvent = rep.detections[0] ?? '';
    let best = -Infinity;
    for (const item of items) {
      for (const d of item.detections) {
        const s = scoreOf.get(d) ?? (hasPerson ? -1 : 0);
        if (s > best || (s === best && item.endTime - item.startTime > rep.endTime - rep.startTime)) {
          best = s;
          rep = item;
          repEvent = d;
        }
      }
    }
    const camera = this.byFrigate.get(rep.camera)!;
    const frameTime = personMoment(events, rep.camera) ?? rep.thumbTime ?? rep.startTime + 1;
    const clipStart = clipStartFor(events, rep.camera, repEvent, rep.startTime, frameTime);
    // Also when Frigate kept following the person after the alert ended (the still can be after the end).
    const clipEnd = Math.min(clipStart + 30, Math.max(clipStart + 5, rep.endTime + 2, frameTime + 5));
    const groupStart = Math.min(...items.map((i) => i.startTime));
    const groupEnd = Math.max(...items.map((i) => i.endTime));
    const record: CandidateRecord = {
      id: items[0]!.id,
      startTime: groupStart,
      endTime: groupEnd,
      cameras: [...new Set(items.map((i) => this.byFrigate.get(i.camera)!.id))],
      camera: camera.id,
      frigateCamera: rep.camera,
      repEvent,
      detections: [...new Set(items.flatMap((i) => i.detections))],
      clipStart,
      clipEnd,
      frameTime,
      eventStart: Math.max(rep.startTime - 5, groupStart - 5),
      eventEnd: Math.min(groupEnd + 5, rep.startTime + 600),
      labels: [...new Set(items.flatMap((i) => i.objects))],
      subLabels: [...new Set(items.flatMap((i) => i.subLabels))],
      plates: platesOf(events),
      personSize: personSize(events, rep.camera),
      personBox: personBox(events, rep.camera),
      carSpots: cars.spots,
      personCount: personCount(events),
      score: scored.score,
      reasons: scored.reasons,
      description: describe(items, (f) => this.byFrigate.get(f)?.name ?? f),
    };
    this.store.insert(record, items.map((i) => i.id));
  }

  /**
   * Measures the person size of recent highlights imported before 0.27.0 (Frigate keeps the detections), once.
   * A detection Frigate no longer has leaves the size unknown, so the highlight is treated as before.
   */
  async backfillPersonSizes(since: number): Promise<number> {
    let measured = 0;
    for (const c of this.store.personSizeMissing(since)) {
      const events = (
        await Promise.all(c.detections.map((id) => this.get<FrigateEvent>(`/api/events/${encodeURIComponent(id)}`).catch(() => undefined)))
      ).filter((e): e is FrigateEvent => e !== undefined);
      if (!events.length) continue;
      this.store.setPersonSize(c.id, personSize(events, c.frigateCamera));
      measured++;
    }
    return measured;
  }

  /** Car boxes of recent events the AI called noise, imported before 0.40.0, so parking places are known at once. */
  async backfillCarSpots(since: number): Promise<number> {
    let found = 0;
    for (const c of this.store.carSpotsMissing(since)) {
      const events = (
        await Promise.all(c.detections.map((id) => this.get<FrigateEvent>(`/api/events/${encodeURIComponent(id)}`).catch(() => undefined)))
      ).filter((e): e is FrigateEvent => e !== undefined);
      const { spots } = carSpots(events);
      if (!spots.length) continue;
      this.store.setCarSpots(c.id, spots);
      found++;
    }
    return found;
  }

  /** Where the person was seen best, for highlights imported before 0.39.0 (Frigate keeps the detections). */
  async backfillPersonBoxes(ids: string[]): Promise<number> {
    let found = 0;
    for (const c of ids.map((id) => this.store.get(id)).filter((c): c is StoredCandidate => c !== undefined && !c.personBox)) {
      const events = (
        await Promise.all(c.detections.map((id) => this.get<FrigateEvent>(`/api/events/${encodeURIComponent(id)}`).catch(() => undefined)))
      ).filter((e): e is FrigateEvent => e !== undefined);
      const box = personBox(events, c.frigateCamera);
      if (!box) continue;
      this.store.setPersonBox(c.id, box);
      found++;
    }
    return found;
  }

  /** Frigate's snapshot of the best detection, else of another one, else a frame from the recording. Retried next cycle. */
  private async thumbnail(c: StoredCandidate): Promise<Uint8Array | undefined> {
    for (const id of [c.repEvent, ...c.detections.filter((d) => d !== c.repEvent)]) {
      const res = await this.opts.fetch(`${this.opts.frigateUrl}/api/events/${encodeURIComponent(id)}/snapshot-clean.webp`, {
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
      await res.body?.cancel();
      if (res.status !== 404) return undefined;
    }
    return this.opts.recordingThumbnail?.(c);
  }

  /** Re-runs selection over the last two days and stores thumbnails of newly selected highlights. */
  private async reselect(now: number): Promise<void> {
    // Learn from feedback: similar recent candidates (same camera, time-of-day period and kind) move up or down.
    const sums = new Map<string, number>();
    for (const f of this.store.feedbackSignals(now - FEEDBACK_WINDOW_S)) {
      const key = feedbackKey(f.camera, hourInAmsterdam(f.startTime), f.labels);
      sums.set(key, (sums.get(key) ?? 0) + f.value);
    }
    const window = this.store.candidatesSince(now - RESELECT_S - NEAR_S);
    for (const c of window.filter((x) => x.startTime >= now - RESELECT_S)) {
      const adjustment = feedbackAdjustment(sums.get(feedbackKey(c.camera, hourInAmsterdam(c.startTime), c.labels)) ?? 0);
      // Known from answers or facts counts low, like a recognised face (already part of the base score). A known
      // vehicle only when nobody unidentified is with it. Since 0.43.0 also a person the administrator named in another
      // highlight within two minutes: a resident walking from the car to the door is no news on the second camera.
      const visit = unknownPerson(c) && visitIdentity(c, window, { answersOnly: true }) !== null;
      const known = c.subLabels.length === 0 && (c.annotationKnown || (c.aiVehicleKnown && !unknownPerson(c)) || visit) ? KNOWN_FACTOR : 1;
      if (adjustment !== c.feedbackAdj || known !== c.knownFactor) this.store.setScoreParts(c.id, adjustment, known);
    }
    const since = now - RESELECT_S;
    const recent = this.store.candidatesSince(since);
    // Highlights just before the window stay as they are and still hold back their neighbours in it.
    const before = this.store
      .candidatesSince(since - SELECTION.burstWindowS)
      .filter((c) => c.startTime < since && c.selected);
    const selected = selectHighlights(recent.map(asCandidate), this.store.threshold(), SELECTION.burstWindowS, before.map(asCandidate));
    for (const c of recent) {
      const want = selected.has(c.id);
      if (want !== c.selected) this.store.setSelected(c.id, want);
      if (want && !c.hasThumbnail && c.repEvent) {
        const thumb = await this.thumbnail(c).catch(() => undefined);
        if (thumb) this.store.setThumbnail(c.id, thumb);
      }
    }
  }
}
