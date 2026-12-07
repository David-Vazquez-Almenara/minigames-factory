import type * as ThreeModule from 'three';
import { MiiParts, MiiRig } from '../../../shared/components/mii-stage/mii-rig';
import {
  BOMBING_MS,
  CinematicCue,
  CinematicFrame,
  IslandCinematic,
  canvasTexture,
  clamp01,
  easeInOut,
  glowTexture,
  hairCap,
  lerp,
  makeCanvas,
  npcFace,
  phase,
  seeded,
  smooth,
} from './island-cinematic';

/*
 * Segunda cinematica de la casilla de maldad: el crack bursatil. Va con el reloj del servidor (turn.cinematic.at) y
 * con los mismos tiempos que el servidor (ISL_EVIL_EVENTS en server.js: dura 46,8 s y a los 36 s sale el cartel y
 * empieza la penalizacion).
 *
 *   1. Torre de control (la misma de la otra cinematica): salta la alerta con dos aviones robados en el radar y el
 *      controlador coge el telefono y da el aviso por la linea y por radio.
 *   2. Oficina de la planta 38 de una torre financiera: un oficinista trabaja tranquilo; retumba todo, mira por la
 *      ventana y ve venir de muy lejos uno de los aviones, poco a poco; en el ultimo momento sube y pasa rozando el
 *      tejado: el estampido rompe el ventanal, vuelan los papeles y el oficinista se cae de espaldas con la silla.
 *   3. Vista aerea con dos rascacielos muy altos en el centro: el avion pasa a media altura por delante de los dos y la onda
 *      expansiva les revienta los cristales. Lluvia de papeles con la ciudad temblando.
 *   4. Fundido a blanco y vuelta al tablero con el cartel de la nueva regla.
 */

type Three = typeof ThreeModule;
type V3 = ThreeModule.Vector3;

/** Duracion total y momento del cartel con la regla (iguales que en el servidor). El cartel se queda ~10 s. */
export const CRASH_MS = 46800;
export const CRASH_RULE_MS = 36000;
/** Lo que dura cada cinematica de la casilla de maldad. */
export const CINEMATIC_MS: Record<'bombing' | 'crash', number> = { bombing: BOMBING_MS, crash: CRASH_MS };

/** Momentos de la cinematica (ms desde turn.cinematic.at). La torre usa los mismos que el bombardeo hasta la llamada. */
const C = {
  tower: 600,
  alert: 2300,
  call: 6900,
  radio: 10500,
  call2: 10600,
  office: 13800,
  rumble: 16300,
  lookUp: 16800,
  see: 17300,
  scared: 20300,
  close: 21300,
  pass: 22800,
  city: 25300,
  flyOver: 27800,
  shock: 27900,
  fallout: 30200,
  white: 33800,
  board: 34600,
  rule: CRASH_RULE_MS,
  end: CRASH_MS,
};

interface Subtitle {
  from: number;
  to: number;
  who: string;
  text: string;
  voice: CinematicCue;
  speaker: 'controller' | 'worker';
}

const SUBTITLES: Subtitle[] = [
  { from: C.call, to: C.radio, who: '📞 Controlador', text: '¡Atención a todas las unidades! ¡Nos han robado dos aviones!', voice: 'crash-call', speaker: 'controller' },
  { from: C.call2, to: C.office - 100, who: '📻 Controlador', text: '¡Repito: dos aviones robados! ¡Van directos a la ciudad!', voice: 'crash-call2', speaker: 'controller' },
  { from: C.scared, to: C.pass + 400, who: '😱 Oficinista', text: '¡¿Pero qué...?! ¡Viene hacia aquí!', voice: 'crash-worker', speaker: 'worker' },
];
const SPEAKER_STYLE = {
  controller: { color: '#ffffff', font: 'system-ui,sans-serif' },
  worker: { color: '#ffe082', font: 'system-ui,sans-serif' },
};

/** Velocidad del avion sobre la ciudad (de derecha a izquierda). */
const CITY_PLANE_SPEED = 92;
/**
 * Pasada del avion por encima de los dos rascacielos, en su mismo eje.
 *  - CITY_PLANE_HEIGHT: altura del centro del avion. La aguja del de cristal llega a 100 y la antena del escalonado a
 *    96; los motores cuelgan ~2 por debajo del centro, asi que por debajo de ~102 el avion atraviesa la aguja.
 *  - CITY_PLANE_Z: eje por el que pasa (0 = centro del de cristal, 6 = centro del escalonado; 3 = entre los dos).
 */
const CITY_PLANE_HEIGHT = 54;
const CITY_PLANE_Z = 3;
/** Desde donde se ve la ciudad en el plano aereo. */
const CITY_HEADING = 0.6;

/* ------------------------------------ Piezas ------------------------------------ */

interface Npc {
  holder: ThreeModule.Group;
  rig: MiiRig;
  extras: ThreeModule.Object3D[];
  bodyExtras: ThreeModule.Object3D[];
  attached: boolean;
}

interface Flyer {
  mesh: ThreeModule.Object3D;
  origin: V3;
  velocity: V3;
  spin: V3;
}

interface OfficeSet {
  scene: ThreeModule.Scene;
  camera: ThreeModule.PerspectiveCamera;
  worker: Npc;
  faces: { calm: ThreeModule.Texture; alarm: ThreeModule.Texture };
  scared: boolean;
  seat: ThreeModule.Group;
  glass: ThreeModule.Mesh;
  shards: Flyer[];
  papers: Flyer[];
  planes: ThreeModule.Group[];
  monitor: { context: CanvasRenderingContext2D; texture: ThreeModule.CanvasTexture };
  panels: ThreeModule.MeshStandardMaterial;
  frame: number;
}

interface CitySet {
  scene: ThreeModule.Scene;
  camera: ThreeModule.PerspectiveCamera;
  planes: ThreeModule.Group[];
  trails: ThreeModule.Mesh[];
  shards: ThreeModule.InstancedMesh;
  shardData: Array<{ origin: V3; velocity: V3; spin: V3; delay: number }>;
  confetti: ThreeModule.InstancedMesh;
  confettiData: Array<{ x: number; z: number; speed: number; sway: number; spin: number; delay: number }>;
  ring: ThreeModule.Mesh;
  shell: ThreeModule.Mesh;
  flash: ThreeModule.Sprite;
  frame: number;
}

