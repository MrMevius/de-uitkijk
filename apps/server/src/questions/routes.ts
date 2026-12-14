import type { FastifyInstance } from 'fastify';
import type { FactStore } from '../ai/facts.ts';
import { ATTEMPT_FILE, markSuspects, matchFaceName, REJECTION_WINDOW_S, rejectionsOf, type FaceLibrary } from '../faces/library.ts';
import type { HighlightStore, StoredCandidate } from '../highlights/store.ts';
import { firstName, plateMatches } from '../ai/knowledge.ts';
import { findPerson, plateKey, vehicleLabel, type HouseholdStore, type Person, type Vehicle } from '../household/store.ts';
import { MIN_PERSON_SIZE } from './generator.ts';
import { KNOWN_CATEGORIES, parsePersonAnswer } from './visit.ts';
import { answerHousehold, registerVehicleAnswer } from './household.ts';
import { learningStats } from './learning.ts';
import type { QuestionStore } from './store.ts';
import { makeModel, normalizeVehicle, platesClose, platesIn, vehicleNoun } from './vehicles.ts';

export interface QuestionRouteOptions {
  questions: QuestionStore;
  highlights: HighlightStore;
  facts?: FactStore;
  /** When true (AI enabled), answers about people are queued for a fact and answered highlights are described again. */
  autoFacts?: boolean;
  /** Frigate's face library: answers naming a person who comes back (resident, family, visitor, ...) teach Frigate that face. */
  faces?: FaceLibrary;
  /** Household register: its people get a button, and their aliases ("Tini") resolve to the full name (since 0.24.2). */
  household?: Pick<HouseholdStore, 'people'>;
  /** The household register itself: answers to its questions change it (since 0.29.0). */
  register?: HouseholdStore;
  /** Called after an answer changed the register or the facts, so the bundling can run again. */
  onRegisterChanged?: () => void;
  /** Camera names for the suggestions ("Om 23:25 bij Voordeur …"). */
  cameraName?: (id: string) => string;
  /** Called after an answer queued face learning, to process it right away. */
  onFaceQueued?: () => void;
  /** Epoch seconds. */
  now?: () => number;
}

export const PERSON_CATEGORIES = {
  bewoner: 'bewoner',
  familie: 'familie',
  bezoeker: 'bezoeker',
  buren: 'buren',
  hulp: 'vaste hulp',
  bezorger: 'bezorger of dienstverlener',
  voorbijganger: 'voorbijganger',
  onbekend: 'onbekend',
} as const;

/**
 * People who come back count as known with a name and their faces are learned; couriers are not (different people,
 * same company), nor are passers-by.
 */

/** Answers without a name that tell the AI nothing to write a fact from. */
const NO_FACT_CATEGORIES = new Set(['onbekend', 'voorbijganger']);

/** A description that only needs the answered name: "Een persoon loopt …" → "Tineke loopt …" (since 0.40.0). */
const NAMEABLE = /^(een (persoon|man|vrouw)|iemand)(?![\p{L}])/iu;

/** The AI description with the answered name in it, without an AI call; null when the AI must rewrite it. */
export function namedDescription(h: Pick<StoredCandidate, 'aiDescription' | 'personCount'>, name: string): string | null {
  const text = h.aiDescription;
  if (!text || !NAMEABLE.test(text) || (h.personCount ?? 1) > 1) return null;
  return text.replace(NAMEABLE, firstName(name));
}

/**
 * After an answer about a person: put the name in the description when that is all that changes, else describe the
 * highlight again (since 0.40.0). Until then every answer cost an AI call, 10–24 a day; most only swapped "Een persoon"
 * for the name. "Onbekend" and a passer-by without a name change nothing.
 */
export function redescribeAfterAnswer(h: StoredCandidate, answer: string, highlights: HighlightStore): void {
  const { name, category } = parsePersonAnswer(answer);
  if (!name && NO_FACT_CATEGORIES.has(category)) return;
  const named = name ? namedDescription(h, name) : null;
  if (named) highlights.setAiDescriptionText(h.id, named);
  else highlights.requestRedescribe(h.id);
}

export { parsePersonAnswer };

/** The person an answered question names: someone who comes back ("Roel Snippe (buren)") or a vehicle owner. */
export function answeredName(q: { kind: string; answer: string | null }): string | null {
  const answer = q.answer ?? '';
  if (q.kind === 'person') {
    const { name, category } = parsePersonAnswer(answer);
    return name && KNOWN_CATEGORIES.has(category) ? name : null;
  }
  const owner = q.kind === 'vehicle' ? answer.split(' is van ').at(-1) : undefined;
  return owner && owner !== answer ? owner : null;
}

