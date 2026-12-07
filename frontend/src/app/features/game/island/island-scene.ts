import type * as ThreeModule from 'three';
import { IslMove, IslandPublicState } from '../../../core/services/socket.service';
import { MiiMood, MiiParts, MiiRig, createFaceTexture } from '../../../shared/components/mii-stage/mii-rig';
import { diceFaceTexture } from '../espanolada/espanolada-textures';
import { TILE_SIZE, TILE_TOP, TILE_STYLE, TileSpot, islandLayout, tileLabel } from './island-layout';
import { terrainHeight } from './island-terrain';
import { SlotChallenge, challengeTexture, kindTexture, slabGeometry, slabTexture, tileSlots } from './island-tiles';
import { IslandWorld, buildIslandWorld } from './island-world';
import { AnimActor, AnimFrame, IslandAnims } from './island-anims';
import { DieLook, FORTUNE_DIE, SPECIAL_DICE, faceLabel, faceTexture } from './island-dice';
import { CinematicCue, CinematicFrame, IslandCinematic } from './island-cinematic';
import { CrashCinematic } from './island-cinematic-crash';
import { PlaySound, poseGate } from './island-events';
import { IslandLive } from './island-live';

/*
 * La isla en 3D durante la partida: el decorado (island-world), las casillas sobre el camino, los jugadores (los
 * mismos muñecos y dados que en el Monopoly) y la camara que sigue al del turno.
 */

type Three = typeof ThreeModule;

export interface IslTokenView {
  playerId: string;
  name: string;
  avatarUrl: string;
  shirt: string;
}

/** Vista previa del mapa (sin partida): la camara la mueve el raton; se ven las casillas fijas en blanco. */
export interface IslPreview {
  showSlots: boolean;
  /** Numero de cada casilla encima (para hablar de "la casilla 37"). */
  numbers: boolean;
}

/** Tiempos de los dados (iguales que los del servidor). */
export const DICE_SETTLE_S = 2.35;
export const CHAIN_S = 1.1;
const CHAIN_SETTLE_S = 0.9;
const DICE_VISIBLE_S = 2.2;
const TOKEN_SCALE = 0.42;
const DICE_SIZE = 0.3;
const FACE_VALUES = [1, 6, 2, 5, 3, 4];
const FACE_ROTATION: Record<number, [number, number, number]> = {
  1: [0, -Math.PI / 2, 0],
  2: [Math.PI / 2, 0, 0],
  3: [0, 0, 0],
  4: [0, Math.PI, 0],
  5: [-Math.PI / 2, 0, 0],
  6: [0, Math.PI / 2, 0],
};

interface Token {
  view: IslTokenView;
  holder: ThreeModule.Group;
  rig: MiiRig;
  facing: number;
  reaction: MiiMood | null;
  reactionUntil: number;
  /** Textura de su cara (para vestir igual el muñeco de las animaciones de eventos). */
  face: ThreeModule.Texture | null;
}

/** Un grupo de dados que se ve ahora (sobre un jugador o sobre la gaviota). */
interface DiceShow {
  anchor: ThreeModule.Vector3;
  values: number[];
  /** Momento (reloj del servidor) en que sale cada dado; null = girando a la espera de tirar. */
  starts: Array<number | null>;
  settle: number[];
  /** Dados especiales (o el verde de la fortuna) de este grupo; null = dado normal. */
  looks?: Array<DieLook | null>;
}

const easeInOut = (value: number) => (value < 0.5 ? 2 * value * value : 1 - Math.pow(-2 * value + 2, 2) / 2);
const angleDiff = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
/** Tirolina: lo que tarda en subir, en bajar por el cable y en soltarse (fracciones del movimiento). */
const ZIP_UP = 0.12;
const ZIP_DOWN = 0.88;
/** Altura del cable sobre los pies del muñeco colgado (la mano levantada queda un palmo por debajo, en el asa). */
const ZIP_HANG = 0.95;
/** Giro del brazo derecho levantado (hacia fuera para que no lo tape la cabeza) y desplazamiento lateral para que la mano quede bajo el cable. */
const ZIP_ARM = 2.5;
const ZIP_SIDE = 0.22;

/** Donde va un muñeco este fotograma y como se mueve. */
interface TokenPose {
  x: number;
  y: number;
  z: number;
  facing: number;
  moving: boolean;
  kind: 'walk' | 'run';
  /** Animacion especial (tirolina, vuelo del iman). */
  mood?: MiiMood;
  override?: (parts: MiiParts) => void;
  /** Vueltas en el aire (voladura de la casilla de maldad). */
  tumble?: number;
}

export class IslandScene {
  private readonly renderer: ThreeModule.WebGLRenderer;
  private readonly scene: ThreeModule.Scene;
  private readonly camera: ThreeModule.PerspectiveCamera;
  private readonly clock: ThreeModule.Clock;
  private readonly resizeObserver: ResizeObserver;
  private readonly tokens = new Map<string, Token>();
  private readonly dice: Array<{ outer: ThreeModule.Group; inner: ThreeModule.Mesh; key: string }> = [];
  private readonly diceMaterials: ThreeModule.MeshStandardMaterial[];
  private readonly spots: TileSpot[];
  private readonly cameraTarget: ThreeModule.Vector3;
  private readonly cameraPosition: ThreeModule.Vector3;
  private readonly world: IslandWorld;
  private orbit = 0;
  private disposed = false;
  /** Cara de arriba de cada casilla de desafio (para marcarla con la X cuando ya no se activa mas). */
  private readonly challengeTops = new Map<SlotChallenge, { material: ThreeModule.MeshStandardMaterial; label: string; used: boolean }>();
  private state: IslandPublicState;
  /** Caras de los dados especiales (por dado y caras que lleva). */
  private readonly specialMaterials = new Map<string, ThreeModule.MeshStandardMaterial[]>();
  /** Mono ladron e iman. */
  private anims: IslandAnims | null = null;
  private animFrame: AnimFrame = { overrides: new Map(), camera: null };
  /** Tirolina: puntos del cable donde se cuelga y se suelta, y la polea. */
  private zip: { from: ThreeModule.Vector3; to: ThreeModule.Vector3; trolley: ThreeModule.Mesh; strap: ThreeModule.Mesh; handle: ThreeModule.Mesh } | null = null;
  /** Brazo que va agarrado al asa de la tirolina este fotograma (y hacia donde mira). */
  private zipGrip: { arm: ThreeModule.Object3D; facing: number } | null = null;
  /** De donde sale volando el atraido por el iman (se guarda: el movimiento se borra al rato). */
  private magnetOrigin: { at: number; point: ThreeModule.Vector3 } | null = null;
  /** Cinematica de la casilla de maldad (bombardeo) y lo que pide este fotograma. */
  private cinematic: IslandCinematic | null = null;
  /** Cinematica del crack bursatil (reutiliza la torre de control de la otra). */
  private crash: CrashCinematic | null = null;
  private cineFrame: CinematicFrame | null = null;
  /** Animaciones de los eventos (puente, cancela, geiser, casillas…) con los jugadores de verdad. */
  private live: IslandLive | null = null;