/** Avion de pasajeros (mirando hacia +z): blanco con la franja azul, motores bajo las alas y la deriva azul. */
function buildAirliner(T: Three): ThreeModule.Group {
  const group = new T.Group();
  const white = new T.MeshStandardMaterial({ color: '#f4f6f8', roughness: 0.4, metalness: 0.15 });
  const blue = new T.MeshStandardMaterial({ color: '#1e4f9c', roughness: 0.45, metalness: 0.1 });
  const grey = new T.MeshStandardMaterial({ color: '#9aa4ae', roughness: 0.4, metalness: 0.5 });
  const dark = new T.MeshStandardMaterial({ color: '#1c252e', roughness: 0.3, metalness: 0.3 });
  const plate = (points: Array<[number, number]>, thickness: number, material: ThreeModule.Material) => {
    const geometry = new T.ExtrudeGeometry(new T.Shape(points.map(([x, y]) => new T.Vector2(x, y))), { depth: thickness, bevelEnabled: false });
    return new T.Mesh(geometry, material);
  };

  const body = new T.Mesh(new T.CapsuleGeometry(0.55, 6.4, 8, 18).rotateX(Math.PI / 2), white);
  group.add(body);
  // Cabina (ventanillas del piloto) y fila de ventanillas a los lados, con la franja azul debajo.
  const cockpit = new T.Mesh(new T.BoxGeometry(0.62, 0.14, 0.4), dark);
  cockpit.position.set(0, 0.26, 3.45);
  cockpit.rotation.x = 0.35;
  group.add(cockpit);

  for (const side of [-1, 1]) {
    const windows = new T.Mesh(new T.BoxGeometry(0.02, 0.09, 5.2), dark);
    windows.position.set(side * 0.545, 0.14, 0.2);
    group.add(windows);
    const stripe = new T.Mesh(new T.BoxGeometry(0.02, 0.12, 6.2), blue);
    stripe.position.set(side * 0.548, -0.05, 0.1);
    group.add(stripe);
    const wing = plate(
      [
        [side * 0.5, 1.1],
        [side * 5.2, -1.3],
        [side * 5.2, -1.8],
        [side * 0.5, -0.9],
      ],
      0.1,
      grey,
    );
    wing.geometry.rotateX(Math.PI / 2);
    wing.position.y = -0.18;
    group.add(wing);
    const engine = new T.Mesh(new T.CylinderGeometry(0.3, 0.26, 1.2, 16).rotateX(Math.PI / 2), grey);
    engine.position.set(side * 1.9, -0.55, 0.55);
    group.add(engine);
    const intake = new T.Mesh(new T.CylinderGeometry(0.24, 0.24, 0.05, 16).rotateX(Math.PI / 2), dark);
    intake.position.set(side * 1.9, -0.55, 1.16);
    group.add(intake);
    const pylon = new T.Mesh(new T.BoxGeometry(0.08, 0.3, 0.7), grey);
    pylon.position.set(side * 1.9, -0.32, 0.5);
    group.add(pylon);
    const stabilizer = plate(
      [
        [side * 0.3, -3.1],
        [side * 1.9, -3.9],
        [side * 1.9, -4.2],
        [side * 0.3, -4.05],
      ],
      0.06,
      white,
    );
    stabilizer.geometry.rotateX(Math.PI / 2);
    stabilizer.position.y = 0.15;
    group.add(stabilizer);
  }

  const fin = plate(
    [
      [-2.8, 0.35],
      [-3.9, 2.4],
      [-4.4, 2.4],
      [-4.2, 0.35],
    ],
    0.08,
    blue,
  );
  fin.geometry.rotateY(-Math.PI / 2);
  fin.position.x = 0.04;
  group.add(fin);
  return group;
}

/** Textura de fachada de cristal: ventanas en rejilla, unas encendidas y otras con reflejo. */
function facadeTexture(T: Three, seed: number, base: string, glass: string): ThreeModule.CanvasTexture {
  const random = seeded(seed);
  const { canvas, context } = makeCanvas(128);
  context.fillStyle = base;
  context.fillRect(0, 0, 128, 128);

  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 4; column += 1) {
      const lit = random();
      context.fillStyle = lit > 0.85 ? '#fff2c4' : lit > 0.5 ? glass : '#1d2a3a';
      context.fillRect(column * 32 + 4, row * 32 + 5, 24, 22);
      context.fillStyle = 'rgba(255,255,255,0.18)';
      context.fillRect(column * 32 + 4, row * 32 + 5, 24, 5);
    }
  }

  const texture = canvasTexture(T, canvas);
  texture.wrapS = T.RepeatWrapping;
  texture.wrapT = T.RepeatWrapping;
  return texture;
}

/** Repite la textura de las caras laterales de una caja segun su tamaño (una ventana cada ~1,5 unidades). */
function scaleBoxUv(geometry: ThreeModule.BoxGeometry, width: number, height: number, depth: number): void {
  const uv = geometry.attributes['uv'] as ThreeModule.BufferAttribute;
  // Caras: +x, -x, +y, -y, +z, -z (4 vertices cada una).
  const sizes: Array<[number, number]> = [
    [depth, height],
    [depth, height],
    [width, depth],
    [width, depth],
    [width, height],
    [width, height],
  ];

  sizes.forEach(([u, v], face) => {
    for (let vertex = face * 4; vertex < face * 4 + 4; vertex += 1) {
      uv.setXY(vertex, uv.getX(vertex) * (u / 6), uv.getY(vertex) * (v / 6));
    }
  });

  uv.needsUpdate = true;
}

/** Horizonte de la ciudad (de dia) para la ventana de la oficina. */
function skylineTexture(T: Three): ThreeModule.CanvasTexture {
  const random = seeded(4242);
  const { canvas, context } = makeCanvas(2048, 1024);
  const sky = context.createLinearGradient(0, 0, 0, 1024);
  sky.addColorStop(0, '#5fa8e6');
  sky.addColorStop(0.55, '#a9d4f5');
  sky.addColorStop(0.62, '#dcebf5');
  sky.addColorStop(1, '#c4cfd8');
  context.fillStyle = sky;
  context.fillRect(0, 0, 2048, 1024);

  // Dos filas de edificios: los de atras mas claros (bruma) y los de delante con ventanas.
  for (const [layer, top, shade] of [
    [0, 520, '#9fb0c0'],
    [1, 600, '#6f8093'],
  ] as const) {
    let x = -20;

    while (x < 2048) {
      const width = 50 + random() * 110;
      const height = (layer === 0 ? 80 : 120) + random() * (layer === 0 ? 220 : 300);
      const y = top + 260 - height;
      context.fillStyle = shade;
      context.fillRect(x, y, width, 1024 - y);

      if (layer === 1) {
        for (let wy = y + 10; wy < 1024; wy += 16) {
          for (let wx = x + 6; wx < x + width - 8; wx += 13) {
            context.fillStyle = random() > 0.7 ? 'rgba(220,235,250,0.7)' : 'rgba(40,55,75,0.55)';
            context.fillRect(wx, wy, 7, 9);
          }
        }
      }

      x += width + 4 + random() * 18;
    }
  }

  return canvasTexture(T, canvas);
}

export class CrashCinematic {
  onCue: ((cue: CinematicCue, gain: number) => void) | null = null;
  speaking: (() => CinematicCue | null) | null = null;
  private office: OfficeSet | null = null;
  private city: CitySet | null = null;
  private readonly overlay: {
    root: HTMLElement;
    top: HTMLElement;
    bottom: HTMLElement;
    fade: HTMLElement;
    white: HTMLElement;
    alert: HTMLElement;
    hud: HTMLElement;
    subtitle: HTMLElement;
    banner: HTMLElement;
  };
  private cues: Array<{ at: number; cue: CinematicCue; gain: number; fired: boolean }> = [];
  private plannedAt = -1;
  private lastNow = 0;
  private active = false;
  private width = 1;
  private height = 1;
  private hudText = '';
  private subtitleText = '';

