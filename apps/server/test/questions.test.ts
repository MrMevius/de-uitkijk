import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCameraConfig } from '@uitkijk/shared';
import { buildApp } from '../src/app.ts';
import { FactStore } from '../src/ai/facts.ts';
import { hashPassword } from '../src/auth/passwords.ts';
import { AuthStore } from '../src/auth/store.ts';
import { FaceLibrary, libraryTime, markSuspects, matchFaceName, parseAttempt, type FaceAttempt } from '../src/faces/library.ts';
import { FaceWorker } from '../src/faces/worker.ts';
import { moments, personRect, RecordingFaces, singlePeople, type PersonTrack } from '../src/faces/recording.ts';
import { HighlightStore, type CandidateRecord } from '../src/highlights/store.ts';
import { StateHub } from '../src/hub.ts';
import { OPEN_LIMITS, QuestionGenerator } from '../src/questions/generator.ts';
import { answeredName, applyPersonAnswer, namedDescription, parsePersonAnswer, vehicleIsSubject } from '../src/questions/routes.ts';
import { askableVehicle, knownVehicle, makeModel, platesClose } from '../src/questions/vehicles.ts';
import type { Person } from '../src/household/store.ts';
import { QuestionStore } from '../src/questions/store.ts';
import { visitIdentity } from '../src/questions/visit.ts';

const cameras = parseCameraConfig(
  JSON.parse(readFileSync(new URL('../../../config/cameras.json', import.meta.url), 'utf8')),
);
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn();
});

const NOW = Date.UTC(2026, 10, 8, 20, 0) / 1000;

function setup() {
  const highlights = new HighlightStore(':memory:');
  const questions = new QuestionStore(':memory:');
  cleanup.push(() => highlights.close(), () => questions.close());
  let n = 0;
  const add = (
    over: Partial<CandidateRecord> & {
      ai?: { real: boolean; vehicle?: string; known?: boolean; marker?: boolean; seen?: 'ja' | 'nee' | 'onduidelijk' };
      selected?: boolean;
    } = {},
  ) => {
    const id = `h${++n}`;
    const start = over.startTime ?? NOW - n * 3600;
    const rec: CandidateRecord = {
      id, startTime: start, endTime: start + 20, cameras: ['voordeur'], camera: 'voordeur', frigateCamera: 'Vriezenveen_voordeur',
      repEvent: 'e', clipStart: start - 2, clipEnd: start + 22, eventStart: start - 5, eventEnd: start + 25, labels: ['person'],
      subLabels: [], score: 3, reasons: [], description: 'Persoon bij Voordeur', detections: [`ev-${id}`], ...over,
    };
    highlights.insert(rec, [id]);
    if (over.selected !== false) highlights.setSelected(id, true);
    highlights.setThumbnail(id, new Uint8Array([1]));
    if (over.ai) {
      highlights.setAiResult(id, 'Bij de deur staat iemand.', over.ai.real, start + 60, over.ai.vehicle ?? null, over.ai.known ?? false, over.ai.marker ?? null, [], over.ai.seen ?? null);
    }
    return id;
  };
  /** Face library stand-in: `attempts` lists unrecognised faces per Frigate event id. */
  const faceStub = (attempts: Record<string, Partial<FaceAttempt>> = {}, ready = true) => ({
    ready,
    refresh: async () => {},
    attemptsFor: (ids: string[]) =>
      ids.filter((i) => attempts[i]).map((i) => ({ file: `${i}.webp`, eventId: i, time: 1, guess: null, score: 0.3, ...attempts[i] })),
  });
  const generator = (extra: Partial<ConstructorParameters<typeof QuestionGenerator>[2]> = {}) =>
    new QuestionGenerator(highlights, questions, { cameras, now: () => NOW, faces: faceStub(), ...extra });
  return { highlights, questions, add, generator, faceStub };
}

/** Grey pixels for the face quality check: a sharp pattern, or a white blob for images 121 px wide (0.36.0). */
const testGrey = async (image: Uint8Array) => {
  const width = image.length >= 30 ? (image[24]! | (image[25]! << 8) | (image[26]! << 16)) + 1 : 0;
  return Uint8Array.from({ length: 64 * 64 }, (_, i) => (width === 121 ? 250 : ((i >> 2) + (i >> 8)) % 2 ? 200 : 60));
};

/** A minimal extended WebP header with the given size. */
function webp(width: number, height: number): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(30);
  b.set(new TextEncoder().encode('RIFF'), 0);
  b.set(new TextEncoder().encode('WEBPVP8X'), 8);
  const u24 = (o: number, v: number) => b.set([v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff], o);
  u24(24, width - 1);
  u24(27, height - 1);
  return b;
}

