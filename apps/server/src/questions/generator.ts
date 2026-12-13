import type { Camera } from '@uitkijk/shared';
import type { AiStatus } from '../ai/worker.ts';
import type { CameraVideoStatus } from '../camera-probe.ts';
import { markSuspects, REJECTION_WINDOW_S, rejectionsOf, type FaceLibrary } from '../faces/library.ts';
import { hourInAmsterdam } from '../highlights/importer.ts';
import { periodOf, plainLabels } from '../highlights/selection.ts';
import type { HighlightStore, StoredCandidate } from '../highlights/store.ts';
import type { FactStore } from '../ai/facts.ts';
import type { HouseholdStore } from '../household/store.ts';
import { householdQuestionApplies, householdQuestions } from './household.ts';
import type { QuestionStore } from './store.ts';
import { askableVehicle, knownVehicle, normalizeVehicle, realPlates, vehicleNoun } from './vehicles.ts';
import { NEAR_S, visitIdentity } from './visit.ts';

export interface GeneratorOptions {
  cameras: Camera[];
  cameraStatus?: () => CameraVideoStatus[];
  aiStatus?: () => AiStatus | undefined;
  /** Frigate's face library: crops and Frigate's best guess shown with a person question. */
  faces?: Pick<FaceLibrary, 'ready' | 'attemptsFor' | 'refresh'> & Partial<Pick<FaceLibrary, 'libraryImages'>>;
  /** Epoch seconds of the newest fact: an AI verdict "unknown vehicle" from before it may be outdated. */
  factsChangedAt?: () => number | null;
  /** Texts about vehicles the owner already told about (facts such as "Grijze Peugeot 108, kenteken TV-666-R is van Noëlle"). */
  knownVehicles?: () => string[];
  /** Household register and facts: doubts and gaps become questions (since 0.29.0). */
  household?: Pick<HouseholdStore, 'people' | 'vehicles' | 'proposals'>;
  facts?: Pick<FactStore, 'list'>;
  /**
   * Answers a person question the system can answer itself (since 0.43.0): the administrator named the one person in
   * another highlight on the same camera within two minutes. The answer is recorded as "systeem"; no face is learned.
   * Returns false when it did not answer (then the question is asked as usual).
   */
  autoAnswer?: (c: StoredCandidate, answer: string, from: StoredCandidate) => boolean;
  intervalMs?: number;
  /** Epoch seconds. */
  now?: () => number;
}

/** Open questions per kind, so the list stays short and answerable. */
export const OPEN_LIMITS = { person: 3, vehicle: 3, highlight: 2, noise: 2, household: 3 } as const;
/** A question about a highlight left open this long is withdrawn (since 0.51.1). */
export const STALE_S = 14 * 86400;
const NOISE_THRESHOLD = 5;
/**
 * A suggestion only while the false alarms go on: at least this many in the last days (since 0.44.0). After the
 * Oprit street mask of 2026-11-11 Oprit / Pad overdag had at most one a day (2 in 2026-11-16..18).
 */
const NOISE_RECENT_DAYS = 3;
const NOISE_RECENT_MIN = 3;
const NOISE_EXAMPLES = 3;
/**
 * Smallest person (box height as a fraction of the frame) worth a "Wie is dit?" question. Low on purpose: the owner
 * named neighbours at 5% of the frame height from their van or walk (2026-11-11).
 */
export const MIN_PERSON_SIZE = 0.04;
/** Above this a person is big enough; among them the highest score is asked first. */
const CLEAR_PERSON_SIZE = 0.3;
const CAMERA_DOWN_S = 3600;

