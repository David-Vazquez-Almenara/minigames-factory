import { IslTile } from '../../../core/services/socket.service';
import { MAIN_TILES, PathPoint, islandTerrain, resample } from './island-terrain';
import { tileSlots } from './island-tiles';

/*
 * Donde va cada casilla de La isla: repartidas a la misma distancia a lo largo del camino marcado en el terreno (el
 * principal va del muelle al faro; las del desvio, por la repisa del desfiladero). Provisional: falta encajar cuantas
 * casillas caben y en que punto cae cada desafio.
 */

export const TILE_SIZE = 1.5;
export const TILE_TOP = 0.22;

export interface TileSpot {
  index: number;
  x: number;
  y: number;
  z: number;
  /** Giro de la casilla (siguiendo el camino). */
  angle: number;
  /** Hacia fuera del camino, del lado de la costa (para la camara y para colocar cosas al lado). */
  outX: number;
  outZ: number;
}

/** `count` puntos repartidos por un camino, con su altura. */
function along(path: PathPoint[], count: number): PathPoint[] {
  return resample(path, count);
}

function spot(index: number, point: PathPoint, previous: PathPoint, next: PathPoint): TileSpot {
  const tx = next.x - previous.x;
  const tz = next.z - previous.z;
  const length = Math.hypot(tx, tz) || 1;
  let outX = -tz / length;
  let outZ = tx / length;

  // La isla es alargada (de oeste a este): "fuera" es hacia la costa mas cercana, al norte o al sur.
  if (outZ * point.z < 0) {
    outX = -outX;
    outZ = -outZ;
  }

  return { index, x: point.x, y: point.y, z: point.z, angle: Math.atan2(tx, tz), outX, outZ };
}

/** Posicion de todas las casillas (las del camino principal y despues las del desvio). */
export function islandLayout(tiles: IslTile[]): TileSpot[] {
  const terrain = islandTerrain();
  const mainCount = tiles.filter((tile) => !tile.detour).length || MAIN_TILES;
  const slots = tileSlots();

  // Tablero con las casillas fijas del mapa (el del servidor tiene las mismas): cada casilla en su losa.
  if (tiles.length === slots.length && slots.filter((slot) => slot.route === 'main').length === mainCount) {
    return slots.map((slot) => {
      const previous = { x: slot.x - slot.dirX, y: slot.y, z: slot.z - slot.dirZ };
      const next = { x: slot.x + slot.dirX, y: slot.y, z: slot.z + slot.dirZ };
      // Las fichas van a TILE_TOP sobre el punto: asi quedan pisando la losa (que sobresale poco).
      return spot(slot.number, { x: slot.x, y: slot.y + 0.12 - TILE_TOP, z: slot.z }, previous, next);
    });
  }

  const main = along(terrain.main, mainCount);
  const spots: TileSpot[] = main.map((point, index) => spot(index, point, main[Math.max(0, index - 1)], main[Math.min(main.length - 1, index + 1)]));
  const detour = tiles.filter((tile) => tile.detour);

  if (detour.length) {
    // Los extremos del desvio son el puente y la salida (ya tienen casilla): solo se usan los de en medio.
    const points = along(terrain.detour, detour.length + 2);
    detour.forEach((tile, step) => (spots[tile.index] = spot(tile.index, points[step + 1], points[step], points[step + 2])));
  }

  return spots;
}