describe('question generator', () => {
  it('asks about unknown people, best first, within the open limit and only once', () => {
    const t = setup();
    for (let i = 0; i < 5; i++) t.add({ ai: { real: true, marker: true }, score: 2 + i });
    t.add({ ai: { real: true }, subLabels: ['Mark Mevius'] });
    t.add({ ai: { real: false } });
    const g = t.generator();
    g.runOnce();
    const open = t.questions.list('open').filter((q) => q.kind === 'person');
    expect(open).toHaveLength(OPEN_LIMITS.person);
    expect(open.map((q) => q.highlightId).sort()).toEqual(['h3', 'h4', 'h5']);
    t.questions.resolve(open[0]!.id, 'dismissed', null, 'mark', NOW);
    g.runOnce();
    expect(t.questions.list('all').filter((q) => q.kind === 'person')).toHaveLength(4);
    expect(t.questions.list('all').some((q) => q.highlightId === open[0]!.highlightId && q.status === 'open')).toBe(false);
  });

  it('asks once per distinct unknown vehicle and never for known ones', () => {
    const t = setup();
    t.add({ labels: ['car'], ai: { real: true, vehicle: 'zwarte Volkswagen up!, kenteken XX-123-Y' } });
    t.add({ labels: ['car'], ai: { real: true, vehicle: 'Zwarte Volkswagen up! kenteken XX-123-Y' } });
    t.add({ labels: ['car'], ai: { real: true, vehicle: 'rode Tesla Model 3', known: true } });
    t.generator().runOnce();
    const v = t.questions.list('open').filter((q) => q.kind === 'vehicle');
    expect(v).toHaveLength(1);
    expect(v[0]!.data.vehicle).toMatch(/Volkswagen up!/);
  });

  it('asks only about a vehicle the question can point at, and withdraws one among several parked cars (0.38.1)', () => {
    const t = setup();
    const parked = t.add({ labels: ['car'], ai: { real: false } });
    const golfs = ['grijze Volkswagen Golf, kenteken Z-632-FL', 'donkere Volkswagen Golf', 'zwarte Volvo V60'];
    t.highlights.setAiResult(parked, 'Er staan alleen geparkeerde auto\'s.', false, NOW, null, false, null, golfs.map((description) => ({ description, known: false })));
    const alone = t.add({ labels: ['car'], ai: { real: false } });
    t.highlights.setAiResult(alone, 'Er staat een auto.', false, NOW, null, false, null, [{ description: 'rode Tesla Model 3', known: false }]);
    const subject = t.add({ labels: ['car'] });
    t.highlights.setAiResult(subject, 'Een auto rijdt weg.', true, NOW, 'witte Ford Transit', false, null, [
      { description: 'witte Ford Transit', known: false },
      { description: 'grijze Kia Picanto', known: false },
    ]);
    const g = t.generator();
    g.runOnce();
    const asked = () => t.questions.list('open').filter((q) => q.kind === 'vehicle').map((q) => q.data.vehicle).sort();
    expect(asked()).toEqual(['rode Tesla Model 3', 'witte Ford Transit']);
    // A question asked before 0.38.1 about one of the parked cars is withdrawn.
    t.questions.add({ kind: 'vehicle', key: 'vehicle:old', highlightId: parked, title: 'Van wie is deze auto?', body: '', data: { vehicle: 'donkere Volkswagen Golf', noun: 'auto' } }, NOW);
    g.runOnce();
    expect(asked()).toEqual(['rode Tesla Model 3', 'witte Ford Transit']);
  });

  it('describes a highlight again before asking about a vehicle judged against older facts (0.22.1)', () => {
    const t = setup();
    // Described at 08:27 against the facts of then; at 10:17 the answer about the same van on another highlight added a fact.
    const bus = t.add({ labels: ['car'], ai: { real: true, vehicle: 'witte bestelbus met aanhanger vol ladders' } });
    const bike = t.add({ labels: ['bicycle'], ai: { real: true, vehicle: 'zwarte Gazelle e-bike met fietstassen' } });
    const factAt = NOW - 60;
    expect(t.highlights.get(bus)!.aiUpdated).toBeLessThan(factAt);
    const ai = { enabled: true, provider: 'codex', model: 'm', callsToday: 0, dailyCap: 60, lastSuccessAt: null, lastError: null, pending: 0 } as const;
    const g = t.generator({ aiStatus: () => ai, factsChangedAt: () => factAt });
    g.runOnce();
    expect(t.questions.list('open').filter((q) => q.kind === 'vehicle')).toHaveLength(0);
    expect(t.highlights.get(bus)).toMatchObject({ aiRedo: true, aiStatus: null });
    // Still waiting for the new description: nothing asked.
    g.runOnce();
    expect(t.questions.list('open').filter((q) => q.kind === 'vehicle')).toHaveLength(0);
    // With the new fact the AI recognises the van; the bicycle is still unknown and is asked about now.
    t.highlights.setAiResult(bus, 'De bestelbus van Roel rijdt weg.', true, factAt + 60, 'witte bestelbus met aanhanger vol ladders', true);
    t.highlights.setAiResult(bike, 'Iemand fietst weg.', true, factAt + 60, 'zwarte Gazelle e-bike met fietstassen', false);
    g.runOnce();
    expect(t.questions.list('open').filter((q) => q.kind === 'vehicle').map((q) => q.highlightId)).toEqual([bike]);
    // Without AI the verdict cannot be refreshed and the question is asked straight away.
    const u = setup();
    u.add({ labels: ['car'], ai: { real: true, vehicle: 'witte bestelbus met aanhanger vol ladders' } });
    u.generator({ factsChangedAt: () => NOW }).runOnce();
    expect(u.questions.list('open').filter((q) => q.kind === 'vehicle')).toHaveLength(1);
  });

  it('suggests a check after recurring false alarms and asks about borderline highlights', () => {
    const t = setup();
    for (let i = 0; i < 5; i++) t.add({ ai: { real: false }, startTime: Date.UTC(2026, 10, 7, 1, i * 10) / 1000 - (i > 2 ? 3 * 86400 : 0) });
    t.add({ score: 2.1 });
    t.generator().runOnce();
    const open = t.questions.list('open');
    const noise = open.find((q) => q.kind === 'noise')!;
    expect(noise.title).toBe("Veel valse alarmen bij Voordeur 's nachts");
    expect(noise.key).toBe("noise:voordeur|nacht:2026-W45");
    // Neither vehicles nor a person the AI does not see: the general causes for the dark.
    expect(noise.body).toContain('per dag: ma 0, di 0, wo 2, do 0, vr 0, za 3, zo 0');
    expect(noise.body).toContain('infraroodverlichting');
    expect((noise.data.examples as { id: string }[]).map((e) => e.id)).toEqual(['h3', 'h2', 'h1']);
    expect(open.some((q) => q.kind === 'highlight')).toBe(true);
  });

  it('names parked cars as the cause, and withdraws a suggestion once the false alarms stopped (0.44.0)', () => {
    const t = setup();
    const day = (d: number, h: number) => Date.UTC(2026, 10, d, h, 0) / 1000;
    let clock = day(8, 20);
    const parked = (start: number) =>
      t.add({ labels: ['car'], camera: 'oprit', cameras: ['oprit'], startTime: start, ai: { real: false } });
    for (const s of [day(4, 9), day(5, 10), day(6, 11), day(7, 12), day(8, 13)]) parked(s);
    for (const id of ['h1', 'h3', 'h5']) t.highlights.setAiResult(id, 'Een witte bestelbus staat geparkeerd op de oprit.', false, clock);
    t.add({ labels: ['person'], camera: 'oprit', cameras: ['oprit'], startTime: day(8, 14), ai: { real: false, seen: 'nee' } });
    const g = new QuestionGenerator(t.highlights, t.questions, { cameras, now: () => clock, faces: t.faceStub() });
    g.runOnce();
    const [noise] = t.questions.list('open').filter((q) => q.kind === 'noise');
    expect(noise!.title).toBe('Veel valse alarmen bij Oprit / Pad overdag');
    expect(noise!.body).toContain('6 highlights');
    expect(noise!.body).toContain('5 daarvan waren alleen een voertuig, zonder persoon, meestal stilstaand.');
    expect(noise!.body).not.toContain('infrarood');
    // A day later they still go on: the per-day numbers are refreshed, nothing is asked twice.
    clock = day(9, 20);
    g.runOnce();
    const again = t.questions.list('open').filter((q) => q.kind === 'noise');
    expect(again.map((q) => q.id)).toEqual([noise!.id]);
    expect(again[0]!.body).toContain('per dag: di 0, wo 1, do 1, vr 1, za 1, zo 2, ma 0');
    // Three quiet days: fewer than three in the last three days, so the suggestion is withdrawn.
    clock = day(11, 20);
    g.runOnce();
    expect(t.questions.list('open').filter((q) => q.kind === 'noise')).toHaveLength(0);
  });

  it('asks about a borderline highlight only after the AI looked, and withdraws it when the AI calls it noise (0.34.1)', () => {
    const t = setup();
    const id = t.add({ score: 2.1, labels: ['car'] });
    const aiStatus = () => ({ enabled: true as const, provider: 'codex' as const, model: 'm', callsToday: 1, dailyCap: 60, lastSuccessAt: null, lastError: null, pending: 1 });
    const g = t.generator({ aiStatus });
    g.runOnce();
    expect(t.questions.list('open').some((q) => q.kind === 'highlight')).toBe(false);
    // Asked before 0.34.1 (or without AI), then judged noise: withdrawn.
    t.generator().runOnce();
    expect(t.questions.list('open').some((q) => q.kind === 'highlight')).toBe(true);
    t.highlights.setAiResult(id, "Er staan geparkeerde auto's.", false, NOW);
    g.runOnce();
    expect(t.questions.list('open').some((q) => q.kind === 'highlight')).toBe(false);
  });

  it('withdraws a question about a highlight left open for two weeks, not a household one (0.51.1)', () => {
    const t = setup();
    const id = t.add({ score: 2.1, labels: ['car'] });
    t.generator().runOnce();
    const asked = t.questions.list('open').find((q) => q.kind === 'highlight')!;
    expect(asked.highlightId).toBe(id);
    t.questions.add({ kind: 'household', key: 'household:plate:96NBF1', title: 'Van wie is de auto met kenteken 96-NBF-1?', body: '', data: {} }, NOW);
    let clock = NOW + 13 * 86400;
    const g = new QuestionGenerator(t.highlights, t.questions, { cameras, now: () => clock, faces: t.faceStub() });
    g.runOnce();
    expect(t.questions.list('open').some((q) => q.id === asked.id)).toBe(true);
    clock = NOW + 15 * 86400;
    g.runOnce();
    expect(t.questions.list('open').some((q) => q.id === asked.id)).toBe(false);
    expect(t.questions.list('open').some((q) => q.key === 'household:plate:96NBF1')).toBe(true);
  });

  it('warns after a camera has had no picture for an hour and when Codex looks logged out', () => {
    const t = setup();
    let clock = NOW;
    const g = new QuestionGenerator(t.highlights, t.questions, {
      cameras,
      now: () => clock,
      cameraStatus: () => [{ id: 'achter_1', video: 'failed', checkedAt: clock }],
      aiStatus: () => ({ enabled: true, provider: 'codex', model: 'm', callsToday: 1, dailyCap: 60, lastSuccessAt: null, lastError: 'codex exited 1: Not logged in', pending: 2 }),
    });
    g.runOnce();
    expect(t.questions.list('open').map((q) => q.title)).toEqual(['Codex lijkt uitgelogd']);
    clock += 3600;
    g.runOnce();
    expect(t.questions.list('open').map((q) => q.title)).toContain('Achter het huis 1 geeft geen beeld');
  });

  it('closes questions about deleted highlights', () => {
    const t = setup();
    const id = t.add({ ai: { real: true, marker: true } });
    const g = t.generator();
    g.runOnce();
    expect(t.questions.list('open')).toHaveLength(1);
    t.highlights.tombstone(id);
    g.runOnce();
    expect(t.questions.list('open')).toHaveLength(0);
  });
});

