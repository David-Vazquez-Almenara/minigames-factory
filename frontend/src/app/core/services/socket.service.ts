import { Injectable, NgZone, inject, signal } from '@angular/core';
import { io, Socket } from 'socket.io-client';
import { environment } from '../../../environments/environment';

interface ServerReadyPayload {
  socketId: string;
  message: string;
  minigames?: MinigameInfo[];
}

/** Tipo de partida: la ruleta de minijuegos o un juego propio completo. */
export type GameMode = 'minigames' | 'impostor' | 'bingo' | 'monopoly' | 'island';

/* ------------------------------- La isla -------------------------------- */

export type IslTileKind =
  | 'start'
  | 'goal'
  | 'blank'
  | 'forward'
  | 'back'
  | 'duel'
  | 'versus'
  | 'lucky'
  | 'unlucky'
  | 'whirl'
  | 'swap'
  | 'bar'
  | 'shortcut'
  | 'bridge'
  | 'plank'
  | 'gate'
  | 'chests'
  | 'geyser'
  | 'boulders'
  // Tirolina (fija, en el camino de abajo), mono ladron, iman, dado de la fortuna y casilla dado.
  | 'zipline'
  | 'monkey'
  | 'magnet'
  | 'fortune'
  | 'dice'
  // Casilla de maldad: evento malvado al azar para todos (con cinematica).
  | 'evil';

/** Dados especiales (se tiran en lugar de uno de los normales). */
export type IslSpecialDie = 'alto' | 'lento' | 'doce' | 'todo' | 'espejo' | 'elegir' | 'pirata' | 'ladron';

export interface IslTile {
  index: number;
  kind: IslTileKind;
  /** +4/+5/+6 o -4. */
  value: number | null;
  /** Atajo: casilla a la que lleva. */
  target: number | null;
  next: number | null;
  prev: number | null;
  /** Lo lejos que esta del muelle (las del desvio, entre el puente y la salida del rio). */
  progress: number;
  /** Camino de abajo (al caer del puente). */
  detour: boolean;
}

export interface IslPlayer {
  playerId: string;
  position: number;
  /** Dados de la proxima tirada segun el ultimo minijuego (1 o 2). */
  diceNext: number;
  bonusDice: number;
  singleNext: boolean;
  skipNext: boolean;
  shield: boolean;
  /** Dados especiales guardados (se pueden tener varios; se tiran de uno en uno). */
  specialDice?: IslSpecialDie[];
}

export interface IslMove {
  seq: number;
  playerId: string;
  path: number[];
  kind: 'walk' | 'run' | 'back' | 'fly' | 'jump' | 'fall' | 'zip' | 'magnet' | 'blast';
  startsAt: number;
  stepMs: number;
  /** Pasos de la tirada que gasta (los andados con los dados; el contador de arriba los resta). */
  dice?: number;
  /** Pasos de la tirada ya gastados en el turno antes de este movimiento. */
  before?: number;
  /** Pasos del principio que no gastan (bajar del puente). */
  free?: number;
}

export interface IslRoll {
  seq: number;
  dice: number[];
  /** Dados normales; los de despues son los de dobles (salen uno a uno). */
  base: number;
  chained: number;
  at: number;
  /** Tirada con dado especial: cual y en que posicion de `dice` va. */
  special?: { kind: IslSpecialDie; index: number };
  /** Crack bursatil: lo que se anda de verdad (la suma dividida entre 2, redondeando hacia arriba). */
  halved?: number;
}

export interface IslChoice {
  kind: 'duel' | 'bridge' | 'chests' | 'geyser';
  options: Array<string | number>;
  deadline: number | null;
  picked: string | number | null;
  /** duel: rival; bridge: 'safe' | 'broken' | 'detour'; chests: contenido de los 3; geyser: dado. */
  result: unknown;
}

export type IslShowKind =
  | 'bridge'
  | 'gate'
  | 'chests'
  | 'geyser'
  | 'boulders'
  | 'gull'
  | 'forward'
  | 'back'
  | 'whirl'
  | 'shortcut'
  | 'lucky'
  | 'unlucky'
  | 'duel'
  | 'versus'
  | 'swap'
  | 'bar';

/**
 * Animacion de un evento (la misma que se preparo con bots, ahora con los jugadores): empieza en `at` y dura `ms`.
 * Mientras dura, los de `cast` no se ven como ficha (los hace la animacion) y ya estan en su casilla de llegada.
 */
export interface IslShow {
  seq: number;
  kind: IslShowKind;
  at: number;
  ms: number;
  /** Casilla donde pasa. */
  tile: number;
  /** Jugadores por papel (0 = el del turno; null = ese papel no sale). */
  cast: Array<string | null>;
  variant?: string;
  path?: number[];
  spot?: number;
  stops?: Array<number | null>;
  /** Rocas: casilla de donde sale corriendo cada uno (en el orden de cast). */
  from?: Array<number | null>;
}

export interface IslTurn {
  seq: number;
  playerId: string;
  stage: 'roll' | 'skip' | 'rolled' | 'gull-roll' | 'gull' | 'moving' | 'effect' | 'choice' | 'banner' | 'swap' | 'gate' | 'minigame' | 'done' | 'finished';
  deadline: number | null;
  diceCount: number;
  roll: IslRoll | null;
  moves: IslMove[];
  choice: IslChoice | null;
  /** Desafio final: dados del jugador (count: 1 la primera vez) contra los 2 de la gaviota; null hasta que tira. */
  gull: { count: number; first: boolean; mine: number[] | null; dice: number[] | null; at: number | null; win: boolean | null; deadline?: number | null } | null;
  /**
   * Intento de abrir la cancela: un dado (die) que debe ser target o menos. Mientras el jugador no lo tira (etapa
   * 'gate'), die, open y at van a null y deadline es cuando se tira solo.
   */
  gate: { die: number | null; target: number; open: boolean | null; at: number | null; deadline?: number | null } | null;
  /** Animacion de un evento con los jugadores de verdad (puente, cancela, geiser, cofres, rocas, gaviota y casillas). */
  show?: IslShow | null;
  /** Dado de caras de los rivales: cangrejo, mono ladron o iman. */
  swap: { kind?: 'swap' | 'monkey' | 'magnet'; targetId: string; candidates: string[]; at: number; spinMs: number } | null;
  rock: { at: number; from: number } | null;
  /** Contador de pasos de la tirada: total, cuando empieza a andar y pasos ya gastados (la cancela cuenta 1). */
  counter?: { total: number; at: number; spent: number; used: number } | null;
  /** Animacion del mono (roba `die` a target y se lo da a playerId) o del iman (atrae a target). */
  anim?: { kind: 'monkey' | 'magnet'; at: number; playerId: string; targetId: string; die?: IslSpecialDie; stolen?: boolean } | null;
  /** Dado verde de la fortuna. */
  fortune?: { value: number; at: number } | null;
  /** Dado especial que le acaban de dar (casilla dado). */
  gift?: { kind: IslSpecialDie; at: number } | null;
  /** Cinematica de la casilla de maldad: bombardeo (pierde los dados especiales) o crack bursatil. */
  cinematic?: { kind: 'bombing'; at: number; lostDice?: IslSpecialDie[] } | { kind: 'crash'; at: number } | null;
}

export interface IslFx {
  seq: number;
  playerId: string;
  text: string;
  tone: 'up' | 'down' | 'info';
  at: number;
}

export interface IslandPublicState {
  tiles: IslTile[];
  gateOpen: boolean;
  /** El puente se ha roto: desde entonces todos van por el camino de abajo. */
  bridgeBroken?: boolean;
  /** Los cofres solo se abren una vez por partida. */
  chestsUsed?: boolean;
  /** La roca ya ha caido (solo cae una vez por partida). */
  rockUsed?: boolean;
  /** Crack bursatil: hasta que ronda (incluida) los dados dividen y los efectos negativos se duplican. */
  marketCrash?: { untilRound: number; at: number } | null;
  order: string[];
  stage: 'order' | 'order-show' | 'turns' | 'round-end' | 'pick' | 'minigame' | 'result' | 'finished';
  stageEndsAt: number | null;
  round: number;
  players: IslPlayer[];
  orderRolls: Array<{ playerId: string; dice: number[]; at: number; seq: number }>;
  turn: IslTurn | null;
  fx: IslFx[];
  pick: { pickerId: string; gap: number; options: MinigameInfo[] } | null;
  lastMinigame: {
    kind: 'round' | 'duel' | 'versus';
    title: string;
    ranking: Array<{ playerId: string; score: number | null }>;
    oneDie?: string[];
    winnerId?: string | null;
    soloId?: string;
    /** Dado especial que se ha llevado cada uno al acabar el minijuego (a veces, todos). */
    gifts?: Array<{ playerId: string; kind: IslSpecialDie }> | null;
  } | null;
  winnerId: string | null;
  results: Array<{ playerId: string; playerName: string; position: number; tile: number; points: number }> | null;
  goal: number;
  gateTarget: number;
  farBehind: number;
}

export type EspCellKind =
  | 'go'
  | 'jail'
  | 'parking'
  | 'goToJail'
  | 'property'
  | 'station'
  | 'utility'
  | 'chance'
  | 'community'
  | 'incomeTax'
  | 'luxuryTax';

export interface EspCell {
  index: number;
  kind: EspCellKind;
  side: number;
  city?: string;
  name: string;
  subtitle?: string;
  group?: string;
  color?: string;
  price?: number;
  /** Alquiler sin casas, con 1-4 casas y con hotel. */
  rents?: number[];
  houseCost?: number;
  amount?: number;
  buildingId?: string;
  model?: string;
  image?: string;
  utility?: 'electric' | 'water';
  ownerId: string | null;
  /** 0-4 casas, 5 = hotel. */
  houses: number;
  /** Hipotecada: no cobra alquiler. */
  mortgaged: boolean;
}

/** Una parte de un trato: calles, dinero y cartas de "sal de la carcel". */
export interface EspTradeSide {
  cells: number[];
  money: number;
  jailCards: number;
}

export interface EspTrade {
  seq: number;
  fromId: string;
  toId: string;
  /** Lo que da el que propone. */
  give: EspTradeSide;
  /** Lo que pide a cambio. */
  get: EspTradeSide;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled' | 'expired' | 'failed';
  deadline: number | null;
}

export interface EspPlayer {
  playerId: string;
  money: number;
  position: number;
  inJail: boolean;
  jailTurns: number;
  jailCards: number;
  bankrupt: boolean;
}

