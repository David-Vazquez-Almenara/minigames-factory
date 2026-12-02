// Geometria del tablero de la Españolada: casillas en un anillo cuadrado (salida abajo a la derecha, carcel abajo a
// la izquierda, parking arriba a la izquierda y "ve a la carcel" arriba a la derecha, como el Monopoly), la parcela de
// cada casilla hacia dentro y esquinas mas grandes para que las parcelas de sus vecinas no se pisen.

/** Ancho de una casilla, su fondo (el carton) y el de la parcela que tiene delante (hacia el centro). */
export const CELL_WIDTH = 1;
export const CELL_DEPTH = 1.5;
export const PARCEL_DEPTH = 1.3;
export const CORNER = CELL_DEPTH + PARCEL_DEPTH;
/** Alto de la tabla del tablero (las casillas van encima). */
export const BOARD_TOP = 0.12;

export interface Vec2 {
  x: number;
  z: number;
}

export interface CellLayout {
  index: number;
  side: number;
  corner: boolean;
  /** Centro de la casilla (en el anillo exterior). */
  center: Vec2;
  /** Hacia el centro del tablero (la franja de color va en ese lado). */
  inward: Vec2;
  /** Giro en y para que el "arriba" de la textura mire hacia dentro. */
  angle: number;
  width: number;
  depth: number;
  /** Centro de la parcela (descampado o edificio) delante de la casilla. */
  parcel: Vec2;
}

export interface BoardLayout {
  sideLength: number;
  total: number;
  /** Lado completo del tablero. */
  size: number;
  cells: CellLayout[];
}

const INWARD: Vec2[] = [
  { x: 0, z: -1 },
  { x: 1, z: 0 },
  { x: 0, z: 1 },
  { x: -1, z: 0 },
];

export function boardLayout(sideLength: number): BoardLayout {
  const size = CORNER * 2 + sideLength * CELL_WIDTH;
  const half = size / 2;
  const total = (sideLength + 1) * 4;
  const cells: CellLayout[] = [];
  const corners: Vec2[] = [
    { x: half - CORNER / 2, z: half - CORNER / 2 },
    { x: -half + CORNER / 2, z: half - CORNER / 2 },
    { x: -half + CORNER / 2, z: -half + CORNER / 2 },
    { x: half - CORNER / 2, z: -half + CORNER / 2 },
  ];

  for (let side = 0; side < 4; side += 1) {
    const inward = INWARD[side];
    const angle = (-side * Math.PI) / 2;
    cells.push({ index: side * (sideLength + 1), side, corner: true, center: corners[side], inward, angle, width: CORNER, depth: CORNER, parcel: corners[side] });

    for (let j = 1; j <= sideLength; j += 1) {
      const along = half - CORNER - (j - 0.5) * CELL_WIDTH;
      const outer = half - CELL_DEPTH / 2;
      let center: Vec2;

      if (side === 0) {
        center = { x: along, z: outer };
      } else if (side === 1) {
        center = { x: -outer, z: along };
      } else if (side === 2) {
        center = { x: -along, z: -outer };
      } else {
        center = { x: outer, z: -along };
      }

      const reach = CELL_DEPTH / 2 + PARCEL_DEPTH / 2;
      cells.push({
        index: side * (sideLength + 1) + j,
        side,
        corner: false,
        center,
        inward,
        angle,
        width: CELL_WIDTH,
        depth: CELL_DEPTH,
        parcel: { x: center.x + inward.x * reach, z: center.z + inward.z * reach },
      });
    }
  }

  return { sideLength, total, size, cells };
}

/**
 * Huecos de los que esperan en una casilla (a lo largo del lado, hacia dentro), en unidades de una casilla normal.
 * Van un poco mas atras que el centro, que es del jugador del turno. Con el del turno delante, nadie se queda justo
 * detras de el (se veria tapado); sin el, uno solo se queda centrado.
 */
const WAITING_SLOTS: Record<number, Array<[number, number]>> = {
  1: [[0.28, 0.4]],
  2: [
    [-0.28, 0.4],
    [0.28, 0.4],
  ],
  3: [
    [-0.32, 0.38],
    [0.32, 0.38],
    [0, 0.58],
  ],
};

/**
 * Sitio de un jugador en una casilla: el del turno en el centro; los demas, apartados un poco hacia atras en una
 * rejilla de 3 huecos (si hubiera mas, se hace otra fila mas atras).
 */
export function tokenSpot(layout: BoardLayout, index: number, slot: number, count: number, active: boolean, turnHere: boolean): Vec2 {
  const cell = layout.cells[index];
  const center = cell.center;

  if (active) {
    return center;
  }

  let across: number;
  let deep: number;

  if (count === 1 && !turnHere) {
    [across, deep] = [0, 0.4];
  } else if (count <= 3) {
    [across, deep] = WAITING_SLOTS[count][slot];
  } else {
    // Mas de 3 (casi imposible): filas de 3 cada vez mas atras.
    across = ((slot % 3) - 1) * 0.32;
    deep = 0.36 + Math.floor(slot / 3) * 0.2;
  }

  // En las esquinas hay mas sitio.
  const scale = cell.corner ? 1.8 : 1;
  across *= scale;
  deep *= scale;
  // "across" va a lo largo del lado; "deep" hacia dentro (detras del jugador, que mira hacia fuera).
  const alongX = -cell.inward.z;
  const alongZ = cell.inward.x;
  return { x: center.x + alongX * across + cell.inward.x * deep, z: center.z + alongZ * across + cell.inward.z * deep };
}

/** Angulo de la camara (alrededor del tablero) para un lado: desde fuera, mirando hacia el centro. */
export function sideCameraAngle(side: number): number {
  return Math.PI / 2 + (side * Math.PI) / 2;
}
