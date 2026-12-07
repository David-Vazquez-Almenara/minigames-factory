import type * as ThreeModule from 'three';
import { MiiParts, MiiRig } from '../../../shared/components/mii-stage/mii-rig';
import { IslSpecialDie } from '../../../core/services/socket.service';
import { SPECIAL_DICE, faceTexture } from './island-dice';
import { terrainHeight } from './island-terrain';

/*
 * Cinematica de la casilla de maldad: el bombardeo. Va con el reloj del servidor (turn.cinematic.at) y con los mismos
 * tiempos que el servidor (ISL_EVIL_EVENTS en server.js: dura 30,7 s y a los 24,5 s todos salen despedidos).
 *
 *   1. Torre de control (escena aparte): radar con el mapa de la isla, salta la alerta con la caricatura localizada en
 *      la isla, el controlador se asusta, coge el telefono rojo y avisa al caza.
 *   2. Cabina (escena aparte): la camara va delante del caza entre las nubes; por radio llega la orden de ataque y el
 *      caza mete el postquemador y pasa por encima de la camara.
 *   3. La isla (la escena de la partida): vista aerea, el caza cruza de izquierda a derecha soltando bombas en linea
 *      recta; explosiones escalonadas con onda expansiva, humo, destellos, temblor y crateres que se borran poco a poco.
 *      Despues la camara se acerca al del turno y todos salen volando hacia atras (movimientos 'blast' del servidor).
 *
 * Las escenas de la torre y del cielo van aparte de la isla (no les afecta la niebla ni el sol de la isla) y se dibujan
 * en lugar de ella mientras dura su plano. Los rotulos, las bandas de cine y los fundidos son una capa HTML encima.
 */

type Three = typeof ThreeModule;
type V3 = ThreeModule.Vector3;

/** Duracion total y momento en que todos salen despedidos (iguales que en el servidor). */
export const BOMBING_MS = 30700;
export const BOMBING_BLAST_MS = 24500;

/** Momentos de la cinematica (ms desde turn.cinematic.at). */
const S = {
  tower: 600,
  alert: 2300,
  // La cara aparece en el monitor hacia alert+500 y la camara llega a la pantalla en alert+700: se queda ahi 2 s.
  shock: 5000,
  grab: 6000,
  pick: 6350,
  ear: 6700,
  call: 6900,
  jet: 10100,
  radio: 10900,
  order: 11050,
  // La orden por radio dura unos 4,5 s: el piloto contesta cuando acaba.
  order2: 13600,
  reply: 16050,
  boost: 16600,
  flyBy: 17600,
  island: 18900,
  crossFrom: 19300,
  crossTo: 23900,
  closeUp: 24000,
  blast: BOMBING_BLAST_MS,
  // Ya en el suelo: la camara se pone delante del del turno (aturdido) y le salen disparados los dados especiales.
  front: 26200,
  dice: 27000,
  release: 29300,
  end: BOMBING_MS,
};

/** Sonidos de la cinematica (los pone el componente con el servicio de audio). */
export type CinematicCue =
  | 'alarm'
  | 'phone'
  | 'voice-call'
  | 'radio'
  | 'voice-order'
  | 'voice-reply'
  | 'engine'
  | 'flyby'
  | 'jet-pass'
  | 'whistle'
  | 'boom'
  | 'blast'
  | 'dice-lost'
  // Crack bursatil (robo de aviones).
  | 'crash-call'
  | 'crash-radio'
  | 'crash-call2'
  | 'office'
  | 'rumble'
  | 'jets-approach'
  | 'crash-worker'
  | 'sonic-boom'
  | 'glass'
  | 'city-jets'
  | 'shockwave'
  | 'screens'
  | 'bull-creak'
  | 'bull-fall'
  | 'whiteout'
  | 'rule';

export interface CinematicFrame {
  active: boolean;
  /** Plano en otra escena (torre o cielo): se dibuja esta en lugar de la isla. */
  view: { scene: ThreeModule.Scene; camera: ThreeModule.PerspectiveCamera } | null;
  /** Plano de la isla: camara de la cinematica (o null: la camara normal de la partida). */
  island: { position: V3; target: V3; fov: number } | null;
  /** Los jugadores miran al cielo (pasa el caza). */
  lookUp: boolean;
  /** El del turno, ya en el suelo: aturdido y mirando hacia aceHeading (a la camara). */
  dizzy: boolean;
  faceHeading: number;
}

const INACTIVE: CinematicFrame = { active: false, view: null, island: null, lookUp: false, dizzy: false, faceHeading: 0 };

/**
 * Subtitulos: quien habla, su voz y hasta cuando (si la voz sigue sonando, el subtitulo no se quita hasta que acaba).
 * Cada personaje tiene su color: el controlador (por telefono y por radio) en blanco y el piloto en verde.
 */
interface Subtitle {
  from: number;
  to: number;
  who: string;
  text: string;
  voice: CinematicCue;
  speaker: 'controller' | 'pilot';
}

const SUBTITLES: Subtitle[] = [
  { from: S.call, to: S.order, who: '📞 Controlador', text: '¡Torre a Halcón Uno! ¡Lo tenemos! ¡Está en la isla!', voice: 'voice-call', speaker: 'controller' },
  { from: S.order, to: S.order2, who: '📻 Controlador', text: 'Halcón Uno, objetivo confirmado en la isla.', voice: 'voice-order', speaker: 'controller' },
  { from: S.order2, to: S.reply - 100, who: '📻 Controlador', text: '¡Autorizado, ataque!', voice: 'voice-order', speaker: 'controller' },
  { from: S.reply, to: S.flyBy + 300, who: '🎧 Halcón Uno', text: '¡Recibido! ¡Allá voy!', voice: 'voice-reply', speaker: 'pilot' },
];
const SPEAKER_STYLE = {
  controller: { color: '#ffffff', font: 'system-ui,sans-serif' },
  pilot: { color: '#b9ffd0', font: 'ui-monospace,Consolas,monospace' },
};

/** Bombas que suelta el caza sobre la isla. */
const BOMBS = 14;
/** Caza sobre la isla: altura, de donde a donde va (en x) y velocidad de caida de las bombas. */
const STRIKE_Y = 30;
const STRIKE_FROM_X = -140;
const STRIKE_TO_X = 140;
const BOMB_GRAVITY = 45;
/** Desde donde se ve la isla en el plano aereo (direccion desde el objetivo). */
const ISO_HEADING = -0.35;

export const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
export const phase = (t: number, from: number, to: number) => clamp01((t - from) / (to - from));
export const smooth = (value: number) => value * value * (3 - 2 * value);
export const easeInOut = (value: number) => (value < 0.5 ? 2 * value * value : 1 - Math.pow(-2 * value + 2, 2) / 2);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Envoltura de 0..1..0 entre dos momentos (con rampas de `ramp` ms). */
export const window01 = (t: number, from: number, to: number, ramp: number) => Math.min(phase(t, from, from + ramp), 1 - phase(t, to - ramp, to));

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

function loadImage(src: string): HTMLImageElement {
  const image = new Image();
  image.src = src;
  return image;
}

const ready = (image: HTMLImageElement) => image.complete && image.naturalWidth > 0;

/* --------------------------------- Texturas --------------------------------- */

export function makeCanvas(width: number, height = width): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return { canvas, context: canvas.getContext('2d')! };
}

export function canvasTexture(T: Three, canvas: HTMLCanvasElement): ThreeModule.CanvasTexture {
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

/** Brillo redondo (destellos, sol, fogonazos). */
export function glowTexture(T: Three, inner: string, middle: string): ThreeModule.CanvasTexture {
  const { canvas, context } = makeCanvas(128);
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(0.35, middle);
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  return canvasTexture(T, canvas);
}

/** Nube o bocanada de humo: varias bolas blandas juntas. */
export function puffTexture(T: Three, seed: number, shade: string): ThreeModule.CanvasTexture {
  const random = seeded(seed);
  const { canvas, context } = makeCanvas(256);

  for (let index = 0; index < 16; index += 1) {
    const x = 128 + (random() - 0.5) * 120;
    const y = 132 + (random() - 0.5) * 60;
    const radius = 40 + random() * 50;
    const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, shade);
    gradient.addColorStop(0.6, shade.replace(/[\d.]+\)$/, '0.35)'));
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
  }

  return canvasTexture(T, canvas);
}

