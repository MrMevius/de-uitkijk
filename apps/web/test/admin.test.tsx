import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminPage } from '../src/admin/AdminPage.tsx';
import { FacesTab } from '../src/admin/FacesTab.tsx';
import { ArchiveView } from '../src/Archive.tsx';
import { highlightTime } from '../src/highlights.tsx';
import { fireEvent } from '@testing-library/react';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  location.hash = '';
});

function stubApi(role: 'admin' | 'viewer') {
  const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/auth/me') return json({ id: 1, username: 'mark', role });
      if (url === '/api/admin/status')
        return json({
          mode: 'live',
          version: '0.9.0',
          alerts: { status: 'ok' },
          streaming: { status: 'ok' },
          cameraNames: { oprit: 'Oprit / Pad' },
          cameras: [{ id: 'oprit', video: 'failed', checkedAt: Date.now() / 1000 - 60 }],
          highlights: { enabled: true, lastOkAt: Date.now() / 1000 - 30, lastError: null },
          ai: { enabled: true, model: 'gpt-6-luna', callsToday: 3, dailyCap: 60, pending: 0, lastSuccessAt: null, lastError: null },
          users: { total: 2, admins: 1, inactive: 1, pending: [{ username: 'jappie', invitedAt: Date.UTC(2026, 10, 13) / 1000, linkValid: false }] },
          household: { proposals: 3 },
          backup: { lastAt: Date.now() / 1000 - 3600, lastFile: 'uitkijk-2026-11-12.db.gz', lastBytes: 5_200_000, count: 3, lastError: null },
        });
      if (url === '/api/admin/displays')
        return json([
          { id: 'a1', profile: 'shop', username: 'winkel', version: '0.8.0', device: 'Windows · Chrome', firstSeen: 0, lastSeen: Date.now() / 1000 - 30, camerasLive: 4, camerasTotal: 4 },
          { id: 'b2', profile: 'bedroom', username: 'slaapkamer', version: '0.9.0', device: 'Linux · Chrome', firstSeen: 0, lastSeen: Date.now() / 1000 - 7200, camerasLive: 4, camerasTotal: 4 },
          { id: 'c3', profile: 'default', username: 'mark', version: '0.3.0', device: 'iOS · Safari', firstSeen: 0, lastSeen: Date.now() / 1000 - 20 * 86400, camerasLive: 4, camerasTotal: 4 },
        ]);
      if (url === '/api/admin/highlights/stats') return json({ last24h: 7, last7d: 40, rotation: 7 });
      if (url === '/api/admin/questions/count') return json({ open: 2 });
      if (url === '/api/admin/household/count') return json({ proposals: 3 });
      if (url === '/api/admin/faces') return json({ available: true, names: ['Tineke Mevius', 'Johan Mevius', 'Jasper Mevius', 'Mark Mevius', 'Roel Snippe', 'Noëlle Snippe', 'Gideon Snippe', 'Bert Hemmer', 'Karel', 'Vera', 'DPD'] });
      if (url === '/api/admin/questions')
        return json([
          {
            id: 1, kind: 'person', title: 'Wie is dit?', body: 'Persoon bij Voordeur.', data: {}, status: 'open', answer: null, answeredBy: null, createdAt: Date.now() / 1000, answeredAt: null,
            highlight: { id: 'h1', hasThumbnail: true, feedback: null },
            sameVisit: [
              { id: 'h3', camera: 'oprit', startTime: Date.now() / 1000 - 120, description: 'Iemand loopt over de oprit.' },
              { id: 'h4', camera: 'achter_1', startTime: Date.now() / 1000 - 60, description: 'Iemand bij de schuur.' },
            ],
            suggestions: [{ name: 'Johan Mevius', category: 'bewoner', text: 'Om 23:25 bij Voordeur: Johan Mevius (bewoner), jouw antwoord.' }],
          },
          {
            id: 3, kind: 'household', title: 'Heeft Gideon een Fiesta of een Focus?', body: 'Het huishouden twijfelt.', status: 'open', answer: null, answeredBy: null, createdAt: Date.now() / 1000, answeredAt: null, highlight: null,
            data: {
              type: 'doubt',
              facts: [{ id: 8, text: 'Witte Ford Fiesta hatchback is van Gideon Snippe' }, { id: 9, text: 'Witte Ford Focus hatchback is van Gideon Snippe' }],
              options: [
                { label: 'Een Fiesta', fact: 'Gideon Snippe heeft een witte Ford Fiesta.', retire: [8, 9] },
                { label: 'Een Focus', fact: 'Gideon Snippe heeft een witte Ford Focus.', retire: [8, 9] },
              ],
            },
          },
          {
            id: 4, kind: 'household', title: 'Zijn dit dezelfde bestelbus van Roel Snippe?', body: 'Het register heeft twee.', status: 'open', answer: null, answeredBy: null, createdAt: Date.now() / 1000, answeredAt: null, highlight: null,
            data: { type: 'same', vehicleIds: [8, 12], labels: ['wit Hyundai H-1, kenteken V-636-LN', 'wit Hyundai H-1, kenteken V-363-LN'], plates: ['V-636-LN', 'V-363-LN'] },
          },
          { id: 2, kind: 'vehicle', title: 'Van wie is deze auto?', body: 'De AI ziet: zwarte Volkswagen up!.', data: { vehicle: 'zwarte Volkswagen up!' }, status: 'open', answer: null, answeredBy: null, createdAt: Date.now() / 1000, answeredAt: null, highlight: { id: 'h2', hasThumbnail: true, startTime: EVENT_AT } },
        ]);
      if (url === '/api/admin/household')
        return json({
          ai: true,
          busy: false,
          lastRun: { status: 'done', startedAt: Date.now() / 1000 - 600, finishedAt: Date.now() / 1000 - 540, error: null, proposals: 2 },
          people: [{ id: 1, name: 'Noëlle Snippe', role: 'buren', relation: 'vriendin van Jasper', aliases: [], sources: ['vraag 29'], locked: [], face: null, sightings: 4, lastSeen: Date.now() / 1000 - 3600 }],
          vehicles: [{ id: 1, kind: 'auto', make: 'Volkswagen', model: 'up!', colour: 'donker', plate: '', features: '', ownerId: 1, place: '', sources: ['feit 7', 'feit 10'], label: 'donker Volkswagen up!', owner: 'Noëlle Snippe', sightings: 0, lastSeen: null }],
          proposals: [
            { id: 5, kind: 'vehicle', summary: 'Nieuw voertuig: rood Tesla Model 3 van Jasper Mevius', reason: 'Twee feiten over dezelfde auto.', sources: ['feit 7', 'vraag 5'] },
            { id: 6, kind: 'question', summary: 'Is de witte Ford van Gideon een Fiesta of een Focus?', reason: '', sources: ['feit 8', 'feit 9'] },
          ],
          history: [],
          facts: [{ id: 7, text: 'Zwarte compacte hatchback is van Noëlle Snippe', createdBy: 'mark (vraag 24)', processed: true }],
          schedule: { frequency: 'weekly', weekday: 7, time: '05:00', next: Date.UTC(2030, 0, 6, 4) / 1000 },
        });
      if (url === '/api/admin/questions/4/answer') return json({ answer: 'Ja, samengevoegd tot wit Hyundai H-1, kenteken V-363-LN', fact: null });
      if (url === '/api/admin/questions/3/answer') return json({ answer: 'Een Focus: Gideon Snippe heeft een witte Ford Focus.', fact: 'Gideon Snippe heeft een witte Ford Focus.' });
      if (url === '/api/admin/questions/1/answer') return json({ answer: 'Tineke Mevius (bewoner)', fact: 'pending', face: 'pending', also: 1 });
      if (url === '/api/admin/highlights/h1/feedback') return new Response(null, { status: 204 });
      if (url === '/api/admin/household/schedule') return json({ frequency: 'daily', weekday: 7, time: '06:30', next: null });
      if (url === '/api/admin/users') return json([{ id: 1, username: 'mark', role: 'admin', active: true }]);
      if (url === '/api/admin/ai') return json({ enabled: true, model: 'gpt-6-luna', callsToday: 3, dailyCap: 60, pending: 0, lastSuccessAt: null, lastError: null });
      if (url === '/api/admin/facts') return json([]);
      if (url === '/api/admin/learning') {
        const period = (start: string, self: number) => ({
          start,
          highlights: 10,
          persons: { total: 8, self, answered: 4, unknown: 4 - self },
          vehicles: { total: 10, known: 6 },
          questions: { asked: 5, answered: 4 },
        });
        const quiet = (start: string) => ({ start, highlights: 0, persons: { total: 0, self: 0, answered: 0, unknown: 0 }, vehicles: { total: 0, known: 0 }, questions: { asked: 0, answered: 0 } });
        return json({ days: [period('2026-11-12', 2), period('2026-11-11', 1), quiet('2026-11-10')], weeks: [period('2026-11-09', 3)] });
      }
      if (url.startsWith('/api/highlights')) return json({ items: [], total: 0 });
      if (url === '/api/state')
        return json({
          cameras: [
            { id: 'oprit', name: 'Oprit / Pad', scene: 'De camera hangt aan de zijgevel en kijkt naar de straat.', spots: [{ name: 'het erf', box: [0, 0.9, 1, 1] }], street: [[0.6, 0.4, 0.85, 0.63]] },
            { id: 'nieuw', name: 'Nieuwe camera' },
          ],
        });
      return new Response('{}', { status: 404 });
    }),
  );
}

