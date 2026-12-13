import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { parseCameraConfig } from '@uitkijk/shared';
import { buildFactPrompt, parseFact } from '../src/ai/fact-writer.ts';
import { FactStore } from '../src/ai/facts.ts';
import { buildPrompt, parseVerdict } from '../src/ai/codex.ts';
import { checkVerdict, completeVehicle, onlyOfType, saysNobody, withOwner, knownPlates, looseObjectFact, plateCertainties, plateMatches, promptKnowledge, vagueFact, vehicleKnown, type Register } from '../src/ai/knowledge.ts';
import { AiWorker } from '../src/ai/worker.ts';
import { HighlightStore } from '../src/highlights/store.ts';
import { HouseholdStore } from '../src/household/store.ts';
import { platesFor } from '../src/questions/generator.ts';
import { learningStats } from '../src/questions/learning.ts';
import { QuestionStore } from '../src/questions/store.ts';

const cameras = parseCameraConfig(JSON.parse(readFileSync(new URL('../../../config/cameras.json', import.meta.url), 'utf8')));
const NOW = 1_794_400_000;

const cleanup: (() => unknown)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
});

/** Tineke with a plated e-up, Noëlle with a vague black car and an up! without plate, Bert with a van. */
function household() {
  const store = new HouseholdStore(':memory:');
  cleanup.push(() => store.close());
  const tineke = store.addPerson({ name: 'Tineke Mevius', role: 'bewoner', aliases: ['Tini'] }, ['vraag 1'], [], NOW);
  const noelle = store.addPerson({ name: 'Noëlle Snippe', role: 'buren' }, ['vraag 2'], [], NOW);
  const bert = store.addPerson({ name: 'Bert Hemmer', role: 'buren' }, [], [], NOW);
  store.addVehicle({ make: 'Volkswagen', model: 'E-UP', colour: 'lichtblauw', plate: 'Z-632-FL', ownerId: tineke.id, place: 'carport' }, ['feit 1'], [], NOW);
  store.addVehicle({ colour: 'zwart', ownerId: noelle.id }, ['feit 7'], [], NOW);
  store.addVehicle({ make: 'Volkswagen', model: 'up!', colour: 'donker', ownerId: noelle.id }, ['feit 10'], [], NOW);
  store.addVehicle({ kind: 'bestelbus', make: 'Mercedes-Benz', model: 'Sprinter', colour: 'wit', ownerId: bert.id }, ['feit 2'], [], NOW);
  return store;
}
const registerOf = (s: HouseholdStore): Register => ({ people: s.people(), vehicles: s.vehicles() });