/** Mancha quemada del crater (se pega al terreno). */
function scorchTexture(T: Three): ThreeModule.CanvasTexture {
  const random = seeded(77);
  const { canvas, context } = makeCanvas(256);
  const gradient = context.createRadialGradient(128, 128, 0, 128, 128, 128);
  gradient.addColorStop(0, 'rgba(18,12,8,0.97)');
  gradient.addColorStop(0.38, 'rgba(38,26,18,0.92)');
  gradient.addColorStop(0.55, 'rgba(92,62,38,0.75)');
  gradient.addColorStop(0.72, 'rgba(70,52,36,0.35)');
  gradient.addColorStop(1, 'rgba(60,45,30,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 256);

  for (let index = 0; index < 90; index += 1) {
    const angle = random() * Math.PI * 2;
    const distance = 40 + random() * 70;
    context.fillStyle = `rgba(20,14,10,${0.3 + random() * 0.4})`;
    context.beginPath();
    context.arc(128 + Math.cos(angle) * distance, 128 + Math.sin(angle) * distance, 2 + random() * 6, 0, Math.PI * 2);
    context.fill();
  }

  return canvasTexture(T, canvas);
}

/** Degradado a lo largo (estelas): transparente en u=0 y blanco en u=1. */
function trailTexture(T: Three): ThreeModule.CanvasTexture {
  const { canvas, context } = makeCanvas(256, 16);
  const gradient = context.createLinearGradient(0, 0, 256, 0);
  gradient.addColorStop(0, 'rgba(255,255,255,0)');
  gradient.addColorStop(0.7, 'rgba(255,255,255,0.55)');
  gradient.addColorStop(1, 'rgba(255,255,255,0.9)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 16);
  const across = context.createLinearGradient(0, 0, 0, 16);
  across.addColorStop(0, 'rgba(0,0,0,1)');
  across.addColorStop(0.5, 'rgba(0,0,0,0)');
  across.addColorStop(1, 'rgba(0,0,0,1)');
  context.globalCompositeOperation = 'destination-out';
  context.fillStyle = across;
  context.fillRect(0, 0, 256, 16);
  return canvasTexture(T, canvas);
}

/** Cara dibujada de los personajes de la cinematica (no son jugadores: no tienen foto). */
export function npcFace(T: Three, kind: 'calm' | 'alarm' | 'focused' | 'pilot', mustache = false): ThreeModule.CanvasTexture {
  const { canvas, context } = makeCanvas(512);
  context.fillStyle = '#f3cfa8';
  context.fillRect(0, 0, 512, 512);
  const alarm = kind === 'alarm';
  context.fillStyle = 'rgba(240,120,110,0.35)';

  for (const x of [150, 362]) {
    context.beginPath();
    context.ellipse(x, 318, 40, 26, 0, 0, Math.PI * 2);
    context.fill();
  }

  // Ojos.
  for (const side of [-1, 1]) {
    const x = 256 + side * 68;
    context.fillStyle = '#ffffff';
    context.beginPath();
    context.ellipse(x, 232, alarm ? 40 : 32, alarm ? 52 : 38, 0, 0, Math.PI * 2);
    context.fill();
    context.lineWidth = 5;
    context.strokeStyle = '#3a2a20';
    context.stroke();
    context.fillStyle = '#2b1d14';
    context.beginPath();
    context.arc(x + (kind === 'focused' ? side * -4 : 0), alarm ? 228 : 240, alarm ? 12 : 17, 0, Math.PI * 2);
    context.fill();
    // Cejas.
    context.lineWidth = 15;
    context.lineCap = 'round';
    context.strokeStyle = '#4a3324';
    context.beginPath();

    if (alarm) {
      context.moveTo(x - 36, 150);
      context.quadraticCurveTo(x, 122, x + 36, 150);
    } else if (kind === 'focused' || kind === 'pilot') {
      context.moveTo(x - side * 40, 172);
      context.lineTo(x + side * 36, 186);
    } else {
      context.moveTo(x - 36, 178);
      context.quadraticCurveTo(x, 166, x + 36, 178);
    }

    context.stroke();
  }

  // Nariz.
  context.lineWidth = 7;
  context.strokeStyle = 'rgba(150,90,60,0.6)';
  context.beginPath();
  context.arc(256, 292, 18, 0.2, Math.PI - 0.2);
  context.stroke();

  if (mustache) {
    context.fillStyle = '#5b4636';
    context.beginPath();
    context.ellipse(226, 334, 40, 15, 0.15, 0, Math.PI * 2);
    context.ellipse(286, 334, 40, 15, -0.15, 0, Math.PI * 2);
    context.fill();
  }

  // Boca.
  if (alarm) {
    context.fillStyle = '#6d1f1f';
    context.beginPath();
    context.ellipse(256, 382, 34, 44, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#e57373';
    context.beginPath();
    context.ellipse(256, 402, 20, 14, 0, 0, Math.PI * 2);
    context.fill();
  } else {
    context.lineWidth = 9;
    context.strokeStyle = '#6d2c22';
    context.beginPath();

    if (kind === 'focused') {
      context.moveTo(222, 376);
      context.lineTo(290, 372);
    } else if (kind === 'pilot') {
      context.moveTo(212, 368);
      context.quadraticCurveTo(262, 392, 302, 360);
    } else {
      context.moveTo(214, 364);
      context.quadraticCurveTo(256, 398, 298, 364);
    }

    context.stroke();
  }

  return canvasTexture(T, canvas);
}

/** Pelo (casquete) para los personajes de la cinematica: se pega a la cabeza del Mii. */
export function hairCap(T: Three, color: string): ThreeModule.Mesh {
  const cap = new T.Mesh(new T.SphereGeometry(0.465, 26, 16, 0, Math.PI * 2, 0, 1.3), new T.MeshStandardMaterial({ color, roughness: 0.85 }));
  cap.scale.set(1, 1.12, 0.98);
  cap.position.set(0, 0.45, -0.03);
  cap.rotation.x = -0.32;
  return cap;
}

/* ----------------------------------- Caza ----------------------------------- */

interface JetRig {
  group: ThreeModule.Group;
  flame: ThreeModule.Mesh;
  core: ThreeModule.Mesh;
  seat: ThreeModule.Group;
  /** Puntas de las alas (de donde salen las estelas). */
  tips: V3[];
}

/** Caza de combate (mirando hacia +z), hecho de piezas sencillas. */
function buildJet(T: Three, shadows: boolean): JetRig {
  const group = new T.Group();
  const hull = new T.MeshStandardMaterial({ color: '#8a98a6', metalness: 0.55, roughness: 0.36 });
  const dark = new T.MeshStandardMaterial({ color: '#4b5663', metalness: 0.5, roughness: 0.45 });
  const black = new T.MeshStandardMaterial({ color: '#1d2228', metalness: 0.6, roughness: 0.5, side: T.DoubleSide });
  // Cristal semitransparente (se ve al piloto dentro).
  const glass = new T.MeshStandardMaterial({ color: '#8fd3ff', metalness: 0.9, roughness: 0.05, transparent: true, opacity: 0.32, depthWrite: false });
  const add = (mesh: ThreeModule.Mesh) => {
    mesh.castShadow = shadows;
    group.add(mesh);
    return mesh;
  };

  // Fuselaje (torneado a lo largo de z) con el radomo oscuro.
  const profile = [
    [0, -3.3],
    [0.34, -3.25],
    [0.44, -2.6],
    [0.52, -1],
    [0.52, 0.6],
    [0.46, 1.6],
    [0.34, 2.5],
    [0.16, 3.3],
    [0.02, 3.75],
  ].map(([radius, y]) => new T.Vector2(radius, y));
  const body = add(new T.Mesh(new T.LatheGeometry(profile, 28).rotateX(Math.PI / 2), hull));
  body.scale.set(1, 0.82, 1);
  const radome = add(new T.Mesh(new T.ConeGeometry(0.17, 0.75, 18).rotateX(Math.PI / 2), dark));
  radome.position.z = 3.45;

  // Placas: alas, estabilizadores y derivas.
  const plate = (points: Array<[number, number]>, thickness: number, material: ThreeModule.Material) => {
    const geometry = new T.ExtrudeGeometry(new T.Shape(points.map(([x, y]) => new T.Vector2(x, y))), { depth: thickness, bevelEnabled: false });
    return new T.Mesh(geometry, material);
  };

  for (const side of [-1, 1]) {
    const wing = plate(
      [
        [side * 0.4, 1.3],
        [side * 2.9, -1.3],
        [side * 2.9, -1.75],
        [side * 0.4, -2.1],
      ],
      0.07,
      hull,
    );
    wing.geometry.rotateX(Math.PI / 2);
    wing.position.y = -0.02;
    add(wing);
    const tail = plate(
      [
        [side * 0.35, -2.4],
        [side * 1.6, -3.15],
        [side * 1.6, -3.5],
        [side * 0.35, -3.45],
      ],
      0.05,
      dark,
    );
    tail.geometry.rotateX(Math.PI / 2);
    add(tail);
    const fin = plate(
      [
        [-2, 0.25],
        [-3, 1.7],
        [-3.45, 1.7],
        [-3.4, 0.25],
      ],
      0.06,
      hull,
    );
    fin.geometry.rotateY(-Math.PI / 2);
    fin.position.x = side * 0.4;
    fin.rotation.z = -side * 0.22;
    add(fin);
    // Toma de aire.
    const intake = add(new T.Mesh(new T.BoxGeometry(0.34, 0.5, 1.7), dark));
    intake.position.set(side * 0.6, -0.1, 0.25);
    const mouth = add(new T.Mesh(new T.BoxGeometry(0.28, 0.42, 0.05), black));
    mouth.position.set(side * 0.6, -0.1, 1.11);
    // Bombas colgadas bajo el ala.
    const bomb = add(new T.Mesh(new T.CapsuleGeometry(0.09, 0.55, 4, 10).rotateX(Math.PI / 2), black));
    bomb.position.set(side * 1.45, -0.2, -0.55);
    // Luces de navegacion.
    const light = new T.Mesh(new T.SphereGeometry(0.05, 8, 6), new T.MeshBasicMaterial({ color: side < 0 ? '#ff3b3b' : '#3bff6a' }));
    light.position.set(side * 2.92, 0, -1.55);
    group.add(light);
  }

  // Cabina.
  const canopy = new T.Mesh(new T.SphereGeometry(0.4, 26, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass);
  // Un poco mas alta y ancha que antes para que el casco del piloto quede dentro.
  canopy.scale.set(0.9, 1.02, 2.4);
  canopy.position.set(0, 0.3, 1.45);
  canopy.renderOrder = 2;
  group.add(canopy);
  const seat = new T.Group();
  seat.position.set(0, -0.06, 1.3);
  group.add(seat);

  // Tobera y postquemador (dos conos que crecen al acelerar).
  const nozzle = add(new T.Mesh(new T.CylinderGeometry(0.33, 0.37, 0.55, 22, 1, true).rotateX(Math.PI / 2), black));
  nozzle.position.z = -3.42;
  const flameGeometry = (radius: number, length: number) => new T.ConeGeometry(radius, length, 20, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -length / 2);
  const flame = new T.Mesh(flameGeometry(0.31, 2.6), new T.MeshBasicMaterial({ color: '#ff8f2e', transparent: true, opacity: 0.75, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide }));
  flame.position.z = -3.68;
  group.add(flame);
  const core = new T.Mesh(flameGeometry(0.2, 1.3), new T.MeshBasicMaterial({ color: '#cfe8ff', transparent: true, opacity: 0.9, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide }));
  core.position.z = -3.68;
  group.add(core);
  return { group, flame, core, seat, tips: [new T.Vector3(-2.9, 0, -1.75), new T.Vector3(2.9, 0, -1.75)] };
}

/** Silueta de avion de pasajeros vista desde arriba (morro hacia arriba), para el aviso de robo del radar. */
export function drawPlaneIcon(context: CanvasRenderingContext2D, x: number, y: number, size: number, color: string): void {
  const s = size / 100;
  context.save();
  context.translate(x, y);
  context.scale(s, s);
  context.fillStyle = color;
  context.beginPath();
  // Fuselaje.
  context.ellipse(0, 0, 9, 50, 0, 0, Math.PI * 2);
  context.fill();
  // Alas.
  context.beginPath();
  context.moveTo(-6, -8);
  context.lineTo(-48, 14);
  context.lineTo(-48, 22);
  context.lineTo(-6, 10);
  context.lineTo(6, 10);
  context.lineTo(48, 22);
  context.lineTo(48, 14);
  context.lineTo(6, -8);
  context.fill();
  // Estabilizadores.
  context.beginPath();
  context.moveTo(-4, 34);
  context.lineTo(-20, 46);
  context.lineTo(-20, 50);
  context.lineTo(0, 45);
  context.lineTo(20, 50);
  context.lineTo(20, 46);
  context.lineTo(4, 34);
  context.fill();
  // Motores.
  for (const side of [-1, 1]) {
    context.beginPath();
    context.ellipse(side * 24, 6, 5, 10, 0, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
}

/* ------------------------------ Piezas de cada plano ------------------------------ */

interface Npc {
  holder: ThreeModule.Group;
  rig: MiiRig;
  extras: ThreeModule.Object3D[];
  /** Piezas pegadas al torso (parches del traje). */
  bodyExtras: ThreeModule.Object3D[];
  attached: boolean;
}

interface TowerSet {
  scene: ThreeModule.Scene;
  camera: ThreeModule.PerspectiveCamera;
  radar: { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; texture: ThreeModule.CanvasTexture };
  data: Array<{ canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; texture: ThreeModule.CanvasTexture }>;
  screenLight: ThreeModule.PointLight;
  beacons: ThreeModule.SpotLight[];
  beaconMaterial: ThreeModule.MeshStandardMaterial;
  controller: Npc;
  operators: Npc[];
  faces: { calm: ThreeModule.Texture; alarm: ThreeModule.Texture };
  deskPhone: ThreeModule.Object3D;
  handPhone: ThreeModule.Object3D;
  frame: number;
  /** Cara que lleva ahora el controlador (solo se cambia la textura cuando cambia). */
  shocked: boolean;
}

interface SkySet {
  scene: ThreeModule.Scene;
  camera: ThreeModule.PerspectiveCamera;
  jet: JetRig;
  pilot: Npc;
  clouds: Array<{ sprite: ThreeModule.Sprite; z: number }>;
  lines: Array<{ mesh: ThreeModule.Mesh; z: number }>;
  linesMaterial: ThreeModule.MeshBasicMaterial;
  trails: ThreeModule.Mesh[];
  distance: number;
}

interface Blast {
  flash: ThreeModule.Sprite;
  fireball: ThreeModule.Mesh;
  ring: ThreeModule.Mesh;
  smoke: ThreeModule.Sprite[];
  debris: ThreeModule.Mesh[];
}

interface Bomb {
  mesh: ThreeModule.Group;
  blast: Blast;
  crater: ThreeModule.Mesh;
  /** Donde cae, cuando se suelta y cuando explota (ms), desde donde se suelta (x). */
  target: V3;
  releaseAt: number;
  impactAt: number;
  releaseX: number;
  /** Direcciones de los cascotes y de las bocanadas de humo. */
  spread: V3[];
}

interface StrikeSet {
  jet: JetRig;
  trails: ThreeModule.Mesh[];
  bombs: Bomb[];
  puffs: Blast[];
  light: ThreeModule.PointLight;
}

/* ----------------------------------- Cinematica ----------------------------------- */

export class IslandCinematic {
  /** Sonidos (los pone quien crea la escena). */
  onCue: ((cue: CinematicCue, gain: number) => void) | null = null;
  /** Voz que esta sonando (la da el audio): su subtitulo sigue en pantalla hasta que acaba. */
  speaking: (() => CinematicCue | null) | null = null;
  private tower: TowerSet | null = null;
  private sky: SkySet | null = null;
  private strike: StrikeSet | null = null;
  private readonly images = { map: loadImage('/island/cinematic/radar-map.png'), target: loadImage('/island/cinematic/target.jpg') };
  private readonly overlay: {
    root: HTMLElement;
    top: HTMLElement;
    bottom: HTMLElement;
    fade: HTMLElement;
    flash: HTMLElement;
    alert: HTMLElement;
    hud: HTMLElement;
    subtitle: HTMLElement;
  };
  private plannedAt = -1;
  private cues: Array<{ at: number; cue: CinematicCue; gain: number; fired: boolean }> = [];
  private lastNow = 0;
  private active = false;
  /** Donde estaba cada jugador al salir despedido (para la explosion de cada uno). */
  private blastFrom: V3[] | null = null;
  private width = 1;
  private height = 1;
  private hudText = '';
  private flashMap: ThreeModule.Texture | null = null;
  private smokeMap: ThreeModule.Texture | null = null;
  private subtitleText = '';
  /** La torre la usan las dos cinematicas: que se ve en las pantallas y cuando acaba su ultimo plano. */
  private towerVariant: 'bombing' | 'crash' = 'bombing';
  private towerEnd: number = S.jet;
  /** Dados especiales que pierde el del turno (salen disparados al final). */
  private readonly lostMeshes: ThreeModule.Mesh[] = [];
  private readonly dieMaterials = new Map<IslSpecialDie, ThreeModule.MeshStandardMaterial[]>();

  constructor(
    private readonly T: Three,
    private readonly main: ThreeModule.Scene,
    host: HTMLElement,
  ) {
    if (getComputedStyle(host).position === 'static') {
      host.style.position = 'relative';
    }

    const layer = (style: string) => {
      const element = document.createElement('div');
      element.style.cssText = `position:absolute;pointer-events:none;${style}`;
      return element;
    };
    const root = layer('inset:0;overflow:hidden;display:none;z-index:2;');
    const alert = layer('inset:0;opacity:0;background:radial-gradient(ellipse at center, rgba(255,0,0,0) 45%, rgba(255,20,20,0.55) 100%);');
    const fade = layer('inset:0;background:#000;opacity:0;');
    const flash = layer('inset:0;background:#fff;opacity:0;');
    const top = layer('left:0;right:0;top:0;height:12vh;background:#000;transform-origin:top;transform:scaleY(0);');
    const bottom = layer('left:0;right:0;bottom:0;height:12vh;background:#000;transform-origin:bottom;transform:scaleY(0);');
    const hud = layer(
      'left:24px;top:calc(12vh + 14px);padding:4px 10px;font:700 13px/1.3 ui-monospace,Consolas,monospace;letter-spacing:1px;color:#9dffc8;background:rgba(0,0,0,0.45);border-left:3px solid #9dffc8;white-space:pre;opacity:0;',
    );
    const subtitle = layer(
      'left:50%;bottom:calc(12vh + 18px);transform:translateX(-50%);max-width:80%;padding:8px 18px;text-align:center;font:800 20px/1.35 system-ui,sans-serif;color:#fff;background:rgba(0,0,0,0.6);border-radius:10px;opacity:0;',
    );
    root.append(alert, fade, flash, top, bottom, hud, subtitle);
    host.appendChild(root);
    this.overlay = { root, top, bottom, fade, flash, alert, hud, subtitle };
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);

    for (const set of [this.tower, this.sky]) {
      if (set) {
        set.camera.aspect = this.width / this.height;
        set.camera.updateProjectionMatrix();
      }
    }
  }

  /**
   * Un fotograma. `focus` es el muñeco del del turno (la camara se le acerca al final) y `players` donde esta cada
   * jugador (cada uno tiene su explosion al salir despedido).
   */
  update(now: number, cinematic: { kind: 'bombing'; at: number; lostDice?: IslSpecialDie[] } | null, focus: V3 | null, players: V3[]): CinematicFrame {
    const t = cinematic ? now - cinematic.at : -1;

    if (!cinematic || t < 0 || t > S.end) {
      if (this.active) {
        this.stop();
      }

      return INACTIVE;
    }

    if (!this.tower) {
      this.build();
    }

    if (this.plannedAt !== cinematic.at) {
      this.plan(cinematic.at, cinematic.lostDice?.length || 0);
    }

    const delta = Math.min(0.05, Math.max(0, (now - this.lastNow) / 1000));
    this.lastNow = now;
    this.active = true;
    this.overlay.root.style.display = 'block';
    this.fireCues(t);
    this.updateOverlay(t);
    const strike = this.strike!;
    const onIsland = t >= S.island;
    strike.jet.group.visible = false;
    strike.trails.forEach((trail) => (trail.visible = false));
    strike.light.intensity = 0;

    if (t < S.tower) {
      // Fundido a negro desde la partida.
      this.hideStrike();
      return { ...INACTIVE, active: true };
    }

    if (t < S.jet) {
      this.hideStrike();
      this.towerVariant = 'bombing';
      this.towerEnd = S.jet;
      this.updateTower(t, delta);
      return { ...INACTIVE, active: true, view: { scene: this.tower!.scene, camera: this.tower!.camera } };
    }

    if (!onIsland) {
      this.hideStrike();
      this.updateSky(t, delta);
      return { ...INACTIVE, active: true, view: { scene: this.sky!.scene, camera: this.sky!.camera } };
    }

    if (t >= S.blast && !this.blastFrom) {
      this.blastFrom = players.map((position) => position.clone());
    }

    const camera = this.updateStrike(t, focus);
    this.updateLostDice(t, focus, cinematic.lostDice || []);
    return { active: true, view: null, island: t < S.release ? camera : null, lookUp: t < S.blast, dizzy: t >= S.front - 400, faceHeading: ISO_HEADING };
  }

  /**
   * La torre de control para la cinematica del robo de aviones: los mismos momentos que aqui hasta la llamada (alerta,
   * susto, telefono), con un avion en el radar en lugar de la caricatura; su ultimo plano dura hasta end.
   */
  towerShot(t: number, delta: number, end: number): { scene: ThreeModule.Scene; camera: ThreeModule.PerspectiveCamera } {
    if (!this.tower) {
      this.build();
    }

    this.towerVariant = 'crash';
    this.towerEnd = end;
    this.updateTower(t, delta);
    return { scene: this.tower!.scene, camera: this.tower!.camera };
  }

  dispose(): void {
    this.overlay.root.remove();

    for (const set of [this.tower, this.sky]) {
      set?.scene.traverse((object) => {
        const mesh = object as ThreeModule.Mesh;
        mesh.geometry?.dispose();
        const material = mesh.material as ThreeModule.Material | ThreeModule.Material[] | undefined;
        (Array.isArray(material) ? material : material ? [material] : []).forEach((item) => {
          (item as ThreeModule.MeshStandardMaterial).map?.dispose();
          item.dispose();
        });
      });
    }

    this.tower?.controller.rig.dispose();
    this.tower?.operators.forEach((npc) => npc.rig.dispose());
    this.sky?.pilot.rig.dispose();
    this.lostMeshes.forEach((mesh) => {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    });
    this.dieMaterials.forEach((materials) => materials.forEach((material) => {
      material.map?.dispose();
      material.dispose();
    }));
  }

  /* ------------------------------- Preparacion ------------------------------- */

  private build(): void {
    this.tower = this.buildTower();
    this.sky = this.buildSky();
    this.strike = this.buildStrike();
    this.resize(this.width, this.height);
  }

  /** Reparte las bombas (igual en todos los navegadores: depende del momento de la cinematica) y los sonidos. */
  private plan(at: number, lostDice: number): void {
    const T = this.T;
    const random = seeded(Math.floor(at / 7) + 13);
    const strike = this.strike!;
    const speed = (STRIKE_TO_X - STRIKE_FROM_X) / ((S.crossTo - S.crossFrom) / 1000);
    const bombSpeed = speed * 0.7;
    this.plannedAt = at;
    this.blastFrom = null;
    this.cues = [];
    const cue = (time: number, name: CinematicCue, gain = 1) => this.cues.push({ at: time, cue: name, gain, fired: false });
    cue(S.alert, 'alarm');
    cue(S.pick, 'phone');
    cue(S.call, 'voice-call');
    cue(S.jet, 'engine');
    cue(S.radio, 'radio');
    cue(S.order, 'voice-order');
    cue(S.reply, 'voice-reply');
    cue(S.flyBy, 'flyby');
    cue(S.crossFrom, 'jet-pass');
    cue(S.blast, 'blast');

    if (lostDice > 0) {
      cue(S.dice, 'dice-lost');
    }

    strike.bombs.forEach((bomb, index) => {
      const x = -70 + (index / (BOMBS - 1)) * 136 + (random() - 0.5) * 4;
      const z = 1.5 + (random() - 0.5) * 6;
      const ground = Math.max(-0.2, terrainHeight(x, z));
      const fall = Math.sqrt((2 * (STRIKE_Y - ground)) / BOMB_GRAVITY);
      bomb.target.set(x, ground, z);
      bomb.releaseX = x - bombSpeed * fall;
      bomb.releaseAt = S.crossFrom + ((bomb.releaseX - STRIKE_FROM_X) / speed) * 1000;
      bomb.impactAt = bomb.releaseAt + fall * 1000;
      bomb.spread = Array.from({ length: 8 }, () => new T.Vector3(random() - 0.5, random(), random() - 0.5));

      if (index % 3 === 0) {
        cue(bomb.releaseAt + 150, 'whistle', 0.8);
      }

      cue(bomb.impactAt, 'boom', 0.7 + random() * 0.4);

      // Crater: una rejilla pegada al terreno (solo en tierra).
      const geometry = bomb.crater.geometry as ThreeModule.PlaneGeometry;
      const position = geometry.attributes['position'] as ThreeModule.BufferAttribute;
      const base = geometry.userData['base'] as Float32Array;

      for (let vertex = 0; vertex < position.count; vertex += 1) {
        const vx = x + base[vertex * 3];
        const vz = z + base[vertex * 3 + 2];
        position.setXYZ(vertex, vx, Math.max(0.02, terrainHeight(vx, vz)) + 0.07, vz);
      }

      position.needsUpdate = true;
      geometry.computeBoundingSphere();
      bomb.crater.userData['land'] = ground > 0.1;
    });

    this.cues.sort((a, b) => a.at - b.at);
  }

  private fireCues(t: number): void {
    for (const entry of this.cues) {
      if (entry.fired || entry.at > t) {
        continue;
      }

      entry.fired = true;

      // Si se llega tarde (al volver a la partida), lo que ya ha pasado no suena.
      if (t - entry.at < 1200) {
        this.onCue?.(entry.cue, entry.gain);
      }
    }
  }

  private stop(): void {
    this.active = false;
    this.overlay.root.style.display = 'none';
    this.hideStrike();
    this.lostMeshes.forEach((mesh) => (mesh.visible = false));

    if (this.strike) {
      this.strike.jet.group.visible = false;
      this.strike.trails.forEach((trail) => (trail.visible = false));
      this.strike.light.intensity = 0;
    }
  }

  /* --------------------------------- Rotulos --------------------------------- */

  private updateOverlay(t: number): void {
    const { top, bottom, fade, flash, alert, hud, subtitle } = this.overlay;
    const bars = Math.min(phase(t, 0, 600), 1 - phase(t, S.release, S.end));
    top.style.transform = `scaleY(${bars})`;
    bottom.style.transform = `scaleY(${bars})`;
    // Negro al entrar y al salir de la torre; destellos blancos entre planos.
    const black = Math.max(phase(t, 0, S.tower) * (1 - phase(t, S.tower, S.tower + 500)), 0);
    fade.style.opacity = String(black);
    const flashes = Math.max(1 - Math.abs(t - S.jet) / 260, 1 - Math.abs(t - S.island) / 420, 0);
    flash.style.opacity = String(flashes);
    // En la torre, despues de la alerta: bordes rojos latiendo.
    const pulse = t >= S.alert && t < S.jet ? (0.35 + 0.65 * Math.abs(Math.sin((t - S.alert) / 260))) * phase(t, S.alert, S.alert + 300) : 0;
    alert.style.opacity = String(pulse * 0.8);

    let text = '';

    if (t >= S.tower && t < S.jet) {
      const seconds = 12 + Math.floor((t - S.tower) / 1000);
      text = `TORRE DE CONTROL · VIGILANCIA AÉREA\n23:47:${String(seconds).padStart(2, '0')}${t >= S.alert ? '   ⚠ ALERTA' : ''}`;
    } else if (t >= S.jet && t < S.island) {
      const speed = Math.round(980 + smooth(phase(t, S.boost, S.boost + 900)) * 940);
      text = `HALCÓN 1 · ALT 9.000 m\nVEL ${speed.toLocaleString('es-ES')} km/h${t >= S.boost ? '   ▲ POSTQUEMADOR' : ''}`;
    } else if (t >= S.island && t < S.release) {
      text = 'OBJETIVO: LA ISLA';
    }

    if (text !== this.hudText) {
      this.hudText = text;
      hud.textContent = text;
    }

    hud.style.opacity = text ? '1' : '0';
    hud.style.color = t >= S.alert && t < S.jet ? '#ff8a80' : '#9dffc8';
    hud.style.borderLeftColor = hud.style.color;

    // Mientras suena una voz manda su subtitulo (aunque se pase de su tiempo o haya cambiado de plano); si no, el que toca.
    const voice = this.speaking?.() ?? null;
    const spoken = voice ? SUBTITLES.filter((entry) => entry.voice === voice && t >= entry.from - 500) : [];
    const held = spoken.find((entry) => t >= entry.from && t < entry.to) || spoken[spoken.length - 1] || null;
    const line = held || SUBTITLES.find((entry) => t >= entry.from && t < entry.to) || null;
    const subtitleText = line ? `${line.who}: ${line.text}` : '';

    if (subtitleText !== this.subtitleText) {
      this.subtitleText = subtitleText;
      subtitle.textContent = subtitleText;
      const style = SPEAKER_STYLE[line?.speaker || 'controller'];
      subtitle.style.color = style.color;
      subtitle.style.fontFamily = style.font;
    }

    subtitle.style.opacity = line ? String(Math.max(0, Math.min(1, (t - line.from) / 150, held ? 1 : (line.to - t) / 150))) : '0';
  }

  /* --------------------------------- La torre --------------------------------- */

  private npc(scene: ThreeModule.Scene, shirt: string, face: ThreeModule.Texture, extras: ThreeModule.Object3D[], pants?: string, bodyExtras: ThreeModule.Object3D[] = []): Npc {
    const holder = new this.T.Group();
    const rig = new MiiRig(this.T, shirt, pants ? { pantsColor: pants } : {});
    rig.setFaceTexture(face);
    // Sin enter() el Mii se queda escalado a casi cero (invisible); entra en el instante 0, antes de que se le vea.
    rig.enter(0);
    holder.add(rig.root);
    scene.add(holder);
    return { holder, rig, extras, bodyExtras, attached: false };
  }

  /** Pega el pelo (o el casco) a la cabeza del Mii, y los parches al torso, la primera vez que se anima. */
  private pose(npc: Npc, then: ((parts: MiiParts) => void) | null): void {
    npc.rig.poseOverride = (parts) => {
      if (!npc.attached) {
        npc.attached = true;
        npc.extras.forEach((extra) => parts.head.add(extra));
        npc.bodyExtras.forEach((extra) => parts.body.add(extra));
      }

      then?.(parts);
    };
  }

  private buildTower(): TowerSet {
    const T = this.T;
    const scene = new T.Scene();
    scene.background = new T.Color('#05080d');
    const camera = new T.PerspectiveCamera(45, 1, 0.05, 80);
    const material = (color: string, roughness = 0.8, metalness = 0) => new T.MeshStandardMaterial({ color, roughness, metalness });
    const box = (w: number, h: number, d: number, color: string, x: number, y: number, z: number, roughness = 0.7) => {
      const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), material(color, roughness, 0.2));
      mesh.position.set(x, y, z);
      scene.add(mesh);
      return mesh;
    };
    const screenCanvas = (width: number, height: number) => {
      const { canvas, context } = makeCanvas(width, height);
      return { canvas, context, texture: canvasTexture(T, canvas) };
    };

    // La sala: suelo, techo, paredes y el ventanal de la izquierda (atardecer sobre la pista).
    const floor = new T.Mesh(new T.PlaneGeometry(16, 14), material('#1c2430', 0.55));
    floor.rotation.x = -Math.PI / 2;
    floor.position.z = -0.5;
    scene.add(floor);
    const ceiling = new T.Mesh(new T.PlaneGeometry(16, 14), material('#0f141b'));
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 4.4, -0.5);
    scene.add(ceiling);
    const backWall = new T.Mesh(new T.PlaneGeometry(16, 4.4), material('#131a23'));
    backWall.position.set(0, 2.2, -6.7);
    scene.add(backWall);
    const frontWall = backWall.clone();
    frontWall.position.z = 6.2;
    frontWall.rotation.y = Math.PI;
    scene.add(frontWall);
    const rightWall = new T.Mesh(new T.PlaneGeometry(14, 4.4), material('#17202a'));
    rightWall.position.set(7, 2.2, -0.5);
    rightWall.rotation.y = -Math.PI / 2;
    scene.add(rightWall);

    for (let z = -5.5; z <= 4.5; z += 2) {
      box(0.08, 4.4, 0.5, '#202b38', 6.95, 2.2, z);
    }

    const sill = new T.Mesh(new T.PlaneGeometry(14, 1.1), material('#17202a'));
    sill.position.set(-7, 0.55, -0.5);
    sill.rotation.y = Math.PI / 2;
    scene.add(sill);
    const lintel = sill.clone();
    lintel.scale.y = 0.6;
    lintel.position.y = 4.07;
    scene.add(lintel);

    for (let z = -6.5; z <= 5.5; z += 2) {
      box(0.12, 3, 0.12, '#0b0f14', -7, 2.6, z);
    }

    box(0.14, 0.12, 13, '#0b0f14', -7, 1.1, -0.5);
    const dusk = makeCanvas(1024, 512);
    {
      const context = dusk.context;
      const sky = context.createLinearGradient(0, 0, 0, 512);
      sky.addColorStop(0, '#141a3a');
      sky.addColorStop(0.45, '#5b2f63');
      sky.addColorStop(0.7, '#ff7a45');
      sky.addColorStop(0.78, '#ffb36b');
      sky.addColorStop(0.8, '#1b1d26');
      sky.addColorStop(1, '#0d0f14');
      context.fillStyle = sky;
      context.fillRect(0, 0, 1024, 512);
      context.fillStyle = '#0d0f16';
      context.beginPath();
      context.moveTo(0, 410);

      for (let x = 0; x <= 1024; x += 64) {
        context.lineTo(x, 392 - Math.abs(Math.sin(x * 0.011)) * 40 - (x % 128 === 0 ? 12 : 0));
      }

      context.lineTo(1024, 412);
      context.fill();
      // Luces de la pista.
      for (let row = 0; row < 3; row += 1) {
        for (let x = 0; x < 1024; x += 26) {
          context.fillStyle = row === 1 ? 'rgba(120,200,255,0.9)' : 'rgba(255,220,140,0.9)';
          context.beginPath();
          context.arc(x + row * 9, 432 + row * 22, 2 + row, 0, Math.PI * 2);
          context.fill();
        }
      }
    }
    const backdrop = new T.Mesh(new T.PlaneGeometry(40, 18), new T.MeshBasicMaterial({ map: canvasTexture(T, dusk.canvas) }));
    backdrop.position.set(-15, 4, -0.5);
    backdrop.rotation.y = Math.PI / 2;
    scene.add(backdrop);

    // Pared de pantallas: el radar en el centro y cuatro de datos a los lados.
    const radar = screenCanvas(1024, 576);
    box(6.8, 3.95, 0.14, '#04060a', 0, 2.45, -6.6);
    const radarScreen = new T.Mesh(new T.PlaneGeometry(6.4, 3.6), new T.MeshBasicMaterial({ map: radar.texture, toneMapped: false }));
    radarScreen.position.set(0, 2.45, -6.52);
    scene.add(radarScreen);
    const data = [screenCanvas(512, 300), screenCanvas(512, 300)];

    for (const [index, [x, y]] of [
      [-4.85, 3.25],
      [-4.85, 1.55],
      [4.85, 3.25],
      [4.85, 1.55],
    ].entries()) {
      box(2.6, 1.55, 0.12, '#04060a', x, y, -6.6);
      const screen = new T.Mesh(new T.PlaneGeometry(2.4, 1.38), new T.MeshBasicMaterial({ map: data[index % 2].texture, toneMapped: false }));
      screen.position.set(x, y, -6.52);
      scene.add(screen);
    }

    // Tira de luz bajo las pantallas.
    const strip = new T.Mesh(new T.BoxGeometry(14, 0.05, 0.05), new T.MeshBasicMaterial({ color: '#3fa9ff' }));
    strip.position.set(0, 0.45, -6.55);
    scene.add(strip);

    // Fila de consolas con sus monitores y el puesto del controlador con el telefono rojo.
    for (const x of [-3.6, 0, 3.6]) {
      box(3.2, 0.9, 1.1, '#2a3440', x, 0.45, -3.45);
      const top = box(3.2, 0.08, 0.95, '#1a222b', x, 0.95, -3.4);
      top.rotation.x = 0.18;

      for (const offset of [-0.75, 0.75]) {
        box(0.95, 0.6, 0.05, '#05070a', x + offset, 1.42, -3.82);
        const monitor = new T.Mesh(new T.PlaneGeometry(0.86, 0.5), new T.MeshBasicMaterial({ map: data[(offset > 0 ? 1 : 0) ^ (x > 0 ? 1 : 0)].texture, toneMapped: false }));
        monitor.position.set(x + offset, 1.42, -3.79);
        scene.add(monitor);
        box(0.08, 0.35, 0.08, '#05070a', x + offset, 1.08, -3.85);
      }

      box(0.9, 0.04, 0.3, '#0d1116', x - 0.3, 1.01, -3.15);
    }

    box(2.2, 0.92, 0.8, '#2f3a47', 1.1, 0.46, -2.05);
    box(2.2, 0.06, 0.8, '#1a222b', 1.1, 0.95, -2.05);
    const red = material('#d32f2f', 0.35, 0.1);
    const phoneBase = new T.Mesh(new T.BoxGeometry(0.34, 0.1, 0.26), red);
    phoneBase.position.set(0.72, 1.03, -1.95);
    scene.add(phoneBase);
    const handset = () => {
      const group = new T.Group();
      const bar = new T.Mesh(new T.CapsuleGeometry(0.035, 0.26, 4, 8), red);
      bar.rotation.z = Math.PI / 2;
      group.add(bar);

      for (const side of [-1, 1]) {
        const cup = new T.Mesh(new T.SphereGeometry(0.06, 10, 8), red);
        cup.scale.set(1, 0.6, 1);
        cup.position.set(side * 0.16, -0.025, 0);
        group.add(cup);
      }

      return group;
    };
    const deskPhone = handset();
    deskPhone.position.set(0.72, 1.12, -1.95);
    scene.add(deskPhone);
    const handPhone = handset();
    handPhone.rotation.set(0, 0, Math.PI / 2);
    handPhone.position.set(0, -0.05, 0.08);
    handPhone.visible = false;

    // Baliza de alarma en el techo.
    const beaconMaterial = new T.MeshStandardMaterial({ color: '#5a0d0d', emissive: '#ff1a1a', emissiveIntensity: 0 });
    const beacon = new T.Mesh(new T.SphereGeometry(0.22, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), beaconMaterial);
    beacon.rotation.x = Math.PI;
    beacon.position.set(0, 4.4, -2.4);
    scene.add(beacon);
    const beacons = [0, 1].map(() => {
      const spot = new T.SpotLight('#ff2020', 0, 18, 0.5, 0.6, 1.2);
      spot.position.set(0, 4.25, -2.4);
      scene.add(spot, spot.target);
      return spot;
    });

    // Luces: penumbra azulada, el brillo de las pantallas y la luz del atardecer por el ventanal.
    scene.add(new T.HemisphereLight('#6d86a8', '#0b0f15', 0.55));
    const screenLight = new T.PointLight('#58c4ff', 22, 14, 1.6);
    screenLight.position.set(0, 2.4, -5.4);
    scene.add(screenLight);
    const sunset = new T.DirectionalLight('#ff9e6b', 0.7);
    sunset.position.set(-8, 3, 0.5);
    scene.add(sunset);
    const fill = new T.PointLight('#ffd7a8', 5, 9, 1.6);
    fill.position.set(2.6, 3.4, 1.5);
    scene.add(fill);

    // Personajes: el controlador (de pie, en su puesto) y dos operadores sentados.
    const faces = { calm: npcFace(T, 'calm', true), alarm: npcFace(T, 'alarm', true) };
    // El controlador va con mono de piloto: verde oliva, cinturon, cuello oscuro, parche con su nombre y las alas doradas.
    const suit: ThreeModule.Object3D[] = [];
    const belt = new T.Mesh(new T.TorusGeometry(0.29, 0.03, 8, 32), material('#2f3820'));
    belt.rotation.x = Math.PI / 2;
    belt.scale.set(1, 0.82, 1);
    belt.position.y = 0.09;
    const buckle = new T.Mesh(new T.BoxGeometry(0.08, 0.06, 0.02), material('#c9a227'));
    buckle.position.set(0, 0.09, 0.255);
    const collar = new T.Mesh(new T.TorusGeometry(0.1, 0.035, 8, 20), material('#3e4a26'));
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.6;
    const namePatch = new T.Mesh(new T.BoxGeometry(0.13, 0.065, 0.02), material('#e07b1f'));
    namePatch.position.set(-0.12, 0.4, 0.205);
    namePatch.rotation.y = -0.45;
    const wings = new T.Mesh(new T.BoxGeometry(0.14, 0.035, 0.02), material('#d4af37'));
    wings.position.set(0.12, 0.42, 0.205);
    wings.rotation.y = 0.45;
    suit.push(belt, buckle, collar, namePatch, wings);
    const controller = this.npc(scene, '#5b6b3a', faces.calm, [hairCap(T, '#8d8d8d')], '#556335', suit);
    controller.holder.position.set(1.4, 0, -1.0);
    controller.holder.rotation.y = Math.PI;
    controller.rig.attachToRightHand(handPhone);
    const operators = [
      { x: -3.4, shirt: '#3d5a80', hair: '#4e342e' },
      { x: 3.6, shirt: '#6d597a', hair: '#e0b45c' },
    ].map(({ x, shirt, hair }) => {
      const npc = this.npc(scene, shirt, npcFace(T, 'focused'), [hairCap(T, hair)]);
      npc.holder.position.set(x, 0.02, -2.55);
      npc.holder.rotation.y = Math.PI;
      npc.rig.pose = 'sit';
      const stool = new T.Mesh(new T.CylinderGeometry(0.28, 0.32, 0.6, 14), material('#11161c'));
      stool.position.set(x, 0.3, -2.45);
      scene.add(stool);
      return npc;
    });

    return { scene, camera, radar, data, screenLight, beacons, beaconMaterial, controller, operators, faces, deskPhone, handPhone, frame: 0, shocked: false };
  }

  private updateTower(t: number, delta: number): void {
    const tower = this.tower!;
    const T = this.T;
    const time = t / 1000;
    const alert = phase(t, S.alert, S.alert + 400);
    tower.frame += 1;
    this.drawRadar(t);

    if (tower.frame % 3 === 0) {
      tower.data.forEach((screen, index) => this.drawData(screen.context, t, index, alert > 0));
      tower.data.forEach((screen) => (screen.texture.needsUpdate = true));
    }

    // Luz de las pantallas (azul; roja y latiendo con la alerta) y la baliza girando.
    const pulse = alert > 0 ? 0.6 + 0.4 * Math.abs(Math.sin((t - S.alert) / 260)) : 1;
    tower.screenLight.color.set('#58c4ff').lerp(new T.Color('#ff3030'), alert);
    tower.screenLight.intensity = 22 * pulse;
    tower.beaconMaterial.emissiveIntensity = alert * (1.2 + Math.sin(t / 90));
    tower.beacons.forEach((spot, index) => {
      const angle = t / 260 + index * Math.PI;
      spot.intensity = alert * 90;
      spot.target.position.set(Math.cos(angle) * 4, 1.2, -2.4 + Math.sin(angle) * 4);
    });

    // Operadores: tecleando; con la alerta se giran a mirar al controlador y a la pantalla.
    tower.operators.forEach((npc, index) => {
      npc.rig.mood = 'seated-active';
      const turn = alert * (index === 0 ? -0.7 : 0.6) * (0.7 + 0.3 * Math.sin(t / 400 + index));
      this.pose(npc, (parts) => {
        parts.head.rotation.y = turn;

        if (alert > 0 && index === 1) {
          // La de la derecha senala la pantalla.
          parts.armRight.rotation.set(-2.2, 0, 0.3);
        }
      });
      npc.rig.update(time, delta, 'game');
    });

    // El controlador: tranquilo; se asusta; coge el telefono rojo y se lo pone en la oreja.
    const controller = tower.controller;
    const shocked = t >= S.shock;
    if (shocked !== tower.shocked) {
      tower.shocked = shocked;
      controller.rig.setFaceTexture(shocked ? tower.faces.alarm : tower.faces.calm);
    }
    controller.rig.mood = 'idle';
    tower.deskPhone.visible = t < S.pick;
    tower.handPhone.visible = t >= S.pick;
    this.pose(controller, (parts) => {
      if (t < S.shock) {
        // Mira la pantalla con los brazos cruzados detras.
        parts.head.rotation.x = -0.08;
        return;
      }

      if (t < S.grab) {
        // Susto: echa el cuerpo atras y se lleva las manos a la cabeza.
        const jolt = smooth(phase(t, S.shock, S.shock + 180));
        parts.body.rotation.x = -0.22 * jolt;
        parts.body.position.y += Math.sin(phase(t, S.shock, S.shock + 360) * Math.PI) * 0.12;
        parts.armLeft.rotation.set(-0.6 * jolt, 0, -2.3 * jolt);
        parts.armRight.rotation.set(-0.6 * jolt, 0, 2.3 * jolt);
        parts.head.rotation.y = t > S.shock + 500 ? Math.sin(t / 90) * 0.25 : 0;
        return;
      }

      if (t < S.pick) {
        // Se lanza a por el telefono (a su derecha, en la mesa).
        const reach = smooth(phase(t, S.grab, S.pick));
        parts.body.rotation.x = 0.25 * reach;
        parts.body.rotation.y = -0.25 * reach;
        parts.armRight.rotation.set(-1.05 * reach, 0, 0.15 + 0.25 * reach);
        parts.armLeft.rotation.set(-0.3, 0, -0.4);
        parts.head.rotation.x = 0.3 * reach;
        return;
      }

      // Telefono a la oreja; con la otra mano senala la pantalla mientras habla.
      const lift = smooth(phase(t, S.pick, S.ear));
      parts.body.rotation.x = lerp(0.25, -0.05, lift);
      parts.armRight.rotation.set(lerp(-1.05, -0.35, lift), 0, lerp(0.4, 2.55, lift));
      const talking = t >= S.call;
      parts.armLeft.rotation.set(talking ? -1.5 + Math.sin(t / 160) * 0.25 : -0.4, 0, talking ? -0.25 : -0.3);
      parts.head.rotation.z = -0.15 * lift;
      parts.head.rotation.x = talking ? Math.sin(t / 120) * 0.06 : 0;
    });
    controller.rig.update(time, delta, 'game');

    // Planos: general acercandose a la pared de pantallas; al saltar la alerta, a la pantalla; reaccion del controlador
    // y primer plano al telefono.
    const camera = tower.camera;
    const position = new T.Vector3();
    const target = new T.Vector3();

    if (t < S.alert) {
      const u = easeInOut(phase(t, S.tower, S.alert));
      position.set(lerp(-1.6, -0.6, u), lerp(2.9, 2.6, u), lerp(5.6, 3.2, u));
      target.set(0, 2.05, -6);
    } else if (t < S.shock) {
      const u = easeInOut(phase(t, S.alert, S.alert + 700));
      position.set(lerp(-0.6, -0.1, u), lerp(2.6, 2.45, u), lerp(3.2, -2.3, u));
      target.set(lerp(0, -0.6, u), 2.45, -6.5);
    } else if (t < S.call) {
      const u = phase(t, S.shock, S.call);
      position.set(lerp(-0.35, -0.1, u), lerp(1.95, 1.85, u), lerp(-3.7, -3.35, u));
      target.set(1.35, 1.55, -1.1);
    } else {
      const u = phase(t, S.call, this.towerEnd);
      position.set(lerp(0.55, 0.72, u) + Math.sin(t / 700) * 0.03, 2.0 + Math.sin(t / 530) * 0.02, lerp(-2.65, -2.4, u));
      target.set(1.42, 1.9, -1.0);
    }

    camera.fov = t >= S.shock && t < S.shock + 250 ? 40 : 45;
    camera.updateProjectionMatrix();
    camera.position.copy(position);
    camera.lookAt(target);
  }

  /** Pantalla del radar: el mapa de la isla, el barrido y, con la alerta, la caricatura localizada en la isla. */
  private drawRadar(t: number): void {
    const { context, texture } = this.tower!.radar;
    const width = 1024;
    const height = 576;
    const alert = phase(t, S.alert, S.alert + 700);
    const blink = Math.floor(t / 280) % 2 === 0;
    context.fillStyle = '#02100a';
    context.fillRect(0, 0, width, height);

    // Cabecera.
    context.fillStyle = alert > 0 ? (blink ? '#b71c1c' : '#7f0000') : '#0b3d24';
    context.fillRect(0, 0, width, 54);
    context.font = '900 30px ui-monospace, Consolas, monospace';
    context.textBaseline = 'middle';
    context.fillStyle = alert > 0 ? '#ffffff' : '#9dffc8';
    const stolen = this.towerVariant === 'crash';
    context.fillText(alert > 0 ? (stolen ? '⚠ ALERTA · 2 AVIONES ROBADOS' : '⚠ ALERTA · OBJETIVO LOCALIZADO') : 'RADAR · SECTOR 7 · SIN NOVEDAD', 24, 29);

    // Mapa (se acerca a la isla con la alerta).
    const map = this.images.map;
    const area = { x: 40, y: 72, w: 944, h: 488 };
    const fitScale = Math.min(area.w / 369, area.h / 201);
    const focus = { u: 0.68, v: 0.5 };
    const zoom = 1 + smooth(alert) * 0.7;
    const mapW = 369 * fitScale * zoom;
    const mapH = 201 * fitScale * zoom;
    const centerX = area.x + area.w / 2;
    const centerY = area.y + area.h / 2;
    const mapX = centerX - mapW * lerp(0.5, focus.u, smooth(alert));
    const mapY = centerY - mapH * lerp(0.5, focus.v, smooth(alert));
    context.save();
    context.beginPath();
    context.rect(area.x, area.y, area.w, area.h);
    context.clip();

    if (ready(map)) {
      context.globalAlpha = 0.85;
      context.drawImage(map, mapX, mapY, mapW, mapH);
      context.globalAlpha = 1;
    }

    context.fillStyle = 'rgba(0,40,22,0.35)';
    context.fillRect(area.x, area.y, area.w, area.h);
    context.strokeStyle = 'rgba(80,255,170,0.12)';
    context.lineWidth = 1;

    for (let x = area.x; x < area.x + area.w; x += 48) {
      context.beginPath();
      context.moveTo(x, area.y);
      context.lineTo(x, area.y + area.h);
      context.stroke();
    }

    for (let y = area.y; y < area.y + area.h; y += 48) {
      context.beginPath();
      context.moveTo(area.x, y);
      context.lineTo(area.x + area.w, y);
      context.stroke();
    }

    // Barrido del radar.
    const sweepAngle = (t / 1000) * 1.7;
    context.strokeStyle = 'rgba(80,255,170,0.25)';

    for (const radius of [90, 180, 270, 360]) {
      context.beginPath();
      context.arc(centerX, centerY, radius, 0, Math.PI * 2);
      context.stroke();
    }

    if ('createConicGradient' in context) {
      const sweep = context.createConicGradient(sweepAngle - 0.6, centerX, centerY);
      sweep.addColorStop(0, 'rgba(80,255,170,0)');
      sweep.addColorStop(0.095, alert > 0 ? 'rgba(255,80,80,0.35)' : 'rgba(80,255,170,0.35)');
      sweep.addColorStop(0.1, 'rgba(80,255,170,0)');
      sweep.addColorStop(1, 'rgba(80,255,170,0)');
      context.fillStyle = sweep;
      context.fillRect(area.x, area.y, area.w, area.h);
    }

    // Contactos sueltos.
    for (let index = 0; index < 7; index += 1) {
      const angle = index * 2.3 + 0.4;
      const radius = 70 + ((index * 53) % 280);
      const glow = Math.max(0, 1 - (((sweepAngle - angle) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / 2.5);
      context.fillStyle = `rgba(120,255,190,${0.25 + glow * 0.7})`;
      context.beginPath();
      context.arc(centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius, 4, 0, Math.PI * 2);
      context.fill();
    }

    // Objetivo en la isla: punto rojo latiendo con la mira.
    const targetX = mapX + mapW * focus.u;
    const targetY = mapY + mapH * focus.v;

    if (alert > 0) {
      const ring = 18 + ((t - S.alert) % 900) / 900 * 60;
      context.strokeStyle = `rgba(255,60,60,${1 - ((t - S.alert) % 900) / 900})`;
      context.lineWidth = 4;
      context.beginPath();
      context.arc(targetX, targetY, ring, 0, Math.PI * 2);
      context.stroke();
      context.fillStyle = '#ff3b3b';
      context.beginPath();
      context.arc(targetX, targetY, 10, 0, Math.PI * 2);
      context.fill();
      const size = 46 + Math.sin(t / 120) * 4;
      context.strokeStyle = '#ff5252';
      context.lineWidth = 5;

      for (const [sx, sy] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ]) {
        context.beginPath();
        context.moveTo(targetX + sx * size, targetY + sy * (size - 16));
        context.lineTo(targetX + sx * size, targetY + sy * size);
        context.lineTo(targetX + sx * (size - 16), targetY + sy * size);
        context.stroke();
      }
    }

    context.restore();

    // Ficha del localizado (la caricatura), con una linea hasta el objetivo.
    if (alert > 0) {
      const pop = Math.min(1.08, smooth(phase(t, S.alert + 200, S.alert + 500)) * 1.08) - Math.max(0, phase(t, S.alert + 500, S.alert + 650) * 0.08);
      const card = { x: 70, y: 96, w: 300, h: 380 };
      context.strokeStyle = 'rgba(255,82,82,0.9)';
      context.lineWidth = 3;
      context.setLineDash([10, 8]);
      context.beginPath();
      context.moveTo(card.x + card.w, card.y + 150);
      context.lineTo(targetX, targetY);
      context.stroke();
      context.setLineDash([]);
      context.save();
      context.translate(card.x + card.w / 2, card.y + card.h / 2);
      context.scale(pop, pop);
      context.translate(-card.w / 2, -card.h / 2);
      context.fillStyle = '#1a0606';
      context.fillRect(0, 0, card.w, card.h);
      const target = this.images.target;

      if (stolen) {
        // Dos aviones de pasajeros sobre fondo rojo (en lugar de la cara).
        context.fillStyle = blink ? '#5a0b0b' : '#3a0707';
        context.fillRect(14, 14, card.w - 28, card.w - 28);
        drawPlaneIcon(context, card.w * 0.36, card.w * 0.46, 170, '#ffffff');
        drawPlaneIcon(context, card.w * 0.66, card.w * 0.56, 120, '#ffcdd2');
      } else if (ready(target)) {
        // Recorte cuadrado de la cara.
        const side = Math.min(target.naturalWidth, target.naturalHeight) * 0.66;
        context.drawImage(target, target.naturalWidth * 0.2, target.naturalHeight * 0.02, side, side, 14, 14, card.w - 28, card.w - 28);
      }

      context.strokeStyle = blink ? '#ff1744' : '#ff8a80';
      context.lineWidth = 8;
      context.strokeRect(4, 4, card.w - 8, card.h - 8);
      context.fillStyle = blink ? '#ff1744' : '#b71c1c';
      context.fillRect(0, card.w - 6, card.w, card.h - card.w + 6);
      context.fillStyle = '#ffffff';
      context.font = '900 24px system-ui, sans-serif';
      context.textAlign = 'center';
      context.fillText(stolen ? 'AVIONES ROBADOS' : 'SEÑAL LOCALIZADA', card.w / 2, card.w + 22);
      context.fillText(stolen ? '2 · FUERA DE RUTA' : 'EN LA ISLA', card.w / 2, card.w + 52);
      context.textAlign = 'left';
      context.restore();
    }

    // Lineas de barrido de la pantalla.
    context.fillStyle = 'rgba(0,0,0,0.13)';

    for (let y = 0; y < height; y += 4) {
      context.fillRect(0, y, width, 2);
    }

    if (alert > 0 && blink) {
      context.strokeStyle = '#ff1744';
      context.lineWidth = 10;
      context.strokeRect(5, 5, width - 10, height - 10);
    }

    texture.needsUpdate = true;
  }

  /** Pantallas de datos: lineas de texto que suben y una onda. */
  private drawData(context: CanvasRenderingContext2D, t: number, index: number, alert: boolean): void {
    const color = alert ? '#ff8a80' : index === 0 ? '#9dffc8' : '#8fd3ff';
    context.fillStyle = alert ? '#180404' : '#03100d';
    context.fillRect(0, 0, 512, 300);
    context.font = '700 20px ui-monospace, Consolas, monospace';
    context.fillStyle = color;
    const scroll = Math.floor(t / 160);

    for (let row = 0; row < 7; row += 1) {
      const n = scroll + row + index * 17;
      const line = alert && row % 2 === 0 ? (this.towerVariant === 'crash' ? `ROBO ${String(n % 97).padStart(2, '0')} · TRANSPONDEDOR OFF` : `ALERTA ${String(n % 97).padStart(2, '0')} · ISLA · PRIORIDAD 1`) : `TRK ${String((n * 37) % 9000).padStart(4, '0')}  ALT ${(n * 131) % 40}0  HDG ${String((n * 29) % 360).padStart(3, '0')}`;
      context.fillText(line, 16, 30 + row * 26);
    }

    context.strokeStyle = color;
    context.lineWidth = 3;
    context.beginPath();

    for (let x = 0; x <= 512; x += 8) {
      const y = 262 + Math.sin(x * 0.05 + t / 180 + index) * (alert ? 26 : 12) * Math.sin(x * 0.013 + t / 900);

      if (x === 0) {
        context.moveTo(x, y);
      } else {
        context.lineTo(x, y);
      }
    }

    context.stroke();
  }

  /* --------------------------------- El cielo --------------------------------- */

  private buildSky(): SkySet {
    const T = this.T;
    const scene = new T.Scene();
    scene.fog = new T.Fog('#cfe8ff', 140, 560);
    const camera = new T.PerspectiveCamera(42, 1, 0.1, 1500);

    // Cielo con degradado, el sol a contraluz y el mar muy abajo.
    const domeGeometry = new T.SphereGeometry(700, 32, 16);
    const colors: number[] = [];
    const top = new T.Color('#1f63bd');
    const horizon = new T.Color('#a8dbff');
    const below = new T.Color('#e9f6ff');
    const domePosition = domeGeometry.attributes['position'];

    for (let index = 0; index < domePosition.count; index += 1) {
      const y = domePosition.getY(index) / 700;
      const color = y > 0 ? horizon.clone().lerp(top, smooth(clamp01(y * 1.6))) : horizon.clone().lerp(below, smooth(clamp01(-y * 3)));
      colors.push(color.r, color.g, color.b);
    }

    domeGeometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    scene.add(new T.Mesh(domeGeometry, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide, fog: false, depthWrite: false })));
    const sun = new T.Sprite(new T.SpriteMaterial({ map: glowTexture(T, 'rgba(255,255,240,1)', 'rgba(255,220,150,0.45)'), blending: T.AdditiveBlending, fog: false, depthWrite: false }));
    sun.scale.setScalar(260);
    sun.position.set(-160, 130, -560);
    scene.add(sun);
    const sea = new T.Mesh(new T.PlaneGeometry(5000, 5000), new T.MeshStandardMaterial({ color: '#2a6fa8', roughness: 0.3 }));
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = -280;
    scene.add(sea);
    scene.add(new T.HemisphereLight('#d5ecff', '#6f8fb0', 1.15));
    const key = new T.DirectionalLight('#fff0d6', 2.8);
    key.position.set(-160, 130, -560);
    scene.add(key);
    const fill = new T.DirectionalLight('#bcd7ff', 0.9);
    fill.position.set(4, 5, 10);
    scene.add(fill);

    // Nubes (pasan hacia atras) y lineas de velocidad.
    const random = seeded(91);
    const cloudMaterials = [puffTexture(T, 3, 'rgba(255,255,255,0.95)'), puffTexture(T, 8, 'rgba(244,248,255,0.9)')].map(
      (map) => new T.SpriteMaterial({ map, transparent: true, depthWrite: false, opacity: 0.92 }),
    );
    const clouds = Array.from({ length: 48 }, (_, index) => {
      const sprite = new T.Sprite(cloudMaterials[index % 2]);
      let x = (random() - 0.5) * 340;
      let y = -75 + random() * 95;

      // Que ninguna pase por delante de la camara tapandolo todo.
      if (Math.abs(x) < 16 && y > -24) {
        y = -26 - random() * 30;
        x += x < 0 ? -8 : 8;
      }

      const size = 30 + random() * 60;
      sprite.scale.set(size, size * 0.55, 1);
      sprite.position.set(x, y, 0);
      scene.add(sprite);
      return { sprite, z: -560 + random() * 600 };
    });
    const linesMaterial = new T.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.15, blending: T.AdditiveBlending, depthWrite: false, fog: false });
    const lineGeometry = new T.PlaneGeometry(0.035, 1).rotateX(Math.PI / 2);
    const lines = Array.from({ length: 70 }, () => {
      const mesh = new T.Mesh(lineGeometry, linesMaterial);
      const angle = random() * Math.PI * 2;
      const radius = 3 + random() * 12;
      mesh.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius * 0.7, 0);
      mesh.rotation.z = random() * Math.PI;
      mesh.scale.z = 4 + random() * 10;
      scene.add(mesh);
      return { mesh, z: -90 + random() * 110 };
    });

    // El caza y su piloto (con casco y la visera subida para que se le vea la cara).
    const jet = buildJet(T, false);
    scene.add(jet.group);
    const helmet = new T.Mesh(new T.SphereGeometry(0.5, 26, 16, 0, Math.PI * 2, 0, 1.75), new T.MeshStandardMaterial({ color: '#dfe5ea', roughness: 0.4, metalness: 0.1 }));
    helmet.scale.set(1.02, 1.1, 1.02);
    helmet.position.set(0, 0.45, -0.04);
    helmet.rotation.x = -0.55;
    const visor = new T.Mesh(
      new T.SphereGeometry(0.535, 26, 8, Math.PI / 2 - 0.95, 1.9, 0.3, 0.42),
      new T.MeshStandardMaterial({ color: '#d9a441', metalness: 0.9, roughness: 0.15, side: T.DoubleSide }),
    );
    visor.position.set(0, 0.45, 0);
    const pilot = this.npc(scene, '#5b6b3a', npcFace(T, 'pilot'), [helmet, visor]);
    scene.remove(pilot.holder);
    pilot.holder.scale.setScalar(0.3);
    pilot.rig.pose = 'sit';
    jet.seat.add(pilot.holder);

    // Estelas de las puntas de las alas.
    const trailMap = trailTexture(T);
    const trails = jet.tips.map((tip) => {
      const trail = new T.Mesh(new T.PlaneGeometry(1, 0.12).rotateX(-Math.PI / 2).rotateY(-Math.PI / 2), new T.MeshBasicMaterial({ map: trailMap, transparent: true, depthWrite: false, opacity: 0.6, side: T.DoubleSide }));
      trail.position.copy(tip);
      jet.group.add(trail);
      return trail;
    });

    return { scene, camera, jet, pilot, clouds, lines, linesMaterial, trails, distance: 0 };
  }

  private updateSky(t: number, delta: number): void {
    const sky = this.sky!;
    const T = this.T;
    const time = t / 1000;
    const boost = smooth(phase(t, S.boost, S.boost + 700));
    const flyBy = phase(t, S.flyBy, S.flyBy + 1000);
    const speed = 80 + boost * 300;
    sky.distance += speed * delta;

    // Nubes y lineas pasando hacia atras (mas rapido al acelerar).
    for (const cloud of sky.clouds) {
      cloud.sprite.position.z = ((((cloud.z + sky.distance + 560) % 620) + 620) % 620) - 560;
    }

    for (const line of sky.lines) {
      line.mesh.position.z = ((((line.z + sky.distance * 1.7 + 90) % 115) + 115) % 115) - 90;
    }

    sky.linesMaterial.opacity = 0.12 + boost * 0.55;

    // El caza: vibra un poco (mas con el postquemador); al final sube y pasa por encima de la camara.
    const jitter = 0.01 + boost * 0.045;
    const group = sky.jet.group;
    group.position.set(
      Math.sin(t * 0.031) * jitter + Math.sin(t * 0.0013) * 0.08,
      Math.sin(t * 0.027) * jitter + Math.sin(t * 0.0011) * 0.12 + flyBy * flyBy * 4.5,
      flyBy * flyBy * 24 + boost * 0.8,
    );
    group.rotation.set(-flyBy * 0.35 + Math.sin(t * 0.0017) * 0.02, 0, Math.sin(t * 0.0009) * 0.07 + Math.sin(t * 0.05) * jitter * 0.6);
    const flicker = 0.9 + Math.sin(t * 0.09) * 0.06 + Math.sin(t * 0.23) * 0.05;
    sky.jet.flame.scale.set(1 + boost * 0.25, 1 + boost * 0.25, (0.45 + boost * 1.5) * flicker);
    (sky.jet.flame.material as ThreeModule.MeshBasicMaterial).opacity = 0.35 + boost * 0.5;
    sky.jet.core.scale.set(1, 1, (0.6 + boost * 1.2) * flicker);
    sky.trails.forEach((trail) => {
      trail.scale.z = 6 + boost * 26;
      trail.position.z = -1.75 - trail.scale.z / 2;
      (trail.material as ThreeModule.MeshBasicMaterial).opacity = 0.25 + boost * 0.55;
    });

    // El piloto: atento a la radio, asiente y levanta el pulgar; al acelerar, pegado al asiento.
    const pilot = sky.pilot;
    pilot.rig.mood = 'idle';
    this.pose(pilot, (parts) => {
      parts.head.rotation.y = t > S.radio && t < S.reply ? -0.18 + Math.sin(t / 700) * 0.05 : Math.sin(t / 1300) * 0.12;
      parts.head.rotation.x = t > S.reply && t < S.boost ? Math.abs(Math.sin((t - S.reply) / 140)) * 0.18 : 0;
      parts.armLeft.rotation.set(-1.2, 0, -0.1);
      parts.armRight.rotation.set(-1.25, 0, 0.1);

      if (t > S.reply && t < S.boost + 200) {
        const raise = Math.sin(phase(t, S.reply, S.boost + 200) * Math.PI);
        parts.armRight.rotation.set(-1.25 - raise * 1.1, 0, 0.1 + raise * 0.4);
      }

      parts.body.rotation.x = -boost * 0.12;
    });
    pilot.rig.update(time, delta, 'game');

    // Camara delante del caza, girando despacio alrededor de la cabina; al acelerar tiembla y se abre el angulo.
    const camera = sky.camera;
    const u = easeInOut(phase(t, S.jet, S.boost));
    const angle = lerp(0.42, -0.32, u);
    const distance = lerp(7.8, 6.2, u) + boost * 0.8;
    const height = lerp(1.4, 0.95, u);
    const shake = boost * (1 - flyBy) * 0.05;
    camera.position.set(Math.sin(angle) * distance + Math.sin(t * 0.07) * shake, height + Math.sin(t * 0.09) * shake, Math.cos(angle) * distance + 1);
    const look = new T.Vector3(0, 0.4, 1.1).lerp(group.position.clone().add(new T.Vector3(0, 0.4, 1.1)), flyBy);
    camera.fov = 42 + boost * 14 + flyBy * 10;
    camera.updateProjectionMatrix();
    camera.lookAt(look);
  }

  /* ------------------------------ Bombardeo (isla) ------------------------------ */

  private blastSet(scale: number, smokeCount: number, debrisCount: number): Blast {
    const T = this.T;
    const flashMap = (this.flashMap ??= glowTexture(T, 'rgba(255,255,235,1)', 'rgba(255,190,90,0.6)'));
    const smokeMap = (this.smokeMap ??= puffTexture(T, 21, 'rgba(255,255,255,0.95)'));
    const flash = new T.Sprite(new T.SpriteMaterial({ map: flashMap, blending: T.AdditiveBlending, depthWrite: false, transparent: true }));
    const fireball = new T.Mesh(new T.IcosahedronGeometry(1, 2), new T.MeshBasicMaterial({ color: '#ffd27a', transparent: true, depthWrite: false }));
    const ring = new T.Mesh(
      new T.RingGeometry(0.75, 1, 48).rotateX(-Math.PI / 2),
      new T.MeshBasicMaterial({ color: '#fff1c4', transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide }),
    );
    const smoke = Array.from({ length: smokeCount }, () => new T.Sprite(new T.SpriteMaterial({ map: smokeMap, transparent: true, depthWrite: false, color: '#6a625c' })));
    const debrisMaterial = new T.MeshStandardMaterial({ color: '#3b2f25', roughness: 0.9 });
    const debris = Array.from({ length: debrisCount }, () => new T.Mesh(new T.BoxGeometry(0.35 * scale, 0.25 * scale, 0.3 * scale), debrisMaterial));
    [flash, fireball, ring, ...smoke, ...debris].forEach((object) => {
      object.visible = false;
      this.main.add(object);
    });
    fireball.userData['scale'] = scale;
    return { flash, fireball, ring, smoke, debris };
  }

  private buildStrike(): StrikeSet {
    const T = this.T;
    const jet = buildJet(T, true);
    jet.group.scale.setScalar(2.4);
    jet.group.visible = false;
    this.main.add(jet.group);
    const trailMap = trailTexture(T);
    const trails = [0, 1].map(() => {
      const trail = new T.Mesh(new T.PlaneGeometry(1, 0.9).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: trailMap, transparent: true, depthWrite: false, opacity: 0.7, side: T.DoubleSide }));
      trail.visible = false;
      this.main.add(trail);
      return trail;
    });
    const scorch = scorchTexture(T);
    const bombMaterial = new T.MeshStandardMaterial({ color: '#39402f', roughness: 0.6, metalness: 0.3 });
    const bombs: Bomb[] = Array.from({ length: BOMBS }, () => {
      const mesh = new T.Group();
      const body = new T.Mesh(new T.CapsuleGeometry(0.32, 1.3, 4, 10).rotateZ(-Math.PI / 2), bombMaterial);
      mesh.add(body);

      for (let index = 0; index < 4; index += 1) {
        const fin = new T.Mesh(new T.BoxGeometry(0.4, 0.04, 0.5), bombMaterial);
        fin.position.x = -0.9;
        fin.rotation.x = (index * Math.PI) / 2;
        mesh.add(fin);
      }

      mesh.visible = false;
      this.main.add(mesh);
      const geometry = new T.PlaneGeometry(8, 8, 16, 16).rotateX(-Math.PI / 2);
      geometry.userData['base'] = Float32Array.from(geometry.attributes['position'].array as Float32Array);
      const crater = new T.Mesh(
        geometry,
        new T.MeshStandardMaterial({ map: scorch, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
      );
      crater.visible = false;
      crater.renderOrder = 1;
      this.main.add(crater);
      return { mesh, blast: this.blastSet(1, 6, 6), crater, target: new T.Vector3(), releaseAt: 0, impactAt: 0, releaseX: 0, spread: [] };
    });
    const puffs = Array.from({ length: 8 }, () => this.blastSet(0.4, 4, 0));
    const light = new T.PointLight('#ffb35c', 0, 90, 1.3);
    this.main.add(light);
    return { jet, trails, bombs, puffs, light };
  }

  private hideStrike(): void {
    const strike = this.strike;

    if (!strike) {
      return;
    }

    for (const bomb of strike.bombs) {
      bomb.mesh.visible = false;
      bomb.crater.visible = false;
      this.hideBlast(bomb.blast);
    }

    strike.puffs.forEach((puff) => this.hideBlast(puff));
  }

  private hideBlast(blast: Blast): void {
    blast.flash.visible = false;
    blast.fireball.visible = false;
    blast.ring.visible = false;
    blast.smoke.forEach((sprite) => (sprite.visible = false));
    blast.debris.forEach((piece) => (piece.visible = false));
  }

  /** Una explosion `dt` segundos despues de empezar (centro en el suelo). */
  private animateBlast(blast: Blast, at: V3, dt: number, spread: V3[], scale: number): void {
    const T = this.T;
    const visible = dt >= 0;
    // Destello.
    blast.flash.visible = visible && dt < 0.35;

    if (blast.flash.visible) {
      blast.flash.position.set(at.x, at.y + 1.5 * scale, at.z);
      blast.flash.scale.setScalar((6 + dt * 50) * scale);
      (blast.flash.material as ThreeModule.SpriteMaterial).opacity = 1 - dt / 0.35;
    }

    // Bola de fuego: amarilla, naranja, roja oscura y se apaga.
    blast.fireball.visible = visible && dt < 1.5;

    if (blast.fireball.visible) {
      const radius = 3.6 * scale * (1 - Math.exp(-dt * 7));
      blast.fireball.position.set(at.x, at.y + radius * 0.55 + dt * 1.6 * scale, at.z);
      blast.fireball.scale.set(radius, radius * 0.85, radius);
      const material = blast.fireball.material as ThreeModule.MeshBasicMaterial;
      const color = dt < 0.15 ? new T.Color('#fff3b0').lerp(new T.Color('#ff8a1f'), dt / 0.15) : dt < 0.7 ? new T.Color('#ff8a1f').lerp(new T.Color('#8a1f0a'), (dt - 0.15) / 0.55) : new T.Color('#8a1f0a').lerp(new T.Color('#3a3330'), clamp01((dt - 0.7) / 0.6));
      material.color.copy(color);
      material.opacity = 1 - clamp01((dt - 0.55) / 0.95);
    }

    // Onda expansiva a ras de suelo.
    blast.ring.visible = visible && dt < 0.7;

    if (blast.ring.visible) {
      blast.ring.position.set(at.x, at.y + 0.35, at.z);
      blast.ring.scale.setScalar((1 + dt * 28) * scale);
      (blast.ring.material as ThreeModule.MeshBasicMaterial).opacity = 0.85 * Math.pow(1 - dt / 0.7, 2);
    }

    // Columna de humo: sube, crece y se aclara.
    blast.smoke.forEach((sprite, index) => {
      const local = dt - index * 0.08;
      sprite.visible = visible && local > 0 && local < 4.6;

      if (!sprite.visible) {
        return;
      }

      const direction = spread[index % spread.length] || new T.Vector3();
      const rise = (2.2 + index * 0.45) * local * (1 - local / 10);
      sprite.position.set(at.x + direction.x * (1.2 + local) * scale, at.y + (1 + rise) * scale, at.z + direction.z * (1.2 + local) * scale);
      sprite.scale.setScalar((3 + local * 2.3) * scale);
      const material = sprite.material as ThreeModule.SpriteMaterial;
      material.color.set(local < 0.5 ? '#ff9a5a' : '#5b5550').lerp(new T.Color('#8f8a85'), clamp01((local - 0.5) / 3));
      material.opacity = Math.min(1, local / 0.25) * 0.85 * (1 - clamp01((local - 2.8) / 1.8));
    });

    // Cascotes que saltan.
    blast.debris.forEach((piece, index) => {
      piece.visible = visible && dt < 1.6;

      if (!piece.visible) {
        return;
      }

      const direction = spread[index % spread.length] || new T.Vector3(0, 1, 0);
      const vx = direction.x * 16 * scale;
      const vz = direction.z * 16 * scale;
      const vy = (8 + direction.y * 8) * scale;
      const x = at.x + vx * dt;
      const z = at.z + vz * dt;
      piece.position.set(x, Math.max(terrainHeight(x, z) + 0.1, at.y + vy * dt - 12.5 * dt * dt), z);
      piece.rotation.set(dt * 9 + index, dt * 7, dt * 5);
    });
  }

  /** Dados especiales del del turno: salen disparados hacia arriba y hacia atras (lejos de la camara) y desaparecen. */
  private updateLostDice(t: number, focus: V3 | null, kinds: IslSpecialDie[]): void {
    const T = this.T;

    while (this.lostMeshes.length < kinds.length) {
      const mesh = new T.Mesh(new T.BoxGeometry(0.26, 0.26, 0.26));
      mesh.visible = false;
      this.main.add(mesh);
      this.lostMeshes.push(mesh);
    }

    const back = new T.Vector3(-Math.sin(ISO_HEADING), 0, -Math.cos(ISO_HEADING));
    const side = new T.Vector3(Math.cos(ISO_HEADING), 0, -Math.sin(ISO_HEADING));
    const dt = (t - S.dice) / 1000;

    this.lostMeshes.forEach((mesh, index) => {
      const kind = kinds[index];
      const local = dt - index * 0.07;
      mesh.visible = Boolean(kind && focus && local >= 0 && local < 1.8);

      if (!mesh.visible) {
        return;
      }

      let materials = this.dieMaterials.get(kind);

      if (!materials) {
        const look = SPECIAL_DICE[kind];
        materials = [0, 1, 2, 3, 4, 5].map((face) => new T.MeshStandardMaterial({ map: faceTexture(T, look, look.faces[face]), roughness: 0.35 }));
        this.dieMaterials.set(kind, materials);
      }

      mesh.material = materials;
      // Abanico: cada dado hacia un lado, todos hacia arriba y hacia atras, con gravedad.
      const spread = kinds.length > 1 ? (index / (kinds.length - 1) - 0.5) * 2 : 0;
      const up = 5 + (index % 2) * 0.7;
      mesh.position
        .copy(focus!)
        .add(new T.Vector3(0, 0.95 + up * local - 4.9 * local * local, 0))
        .addScaledVector(back, 3 * local)
        .addScaledVector(side, spread * 1.7 * local);
      mesh.rotation.set(local * 9 + index, local * 7, local * 5);
      mesh.scale.setScalar(Math.max(0.001, Math.min(1, local / 0.12) * (1 - clamp01((local - 1.3) / 0.45))));
    });
  }

  /** Plano de la isla. Devuelve la camara (vista aerea y despues cerca del del turno). */
  private updateStrike(t: number, focus: V3 | null): { position: V3; target: V3; fov: number } {
    const T = this.T;
    const strike = this.strike!;
    const speed = (STRIKE_TO_X - STRIKE_FROM_X) / ((S.crossTo - S.crossFrom) / 1000);
    const crossing = t >= S.crossFrom - 200 && t <= S.crossTo + 200;
    const jetX = STRIKE_FROM_X + ((t - S.crossFrom) / 1000) * speed;
    const jetZ = 1.5;

    // El caza: cruza en linea recta con su sombra sobre la isla y dos estelas detras.
    strike.jet.group.visible = crossing;
    strike.jet.group.position.set(jetX, STRIKE_Y + Math.sin(t / 300) * 0.3, jetZ);
    strike.jet.group.rotation.set(0, Math.PI / 2, Math.sin(t / 500) * 0.06);
    strike.jet.flame.scale.set(1.2, 1.2, 1.4 + Math.sin(t * 0.1) * 0.15);
    strike.jet.core.scale.set(1, 1, 1.3);
    strike.trails.forEach((trail, index) => {
      const start = STRIKE_FROM_X;
      const end = jetX - 4;
      trail.visible = t >= S.crossFrom && t < S.crossTo + 2500 && end > start;
      const fadeOut = 1 - phase(t, S.crossTo, S.crossTo + 2500);
      const tipZ = jetZ + (index === 0 ? -7 : 7);
      const tail = Math.max(start, end - 160);
      trail.position.set((tail + end) / 2, STRIKE_Y - 0.1, tipZ);
      trail.scale.set(Math.max(0.01, end - tail), 1, 1);
      (trail.material as ThreeModule.MeshBasicMaterial).opacity = 0.65 * fadeOut;
    });

    // Bombas cayendo en parabola y sus explosiones; los crateres se quedan unos segundos y se borran.
    let shake = 0;
    let lightAt: V3 | null = null;
    let lightPower = 0;

    for (const bomb of strike.bombs) {
      const falling = (t - bomb.releaseAt) / 1000;
      const fall = (bomb.impactAt - bomb.releaseAt) / 1000;
      bomb.mesh.visible = falling >= 0 && falling < fall;

      if (bomb.mesh.visible) {
        const vx = speed * 0.7;
        const vy = -BOMB_GRAVITY * falling;
        bomb.mesh.position.set(bomb.releaseX + vx * falling, STRIKE_Y - 1.2 - 0.5 * BOMB_GRAVITY * falling * falling, bomb.target.z);
        bomb.mesh.rotation.set(0, 0, Math.atan2(vy, vx));
      }

      const dt = (t - bomb.impactAt) / 1000;
      this.animateBlast(bomb.blast, bomb.target, dt, bomb.spread, 1);
      bomb.crater.visible = dt >= 0 && bomb.crater.userData['land'] && dt < 4.6;

      if (bomb.crater.visible) {
        (bomb.crater.material as ThreeModule.MeshStandardMaterial).opacity = Math.min(1, dt / 0.15) * 0.95 * (1 - clamp01((dt - 3) / 1.5));
      }

      if (dt >= 0 && dt < 0.8) {
        shake += Math.exp(-dt * 5) * 0.55;
      }

      if (dt >= 0 && dt < 0.6 && Math.exp(-dt * 8) > lightPower) {
        lightPower = Math.exp(-dt * 8);
        lightAt = bomb.target;
      }
    }

    // Cada jugador sale despedido con su propia explosion.
    strike.puffs.forEach((puff, index) => {
      const from = this.blastFrom?.[index];

      if (!from) {
        this.hideBlast(puff);
        return;
      }

      const dt = (t - S.blast) / 1000;
      this.animateBlast(puff, from, dt, [new T.Vector3(0.3, 0.5, -0.2), new T.Vector3(-0.3, 0.7, 0.25), new T.Vector3(0.1, 0.9, 0.3), new T.Vector3(-0.2, 0.4, -0.3)], 0.45);

      if (dt >= 0 && dt < 0.5) {
        shake += Math.exp(-dt * 6) * 0.25;
      }

      if (dt >= 0 && dt < 0.4 && Math.exp(-dt * 8) > lightPower) {
        lightPower = Math.exp(-dt * 8);
        lightAt = from;
      }
    });

    if (lightAt) {
      strike.light.position.set(lightAt.x, lightAt.y + 4, lightAt.z);
      strike.light.intensity = 900 * lightPower;
    }

    // Camara: vista aerea de toda la isla siguiendo un poco al caza; despues se acerca al del turno.
    const isoTarget = new T.Vector3(lerp(-18, 22, phase(t, S.island, S.crossTo)), 2, 2);
    const isoDistance = lerp(210, 188, phase(t, S.island, S.closeUp));
    const isoPosition = isoTarget.clone().add(new T.Vector3(Math.sin(ISO_HEADING) * isoDistance * 0.79, isoDistance * 0.61, Math.cos(ISO_HEADING) * isoDistance * 0.79));
    const near = smooth(phase(t, S.closeUp, S.closeUp + 1100));
    let target = isoTarget;
    let position = isoPosition;

    if (near > 0 && focus) {
      const closeTarget = focus.clone().add(new T.Vector3(0, 0.8, 0));
      const closePosition = closeTarget.clone().add(new T.Vector3(Math.sin(ISO_HEADING) * 13, 9, Math.cos(ISO_HEADING) * 13));
      closePosition.y = Math.max(closePosition.y, terrainHeight(closePosition.x, closePosition.z) + 2.5);
      target = isoTarget.clone().lerp(closeTarget, near);
      position = isoPosition.clone().lerp(closePosition, near);
      // Ya en el suelo: plano de frente, cerca, del del turno aturdido (el muñeco se gira hacia la camara).
      const front = smooth(phase(t, S.front, S.front + 900));

      if (front > 0) {
        const frontTarget = focus.clone().add(new T.Vector3(0, 0.6, 0));
        const frontPosition = frontTarget.clone().add(new T.Vector3(Math.sin(ISO_HEADING) * 3.6, 1.1, Math.cos(ISO_HEADING) * 3.6));
        frontPosition.y = Math.max(frontPosition.y, terrainHeight(frontPosition.x, frontPosition.z) + 1);
        target.lerp(frontTarget, front);
        position.lerp(frontPosition, front);
      }
    }

    const amount = Math.min(1.2, shake) * (near > 0 ? 0.35 : 1);
    position.add(new T.Vector3(Math.sin(t * 0.083) * amount, Math.sin(t * 0.071 + 1) * amount, Math.sin(t * 0.097 + 2) * amount));
    return { position, target, fov: lerp(34, 42, near) };
  }
}