describe('fewer and better questions (0.27.0)', () => {
  it('skips cars without make or plate and mostly hidden vehicles, keeps vans and bicycles', () => {
    for (const d of ['donkere sedan', 'grijze hatchback', 'donkere auto onder de carport, deels verborgen', 'donkere auto achter de bestelbus', 'grijze hatchback, kenteken niet leesbaar']) {
      expect(askableVehicle(d), d).toBe(false);
    }
    for (const d of ['witte bestelbus met aanhanger vol ladders', 'grijze Peugeot 108', 'donkere hatchback, kenteken G-929-VD', 'rode transportfiets met fietstassen']) {
      expect(askableVehicle(d), d).toBe(true);
    }
    // A plate Frigate read makes a car without make recognisable.
    expect(askableVehicle('grijze hatchback', ['TV666R'])).toBe(true);
  });

  it('recognises a vehicle the owner already told about by make and model or a nearly equal plate', () => {
    const known = ['Donkere Volkswagen up! is van Noëlle Snippe', 'Zwarte Tesla model 3 hatchback, kenteken G-929-VD is van Mark Mevius'];
    expect(makeModel('witte Mercedes-Benz Sprinter-bestelbus')).toBe('mercedes sprinter');
    expect(platesClose('G029VD', 'G929VD')).toBe(true);
    expect(platesClose('G929VD', 'TV666R')).toBe(false);
    expect(knownVehicle('zwarte Volkswagen up!', [], known)).toBe(true);
    expect(knownVehicle('donkergrijze hatchback, kenteken G-029-VD', [], known)).toBe(true);
    expect(knownVehicle('grijze hatchback', ['G929VD'], known)).toBe(true);
    expect(knownVehicle('witte Ford Fiesta', [], known)).toBe(false);
    // Only a make is not enough: there are many Volkswagens.
    expect(knownVehicle('zwarte Volkswagen', [], known)).toBe(false);
  });

  it('asks no vehicle question about a known vehicle and withdraws an open one after the answer arrives', () => {
    const t = setup();
    t.add({ labels: ['car'], ai: { real: true, vehicle: 'zwarte Volkswagen up!' } });
    let known: string[] = [];
    const g = t.generator({ knownVehicles: () => known });
    g.runOnce();
    const [q] = t.questions.list('open').filter((x) => x.kind === 'vehicle');
    expect(q).toBeDefined();
    known = ['Donkere Volkswagen up! is van Noëlle Snippe'];
    g.runOnce();
    expect(t.questions.get(q!.id)).toMatchObject({ status: 'dismissed', answeredBy: 'systeem' });
  });

  it('asks no person question about a speck in the distance or without a person on the camera, biggest first', () => {
    const t = setup();
    const tiny = t.add({ ai: { real: true }, personSize: 0.02, score: 9 });
    const none = t.add({ ai: { real: true }, personSize: 0, score: 9 });
    const small = t.add({ ai: { real: true }, personSize: 0.08, score: 5 });
    const big = t.add({ ai: { real: true }, personSize: 0.6, score: 2 });
    const legacy = t.add({ ai: { real: true }, score: 1 });
    t.generator({ faces: t.faceStub({}, false) }).runOnce();
    const asked = t.questions.list('open').filter((q) => q.kind === 'person').map((q) => q.highlightId);
    expect(asked).not.toContain(tiny);
    expect(asked).not.toContain(none);
    // Unknown size (imported before 0.27.0) is asked as before; the clearly visible ones first.
    expect(new Set(asked)).toEqual(new Set([big, legacy, small]));
  });
});

describe('the same visit (0.43.0)', () => {
  it('names a person from an answer or a face nearby, only when it is clear', () => {
    const t = setup();
    const at = NOW - 3600;
    const answered = t.add({ startTime: at, personCount: 1, camera: 'voordeur' });
    t.highlights.setAnnotation(answered, 'Johan Mevius (bewoner)', true);
    const here = t.add({ startTime: at + 60, personCount: 1, camera: 'voordeur' });
    const elsewhere = t.add({ startTime: at + 90, personCount: 1, camera: 'oprit' });
    const later = t.add({ startTime: at + 600, personCount: 1 });
    const two = t.add({ startTime: at + 30, personCount: 2 });
    const all = t.highlights.candidatesSince(0);
    expect(visitIdentity(t.highlights.get(here)!, all)).toMatchObject({ name: 'Johan Mevius', category: 'bewoner', source: 'antwoord' });
    expect(visitIdentity(t.highlights.get(elsewhere)!, all, { sameCamera: true })).toBeNull();
    expect(visitIdentity(t.highlights.get(elsewhere)!, all)).toMatchObject({ name: 'Johan Mevius' });
    expect(visitIdentity(t.highlights.get(later)!, all)).toBeNull();
    expect(visitIdentity(t.highlights.get(two)!, all)).toBeNull();
    // Two different people nearby: not clear.
    const face = t.add({ startTime: at + 120, personCount: 1, subLabels: ['Tineke Mevius'] });
    expect(visitIdentity(t.highlights.get(elsewhere)!, t.highlights.candidatesSince(0))).toBeNull();
    // Answers only: Frigate's face does not count, Johan's answer stands.
    expect(visitIdentity(t.highlights.get(elsewhere)!, t.highlights.candidatesSince(0), { answersOnly: true })).toMatchObject({ name: 'Johan Mevius' });
    expect(face).toBeTruthy();
  });

  it('answers a person question itself when the administrator named the same person on this camera just before', () => {
    const t = setup();
    const at = NOW - 3600;
    const answered = t.add({ ai: { real: true }, startTime: at, personCount: 1 });
    t.highlights.setAnnotation(answered, 'Tineke Mevius (bewoner)', true);
    const next = t.add({ ai: { real: true }, startTime: at + 45, personCount: 1 });
    const other = t.add({ ai: { real: true }, startTime: at + 4000, personCount: 1 });
    const auto: [string, string][] = [];
    t.generator({ faces: t.faceStub({}, false), autoAnswer: (c, answer) => (auto.push([c.id, answer]), true) }).runOnce();
    expect(auto).toEqual([[next, 'Tineke Mevius (bewoner)']]);
    const asked = t.questions.list('open').filter((q) => q.kind === 'person').map((q) => q.highlightId);
    expect(asked).toContain(other);
    expect(asked).not.toContain(next);
  });
});

describe('person seen by the AI (0.39.0)', () => {
  it('asks nobody about a Frigate person the AI clearly does not see, and withdraws such an open question', () => {
    const t = setup();
    // 2026-11-17 15:24, Achter het huis 1: "Er staan drie auto's geparkeerd; er is geen persoon zichtbaar."
    const nobody = t.add({ ai: { real: true, seen: 'nee' }, personSize: 0.075, score: 9 });
    const dark = t.add({ ai: { real: true, seen: 'onduidelijk' }, personSize: 0.2, score: 5 });
    const seen = t.add({ ai: { real: true, seen: 'ja' }, personSize: 0.4, score: 4 });
    const g = t.generator({ faces: t.faceStub({}, false) });
    g.runOnce();
    const asked = () => t.questions.list('open').filter((q) => q.kind === 'person').map((q) => q.highlightId);
    expect(new Set(asked())).toEqual(new Set([dark, seen]));
    expect(asked()).not.toContain(nobody);
    // Described again (as at the first start of 0.39.0): an open question about nobody is withdrawn.
    t.highlights.setAiResult(seen, 'Er staan auto\'s geparkeerd.', true, NOW, null, false, null, [], 'nee');
    g.runOnce();
    expect(t.questions.getByKey(`person:${seen}`)).toMatchObject({ status: 'dismissed', answeredBy: 'systeem' });
  });

  it('keeps where Frigate saw the person seen best', () => {
    const t = setup();
    const id = t.add({ personBox: [0.415, 0.157, 0.025, 0.075] });
    expect(t.highlights.get(id)).toMatchObject({ personBox: [0.415, 0.157, 0.025, 0.075], aiPersonSeen: null });
  });
});

