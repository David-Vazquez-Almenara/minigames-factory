/*
 * Terreno de La isla (sin Three). Isla alargada de oeste (salida) a este (faro), con zonas reconocibles:
 *
 *   Playa del Muelle -> Cala del Naufragio (cofres) -> Arco de roca -> El Desfiladero (dos puentes colgantes; el
 *   camino de abajo baja por la pared, cruza el agua por piedras y vuelve a subir) -> El Cortijo (cancela) ->
 *   La Caldera (geiser y pozas) -> La Pedrera (rocas rodando, camino en zigzag) -> Cabo del Faro (meta, gaviota).
 *
 * Todo es determinista (ruido con semilla fija): todos los navegadores generan exactamente la misma isla.
 * El numero de casillas no importa aqui: luego se reparten a lo largo del camino.
 */

/** Casillas del camino principal por defecto (se reparten por el camino; puede cambiar sin tocar el mapa). */
export const MAIN_TILES = 72;

/** Rejilla del terreno: de MIN_X a MAX_X y de MIN_Z a MAX_Z, con celdas de CELL. El "frente" de la isla es +Z. */
export const MIN_X = -92;
export const MAX_X = 92;
export const MIN_Z = -50;
export const MAX_Z = 50;
export const CELL = 0.5;
export const COLUMNS = Math.round((MAX_X - MIN_X) / CELL);
export const ROWS = Math.round((MAX_Z - MIN_Z) / CELL);
export const SEA_FLOOR = -3.2;

/** Separacion entre puntos de los caminos (para la cinta del camino y para repartir casillas). */
const PATH_STEP = 0.25;
/** Fondo del desfiladero (bajo el agua). */
const GORGE_FLOOR = -2.4;
/** Media anchura del desfiladero: abajo (agua) y arriba (borde del acantilado). */
export const GORGE_INNER = 2.7;
export const GORGE_OUTER = 5.6;
/** Los dos puentes: separacion de cada uno respecto al centro del camino y lo que cuelgan en medio. */
export const BRIDGE_OFFSET = 1.75;
export const BRIDGE_SAG = 0.75;
/** Distancia lateral a la que el camino de abajo sale y llega (por fuera del puente norte). */
const DETOUR_SIDE = 4;

export interface PathPoint {
  x: number;
  y: number;
  z: number;
}

export interface PathSample extends PathPoint {
  /** Sobre el desfiladero (ahi van los puentes, no hay suelo). */
  bridge: boolean;
  /** Cruzando el agua del desfiladero (piedras). */
  stones: boolean;
}

export type IslandZone = 'beach' | 'jungle' | 'gorge' | 'cortijo' | 'caldera' | 'pedrera' | 'cape';

export interface IslandTerrain {
  /** Alturas de la rejilla ((ROWS+1) x (COLUMNS+1)). */
  heights: Float32Array;
  /** Alturas sin la explanada de la casa de la playa. */
  natural: Float32Array;
  /** Distancia de cada vertice al camino mas cercano (hasta 12). */
  pathDistance: Float32Array;
  main: PathSample[];
  detour: PathSample[];
  /** Cabezas de los puentes (ultimo punto con suelo a cada lado) y direccion del cruce. */
  bridge: BridgeSpan;
}

export interface BridgeSpan {
  west: PathSample;
  east: PathSample;
  westIndex: number;
  eastIndex: number;
  length: number;
  along: { x: number; z: number };
  /** Perpendicular al cruce, hacia el norte (donde sale el camino de abajo). */
  north: { x: number; z: number };
}

/** Altura de la pasarela de los puentes en `t` (0 = cabeza oeste, 1 = cabeza este). */
export function bridgeDeckY(span: BridgeSpan, t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return lerp(span.west.y, span.east.y, clamped) - Math.sin(clamped * Math.PI) * BRIDGE_SAG + 0.05;
}

/* --------------------------------- Ruido --------------------------------- */

