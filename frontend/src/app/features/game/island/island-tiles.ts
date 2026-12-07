import type * as ThreeModule from 'three';
import { ISLAND_SPOTS, PathSample, islandTerrain, nearestOnMain, pathDirection, terrainHeight } from './island-terrain';

/*
 * Casillas de La isla en puntos fijos del camino (lo que se sortea en cada partida es que hay en cada una).
 *
 *  - Camino principal: del muelle hasta la cabeza oeste del puente, y de la cabeza este hasta el faro (el puente no
 *    lleva casillas: se cruza). El tablero del servidor (backend/src/data/island.js) usa estas mismas casillas.
 *  - Camino de abajo: por la repisa del desfiladero, sin las piedras del agua (se cruzan saltando).
 *
 * Cada casilla es una losa cuadrada que se adapta al terreno: su malla sigue el suelo (cuestas, rampas, bordes) y va
 * un poco levantada, con un canto fino alrededor para que se vea como una losa y no como una pegatina.
 */

/** Lado de la casilla y separacion entre centros (a lo largo del camino). */
export const SLAB_SIZE = 1.6;
const SLAB_SPACING = 2.15;
/** Lo que sube la losa sobre el suelo y lo que mide su canto. */
const SLAB_LIFT = 0.07;
const SLAB_EDGE = 0.09;
/** Subdivisiones de la losa (para seguir el terreno). */
const SLAB_GRID = 6;

export interface TileSlot {
  /** Numero de la casilla: primero todas las del principal (del muelle al faro) y luego las del camino de abajo. */
  number: number;
  route: 'main' | 'detour';
  /** Punto del camino donde esta el centro (indice en `islandTerrain().main` o `.detour`). */
  at: number;
  x: number;
  y: number;
  z: number;
  /** Direccion de avance. */
  dirX: number;
  dirZ: number;
  /** Desafio que activa esta casilla por su sitio en el mapa (el resto se decide al sortear). */
  challenge?: SlotChallenge;
}

/** Desafios fijos: cada uno siempre en la misma casilla (por su sitio en el mapa). */
export type SlotChallenge = 'bridge' | 'gate' | 'chests' | 'geyser' | 'boulders' | 'gull';

/** Fondo comun de todas las casillas de desafio fijo (para que se reconozcan de un vistazo). */
const CHALLENGE_BACKGROUND = ['#8a4fd8', '#6a33b8'];
/** Fondo de las de un solo uso cuando ya se han gastado. */
const USED_BACKGROUND = ['#9e9e9e', '#757575'];

/** Distancia acumulada a lo largo de un camino (en cada punto). */
function arcLengths(path: PathSample[]): number[] {
  const lengths = [0];

  for (let index = 1; index < path.length; index += 1) {
    lengths.push(lengths[index - 1] + Math.hypot(path[index].x - path[index - 1].x, path[index].z - path[index - 1].z));
  }

  return lengths;
}

