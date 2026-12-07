/*
 * La isla: tablero en espiral alrededor de una isla que sube hasta el faro de la cima.
 *
 * Las mismas casillas que el mapa (frontend: island-tiles.ts). Camino principal de MAIN_LENGTH casillas (0 = muelle
 * de salida, la ultima = el faro). En el puente colgante se elige cruzarlo o ir por el camino de abajo
 * (DETOUR_LENGTH casillas mas, que vuelven al principal pasado el rio); si el puente se rompe, desde entonces todos
 * van por abajo. Los desafios van siempre en su sitio del mapa; cada partida reparte al azar el resto de casillas.
 */

const MAIN_LENGTH = 77;
const GOAL = MAIN_LENGTH - 1;
const BRIDGE = 34;
// Al otro lado del puente.
const BRIDGE_EXIT = 35;
const DETOUR_LENGTH = 14;
const DETOUR_START = MAIN_LENGTH;
// Quien cae al rio sale a la orilla en la casilla del camino de abajo de despues de las piedras.
const FALL_LANDING = DETOUR_START + 6;
// Tirolina: en el camino de abajo, justo antes de las piedras del rio (la sexta casilla despues del puente). Sube
// hasta el otro lado del puente: 9 casillas mas adelante sin subir otra vez la cuesta.
const ZIPLINE = DETOUR_START + 5;
const ZIPLINE_TARGET = BRIDGE_EXIT;
// Casillas dado (te dan un dado especial): cuantas hay y separacion minima entre ellas (5 casillas en medio).
const DICE_TILES = 6;
const DICE_GAP = 6;
// Casilla de maldad: siempre hay una (y solo una) por partida; no cuenta para el 35 %. Va en el camino principal,
// a partir de esta casilla (para que pille a todos con algo de recorrido).
const EVIL_FROM = 12;

// Desafios fijos (cada uno en su sitio del mapa).
const CHALLENGES = {
  chests: 15,
  gate: 41,
  geyser: 52,
  boulders: 65,
};

/*
 * Casillas de eventos: las fijas del mapa (muelle, cofres, puente, cancela, geiser, rocas y faro), siempre en el mismo
 * sitio. Casillas especiales: las que se reparten al azar en cada partida y te hacen avanzar, retroceder o algo parecido.
 */

// Parte del tablero (todas las casillas, las de abajo incluidas) que son casillas especiales; el resto quedan en blanco.
const SPECIAL_SHARE = 0.35;

// Tipos de casillas especiales que se reparten al azar y su peso (el atajo va aparte: hay uno por partida y cuenta
// dentro del 35 %).
const SPECIAL_WEIGHTS = [
  ['forward', 12],
  ['back', 8],
  ['duel', 8],
  ['versus', 5],
  ['lucky', 10],
  ['unlucky', 8],
  ['whirl', 5],
  ['swap', 4],
  ['bar', 4],
  ['monkey', 5],
  ['magnet', 5],
  ['fortune', 6],
];

// Casillas que mueven al jugador por si solas: no van dos seguidas (evita idas y vueltas raras).
const MOVING_KINDS = ['forward', 'back', 'whirl', 'evil'];

function pick(weights) {
  const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = Math.random() * total;

  for (const [kind, weight] of weights) {
    roll -= weight;

    if (roll < 0) {
      return kind;
    }
  }

  return weights[0][0];
}

function randomInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function tile(index, kind, extra = {}) {
  return { index, kind, value: null, target: null, next: null, prev: null, progress: index, detour: false, ...extra };
}

/** Valor de las casillas que lo llevan (+4/+5/+6 y -4). */
function withValue(entry) {
  if (entry.kind === 'forward') {
    entry.value = randomInt(4, 6);
  } else if (entry.kind === 'back') {
    entry.value = 4;
  }

  return entry;
}