/**
 * What an answer about a person does besides closing the question: annotate the highlight (known when it
 * names someone who comes back), describe it again, queue a fact and queue face learning.
 * Also used once at startup for answers given before these steps existed.
 */
export function applyPersonAnswer(
  q: { id: number; highlightId: string | null },
  answer: string,
  { questions, highlights, autoFacts = false, faces }: Pick<QuestionRouteOptions, 'questions' | 'highlights' | 'autoFacts' | 'faces'>,
): { fact: 'pending' | 'none'; face: 'pending' | 'none' } {
  const { name, category } = parsePersonAnswer(answer);
  const h = q.highlightId ? highlights.get(q.highlightId) : undefined;
  const known = Boolean(name) && KNOWN_CATEGORIES.has(category);
  if (h) {
    highlights.setAnnotation(h.id, answer, known);
    if (autoFacts) redescribeAfterAnswer(h, answer, highlights);
  }
  // The AI writes a fact from the still and this answer (nothing to learn from "onbekend" or a passer-by without a
  // name). Since 0.40.0 only when there is something to write about: work clothes or a logo, or a vehicle the event is
  // about (or the AI did not look yet). Before, 129 answers gave five facts, four of them "Tineke is bewoner" or a suitcase.
  const learnable = h && (h.aiPersonMarker !== false || Boolean(h.aiVehicle) || h.aiStatus !== 'done');
  const fact = autoFacts && learnable && (name || !NO_FACT_CATEGORIES.has(category)) ? 'pending' : 'none';
  questions.setFact(q.id, fact);
  const face = faces && h && known ? 'pending' : 'none';
  questions.setFace(q.id, face, face === 'pending' ? name : null);
  return { fact, face };
}

/**
 * Whether a vehicle question is about the vehicle the event is about (the AI's `vehicle`), and nobody has said
 * who the person in it is: then the answer may label the highlight and make it count as known.
 */
export function vehicleIsSubject(h: { aiVehicle: string | null; annotation: string | null }, vehicle: unknown): boolean {
  if (typeof vehicle !== 'string' || !h.aiVehicle || normalizeVehicle(h.aiVehicle) !== normalizeVehicle(vehicle)) return false;
  return !h.annotation || VEHICLE_ANNOTATION.test(h.annotation);
}

/** Labels written by vehicle answers ("auto van Mark", "onbekende fiets"). */
export const VEHICLE_ANNOTATION = /^(auto|fiets|scooter|motor) van |^onbekende (auto|fiets|scooter|motor)$/;

/** One visit: other highlights this close in time may show the same person (since 0.27.0). */
export const VISIT_S = 15 * 60;
/** How far back "who came by lately" looks for the order of the name buttons. */
const RECENT_NAMES_S = 60 * 86400;

/**
 * Other highlights of the same visit that an answer about a person can also apply to: within a quarter of an hour,
 * any camera, with a person nobody named and Frigate did not recognise, not noise, not too small. Closest first.
 */
export function sameVisit(h: StoredCandidate, { highlights, questions }: Pick<QuestionRouteOptions, 'highlights' | 'questions'>): StoredCandidate[] {
  return highlights
    .candidatesSince(h.startTime - VISIT_S)
    .filter((c) => c.id !== h.id && c.startTime <= h.startTime + VISIT_S && c.hasThumbnail && c.labels.some((l) => l.startsWith('person')))
    .filter((c) => c.subLabels.length === 0 && !c.annotation && c.aiRealEvent !== false)
    .filter((c) => c.personSize === null || c.personSize === undefined || c.personSize >= MIN_PERSON_SIZE)
    // Never over an earlier answer; an open question about it is answered along.
    .filter((c) => !questions.hasForHighlight(c.id, 'person') || questions.openFor(c.id, 'person'))
    .sort((a, b) => Math.abs(a.startTime - h.startTime) - Math.abs(b.startTime - h.startTime))
    .slice(0, 6);
}

/** Who a person question may be about, and why (since 0.33.0). */
export interface PersonSuggestion {
  name: string;
  /** Answer button (a key of PERSON_CATEGORIES), or null when not known. */
  category: string | null;
  text: string;
}