  constructor(
    private readonly T: Three,
    private readonly tower: IslandCinematic,
    host: HTMLElement,
  ) {
    const layer = (style: string) => {
      const element = document.createElement('div');
      element.style.cssText = `position:absolute;pointer-events:none;${style}`;
      return element;
    };
    const root = layer('inset:0;overflow:hidden;display:none;z-index:2;');
    const alert = layer('inset:0;opacity:0;background:radial-gradient(ellipse at center, rgba(255,0,0,0) 45%, rgba(255,20,20,0.55) 100%);');
    const fade = layer('inset:0;background:#000;opacity:0;');
    const white = layer('inset:0;background:#fff;opacity:0;');
    const top = layer('left:0;right:0;top:0;height:12vh;background:#000;transform-origin:top;transform:scaleY(0);');
    const bottom = layer('left:0;right:0;bottom:0;height:12vh;background:#000;transform-origin:bottom;transform:scaleY(0);');
    const hud = layer(
      'left:24px;top:calc(12vh + 14px);padding:4px 10px;font:700 13px/1.3 ui-monospace,Consolas,monospace;letter-spacing:1px;color:#9dffc8;background:rgba(0,0,0,0.45);border-left:3px solid #9dffc8;white-space:pre;opacity:0;',
    );
    const subtitle = layer(
      'left:50%;bottom:calc(12vh + 18px);transform:translateX(-50%);max-width:80%;padding:8px 18px;text-align:center;font:800 20px/1.35 system-ui,sans-serif;color:#fff;background:rgba(0,0,0,0.6);border-radius:10px;opacity:0;',
    );
    // Cartel de la regla nueva (arriba, al volver al tablero).
    const banner = layer(
      'left:50%;top:22px;width:min(760px,90%);padding:16px 26px 18px;text-align:center;color:#fff;border-radius:18px;' +
      'background:linear-gradient(180deg,#d32f2f,#7f0000);border:3px solid #ffcdd2;box-shadow:0 12px 40px rgba(0,0,0,0.45),0 0 0 6px rgba(211,47,47,0.25);' +
      'font:700 19px/1.4 system-ui,sans-serif;opacity:0;transform:translateX(-50%) scale(0.6);',
    );
    banner.innerHTML =
      '<div style="font:900 30px/1.1 system-ui,sans-serif;letter-spacing:1px;margin-bottom:8px;text-shadow:0 3px 0 rgba(0,0,0,0.35)">📉 ¡CRACK BURSÁTIL!</div>' +
      '<div>El mercado de valores ha caído, durante tres rondas, los dados dividen la cantidad y duplican los efectos negativos.</div>';
    root.append(alert, fade, white, top, bottom, hud, subtitle, banner);
    host.appendChild(root);
    this.overlay = { root, top, bottom, fade, white, alert, hud, subtitle, banner };
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);