function buildBoard() {
  const tiles = [];

  for (let index = 0; index < MAIN_LENGTH; index += 1) {
    tiles.push(tile(index, 'blank'));
  }

  tiles[0].kind = 'start';
  tiles[GOAL].kind = 'goal';
  tiles[BRIDGE].kind = 'bridge';

  for (const [kind, index] of Object.entries(CHALLENGES)) {
    tiles[index].kind = kind;
  }

  const fixed = new Set(tiles.filter((entry) => entry.kind !== 'blank').map((entry) => entry.index));

  // Atajo escondido: solo si se cae justo en el; lleva 8 casillas mas adelante sin saltarse ningun desafio.
  const challengeAt = tiles.filter((entry) => !['blank', 'start'].includes(entry.kind)).map((entry) => entry.index);
  const shortcutOptions = [];

  for (let index = BRIDGE_EXIT + 2; index <= GOAL - 12; index += 1) {
    const target = index + 8;
    const clear = !fixed.has(index) && !fixed.has(target) && !challengeAt.some((at) => at > index && at <= target);

    if (clear) {
      shortcutOptions.push(index);
    }
  }

  if (shortcutOptions.length) {
    const at = shortcutOptions[randomInt(0, shortcutOptions.length - 1)];
    tiles[at].kind = 'shortcut';
    tiles[at].target = at + 8;
    fixed.add(at);
    fixed.add(at + 8);
  }

  for (let index = 0; index < MAIN_LENGTH; index += 1) {
    tiles[index].next = index < GOAL ? index + 1 : null;
    tiles[index].prev = index > 0 ? index - 1 : null;
  }

  // Desvio de abajo: sale del puente y vuelve al camino pasado el rio.
  for (let step = 0; step < DETOUR_LENGTH; step += 1) {
    const index = MAIN_LENGTH + step;
    const entry = tile(index, 'blank');
    entry.detour = true;
    entry.progress = BRIDGE + ((step + 1) / (DETOUR_LENGTH + 1)) * (BRIDGE_EXIT - BRIDGE);
    entry.prev = step === 0 ? BRIDGE : index - 1;
    entry.next = step === DETOUR_LENGTH - 1 ? BRIDGE_EXIT : index + 1;
    tiles.push(entry);
  }

  tiles[ZIPLINE].kind = 'zipline';
  tiles[ZIPLINE].target = ZIPLINE_TARGET;
  placeDiceTiles(tiles, fixed);
  placeEvil(tiles, fixed);
  placeSpecials(tiles, fixed);
  return tiles;
}

/** Casilla de maldad: una en el camino principal (libre, desde EVIL_FROM y sin una casilla dado al lado). */
function placeEvil(tiles, fixed) {
  const free = specialSpots(tiles, fixed).main.filter(
    (index) => index >= EVIL_FROM && tiles[index].kind === 'blank' && ![index - 1, index + 1].some((other) => tiles[other] && tiles[other].kind === 'dice'),
  );

  if (free.length) {
    tiles[free[randomInt(0, free.length - 1)]].kind = 'evil';
  }
}

/** Donde puede ir una casilla especial: no en las 3 primeras (la 1, la 2 y la 3 siempre son neutras), ni en una fija, ni justo despues de una casilla de eventos. */
function specialSpots(tiles, fixed) {
  const main = [];
  const detour = [];

  for (const entry of tiles) {
    if (entry.detour) {
      // Las de los extremos del camino de abajo se quedan en blanco (al bajar del puente y al volver al principal).
      if (entry.index !== DETOUR_START && entry.index !== DETOUR_START + DETOUR_LENGTH - 1) {
        detour.push(entry.index);
      }

      continue;
    }

    const afterEvent = entry.index > 1 && fixed.has(entry.index - 1) && tiles[entry.index - 1].kind !== 'blank';

    // Al bajar del puente se aterriza en una blanca (cruzarlo ya es la jugada).
    if (!fixed.has(entry.index) && entry.index > 3 && !afterEvent && entry.index !== BRIDGE_EXIT) {
      main.push(entry.index);
    }
  }

  return { main, detour };
}