const CATEGORY_KEY = new Map<string, string>(Object.entries(PERSON_CATEGORIES).map(([key, label]) => [label, key]));
const clock = (epochS: number) => new Date(epochS * 1000).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Amsterdam' });

/** The register vehicle an AI description of a known vehicle is about: by plate, else the only one of that make and model. */
function registerVehicleFor(description: string, vehicles: Vehicle[]): Vehicle | undefined {
  const plates = platesIn(description);
  const byPlate = vehicles.find((v) => v.plate && plates.some((p) => platesClose(p, plateKey(v.plate))));
  if (byPlate) return byPlate;
  const mm = makeModel(description);
  const same = mm?.includes(' ') ? vehicles.filter((v) => v.make && makeModel(`${v.make} ${v.model}`) === mm) : [];
  return same.length === 1 ? same[0] : undefined;
}

/**
 * Who a "Wie is dit?" question is probably about, from the same visit (within a quarter of an hour, any camera):
 * someone an administrator named or Frigate recognised there, or the owner of a register vehicle whose plate Frigate
 * read or that the AI recognised, in this highlight too. Strongest first, then closest in time; at most three. The
 * administrator confirms: a suggestion only fills in the name. Not from appearance or clothing.
 * On 2026-11-09 the question about "Een persoon staat achteraan op het pad" at 23:26 had Johan's answered highlight
 * at the front door one minute before.
 */
export function personSuggestions(
  h: StoredCandidate,
  ctx: { highlights: Pick<HighlightStore, 'candidatesSince'>; people: Person[]; vehicles: Vehicle[]; cameraName?: (id: string) => string },
): PersonSuggestion[] {
  const where = (c: StoredCandidate) => (c.id === h.id ? 'In deze highlight' : `Om ${clock(c.startTime)} bij ${ctx.cameraName?.(c.camera) ?? c.camera}`);
  const person = (name: string) => findPerson(ctx.people, name);
  const roleKey = (name: string) => {
    const role = person(name)?.role;
    return role ? (CATEGORY_KEY.get(role) ?? (role === 'vaste hulp' ? 'hulp' : role === 'bezorger of dienstverlener' ? 'bezorger' : null)) : null;
  };
  const found: (PersonSuggestion & { strength: number; distance: number })[] = [];
  const add = (c: StoredCandidate, strength: number, name: string, category: string | null, text: string) =>
    found.push({ name: person(name)?.name ?? name, category, text, strength, distance: Math.abs(c.startTime - h.startTime) });
  const visit = ctx.highlights.candidatesSince(h.startTime - VISIT_S).filter((c) => c.startTime <= h.startTime + VISIT_S);
  for (const c of visit) {
    if (c.id !== h.id && c.annotation) {
      const { name, category } = parsePersonAnswer(c.annotation);
      const owner = /^(?:auto|fiets|scooter|motor) van (.+)$/.exec(c.annotation)?.[1];
      if (name) add(c, 0, name, CATEGORY_KEY.get(category) ?? null, `${where(c)}: ${name} (${category}), jouw antwoord.`);
      else if (owner) add(c, 2, owner, roleKey(owner), `${where(c)}: ${c.annotation}, jouw antwoord.`);
    }
    if (c.id !== h.id) for (const n of c.subLabels) add(c, 1, n, roleKey(n), `${where(c)}: Frigate herkende het gezicht van ${n}.`);
    // Only the vehicle the event is about (someone drives, gets in or out): a car parked at the house, and the plate
    // Frigate read on it, say nothing about who walks past it (since 0.34.0).
    const subject = c.aiVehicle && c.aiVehicleKnown ? c.aiVehicle : null;
    if (!subject) continue;
    const byAi = registerVehicleFor(subject, ctx.vehicles);
    const mm = makeModel(subject);
    const byPlate = plateMatches(c.plates, { people: ctx.people, vehicles: ctx.vehicles }).filter(
      (v) => v === byAi || (mm !== null && makeModel(`${v.make} ${v.model}`) === mm),
    );
    for (const v of byPlate) {
      const owner = ctx.people.find((p) => p.id === v.ownerId);
      if (owner) add(c, 2, owner.name, roleKey(owner.name), `${where(c)}: Frigate las het kenteken ${v.plate} van de ${vehicleLabel({ ...v, plate: '' })} van ${owner.name}.`);
    }
    const owner = byAi && ctx.people.find((p) => p.id === byAi.ownerId);
    if (owner) add(c, 3, owner.name, roleKey(owner.name), `${where(c)}: de ${vehicleLabel({ ...byAi!, plate: '' })} van ${owner.name} (herkend door de AI).`);
  }
  const out: PersonSuggestion[] = [];
  for (const s of found.sort((a, b) => a.strength - b.strength || a.distance - b.distance)) {
    if (out.some((o) => o.name === s.name)) continue;
    out.push({ name: s.name, category: s.category, text: s.text });
  }
  return out.slice(0, 3);
}