function hash(ix: number, iz: number, seed: number): number {
  const value = Math.sin(ix * 127.1 + iz * 311.7 + seed * 74.7) * 43758.5453;
  return value - Math.floor(value);
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smooth(x - ix);
  const fz = smooth(z - iz);
  const a = hash(ix, iz, seed);
  const b = hash(ix + 1, iz, seed);
  const c = hash(ix, iz + 1, seed);
  const d = hash(ix + 1, iz + 1, seed);
  return (a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz) * 2 - 1;
}

/** Ruido fractal en [-1, 1]. */
export function fbm(x: number, z: number, seed = 1, octaves = 4): number {
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let total = 0;

  for (let octave = 0; octave < octaves; octave += 1) {
    sum += valueNoise(x * frequency, z * frequency, seed + octave * 13) * amplitude;
    total += amplitude;
    amplitude *= 0.5;
    frequency *= 2.03;
  }

  return sum / total;
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  return smooth(Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0))));
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Union suave (maximo redondeado) para que las piezas de la isla se fundan sin aristas. */
function smax(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

/* ------------------------------- Las zonas -------------------------------- */

/** Puntos de referencia de cada zona (la escena pone ahi los decorados). */
export const ISLAND_SPOTS = {
  dock: { x: -66, z: 17 },
  cove: { x: -40, z: 20.5, radius: 7 },
  wreck: { x: -40.5, z: 15.2 },
  arch: { x: -28.5, z: 11.6 },
  cortijo: { x: 13, z: -7 },
  well: { x: 21, z: -1.5 },
  gate: { x: 19.5, z: 10.4 },
  caldera: { x: 34, z: -5.5 },
  geyser: { x: 37.8, z: -4.1 },
  /** Pozas de la caldera (con el suelo allanado alrededor). */
  pools: [
    { x: 31.3, z: -7.9, radius: 1.15 },
    { x: 33.4, z: -9.9, radius: 0.9 },
    { x: 29.1, z: -5.9, radius: 0.8 },
  ],
  /** Repisa de la pedrera donde esperan las rocas (por encima del zigzag). */
  boulders: { x: 59.5, z: 2, radius: 3.2 },
  lighthouse: { x: 70.5, z: -1.5 },
  /** Casa de la playa (debajo del geiser): una explanada de arena hecha a mano para que quepa con su patio. */
  villa: { x: 38, z: 12.2, radius: 4.4, y: 0.55 },
  waterfallZ: -7,
};

/** Centro del desfiladero (serpentea un poco de norte a sur y parte la isla en dos). */
export function gorgeCenter(z: number): number {
  return -3.4 + Math.sin(z * 0.11 + 0.4) * 2.2;
}

/** Forma de la isla: union de elipses deformadas. Devuelve la distancia aproximada a la costa (>0 tierra). */
interface Lobe {
  x: number;
  z: number;
  rx: number;
  rz: number;
  rot: number;
}

const LOBES: Lobe[] = [
  { x: -60, z: 4, rx: 22, rz: 18, rot: 0.15 },
  { x: -36, z: 0, rx: 18, rz: 21, rot: -0.1 },
  { x: -8, z: 1, rx: 18, rz: 22, rot: 0 },
  { x: 19, z: 1, rx: 20, rz: 21, rot: 0.1 },
  { x: 45, z: 0, rx: 18, rz: 17, rot: -0.12 },
  { x: 65, z: -0.5, rx: 11, rz: 11, rot: 0 },
  // Islotes.
  { x: -77, z: -23, rx: 4.5, rz: 3.2, rot: 0.4 },
  { x: 36, z: 25, rx: 3.6, rz: 2.8, rot: -0.3 },
  { x: -12, z: -28, rx: 3, rz: 2.4, rot: 0.2 },
];

function lobeDistance(lobe: Lobe, x: number, z: number): number {
  const dx = x - lobe.x;
  const dz = z - lobe.z;
  const cos = Math.cos(lobe.rot);
  const sin = Math.sin(lobe.rot);
  const u = dx * cos - dz * sin;
  const v = dx * sin + dz * cos;
  return (1 - Math.hypot(u / lobe.rx, v / lobe.rz)) * Math.min(lobe.rx, lobe.rz);
}

export function coastDistance(x: number, z: number): number {
  let distance = -Infinity;

  for (const lobe of LOBES) {
    distance = distance === -Infinity ? lobeDistance(lobe, x, z) : smax(distance, lobeDistance(lobe, x, z), 6);
  }

  // Bordes irregulares: cabos y entrantes.
  distance += fbm(x * 0.055 + 3, z * 0.055 - 7, 5, 3) * 4.2 + fbm(x * 0.2, z * 0.2, 6, 2) * 1.1;
  // La cala del naufragio.
  const cove = Math.hypot(x - ISLAND_SPOTS.cove.x, (z - ISLAND_SPOTS.cove.z) * 1.15) - ISLAND_SPOTS.cove.radius;
  return Math.min(distance, cove);
}

/** Lo acantilada que es la costa en cada sitio (0 playa, 1 pared). */
function cliffiness(x: number, z: number): number {
  const cape = 1 - smoothstep(11, 22, Math.hypot(x - 66, z + 0.5));
  const north = smoothstep(2, 24, x) * smoothstep(3, 12, -z) * 0.85;
  const archCliff = (1 - smoothstep(4, 10, Math.hypot(x + 24, z - 17))) * 0.6;
  return Math.min(1, Math.max(cape, north, archCliff));
}

/** Meseta con forma de elipse: altura h dentro, cayendo en una franja de anchura `edge`. */
function mesa(x: number, z: number, cx: number, cz: number, rx: number, rz: number, h: number, edge: number): number {
  const d = (Math.hypot((x - cx) / rx, (z - cz) / rz) - 1) * Math.min(rx, rz);
  return h * (1 - smoothstep(-edge * 0.3, edge, d));
}

function bump(x: number, z: number, cx: number, cz: number, h: number, sigma: number): number {
  const d2 = (x - cx) * (x - cx) + (z - cz) * (z - cz);
  return h * Math.exp(-d2 / (2 * sigma * sigma));
}

/** Relieve que queria tener el interior (sin costa ni desfiladero). */
function elevation(x: number, z: number): number {
  let height = 1.25 + fbm(x * 0.05, z * 0.05, 11, 3) * 1.1;
  // Colinas de la selva.
  height = smax(height, 1 + bump(x, z, -41, -7, 6, 5.5) + bump(x, z, -31, -14, 5, 4.5) + bump(x, z, -50, -3, 3.2, 4), 2);
  // Meseta oeste del desfiladero.
  height = smax(height, mesa(x, z, -16, 0, 10, 22, 9, 7), 2);
  // Meseta del cortijo.
  height = smax(height, mesa(x, z, 16, 2, 15, 21, 10, 4.5), 2);
  // La Caldera: cono ancho con la boca hundida (el camino pasa por dentro).
  // Fondo llano de la caldera (a la altura del camino) con las pozas y el geiser.
  const craterDistance = Math.hypot(x - ISLAND_SPOTS.caldera.x, z - ISLAND_SPOTS.caldera.z);
  const caldera = mesa(x, z, ISLAND_SPOTS.caldera.x, ISLAND_SPOTS.caldera.z, 10, 9, 13.5, 4) - 2.7 * (1 - smoothstep(5, 7, craterDistance));
  height = smax(height, caldera, 1.5);
  // La Pedrera: loma que va subiendo hacia el cabo.
  const ridge = 12 + smoothstep(42, 60, x) * 7.5;
  height = smax(height, mesa(x, z, 52, 0, 14, 11, ridge, 3.5), 2);
  // Cabo del Faro.
  height = smax(height, mesa(x, z, 66.5, -0.8, 8.5, 7.5, 20, 2.5), 1.5);
  // Ondulaciones para que nada sea plano del todo.
  height += fbm(x * 0.13, z * 0.13, 17, 3) * 0.9 * smoothstep(2, 6, height) + fbm(x * 0.45, z * 0.45, 23, 2) * 0.22;
  return height;
}

/** Altura natural sin el desfiladero (para las alturas del camino principal, que lo cruza por los puentes). */
function heightWithoutGorge(x: number, z: number): number {
  const coast = coastDistance(x, z);
  const cliff = cliffiness(x, z);

  if (coast < 0) {
    return Math.max(SEA_FLOOR, lerp(0.3 + coast * 0.45, 0.3 + coast * 3, cliff));
  }

  const gentle = 0.3 + coast * 0.3 + smoothstep(2.5, 9, coast) * 15;
  const steep = 0.3 + coast * 5.5;
  return Math.min(elevation(x, z), lerp(gentle, steep, cliff));
}

/** Corta el desfiladero: paredes casi verticales y agua en el fondo. */
function carveGorge(height: number, x: number, z: number): number {
  const distance = Math.abs(x - gorgeCenter(z)) + fbm(z * 0.35, x * 0.35, 31, 2) * 0.7;
  const wall = smoothstep(GORGE_INNER, GORGE_OUTER, distance);
  const carved = lerp(GORGE_FLOOR, height, Math.pow(wall, 0.7));
  return Math.min(height, carved);
}

export function zoneAt(x: number, z: number): IslandZone {
  if (Math.abs(x - gorgeCenter(z)) < GORGE_OUTER + 0.5) {
    return 'gorge';
  }

  if (x > 61) {
    return 'cape';
  }

  if (x > 43) {
    return 'pedrera';
  }

  if (Math.hypot(x - ISLAND_SPOTS.caldera.x, z - ISLAND_SPOTS.caldera.z) < 10.5) {
    return 'caldera';
  }

  if (x > 0) {
    return 'cortijo';
  }

  return x < -52 ? 'beach' : 'jungle';
}

/* --------------------------------- Caminos -------------------------------- */

/** Camino principal: del muelle al faro (puntos de control; luego se suaviza). */
const MAIN_CONTROL: Array<[number, number]> = [
  [-66, 17],
  [-63, 10.5],
  [-56, 5.5],
  [-50, 8],
  [-46, 9.6],
  [-40.5, 8.6],
  [-34, 10],
  [-28.5, 11.6],
  [-23, 9.2],
  [-25, 3.2],
  [-21.5, -2.2],
  [-15.5, -1.2],
  [-10.5, 1.4],
  [-3, 1.6],
  [4.5, 1.6],
  [8.5, 3.4],
  [12.5, 7.2],
  [17, 10],
  [22, 10.3],
  [27, 6.2],
  [30.6, 0.2],
  [33.4, -4.6],
  [36.8, -8.4],
  [41, -7.2],
  [43.8, -3.6],
  [48.2, 3.4],
  [55.5, 5.4],
  [53, -1.6],
  [57.5, -5.8],
  [62.5, -3.6],
  [65.5, -1.4],
];

/**
 * Camino de abajo, relativo al desfiladero: [desplazamiento lateral desde el centro, z, altura].
 * Baja por una repisa de la pared oeste, cruza el agua por piedras y sube por la pared este.
 */
const DETOUR_CONTROL: Array<[number, number, number]> = [
  [-4.6, -4.4, 7.6],
  [-4.15, -6.8, 6],
  [-3.85, -9.2, 4.2],
  [-3.6, -11.4, 2.5],
  [-3.3, -13.4, 1.1],
  [-2, -14.8, 0.5],
  [0, -15.2, 0.38],
  [2, -14.8, 0.5],
  [3.3, -13.4, 1.1],
  [3.6, -11.4, 2.5],
  [3.85, -9.2, 4.2],
  [4.15, -6.8, 6],
  [4.6, -4.4, 7.8],
];

function catmullRom<T extends Record<'x' | 'z', number> & { y?: number }>(points: T[], perSegment: number): PathPoint[] {
  const result: PathPoint[] = [];

  for (let index = 0; index < points.length - 1; index += 1) {
    const p0 = points[Math.max(0, index - 1)];
    const p1 = points[index];
    const p2 = points[index + 1];
    const p3 = points[Math.min(points.length - 1, index + 2)];

    for (let step = 0; step < perSegment; step += 1) {
      const t = step / perSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const blend = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      result.push({ x: blend(p0.x, p1.x, p2.x, p3.x), y: blend(p0.y || 0, p1.y || 0, p2.y || 0, p3.y || 0), z: blend(p0.z, p1.z, p2.z, p3.z) });
    }
  }

  const last = points[points.length - 1];
  result.push({ x: last.x, y: last.y || 0, z: last.z });
  return result;
}

/** Reparte puntos a la misma distancia (`count` puntos, o cada `step` si no se da `count`). */
export function resample<T extends PathPoint>(points: T[], count?: number, step = PATH_STEP): PathPoint[] {
  const lengths = [0];

  for (let index = 1; index < points.length; index += 1) {
    lengths.push(lengths[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z));
  }

  const total = lengths[lengths.length - 1];
  const wantedCount = count ?? Math.max(2, Math.round(total / step) + 1);
  const result: PathPoint[] = [];
  let cursor = 0;

  for (let index = 0; index < wantedCount; index += 1) {
    const wanted = wantedCount === 1 ? 0 : (index / (wantedCount - 1)) * total;

    while (cursor < lengths.length - 2 && lengths[cursor + 1] < wanted) {
      cursor += 1;
    }

    const span = lengths[cursor + 1] - lengths[cursor] || 1;
    const frac = Math.min(1, Math.max(0, (wanted - lengths[cursor]) / span));
    const a = points[cursor];
    const b = points[cursor + 1];
    result.push({ x: lerp(a.x, b.x, frac), y: lerp(a.y, b.y, frac), z: lerp(a.z, b.z, frac) });
  }

  return result;
}

/** Longitud de un camino. */
export function pathLength(points: PathPoint[]): number {
  let total = 0;

  for (let index = 1; index < points.length; index += 1) {
    total += Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z);
  }

  return total;
}

