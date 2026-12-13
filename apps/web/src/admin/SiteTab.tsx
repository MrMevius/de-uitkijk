import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { conePath, PLAN_AREAS, PLAN_CAMERAS, PLAN_VIEWBOX } from './site-plan.ts';
import { Card, Notice, PageHeader } from './ui.tsx';

interface StateCamera {
  id: string;
  name: string;
  scene?: string;
  spots?: { name: string; box: number[] }[];
  street?: number[][];
}

/** A daylight snapshot of the camera with its named spots and, for vehicles, the street side on top (since 0.51.0). */
function SpotView({ camera }: { camera: StateCamera }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="ui-muted">Nog geen daglichtbeeld van deze camera.</p>;
  const rect = ([x0, y0, x1, y1]: number[], key: string, className: string) => (
    <rect key={key} x={x0! * 1600} y={y0! * 900} width={(x1! - x0!) * 1600} height={(y1! - y0!) * 900} className={className} />
  );
  return (
    <div className="ui-site__still">
      <img src={`/api/admin/cameras/${encodeURIComponent(camera.id)}/still.webp`} alt={`Beeld van ${camera.name}`} onError={() => setFailed(true)} />
      <svg viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden="true">
        {camera.street?.map((b, i) => rect(b, `s${i}`, 'ui-site__street'))}
        {camera.spots?.map((s) => rect(s.box, s.name, 'ui-site__spot'))}
        {camera.spots?.map((s) => (
          <text key={s.name} x={s.box[0]! * 1600 + 12} y={s.box[1]! * 900 + 34} className="ui-site__spotname">
            {s.name}
          </text>
        ))}
      </svg>
    </div>
  );
}

/**
 * Beheer → Situatie (since 0.50.0): where the cameras hang on a schematic site plan, with the sentence each camera's
 * AI description gets about it. Hovering or clicking a camera or its card shows which is which.
 */
export function SiteTab() {
  const [cameras, setCameras] = useState<StateCamera[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    api<{ cameras: StateCamera[] }>('GET', '/api/state').then((s) => setCameras(s.cameras), (err) => setError((err as Error).message));
  }, []);

  const number = (id: string) => (cameras?.findIndex((c) => c.id === id) ?? -1) + 1;
  const planned = PLAN_CAMERAS.filter((p) => number(p.id) > 0);

  return (
    <>
      <PageHeader
        title="Situatie"
        description="Waar de camera's hangen en waar ze naar kijken. De AI krijgt bij elke beschrijving de zin van die camera mee, zodat hij weet waar het huis en de straat zijn. Op het beeld van elke camera staan de vaste plekken (blauw) waarmee de AI hoort waar iemand vandaan kwam en heen liep, en de straatkant voor auto's (oranje)."
      />
      {error && <Notice>{error}</Notice>}
      <div className="ui-site">
        <Card title="Plattegrond" icon="map" className="ui-site__plan">
          <svg viewBox={PLAN_VIEWBOX} role="img" aria-label="Plattegrond met de camera's">
            {PLAN_AREAS.map((a, i) => (
              <path key={i} d={a.d} className={`ui-site__area ui-site__area--${a.kind}`} />
            ))}
            {planned.map((c) => (
              <path
                key={c.id}
                d={conePath(c)}
                className={c.id === active ? 'ui-site__cone ui-site__cone--active' : 'ui-site__cone'}
              />
            ))}
            {PLAN_AREAS.filter((a) => a.label).map((a, i) => (
              <text
                key={i}
                x={a.at![0]}
                y={a.at![1]}
                transform={a.rotate ? `rotate(${a.rotate} ${a.at![0]} ${a.at![1]})` : undefined}
                className={`ui-site__label ui-site__label--${a.kind}`}
              >
                {a.label}
              </text>
            ))}
            <text x={1110} y={200} className="ui-site__north">
              N ↑
            </text>
            {planned.map((c) => (
              <g
                key={c.id}
                className={c.id === active ? 'ui-site__cam ui-site__cam--active' : 'ui-site__cam'}
                onMouseEnter={() => setActive(c.id)}
                onMouseLeave={() => setActive(null)}
                onClick={() => setActive(c.id)}
              >
                <title>{cameras?.find((x) => x.id === c.id)?.name}</title>
                <circle cx={c.at[0]} cy={c.at[1]} r={11} />
                <circle cx={c.at[0] + c.label[0]} cy={c.at[1] + c.label[1]} r={20} className="ui-site__badge" />
                <text x={c.at[0] + c.label[0]} y={c.at[1] + c.label[1]} className="ui-site__number">
                  {number(c.id)}
                </text>
              </g>
            ))}
          </svg>
        </Card>
        <div className="ui-stack">
          {cameras?.map((c, i) => (
            <div
              key={c.id}
              className={c.id === active ? 'ui-site__camera ui-site__camera--active' : 'ui-site__camera'}
              onMouseEnter={() => setActive(c.id)}
              onMouseLeave={() => setActive(null)}
            >
              <Card title={`${i + 1}. ${c.name}`} icon="camera">
                <SpotView camera={c} />
                {c.scene ? <p>{c.scene}</p> : <p className="ui-muted">Geen situatie ingesteld: de AI weet niet hoe deze camera hangt.</p>}
                {!PLAN_CAMERAS.some((p) => p.id === c.id) && <p className="ui-muted">Staat niet op de plattegrond.</p>}
              </Card>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
