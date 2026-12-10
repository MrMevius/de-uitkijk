import type { Camera } from '@uitkijk/shared';
import { vehicleMovement, type FrigateEvent, type Movement } from '../highlights/importer.ts';
import type { StoredCandidate } from '../highlights/store.ts';

/**
 * Whether the highlight's vehicle arrives or leaves, from the paths of its Frigate detections (since 0.46.0). Asked
 * when the AI describes it, so older highlights (the evaluation) get it too. Null without a camera that sees the street.
 */
export const frigateMovement =
  (frigateUrl: string, fetcher: typeof fetch, cameras: Camera[]) =>
  async (c: StoredCandidate): Promise<Movement | null> => {
    const street = new Map(cameras.filter((x) => x.frigateCamera && x.street?.length).map((x) => [x.frigateCamera!, x.street!]));
    if (!street.size || !c.labels.some((l) => /^(car|motorcycle|bicycle)/.test(l))) return null;
    const events = await Promise.all(
      c.detections.map(async (id) => {
        const res = await fetcher(`${frigateUrl}/api/events/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
        return res?.ok ? ((await res.json()) as FrigateEvent) : undefined;
      }),
    );
    return vehicleMovement(events.filter((e): e is FrigateEvent => e !== undefined), (name) => street.get(name));
  };
