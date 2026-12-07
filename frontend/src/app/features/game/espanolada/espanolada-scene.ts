import type * as ThreeModule from 'three';
import { EspCell, EspanoladaPublicState } from '../../../core/services/socket.service';
import { MiiMood, MiiRig, createFaceTexture } from '../../../shared/components/mii-stage/mii-rig';
import { BOARD_TOP, BoardLayout, CELL_DEPTH, CORNER, boardLayout, sideCameraAngle, tokenSpot } from './espanolada-board';
import { Kit, buildFeature, buildFlag, buildHouseMarker, buildLot, buildModel, createKit, modelHeight } from './espanolada-models';
import { cellTexture, centerTexture, cornerTexture, diceFaceTexture, forSaleTexture, setCellOwnerColor } from './espanolada-textures';

type Three = typeof ThreeModule;

/** Datos de cada jugador para su ficha (su personaje). */
export interface EspTokenView {
  playerId: string;
  name: string;
  avatarUrl: string;
  shirt: string;
}

/** Donde dibujar los numeros de los dados (pantalla, px) y en que momento de la tirada estamos. */
export interface DiceOverlay {
  visible: boolean;
  a: { x: number; y: number };
  b: { x: number; y: number };
  values: [number, number];
  /** Segundos desde la tirada. */
  t: number;
  seq: number;
}

// Linea temporal de la tirada (s desde rolledAt): salto y botes de los dados (BOUNCE), siguen rodando un poco y,
// al final (SETTLE), se giran para ensenar su cara de frente.
const DICE_BOUNCE_S = 1.35;
export const DICE_SETTLE_S = 2.35;
/** Hasta cuando se ven los dados y su suma tras la tirada (la ficha ya ha empezado a andar). */
export const DICE_VISIBLE_S = 4.4;
const TOKEN_SCALE = 0.42;
const DICE_SIZE = 0.3;
// Caras de la caja (+x, -x, +y, -y, +z, -z) y su valor; y giro para que cada valor mire de frente (+z).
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
  view: EspTokenView;
  holder: ThreeModule.Group;
  rig: MiiRig;
  facing: number;
  /** Reaccion al acabar su jugada (baile si gana, tristeza si pierde) hasta `reactionUntil` (reloj de la escena). */
  reaction: MiiMood | null;
  reactionUntil: number;
}

interface Parcel {
  group: ThreeModule.Group;
  lot: ThreeModule.Group | null;
  building: ThreeModule.Group | null;
  flag: ThreeModule.Group | null;
  ownerId: string | null;
  /** Hipotecada: la bandera del dueño pasa a gris. */
  mortgaged: boolean;
  riseStart: number;
  height: number;
  dust: ThreeModule.Mesh[];
}

