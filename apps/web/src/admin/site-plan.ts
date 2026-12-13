/**
 * The site plan on Beheer → Situatie (since 0.50.0): a schematic drawing of the house, the shed, the yard, the drive,
 * the street and where each camera hangs, traced from the operator's annotated aerial map of 2026-12-13. Coordinates
 * are pixels of that map (north up). It is a drawing for people; the AI gets the cameras' `scene` sentences. A camera
 * that is moved or added needs an entry here too.
 */

export interface PlanArea {
  /** SVG path in map pixels. */
  d: string;
  kind: 'house' | 'shed' | 'paved' | 'street' | 'neighbour' | 'hedge';
  label?: string;
  /** Where the label goes. */
  at?: [number, number];
  /** Label turned this many degrees, for narrow areas. */
  rotate?: number;
}

export interface PlanCamera {
  /** Camera id from the camera configuration. */
  id: string;
  /** Where it hangs. */
  at: [number, number];
  /** Viewing direction in degrees: 0 east, 90 south, -90 north. */
  dir: number;
  /** Length of the drawn view cone. */
  reach: number;
  /** Width of the drawn view cone in degrees. */
  fov: number;
  /** Where the camera's number goes, relative to `at`. */
  label: [number, number];
}

export const PLAN_VIEWBOX = '60 150 1080 1400';

export const PLAN_AREAS: PlanArea[] = [
  { kind: 'street', d: 'M60 1640 L1140 1030 L1140 1130 L60 1740 Z', label: 'Straat', at: [860, 1250] },
  { kind: 'neighbour', d: 'M275 770 H385 V1290 H90 V1020 H275 Z', label: 'Buren', at: [190, 1160] },
  { kind: 'neighbour', d: 'M655 860 H800 V1310 H655 Z', label: 'Buren', at: [727, 1090] },
  { kind: 'neighbour', d: 'M875 410 H1045 V780 H875 Z', label: 'Buren', at: [960, 600] },
  { kind: 'paved', d: 'M605 700 H650 L662 1345 H606 Z', label: 'Oprit', at: [634, 1240], rotate: -90 },
  { kind: 'paved', d: 'M475 290 H600 V700 H648 V830 H380 V690 H475 Z', label: 'Erf achter het huis', at: [540, 760] },
  { kind: 'hedge', d: 'M575 1150 H606 V1275 H575 Z' },
  { kind: 'shed', d: 'M375 300 H475 V675 H375 Z', label: 'Schuur met carport', at: [425, 490], rotate: -90 },
  { kind: 'house', d: 'M400 830 H565 V900 H605 V1140 H575 V1275 H445 V1130 H400 Z', label: 'Huis', at: [505, 1030] },
];

export const PLAN_CAMERAS: PlanCamera[] = [
  { id: 'oprit', at: [608, 1000], dir: 87, reach: 330, fov: 40, label: [40, -10] },
  { id: 'voordeur', at: [575, 1190], dir: 20, reach: 120, fov: 90, label: [-40, 30] },
  { id: 'achter_1', at: [497, 828], dir: -90, reach: 300, fov: 85, label: [-40, 30] },
  { id: 'achter_2', at: [470, 318], dir: 84, reach: 330, fov: 55, label: [-40, -10] },
];

/** The view cone of a camera as an SVG path. */
export function conePath(c: PlanCamera): string {
  const width = c.fov;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const [x, y] = c.at;
  const end = (deg: number) => [x + c.reach * Math.cos(rad(deg)), y + c.reach * Math.sin(rad(deg))].map((v) => Math.round(v));
  const [x1, y1] = end(c.dir - width / 2);
  const [x2, y2] = end(c.dir + width / 2);
  return `M${x} ${y} L${x1} ${y1} A${c.reach} ${c.reach} 0 0 1 ${x2} ${y2} Z`;
}
