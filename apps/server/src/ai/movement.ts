import type { Camera } from '@uitkijk/shared';
import { personRoute, vehicleMovement, type FrigateEvent, type Movement } from '../highlights/importer.ts';
import type { StoredCandidate } from '../highlights/store.ts';

/** What Frigate's paths say about a highlight: whether its vehicle arrives or leaves, and how its person walked. */
export interface Paths {
  movement: Movement | null;
  /** Since 0.49.0, see `personRoute`. */
  route: string | null;
}

/**
 * Whether the highlight's vehicle arrives or leaves (since 0.46.0, only on a camera that sees the street) and how its
 * person walked through the picture (since 0.49.0; by the camera's named spots since 0.51.0), from the paths of its
 * Frigate detections. Asked when the AI describes it, so older highlights (the evaluation) get it too.
 */
export const frigatePaths =
  (frigateUrl: string, fetcher: typeof fetch, cameras: Camera[]) =>
  async (c: StoredCandidate): Promise<Paths> => {
    const street = new Map(cameras.filter((x) => x.frigateCamera && x.street?.length).map((x) => [x.frigateCamera!, x.street!]));
    const spots = cameras.find((x) => x.frigateCamera === c.frigateCamera)?.spots;
    const vehicles = street.size > 0 && c.labels.some((l) => /^(car|motorcycle|bicycle)/.test(l));
    const person = c.labels.some((l) => l.startsWith('person'));
    if (!vehicles && !person) return { movement: null, route: null };
    const events = (
      await Promise.all(
        c.detections.map(async (id) => {
          const res = await fetcher(`${frigateUrl}/api/events/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
          return res?.ok ? ((await res.json()) as FrigateEvent) : undefined;
        }),
      )
    ).filter((e): e is FrigateEvent => e !== undefined);
    return {
      movement: vehicles ? vehicleMovement(events, (name) => street.get(name)) : null,
      route: person ? personRoute(events, c.frigateCamera, spots) : null,
    };
  };