const easeOut = (value: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, value)), 3);
const angleDiff = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export class EspanoladaScene {
  private readonly renderer: ThreeModule.WebGLRenderer;
  private readonly scene: ThreeModule.Scene;
  private readonly camera: ThreeModule.PerspectiveCamera;
  private readonly kit: Kit;
  private readonly layout: BoardLayout;
  private readonly tokens = new Map<string, Token>();
  private readonly parcels = new Map<number, Parcel>();
  private readonly houseMarkers = new Map<number, { count: number; group: ThreeModule.Group }>();
  private readonly cellGroups = new Map<number, ThreeModule.Group>();
  /** Texturas de las casillas normales (para pintar el marco con el color del dueño). */
  private readonly cellTextures = new Map<number, ThreeModule.CanvasTexture>();
  private readonly dice: Array<{ outer: ThreeModule.Group; inner: ThreeModule.Mesh }> = [];
  private readonly saleTexture: ThreeModule.Texture;
  private readonly resizeObserver: ResizeObserver;
  private readonly clock: ThreeModule.Clock;
  private state: EspanoladaPublicState;
  private cameraAngle = Math.PI / 2;
  private readonly cameraTarget: ThreeModule.Vector3;
  private readonly cameraPosition: ThreeModule.Vector3;
  private disposed = false;
  private overlay: DiceOverlay = { visible: false, a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, values: [1, 1], t: 0, seq: 0 };
  /** Aviso al componente cuando se construye algo (para el sonido de obra). */
  onConstruction: (cellIndex: number) => void = () => undefined;

  constructor(
    private readonly T: Three,
    canvas: HTMLCanvasElement,
    private readonly host: HTMLElement,
    state: EspanoladaPublicState,
    views: EspTokenView[],
    private readonly proxyBase: string,
  ) {
    this.state = state;
    this.layout = boardLayout(state.sideLength);
    this.kit = createKit(T);
    this.saleTexture = forSaleTexture(T);
    this.clock = new T.Clock();
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.scene = new T.Scene();
    this.scene.background = new T.Color('#f3dcec');
    this.scene.fog = new T.Fog('#f3dcec', 30, 70);
    this.camera = new T.PerspectiveCamera(42, 1, 0.1, 200);
    this.cameraTarget = new T.Vector3(0, 0, 0);
    this.cameraPosition = new T.Vector3(0, this.layout.size, this.layout.size);

    this.scene.add(new T.HemisphereLight(0xffffff, 0xcfc0e0, 1.5));
    const sun = new T.DirectionalLight(0xffffff, 1.7);
    sun.position.set(8, 16, 10);
    this.scene.add(sun);

    this.buildBoard();
    this.buildDice();
    views.forEach((view) => this.addToken(view));
    this.sync(state, true);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
  }

  dispose(): void {
    this.disposed = true;
    this.resizeObserver.disconnect();

    for (const token of this.tokens.values()) {
      token.rig.dispose();
    }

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

  diceOverlay(): DiceOverlay {
    return this.overlay;
  }

  boardLayout(): BoardLayout {
    return this.layout;
  }

  /** Donde esta cada ficha ahora mismo (tal y como se dibuja), para el minimapa. */
  tokenPositions(): Array<{ playerId: string; x: number; z: number; shirt: string; visible: boolean }> {
    return [...this.tokens.values()].map((token) => ({
      playerId: token.view.playerId,
      x: token.holder.position.x,
      z: token.holder.position.z,
      shirt: token.view.shirt,
      visible: token.holder.visible,
    }));
  }

  /** El jugador baila (ha ganado en su jugada) o se pone triste (ha perdido) unos segundos. */
  react(playerId: string, mood: 'dance-big' | 'sad', seconds = 2.6): void {
    const token = this.tokens.get(playerId);

    if (token) {
      token.reaction = mood;
      token.reactionUntil = this.clock.getElapsedTime() + seconds;
    }
  }

  /** Punto de la pantalla justo encima de la cabeza de un jugador (para el dinero que gana o pierde). */
  headScreen(playerId: string): { x: number; y: number; visible: boolean } {
    const token = this.tokens.get(playerId);

    if (!token || !token.holder.visible) {
      return { x: 0, y: 0, visible: false };
    }

    const vector = token.holder.position.clone().add(new this.T.Vector3(0, 0.85, 0)).project(this.camera);
    return {
      x: ((vector.x + 1) / 2) * this.host.clientWidth,
      y: ((1 - vector.y) / 2) * this.host.clientHeight,
      visible: vector.z < 1 && Math.abs(vector.x) < 1.1 && Math.abs(vector.y) < 1.1,
    };
  }

  /* -------------------------------- Montaje -------------------------------- */

  private buildBoard(): void {
    const T = this.T;
    const size = this.layout.size;
    const table = new T.Mesh(new T.CylinderGeometry(size * 1.2, size * 1.2, 0.2, 48), new T.MeshStandardMaterial({ color: '#8d6e63', roughness: 0.8 }));
    table.position.y = -0.1;
    this.scene.add(table);
    const base = new T.Mesh(new T.BoxGeometry(size, BOARD_TOP, size), new T.MeshStandardMaterial({ color: '#cfe8d6', roughness: 0.7 }));
    base.position.y = BOARD_TOP / 2;
    this.scene.add(base);

    const inner = size - CORNER * 2;
    const center = new T.Mesh(new T.PlaneGeometry(inner - 0.02, inner - 0.02), new T.MeshStandardMaterial({ map: centerTexture(T), roughness: 0.8 }));
    center.rotation.x = -Math.PI / 2;
    center.position.y = BOARD_TOP + 0.002;
    this.scene.add(center);

    for (const layout of this.layout.cells) {
      const cell = this.state.cells[layout.index];
      const group = new T.Group();
      group.position.set(layout.center.x, BOARD_TOP + 0.004, layout.center.z);
      group.rotation.y = layout.angle;
      const texture = layout.corner ? cornerTexture(T, cell) : cellTexture(T, cell);

      if (!layout.corner) {
        this.cellTextures.set(layout.index, texture);
      }

      const plane = new T.Mesh(new T.PlaneGeometry(layout.width - 0.02, layout.depth - 0.02), new T.MeshStandardMaterial({ map: texture, roughness: 0.75 }));
      plane.rotation.x = -Math.PI / 2;
      group.add(plane);
      this.scene.add(group);
      this.cellGroups.set(layout.index, group);

      if (layout.corner) {
        continue;
      }

      // Parcela delante de la casilla: descampado de las que se compran o un monumento en las demas.
      const parcel = new T.Group();
      parcel.position.set(layout.parcel.x, BOARD_TOP, layout.parcel.z);
      parcel.rotation.y = layout.angle;
      this.scene.add(parcel);

      if (['property', 'station', 'utility'].includes(cell.kind)) {
        const lot = buildLot(T, this.kit, this.saleTexture);
        parcel.add(lot);
        this.parcels.set(layout.index, { group: parcel, lot, building: null, flag: null, ownerId: null, mortgaged: false, riseStart: 0, height: modelHeight(cell.model || ''), dust: [] });
      } else {
        parcel.add(buildFeature(T, this.kit, cell.kind));
      }
    }
  }

  private buildDice(): void {
    const T = this.T;
    const materials = FACE_VALUES.map((value) => new T.MeshStandardMaterial({ map: diceFaceTexture(T, value), roughness: 0.35 }));

    for (let index = 0; index < 2; index += 1) {
      const outer = new T.Group();
      const inner = new T.Mesh(new T.BoxGeometry(DICE_SIZE, DICE_SIZE, DICE_SIZE), materials);
      outer.add(inner);
      outer.visible = false;
      this.scene.add(outer);
      this.dice.push({ outer, inner });
    }
  }

  private addToken(view: EspTokenView): void {
    const T = this.T;
    const holder = new T.Group();
    holder.scale.setScalar(TOKEN_SCALE);
    const rig = new MiiRig(T, view.shirt);
    rig.enter(this.clock.getElapsedTime());
    holder.add(rig.root);
    this.scene.add(holder);
    const token: Token = { view, holder, rig, facing: 0, reaction: null, reactionUntil: 0 };
    this.tokens.set(view.playerId, token);
    const player = this.state.players.find((entry) => entry.playerId === view.playerId);
    const spot = this.layout.cells[player?.position || 0].center;
    holder.position.set(spot.x, BOARD_TOP, spot.z);

    void createFaceTexture(T, view.avatarUrl, view.name, this.proxyBase).then((texture) => {
      if (this.disposed) {
        texture.dispose();
        return;
      }

      rig.setFaceTexture(texture);
    });
  }

  /* ------------------------------ Estado nuevo ----------------------------- */

  /** Dueños, casas y quiebras: construye (con animacion) o derriba lo que haya cambiado. */
  sync(state: EspanoladaPublicState, initial = false): void {
    this.state = state;
    const now = this.clock.getElapsedTime();

    for (const cell of state.cells) {
      const parcel = this.parcels.get(cell.index);

      if (parcel && parcel.ownerId !== cell.ownerId) {
        this.setOwner(cell, parcel, initial ? -10 : now);
      } else if (parcel && cell.ownerId && parcel.mortgaged !== Boolean(cell.mortgaged)) {
        this.placeFlag(cell, parcel);
      }

      this.syncHouses(cell);
      // Marco de la casilla con el color de la camiseta del dueño (cambia en compras, tratos y quiebras).
      const texture = this.cellTextures.get(cell.index);

      if (texture) {
        setCellOwnerColor(texture, cell.ownerId ? this.tokens.get(cell.ownerId)?.view.shirt || null : null);
      }
    }

    for (const player of state.players) {
      const token = this.tokens.get(player.playerId);

      if (token) {
        token.holder.visible = !player.bankrupt;
      }
    }
  }

  private setOwner(cell: EspCell, parcel: Parcel, now: number): void {
    const T = this.T;
    parcel.ownerId = cell.ownerId;

    if (parcel.flag) {
      parcel.group.remove(parcel.flag);
      parcel.flag = null;
    }

    if (!cell.ownerId) {
      // Vuelve al banco: se derriba y vuelve el descampado.
      if (parcel.building) {
        parcel.group.remove(parcel.building);
        parcel.building = null;
      }

      if (!parcel.lot) {
        parcel.lot = buildLot(T, this.kit, this.saleTexture);
        parcel.group.add(parcel.lot);
      }

      return;
    }

    this.placeFlag(cell, parcel);

    if (!parcel.building) {
      parcel.building = buildModel(T, this.kit, cell.model || 'tienda');
      parcel.group.add(parcel.building);
      parcel.riseStart = now;
      parcel.building.position.y = now < 0 ? 0 : -parcel.height;

      if (now >= 0) {
        this.spawnDust(parcel);
        this.onConstruction(cell.index);
      }
    }
  }

  /** Bandera con el color de la camiseta del dueño (gris si esta hipotecada). */
  private placeFlag(cell: EspCell, parcel: Parcel): void {
    if (parcel.flag) {
      parcel.group.remove(parcel.flag);
    }

    parcel.mortgaged = Boolean(cell.mortgaged);
    const token = this.tokens.get(cell.ownerId || '');
    parcel.flag = buildFlag(this.T, this.kit, parcel.mortgaged ? '#7a7a7a' : token?.view.shirt || '#ffffff');
    parcel.flag.position.set(-0.4, 0, 0.5);
    parcel.group.add(parcel.flag);
  }

  /** Nube de polvo al construir. */
  private spawnDust(parcel: Parcel): void {
    const T = this.T;

    for (let index = 0; index < 8; index += 1) {
      const puff = new T.Mesh(new T.SphereGeometry(0.12, 10, 8), new T.MeshStandardMaterial({ color: '#d7c3a5', transparent: true, opacity: 0.8, depthWrite: false }));
      const angle = (index / 8) * Math.PI * 2;
      puff.position.set(Math.cos(angle) * 0.3, 0.1, Math.sin(angle) * 0.4);
      puff.userData['angle'] = angle;
      parcel.group.add(puff);
      parcel.dust.push(puff);
    }
  }

  private syncHouses(cell: EspCell): void {
    if (cell.kind !== 'property') {
      return;
    }

    const current = this.houseMarkers.get(cell.index);

    if ((current?.count || 0) === cell.houses) {
      return;
    }

    const group = this.cellGroups.get(cell.index)!;

    if (current) {
      group.remove(current.group);
    }

    if (!cell.houses) {
      this.houseMarkers.delete(cell.index);
      return;
    }

    // Sobre la franja de color (la parte de la casilla que mira hacia dentro).
    const markers = new this.T.Group();
    markers.position.set(0, 0.005, -CELL_DEPTH / 2 + CELL_DEPTH * 0.1);
    const hotel = cell.houses === 5;
    const count = hotel ? 1 : cell.houses;

    for (let index = 0; index < count; index += 1) {
      const house = buildHouseMarker(this.T, this.kit, hotel);
      house.position.x = (index - (count - 1) / 2) * 0.2;
      markers.add(house);
    }

    group.add(markers);
    this.houseMarkers.set(cell.index, { count: cell.houses, group: markers });
  }

  /* -------------------------------- Dibujo --------------------------------- */

  render(now: number): void {
    const delta = Math.min(0.05, this.clock.getDelta());
    const time = this.clock.getElapsedTime();
    const turn = this.state.turn;
    const active = turn ? this.tokens.get(turn.playerId) : undefined;
    let activeSide = 0;

    // Fichas: el del turno en el centro de su casilla; los demas apartados atras (repartidos si hay varios).
    const resting = new Map<number, string[]>();

    for (const player of this.state.players) {
      if (!player.bankrupt && player.playerId !== turn?.playerId) {
        resting.set(player.position, [...(resting.get(player.position) || []), player.playerId]);
      }
    }

    for (const player of this.state.players) {
      const token = this.tokens.get(player.playerId);

      if (!token || player.bankrupt) {
        continue;
      }

      const pose = this.tokenPose(player.playerId, player.position, now, resting);
      const holder = token.holder;
      holder.position.x += (pose.x - holder.position.x) * Math.min(1, delta * (pose.moving ? 30 : 8));
      holder.position.z += (pose.z - holder.position.z) * Math.min(1, delta * (pose.moving ? 30 : 8));
      holder.position.y = BOARD_TOP;
      token.facing += angleDiff(token.facing, pose.facing) * Math.min(1, delta * 10);
      holder.rotation.y = token.facing;
      const jumping = turn?.playerId === player.playerId && turn.rolledAt !== null && now - turn.rolledAt >= 0 && now - turn.rolledAt < 900;
      const reacting = token.reaction && time < token.reactionUntil && !pose.moving;
      token.rig.mood = pose.moving ? pose.kind : jumping ? 'happy' : reacting ? token.reaction! : 'idle';
      token.rig.update(time, delta, 'game');

      if (token === active) {
        activeSide = pose.side;
      }
    }

    this.updateParcels(time, delta);
    this.updateDice(now, active);
    this.updateCamera(delta, active, activeSide);
    this.renderer.render(this.scene, this.camera);
    this.updateOverlay(now);
  }

  /** Donde esta una ficha ahora y hacia donde mira (y si va andando o corriendo). */
  private tokenPose(
    playerId: string,
    position: number,
    now: number,
    resting: Map<number, string[]>,
  ): { x: number; z: number; facing: number; moving: boolean; kind: 'walk' | 'run'; side: number } {
    const move = this.state.turn?.move;
    const cells = this.layout.cells;

    if (move && move.playerId === playerId) {
      const steps = move.path.length - 1;
      const progress = (now - move.startsAt) / move.stepMs;
      const kind = move.kind === 'walk' || move.kind === 'back' ? 'walk' : 'run';

      if (progress < 0) {
        const from = cells[move.path[0]];
        return { x: from.center.x, z: from.center.z, facing: this.outwardFacing(from.index), moving: false, kind, side: from.side };
      }

      if (progress < steps) {
        const step = Math.floor(progress);
        const frac = progress - step;
        const from = cells[move.path[step]].center;
        const to = cells[move.path[step + 1]].center;
        const x = from.x + (to.x - from.x) * frac;
        const z = from.z + (to.z - from.z) * frac;
        const side = cells[move.path[frac > 0.5 ? step + 1 : step]].side;
        return { x, z, facing: Math.atan2(to.x - from.x, to.z - from.z), moving: true, kind, side };
      }
    }

    const turn = this.state.turn;
    const active = turn?.playerId === playerId;
    const turnPosition = turn ? this.state.players.find((player) => player.playerId === turn.playerId)?.position : undefined;
    const here = resting.get(position) || [playerId];
    const spot = tokenSpot(this.layout, position, Math.max(0, here.indexOf(playerId)), here.length, active, turnPosition === position);
    return { x: spot.x, z: spot.z, facing: this.outwardFacing(position), moving: false, kind: 'walk', side: cells[position].side };
  }

  /** Mirando hacia fuera del tablero (hacia la camara). */
  private outwardFacing(index: number): number {
    const inward = this.layout.cells[index].inward;
    return Math.atan2(-inward.x, -inward.z);
  }

  private updateParcels(time: number, delta: number): void {
    for (const parcel of this.parcels.values()) {
      if (parcel.building && parcel.riseStart >= 0) {
        // Sale del suelo y, a la vez, se hunde el descampado.
        const rise = easeOut((time - parcel.riseStart) / 1.3);
        parcel.building.position.y = -parcel.height * (1 - rise);

        if (parcel.lot) {
          parcel.lot.position.y = -0.4 * rise;

          if (rise >= 1) {
            parcel.group.remove(parcel.lot);
            parcel.lot = null;
          }
        }
      } else if (parcel.building && parcel.lot) {
        parcel.group.remove(parcel.lot);
        parcel.lot = null;
      }

      parcel.dust = parcel.dust.filter((puff) => {
        const material = puff.material as ThreeModule.MeshStandardMaterial;
        material.opacity -= delta * 0.7;
        puff.scale.multiplyScalar(1 + delta * 1.4);
        const angle = puff.userData['angle'] as number;
        puff.position.x += Math.cos(angle) * delta * 0.4;
        puff.position.z += Math.sin(angle) * delta * 0.4;
        puff.position.y += delta * 0.25;

        if (material.opacity <= 0) {
          parcel.group.remove(puff);
          puff.geometry.dispose();
          material.dispose();
          return false;
        }

        return true;
      });
    }
  }

  /**
   * Dados sobre la cabeza del jugador del turno: girando mientras espera, saltan y botan al tirar y se quedan con
   * su resultado de cara a la camara.
   */
  private updateDice(now: number, active: Token | undefined): void {
    const turn = this.state.turn;
    const waiting = turn?.stage === 'roll';
    const t = turn?.rolledAt ? (now - turn.rolledAt) / 1000 : -1;
    const showRoll = turn?.dice && t >= 0 && t < DICE_VISIBLE_S;
    const visible = Boolean(active && turn && (waiting || showRoll));

    for (const die of this.dice) {
      die.outer.visible = visible;
    }

    this.overlay.visible = false;

    if (!visible || !active || !turn) {
      return;
    }

    const head = active.holder.position;
    // A los lados del jugador, segun mira la camara.
    const right = new this.T.Vector3().subVectors(this.camera.position, head).setY(0).normalize();
    const sideways = new this.T.Vector3(right.z, 0, -right.x);
    const baseY = BOARD_TOP + 1.05;

    this.dice.forEach((die, index) => {
      const offset = (index === 0 ? -1 : 1) * 0.22;
      let y = baseY;

      if (waiting) {
        y += Math.sin(now / 300 + index) * 0.05;
        die.inner.rotation.x += 0.03 + index * 0.01;
        die.inner.rotation.y += 0.04;
      } else if (t < DICE_SETTLE_S) {
        // Salto y dos botes; despues siguen rodando en el sitio, cada vez mas despacio, hasta ensenar la cara.
        const bounce = Math.min(1, t / DICE_BOUNCE_S);
        y += bounce < 1 ? (bounce < 0.62 ? Math.sin((bounce / 0.62) * Math.PI) * 1.2 : Math.sin(((bounce - 0.62) / 0.38) * Math.PI) * 0.22) : 0;
        const spin = 1 - (t / DICE_SETTLE_S) * 0.85;
        die.inner.rotation.x += 0.45 * spin;
        die.inner.rotation.y += 0.38 * spin;
      } else {
        const [rx, ry, rz] = FACE_ROTATION[turn.dice![index]];
        const target = new this.T.Quaternion().setFromEuler(new this.T.Euler(rx, ry, rz));
        die.inner.quaternion.slerp(target, 0.25);
      }

      die.outer.position.set(head.x + sideways.x * offset, y, head.z + sideways.z * offset);
      // La cara que se ve (+z de dentro) mira a la camara.
      die.outer.lookAt(this.camera.position);
    });

    if (showRoll && t >= DICE_SETTLE_S) {
      this.overlay.visible = true;
      this.overlay.values = turn.dice!;
      this.overlay.t = t;
      this.overlay.seq = turn.rollSeq;
    }
  }

  /** Detras de la ficha del turno, desde fuera del tablero; gira con suavidad al doblar las esquinas. */
  private updateCamera(delta: number, active: Token | undefined, side: number): void {
    const camera = this.camera;
    const finished = !active || this.state.winnerId;
    const target = new this.T.Vector3();
    let angle: number;
    let distance: number;
    let height: number;

    if (finished) {
      angle = this.cameraAngle + delta * 0.15;
      distance = this.layout.size * 0.85;
      height = this.layout.size * 0.75;
    } else {
      target.set(active.holder.position.x, BOARD_TOP + 0.6, active.holder.position.z);
      angle = this.cameraAngle + angleDiff(this.cameraAngle, sideCameraAngle(side));
      distance = 5.6;
      height = 4.2;
    }

    this.cameraAngle += angleDiff(this.cameraAngle, angle) * Math.min(1, delta * 2.4);
    this.cameraTarget.lerp(target, Math.min(1, delta * 4));
    const wanted = new this.T.Vector3(
      this.cameraTarget.x + Math.cos(this.cameraAngle) * distance,
      this.cameraTarget.y + height,
      this.cameraTarget.z + Math.sin(this.cameraAngle) * distance,
    );
    this.cameraPosition.lerp(wanted, Math.min(1, delta * 4));
    camera.position.copy(this.cameraPosition);
    camera.lookAt(this.cameraTarget);
  }

  private updateOverlay(now: number): void {
    if (!this.overlay.visible) {
      return;
    }

    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    const project = (object: ThreeModule.Object3D) => {
      const vector = object.position.clone().add(new this.T.Vector3(0, 0.32, 0)).project(this.camera);
      return { x: ((vector.x + 1) / 2) * width, y: ((1 - vector.y) / 2) * height };
    };
    this.overlay.a = project(this.dice[0].outer);
    this.overlay.b = project(this.dice[1].outer);
    void now;
  }

  private resize(): void {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
}
