import type * as ThreeModule from 'three';
import type { SfxName } from '../../../core/services/audio.service';
import { MiiMood, MiiParts, MiiPose, MiiRig } from '../../../shared/components/mii-stage/mii-rig';
import { ISLAND_SPOTS, PathSample, bridgeDeckY, gorgeCenter, islandTerrain, nearestOnMain, pathDirection, terrainHeight } from './island-terrain';
import { TileSlot, tileSlots } from './island-tiles';
import { BridgeRig, IslandWorld } from './island-world';

/*
 * Animaciones de los eventos de La isla: el puente que se rompe, la cancela a patadas, los cofres, el geiser y el
 * desprendimiento de rocas.
 *
 * Cada animacion es una funcion del tiempo desde que empieza (asi se puede repetir en bucle o arrancar en cualquier
 * momento), con un bot haciendo de jugador. Ya revisadas (el modo de prueba de /dev/isla se ha quitado); falta usarlas
 * en la partida.
 */

export type Three = typeof ThreeModule;
export type V3 = ThreeModule.Vector3;

export type DemoName = 'bridge' | 'gate' | 'chests' | 'geyser' | 'boulders' | 'gull';

/** Plano de camara: a donde mira y desde donde. */
export interface Shot {
  target: V3;
  camera: V3;
}

/** Reproduce un efecto de sonido (lo pone quien crea las animaciones: el AudioService). */
export type PlaySound = (name: SfxName, options?: { rate?: number; gain?: number }) => void;

export interface EventDemos<N extends string = DemoName> {
  update(time: number, delta: number): void;
  /**
   * Animacion que se esta mirando: empieza desde el principio, suena y la camara la sigue (`shot`). Las demas siguen
   * en bucle, en silencio.
   */
  setActive(name: N | null, time: number): void;
  /** Plano de camara de la animacion activa en este momento. */
  shot(): Shot | null;
  /** Para la partida: la animacion con su duracion y una funcion para dibujar cada instante (una sola vez, sin bucle). */
  live(name: N): LiveRun | null;
}

/** Aspecto de un jugador de verdad (su camiseta y la textura de su cara). */
export interface LiveLook {
  shirt: string;
  face: ThreeModule.Texture | null;
}

/**
 * Lo que hace falta para usar una animacion en la partida con los jugadores de verdad (lo manda el servidor).
 * - cast: muñecos (0 = el del turno; 1, 2… = rivales o los que huyen de la roca); null = ese no sale.
 * - variant: puente 'safe' | 'broken'; cancela 'open' | 'shut'; geiser 'forward' | 'back'; cofres 'gold' | 'empty' |
 *   'scorpion'; mal de ojo 'move' | 'stay'.
 * - path: casillas del recorrido (de la de salida a la de llegada).
 * - spot: geiser, casilla de llegada; cofres, cofre elegido (0, 1 o 2).
 * - stops: rocas, casilla donde se para cada uno (en el orden de cast).
 * - from: rocas, casilla de donde sale corriendo cada uno (en el orden de cast).
 */
export interface LiveSetup {
  cast: Array<LiveLook | null>;
  variant?: string;
  path?: number[];
  spot?: number;
  stops?: Array<number | null>;
  from?: Array<number | null>;
}

/** Una animacion lista para la partida. */
export interface LiveRun {
  /** Instante (segundos) donde empieza y donde acaba. */
  start: number;
  period: number;
  /** Dibuja el instante `s` (suenan los efectos entre `previous` y `s`). */
  run(s: number, previous: number, time: number, delta: number): void;
  shot(): Shot;
  /** Donde esta ahora el muñeco de cada papel (para los textos de encima de la cabeza). */
  actor(role: number): V3 | null;
}

/** Tamaño de los muñecos (igual que las fichas de la partida). */
const BOT_SCALE = 0.42;
/** Altura del centro del cuerpo del muñeco (en sus unidades): sobre ese punto da las volteretas. */
const BOT_CENTER = 1;
export const WATER_Y = 0;

export const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
/** 0..1 entre dos instantes. */
export const phase = (time: number, from: number, to: number) => clamp01((time - from) / (to - from));
export const smooth = (value: number) => value * value * (3 - 2 * value);
export const easeOut = (value: number) => 1 - Math.pow(1 - value, 3);
/** Muelle: de 0 a 1 pasandose un poco y rebotando. */
export const spring = (time: number, damping = 4, frequency = 9) => (time <= 0 ? 0 : 1 - Math.exp(-damping * time) * Math.cos(frequency * time));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const angleDiff = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/* --------------------------------- Caras --------------------------------- */

export type Face = 'normal' | 'scared' | 'happy' | 'angry' | 'dizzy' | 'sad' | 'tired';