  constructor(
    private readonly T: Three,
    canvas: HTMLCanvasElement,
    private readonly host: HTMLElement,
    state: IslandPublicState,
    views: IslTokenView[],
    private readonly proxyBase: string,
    private readonly preview: IslPreview | null = null,
  ) {
    this.state = state;
    this.spots = islandLayout(state.tiles);
    this.clock = new T.Clock();
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = T.PCFSoftShadowMap;
    this.scene = new T.Scene();
    this.scene.background = new T.Color('#bfe8ff');
    this.scene.fog = new T.Fog('#c9ecff', 150, 330);
    this.camera = new T.PerspectiveCamera(42, 1, 0.1, 900);
    this.cameraTarget = new T.Vector3(0, 5, 0);
    this.cameraPosition = new T.Vector3(0, 60, 100);
    this.camera.position.copy(this.cameraPosition);
    this.camera.lookAt(this.cameraTarget);
    this.diceMaterials = FACE_VALUES.map((value) => new T.MeshStandardMaterial({ map: diceFaceTexture(T, value), roughness: 0.35 }));

    // Luz de dia: cielo azul, rebote verde del suelo y un sol que da sombras suaves.
    this.scene.add(new T.HemisphereLight('#e4f5ff', '#86b86a', 1.35));
    const sun = new T.DirectionalLight('#fff1d8', 2.3);
    sun.position.set(45, 80, 40);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.camera.left = -100;
    sun.shadow.camera.right = 100;
    sun.shadow.camera.top = 70;
    sun.shadow.camera.bottom = -70;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 250;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.06;
    this.scene.add(sun);

    this.world = buildIslandWorld(T, this.scene);

    if (preview) {
      if (preview.showSlots) {
        this.buildSlots(preview.numbers, new Map());
      }
    } else {
      if (state.tiles.length === tileSlots().length) {
        // El tablero del servidor usa las casillas del mapa: cada una en su losa, con su icono.
        const kinds = new Map(
          state.tiles
            .filter((tile) => !['blank', 'plank'].includes(tile.kind))
            .map((tile) => [tile.index, { kind: tile.kind, label: tile.kind === 'forward' || tile.kind === 'back' ? tileLabel(tile) : '' }]),
        );
        this.buildSlots(false, kinds);
      } else {
        this.buildTiles();
      }

      this.buildProps();
      this.anims = new IslandAnims(T, this.scene);
      this.cinematic = new IslandCinematic(T, this.scene, host);
      this.crash = new CrashCinematic(T, this.cinematic, host);
      this.live = new IslandLive(
        T,
        this.scene,
        this.world,
        (playerId) => {
          const token = this.tokens.get(playerId);
          return token ? { shirt: token.view.shirt, face: token.face } : null;
        },
        () => this.restoreWorld(),
      );
    }

    views.forEach((view) => this.addToken(view));
    this.sync(state);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
  }

  /** Camara (la vista previa la mueve con el raton). */
  get cameraObject(): ThreeModule.PerspectiveCamera {
    return this.camera;
  }

  /** Sonidos de la cinematica (los pone el componente con el servicio de audio). */
  /** Voz de la cinematica que esta sonando (para no quitar su subtitulo hasta que acabe). */
  set cinematicVoice(speaking: (() => CinematicCue | null) | null) {
    if (this.cinematic) {
      this.cinematic.speaking = speaking;
    }

    if (this.crash) {
      this.crash.speaking = speaking;
    }
  }

  /** Efectos de sonido de las animaciones de eventos. */
  set eventSound(play: PlaySound | null) {
    if (this.live) {
      this.live.play = play;
    }
  }