/** When the highlight of the vehicle question happened, days before the question was asked. */
const EVENT_AT = Date.UTC(2026, 11, 6, 23, 50) / 1000;

describe('admin page', () => {
  it('shows all tabs to administrators, starting with the overview', async () => {
    stubApi('admin');
    render(<AdminPage />);
    await waitFor(() => expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Overzicht', 'Vragen2', 'Gebruikers', 'Highlights', 'Huishouden3', 'Situatie', 'AI', 'AI-log', 'Gezichten', 'Mijn account']));
    expect(await screen.findByText(/versie 0\.9\.0/)).toBeTruthy();
    // The change log sits at the bottom of the sidebar, right above the dashboard link.
    const foot = screen.getByText('Naar dashboard').closest('.admin__sidefoot')!;
    expect([...foot.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['Change log', 'Naar dashboard', expect.stringContaining('mark')]);
    expect(screen.getByText(/geen beeld/)).toBeTruthy();
    expect(screen.getByText(/in 24 uur · \d+ in 7 dagen/)).toBeTruthy();
    // Nightly database copy and the screens that show the dashboard (0.27.0).
    expect(screen.getByText('Back-up database')).toBeTruthy();
    expect(screen.getByText(/3 bewaard/)).toBeTruthy();
    expect(await screen.findByText('Winkel-tv · Windows · Chrome')).toBeTruthy();
    expect(screen.getByText(/oude versie/)).toBeTruthy();
    expect(screen.getByText(/laatst gezien 2 uur geleden/)).toBeTruthy();
    // A screen off for more than a week folds away (0.52.0).
    expect(screen.queryByText('Standaardscherm · iOS · Safari')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tonen' }));
    expect(screen.getByText('Standaardscherm · iOS · Safari')).toBeTruthy();
    // What waits for an administrator, each with a way there (0.52.0).
    expect(await screen.findByText('2 vragen wachten op een antwoord.')).toBeTruthy();
    expect(screen.getByText('3 voorstellen voor het register wachten op controle.')).toBeTruthy();
    expect(screen.getByText('jappie is op 13 november uitgenodigd maar heeft nog geen wachtwoord gekozen; de link is verlopen.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Nieuwe link' }).getAttribute('href')).toBe('#gebruikers');
  });

  it('shows where the cameras hang, with the sentence the AI gets (0.50.0)', async () => {
    stubApi('admin');
    location.hash = '#situatie';
    render(<AdminPage />);
    expect(await screen.findByText('1. Oprit / Pad')).toBeTruthy();
    expect(screen.getByText('De camera hangt aan de zijgevel en kijkt naar de straat.')).toBeTruthy();
    expect(screen.getByText(/Geen situatie ingesteld/)).toBeTruthy();
    expect(screen.getByText('Staat niet op de plattegrond.')).toBeTruthy();
    // Only cameras of the configuration are drawn, with their number.
    const plan = screen.getByRole('img', { name: /Plattegrond/ });
    expect(plan.querySelectorAll('.ui-site__cam')).toHaveLength(1);
    expect(plan.querySelector('.ui-site__number')!.textContent).toBe('1');
    // The camera's daylight snapshot with its spots and street side (0.51.0).
    expect(screen.getByAltText('Beeld van Oprit / Pad').getAttribute('src')).toBe('/api/admin/cameras/oprit/still.webp');
    expect(screen.getByText('het erf')).toBeTruthy();
    expect(document.querySelectorAll('.ui-site__spot')).toHaveLength(1);
    expect(document.querySelectorAll('.ui-site__street')).toHaveLength(1);
  });

  it('follows the URL fragment to switch tabs', async () => {
    stubApi('admin');
    render(<AdminPage />);
    await screen.findAllByRole('tab');
    await act(async () => {
      location.hash = '#gebruikers';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByText('Gebruiker toevoegen')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('tab', { name: /^Gebruikers/ }).getAttribute('aria-selected')).toBe('true'));
  });

  it('shows what the system recognises without an answer, per day or per week (0.30.0)', async () => {
    stubApi('admin');
    location.hash = '#ai';
    render(<AdminPage />);
    expect(await screen.findByText('Leert het systeem?')).toBeTruthy();
    // Last seven days: 3 of 16 people named without an answer, 12 of 20 vehicles, 10 questions for 20 highlights.
    expect(screen.getByText('19%')).toBeTruthy();
    expect(screen.getByText('3 van 16, laatste 7 dagen')).toBeTruthy();
    expect(screen.getByText('60%')).toBeTruthy();
    expect(screen.getByText('0.5')).toBeTruthy();
    // Days without anything are left out of the table.
    expect(screen.getAllByRole('row')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Per week' }));
    expect(screen.getByText(/week van 9 nov/)).toBeTruthy();
    expect(screen.getByText('3 / 4 / 1 (38%)')).toBeTruthy();
  });

  it('shows open questions with answer controls; a vehicle answer is prefilled from the AI', async () => {
    stubApi('admin');
    location.hash = '#vragen';
    render(<AdminPage />);
    // With a suggestion the question asks about that person (0.43.0).
    expect(await screen.findByText('Is dit Johan?')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Bezorger / dienst' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Voorbijganger' })).toBeTruthy();
    expect((screen.getByDisplayValue('zwarte Volkswagen up!') as HTMLInputElement).value).toBe('zwarte Volkswagen up!');
    // The card shows when it happened, not when the question was made (0.52.0).
    expect(screen.getByText(highlightTime(EVENT_AT)).getAttribute('title')).toMatch(/^Vraag gesteld /);
    // The first eight names, who came by lately first; the rest behind "meer" (0.52.0).
    const owner = screen.getByText('Van wie is deze auto?').closest('section')!;
    expect(within(owner as HTMLElement).queryAllByRole('button', { name: 'DPD' })).toHaveLength(0);
    fireEvent.click(within(owner as HTMLElement).getAllByRole('button', { name: '+3 meer' })[0]!);
    expect(within(owner as HTMLElement).getAllByRole('button', { name: 'DPD' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Opslaan als feit voor de AI' })).toBeTruthy();
  });

  it('answers a person for the ticked highlights of the same visit, without a highlight rating (0.33.1)', async () => {
    stubApi('admin');
    location.hash = '#vragen';
    render(<AdminPage />);
    expect(await screen.findByText(/Zelfde bezoek/)).toBeTruthy();
    fireEvent.click(screen.getByText('Iemand bij de schuur.'));
    // A same-visit clip plays under the list (0.28.2); playing it does not change the tick.
    const visit = document.querySelector('.ui-visit')!;
    fireEvent.click(visit.querySelectorAll('button')[0]!);
    expect(visit.querySelector('video')!.getAttribute('src')).toBe('/api/highlights/h3/clip.mp4');
    expect((visit.querySelectorAll('input[type=checkbox]')[0] as HTMLInputElement).checked).toBe(true);
    // 👍/👎 only in highlight questions.
    expect(screen.queryAllByTitle('Goede highlight')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Bewoner' }));
    const calls = (fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls;
    await waitFor(() => expect(calls.some(([url]) => url === '/api/admin/questions/1/answer')).toBe(true));
    const body = (url: string) => JSON.parse(String(calls.find(([u]) => u === url)![1]!.body));
    expect(body('/api/admin/questions/1/answer')).toEqual({ category: 'bewoner', name: '', also: ['h3'] });
    // A short confirmation takes the card's place.
    expect(await screen.findByText('Beantwoord: Tineke Mevius (bewoner) (ook voor 1 andere highlight)')).toBeTruthy();
    expect(screen.queryAllByTitle('Goede highlight')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Sluiten' }));
    expect(screen.queryByText(/Beantwoord:/)).toBeNull();
  });

  it('lets the administrator choose the plate when two entries are one vehicle (0.43.1)', async () => {
    stubApi('admin');
    location.hash = '#vragen';
    render(<AdminPage />);
    expect(screen.queryByRole('button', { name: 'Ja, samenvoegen' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, kenteken V-363-LN' }));
    const calls = (fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls;
    await waitFor(() => expect(calls.some(([url]) => url === '/api/admin/questions/4/answer')).toBe(true));
    expect(JSON.parse(String(calls.find(([u]) => u === '/api/admin/questions/4/answer')![1]!.body))).toEqual({ same: true, keep: 12 });
  });

  it('answers the strongest suggestion with one tap (0.43.0)', async () => {
    stubApi('admin');
    location.hash = '#vragen';
    render(<AdminPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ja, dit is Johan (bewoner)' }));
    const calls = (fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls;
    await waitFor(() => expect(calls.some(([url]) => url === '/api/admin/questions/1/answer')).toBe(true));
    const sent = JSON.parse(String(calls.find(([u]) => u === '/api/admin/questions/1/answer')![1]!.body));
    expect(sent).toEqual({ category: 'bewoner', name: 'Johan Mevius', also: ['h3', 'h4'] });
  });

  it('suggests who it is from the same visit; a click fills in the name and marks the answer (0.33.0)', async () => {
    stubApi('admin');
    location.hash = '#vragen';
    render(<AdminPage />);
    expect(await screen.findByText('Om 23:25 bij Voordeur: Johan Mevius (bewoner), jouw antwoord.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Bewoner' }).className).not.toContain('ui-btn--primary');
    fireEvent.click(within(document.querySelector('.ui-suggest') as HTMLElement).getByRole('button', { name: 'Johan' }));
    expect((screen.getByPlaceholderText('bijv. Oma of PostNL') as HTMLInputElement).value).toBe('Johan Mevius');
    expect(screen.getByRole('button', { name: 'Bewoner' }).className).toContain('ui-btn--primary');
    // Nothing is answered until the administrator confirms.
    const calls = (fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls;
    expect(calls.some(([url]) => url === '/api/admin/questions/1/answer')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Bewoner' }));
    await waitFor(() => expect(calls.some(([url]) => url === '/api/admin/questions/1/answer')).toBe(true));
    expect(JSON.parse(String(calls.find(([u]) => u === '/api/admin/questions/1/answer')![1]!.body))).toMatchObject({ category: 'bewoner', name: 'Johan Mevius' });
  });

  it('answers a doubt of the household register with one click (0.29.0)', async () => {
    stubApi('admin');
    location.hash = '#vragen';
    render(<AdminPage />);
    expect(await screen.findByText('Heeft Gideon een Fiesta of een Focus?')).toBeTruthy();
    expect(screen.getByText('Witte Ford Focus hatchback is van Gideon Snippe')).toBeTruthy();
    const card = screen.getByText('Heeft Gideon een Fiesta of een Focus?').closest('section')!;
    expect(within(card).getByRole('button', { name: 'Weet ik niet' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Een Focus' }));
    expect(await screen.findByText('Beantwoord: Een Focus: Gideon Snippe heeft een witte Ford Focus.')).toBeTruthy();
    const calls = (fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls;
    expect(JSON.parse(String(calls.find(([u]) => u === '/api/admin/questions/3/answer')![1]!.body))).toEqual({ option: 1 });
  });

  it('shows viewers only the highlights and their own account', async () => {
    stubApi('viewer');
    location.hash = '#gebruikers';
    render(<AdminPage />);
    await waitFor(() => expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Highlights', 'Mijn account']));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Highlights' }).getAttribute('aria-selected')).toBe('true'));
    expect(screen.queryByText('Gebruiker toevoegen')).toBeNull();
  });
});

describe('face library tab', () => {
  it('removes the photos an administrator picked', async () => {
    const posts: { url: string; body: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') return (posts.push({ url, body: String(init.body) }), new Response('{"deleted":1}', { status: 200 }));
        return new Response(
          JSON.stringify({ available: true, people: [{ name: 'Tineke Mevius', images: [{ file: 'a.webp', time: 1794244419 }, { file: 'b.webp', time: null }] }] }),
          { status: 200 },
        );
      }),
    );
    render(<FacesTab />);
    fireEvent.click(await screen.findByText("Foto's bekijken"));
    const photos = screen.getAllByRole('button', { pressed: false }).filter((b) => b.className.includes('ui-face'));
    expect(photos).toHaveLength(2);
    fireEvent.click(photos[1]!);
    fireEvent.click(screen.getByText('1 foto verwijderen'));
    await waitFor(() => expect(posts).toEqual([{ url: '/api/admin/faces/library/Tineke%20Mevius/delete', body: JSON.stringify({ files: ['b.webp'] }) }]));
  });

  it('shows the household register with proposals to accept and questions to acknowledge', async () => {
    stubApi('admin');
    location.hash = '#huishouden';
    render(<AdminPage />);
    expect(await screen.findByText(/Nieuw voertuig: rood Tesla Model 3/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Accepteren/ })).toBeTruthy();
    // The source as the fact itself, not just its number (0.52.0).
    expect(screen.getByText('Bron: “Zwarte compacte hatchback is van Noëlle Snippe” (feit 7); vraag 5')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Gezien' })).toBeTruthy();
    expect(screen.getByText('vriendin van Jasper')).toBeTruthy();
    expect(screen.getByText('van Noëlle Snippe')).toBeTruthy();
    expect(screen.getByText(/2 voorstellen/)).toBeTruthy();
    // Automatic bundling at a chosen moment (0.28.0).
    expect(screen.getByText(/Volgende keer: .*6 jan/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Hoe vaak'), { target: { value: 'daily' } });
    expect(screen.queryByLabelText('Dag')).toBeNull();
    fireEvent.change(screen.getByLabelText('Tijd'), { target: { value: '06:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Opslaan' }));
    const calls = (fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls;
    await waitFor(() => expect(calls.some(([u]) => u === '/api/admin/household/schedule')).toBe(true));
    expect(JSON.parse(String(calls.find(([u]) => u === '/api/admin/household/schedule')![1]!.body))).toEqual({ frequency: 'daily', weekday: 7, time: '06:30' });
  });
});

describe('archive search (0.27.0)', () => {
  it('searches after typing stops, with a period and only unrated highlights', async () => {
    stubApi('admin');
    render(<ArchiveView embedded />);
    const calls = (fetch as unknown as { mock: { calls: [string][] } }).mock.calls;
    const lastSearch = () => new URLSearchParams(calls.map(([u]) => u).filter((u) => u.startsWith('/api/highlights?')).at(-1)!.split('?')[1]);
    await screen.findByText('Nog niet beoordeeld');
    fireEvent.change(screen.getByLabelText('Zoeken'), { target: { value: ' tineke pakket ' } });
    fireEvent.change(screen.getByLabelText('Vanaf datum'), { target: { value: '2026-11-10' } });
    fireEvent.click(screen.getByText('Nog niet beoordeeld'));
    await waitFor(() => expect(lastSearch().get('q')).toBe('tineke pakket'), { timeout: 2000 });
    const q = lastSearch();
    expect(q.get('unrated')).toBe('1');
    // One date: that whole day (Amsterdam), from midnight to midnight.
    expect(Number(q.get('to')) - Number(q.get('from'))).toBe(86400);
    expect(await screen.findByText('Niets gevonden voor "tineke pakket".')).toBeTruthy();
  });
});