/** Color y texto de cada tipo de casilla (tablero y leyenda). */
export const TILE_STYLE: Record<string, { color: string; label: string; name: string; help: string }> = {
  start: { color: '#ffffff', label: '⚓', name: 'Muelle', help: 'La salida.' },
  goal: { color: '#ffd54f', label: '🗼', name: 'Faro', help: 'La meta (aquí te paras siempre): tira contra la gaviota, que tira 2 dados, y sácale más. La primera vez con 1 dado; las siguientes con 2 (o 1 si quedaste último o en negativo en el minijuego). Sin dados especiales.' },
  blank: { color: '#f4ecd6', label: '', name: 'Arena', help: 'No pasa nada.' },
  forward: { color: '#43a047', label: '+', name: 'Ola a favor', help: 'Avanzas 4, 5 o 6 casillas.' },
  back: { color: '#e53935', label: '−', name: 'Resaca', help: 'Retrocedes 4 casillas.' },
  duel: { color: '#fdd835', label: '⚔️', name: 'Duelo', help: 'Eliges rival: el que gane avanza 3 y el otro retrocede 3.' },
  versus: { color: '#fb8c00', label: '1vT', name: '1 contra todos', help: 'Si quedas por delante de la mitad, +6; si no, los demás +2.' },
  lucky: { color: '#4fc3f7', label: '🍾', name: 'Botella con mensaje', help: 'Algo bueno: +3, un dado extra o un escudo contra trampas.' },
  unlucky: { color: '#8e24aa', label: '🧿', name: 'Mal de ojo', help: 'Algo malo: −3, tirar 1 dado o perder los dados extra.' },
  whirl: { color: '#90a4ae', label: '🌪️', name: 'Remolino', help: 'Te lleva 5-8 casillas atrás.' },
  swap: { color: '#f48fb1', label: '🦀', name: 'Cangrejo cambiazo', help: 'Un dado con las caras de los rivales: te cambias de sitio con quien salga.' },
  bar: { color: '#a1887f', label: '🍹', name: 'Chiringuito', help: 'Pierdes el siguiente turno, pero ganas un dado extra.' },
  shortcut: { color: '#1b5e20', label: '🌿', name: 'Atajo escondido', help: 'Si caes justo aquí, saltas 8 casillas.' },
  zipline: { color: '#8d6e63', label: '🚡', name: 'Tirolina', help: 'En el camino de abajo, antes de las piedras: si caes justo aquí, subes colgado del cable hasta el otro lado del puente (+9).' },
  monkey: { color: '#a1887f', label: '🐒', name: 'Mono ladrón', help: 'Un dado con las caras de los rivales: el mono le roba el dado especial a quien salga y te lo da (si no tenía, te trae uno igualmente).' },
  magnet: { color: '#e53935', label: '🧲', name: 'Imán', help: 'Un dado con las caras de los rivales: quien salga viene volando a tu casilla.' },
  fortune: { color: '#43a047', label: '🍀', name: 'Dado de la fortuna', help: 'Tiras el dado verde: −5, −5, 0, +6, +6 o +10.' },
  evil: { color: '#c62828', label: '😈', name: 'Casilla de maldad', help: 'Solo hay una y, al empezar la partida, se sortea qué hace: bombardeo (todos retroceden 15 casillas y quien cae pierde sus dados especiales) o crack bursátil (durante 3 rondas los dados se dividen entre 2 y los efectos negativos se duplican).' },
  dice: { color: '#fff3c4', label: '🎲', name: 'Casilla dado', help: 'Te da un dado especial (alto, lento, de 12, todo o nada, espejo, a elegir, pirata o del ladrón). Lo tiras cuando quieras en lugar de uno de los normales. Solo se guarda uno.' },
  bridge: { color: '#6d4c41', label: '🌉', name: 'Puente colgante', help: 'Cruzas el puente o vas por el camino de abajo. El puente puede romperse (35 %): caes al río y pierdes lo que te quedaba por andar. Roto, todos van por abajo.' },
  plank: { color: '#bc9a6c', label: '', name: 'Puente', help: 'Tablas del puente.' },
  gate: { color: '#5d4037', label: '🚧', name: 'Cancela del cortijo', help: 'Al llegar, un dado: el primer intento necesita un 2 o menos, el siguiente un 3 o menos... Si se abre, sigues andando y queda abierta para todos; si no, pierdes lo que te quedaba.' },
  chests: { color: '#c79a3b', label: '🧰', name: 'Cofres del naufragio', help: 'Si caes justo aquí, eliges cofre: +5, nada o −4 (se barajan al empezar la partida y solo se abren una vez).' },
  geyser: { color: '#26a69a', label: '♨️', name: 'El géiser', help: 'Si te arriesgas: con 4-6, +10; con 1-3, −6.' },
  boulders: { color: '#616161', label: '🪨', name: 'Rocas rodando', help: 'Si caes justo aquí, cae la roca (solo una vez por partida): todos los que estén en su camino bajan corriendo y se juntan 13 casillas más abajo.' },
};

/** Texto de la casilla en el tablero (con su numero si lo lleva). */
export function tileLabel(tile: IslTile): string {
  if (tile.kind === 'forward') {
    return `+${tile.value}`;
  }

  if (tile.kind === 'back') {
    return `−${tile.value}`;
  }

  return TILE_STYLE[tile.kind]?.label || '';
}