describe('household knowledge for the AI (0.30.0)', () => {
  it('gives the register and only the facts it does not hold yet, without vague cars', () => {
    const facts = new FactStore(':memory:');
    cleanup.push(() => facts.close());
    for (const t of [
      'Lichtblauwe Volkswagen E-UP is van Tineke Mevius', // 1, in the register
      'Witte Mercedes-Benz Sprinter-bestelbus is van Bert Hemmer', // 2, in the register
      'Donkere auto links in beeld, grotendeels verborgen is van Noëlle Snippe', // 3, vague
      'Grijze Hyundai i10, kenteken 96-NBF-1 is van Noëlle Snippe', // 4, new
      'Gideon Snippe heeft een witte Ford Fiesta.', // 5, new
    ]) facts.add(t, 'mark');
    const lines = promptKnowledge(registerOf(household()), facts.list());
    expect(lines).toEqual([
      'Bert Hemmer: buren.',
      'Noëlle Snippe: buren.',
      'Tineke Mevius: bewoner (ook: Tini).',
      'lichtblauw Volkswagen E-UP, kenteken Z-632-FL, staat meestal: carport is van Tineke Mevius.',
      'donker Volkswagen up! is van Noëlle Snippe.',
      'wit Mercedes-Benz Sprinter (bestelbus) is van Bert Hemmer.',
      'Grijze Hyundai i10, kenteken 96-NBF-1 is van Noëlle Snippe',
      'Gideon Snippe heeft een witte Ford Fiesta.',
    ]);
    // The vague black car of the register is not in it either.
    expect(lines.join('\n')).not.toContain('zwart');
  });

  it('leaves out moments, duplicate cars and facts the register took over from its own questions', () => {
    const store = new HouseholdStore(':memory:');
    cleanup.push(() => store.close());
    const johan = store.addPerson({ name: 'Johan Mevius', role: 'bewoner' }, ['vraag 132'], [], NOW);
    store.addVehicle({ make: 'Toyota', model: 'Corolla', colour: 'donkerblauw', plate: 'N-890-KP', ownerId: johan.id }, ['vraag 139'], [], NOW);
    store.addVehicle({ make: 'Toyota', model: 'Corolla', colour: 'donkerblauw', plate: 'N-890-KP', ownerId: johan.id, place: 'onder de carport' }, ['feit 6'], [], NOW);
    store.addVehicle({ make: 'Volkswagen', model: 'Up', features: 'kinderzitje, grotendeels verborgen', place: 'links in beeld', ownerId: johan.id }, [], [], NOW);
    const facts = new FactStore(':memory:');
    cleanup.push(() => facts.close());
    facts.add('Johan Mevius is een bewoner.', 'mevius (vraag 132)');
    facts.add('De donkerblauw Toyota Corolla van Johan Mevius heeft kenteken N-890-KP.', 'mevius (vraag 139)');
    facts.add('Johan Mevius komt met een grijze Toyota Yaris.', 'AI (vraag 132)');
    expect(promptKnowledge(registerOf(store), facts.list())).toEqual([
      'Johan Mevius: bewoner.',
      'donkerblauw Toyota Corolla, kenteken N-890-KP is van Johan Mevius.',
      'Volkswagen Up, vaste kenmerken: kinderzitje is van Johan Mevius.',
      'Johan Mevius komt met een grijze Toyota Yaris.',
    ]);
  });

  it('knows which raw facts are too vague to match on', () => {
    expect(vagueFact('Zwarte compacte hatchback is van Noëlle Snippe')).toBe(true);
    expect(vagueFact('Donkere hatchback is van Johan Mevius')).toBe(true);
    expect(vagueFact('Donkere Volkswagen up! is van Noëlle Snippe')).toBe(false);
    expect(vagueFact('Witte bestelbus met aanhanger vol ladders is van Roel Snippe')).toBe(false);
    expect(vagueFact('Zwarte Tesla, kenteken G-929-VD is van Mark')).toBe(false);
    expect(vagueFact('Johan Mevius is een bewoner.')).toBe(false);
    expect(vagueFact('Jasper fietst op een zwarte fiets met kinderzitje')).toBe(false);
  });

  it('turns a plate Frigate read into a certainty for the prompt, ignoring words read as plates', () => {
    const reg = registerOf(household());
    expect(plateMatches(['SCHUUR', 'ANNKE'], reg)).toEqual([]);
    const m = plateMatches(['Z632FI'], reg); // one misread character
    expect(m.map((v) => v.plate)).toEqual(['Z-632-FL']);
    const certain = plateCertainties(m, reg);
    expect(certain).toEqual(['Het kenteken Z-632-FL is gelezen: de lichtblauw Volkswagen E-UP van Tineke Mevius is in beeld.']);
    const prompt = buildPrompt({ cameraName: 'Oprit', time: 't', objects: ['car'], certain });
    expect(prompt).toContain('Zeker (kenteken gelezen en gevonden in het register):');
    expect(prompt).toContain(`- ${certain[0]}`);
    expect(buildPrompt({ cameraName: 'Oprit', time: 't', objects: ['car'] })).not.toContain('Zeker (kenteken');
  });

  it('decides vehicle matches it can be sure of', () => {
    const reg = registerOf(household());
    const ctx = { matches: [] as ReturnType<typeof plateMatches>, knownPlates: knownPlates(reg, ['Zwarte Tesla Model 3, kenteken G-929-VD is van Mark']), vehicles: reg.vehicles };
    // A plate in the description settles it.
    expect(vehicleKnown('lichtblauwe Volkswagen e-Up, kenteken Z-632-F', false, ctx)).toBe(true);
    expect(vehicleKnown('zwarte Tesla Model 3, kenteken G-029-VD', false, ctx)).toBe(true);
    // Another plate on the same make and model as a plated register car: another car.
    expect(vehicleKnown('lichtblauwe Volkswagen E-UP, kenteken AB-123-C', true, ctx)).toBe(false);
    // A known plate on a car of another make is not trusted (the AI put Mark's Tesla plate on an up!).
    const marks = { ...ctx, vehicles: [...reg.vehicles, { ...reg.vehicles[0]!, id: 99, make: 'Tesla', model: 'Model 3', plate: 'G-929-VD' }] };
    expect(vehicleKnown('donkergrijze Volkswagen up!, kenteken G-929-VD', false, marks)).toBe(false);
    expect(vehicleKnown('zwarte Tesla Model 3, kenteken G-929-VD', false, marks)).toBe(true);
    // Bert's van has no plate in the register: an unknown plate does not overrule the AI.
    expect(vehicleKnown('witte Mercedes-Benz Sprinter, kenteken V-363-LN', true, ctx)).toBe(true);
    // Vague cars are never known.
    expect(vehicleKnown('zwarte compacte hatchback', true, ctx)).toBe(false);
    expect(vehicleKnown('donkere auto, merk en model niet herkenbaar', true, ctx)).toBe(false);
    // A plate Frigate read makes the vehicle of that make and model known.
    const withPlate = { ...ctx, matches: plateMatches(['Z632FL'], reg) };
    expect(vehicleKnown('lichtblauwe Volkswagen e-Up', false, withPlate)).toBe(true);
    expect(vehicleKnown('grijze Peugeot 108', false, withPlate)).toBe(false);
    // Otherwise the AI's judgement stands.
    expect(vehicleKnown('donkere Volkswagen up!', true, ctx)).toBe(true);
  });

  it('knows the only register vehicle of a make and model and names its owner (0.46.0)', () => {
    const reg = registerOf(household());
    const ctx = { matches: [] as ReturnType<typeof plateMatches>, knownPlates: knownPlates(reg, []), vehicles: reg.vehicles };
    // 2026-12-09 15:57: the AI saw Roel's H-1 (here Bert's Sprinter) and still answered vehicle_known false.
    expect(onlyOfType('Witte bestelbus met open aanhanger, Mercedes-Benz Sprinter', reg.vehicles)?.ownerId).toBe(reg.people.find((p) => p.name === 'Bert Hemmer')!.id);
    expect(vehicleKnown('Witte bestelbus met open aanhanger, Mercedes-Benz Sprinter', false, ctx)).toBe(true);
    // Another colour, another plate in the text or read by Frigate, or a make alone: not that vehicle.
    expect(onlyOfType('rode Mercedes-Benz Sprinter', reg.vehicles)).toBeNull();
    expect(onlyOfType('lichte Mercedes-Benz Sprinter', reg.vehicles)).not.toBeNull();
    expect(onlyOfType('witte Mercedes-Benz Sprinter, kenteken AB-123-C', reg.vehicles)).toBeNull();
    expect(onlyOfType('witte Mercedes-Benz Sprinter', reg.vehicles, ['AB123C'])).toBeNull();
    expect(onlyOfType('witte Mercedes-Benz bestelbus', reg.vehicles)).toBeNull();
    // Light against dark, or another register vehicle's parts: not that vehicle.
    expect(onlyOfType('lichtgekleurde Volkswagen up!', reg.vehicles)).toBeNull();
    expect(onlyOfType('donkere Volkswagen up!', reg.vehicles)).not.toBeNull();
    const trailer = [...reg.vehicles, { ...reg.vehicles[0]!, id: 97, kind: 'bestelbus' as const, make: 'Hyundai', model: 'H-1', colour: 'wit', plate: '', features: 'open aanhanger met ladders' }];
    expect(onlyOfType('witte Mercedes-Benz Sprinter met open aanhanger en ladders', trailer)).toBeNull();
    expect(onlyOfType('witte Hyundai H-1 met open aanhanger en ladders', trailer)?.id).toBe(97);
    // Two register vehicles of one make and model: the AI decides.
    const twice = [...reg.vehicles, { ...reg.vehicles.find((v) => v.model === 'Sprinter')!, id: 98, ownerId: null }];
    expect(onlyOfType('witte Mercedes-Benz Sprinter', twice)).toBeNull();

    expect(withOwner('Een witte bestelbus rijdt de oprit op.', 'bestelbus', 'Roel')).toBe('De witte bestelbus van Roel rijdt de oprit op.');
    expect(withOwner('Een persoon loopt langs een witte bestelbus.', 'bestelbus', 'Roel')).toBe('Een persoon loopt langs de witte bestelbus van Roel.');
    // Two vans, an owner already named, or another kind of vehicle: the sentence stays.
    expect(withOwner('Een witte bestelbus rijdt achter een rode bestelbus.', 'bestelbus', 'Roel')).toBe('Een witte bestelbus rijdt achter een rode bestelbus.');
    expect(withOwner('De bestelbus van DPD rijdt weg.', 'bestelbus', 'Roel')).toBe('De bestelbus van DPD rijdt weg.');
    expect(withOwner('Een witte auto rijdt weg.', 'bestelbus', 'Roel')).toBe('Een witte auto rijdt weg.');

    const verdict = { description: 'Een witte bestelbus rijdt de oprit op.', realEvent: true, vehicle: 'Witte bestelbus met ladders, Mercedes-Benz Sprinter', vehicleKnown: false };
    const checked = checkVerdict(verdict, { ...ctx, recognized: [], persons: 0, people: reg.people });
    expect(checked).toMatchObject({ description: 'De witte bestelbus van Bert rijdt de oprit op.', vehicleKnown: true });
    expect(checkVerdict({ ...verdict, description: 'De bestelbus van Bert rijdt weg.' }, { ...ctx, recognized: [], persons: 0, people: reg.people }).description).toBe('De bestelbus van Bert rijdt weg.');
  });

  it('does not trust a known bicycle Frigate did not see (0.47.1)', () => {
    const base = { matches: [], knownPlates: [], vehicles: [], recognized: [], persons: 1 };
    const bike = 'witte fiets met rode achterreflector';
    const verdict = {
      description: 'Een persoon loopt met een witte fiets met rode achterreflector over de oprit.',
      realEvent: true,
      vehicle: bike,
      vehicleKnown: true,
      vehicles: [{ description: bike, known: true, kind: 'fiets' as const, colour: 'wit', make: '', model: '', plate: '', recognisable: true, subject: true }],
    };
    const unseen = checkVerdict(verdict, { ...base, objects: ['person'] });
    expect(unseen.vehicleKnown).toBe(false);
    expect(unseen.vehicles![0]!.known).toBe(false);
    expect(checkVerdict(verdict, { ...base, objects: ['person', 'bicycle'] }).vehicleKnown).toBe(true);
    expect(buildPrompt({ cameraName: 'Achter het huis 1', time: 't', objects: ['person'] })).toContain('Frigate zag in deze gebeurtenis geen fiets');
    expect(buildPrompt({ cameraName: 'Oprit', time: 't', objects: ['person', 'bicycle'] })).not.toContain('geen fiets');
  });

  it('puts the recognised first name in when the AI left it out, only when that is unambiguous', () => {
    const base = { matches: [], knownPlates: [], vehicles: [] };
    const verdict = { description: 'Een persoon loopt naar de camera met een doos.', realEvent: true };
    expect(checkVerdict(verdict, { ...base, recognized: ['Jasper Mevius'], persons: 1 }).description).toBe('Jasper loopt naar de camera met een doos.');
    expect(checkVerdict({ ...verdict, description: 'Iemand loopt de oprit op.' }, { ...base, recognized: ['Jasper Mevius'], persons: 1 }).description).toBe('Jasper loopt de oprit op.');
    // Two people (counted from Frigate's tracked objects since 0.34.0): who is who is not clear.
    expect(checkVerdict(verdict, { ...base, recognized: ['Roel Snippe'], persons: 2 }).description).toBe(verdict.description);
    // Already named, or not starting with "Een persoon".
    const named = { description: 'Tineke loopt over de oprit.', realEvent: true };
    expect(checkVerdict(named, { ...base, recognized: ['Tineke Mevius'], persons: 1 }).description).toBe(named.description);
    const other = { description: 'Frigate detecteerde een persoon; die is niet te zien.', realEvent: true };
    expect(checkVerdict(other, { ...base, recognized: ['Jasper Mevius'], persons: 1 }).description).toBe(other.description);
    // A recognised face means somebody was there, whatever the AI sees on its still (0.39.0).
    const nobody = { description: 'Er staan geparkeerde auto\'s.', realEvent: false, personSeen: 'nee' as const };
    expect(checkVerdict(nobody, { ...base, recognized: ['Jasper Mevius'], persons: 1 })).toMatchObject({ personSeen: 'onduidelijk', realEvent: true });
    expect(checkVerdict(nobody, { ...base, recognized: [], persons: 1 })).toMatchObject({ personSeen: 'nee', realEvent: false });
    // The description says nobody is there: "nee", whatever the field says (0.39.2; seen 2026-11-17 with gpt-6-luna).
    const carport = { description: 'Er staan drie auto’s geparkeerd; bij de carport is niemand te zien.', realEvent: true, personSeen: 'ja' as const };
    expect(checkVerdict(carport, { ...base, recognized: [], persons: 1, objects: ['person'] })).toMatchObject({ personSeen: 'nee', realEvent: false });
    // With a moving car the event can still be real; a recognised face still wins.
    expect(checkVerdict(carport, { ...base, recognized: [], persons: 1, objects: ['person', 'car'] })).toMatchObject({ personSeen: 'nee', realEvent: true });
    expect(checkVerdict(carport, { ...base, recognized: ['Jasper Mevius'], persons: 1 })).toMatchObject({ personSeen: 'onduidelijk', realEvent: true });
    // The AI's own "nee" with real_event true is noise too when Frigate reported only a person (0.48.2; 2026-12-12).
    const bins = { description: 'Niemand is zichtbaar bij de rolcontainers.', realEvent: true, personSeen: 'nee' as const };
    expect(checkVerdict(bins, { ...base, recognized: [], persons: 1, objects: ['person'] })).toMatchObject({ personSeen: 'nee', realEvent: false });
    expect(checkVerdict(bins, { ...base, recognized: [], persons: 1, objects: ['person', 'car'] })).toMatchObject({ realEvent: true });
    expect(checkVerdict(bins, { ...base, recognized: ['Jasper Mevius'], persons: 1, objects: ['person'] })).toMatchObject({ personSeen: 'onduidelijk', realEvent: true });
    expect(checkVerdict({ ...bins, personSeen: 'onduidelijk' as const, description: 'Een persoon bij de kliko’s.' }, { ...base, recognized: [], persons: 1, objects: ['person'] })).toMatchObject({ realEvent: true });
    for (const text of [
      'Er staan twee afvalcontainers bij de voordeur; er is niemand zichtbaar.',
      'Er is niemand zichtbaar; er staan auto’s geparkeerd op de oprit.',
      "Geen persoon zichtbaar; er staan meerdere geparkeerde auto's op de oprit.",
      "Er zijn alleen geparkeerde auto's zichtbaar; niemand is erbij.",
      'Er staan enkele auto’s geparkeerd; er is geen persoon of activiteit zichtbaar.',
    ]) {
      expect(saysNobody(text), text).toBe(true);
    }
    for (const text of [
      'Johan loopt naar de schuur; verder is niemand te zien.',
      'Een persoon staat bij de deur, niemand anders.',
      "Er staan drie auto's geparkeerd; er is geen persoon duidelijk te zien.",
      'Een persoon loopt over de oprit.',
    ]) {
      expect(saysNobody(text), text).toBe(false);
    }
    // The prompt asks for the name.
    expect(buildPrompt({ cameraName: 'x', time: 't', objects: ['person'], recognized: ['Roel Snippe'] })).toContain('Noem die persoon bij de voornaam (Roel)');
  });

  it('completes vehicles from the separate fields and checks the person count (0.42.0)', () => {
    const base = { matches: [], knownPlates: [], vehicles: [], recognized: [], persons: 1 };
    expect(completeVehicle({ description: 'donkere hatchback', known: false, make: 'Toyota', model: 'Yaris', plate: '', recognisable: true })).toBe('donkere hatchback, Toyota Yaris');
    expect(completeVehicle({ description: 'grijze Peugeot 108', known: false, make: 'Peugeot', model: '108', plate: 'TV-666-R' })).toBe('grijze Peugeot 108, kenteken TV-666-R');
    expect(completeVehicle({ description: 'donkere auto links', known: false, make: '', plate: '', recognisable: false })).toBe('donkere auto links, niet herkenbaar');
    // Older descriptions without the fields stay as they are.
    expect(completeVehicle({ description: 'witte bestelbus', known: false })).toBe('witte bestelbus');
    // The event's vehicle follows its completed list entry, or the entry marked as the subject.
    const v = checkVerdict(
      { description: 'Een auto rijdt de oprit op.', realEvent: true, vehicle: '', vehicles: [{ description: 'zwarte Tesla Model 3', known: false, make: 'Tesla', model: 'Model 3', plate: 'G-929-VD', subject: true }] },
      base,
    );
    expect(v.vehicle).toBe('zwarte Tesla Model 3, kenteken G-929-VD');
    // "Ja" while counting nobody contradicts itself: still asked ("onduidelijk").
    expect(checkVerdict({ description: 'Een schaduw bij de deur.', realEvent: true, personSeen: 'ja', personsVisible: 0 }, base).personSeen).toBe('onduidelijk');
    expect(parseVerdict('{"description":"x","real_event":true,"persons_visible":2,"vehicles":[{"description":"rode fiets","known":false,"kind":"fiets","colour":"rood","make":"","model":"","plate":"","recognisable":true,"subject":false}]}')).toMatchObject({
      personsVisible: 2,
      vehicles: [{ description: 'rode fiets', kind: 'fiets', colour: 'rood', make: '', recognisable: true, subject: false }],
    });
  });

  it('writes no facts about things people carry', () => {
    expect(buildFactPrompt({ question: 'Wie is dit?', answer: 'Roel (buren)', cameraName: 'Oprit' })).toContain('Geen losse voorwerpen');
    expect(looseObjectFact('Roel Snippe (buur) gebruikt een blauwe ANNEKE-koffer.')).toBe(true);
    expect(looseObjectFact('Tineke komt met een tas boodschappen.')).toBe(true);
    expect(looseObjectFact('Jasper fietst op een zwarte Gazelle met fietstassen.')).toBe(false);
    expect(looseObjectFact('De PostNL-bezorger komt met een oranje-witte PostNL-bestelbus.')).toBe(false);
    expect(parseFact('{"fact":"Roel Snippe (buur) gebruikt een blauwe ANNEKE-koffer."}')).toBeNull();
  });
});