  set onCinematicCue(listener: ((cue: CinematicCue, gain: number) => void) | null) {
    if (this.cinematic) {
      this.cinematic.onCue = listener;
    }

    if (this.crash) {
      this.crash.onCue = listener;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.live?.dispose();
    this.cinematic?.dispose();
    this.crash?.dispose();
    this.resizeObserver.disconnect();
    this.tokens.forEach((token) => token.rig.dispose());
    this.scene.traverse((object) => {
      const mesh = object as ThreeModule.Mesh;
      mesh.geometry?.dispose();
      const material = mesh.material as ThreeModule.MeshStandardMaterial | ThreeModule.MeshStandardMaterial[] | undefined;
      (Array.isArray(material) ? material : material ? [material] : []).forEach((item) => {
        item.map?.dispose();
        item.dispose();
      });
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  /** Punto de la pantalla encima de la cabeza de un jugador (para los +3, −4…). */
  headScreen(playerId: string): { x: number; y: number; visible: boolean } {
    const token = this.tokens.get(playerId);

    if (!token) {
      return { x: 0, y: 0, visible: false };
    }

    // En una animacion de evento, encima del muñeco que le hace.
    const at = this.live?.position(playerId) || token.holder.position;
    const vector = at.clone().add(new this.T.Vector3(0, 0.95, 0)).project(this.camera);
    return {
      x: ((vector.x + 1) / 2) * this.host.clientWidth,
      y: ((1 - vector.y) / 2) * this.host.clientHeight,
      visible: vector.z < 1 && Math.abs(vector.x) < 1.1 && Math.abs(vector.y) < 1.1,
    };
  }

  react(playerId: string, mood: 'dance-big' | 'sad', seconds = 2.4): void {
    const token = this.tokens.get(playerId);

    if (token) {
      token.reaction = mood;
      token.reactionUntil = this.clock.getElapsedTime() + seconds;
    }
  }

  sync(state: IslandPublicState): void {
    this.state = state;

    // Mientras hay una animacion de evento, el puente y la cancela los mueve ella (al acabar se ponen como toque).
    if (!this.preview && !this.live?.active) {
      this.restoreWorld();
    }

    // Desafios de un solo uso ya gastados (y el puente roto): fondo gris con una X roja.
    const used: Partial<Record<SlotChallenge, boolean>> = { chests: !!state.chestsUsed, boulders: !!state.rockUsed, gate: state.gateOpen, bridge: !!state.bridgeBroken };
    this.challengeTops.forEach((entry, challenge) => {
      const now = !!used[challenge];

      if (now !== entry.used) {
        entry.used = now;
        entry.material.map?.dispose();
        entry.material.map = challengeTexture(this.T, challenge, entry.label, now);
        entry.material.needsUpdate = true;
      }
    });
  }

  /** Puente (roto o no) y cancela (abierta para toda la partida o cerrada) como esten en la partida. */
  private restoreWorld(): void {
    this.world.setBridgeBroken(!!this.state.bridgeBroken);
    this.world.gate.visible = true;
    poseGate(this.T, this.world, this.state.gateOpen);
  }

  private flat(color: string): ThreeModule.MeshStandardMaterial {
    return new this.T.MeshStandardMaterial({ color, roughness: 0.85 });
  }

  /* ------------------------------- Casillas -------------------------------- */

  /** Textura de una casilla: color de su tipo y su simbolo o numero. */
  private tileTexture(color: string, label: string): ThreeModule.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const context = canvas.getContext('2d')!;
    context.fillStyle = color;
    context.fillRect(0, 0, 128, 128);
    context.strokeStyle = 'rgba(255,255,255,0.85)';
    context.lineWidth = 8;
    context.strokeRect(8, 8, 112, 112);

    if (label) {
      context.fillStyle = '#ffffff';
      context.strokeStyle = 'rgba(0,0,0,0.55)';
      context.lineWidth = 6;
      context.font = `900 ${label.length > 2 ? 44 : 60}px system-ui, sans-serif`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.strokeText(label, 64, 68);
      context.fillText(label, 64, 68);
    }

    const texture = new this.T.CanvasTexture(canvas);
    texture.colorSpace = this.T.SRGBColorSpace;
    return texture;
  }

  private buildTiles(): void {
    const T = this.T;
    const geometry = new T.BoxGeometry(TILE_SIZE, TILE_TOP, TILE_SIZE);

    for (const tile of this.state.tiles) {
      const spot = this.spots[tile.index];
      const style = TILE_STYLE[tile.kind] || TILE_STYLE['blank'];
      const side = this.flat(new T.Color(style.color).multiplyScalar(0.7).getStyle());
      const top = new T.MeshStandardMaterial({ map: this.tileTexture(style.color, tileLabel(tile)), roughness: 0.8 });
      const mesh = new T.Mesh(geometry, [side, side, top, side, side, side]);
      mesh.position.set(spot.x, spot.y + TILE_TOP / 2, spot.z);
      mesh.rotation.y = spot.angle;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }
  }

  /** Casillas fijas del mapa como losas blancas pegadas al terreno. */
  private buildSlots(numbers: boolean, kinds: Map<number, { kind: string; label?: string }>): void {
    const T = this.T;
    const edge = new T.MeshStandardMaterial({ color: '#cfc8b8', roughness: 0.9, side: T.DoubleSide });
    const plain = new T.MeshStandardMaterial({ map: slabTexture(T), roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });

    for (const slot of tileSlots()) {
      const label = numbers ? String(slot.number) : '';
      const kind = kinds.get(slot.number);
      const map = slot.challenge
        ? challengeTexture(T, slot.challenge, label)
        : kind
          ? kindTexture(T, kind.kind, label || kind.label)
          : label
            ? slabTexture(T, label)
            : null;
      const top = map
        ? new T.MeshStandardMaterial({ map, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
        : plain;
      if (slot.challenge && top !== plain) {
        this.challengeTops.set(slot.challenge, { material: top, label, used: false });
      }

      const slab = new T.Mesh(slabGeometry(T, slot), [top, edge]);
      slab.receiveShadow = true;
      slab.castShadow = true;
      this.scene.add(slab);
    }
  }

  /** El atajo escondido (depende de donde cae; el resto de desafios tienen su zona en el mapa). */
  private buildProps(): void {
    const T = this.T;
    const shortcut = this.state.tiles.find((tile) => tile.kind === 'shortcut');

    if (shortcut) {
      const spot = this.spots[shortcut.index];
      const arch = new T.Mesh(new T.TorusGeometry(0.75, 0.07, 5, 10, Math.PI), this.flat('#33691e'));
      arch.position.set(spot.x, spot.y + TILE_TOP, spot.z);
      arch.rotation.y = spot.angle + Math.PI / 2;
      this.scene.add(arch);
    }

    const zipline = this.state.tiles.find((tile) => tile.kind === 'zipline' && tile.target !== null);

    if (zipline) {
      this.buildZipline(zipline.index, zipline.target!);
    }
  }

  /** Tirolina: un palo al lado de cada casilla y un cable entre los dos (por encima del terreno que haya en medio). */
  private buildZipline(fromIndex: number, toIndex: number): void {
    const T = this.T;
    const wood = this.flat('#8d6e63');
    const steel = new T.MeshStandardMaterial({ color: '#37474f', metalness: 0.6, roughness: 0.4 });
    const base = (index: number) => {
      const spot = this.spots[index];
      return new T.Vector3(spot.x + spot.outX * 0.75, 0, spot.z + spot.outZ * 0.75);
    };
    const a = base(fromIndex);
    const b = base(toIndex);
    a.y = Math.max(this.tileTop(fromIndex).y, terrainHeight(a.x, a.z)) + 2.4;
    b.y = Math.max(this.tileTop(toIndex).y, terrainHeight(b.x, b.z)) + 2.4;
    // Que el que va colgado no roce el suelo en ningun punto del cable.
    let lift = 0;

    for (let step = 1; step < 24; step += 1) {
      const point = a.clone().lerp(b, step / 24);
      lift = Math.max(lift, terrainHeight(point.x, point.z) + ZIP_HANG + 0.35 - point.y);
    }

    a.y += lift;
    b.y += lift;

    for (const top of [a, b]) {
      const ground = terrainHeight(top.x, top.z) - 0.3;
      const pole = new T.Mesh(new T.CylinderGeometry(0.07, 0.09, top.y - ground + 0.2, 8), wood);
      pole.position.set(top.x, (top.y + 0.2 + ground) / 2, top.z);
      pole.castShadow = true;
      this.scene.add(pole);
      const cap = new T.Mesh(new T.BoxGeometry(0.26, 0.12, 0.26), wood);
      cap.position.set(top.x, top.y + 0.2, top.z);
      this.scene.add(cap);
    }

    const length = a.distanceTo(b);
    const cable = new T.Mesh(new T.CylinderGeometry(0.025, 0.025, length, 6), steel);
    cable.position.copy(a).lerp(b, 0.5);
    cable.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    this.scene.add(cable);
    // Polea que baja por el cable con el jugador.
    const trolley = new T.Mesh(new T.BoxGeometry(0.16, 0.12, 0.22), new T.MeshStandardMaterial({ color: '#ffb300', roughness: 0.5 }));
    // Cinta que cuelga de la polea y asa de la que va agarrado.
    const strap = new T.Mesh(new T.CylinderGeometry(0.02, 0.02, 1, 6), new T.MeshStandardMaterial({ color: '#263238', roughness: 0.7 }));
    const handle = new T.Mesh(new T.CylinderGeometry(0.035, 0.035, 0.3, 8), new T.MeshStandardMaterial({ color: '#d32f2f', roughness: 0.5 }));
    trolley.visible = strap.visible = handle.visible = false;
    this.scene.add(trolley, strap, handle);
    this.zip = { from: a, to: b, trolley, strap, handle };
  }

  private addToken(view: IslTokenView): void {
    const T = this.T;
    const holder = new T.Group();
    holder.scale.setScalar(TOKEN_SCALE);
    // Primero el giro hacia donde mira y luego las vueltas en el aire (sobre su propio eje).
    holder.rotation.order = 'YXZ';
    const rig = new MiiRig(T, view.shirt);
    rig.enter(this.clock.getElapsedTime());
    holder.add(rig.root);
    this.scene.add(holder);
    const player = this.state.players.find((entry) => entry.playerId === view.playerId);
    const spot = this.spots[player?.position || 0];
    holder.position.set(spot.x, spot.y + TILE_TOP, spot.z);
    const token: Token = { view, holder, rig, facing: 0, reaction: null, reactionUntil: 0, face: null };
    this.tokens.set(view.playerId, token);

    void createFaceTexture(T, view.avatarUrl, view.name, this.proxyBase).then((texture) => {
      if (this.disposed) {
        texture.dispose();
        return;
      }

      rig.setFaceTexture(texture);
      token.face = texture;
    });
  }

  /* -------------------------------- Dibujo --------------------------------- */

  render(now: number): void {
    const delta = Math.min(0.05, this.clock.getDelta());
    const time = this.clock.getElapsedTime();
    const turn = this.state.turn;

    if (this.zip) {
      this.zip.trolley.visible = this.zip.strap.visible = this.zip.handle.visible = false;
    }

    this.zipGrip = null;

    if (this.anims) {
      this.animFrame = this.anims.update(now, turn, (id) => this.actor(id), (from, to) => this.route(from, to), this.magnetFrom());
    }

    if (this.cinematic) {
      const focus = turn ? this.tokens.get(turn.playerId)?.holder.position || null : null;
      const positions = this.state.players.map((player) => this.tokens.get(player.playerId)?.holder.position).filter((position) => !!position);
      const cinematic = turn?.cinematic || null;
      const crash = this.crash?.update(now, cinematic?.kind === 'crash' ? cinematic : null) || null;
      const bombing = this.cinematic.update(now, cinematic?.kind === 'bombing' ? cinematic : null, focus, positions);
      this.cineFrame = crash?.active ? crash : bombing;
    }

    // Quien esta parado en cada casilla (el del turno va en el centro; el resto alrededor).
    const resting = new Map<number, string[]>();

    for (const player of this.state.players) {
      if (player.playerId !== turn?.playerId) {
        resting.set(player.position, [...(resting.get(player.position) || []), player.playerId]);
      }
    }

    for (const player of this.state.players) {
      const token = this.tokens.get(player.playerId);

      if (!token) {
        continue;
      }

      const pose = this.tokenPose(player.playerId, player.position, now, resting);
      const holder = token.holder;
      // En una animacion de evento le hace un muñeco igual que el (la ficha ya esta en su casilla de llegada).
      holder.visible = !this.live?.hides(player.playerId, now, turn?.show);
      const follow = Math.min(1, delta * (pose.moving ? 30 : 7));
      holder.position.x += (pose.x - holder.position.x) * follow;
      holder.position.z += (pose.z - holder.position.z) * follow;
      holder.position.y += (pose.y - holder.position.y) * follow;
      // Lo que pida la animacion del mono o del iman manda sobre lo demas.
      const anim = this.animFrame.overrides.get(player.playerId);
      // Al final del bombardeo el del turno, ya en el suelo, sale aturdido y mirando a la camara.
      const stunned = Boolean(this.cineFrame?.dizzy && player.playerId === turn?.playerId && !pose.moving);
      token.facing += angleDiff(token.facing, anim?.facing ?? (stunned ? this.cineFrame!.faceHeading : pose.facing)) * Math.min(1, delta * 10);
      holder.rotation.y = token.facing;
      holder.rotation.x = pose.tumble || 0;
      const reacting = token.reaction && time < token.reactionUntil && !pose.moving;
      token.rig.mood = anim?.mood ?? (stunned ? 'dizzy' : null) ?? pose.mood ?? (pose.moving ? pose.kind : reacting ? token.reaction! : this.cineFrame?.lookUp ? 'look-up' : 'idle');
      token.rig.poseOverride = anim?.override ?? pose.override ?? null;
      token.rig.update(time, delta, 'game');
    }

    this.updateZipGrip();
    this.world.update(time);

    if (!this.preview) {
      this.updateBoulder(now);
      this.live?.update(now, time, delta, turn?.show);
    }

    this.updateDice(now);
    this.updateCamera(delta, now);
    // Planos de la cinematica fuera de la isla (torre de control y cielo): se dibuja su escena.
    const view = this.cineFrame?.view;
    this.renderer.render(view ? view.scene : this.scene, view ? view.camera : this.camera);
  }

  /** Un jugador para las animaciones: su muñeco, hacia donde mira y en que casilla esta. */
  private actor(playerId: string): AnimActor | null {
    const token = this.tokens.get(playerId);
    const player = this.state.players.find((entry) => entry.playerId === playerId);
    return token && player ? { id: playerId, position: token.holder.position.clone(), facing: token.facing, tile: player.position } : null;
  }

  /** Puntos del camino entre dos casillas (hacia delante o hacia atras; si no se llega, en linea recta). */
  private route(from: number, to: number): ThreeModule.Vector3[] {
    for (const key of ['next', 'prev'] as const) {
      const path = [from];
      let index = from;

      while (index !== to && path.length < 120) {
        const next = this.state.tiles[index]?.[key];

        if (next === null || next === undefined) {
          break;
        }

        index = next;
        path.push(index);
      }

      if (index === to) {
        return path.map((tile) => this.tileTop(tile));
      }
    }

    return [this.tileTop(from), this.tileTop(to)];
  }

  /** Casilla de la que sale volando el rival del iman. */
  private magnetFrom(): ThreeModule.Vector3 | null {
    const anim = this.state.turn?.anim;

    if (anim?.kind !== 'magnet') {
      return null;
    }

    if (this.magnetOrigin?.at !== anim.at) {
      const move = (this.state.turn?.moves || []).find((entry) => entry.playerId === anim.targetId && entry.kind === 'magnet');
      this.magnetOrigin = move ? { at: anim.at, point: this.tileTop(move.path[0]) } : null;
    }

    return this.magnetOrigin?.point || null;
  }

  private tileTop(index: number): ThreeModule.Vector3 {
    const spot = this.spots[index] || this.spots[0];
    return new this.T.Vector3(spot.x, spot.y + TILE_TOP, spot.z);
  }

  /** Movimiento en curso de un jugador (el ultimo que ya ha empezado) o el primero que esta por empezar. */
  private currentMove(playerId: string, now: number): IslMove | null {
    const moves = (this.state.turn?.moves || []).filter((move) => move.playerId === playerId).sort((a, b) => a.seq - b.seq);
    const started = moves.filter((move) => move.startsAt <= now);
    return started[started.length - 1] || moves[0] || null;
  }

  private tokenPose(
    playerId: string,
    position: number,
    now: number,
    resting: Map<number, string[]>,
  ): TokenPose {
    const move = this.currentMove(playerId, now);

    if (move) {
      const steps = move.path.length - 1;
      const progress = (now - move.startsAt) / move.stepMs;

      if (progress < 0) {
        const from = this.tileTop(move.path[0]);
        const facing = this.facesCamera(playerId, now) ? this.backFacing(move.path[0]) : this.outwardFacing(move.path[0]);
        return { x: from.x, y: from.y, z: from.z, facing, moving: false, kind: 'walk' };
      }

      if (progress < steps && move.kind === 'blast') {
        return this.blastPose(move, progress / steps);
      }

      if (progress < steps && move.kind === 'zip' && this.zip) {
        return this.zipPose(move, progress);
      }

      if (progress < steps) {
        const step = Math.floor(progress);
        const frac = progress - step;
        const from = this.tileTop(move.path[step]);
        const to = this.tileTop(move.path[step + 1]);
        const eased = move.kind === 'jump' || move.kind === 'fall' ? easeInOut(frac) : frac;
        // Saltos (atajo, cambiazo), vuelos (remolino, geiser, gaviota) y caidas del puente: en arco.
        // El iman puede traerlo desde la otra punta del mapa: cuanto mas lejos, mas alto el arco.
        const arc =
          move.kind === 'magnet' ? Math.max(2.2, from.distanceTo(to) * 0.22) : { jump: 2.4, fly: 0.7, fall: 1.2 }[move.kind as 'jump' | 'fly' | 'fall'] || 0;
        const facing = move.kind === 'back' ? Math.atan2(from.x - to.x, from.z - to.z) : Math.atan2(to.x - from.x, to.z - from.z);
        return {
          x: from.x + (to.x - from.x) * eased,
          y: from.y + (to.y - from.y) * eased + Math.sin(frac * Math.PI) * arc,
          z: from.z + (to.z - from.z) * eased,
          facing,
          moving: true,
          kind: move.kind === 'run' || move.kind === 'fly' ? 'run' : 'walk',
          // Atraido por el iman: vuela con los brazos por delante.
          mood: move.kind === 'magnet' ? 'fly' : undefined,
        };
      }
    }

    const base = this.tileTop(position);
    const here = resting.get(position) || [];
    const active = this.state.turn?.playerId === playerId;
    const turnHere = this.state.players.some((player) => player.playerId === this.state.turn?.playerId && player.position === position);
    let x = base.x;
    let z = base.z;

    // Varios en la misma casilla: en corro (el del turno en el centro).
    if (!active && (here.length > 1 || turnHere)) {
      const slot = Math.max(0, here.indexOf(playerId));
      const angle = (slot / Math.max(1, here.length)) * Math.PI * 2 + 0.6;
      const radius = turnHere ? 0.55 : 0.4;
      x += Math.cos(angle) * radius;
      z += Math.sin(angle) * radius;
    }

    const facing = this.facesCamera(playerId, now) ? this.backFacing(position) : this.outwardFacing(position);
    return { x, y: base.y, z, facing, moving: false, kind: 'walk' };
  }

  /** Voladura: sale despedido hacia atras por todo el camino de una vez, dando vueltas en el aire. */
  private blastPose(move: IslMove, u: number): TokenPose {
    const points = move.path.map((tile) => this.tileTop(tile));
    const lengths = points.map((point, index) => (index ? point.distanceTo(points[index - 1]) : 0));
    const total = lengths.reduce((sum, length) => sum + length, 0);
    let left = total * easeInOut(u);
    let index = 1;

    while (index < points.length - 1 && left > lengths[index]) {
      left -= lengths[index];
      index += 1;
    }

    const from = points[index - 1];
    const to = points[index];
    const at = from.clone().lerp(to, lengths[index] > 0 ? Math.min(1, left / lengths[index]) : 1);
    const flail = Math.sin(u * 60);
    return {
      x: at.x,
      y: at.y + Math.sin(u * Math.PI) * (2.5 + (move.path.length - 1) * 0.3),
      z: at.z,
      // Va de espaldas: mira hacia donde iba.
      facing: Math.atan2(from.x - to.x, from.z - to.z),
      moving: true,
      kind: 'run',
      mood: 'fly',
      tumble: -easeInOut(u) * Math.PI * 4,
      override: (parts: MiiParts) => {
        parts.armLeft.rotation.set(flail * 0.8, 0, -2.2 - flail * 0.4);
        parts.armRight.rotation.set(-flail * 0.8, 0, 2.2 + flail * 0.4);
        parts.legLeft.rotation.set(flail * 0.7, 0, -0.2);
        parts.legRight.rotation.set(-flail * 0.7, 0, 0.2);
      },
    };
  }

  /** Tirolina: salta al cable, baja colgado de una mano y se suelta en la casilla de llegada. */
  /** Polea, cinta y asa de la tirolina siguiendo la mano levantada del que va colgado. */
  private updateZipGrip(): void {
    const zip = this.zip;
    const grip = this.zipGrip;

    if (!zip || !grip) {
      return;
    }

    const T = this.T;
    grip.arm.updateWorldMatrix(true, false);
    const hand = grip.arm.localToWorld(new T.Vector3(0, -0.47, 0));
    // Punto del cable justo encima de la mano.
    const dx = zip.to.x - zip.from.x;
    const dz = zip.to.z - zip.from.z;
    const s = Math.min(1, Math.max(0, ((hand.x - zip.from.x) * dx + (hand.z - zip.from.z) * dz) / (dx * dx + dz * dz || 1)));
    const top = zip.from.clone().lerp(zip.to, s);
    zip.trolley.visible = zip.strap.visible = zip.handle.visible = true;
    zip.trolley.position.copy(top);
    zip.trolley.rotation.set(0, grip.facing, 0);
    const down = hand.clone().sub(top);
    const length = Math.max(0.05, down.length());
    zip.strap.position.copy(top).lerp(hand, 0.5);
    zip.strap.scale.set(1, length, 1);
    zip.strap.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), down.normalize());
    zip.handle.position.copy(hand);
    zip.handle.rotation.set(0, grip.facing, Math.PI / 2);
  }

  private zipPose(move: IslMove, progress: number): TokenPose {
    const zip = this.zip!;
    const start = this.tileTop(move.path[0]);
    const end = this.tileTop(move.path[move.path.length - 1]);
    const facing = Math.atan2(zip.to.x - zip.from.x, zip.to.z - zip.from.z);
    const along = progress < ZIP_UP ? 0.04 : 0.04 + 0.92 * easeInOut(Math.min(1, (progress - ZIP_UP) / (ZIP_DOWN - ZIP_UP)));
    let at: ThreeModule.Vector3;

    // Colgado, el cuerpo va un poco a un lado para que la mano levantada quede justo bajo el cable.
    const side = new this.T.Vector3(Math.cos(facing), 0, -Math.sin(facing)).multiplyScalar(-ZIP_SIDE);
    const hang = (s: number) => zip.from.clone().lerp(zip.to, s).add(new this.T.Vector3(0, -ZIP_HANG, 0)).add(side);

    if (progress < ZIP_UP) {
      const u = easeInOut(progress / ZIP_UP);
      at = start.clone().lerp(hang(0.04), u);
      at.y += Math.sin(u * Math.PI) * 0.35;
    } else if (progress < ZIP_DOWN) {
      at = hang(along);
    } else {
      const u = easeInOut((progress - ZIP_DOWN) / (1 - ZIP_DOWN));
      at = hang(0.96).lerp(end, u);
      at.y += Math.sin(u * Math.PI) * 0.3;
    }

    // Colgado de la mano derecha (levantada, agarrando el asa): el otro brazo suelto y las piernas balanceandose.
    const hanging = progress > ZIP_UP * 0.6 && progress < ZIP_DOWN + 0.04;
    const swing = Math.sin(progress * 40);
    return {
      x: at.x,
      y: at.y,
      z: at.z,
      facing,
      moving: true,
      kind: 'walk',
      mood: 'idle',
      override: hanging
        ? (parts: MiiParts) => {
            parts.armRight.rotation.set(0, 0, ZIP_ARM);
            this.zipGrip = { arm: parts.armRight, facing };
            parts.armLeft.rotation.set(swing * 0.3, 0, -0.5);
            parts.legLeft.rotation.set(0.5 + swing * 0.4, 0, 0);
            parts.legRight.rotation.set(0.3 - swing * 0.4, 0, 0);
            parts.body.rotation.z = -0.12;
          }
        : undefined,
    };
  }

  private outwardFacing(index: number): number {
    const spot = this.spots[index] || this.spots[0];
    return Math.atan2(spot.outX, spot.outZ);
  }

  /** Mirando hacia atras en el camino (hacia la camara de la tirada, que esta a su espalda). */
  private backFacing(index: number): number {
    return (this.spots[index] || this.spots[0]).angle + Math.PI;
  }

  /** Esta tirando los dados (desde que le toca hasta que empieza a andar): la camara va a su espalda. */
  private rolling(now: number): boolean {
    const turn = this.state.turn;

    if (!turn || this.state.stage !== 'turns' || this.state.winnerId) {
      return false;
    }

    if (turn.stage === 'roll') {
      return true;
    }

    const roll = turn.roll;
    return turn.stage === 'rolled' && !!roll && now < roll.at + (DICE_SETTLE_S + roll.chained * CHAIN_S + 0.7) * 1000;
  }

  /** En la tirada del orden todos miran a la camara; en los turnos, el que esta tirando. */
  private facesCamera(playerId: string, now: number): boolean {
    if (this.state.stage === 'order' || this.state.stage === 'order-show') {
      return true;
    }

    return this.state.turn?.playerId === playerId && this.rolling(now);
  }

  /** La roca grande de la pedrera baja rodando por el camino 6 casillas y vuelve a su sitio. */
  private updateBoulder(now: number): void {
    const rock = this.state.turn?.rock;
    const boulder = this.world.boulder;
    const home = boulder.userData['home'] as ThreeModule.Vector3;
    const t = rock ? (now - rock.at) / 1400 : -1;

    if (!rock || t < 0 || t > 1.4) {
      boulder.position.copy(home);
      boulder.visible = true;
      return;
    }

    const along = Math.min(1, t) * 6;
    const step = Math.floor(along);
    const from = this.tileTop(Math.max(0, rock.from - step));
    const to = this.tileTop(Math.max(0, rock.from - step - 1));
    const frac = along - step;
    boulder.position.set(from.x + (to.x - from.x) * frac, from.y + (to.y - from.y) * frac + 1, from.z + (to.z - from.z) * frac);
    boulder.rotation.x += 0.3;
    boulder.visible = t <= 1.2;
  }

  /** Que dados hay que ver ahora: el orden, la tirada del turno, el geiser y la gaviota. */
  private diceShows(now: number): DiceShow[] {
    const shows: DiceShow[] = [];
    const head = (playerId: string) => this.tokens.get(playerId)?.holder.position.clone().add(new this.T.Vector3(0, 1.05, 0));
    const seen = (start: number, extra = 0) => (now - start) / 1000 < DICE_SETTLE_S + DICE_VISIBLE_S + extra;

    if (this.state.stage === 'order') {
      for (const roll of this.state.orderRolls) {
        const anchor = head(roll.playerId);

        if (anchor && seen(roll.at, 3)) {
          shows.push({ anchor, values: roll.dice, starts: [roll.at, roll.at], settle: [DICE_SETTLE_S, DICE_SETTLE_S] });
        }
      }

      return shows;
    }

    const turn = this.state.turn;
    const anchor = turn ? head(turn.playerId) : undefined;

    if (!turn || !anchor) {
      return shows;
    }

    if (turn.stage === 'roll') {
      // Esperando a tirar: los dados que le tocan, girando sobre la cabeza.
      shows.push({ anchor, values: Array(turn.diceCount).fill(1), starts: Array(turn.diceCount).fill(null), settle: [] });
    } else if (
      turn.roll &&
      // Con contador de pasos, los dados se van en cuanto el total sale volando hacia arriba de la pantalla.
      (turn.counter ? (now - turn.roll.at) / 1000 < DICE_SETTLE_S + turn.roll.chained * CHAIN_S + 0.35 : seen(turn.roll.at, turn.roll.chained * CHAIN_S))
    ) {
      const roll = turn.roll;
      shows.push({
        anchor,
        values: roll.dice,
        looks: roll.special ? roll.dice.map((_value, index) => (index === roll.special!.index ? SPECIAL_DICE[roll.special!.kind] : null)) : undefined,
        starts: roll.dice.map((_value, index) => (index < roll.base ? roll.at : roll.at + (DICE_SETTLE_S + (index - roll.base) * CHAIN_S) * 1000)),
        settle: roll.dice.map((_value, index) => (index < roll.base ? DICE_SETTLE_S : CHAIN_SETTLE_S)),
      });
    }

    // Desafio final: los dados del jugador encima de su cabeza (girando hasta que tira) y los 2 de la gaviota sobre ella.
    const gull = turn.gull;

    if (gull && (gull.at === null || !gull.mine || !gull.dice)) {
      shows.push({ anchor, values: Array(gull.count).fill(1), starts: Array(gull.count).fill(null), settle: [] });
    } else if (gull?.mine && gull.dice && gull.at !== null && seen(gull.at, 1.5)) {
      shows.push({ anchor, values: gull.mine, starts: gull.mine.map(() => gull.at), settle: gull.mine.map(() => DICE_SETTLE_S) });
      shows.push({
        anchor: this.world.gullSpot.clone().add(new this.T.Vector3(0, 3.2, 0)),
        values: gull.dice,
        starts: [gull.at, gull.at],
        settle: [DICE_SETTLE_S, DICE_SETTLE_S],
      });
    }

    // Dado de la cancela: encima de la cabeza (girando mientras el jugador no lo tira; luego rueda y se ve lo que sale).
    const gate = turn.gate;

    if (gate && (gate.at === null || gate.die === null || seen(gate.at))) {
      const waiting = gate.at === null || gate.die === null;
      shows.push({ anchor: anchor.clone().add(new this.T.Vector3(0, 0.15, 0)), values: [waiting ? 1 : gate.die!], starts: [waiting ? null : gate.at], settle: [DICE_SETTLE_S] });
    }

    // Dado verde de la fortuna, sobre la cabeza.
    if (turn.fortune && seen(turn.fortune.at)) {
      shows.push({ anchor, values: [turn.fortune.value], starts: [turn.fortune.at], settle: [DICE_SETTLE_S], looks: [FORTUNE_DIE] });
    }

    // Casilla dado: el dado especial que se lleva, girando sobre la cabeza.
    if (turn.gift && now - turn.gift.at < 2600 && now >= turn.gift.at) {
      shows.push({ anchor: anchor.clone().add(new this.T.Vector3(0, 0.15, 0)), values: [0], starts: [null], settle: [], looks: [SPECIAL_DICE[turn.gift.kind]] });
    }

    const geyser = turn.choice?.kind === 'geyser' ? (turn.choice.result as { die: number; at: number } | null) : null;

    if (geyser?.die && seen(geyser.at)) {
      shows.push({ anchor, values: [geyser.die], starts: [geyser.at], settle: [DICE_SETTLE_S] });
    }

    return shows;
  }

  private updateDice(now: number): void {
    const shows = this.diceShows(now);
    const needed = shows.reduce((sum, show) => sum + show.values.length, 0);

    while (this.dice.length < needed) {
      const outer = new this.T.Group();
      const inner = new this.T.Mesh(new this.T.BoxGeometry(DICE_SIZE, DICE_SIZE, DICE_SIZE), this.diceMaterials);
      outer.add(inner);
      this.scene.add(outer);
      this.dice.push({ outer, inner, key: '' });
    }

    let used = 0;

    for (const show of shows) {
      const right = new this.T.Vector3().subVectors(this.camera.position, show.anchor).setY(0).normalize();
      const sideways = new this.T.Vector3(right.z, 0, -right.x);

      show.values.forEach((value, index) => {
        const die = this.dice[used];
        used += 1;
        const start = show.starts[index];
        // Dado especial: sus caras (con el numero que ha salido en una de ellas) y la cara que tiene que quedar delante.
        const look = show.looks?.[index] || null;
        const faces = look ? this.lookFaces(look, start === null ? null : value) : null;
        const key = look ? look.name + '|' + faces!.join(',') : '';

        if (die.key !== key) {
          die.key = key;
          die.inner.material = look ? this.lookMaterials(look, faces!) : this.diceMaterials;
        }

        const faceUp = faces ? FACE_VALUES[Math.max(0, faces.indexOf(faceLabel(value)))] : value;
        const offset = (index - (show.values.length - 1) / 2) * 0.4;
        let y = show.anchor.y;
        die.outer.visible = true;

        if (start === null) {
          y += Math.sin(now / 300 + index) * 0.05;
          die.inner.rotation.x += 0.03 + index * 0.01;
          die.inner.rotation.y += 0.04;
        } else {
          const t = (now - start) / 1000;
          const settle = show.settle[index];

          if (t < 0) {
            die.outer.visible = false;
          } else if (t < settle) {
            const bounce = Math.min(1, t / (settle * 0.6));
            y += bounce < 1 ? Math.sin(bounce * Math.PI) * (settle > 1 ? 1.1 : 0.5) : 0;
            const spin = 1 - (t / settle) * 0.85;
            die.inner.rotation.x += 0.45 * spin;
            die.inner.rotation.y += 0.38 * spin;
          } else {
            const [rx, ry, rz] = FACE_ROTATION[faceUp] || FACE_ROTATION[1];
            die.inner.quaternion.slerp(new this.T.Quaternion().setFromEuler(new this.T.Euler(rx, ry, rz)), 0.25);
          }
        }

        die.outer.position.set(show.anchor.x + sideways.x * offset, y, show.anchor.z + sideways.z * offset);
        die.outer.lookAt(this.camera.position);
      });
    }

    for (let index = used; index < this.dice.length; index += 1) {
      this.dice[index].outer.visible = false;
    }
  }

  /** Caras de un dado especial: si el numero que ha salido no esta en ninguna (dado de 12, espejo, a elegir), va en la primera. */
  private lookFaces(look: DieLook, value: number | null): string[] {
    const label = value === null ? null : faceLabel(value);
    return label === null || look.faces.includes(label) ? look.faces : [label, ...look.faces.slice(1)];
  }

  private lookMaterials(look: DieLook, faces: string[]): ThreeModule.MeshStandardMaterial[] {
    const key = look.name + '|' + faces.join(',');
    let materials = this.specialMaterials.get(key);

    if (!materials) {
      materials = faces.map((face) => new this.T.MeshStandardMaterial({ map: faceTexture(this.T, look, face), roughness: 0.35 }));
      this.specialMaterials.set(key, materials);
    }

    return materials;
  }

  /**
   * Al tirar los dados (y en la tirada del orden), a la espalda del jugador mirando hacia donde va a andar (el se gira
   * hacia la camara). Despues, al lado del jugador del turno (desde la costa); entre rondas, vista de toda la isla
   * girando despacio.
   */
  private updateCamera(delta: number, now: number): void {
    if (this.preview) {
      return;
    }

    // Cinematica de la casilla de maldad en la isla: su camara manda sobre todo.
    const cine = this.cineFrame?.island;

    if (cine) {
      this.cameraTarget.copy(cine.target);
      this.cameraPosition.copy(cine.position);
      this.camera.position.copy(cine.position);
      this.camera.lookAt(cine.target);

      if (this.camera.fov !== cine.fov) {
        this.camera.fov = cine.fov;
        this.camera.updateProjectionMatrix();
      }

      return;
    }

    if (this.camera.fov !== 42) {
      this.camera.fov = 42;
      this.camera.updateProjectionMatrix();
    }

    // Animacion de un evento: la camara la lleva ella.
    const shot = this.live?.shot();

    if (shot) {
      this.cameraTarget.lerp(shot.target, Math.min(1, delta * 4));
      this.cameraPosition.lerp(shot.camera, Math.min(1, delta * 3));
      this.camera.position.copy(this.cameraPosition);
      this.camera.lookAt(this.cameraTarget);
      return;
    }

    // Mono ladron e iman: la camara la lleva la animacion.
    if (this.animFrame.camera) {
      this.cameraTarget.lerp(this.animFrame.camera.target, Math.min(1, delta * 4));
      this.cameraPosition.lerp(this.animFrame.camera.position, Math.min(1, delta * 3));
      this.camera.position.copy(this.cameraPosition);
      this.camera.lookAt(this.cameraTarget);
      return;
    }

    const turn = this.state.turn;
    const token = turn && this.state.stage === 'turns' && !this.state.winnerId ? this.tokens.get(turn.playerId) : undefined;
    const target = new this.T.Vector3();
    const wanted = new this.T.Vector3();
    const ordering = this.state.stage === 'order' || this.state.stage === 'order-show';

    if (ordering || (token && this.rolling(now))) {
      // Todos en el muelle (orden) o el del turno: la camara detras, segun la direccion del camino en su casilla.
      const index = ordering ? 0 : this.state.players.find((player) => player.playerId === turn!.playerId)?.position || 0;
      const spot = this.spots[index] || this.spots[0];
      const center = ordering ? this.tileTop(0) : token!.holder.position;
      const far = ordering ? 6.5 : 4.8;
      target.set(center.x, center.y + 0.75, center.z);
      wanted.set(center.x - Math.sin(spot.angle) * far, center.y + far * 0.42, center.z - Math.cos(spot.angle) * far);
      wanted.y = Math.max(wanted.y, terrainHeight(wanted.x, wanted.z) + 1.5);
    } else if (token) {
      const position = token.holder.position;
      const spot = this.spots[this.state.players.find((player) => player.playerId === turn!.playerId)?.position || 0] || this.spots[0];
      // En la gaviota, un poco mas atras para que se vea tambien a ella.
      const far = turn?.stage === 'gull' || turn?.stage === 'gull-roll' ? 9 : 6.5;
      target.set(position.x, position.y + 0.7, position.z);
      wanted.set(position.x + spot.outX * far, position.y + far * 0.65, position.z + spot.outZ * far);
      // Que la camara no se meta dentro del monte.
      wanted.y = Math.max(wanted.y, terrainHeight(wanted.x, wanted.z) + 2);
    } else {
      this.orbit += delta * 0.08;
      target.set(0, 5, 0);
      wanted.set(Math.sin(this.orbit) * 105, 62, Math.cos(this.orbit) * 105);
    }

    this.cameraTarget.lerp(target, Math.min(1, delta * 3));
    this.cameraPosition.lerp(wanted, Math.min(1, delta * 2.5));
    this.camera.position.copy(this.cameraPosition);
    this.camera.lookAt(this.cameraTarget);
  }

  private resize(): void {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.cinematic?.resize(width, height);
    this.crash?.resize(width, height);
  }
}