function buildMain(): PathSample[] {
  const spline = catmullRom(
    MAIN_CONTROL.map(([x, z]) => ({ x, z })),
    16,
  );
  const points = resample(spline);
  // Alturas del terreno (sin el desfiladero: los puentes van de borde a borde), suavizadas para que no haya baches.
  const raw = points.map((point) => Math.max(0.75, heightWithoutGorge(point.x, point.z)));
  const window = 26;
  return points.map((point, index) => {
    let sum = 0;
    let count = 0;

    for (let offset = -window; offset <= window; offset += 1) {
      sum += raw[Math.min(raw.length - 1, Math.max(0, index + offset))];
      count += 1;
    }

    const bridge = Math.abs(point.x - gorgeCenter(point.z)) < GORGE_OUTER + 0.9;
    return { x: point.x, y: sum / count, z: point.z, bridge, stones: false };
  });
}

function bridgeSpan(main: PathSample[]): BridgeSpan {
  const westIndex = Math.max(0, main.findIndex((point) => point.bridge) - 1);
  const eastIndex = Math.min(main.length - 1, main.length - 1 - [...main].reverse().findIndex((point) => point.bridge) + 1);
  const west = main[westIndex];
  const east = main[eastIndex];
  const length = Math.hypot(east.x - west.x, east.z - west.z) || 1;
  const along = { x: (east.x - west.x) / length, z: (east.z - west.z) / length };
  let north = { x: -along.z, z: along.x };

  if (north.z > 0) {
    north = { x: -north.x, z: -north.z };
  }

  return { west, east, westIndex, eastIndex, length, along, north };
}