export interface EspMove {
  seq: number;
  playerId: string;
  path: number[];
  kind: 'walk' | 'run' | 'sprint' | 'back' | 'jail';
  startsAt: number;
  stepMs: number;
}

export interface EspTurn {
  seq: number;
  playerId: string;
  stage: 'roll' | 'rolled' | 'moving' | 'buy' | 'house' | 'built' | 'card' | 'debt' | 'done' | 'finished';
  deadline: number | null;
  dice: [number, number] | null;
  rolledAt: number | null;
  rollSeq: number;
  doubles: number;
  move: EspMove | null;
  offer: number | null;
  card: { seq: number; deck: 'chance' | 'community'; text: string } | null;
  /** Deuda que no le llega: tiene que vender o hipotecar antes del plazo. */
  debt: { total: number } | null;
  /** El del turno tiene abierto el menu de negociar. */
  negotiating: boolean;
  /** El del turno tiene abierto el menu de construir. Con cualquiera de los dos abierto el tiempo no corre (deadline null). */
  building: boolean;
}

export interface EspanoladaPublicState {
  sideLength: number;
  cells: EspCell[];
  order: string[];
  players: EspPlayer[];
  turn: EspTurn | null;
  trade: EspTrade | null;
  log: Array<{ seq: number; text: string; at: number }>;
  winnerId: string | null;
  results: Array<{ playerId: string; playerName: string; position: number; points: number; money: number }> | null;
  goSalary: number;
  jailFine: number;
  stationRents: number[];
}

export interface BingoPlayerState {
  playerId: string;
  /** Los 4 cartones para elegir (solo mientras se elige). */
  options: number[][] | null;
  /** 16 numeros, por filas. */
  card: number[] | null;
  marked: boolean[];
  lines: number;
  /** Numeros que puede elegir (por ganar un minijuego). */
  picks: number;
  bingo: boolean;
}

export interface BingoDraw {
  seq: number;
  kind: 'number' | 'minigame';
  number: number | null;
  /** Bolas que se ven en el bombo ('multi' es la multicolor). */
  balls: Array<number | 'multi'>;
  startsAt: number;
  revealAt: number;
  markUntil: number;
}

export interface BingoPublicState {
  stage: 'choosing' | 'drawing' | 'minigame' | 'picking' | 'finished';
  players: BingoPlayerState[];
  drawn: number[];
  draw: BingoDraw | null;
  choiceEndsAt: number | null;
  pickEndsAt: number | null;
  lastMinigame: { title: string; winnerIds: string[] } | null;
  winnerIds: string[];
  results: Array<{ playerId: string; playerName: string; lines: number; bingo: boolean; points: number }> | null;
  linePoints: number;
  winPoints: number;
  markMs: number;
}

export interface CreateRoomSettings {
  mode?: GameMode;
  rounds: number;
  enabledMinigames: string[];
  /** No mostrar las explicaciones de los minijuegos (solo el nombre un momento). */
  skipDescriptions?: boolean;
}

export interface MinigameInfo {
  id: string;
  title: string;
  description: string;
  image: string;
  accent: string;
  minPlayers: number;
}

export interface LobbyPlayer {
  id: string;
  name: string;
  avatarUrl: string;
  color: string;
  joinedAt: string;
  active: boolean;
  ready: boolean;
}

export interface LobbyState {
  code: string;
  hostId: string;
  settings: CreateRoomSettings;
  players: LobbyPlayer[];
  createdAt: string;
}

export type MatchPhase = 'countdown' | 'roulette' | 'special-round' | 'scoreboard' | 'finished' | 'bingo' | 'espanolada' | 'island';

export interface RouletteState {
  roundNumber: number;
  options: MinigameInfo[];
  winnerId: string;
  winnerIndex: number;
  spinStartsAt: number;
  spinDurationMs: number;
  landingOffset: number;
}

export interface MatchState {
  lobbyId: string;
  phase: MatchPhase;
  mode?: GameMode;
  /** Jugadores de la sala (lo mismo que en el lobby), por si el lobby no llego a esta pantalla. */
  players?: LobbyPlayer[];
  roundNumber: number;
  totalRounds: number;
  totalPlayers: number;
  hostPaused: boolean;
  hostPauseDeadline: number | null;
  countdownEndsAt: number;
  roulette: RouletteState | null;
  scoreboard: ScoreboardPayload | null;
  scoreboardRequest: ScoreboardCalculateRequest | null;
  finalStandings: ScoreboardEntry[] | null;
  specialRound: SpecialRoundPayload | null;
  /** Juego propio de Bingo (sigue existiendo mientras se juega el minijuego de la bola multicolor). */
  bingo?: BingoPublicState | null;
  /** Juego propio Españolada (el Monopoly). */
  espanolada?: EspanoladaPublicState | null;
  /** Juego propio La isla (sigue existiendo mientras se juegan sus minijuegos). */
  island?: IslandPublicState | null;
  serverTime: number;
}

export interface SpecialRoundPayload {
  roundNumber: number;
  minigameId: string;
  title: string;
  description: string;
  /** Tiempos de la intro en el reloj del servidor: titulo "Minijuego" y despues la explicacion. */
  startedAt?: number;
  introMs?: number;
  /** La sala esta en "sin descripciones": la explicacion solo muestra el nombre del minijuego. */
  skipDescription?: boolean;
  titleEndsAt?: number;
  introEndsAt?: number;
  participantIds: string[];
  hasResults: boolean;
  /** Si el host no pulsa "Ver marcador", el servidor lo abre solo en este momento. */
  autoScoreboardAt?: number | null;
  preparedByHost?: boolean;
  operations?: MathOperationPayload[];
  submittedPlayerIds?: string[];
  paintTarget?: PaintTargetPayload | null;
  paintPhase?: 'preparing' | 'drawing' | 'voting' | 'finished' | null;
  paintEndsAt?: number | null;
  paintVoteEndsAt?: number | null;
  paintSubmissions?: PaintSubmissionPayload[];
  paintVotes?: PaintVotePayload[];
  progress?: MinigameProgressPayload[];
  results?: MinigameResultPayload[];
  impostor: ImpostorPublicState | null;
  tenBut: TenButPublicState | null;
  pinturillo: PinturilloPublicState | null;
  pogo: PogoPublicState | null;
  blackjack?: BlackjackPublicState | null;
  barrels?: BarrelsPublicState | null;
  balloon?: BalloonPublicState | null;
  cups?: CupsPublicState | null;
  cars?: CarsPublicState | null;
  dance?: DancePublicState | null;
  count?: CountPublicState | null;
  duel?: DuelPublicState | null;
  stopwatch?: StopwatchPublicState | null;
  tower?: TowerPublicState | null;
  beer?: BeerPublicState | null;
  chop?: ChopPublicState | null;
  swing?: SwingPublicState | null;
  golf?: GolfPublicState | null;
  order?: OrderPublicState | null;
  bowling?: BowlingPublicState | null;
  who?: WhoPublicState | null;
  crossy?: CrossyPublicState | null;
  javelin?: JavelinPublicState | null;
  quiz?: QuizPublicState | null;
  push?: PushPublicState | null;
  russian?: RussianPublicState | null;
  bomb?: BombPublicState | null;
  cannon?: CannonPublicState | null;
  bomberman?: BombermanPublicState | null;
  snake?: SnakePublicState | null;
  race?: RacePublicState | null;
}

export interface RacePublicState {
  stage: 'racing' | 'finished';
  mapId: string;
  laps: number;
  startsAt: number;
  endsAt: number;
  /**
   * x/y/a: ultima posicion conocida (las de en directo llegan aparte); progress: recorrido valido (sin pasar del siguiente
   * punto de control); index: punto de la linea central; checkpoint: siguiente punto de control de la vuelta.
   */
  players: Array<{
    playerId: string;
    slot: number;
    x: number | null;
    y: number | null;
    a: number;
    progress: number;
    index: number | null;
    checkpoint: number;
    finishMs: number | null;
  }>;
  dnfPoints: number;
  outcome: {
    ranking: Array<{ playerId: string; playerName: string; finished: boolean; timeMs: number | null; progress: number; position: number; points: number }>;
  } | null;
}

export interface SnakePublicState {
  stage: 'playing' | 'finished';
  size: number;
  /** body: casillas [x, y] de la cabeza a la cola. */
  players: Array<{ playerId: string; body: Array<[number, number]>; dir: [number, number]; length: number; alive: boolean; deathAt: number | null; eaten: number }>;
  fruits: Array<{ id: number; x: number; y: number }>;
  startsAt: number;
  endsAt: number;
  stepMs: number;
  grow: number;
  outcome: {
    ranking: Array<{ playerId: string; playerName: string; survived: boolean; length: number; eaten: number; position: number; points: number }>;
  } | null;
}

export interface BombermanBomb {
  id: number;
  owner: string;
  x: number;
  y: number;
  radius: number;
  /** Hora de explosion (reloj del servidor). */
  explodeAt: number;
}

export interface BombermanPublicState {
  stage: 'playing' | 'finished';
  size: number;
  /** Mapa fila a fila: 'W' pared, 'C' columna, 'S' piedra, '.' suelo. */
  cells: string;
  players: Array<{ playerId: string; x: number; y: number; alive: boolean; radius: number; capacity: number; deathAt: number | null }>;
  bombs: BombermanBomb[];
  powerups: Array<{ x: number; y: number; type: 'radius' | 'bombs' }>;
  /** Ultimas explosiones procesadas por el servidor (casillas de indice y*size+x). */
  blasts: Array<{ id: number; at: number; bombIds: number[]; hit: number[]; stones: number[]; powerups: Array<{ x: number; y: number; type: 'radius' | 'bombs' }> }>;
  lastBoomAt: number;
  startsAt: number;
  endsAt: number;
  fuseMs: number;
  outcome: {
    ranking: Array<{ playerId: string; playerName: string; survived: boolean; position: number; points: number }>;
    draw: boolean;
    winnerId: string | null;
  } | null;
}