const dayKey = (epochS: number) => new Date(epochS * 1000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
const timeText = (epochS: number) =>
  new Date(epochS * 1000).toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Amsterdam' });
const PERIOD_NL = { nacht: "'s nachts", avond: "'s avonds", dag: 'overdag' } as const;

/** ISO week of the Amsterdam calendar day, e.g. 2026-W45, for weekly suggestions. */
export function isoWeek(epochS: number): string {
  const [y, m, d] = dayKey(epochS).split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + 3 - ((date.getUTCDay() + 6) % 7)); // Thursday of this week
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round((date.getTime() - firstThursday.getTime()) / 86400000 / 7 - (3 - ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** "Een persoon loopt." + ". Voordeur" must not become "loopt.. Voordeur". */
const sentence = (text: string) => `${text.trim().replace(/[.!?…]+$/, '')}.`;

/**
 * Turns what the system does not know (yet) into questions and suggestions for administrators:
 * unknown people and vehicles (cars, bicycles, scooters), borderline highlights, recurring false alarms and system problems.
 * Every question has a key that is used once, so nothing is asked twice.
 */
export class QuestionGenerator {
  private readonly highlights: HighlightStore;
  private readonly questions: QuestionStore;
  private readonly opts: Required<Omit<GeneratorOptions, 'household' | 'facts' | 'autoAnswer'>> & Pick<GeneratorOptions, 'household' | 'facts' | 'autoAnswer'>;
  private readonly names: Map<string, string>;
  private readonly cameraFailedSince = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(highlights: HighlightStore, questions: QuestionStore, options: GeneratorOptions) {
    this.highlights = highlights;
    this.questions = questions;
    this.names = new Map(options.cameras.map((c) => [c.id, c.name]));
    this.opts = {
      cameraStatus: () => [],
      aiStatus: () => undefined,
      faces: { ready: false, attemptsFor: () => [], refresh: async () => {} },
      factsChangedAt: () => null,
      knownVehicles: () => [],
      intervalMs: 10 * 60_000,
      now: () => Date.now() / 1000,
      ...options,
    };
  }

  start(): void {
    const loop = async () => {
      try {
        // Fresh face attempts; on failure the generator asks no new person questions (the cache is not ready).
        await this.opts.faces.refresh().catch(() => {});
        this.runOnce();
      } finally {
        this.timer = setTimeout(loop, this.opts.intervalMs);
      }
    };
    this.timer = setTimeout(loop, 60_000);
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  private name(id: string) {
    return this.names.get(id) ?? id;
  }

  /** One pass; returns the number of new questions. */
  runOnce(): number {
    const now = this.opts.now();
    // Questions about highlights that were deleted in the meantime are closed.
    for (const q of this.questions.list('open', 1000)) {
      if (q.highlightId && (this.highlights.get(q.highlightId)?.deleted ?? true)) this.questions.dismissForHighlight(q.highlightId, now);
    }
    const recent = this.highlights.candidatesSince(now - 14 * 86400);
    let added = 0;
    const add = (q: Parameters<QuestionStore['add']>[0]) => {
      if (this.questions.add(q, now)) added++;
    };
    const room = (kind: keyof typeof OPEN_LIMITS) => OPEN_LIMITS[kind] - this.questions.openCount(kind);
    const faces = this.opts.faces;
    const freeHighlight = (c: StoredCandidate) => !this.questions.hasForHighlight(c.id);

    // Open questions the rules would no longer ask are withdrawn: a vehicle the AI could not tell apart or the owner
    // already told about, or on an event that is no highlight (any more), a person too small to recognise.
    for (const q of this.questions.list('open', 1000)) {
      const h = q.highlightId ? this.highlights.get(q.highlightId) : undefined;
      if (q.kind === 'vehicle') {
        const vehicle = String(q.data.vehicle ?? '');
        const plates = h ? platesFor(h) : [];
        if (
          !askableVehicle(vehicle, plates) ||
          knownVehicle(vehicle, plates, this.opts.knownVehicles()) ||
          (h && (!inArchive(h) || !pointable(h, vehicle)))
        ) {
          this.questions.withdraw(q.id, now);
        }
      }
      if (q.kind === 'person' && typeof h?.personSize === 'number' && h.personSize < MIN_PERSON_SIZE) this.questions.withdraw(q.id, now);
      // The AI clearly sees nobody where Frigate saw a person (since 0.39.0).
      if (q.kind === 'person' && h?.aiPersonSeen === 'nee') this.questions.withdraw(q.id, now);
      // The AI judged it noise after the question was asked: it is not on the TV, there is nothing to rate (0.34.1).
      if (q.kind === 'highlight' && h?.aiRealEvent === false) this.questions.withdraw(q.id, now);
      // Left open for two weeks (since 0.51.1): the administrator answers in rounds and skipped it, while it kept one of
      // the few open places (on 2026-12-13 "Van wie is deze auto?" had been open since 2026-11-19). Household questions
      // stay: "Weet ik niet" closes them.
      if ((q.kind === 'person' || q.kind === 'vehicle' || q.kind === 'highlight') && now - q.createdAt > STALE_S) this.questions.withdraw(q.id, now);
    }

    // Unknown people: real events with a person whom Frigate did not recognise and nobody named yet. Best first.
    // The answer puts the name on the highlight (and in its description); a face Frigate kept is also learned.
    const people = recent
      .filter((c) => c.selected && c.hasThumbnail && c.startTime > now - 7 * 86400 && c.labels.some((l) => l.startsWith('person')))
      // Also after a 👍/👎 question about the same highlight, but never two open questions at once.
      .filter((c) => c.subLabels.length === 0 && c.aiRealEvent === true && !c.annotation)
      // Described again first (after a rejected Frigate name, the description may still carry it).
      .filter((c) => !c.aiRedo)
      // Not about a speck in the distance or a highlight whose camera saw no person at all (unknown size: asked as before).
      .filter((c) => c.personSize === null || c.personSize === undefined || c.personSize >= MIN_PERSON_SIZE)
      // Not when the AI clearly sees nobody: Frigate took something for a person (2026-11-17: the things under the
      // carport of Achter het huis 1). Too dark or too small to say ("onduidelijk") is still asked.
      .filter((c) => c.aiPersonSeen !== 'nee')
      .filter((c) => !this.questions.hasForHighlight(c.id, 'person') && !this.questions.hasOpenForHighlight(c.id))
      // Best visible first, then the most relevant.
      .sort((a, b) => visibility(b) - visibility(a) || b.score - a.score);
    // Answered by the system itself when the administrator just named the same one person on this camera.
    const toAsk: StoredCandidate[] = [];
    for (const c of people) {
      const same = this.opts.autoAnswer ? visitIdentity(c, this.highlights.candidatesSince(c.startTime - NEAR_S), { sameCamera: true, answersOnly: true }) : null;
      if (!(same?.source === 'antwoord' && this.opts.autoAnswer!(c, `${same.name} (${same.category})`, same.from))) toAsk.push(c);
    }
    for (const c of toAsk.slice(0, Math.max(0, room('person')))) {
      const attempts = faces.ready ? faces.attemptsFor(c.detections) : [];
      const guess = attempts.find((a) => a.guess && a.score >= 0.5);
      add({
        kind: 'person',
        key: `person:${c.id}`,
        highlightId: c.id,
        title: 'Wie is dit?',
        body:
          `${sentence(c.aiDescription ?? c.description)} ${this.name(c.camera)}, ${timeText(c.startTime)}.` +
          (guess ? ` Frigate denkt aan ${guess.guess} (${Math.round(guess.score * 100)}%), maar weet het niet zeker.` : ''),
        data: {
          faces: attempts.slice(0, 4).map((a) => a.file),
          ...(guess ? { guess: guess.guess } : {}),
        },
      });
    }

    // Cars, bicycles, scooters and motorbikes the AI saw (also parked ones) but could not match to a fact, to build
    // up who owns which vehicle. One question per distinct vehicle; a highlight never has two open questions.
    const knownTexts = this.opts.knownVehicles();
    const seenVehicles = new Set<string>();
    const busy = new Set<string>();
    const vehicles: { c: StoredCandidate; vehicle: string; key: string }[] = [];
    for (const c of [...recent].sort((a, b) => b.startTime - a.startTime)) {
      // A highlight waiting for a new description is judged again first.
      // Only about highlights (since 0.31.0): an event that dropped out of the selection is not in the archive, and
      // the same vehicle comes back in a later highlight.
      if (!c.hasThumbnail || !inArchive(c) || c.aiRedo || this.questions.hasOpenForHighlight(c.id)) continue;
      const seen = [...(c.aiVehicle && !c.aiVehicleKnown ? [c.aiVehicle] : []), ...c.aiVehicles.filter((v) => !v.known).map((v) => v.description)];
      for (const vehicle of seen) {
        const key = normalizeVehicle(vehicle);
        const plates = platesFor(c);
        if (busy.has(c.id) || !askableVehicle(vehicle, plates) || !pointable(c, vehicle) || seenVehicles.has(key) || this.questions.has(`vehicle:${key}`)) continue;
        // Already told about under another description: the AI may not have matched it (colour, misread plate).
        if (knownVehicle(vehicle, plates, knownTexts)) continue;
        seenVehicles.add(key);
        busy.add(c.id);
        vehicles.push({ c, vehicle, key });
      }
    }
    // The AI judged "unknown" against the facts of that moment. Described before the newest fact (for example the
    // answer about the same van on another highlight), the highlight is described again first; the question follows
    // in a later run if the vehicle is still unknown. Without AI there is nothing to redo.
    const factsAt = this.opts.aiStatus() ? this.opts.factsChangedAt() : null;
    for (const { c, vehicle, key } of vehicles.slice(0, Math.max(0, room('vehicle')))) {
      if (factsAt !== null && (c.aiUpdated ?? 0) < factsAt) {
        this.highlights.requestRedescribe(c.id);
        continue;
      }
      const noun = vehicleNoun(vehicle);
      add({
        kind: 'vehicle',
        key: `vehicle:${key}`,
        highlightId: c.id,
        title: `Van wie is deze ${noun}?`,
        body: `De AI ziet: ${sentence(vehicle)} ${this.name(c.camera)}, ${timeText(c.startTime)}.${platesText(platesFor(c), vehicle)} Klopt de omschrijving niet precies, pas hem dan aan.`,
        data: { vehicle, noun },
      });
    }

    // The household register: doubts of the bundling and gaps (unknown plates, make and model, plate, role). Answers fill it directly.
    const household = this.opts.household;
    if (household) {
      for (const q of this.questions.list('open', 1000)) {
        if (q.kind === 'household' && !householdQuestionApplies(q, household)) this.questions.withdraw(q.id, now);
      }
      // Plates Frigate read in the last two weeks (`recent`) that the register does not have (since 0.45.0).
      for (const q of householdQuestions(household, this.opts.facts, recent)) {
        // An open question keeps up with the register: a doubt asked while a bundling was still running gets its
        // answer options when that bundling is done.
        const existing = this.questions.getByKey(q.key);
        if (existing?.status === 'open') {
          if (JSON.stringify(existing.data) !== JSON.stringify(q.data) || existing.body !== q.body) {
            this.questions.refresh(existing.id, q.title, q.data as unknown as Record<string, unknown>, q.body);
          }
          continue;
        }
        if (room('household') <= 0) break;
        add({ kind: 'household', ...q, data: q.data as unknown as Record<string, unknown> });
      }
    }

    const threshold = this.highlights.threshold();
    // Borderline highlights without feedback: a quick 👍/👎 teaches the selection the most here. With AI on, only once
    // the AI has looked (0.34.1): a parked car asked about at 13:35 on 2026-11-13 was judged noise minutes later.
    const aiOn = this.opts.aiStatus() !== undefined;
    const borderline = recent
      .filter((c) => c.selected && c.hasThumbnail && c.startTime > now - 3 * 86400 && c.feedback === null && c.aiRealEvent !== false)
      .filter((c) => !aiOn || c.aiStatus !== null)
      .filter((c) => c.score >= threshold && c.score < threshold + 0.6 && freeHighlight(c))
      .sort((a, b) => a.score - b.score);
    for (const c of borderline.slice(0, Math.max(0, room('highlight')))) {
      add({
        kind: 'highlight',
        key: `highlight:${c.id}`,
        highlightId: c.id,
        title: 'Was dit een goede highlight?',
        body: `${sentence(c.aiDescription ?? c.description)} ${this.name(c.camera)}, ${timeText(c.startTime)}. Het systeem twijfelde (relevantie ${c.score.toFixed(1)}).`,
      });
    }

    // Recurring false alarms per camera and time of day this week, only while they still occur (since 0.44.0: the
    // weekly count of 2026-11-16 still showed 18 for Oprit / Pad overdag, five days after the street mask fixed it).
    const noise = new Map<string, StoredCandidate[]>();
    for (const c of recent.filter((x) => x.startTime > now - 7 * 86400 && x.aiRealEvent === false)) {
      const key = `${c.camera}|${periodOf(hourInAmsterdam(c.startTime))}`;
      noise.set(key, [...(noise.get(key) ?? []), c]);
    }
    const ongoing = (list: StoredCandidate[] = []) =>
      list.length >= NOISE_THRESHOLD && list.filter((c) => c.startTime > now - NOISE_RECENT_DAYS * 86400).length >= NOISE_RECENT_MIN;
    const suggestion = (key: string, list: StoredCandidate[]) => {
      const [camera, period] = key.split('|') as [string, keyof typeof PERIOD_NL];
      return {
        title: `Veel valse alarmen bij ${this.name(camera)} ${PERIOD_NL[period]}`,
        body: noiseBody(list, `${this.name(camera)} ${PERIOD_NL[period]}`, period, now),
        data: { camera, period, count: list.length, examples: noiseExamples(list) },
      };
    };
    // An open suggestion keeps up: withdrawn once the false alarms stopped, otherwise its numbers are refreshed.
    for (const q of this.questions.list('open', 1000)) {
      if (q.kind !== 'noise') continue;
      const key = `${String(q.data.camera)}|${String(q.data.period)}`;
      const list = noise.get(key);
      if (!list || !ongoing(list)) {
        this.questions.withdraw(q.id, now);
        continue;
      }
      const s = suggestion(key, list);
      if (JSON.stringify(q.data) !== JSON.stringify(s.data) || q.body !== s.body) this.questions.refresh(q.id, s.title, s.data, s.body);
      noise.delete(key);
    }
    for (const [key, list] of [...noise].sort((a, b) => b[1].length - a[1].length)) {
      if (!ongoing(list) || room('noise') <= 0) continue;
      add({ kind: 'noise', key: `noise:${key}:${isoWeek(now)}`, ...suggestion(key, list) });
    }

    // System: a camera without a picture for more than an hour.
    for (const s of this.opts.cameraStatus()) {
      if (s.video !== 'failed') {
        this.cameraFailedSince.delete(s.id);
        continue;
      }
      const since = this.cameraFailedSince.get(s.id) ?? now;
      this.cameraFailedSince.set(s.id, since);
      if (now - since >= CAMERA_DOWN_S) {
        add({
          kind: 'system',
          key: `system:camera:${s.id}:${dayKey(now)}`,
          title: `${this.name(s.id)} geeft geen beeld`,
          body: `Sinds ${timeText(since)} levert ${this.name(s.id)} geen beeld aan De Uitkijk${s.detail ? ` (${s.detail})` : ''}. Controleer stroom/netwerk van de camera; de NVR en Frigate gebruiken dezelfde camera.`,
        });
      }
    }

    // System: Frigate named the wrong person at least twice with the same library photos (since 0.38.0). Asked once per
    // state of that person's library, so it comes back only when new photos keep giving wrong names.
    if (faces.ready && faces.libraryImages) {
      const rejections = rejectionsOf(this.highlights.candidatesSince(now - REJECTION_WINDOW_S));
      for (const p of markSuspects(faces.libraryImages(), rejections)) {
        const suspect = p.images.filter((i) => i.suspect).length;
        if (!suspect) continue;
        const first = p.name.split(' ')[0];
        add({
          kind: 'system',
          key: `system:faces:${p.name}:${p.images.length}:${p.images[0]?.time ?? 0}`,
          title: `Frigate noemde ${p.rejected} keer ten onrechte ${first}`,
          body: `In de afgelopen twee weken was het ${p.rejected} keer niet ${first}, terwijl Frigate dat wel zei. Waarschijnlijk staat er een foto van iemand anders of een onscherpe foto bij ${first}. Onder Beheer → Gezichten zijn ${suspect} ${suspect === 1 ? 'foto' : "foto's"} als verdacht gemarkeerd; verwijder wat niet van ${first} is of te onscherp is.`,
        });
      }
    }

    // System: AI login or daily limit.
    const ai = this.opts.aiStatus();
    if (ai?.lastError && /log ?in|logged|auth|401|unauthori[sz]ed|token/i.test(ai.lastError)) {
      add({
        kind: 'system',
        key: `system:ai-login:${dayKey(now)}`,
        title: 'Codex lijkt uitgelogd',
        body: `AI-beschrijvingen mislukken: "${ai.lastError}". Opnieuw inloggen: docker exec -it de-uitkijk-server-1 codex login --device-auth (op 503-web-ubuntu). Tot die tijd blijven de beschrijvingen op regels gebaseerd.`,
      });
    }
    if (ai && ai.callsToday >= ai.dailyCap) {
      add({
        kind: 'system',
        key: `system:ai-cap:${dayKey(now)}`,
        title: 'Dagelijks AI-maximum bereikt',
        body: `Vandaag zijn ${ai.callsToday} beschrijvingen gemaakt (maximum ${ai.dailyCap}). De rest wacht tot morgen. Gebeurt dit vaak, dan kan het maximum omhoog of de selectie strenger.`,
      });
    }
    return added;
  }
}

/** A highlight, or an event an administrator answered about: both are in the archive. */
const inArchive = (c: Pick<StoredCandidate, 'selected' | 'annotation'>) => c.selected || Boolean(c.annotation);

/**
 * Plates Frigate read in the event, when they can only belong to one vehicle: Frigate does not say which vehicle a
 * plate was on, so with two vehicles in view a plate of the one could make the other askable or known (since 0.34.0).
 */
export function platesFor(c: Pick<StoredCandidate, 'plates' | 'aiVehicle' | 'aiVehicles'>): string[] {
  // The AI lists the main vehicle in `vehicles` too, often in other words: count the list.
  return Math.max(c.aiVehicles.length, c.aiVehicle ? 1 : 0) <= 1 ? realPlates(c.plates) : [];
}

/**
 * A vehicle a question can point at: the one the event is about, or the only one in view. Among several parked cars
 * the owner cannot tell which one the AI means (four "Volkswagen Golfs" on a night image of Achter het huis 1, 2026-11-15).
 */
export function pointable(c: Pick<StoredCandidate, 'aiVehicle' | 'aiVehicles'>, vehicle: string): boolean {
  return vehicle === c.aiVehicle || c.aiVehicles.length <= 1;
}

const VEHICLE_LABELS = new Set(['car', 'motorcycle', 'bicycle']);
const PARKED = /geparkeerd|\bstaat\b|\bstil\b/i;

/**
 * The text of a false-alarm suggestion (since 0.44.0): how many per day, and the likely cause from what the false
 * alarms were instead of a fixed list. The suggestion of 2026-11-16 for Oprit / Pad overdag named infrared and
 * headlights; 16 of its 18 were cars without a person, mostly parked. The parking-place penalty does not stop those
 * (Frigate's alert still enlarges the camera on the TV), so the advice for vehicles is a mask in Frigate (0.44.1: on
 * 2026-11-19 a mask over two night parking spots of Achter het huis 1 removed 412 of its 1030 car events of a week).
 */
export function noiseBody(list: StoredCandidate[], where: string, period: 'nacht' | 'avond' | 'dag', now: number): string {
  const days = Array.from({ length: 7 }, (_, i) => now - (6 - i) * 86400).map((t) => {
    const key = dayKey(t);
    const weekday = new Date(t * 1000).toLocaleDateString('nl-NL', { weekday: 'short', timeZone: 'Europe/Amsterdam' });
    return `${weekday} ${list.filter((c) => dayKey(c.startTime) === key).length}`;
  });
  const vehicles = list.filter((c) => plainLabels(c.labels).every((l) => VEHICLE_LABELS.has(l)));
  const ghosts = list.filter((c) => c.labels.some((l) => l.startsWith('person')) && c.aiPersonSeen === 'nee');
  const parked = vehicles.filter((c) => PARKED.test(c.aiDescription ?? ''));
  let cause: string;
  if (vehicles.length * 2 >= list.length) {
    cause =
      `${vehicles.length} daarvan waren alleen een voertuig, zonder persoon${parked.length * 2 >= vehicles.length ? ', meestal stilstaand' : ''}. ` +
      'Staan ze stil, dan ziet Frigate een geparkeerde auto steeds opnieuw, vooral in het donker, en vergroot de tv de camera telkens. Een automasker in Frigate over die parkeerplek voorkomt dat; een auto die aankomt of wegrijdt blijft zichtbaar zolang hij buiten het masker rijdt. Is het verkeer op straat, dan helpt zo’n masker over dat stuk straat.';
  } else if (ghosts.length * 2 >= list.length) {
    cause =
      `${ghosts.length} keer zag Frigate een persoon waar de AI niemand ziet: waarschijnlijk een voorwerp, plant of schaduw. ` +
      'Een objectmasker voor personen op die plek in Frigate helpt, als daar geen echte bezoekers lopen.';
  } else {
    cause =
      period === 'dag'
        ? 'Mogelijke oorzaken: bewegende takken, schaduwen, zonlicht of vuil op de lens.'
        : 'Mogelijke oorzaken: spinnenweb of insecten voor de lens, reflectie van de infraroodverlichting of koplampen.';
  }
  return `De afgelopen week zag de AI ${list.length} highlights van ${where} als ruis (per dag: ${days.join(', ')}). ${cause} Deze highlights staan niet op de tv.`;
}

/** The newest false alarms with a picture, to check the AI's verdict on the suggestion itself. */
function noiseExamples(list: StoredCandidate[]): { id: string; startTime: number; description: string }[] {
  return list
    .filter((c) => c.hasThumbnail)
    .sort((a, b) => b.startTime - a.startTime)
    .slice(0, NOISE_EXAMPLES)
    .map((c) => ({ id: c.id, startTime: c.startTime, description: c.aiDescription ?? c.description }));
}

/** Person size capped at "clearly visible", so big people are sorted by score among themselves. */
const visibility = (c: StoredCandidate) => Math.min(c.personSize ?? CLEAR_PERSON_SIZE, CLEAR_PERSON_SIZE);

/** Plates Frigate read that the AI's description does not mention yet (both without dashes or spaces). */
function platesText(plates: string[], vehicle: string): string {
  const bare = vehicle.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const extra = plates.filter((p) => !bare.includes(p));
  return extra.length ? ` Frigate las ${extra.length === 1 ? 'kenteken' : 'kentekens'} ${extra.join(', ')}.` : '';
}