describe('AI worker with the register (0.30.0)', () => {
  it('passes the plate certainty and corrects the answer before storing it', async () => {
    const store = new HighlightStore(':memory:');
    cleanup.push(() => store.close());
    const reg = household();
    store.insert(
      {
        id: 'a', startTime: NOW - 600, endTime: NOW - 590, cameras: ['oprit'], camera: 'oprit', frigateCamera: 'Vriezenveen_oprit', repEvent: 'e',
        clipStart: 0, clipEnd: 10, eventStart: 0, eventEnd: 10, labels: ['person', 'car'], subLabels: ['Tineke Mevius'], score: 3, reasons: [],
        description: 'Persoon', plates: ['Z632FL'],
      },
      ['a'],
    );
    store.setSelected('a', true);
    store.setThumbnail('a', new Uint8Array([1]));
    let certain: string[] | undefined;
    const worker = new AiWorker(
      store,
      async (_img, ctx) => {
        certain = ctx.certain;
        return {
          description: 'Een persoon stapt uit een lichtblauwe auto.',
          realEvent: true,
          vehicle: 'lichtblauwe Volkswagen e-Up',
          vehicleKnown: false,
          vehicles: [
            { description: 'lichtblauwe Volkswagen e-Up', known: false },
            { description: 'zwarte compacte hatchback', known: true },
          ],
        };
      },
      { cameras, now: () => NOW, toJpeg: async (b) => b, register: () => registerOf(reg) },
    );
    await worker.runOnce();
    expect(certain).toHaveLength(1);
    const c = store.get('a')!;
    expect(c.aiDescription).toBe('Tineke stapt uit een lichtblauwe auto.');
    expect(c.aiVehicleKnown).toBe(true);
    expect(c.aiVehicles).toEqual([
      { description: 'lichtblauwe Volkswagen e-Up', known: true },
      { description: 'zwarte compacte hatchback', known: false },
    ]);
  });
});