describe('answering questions', () => {
  async function api(faces?: FaceLibrary, household?: { people: () => Person[] }) {
    const t = setup();
    const facts = new FactStore(':memory:');
    const auth = new AuthStore(':memory:');
    const hub = new StateHub('live', cameras, 15_000);
    const app = buildApp({ hub, auth: { store: auth, publicUrl: 'https://u.example' }, questions: { questions: t.questions, highlights: t.highlights, facts, autoFacts: true, faces, ...(household ? { household } : {}), now: () => NOW } });
    cleanup.push(() => app.close(), () => hub.stop(), () => auth.close(), () => facts.close());
    const user = auth.createUser('mark', 'admin');
    auth.redeemLink(auth.createLink(user.id, 'activate'), await hashPassword('correct horse battery'));
    const headers = { cookie: `uitkijk_session=${auth.createSession(user.id)}`, origin: 'https://u.example' };
    const answer = (id: number, payload: object) => app.inject({ method: 'POST', url: `/api/admin/questions/${id}/answer`, headers, payload });
    return { ...t, facts, app, headers, answer };
  }

  it('takes a wrong Frigate name off a highlight, then asks who it is (0.36.0)', async () => {
    const t = await api();
    // 2026-11-13: Frigate called a man under a dark cap "Roel" at 100 %; the score had the × 0.4 of a known person.
    const id = t.add({ ai: { real: true }, subLabels: ['Roel Snippe'], score: 1.8, reasons: ['fiets', 'bekende persoon'], description: 'Roel Snippe bij Voordeur' });
    t.questions.add({ kind: 'highlight', key: `highlight:${id}`, highlightId: id, title: 'Was dit een goede highlight?', body: '' }, NOW);
    const list = (await t.app.inject({ url: '/api/admin/questions', headers: t.headers })).json() as { highlight: { recognized: string[] } }[];
    expect(list[0]!.highlight.recognized).toEqual(['Roel Snippe']);
    const wrong = await t.app.inject({ method: 'POST', url: `/api/admin/highlights/${id}/not-recognised`, headers: t.headers, payload: { name: 'Jasper Mevius' } });
    expect(wrong.statusCode).toBe(404);
    const res = await t.app.inject({ method: 'POST', url: `/api/admin/highlights/${id}/not-recognised`, headers: t.headers, payload: { name: 'Roel Snippe' } });
    expect(res.statusCode).toBe(200);
    expect(t.highlights.get(id)).toMatchObject({
      subLabels: [], rejectedNames: ['Roel Snippe'], baseScore: 4.5, score: 4.5, reasons: ['fiets'], description: 'Persoon bij Voordeur', aiRedo: true,
    });
    expect(t.questions.openFor(id, 'highlight')).toBeUndefined();
    // "Wie is dit?" waits for the new description, then follows.
    t.generator().runOnce();
    expect(t.questions.openFor(id, 'person')).toBeUndefined();
    t.highlights.setAiResult(id, 'Een man met een muts staat bij de voordeur.', true, NOW);
    t.generator().runOnce();
    expect(t.questions.openFor(id, 'person')).toBeDefined();
  });

  it('marks library photos suspect after two wrong names and says so once (0.38.0)', () => {
    // A photo added after the wrong names is not suspect; one wrong name is not enough.
    const people = [
      { name: 'Roel Snippe', images: [{ file: 'new.webp', time: NOW - 100 }, { file: 'old.webp', time: NOW - 9 * 86400 }] },
      { name: 'Jasper Mevius', images: [{ file: 'j.webp', time: NOW - 9 * 86400 }] },
    ];
    const marked = markSuspects(people, [
      { name: 'Roel Snippe', at: NOW - 2 * 86400 },
      { name: 'Roel Snippe', at: NOW - 86400 },
      { name: 'Jasper Mevius', at: NOW - 86400 },
    ]);
    expect(marked.map((p) => [p.name, p.rejected, p.images.map((i) => i.suspect)])).toEqual([
      ['Roel Snippe', 2, [false, true]],
      ['Jasper Mevius', 1, [false]],
    ]);

    const t = setup();
    for (const at of [NOW - 2 * 86400, NOW - 86400]) {
      const id = t.add({ subLabels: ['Roel Snippe'], startTime: at, selected: false });
      t.highlights.rejectRecognised(id, 'Roel Snippe');
    }
    const faces = { ...t.faceStub(), libraryImages: () => people };
    t.generator({ faces }).runOnce();
    const asked = t.questions.list('open', 100).filter((q) => q.kind === 'system');
    expect(asked.map((q) => q.title)).toEqual(['Frigate noemde 2 keer ten onrechte Roel']);
    expect(asked[0]!.body).toContain("1 foto als verdacht gemarkeerd");
    // Not again for the same library.
    t.questions.resolve(asked[0]!.id, 'dismissed', null, 'mark', NOW);
    t.generator({ faces }).runOnce();
    expect(t.questions.list('all', 100).filter((q) => q.kind === 'system')).toHaveLength(1);
  });

  it('keeps the other recognised name when one of two is rejected (0.36.1)', async () => {
    // 2026-11-13: "Roel Snippe en Johan Mevius" became "Johan Mevius en Johan Mevius".
    const t = await api();
    const id = t.add({ ai: { real: true }, subLabels: ['Roel Snippe', 'Johan Mevius'], description: 'Roel Snippe en Johan Mevius bij Achter het huis 1, daarna Oprit / Pad' });
    const res = await t.app.inject({ method: 'POST', url: `/api/admin/highlights/${id}/not-recognised`, headers: t.headers, payload: { name: 'Roel Snippe' } });
    expect(res.statusCode).toBe(200);
    expect(t.highlights.get(id)).toMatchObject({ subLabels: ['Johan Mevius'], description: 'Johan Mevius bij Achter het huis 1, daarna Oprit / Pad' });
  });

  it('applies one answer to the other highlights of the same visit that were ticked (0.27.0)', async () => {
    const t = await api();
    const first = t.add({ ai: { real: true, marker: true }, startTime: NOW - 600, score: 5 });
    const second = t.add({ ai: { real: true }, startTime: NOW - 300, camera: 'oprit', cameras: ['oprit'] });
    const third = t.add({ ai: { real: true }, startTime: NOW - 200 });
    const otherDay = t.add({ ai: { real: true }, startTime: NOW - 86400 });
    const named = t.add({ ai: { real: true }, startTime: NOW - 100 });
    t.highlights.setAnnotation(named, 'Roel Snippe (buren)', true);
    t.questions.add({ kind: 'person', key: `person:${first}`, highlightId: first, title: 'Wie is dit?', body: '' }, NOW);
    const q = t.questions.getByKey(`person:${first}`)!;
    const list = (await t.app.inject({ url: '/api/admin/questions', headers: t.headers })).json() as { id: number; sameVisit?: { id: string }[] }[];
    expect(list.find((x) => x.id === q.id)!.sameVisit!.map((h) => h.id)).toEqual([second, third]);
    // The administrator unticked the third; an id from another day is ignored.
    const res = await t.answer(q.id, { category: 'bewoner', name: 'Tineke', also: [second, otherDay] });
    expect(res.json()).toMatchObject({ answer: 'Tineke (bewoner)', also: 1 });
    expect(t.highlights.get(second)).toMatchObject({ annotation: 'Tineke (bewoner)', annotationKnown: true, aiRedo: true });
    expect(t.highlights.get(third)!.annotation).toBeNull();
    expect(t.highlights.get(otherDay)!.annotation).toBeNull();
    // Its own answered question (face learning), but no second fact.
    expect(t.questions.getByKey(`person:${second}`)).toMatchObject({ status: 'answered', answer: 'Tineke (bewoner)', factStatus: 'none' });
  });

  it('treats a nickname from the household register as that person (0.24.2)', async () => {
    const tineke = { id: 1, name: 'Tineke Mevius', role: 'bewoner', relation: '', aliases: ['Tini'], sources: [], locked: [], createdAt: 0, updatedAt: 0 } as unknown as Person;
    const t = await api(undefined, { people: () => [tineke] });
    t.add({ labels: ['car'], ai: { real: true, vehicle: 'lichtblauwe Volkswagen e-up!' } });
    t.add({ labels: ['car'], ai: { real: true, vehicle: 'rode Tesla Model 3' } });
    t.generator().runOnce();
    const [a, b] = t.questions.list('open').filter((q) => q.kind === 'vehicle');
    // An older answer with the nickname gives no extra button.
    t.questions.resolve(b!.id, 'answered', 'Rode Tesla Model 3 is van Tini', 'mark', NOW);
    expect((await t.app.inject({ url: '/api/admin/faces', headers: t.headers })).json()).toMatchObject({ names: ['Tineke Mevius'] });
    expect((await t.answer(a!.id, { owner: 'tini', vehicle: 'lichtblauwe Volkswagen e-up!' })).json()).toMatchObject({ answer: 'Lichtblauwe Volkswagen e-up! is van Tineke Mevius' });
  });

  it('offers names from earlier answers as buttons and matches them like library names (0.22.5)', async () => {
    const t = await api();
    const p = t.add({ ai: { real: true, marker: true } });
    t.add({ labels: ['car'], ai: { real: true, vehicle: 'witte Hyundai bestelbus' } });
    t.generator().runOnce();
    const qs = t.questions.list('open');
    const person = qs.find((q) => q.kind === 'person' && q.highlightId === p)!;
    const vehicle = qs.find((q) => q.kind === 'vehicle')!;
    expect((await t.app.inject({ url: '/api/admin/faces', headers: t.headers })).json()).toMatchObject({ names: [] });
    await t.answer(person.id, { category: 'buren', name: 'Roel Snippe' });
    expect((await t.app.inject({ url: '/api/admin/faces', headers: t.headers })).json()).toMatchObject({ names: ['Roel Snippe'] });
    // A typed first name becomes the full name, as with Frigate's library.
    expect((await t.answer(vehicle.id, { owner: 'roel', vehicle: 'witte Hyundai bestelbus' })).json()).toMatchObject({ answer: 'Witte Hyundai bestelbus is van Roel Snippe' });
    expect(answeredName({ kind: 'vehicle', answer: 'Witte Hyundai bestelbus is van Bert Hemmer' })).toBe('Bert Hemmer');
  });

  it('puts who came by lately first among the name buttons (0.52.0)', async () => {
    const people = ['Arjan Jurjens', 'Bert Hemmer', 'Tineke Mevius'].map((name, id) => ({ id, name, role: 'bewoner', relation: '', aliases: [], sources: [], locked: [], createdAt: 0, updatedAt: 0 }) as unknown as Person);
    const t = await api(undefined, { people: () => people });
    t.add({ startTime: NOW - 3600, subLabels: ['Tineke Mevius'] });
    t.add({ startTime: NOW - 1800, subLabels: ['Tineke Mevius'] });
    t.add({ startTime: NOW - 600, subLabels: ['Bert Hemmer'] });
    // Long ago: does not count.
    t.add({ startTime: NOW - 90 * 86400, subLabels: ['Arjan Jurjens'] });
    t.add({ startTime: NOW - 91 * 86400, subLabels: ['Arjan Jurjens'] });
    t.add({ startTime: NOW - 92 * 86400, subLabels: ['Arjan Jurjens'] });
    expect((await t.app.inject({ url: '/api/admin/faces', headers: t.headers })).json()).toMatchObject({ names: ['Tineke Mevius', 'Bert Hemmer', 'Arjan Jurjens'] });
    expect(answeredName({ kind: 'vehicle', answer: 'onbekende auto' })).toBeNull();
    expect(answeredName({ kind: 'person', answer: 'PostNL (bezorger of dienstverlener)' })).toBeNull();
    expect(answeredName({ kind: 'person', answer: 'onbekend' })).toBeNull();
  });

  it('labels a person and a vehicle; the vehicle answer becomes a fact for the AI', async () => {
    const t = await api();
    const p = t.add({ ai: { real: true, marker: true } });
    const v = t.add({ labels: ['car'], ai: { real: true, vehicle: 'zwarte Volkswagen up!, kenteken XX-123-Y' } });
    t.generator().runOnce();
    const qs = (await t.app.inject({ url: '/api/admin/questions', headers: t.headers })).json<{ id: number; kind: string; highlight: { id: string } }[]>();
    const person = qs.find((q) => q.kind === 'person' && q.highlight.id === p)!;
    const vehicle = qs.find((q) => q.kind === 'vehicle')!;

    expect((await t.answer(person.id, { category: 'iets' })).statusCode).toBe(400);
    expect((await t.answer(person.id, { category: 'bezorger', name: 'PostNL\n<b>' })).json()).toEqual({ answer: 'PostNL (bezorger of dienstverlener)', fact: 'pending', face: 'none', also: 0 });
    expect(t.questions.get(person.id)!.factStatus).toBe('pending');
    // A courier is annotated and described again, but does not count as known and teaches no face.
    expect(t.highlights.get(p)).toMatchObject({ annotation: 'PostNL (bezorger of dienstverlener)', annotationKnown: false, aiRedo: true });
    expect((await t.answer(person.id, { category: 'bewoner' })).statusCode).toBe(404);
    const res = await t.answer(vehicle.id, { owner: 'Tini', vehicle: 'zwarte Volkswagen up!, kenteken XX-123-Y' });
    expect(res.json()).toMatchObject({ answer: 'Zwarte Volkswagen up!, kenteken XX-123-Y is van Tini', fact: 'done' });
    expect(t.facts.list()).toMatchObject([{ text: 'Zwarte Volkswagen up!, kenteken XX-123-Y is van Tini', createdBy: `mark (vraag ${vehicle.id})` }]);
    expect(t.questions.get(vehicle.id)).toMatchObject({ factStatus: 'done', fact: 'Zwarte Volkswagen up!, kenteken XX-123-Y is van Tini' });
    expect(t.highlights.get(v)).toMatchObject({ annotation: 'auto van Tini', annotationKnown: true, aiRedo: true });
  });

  it('asks whose bicycle it is and keeps one spelling per person (0.14)', async () => {
    const library = { ready: true, knownNames: () => ['Jasper Mevius', 'Mark Mevius'] } as unknown as FaceLibrary;
    const t = await api(library);
    const b = t.add({ labels: ['bicycle'], ai: { real: true, vehicle: 'zwarte Gazelle e-bike met fietstassen' } });
    t.generator().runOnce();
    const q = t.questions.list('open').find((x) => x.highlightId === b)!;
    expect(q).toMatchObject({ kind: 'vehicle', title: 'Van wie is deze fiets?', data: { vehicle: 'zwarte Gazelle e-bike met fietstassen', noun: 'fiets' } });

    expect((await t.answer(q.id, { owner: 'jasper', vehicle: 'zwarte Gazelle e-bike met fietstassen' })).json()).toMatchObject({
      answer: 'Zwarte Gazelle e-bike met fietstassen is van Jasper Mevius',
    });
    expect(t.highlights.get(b)).toMatchObject({ annotation: 'fiets van Jasper Mevius', annotationKnown: true, aiRedo: true });
  });

  it('does not label a highlight with a vehicle parked in the background (0.19.2)', async () => {
    const t = await api();
    // A neighbour walks by; Bert's van happens to stand in the background (not the AI's `vehicle`).
    const h = t.add({ ai: { real: true } });
    t.highlights.setAiResult(h, 'Een meisje loopt over het erf.', true, NOW, null, false, false, [{ description: 'witte Mercedes-Benz Sprinter-bestelbus', known: false }]);
    t.questions.add({ kind: 'vehicle', key: 'vehicle:bus', highlightId: h, title: 'Van wie is deze auto?', body: 'x', data: { vehicle: 'witte Mercedes-Benz Sprinter-bestelbus', noun: 'auto' } }, NOW);
    const q = t.questions.list('open').find((x) => x.kind === 'vehicle' && x.highlightId === h)!;
    expect((await t.answer(q.id, { owner: 'Bert', vehicle: 'witte Mercedes-Benz Sprinter-bestelbus' })).json()).toMatchObject({ fact: 'done' });
    expect(t.facts.list().map((f) => f.text)).toContain('Witte Mercedes-Benz Sprinter-bestelbus is van Bert');
    expect(t.highlights.get(h)).toMatchObject({ annotation: null, annotationKnown: false, aiRedo: true });
    // The vehicle the event is about does label it, unless someone already said who the person is.
    expect(vehicleIsSubject({ aiVehicle: 'Witte Mercedes-Benz Sprinter-bestelbus', annotation: null }, 'witte mercedes benz sprinter bestelbus')).toBe(true);
    expect(vehicleIsSubject({ aiVehicle: 'witte Mercedes-Benz Sprinter-bestelbus', annotation: 'Bert (bezoeker)' }, 'witte Mercedes-Benz Sprinter-bestelbus')).toBe(false);
  });

  it('turns a highlight answer into feedback, dismisses suggestions and counts open questions', async () => {
    const t = await api();
    const h = t.add({ score: 2.1 });
    for (let i = 0; i < 5; i++) t.add({ ai: { real: false }, startTime: Date.UTC(2026, 10, 7, 1, i * 10) / 1000 });
    t.generator().runOnce();
    const qs = t.questions.list('open');
    const hq = qs.find((q) => q.kind === 'highlight' && q.highlightId === h)!;
    const nq = qs.find((q) => q.kind === 'noise')!;
    expect((await t.app.inject({ url: '/api/admin/questions/count', headers: t.headers })).json()).toEqual({ open: qs.length });
    expect((await t.answer(hq.id, { value: -1 })).statusCode).toBe(200);
    expect(t.highlights.get(h)!.feedback).toBe(-1);
    expect((await t.answer(nq.id, {})).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'POST', url: `/api/admin/questions/${nq.id}/dismiss`, headers: t.headers })).statusCode).toBe(204);
    expect(t.questions.get(nq.id)!.status).toBe('dismissed');
  });
});