export interface BombPublicState {
  stage: 'intro' | 'passing' | 'typing' | 'boom' | 'finished';
  /** Orden del circulo. */
  order: string[];
  alive: string[];
  eliminated: Array<{ playerId: string; round: number }>;
  round: number;
  /** Turno de escritura (sube cada vez que alguien recibe la bomba y puede escribir). */
  turn: number;
  holderId: string | null;
  /** Quien la ha lanzado (null = la bomba aparece al empezar la ronda). */
  fromId: string | null;
  seedWord: string;
  /** Palabra de la que hay que encadenar (ya normalizada). */
  lastWord: string;
  chain: Array<{ word: string; playerId: string }>;
  /** Palabras ya usadas en el minijuego (normalizadas). */
  used: string[];
  orbitEndsAt: number;
  passStartsAt: number | null;
  passEndsAt: number | null;
  typingStartsAt: number | null;
  boom: { playerId: string; at: number; round: number } | null;
  nextAt: number | null;
  timings: { passMs: number; spawnMs: number; boomMs: number; minWord: number; maxWord: number };
  outcome: { ranking: Array<{ playerId: string; playerName: string; survived: boolean; words: number; position: number; points: number }> } | null;
}

export interface CannonPublicState {
  stage: 'choosing' | 'aiming' | 'firing' | 'result' | 'finished';
  cannoneerId: string;
  victims: string[];
  alive: string[];
  round: number;
  totalRounds: number;
  zones: number;
  chooseStartsAt: number | null;
  chooseEndsAt: number | null;
  aimEndsAt: number | null;
  pickedPlayerIds: string[];
  /** Zona a la que dispara (solo desde el disparo). */
  target: number | null;
  /** Donde esta cada uno (solo desde el disparo). */
  positions: Array<{ playerId: string; zone: number; auto: boolean }>;
  fireAt: number | null;
  impactAt: number | null;
  nextAt: number | null;
  history: Array<{ round: number; target: number; positions: Array<{ playerId: string; zone: number; auto: boolean }>; hit: string[] }>;
  kills: number;
  pointsPerKill: number;
  survivePoints: number;
  outcome: {
    ranking: Array<{ playerId: string; playerName: string; role: 'cannoneer' | 'victim'; kills: number; rounds: number; survived?: boolean; position: number; points: number }>;
  } | null;
}

export interface RussianPublicState {
  stage: 'walking' | 'deciding' | 'firing' | 'reload' | 'finished';
  order: string[];
  alive: string[];
  eliminated: Array<{ playerId: string; turnNumber: number }>;
  /** Balas en el tambor en esta carga (de 6 recamaras). */
  bullets: number;
  chambers: number;
  load: number;
  turnIndex: number;
  turnNumber: number;
  currentPlayerId: string | null;
  turnStartsAt: number | null;
  arriveAt: number | null;
  decideStartsAt: number | null;
  decideEndsAt: number | null;
  lastShot: { turnNumber: number; playerId: string; skipped: boolean; bang: boolean; at: number; firesAt: number } | null;
  nextAt: number | null;
  timings: { walkMs: number; pickupMs: number; skipMs: number; triggerMs: number; putdownMs: number; deadMs: number };
  outcome: { ranking: Array<{ playerId: string; playerName: string; survived: boolean; position: number; points: number }> } | null;
}

export interface QuizPublicState {
  stage: 'answering' | 'votes' | 'correct' | 'finished';
  round: number;
  totalRounds: number;
  category: string;
  difficulty: number;
  question: string;
  options: string[];
  questionAt: number | null;
  answerStartsAt: number | null;
  answerEndsAt: number | null;
  correctAt: number | null;
  nextRoundAt: number | null;
  answeredPlayerIds: string[];
  /** Que ha votado cada uno (solo cuando ya se ha revelado). */
  answers: Array<{ playerId: string; choice: number }>;
  correctIndex: number | null;
  history: Array<{ round: number; points: Array<{ playerId: string; points: number }> }>;
  outcome: { ranking: Array<{ playerId: string; playerName: string; hits: number; points: number }> } | null;
}

export interface PushPublicState {
  stage: 'aiming' | 'launching' | 'resolved' | 'finished';
  round: number;
  /** Radio de la pista entera, el de esta ronda y el de la siguiente (el anillo entre ambos se hunde). */
  fullRadius: number;
  arenaRadius: number;
  nextRadius: number;
  /** Encogimiento al empezar esta ronda (y quien cayo al agua con el anillo). */
  shrink: { from: number; to: number; at: number; fallen: string[] } | null;
  discRadius: number;
  maxSpeed: number;
  players: Array<{ playerId: string; x: number; y: number; alive: boolean; fellRound: number | null }>;
  aimStartsAt: number | null;
  aimEndsAt: number | null;
  confirmedPlayerIds: string[];
  impulses: Array<{ playerId: string; vx: number; vy: number }>;
  /** Posiciones de salida de la ronda (para simularla aunque el resultado ya haya llegado). */
  launchBodies: Array<{ playerId: string; x: number; y: number }>;
  launchAt: number | null;
  nextRoundAt: number | null;
  outcome: {
    ranking: Array<{ playerId: string; playerName: string; survived: boolean; fellRound: number | null; position: number; points: number }>;
  } | null;
}

export interface WhoRoundResult {
  round: number;
  question: string;
  votes: Array<{ voterId: string; targetId: string }>;
  tally: Array<{ playerId: string; count: number }>;
  /** Mas votados de la ronda (varios si hay empate). */
  chosen: string[];
  points: Array<{ playerId: string; points: number }>;
}

export interface WhoPublicState {
  stage: 'question' | 'voting' | 'reveal' | 'finished';
  round: number;
  totalRounds: number;
  question: string;
  questionAt: number | null;
  voteStartsAt: number | null;
  voteEndsAt: number | null;
  nextRoundAt: number | null;
  votedPlayerIds: string[];
  history: WhoRoundResult[];
  outcome: { ranking: Array<{ playerId: string; playerName: string; points: number; hits: number }> } | null;
}

export type CrossyRow =
  | { type: 'grass'; trees: number[] }
  | { type: 'road'; dir: 1 | -1; speed: number; length: number; cars: number[]; color: number }
  | { type: 'rail'; dir: 1 | -1; periodMs: number; offsetMs: number };

export interface CrossyPlayerState {
  playerId: string;
  best: number;
  row: number;
  col: number;
  dead: boolean;
  finished: boolean;
}

export interface CrossyPublicState {
  stage: 'playing' | 'finished';
  cols: number;
  finishRow: number;
  /** Longitud (en columnas) del recorrido ciclico de los coches. */
  wrap: number;
  rows: CrossyRow[];
  startsAt: number;
  endsAt: number;
  players: CrossyPlayerState[];
  outcome: {
    ranking: Array<{ playerId: string; playerName: string; rows: number; finished: boolean; dead: boolean; position: number; points: number }>;
  } | null;
}

export interface JavelinThrow {
  playerId: string;
  index: number;
  angle: number;
  power: number;
  landX: number;
  distance: number;
  at: number;
}

export interface JavelinPublicState {
  stage: 'throwing' | 'zoom' | 'finished';
  map: number;
  flagX: number;
  throwsPerPlayer: number;
  startsAt: number;
  endsAt: number;
  zoomEndsAt: number | null;
  throws: JavelinThrow[];
  outcome: {
    ranking: Array<{ playerId: string; playerName: string; distance: number | null; throws: number; position: number; points: number }>;
  } | null;
}

export interface GolfShot {
  playerId: string;
  angle: number;
  power: number;
  holed: boolean;
  distance: number;
  missed: boolean;
}

export interface GolfPublicState {
  stage: 'aiming' | 'rolling' | 'finished';
  round: number;
  totalRounds: number;
  /** Indice del mapa de la ronda (los mapas estan definidos en el cliente). */
  map: number;
  aimStartsAt: number | null;
  aimEndsAt: number | null;
  rollStartsAt: number | null;
  rollMs: number;
  nextRoundAt: number | null;
  shotPlayerIds: string[];
  history: Array<{ round: number; map: number; shots: GolfShot[] }>;
  outcome: { ranking: Array<{ playerId: string; playerName: string; total: number; holes: number; position: number; points: number }> } | null;
}

export interface OrderPublicState {
  stage: 'showing' | 'reveal' | 'finished';
  round: number;
  totalRounds: number;
  ingredientCount: number;
  /** Capas de la hamburguesa de la ronda (de abajo arriba, sin los panes). */
  recipe: number[];
  showStartsAt: number | null;
  buildStartsAt: number | null;
  buildEndsAt: number | null;
  nextRoundAt: number | null;
  reportedPlayerIds: string[];
  history: Array<{ round: number; results: Array<{ playerId: string; success: boolean; ms: number }> }>;
  outcome: { ranking: Array<{ playerId: string; playerName: string; completed: number; totalMs: number; position: number; points: number }> } | null;
}

export interface BowlingPublicState {
  stage: 'aiming' | 'rolling' | 'finished';
  aimStartsAt: number;
  aimEndsAt: number;
  thrownPlayerIds: string[];
  rollStartsAt: number | null;
  rollMs: number;
  results: Array<{ playerId: string; pins: number }>;
  outcome: { ranking: Array<{ playerId: string; playerName: string; pins: number; position: number; points: number }> } | null;
}

export interface ChopPublicState {
  stage: 'playing' | 'finished';
  startsAt: number;
  endsAt: number;
  resultsAt: number;
  reportedPlayerIds: string[];
  outcome: { ranking: Array<{ playerId: string; playerName: string; veggies: number; position: number; points: number }> } | null;
}

export interface SwingJump {
  playerId: string;
  angle: number;
  dir: 1 | -1;
  distance: number;
  flightMs: number;
}

export interface SwingPublicState {
  stage: 'walking' | 'swinging' | 'flying' | 'finished';
  order: string[];
  turnIndex: number;
  currentPlayerId: string | null;
  periodMs: number;
  walkStartsAt: number | null;
  swingStartsAt: number | null;
  swingEndsAt: number | null;
  flightStartsAt: number | null;
  nextTurnAt: number | null;
  jumps: SwingJump[];
  outcome: { ranking: Array<{ playerId: string; playerName: string; distance: number; backwards: boolean; position: number; points: number }> } | null;
}

export interface TowerPublicState {
  stage: 'playing' | 'finished';
  startsAt: number;
  endsAt: number;
  levels: Array<{ playerId: string; level: number; lost: boolean; finished: boolean }>;
  outcome: { ranking: Array<{ playerId: string; playerName: string; level: number; lost: boolean; position: number; points: number }> } | null;
}

export interface BeerThrow {
  playerId: string;
  power: number;
  distance: number;
  fell: boolean;
  gap: number;
}