/** Indice del punto mas cercano a la distancia `s`. */
function indexAt(lengths: number[], s: number): number {
  let low = 0;
  let high = lengths.length - 1;

  while (low < high) {
    const middle = (low + high) >> 1;

    if (lengths[middle] < s) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low;
}

/** Reparte casillas entre dos distancias del camino (incluidas), lo mas cerca posible de SLAB_SPACING. */
function spread(from: number, to: number): number[] {
  const count = Math.max(1, Math.round((to - from) / SLAB_SPACING) + 1);
  return Array.from({ length: count }, (_value, index) => (count === 1 ? from : from + ((to - from) * index) / (count - 1)));
}

let cachedSlots: TileSlot[] | null = null;

export function tileSlots(): TileSlot[] {
  if (cachedSlots) {
    return cachedSlots;
  }

  const terrain = islandTerrain();
  const slots: TileSlot[] = [];
  const add = (route: 'main' | 'detour', path: PathSample[], at: number) => {
    const point = path[at];
    const direction = pathDirection(path, at);
    slots.push({ number: slots.length, route, at, x: point.x, y: point.y, z: point.z, dirX: direction.x, dirZ: direction.z });
  };

  // Principal: dos tramos (antes y despues de los puentes). Se dejan huecos junto a los puentes (2 casillas antes y
  // 1 despues) para que el paso de la casilla del puente al otro lado no sea brusco.
  const main = terrain.main;
  const mainLengths = arcLengths(main);
  const westHead = mainLengths[terrain.bridge.westIndex] - SLAB_SIZE * 0.6;
  const eastHead = mainLengths[terrain.bridge.eastIndex] + SLAB_SIZE * 0.6;
  const goal = mainLengths[mainLengths.length - 1];
  // Ninguna casilla debajo de la cancela (la de antes es la que la activa).
  const gate = nearestOnMain(ISLAND_SPOTS.gate.x, ISLAND_SPOTS.gate.z).index;
  const underGate = (s: number) => Math.abs(s - mainLengths[gate]) < SLAB_SIZE * 0.75;
  [...spread(0, westHead).slice(0, -2), ...spread(eastHead, goal).slice(1)]
    .filter((s) => !underGate(s))
    .forEach((s) => add('main', main, indexAt(mainLengths, s)));

  // Camino de abajo: desde donde ya se ha separado del principal hasta las piedras, y de las piedras al final.
  const detour = terrain.detour;
  const detourLengths = arcLengths(detour);
  const apart = (point: PathSample) => main.every((other) => Math.hypot(other.x - point.x, other.z - point.z) > SLAB_SIZE * 1.35);
  const first = detour.findIndex(apart);
  const last = detour.length - 1 - [...detour].reverse().findIndex(apart);
  const stonesFrom = detour.findIndex((point) => point.stones);
  const stonesTo = detour.length - 1 - [...detour].reverse().findIndex((point) => point.stones);
  const margin = SLAB_SIZE * 0.6;
  // Sin las dos de abajo del todo (las pegadas a las piedras del agua).
  [
    ...spread(detourLengths[first] + margin, detourLengths[stonesFrom] - margin).slice(0, -1),
    ...spread(detourLengths[stonesTo] + margin, detourLengths[last] - margin).slice(1),
  ].forEach((s) => add('detour', detour, indexAt(detourLengths, s)));

  // Casillas fijas que activan un desafio: la ultima antes de los puentes y la de antes de la cancela.
  const lastBefore = (index: number) => [...slots].reverse().find((slot) => slot.route === 'main' && slot.at < index);
  const bridgeSlot = lastBefore(terrain.bridge.westIndex);
  const gateSlot = lastBefore(gate);

  if (bridgeSlot) {
    bridgeSlot.challenge = 'bridge';
  }

  if (gateSlot) {
    gateSlot.challenge = 'gate';
  }

  // Desafios de zona: la casilla del principal mas cercana a su sitio (cofres en la cala, geiser en la caldera).
  // Las rocas, en la de justo antes de la que queda bajo la pedrera (en la curva): asi quien este en la de debajo de
  // la pedrera tambien tiene que huir. La gaviota espera en la ultima casilla (la del faro).
  const nearestFree = (x: number, z: number) =>
    slots
      .filter((slot) => slot.route === 'main' && !slot.challenge)
      .reduce((best, slot) => (Math.hypot(slot.x - x, slot.z - z) < Math.hypot(best.x - x, best.z - z) ? slot : best));
  nearestFree(ISLAND_SPOTS.wreck.x, ISLAND_SPOTS.wreck.z).challenge = 'chests';
  nearestFree(ISLAND_SPOTS.geyser.x, ISLAND_SPOTS.geyser.z).challenge = 'geyser';
  slots[nearestFree(ISLAND_SPOTS.boulders.x, ISLAND_SPOTS.boulders.z).number - 1].challenge = 'boulders';
  [...slots].reverse().find((slot) => slot.route === 'main')!.challenge = 'gull';

  cachedSlots = slots;
  return slots;
}

/** Textura de la losa neutra: blanca con un borde suave (y su numero, si se pide). */
export function slabTexture(T: typeof ThreeModule, label = ''): ThreeModule.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#e9e4d8';
  context.fillRect(0, 0, 128, 128);
  context.fillStyle = '#ffffff';
  context.beginPath();
  context.roundRect(9, 9, 110, 110, 16);
  context.fill();

  if (label) {
    context.fillStyle = 'rgba(80, 70, 60, 0.55)';
    context.font = '800 46px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(label, 64, 67);
  }

  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * Textura de una casilla de desafio fijo: fondo morado comun y el icono encima (se carga aparte y la textura se
 * actualiza al llegar). El icono mira hacia delante en el camino.
 */
export function challengeTexture(T: typeof ThreeModule, challenge: SlotChallenge, label = '', used = false): ThreeModule.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#e9e4d8';
  context.fillRect(0, 0, 256, 256);
  const gradient = context.createRadialGradient(128, 110, 20, 128, 128, 150);
  // Ya gastada (no se activa mas): fondo gris, icono apagado y una X roja encima.
  gradient.addColorStop(0, used ? USED_BACKGROUND[0] : CHALLENGE_BACKGROUND[0]);
  gradient.addColorStop(1, used ? USED_BACKGROUND[1] : CHALLENGE_BACKGROUND[1]);
  context.fillStyle = gradient;
  context.beginPath();
  context.roundRect(16, 16, 224, 224, 32);
  context.fill();
  context.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  context.lineWidth = 5;
  context.beginPath();
  context.roundRect(26, 26, 204, 204, 24);
  context.stroke();

  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  const icon = new Image();
  icon.onload = () => {
    if (used) {
      context.filter = 'grayscale(1)';
      context.globalAlpha = 0.55;
    }

    context.drawImage(icon, 34, 34, 188, 188);
    context.filter = 'none';
    context.globalAlpha = 1;

    if (used) {
      context.lineCap = 'round';
      context.strokeStyle = 'rgba(80, 0, 0, 0.45)';
      context.lineWidth = 34;
      const cross = () => {
        context.beginPath();
        context.moveTo(58, 58);
        context.lineTo(198, 198);
        context.moveTo(198, 58);
        context.lineTo(58, 198);
        context.stroke();
      };
      cross();
      context.strokeStyle = '#e53935';
      context.lineWidth = 26;
      cross();
    }

    if (label) {
      context.font = '800 34px system-ui, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.lineWidth = 6;
      context.strokeStyle = 'rgba(40, 20, 70, 0.8)';
      context.strokeText(label, 128, 214);
      context.fillStyle = '#ffffff';
      context.fillText(label, 128, 214);
    }

    texture.needsUpdate = true;
  };
  icon.src = `/island/icons/${challenge}.png`;
  return texture;
}