/**
 * Reparte las casillas especiales: el SPECIAL_SHARE (35 %) de todo el tablero, con al menos una de cada tipo (esas van
 * en el camino principal, que es por donde pasa todo el mundo) y el resto al azar segun SPECIAL_WEIGHTS.
 *
 * OJO si en el futuro se anaden muchos tipos: si hay mas tipos que casillas especiales (o que sitios libres en el
 * camino principal), ahora mismo simplemente no salen todos (se cogen los primeros de una lista barajada). Habria que
 * decidir entonces que hacer (subir el porcentaje, dar prioridad a algunos tipos...).
 */
function placeSpecials(tiles, fixed) {
  const spots = specialSpots(tiles, fixed);
  // El atajo y la tirolina ya son casillas especiales (cuentan dentro del 35 %); las casillas dado no cuentan.
  const alreadySpecial = tiles.filter((entry) => ['shortcut', 'zipline'].includes(entry.kind)).length;
  const wanted = Math.round(tiles.length * SPECIAL_SHARE) - alreadySpecial;
  const count = Math.max(0, Math.min(wanted, spots.main.length + spots.detour.length));
  // Uno de cada tipo (barajados, por si no caben todos) y el resto por pesos.
  const guaranteed = shuffle(SPECIAL_WEIGHTS.map(([kind]) => kind)).slice(0, Math.min(count, spots.main.length));
  const extra = Array.from({ length: count - guaranteed.length }, () => pick(SPECIAL_WEIGHTS));
  const mainFree = shuffle([...spots.main]);
  const anyFree = () => shuffle([...mainFree, ...spots.detour.filter((index) => tiles[index].kind === 'blank')]);

  /** Vecinos en el camino (antes y despues), para no poner dos casillas que mueven seguidas. */
  const neighbours = (index) => [tiles[index].prev, tiles[index].next].filter((other) => other !== null && other !== undefined);
  const fits = (index, kind) => !MOVING_KINDS.includes(kind) || !neighbours(index).some((other) => MOVING_KINDS.includes(tiles[other].kind));

  const place = (kind, candidates) => {
    const free = candidates.filter((index) => tiles[index].kind === 'blank');
    // Si no hay ningun sitio que cumpla lo de no ir seguidas, va donde se pueda.
    const index = free.find((candidate) => fits(candidate, kind)) ?? free[0];

    if (index === undefined) {
      return;
    }

    tiles[index].kind = kind;
    withValue(tiles[index]);
    mainFree.splice(mainFree.indexOf(index), mainFree.includes(index) ? 1 : 0);
  };

  guaranteed.forEach((kind) => place(kind, mainFree));
  extra.forEach((kind) => place(kind, anyFree()));
}

/**
 * Casillas dado: DICE_TILES en el camino principal, al azar, con al menos 5 casillas en medio entre una y otra. No
 * cuentan para el 35 % de casillas especiales. Si no caben todas con esa separacion, se ponen las que quepan.
 */
function placeDiceTiles(tiles, fixed) {
  const spots = specialSpots(tiles, fixed).main;
  let best = [];

  for (let attempt = 0; attempt < 40 && best.length < DICE_TILES; attempt += 1) {
    const chosen = [];

    for (const index of shuffle([...spots])) {
      if (chosen.length < DICE_TILES && chosen.every((other) => Math.abs(other - index) >= DICE_GAP)) {
        chosen.push(index);
      }
    }

    if (chosen.length > best.length) {
      best = chosen;
    }
  }

  best.forEach((index) => (tiles[index].kind = 'dice'));
}

function shuffle(list) {
  for (let index = list.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [list[index], list[other]] = [list[other], list[index]];
  }

  return list;
}

module.exports = {
  MAIN_LENGTH,
  GOAL,
  BRIDGE,
  BRIDGE_EXIT,
  DETOUR_LENGTH,
  DETOUR_START,
  DETOUR_END: DETOUR_START + DETOUR_LENGTH - 1,
  FALL_LANDING,
  ZIPLINE,
  CHALLENGES,
  buildBoard,
};