export interface BeerPublicState {
  stage: 'aiming' | 'sliding' | 'result' | 'finished';
  round: number;
  totalRounds: number;
  /** Puntos que se restan al final por cada jarra tirada. */
  fallPenalty: number;
  history: Array<{ round: number; throws: BeerThrow[] }>;
  /** Metros de barra (de la linea de salida al borde). */
  length: number;
  /** Metros que recorre una jarra lanzada con la fuerza maxima. */
  reach: number;
  /** Fuerza (0-1) que deja la jarra justo en el borde: la linea roja del medidor. */
  perfectPower: number;
  aimStartsAt: number;
  aimEndsAt: number;
  thrownPlayerIds: string[];
  slideStartsAt: number | null;
  slideMs: number;
  throws: BeerThrow[];
  outcome: {
    ranking: Array<{
      playerId: string;
      playerName: string;
      /** Suma de lo que se quedo del borde en las 3 rondas (tirarla cuenta como la barra entera). */
      total: number;
      falls: number;
      rounds: Array<{ gap: number; fell: boolean; distance: number }>;
      position: number;
      points: number;
    }>;
  } | null;
}

export type CountKind = 'walk' | 'run' | 'bike' | 'moto' | 'car';

export interface CountPublicState {
  stage: 'watching' | 'answering' | 'reveal';
  /** Guion completo: cada cliente lo reproduce. `at` en ms desde watchStartsAt; lane 0-2 acera cercana, 3-5 la del fondo. */
  schedule: Array<{ id: number; at: number; kind: CountKind; lane: number | 'road-near' | 'road-far'; dir: 1 | -1; speed: number; look: number }>;
  travel: number;
  watchStartsAt: number;
  watchEndsAt: number;
  answerEndsAt: number;
  timeBannerMs: number;
  answeredPlayerIds: string[];
  outcome: {
    total: number;
    ranking: Array<{ playerId: string; playerName: string; answer: number | null; distance: number | null; position: number; points: number }>;
  } | null;
}

export interface DuelPublicState {
  stage: 'waiting' | 'result' | 'finished';
  round: number;
  totalRounds: number;
  dealerMs: number;
  roundStartsAt: number | null;
  signalAt: number | null;
  deadline: number | null;
  nextRoundAt: number | null;
  results: Array<{ playerId: string; reactionMs: number | null; foul: boolean; hit: boolean }>;
  history: Array<{ round: number; dealerMs: number; results: Array<{ playerId: string; reactionMs: number | null; foul: boolean; hit: boolean }> }>;
  outcome: { ranking: Array<{ playerId: string; playerName: string; wins: number; averageMs: number | null; position: number; points: number }> } | null;
}

export interface StopwatchPublicState {
  stage: 'running' | 'reveal' | 'finished';
  round: number;
  totalRounds: number;
  targetMs: number;
  visibleMs: number;
  maxErrorMs: number;
  startsAt: number | null;
  deadline: number | null;
  nextRoundAt: number | null;
  stoppedPlayerIds: string[];
  history: Array<{ round: number; targetMs: number; results: Array<{ playerId: string; elapsedMs: number | null; errorMs: number }> }>;
  outcome: { ranking: Array<{ playerId: string; playerName: string; totalErrorMs: number; position: number; points: number }> } | null;
}

export interface DancePublicState {
  stage: 'playing' | 'break' | 'finished';
  round: number;
  totalRounds: number;
  lengths: number[];
  timesMs: number[];
  /** Secuencias de todas las rondas (letras y, para el modo por colores, indices de la paleta). */
  sequences: Array<{ letters: string[]; colors: number[] }>;
  paletteSize: number;
  roundStartsAt: number | null;
  roundEndsAt: number | null;
  breakEndsAt: number | null;
  alive: string[];
  eliminated: Array<{ playerId: string; round: number }>;
  roundLosers: string[];
  outcome: {
    rounds: number;
    ranking: Array<{ playerId: string; playerName: string; survived: boolean; eliminatedRound: number | null; position: number; points: number }>;
  } | null;
}

export interface CupsPublicState {
  stage: 'shuffling' | 'voting' | 'closing' | 'reveal' | 'finished';
  round: number;
  totalRounds: number;
  cupCount: number;
  initialSlot: number;
  moves: Array<{ type: 'swap' | 'fake'; a: number; b: number }>;
  moveMs: number;
  placeMs: number;
  placeStartsAt: number;
  shuffleStartsAt: number;
  shuffleEndsAt: number;
  voteEndsAt: number;
  revealAt: number | null;
  nextRoundAt: number | null;
  revealedSlot: number | null;
  /** Vacio mientras se vota: los votos de los demas no se ven hasta cerrar la votacion. */
  votes: Array<{ playerId: string; slot: number }>;
  votedPlayerIds?: string[];
  scores: Array<{ playerId: string; score: number }>;
  history: Array<{ round: number; ballSlot: number; votes: Array<{ playerId: string; slot: number }>; winners: string[] }>;
  outcome: { ranking: Array<{ playerId: string; playerName: string; hits: number; points: number }> } | null;
}

export interface CarsPublicState {
  stage: 'choosing' | 'waiting' | 'passing' | 'aftermath' | 'returning' | 'finished';
  round: number;
  maxRounds: number;
  lanes: number;
  sides: Array<{ playerId: string; side: 'left' | 'right'; index: number }>;
  alive: string[];
  choices: Array<{ playerId: string; lane: number }>;
  chooseEndsAt: number | null;
  hornAt: number | null;
  passStartsAt: number | null;
  impactAt: number | null;
  driveMs: number;
  nextRoundAt: number | null;
  carLanes: number[];
  hits: string[];
  eliminated: Array<{ playerId: string; round: number }>;
  outcome: {
    rounds: number;
    ranking: Array<{ playerId: string; playerName: string; survived: boolean; eliminatedRound: number | null; position: number; points: number }>;
  } | null;
}

export interface BalloonPublicState {
  stage: 'walking' | 'pumping' | 'exploded';
  order: string[];
  round: number;
  turnIndex: number;
  turnNumber: number;
  currentPlayerId: string | null;
  air: number;
  pumpsThisTurn: number;
  minCapacity: number;
  maxCapacity: number;
  walkMs: number;
  turnStartsAt: number | null;
  turnEndsAt: number | null;
  turnToken: string | null;
  lastPump: { playerId: string; air: number; turnNumber: number; pump: number; at: number } | null;
  outcome: {
    explodedBy: string | null;
    explodedName: string;
    air: number;
    capacity: number;
    round: number;
    at: number;
    results: Array<{ playerId: string; playerName: string; points: number }>;
  } | null;
}

export interface BlackjackCard {
  id: string;
  rank?: string;
  suit?: 'S' | 'H' | 'D' | 'C';
  hidden?: boolean;
}

export type BlackjackOutcome = 'win' | 'blackjack' | 'push' | 'lose' | 'sat-out';

export interface BlackjackSeat {
  playerId: string;
  chips: number;
  bet: number;
  confirmed: boolean;
  status: 'queued' | 'betting' | 'ready' | 'sitting-out' | 'broke' | 'waiting' | 'playing' | 'blackjack' | 'stood' | 'bust';
  cards: BlackjackCard[];
  value: { total: number; soft: boolean };
  history: Array<{ hand: number; bet: number; outcome: BlackjackOutcome; delta: number; total: number; chipsAfter: number }>;
}

export interface BlackjackPublicState {
  stage: 'betting' | 'dealing' | 'player-turns' | 'group-change' | 'dealer-turn' | 'hand-summary' | 'final';
  handNumber: number;
  totalHands: number;
  minBet: number;
  startChips: number;
  tableSize: number;
  seats: string[];
  /** Mesas de hasta 4 jugadores; con mas jugadores se juega grupo a grupo. */
  groups: string[][];
  groupIndex: number;
  previousGroupIndex: number | null;
  groupChangeEndsAt: number | null;
  groupChangeMs: number;
  turnLocked: boolean;
  players: BlackjackSeat[];
  dealer: { cards: BlackjackCard[]; value: { total: number; soft: boolean }; revealed: boolean };
  dealOrder: Array<{ to: string; index: number; hidden?: boolean }>;
  dealStartedAt: number | null;
  dealInterval: number;
  betEndsAt: number | null;
  currentPlayerId: string | null;
  turnEndsAt: number | null;
  turnToken: string | null;
  summaryEndsAt: number | null;
  lastSummary: {
    hand: number;
    dealerTotal: number;
    dealerBust: boolean;
    results: Array<{ playerId: string; outcome: BlackjackOutcome; delta: number; bet: number; total: number }>;
  } | null;
  finalRanking: Array<{
    playerId: string;
    playerName: string;
    position: number;
    startChips: number;
    finalChips: number;
    net: number;
    broke: boolean;
    hands: Array<{ hand: number; outcome: BlackjackOutcome; delta: number }>;
    points: number;
  }> | null;
}

export interface BarrelRacer {
  playerId: string;
  status: 'falling' | 'stopped' | 'crushed';
  height: number | null;
  elapsedMs: number | null;
}

export interface BarrelsPublicState {
  stage: 'falling' | 'results';
  roundId: string;
  startsAt: number;
  fallMs: number;
  startHeight: number;
  exponent: number;
  racers: BarrelRacer[];
  ranking: Array<BarrelRacer & { position: number; points: number; playerName: string }> | null;
}

export interface ImpostorRoundResult {
  wordRound: number;
  reason: 'ejected' | 'tie' | 'skip' | 'no-votes';
  ejectedId: string | null;
  skipCount: number;
  tally: Array<{ playerId: string; votes: number }>;
  /** voterId es null con votos anonimos (juego propio): se pintan grises. */
  votes: Array<{ voterId: string | null; targetId: string }>;
}

export interface ImpostorOutcome {
  winner: 'innocents' | 'impostor';
  abandoned: boolean;
  reason: ImpostorRoundResult['reason'] | 'abandoned';
  ejectedId: string | null;
  ejectedWasImpostor: boolean;
  impostorId: string;
  impostorName: string;
  word: string;
  category: string;
  /** Todas las palabras que han salido (en el juego propio cambia en cada ronda de palabras). */
  words: Array<{ word: string; category: string }>;
  roundsPlayed: number;
  extraRounds: number;
  impostorPoints: number;
  /** Puntos de cada inocente si lo descubren. */
  innocentPoints: number;
  tally: ImpostorRoundResult['tally'];
  skipCount: number;
  votes: ImpostorRoundResult['votes'];
}