/** Textura de una casilla normal (las que se reparten al azar): su icono sobre la losa clara. */
export function kindTexture(T: typeof ThreeModule, kind: string, label = ''): ThreeModule.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#e9e4d8';
  context.fillRect(0, 0, 256, 256);
  context.fillStyle = '#ffffff';
  context.beginPath();
  context.roundRect(16, 16, 224, 224, 32);
  context.fill();

  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  const icon = new Image();
  icon.onload = () => {
    context.drawImage(icon, 26, 26, 204, 204);

    if (label) {
      context.font = '800 34px system-ui, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.lineWidth = 6;
      context.strokeStyle = 'rgba(40, 30, 20, 0.7)';
      context.strokeText(label, 128, 220);
      context.fillStyle = '#ffffff';
      context.fillText(label, 128, 220);
    }

    texture.needsUpdate = true;
  };
  // Mientras no haya dibujo para una casilla nueva, su emoji.
  icon.onerror = () => {
    context.font = '150px system-ui, "Segoe UI Emoji", sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(FALLBACK_ICONS[kind] || '❔', 128, 136);
    texture.needsUpdate = true;
  };
  icon.src = `/island/icons/${kind}.png`;
  return texture;
}

/** Emoji de las casillas que aun no tienen dibujo en /island/icons. */
const FALLBACK_ICONS: Record<string, string> = { zipline: '🚡', monkey: '🐒', magnet: '🧲', fortune: '🍀', dice: '🎲', evil: '😈' };

/**
 * Malla de una losa: rejilla que sigue el terreno (y el camino, que va un pelo por encima del suelo), levantada
 * SLAB_LIFT, con un canto alrededor que baja hasta el suelo. Grupo 0 = cara de arriba, grupo 1 = canto.
 */
export function slabGeometry(T: typeof ThreeModule, slot: TileSlot): ThreeModule.BufferGeometry {
  const terrain = islandTerrain();
  const path = slot.route === 'main' ? terrain.main : terrain.detour;
  const half = SLAB_SIZE / 2;
  const rightX = -slot.dirZ;
  const rightZ = slot.dirX;
  const size = SLAB_GRID + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const heightAt = (x: number, z: number, along: number) => {
    // El camino es plano de lado a lado: su altura en ese tramo (o el suelo, si esta mas alto).
    const sample = path[Math.min(path.length - 1, Math.max(0, slot.at + Math.round(along / 0.25)))];
    return Math.max(terrainHeight(x, z) + 0.02, sample.y + 0.03);
  };

  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const along = -half + (row / SLAB_GRID) * SLAB_SIZE;
      const side = -half + (column / SLAB_GRID) * SLAB_SIZE;
      const x = slot.x + slot.dirX * along + rightX * side;
      const z = slot.z + slot.dirZ * along + rightZ * side;
      positions.push(x, heightAt(x, z, along) + SLAB_LIFT, z);
      uvs.push(column / SLAB_GRID, row / SLAB_GRID);

      if (row < SLAB_GRID && column < SLAB_GRID) {
        const a = row * size + column;
        indices.push(a, a + 1, a + size, a + 1, a + size + 1, a + size);
      }
    }
  }

  const topCount = indices.length;
  // Canto: recorre el borde de la rejilla y baja cada punto SLAB_EDGE + SLAB_LIFT.
  const border: number[] = [];

  for (let column = 0; column < SLAB_GRID; column += 1) border.push(column);
  for (let row = 0; row < SLAB_GRID; row += 1) border.push(row * size + SLAB_GRID);
  for (let column = SLAB_GRID; column > 0; column -= 1) border.push(SLAB_GRID * size + column);
  for (let row = SLAB_GRID; row > 0; row -= 1) border.push(row * size);

  const base = positions.length / 3;

  border.forEach((vertex) => {
    const x = positions[vertex * 3];
    const y = positions[vertex * 3 + 1];
    const z = positions[vertex * 3 + 2];
    positions.push(x, y, z, x, y - SLAB_LIFT - SLAB_EDGE, z);
    uvs.push(0, 0, 0, 0);
  });

  border.forEach((_vertex, index) => {
    const a = base + index * 2;
    const b = base + ((index + 1) % border.length) * 2;
    indices.push(a, a + 1, b, b, a + 1, b + 1);
  });

  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.addGroup(0, topCount, 0);
  geometry.addGroup(topCount, indices.length - topCount, 1);
  geometry.computeVertexNormals();
  return geometry;
}