const clean = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/[\r\n\t<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** Questions for administrators (`/api/admin/`, admin role). Answers feed back into highlights and facts. */
export function registerQuestions(app: FastifyInstance, options: QuestionRouteOptions): void {
  const { questions, highlights, facts, autoFacts = false, faces, household, register, onRegisterChanged, onFaceQueued, cameraName, now = () => Date.now() / 1000 } = options;
  // Names for the answer form: Frigate's face library first, then people named in earlier answers whose face Frigate
  // could not learn (neighbours seen from the side, vehicle owners), so they get a one-click button too (since 0.22.5).
  // A nickname from the household register counts as that person ("Tini" → "Tineke Mevius"), not as someone new.
  const knownNames = () => {
    const library = faces?.ready ? faces.knownNames() : [];
    const people = household?.people() ?? [];
    const seen = new Set(library.map((n) => n.toLowerCase()));
    const named: string[] = [];
    const answered = questions.list('answered', 10_000).map(answeredName);
    for (const raw of [...people.map((p) => p.name), ...answered]) {
      const name = raw && (people.find((p) => p.aliases.some((a) => a.toLowerCase() === raw.toLowerCase()))?.name ?? raw);
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        named.push(name);
      }
    }
    const all = [...library, ...named.sort((a, b) => a.localeCompare(b, 'nl'))];
    // Who came by lately first (since 0.52.0): recognised faces and answers of the last 60 days. The form shows the
    // first few names; a company or a neighbour from last month no longer sits between the family.
    const since = now() - RECENT_NAMES_S;
    const count = new Map<string, number>();
    const bump = (raw: string | null | undefined) => {
      const name = raw && all.find((n) => n.toLowerCase() === raw.toLowerCase());
      if (name) count.set(name, (count.get(name) ?? 0) + 1);
    };
    for (const q of questions.list('answered', 10_000)) if ((q.answeredAt ?? 0) >= since) bump(answeredName(q));
    for (const h of highlights.candidatesSince(since)) if (!h.deleted) h.subLabels.forEach(bump);
    return all.map((n, i) => ({ n, i, c: count.get(n) ?? 0 })).sort((a, b) => b.c - a.c || a.i - b.i).map((x) => x.n);
  };
  // One spelling per person across faces, vehicles and highlights ("Jasper" → "Jasper Mevius"), so the AI can tell who is who.
  const person = (typed: string) => (typed ? (household && findPerson(household.people(), typed)?.name) || matchFaceName(typed, knownNames()) : typed);
  app.get<{ Querystring: { status?: string } }>('/api/admin/questions', async (request) => {
    const status = request.query.status === 'all' ? 'all' : 'open';
    return questions.list(status, status === 'all' ? 200 : 100).map((q) => {
      const h = q.highlightId ? highlights.get(q.highlightId) : undefined;
      const visible = h && !h.deleted ? h : undefined;
      return {
        ...q,
        highlight: visible
          ? { id: visible.id, hasThumbnail: visible.hasThumbnail, camera: visible.camera, startTime: visible.startTime, feedback: visible.feedback, recognized: visible.subLabels }
          : null,
        // Same visit, so one answer can name the person on all of them.
        ...(visible && q.kind === 'person' && q.status === 'open'
          ? {
              sameVisit: sameVisit(visible, options).map((c) => ({ id: c.id, camera: c.camera, startTime: c.startTime, description: c.aiDescription ?? c.description })),
              suggestions: personSuggestions(visible, { highlights, people: household?.people() ?? [], vehicles: register?.vehicles() ?? [], ...(cameraName ? { cameraName } : {}) }),
            }
          : {}),
      };
    });
  });

  // Frigate's face library: names for the answer form and the unrecognised face crops of a question.
  app.get('/api/admin/faces', async () => ({ available: Boolean(faces?.ready), names: knownNames() }));

  app.get<{ Params: { file: string } }>('/api/admin/faces/train/:file', async (request, reply) => {
    const file = request.params.file;
    if (!faces || !ATTEMPT_FILE.test(file)) return reply.code(404).send({ error: 'Niet gevonden' });
    const image = await faces.image(file).catch(() => undefined);
    if (!image) return reply.code(404).send({ error: 'Niet gevonden' });
    return reply.header('content-type', 'image/webp').header('cache-control', 'private, max-age=3600').send(Buffer.from(image));
  });

  // The face library itself (since 0.20.0): administrators remove images of the wrong person.
  app.get('/api/admin/faces/library', async (_request, reply) => {
    if (!faces) return reply.code(404).send({ error: 'Gezichtsherkenning is niet beschikbaar' });
    await faces.refresh().catch(() => undefined);
    const rejections = rejectionsOf(highlights.candidatesSince(now() - REJECTION_WINDOW_S));
    return { available: faces.ready, people: faces.ready ? markSuspects(faces.libraryImages(), rejections) : [] };
  });

  app.get<{ Params: { name: string; file: string } }>('/api/admin/faces/library/:name/:file', async (request, reply) => {
    const image = await faces?.libraryImage(request.params.name, request.params.file).catch(() => undefined);
    if (!image) return reply.code(404).send({ error: 'Niet gevonden' });
    return reply.header('content-type', 'image/webp').header('cache-control', 'private, max-age=86400').send(Buffer.from(image));
  });

  app.post<{ Params: { name: string }; Body: { files?: unknown } }>('/api/admin/faces/library/:name/delete', async (request, reply) => {
    const files = Array.isArray(request.body?.files) ? request.body.files.filter((f): f is string => typeof f === 'string').slice(0, 200) : [];
    if (!faces || !files.length) return reply.code(400).send({ error: "Kies een of meer foto's" });
    try {
      return { deleted: await faces.deleteImages(request.params.name, files) };
    } catch (err) {
      request.log.warn(`faces: delete for ${request.params.name}: ${(err as Error).message}`);
      return reply.code(502).send({ error: "Frigate kon de foto's niet verwijderen" });
    }
  });

  app.get('/api/admin/questions/count', async () => ({ open: questions.list('open', 1000).length }));

  // Learning meter (since 0.30.0): how much is recognised without an answer, per day and per week.
  app.get('/api/admin/learning', async () => {
    const t = now();
    return learningStats(highlights.candidatesSince(t - 57 * 86400), questions.list('all', 100_000), household?.people() ?? [], t);
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/admin/questions/:id/answer', async (request, reply) => {
    const q = questions.get(Number(request.params.id));
    if (!q || q.status !== 'open') return reply.code(404).send({ error: 'Vraag niet gevonden of al beantwoord' });
    const by = request.user?.username ?? 'onbekend';
    const body = request.body ?? {};
    const h = q.highlightId ? highlights.get(q.highlightId) : undefined;

    if (q.kind === 'person') {
      const category = body.category as keyof typeof PERSON_CATEGORIES;
      if (!(category in PERSON_CATEGORIES)) return reply.code(400).send({ error: 'Kies wie het is' });
      const name = person(clean(body.name, 60));
      const label = name ? `${name} (${PERSON_CATEGORIES[category]})` : PERSON_CATEGORIES[category];
      questions.resolve(q.id, 'answered', label, by, now());
      const result = applyPersonAnswer(q, label, options);
      // The same answer for other highlights of the visit the administrator ticked. Each gets an answered question
      // of its own, so its face is learned too; only the first answer becomes a fact (the same fact once).
      const also = Array.isArray(body.also) ? body.also.filter((id): id is string => typeof id === 'string') : [];
      const allowed = new Set(h ? sameVisit(h, options).map((c) => c.id) : []);
      let applied = 0;
      for (const id of also.filter((id) => allowed.has(id))) {
        const other = questions.openFor(id, 'person') ?? (questions.add({ kind: 'person', key: `person:${id}`, highlightId: id, title: 'Wie is dit?', body: `Zelfde bezoek als vraag ${q.id}.` }, now()) ? questions.getByKey(`person:${id}`) : undefined);
        if (!other) continue;
        questions.resolve(other.id, 'answered', label, by, now());
        const extra = applyPersonAnswer(other, label, { ...options, autoFacts: false });
        const otherH = highlights.get(id);
        if (options.autoFacts && otherH) redescribeAfterAnswer(otherH, label, highlights);
        if (extra.face === 'pending') result.face = 'pending';
        applied++;
      }
      if (result.face === 'pending') onFaceQueued?.();
      return { answer: label, ...result, also: applied };
    }

    if (q.kind === 'vehicle') {
      const noun = vehicleNoun(clean(q.data.vehicle, 120));
      // Only the vehicle the event is about labels the highlight; one parked in the background only goes into
      // the vehicle database ("De auto van Bert loopt over het erf" came from Bert's parked van behind a passer-by).
      const subject = h && vehicleIsSubject(h, q.data.vehicle) ? h : undefined;
      if (body.category === 'onbekend') {
        const label = noun === 'auto' ? 'onbekende auto' : `onbekende ${noun}`;
        questions.resolve(q.id, 'answered', label, by, now());
        questions.setFact(q.id, 'none');
        if (subject) highlights.setAnnotation(subject.id, label, false);
        return { answer: label };
      }
      const owner = person(clean(body.owner, 60));
      const vehicle = clean(body.vehicle, 120) || clean(q.data.vehicle, 120);
      if (owner.length < 2 || vehicle.length < 3) return reply.code(400).send({ error: 'Vul de eigenaar en de omschrijving in' });
      const text = `${vehicle.charAt(0).toUpperCase()}${vehicle.slice(1)} is van ${owner}`.slice(0, 200);
      // The owner's own words are the most reliable fact: stored directly, no AI step.
      const stored = facts?.add(text, `${by} (vraag ${q.id})`, now());
      if (subject) highlights.setAnnotation(subject.id, `${vehicleNoun(vehicle)} van ${owner}`, true);
      // Described again in any case: the new fact lets the AI name the owner of a vehicle it mentions.
      if (h && autoFacts) highlights.requestRedescribe(h.id);
      questions.resolve(q.id, 'answered', text, by, now());
      questions.setFact(q.id, stored ? 'done' : 'none', stored?.text ?? null);
      // Straight into the register when it is clear which vehicle it is (since 0.32.0); the bundling follows.
      const registered = register ? registerVehicleAnswer(register, vehicle, owner, { questionId: q.id, factId: stored?.id ?? null, by, now: now() }) : null;
      if (registered) onRegisterChanged?.();
      return { answer: text, fact: stored ? 'done' : 'none', ...(registered ? { register: registered } : {}) };
    }

    if (q.kind === 'household') {
      if (!register) return reply.code(400).send({ error: 'Het huishoudregister is niet beschikbaar' });
      const result = answerHousehold(q, body, { register, ...(facts ? { facts } : {}), questions, by, now: now() });
      if ('error' in result) return reply.code(400).send({ error: result.error });
      questions.resolve(q.id, 'answered', result.answer, by, now());
      questions.setFact(q.id, result.fact ? 'done' : 'none', result.fact);
      onRegisterChanged?.();
      return result;
    }

    if (q.kind === 'highlight') {
      const value = body.value;
      if (value !== 1 && value !== -1) return reply.code(400).send({ error: 'Kies goed of niet goed' });
      if (h) highlights.setFeedback(h.id, value, now());
      questions.resolve(q.id, 'answered', value === 1 ? 'goede highlight' : 'geen goede highlight', by, now());
      return { answer: value };
    }

    return reply.code(400).send({ error: 'Deze melding heeft geen antwoord; markeer hem als gezien' });
  });

  // A name Frigate's face recognition got wrong (since 0.36.0). The highlight loses it, is described again and gets a
  // "Wie is dit?" question once that is done; an open rating question about it is withdrawn (its score changed).
  app.post<{ Params: { id: string }; Body: { name?: unknown } }>('/api/admin/highlights/:id/not-recognised', async (request, reply) => {
    const name = typeof request.body?.name === 'string' ? request.body.name : '';
    const h = highlights.rejectRecognised(request.params.id, name);
    if (!h) return reply.code(404).send({ error: 'Highlight of naam niet gevonden' });
    if (autoFacts) highlights.requestRedescribe(h.id);
    const open = questions.openFor(h.id, 'highlight');
    if (open) questions.withdraw(open.id, now());
    return { recognized: h.subLabels, description: h.description };
  });

  app.post<{ Params: { id: string } }>('/api/admin/questions/:id/dismiss', async (request, reply) => {
    const q = questions.get(Number(request.params.id));
    if (!q || q.status !== 'open') return reply.code(404).send({ error: 'Vraag niet gevonden of al afgehandeld' });
    questions.resolve(q.id, 'dismissed', null, request.user?.username ?? 'onbekend', now());
    return reply.code(204).send();
  });
}