describe('learning meter (0.30.0)', () => {
  it('counts people named without an answer, known vehicles and questions per day and week', () => {
    const store = new HighlightStore(':memory:');
    const questions = new QuestionStore(':memory:');
    cleanup.push(() => store.close(), () => questions.close());
    const reg = household();
    const base = {
      endTime: NOW - 590, cameras: ['oprit'], camera: 'oprit', frigateCamera: 'Vriezenveen_oprit', repEvent: 'e',
      clipStart: 0, clipEnd: 10, eventStart: 0, eventEnd: 10, labels: ['person'], subLabels: [] as string[], score: 3, reasons: [], description: 'Persoon',
    };
    const add = (id: string, extra: Partial<typeof base> = {}) => {
      store.insert({ ...base, ...extra, id, startTime: NOW - 600 }, [id]);
      store.setSelected(id, true);
    };
    add('face', { subLabels: ['Jasper Mevius'] });
    add('ai');
    store.setAiResult('ai', 'Tini loopt naar de deur.', true, NOW, null, false, null, [{ description: 'rode Tesla', known: true }]);
    add('answered');
    store.setAnnotation('answered', 'Roel Snippe (buren)', true);
    add('unknown');
    store.setAiResult('unknown', 'Een persoon loopt over het pad.', true, NOW, null, false, null, [
      { description: 'grijze Peugeot 108', known: false },
      // Unrecognisable: not counted among the vehicles (0.38.0).
      { description: 'donkere auto onder de carport, merk en model niet herkenbaar', known: false },
    ]);
    add('noise');
    store.setAiResult('noise', 'Lege oprit.', false, NOW);
    add('car', { labels: ['car'] });
    // A recognised face counts low and is no highlight, but is what the meter is about.
    store.insert({ ...base, id: 'face-low', subLabels: ['Tineke Mevius'], score: 1, startTime: NOW - 600 }, ['face-low']);
    // An answer without a name does not say who it was.
    add('nameless');
    store.setAnnotation('nameless', 'onbekend', false);
    questions.add({ kind: 'person', key: 'person:x', title: 'Wie is dit?', body: '' }, NOW - 500);
    questions.add({ kind: 'highlight', key: 'hl:x', title: 'Goed?', body: '' }, NOW - 500);

    const stats = learningStats(store.candidatesSince(0), questions.list('all', 100), reg.people(), NOW);
    expect(stats.days).toHaveLength(14);
    expect(stats.weeks).toHaveLength(8);
    const today = stats.days[0]!;
    expect(today).toMatchObject({
      highlights: 6,
      persons: { total: 6, self: 3, answered: 1, unknown: 2 },
      vehicles: { total: 2, known: 1 },
      questions: { asked: 1, answered: 0 },
    });
    expect(stats.weeks[0]).toMatchObject({ highlights: 6, persons: { self: 3 } });
    expect(stats.days[1]!.highlights).toBe(0);
  });
});

describe('plates and the camera watermark (0.34.0)', () => {
  it('ties the plates Frigate read to a vehicle only when one vehicle was in view', () => {
    const one = { plates: ['G929VD'], aiVehicle: 'zwarte Tesla Model 3', aiVehicles: [{ description: 'zwarte Tesla Model 3 op de oprit', known: false }] };
    expect(platesFor(one)).toEqual(['G929VD']);
    const two = { ...one, aiVehicles: [...one.aiVehicles, { description: 'grijze hatchback', known: false }] };
    expect(platesFor(two)).toEqual([]);
  });

  it('tells the AI that the camera watermark is no plate', () => {
    expect(buildPrompt({ cameraName: 'x', time: 't', objects: ['car'] })).toContain('ANNKE');
  });
});