export interface ImpostorPublicState {
  stage: 'turns' | 'voting' | 'no-ejection' | 'reveal';
  /** Juego propio: votos anonimos y palabra nueva en cada ronda de palabras. */
  fullGame: boolean;
  /** Esta ronda de palabras estrena palabra (juego propio, cada 2 rondas): se anuncia en pantalla. */
  wordChanged: boolean;
  wordRound: number;
  maxRounds: number;
  blankVoteAllowed: boolean;
  turnOrder: string[];
  turnIndex: number;
  currentTurnPlayerId: string | null;
  completedTurnIds: string[];
  votedPlayerIds: string[];
  voteEndsAt: number | null;
  stageStartedAt: number;
  lastRoundResult: ImpostorRoundResult | null;
  outcome: ImpostorOutcome | null;
}

export interface TenButAnswerResult {
  playerId: string;
  playerName: string;
  number: number | null;
  diff: number | null;
  points: number;
  valid: boolean;
}

export interface TenButOutcome {
  secretNumber: number;
  speakerId: string;
  speakerName: string;
  answers: TenButAnswerResult[];
  validCount: number;
  invalidCount: number;
  penaltyCap: number;
  speakerPositive: number;
  speakerPenalty: number;
  speakerTotal: number;
}

export interface TenButPublicState {
  stage: 'waiting-spin' | 'spinning' | 'answering' | 'results';
  speakerId: string;
  spinDeadline: number | null;
  spinStartsAt: number | null;
  spinDurationMs: number;
  answerEndsAt: number | null;
  answeredPlayerIds: string[];
  outcome: TenButOutcome | null;
}

export interface PinturilloChatMessage {
  id: string;
  at: number;
  kind: 'chat' | 'correct' | 'system' | 'guessed-chat';
  playerId?: string;
  text?: string;
  points?: number;
  order?: number;
}

export interface PinturilloOutcome {
  word: string;
  category: string;
  drawerId: string;
  drawerName: string;
  drawerLeft: boolean;
  guesses: Array<{ playerId: string; order: number; points: number; at: number }>;
  correctCount: number;
  guesserCount: number;
  drawerPoints: number;
  penaltyCap: number;
  finalFrame: string | null;
}

export interface PinturilloPublicState {
  stage: 'drawing' | 'results';
  drawerId: string;
  startsAt: number;
  endsAt: number;
  hint: string[];
  guessedPlayerIds: string[];
  chat: PinturilloChatMessage[];
  outcome: PinturilloOutcome | null;
}

export interface PogoRacer {
  playerId: string;
  progress: number;
  jumps: number;
  perfects: number;
  misses: number;
  finishedAt: number | null;
}

export interface PogoPublicState {
  stage: 'racing' | 'results';
  goal: number;
  raceStartsAt: number;
  raceEndsAt: number;
  racers: PogoRacer[];
  outcome: {
    ranking: Array<{
      playerId: string;
      playerName: string;
      position: number;
      progress: number;
      finished: boolean;
      timeMs: number | null;
      jumps: number;
      perfects: number;
      points: number;
    }>;
  } | null;
}

export interface PrivateMatchState {  lobbyId: string;
  roundKey: string | null;
  minigameId: string | null;
  impostor: { role: 'impostor'; category: string } | { role: 'innocent'; word: string } | null;
  tenBut:
    | { role: 'speaker'; secretNumber?: number; landingOffset?: number; submittedAnswer?: null }
    | { role: 'guesser'; submittedAnswer: number | null }
    | null;
  pinturillo?: { role: 'drawer'; word: string; category: string } | { role: 'guesser' } | null;
  /** Patata caliente: solo quien tiene la bomba recibe cuando explota (reloj del servidor). */
  bomb?: { turn: number; explodeAt: number } | null;
  /** Canon: zonas elegidas por los de abajo (el canonero no las recibe). */
  cannon?: { round: number; picks: Array<{ playerId: string; zone: number }> } | null;
}

export interface PaintTargetPayload {
  id: string;
  label: string;
}

export interface PaintSubmissionPayload {
  playerId: string;
  playerName: string;
  imageDataUrl: string;
  submittedAt: number;
}

export interface PaintVotePayload {
  voterPlayerId: string;
  targetPlayerId: string;
}

export interface MathOperationPayload {
  id: string;
  prompt: string;
  answer?: number;
}

export interface MinigameResultPayload {
  playerId: string;
  playerName: string;
  correctCount: number;
  answeredCount?: number;
  votesReceived?: number;
  points?: number;
  finishedAt: number | null;
  submitted: boolean;
}

export interface MinigameProgressPayload {
  playerId: string;
  playerName: string;
  correctCount: number;
  answeredCount: number;
  completed: boolean;
  finishedAt: number | null;
}

export interface ScoreboardEntry {
  playerId: string;
  playerName: string;
  score: number;
  roundPoints?: number;
  position: number;
  minigameCorrectCount?: number;
  minigameAnsweredCount?: number;
  minigameVoteCount?: number;
}

export interface ScoreboardPayload {
  lobbyId: string;
  roundNumber: number;
  scores: ScoreboardEntry[];
  previousScores?: ScoreboardEntry[];
}

export interface ScoreboardCalculateRequest {
  lobbyId: string;
  roundNumber: number;
  source?: 'minigame';
  results?: MinigameResultPayload[];
  previousScores?: ScoreboardEntry[];
}

export interface RoomResponse {
  ok: boolean;
  reason?: string;
  lobby?: LobbyState;
  match?: MatchState | null;
  privateState?: PrivateMatchState;
  answer?: number;
}

const PLAYER_ID_KEY = 'quien-soy-online-player-id';
const PLAYER_SECRET_KEY = 'quien-soy-online-player-secret';
const HOST_ROOM_KEY = 'quien-soy-online-host-room';
const HOST_ID_KEY = 'quien-soy-online-host-id';
const BANNED_PLAYERS_KEY = 'quien-soy-online-banned-players';
const HOST_RECONNECT_LOBBY_KEY = 'quien-soy-online-host-reconnect-lobby';
const HOST_RECONNECT_CONFIG_KEY = 'quien-soy-online-host-reconnect-config';
const HEARTBEAT_INTERVAL_MS = 5000;
/**
 * Mensajes muy frecuentes de los minijuegos en directo (posiciones de los demas): se atienden fuera de Angular para que
 * no repasen toda la pantalla cada vez que llegan y no le quiten tiempo a los controles de este jugador. Solo guardan
 * datos en signals que lee el bucle de dibujo.
 */
const HOT_EVENTS = new Set(['match:race-pos', 'match:sn-move', 'match:bm-move']);

@Injectable({ providedIn: 'root' })
export class SocketService {
  private readonly zone = inject(NgZone);
  private socket?: Socket;
  private heartbeatTimer?: ReturnType<typeof setInterval>;

  readonly connected = signal(false);
  readonly serverMessage = signal('Backend pendiente de conexion');
  readonly minigameCatalog = signal<MinigameInfo[]>([]);
  readonly lobby = signal<LobbyState | null>(null);
  readonly match = signal<MatchState | null>(null);
  readonly privateState = signal<PrivateMatchState | null>(null);
  readonly clockOffset = signal(0);
  readonly scoreboard = signal<ScoreboardPayload | null>(null);
  readonly scoreboardCalculateRequest = signal<ScoreboardCalculateRequest | null>(null);
  readonly hostPauseDeadline = signal<number | null>(null);
  readonly kickedFromRoom = signal<string | null>(null);
  readonly closedRoomMessage = signal<string | null>(null);
  readonly returnedToLobby = signal<LobbyState | null>(null);
  /** Ultimo fotograma recibido del dibujante de Pinturillo (fuera del estado para no inflarlo). */
  readonly pinturilloFrame = signal<string | null>(null);
  /** Ultimo salto recibido en la carrera de pogo, para animar al jugador correspondiente. */
  readonly lastPogoJump = signal<{ playerId: string; gain: number; at: number } | null>(null);
  /** Cruza la carretera: ultima posicion conocida de cada gallina (llega aparte del estado, cada ~500 ms). */
  readonly crossyPositions = signal<Record<string, Omit<CrossyPlayerState, 'playerId'> & { at: number }>>({});
  /** Carrera: ultimas posiciones recibidas de cada coche (con su hora local de llegada, para interpolar). */
  readonly raceSamples = signal<Record<string, Array<{ x: number; y: number; a: number; p: number; i: number; at: number }>>>({});
  /** Snake: cada casilla nueva de la cabeza de los demas, en orden (se consumen en el componente). */
  readonly snakeMoves = signal<Array<{ playerId: string; x: number; y: number; s: number; at: number }>>([]);
  /** Bomberman: ultima casilla de cada jugador (llega aparte del estado, en cuanto cambia). */
  readonly bombermanMoves = signal<Record<string, { x: number; y: number; s: number; at: number }>>({});
  /** Cuando el host ya esta en el lobby: momento (reloj local) en que el resto vuelve tambien. */
  readonly lobbyReturnAt = signal<number | null>(null);
  /** Ida y vuelta mas rapida medida con el servidor (el reloj comun sale de esa medida, la mas precisa). */
  private bestClockRtt = Infinity;
  private clockSyncTimer?: ReturnType<typeof setInterval>;
  readonly playerId = this.getOrCreateStoredId(PLAYER_ID_KEY);
  private readonly playerSecret = this.getOrCreateStoredId(PLAYER_SECRET_KEY);