/** Caras dibujadas para los bots (la partida usa la foto de cada jugador). */
export function drawFace(T: Three, face: Face): ThreeModule.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const c = canvas.getContext('2d')!;
  const ink = '#3b2a20';
  c.fillStyle = '#f3cfa8';
  c.fillRect(0, 0, 256, 256);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = ink;
  c.fillStyle = ink;
  const line = (points: number[], width = 6) => {
    c.lineWidth = width;
    c.beginPath();
    c.moveTo(points[0], points[1]);

    for (let index = 2; index < points.length; index += 2) {
      c.lineTo(points[index], points[index + 1]);
    }

    c.stroke();
  };
  const dotEyes = () => {
    for (const x of [100, 156]) {
      c.fillStyle = ink;
      c.beginPath();
      c.ellipse(x, 120, 9, 13, 0, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#ffffff';
      c.beginPath();
      c.arc(x + 3, 114, 3.5, 0, Math.PI * 2);
      c.fill();
    }
  };
  const cheeks = () => {
    c.fillStyle = 'rgba(240, 110, 110, 0.35)';

    for (const x of [80, 176]) {
      c.beginPath();
      c.ellipse(x, 148, 15, 9, 0, 0, Math.PI * 2);
      c.fill();
    }
  };

  switch (face) {
    case 'normal':
      dotEyes();
      c.lineWidth = 6;
      c.beginPath();
      c.arc(128, 146, 20, 0.2 * Math.PI, 0.8 * Math.PI);
      c.stroke();
      break;
    case 'happy':
      cheeks();
      c.lineWidth = 7;

      for (const x of [100, 156]) {
        c.beginPath();
        c.arc(x, 126, 12, Math.PI * 1.1, Math.PI * 1.9);
        c.stroke();
      }

      c.fillStyle = ink;
      c.beginPath();
      c.arc(128, 150, 26, 0, Math.PI);
      c.closePath();
      c.fill();
      c.fillStyle = '#e86a6a';
      c.beginPath();
      c.ellipse(128, 166, 13, 7, 0, 0, Math.PI * 2);
      c.fill();
      break;
    case 'scared':
      for (const x of [98, 158]) {
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.arc(x, 122, 18, 0, Math.PI * 2);
        c.fill();
        c.lineWidth = 4;
        c.stroke();
        c.fillStyle = ink;
        c.beginPath();
        c.arc(x, 124, 6, 0, Math.PI * 2);
        c.fill();
      }

      line([80, 96, 110, 86]);
      line([146, 86, 176, 96]);
      c.fillStyle = ink;
      c.beginPath();
      c.ellipse(128, 172, 12, 17, 0, 0, Math.PI * 2);
      c.fill();
      // Gota de sudor.
      c.fillStyle = '#8fd4ff';
      c.beginPath();
      c.moveTo(190, 92);
      c.quadraticCurveTo(202, 112, 190, 118);
      c.quadraticCurveTo(178, 112, 190, 92);
      c.fill();
      break;
    case 'angry':
      dotEyes();
      line([80, 96, 114, 108], 8);
      line([142, 108, 176, 96], 8);
      line([108, 168, 128, 160, 148, 168], 6);
      break;
    case 'sad':
      dotEyes();
      line([84, 100, 112, 94]);
      line([144, 94, 172, 100]);
      c.lineWidth = 6;
      c.beginPath();
      c.arc(128, 178, 20, 1.2 * Math.PI, 1.8 * Math.PI);
      c.stroke();
      break;
    case 'tired':
      // Agotado: ojos entornados, boca abierta jadeando y sudor.
      for (const x of [100, 156]) {
        c.fillStyle = ink;
        c.beginPath();
        c.ellipse(x, 124, 12, 6, 0, 0, Math.PI);
        c.fill();
        line([x - 14, 120, x + 14, 120], 5);
      }

      c.fillStyle = ink;
      c.beginPath();
      c.ellipse(128, 168, 16, 14, 0, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#e86a6a';
      c.beginPath();
      c.ellipse(128, 176, 9, 6, 0, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#8fd4ff';

      for (const [x, y] of [[188, 96], [70, 104]]) {
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo(x + 11, y + 18, x, y + 24);
        c.quadraticCurveTo(x - 11, y + 18, x, y);
        c.fill();
      }
      break;
    case 'dizzy':
      for (const x of [100, 156]) {
        c.lineWidth = 4;
        c.beginPath();

        for (let step = 0; step < 40; step += 1) {
          const angle = step * 0.45;
          const radius = step * 0.42;
          const px = x + Math.cos(angle) * radius;
          const py = 122 + Math.sin(angle) * radius;
          step ? c.lineTo(px, py) : c.moveTo(px, py);
        }

        c.stroke();
      }

      line([104, 168, 116, 162, 128, 168, 140, 162, 152, 168], 5);
      break;
  }

  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

/* --------------------------------- El bot -------------------------------- */

export interface BotFrame {
  position: V3;
  /** Hacia donde mira (radianes, 0 = +Z). */
  heading: number;
  face?: Face;
  mood?: MiiMood;
  pose?: MiiPose;
  /** Postura a medida (despues del animo). */
  override?: (parts: MiiParts) => void;
  /** Volteretas (alrededor del centro del cuerpo). */
  pitch?: number;
  roll?: number;
  /** Aplastado al caer (1 = normal). */
  squash?: number;
  /** Para aparecer y desaparecer (0..1). */
  scale?: number;
  shadow?: boolean;
}

export class Bot {
  private readonly holder: ThreeModule.Group;
  private readonly spinner: ThreeModule.Group;
  private readonly rig: MiiRig;
  private face: Face | null = null;

  constructor(
    T: Three,
    scene: ThreeModule.Scene,
    shirt: string,
    private readonly faces: Record<Face, ThreeModule.Texture>,
    /** Cara de un jugador de verdad (siempre la misma, sin gestos). */
    private readonly fixedFace: ThreeModule.Texture | null = null,
  ) {
    this.holder = new T.Group();
    this.holder.rotation.order = 'YXZ';
    this.holder.visible = false;
    this.spinner = new T.Group();
    this.spinner.position.y = BOT_CENTER;
    this.rig = new MiiRig(T, shirt);
    this.rig.baseY = -BOT_CENTER;
    // Ya ha entrado (con un instante negativo el Mii se queda a tamaño casi cero y no se ve).
    this.rig.enter(0);
    this.rig.root.traverse((child) => (child.castShadow = true));
    this.spinner.add(this.rig.root);
    this.holder.add(this.spinner);
    scene.add(this.holder);

    if (fixedFace) {
      this.rig.setFaceTexture(fixedFace);
    }
  }

  /** Donde esta (los pies) si se ve. */
  get position(): V3 | null {
    return this.holder.visible ? this.holder.position : null;
  }

  show(time: number, delta: number, frame: BotFrame): void {
    const scale = BOT_SCALE * (frame.scale ?? 1);
    this.holder.visible = scale > 0.001;
    this.holder.position.copy(frame.position);
    this.holder.rotation.set(0, frame.heading, 0);
    this.holder.scale.set(scale, scale * (frame.squash ?? 1), scale);
    this.spinner.rotation.set(frame.pitch ?? 0, 0, frame.roll ?? 0);
    const face = frame.face ?? 'normal';

    if (!this.fixedFace && face !== this.face) {
      this.face = face;
      // La cara se cambia sin liberar la anterior (las comparten todos los bots).
      (this.rig as unknown as { faceTexture: ThreeModule.Texture | null }).faceTexture = null;
      this.rig.setFaceTexture(this.faces[face]);
    }

    this.rig.mood = frame.mood ?? 'idle';
    this.rig.pose = frame.pose ?? 'stand';
    this.rig.poseOverride = frame.override ?? null;
    this.rig.root.children[0].visible = frame.shadow ?? true;
    this.rig.update(time, delta, 'game');
  }
}

/* ------------------------------- Particulas ------------------------------ */

/** Trozos que salen disparados desde un punto y caen (gotas, monedas, astillas, piedras). */
export class Burst {
  private readonly items: Array<{ mesh: ThreeModule.Mesh; velocity: V3; spin: V3; size: number }> = [];

  constructor(
    T: Three,
    scene: ThreeModule.Scene,
    count: number,
    geometry: ThreeModule.BufferGeometry,
    material: ThreeModule.Material,
    options: { speed: number; up: number; seed: number; size?: [number, number]; push?: { x: number; z: number } },
  ) {
    const random = seeded(options.seed);

    for (let index = 0; index < count; index += 1) {
      const angle = random() * Math.PI * 2;
      const horizontal = options.speed * (0.35 + random() * 0.65);
      const velocity = new T.Vector3(Math.cos(angle) * horizontal, options.up * (0.55 + random() * 0.6), Math.sin(angle) * horizontal);

      if (options.push) {
        velocity.x += options.push.x * options.speed * 0.8;
        velocity.z += options.push.z * options.speed * 0.8;
      }

      const [min, max] = options.size ?? [1, 1];
      const mesh = new T.Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.visible = false;
      scene.add(mesh);
      this.items.push({ mesh, velocity, spin: new T.Vector3(random() * 12 - 6, random() * 12 - 6, random() * 12 - 6), size: min + random() * (max - min) });
    }
  }

  /** `time` = segundos desde que salen. Con `floor` se quedan en el suelo; con `fade` encogen al final. */
  show(time: number, origin: V3, options: { life: number; gravity?: number; floor?: number; fade?: number }): void {
    const gravity = options.gravity ?? 14;
    const fade = options.fade ?? options.life * 0.25;

    for (const item of this.items) {
      const mesh = item.mesh;
      mesh.visible = time >= 0 && time <= options.life;

      if (!mesh.visible) {
        continue;
      }

      let t = time;

      if (options.floor !== undefined) {
        const vy = item.velocity.y;
        const landing = (vy + Math.sqrt(vy * vy + 2 * gravity * Math.max(0, origin.y - options.floor))) / gravity;
        t = Math.min(time, landing);
      }

      mesh.position.set(origin.x + item.velocity.x * t, origin.y + item.velocity.y * t - 0.5 * gravity * t * t, origin.z + item.velocity.z * t);
      mesh.rotation.set(item.spin.x * t, item.spin.y * t, item.spin.z * t);
      mesh.scale.setScalar(item.size * clamp01((options.life - time) / fade));
    }
  }

  hide(): void {
    this.items.forEach((item) => (item.mesh.visible = false));
  }
}

/** Nubecitas (polvo, vapor, espuma) que se abren, suben y se desvanecen. */
export class Puffs {
  private readonly items: Array<{ sprite: ThreeModule.Sprite; direction: V3; delay: number }> = [];

  constructor(T: Three, scene: ThreeModule.Scene, texture: ThreeModule.Texture, count: number, color: string, seed: number) {
    const random = seeded(seed);

    for (let index = 0; index < count; index += 1) {
      const angle = random() * Math.PI * 2;
      const sprite = new T.Sprite(new T.SpriteMaterial({ map: texture, color, transparent: true, depthWrite: false }));
      sprite.visible = false;
      scene.add(sprite);
      this.items.push({ sprite, direction: new T.Vector3(Math.cos(angle), random() * 0.6, Math.sin(angle)), delay: random() * 0.15 });
    }
  }

  show(time: number, origin: V3, options: { life: number; spread: number; rise: number; size: number; opacity?: number }): void {
    for (const item of this.items) {
      const t = time - item.delay;
      const sprite = item.sprite;
      sprite.visible = t >= 0 && t <= options.life;

      if (!sprite.visible) {
        continue;
      }

      const progress = t / options.life;
      const out = easeOut(progress) * options.spread;
      sprite.position.set(origin.x + item.direction.x * out, origin.y + item.direction.y * out + progress * options.rise, origin.z + item.direction.z * out);
      sprite.scale.setScalar(options.size * (0.4 + progress));
      (sprite.material as ThreeModule.SpriteMaterial).opacity = (options.opacity ?? 0.8) * (1 - progress) * Math.min(1, progress * 8);
    }
  }

  hide(): void {
    this.items.forEach((item) => (item.sprite.visible = false));
  }
}

/** Onda en el agua o en el suelo. */
export class Ripple {
  private readonly mesh: ThreeModule.Mesh;

  constructor(T: Three, scene: ThreeModule.Scene, color = '#ffffff') {
    this.mesh = new T.Mesh(new T.RingGeometry(0.8, 1, 40), new T.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: T.DoubleSide }));
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  show(time: number, origin: V3, options: { life: number; size: number }): void {
    this.mesh.visible = time >= 0 && time <= options.life;

    if (!this.mesh.visible) {
      return;
    }

    const progress = time / options.life;
    this.mesh.position.set(origin.x, origin.y, origin.z);
    this.mesh.scale.setScalar(options.size * (0.25 + easeOut(progress)));
    (this.mesh.material as ThreeModule.MeshBasicMaterial).opacity = 0.85 * (1 - progress);
  }
}

/* --------------------------------- Rutas --------------------------------- */

/** Linea quebrada por la que anda un bot (con la distancia acumulada). */
export class Route {
  private readonly lengths: number[] = [0];

  constructor(readonly points: V3[]) {
    for (let index = 1; index < points.length; index += 1) {
      this.lengths.push(this.lengths[index - 1] + points[index].distanceTo(points[index - 1]));
    }
  }

  get length(): number {
    return this.lengths[this.lengths.length - 1];
  }

  /** Distancia hasta un punto de la ruta. */
  distanceTo(index: number): number {
    return this.lengths[Math.min(index, this.lengths.length - 1)];
  }

  /** Punto a una distancia del inicio, hacia donde va y en que tramo (`segment`, `fraction`). */
  at(distance: number): { position: V3; heading: number; segment: number; fraction: number } {
    const d = Math.min(this.length, Math.max(0, distance));
    let segment = 1;

    while (segment < this.lengths.length - 1 && this.lengths[segment] < d) {
      segment += 1;
    }

    const from = this.points[segment - 1];
    const to = this.points[Math.min(segment, this.points.length - 1)];
    const span = this.lengths[segment] - this.lengths[segment - 1] || 1;
    const fraction = clamp01((d - this.lengths[segment - 1]) / span);
    return {
      position: from.clone().lerp(to, fraction),
      heading: Math.atan2(to.x - from.x, to.z - from.z),
      segment: segment - 1,
      fraction,
    };
  }
}

/* -------------------------------- Montaje -------------------------------- */

export interface Demo {
  /** Duracion de una vuelta del bucle. */
  period: number;
  /** Dibuja el instante `s` (segundos desde que empezo la vuelta numero `loop`). */
  run(s: number, time: number, delta: number, loop: number): void;
  /** Plano de camara para seguirla. */
  shot(): Shot;
  /** En la partida: donde empieza (lo de antes ya ha pasado: llegar andando…) y donde acaba (sin el final del bucle). */
  liveStart?: number;
  livePeriod?: number;
}

/** Herramientas comunes de las animaciones de demostracion: bots, rutas, particulas, sonidos y camara. */
export function demoKit<N extends string>(T: Three, scene: ThreeModule.Scene, play: PlaySound | null, live: LiveSetup | null = null) {
  const terrain = islandTerrain();
  const main = terrain.main;
  const detour = terrain.detour;
  const slots = tileSlots();
  const UP = new T.Vector3(0, 1, 0);
  const mainSlot = (number: number) => slots.find((slot) => slot.route === 'main' && slot.number === number)!;
  /** Encima de la losa de una casilla. */
  const onSlot = (slot: TileSlot) => new T.Vector3(slot.x, slot.y + 0.12, slot.z);
  const along = (path: PathSample[], from: number, to: number, lift = 0.05) => {
    const points: V3[] = [];
    const step = from <= to ? 1 : -1;

    for (let index = from; index !== to + step; index += step) {
      points.push(new T.Vector3(path[index].x, path[index].y + lift, path[index].z));
    }

    return points;
  };
  /** Linea recta por el suelo (para salirse del camino). */
  const overGround = (from: V3, to: V3, steps = 10) =>
    Array.from({ length: steps + 1 }, (_value, index) => {
      const point = from.clone().lerp(to, index / steps);

      if (index > 0 && index < steps) {
        point.y = Math.max(point.y, terrainHeight(point.x, point.z) + 0.04);
      }

      return point;
    });
  /** Aparece al empezar la vuelta y desaparece al acabar (para que el salto al principio no se note). En la partida, siempre se ve. */
  const appearing = (s: number, period: number) => (live ? 1 : Math.min(smooth(phase(s, 0, 0.4)), 1 - smooth(phase(s, period - 0.5, period))));
  /** Vector horizontal hacia la derecha de una direccion. */
  const sideOf = (heading: number) => new T.Vector3(-Math.cos(heading), 0, Math.sin(heading));
  const forwardOf = (heading: number) => new T.Vector3(Math.sin(heading), 0, Math.cos(heading));

  const faces = {} as Record<Face, ThreeModule.Texture>;
  (['normal', 'scared', 'happy', 'angry', 'dizzy', 'sad', 'tired'] as Face[]).forEach((face) => (faces[face] = drawFace(T, face)));
  /** Muñecos por papel (0 = el del turno). En la partida llevan la camiseta y la cara del jugador de ese papel. */
  const actors = new Map<number, Bot>();
  const bot = (shirt: string, role = 0) => {
    const look = live?.cast[role] || null;
    const made = new Bot(T, scene, look?.shirt || shirt, faces, look?.face || null);
    actors.set(role, made);
    return made;
  };
  /** En la partida, si ese papel no lo hace nadie (no hay tantos jugadores, o se ha librado con el escudo). */
  const absent = (role: number) => !!live && !live.cast[role];

  const soft = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const context = canvas.getContext('2d')!;
    const gradient = context.createRadialGradient(32, 32, 2, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.6, 'rgba(255,255,255,0.5)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
    return new T.CanvasTexture(canvas);
  })();
  const material = (color: string, emissive = 0) => new T.MeshStandardMaterial({ color, roughness: 0.5, emissive: color, emissiveIntensity: emissive });
  const drop = new T.SphereGeometry(0.07, 8, 6);
  const waterDrop = material('#c4f1ff', 0.35);
  const rockBit = new T.DodecahedronGeometry(0.16, 0);
  const gray = new T.MeshStandardMaterial({ color: '#9e978c', flatShading: true, roughness: 0.9 });
  const dustColor = '#e9dcc0';

  // Sonidos: cada animacion marca en que instante suena cada efecto; solo suena la que se esta mirando.
  let cueFrom = 0;
  let cueTo = 0;
  let cueOn = false;
  const cue = (at: number, name: SfxName, options?: { rate?: number; gain?: number }) => {
    if (cueOn && at > cueFrom && at <= cueTo) {
      play?.(name, options);
    }
  };

  const demos = new Map<N, { demo: Demo; offset: number; previous: number }>();
  const register = (name: N, demo: Demo) => demos.set(name, { demo, offset: 0, previous: 0 });

  let active: N | null = null;
  const runner: EventDemos<N> = {
    update: (time, delta) => {
      demos.forEach((entry, name) => {
        const local = Math.max(0, time - entry.offset);
        const loop = Math.floor(local / entry.demo.period);
        const s = local - loop * entry.demo.period;
        cueFrom = s < entry.previous ? -1 : entry.previous;
        cueTo = s;
        cueOn = name === active;
        entry.previous = s;
        entry.demo.run(s, time, delta, loop);
      });
    },
    setActive: (name, time) => {
      active = name;
      const entry = name ? demos.get(name) : undefined;

      if (entry) {
        // Empieza desde el principio (y con el primer caso).
        entry.offset = time;
        entry.previous = -1;
      }
    },
    shot: () => (active ? (demos.get(active)?.demo.shot() ?? null) : null),
    live: (name) => {
      const entry = demos.get(name);

      if (!entry) {
        return null;
      }

      const demo = entry.demo;
      return {
        start: demo.liveStart ?? 0,
        period: demo.livePeriod ?? demo.period,
        run: (s, previous, time, delta) => {
          cueFrom = previous;
          cueTo = s;
          cueOn = true;
          demo.run(s, time, delta, 0);
        },
        shot: () => demo.shot(),
        actor: (role) => actors.get(role)?.position || null,
      };
    },
  };

  return { terrain, main, detour, slots, UP, mainSlot, onSlot, along, overGround, appearing, sideOf, forwardOf, bot, absent, soft, material, drop, waterDrop, rockBit, gray, dustColor, cue, register, runner };
}

/**
 * Hojas de la cancela: giro de cada una cerrada (se guarda la primera vez, antes de moverlas) y cuanto giran al abrirse
 * (hacia delante, hacia donde sigue el camino).
 */
export function gateSwing(T: Three, world: IslandWorld): { closed: number[]; swing: number[] } {
  const main = islandTerrain().main;
  const gateIndex = nearestOnMain(ISLAND_SPOTS.gate.x, ISLAND_SPOTS.gate.z).index;
  const flat = pathDirection(main, gateIndex);
  const direction = new T.Vector3(flat.x, 0, flat.z);
  const closed = world.rigs.gateLeaves.map((leaf) => {
    leaf.userData['closedY'] ??= leaf.rotation.y;
    return leaf.userData['closedY'] as number;
  });
  const openTo = Math.atan2(-direction.z, direction.x);
  return { closed, swing: closed.map((rotation) => angleDiff(rotation, openTo) * 0.94) };
}

/** Cancela abierta (para toda la partida) o cerrada. */
export function poseGate(T: Three, world: IslandWorld, open: boolean): void {
  const { closed, swing } = gateSwing(T, world);
  world.rigs.gateLeaves.forEach((leaf, index) => (leaf.rotation.y = closed[index] + (open ? swing[index] : 0)));
}

/** Animaciones de los desafios fijos (puente, cancela, cofres, geiser, rocas y gaviota). */
export function buildEventDemos(T: Three, scene: ThreeModule.Scene, world: IslandWorld, play: PlaySound | null = null, live: (LiveSetup & { only: DemoName }) | null = null): EventDemos {
  const kit = demoKit<DemoName>(T, scene, play, live);
  const { terrain, main, detour, slots, UP, mainSlot, onSlot, along, overGround, appearing, sideOf, forwardOf, bot, absent, soft, material, drop, waterDrop, rockBit, gray, dustColor, cue, register } = kit;
  const challengeSlot = (challenge: TileSlot['challenge']) => slots.find((slot) => slot.challenge === challenge)!;
  /** En la partida solo se monta la que toca (las demas moverian el puente, la cancela… a la vez). */
  const want = (name: DemoName) => !live || live.only === name;

  /* ------------------------ El puente que se rompe ------------------------ */
  if (want('bridge')) {
    const bridge = terrain.bridge;
    const start = challengeSlot('bridge');
    const walker = bot('#e53935');
    const walkerAt = onSlot(start);
    /** Punto de la pasarela (u = 0 cabeza oeste, 1 cabeza este). `_side` queda de cuando habia dos puentes. */
    const deckAt = (_side: number, u: number) =>
      new T.Vector3(bridge.west.x + (bridge.east.x - bridge.west.x) * u, bridgeDeckY(bridge, u) + 0.05, bridge.west.z + (bridge.east.z - bridge.west.z) * u);
    const BREAK_U = 0.46;

    // Las piedras del agua (mismo reparto que en el decorado) y la que pilla mas cerca del centro del rio.
    const stones: number[] = [];
    {
      let last = -Infinity;
      let walked = 0;
      detour.forEach((point, index) => {
        if (index > 0) {
          walked += Math.hypot(point.x - detour[index - 1].x, point.z - detour[index - 1].z);
        }

        if (point.stones && walked - last > 0.95) {
          last = walked;
          stones.push(index);
        }
      });
    }
    const middleStone = stones.reduce((best, index) =>
      Math.abs(detour[index].x - gorgeCenter(detour[index].z)) < Math.abs(detour[best].x - gorgeCenter(detour[best].z)) ? index : best,
    );
    const stoneTop = (index: number) => new T.Vector3(detour[index].x, 0.32, detour[index].z);
    const climbFrom = stoneTop(middleStone).add(new T.Vector3(0, WATER_Y - 0.3 - 0.32, 0.95));
    // De piedra en piedra hasta la orilla y luego por el camino de abajo hasta su siguiente casilla.
    const lastStone = stones[stones.length - 1];
    const nextSlot = slots.find((slot) => slot.route === 'detour' && slot.at > lastStone)!;
    const hopPoints = stones.filter((index) => index >= middleStone).map(stoneTop);
    const exitRoute = new Route([...hopPoints, ...along(detour, lastStone + 4, nextSlot.at, 0.12)]);
    const hops = hopPoints.length - 1;

    // Tiempos (segundos desde el principio del bucle).
    const approach = new Route([...along(main, start.at, bridge.westIndex), deckAt(1, 0.03)]);
    const tHead = 0.4 + approach.length / 1.4;
    const tCross = tHead + 1.1;
    const tCreak = tCross + 7;
    const tBreak = tCreak + 1.2;
    const fallFrom = deckAt(1, BREAK_U).y;
    const fallTime = (3 + Math.sqrt(9 + 2 * 22 * (fallFrom - WATER_Y))) / 22;
    const tSplash = tBreak + fallTime;
    const tDrift = tSplash + 0.5;
    const tClimb = tDrift + 8;
    const tShake = tClimb + 1.4;
    const tWalk = tShake + 1;
    const tRelief = tWalk + exitRoute.length / 1.6;
    const tRebuild = tRelief + 0.6;
    const period = tRebuild + 2.6;

    // En la partida: 'broken' es lo de arriba (sin recomponerse: el puente se queda roto); 'safe' cruza entero con
    // miedo, baja por el otro lado hasta la casilla de salida y respira aliviado.
    const safe = live?.variant === 'safe';
    /** En la partida el puente roto se queda roto (no se recompone). */
    const rebuilds = !live;
    const exitSlot = mainSlot(start.number + 1);
    const CROSS_ALL = 6.5;
    const tOff = tCross + CROSS_ALL;
    const offRoute = new Route([deckAt(1, 0.97), ...along(main, bridge.eastIndex, exitSlot.at, 0.12)]);
    const tSafe = tOff + offRoute.length / 1.4;

    const splash = new Burst(T, scene, 26, drop, waterDrop, { speed: 2.6, up: 6, seed: 11, size: [0.8, 1.6] });
    const splashFoam = new Puffs(T, scene, soft, 8, '#ffffff', 12);
    const splashRing = new Ripple(T, scene);
    const paddle = new Burst(T, scene, 8, drop, waterDrop, { speed: 1.2, up: 2.6, seed: 13, size: [0.6, 1] });
    const paddleRing = new Ripple(T, scene);
    const shakeDrops = new Burst(T, scene, 12, drop, waterDrop, { speed: 1.6, up: 1.5, seed: 14, size: [0.4, 0.7] });
    const plankFall = seeded(15);
    const plankMotion = Array.from({ length: 8 }, () => ({ vx: plankFall() * 1.6 - 0.8, vy: plankFall() * 1.5, vz: plankFall() * 1.6 - 0.8, spin: [plankFall() * 8 - 4, plankFall() * 4 - 2, plankFall() * 8 - 4] }));

    const quaternion = new T.Quaternion();
    const inverse = new T.Quaternion();
    const spinQuaternion = new T.Quaternion();
    const euler = new T.Euler();
    const axis = new T.Vector3();

    /** Coloca un puente: `dropAngle` = cuanto caen las dos mitades (radianes); `fallen` = segundos cayendo. */
    const poseBridge = (rig: BridgeRig, dropAngle: number, fallen: number | null, rebuilt: number) => {
      rig.halves.forEach((half, halfIndex) => {
        axis.crossVectors(half.tipDir, UP).normalize();
        quaternion.setFromAxisAngle(axis, -dropAngle);
        half.group.quaternion.copy(quaternion);
        inverse.copy(quaternion).invert();
        // Las dos tablas de cada mitad que tocan el centro se sueltan al romperse.
        const loose = halfIndex === 0 ? half.planks.slice(-2) : half.planks.slice(0, 2);

        half.planks.forEach((plank) => {
          const base = plank.userData['base'] as { position: V3; quaternion: ThreeModule.Quaternion };
          const looseIndex = loose.indexOf(plank);
          plank.visible = true;
          plank.scale.setScalar(1);

          if (looseIndex < 0 || fallen === null) {
            plank.position.copy(base.position);
            plank.quaternion.copy(base.quaternion);

            if (looseIndex >= 0 && rebuilt < 1) {
              plank.scale.setScalar(Math.max(0.001, rebuilt));
            }

            return;
          }

          // Cayendo al rio (en coordenadas del mundo y pasadas a las de su mitad).
          const motion = plankMotion[halfIndex * 2 + looseIndex];
          const point = base.position.clone().add(half.pivot);
          point.x += motion.vx * fallen;
          point.y += motion.vy * fallen - 11 * fallen * fallen;
          point.z += motion.vz * fallen;
          plank.visible = point.y > WATER_Y - 0.6;
          spinQuaternion.setFromEuler(euler.set(motion.spin[0] * fallen, motion.spin[1] * fallen, motion.spin[2] * fallen));
          plank.position.copy(point).sub(half.pivot).applyQuaternion(inverse);
          plank.quaternion.copy(inverse).multiply(spinQuaternion).multiply(base.quaternion);
        });
      });
    };

    /** Pasos con miedo: avanza a tirones (casi se para entre paso y paso). */
    const hesitant = (progress: number) => clamp01(progress - (Math.sin(progress * Math.PI * 2 * 4) / (Math.PI * 2 * 4)) * 0.85);

    register('bridge', {
      period,
      livePeriod: safe ? tSafe + 1.3 : tRelief + 1.4,
      shot: () => ({
        // Desde el sur, por encima del desfiladero: se ve el puente y el rio a lo largo.
        target: walkerAt.clone().add(new T.Vector3(0, 0.4, 0)),
        camera: walkerAt.clone().add(new T.Vector3(3, 8, -11)),
      }),
      run: (s, time, delta, loop) => {
        // Un solo puente (va encima del camino).
        const side = 1;
        const active = world.rigs.bridges[0];
        void loop;

        cue(0.4, 'pasos', { gain: 0.6 });
        cue(tCross + 0.6, 'madera-crujido', { gain: 0.35 });
        cue(tCross + 3.6, 'madera-crujido', { gain: 0.45, rate: 0.9 });

        if (safe) {
          // Cruza entero (el puente se balancea y cruje un poco) y baja por el otro lado.
          cue(tCross + 5.8, 'madera-crujido', { gain: 0.4, rate: 1.1 });
          cue(tOff + 0.2, 'yuju');
          const sway = phase(s, tCross, tCross + 0.5) * (1 - phase(s, tOff - 0.4, tOff + 0.4));
          poseBridge(active, 0.014 * sway * Math.sin(9 * s) + 0.006 * sway, null, 1);
          const show = (frame: BotFrame) => {
            walkerAt.copy(frame.position);
            walker.show(time, delta, frame);
          };
          const heading = Math.atan2(bridge.east.x - bridge.west.x, bridge.east.z - bridge.west.z);

          if (s < tHead) {
            const point = approach.at((s - 0.4) * 1.4);
            show({ position: point.position, heading: point.heading, mood: s > 0.4 ? 'walk' : 'idle' });
            return;
          }

          if (s < tCross) {
            show({
              position: deckAt(side, 0.03),
              heading,
              face: 'scared',
              override: (parts) => {
                parts.head.rotation.x = 0.55;
                parts.head.rotation.y = Math.sin(s * 3) * 0.5;
                parts.body.rotation.x = 0.2;
                parts.armLeft.rotation.set(-0.6, 0, -0.5);
                parts.armRight.rotation.set(-0.6, 0, 0.5);
              },
            });
            return;
          }

          if (s < tOff) {
            const progress = hesitant((s - tCross) / CROSS_ALL);
            const step = progress * 34;
            const point = deckAt(side, lerp(0.03, 0.97, progress));
            const fromHead = Math.min(progress, 1 - progress) * bridge.length;
            point.y -= fromHead * 0.012 * sway;
            show({
              position: point,
              heading: heading + Math.sin(s * 1.3) * 0.12,
              face: 'scared',
              override: (parts) => {
                parts.body.position.y -= 0.07;
                parts.body.rotation.x = 0.22;
                parts.body.rotation.z = Math.sin(s * 2.6) * 0.1;
                parts.legLeft.rotation.x = Math.sin(step) * 0.35;
                parts.legRight.rotation.x = -Math.sin(step) * 0.35;
                parts.armLeft.rotation.set(-0.25, 0, -(1.25 + Math.sin(s * 6) * 0.25));
                parts.armRight.rotation.set(-0.25, 0, 1.25 + Math.sin(s * 6 + 1) * 0.25);
                parts.head.rotation.x = 0.38;
                parts.head.rotation.y = Math.sin(s * 1.7) * 0.4;
              },
            });
            return;
          }

          if (s < tSafe) {
            const point = offRoute.at((s - tOff) * 1.4);
            show({ position: point.position, heading: point.heading, mood: 'walk', face: 'happy' });
            return;
          }

          const end = offRoute.at(offRoute.length);
          show({ position: end.position, heading: end.heading, mood: 'relief', face: 'happy' });
          return;
        }

        cue(tCreak, 'madera-crujido', { gain: 1, rate: 0.8 });
        cue(tBreak, 'madera-rotura');
        cue(tBreak + 0.05, 'grito-caida');
        cue(tSplash, 'chapuzon');

        for (let beat = tDrift; beat < tClimb - 0.3; beat += 0.7) {
          cue(beat, 'chapoteo', { gain: 0.7, rate: 0.9 + ((beat * 7) % 1) * 0.3 });
        }

        cue(tClimb + 0.5, 'atrapar');
        cue(tShake, 'chapoteo', { rate: 1.5, gain: 0.6 });
        hopPoints.forEach((_point, index) => index < hops && cue(tWalk + (exitRoute.distanceTo(index) + 0.3) / 1.6, 'rebote', { gain: 0.5 }));
        cue(tRebuild + 1.6, 'madera-crujido', { gain: 0.4, rate: 1.3 });

        // Balanceo mientras cruza, temblor al crujir y caida al romperse; al final se recompone.
        let dropAngle = 0;

        if (s < tBreak) {
          const walking = phase(s, tCross, tCross + 0.5) * 0.012;
          const creaking = phase(s, tCreak, tBreak) * 0.03;
          dropAngle = (walking + creaking) * Math.sin(9 * (s - tBreak)) + walking * 0.6 * (s > tCross ? 1 : 0) * (1 - phase(s, tCreak, tBreak));
        } else {
          dropAngle = 1.32 * spring(s - tBreak, 2.6, 4.6) * (rebuilds ? 1 - smooth(phase(s, tRebuild, tRebuild + 1.6)) : 1);
        }

        const fallen = s >= tBreak && (!rebuilds || s < tRebuild + 1.6) ? s - tBreak : null;
        const rebuilt = rebuilds ? smooth(phase(s, tRebuild + 1.6, tRebuild + 2.2)) : 0;
        poseBridge(active, dropAngle, fallen, s < tBreak ? 1 : rebuilt);

        const deck = (u: number) => {
          // La pasarela baja un poco donde pisa (el balanceo).
          const point = deckAt(side, u);
          const fromHead = (u < 0.5 ? u : 1 - u) * bridge.length;
          point.y -= fromHead * Math.sin(dropAngle);
          return point;
        };
        const appear = appearing(s, period);
        const show = (frame: BotFrame) => {
          walkerAt.copy(frame.position);
          walker.show(time, delta, frame);
        };

        // 1) Hasta la cabeza del puente.
        if (s < tHead) {
          const point = approach.at((s - 0.4) * 1.4);
          // El ultimo paso es hacia el puente que toca (el de la izquierda o el de la derecha).
          const position =
            point.segment >= approach.points.length - 2 ? approach.points[approach.points.length - 2].clone().lerp(deckAt(side, 0.03), point.fraction) : point.position;
          show({ position, heading: point.heading, mood: s > 0.4 ? 'walk' : 'idle', scale: appear });
          return;
        }

        const heading = Math.atan2(bridge.east.x - bridge.west.x, bridge.east.z - bridge.west.z);

        // 2) Se asoma con miedo antes de cruzar.
        if (s < tCross) {
          show({
            position: deck(0.03),
            heading,
            face: 'scared',
            override: (parts) => {
              parts.head.rotation.x = 0.55;
              parts.head.rotation.y = Math.sin(s * 3) * 0.5;
              parts.body.rotation.x = 0.2;
              parts.armLeft.rotation.set(-0.6, 0, -0.5);
              parts.armRight.rotation.set(-0.6, 0, 0.5);
            },
          });
          return;
        }

        // 3) Cruza despacito, encogido y con los brazos abiertos para no caerse.
        if (s < tCreak) {
          const progress = hesitant((s - tCross) / (tCreak - tCross));
          const step = progress * 26;
          show({
            position: deck(lerp(0.03, BREAK_U, progress)),
            heading: heading + Math.sin(s * 1.3) * 0.12,
            face: 'scared',
            override: (parts) => {
              parts.body.position.y -= 0.07;
              parts.body.rotation.x = 0.22;
              parts.body.rotation.z = Math.sin(s * 2.6) * 0.1;
              parts.legLeft.rotation.x = Math.sin(step) * 0.35;
              parts.legRight.rotation.x = -Math.sin(step) * 0.35;
              parts.armLeft.rotation.set(-0.25, 0, -(1.25 + Math.sin(s * 6) * 0.25));
              parts.armRight.rotation.set(-0.25, 0, 1.25 + Math.sin(s * 6 + 1) * 0.25);
              parts.head.rotation.x = 0.38;
              parts.head.rotation.y = Math.sin(s * 1.7) * 0.4;
            },
          });
          return;
        }

        // 4) Cruje: se queda quieto temblando y mira abajo.
        if (s < tBreak) {
          const scare = phase(s, tBreak - 0.35, tBreak);
          show({
            position: deck(BREAK_U),
            heading,
            face: 'scared',
            override: (parts) => {
              parts.body.rotation.z = Math.sin(s * 40) * 0.04;
              parts.body.rotation.x = 0.15;
              parts.head.rotation.x = 0.7 - scare * 1;
              parts.armLeft.rotation.set(0, 0, -(0.6 + scare * 2));
              parts.armRight.rotation.set(0, 0, 0.6 + scare * 2);
            },
          });
          return;
        }

        // 5) Cae al rio pataleando.
        const breakPoint = deckAt(side, BREAK_U);

        if (s < tSplash) {
          const t = s - tBreak;
          show({
            position: new T.Vector3(breakPoint.x, breakPoint.y + 3 * t - 11 * t * t, breakPoint.z),
            heading,
            face: 'scared',
            mood: 'fly',
            pitch: -t * 1.6,
            shadow: false,
          });
          return;
        }

        const splashAt = new T.Vector3(breakPoint.x, WATER_Y + 0.05, breakPoint.z);
        splash.show(s - tSplash, splashAt, { life: 1.4 });
        splashFoam.show(s - tSplash, splashAt, { life: 1.6, spread: 1.6, rise: 0.4, size: 1.4 });
        splashRing.show(s - tSplash, splashAt, { life: 1.3, size: 2.6 });

        // 6) Se hunde, sale y el rio se lo lleva hasta las piedras mientras mueve los brazos como loco.
        const flail = (parts: MiiParts) => {
          parts.armLeft.rotation.set(Math.sin(s * 13) * 0.7, 0, -(2.5 + Math.sin(s * 11) * 0.55));
          parts.armRight.rotation.set(Math.sin(s * 13 + 2) * 0.7, 0, 2.5 + Math.sin(s * 11 + 1.7) * 0.55);
          parts.legLeft.rotation.x = Math.sin(s * 10) * 0.6;
          parts.legRight.rotation.x = -Math.sin(s * 10) * 0.6;
          parts.head.rotation.x = -0.35;
          parts.body.rotation.z = Math.sin(s * 6) * 0.15;
        };

        if (s < tClimb) {
          const sink = s < tDrift ? Math.sin(phase(s, tSplash, tDrift) * Math.PI) * 0.45 : 0;
          const progress = smooth(phase(s, tDrift, tClimb));
          const z = lerp(breakPoint.z, climbFrom.z, progress);
          const toCenter = smooth(phase(progress, 0, 0.15));
          const toStone = smooth(phase(progress, 0.8, 1));
          let x = lerp(breakPoint.x, gorgeCenter(z), toCenter) + Math.sin(progress * 9) * 0.4 * (1 - toStone);
          x = lerp(x, climbFrom.x, toStone);
          const position = new T.Vector3(x, WATER_Y - 0.32 - sink + Math.sin(s * 5) * 0.06, z);
          show({ position, heading: s * 1.4, face: 'scared', override: flail, shadow: false });

          if (s > tDrift) {
            const beat = (s - tDrift) % 0.7;
            const at = new T.Vector3(position.x, WATER_Y + 0.05, position.z);
            paddle.show(beat, at, { life: 0.6 });
            paddleRing.show(beat, at, { life: 0.7, size: 1 });
          }

          return;
        }

        paddle.hide();

        // 7) Se agarra a la piedra y se sube.
        if (s < tShake) {
          const progress = phase(s, tClimb, tShake);
          const lift = smooth(phase(progress, 0.25, 0.85));
          const top = stoneTop(middleStone);
          const position = climbFrom.clone().lerp(top, lift);
          position.y = lerp(climbFrom.y, top.y, smooth(phase(progress, 0.2, 0.7)));
          show({
            position,
            heading: Math.atan2(top.x - climbFrom.x, top.z - climbFrom.z),
            face: 'scared',
            pitch: 0.5 * (1 - lift),
            shadow: lift > 0.9,
            override: (parts) => {
              parts.armLeft.rotation.set(-2.4 + lift * 2, 0, -0.3);
              parts.armRight.rotation.set(-2.4 + lift * 2, 0, 0.3);
              parts.legLeft.rotation.x = Math.sin(s * 14) * 0.5 * (1 - lift);
              parts.legRight.rotation.x = -Math.sin(s * 14) * 0.5 * (1 - lift);
            },
          });
          return;
        }

        // 8) Se sacude el agua.
        const top = stoneTop(middleStone);

        if (s < tWalk) {
          shakeDrops.show(s - tShake, top.clone().add(new T.Vector3(0, 0.45, 0)), { life: 0.9 });
          show({
            position: top,
            heading: exitRoute.at(0.5).heading,
            face: 'dizzy',
            override: (parts) => {
              parts.body.rotation.y = Math.sin(s * 34) * 0.35;
              parts.head.rotation.z = Math.sin(s * 34 + 1) * 0.3;
              parts.armLeft.rotation.z = -(0.9 + Math.sin(s * 34) * 0.3);
              parts.armRight.rotation.z = 0.9 - Math.sin(s * 34) * 0.3;
            },
          });
          return;
        }

        // 9) Salta de piedra en piedra y sigue por el camino de abajo hasta la siguiente casilla.
        if (s < tRelief) {
          const point = exitRoute.at((s - tWalk) * 1.6);
          const hopping = point.segment < hops;
          const position = point.position;

          if (hopping) {
            position.y += Math.sin(point.fraction * Math.PI) * 0.4;
          }

          show({
            position,
            heading: point.heading,
            mood: hopping ? 'idle' : 'walk',
            override: hopping
              ? (parts) => {
                  parts.armLeft.rotation.z = -1.2;
                  parts.armRight.rotation.z = 1.2;
                  parts.legLeft.rotation.x = -Math.sin(point.fraction * Math.PI) * 0.5;
                  parts.legRight.rotation.x = -Math.sin(point.fraction * Math.PI) * 0.5;
                }
              : undefined,
          });
          return;
        }

        // 10) Respira aliviado (mientras el puente se recompone).
        const end = exitRoute.at(exitRoute.length);
        show({ position: end.position, heading: end.heading, mood: 'relief', face: 'sad', scale: appear });
      },
    });
  }

  /* -------------------------- La cancela a patadas ------------------------- */
  if (want('gate')) {
    const gateIndex = nearestOnMain(ISLAND_SPOTS.gate.x, ISLAND_SPOTS.gate.z).index;
    const gatePoint = main[gateIndex];
    // Hacia donde sigue el camino (vector con y = 0: pathDirection solo da x y z).
    const flat = pathDirection(main, gateIndex);
    const direction = new T.Vector3(flat.x, 0, flat.z);
    const heading = Math.atan2(direction.x, direction.z);
    const right = sideOf(heading);
    const start = challengeSlot('gate');
    const kicker = bot('#1e88e5');
    const kickerAt = onSlot(start);
    const leaves = world.rigs.gateLeaves;
    const { closed, swing } = gateSwing(T, world);
    const approach = new Route([onSlot(start), ...along(main, start.at + 1, gateIndex - 2)]);
    const through = new Route(along(main, gateIndex - 2, gateIndex + 18));
    const tFront = 0.4 + approach.length / 1.4;
    // Dos patadas que solo la hacen temblar y a la tercera se abre de golpe. En la partida, si no se abre ('shut'),
    // las tres la hacen temblar y se queda con las ganas; si se abre se queda abierta (luego sigue andando el).
    const shut = live?.variant === 'shut';
    const kicks = [0, 1, 2].map((kick) => tFront + 0.9 + kick * 1.55);
    const IMPACT = 0.5;
    const tOpen = shut ? Infinity : kicks[2] + IMPACT;
    const tThrough = kicks[2] + IMPACT + 1.9;
    const tRebuild = live ? Infinity : tThrough + through.length / 1.5 + 0.5;
    const period = tThrough + through.length / 1.5 + 0.5 + 1.6;
    const dust = new Puffs(T, scene, soft, 7, dustColor, 21);
    const splinters = new Burst(T, scene, 10, new T.BoxGeometry(0.05, 0.05, 0.22), material('#2e7d32'), {
      speed: 2,
      up: 3,
      seed: 22,
      size: [0.7, 1.2],
      push: { x: direction.x, z: direction.z },
    });
    const gateBase = new T.Vector3(gatePoint.x, gatePoint.y + 0.1, gatePoint.z);

    register('gate', {
      period,
      livePeriod: shut ? kicks[2] + IMPACT + 1.8 : tThrough,
      shot: () => {
        // Cerca, por detras del que da las patadas y un poco de lado.
        const target = kickerAt.clone().addScaledVector(direction, 1.2);
        target.y += 0.6;
        return { target, camera: kickerAt.clone().addScaledVector(direction, -3.6).addScaledVector(right, 1.8).add(new T.Vector3(0, 2.1, 0)) };
      },
      run: (s, time, delta) => {
        cue(0.4, 'pasos', { gain: 0.6 });
        kicks.forEach((kick, index) => cue(kick + IMPACT, index < 2 || shut ? 'patada' : 'cancela-abrir', { gain: index < 2 ? 0.8 + index * 0.2 : 1 }));
        cue(tOpen + 0.4, 'yuju');
        cue(tThrough, 'pasos', { gain: 0.6 });
        cue(tRebuild, 'madera-crujido', { gain: 0.5, rate: 1.2 });

        if (shut) {
          cue(kicks[2] + IMPACT + 0.5, 'trombon-triste');
        }

        // Hojas: tiemblan con cada patada y a la tercera se abren de golpe; al final se vuelven a cerrar.
        const shake = kicks.slice(0, shut ? 3 : 2).reduce((sum, kick, index) => {
          const t = s - kick - IMPACT;
          return t < 0 ? sum : sum + 0.1 * (index + 1) * Math.exp(-5 * t) * Math.sin(34 * t);
        }, 0);
        const open = s < tOpen ? 0 : Math.max(0, spring(s - tOpen, 3.5, 8));
        const close = live ? 0 : smooth(phase(s, tRebuild, tRebuild + 1.2));
        leaves.forEach((leaf, index) => (leaf.rotation.y = closed[index] + Math.sign(swing[index]) * shake + swing[index] * open * (1 - close)));

        const lastImpact = [...kicks].reverse().find((kick) => s >= kick + IMPACT);
        dust.show(lastImpact === undefined ? -1 : s - lastImpact - IMPACT, gateBase, { life: 1, spread: 0.9, rise: 0.5, size: 0.7, opacity: 0.6 });
        splinters.show(s - tOpen, new T.Vector3(gatePoint.x, gatePoint.y + 0.8, gatePoint.z), { life: 1.6, floor: gatePoint.y + 0.05 });
        const appear = appearing(s, period);
        const show = (frame: BotFrame) => {
          kickerAt.copy(frame.position);
          kicker.show(time, delta, frame);
        };

        if (s < tFront) {
          const point = approach.at((s - 0.4) * 1.4);
          show({ position: point.position, heading: point.heading, mood: s > 0.4 ? 'walk' : 'idle', scale: appear });
          return;
        }

        const front = approach.at(approach.length).position;

        if (s < tOpen + 0.35) {
          // Patada: da un paso atras cogiendo impulso, levanta la pierna y la estira contra la cancela.
          const kick = [...kicks].reverse().find((at) => s >= at);
          const q = kick === undefined ? -1 : s - kick;
          const wind = smooth(phase(q, 0, 0.38)) * (1 - smooth(phase(q, 0.38, 0.5)));
          const strike = smooth(phase(q, 0.38, 0.5)) * (1 - smooth(phase(q, 0.7, 1.1)));
          const position = front.clone().addScaledVector(direction, -wind * 0.22 + strike * 0.12);
          position.y += strike * 0.06;
          // Sin abrirse: tras la ultima patada se queda chafado.
          const gaveUp = shut && s > kicks[2] + 1.2;
          show({
            position,
            heading,
            face: gaveUp ? 'sad' : 'angry',
            mood: gaveUp ? 'sad' : undefined,
            override: gaveUp ? undefined : (parts) => {
              parts.legRight.rotation.x = wind * 1.1 - strike * 1.75;
              parts.legLeft.rotation.x = strike * 0.2;
              parts.body.rotation.x = wind * 0.15 - strike * 0.3;
              parts.armLeft.rotation.set(-0.5 - strike * 0.7, 0, -(0.45 + strike * 0.6));
              parts.armRight.rotation.set(wind * 0.8, 0, 0.55 + strike * 0.4);
              parts.head.rotation.x = 0.12;
            },
          });
          return;
        }

        if (s < tThrough) {
          show({ position: front, heading, mood: 'happy', face: 'happy' });
          return;
        }

        const point = through.at((s - tThrough) * 1.5);
        show({ position: point.position, heading: point.heading, mood: s < tRebuild - 0.5 ? 'walk' : 'idle', face: 'happy', scale: appear });
      },
    });
  }

  /* ------------------------------ Los cofres ------------------------------- */
  if (want('chests')) {
    const start = challengeSlot('chests');
    const opener = bot('#fb8c00');
    const openerAt = onSlot(start);
    const chests = world.rigs.chests;
    // Los tres sitios de los cofres (al barajarse, cada cofre acaba en uno).
    const homes = chests.map((chest) => chest.group.position.clone());
    const turns = chests.map((chest) => chest.group.rotation.y);
    const frontOf = (spot: number) => new T.Vector3(Math.sin(turns[spot]), 0, Math.cos(turns[spot]));
    const standAt = (spot: number) => {
      const stand = homes[spot].clone().addScaledVector(frontOf(spot), 0.8);
      stand.y = terrainHeight(stand.x, stand.z) + 0.03;
      return stand;
    };
    const coins = new Burst(T, scene, 16, new T.CylinderGeometry(0.09, 0.09, 0.03, 12), new T.MeshStandardMaterial({ color: '#ffd23f', metalness: 0.6, roughness: 0.3, emissive: '#7a5a00', emissiveIntensity: 0.4 }), {
      speed: 1.5,
      up: 5,
      seed: 31,
    });
    const sparkle = new Puffs(T, scene, soft, 10, '#fff2a8', 32);
    const glow = new T.Sprite(new T.SpriteMaterial({ map: soft, color: '#ffd23f', transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
    glow.visible = false;
    scene.add(glow);
    const dust = new Puffs(T, scene, soft, 8, '#b9b2a6', 33);
    const fly = new Burst(T, scene, 1, new T.SphereGeometry(0.04, 6, 4), material('#222222'), { speed: 0.3, up: 0.5, seed: 34 });

    // Escorpion: cuerpo, pinzas, patas y la cola curvada con el aguijon.
    const scorpion = new T.Group();
    {
      const shell = material('#d84315');
      const dark = material('#8d2a0a');
      const add = (geometry: ThreeModule.BufferGeometry, mat: ThreeModule.Material, position: [number, number, number], scale: [number, number, number] = [1, 1, 1], rotation: [number, number, number] = [0, 0, 0]) => {
        const part = new T.Mesh(geometry, mat);
        part.position.set(...position);
        part.scale.set(...scale);
        part.rotation.set(...rotation);
        part.castShadow = true;
        scorpion.add(part);
        return part;
      };
      add(new T.SphereGeometry(0.16, 14, 10), shell, [0, 0.1, 0], [1, 0.55, 1.5]);

      for (let segment = 0; segment < 5; segment += 1) {
        const angle = (segment / 4) * Math.PI * 0.85;
        add(new T.SphereGeometry(0.07 - segment * 0.005, 10, 8), shell, [0, 0.12 + Math.sin(angle) * 0.28, -0.22 - Math.cos(angle) * 0.18 + 0.18]);
      }

      add(new T.ConeGeometry(0.04, 0.12, 8), dark, [0, 0.36, 0.08], [1, 1, 1], [Math.PI * 0.7, 0, 0]);

      for (const sideSign of [-1, 1]) {
        const claw = new T.Group();
        claw.position.set(sideSign * 0.12, 0.1, 0.2);
        scorpion.add(claw);
        const arm = new T.Mesh(new T.CylinderGeometry(0.025, 0.025, 0.18, 6), shell);
        arm.rotation.x = Math.PI / 2;
        arm.position.z = 0.09;
        claw.add(arm);
        const pincer = new T.Mesh(new T.SphereGeometry(0.07, 10, 8), shell);
        pincer.scale.set(1, 0.6, 1.3);
        pincer.position.z = 0.22;
        claw.add(pincer);
        claw.userData['side'] = sideSign;

        for (let leg = 0; leg < 3; leg += 1) {
          add(new T.CylinderGeometry(0.015, 0.015, 0.2, 5), dark, [sideSign * 0.16, 0.05, -0.08 + leg * 0.09], [1, 1, 1], [0, 0, sideSign * 1.1]);
        }
      }

      for (const sideSign of [-1, 1]) {
        add(new T.SphereGeometry(0.025, 8, 6), material('#111111'), [sideSign * 0.05, 0.17, 0.2]);
      }
    }
    scorpion.visible = false;
    scene.add(scorpion);

    // Tiempos: se barajan (3 cambios), el bot va al que le toca, lo abre y al final todo vuelve a su sitio.
    const tShuffle = 0.6;
    const SWAP = 0.6;
    const tArrive = tShuffle + 3 * SWAP + 0.4;
    const longest = Math.max(...[0, 1, 2].map((spot) => new Route(overGround(onSlot(start), standAt(spot))).length));
    const tFront = tArrive + longest / 1.4;
    const tLid = tFront + 0.9;
    const tReveal = tLid + 0.2;
    const tRebuild = tReveal + 4.6;
    const tHome = tRebuild + 0.9;
    const period = tHome + 1.4;
    let shotTarget = homes[1].clone();
    let shotFront = frontOf(1);

    register('chests', {
      period,
      // En la partida el barajado ya paso (al empezar): llega andando al cofre que ha elegido y lo abre.
      liveStart: tArrive,
      livePeriod: tReveal + 2.8,
      shot: () => {
        const target = shotTarget.clone().add(new T.Vector3(0, 0.5, 0));
        const side = new T.Vector3(shotFront.z, 0, -shotFront.x);
        return { target, camera: target.clone().addScaledVector(shotFront, 5).addScaledVector(side, 1.6).add(new T.Vector3(0, 2.6, 0)) };
      },
      run: (s, time, delta, loop) => {
        // Cada vuelta: un barajado distinto, se abre un sitio distinto y sale algo distinto (monedas, nada o el
        // escorpion). En la partida lo que hay en cada cofre se sortea igual.
        const random = seeded(500 + loop);
        const pairs: Array<[number, number]> = [];
        const spotOf = [0, 1, 2];

        for (let swap = 0; swap < (live ? 0 : 3); swap += 1) {
          const a = Math.floor(random() * 3);
          const b = (a + 1 + Math.floor(random() * 2)) % 3;
          pairs.push([a, b]);
        }

        // Donde esta cada cofre en el instante s.
        const positions = homes.map((home) => home.clone());
        const rotations = [...turns];
        pairs.forEach(([a, b], index) => {
          const from = tShuffle + index * SWAP;
          const u = smooth(phase(s, from, from + SWAP));
          const chestA = spotOf.indexOf(a);
          const chestB = spotOf.indexOf(b);

          if (s >= from) {
            // Uno pasa por delante y el otro por detras.
            const out = Math.sin(u * Math.PI) * 0.75;
            positions[chestA] = homes[a].clone().lerp(homes[b], u).addScaledVector(frontOf(a), out);
            positions[chestB] = homes[b].clone().lerp(homes[a], u).addScaledVector(frontOf(a), -out);
            positions[chestA].y += Math.sin(u * Math.PI) * 0.12;
            rotations[chestA] = lerp(turns[a], turns[b], u);
            rotations[chestB] = lerp(turns[b], turns[a], u);
          }

          if (s >= from + SWAP) {
            spotOf[chestA] = b;
            spotOf[chestB] = a;
          }

          cue(from, 'cubilete-deslizar', { gain: 1.6, rate: 0.7 });
        });

        // Al final vuelven a su sitio de siempre.
        const back = smooth(phase(s, tHome, tHome + 0.8));
        cue(tHome, 'cubilete-deslizar', { gain: 1.4, rate: 0.6 });
        chests.forEach((chest, index) => {
          const current = s >= tShuffle + 3 * SWAP ? homes[spotOf[index]] : positions[index];
          chest.group.position.copy(current).lerp(homes[index], back);
          chest.group.rotation.y = lerp(s >= tShuffle + 3 * SWAP ? turns[spotOf[index]] : rotations[index], turns[index], back);
        });

        const contents = ['gold', 'empty', 'scorpion'] as const;
        const content = live ? (contents.find((item) => item === live.variant) ?? 'empty') : contents[loop % 3];
        const spot = live ? Math.min(2, Math.max(0, live.spot ?? 1)) : (loop + 1) % 3;
        const chest = chests[spotOf.indexOf(spot)];
        const center = homes[spot];
        const facing = turns[spot];
        const front = frontOf(spot);
        const stand = standAt(spot);
        const route = new Route(overGround(onSlot(start), stand));
        const towards = Math.atan2(-front.x, -front.z);
        const appear = appearing(s, period);
        shotTarget = s < tArrive ? homes[1].clone() : center.clone();
        shotFront = s < tArrive ? frontOf(1) : front;

        cue(tArrive, 'pasos', { gain: 0.6 });
        cue(tLid, 'cofre-abrir');
        cue(tReveal, content === 'gold' ? 'monedas' : content === 'empty' ? 'polvo' : 'escorpion');
        cue(tReveal + 0.5, content === 'gold' ? 'yuju' : content === 'empty' ? 'trombon-triste' : 'grito-caida', content === 'scorpion' ? { rate: 1.6, gain: 0.5 } : undefined);
        cue(tRebuild, 'cofre-abrir', { rate: 0.8, gain: 0.6 });

        // La tapa: tiembla un poco, se abre de golpe y al final se cierra.
        chests.forEach((other) => (other.lid.rotation.x = 0));
        const rattle = s > tFront + 0.3 && s < tLid ? -Math.abs(Math.sin(s * 30)) * 0.06 : 0;
        chest.lid.rotation.x = rattle - 1.9 * clamp01(spring(s - tLid, 5, 7)) * (1 - smooth(phase(s, tRebuild, tRebuild + 0.8)));

        const inside = center.clone().add(new T.Vector3(0, 0.6, 0));
        const life = tRebuild + 0.8 - tReveal;
        coins.show(content === 'gold' ? s - tReveal : -1, inside, { life, gravity: 12, floor: center.y + 0.02, fade: 0.6 });
        sparkle.show(content === 'gold' && s < tRebuild ? (s - tReveal) % 1.2 : -1, inside, { life: 1.2, spread: 0.7, rise: 1.2, size: 0.35, opacity: 0.9 });
        glow.visible = content === 'gold' && s > tLid && s < tRebuild + 0.8;
        glow.position.copy(inside);
        glow.scale.setScalar(1.8 + Math.sin(s * 6) * 0.2);
        (glow.material as ThreeModule.SpriteMaterial).opacity = 0.7 * (1 - phase(s, tRebuild, tRebuild + 0.8));
        dust.show(content === 'empty' ? s - tReveal : -1, inside, { life: 1.8, spread: 0.8, rise: 1.4, size: 0.9, opacity: 0.7 });
        fly.show(content === 'empty' ? s - tReveal : -1, inside, { life: 2.2, gravity: -0.3 });

        // Escorpion: salta del cofre, persigue un poco al bot con las pinzas en alto y vuelve a meterse.
        scorpion.visible = content === 'scorpion' && s > tReveal && s < tRebuild + 0.6;

        if (scorpion.visible) {
          const out = smooth(phase(s, tReveal, tReveal + 0.45));
          const chase = smooth(phase(s, tReveal + 0.6, tReveal + 1.6));
          const back = smooth(phase(s, tRebuild - 0.3, tRebuild + 0.5));
          const landing = center.clone().addScaledVector(front, 0.55 + chase * 0.8);
          landing.y = terrainHeight(landing.x, landing.z) + 0.02;
          const position = inside.clone().lerp(landing, out);
          position.y += Math.sin(out * Math.PI) * 0.5;
          position.lerp(inside, back);
          position.y += Math.sin(back * Math.PI) * 0.4;
          scorpion.position.copy(position);
          scorpion.rotation.set(0, facing + (back > 0 ? Math.PI : 0), 0);
          scorpion.scale.setScalar(1.4 * (1 - phase(back, 0.8, 1)));
          scorpion.children.forEach((child) => {
            if (child.userData['side']) {
              child.rotation.y = child.userData['side'] * (0.3 + Math.sin(s * 14) * 0.3);
              child.rotation.x = -0.3 - chase * 0.4;
            }
          });
        }

        const show = (frame: BotFrame) => {
          openerAt.copy(frame.position);
          opener.show(time, delta, frame);
        };

        if (s < tArrive) {
          // El barajado es al empezar la partida (nadie lo espera): el jugador aparece despues, cuando cae en la casilla.
          show({ position: onSlot(start), heading: 0, scale: 0 });
          return;
        }

        if (s < tFront) {
          const point = route.at((s - tArrive) * 1.4);
          const arrived = (s - tArrive) * 1.4 >= route.length;
          show({ position: point.position, heading: arrived ? towards : point.heading, mood: arrived ? 'idle' : 'walk', scale: live ? 1 : smooth(phase(s, tArrive, tArrive + 0.4)) });
          return;
        }

        if (s < tReveal + 0.3) {
          // Se agacha y mete las manos en la tapa.
          const reach = smooth(phase(s, tFront, tFront + 0.4));
          show({
            position: stand,
            heading: towards,
            override: (parts) => {
              parts.body.rotation.x = 0.35 * reach;
              parts.body.position.y -= 0.06 * reach;
              parts.armLeft.rotation.set(-1.5 * reach, 0, -0.2);
              parts.armRight.rotation.set(-1.5 * reach, 0, 0.2);
              parts.head.rotation.x = 0.25 * reach;
            },
          });
          return;
        }

        if (content === 'gold') {
          show({ position: stand, heading: towards, mood: s < tRebuild ? 'happy' : 'idle', face: 'happy', scale: appear });
          return;
        }

        if (content === 'empty') {
          show({ position: stand, heading: towards, mood: 'sad', face: 'sad', scale: appear });
          return;
        }

        // Escorpion: da un salto hacia atras del susto y sale corriendo.
        const jump = phase(s, tReveal + 0.3, tReveal + 0.8);
        const flee = phase(s, tReveal + 0.8, tReveal + 2.6);
        const position = stand.clone().addScaledVector(front, jump * 0.6 + flee * 2.2);
        position.y = terrainHeight(position.x, position.z) + 0.03 + Math.sin(jump * Math.PI) * 0.35;
        const running = flee > 0 && flee < 1;
        show({
          position,
          heading: running ? towards + Math.PI : towards,
          mood: running ? 'run' : 'idle',
          face: 'scared',
          scale: appear,
          override: running
            ? undefined
            : (parts) => {
                parts.armLeft.rotation.set(-0.3, 0, -2.6);
                parts.armRight.rotation.set(-0.3, 0, 2.6);
                parts.body.rotation.x = -0.15;
              },
        });
      },
    });
  }

  /* ------------------------------- El geiser ------------------------------- */
  if (want('geyser')) {
    const geyser = world.rigs.geyser;
    geyser.busy = true;
    const start = challengeSlot('geyser');
    // En la partida, la casilla donde cae la manda el servidor.
    const landing = live?.spot !== undefined ? slots[live.spot] : null;
    const forward = landing || mainSlot(start.number + 8);
    const backward = landing || mainSlot(start.number - 6);
    const rider = bot('#8e24aa');
    const riderAt = onSlot(start);
    const mouth = new T.Vector3(geyser.x, geyser.base + 0.78, geyser.z);
    const toGeyser = new T.Vector3(geyser.x - start.x, 0, geyser.z - start.z).normalize();
    const edge = new T.Vector3(geyser.x, 0, geyser.z).addScaledVector(toGeyser, -1.6);
    edge.y = terrainHeight(edge.x, edge.z) + 0.03;
    const route = new Route(overGround(onSlot(start), edge));
    const moundHome = geyser.mound.position.clone();
    const bubbles = new Burst(T, scene, 6, drop, waterDrop, { speed: 0.6, up: 2.4, seed: 41, size: [0.6, 1] });
    const spray = new Burst(T, scene, 36, drop, waterDrop, { speed: 3.2, up: 2, seed: 42, size: [0.8, 1.8] });
    const steam = new Puffs(T, scene, soft, 12, '#ffffff', 43);
    const rumbleSteam = new Puffs(T, scene, soft, 5, '#ffffff', 44);
    const ripple = new Ripple(T, scene);
    const landingDust = new Puffs(T, scene, soft, 8, dustColor, 45);

    const tEdge = 0.4 + route.length / 1.4;
    const tOn = tEdge + 0.5;
    const tBlow = tOn + 2.6;
    const FLIGHT = 2.5;
    const tLand = tBlow + FLIGHT;
    const period = tLand + 3.4;
    let flightSide = new T.Vector3(1, 0, 0);
    let flying = 0;

    register('geyser', {
      period,
      livePeriod: tLand + 1.8,
      shot: () => {
        // De lado; mientras vuela, se aleja un poco para que quepa entero y le sigue hasta la casilla.
        const target = riderAt.clone().add(new T.Vector3(0, 0.6, 0));
        return { target, camera: target.clone().addScaledVector(flightSide, 7 + flying * 6).add(new T.Vector3(0, 3 + flying * 2, 0)) };
      },
      run: (s, time, delta, loop) => {
        // En la partida sale el dado: 4-6 hacia delante (+8), 1-3 hacia atras (−6). Aqui se van turnando.
        const ahead = live ? live.variant !== 'back' : loop % 2 === 0;
        const target = onSlot(ahead ? forward : backward);
        const appear = appearing(s, period);
        const away = Math.atan2(target.x - mouth.x, target.z - mouth.z);
        flightSide = sideOf(away);
        flying = smooth(phase(s, tBlow, tBlow + 0.6)) * (1 - smooth(phase(s, tLand, tLand + 1)));

        cue(0.4, 'pasos', { gain: 0.6 });
        cue(tEdge, 'salto-carril', { gain: 0.6 });
        cue(tOn, 'retumbar');
        cue(tBlow, 'geiser');
        cue(tBlow + 0.15, 'grito-caida');
        cue(tLand, 'golpe-tierra');

        // Retumba (el monticulo tiembla y burbujea) y luego estalla un chorro enorme que se va apagando.
        const rumble = phase(s, tOn, tBlow) * (s < tBlow ? 1 : 0);
        geyser.mound.position.set(moundHome.x + Math.sin(s * 53) * 0.04 * rumble, moundHome.y + Math.abs(Math.sin(s * 37)) * 0.05 * rumble, moundHome.z + Math.cos(s * 47) * 0.04 * rumble);
        bubbles.show(rumble > 0 ? (s - tOn) % 0.45 : -1, mouth, { life: 0.45 });
        rumbleSteam.show(rumble > 0 ? (s - tOn) % 1.1 : -1, mouth, { life: 1.1, spread: 0.5, rise: 1.6, size: 0.9 + rumble, opacity: 0.6 });

        const blown = s - tBlow;
        const height = blown < 0 ? 0 : 13 * easeOut(phase(blown, 0, 0.3)) * (1 - smooth(phase(blown, 1.8, 3.6)));
        const width = 1.9 - phase(blown, 0, 1.6) * 0.8;
        geyser.jet.visible = height > 0.1;
        geyser.jet.scale.set(width, Math.max(0.01, height), width);
        geyser.jet.position.set(geyser.x, geyser.base + 0.7 + height / 2, geyser.z);
        spray.show(blown - 0.25, new T.Vector3(geyser.x, geyser.base + 0.7 + 13, geyser.z), { life: 2.6, gravity: 9 });
        steam.show(blown, mouth, { life: 2.8, spread: 3.2, rise: 3, size: 3.2, opacity: 0.75 });
        ripple.show(blown, new T.Vector3(geyser.x, geyser.base + 0.1, geyser.z), { life: 1.2, size: 4 });
        landingDust.show(s - tLand, target, { life: 1.2, spread: 1.1, rise: 0.4, size: 0.9, opacity: 0.7 });
        const show = (frame: BotFrame) => {
          riderAt.copy(frame.position);
          rider.show(time, delta, frame);
        };

        if (s < tEdge) {
          const point = route.at((s - 0.4) * 1.4);
          show({ position: point.position, heading: point.heading, mood: s > 0.4 ? 'walk' : 'idle', scale: appear });
          return;
        }

        const toMouth = Math.atan2(mouth.x - edge.x, mouth.z - edge.z);

        if (s < tOn) {
          // Salta encima del monticulo.
          const hop = phase(s, tEdge, tOn);
          const position = edge.clone().lerp(mouth, hop);
          position.y += Math.sin(hop * Math.PI) * 0.5;
          show({ position, heading: toMouth });
          return;
        }

        if (s < tBlow) {
          // Tiembla de miedo con las rodillas juntas.
          show({
            position: mouth.clone().add(new T.Vector3(0, Math.abs(Math.sin(s * 37)) * 0.03 * rumble, 0)),
            heading: toMouth + angleDiff(toMouth, away) * smooth(phase(s, tOn, tOn + 0.6)),
            face: 'scared',
            override: (parts) => {
              parts.legLeft.rotation.z = 0.12 + Math.sin(s * 30) * 0.06;
              parts.legRight.rotation.z = -0.12 - Math.sin(s * 30) * 0.06;
              parts.armLeft.rotation.set(-0.9, 0, -0.55);
              parts.armRight.rotation.set(-0.9, 0, 0.55);
              parts.body.rotation.z = Math.sin(s * 40) * 0.04;
              parts.head.rotation.x = 0.5;
            },
          });
          return;
        }

        if (s < tLand) {
          // Sale disparado con el chorro y vuela dando volteretas hasta la casilla.
          const u = blown / FLIGHT;
          const position = mouth.clone().lerp(target, u);
          position.y = lerp(mouth.y, target.y, u) + 4 * 14 * u * (1 - u);
          show({ position, heading: away, mood: 'fly', face: 'scared', pitch: (ahead ? 1 : -1) * u * Math.PI * 4, shadow: false });
          return;
        }

        const landed = s - tLand;
        const squash = landed < 0.35 ? 1 - Math.sin((landed / 0.35) * Math.PI) * 0.35 : 1;
        show({ position: target, heading: away, mood: landed > 0.35 ? 'dizzy' : 'idle', pose: landed > 0.35 ? 'ground-sit' : 'stand', face: 'dizzy', squash, scale: appear });
      },
    });
  }

  /* ------------------------ El desprendimiento de rocas -------------------- */
  if (want('boulders')) {
    const rocks = world.rigs.rocks;
    const boulder = rocks[0];
    const home = boulder.userData['home'] as V3;
    const homeRotation = boulder.userData['homeRotation'] as ThreeModule.Euler;
    const homeScale = boulder.scale.x;
    const radius = homeScale * 0.95;
    // La casilla de las rocas y la de detras (la de debajo de la pedrera): los que esten en las dos bajan corriendo
    // ROCK_BACK casillas. La roca rueda ROCK_EXIT casillas y en esa se sale del camino por la derecha.
    const ROCK_BACK = 13;
    const ROCK_EXIT = 11;
    const start = challengeSlot('boulders');
    const above = mainSlot(start.number + 1);
    // En la demostracion huyen dos (papel 0 = el de la casilla de las rocas, 1 = el de la de detras). En la partida, uno
    // por cada jugador que este en el camino de la roca (desde su casilla, `from`) y todos acaban en la de abajo.
    const runnerRoles = live ? live.cast.map((_look, role) => role) : [1, 0];
    const runners = runnerRoles.map((role, index) => bot(['#fdd835', '#43a047'][index % 2], role));
    const runnerSlots = live
      ? runnerRoles.map((role) => {
          const sent = live.from?.[role];
          const slot = sent !== undefined && sent !== null ? slots[sent] : null;
          return slot && slot.route === 'main' ? slot : start;
        })
      : [above, start];
    // En la partida corren uno al lado del otro (si no, al juntarse en la misma casilla se taparian).
    const lane = (index: number) => (live ? (index - (runners.length - 1) / 2) * 0.5 : 0);
    const firstRunner = () => Math.max(0, runnerRoles.findIndex((role) => !absent(role)));
    // Donde se para cada uno (en la partida lo manda el servidor; con el mercado caido corren el doble).
    const stopSlots = runnerSlots.map((slot, index) => {
      const sent = live?.stops?.[runnerRoles[index]];
      const fromServer = sent !== undefined && sent !== null ? slots[sent] : null;
      return fromServer && fromServer.route === 'main' ? fromServer : mainSlot(Math.max(0, slot.number - ROCK_BACK));
    });
    const exitSlot = mainSlot(start.number - ROCK_EXIT);

    // Cae al camino un poco por encima de la casilla de debajo de la pedrera y baja rodando hasta pasar las dos.
    const landIndex = above.at + 4;
    const route = new Route(along(main, landIndex, Math.max(0, Math.min(...stopSlots.map((slot) => slot.at)) - 14), radius));
    const exitDistance = route.distanceTo(landIndex - exitSlot.at);
    const runnerStart = runnerSlots.map((slot) => route.distanceTo(landIndex - slot.at));
    const runnerStop = stopSlots.map((slot) => route.distanceTo(landIndex - slot.at));

    // Se sale por la derecha (segun va), en diagonal.
    const exitPoint = route.at(exitDistance);
    const exitDirection = forwardOf(exitPoint.heading - 0.8);

    // Rodando cuesta abajo: arranca despacio y va cogiendo velocidad.
    const rolled = (t: number) => 7 * (t - 0.5 * (1 - Math.exp(-t / 0.5)));
    const timeFor = (distance: number) => {
      let t = 0;

      while (rolled(t) < distance && t < 30) {
        t += 0.01;
      }

      return t;
    };
    const tRumble = 1;
    const tTip = tRumble + 1.6;
    const LEAP = 0.8;
    const tRoll = tTip + LEAP;
    const tExit = tRoll + timeFor(exitDistance);

    // Fuera del camino: sigue recto rodando por el suelo y, al acabarse la colina, sale volando y se rompe en el aire.
    const fall: V3[] = [];
    {
      const speed = 7 * (1 - Math.exp(-(tExit - tRoll) / 0.5));
      let vy = 1.6;
      const position = exitPoint.position.clone();
      let airborne = 0;

      for (let step = 0; step < 150; step += 1) {
        position.addScaledVector(exitDirection, speed / 60);
        vy -= 14 / 60;
        position.y += vy / 60;
        const ground = terrainHeight(position.x, position.z) + radius;

        if (position.y < ground) {
          position.y = ground;
          vy = Math.max(0, vy);
        }

        fall.push(position.clone());
        airborne = position.y - ground > 0.6 ? airborne + 1 : 0;

        // Un momento en el aire (o, si no deja de tocar el suelo, al rato) y se parte.
        if (airborne > 14 || (step > 70 && position.y - ground > 0.2)) {
          break;
        }
      }
    }
    const tShatter = tExit + fall.length / 60;
    const shatterAt = fall[fall.length - 1].clone();
    const runnerTimes = runnerStop.map((stop, index) => tRoll + 0.25 + timeFor(stop - runnerStart[index]) * 1.1);
    const tRebuild = Math.max(tShatter + 2.5, ...runnerTimes.map((t) => t + 3));
    const period = tRebuild + 1.6;

    const pebbles = new Burst(T, scene, 7, rockBit, gray, { speed: 1.2, up: 1.5, seed: 51, size: [0.5, 1] });
    const ledgeDust = new Puffs(T, scene, soft, 6, dustColor, 52);
    const rollDust = new Puffs(T, scene, soft, 6, dustColor, 53);
    const landDust = new Puffs(T, scene, soft, 8, dustColor, 56);
    const shards = new Burst(T, scene, 16, rockBit, gray, { speed: 3.4, up: 3.5, seed: 57, size: [1.6, 3.4], push: { x: exitDirection.x, z: exitDirection.z } });
    const shatterDust = new Puffs(T, scene, soft, 10, dustColor, 58);
    const toPath = new T.Vector3(route.points[0].x - home.x, 0, route.points[0].z - home.z).normalize();
    const previous = new T.Vector3();
    const step = new T.Vector3();
    const turn = new T.Quaternion();
    const spin = new T.Vector3();
    const rockAt = home.clone();
    const travel = toPath.clone();
    const runnersAt = runnerSlots.map(onSlot);

    /** Cuanto ha corrido cada uno (huye por delante de la roca hasta su casilla, ROCK_BACK mas abajo). */
    const runnerDistance = (index: number, s: number) => {
      const t = s - tRoll - 0.25;
      const own = t < 0 ? 0 : 6.4 * (t - 0.25 * (1 - Math.exp(-t / 0.25)));
      const rockDistance = s < tRoll ? -10 : Math.min(rolled(s - tRoll), exitDistance);
      // Siempre por delante de la roca (en la partida van en paralelo, casi a la par).
      const raw = Math.max(runnerStart[index] + own, rockDistance + 1.4 + index * (live ? 0.3 : 1.2));
      const stop = runnerStop[index];
      // Frena poco a poco al llegar a donde se para.
      return raw < stop - 1.2 ? raw : stop - 1.2 * Math.exp(-(raw - (stop - 1.2)) / 1.2);
    };

    register('boulders', {
      period,
      shot: () => {
        // Detras de la roca y un poco de lado: la camara gira con ella en cada curva.
        const side = new T.Vector3(travel.z, 0, -travel.x);
        return { target: rockAt.clone().add(new T.Vector3(0, 0.6, 0)), camera: rockAt.clone().addScaledVector(travel, -8).addScaledVector(side, 4).add(new T.Vector3(0, 5, 0)) };
      },
      run: (s, time, delta) => {
        const rumble = s > tRumble && s < tTip ? phase(s, tRumble, tRumble + 0.6) : 0;
        const appear = appearing(s, period);

        cue(tRumble, 'retumbar');
        cue(tRoll, 'golpe-tierra');
        cue(tRoll + 0.05, 'roca-rodar');
        cue(tRoll + 2.9, 'roca-rodar', { rate: 1.1 });
        cue(tRoll + 0.4, 'grito-caida', { rate: 1.3, gain: 0.6 });
        cue(tShatter, 'explosion', { rate: 1.4, gain: 0.5 });
        cue(tShatter + 0.02, 'golpe-tierra', { rate: 0.8 });
        cue(Math.min(...runnerTimes), 'jadeo');

        // Las rocas de la repisa tiemblan y caen piedrecitas.
        rocks.forEach((rock, index) => {
          if (index === 0 && s >= tTip) {
            return;
          }

          const rockHome = rock.userData['home'] as V3;
          rock.position.set(rockHome.x + Math.sin(s * 47 + index) * 0.05 * rumble, rockHome.y + Math.abs(Math.sin(s * 31 + index)) * 0.06 * rumble, rockHome.z + Math.cos(s * 53 + index) * 0.05 * rumble);
        });
        const edge = home.clone().addScaledVector(toPath, 2.4);
        pebbles.show(rumble > 0 ? (s - tRumble) % 0.6 : -1, edge, { life: 0.9 });
        ledgeDust.show(rumble > 0 ? (s - tRumble) % 1.2 : -1, edge, { life: 1.2, spread: 0.8, rise: 0.4, size: 0.9, opacity: 0.5 });
        landDust.show(s - tRoll, route.points[0].clone().setY(route.points[0].y - radius), { life: 1.2, spread: 1.4, rise: 0.5, size: 1.2, opacity: 0.7 });
        shards.show(s - tShatter, shatterAt, { life: 2.4, gravity: 12 });
        shatterDust.show(s - tShatter, shatterAt, { life: 1.8, spread: 2.2, rise: 0.6, size: 2.2, opacity: 0.75 });

        // La roca grande: salta la valla, cae al camino, baja rodando y en la casilla ROCK_EXIT se sale y revienta.
        if (s < tTip) {
          boulder.visible = true;
          boulder.rotation.copy(homeRotation);
          boulder.scale.setScalar(homeScale);
          previous.copy(boulder.position);
          rockAt.copy(home);
          travel.copy(toPath);
        } else if (s < tShatter) {
          boulder.visible = true;
          boulder.scale.setScalar(homeScale);
          let position: V3;

          if (s < tRoll) {
            const u = phase(s, tTip, tRoll);
            position = home.clone().lerp(route.points[0], u);
            position.y = lerp(home.y, route.points[0].y, u) + 4 * 2 * u * (1 - u);
          } else if (s < tExit) {
            const d = rolled(s - tRoll);
            position = route.at(d).position;
            position.y += Math.abs(Math.sin(d * 0.8)) * 0.3;
            rollDust.show((s - tRoll) % 0.5, new T.Vector3(position.x, position.y - radius + 0.1, position.z), { life: 0.7, spread: 0.6, rise: 0.3, size: 0.8, opacity: 0.55 });
          } else {
            position = fall[Math.min(fall.length - 1, Math.floor((s - tExit) * 60))].clone();
          }

          // Gira segun lo que avanza.
          step.subVectors(position, previous);
          step.y = 0;
          const moved = step.length();

          if (moved > 0.0001 && moved < 2) {
            spin.crossVectors(UP, step).normalize();
            turn.setFromAxisAngle(spin, moved / radius);
            boulder.quaternion.premultiply(turn);
            travel.lerp(step.normalize(), 0.2).normalize();
          }

          boulder.position.copy(position);
          previous.copy(position);
          rockAt.copy(position);
        } else {
          boulder.visible = false;
          // Tras romperse, la camara se queda con los que han huido.
          rockAt.lerp(runnersAt[firstRunner()] ?? rockAt, 0.04);
        }

        if (s >= tRebuild) {
          // Se recompone: la roca vuelve a aparecer en la repisa.
          boulder.visible = true;
          boulder.position.copy(home);
          boulder.rotation.copy(homeRotation);
          boulder.scale.setScalar(homeScale * Math.max(0.001, spring(s - tRebuild, 5, 9)));
        }

        // Los dos (el que ha activado la casilla y el de la de debajo de la pedrera): ven caer la roca, salen
        // corriendo cuesta abajo por delante de ella y, al llegar a su casilla, se paran agotados.
        runners.forEach((runner, index) => {
          if (absent(runnerRoles[index])) {
            return;
          }

          const distance = runnerDistance(index, s);
          const point = route.at(distance);
          const position = point.position.clone().addScaledVector(sideOf(point.heading), lane(index));
          position.y += -radius + 0.05;
          runnersAt[index].copy(position);
          const stopped = s > runnerTimes[index];
          const slotAt = onSlot(runnerSlots[index]).addScaledVector(sideOf(Math.atan2(runnerSlots[index].dirX, runnerSlots[index].dirZ)), -lane(index));
          const lookUp = Math.atan2(home.x - slotAt.x, home.z - slotAt.z);

          if (s < tRoll + 0.25) {
            const scared = s > tRumble;
            runner.show(time, delta, {
              position: slotAt,
              heading: scared ? lookUp : point.heading + Math.PI,
              face: scared ? 'scared' : 'normal',
              mood: scared && s < tTip ? 'look-up' : 'idle',
              scale: appear,
              override:
                s > tTip
                  ? (parts) => {
                      parts.armLeft.rotation.set(-0.4, 0, -2.5);
                      parts.armRight.rotation.set(-0.4, 0, 2.5);
                      parts.body.rotation.x = -0.2;
                    }
                  : undefined,
            });
            return;
          }

          if (!stopped) {
            runner.show(time, delta, { position, heading: point.heading, mood: 'run', face: 'scared' });
            return;
          }

          // Agotados: manos en las rodillas, jadeando.
          const pant = Math.sin(s * 9 + index);
          runner.show(time, delta, {
            position,
            heading: point.heading + Math.PI * 0.85,
            face: 'tired',
            scale: appear,
            override: (parts) => {
              parts.body.rotation.x = 0.5 + pant * 0.04;
              parts.body.position.y -= 0.08 - pant * 0.015;
              parts.armLeft.rotation.set(-0.75, 0, -0.3);
              parts.armRight.rotation.set(-0.75, 0, 0.3);
              parts.head.rotation.x = -0.45 + pant * 0.1;
            },
          });
        });
      },
    });
  }

  /* ------------------------ La gaviota y el vendaval ----------------------- */
  if (want('gull')) {
    const gull = world.rigs.gull;
    gull.busy = true;
    gull.group.rotation.order = 'YXZ';
    const gullYaw = gull.group.rotation.y;
    const goal = challengeSlot('gull');
    const target = challengeSlot('boulders');
    const player = bot('#ec407a');
    const playerAt = onSlot(goal);
    const blownRoute = new Route(along(main, goal.at, target.at, 0.12));
    const toGull = Math.atan2(gull.home.x - goal.x, gull.home.z - goal.z);
    // El viento sale de la gaviota y baja por el camino.
    const windRoute = new Route([gull.home.clone().add(new T.Vector3(0, 1.5, 0)), ...blownRoute.points.map((point) => point.clone())]);
    const streakRandom = seeded(61);
    const streaks = Array.from({ length: 18 }, () => {
      const streak = new T.Mesh(new T.BoxGeometry(1.8 + streakRandom() * 1.4, 0.035, 0.035), new T.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false }));
      streak.visible = false;
      scene.add(streak);
      return { streak, offset: streakRandom(), side: streakRandom() * 3.2 - 1.6, height: 0.3 + streakRandom() * 2.2 };
    });
    const leaves = new Burst(T, scene, 10, new T.PlaneGeometry(0.16, 0.1), new T.MeshStandardMaterial({ color: '#4cc046', side: T.DoubleSide }), { speed: 0.6, up: 1, seed: 62 });
    const feetDust = new Puffs(T, scene, soft, 5, dustColor, 63);
    const landDust = new Puffs(T, scene, soft, 8, dustColor, 64);

    const tRoll = 1;
    const tSquawk = 2;
    const tRise = 2.8;
    const tWind = 3.5;
    const tBlown = 4.9;
    const BLOWN = 4.6;
    const tLand = tBlown + BLOWN;
    const tSettle = tLand - 0.4;
    const period = tLand + 3.6;
    let following = 0;

    register('gull', {
      period,
      // En la partida los dados ya se han tirado (y se han visto): empieza cuando se rie la gaviota.
      liveStart: tSquawk - 0.3,
      livePeriod: tLand + 2,
      shot: () => {
        // Al principio se ven la gaviota y el jugador; luego le sigue de lado mientras el viento se lo lleva.
        const route = blownRoute.at(0);
        const side = sideOf(route.heading);
        const start = playerAt.clone().lerp(gull.home, 0.4 * (1 - following));
        const target = start.add(new T.Vector3(0, 1.2 - following * 0.6, 0));
        return { target, camera: target.clone().addScaledVector(side, 9 - following * 2).add(new T.Vector3(0, 4, 0)).addScaledVector(forwardOf(route.heading), 3) };
      },
      run: (s, time, delta) => {
        following = smooth(phase(s, tBlown, tBlown + 1));

        cue(tRoll, 'salto-carril', { gain: 0.6 });
        cue(tSquawk, 'gaviota');
        for (let flap = tRise; flap < tSettle; flap += 0.55) {
          cue(flap, 'aleteo', { gain: 0.8 });
        }
        cue(tWind, 'viento');
        cue(tWind + 2.4, 'viento', { rate: 0.9 });
        cue(tBlown, 'grito-caida');
        cue(tLand, 'golpe-tierra');
        cue(tLand + 0.6, 'gaviota', { rate: 1.25 });

        // La gaviota: se rie, se levanta del nido batiendo las alas y al acabar vuelve a posarse.
        const rise = smooth(phase(s, tRise, tRise + 0.8)) * (1 - smooth(phase(s, tSettle, tSettle + 1)));
        const open = smooth(phase(s, tRise - 0.2, tRise + 0.4)) * (1 - smooth(phase(s, tSettle + 0.4, tSettle + 1.2)));
        const flapping = Math.sin(s * 13) * 0.5 * rise;
        gull.group.position.copy(gull.home).add(new T.Vector3(0, rise * 1.8 + Math.sin(s * 13 - 1) * 0.12 * rise, 0));
        gull.group.rotation.set(0.25 * rise, gullYaw, 0);
        gull.group.scale.set(1.3, 1.3 + Math.sin(time * 2) * 0.02, 1.3);
        gull.wings.forEach((wing, index) => (wing.rotation.z = (index === 0 ? -1 : 1) * open * (1.25 + flapping)));
        const laughing = (s > tSquawk && s < tSquawk + 0.8) || (s > tLand + 0.6 && s < tLand + 1.6);
        gull.head.rotation.set(laughing ? Math.sin(s * 22) * 0.18 : 0, laughing ? 0 : Math.sin(time * 0.7) * 0.25 * (1 - rise), laughing ? Math.sin(s * 17) * 0.12 : 0);

        // Rafagas de viento que bajan por el camino detras del jugador.
        const windy = phase(s, tWind - 0.3, tWind + 0.3) * (1 - phase(s, tSettle, tSettle + 0.6));
        const reach = Math.min(windRoute.length, windRoute.distanceTo(1) + blownRoute.length * smooth(phase(s, tBlown, tLand)) + 8);
        streaks.forEach(({ streak, offset, side, height }) => {
          const distance = (((s * 16) / reach + offset) % 1) * reach;
          const point = windRoute.at(distance);
          streak.visible = windy > 0;

          if (!streak.visible) {
            return;
          }

          streak.position.copy(point.position).addScaledVector(sideOf(point.heading), side);
          streak.position.y += height;
          streak.rotation.set(0, point.heading - Math.PI / 2, 0);
          (streak.material as ThreeModule.MeshBasicMaterial).opacity = 0.7 * windy * Math.sin((distance / reach) * Math.PI);
        });

        const show = (frame: BotFrame) => {
          playerAt.copy(frame.position);
          player.show(time, delta, frame);
        };
        const appear = appearing(s, period);
        const goalAt = onSlot(goal);

        if (s < tSquawk) {
          // Tira los dados (un saltito) mirando a la gaviota.
          const hop = Math.sin(phase(s, tRoll, tRoll + 0.6) * Math.PI);
          show({
            position: goalAt.clone().add(new T.Vector3(0, hop * 0.35, 0)),
            heading: toGull,
            scale: appear,
            override: (parts) => {
              parts.armLeft.rotation.z = -(0.2 + hop * 2.2);
              parts.armRight.rotation.z = 0.2 + hop * 2.2;
            },
          });
          return;
        }

        if (s < tBlown) {
          // Aguanta el viento: inclinado hacia delante, con los brazos delante de la cara y resbalando hacia atras.
          const push = phase(s, tWind, tBlown);
          const position = blownRoute.at(push * 0.7).position;
          feetDust.show(windy > 0 ? (s - tWind) % 0.6 : -1, position, { life: 0.6, spread: 0.5, rise: 0.2, size: 0.5, opacity: 0.5 });
          show({
            position,
            heading: toGull,
            face: s > tRise ? 'scared' : 'normal',
            override:
              s > tWind
                ? (parts) => {
                    parts.body.rotation.x = 0.45 + Math.sin(s * 25) * 0.04;
                    parts.armLeft.rotation.set(-2.3, 0, -0.5 + Math.sin(s * 19) * 0.1);
                    parts.armRight.rotation.set(-2.3, 0, 0.5 - Math.sin(s * 19) * 0.1);
                    parts.legLeft.rotation.x = -0.35 + Math.sin(s * 30) * 0.1;
                    parts.legRight.rotation.x = 0.3 - Math.sin(s * 30) * 0.1;
                    parts.head.rotation.x = 0.25;
                  }
                : undefined,
          });
          return;
        }

        if (s < tLand) {
          // Arrastrado por el vendaval dando vueltas por el camino hasta la casilla de las rocas.
          const u = (s - tBlown) / BLOWN;
          const distance = 0.7 + (blownRoute.length - 0.7) * (1 - Math.pow(1 - u, 2));
          const point = blownRoute.at(distance);
          const position = point.position.clone();
          position.y += Math.abs(Math.sin((distance / 2.6) * Math.PI)) * 1.1 * (1 - u * 0.6);
          leaves.show((s - tBlown) % 1.4, position.clone().add(new T.Vector3(0, 0.5, 0)), { life: 1.4, gravity: 2 });
          show({ position, heading: point.heading + Math.PI, mood: 'fly', face: 'scared', pitch: -distance / 0.9, shadow: false });
          return;
        }

        leaves.hide();
        const landed = s - tLand;
        const end = blownRoute.at(blownRoute.length);
        landDust.show(landed, end.position, { life: 1.2, spread: 1.1, rise: 0.4, size: 0.9, opacity: 0.7 });
        const squash = landed < 0.35 ? 1 - Math.sin((landed / 0.35) * Math.PI) * 0.35 : 1;
        show({ position: end.position, heading: end.heading + Math.PI, mood: landed > 0.35 ? 'dizzy' : 'idle', pose: landed > 0.35 ? 'ground-sit' : 'stand', face: 'dizzy', squash, scale: appear });
      },
    });
  }

  return kit.runner;
}