function buildDetour(main: PathSample[], span: BridgeSpan): PathSample[] {
  // Se separa del camino un poco antes de cada cabeza y pasa por fuera del puente norte (sin cruzarlo).
  const before = main[Math.max(0, span.westIndex - 14)];
  const after = main[Math.min(main.length - 1, span.eastIndex + 14)];
  const beside = (head: PathSample, toLand: number) => ({
    x: head.x + span.north.x * DETOUR_SIDE - span.along.x * toLand,
    y: head.y,
    z: head.z + span.north.z * DETOUR_SIDE - span.along.z * toLand,
  });
  const control = [
    { x: before.x, y: before.y, z: before.z },
    beside(span.west, 0.8),
    ...DETOUR_CONTROL.map(([side, z, y]) => ({ x: gorgeCenter(z) + side, y, z })),
    beside(span.east, -0.8),
    { x: after.x, y: after.y, z: after.z },
  ];
  return resample(catmullRom(control, 14)).map((point) => {
    const side = Math.abs(point.x - gorgeCenter(point.z));
    return { ...point, bridge: false, stones: side < GORGE_INNER - 0.2 && point.y < 1 };
  });
}

/* ------------------------------- Generacion ------------------------------- */

/** Busqueda rapida del punto de un camino mas cercano (rejilla de celdas). */
class PointIndex {
  private readonly cells = new Map<number, PathSample[]>();