  connect(): void {
    if (this.socket) {
      return;
    }

    // La conexion vive fuera de Angular: el resto de mensajes vuelven a entrar (como siempre) y los frecuentes no.
    const socket = this.zone.runOutsideAngular(() =>
      io(environment.socketUrl, {
        transports: ['websocket', 'polling'],
      }),
    );
    const listen = socket.on.bind(socket);
    socket.on = ((eventName: string, handler: (...args: unknown[]) => void) =>
      listen(eventName, HOT_EVENTS.has(eventName) ? handler : (...args: unknown[]) => this.zone.run(() => handler(...args)))) as typeof socket.on;
    this.socket = socket;

    this.socket.on('connect', () => {
      this.connected.set(true);
      // Reloj comun preciso (y se repasa cada 20 s por si el reloj del dispositivo se mueve).
      this.bestClockRtt = Infinity;
      void this.syncClock();
      clearInterval(this.clockSyncTimer);
      this.clockSyncTimer = setInterval(() => {
        this.bestClockRtt = Infinity;
        void this.syncClock();
      }, 20000);
      const activeLobby = this.lobby();

      // Tras una reconexion se recupera el socket en la sala y la informacion privada del jugador.
      if (activeLobby) {
        this.startHeartbeat(activeLobby.code);
        void this.refreshPrivateState(activeLobby.code);
      }
    });

    this.socket.on('disconnect', () => {
      this.connected.set(false);
    });

    this.socket.on('server:ready', (payload: ServerReadyPayload) => {
      this.serverMessage.set(payload.message);
      this.minigameCatalog.set(payload.minigames || []);
    });

    this.socket.on('room:lobby-updated', (payload: LobbyState) => {
      this.lobby.set(payload);
      this.startHeartbeat(payload.code);
    });

    this.socket.on('room:kicked', (payload: { code: string }) => {
      this.stopHeartbeat();
      this.lobby.set(null);
      this.clearMatch();
      this.kickedFromRoom.set(payload.code);
    });

    this.socket.on('room:closed', (payload: { code: string; reason: string }) => {
      this.stopHeartbeat();
      this.lobby.set(null);
      this.clearMatch();
      this.closedRoomMessage.set(payload.reason || 'El lobby se ha cerrado.');
      this.clearLobbyUrl();
    });

    this.socket.on('room:presence-check', (payload: { code: string; playerId: string }) => {
      if (payload.playerId !== this.playerId) {
        return;
      }

      const params = new URLSearchParams(window.location.search);
      const activeMatch = this.match();
      const isActiveInRoom =
        params.get('room') === payload.code &&
        params.get('lobby') === 'true' &&
        (!activeMatch || activeMatch.lobbyId === payload.code);

      this.socket?.emit('room:presence-response', {
        code: payload.code,
        playerId: this.playerId,
        playerSecret: this.playerSecret,
        currentUrl: window.location.href,
        inLobby: isActiveInRoom,
      });
    });

    this.socket.on('room:get-banned-players', (_payload: { code: string }, callback) => {
      callback({
        ok: true,
        bannedPlayerIds: this.getBannedPlayerIds(_payload.code),
      });
    });

    this.socket.on('match:started', (payload: MatchState) => {
      this.applyMatchState(payload);
      this.startHeartbeat(payload.lobbyId);
    });

    this.socket.on('match:state', (payload: MatchState | null) => {
      if (payload) {
        this.applyMatchState(payload);
      }
    });

    this.socket.on('match:private-state', (payload: PrivateMatchState) => {
      if (payload.lobbyId === this.lobby()?.code || payload.lobbyId === this.match()?.lobbyId) {
        this.privateState.set(payload);
      }
    });

    this.socket.on('match:scoreboard-calculate', (payload: ScoreboardCalculateRequest) => {
      this.scoreboard.set(null);
      this.scoreboardCalculateRequest.set(payload);
    });

    this.socket.on('match:scoreboard-sync', (payload: { lobbyId: string; scoreboard: ScoreboardPayload | null }) => {
      this.scoreboard.set(payload.scoreboard);
      this.match.update((currentMatch) =>
        currentMatch && currentMatch.lobbyId === payload.lobbyId
          ? { ...currentMatch, phase: 'scoreboard', scoreboard: payload.scoreboard }
          : currentMatch,
      );
    });

    for (const eventName of [
      'match:special-round-started',
      'match:minigame-prepared',
      'match:paint-prepared',
      'match:paint-submission-updated',
      'match:paint-voting-started',
      'match:paint-results-ready',
    ]) {
      this.socket.on(eventName, (payload: { lobbyId: string; specialRound: SpecialRoundPayload }) => {
        this.match.update((currentMatch) =>
          currentMatch && currentMatch.lobbyId === payload.lobbyId
            ? { ...currentMatch, specialRound: payload.specialRound }
            : currentMatch,
        );
      });
    }

    this.socket.on('match:minigame-progress-updated', (payload: { lobbyId: string; progress: MinigameProgressPayload[] }) => {
      this.match.update((currentMatch) =>
        currentMatch && currentMatch.lobbyId === payload.lobbyId && currentMatch.specialRound
          ? {
              ...currentMatch,
              specialRound: {
                ...currentMatch.specialRound,
                progress: payload.progress,
              },
            }
          : currentMatch,
      );
    });

    this.socket.on('match:pinturillo-chat', (payload: { lobbyId: string; message: PinturilloChatMessage }) => {
      this.match.update((currentMatch) => {
        const pinturillo = currentMatch?.specialRound?.pinturillo;

        if (!currentMatch || currentMatch.lobbyId !== payload.lobbyId || !pinturillo || pinturillo.chat.some((entry) => entry.id === payload.message.id)) {
          return currentMatch;
        }

        return {
          ...currentMatch,
          specialRound: {
            ...currentMatch.specialRound!,
            pinturillo: { ...pinturillo, chat: [...pinturillo.chat, payload.message].slice(-120) },
          },
        };
      });
    });

    this.socket.on('match:pinturillo-frame', (payload: { lobbyId: string; imageDataUrl: string }) => {
      if (payload.lobbyId === this.match()?.lobbyId) {
        this.pinturilloFrame.set(payload.imageDataUrl);
      }
    });

    this.socket.on('match:race-pos', (payload: { lobbyId: string; playerId: string; x: number; y: number; a: number; p: number; i: number }) => {
      if (payload.lobbyId === this.match()?.lobbyId) {
        const sample = { x: payload.x, y: payload.y, a: payload.a, p: payload.p, i: payload.i, at: performance.now() };
        this.raceSamples.update((samples) => ({ ...samples, [payload.playerId]: [...(samples[payload.playerId] || []).slice(-3), sample] }));
      }
    });

    this.socket.on('match:sn-move', (payload: { lobbyId: string; playerId: string; x: number; y: number; s: number }) => {
      if (payload.lobbyId === this.match()?.lobbyId) {
        // Se guardan las ultimas (cada cuerpo necesita todas las casillas, no solo la ultima).
        this.snakeMoves.update((moves) => [...moves.slice(-400), { playerId: payload.playerId, x: payload.x, y: payload.y, s: payload.s, at: performance.now() }]);
      }
    });

    this.socket.on('match:bm-move', (payload: { lobbyId: string; playerId: string; x: number; y: number; s: number }) => {
      if (payload.lobbyId === this.match()?.lobbyId) {
        this.bombermanMoves.update((moves) => ({ ...moves, [payload.playerId]: { x: payload.x, y: payload.y, s: payload.s, at: performance.now() } }));
      }
    });

    this.socket.on(
      'match:crossy-move',
      (payload: { lobbyId: string; playerId: string; row: number; col: number; best: number; dead: boolean; finished: boolean }) => {
        if (payload.lobbyId === this.match()?.lobbyId) {
          const { lobbyId: _lobbyId, playerId, ...position } = payload;
          this.crossyPositions.update((positions) => ({ ...positions, [playerId]: { ...position, at: Date.now() } }));
        }
      },
    );

    this.socket.on('match:pogo-progress', (payload: { lobbyId: string; racers: PogoRacer[]; jump: { playerId: string; gain: number } }) => {
      this.lastPogoJump.set({ ...payload.jump, at: Date.now() });
      this.match.update((currentMatch) => {
        const pogo = currentMatch?.specialRound?.pogo;

        return currentMatch && currentMatch.lobbyId === payload.lobbyId && pogo
          ? { ...currentMatch, specialRound: { ...currentMatch.specialRound!, pogo: { ...pogo, racers: payload.racers } } }
          : currentMatch;
      });
    });

    // Parada de un barril: solo actualiza a ese jugador y solo si es de la ronda en curso (los mensajes
    // tardios de otra ronda se descartan). Nunca toca la prediccion local del propio jugador.
    this.socket.on('match:barrels-update', (payload: { lobbyId: string; roundId: string; racer: BarrelRacer }) => {
      this.match.update((currentMatch) => {
        const barrels = currentMatch?.specialRound?.barrels;

        if (!currentMatch || currentMatch.lobbyId !== payload.lobbyId || !barrels || barrels.roundId !== payload.roundId) {
          return currentMatch;
        }

        const racers = barrels.racers.map((racer) => (racer.playerId === payload.racer.playerId && racer.status === 'falling' ? payload.racer : racer));
        return { ...currentMatch, specialRound: { ...currentMatch.specialRound!, barrels: { ...barrels, racers } } };
      });
    });

    this.socket.on('match:host-paused', (payload: { lobbyId: string; deadline: number }) => {
      this.hostPauseDeadline.set(payload.deadline);
      this.match.update((currentMatch) =>
        currentMatch && currentMatch.lobbyId === payload.lobbyId
          ? { ...currentMatch, hostPaused: true, hostPauseDeadline: payload.deadline }
          : currentMatch,
      );
    });

    this.socket.on('match:host-resumed', (payload: { lobbyId: string }) => {
      this.hostPauseDeadline.set(null);
      this.match.update((currentMatch) =>
        currentMatch && currentMatch.lobbyId === payload.lobbyId
          ? { ...currentMatch, hostPaused: false, hostPauseDeadline: null }
          : currentMatch,
      );
    });

    this.socket.on('match:returned-to-lobby', (payload: { lobbyId: string; lobby: LobbyState }) => {
      this.clearMatch();
      this.lobby.set(payload.lobby);
      this.returnedToLobby.set(payload.lobby);
    });

    // El host ya esta en el lobby: el resto vuelve automaticamente al terminar la cuenta atras.
    this.socket.on('match:lobby-return-countdown', (payload: { lobbyId: string; at: number }) => {
      if (payload.lobbyId === this.match()?.lobbyId) {
        this.lobbyReturnAt.set(payload.at - this.clockOffset());
      }
    });

    this.socket.on('match:closed', (payload: { lobbyId: string; reason: string }) => {
      this.clearMatch();
      this.closedRoomMessage.set(payload.reason || 'La partida se ha cerrado.');
      this.clearLobbyUrl();
    });
  }

  /** Hora del servidor estimada; los plazos (deadlines) de la partida se expresan en ese reloj. */
  serverNow(): number {
    return Date.now() + this.clockOffset();
  }

  createRoom(playerName: string, avatarUrl: string, settings: CreateRoomSettings): Promise<RoomResponse> {
    return this.emitWithResponse('room:create', { playerId: this.playerId, playerName, avatarUrl, settings });
  }

  joinRoom(playerName: string, avatarUrl: string, code: string): Promise<RoomResponse> {
    return this.emitWithResponse('room:join', { playerId: this.playerId, playerName, avatarUrl, code });
  }

  kickPlayer(code: string, targetPlayerId: string): Promise<RoomResponse> {
    this.banPlayer(code, targetPlayerId);

    return this.emitWithResponse('room:kick-player', {
      code,
      targetPlayerId,
      hostId: this.playerId,
    });
  }