    for (const set of [this.office, this.city]) {
      if (set) {
        set.camera.aspect = this.width / this.height;
        set.camera.updateProjectionMatrix();
      }
    }
  }

  update(now: number, cinematic: { kind: 'crash'; at: number } | null): CinematicFrame {
    const inactive: CinematicFrame = { active: false, view: null, island: null, lookUp: false, dizzy: false, faceHeading: 0 };
    const t = cinematic ? now - cinematic.at : -1;

    if (!cinematic || t < 0 || t > C.end) {
      if (this.active) {
        this.active = false;
        this.overlay.root.style.display = 'none';
      }

      return inactive;
    }

    if (!this.office) {
      this.office = this.buildOffice();
      this.city = this.buildCity();
      this.resize(this.width, this.height);
    }

    if (this.plannedAt !== cinematic.at) {
      this.plan(cinematic.at);
    }

    const delta = Math.min(0.05, Math.max(0, (now - this.lastNow) / 1000));
    this.lastNow = now;
    this.active = true;
    this.overlay.root.style.display = 'block';
    this.fireCues(t);
    this.updateOverlay(t);
    const frame = { ...inactive, active: true };

    if (t < C.tower) {
      return frame;
    }

    if (t < C.office) {
      return { ...frame, view: this.tower.towerShot(t, delta, C.office) };
    }

    if (t < C.city) {
      this.updateOffice(t, delta);
      return { ...frame, view: { scene: this.office.scene, camera: this.office.camera } };
    }

    if (t < C.board) {
      this.updateCity(t);
      return { ...frame, view: { scene: this.city!.scene, camera: this.city!.camera } };
    }

    // De vuelta al tablero (la camara normal de la partida) con el cartel.
    return frame;
  }

  dispose(): void {
    this.overlay.root.remove();

    for (const set of [this.office, this.city]) {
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

    this.office?.worker.rig.dispose();
  }

  /* --------------------------------- Sonidos --------------------------------- */

  private plan(at: number): void {
    this.plannedAt = at;
    this.cues = [];
    const cue = (time: number, name: CinematicCue, gain = 1) => this.cues.push({ at: time, cue: name, gain, fired: false });
    cue(C.alert, 'alarm');
    cue(6350, 'phone');
    cue(C.call, 'crash-call');
    cue(C.radio, 'crash-radio');
    cue(C.call2, 'crash-call2');
    cue(C.office, 'office');
    cue(C.rumble, 'rumble');
    cue(C.see, 'jets-approach');
    cue(C.scared, 'crash-worker');
    cue(C.pass, 'sonic-boom');
    cue(C.pass + 120, 'glass');
    cue(C.city, 'city-jets');
    cue(C.shock, 'shockwave');
    cue(C.shock + 250, 'glass');
    cue(C.fallout, 'rumble');
    cue(C.white, 'whiteout');
    cue(C.rule, 'rule');
    this.cues.sort((a, b) => a.at - b.at);
  }

  private fireCues(t: number): void {
    for (const entry of this.cues) {
      if (entry.fired || entry.at > t) {
        continue;
      }

      entry.fired = true;

      if (t - entry.at < 1200) {
        this.onCue?.(entry.cue, entry.gain);
      }
    }
  }

  /* --------------------------------- Rotulos --------------------------------- */

  private updateOverlay(t: number): void {
    const { top, bottom, fade, white, alert, hud, subtitle, banner } = this.overlay;
    const bars = Math.min(phase(t, 0, 600), 1 - phase(t, C.white, C.board));
    top.style.transform = `scaleY(${bars})`;
    bottom.style.transform = `scaleY(${bars})`;
    // Negro al entrar y en cada cambio de plano; blanco al final (y se va desvelando el tablero).
    const cut = (at: number) => Math.max(0, 1 - Math.abs(t - at) / 220);
    fade.style.opacity = String(Math.max(phase(t, 0, C.tower) * (1 - phase(t, C.tower, C.tower + 500)), cut(C.office), cut(C.city)));
    const flash = Math.max(1 - Math.abs(t - C.pass) / 160, 1 - Math.abs(t - C.shock) / 260) * 0.85;
    white.style.opacity = String(Math.max(flash, phase(t, C.white, C.board) * (1 - phase(t, C.board + 200, C.board + 1300))));
    const pulse = t >= C.alert && t < C.office ? (0.35 + 0.65 * Math.abs(Math.sin((t - C.alert) / 260))) * phase(t, C.alert, C.alert + 300) : 0;
    alert.style.opacity = String(pulse * 0.8);

    let text = '';

    if (t >= C.tower && t < C.office) {
      const seconds = 30 + Math.floor((t - C.tower) / 1000);
      text = `TORRE DE CONTROL · VIGILANCIA AÉREA\n09:41:${String(seconds).padStart(2, '0')}${t >= C.alert ? '   ⚠ 2 AVIONES ROBADOS' : ''}`;
    } else if (t >= C.office && t < C.city) {
      text = 'TORRE FINANCIERA · PLANTA 38\n09:44';
    } else if (t >= C.city && t < C.white) {
      text = `DISTRITO FINANCIERO · 09:45${t >= C.shock ? '\nBOLSA  ▼ −38,7 %' : ''}`;
    }

    if (text !== this.hudText) {
      this.hudText = text;
      hud.textContent = text;
    }

    hud.style.opacity = text ? '1' : '0';
    hud.style.color = (t >= C.alert && t < C.office) || t >= C.shock ? '#ff8a80' : '#9dffc8';
    hud.style.borderLeftColor = hud.style.color;

    // Subtitulos: mientras suena una voz manda su frase (aunque cambie el plano); si no, la que toca por tiempo.
    const voice = this.speaking?.() ?? null;
    const held = (voice && SUBTITLES.find((entry) => entry.voice === voice && t >= entry.from - 500)) || null;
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

    // Cartel: entra con rebote, late un poco y se va al final.
    const show = phase(t, C.rule, C.rule + 450);
    const bounce = show < 1 ? 0.6 + 0.55 * Math.sin(show * Math.PI * 0.75) : 1 + Math.sin((t - C.rule) / 260) * 0.015;
    const gone = 1 - phase(t, C.end - 700, C.end);
    banner.style.opacity = String(Math.min(1, show * 2) * gone);
    banner.style.transform = `translateX(-50%) scale(${bounce.toFixed(3)})`;
  }

  /* ---------------------------------- Personajes ---------------------------------- */

  private npc(scene: ThreeModule.Object3D, shirt: string, pants: string, face: ThreeModule.Texture, extras: ThreeModule.Object3D[], bodyExtras: ThreeModule.Object3D[]): Npc {
    const holder = new this.T.Group();
    const rig = new MiiRig(this.T, shirt, { pantsColor: pants });
    rig.setFaceTexture(face);
    rig.enter(0);
    holder.add(rig.root);
    scene.add(holder);
    return { holder, rig, extras, bodyExtras, attached: false };
  }

  private pose(npc: Npc, then: (parts: MiiParts) => void): void {
    npc.rig.poseOverride = (parts) => {
      if (!npc.attached) {
        npc.attached = true;
        npc.extras.forEach((extra) => parts.head.add(extra));
        npc.bodyExtras.forEach((extra) => parts.body.add(extra));
      }

      then(parts);
    };
  }

  /* ----------------------------------- Oficina ----------------------------------- */

  private buildOffice(): OfficeSet {
    const T = this.T;
    const scene = new T.Scene();
    scene.background = new T.Color('#cfe3f2');
    const camera = new T.PerspectiveCamera(45, 1, 0.05, 1600);
    const material = (color: string, roughness = 0.7, metalness = 0) => new T.MeshStandardMaterial({ color, roughness, metalness });
    const box = (w: number, h: number, d: number, color: string, x: number, y: number, z: number, parent: ThreeModule.Object3D = scene) => {
      const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), material(color));
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    };

    // La sala: moqueta, techo con paneles de luz, paredes y el ventanal del fondo (z = -4) con la ciudad detras.
    const floor = new T.Mesh(new T.PlaneGeometry(14, 12), material('#4f5866', 0.95));
    floor.rotation.x = -Math.PI / 2;
    floor.position.z = 1;
    scene.add(floor);
    const ceiling = new T.Mesh(new T.PlaneGeometry(14, 12), material('#eceae4'));
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 3.8, 1);
    scene.add(ceiling);
    const panels = new T.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff6e0', emissiveIntensity: 1 });

    for (const [x, z] of [
      [-2.5, -1.5],
      [2.5, -1.5],
      [-2.5, 2.5],
      [2.5, 2.5],
    ]) {
      const panel = new T.Mesh(new T.BoxGeometry(1.6, 0.04, 1.2), panels);
      panel.position.set(x, 3.78, z);
      scene.add(panel);
    }

    for (const [x, rotation] of [
      [-7, Math.PI / 2],
      [7, -Math.PI / 2],
    ]) {
      const wall = new T.Mesh(new T.PlaneGeometry(12, 3.8), material('#d9d4ca'));
      wall.position.set(x, 1.9, 1);
      wall.rotation.y = rotation;
      scene.add(wall);
    }

    const backWall = new T.Mesh(new T.PlaneGeometry(14, 3.8), material('#d9d4ca'));
    backWall.position.set(0, 1.9, 7);
    backWall.rotation.y = Math.PI;
    scene.add(backWall);
    // Pared del ventanal: antepecho, dintel, laterales y montantes.
    box(14, 0.7, 0.2, '#c9c3b8', 0, 0.35, -4);
    box(14, 0.3, 0.2, '#c9c3b8', 0, 3.65, -4);
    box(2, 2.8, 0.2, '#c9c3b8', -6, 2.1, -4);
    box(2, 2.8, 0.2, '#c9c3b8', 6, 2.1, -4);

    for (let x = -5; x <= 5; x += 2.5) {
      box(0.1, 2.8, 0.14, '#3b4450', x, 2.1, -4);
    }

    box(10, 0.08, 0.16, '#3b4450', 0, 0.72, -4);
    box(10, 0.08, 0.16, '#3b4450', 0, 3.48, -4);
    const glass = new T.Mesh(
      new T.PlaneGeometry(10, 2.8),
      new T.MeshStandardMaterial({ color: '#bfe3ff', transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0.6, depthWrite: false }),
    );
    glass.position.set(0, 2.1, -4.02);
    scene.add(glass);
    // El horizonte va muy lejos (detras de por donde viene el avion) para que se le vea llegar desde el fondo.
    const city = new T.Mesh(new T.PlaneGeometry(2640, 1320), new T.MeshBasicMaterial({ map: skylineTexture(T), fog: false }));
    city.position.set(0, 27, -1200);
    scene.add(city);

    // Mesa junto al ventanal (mirando a la ventana) con el ordenador, teclado, papeles, la taza y el flexo.
    box(2.6, 0.07, 1.1, '#8a6a4a', 0, 0.98, -2.55);

    for (const [x, z] of [
      [-1.2, -3.0],
      [1.2, -3.0],
      [-1.2, -2.1],
      [1.2, -2.1],
    ]) {
      box(0.07, 0.95, 0.07, '#3b3b3b', x, 0.48, z);
    }

    const screen = makeCanvas(512, 300);
    const monitorTexture = canvasTexture(T, screen.canvas);
    box(1.05, 0.66, 0.06, '#15191e', 0, 1.5, -2.9);
    const monitorScreen = new T.Mesh(new T.PlaneGeometry(0.96, 0.57), new T.MeshBasicMaterial({ map: monitorTexture, toneMapped: false }));
    monitorScreen.position.set(0, 1.5, -2.865);
    scene.add(monitorScreen);
    box(0.08, 0.3, 0.08, '#15191e', 0, 1.13, -2.95);
    box(0.3, 0.02, 0.2, '#15191e', 0, 1.02, -2.95);
    box(0.62, 0.03, 0.2, '#2a2f36', 0, 1.03, -2.35);
    box(0.08, 0.03, 0.12, '#2a2f36', 0.48, 1.03, -2.3);
    box(0.42, 0.12, 0.32, '#f4f1ea', -0.85, 1.07, -2.5);
    const mug = new T.Mesh(new T.CylinderGeometry(0.06, 0.055, 0.13, 14), material('#c62828'));
    mug.position.set(0.8, 1.08, -2.3);
    scene.add(mug);
    box(0.04, 0.45, 0.04, '#222222', 1.05, 1.24, -2.85);
    const shade = new T.Mesh(new T.ConeGeometry(0.13, 0.16, 14, 1, true), material('#1f6f43'));
    shade.position.set(1.0, 1.46, -2.78);
    shade.rotation.x = 0.6;
    scene.add(shade);
    // Planta y archivador a los lados.
    box(0.7, 1.1, 0.6, '#7d8792', -5.6, 0.55, -2.8);
    const pot = new T.Mesh(new T.CylinderGeometry(0.25, 0.2, 0.45, 14), material('#8d5524'));
    pot.position.set(4.8, 0.23, -3.2);
    scene.add(pot);
    const leaves = new T.Mesh(new T.SphereGeometry(0.55, 14, 10), material('#2e7d32'));
    leaves.position.set(4.8, 0.95, -3.2);
    leaves.scale.set(1, 1.3, 1);
    scene.add(leaves);

    // La silla y el oficinista sentado (mirando hacia la ventana); van en un pivote para caerse de espaldas.
    const seat = new T.Group();
    seat.position.set(0, 0, -1.2);
    scene.add(seat);
    box(0.6, 0.1, 0.6, '#222831', 0, 0.58, -0.35, seat);
    box(0.6, 0.75, 0.08, '#222831', 0, 1.0, -0.02, seat);
    box(0.06, 0.5, 0.06, '#555555', 0, 0.3, -0.35, seat);
    box(0.6, 0.04, 0.06, '#555555', 0, 0.05, -0.35, seat);
    box(0.06, 0.04, 0.6, '#555555', 0, 0.05, -0.35, seat);
    const tie = new T.Mesh(new T.BoxGeometry(0.07, 0.32, 0.03), material('#b71c1c'));
    tie.position.set(0, 0.42, 0.24);
    tie.rotation.x = -0.12;
    const glassesMaterial = material('#111111');
    const glasses = new T.Group();

    for (const side of [-1, 1]) {
      const lens = new T.Mesh(new T.TorusGeometry(0.09, 0.015, 6, 16), glassesMaterial);
      lens.position.set(side * 0.13, 0.46, 0.42);
      glasses.add(lens);
    }

    const bridge = new T.Mesh(new T.BoxGeometry(0.08, 0.015, 0.015), glassesMaterial);
    bridge.position.set(0, 0.47, 0.43);
    glasses.add(bridge);
    const faces = { calm: npcFace(T, 'focused'), alarm: npcFace(T, 'alarm') };
    const worker = this.npc(seat, '#f5f5f5', '#37474f', faces.calm, [hairCap(T, '#4e342e'), glasses], [tie]);
    worker.holder.position.set(0, 0.04, -0.35);
    worker.holder.rotation.y = Math.PI;
    worker.rig.pose = 'sit';

    // Cristales del ventanal (salen hacia dentro al romperse) y papeles de la mesa.
    const random = seeded(808);
    const shardMaterial = new T.MeshStandardMaterial({ color: '#d7f0ff', transparent: true, opacity: 0.75, roughness: 0.05, metalness: 0.7, side: T.DoubleSide });
    const shards: Flyer[] = [];

    for (let index = 0; index < 90; index += 1) {
      const size = 0.08 + random() * 0.22;
      const geometry = new T.BufferGeometry().setFromPoints([new T.Vector3(0, size, 0), new T.Vector3(-size * 0.8, -size * 0.6, 0), new T.Vector3(size * 0.7, -size * 0.5, 0)]);
      geometry.computeVertexNormals();
      const mesh = new T.Mesh(geometry, shardMaterial);
      mesh.visible = false;
      scene.add(mesh);
      shards.push({
        mesh,
        origin: new T.Vector3(-4.8 + random() * 9.6, 0.8 + random() * 2.6, -4),
        velocity: new T.Vector3((random() - 0.5) * 3, 0.5 + random() * 2.5, 3 + random() * 6),
        spin: new T.Vector3(random() * 12, random() * 12, random() * 12),
      });
    }

    const paperMaterial = new T.MeshStandardMaterial({ color: '#fbfbf6', roughness: 0.9, side: T.DoubleSide });
    const papers: Flyer[] = [];

    for (let index = 0; index < 26; index += 1) {
      const mesh = new T.Mesh(new T.PlaneGeometry(0.21, 0.3), paperMaterial);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(-0.85 + (random() - 0.5) * 0.1, 1.14 + index * 0.004, -2.5 + (random() - 0.5) * 0.1);
      scene.add(mesh);
      papers.push({
        mesh,
        origin: mesh.position.clone(),
        velocity: new T.Vector3((random() - 0.5) * 4, 1.5 + random() * 3, 2 + random() * 4),
        spin: new T.Vector3(2 + random() * 6, random() * 6, 2 + random() * 6),
      });
    }

    // Uno de los aviones robados (viene de frente desde muy lejos).
    const planes = [buildAirliner(T)];
    planes.forEach((plane) => {
      plane.visible = false;
      scene.add(plane);
    });

    // Luz: dia por el ventanal y la luz calida de los paneles.
    scene.add(new T.HemisphereLight('#e8f3ff', '#6b6152', 0.9));
    const sun = new T.DirectionalLight('#fff3d6', 1.6);
    sun.position.set(-6, 9, -14);
    scene.add(sun);
    const fill = new T.PointLight('#ffe6c0', 6, 12, 1.5);
    fill.position.set(0, 3.4, 0);
    scene.add(fill);
    scene.fog = new T.Fog('#cfe3f2', 400, 1500);

    return { scene, camera, worker, faces, scared: false, seat, glass, shards, papers, planes, monitor: { context: screen.context, texture: monitorTexture }, panels, frame: 0 };
  }

  private updateOffice(t: number, delta: number): void {
    const office = this.office!;
    const T = this.T;
    const time = t / 1000;
    office.frame += 1;

    if (office.frame % 4 === 0) {
      this.drawMonitor(t);
    }

    // El oficinista: teclea tranquilo, para al oir el ruido, levanta la vista, se asusta y se cae de espaldas.
    const worker = office.worker;
    const scared = t >= C.scared;

    if (scared !== office.scared) {
      office.scared = scared;
      worker.rig.setFaceTexture(scared ? office.faces.alarm : office.faces.calm);
    }

    worker.rig.mood = 'idle';
    this.pose(worker, (parts) => {
      const typing = t < C.rumble + 300;

      if (t < C.scared) {
        const up = smooth(phase(t, C.lookUp, C.lookUp + 500));
        parts.head.rotation.x = lerp(0.18, -0.32, up);
        parts.head.rotation.y = t > C.rumble && t < C.lookUp ? Math.sin(t / 180) * 0.25 : 0;
        parts.armLeft.rotation.set(typing ? -1.15 + Math.sin(t / 85) * 0.1 : lerp(-1.15, -0.5, up), 0, -0.15);
        parts.armRight.rotation.set(typing ? -1.15 + Math.cos(t / 95) * 0.1 : lerp(-1.15, -0.5, up), 0, 0.15);
        parts.body.rotation.x = typing ? 0.08 : lerp(0.08, -0.05, up);
        return;
      }

      // Susto: manos a la cabeza, se echa atras y tiembla.
      const jolt = smooth(phase(t, C.scared, C.scared + 200));
      parts.head.rotation.x = -0.3 + Math.sin(t / 50) * 0.04;
      parts.body.rotation.x = -0.25 * jolt;
      parts.armLeft.rotation.set(-0.6 * jolt, 0, -2.4 * jolt);
      parts.armRight.rotation.set(-0.6 * jolt, 0, 2.4 * jolt);
    });
    worker.rig.update(time, delta, 'game');

    // La silla se va hacia atras con el estampido (con un rebote al tocar el suelo).
    const fall = phase(t, C.pass + 150, C.pass + 750);
    const bounce = t > C.pass + 750 ? Math.sin(phase(t, C.pass + 750, C.pass + 1050) * Math.PI) * 0.12 : 0;
    office.seat.rotation.x = easeInOut(fall) * 1.35 - bounce;
    office.seat.position.z = -1.2 + easeInOut(fall) * 0.35;

    // Ventanal: entero hasta el estampido; despues los cristales vuelan hacia dentro y caen al suelo.
    const broken = t >= C.pass + 100;
    office.glass.visible = !broken;
    const flying = (t - C.pass - 100) / 1000;
    office.shards.forEach((shard) => {
      shard.mesh.visible = broken;

      if (broken) {
        const position = shard.origin.clone().addScaledVector(shard.velocity, flying);
        position.y -= 4.9 * flying * flying;
        const landed = position.y <= 0.02;
        position.y = Math.max(0.02, position.y);
        shard.mesh.position.copy(position);

        if (!landed) {
          shard.mesh.rotation.set(shard.spin.x * flying, shard.spin.y * flying, shard.spin.z * flying);
        }
      }
    });

    // Papeles: salen volando por el aire y caen despacio balanceandose.
    const blown = (t - C.pass - 150) / 1000;
    office.papers.forEach((paper, index) => {
      if (blown < 0) {
        paper.mesh.position.copy(paper.origin);
        paper.mesh.rotation.set(-Math.PI / 2, 0, index * 0.2);
        return;
      }

      const drag = 1 - Math.exp(-blown * 1.6);
      const position = paper.origin.clone().addScaledVector(paper.velocity, drag / 1.6);
      position.y -= 0.6 * blown * blown * 0.5;
      position.x += Math.sin(blown * 3 + index) * 0.25 * Math.min(1, blown);
      position.y = Math.max(0.02, position.y);
      paper.mesh.position.copy(position);
      paper.mesh.rotation.set(-Math.PI / 2 + Math.sin(blown * paper.spin.x) * 0.9, blown * paper.spin.y, Math.sin(blown * paper.spin.z) * 0.8);
    });

    // Las luces parpadean despues del golpe.
    office.panels.emissiveIntensity = t > C.pass && t < C.pass + 1500 ? (Math.sin(t / 23) > 0 ? 1 : 0.15) : 1;

    // El avion: aparece como un punto al fondo y se va acercando poco a poco (cada vez mas rapido); en el ultimo
    // momento sube y pasa rozando el tejado.
    const plane = office.planes[0];
    const approach = phase(t, C.see - 400, C.pass + 300);
    plane.visible = t > C.see - 400 && t < C.pass + 600;
    const pull = smooth(phase(t, C.pass - 800, C.pass + 250));
    const near = Math.pow(approach, 3);
    plane.position.set(0.6 + Math.sin(t / 700) * 0.15 * (1 - near), lerp(26, 3.4, near) + pull * 7.5, lerp(-1100, 14, near));
    plane.rotation.set(-0.55 * Math.sin(pull * Math.PI) - 0.1 * pull + 0.03 * (1 - near), 0, 0.08 * Math.sin(t / 500));

    // Planos: general tecleando; cara al oir el ruido; por encima del hombro viendo venir el avion; cara de susto; otra
    // vez el ventanal con el avion ya encima; general con el estampido.
    const camera = office.camera;
    const position = new T.Vector3();
    const target = new T.Vector3();

    if (t < C.rumble) {
      const u = easeInOut(phase(t, C.office, C.rumble));
      position.set(lerp(3.2, 2.5, u), lerp(2.1, 1.85, u), lerp(0.6, -0.3, u));
      target.set(0, 1.25, -2.1);
    } else if (t < C.see) {
      const u = phase(t, C.rumble, C.see);
      position.set(0.3, 1.72, lerp(-2.35, -2.25, u));
      target.set(0, lerp(1.5, 1.62, u), -1.4);
    } else if (t < C.scared) {
      // Por encima del hombro, acercandose despacio al ventanal mientras el avion crece al fondo.
      const u = easeInOut(phase(t, C.see, C.scared));
      position.set(lerp(0.75, 0.6, u), lerp(1.85, 1.9, u), lerp(-0.2, -0.9, u));
      target.set(0.6, lerp(2.4, 2.6, u), -40);
    } else if (t < C.close) {
      const u = phase(t, C.scared, C.close);
      position.set(0.25, 1.75, lerp(-2.3, -2.4, u));
      target.set(0, 1.6, -1.35);
    } else if (t < C.pass - 300) {
      const u = easeInOut(phase(t, C.close, C.pass - 300));
      position.set(0.6, 1.9, lerp(-0.9, -1.1, u));
      target.set(0.6, lerp(2.6, 3.2, u), -40);
    } else {
      const u = easeInOut(phase(t, C.pass - 300, C.city));
      position.set(lerp(3.6, 3.9, u), lerp(2.5, 2.7, u), lerp(2.4, 2.8, u));
      target.set(-0.4, 1.5, -2.6);
    }

    // Temblor: suave al acercarse y fuerte con el estampido.
    const shake = (t > C.rumble && t < C.pass ? phase(t, C.rumble, C.pass) * 0.03 : 0) + (t >= C.pass ? Math.exp(-(t - C.pass) / 450) * 0.22 : 0);
    position.add(new T.Vector3(Math.sin(t * 0.091) * shake, Math.sin(t * 0.077 + 1) * shake, Math.sin(t * 0.083 + 2) * shake));
    camera.fov = t >= C.scared && t < C.scared + 200 ? 38 : 45;
    camera.updateProjectionMatrix();
    camera.position.copy(position);
    camera.lookAt(target);
  }

  /** Pantalla del ordenador: grafica de bolsa subiendo en verde; con el estampido, se va a negro con interferencias. */
  private drawMonitor(t: number): void {
    const { context, texture } = this.office!.monitor;
    const broken = t >= C.pass;
    context.fillStyle = broken ? '#050505' : '#0c1a2a';
    context.fillRect(0, 0, 512, 300);

    if (broken) {
      for (let index = 0; index < 400; index += 1) {
        context.fillStyle = `rgba(255,255,255,${Math.random() * 0.5})`;
        context.fillRect(Math.random() * 512, Math.random() * 300, 2, 2);
      }

      context.fillStyle = '#ff5252';
      context.font = '900 30px ui-monospace, Consolas, monospace';
      context.fillText('SIN CONEXIÓN', 140, 160);
    } else {
      context.fillStyle = '#9dffc8';
      context.font = '700 22px ui-monospace, Consolas, monospace';
      context.fillText(`IBEX ▲ +${(1.2 + Math.sin(t / 2000) * 0.3).toFixed(2)} %`, 18, 34);
      context.strokeStyle = '#4cff9a';
      context.lineWidth = 3;
      context.beginPath();

      for (let x = 0; x <= 480; x += 8) {
        const y = 250 - x * 0.28 - Math.sin((x + t / 30) / 23) * 14 - Math.sin((x + t / 50) / 7) * 5;
        context[x === 0 ? 'moveTo' : 'lineTo'](16 + x, y);
      }

      context.stroke();
    }

    texture.needsUpdate = true;
  }

  /* ----------------------------------- Ciudad ----------------------------------- */

  private buildCity(): CitySet {
    const T = this.T;
    const scene = new T.Scene();
    const random = seeded(2024);
    const { canvas: skyCanvas, context: sky } = makeCanvas(16, 512);
    const gradient = sky.createLinearGradient(0, 0, 0, 512);
    gradient.addColorStop(0, '#4f8fd6');
    gradient.addColorStop(0.6, '#a8cff0');
    gradient.addColorStop(1, '#e4eef5');
    sky.fillStyle = gradient;
    sky.fillRect(0, 0, 16, 512);
    scene.background = canvasTexture(T, skyCanvas);
    scene.fog = new T.Fog('#cfe0ee', 380, 950);
    const camera = new T.PerspectiveCamera(32, 1, 1, 1600);
    const material = (color: string, roughness = 0.75, metalness = 0) => new T.MeshStandardMaterial({ color, roughness, metalness });

    // Suelo: asfalto con las manzanas (aceras claras).
    const ground = new T.Mesh(new T.PlaneGeometry(900, 900), material('#5e636b', 0.95));
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);

    // Plaza de piedra clara alrededor de los dos rascacielos (lo que queda en el centro de la imagen).
    const plaza = new T.Mesh(new T.PlaneGeometry(80, 60), material('#c9c2b4', 0.9));
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.set(1, 0.05, 3);
    scene.add(plaza);

    // Solo unos edificios bajos lejos, en las afueras (para que la vista se centre en los dos rascacielos).
    const facades = [facadeTexture(T, 1, '#5c7c99', '#9cc7ea'), facadeTexture(T, 2, '#7d8794', '#c7dcef'), facadeTexture(T, 3, '#3e5368', '#7fb2dc')];
    const roof = material('#3a3f46');

    for (let gx = -8; gx <= 8; gx += 1) {
      for (let gz = -7; gz <= 6; gz += 1) {
        const x = gx * 26 + (random() - 0.5) * 4;
        const z = gz * 26 + (random() - 0.5) * 4;

        if (Math.hypot(x, z - 3) < 130 || random() < 0.35) {
          continue;
        }

        const curb = new T.Mesh(new T.BoxGeometry(22, 0.3, 22), material('#a3a7ad'));
        curb.position.set(x, 0.15, z);
        scene.add(curb);
        const width = 10 + random() * 8;
        const depth = 10 + random() * 8;
        const height = 8 + random() * 14;
        const geometry = new T.BoxGeometry(width, height, depth);
        scaleBoxUv(geometry, width, height, depth);
        const glass = new T.MeshStandardMaterial({ map: facades[Math.floor(random() * 3)], roughness: 0.35, metalness: 0.4 });
        const building = new T.Mesh(geometry, [glass, glass, roof, roof, glass, glass]);
        building.position.set(x, height / 2 + 0.3, z);
        scene.add(building);
      }
    }

    // Los dos rascacielos del centro, distintos entre si: uno octogonal de cristal azul con aguja y otro escalonado de
    // piedra clara con antena.
    const shardData: CitySet['shardData'] = [];
    const glassTexture = facadeTexture(T, 7, '#2f5f8f', '#8fc4ee');
    glassTexture.repeat.set(10, 14);
    const glassTower = new T.Mesh(new T.CylinderGeometry(7.6, 9, 80, 8), new T.MeshStandardMaterial({ map: glassTexture, roughness: 0.25, metalness: 0.55 }));
    glassTower.position.set(-14, 40, 0);
    scene.add(glassTower);
    const steel = material('#9aa4ae', 0.35, 0.6);
    const crown = new T.Mesh(new T.CylinderGeometry(8.1, 8.1, 2, 8), steel);
    crown.position.set(-14, 81, 0);
    scene.add(crown);
    const spire = new T.Mesh(new T.ConeGeometry(2.4, 18, 8), steel);
    spire.position.set(-14, 91, 0);
    scene.add(spire);

    const stoneTexture = facadeTexture(T, 8, '#b9a68a', '#d7e6f2');
    const stoneRoof = material('#6d6458');
    const steps: Array<[number, number, number]> = [
      [18, 46, 0],
      [14, 22, 46],
      [9, 12, 68],
    ];

    for (const [width, height, base] of steps) {
      const geometry = new T.BoxGeometry(width, height, width);
      scaleBoxUv(geometry, width, height, width);
      const facade = new T.MeshStandardMaterial({ map: stoneTexture, roughness: 0.6 });
      const block = new T.Mesh(geometry, [facade, facade, stoneRoof, stoneRoof, facade, facade]);
      block.position.set(16, base + height / 2, 6);
      scene.add(block);
    }

    const antenna = new T.Mesh(new T.CylinderGeometry(0.25, 0.45, 16, 8), steel);
    antenna.position.set(16, 88, 6);
    scene.add(antenna);

    // Cristales de las fachadas de los dos (salen disparados hacia fuera con la onda y caen).
    const shardCount = 520;

    for (let index = 0; index < shardCount; index += 1) {
      const origin = new T.Vector3();
      const outward = new T.Vector3();

      if (index % 2 === 0) {
        const angle = random() * Math.PI * 2;
        const y = 3 + random() * 76;
        const radius = lerp(9, 7.6, y / 80) + 0.1;
        outward.set(Math.cos(angle), 0, Math.sin(angle));
        origin.set(-14 + outward.x * radius, y, outward.z * radius);
      } else {
        const [width, height, base] = steps[random() < 0.65 ? 0 : random() < 0.6 ? 1 : 2];
        const side = Math.floor(random() * 4);
        const along = (random() - 0.5) * width;
        outward.set(side === 0 ? 1 : side === 1 ? -1 : 0, 0, side === 2 ? 1 : side === 3 ? -1 : 0);
        origin.set(16 + outward.x * (width / 2 + 0.1) + (outward.x === 0 ? along : 0), base + 1 + random() * (height - 2), 6 + outward.z * (width / 2 + 0.1) + (outward.z === 0 ? along : 0));
      }

      shardData.push({
        origin,
        velocity: outward.multiplyScalar(4 + random() * 10).add(new T.Vector3((random() - 0.5) * 3, 1 + random() * 4, (random() - 0.5) * 3)),
        spin: new T.Vector3(random() * 10, random() * 10, random() * 10),
        delay: 0,
      });
    }

    shardData.forEach((shard) => (shard.delay = shard.origin.distanceTo(new T.Vector3(0, CITY_PLANE_HEIGHT, CITY_PLANE_Z)) / 140));
    const shards = new T.InstancedMesh(
      new T.PlaneGeometry(0.9, 0.9),
      new T.MeshBasicMaterial({ color: '#d9f2ff', transparent: true, opacity: 0.9, side: T.DoubleSide, depthWrite: false }),
      shardCount,
    );
    shards.frustumCulled = false;
    shards.visible = false;
    scene.add(shards);

    // Lluvia de papeles.
    const confettiCount = 260;
    const confetti = new T.InstancedMesh(
      new T.PlaneGeometry(0.9, 1.2),
      new T.MeshStandardMaterial({ color: '#fdfdf8', roughness: 0.9, side: T.DoubleSide }),
      confettiCount,
    );
    confetti.frustumCulled = false;
    confetti.visible = false;
    scene.add(confetti);
    const confettiData: CitySet['confettiData'] = Array.from({ length: confettiCount }, () => ({
      x: (random() - 0.5) * 110,
      z: -30 + random() * 70,
      speed: 4 + random() * 4,
      sway: random() * Math.PI * 2,
      spin: 1 + random() * 4,
      delay: random() * 2.5,
    }));

    // Onda expansiva: anillo en el suelo y una burbuja que se agranda.
    const ring = new T.Mesh(
      new T.RingGeometry(0.92, 1, 64),
      new T.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, 1, CITY_PLANE_Z);
    ring.visible = false;
    scene.add(ring);
    const shell = new T.Mesh(
      new T.SphereGeometry(1, 32, 16),
      new T.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false }),
    );
    shell.position.set(0, CITY_PLANE_HEIGHT, CITY_PLANE_Z);
    shell.visible = false;
    scene.add(shell);
    const flash = new T.Sprite(new T.SpriteMaterial({ map: glowTexture(T, 'rgba(255,255,255,1)', 'rgba(255,240,200,0.5)'), transparent: true, depthWrite: false, opacity: 0 }));
    flash.position.set(0, CITY_PLANE_HEIGHT, CITY_PLANE_Z);
    flash.visible = false;
    scene.add(flash);

    // El avion (de derecha a izquierda) con su estela.
    const planes = [buildAirliner(T)];
    const trailMaterial = () => new T.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthWrite: false });
    const trails = planes.map(() => {
      const trail = new T.Mesh(new T.BoxGeometry(1, 0.35, 0.35), trailMaterial());
      trail.visible = false;
      scene.add(trail);
      return trail;
    });
    planes.forEach((plane) => {
      plane.scale.setScalar(2.2);
      plane.rotation.y = -Math.PI / 2;
      plane.visible = false;
      scene.add(plane);
    });

    scene.add(new T.HemisphereLight('#eaf4ff', '#5b5348', 1.0));
    const sun = new T.DirectionalLight('#fff1d6', 1.8);
    sun.position.set(80, 140, 90);
    scene.add(sun);

    return { scene, camera, planes, trails, shards, shardData, confetti, confettiData, ring, shell, flash, frame: 0 };
  }

  private updateCity(t: number): void {
    const city = this.city!;
    const T = this.T;
    city.frame += 1;

    // El avion: pasada a media altura por delante de los dos rascacielos (cruza x = 0 en flyOver).
    city.planes.forEach((plane, index) => {
      const x = ((C.flyOver - t) / 1000) * CITY_PLANE_SPEED;
      plane.visible = x > 12 && x < 320;
      plane.position.set(x, CITY_PLANE_HEIGHT + Math.sin(t / 500) * 0.4, CITY_PLANE_Z);
      plane.rotation.set(0, -Math.PI / 2, Math.sin(t / 600 + index) * 0.05);
      const trail = city.trails[index];
      const tail = Math.min(320, x + 8 + 160);
      trail.visible = plane.visible && tail > x + 8;
      trail.position.set((x + 8 + tail) / 2, plane.position.y - 0.4, plane.position.z);
      trail.scale.set(Math.max(0.01, tail - x - 8), 1, 1);
    });

    // Onda expansiva: destello, anillo por el suelo y burbuja.
    const blast = (t - C.shock) / 1000;
    city.flash.visible = blast >= 0 && blast < 0.6;
    city.flash.scale.setScalar(20 + blast * 120);
    (city.flash.material as ThreeModule.SpriteMaterial).opacity = Math.max(0, 1 - blast / 0.6);
    city.ring.visible = blast >= 0 && blast < 1.8;
    city.ring.scale.setScalar(2 + blast * 120);
    (city.ring.material as ThreeModule.MeshBasicMaterial).opacity = Math.max(0, 0.85 * (1 - blast / 1.8));
    city.shell.visible = blast >= 0 && blast < 1.2;
    city.shell.scale.setScalar(2 + blast * 70);
    (city.shell.material as ThreeModule.MeshBasicMaterial).opacity = Math.max(0, 0.3 * (1 - blast / 1.2));

    const matrix = new T.Matrix4();
    const quaternion = new T.Quaternion();
    const euler = new T.Euler();
    const scale = new T.Vector3();

    // Cristales de las fachadas: revientan segun les llega la onda (primero los de arriba), salen hacia fuera y caen.
    city.shards.visible = blast >= 0 && blast < 6;

    if (city.shards.visible) {
      city.shardData.forEach((shard, index) => {
        const local = Math.max(0, blast - shard.delay);
        const position = shard.origin.clone().addScaledVector(shard.velocity, local);
        position.y = Math.max(0.3, position.y - 9.8 * 0.5 * local * local);
        euler.set(shard.spin.x * local, shard.spin.y * local, shard.spin.z * local);
        quaternion.setFromEuler(euler);
        scale.setScalar(local > 0 ? 1 - clamp01((local - 4.2) / 1.2) : 0.001);
        matrix.compose(position, quaternion, scale);
        city.shards.setMatrixAt(index, matrix);
      });
      city.shards.instanceMatrix.needsUpdate = true;
    }

    // Lluvia de papeles alrededor de los rascacielos.
    const rain = (t - C.shock - 300) / 1000;
    city.confetti.visible = rain >= 0;

    if (city.confetti.visible) {
      city.confettiData.forEach((paper, index) => {
        const local = Math.max(0, rain - paper.delay);
        const y = Math.max(0.3, 95 - local * paper.speed * 1.3);
        euler.set(local * paper.spin, local * paper.spin * 0.7, Math.sin(local * 2 + paper.sway));
        quaternion.setFromEuler(euler);
        scale.setScalar(local > 0 ? 1 : 0.001);
        matrix.compose(new T.Vector3(paper.x + Math.sin(local * 1.5 + paper.sway) * 2, y, paper.z), quaternion, scale);
        city.confetti.setMatrixAt(index, matrix);
      });
      city.confetti.instanceMatrix.needsUpdate = true;
    }

    // Camara aerea: los dos rascacielos siempre en el centro de la imagen; se acerca un poco al llegar el avion y otra
    // vez cuando caen los cristales, y tiembla con la onda.
    const follow = smooth(phase(t, C.city, C.flyOver));
    const closer = smooth(phase(t, C.fallout, C.white));
    const target = new T.Vector3(1, lerp(54, 46, closer), 8);
    const distance = lerp(lerp(260, 235, follow), 205, closer);
    const heading = CITY_HEADING - closer * 0.12 + Math.sin(t / 4000) * 0.03;
    const position = target.clone().add(new T.Vector3(Math.sin(heading) * distance * 0.92, distance * 0.36, Math.cos(heading) * distance * 0.92));
    const shake = Math.max(0, 1 - Math.abs(blast) / 1.4) * 2.4; position.add(new T.Vector3(Math.sin(t * 0.087) * shake, Math.sin(t * 0.071 + 1) * shake, Math.sin(t * 0.093 + 2) * shake));
    city.camera.position.copy(position);
    city.camera.lookAt(target);
  }
}

