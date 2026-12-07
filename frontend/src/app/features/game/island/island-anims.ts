import type * as ThreeModule from 'three';
import { IslTurn } from '../../../core/services/socket.service';
import { MiiMood, MiiParts } from '../../../shared/components/mii-stage/mii-rig';
import { DieLook, SPECIAL_DICE, faceTexture } from './island-dice';
import { terrainHeight } from './island-terrain';

/*
 * Animaciones de la partida que necesitan algo mas que mover fichas: el mono ladron y el iman. Van con el reloj del
 * servidor (turn.anim.at) y con los mismos tiempos que el servidor (ISL_MONKEY_MS, ISL_MAGNET_*).
 *
 * Mono: se sube a la espalda del rival y le quita el dado (el rival manotea como loco), corre por el camino hasta el
 * del turno, se sienta delante, levanta el dado con los dos brazos y se lo da.
 * Iman: el del turno estira los brazos con el iman, vibra cada vez mas y el rival llega volando (el vuelo es un
 * movimiento normal del servidor, tipo 'magnet'); al llegar se queda mareado.
 */

type Three = typeof ThreeModule;
type V3 = ThreeModule.Vector3;

/** Donde esta cada jugador (su muñeco) y hacia donde mira. */
export interface AnimActor {
  id: string;
  position: V3;
  facing: number;
  /** Casilla en la que esta. */
  tile: number;
}

/** Lo que la animacion le pide a cada muñeco este fotograma. */
export interface ActorOverride {
  mood?: MiiMood;
  override?: (parts: MiiParts) => void;
  facing?: number;
}

export interface AnimFrame {
  overrides: Map<string, ActorOverride>;
  /** Camara de la animacion (o null: la normal). */
  camera: { target: V3; position: V3 } | null;
}

/** Tiempos del mono (ms desde turn.anim.at). */
const M = { appear: 600, steal: 1500, hopOff: 1900, run: 4900, sit: 5400, raise: 6100, give: 6700, leave: 7100, end: 7600 };
/** Tiempos del iman (ms). */
const G = { raise: 600, pull: 2200, fly: 3600, end: 5400 };

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const phase = (t: number, from: number, to: number) => clamp01((t - from) / (to - from));
const smooth = (value: number) => value * value * (3 - 2 * value);
const forwardOf = (heading: number, T: Three) => new T.Vector3(Math.sin(heading), 0, Math.cos(heading));
const headingTo = (from: V3, to: V3) => Math.atan2(to.x - from.x, to.z - from.z);

/** Punto a una distancia a lo largo de una linea de puntos (y su direccion). */
function alongPolyline(points: V3[], distance: number): { point: V3; heading: number } {
  let left = distance;

  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    const length = from.distanceTo(to);

    if (left <= length || index === points.length - 2) {
      const u = length > 0 ? Math.min(1, left / length) : 1;
      return { point: from.clone().lerp(to, u), heading: headingTo(from, to) };
    }

    left -= length;
  }

  return { point: points[0].clone(), heading: 0 };
}

function polylineLength(points: V3[]): number {
  return points.reduce((sum, point, index) => (index ? sum + point.distanceTo(points[index - 1]) : 0), 0);
}

export class IslandAnims {
  private readonly monkey: ThreeModule.Group;
  private readonly monkeyParts: { body: ThreeModule.Group; armLeft: ThreeModule.Group; armRight: ThreeModule.Group; legLeft: ThreeModule.Group; legRight: ThreeModule.Group; tail: ThreeModule.Mesh };
  private readonly die: ThreeModule.Mesh;
  private dieLook: DieLook | null = null;
  private readonly magnet: ThreeModule.Group;
  private readonly magnetWaves: ThreeModule.Mesh[] = [];