  setReady(code: string, ready: boolean): Promise<RoomResponse> {
    return this.emitWithResponse('room:set-ready', {
      code,
      ready,
      playerId: this.playerId,
    });
  }

  updateRoomSettings(code: string, settings: CreateRoomSettings): Promise<RoomResponse> {
    return this.emitWithResponse('room:update-settings', {
      code,
      settings,
      hostId: this.playerId,
    });
  }

  /** Españolada: tirar, comprar, poner casa, negociar, vender, hipotecar o salir de la carcel. */
  espAction(code: string, action: string, extra: Record<string, unknown> = {}): Promise<RoomResponse> {
    return this.emitWithResponse('match:esp-action', { ...extra, code, action, playerId: this.playerId });
  }

  islandAction(code: string, action: string, value: string | number | null = null): Promise<RoomResponse> {
    return this.emitWithResponse('match:island-action', { code, action, value, playerId: this.playerId });
  }

  bingoChoose(code: string, option: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:bingo-choose', { code, option, playerId: this.playerId });
  }

  bingoMark(code: string, index: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:bingo-mark', { code, index, playerId: this.playerId });
  }

  bingoPick(code: string, index: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:bingo-pick', { code, index, playerId: this.playerId });
  }

  startMatch(code: string): Promise<RoomResponse> {
    return this.emitWithResponse('match:start', {
      code,
      hostId: this.playerId,
    });
  }

  async refreshPrivateState(code: string): Promise<void> {
    const response = await this.emitWithResponse('match:request-private-state', { code, playerId: this.playerId });

    if (response.ok && response.privateState) {
      this.privateState.set(response.privateState);
    }
  }

  updateScoreboard(code: string, roundNumber: number, scores: ScoreboardEntry[]): Promise<RoomResponse> {
    return this.emitWithResponse('match:scoreboard-updated', {
      code,
      roundNumber,
      scores,
      hostId: this.playerId,
    });
  }

  continueFromScoreboard(code: string): Promise<RoomResponse> {
    return this.emitWithResponse('match:scoreboard-continue', {
      code,
      hostId: this.playerId,
    });
  }

  continueFromSpecialRound(code: string): Promise<RoomResponse> {
    return this.emitWithResponse('match:special-round-continue', {
      code,
      hostId: this.playerId,
    });
  }

  returnToLobby(code: string): Promise<RoomResponse> {
    return this.emitWithResponse('match:return-to-lobby', {
      code,
      hostId: this.playerId,
    });
  }

  prepareMinigame(code: string, operations: MathOperationPayload[]): Promise<RoomResponse> {
    return this.emitWithResponse('match:minigame-prepared', {
      code,
      operations,
      hostId: this.playerId,
    });
  }

  submitMinigameProgress(
    code: string,
    progress: { answeredCount: number; correctCount: number; completed: boolean; finishedAt: number | null },
  ): Promise<RoomResponse> {
    return this.emitWithResponse('match:minigame-answer', {
      code,
      ...progress,
      playerId: this.playerId,
    });
  }

  preparePaintMinigame(code: string, paintTarget: PaintTargetPayload): Promise<RoomResponse> {
    return this.emitWithResponse('match:paint-prepared', {
      code,
      paintTarget,
      hostId: this.playerId,
    });
  }

  submitPaintDrawing(code: string, imageDataUrl: string): Promise<RoomResponse> {
    return this.emitWithResponse('match:paint-submit', {
      code,
      imageDataUrl,
      playerId: this.playerId,
    });
  }

  submitPaintVote(code: string, targetPlayerId: string): Promise<RoomResponse> {
    return this.emitWithResponse('match:paint-vote', {
      code,
      targetPlayerId,
      playerId: this.playerId,
    });
  }