  constructor(private readonly cell: number) {}

  private key(cx: number, cz: number): number {
    return (cx + 1000) * 4000 + (cz + 1000);
  }

  add(point: PathSample): void {
    const key = this.key(Math.floor(point.x / this.cell), Math.floor(point.z / this.cell));
    const list = this.cells.get(key) || [];
    list.push(point);
    this.cells.set(key, list);
  }

  nearest(x: number, z: number): { distance: number; point: PathSample | null } {
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    let best = Infinity;
    let point: PathSample | null = null;

    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        for (const entry of this.cells.get(this.key(cx + dx, cz + dz)) || []) {
          const distance = Math.hypot(entry.x - x, entry.z - z);

          if (distance < best) {
            best = distance;
            point = entry;
          }
        }
      }
    }

    return { distance: best, point };
  }
}

/** Explanada de un camino: plano en el centro y talud suave hacia los lados. */
function flatten(height: number, near: { distance: number; point: PathSample | null }, flat: number, reach: number): number {
  if (!near.point || near.distance >= reach) {
    return height;
  }

  const weight = 1 - smoothstep(flat, reach, near.distance);
  return height + (near.point.y - 0.04 - height) * weight;
}

let cached: IslandTerrain | null = null;

export function islandTerrain(): IslandTerrain {
  if (cached) {
    return cached;
  }

  const main = buildMain();
  const span = bridgeSpan(main);
  const detour = buildDetour(main, span);
  // Suelo llano para las pozas de la caldera y para la repisa de las rocas.
  const discs = [...ISLAND_SPOTS.pools, ISLAND_SPOTS.boulders].map((spot) => ({ ...spot, y: heightWithoutGorge(spot.x, spot.z) }));
  // El principal se aplana antes de cortar el desfiladero (asi no lo rellena) y el de abajo despues (repisa).
  const mainIndex = new PointIndex(4);
  const detourIndex = new PointIndex(4);
  main.filter((point) => !point.bridge).forEach((point) => mainIndex.add(point));
  detour.filter((point) => !point.stones).forEach((point) => detourIndex.add(point));
  const size = (ROWS + 1) * (COLUMNS + 1);
  const heights = new Float32Array(size);
  const pathDistance = new Float32Array(size);
  const natural = new Float32Array(size);

  for (let row = 0; row <= ROWS; row += 1) {
    for (let column = 0; column <= COLUMNS; column += 1) {
      const x = MIN_X + column * CELL;
      const z = MIN_Z + row * CELL;
      const nearMain = mainIndex.nearest(x, z);
      const nearDetour = detourIndex.nearest(x, z);
      let height = heightWithoutGorge(x, z);

      for (const disc of discs) {
        const distance = Math.hypot(x - disc.x, z - disc.z);

        if (distance < disc.radius + 1.8) {
          height = lerp(disc.y, height, smoothstep(disc.radius + 0.3, disc.radius + 1.8, distance));
        }
      }

      height = flatten(height, nearMain, 1.5, 3.6);
      height = carveGorge(height, x, z);
      height = flatten(height, nearDetour, 0.95, 1.9);
      // La altura de antes de la explanada de la casa (la vegetacion se planta con esta: asi no cambia en el resto).
      natural[row * (COLUMNS + 1) + column] = height;
      const villa = Math.hypot(x - ISLAND_SPOTS.villa.x, (z - ISLAND_SPOTS.villa.z) * 1.1);

      if (villa < ISLAND_SPOTS.villa.radius + 3.2) {
        height = lerp(ISLAND_SPOTS.villa.y, height, smoothstep(ISLAND_SPOTS.villa.radius, ISLAND_SPOTS.villa.radius + 3.2, villa));
      }
      // Bajo los puentes el terreno no puede tapar la pasarela.
      const along = ((x - span.west.x) * span.along.x + (z - span.west.z) * span.along.z) / span.length;
      const across = Math.abs((x - span.west.x) * span.north.x + (z - span.west.z) * span.north.z);

      if (along > 0 && along < 1 && across < BRIDGE_OFFSET + 1.4) {
        const room = 0.5 * smoothstep(0, 0.07, Math.min(along, 1 - along));
        height = Math.min(height, bridgeDeckY(span, along) - 0.08 - room);
      }
      const at = row * (COLUMNS + 1) + column;
      heights[at] = height;
      pathDistance[at] = Math.min(12, nearMain.distance, nearDetour.distance);
    }
  }

  cached = { heights, natural, pathDistance, main, detour, bridge: span };
  return cached;
}