  constructor(
    private readonly T: Three,
    scene: ThreeModule.Scene,
  ) {
    const fur = new T.MeshStandardMaterial({ color: '#7b4a26', roughness: 0.9 });
    const skin = new T.MeshStandardMaterial({ color: '#e9c39b', roughness: 0.8 });
    const dark = new T.MeshStandardMaterial({ color: '#1b1b1b', roughness: 0.4 });

    // Mono: cuerpo, cabeza con hocico y orejas, brazos y patas largos y la cola enroscada (mirando hacia +z).
    this.monkey = new T.Group();
    const body = new T.Group();
    body.position.y = 0.42;
    this.monkey.add(body);
    const torso = new T.Mesh(new T.SphereGeometry(0.2, 14, 10), fur);
    torso.scale.set(1, 1.2, 0.85);
    body.add(torso);
    const belly = new T.Mesh(new T.SphereGeometry(0.14, 12, 8), skin);
    belly.scale.set(1, 1.2, 0.5);
    belly.position.set(0, -0.02, 0.12);
    body.add(belly);
    const head = new T.Group();
    head.position.y = 0.32;
    body.add(head);
    head.add(new T.Mesh(new T.SphereGeometry(0.18, 14, 10), fur));
    const muzzle = new T.Mesh(new T.SphereGeometry(0.11, 12, 8), skin);
    muzzle.scale.set(1.2, 0.85, 0.8);
    muzzle.position.set(0, -0.04, 0.12);
    head.add(muzzle);

    for (const side of [-1, 1]) {
      const eye = new T.Mesh(new T.SphereGeometry(0.03, 8, 6), dark);
      eye.position.set(side * 0.065, 0.04, 0.16);
      head.add(eye);
      const ear = new T.Mesh(new T.SphereGeometry(0.07, 10, 8), skin);
      ear.scale.set(1, 1, 0.4);
      ear.position.set(side * 0.18, 0.02, 0);
      head.add(ear);
    }

    const limb = (x: number, y: number, length: number, parent: ThreeModule.Group) => {
      const pivot = new T.Group();
      pivot.position.set(x, y, 0);
      const mesh = new T.Mesh(new T.CapsuleGeometry(0.045, length, 4, 8), fur);
      mesh.position.y = -length / 2;
      pivot.add(mesh);
      const hand = new T.Mesh(new T.SphereGeometry(0.05, 8, 6), skin);
      hand.position.y = -length - 0.03;
      pivot.add(hand);
      parent.add(pivot);
      return pivot;
    };
    const armLeft = limb(0.19, 0.12, 0.3, body);
    const armRight = limb(-0.19, 0.12, 0.3, body);
    const legLeft = limb(0.1, -0.2, 0.2, body);
    const legRight = limb(-0.1, -0.2, 0.2, body);
    const tail = new T.Mesh(new T.TorusGeometry(0.16, 0.03, 6, 16, Math.PI * 1.5), fur);
    tail.position.set(0, -0.1, -0.28);
    tail.rotation.y = Math.PI / 2;
    body.add(tail);
    this.monkey.traverse((object) => (object.castShadow = true));
    this.monkey.visible = false;
    scene.add(this.monkey);
    this.monkeyParts = { body, armLeft, armRight, legLeft, legRight, tail };

    // El dado que roba (con el color del dado especial).
    this.die = new T.Mesh(new T.BoxGeometry(0.22, 0.22, 0.22), new T.MeshStandardMaterial({ color: '#ffffff' }));
    this.die.visible = false;
    scene.add(this.die);

    // Iman: herradura gruesa (perfil en U extruido con los bordes redondeados), roja con una franja blanca y los polos
    // plateados. Las puntas miran hacia +z.
    this.magnet = new T.Group();
    const red = new T.MeshStandardMaterial({ color: '#e53935', roughness: 0.35, metalness: 0.15, emissive: '#ff1744', emissiveIntensity: 0 });
    const white = new T.MeshStandardMaterial({ color: '#f5f5f5', roughness: 0.4 });
    const silver = new T.MeshStandardMaterial({ color: '#e3e9ee', metalness: 0.85, roughness: 0.22 });
    const outer = 0.26;
    const inner = 0.12;
    const legLength = 0.26;
    const tipLength = 0.11;
    const depth = 0.16;
    const extrude = (shape: ThreeModule.Shape, material: ThreeModule.Material) => {
      const geometry = new T.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.02, bevelSegments: 3, curveSegments: 24 });
      // Centrado en grosor y con las patas (eje +y de la figura) hacia +z.
      geometry.translate(0, 0, -depth / 2);
      geometry.rotateX(Math.PI / 2);
      const mesh = new T.Mesh(geometry, material);
      mesh.castShadow = true;
      this.magnet.add(mesh);
      return mesh;
    };
    const arc = new T.Shape();
    arc.moveTo(-outer, 0);
    arc.absarc(0, 0, outer, Math.PI, Math.PI * 2, false);
    arc.lineTo(inner, 0);
    arc.absarc(0, 0, inner, 0, -Math.PI, true);
    arc.lineTo(-outer, 0);
    extrude(arc, red);
    const box = (x0: number, y0: number, x1: number, y1: number) => {
      const shape = new T.Shape();
      shape.moveTo(x0, y0);
      shape.lineTo(x1, y0);
      shape.lineTo(x1, y1);
      shape.lineTo(x0, y1);
      shape.lineTo(x0, y0);
      return shape;
    };

    for (const side of [-1, 1]) {
      const [x0, x1] = side < 0 ? [-outer, -inner] : [inner, outer];
      extrude(box(x0, 0, x1, legLength * 0.55), red);
      extrude(box(x0, legLength * 0.55, x1, legLength * 0.75), white);
      extrude(box(x0, legLength * 0.75, x1, legLength), red);
      extrude(box(x0, legLength + 0.012, x1, legLength + tipLength), silver);
    }

    this.magnet.visible = false;
    scene.add(this.magnet);
    // Ondas del campo magnetico: anillos que van del rival hacia el iman (se ve que lo esta atrayendo).
    for (let index = 0; index < 5; index += 1) {
      const wave = new T.Mesh(
        new T.TorusGeometry(0.3, 0.018, 6, 40),
        new T.MeshBasicMaterial({ color: '#8fe3ff', transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending }),
      );
      wave.visible = false;
      scene.add(wave);
      this.magnetWaves.push(wave);
    }
  }

  /**
   * Un fotograma: coloca el mono / el iman y dice que tiene que hacer cada muñeco y donde va la camara.
   * `route` da los puntos del camino entre dos casillas (para que el mono corra por el).
   */
  update(now: number, turn: IslTurn | null, actor: (playerId: string) => AnimActor | null, route: (from: number, to: number) => V3[], magnetFrom: V3 | null): AnimFrame {
    const frame: AnimFrame = { overrides: new Map(), camera: null };
    const anim = turn?.anim;
    const t = anim ? now - anim.at : -1;
    this.monkey.visible = false;
    this.die.visible = false;
    this.magnet.visible = false;
    this.magnetWaves.forEach((wave) => (wave.visible = false));

    if (!anim || t < 0) {
      return frame;
    }

    const player = actor(anim.playerId);
    const target = actor(anim.targetId);

    if (!player || !target) {
      return frame;
    }

    if (anim.kind === 'monkey' && t < M.end) {
      this.monkeyFrame(t, anim.die ? SPECIAL_DICE[anim.die] : null, player, target, route, frame);
    } else if (anim.kind === 'magnet' && t < G.end) {
      this.magnetFrame(t, player, anim.targetId, target, magnetFrom, frame);
    }

    return frame;
  }

  /* ---------------------------------- Mono ---------------------------------- */

  private monkeyFrame(t: number, look: DieLook | null, player: AnimActor, victim: AnimActor, route: (from: number, to: number) => V3[], frame: AnimFrame): void {
    const T = this.T;
    const parts = this.monkeyParts;
    const victimBack = forwardOf(victim.facing, T).multiplyScalar(-1);
    const onBack = victim.position.clone().addScaledVector(victimBack, 0.2).add(new T.Vector3(0, 0.36, 0));
    const landed = victim.position.clone().addScaledVector(victimBack, 0.75);
    landed.y = Math.max(terrainHeight(landed.x, landed.z) + 0.02, victim.position.y - 0.3);
    // Carrera: por el camino entre las dos casillas, de detras del rival a delante del del turno.
    const path = route(victim.tile, player.tile);
    const points = [landed, ...path.slice(1, -1), player.position.clone()];
    const total = polylineLength(points);
    const stopShort = Math.min(0.7, total * 0.5);
    const runU = smooth(phase(t, M.hopOff, M.run));
    const running = alongPolyline(points, (total - stopShort) * runU);
    const seat = alongPolyline(points, Math.max(0, total - stopShort)).point;
    const toPlayer = headingTo(seat, player.position);
    let position: V3;
    let heading: number;
    let scale = 0.62;
    this.resetMonkey();

    if (t < M.steal) {
      // Aparece por detras colgado de la espalda y le mete la mano.
      position = onBack;
      heading = victim.facing;
      scale *= smooth(phase(t, 0, M.appear));
      parts.armLeft.rotation.x = -1.4;
      parts.armRight.rotation.x = t > M.appear ? -1.6 - Math.sin(t / 60) * 0.4 : -1.4;
      parts.legLeft.rotation.x = -0.9;
      parts.legRight.rotation.x = -0.9;
    } else if (t < M.hopOff) {
      // Salta al suelo con el dado.
      const u = phase(t, M.steal, M.hopOff);
      position = onBack.clone().lerp(landed, u).add(new T.Vector3(0, Math.sin(u * Math.PI) * 0.5, 0));
      heading = victim.facing + Math.PI * u;
      parts.armRight.rotation.x = -2.6;
      parts.armLeft.rotation.x = -0.6;
    } else if (t < M.run) {
      // Corre (a saltitos) por el camino hasta el del turno.
      position = running.point.clone();
      position.y = Math.max(position.y, terrainHeight(position.x, position.z) + 0.02) + Math.abs(Math.sin(t / 70)) * 0.12;
      heading = running.heading;
      parts.body.rotation.x = 0.35;
      parts.armRight.rotation.x = -2.8;
      parts.armLeft.rotation.x = Math.sin(t / 70) * 0.9;
      parts.legLeft.rotation.x = Math.sin(t / 70) * 1;
      parts.legRight.rotation.x = -Math.sin(t / 70) * 1;
    } else {
      // Sentado delante: levanta el dado con los dos brazos, se lo da y se despide.
      position = seat.clone();
      heading = toPlayer;
      parts.body.position.y = 0.3;
      parts.legLeft.rotation.x = -1.4;
      parts.legRight.rotation.x = -1.4;
      const raise = smooth(phase(t, M.sit, M.raise)) * (1 - smooth(phase(t, M.raise, M.give)));
      const give = smooth(phase(t, M.raise, M.give));
      parts.armLeft.rotation.x = -0.5 - raise * 2.6 - give * 1.1 * (1 - phase(t, M.give, M.leave));
      parts.armRight.rotation.x = parts.armLeft.rotation.x;

      if (t > M.give) {
        // Se despide moviendo un brazo y se va de un salto.
        parts.armRight.rotation.x = -2.8;
        parts.armRight.rotation.z = Math.sin(t / 80) * 0.5;
        const away = phase(t, M.leave, M.end);
        position.add(new T.Vector3(0, Math.sin(away * Math.PI) * 0.6, 0)).addScaledVector(forwardOf(toPlayer, T), -away * 1.2);
        scale *= 1 - smooth(away);
      }
    }

    parts.tail.rotation.z = Math.sin(t / 200) * 0.3;
    this.monkey.visible = scale > 0.01;
    this.monkey.position.copy(position);
    this.monkey.rotation.y = heading;
    this.monkey.scale.setScalar(Math.max(0.001, scale));

    // El dado: en la mano del mono desde que lo roba; luego por encima de su cabeza y a las manos del jugador.
    if (look && this.dieLook !== look) {
      this.dieLook = look;
      const materials = [0, 1, 2, 3, 4, 5].map((index) => new T.MeshStandardMaterial({ map: faceTexture(T, look, look.faces[index]), roughness: 0.35 }));
      (this.die.material as ThreeModule.Material | ThreeModule.Material[]) = materials;
    }

    const monkeyHand = this.monkey.position.clone().add(new T.Vector3(0, 0.62 * (scale / 0.62) + 0.15, 0));
    const playerHands = player.position.clone().addScaledVector(forwardOf(headingTo(player.position, seat), T), 0.3).add(new T.Vector3(0, 0.5, 0));

    if (t > 1100 && t < M.end) {
      this.die.visible = true;
      const handOff = phase(t, M.raise, M.give);
      const above = t < M.sit ? monkeyHand : this.monkey.position.clone().add(new T.Vector3(0, 0.5 + smooth(phase(t, M.sit, M.raise)) * 0.45, 0));
      this.die.position.copy(t < M.raise ? above : above.lerp(playerHands, smooth(handOff)));

      if (t > M.give) {
        // El jugador lo levanta contento.
        this.die.position.copy(playerHands).add(new T.Vector3(0, smooth(phase(t, M.give, M.leave)) * 0.55, 0));
      }

      this.die.rotation.set(t / 300, t / 250, 0);
      this.die.scale.setScalar(t < M.steal ? 0.7 : 1);
    }

    // El rival: manotea como loco mientras se lo quitan.
    if (t > M.appear && t < M.run) {
      const flail = t < M.hopOff + 800 ? 1 : 1 - phase(t, M.hopOff + 800, M.hopOff + 1300);
      frame.overrides.set(victim.id, {
        mood: 'idle',
        override: (rig: MiiParts) => {
          rig.armLeft.rotation.set(Math.sin(t / 45) * 1.2 * flail, 0, -(1.2 + Math.sin(t / 55) * 1.2) * flail);
          rig.armRight.rotation.set(Math.cos(t / 50) * 1.2 * flail, 0, (1.2 + Math.cos(t / 60) * 1.2) * flail);
          rig.body.rotation.y = Math.sin(t / 70) * 0.5 * flail;
          rig.head.rotation.z = Math.sin(t / 65) * 0.3 * flail;
        },
      });
    }

    // El del turno: mira al mono cuando llega, estira los brazos y coge el dado.
    if (t > M.run - 500) {
      const catchUp = smooth(phase(t, M.raise - 200, M.give));
      const lift = smooth(phase(t, M.give, M.leave));
      frame.overrides.set(player.id, {
        facing: headingTo(player.position, seat),
        mood: t > M.leave ? 'happy' : 'idle',
        override:
          t < M.leave
            ? (rig: MiiParts) => {
                rig.armLeft.rotation.set(-1.4 * catchUp - lift * 1.4, 0, -0.2);
                rig.armRight.rotation.set(-1.4 * catchUp - lift * 1.4, 0, 0.2);
              }
            : undefined,
      });
    }

    // Camara: en el rival mientras le roban, siguiendo al mono mientras corre y en el del turno al darle el dado.
    if (t < M.hopOff + 300) {
      frame.camera = this.sideShot(victim.position, victim.facing, 4.6);
    } else if (t < M.run) {
      const chase = this.monkey.position.clone();
      frame.camera = { target: chase.clone().add(new T.Vector3(0, 0.4, 0)), position: chase.clone().addScaledVector(forwardOf(heading, T), -5).add(new T.Vector3(0, 3, 0)) };
    } else {
      frame.camera = this.sideShot(player.position.clone().lerp(seat, 0.5), toPlayer, 4.4);
    }
  }

  private resetMonkey(): void {
    const parts = this.monkeyParts;
    parts.body.position.y = 0.42;
    parts.body.rotation.set(0, 0, 0);
    [parts.armLeft, parts.armRight, parts.legLeft, parts.legRight].forEach((part) => part.rotation.set(0, 0, 0));
  }

  /* ---------------------------------- Iman ---------------------------------- */

  private magnetFrame(t: number, player: AnimActor, targetId: string, target: AnimActor, magnetFrom: V3 | null, frame: AnimFrame): void {
    const T = this.T;
    const from = magnetFrom || target.position;
    const toTarget = from.distanceTo(player.position) > 0.3 ? headingTo(player.position, from) : player.facing;
    const forward = forwardOf(toTarget, T);
    const appear = smooth(phase(t, 0, G.raise)) * (1 - smooth(phase(t, G.end - 500, G.end)));
    const shake = t > G.raise && t < G.fly ? phase(t, G.raise, G.pull) * 0.06 : 0;
    const hands = player.position.clone().addScaledVector(forward, 0.42).add(new T.Vector3(0, 0.46, 0));
    this.magnet.visible = appear > 0.01;
    this.magnet.position.copy(hands).add(new T.Vector3(Math.sin(t / 17) * shake, Math.cos(t / 13) * shake, Math.sin(t / 11) * shake));
    this.magnet.rotation.set(0, toTarget, Math.sin(t / 15) * shake * 3);
    this.magnet.scale.setScalar(Math.max(0.001, appear) * 1.1);
    const red = (this.magnet.children[0] as ThreeModule.Mesh).material as ThreeModule.MeshStandardMaterial;
    red.emissiveIntensity = t > G.raise && t < G.fly ? 0.15 + Math.abs(Math.sin(t / 60)) * phase(t, G.raise, G.pull) * 0.6 : 0;

    // Ondas: salen de donde esta el rival y se van cerrando hasta las puntas del iman, cada vez mas seguidas.
    const pulling = t > G.raise && t < G.fly;
    const strength = phase(t, G.raise, G.raise + 500) * (1 - phase(t, G.fly - 300, G.fly));
    const reach = Math.min(3.2, Math.max(1, from.distanceTo(player.position) - 0.5));
    const tips = this.magnet.position.clone().addScaledVector(forward, 0.42);
    this.magnetWaves.forEach((wave, index) => {
      wave.visible = pulling;

      if (!pulling) {
        return;
      }

      const cycle = ((t - G.raise) / (t < G.pull ? 900 : 600) + index / this.magnetWaves.length) % 1;
      wave.position.copy(tips).addScaledVector(forward, (1 - cycle) * reach);
      wave.rotation.set(0, toTarget, 0);
      wave.scale.setScalar(0.45 + (1 - cycle) * 1.6);
      (wave.material as ThreeModule.MeshBasicMaterial).opacity = Math.sin(cycle * Math.PI) * 0.75 * strength;
    });

    // El del turno: brazos estirados hacia delante con el iman (tiembla un poco mientras vibra).
    frame.overrides.set(player.id, {
      facing: toTarget,
      override: (rig: MiiParts) => {
        rig.armLeft.rotation.set(-1.5 * appear, 0, -0.15);
        rig.armRight.rotation.set(-1.5 * appear, 0, 0.15);
        rig.body.rotation.z = Math.sin(t / 20) * shake * 1.5;
      },
    });

    // El rival: al llegar, mareado.
    if (t > G.fly) {
      frame.overrides.set(targetId, { mood: 'dizzy' });
    }

    // Camara: detras del del turno, mirando hacia donde viene el rival.
    const behind = player.position.clone().addScaledVector(forward, -5.5).add(new T.Vector3(0, 3, 0));
    behind.y = Math.max(behind.y, terrainHeight(behind.x, behind.z) + 1.5);
    frame.camera = { target: player.position.clone().addScaledVector(forward, 1.5).add(new T.Vector3(0, 0.8, 0)), position: behind };
  }

  /** Plano de lado (por donde el terreno es mas bajo) de alguien. */
  private sideShot(at: V3, heading: number, distance: number): { target: V3; position: V3 } {
    const T = this.T;
    const right = new T.Vector3(-Math.cos(heading), 0, Math.sin(heading));
    const low = (side: number) => terrainHeight(at.x + right.x * side * 5, at.z + right.z * side * 5);
    const side = low(1) <= low(-1) ? 1 : -1;
    const position = at.clone().addScaledVector(right, side * distance).addScaledVector(forwardOf(heading, T), distance * 0.35).add(new T.Vector3(0, distance * 0.55, 0));
    position.y = Math.max(position.y, terrainHeight(position.x, position.z) + 1.5);
    return { target: at.clone().add(new T.Vector3(0, 0.6, 0)), position };
  }
}