describe('facts from answers about people', () => {
  it('lets the AI write a fact from the still and the answer, or none, and retries failures', async () => {
    const { FactWorker } = await import('../src/questions/fact-worker.ts');
    const t = setup();
    const facts = new FactStore(':memory:');
    cleanup.push(() => facts.close());
    for (let i = 0; i < 3; i++) t.add({ ai: { real: true, marker: true } });
    t.generator().runOnce();
    const qs = t.questions.list('open');
    for (const q of qs) {
      t.questions.resolve(q.id, 'answered', 'PostNL (bezorger of dienstverlener)', 'mark', NOW);
      t.questions.setFact(q.id, 'pending');
    }
    const answers = ['De PostNL-bezorger komt met een oranje-witte PostNL-bestelbus.', null, 'fail'];
    const seen: { size: number; answer: string }[] = [];
    const worker = new FactWorker(t.questions, t.highlights, facts, async (img, ctx) => {
      seen.push({ size: img.length, answer: ctx.answer });
      const a = answers.shift();
      if (a === 'fail') throw new Error('codex exited 1');
      return a ?? null;
    }, { cameras, now: () => NOW, toJpeg: async (b) => b, still: async () => new Uint8Array(99), maxAttempts: 1 });
    await worker.runOnce();
    await worker.runOnce();
    await worker.runOnce();
    expect(await worker.runOnce()).toBe(false);
    expect(seen.every((s) => s.size === 99 && s.answer === 'PostNL (bezorger of dienstverlener)')).toBe(true);
    expect(facts.list()).toMatchObject([{ text: 'De PostNL-bezorger komt met een oranje-witte PostNL-bestelbus.', createdBy: expect.stringMatching(/^AI \(vraag \d+\)$/) }]);
    expect(t.questions.list('all').map((q) => q.factStatus).sort()).toEqual(['done', 'failed', 'none']);
  });

  it('asks the AI only for visible, stable features and never for faces or clothing of private people', async () => {
    const { buildFactPrompt, parseFact } = await import('../src/ai/fact-writer.ts');
    const prompt = buildFactPrompt({ question: 'Wie is dit?', answer: 'Oma (bezoeker)', cameraName: 'Voordeur' });
    expect(prompt).toContain('Antwoord van de bewoner: Oma (bezoeker)');
    expect(prompt).toContain('Nooit gebruiken: gezicht, haar, lichaamsbouw, leeftijd of gewone kleding van privépersonen');
    expect(prompt).toContain('Geen momentopname');
    expect(prompt).toContain('Alleen ernaast staan is niet genoeg');
    expect(parseFact('{"fact":""}')).toBeNull();
    expect(parseFact('{"fact":"Oma komt met een <i>grijze</i> Toyota Yaris.\\n"}')).toBe('Oma komt met een grijze Toyota Yaris.');
  });
});

