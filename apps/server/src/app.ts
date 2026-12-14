import Fastify, { type FastifyInstance } from 'fastify';
import type { AiLog, AiPurpose } from './ai/log.ts';
import { deviceOf, type DisplayRegistry } from './displays.ts';
import { registerAuth, type AuthOptions } from './auth/routes.ts';
import { registerHighlights, type HighlightRouteOptions } from './highlights/routes.ts';
import { registerHousehold, type HouseholdRouteOptions } from './household/routes.ts';
import { registerQuestions, type QuestionRouteOptions } from './questions/routes.ts';
import type { StateHub } from './hub.ts';
import type { MockSource } from './mock/mock-source.ts';

export interface AppDeps {
  hub: StateHub;
  /** Present only in mock mode with the dev API enabled. */
  mock?: MockSource;
  /** Login for public access. Without it every route is open (development and tests). */
  auth?: AuthOptions;
  /** Highlights from Frigate (live mode). */
  highlights?: HighlightRouteOptions;
  /** Questions and suggestions for administrators. */
  questions?: QuestionRouteOptions;
  /** The household register: who is who and whose vehicle is which (since 0.22.0). */
  household?: HouseholdRouteOptions;
  /** Raw AI calls for Beheer → AI-log (since 0.23.0). */
  aiLog?: AiLog;
  /** Dashboards report version and picture state for Beheer → Overzicht (since 0.27.0). */
  displays?: DisplayRegistry;
  logger?: boolean;
  heartbeatMs?: number;
  /** Release version, reported by /api/health so dashboards can reload after a deployment. */
  version?: string;
  /** Extra status for the LAN-only monitoring endpoint. */
  detail?: () => Record<string, unknown>;
}

/**
 * HTTP API. Deliberately small: state snapshot, a server-sent event stream for live updates,
 * a health endpoint and, in mock mode only, scenario control for development.
 * No route returns Frigate URLs, camera source URLs or credentials.
 */
export function buildApp({ hub, mock, auth, highlights, questions, household, aiLog, displays, logger = false, heartbeatMs = 15_000, version, detail }: AppDeps): FastifyInstance {
  const app = Fastify({ logger });
  if (auth) registerAuth(app, auth);
  // Without login (development) the edge's video check must still pass.
  else app.get('/api/auth/check', async () => 'ok');
  if (highlights) registerHighlights(app, highlights);
  if (questions) registerQuestions(app, questions);
  if (household) registerHousehold(app, household);
  if (aiLog) {
    // Administrators only (every /api/admin/ route): prompts contain household facts and names.
    const PURPOSES = new Set<AiPurpose>(['beschrijving', 'feit', 'huishouden']);
    app.get<{ Querystring: { purpose?: string; before?: string } }>('/api/admin/ai/calls', async (request) => {
      const purpose = PURPOSES.has(request.query.purpose as AiPurpose) ? (request.query.purpose as AiPurpose) : undefined;
      return aiLog.list({ ...(purpose ? { purpose } : {}), ...(Number(request.query.before) > 0 ? { before: Number(request.query.before) } : {}) });
    });
    app.get<{ Params: { id: string } }>('/api/admin/ai/calls/:id/image.webp', async (request, reply) => {
      const image = aiLog.image(Number(request.params.id));
      if (!image) return reply.code(404).send({ error: 'Niet gevonden' });
      return reply.header('content-type', 'image/webp').header('cache-control', 'private, max-age=86400').send(Buffer.from(image));
    });
  }

  app.get('/api/health', async () => {
    const state = hub.snapshot();
    return { status: 'ok', mode: state.mode, ...(version ? { version } : {}), alerts: state.health.alerts, streaming: state.health.streaming };
  });

  // Monitoring detail (Zabbix). Reachable without login on the host's LAN listener only; the edge refuses
  // it on the public listener. Contains states and counts, no images or credentials.
  if (detail) {
    app.get('/api/health/detail', async () => {
      const state = hub.snapshot();
      return { status: 'ok', mode: state.mode, ...(version ? { version } : {}), alerts: state.health.alerts, streaming: state.health.streaming, ...detail() };
    });
  }

  // The same status for administrators on the admin page (needs a session with the admin role).
  if (detail && auth) {
    app.get('/api/admin/status', async () => {
      const state = hub.snapshot();
      const users = auth.store.listUsers();
      return {
        mode: state.mode,
        ...(version ? { version } : {}),
        alerts: state.health.alerts,
        streaming: state.health.streaming,
        cameraNames: Object.fromEntries(state.cameras.map((c) => [c.id, c.name])),
        users: {
          total: users.length,
          admins: users.filter((u) => u.role === 'admin').length,
          inactive: users.filter((u) => !u.active).length,
          // Invitations nobody used yet, for the attention list (since 0.52.0). createdAt is in milliseconds.
          pending: users.filter((u) => !u.active).map((u) => ({ username: u.username, invitedAt: Math.round(u.createdAt / 1000), linkValid: auth.store.hasValidLink(u.id) })),
        },
        ...(household ? { household: { proposals: household.store.proposals('pending').length } } : {}),
        ...detail(),
      };
    });
  }

  if (displays) {
    // Every logged-in dashboard; the id is random and kept in the browser.
    app.post<{ Body: Record<string, unknown> }>('/api/displays/report', async (request, reply) => {
      const b = request.body ?? {};
      const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[^\w .:+-]/g, '').slice(0, max) : '');
      const count = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 64 ? v : 0);
      const id = text(b.id, 64);
      if (id.length < 8) return reply.code(400).send({ error: 'id ontbreekt' });
      displays.report({
        id,
        profile: text(b.profile, 32) || 'standaard',
        username: request.user?.username ?? '',
        version: text(b.version, 32),
        device: deviceOf(String(request.headers['user-agent'] ?? '')),
        camerasLive: count(b.camerasLive),
        camerasTotal: count(b.camerasTotal),
      });
      return reply.code(204).send();
    });
    app.get('/api/admin/displays', async () => displays.list());
    app.delete<{ Params: { id: string } }>('/api/admin/displays/:id', async (request, reply) =>
      displays.remove(request.params.id) ? reply.code(204).send() : reply.code(404).send({ error: 'Niet gevonden' }),
    );
  }

  app.get('/api/state', async () => hub.snapshot());

  app.get('/api/events', (request, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    const send = (state: unknown) => res.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
    res.write('retry: 3000\n\n');
    send(hub.snapshot());
    const unsubscribe = hub.subscribe(send);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), heartbeatMs);
    request.raw.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  if (mock) {
    app.get('/api/dev/scenarios', async () => ({ current: mock.scenario, scenarios: mock.list() }));
    app.post<{ Body: { name?: unknown } }>('/api/dev/scenario', async (request, reply) => {
      const name = request.body?.name;
      if (typeof name !== 'string' || !mock.list().some((s) => s.name === name)) {
        return reply.code(400).send({ error: 'unknown scenario' });
      }
      mock.start(name);
      return { current: name };
    });
  }

  return app;
}