function sampleGrid(grid: Float32Array, x: number, z: number, outside: number): number {
  const fx = (x - MIN_X) / CELL;
  const fz = (z - MIN_Z) / CELL;

  if (fx < 0 || fz < 0 || fx >= COLUMNS || fz >= ROWS) {
    return outside;
  }

  const column = Math.floor(fx);
  const row = Math.floor(fz);
  const u = fx - column;
  const v = fz - row;
  const stride = COLUMNS + 1;
  const at = (r: number, c: number) => grid[r * stride + c];
  return at(row, column) * (1 - u) * (1 - v) + at(row, column + 1) * u * (1 - v) + at(row + 1, column) * (1 - u) * v + at(row + 1, column + 1) * u * v;
}

/** Altura del terreno final en cualquier punto (interpolada de la rejilla). */
export function terrainHeight(x: number, z: number): number {
  return sampleGrid(islandTerrain().heights, x, z, SEA_FLOOR);
}

/** Altura sin la explanada de la casa de la playa (solo para repartir la vegetacion igual que antes). */
export function naturalHeight(x: number, z: number): number {
  return sampleGrid(islandTerrain().natural, x, z, SEA_FLOOR);
}

/** Distancia al camino mas cercano (para no plantar nada encima). */
export function clearance(x: number, z: number): number {
  return sampleGrid(islandTerrain().pathDistance, x, z, 12);
}

/** Inclinacion del terreno (0 llano; 1 = 45 grados). */
export function terrainSlope(x: number, z: number): number {
  const step = 0.6;
  return Math.hypot(terrainHeight(x + step, z) - terrainHeight(x - step, z), terrainHeight(x, z + step) - terrainHeight(x, z - step)) / (2 * step);
}

/** Punto del camino principal mas cercano a (x, z). */
export function nearestOnMain(x: number, z: number): { point: PathSample; index: number } {
  const main = islandTerrain().main;
  let best = 0;
  let bestDistance = Infinity;

  main.forEach((point, index) => {
    const distance = Math.hypot(point.x - x, point.z - z);

    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  });

  return { point: main[best], index: best };
}

/** Direccion del camino en un punto (normalizada). */
export function pathDirection(path: PathPoint[], index: number): { x: number; z: number } {
  const a = path[Math.max(0, index - 4)];
  const b = path[Math.min(path.length - 1, index + 4)];
  const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
}