describe('learning from answers (0.13)', () => {
  it('asks "who is this" about every unknown person, best first, once per highlight (0.18)', () => {
    const t = setup();
    const face = t.add({ ai: { real: true }, score: 5 });
    const plain = t.add({ ai: { real: true }, score: 3 }); // no face kept: asked anyway, the answer names the highlight
    t.add({ ai: { real: true }, subLabels: ['Mark Mevius'], score: 6 }); // recognised by Frigate
    t.add({ ai: { real: false }, score: 7 }); // noise
    const bike = t.add({ labels: ['bicycle'], ai: { real: true, vehicle: 'fiets' } });
    const faces = t.faceStub({ [`ev-${face}`]: { guess: 'Tineke Mevius', score: 0.82 } });
    t.generator({ faces }).runOnce();

    const open = t.questions.list('open');
    expect(open.filter((q) => q.kind === 'person').map((q) => q.highlightId).sort()).toEqual([face, plain].sort());
    // "fiets" alone is too vague to recognise later.
    expect(open.some((q) => q.highlightId === bike)).toBe(false);
    const fq = open.find((q) => q.highlightId === face)!;
    expect(fq.data).toEqual({ faces: [`ev-${face}.webp`], guess: 'Tineke Mevius' });
    expect(fq.body).toBe('Bij de deur staat iemand. Voordeur, zo 8 nov, 20:00. Frigate denkt aan Tineke Mevius (82%), maar weet het niet zeker.'.replace('20:00', fq.body.match(/\d\d:\d\d/)![0]));
    expect(open.find((q) => q.highlightId === plain)!.data).toEqual({ faces: [] });

    // Without a readable face library people are still asked about, just without face crops.
    const later = t.add({ ai: { real: true }, score: 4 });
    t.generator({ faces: t.faceStub({}, false) }).runOnce();
    expect(t.questions.list('open').some((q) => q.highlightId === later)).toBe(true);
  });

  it('asks whose vehicle it is for every unknown vehicle the AI saw, also parked ones (0.18)', () => {
    const t = setup();
    const id = t.add({ labels: ['person'], ai: { real: true } });
    t.highlights.setAiResult(id, 'Een persoon loopt over de oprit.', true, NOW, null, false, false, [
      { description: 'donkerblauwe Volvo V60', known: false },
      { description: 'rode Tesla Model 3', known: true },
      { description: 'zwarte kleine hatchback, merk en model niet duidelijk herkenbaar', known: false },
    ]);
    const parked = t.add({ labels: ['car'] });
    t.highlights.setAiResult(parked, 'Een auto staat geparkeerd.', true, NOW, null, false, false, [{ description: 'witte Renault Kangoo bestelbus', known: false }]);
    // An event that is no highlight (any more) is not asked about: it is not in the archive (0.31.0).
    const dropped = t.add({ labels: ['car'], selected: false });
    t.highlights.setAiResult(dropped, 'Een auto rijdt weg.', true, NOW, null, false, false, [{ description: 'grijze Peugeot 108', known: false }]);
    t.generator().runOnce();
    const open = t.questions.list('open');
    // The person question comes first for the first highlight; its vehicle waits until that one is answered.
    expect(open.filter((q) => q.kind === 'vehicle').map((q) => q.data.vehicle)).toEqual(['witte Renault Kangoo bestelbus']);
    const person = open.find((q) => q.highlightId === id)!;
    t.questions.resolve(person.id, 'answered', 'Mark Mevius (bewoner)', 'mark', NOW);
    t.generator().runOnce();
    const vehicles = t.questions.list('open').filter((q) => q.kind === 'vehicle');
    // The Volvo stands among other cars: a question could not point at it (0.38.1).
    expect(vehicles.map((q) => q.data.vehicle)).toEqual(['witte Renault Kangoo bestelbus']);
    expect(vehicles[0]!.title).toBe('Van wie is deze auto?');
    // An open question about a vehicle the AI could not tell apart (asked before this rule) is withdrawn.
    t.questions.add({ kind: 'vehicle', key: 'vehicle:x', highlightId: null, title: 'Van wie is deze auto?', body: 'x', data: { vehicle: 'grijze hatchback, merk en model niet duidelijk herkenbaar' } }, NOW);
    t.generator().runOnce();
    expect(t.questions.list('open').some((q) => q.key === 'vehicle:x')).toBe(false);
    expect(askableVehicle('Blauwe compacte MPV, merk en model niet leesbaar')).toBe(false);
    expect(askableVehicle('grijze Volvo V60, kenteken niet leesbaar')).toBe(true);
    // Wheelie bins are not vehicles (0.22.2).
    expect(askableVehicle('zwarte rolcontainer met oranje deksel')).toBe(false);
    expect(askableVehicle('groene kliko')).toBe(false);
    expect(askableVehicle('witte Mercedes-Benz Sprinter-bestelbus')).toBe(true);
  });

  it('annotates, describes again, queues a fact and teaches Frigate the face of a named resident or visitor', () => {
    const t = setup();
    const id = t.add({ ai: { real: true } });
    const qid = (n: number) => (t.questions.add({ kind: 'person', key: `person:${n}`, highlightId: id, title: 'Wie is dit?', body: 'x' }, NOW), t.questions.list('all')[0]!.id);
    const faces = new FaceLibrary({ frigateUrl: 'https://f' });
    const opts = { questions: t.questions, highlights: t.highlights, autoFacts: true, faces };

    expect(applyPersonAnswer(t.questions.get(qid(1))!, 'Tineke (bewoner)', opts)).toEqual({ fact: 'pending', face: 'pending' });
    expect(t.highlights.get(id)).toMatchObject({ annotation: 'Tineke (bewoner)', annotationKnown: true, aiRedo: true, aiStatus: null });
    expect(t.questions.list('all')[0]).toMatchObject({ factStatus: 'pending', faceStatus: 'pending', faceName: 'Tineke' });
    expect(applyPersonAnswer(t.questions.get(qid(2))!, 'onbekend', opts)).toEqual({ fact: 'none', face: 'none' });
    expect(t.highlights.get(id)!.annotationKnown).toBe(false);
    // Family, neighbours and regular help come back: known, and their faces are learned.
    expect(applyPersonAnswer(t.questions.get(qid(3))!, 'Kees (vaste hulp)', opts)).toEqual({ fact: 'pending', face: 'pending' });
    expect(t.highlights.get(id)!.annotationKnown).toBe(true);
    // A passer-by is never known; without a name there is nothing to write a fact from.
    expect(applyPersonAnswer(t.questions.get(qid(4))!, 'voorbijganger', opts)).toEqual({ fact: 'none', face: 'none' });
    expect(applyPersonAnswer(t.questions.get(qid(5))!, 'Jan (voorbijganger)', opts)).toEqual({ fact: 'pending', face: 'none' });
    expect(t.highlights.get(id)!.annotationKnown).toBe(false);
    expect(parsePersonAnswer('Oma (Tini) (bezoeker)')).toEqual({ name: 'Oma (Tini)', category: 'bezoeker' });
  });

  it('puts the name in without an AI call and writes facts only when there is something to learn (0.40.0)', () => {
    const t = setup();
    const opts = { questions: t.questions, highlights: t.highlights, autoFacts: true };
    const ask = (id: string) => (t.questions.add({ kind: 'person', key: `person:${id}`, highlightId: id, title: 'Wie is dit?', body: 'x' }, NOW), t.questions.getByKey(`person:${id}`)!);
    // "Een persoon loopt …" with one person, no marker or vehicle: name in, no AI call, no fact.
    const plain = t.add({ ai: { real: true, marker: false }, personCount: 1 });
    t.highlights.setAiResult(plain, 'Een persoon loopt naar de voordeur.', true, NOW, null, false, false);
    expect(applyPersonAnswer(ask(plain), 'Tineke Mevius (bewoner)', opts).fact).toBe('none');
    expect(t.highlights.get(plain)).toMatchObject({ aiDescription: 'Tineke loopt naar de voordeur.', aiRedo: false, aiStatus: 'done' });
    // Two people, or a sentence that does not start with the person: the AI rewrites it.
    const two = t.add({ ai: { real: true, marker: false }, personCount: 2 });
    t.highlights.setAiResult(two, 'Een persoon en een kind lopen naar de deur.', true, NOW, null, false, false);
    applyPersonAnswer(ask(two), 'Johan Mevius (bewoner)', opts);
    expect(t.highlights.get(two)).toMatchObject({ aiRedo: true });
    // A vehicle the event is about, or work clothes: a fact can be learned.
    const van = t.add({ ai: { real: true, marker: false, vehicle: 'witte Mercedes-Benz Sprinter' } });
    expect(applyPersonAnswer(ask(van), 'Bert Hemmer (buren)', opts).fact).toBe('pending');
    // "Onbekend" changes nothing in the description.
    const unknown = t.add({ ai: { real: true, marker: false } });
    applyPersonAnswer(ask(unknown), 'onbekend', opts);
    expect(t.highlights.get(unknown)).toMatchObject({ aiRedo: false, aiStatus: 'done' });
    expect(namedDescription({ aiDescription: 'Een vrouw zet de kliko buiten.', personCount: null }, 'Vera Snippe')).toBe('Vera zet de kliko buiten.');
    expect(namedDescription({ aiDescription: 'Iemand loopt de oprit op.', personCount: 1 }, 'Jasper Mevius')).toBe('Jasper loopt de oprit op.');
  });

  it('stores the kept face crops under the matching library name in Frigate', async () => {
    const t = setup();
    const ev = '1794150548.746085-gotiou';
    const id = t.add({ ai: { real: true }, detections: [ev] });
    t.questions.add({ kind: 'person', key: 'person:x', highlightId: id, title: 'Wie is dit?', body: 'x' }, NOW);
    const q = t.questions.list('all')[0]!;
    t.questions.resolve(q.id, 'answered', 'tineke (bewoner)', 'mark', NOW);
    t.questions.setFace(q.id, 'pending', 'tineke');
    const train = [
      `${ev}-1794150563.53-unknown-0.webp`,
      `${ev}-1794150564.1-Tineke Mevius-0.61.webp`,
      '1794150000.1-other-1794150001.2-unknown-0.webp',
      `${ev}-1794150565.2-Tineke Mevius-0.9.webp`,
    ];
    const calls: { url: string; body?: string }[] = [];
    const fetchStub = (async (url: string, init?: RequestInit) => {
      calls.push({ url: decodeURIComponent(url), ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
      if (url.endsWith('/api/faces')) return Response.json({ 'Tineke Mevius': ['a.webp'], 'Mark Mevius': [], train });
      // The best guess (0.9) is an infrared blob: not learned (0.36.0).
      if (url.includes('/clips/faces/train/')) return new Response(decodeURIComponent(url).includes('0.9.webp') ? webp(121, 130) : webp(120, 150));
      return new Response(null, { status: url.includes('/classify') ? 200 : 404 });
    }) as typeof fetch;
    await new FaceWorker(t.questions, t.highlights, new FaceLibrary({ frigateUrl: 'https://f', fetch: fetchStub, grey: testGrey })).runOnce();

    expect(calls.filter((c) => c.url.includes('/classify'))).toEqual([
      { url: 'https://f/api/faces/train/Tineke Mevius/classify', body: JSON.stringify({ training_file: train[1] }) },
      { url: 'https://f/api/faces/train/Tineke Mevius/classify', body: JSON.stringify({ training_file: train[0] }) },
    ]);
    expect(t.questions.get(q.id)).toMatchObject({ faceStatus: 'done', faceName: 'Tineke Mevius', faceResult: "2 gezichtsfoto's toegevoegd aan Tineke Mevius" });
  });

  it('marks face learning failed after repeated Frigate errors (e.g. no admin role) and none without a kept face', async () => {
    const t = setup();
    const ev = '1794150548.746085-gotiou';
    const withFace = t.add({ ai: { real: true }, detections: [ev] });
    const without = t.add({ ai: { real: true } });
    for (const [n, h] of [[1, withFace], [2, without]] as const) {
      t.questions.add({ kind: 'person', key: `person:${n}`, highlightId: h, title: 'Wie is dit?', body: 'x' }, NOW + n);
    }
    for (const q of t.questions.list('all')) t.questions.setFace(q.id, 'pending', 'Oma');
    const fetchStub = (async (url: string) => {
      if (url.endsWith('/api/faces')) return Response.json({ train: [`${ev}-1794150563.53-unknown-0.webp`] });
      if (url.includes('/clips/faces/train/')) return new Response(webp(120, 150));
      return new Response('{"detail":"admin required"}', { status: 403 });
    }) as typeof fetch;
    const worker = new FaceWorker(t.questions, t.highlights, new FaceLibrary({ frigateUrl: 'https://f', fetch: fetchStub, grey: testGrey }), { maxAttempts: 2 });
    await worker.runOnce();
    await worker.runOnce();
    const byHighlight = Object.fromEntries(t.questions.list('all').map((q) => [q.highlightId, q]));
    expect(byHighlight[withFace]).toMatchObject({ faceStatus: 'failed', faceResult: expect.stringContaining('HTTP 403') });
    expect(byHighlight[without]).toMatchObject({ faceStatus: 'none' });
  });

  it('learns faces from the 4K recording when Frigate kept no crop, those Frigate gets wrong first', async () => {
    const t = setup();
    const [tineke, car] = ['1794217773.521578-2d3ytl', '1794217773.9-car'];
    const id = t.add({ ai: { real: true }, detections: [tineke, car] });
    t.questions.add({ kind: 'person', key: 'person:x', highlightId: id, title: 'Wie is dit?', body: 'x' }, NOW);
    const q = t.questions.list('all')[0]!;
    t.questions.resolve(q.id, 'answered', 'Tineke (bewoner)', 'mark', NOW);
    t.questions.setFace(q.id, 'none', 'Tineke', 'Geen bruikbaar gezicht bewaard door Frigate');
    expect(t.questions.retryFacesWithoutCrop()).toBe(1);

    const path = [0.45, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.99].map((y, i) => [[0.55, y], 1794217774 + i]);
    // Frigate's answer per frame (by second): no face, wrong person, unsure, sure.
    const guess: Record<string, object> = {
      '1794217774': { status: 400, body: { success: false, message: 'No face was detected.' } },
      '1794217778': { body: { success: true, face_name: 'Mark Mevius', score: 0.98 } },
      '1794217780': { body: { success: true, face_name: 'unknown', score: 0.6 } },
    };
    const calls: string[] = [];
    const registered: string[] = [];
    // Frigate's library as it changes; the crop stored for frame 1778 is a side view (narrow), the others frontal.
    const library: Record<string, string[]> = { 'Tineke Mevius': [], 'Mark Mevius': [], train: [] };
    const stored = new Map<string, [number, number]>();
    let frame = '';
    const fetchStub = (async (url: string, init?: RequestInit) => {
      const u = decodeURIComponent(url);
      calls.push(u);
      if (u.endsWith('/api/faces')) return Response.json(library);
      if (u.includes('/clips/faces/Tineke Mevius/')) return new Response(webp(...stored.get(u.split('/').pop()!)!));
      if (u.endsWith('/Tineke Mevius/delete')) {
        const ids = (JSON.parse(String(init!.body)) as { ids: string[] }).ids;
        library['Tineke Mevius'] = library['Tineke Mevius']!.filter((f) => !ids.includes(f));
        return Response.json({ success: true });
      }
      if (u.endsWith(`/events/${tineke}`)) return Response.json({ label: 'person', camera: 'cam1', start_time: 1794217773, end_time: 1794217790, data: { box: [0.44, 0.53, 0.18, 0.46], path_data: path } });
      if (u.endsWith(`/events/${car}`)) return Response.json({ label: 'car', camera: 'cam1', start_time: 1794217773, end_time: 1794217790, data: { box: [0, 0, 0.5, 0.5], path_data: [] } });
      if (u.includes('/recordings/')) return (frame = u.split('/recordings/')[1]!.split('.')[0]!, new Response(new Uint8Array([0xff, 0xd8, 1])));
      if (u.endsWith('/faces/recognize')) {
        expect(new Headers(init?.headers).get('content-type')).toMatch(/^multipart\/form-data; boundary=/);
        const g = (guess[(init!.body as Buffer).toString().split('|')[1]!] ?? { body: { success: true, face_name: 'Tineke Mevius', score: 0.97 } }) as { status?: number; body: object };
        return Response.json(g.body, { status: g.status ?? 200 });
      }
      if (u.endsWith('/register')) {
        const f = (init!.body as Buffer).toString().split('|')[1]!;
        registered.push(f);
        library['Tineke Mevius']!.push(`Tineke Mevius_${f}.1.webp`);
        stored.set(`Tineke Mevius_${f}.1.webp`, f === '1794217778' ? [43, 65] : [120, 150]);
        return Response.json({ success: true });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    const crop = async (_: Uint8Array, r: { y: number }) => (expect(r.y).toBeGreaterThanOrEqual(0), new TextEncoder().encode(`|${frame}|`));
    const faces = new FaceLibrary({ frigateUrl: 'https://f', fetch: fetchStub, rebuildDelayMs: 60_000, grey: testGrey });
    await new FaceWorker(t.questions, t.highlights, faces, {
      recording: new RecordingFaces({ frigateUrl: 'https://f', fetch: fetchStub, crop, perPerson: 4 }),
      maxFromRecording: 2,
    }).runOnce();

    // Four moments (1774, 1776, 1778, 1780); no face at 1774, Frigate sure it is Tineke at 1776.
    expect(calls.filter((c) => c.includes('/recordings/')).map((c) => c.split('/recordings/')[1])).toEqual(['1794217774.00/snapshot.jpg', '1794217776.00/snapshot.jpg', '1794217778.00/snapshot.jpg', '1794217780.00/snapshot.jpg']);
    // Wrong guess first (1778), but Frigate stored a side view: removed again, so the sure frame (1776) gets a turn.
    expect(registered).toEqual(['1794217778', '1794217780', '1794217776']);
    expect(library['Tineke Mevius']).toEqual(['Tineke Mevius_1794217780.1.webp', 'Tineke Mevius_1794217776.1.webp']);
    expect(t.questions.get(q.id)).toMatchObject({ faceStatus: 'done', faceResult: "2 gezichtsfoto's uit de opname toegevoegd aan Tineke Mevius" });
  });

  it('tries again later when Frigate cannot process the recording frames now', async () => {
    const t = setup();
    const ev = '1794227571.915942-5a17ar';
    const id = t.add({ ai: { real: true }, detections: [ev] });
    t.questions.add({ kind: 'person', key: 'person:x', highlightId: id, title: 'Wie is dit?', body: 'x' }, NOW);
    const q = t.questions.list('all')[0]!;
    t.questions.setFace(q.id, 'pending', 'Tineke');
    const fetchStub = (async (url: string) => {
      if (url.endsWith('/api/faces')) return Response.json({ train: [] });
      if (url.includes('/events/')) return Response.json({ label: 'person', camera: 'cam', start_time: 1, end_time: 9, data: { box: [0.5, 0.2, 0.2, 0.8], path_data: [[[0.6, 1], 2]] } });
      if (url.includes('/recordings/')) return new Response(new Uint8Array([0xff, 0xd8]));
      return Response.json({ success: false, message: 'Could not process request. Try restarting Frigate.' }, { status: 500 });
    }) as typeof fetch;
    const recording = new RecordingFaces({ frigateUrl: 'https://f', fetch: fetchStub, crop: async (j) => j });
    await new FaceWorker(t.questions, t.highlights, new FaceLibrary({ frigateUrl: 'https://f', fetch: fetchStub }), { recording }).runOnce();
    expect(t.questions.get(q.id)).toMatchObject({ faceStatus: 'pending', faceResult: 'Frigate kon de beelden nu niet verwerken; later opnieuw' });
  });

  it('only looks at people tall enough and alone on their camera, around where they were seen best', () => {
    const person = (id: string, camera: string, start: number, end: number, h = 0.4): PersonTrack => ({
      id, camera, start, end, box: [0.4, 0.5, 0.2, h], path: [{ x: 0.5, y: 0.9, t: start }],
    });
    const tracks = [person('a', 'oprit', 0, 10), person('b', 'oprit', 5, 15), person('c', 'voordeur', 5, 15), person('d', 'achter', 0, 10, 0.1)];
    expect(singlePeople(tracks, 0.25).map((t) => t.id)).toEqual(['c']);
    expect(personRect([0.4, 0.5, 0.2, 0.4], { x: 0.5, y: 0.9 })).toEqual({ x: expect.closeTo(0.34), y: expect.closeTo(0.46), w: expect.closeTo(0.32), h: expect.closeTo(0.44) });
    expect(personRect([0.9, 0.1, 0.2, 0.95], { x: 0.98, y: 0.5 })).toMatchObject({ x: expect.closeTo(0.68), y: 0 });
    const track = { ...person('e', 'oprit', 0, 10), path: [0.2, 0.4, 0.6, 0.8, 0.9, 0.85, 0.7].map((y, t) => ({ x: 0.5, y, t })) };
    expect(moments(track, 2).map((p) => p.y)).toEqual([0.8, 0.85]);
  });

  it('lists the face library newest first and removes only the images of that person (0.20.0)', async () => {
    const calls: { url: string; body?: string }[] = [];
    const library = {
      'Tineke Mevius': ['Tineke Mevius-1771419626.643532.webp', 'Tineke Mevius_1794244419.1.webp'],
      'Mark Mevius': ['Mark Mevius-1774616862.150213.webp'],
      train: [],
    };
    const fetchStub = (async (url: string, init?: RequestInit) => {
      calls.push({ url: decodeURIComponent(url), ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
      if (url.endsWith('/api/faces')) return Response.json(library);
      if (url.includes('/clips/faces/')) return new Response(new Uint8Array([1, 2]));
      return Response.json({ success: true });
    }) as typeof fetch;
    const faces = new FaceLibrary({ frigateUrl: 'https://f', fetch: fetchStub, rebuildDelayMs: 10 });
    await faces.refresh();
    expect(faces.libraryImages()).toEqual([
      { name: 'Mark Mevius', images: [{ file: 'Mark Mevius-1774616862.150213.webp', time: 1774616862.150213 }] },
      {
        name: 'Tineke Mevius',
        images: [
          { file: 'Tineke Mevius_1794244419.1.webp', time: 1794244419.1 },
          { file: 'Tineke Mevius-1771419626.643532.webp', time: 1771419626.643532 },
        ],
      },
    ]);
    expect(await faces.libraryImage('Tineke Mevius', 'Mark Mevius-1774616862.150213.webp')).toBeUndefined();
    expect(await faces.libraryImage('Tineke Mevius', '../train/x.webp')).toBeUndefined();
    expect(await faces.libraryImage('Mark Mevius', 'Mark Mevius-1774616862.150213.webp')).toEqual(new Uint8Array([1, 2]));
    // A file of another person or an invented one is ignored; only Tineke's own image goes to Frigate.
    expect(await faces.deleteImages('Tineke Mevius', ['Tineke Mevius_1794244419.1.webp', 'Mark Mevius-1774616862.150213.webp', 'x.webp'])).toBe(1);
    expect(calls.filter((c) => c.url.endsWith('/delete'))).toEqual([
      { url: 'https://f/api/faces/Tineke Mevius/delete', body: JSON.stringify({ ids: ['Tineke Mevius_1794244419.1.webp'] }) },
    ]);
    expect(faces.libraryImages().find((p) => p.name === 'Tineke Mevius')!.images).toHaveLength(1);
    // Once quiet, Frigate is asked to rebuild its face model (a delete without files only clears it).
    await vi.waitFor(() => expect(calls.filter((c) => c.url.endsWith('/delete'))).toHaveLength(2));
    expect(calls.filter((c) => c.url.endsWith('/delete'))[1]!.body).toBe(JSON.stringify({ ids: [] }));
    expect(libraryTime('Tineke Mevius', 'Tineke Mevius-x.webp')).toBeNull();
    expect(libraryTime('Tineke Mevius', 'Tineke Mevius-1/../a.webp')).toBeUndefined();
  });

  it('parses Frigate train attempts and matches typed names to the library', () => {
    expect(parseAttempt('1794161576.503101-smfbsb-1794161583.495469-Mark Mevius-0.89.webp')).toEqual({
      file: '1794161576.503101-smfbsb-1794161583.495469-Mark Mevius-0.89.webp',
      eventId: '1794161576.503101-smfbsb',
      time: 1794161583.495469,
      guess: 'Mark Mevius',
      score: 0.89,
    });
    expect(parseAttempt('1794150548.746085-gotiou-1794150563.533809-unknown-0.webp')).toMatchObject({ guess: null, score: 0 });
    expect(parseAttempt('../../etc/passwd')).toBeNull();
    const names = ['Jasper Mevius', 'Mark Mevius', 'Tineke Mevius'];
    expect(matchFaceName('tineke', names)).toBe('Tineke Mevius');
    expect(matchFaceName('MARK MEVIUS', names)).toBe('Mark Mevius');
    expect(matchFaceName(' Oma  Tini ', names)).toBe('Oma Tini');
    expect(matchFaceName('Mevius', names)).toBe('Mevius');
  });

  it('describes answered highlights again (any age, also when no longer selected) and counts known ones low', () => {
    const t = setup();
    const old = t.add({ ai: { real: true }, startTime: NOW - 5 * 86400, selected: false });
    t.highlights.setAnnotation(old, 'auto van Tini', true);
    expect(t.highlights.aiPending(NOW - 86400, 3).map((c) => c.id)).toEqual([]);
    // A redo without an answer (e.g. the 0.18 vehicle backfill) waits behind one with an answer.
    const backfill = t.add({ ai: { real: true }, startTime: NOW - 6 * 86400, selected: false });
    t.highlights.requestRedescribe(backfill);
    t.highlights.requestRedescribe(old);
    expect(t.highlights.aiPending(NOW - 86400, 3).map((c) => c.id)).toEqual([old, backfill]);
    t.highlights.setAiResult(backfill, 'Iemand bij de deur.', true, NOW);
    expect(t.highlights.get(old)!.aiDescription).toBe('Bij de deur staat iemand.');
    t.highlights.setAiResult(old, 'Tini parkeert haar auto.', true, NOW);
    expect(t.highlights.get(old)).toMatchObject({ aiRedo: false, aiDescription: 'Tini parkeert haar auto.' });

    t.highlights.setScoreParts(old, 0.2, 0.4);
    expect(t.highlights.get(old)).toMatchObject({ score: 1.4, knownFactor: 0.4 });
    // Identified highlights stay in the archive although they count low now.
    expect(t.highlights.archive({ limit: 10, offset: 0 }).items.map((c) => c.id)).toEqual([old]);
  });
});

describe('face quality (0.36.0)', () => {
  it('rejects blurred and overexposed faces', async () => {
    const { clearFace } = await import('../src/faces/library.ts');
    expect(clearFace(await testGrey(webp(120, 150)))).toBe(true);
    expect(clearFace(new Uint8Array(64 * 64).fill(250))).toBe(false);
    // Smooth gradient: no edges, a blur.
    expect(clearFace(Uint8Array.from({ length: 64 * 64 }, (_, i) => 80 + (i % 64)))).toBe(false);
  });
});