  advanceImpostorTurn(code: string, turnIndex: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:impostor-advance-turn', {
      code,
      turnIndex,
      playerId: this.playerId,
    });
  }

  voteImpostor(code: string, targetId: string): Promise<RoomResponse> {
    return this.emitWithResponse('match:impostor-vote', {
      code,
      targetId,
      playerId: this.playerId,
    });
  }

  spinTenBut(code: string): Promise<RoomResponse> {
    return this.emitWithResponse('match:ten-but-spin', {
      code,
      playerId: this.playerId,
    });
  }

  answerTenBut(code: string, answer: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:ten-but-answer', {
      code,
      answer,
      playerId: this.playerId,
    });
  }

  sendPinturilloFrame(code: string, imageDataUrl: string): void {
    this.socket?.emit('match:pinturillo-frame', { code, imageDataUrl, playerId: this.playerId, playerSecret: this.playerSecret });
  }

  async requestPinturilloFrame(code: string): Promise<void> {
    const response = (await this.emitWithResponse('match:pinturillo-request-frame', { code, playerId: this.playerId })) as RoomResponse & {
      imageDataUrl?: string | null;
    };

    if (response.ok && response.imageDataUrl) {
      this.pinturilloFrame.set(response.imageDataUrl);
    }
  }

  guessPinturillo(code: string, text: string): Promise<RoomResponse & { correct?: boolean; close?: boolean; points?: number }> {
    return this.emitWithResponse('match:pinturillo-guess', { code, text, playerId: this.playerId });
  }

  pogoJump(code: string, gain: number): Promise<RoomResponse & { progress?: number; finished?: boolean }> {
    return this.emitWithResponse('match:pogo-jump', { code, gain, playerId: this.playerId });
  }

  betBlackjack(code: string, handNumber: number, amount: number): Promise<RoomResponse & { bet?: number }> {
    return this.emitWithResponse('match:blackjack-bet', { code, handNumber, amount, playerId: this.playerId });
  }

  blackjackAction(code: string, action: 'hit' | 'stand', turnToken: string): Promise<RoomResponse & { ignored?: boolean }> {
    return this.emitWithResponse('match:blackjack-action', { code, action, turnToken, playerId: this.playerId });
  }

  pumpBalloon(code: string, turnToken: string): Promise<RoomResponse & { air?: number; exploded?: boolean; ignored?: boolean }> {
    return this.emitWithResponse('match:balloon-pump', { code, turnToken, playerId: this.playerId });
  }

  passBalloon(code: string, turnNumber: number): Promise<RoomResponse & { ignored?: boolean }> {
    return this.emitWithResponse('match:balloon-pass', { code, turnNumber, playerId: this.playerId });
  }

  voteCup(code: string, round: number, slot: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:cups-vote', { code, round, slot, playerId: this.playerId });
  }

  chooseLane(code: string, round: number, lane: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:cars-choose', { code, round, lane, playerId: this.playerId });
  }

  answerCount(code: string, value: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:count-answer', { code, value, playerId: this.playerId });
  }

  /** Desenfundar: tiempo de reaccion medido en este cliente desde que vio la senal (o falta por adelantarse). */
  duelShot(code: string, round: number, shot: { reactionMs: number } | { foul: true }): Promise<RoomResponse> {
    return this.emitWithResponse('match:duel-shot', { code, round, ...shot, playerId: this.playerId });
  }

  towerProgress(code: string, level: number, state: { lost?: boolean; finished?: boolean } = {}): Promise<RoomResponse> {
    return this.emitWithResponse('match:tower-progress', { code, level, ...state, playerId: this.playerId });
  }

  golfShot(code: string, round: number, shot: { angle: number; power: number; holed: boolean; distance: number; rollMs: number }): Promise<RoomResponse> {
    return this.emitWithResponse('match:golf-shot', { code, round, ...shot, playerId: this.playerId });
  }

  reportOrder(code: string, round: number, success: boolean, ms: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:order-report', { code, round, success, ms, playerId: this.playerId });
  }

  bowlingThrow(code: string, pins: number, aim: number, spin: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:bowling-throw', { code, pins, aim, spin, playerId: this.playerId });
  }

  whoVote(code: string, round: number, targetId: string): Promise<RoomResponse> {
    return this.emitWithResponse('match:who-vote', { code, round, targetId, playerId: this.playerId });
  }

  crossyMove(code: string, move: { row: number; col: number; dead?: boolean }): Promise<RoomResponse> {
    return this.emitWithResponse('match:crossy-move', { code, ...move, playerId: this.playerId });
  }

  javelinThrow(code: string, shot: { angle: number; power: number; landX: number }): Promise<RoomResponse> {
    return this.emitWithResponse('match:javelin-throw', { code, ...shot, playerId: this.playerId });
  }

  russianAction(code: string, turnNumber: number, action: 'shoot' | 'skip'): Promise<RoomResponse> {
    return this.emitWithResponse('match:russian-action', { code, turnNumber, action, playerId: this.playerId });
  }

  /** Bomberman: casilla nueva (sin esperar respuesta: es lo que mas se envia y tiene que ir ligero). */
  bombermanMove(code: string, x: number, y: number, s: number): void {
    this.socket?.emit('match:bm-move', { code, x, y, s, playerId: this.playerId, playerSecret: this.playerSecret });
  }

  /** Carrera: posicion del coche (sin esperar respuesta, ~10 por segundo). */
  racePosition(code: string, x: number, y: number, a: number, p: number, i: number, c: number, s: number): void {
    this.socket?.emit('match:race-pos', { code, x, y, a, p, i, c, s, playerId: this.playerId, playerSecret: this.playerSecret });
  }

  raceFinish(code: string, timeMs: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:race-finish', { code, timeMs, playerId: this.playerId });
  }

  /** Snake: casilla nueva de la cabeza (sin esperar respuesta). */
  snakeMove(code: string, x: number, y: number, s: number): void {
    this.socket?.emit('match:sn-move', { code, x, y, s, playerId: this.playerId, playerSecret: this.playerSecret });
  }

  snakeDead(code: string): Promise<RoomResponse> {
    return this.emitWithResponse('match:sn-dead', { code, playerId: this.playerId });
  }

  bombermanBomb(code: string, x: number, y: number, placedAt: number): Promise<RoomResponse & { bomb?: BombermanBomb }> {
    return this.emitWithResponse('match:bm-bomb', { code, x, y, placedAt, playerId: this.playerId });
  }

  bombermanDead(code: string, at: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:bm-dead', { code, at, playerId: this.playerId });
  }

  bombWord(code: string, turn: number, word: string, usedMs: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:bomb-word', { code, turn, word, usedMs, playerId: this.playerId });
  }

  bombBoom(code: string, turn: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:bomb-boom', { code, turn, playerId: this.playerId });
  }

  cannonPick(code: string, round: number, zone: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:cannon-pick', { code, round, zone, playerId: this.playerId });
  }

  quizAnswer(code: string, round: number, choice: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:quiz-answer', { code, round, choice, playerId: this.playerId });
  }

  /** confirm = false guarda la direccion como borrador (se usa si se acaba el tiempo sin confirmar). */
  pushAim(code: string, round: number, vx: number, vy: number, confirm: boolean): Promise<RoomResponse> {
    return this.emitWithResponse('match:push-aim', { code, round, vx, vy, confirm, playerId: this.playerId });
  }

  pushResult(
    code: string,
    result: { round: number; positions: Array<{ playerId: string; x: number; y: number }>; falls: Array<{ playerId: string; step: number }>; steps: number },
  ): Promise<RoomResponse> {
    return this.emitWithResponse('match:push-result', { code, ...result, playerId: this.playerId });
  }

  reportChop(code: string, veggies: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:chop-report', { code, veggies, playerId: this.playerId });
  }

  releaseSwing(code: string, turnIndex: number, angle: number, dir: 1 | -1): Promise<RoomResponse> {
    return this.emitWithResponse('match:swing-release', { code, turnIndex, angle, dir, playerId: this.playerId });
  }

  throwBeer(code: string, power: number, round: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:beer-throw', { code, power, round, playerId: this.playerId });
  }

  stopStopwatch(code: string, round: number, elapsedMs: number): Promise<RoomResponse> {
    return this.emitWithResponse('match:stopwatch-stop', { code, round, elapsedMs, playerId: this.playerId });
  }

  /** Pista de baile: este jugador ha completado la secuencia de la ronda (o se le ha acabado el tiempo). */
  reportDance(code: string, round: number, result: 'done' | 'fail'): Promise<RoomResponse> {
    return this.emitWithResponse(result === 'done' ? 'match:dance-done' : 'match:dance-fail', { code, round, playerId: this.playerId });
  }

  /** El host confirma que ha vuelto bien a su lobby (mismo codigo): entonces el servidor trae al resto. */
  confirmLobbyReturn(code: string): Promise<RoomResponse> {
    return this.emitWithResponse('match:lobby-return-confirm', { code, lobbyId: code, hostId: this.playerId, playerId: this.playerId });
  }

  stopBarrel(
    code: string,
    roundId: string,
    elapsedMs: number,
  ): Promise<RoomResponse & { status?: BarrelRacer['status']; height?: number | null; elapsedMs?: number | null }> {
    return this.emitWithResponse('match:barrel-stop', { code, roundId, elapsedMs, playerId: this.playerId });
  }

  leaveRoom(code: string): Promise<RoomResponse> {
    this.stopHeartbeat();
    this.clearLobbyNavigation();
    return this.emitWithResponse('room:leave', {
      code,
      playerId: this.playerId,
    });
  }

  isCurrentPlayerHost(lobby: LobbyState | null): boolean {
    return Boolean(lobby && lobby.hostId === this.playerId);
  }

  saveHostForRoom(code: string): void {
    this.clearStoredHostIdentity();
    localStorage.setItem(HOST_ROOM_KEY, code);
    localStorage.setItem(HOST_ID_KEY, this.playerId);
  }

  clearStoredHostIdentity(): void {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);

      if (!key) {
        continue;
      }

      if (
        key === HOST_ROOM_KEY ||
        key === HOST_ID_KEY ||
        key.startsWith(`${HOST_ROOM_KEY}:`) ||
        key.startsWith(`${HOST_ID_KEY}:`) ||
        key.startsWith('quien-soy-online-host-reconnect-')
      ) {
        localStorage.removeItem(key);
      }
    }
  }

  hasHostIdentityForRoom(code: string): boolean {
    return localStorage.getItem(HOST_ROOM_KEY) === code && localStorage.getItem(HOST_ID_KEY) === this.playerId;
  }

  clearRoomNotices(): void {
    this.kickedFromRoom.set(null);
    this.closedRoomMessage.set(null);
    this.returnedToLobby.set(null);
    this.scoreboardCalculateRequest.set(null);
  }

  clearMatch(): void {
    this.match.set(null);
    this.privateState.set(null);
    this.pinturilloFrame.set(null);
    this.lastPogoJump.set(null);
    this.crossyPositions.set({});
    this.bombermanMoves.set({});
    this.snakeMoves.set([]);
    this.raceSamples.set({});
    this.lobbyReturnAt.set(null);
    this.hostPauseDeadline.set(null);
    this.scoreboard.set(null);
    this.scoreboardCalculateRequest.set(null);
  }

  clearLobbyNavigation(): void {
    this.clearLobbyUrl();
  }

  prepareHostReconnectSnapshot(lobby: LobbyState): void {
    localStorage.setItem(
      HOST_RECONNECT_LOBBY_KEY,
      JSON.stringify({
        lobbyId: lobby.code,
        players: lobby.players.map((player) => player.id),
      }),
    );

    localStorage.setItem(
      HOST_RECONNECT_CONFIG_KEY,
      JSON.stringify({
        lobbyId: lobby.code,
        rounds: lobby.settings.rounds,
        enabledMinigames: lobby.settings.enabledMinigames,
        skipDescriptions: Boolean(lobby.settings.skipDescriptions),
      }),
    );
  }

  /**
   * Reloj comun: varias medidas de ida y vuelta con el servidor; vale la mas rapida (su mitad es el retraso de la
   * respuesta). Asi todas las pantallas comparten la hora con un error de pocos milisegundos.
   */
  private async syncClock(samples = 5): Promise<void> {
    for (let sample = 0; sample < samples; sample += 1) {
      const sentAt = Date.now();
      const serverTime = await new Promise<number | null>((resolve) => {
        if (!this.socket?.connected) {
          resolve(null);
          return;
        }

        this.socket.timeout(3000).emit('clock:ping', {}, (error: Error | null, response?: { serverTime: number }) => resolve(error ? null : response?.serverTime ?? null));
      });

      if (serverTime === null) {
        return;
      }

      const receivedAt = Date.now();
      const rtt = receivedAt - sentAt;

      if (rtt <= this.bestClockRtt) {
        this.bestClockRtt = rtt;
        this.clockOffset.set(serverTime + rtt / 2 - receivedAt);
      }

      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }

  private applyMatchState(payload: MatchState): void {
    // Sin medida precisa todavia, la hora del estado (lleva el retraso del viaje) sirve de aproximacion.
    if (this.bestClockRtt === Infinity) {
      this.clockOffset.set(payload.serverTime ? payload.serverTime - Date.now() : 0);
    }
    this.hostPauseDeadline.set(payload.hostPaused ? payload.hostPauseDeadline : null);

    const previousMatch = this.match();
    const nextRoundKey = payload.specialRound ? `${payload.roundNumber}:${payload.specialRound.minigameId}` : null;

    if (this.privateState()?.roundKey && this.privateState()?.roundKey !== nextRoundKey) {
      this.privateState.set(null);
    }

    if (previousMatch && (previousMatch.roundNumber !== payload.roundNumber || !payload.specialRound?.pinturillo)) {
      this.pinturilloFrame.set(null);
    }

    // Las casillas en directo del Bomberman son de esta ronda; en otra ronda se olvidan.
    if (previousMatch && previousMatch.roundNumber !== payload.roundNumber) {
      this.bombermanMoves.set({});
      this.snakeMoves.set([]);
      this.raceSamples.set({});
    }

    if (payload.scoreboard) {
      this.scoreboard.set(payload.scoreboard);
    } else if (payload.phase !== 'scoreboard' || previousMatch?.roundNumber !== payload.roundNumber) {
      this.scoreboard.set(null);
    }

    // Si el host recarga durante el marcador, recupera la peticion de calculo pendiente.
    if (
      payload.scoreboardRequest &&
      this.scoreboardCalculateRequest()?.roundNumber !== payload.scoreboardRequest.roundNumber
    ) {
      this.scoreboardCalculateRequest.set(payload.scoreboardRequest);
    }

    this.match.set(payload);
  }

  private emitWithResponse(eventName: string, payload: Record<string, unknown>): Promise<RoomResponse> {
    this.connect();

    return new Promise((resolve) => {
      if (!this.socket?.connected) {
        resolve({
          ok: false,
          reason: 'Todavia no hay conexion con el servidor.',
        });
        return;
      }

      this.socket.emit(eventName, { ...payload, playerSecret: this.playerSecret }, (response: RoomResponse) =>
        this.zone.run(() => {
          if (response.ok && response.lobby) {
            this.lobby.set(response.lobby);
            this.startHeartbeat(response.lobby.code);
          }

          if (response.ok && response.match) {
            this.applyMatchState(response.match);
          }

          resolve(response);
        }),
      );
    });
  }

  private startHeartbeat(code: string): void {
    this.stopHeartbeat();
    this.sendHeartbeat(code);

    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat(code);
    }, HEARTBEAT_INTERVAL_MS);
  }

  private sendHeartbeat(code: string): void {
    this.socket?.emit('room:heartbeat', {
      code,
      playerId: this.playerId,
      playerSecret: this.playerSecret,
    });
  }

  private stopHeartbeat(): void {
    if (!this.heartbeatTimer) {
      return;
    }

    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = undefined;
  }

  private getOrCreateStoredId(key: string): string {
    const savedValue = localStorage.getItem(key);

    if (savedValue) {
      return savedValue;
    }

    const value = crypto.randomUUID();
    localStorage.setItem(key, value);
    return value;
  }

  private getBannedPlayerIds(code: string): string[] {
    try {
      const parsedValue = JSON.parse(localStorage.getItem(BANNED_PLAYERS_KEY) || 'null');

      if (!parsedValue || parsedValue.lobbyId !== code) {
        return [];
      }

      return Array.isArray(parsedValue.bannedPlayers) ? parsedValue.bannedPlayers : [];
    } catch {
      return [];
    }
  }

  private banPlayer(code: string, playerId: string): void {
    const bannedPlayerIds = new Set(this.getBannedPlayerIds(code));
    bannedPlayerIds.add(playerId);
    localStorage.setItem(
      BANNED_PLAYERS_KEY,
      JSON.stringify({
        lobbyId: code,
        bannedPlayers: Array.from(bannedPlayerIds),
      }),
    );
  }

  private clearLobbyUrl(): void {
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    url.searchParams.delete('lobby');
    window.history.replaceState({}, '', url);
  }
}
