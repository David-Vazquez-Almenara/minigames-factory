import type * as ThreeModule from 'three';
import { MiiParts } from '../../../shared/components/mii-stage/mii-rig';
import { diceFaceTexture } from '../espanolada/espanolada-textures';
import { BotFrame, Burst, Demo, EventDemos, LiveSetup, PlaySound, Puffs, Ripple, Route, Three, V3, angleDiff, demoKit, easeOut, phase, seeded, smooth, spring } from './island-events';
import { terrainHeight } from './island-terrain';
import { TileSlot, tileSlots } from './island-tiles';

/*
 * Animaciones de las casillas que se reparten al azar por el mapa en cada partida (ola a favor, resaca, remolino,
 * atajo, botella, mal de ojo, duelo, 1 contra todos, cangrejo y chiringuito).
 *
 * Ya revisadas (el modo de prueba de /dev/isla se ha quitado); falta usarlas en la partida. Cada una es una funcion
 * del tiempo con sus sonidos y su plano de camara, con un bot que hace de jugador (y otros de rivales cuando hacen falta).
 * `placeTileDemos` era solo para la prueba (pone una de cada tipo en un sitio al azar).
 */

export type TileDemoName = 'forward' | 'back' | 'whirl' | 'shortcut' | 'lucky' | 'unlucky' | 'duel' | 'versus' | 'swap' | 'bar';

export const TILE_DEMOS: Array<{ key: TileDemoName; label: string }> = [
  { key: 'forward', label: 'Ola a favor' },
  { key: 'back', label: 'Resaca' },
  { key: 'whirl', label: 'Remolino' },
  { key: 'shortcut', label: 'Atajo' },
  { key: 'lucky', label: 'Botella' },
  { key: 'unlucky', label: 'Mal de ojo' },
  { key: 'duel', label: 'Duelo' },
  { key: 'versus', label: '1 contra todos' },
  { key: 'swap', label: 'Cangrejo' },
  { key: 'bar', label: 'Chiringuito' },
];

/** Casillas que se mueve el jugador en cada demostracion (en la partida: +4..6, −4, −5..8 y +8). */
const MOVES: Partial<Record<TileDemoName, number>> = { forward: 5, back: -4, whirl: -6, shortcut: 8, unlucky: -5 };
/** El rival del cangrejo espera esta cantidad de casillas mas adelante. */
const SWAP_DISTANCE = 7;
/** Llegada a la casilla (andando desde la anterior) y momento en que se activa. */
const T_ARRIVE = 1.3;
const T_ACT = 1.5;

const easeInOut = (value: number) => (value < 0.5 ? 2 * value * value : 1 - Math.pow(-2 * value + 2, 2) / 2);

/**
 * Una casilla de cada tipo en un sitio al azar del camino principal: lejos de los desafios fijos, separadas entre si y
 * con sitio para moverse hacia delante o hacia atras lo que haga falta.
 */
export function placeTileDemos(random: () => number = Math.random): Map<TileDemoName, TileSlot> {
  const main = tileSlots().filter((slot) => slot.route === 'main');
  const last = main.length - 1;
  const blocked = new Set<number>();
  main.forEach((slot) => slot.challenge && [-1, 0, 1].forEach((offset) => blocked.add(slot.number + offset)));
  const placed = new Map<TileDemoName, TileSlot>();
  const taken: number[] = [];

  for (const { key } of TILE_DEMOS) {
    const move = key === 'swap' ? SWAP_DISTANCE : (MOVES[key] ?? 0);
    const fits = (spacing: number) =>
      main.filter((slot) => {
        const to = slot.number + move;
        return (
          slot.number >= 3 &&
          slot.number <= last - 2 &&
          !blocked.has(slot.number) &&
          to >= 1 &&
          to <= last - 1 &&
          !main[to].challenge &&
          !taken.includes(to) &&
          taken.every((other) => Math.abs(other - slot.number) >= spacing)
        );
      });
    const options = [4, 3, 2, 1].map(fits).find((list) => list.length) ?? [];
    const slot = options[Math.floor(random() * options.length)];

    if (slot) {
      placed.set(key, slot);
      taken.push(slot.number);
    }
  }

  return placed;
}

/** Camara de lado que sigue a alguien (del lado donde el terreno es mas bajo, para que no la tape la colina). */
class Follow {
  private side: V3 | null = null;

  constructor(private readonly T: Three) {}

  shot(at: V3, heading: number, distance = 6.5, height = 3.2): { target: V3; camera: V3 } {
    const T = this.T;
    const right = new T.Vector3(-Math.cos(heading), 0, Math.sin(heading));
    const low = (direction: V3) => terrainHeight(at.x + direction.x * 6, at.z + direction.z * 6);
    const left = right.clone().negate();
    const best = low(right) < low(left) ? right : left;

    // Solo cambia de lado si el otro es claramente mejor (para que no de bandazos).
    if (!this.side || low(best) < low(this.side) - 1) {
      this.side = best;
    }

    const target = at.clone().add(new T.Vector3(0, 0.7, 0));
    const back = new T.Vector3(Math.sin(heading), 0, Math.cos(heading)).multiplyScalar(-distance * 0.3);
    return { target, camera: target.clone().addScaledVector(this.side, distance).add(back).add(new T.Vector3(0, height, 0)) };
  }
}

/** Textura de texto (Zzz, mensajes). */
function textTexture(T: Three, text: string, color: string, size = 128, font = 'system-ui'): ThreeModule.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!;
  context.font = `900 ${size * 0.62}px ${font}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineWidth = size * 0.06;
  context.strokeStyle = 'rgba(30, 30, 60, 0.75)';
  context.strokeText(text, size / 2, size / 2);
  context.fillStyle = color;
  context.fillText(text, size / 2, size / 2);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

/** Textura de rayas (sombrilla, tumbona). */
function stripes(T: Three, colors: string[], count: number): ThreeModule.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 16;
  const context = canvas.getContext('2d')!;

  for (let index = 0; index < count; index += 1) {
    context.fillStyle = colors[index % colors.length];
    context.fillRect((index * 256) / count, 0, 256 / count + 1, 16);
  }

  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

/**
 * En la partida (`live`): `placement` lleva solo la casilla donde pasa; el recorrido (`live.path`) y los jugadores
 * (`live.cast`) los manda el servidor y la animacion empieza ya en la casilla (sin llegar andando).
 */
export function buildTileDemos(
  T: Three,
  scene: ThreeModule.Scene,
  placement: Map<TileDemoName, TileSlot>,
  play: PlaySound | null = null,
  live: LiveSetup | null = null,
): EventDemos<TileDemoName> {
  const kit = demoKit<TileDemoName>(T, scene, play, live);
  const { main, slots, mainSlot, onSlot, along, appearing, sideOf, forwardOf, bot, absent, soft, material, drop, waterDrop, dustColor, cue } = kit;
  const register = (name: TileDemoName, demo: Demo) => kit.register(name, { liveStart: T_ARRIVE, ...demo });
  const up = (height: number) => new T.Vector3(0, height, 0);
  const headingOf = (slot: TileSlot) => Math.atan2(slot.dirX, slot.dirZ);
  /** Punto del suelo (encima del terreno) cerca de una casilla. */
  const ground = (point: V3, lift = 0.03) => point.setY(terrainHeight(point.x, point.z) + lift);
  const routeBetween = (from: TileSlot, to: TileSlot) => new Route(along(main, from.at, to.at, 0.12));
  const livePath = live?.path && live.path.length > 1 ? live.path : null;
  /** Casilla de llegada: la del servidor o, en la demostracion, las que toque mas alla. */
  const arrival = (from: TileSlot, move: number) => (livePath ? slots[livePath[livePath.length - 1]] : mainSlot(from.number + move));
  /** Recorrido: por las casillas que manda el servidor (puede pasar por el camino de abajo) o por el camino principal. */
  const travel = (from: TileSlot, to: TileSlot) => (livePath ? new Route(livePath.map((index) => onSlot(slots[index]))) : routeBetween(from, to));
  const leaf = new T.MeshStandardMaterial({ color: '#4cc046', side: T.DoubleSide });
  const leafGeometry = new T.PlaneGeometry(0.16, 0.1);

  /** Lo comun a todas: el bot llega andando desde la casilla anterior y al pisarla sale una onda. */
  const setup = (key: TileDemoName, shirt: string) => {
    const slot = placement.get(key)!;
    const player = bot(shirt);
    const at = onSlot(slot);
    // En la partida ya ha llegado (y la casilla puede ser del camino de abajo).
    const arrival = live ? new Route([onSlot(slot), onSlot(slot)]) : routeBetween(mainSlot(slot.number - 1), slot);
    const ring = new Ripple(T, scene, '#ffffff');
    const camera = new Follow(T);
    const heading = headingOf(slot);
    let facing = heading;
    let clock = { time: 0, delta: 0 };

    return {
      slot,
      at,
      heading,
      home: onSlot(slot),
      camera,
      get facing() {
        return facing;
      },
      /** Llamar al principio de cada fotograma. */
      frame(time: number, delta: number) {
        clock = { time, delta };
      },
      show(frame: BotFrame) {
        at.copy(frame.position);
        facing = frame.heading;
        player.show(clock.time, clock.delta, frame);
      },
      /** Llega andando (true mientras llega). */
      arrive(s: number, period: number): boolean {
        if (s >= T_ARRIVE) {
          return false;
        }

        const point = arrival.at((s / T_ARRIVE) * arrival.length);
        this.show({ position: point.position, heading: point.heading, mood: 'walk', scale: appearing(s, period) });
        return true;
      },
      /** Onda en la casilla al activarse (y los pasos al llegar). */
      activate(s: number) {
        ring.show(s - T_ACT, new T.Vector3(slot.x, slot.y + 0.14, slot.z), { life: 1, size: 1.6 });
        cue(0.1, 'pasos', { gain: 0.5 });
      },
    };
  };

  /* ------------------------------ Ola a favor ------------------------------ */
  if (placement.has('forward')) {
    const demo = setup('forward', '#29b6f6');
    const to = arrival(demo.slot, MOVES.forward!);
    const ride = travel(demo.slot, to);
    const tRise = T_ACT + 0.5;
    const tRide = tRise + 1;
    const RIDE = 2.8;
    const tCrash = tRide + RIDE;
    const period = tCrash + 2.8;

    // La ola: media circunferencia (sale del suelo, se curva hacia atras y acaba arriba, encima del jugador) con
    // espuma en la cresta. En local: z hacia delante, y hacia arriba.
    const WAVE_RADIUS = 1;
    const sheetGeometry = new T.PlaneGeometry(2.8, Math.PI * WAVE_RADIUS, 8, 24);
    const vertices = sheetGeometry.attributes['position'];

    for (let index = 0; index < vertices.count; index += 1) {
      const angle = vertices.getY(index) / WAVE_RADIUS;
      vertices.setXYZ(index, vertices.getX(index), WAVE_RADIUS + WAVE_RADIUS * Math.sin(angle), -WAVE_RADIUS * Math.cos(angle));
    }

    sheetGeometry.computeVertexNormals();
    const wave = new T.Group();
    wave.add(
      new T.Mesh(
        sheetGeometry,
        new T.MeshStandardMaterial({ color: '#2bb7c9', transparent: true, opacity: 0.85, side: T.DoubleSide, roughness: 0.25, emissive: '#0b5f6e', emissiveIntensity: 0.25 }),
      ),
    );
    const foamMaterial = new T.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 });

    for (let index = -3; index <= 3; index += 1) {
      const foam = new T.Mesh(new T.SphereGeometry(0.24 - Math.abs(index) * 0.02, 10, 8), foamMaterial);
      foam.position.set(index * 0.42, WAVE_RADIUS * 2, 0.04);
      wave.add(foam);
    }

    wave.visible = false;
    scene.add(wave);
    // Tabla de surf: alargada y con la punta redondeada, con una raya por el centro y la quilla debajo de la cola.
    const board = new T.Group();
    const deck = new T.Mesh(new T.SphereGeometry(1, 20, 10), new T.MeshStandardMaterial({ color: '#ff7043', roughness: 0.35 }));
    deck.scale.set(0.24, 0.04, 0.78);
    board.add(deck);
    const stripe = new T.Mesh(new T.SphereGeometry(1, 12, 6), new T.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4 }));
    stripe.scale.set(0.045, 0.043, 0.74);
    board.add(stripe);
    const fin = new T.Mesh(new T.BoxGeometry(0.02, 0.14, 0.16), new T.MeshStandardMaterial({ color: '#37474f', roughness: 0.5 }));
    fin.position.set(0, -0.08, -0.55);
    fin.rotation.x = -0.25;
    board.add(fin);
    board.visible = false;
    scene.add(board);
    const spray = new Puffs(T, scene, soft, 8, '#ffffff', 101);
    const splash = new Burst(T, scene, 24, drop, waterDrop, { speed: 2.6, up: 5, seed: 102, size: [0.8, 1.6] });
    const splashFoam = new Puffs(T, scene, soft, 8, '#ffffff', 103);

    register('forward', {
      period,
      livePeriod: tCrash + 1.5,
      shot: () => demo.camera.shot(demo.at, demo.facing, 7.5, 3.4),
      run: (s, time, delta) => {
        demo.frame(time, delta);
        demo.activate(s);
        cue(tRise - 0.3, 'ola');
        cue(tRide, 'yuju');
        cue(tCrash, 'chapuzon');
        cue(tCrash + 0.6, 'yuju', { rate: 1.15 });

        const riding = s >= tRide && s < tCrash;
        const distance = ride.length * easeInOut(phase(s, tRide, tCrash));
        const point = ride.at(distance);
        const behind = ride.at(Math.max(0, distance - 0.45));
        // La ola sube detras de la casilla (la cresta acaba justo encima), le lleva y al final rompe.
        const rise = smooth(phase(s, tRise, tRide)) * (1 - smooth(phase(s, tCrash, tCrash + 0.5)));
        wave.visible = rise > 0.01;
        wave.position.copy(s < tRide ? demo.home.clone().addScaledVector(forwardOf(demo.heading), -0.45).setY(demo.home.y - 0.1) : behind.position.clone().setY(behind.position.y - 0.1));
        wave.rotation.set(0, s < tRide ? demo.heading : point.heading, 0);
        wave.scale.set(1 + (1 - rise) * 0.4, Math.max(0.01, rise), 1);
        spray.show(riding ? (s - tRide) % 0.45 : -1, behind.position.clone().add(up(0.2)), { life: 0.45, spread: 1.2, rise: 0.6, size: 0.9, opacity: 0.8 });
        splash.show(s - tCrash, onSlot(to), { life: 1.4 });
        splashFoam.show(s - tCrash, onSlot(to), { life: 1.6, spread: 1.8, rise: 0.4, size: 1.4 });

        if (demo.arrive(s, period)) {
          board.visible = false;
          return;
        }

        if (s < tRide) {
          // Mira atras y ve venir la ola.
          const look = smooth(phase(s, tRise - 0.3, tRise + 0.2));
          demo.show({ position: demo.home, heading: demo.heading + look * Math.PI * 0.9, face: s < tRise + 0.5 ? 'scared' : 'happy', mood: 'idle' });
          board.visible = false;
          return;
        }

        if (s < tCrash) {
          // Surfeando de lado sobre la tabla.
          const position = point.position.clone().add(up(0.32 + Math.sin(s * 6) * 0.06));
          board.visible = true;
          board.position.copy(position).add(up(-0.02));
          board.rotation.set(Math.sin(s * 5) * 0.08, point.heading, Math.sin(s * 4) * 0.1);
          demo.show({
            position,
            heading: point.heading + 0.9,
            face: 'happy',
            override: (parts: MiiParts) => {
              parts.body.position.y -= 0.08;
              parts.legLeft.rotation.x = -0.45;
              parts.legRight.rotation.x = 0.45;
              parts.armLeft.rotation.set(0, 0, -(1.3 + Math.sin(s * 4) * 0.2));
              parts.armRight.rotation.set(0, 0, 1.3 + Math.sin(s * 4 + 1) * 0.2);
              parts.body.rotation.z = Math.sin(s * 4) * 0.08;
            },
          });
          return;
        }

        // Salta de la tabla a la casilla y lo celebra.
        board.visible = s < tCrash + 0.4;
        board.position.copy(onSlot(to)).add(up(-0.05 - phase(s, tCrash, tCrash + 0.4) * 0.3));
        const hop = Math.sin(phase(s, tCrash, tCrash + 0.45) * Math.PI) * 0.5;
        demo.show({ position: onSlot(to).add(up(hop)), heading: headingOf(to), mood: s > tCrash + 0.5 ? 'happy' : 'idle', face: 'happy', scale: appearing(s, period) });
      },
    });
  }

  /* -------------------------------- Resaca -------------------------------- */
  if (placement.has('back')) {
    const demo = setup('back', '#7e57c2');
    const to = arrival(demo.slot, MOVES.back!);
    const route = travel(demo.slot, to);
    const tPool = T_ACT + 0.4;
    const tSlide = tPool + 0.9;
    const SLIDE = 3.2;
    const tStop = tSlide + SLIDE;
    const period = tStop + 2.6;
    const puddle = new T.Mesh(new T.CircleGeometry(1, 36), new T.MeshStandardMaterial({ color: '#3fb5d6', transparent: true, opacity: 0.75, roughness: 0.15, depthWrite: false }));
    puddle.rotation.x = -Math.PI / 2;
    puddle.visible = false;
    scene.add(puddle);
    const swirl = new Ripple(T, scene, '#d9f6ff');
    const splashes = new Burst(T, scene, 8, drop, waterDrop, { speed: 1.2, up: 2.2, seed: 111, size: [0.5, 0.9] });
    const shake = new Burst(T, scene, 10, drop, waterDrop, { speed: 1.4, up: 1.4, seed: 112, size: [0.4, 0.7] });

    register('back', {
      period,
      livePeriod: tStop + 1.4,
      shot: () => demo.camera.shot(demo.at, demo.facing, 6.5, 3),
      run: (s, time, delta) => {
        demo.frame(time, delta);
        demo.activate(s);
        cue(tPool, 'ola', { rate: 0.7, gain: 0.7 });

        for (let beat = tSlide; beat < tStop; beat += 0.55) {
          cue(beat, 'chapoteo', { gain: 0.6, rate: 0.9 + ((beat * 13) % 1) * 0.3 });
        }

        cue(tStop + 0.4, 'trombon-triste');

        const distance = route.length * easeInOut(phase(s, tSlide, tStop));
        const point = route.at(distance);
        // Charco que sale de la casilla y se lo lleva hacia atras.
        const size = smooth(phase(s, tPool, tPool + 0.6)) * (1 - smooth(phase(s, tStop + 0.3, tStop + 1.1)));
        puddle.visible = size > 0.01;
        puddle.position.copy(point.position).add(up(-0.07));
        puddle.scale.setScalar(1.3 * size);
        swirl.show(size > 0.5 ? (s - tPool) % 0.8 : -1, point.position.clone().add(up(-0.05)), { life: 0.8, size: 1.2 });

        if (demo.arrive(s, period)) {
          return;
        }

        if (s < tSlide) {
          demo.show({
            position: demo.home,
            heading: demo.heading,
            face: 'scared',
            override: (parts: MiiParts) => {
              parts.head.rotation.x = 0.5;
              parts.legLeft.rotation.z = 0.1 + Math.sin(s * 30) * 0.08;
              parts.legRight.rotation.z = -0.1 - Math.sin(s * 30) * 0.08;
              parts.armLeft.rotation.z = -0.6;
              parts.armRight.rotation.z = 0.6;
            },
          });
          return;
        }

        if (s < tStop) {
          // Anda hacia delante pero el agua le arrastra hacia atras (como en una cinta), moviendo los brazos.
          splashes.show((s - tSlide) % 0.55, point.position, { life: 0.55 });
          demo.show({
            position: point.position,
            heading: point.heading + Math.PI,
            mood: 'run',
            face: 'scared',
            override: (parts: MiiParts) => {
              parts.armLeft.rotation.set(Math.sin(s * 12) * 0.6, 0, -(2.2 + Math.sin(s * 10) * 0.4));
              parts.armRight.rotation.set(Math.sin(s * 12 + 2) * 0.6, 0, 2.2 + Math.sin(s * 10 + 1) * 0.4);
              parts.body.rotation.x = 0.3;
            },
          });
          return;
        }

        shake.show(s - tStop - 0.2, onSlot(to).add(up(0.45)), { life: 0.9 });
        demo.show({ position: onSlot(to), heading: headingOf(to), mood: 'sad', face: 'sad', scale: appearing(s, period) });
      },
    });
  }

  /* ------------------------------- Remolino ------------------------------- */
  if (placement.has('whirl')) {
    const demo = setup('whirl', '#ef5350');
    const to = arrival(demo.slot, MOVES.whirl!);
    const route = travel(demo.slot, to);
    const tForm = T_ACT + 0.3;
    const tLift = tForm + 1.3;
    const CARRY = 3.2;
    const tDrop = tLift + CARRY;
    const tLand = tDrop + 0.55;
    const period = tLand + 2.8;

    // Tornado: anillos que se ensanchan hacia arriba y giran, con un cono translucido dentro.
    const tornado = new T.Group();
    const ringMaterial = new T.MeshStandardMaterial({ color: '#e8edf2', transparent: true, opacity: 0.55, roughness: 0.8, depthWrite: false });
    const rings = Array.from({ length: 8 }, (_value, index) => {
      const ring = new T.Mesh(new T.TorusGeometry(0.3 + index * 0.2, 0.05 + index * 0.012, 6, 28), ringMaterial);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.2 + index * 0.45;
      tornado.add(ring);
      return ring;
    });
    const funnel = new T.Mesh(
      new T.ConeGeometry(1.8, 3.8, 24, 1, true),
      new T.MeshStandardMaterial({ color: '#cfd8dc', transparent: true, opacity: 0.32, side: T.DoubleSide, depthWrite: false }),
    );
    funnel.rotation.x = Math.PI;
    funnel.position.y = 1.9;
    tornado.add(funnel);
    tornado.visible = false;
    scene.add(tornado);
    const dust = new Puffs(T, scene, soft, 8, dustColor, 121);
    const leaves = new Burst(T, scene, 10, leafGeometry, leaf, { speed: 1.6, up: 3, seed: 122 });
    const landDust = new Puffs(T, scene, soft, 8, dustColor, 123);

    register('whirl', {
      period,
      livePeriod: tLand + 1.6,
      shot: () => demo.camera.shot(demo.at, demo.facing, 8, 3.8),
      run: (s, time, delta) => {
        demo.frame(time, delta);
        demo.activate(s);
        cue(tForm, 'tornado');
        cue(tLift, 'grito-caida');
        cue(tLand, 'golpe-tierra');

        const distance = route.length * easeInOut(phase(s, tLift, tDrop));
        const point = route.at(distance);
        const grow = easeOut(phase(s, tForm, tLift)) * (1 - smooth(phase(s, tDrop, tDrop + 0.8)));
        tornado.visible = grow > 0.01;
        tornado.position.copy(point.position).add(up(-0.1));
        tornado.scale.set(grow, grow, grow);
        rings.forEach((ring, index) => {
          ring.rotation.z = s * (6 + index);
          ring.position.x = Math.sin(s * 3 + index * 0.7) * 0.06 * index;
        });
        funnel.rotation.y = s * 5;
        dust.show(grow > 0.2 ? (s - tForm) % 0.6 : -1, point.position, { life: 0.6, spread: 1.4, rise: 0.5, size: 1, opacity: 0.6 });
        leaves.show(grow > 0.5 ? (s - tForm) % 1.2 : -1, point.position.clone().add(up(0.4)), { life: 1.2, gravity: -0.5 });
        landDust.show(s - tLand, onSlot(to), { life: 1.2, spread: 1.1, rise: 0.4, size: 0.9, opacity: 0.7 });

        if (demo.arrive(s, period)) {
          return;
        }

        if (s < tLift) {
          // Se agarra como puede mientras crece el remolino.
          demo.show({
            position: demo.home,
            heading: demo.heading + Math.sin(s * 9) * 0.15 * phase(s, tForm, tLift),
            face: 'scared',
            override: (parts: MiiParts) => {
              parts.body.rotation.x = -0.25;
              parts.armLeft.rotation.set(-1.6, 0, -0.4);
              parts.armRight.rotation.set(-1.6, 0, 0.4);
            },
          });
          return;
        }

        if (s < tDrop) {
          // Dando vueltas dentro del remolino.
          const lift = easeOut(phase(s, tLift, tLift + 0.6)) * 2.1;
          demo.show({ position: point.position.clone().add(up(lift + Math.sin(s * 4) * 0.2)), heading: s * 11, pitch: Math.sin(s * 3) * 0.6, mood: 'fly', face: 'scared', shadow: false });
          return;
        }

        if (s < tLand) {
          const t = s - tDrop;
          const height = Math.max(0, 2.1 - 7 * t * t);
          demo.show({ position: onSlot(to).add(up(height)), heading: s * 11 * (1 - phase(s, tDrop, tLand)), mood: 'fly', face: 'scared' });
          return;
        }

        const landed = s - tLand;
        const squash = landed < 0.35 ? 1 - Math.sin((landed / 0.35) * Math.PI) * 0.35 : 1;
        demo.show({ position: onSlot(to), heading: headingOf(to), mood: landed > 0.35 ? 'dizzy' : 'idle', pose: landed > 0.35 ? 'ground-sit' : 'stand', face: 'dizzy', squash, scale: appearing(s, period) });
      },
    });
  }

  /* -------------------------------- Atajo -------------------------------- */
  if (placement.has('shortcut')) {
    const demo = setup('shortcut', '#66bb6a');
    const to = arrival(demo.slot, MOVES.shortcut!);
    const tRustle = T_ACT + 0.2;
    const tArch = tRustle + 1.1;
    const tJump = tArch + 1.3;
    const JUMP = 1.6;
    const tLanded = tJump + JUMP;
    const period = tLanded + 2.8;
    const bushMaterial = new T.MeshStandardMaterial({ color: '#3f9d3a', roughness: 0.85, flatShading: true });
    const archMaterial = new T.MeshStandardMaterial({ color: '#2e6b2a', roughness: 0.8 });

    /** Arbusto de tres bolas. */
    const bush = () => {
      const group = new T.Group();
      [
        [0, 0.35, 0, 0.42],
        [0.32, 0.25, 0.1, 0.3],
        [-0.3, 0.25, -0.05, 0.32],
      ].forEach(([x, y, z, radius]) => {
        const ball = new T.Mesh(new T.IcosahedronGeometry(radius, 1), bushMaterial);
        ball.position.set(x, y, z);
        ball.castShadow = true;
        group.add(ball);
      });
      scene.add(group);
      return group;
    };
    /** Arco de hojas (se pasa por debajo). */
    const arch = (slot: TileSlot) => {
      const group = new T.Group();
      group.add(new T.Mesh(new T.TorusGeometry(0.85, 0.09, 6, 16, Math.PI), archMaterial));

      for (let index = 0; index <= 8; index += 1) {
        const angle = (index / 8) * Math.PI;
        const ball = new T.Mesh(new T.IcosahedronGeometry(0.16, 0), bushMaterial);
        ball.position.set(Math.cos(angle) * 0.85, Math.sin(angle) * 0.85, 0);
        group.add(ball);
      }

      group.position.copy(onSlot(slot));
      group.rotation.y = headingOf(slot);
      group.visible = false;
      scene.add(group);
      return group;
    };
    const bushes = [1, -1].map((side) => ({ group: bush(), side }));
    const arches = [arch(demo.slot), arch(to)];
    const rustle = new Burst(T, scene, 8, leafGeometry, leaf, { speed: 1, up: 2, seed: 131 });
    const trail = new Burst(T, scene, 10, leafGeometry, leaf, { speed: 0.8, up: 1, seed: 132 });
    const landDust = new Puffs(T, scene, soft, 6, dustColor, 133);
    const from = onSlot(demo.slot);
    const target = onSlot(to);
    const flight = Math.atan2(target.x - from.x, target.z - from.z);

    register('shortcut', {
      period,
      livePeriod: tLanded + 1.3,
      shot: () => {
        // Durante el salto, desde mas lejos (para que se vea de una casilla a la otra).
        const jumping = smooth(phase(demo.at.distanceTo(from), 0, 3)) * (1 - smooth(phase(demo.at.distanceTo(target), 0, 3)));
        return demo.camera.shot(demo.at, demo.facing, 6.5 + jumping * 6, 3.2 + jumping * 2);
      },
      run: (s, time, delta) => {
        demo.frame(time, delta);
        demo.activate(s);
        cue(tRustle, 'hojas');
        cue(tArch, 'hojas', { rate: 1.25 });
        cue(tJump, 'salto-carril');
        cue(tLanded, 'golpe-tierra', { gain: 0.6 });
        cue(tLanded + 0.3, 'yuju');

        // Los arbustos de los lados se agitan y aparece el arco del atajo (y otro donde cae).
        const fade = 1 - smooth(phase(s, period - 0.6, period));
        bushes.forEach(({ group, side }) => {
          const place = demo.home.clone().addScaledVector(sideOf(demo.heading), 1.35 * side);
          ground(place, 0);
          group.position.copy(place);
          group.scale.setScalar(Math.max(0.001, spring(s - tRustle + 0.4, 5, 9) * fade));
          group.rotation.set(0, 0, s > tRustle && s < tArch + 0.6 ? Math.sin(s * 28) * 0.12 : 0);
        });
        arches.forEach((group, index) => {
          const grow = Math.max(0, spring(s - (index === 0 ? tArch : tJump + JUMP * 0.6), 5, 9)) * fade;
          group.visible = grow > 0.01;
          group.scale.set(1, grow, 1);
        });
        rustle.show(s > tRustle ? (s - tRustle) % 0.7 : -1, demo.home.clone().addScaledVector(sideOf(demo.heading), 1.35).add(up(0.5)), { life: 0.7, gravity: 3 });
        landDust.show(s - tLanded, target, { life: 1, spread: 1, rise: 0.4, size: 0.8, opacity: 0.6 });

        if (demo.arrive(s, period)) {
          return;
        }

        if (s < tJump) {
          // Mira a un lado y a otro y se agacha para colarse.
          const crouch = smooth(phase(s, tArch + 0.6, tJump));
          demo.show({
            position: demo.home,
            heading: demo.heading,
            face: 'happy',
            override: (parts: MiiParts) => {
              parts.head.rotation.y = Math.sin(s * 3.5) * 0.7 * (1 - crouch);
              parts.body.position.y -= 0.12 * crouch;
              parts.body.rotation.x = 0.3 * crouch;
              parts.armLeft.rotation.set(0.6 * crouch, 0, -0.3);
              parts.armRight.rotation.set(0.6 * crouch, 0, 0.3);
            },
          });
          return;
        }

        if (s < tLanded) {
          // Salto enorme por encima del camino, dando una voltereta.
          const u = phase(s, tJump, tLanded);
          const position = from.clone().lerp(target, u);
          position.y = from.y + (target.y - from.y) * u + 4 * 4.5 * u * (1 - u);
          trail.show((s - tJump) % 0.5, position, { life: 0.5, gravity: 2 });
          demo.show({ position, heading: flight, mood: 'fly', face: 'happy', pitch: easeInOut(u) * Math.PI * 2, shadow: false });
          return;
        }

        const landed = s - tLanded;
        const squash = landed < 0.3 ? 1 - Math.sin((landed / 0.3) * Math.PI) * 0.3 : 1;
        demo.show({ position: target, heading: headingOf(to), mood: landed > 0.4 ? 'happy' : 'idle', face: 'happy', squash, scale: appearing(s, period) });
      },
    });
  }

  /* --------------------------- Botella con mensaje --------------------------- */
  if (placement.has('lucky')) {
    const demo = setup('lucky', '#ffca28');
    const tPop = T_ACT + 0.4;
    const tCatch = tPop + 0.9;
    const tCork = tCatch + 1.1;
    const tScroll = tCork + 0.35;
    const period = tCork + 4.2;
    const glass = new T.MeshStandardMaterial({ color: '#5fbf7a', transparent: true, opacity: 0.7, roughness: 0.1, metalness: 0.1 });
    const bottle = new T.Group();
    bottle.add(new T.Mesh(new T.CylinderGeometry(0.11, 0.11, 0.32, 14), glass));
    const neck = new T.Mesh(new T.CylinderGeometry(0.045, 0.1, 0.14, 12), glass);
    neck.position.y = 0.23;
    bottle.add(neck);
    const paper = new T.Mesh(new T.CylinderGeometry(0.055, 0.055, 0.24, 10), new T.MeshStandardMaterial({ color: '#f4e6c3' }));
    bottle.add(paper);
    bottle.visible = false;
    scene.add(bottle);
    const cork = new T.Mesh(new T.CylinderGeometry(0.05, 0.042, 0.08, 10), new T.MeshStandardMaterial({ color: '#9c6b3d', roughness: 0.9 }));
    cork.visible = false;
    scene.add(cork);
    const scroll = new T.Mesh(new T.PlaneGeometry(0.62, 0.42), new T.MeshStandardMaterial({ map: textTexture(T, '🍀', '#2e7d32', 128), color: '#fff6dc', side: T.DoubleSide }));
    scroll.visible = false;
    scene.add(scroll);
    const sparkle = new Puffs(T, scene, soft, 10, '#fff2a8', 141);
    const stars = new Burst(T, scene, 14, new T.OctahedronGeometry(0.07, 0), material('#ffd23f', 0.8), { speed: 1.6, up: 3.5, seed: 142 });
    const popSplash = new Puffs(T, scene, soft, 6, '#ffffff', 143);
    const glow = new T.Sprite(new T.SpriteMaterial({ map: soft, color: '#ffe082', transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
    glow.visible = false;
    scene.add(glow);

    register('lucky', {
      period,
      livePeriod: tCork + 2.4,
      shot: () => demo.camera.shot(demo.at, demo.facing, 5, 2.4),
      run: (s, time, delta) => {
        demo.frame(time, delta);
        demo.activate(s);
        cue(tPop, 'muelle');
        cue(tCatch, 'atrapar');
        cue(tCork, 'corcho');
        cue(tCork + 0.1, 'magia');
        cue(tCork + 0.8, 'yuju');

        const forward = forwardOf(demo.heading);
        const hands = demo.home.clone().addScaledVector(forward, 0.3).add(up(0.55));
        const fade = 1 - smooth(phase(s, period - 0.6, period));
        // La botella sale disparada del suelo dando vueltas y cae en las manos.
        bottle.visible = s > tPop && fade > 0.01;

        if (s < tCatch) {
          const u = phase(s, tPop, tCatch);
          bottle.position.copy(demo.home.clone().addScaledVector(forward, 0.3 * u)).add(up(0.1 + u * 0.45 + 4 * 1.6 * u * (1 - u)));
          bottle.rotation.set(u * 9, 0, u * 4);
        } else {
          const pull = s > tCork - 0.5 && s < tCork ? Math.sin(s * 40) * 0.05 : 0;
          bottle.position.copy(hands).add(up(pull));
          bottle.rotation.set(0, demo.heading, s > tCork ? 0.4 : 0);
        }

        bottle.scale.setScalar(fade);
        popSplash.show(s - tPop, demo.home.clone().add(up(0.1)), { life: 0.8, spread: 0.6, rise: 0.4, size: 0.5 });
        // El corcho sale volando; luego se desenrolla el mensaje con brillos.
        cork.visible = s > tPop && s < tCork + 1.2;
        const corkAt = bottle.position.clone().add(up(0.33));

        if (s < tCork) {
          cork.position.copy(corkAt);
          cork.rotation.copy(bottle.rotation);
        } else {
          const t = s - tCork;
          cork.position.copy(hands).add(up(0.33 + 4 * t - 6 * t * t)).addScaledVector(sideOf(demo.heading), t * 0.8);
          cork.rotation.set(t * 14, 0, t * 9);
        }

        const unroll = smooth(phase(s, tScroll, tScroll + 0.4)) * fade;
        scroll.visible = unroll > 0.01;
        scroll.position.copy(demo.home).addScaledVector(forward, 0.45).add(up(1.25 + Math.sin(s * 2) * 0.05));
        scroll.rotation.set(0, demo.heading, 0);
        scroll.scale.set(unroll, 1, 1);
        glow.visible = unroll > 0.01;
        glow.position.copy(scroll.position);
        glow.scale.setScalar(1.6 + Math.sin(s * 5) * 0.15);
        (glow.material as ThreeModule.SpriteMaterial).opacity = 0.6 * unroll;
        stars.show(s - tCork, corkAt, { life: 1.6, gravity: 5 });
        sparkle.show(s > tCork ? (s - tCork) % 1.2 : -1, scroll.position, { life: 1.2, spread: 0.8, rise: 0.8, size: 0.35, opacity: 0.9 });

        if (demo.arrive(s, period)) {
          return;
        }

        if (s < tCork + 0.6) {
          // Estira los brazos para cogerla y tira del corcho.
          const reach = s < tCatch ? smooth(phase(s, tPop, tPop + 0.4)) : 0;
          demo.show({
            position: demo.home,
            heading: demo.heading,
            face: s < tCatch ? 'scared' : 'happy',
            override: (parts: MiiParts) => {
              parts.armLeft.rotation.set(-1.3 - reach * 1.2, 0, -0.25);
              parts.armRight.rotation.set(-1.3 - reach * 1.2, 0, 0.25);
              parts.head.rotation.x = -0.4 * reach;
            },
          });
          return;
        }

        demo.show({ position: demo.home, heading: demo.heading, mood: 'happy', face: 'happy', scale: appearing(s, period) });
      },
    });
  }

  /* ------------------------------- Mal de ojo ------------------------------- */
  if (placement.has('unlucky')) {
    const demo = setup('unlucky', '#8d6e63');
    const tEye = T_ACT + 0.3;
    const tStare = tEye + 1.3;
    const tCloud = tStare + 1.4;
    /** El rayo cae, le deja temblando y chamuscado y sale despedido 5 casillas hacia atras a saltos. */
    const tStrike = tCloud + 0.9;
    const tBack = tStrike + 0.9;
    const BACK = 2.2;
    const tLand = tBack + BACK;
    const period = tLand + 2.4;
    // En la partida puede que no le mande hacia atras (pierde los dados extra o la proxima tira con uno): 'stay'.
    const stays = live?.variant === 'stay';
    const to = stays ? demo.slot : arrival(demo.slot, MOVES.unlucky!);
    const route = stays ? new Route([onSlot(demo.slot), onSlot(demo.slot)]) : travel(demo.slot, to);
    const hops = Math.max(1, livePath ? livePath.length - 1 : Math.abs(MOVES.unlucky!));
    // El ojo (nazar): circulos azul oscuro, blanco, azul claro y la pupila.
    const nazar = (() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 128;
      const context = canvas.getContext('2d')!;
      [
        [60, '#1e4fa3'],
        [44, '#ffffff'],
        [30, '#6fb4ff'],
        [15, '#101020'],
      ].forEach(([radius, color]) => {
        context.fillStyle = color as string;
        context.beginPath();
        context.arc(64, 64, radius as number, 0, Math.PI * 2);
        context.fill();
      });
      const texture = new T.CanvasTexture(canvas);
      texture.colorSpace = T.SRGBColorSpace;
      return texture;
    })();
    const eye = new T.Sprite(new T.SpriteMaterial({ map: nazar, transparent: true, depthWrite: false }));
    eye.visible = false;
    scene.add(eye);
    const aura = new T.Sprite(new T.SpriteMaterial({ map: soft, color: '#b04dff', transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
    aura.visible = false;
    scene.add(aura);
    const orbs = Array.from({ length: 8 }, () => {
      const orb = new T.Mesh(new T.SphereGeometry(0.06, 8, 6), material('#b04dff', 1.2));
      orb.visible = false;
      scene.add(orb);
      return orb;
    });
    const cloud = new T.Group();
    const cloudMaterial = new T.MeshStandardMaterial({ color: '#5c6470', roughness: 1, flatShading: true });
    [
      [0, 0, 0, 0.42],
      [0.42, -0.05, 0.05, 0.32],
      [-0.4, -0.04, -0.05, 0.34],
      [0.15, 0.18, -0.1, 0.3],
    ].forEach(([x, y, z, radius]) => {
      const ball = new T.Mesh(new T.IcosahedronGeometry(radius, 1), cloudMaterial);
      ball.position.set(x, y, z);
      cloud.add(ball);
    });
    cloud.visible = false;
    scene.add(cloud);
    const rainRandom = seeded(151);
    const rain = Array.from({ length: 14 }, () => {
      const streak = new T.Mesh(new T.CylinderGeometry(0.012, 0.012, 0.18, 4), material('#9fd3ff', 0.4));
      streak.visible = false;
      scene.add(streak);
      return { streak, x: rainRandom() * 0.9 - 0.45, z: rainRandom() * 0.6 - 0.3, offset: rainRandom() };
    });
    const flash = new T.PointLight('#dfe9ff', 0, 8);
    scene.add(flash);
    // Rayo en zigzag: tramos de largo 1 hacia abajo (se estira hasta el jugador al caer).
    const bolt = new T.Group();
    const boltMaterial = new T.MeshStandardMaterial({ color: '#fff59d', emissive: '#fff59d', emissiveIntensity: 2.5 });
    const boltRandom = seeded(152);
    const boltPoints = Array.from({ length: 7 }, (_value, index) =>
      new T.Vector3(index === 0 || index === 6 ? 0 : (boltRandom() - 0.5) * 0.4, -index / 6, index === 0 || index === 6 ? 0 : (boltRandom() - 0.5) * 0.3),
    );

    for (let index = 0; index < boltPoints.length - 1; index += 1) {
      const from = boltPoints[index];
      const toPoint = boltPoints[index + 1];
      const direction = toPoint.clone().sub(from);
      const piece = new T.Mesh(new T.CylinderGeometry(0.035, 0.035, 1, 5), boltMaterial);
      piece.position.copy(from).addScaledVector(direction, 0.5);
      piece.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), direction.clone().normalize());
      piece.scale.y = direction.length();
      bolt.add(piece);
    }

    bolt.visible = false;
    scene.add(bolt);
    const boltGlow = new T.Sprite(new T.SpriteMaterial({ map: soft, color: '#fff59d', transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
    boltGlow.visible = false;
    scene.add(boltGlow);
    const zapSparks = new Burst(T, scene, 14, new T.OctahedronGeometry(0.05, 0), material('#fff59d', 1.5), { speed: 2.4, up: 2.5, seed: 153 });
    const smoke = new Puffs(T, scene, soft, 8, '#4a4a4a', 154);
    const hopDust = new Puffs(T, scene, soft, 5, dustColor, 155);

    register('unlucky', {
      period,
      livePeriod: stays ? tBack + 1.8 : tLand + 1.4,
      shot: () => demo.camera.shot(demo.at, demo.facing, 6.5, 3),
      run: (s, time, delta) => {
        demo.frame(time, delta);
        demo.activate(s);
        cue(tEye, 'magia', { rate: 0.6 });
        cue(tStare, 'magia', { rate: 0.45, gain: 1.2 });
        cue(tCloud, 'trueno', { rate: 0.7, gain: 0.45 });
        cue(tStrike, 'trueno', { gain: 1.2 });
        cue(tStrike + 0.05, 'explosion', { rate: 1.4, gain: 0.5 });

        for (let hop = 0; hop < (stays ? 0 : hops); hop += 1) {
          cue(tBack + ((hop + 1) / hops) * BACK - 0.02, 'golpe-tierra', { gain: 0.35, rate: 1.1 + hop * 0.05 });
        }

        cue(stays ? tBack + 0.3 : tLand + 0.2, 'trombon-triste');

        const head = demo.home.clone().add(up(1.05));
        const fade = 1 - smooth(phase(s, period - 0.6, period));
        // El ojo baja, mira fijo (late y brilla en morado) y desaparece cuando llega la nube.
        const eyeIn = easeOut(phase(s, tEye, tEye + 1));
        const eyeOut = smooth(phase(s, tCloud - 0.2, tCloud + 0.3));
        eye.visible = s > tEye && eyeOut < 1;
        const beat = s > tStare ? 1 + Math.max(0, Math.sin((s - tStare) * 9)) * 0.15 : 1;
        eye.position.copy(head).add(up(1.1 + (1 - eyeIn) * 2.5));
        eye.scale.setScalar(0.75 * beat * (1 - eyeOut));
        aura.visible = s > tStare && eyeOut < 1;
        aura.position.copy(eye.position);
        aura.scale.setScalar(1.8 * beat);
        (aura.material as ThreeModule.SpriteMaterial).opacity = 0.7 * smooth(phase(s, tStare, tStare + 0.4)) * (1 - eyeOut);
        orbs.forEach((orb, index) => {
          const on = smooth(phase(s, tStare, tStare + 0.5)) * (1 - smooth(phase(s, tCloud + 0.5, tCloud + 1.5)));
          orb.visible = on > 0.01;
          const angle = s * 3 + (index / orbs.length) * Math.PI * 2;
          orb.position.copy(demo.home).add(new T.Vector3(Math.cos(angle) * 0.7, 0.4 + ((index * 0.37 + s * 0.5) % 1) * 1, Math.sin(angle) * 0.7));
          orb.scale.setScalar(on);
        });
        // Nube negra encima de la cabeza (le sigue cuando sale despedido) que le llueve.
        const distance = route.length * phase(s, tBack, tLand);
        const point = route.at(distance);
        const cloudIn = smooth(phase(s, tCloud - 0.3, tCloud + 0.4)) * fade;
        cloud.visible = cloudIn > 0.01;
        cloud.position.copy(s < tBack ? demo.home : point.position).add(up(2.45 + Math.sin(s * 1.5) * 0.05));
        cloud.scale.setScalar(cloudIn * 1.2);
        rain.forEach(({ streak, x, z, offset }) => {
          const fall = (s * 1.6 + offset) % 1;
          streak.visible = cloudIn > 0.5;
          streak.position.copy(cloud.position).add(new T.Vector3(x, -0.3 - fall * 1.8, z));
        });
        // El rayo: de la nube al jugador, parpadeando un momento.
        const striking = s > tStrike && s < tStrike + 0.35;
        const blink = striking && Math.floor((s - tStrike) * 30) % 3 !== 2;
        const top = cloud.position.clone().add(up(-0.3));
        const bottom = demo.home.clone().add(up(0.55));
        bolt.visible = blink;
        bolt.position.copy(top);
        bolt.scale.set(1, top.y - bottom.y, 1);
        boltGlow.visible = striking;
        boltGlow.position.copy(bottom).add(up(0.2));
        boltGlow.scale.setScalar(2.6);
        (boltGlow.material as ThreeModule.SpriteMaterial).opacity = striking ? 1 - phase(s, tStrike, tStrike + 0.35) : 0;
        flash.position.copy(top);
        flash.intensity = blink ? 40 : s > tCloud && s < tCloud + 0.12 ? 12 : 0;
        zapSparks.show(s - tStrike, bottom, { life: 0.8, gravity: 6 });
        // Humo de chamuscado: primero donde le cae el rayo y luego mientras va hacia atras.
        smoke.show(s > tStrike && s < tLand ? (s - tStrike) % 0.7 : -1, (s < tBack ? demo.home : point.position).clone().add(up(0.9)), { life: 0.7, spread: 0.3, rise: 0.8, size: 0.45, opacity: 0.55 });
        const hop = Math.min(hops - 1, Math.floor(phase(s, tBack, tLand) * hops));
        hopDust.show(s > tBack && s < tLand + 0.1 ? (s - tBack) % (BACK / hops) : -1, point.position, { life: BACK / hops, spread: 0.5, rise: 0.2, size: 0.4, opacity: 0.5 });

        if (demo.arrive(s, period)) {
          return;
        }

        if (s >= tStrike && s < tBack) {
          // Electrocutado: tiembla con los brazos abiertos.
          const shaking = s < tStrike + 0.5;
          demo.show({
            position: demo.home,
            heading: demo.heading,
            face: 'dizzy',
            squash: shaking ? 1 + Math.sin(s * 70) * 0.06 : 1,
            override: (parts: MiiParts) => {
              const jitter = shaking ? Math.sin(s * 60) * 0.25 : 0;
              parts.armLeft.rotation.set(0, 0, -(2.4 + jitter));
              parts.armRight.rotation.set(0, 0, 2.4 - jitter);
              parts.legLeft.rotation.z = 0.25 + jitter * 0.4;
              parts.legRight.rotation.z = -0.25 - jitter * 0.4;
              parts.head.rotation.z = jitter * 0.5;
            },
          });
          return;
        }

        if (stays && s >= tBack) {
          // Se queda en su casilla, chamuscado y triste.
          demo.show({ position: demo.home, heading: demo.heading, mood: 'sad', face: 'sad' });
          return;
        }

        if (s >= tBack && s < tLand) {
          // Sale despedido hacia atras a saltitos (uno por casilla), mirando todavia hacia delante.
          const u = phase(s, tBack, tLand) * hops - hop;
          demo.show({
            position: point.position.clone().add(up(Math.sin(u * Math.PI) * 0.55)),
            heading: point.heading + Math.PI,
            face: 'dizzy',
            mood: 'fly',
            pitch: -0.35,
            shadow: true,
          });
          return;
        }

        if (s >= tLand) {
          const landed = s - tLand;
          const squash = landed < 0.3 ? 1 - Math.sin((landed / 0.3) * Math.PI) * 0.25 : 1;
          demo.show({ position: onSlot(to), heading: headingOf(to), mood: 'sad', face: 'sad', squash, scale: appearing(s, period) });
          return;
        }

        if (s < tCloud) {
          demo.show({
            position: demo.home,
            heading: demo.heading,
            face: s > tEye + 0.4 ? 'scared' : 'normal',
            mood: s > tEye + 0.4 ? 'look-up' : 'idle',
            override:
              s > tStare
                ? (parts: MiiParts) => {
                    parts.body.rotation.z = Math.sin(s * 30) * 0.03;
                    parts.armLeft.rotation.set(-0.5, 0, -0.4);
                    parts.armRight.rotation.set(-0.5, 0, 0.4);
                  }
                : undefined,
          });
          return;
        }

        // Bajo la nube, mirando arriba asustado (justo antes del rayo).
        demo.show({ position: demo.home, heading: demo.heading, mood: 'look-up', face: 'scared' });
      },
    });
  }

  /* --------------------------------- Duelo --------------------------------- */
  if (placement.has('duel')) {
    const demo = setup('duel', '#ab47bc');
    const rival = bot('#ff7043', 1);
    const tRival = T_ACT + 0.3;
    const tFace = tRival + 0.9;
    const clashes = [0, 0.6, 1.2].map((offset) => tFace + 0.9 + offset);
    const tPoint = clashes[2] + 0.8;
    const period = tPoint + 2.4;
    // La imagen del duelo (la del icono de la casilla) entre los dos: late y se sacude en cada choque.
    const duelTexture = new T.TextureLoader().load('/island/icons/duel.png');
    duelTexture.colorSpace = T.SRGBColorSpace;
    const duelSign = new T.Sprite(new T.SpriteMaterial({ map: duelTexture, transparent: true, depthWrite: false }));
    duelSign.visible = false;
    scene.add(duelSign);
    const duelGlow = new T.Sprite(new T.SpriteMaterial({ map: soft, color: '#ffe066', transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
    duelGlow.visible = false;
    scene.add(duelGlow);
    const sparks = new Burst(T, scene, 12, new T.OctahedronGeometry(0.05, 0), material('#ffe066', 1.5), { speed: 2.2, up: 2, seed: 161 });
    const zap = new Puffs(T, scene, soft, 6, '#ffe066', 162);
    const rivalDust = new Puffs(T, scene, soft, 6, dustColor, 163);
    const rivalAt = demo.home.clone().addScaledVector(forwardOf(demo.heading), 1.5);
    ground(rivalAt);

    register('duel', {
      period,
      livePeriod: tPoint + 1.4,
      shot: () => {
        const middle = demo.home.clone().lerp(rivalAt, 0.5);
        return demo.camera.shot(middle, demo.heading, 5.5, 2.4);
      },
      run: (s, time, delta) => {
        demo.frame(time, delta);
        demo.activate(s);
        cue(tRival + 0.6, 'golpe-tierra', { gain: 0.6 });
        cue(tFace, 'tambor');
        clashes.forEach((at, index) => cue(at, 'espadas', { rate: 1 + index * 0.08 }));
        cue(tPoint, 'timbre');

        const fade = 1 - smooth(phase(s, period - 0.6, period));
        const toRival = Math.atan2(rivalAt.x - demo.home.x, rivalAt.z - demo.home.z);
        // La imagen del duelo aparece entre los dos y da un golpe (crece y se sacude) en cada choque.
        const middle = demo.home.clone().lerp(rivalAt, 0.5).add(up(1.6));
        const lastClash = [...clashes].reverse().find((at) => s >= at - 0.1);
        const hit = lastClash === undefined ? 0 : 1 - smooth(phase(s, lastClash, lastClash + 0.35));
        const size = Math.max(0, spring(s - tFace, 6, 10)) * fade;
        duelSign.visible = s > tFace && size > 0.01;
        duelSign.position.copy(middle).add(up(Math.sin(s * 2.5) * 0.05));
        duelSign.scale.setScalar(1.1 * size * (1 + hit * 0.3));
        (duelSign.material as ThreeModule.SpriteMaterial).rotation = Math.sin(s * 45) * 0.2 * hit;
        duelGlow.visible = duelSign.visible;
        duelGlow.position.copy(middle);
        duelGlow.scale.setScalar(2.2 * size * (1 + hit * 0.5));
        (duelGlow.material as ThreeModule.SpriteMaterial).opacity = 0.35 + hit * 0.5;
        sparks.show(lastClash === undefined ? -1 : s - lastClash, middle.clone().add(up(0.35)), { life: 0.6, gravity: 6 });
        zap.show(s > tFace && s < tPoint ? (s - tFace) % 0.4 : -1, middle.clone().add(up(-0.4)), { life: 0.4, spread: 0.3, rise: 0.1, size: 0.3, opacity: 0.9 });

        // El rival llega de un salto y los dos se miran con mala cara.
        const jump = phase(s, tRival, tRival + 0.6);
        const rivalFrom = rivalAt.clone().addScaledVector(sideOf(demo.heading), 2.5);
        const rivalPosition = rivalFrom.clone().lerp(rivalAt, jump).add(up(Math.sin(jump * Math.PI) * 1.2));
        rivalDust.show(s - tRival - 0.6, rivalAt, { life: 0.8, spread: 0.7, rise: 0.3, size: 0.6, opacity: 0.6 });
        const pointing = (parts: MiiParts) => {
          parts.armRight.rotation.set(-1.5, 0, 0.1);
        };
        rival.show(time, delta, {
          position: rivalPosition,
          heading: toRival + Math.PI,
          face: 'angry',
          mood: s > tPoint ? 'idle' : 'idle',
          scale: Math.min(smooth(phase(s, tRival - 0.1, tRival + 0.1)), appearing(s, period)),
          override: s > tPoint ? pointing : (parts: MiiParts) => (parts.body.rotation.x = Math.sin(s * 3) * 0.05),
        });

        if (demo.arrive(s, period)) {
          return;
        }

        demo.show({
          position: demo.home,
          heading: s > tRival ? toRival : demo.heading,
          face: s > tRival + 0.4 ? 'angry' : 'normal',
          override:
            s > tPoint
              ? pointing
              : s > tFace
                ? (parts: MiiParts) => {
                    // En guardia: puños arriba.
                    parts.armLeft.rotation.set(-1.4, 0, -0.5);
                    parts.armRight.rotation.set(-1.4, 0, 0.5);
                    parts.body.rotation.x = 0.12 + Math.sin(s * 3) * 0.05;
                  }
                : undefined,
          scale: appearing(s, period),
        });
      },
    });
  }

  /* ---------------------------- 1 contra todos ---------------------------- */
  if (placement.has('versus')) {
    const demo = setup('versus', '#ec407a');
    const shirts = ['#26a69a', '#ffa726', '#5c6bc0'];
    const rivals = shirts.map((shirt, index) => bot(shirt, index + 1));
    const tIn = T_ACT + 0.3;
    const tPoint = tIn + 1.8;
    const tFlex = tPoint + 0.6;
    const tCheer = tFlex + 1.4;
    const period = tCheer + 2.4;
    const spots = [-0.9, 0, 0.9].map((turn) => {
      const spot = demo.home.clone().addScaledVector(forwardOf(demo.heading + turn), 1.7);
      return ground(spot);
    });
    const dusts = spots.map((_spot, index) => new Puffs(T, scene, soft, 5, dustColor, 171 + index));
    const flexRing = new Ripple(T, scene, '#ffd54f');

    register('versus', {
      period,
      livePeriod: tCheer + 1.4,
      shot: () => demo.camera.shot(demo.home.clone().addScaledVector(forwardOf(demo.heading), 0.8), demo.heading, 6.5, 3.4),
      run: (s, time, delta) => {
        demo.frame(time, delta);
        demo.activate(s);
        rivals.forEach((_rival, index) => cue(tIn + index * 0.35 + 0.5, 'golpe-tierra', { gain: 0.45, rate: 1.1 + index * 0.1 }));
        cue(tPoint - 0.4, 'tambor');
        cue(tFlex, 'timbre');
        cue(tCheer, 'yuju');

        // Tres rivales llegan de un salto, se ponen delante y le senalan.
        rivals.forEach((rival, index) => {
          // En la partida salen tantos como rivales haya (hasta 3).
          if (absent(index + 1)) {
            return;
          }

          const start = tIn + index * 0.35;
          const jump = phase(s, start, start + 0.5);
          const from = spots[index].clone().addScaledVector(forwardOf(demo.heading + [-0.9, 0, 0.9][index]), 2.2);
          const position = from.lerp(spots[index], jump).add(up(Math.sin(jump * Math.PI) * 1));
          const look = Math.atan2(demo.home.x - spots[index].x, demo.home.z - spots[index].z);
          dusts[index].show(s - start - 0.5, spots[index], { life: 0.7, spread: 0.6, rise: 0.3, size: 0.5, opacity: 0.6 });
          rival.show(time, delta, {
            position,
            heading: look,
            face: 'angry',
            scale: Math.min(smooth(phase(s, start - 0.1, start + 0.1)), appearing(s, period)),
            override: s > tPoint ? (parts: MiiParts) => parts.armRight.rotation.set(-1.5 - Math.sin(s * 8) * 0.1, 0, 0.1) : undefined,
          });
        });
        flexRing.show(s - tFlex, demo.home.clone().add(up(0.05)), { life: 1, size: 2.2 });

        if (demo.arrive(s, period)) {
          return;
        }

        if (s < tFlex) {
          demo.show({ position: demo.home, heading: demo.heading, face: s > tIn + 0.5 ? 'scared' : 'normal', override: (parts: MiiParts) => (parts.head.rotation.y = Math.sin(s * 4) * 0.5 * phase(s, tIn, tIn + 0.5)) });
          return;
        }

        if (s < tCheer) {
          // Saca musculo.
          demo.show({
            position: demo.home,
            heading: demo.heading,
            face: 'angry',
            override: (parts: MiiParts) => {
              parts.armLeft.rotation.set(0, 0, -1.6);
              parts.armRight.rotation.set(0, 0, 1.6);
              parts.body.rotation.x = -0.1;
              parts.body.position.y += Math.abs(Math.sin(s * 6)) * 0.03;
            },
          });
          return;
        }

        const hop = Math.abs(Math.sin((s - tCheer) * 5)) * 0.3 * (1 - phase(s, tCheer + 1.4, tCheer + 1.8));
        demo.show({ position: demo.home.clone().add(up(hop)), heading: demo.heading, mood: 'happy', face: 'happy', scale: appearing(s, period) });
      },
    });
  }

  /* --------------------------- Cangrejo cambiazo --------------------------- */
  if (placement.has('swap')) {
    const demo = setup('swap', '#26c6da');
    const otherSlot = arrival(demo.slot, SWAP_DISTANCE);
    const other = bot('#d4e157', 1);
    const otherHome = onSlot(otherSlot);
    const otherAt = otherHome.clone();
    /** Llega el cangrejo, se sube, le lleva hasta el rival, el cangrejo lo levanta y lo lanza a su casilla de salida. */
    const tCrab = T_ACT + 0.2;
    const tMount = tCrab + 1.1;
    const MOUNT = 0.5;
    const tRide = tMount + MOUNT + 0.3;
    const RIDE = 3;
    const tLift = tRide + RIDE + 0.3;
    const tThrow = tLift + 1;
    const THROW = 1.7;
    const tThud = tThrow + THROW;
    const tHop = tThrow + 0.45;
    const HOP = 0.5;
    const tLeave = tHop + HOP + 0.5;
    const period = tThud + 2.6;
    const CRAB_SIZE = 1.8;
    /** Altura del lomo del cangrejo (donde va de pie el jugador). */
    const BACK_HEIGHT = 0.36 * CRAB_SIZE;
    const ride = travel(demo.slot, otherSlot);
    /** El cangrejo se para un poco antes del rival (para cogerlo con las pinzas). */
    const rideEnd = Math.max(0, ride.length - 1.05);

    // Cangrejo: cuerpo, ojos en palitos, pinzas y patas.
    const crab = new T.Group();
    const shell = material('#e8452c');
    const body = new T.Mesh(new T.SphereGeometry(0.28, 14, 10), shell);
    body.scale.set(1.25, 0.55, 0.9);
    body.position.y = 0.2;
    crab.add(body);
    const claws: ThreeModule.Group[] = [];

    for (const side of [-1, 1]) {
      const stalk = new T.Mesh(new T.CylinderGeometry(0.02, 0.02, 0.16, 5), shell);
      stalk.position.set(side * 0.1, 0.38, 0.12);
      crab.add(stalk);
      const eyeball = new T.Mesh(new T.SphereGeometry(0.05, 8, 6), material('#ffffff'));
      eyeball.position.set(side * 0.1, 0.47, 0.12);
      crab.add(eyeball);
      const pupil = new T.Mesh(new T.SphereGeometry(0.025, 6, 4), material('#111111'));
      pupil.position.set(side * 0.1, 0.48, 0.165);
      crab.add(pupil);
      const claw = new T.Group();
      claw.position.set(side * 0.36, 0.25, 0.16);
      const pincer = new T.Mesh(new T.SphereGeometry(0.12, 10, 8), shell);
      pincer.scale.set(0.8, 0.7, 1.2);
      claw.add(pincer);
      const jaw = new T.Mesh(new T.BoxGeometry(0.05, 0.04, 0.16), shell);
      jaw.position.set(0, 0.06, 0.12);
      jaw.name = 'jaw';
      claw.add(jaw);
      crab.add(claw);
      claws.push(claw);

      for (let leg = 0; leg < 3; leg += 1) {
        const limb = new T.Mesh(new T.CylinderGeometry(0.018, 0.018, 0.26, 5), shell);
        limb.position.set(side * 0.3, 0.1, -0.12 + leg * 0.1);
        limb.rotation.z = side * 1.1;
        crab.add(limb);
      }
    }

    crab.visible = false;
    scene.add(crab);
    const landDust = new Puffs(T, scene, soft, 8, dustColor, 181);
    const hopDust = new Puffs(T, scene, soft, 6, dustColor, 182);
    const crabDust = new Puffs(T, scene, soft, 6, dustColor, 183);
    // Llega de lado desde la derecha del camino y se para al lado del jugador.
    const crabFrom = ground(demo.home.clone().addScaledVector(sideOf(demo.heading), 2.8), 0);
    const crabTo = ground(demo.home.clone().addScaledVector(sideOf(demo.heading), 1), 0);
    const crabAt = crabTo.clone();
    const stop = ride.at(rideEnd);
    const stopAt = stop.position.clone();
    const toRival = Math.atan2(otherHome.x - stopAt.x, otherHome.z - stopAt.z);
    /** Donde tiene el rival cogido con las pinzas (delante del cangrejo, en alto). */
    const holdAt = stopAt.clone().addScaledVector(forwardOf(toRival), 0.95).add(up(1.05));
    /** Se va de lado, fuera del camino. */
    const crabAway = ground(stopAt.clone().addScaledVector(sideOf(toRival), 3), 0);
    const view = { at: demo.home.clone(), heading: demo.heading, distance: 6.5, height: 3.2 };

    register('swap', {
      period,
      livePeriod: tThud + 1.4,
      shot: () => demo.camera.shot(view.at, view.heading, view.distance, view.height),
      run: (s, time, delta) => {
        demo.frame(time, delta);
        demo.activate(s);
        cue(tCrab, 'pasos', { rate: 2, gain: 0.5 });
        cue(tCrab + 0.95, 'corte', { gain: 0.6 });
        cue(tMount, 'muelle', { rate: 1.3, gain: 0.6 });
        cue(tRide, 'yuju');

        for (let beat = tRide; beat < tRide + RIDE; beat += 0.5) {
          cue(beat, 'pasos', { rate: 2.2, gain: 0.35 });
        }

        cue(tLift - 0.15, 'corte', { gain: 0.8 });
        cue(tLift + 0.15, 'corte', { gain: 0.8, rate: 1.2 });
        cue(tThrow, 'lanzar');
        cue(tThrow + 0.1, 'grito-caida');
        cue(tHop + HOP, 'golpe-tierra', { gain: 0.45, rate: 1.2 });
        cue(tThud, 'golpe-tierra');
        cue(tThud + 0.5, 'yuju', { rate: 1.15 });

        // ---- El cangrejo ----
        const point = ride.at(rideEnd * easeInOut(phase(s, tRide, tRide + RIDE)));
        let crabHeading: number;

        if (s < tRide) {
          // Llega de lado y se queda mirando al jugador (de lado respecto al camino).
          crabAt.copy(crabFrom).lerp(crabTo, smooth(phase(s, tCrab, tCrab + 0.9)));
          crabHeading = demo.heading + Math.PI / 2;
        } else if (s < tLeave) {
          // Con el jugador encima, de lado por el camino; al llegar se gira hacia el rival.
          crabAt.copy(crabTo).lerp(point.position, smooth(phase(s, tRide, tRide + 0.5)));
          const sideways = point.heading + Math.PI / 2;
          crabHeading = sideways + angleDiff(sideways, toRival) * smooth(phase(s, tRide + RIDE - 0.2, tRide + RIDE + 0.25));
        } else {
          crabAt.copy(stopAt).lerp(crabAway, smooth(phase(s, tLeave, tLeave + 1.2)));
          crabHeading = toRival;
        }

        const scuttling = (s > tCrab && s < tCrab + 0.9) || (s > tRide && s < tRide + RIDE) || (s > tLeave && s < tLeave + 1.2);
        const crabSize = CRAB_SIZE * Math.min(smooth(phase(s, tCrab, tCrab + 0.25)), 1 - smooth(phase(s, tLeave + 0.9, tLeave + 1.3)));
        crab.visible = crabSize > 0.01;
        crab.position.copy(crabAt).add(up(scuttling ? Math.abs(Math.sin(s * 18)) * 0.04 : 0));
        crab.rotation.set(0, crabHeading + (scuttling ? Math.sin(s * 18) * 0.08 : 0), 0);
        crab.scale.setScalar(Math.max(0.001, crabSize));
        crabDust.show(scuttling ? (s - tCrab) % 0.5 : -1, crabAt, { life: 0.5, spread: 0.6, rise: 0.2, size: 0.45, opacity: 0.5 });
        // Pinzas: saluda al llegar, las sube para coger al rival y da un tiron al lanzarlo.
        const lift = smooth(phase(s, tLift, tLift + 0.6));
        const fling = s > tThrow ? Math.sin(phase(s, tThrow, tThrow + 0.35) * Math.PI) : 0;
        const holding = s > tLift - 0.3 && s < tThrow + 0.5 ? lift * (1 - smooth(phase(s, tThrow + 0.2, tThrow + 0.5))) : 0;
        claws.forEach((claw, index) => {
          const snapping = (s > tCrab + 0.9 && s < tCrab + 1.4) || (s > tLift - 0.35 && s < tLift + 0.1);
          claw.rotation.x = -0.1 - holding * 1.1 - fling * 0.9 - (snapping ? Math.abs(Math.sin(s * 14 + index)) * 0.4 : 0);
          claw.getObjectByName('jaw')!.rotation.x = snapping ? Math.abs(Math.sin(s * 22)) * 0.6 : 0;
        });

        // ---- El rival: espera, el cangrejo lo coge, lo lanza y cae en la casilla de salida del jugador ----
        const rivalNear = s > tRide + RIDE - 1;
        let rivalFrame: BotFrame;

        if (s < tLift) {
          rivalFrame = { position: otherHome, heading: headingOf(otherSlot) + Math.PI, face: rivalNear ? 'scared' : 'normal', mood: 'idle' };
        } else if (s < tThrow) {
          // Cogido en alto, pataleando.
          rivalFrame = {
            position: otherHome.clone().lerp(holdAt, lift).add(up(Math.sin(s * 14) * 0.03 * lift)),
            heading: toRival + Math.PI,
            face: 'scared',
            shadow: false,
            override: (parts: MiiParts) => {
              parts.legLeft.rotation.x = Math.sin(s * 18) * 0.7 * lift;
              parts.legRight.rotation.x = -Math.sin(s * 18) * 0.7 * lift;
              parts.armLeft.rotation.set(0, 0, -(1.8 + Math.sin(s * 16) * 0.3));
              parts.armRight.rotation.set(0, 0, 1.8 + Math.sin(s * 16 + 1) * 0.3);
            },
          };
        } else if (s < tThud) {
          // Por los aires dando vueltas hasta la casilla de salida del jugador.
          const u = phase(s, tThrow, tThud);
          const position = holdAt.clone().lerp(demo.home, u);
          position.y = holdAt.y + (demo.home.y - holdAt.y) * u + 4 * 4 * u * (1 - u);
          rivalFrame = { position, heading: toRival + Math.PI, mood: 'fly', face: 'scared', pitch: -u * Math.PI * 3, shadow: false };
        } else {
          const landed = s - tThud;
          const squash = landed < 0.35 ? 1 - Math.sin((landed / 0.35) * Math.PI) * 0.35 : 1;
          rivalFrame = { position: demo.home, heading: demo.heading, mood: landed > 0.35 ? 'dizzy' : 'idle', pose: landed > 0.35 ? 'ground-sit' : 'stand', face: 'dizzy', squash };
        }

        otherAt.copy(rivalFrame.position);
        other.show(time, delta, { ...rivalFrame, scale: appearing(s, period) });
        landDust.show(s - tThud, demo.home, { life: 1.2, spread: 1.1, rise: 0.4, size: 0.9, opacity: 0.7 });
        hopDust.show(s - tHop - HOP, otherHome, { life: 0.8, spread: 0.7, rise: 0.3, size: 0.6, opacity: 0.6 });

        // ---- La camara: sigue al jugador y, al lanzar al rival, se aleja para ver las dos casillas ----
        const wide = smooth(phase(s, tThrow, tThrow + 0.8));
        const apart = stopAt.distanceTo(demo.home);
        view.at.copy(demo.at).lerp(stopAt.clone().lerp(demo.home, 0.5), wide);
        view.heading = s < tRide ? demo.heading : s < tThrow ? point.heading : headingOf(otherSlot);
        view.distance = 6.5 + apart * 0.6 * wide;
        view.height = 3.2 + apart * 0.3 * wide;

        if (demo.arrive(s, period)) {
          return;
        }

        // ---- El jugador ----
        const onBack = () => crabAt.clone().addScaledVector(forwardOf(crabHeading), -0.1).add(up(BACK_HEIGHT + (scuttling ? Math.abs(Math.sin(s * 18)) * 0.04 : 0)));

        if (s < tMount) {
          // Ve llegar al cangrejo y se gira hacia el.
          const turn = smooth(phase(s, tCrab + 0.3, tCrab + 0.8));
          demo.show({ position: demo.home, heading: demo.heading - (Math.PI / 2) * turn, face: s > tCrab + 0.3 ? 'happy' : 'normal' });
          return;
        }

        if (s < tMount + MOUNT) {
          // Se sube de un salto.
          const u = phase(s, tMount, tMount + MOUNT);
          const position = demo.home.clone().lerp(onBack(), u).add(up(Math.sin(u * Math.PI) * 0.7));
          demo.show({ position, heading: demo.heading - Math.PI / 2 + (Math.PI / 2) * u, mood: 'fly', face: 'happy', shadow: false });
          return;
        }

        if (s < tHop) {
          // Encima del cangrejo, de pie, con los brazos arriba.
          const heading = s < tRide ? demo.heading : s < tRide + RIDE ? point.heading : toRival;
          demo.show({
            position: onBack(),
            heading,
            face: s > tLift ? 'angry' : 'happy',
            shadow: false,
            override: (parts: MiiParts) => {
              parts.legLeft.rotation.z = 0.2;
              parts.legRight.rotation.z = -0.2;
              parts.armLeft.rotation.set(0, 0, -(2.3 + Math.sin(s * 7) * 0.3));
              parts.armRight.rotation.set(0, 0, 2.3 + Math.sin(s * 7 + 1.5) * 0.3);
              parts.body.rotation.z = Math.sin(s * 9) * 0.06;
            },
          });
          return;
        }

        if (s < tHop + HOP) {
          // Baja de un salto a la casilla del rival.
          const u = phase(s, tHop, tHop + HOP);
          const from = stopAt.clone().addScaledVector(forwardOf(toRival), -0.1).add(up(BACK_HEIGHT));
          demo.show({ position: from.lerp(otherHome, u).add(up(Math.sin(u * Math.PI) * 0.6)), heading: toRival, mood: 'fly', face: 'happy', shadow: false });
          return;
        }

        demo.show({ position: otherHome, heading: headingOf(otherSlot), mood: s > tHop + HOP + 0.3 ? 'happy' : 'idle', face: 'happy', scale: appearing(s, period) });
      },
    });
  }

  /* ------------------------------ Chiringuito ------------------------------ */
  if (placement.has('bar')) {
    const demo = setup('bar', '#ff8a65');
    const tUmbrella = T_ACT + 0.3;
    const tWalk = tUmbrella + 0.9;
    const tSit = tWalk + 0.7;
    const tSip = tSit + 0.6;
    const tSleep = tSip + 2;
    const tDie = tSleep + 2.6;
    const period = tDie + 2.4;
    const inward = sideOf(demo.heading).negate();
    // Al otro lado del camino (a la izquierda): la sombrilla y la tumbona (mirando al camino).
    const chairAt = ground(demo.home.clone().addScaledVector(inward, 1.25), 0);
    const umbrellaAt = ground(demo.home.clone().addScaledVector(inward, 1.9).addScaledVector(forwardOf(demo.heading), 0.5), 0);
    const facingPath = Math.atan2(-inward.x, -inward.z);
    const umbrella = new T.Group();
    const pole = new T.Mesh(new T.CylinderGeometry(0.035, 0.035, 2, 6), material('#f5f5f5'));
    pole.position.y = 1;
    umbrella.add(pole);
    const canopy = new T.Mesh(new T.ConeGeometry(1.1, 0.45, 12, 1, true), new T.MeshStandardMaterial({ map: stripes(T, ['#e53935', '#ffffff'], 12), side: T.DoubleSide, roughness: 0.7 }));
    canopy.position.y = 2;
    canopy.castShadow = true;
    umbrella.add(canopy);
    umbrella.position.copy(umbrellaAt);
    umbrella.rotation.z = 0.12;
    scene.add(umbrella);
    const chair = new T.Group();
    const cloth = new T.MeshStandardMaterial({ map: stripes(T, ['#1e88e5', '#ffffff'], 6), roughness: 0.8, side: T.DoubleSide });
    const seat = new T.Mesh(new T.BoxGeometry(0.55, 0.04, 0.6), cloth);
    seat.position.set(0, 0.3, 0.05);
    chair.add(seat);
    const back = new T.Mesh(new T.BoxGeometry(0.55, 0.04, 0.6), cloth);
    back.position.set(0, 0.55, -0.35);
    back.rotation.x = -1.05;
    chair.add(back);
    const frame = material('#8d6e63');

    for (const [x, z] of [
      [-0.25, 0.3],
      [0.25, 0.3],
      [-0.25, -0.3],
      [0.25, -0.3],
    ]) {
      const leg = new T.Mesh(new T.CylinderGeometry(0.02, 0.02, 0.3, 4), frame);
      leg.position.set(x, 0.15, z);
      chair.add(leg);
    }

    chair.position.copy(chairAt);
    chair.rotation.y = facingPath;
    scene.add(chair);
    const drink = new T.Group();
    const cup = new T.Mesh(new T.CylinderGeometry(0.06, 0.045, 0.16, 10), new T.MeshStandardMaterial({ color: '#ffb74d', transparent: true, opacity: 0.85, roughness: 0.2 }));
    drink.add(cup);
    const straw = new T.Mesh(new T.CylinderGeometry(0.008, 0.008, 0.2, 4), material('#e91e63'));
    straw.position.set(0.02, 0.12, 0);
    straw.rotation.z = 0.3;
    drink.add(straw);
    const lemon = new T.Mesh(new T.CylinderGeometry(0.04, 0.04, 0.01, 10), material('#cddc39'));
    lemon.position.set(-0.05, 0.08, 0);
    lemon.rotation.z = Math.PI / 2;
    drink.add(lemon);
    drink.visible = false;
    scene.add(drink);
    const zTexture = textTexture(T, 'Z', '#ffffff', 64);
    const zees = Array.from({ length: 3 }, () => {
      const sprite = new T.Sprite(new T.SpriteMaterial({ map: zTexture, transparent: true, depthWrite: false }));
      sprite.visible = false;
      scene.add(sprite);
      return sprite;
    });
    const bonus = new T.Mesh(
      new T.BoxGeometry(0.32, 0.32, 0.32),
      [1, 6, 2, 5, 3, 4].map((value) => new T.MeshStandardMaterial({ map: diceFaceTexture(T, value), roughness: 0.35 })),
    );
    bonus.visible = false;
    scene.add(bonus);
    const plus = new T.Sprite(new T.SpriteMaterial({ map: textTexture(T, '+1', '#ffd23f', 128), transparent: true, depthWrite: false }));
    plus.visible = false;
    scene.add(plus);
    const bonusSparkle = new Puffs(T, scene, soft, 8, '#fff2a8', 191);
    const walk = new Route([demo.home.clone(), chairAt.clone().addScaledVector(inward, -0.45).setY(demo.home.y)]);
    const seatAt = chairAt.clone().add(up(0.12));

    register('bar', {
      period,
      livePeriod: tDie + 1.8,
      shot: () => demo.camera.shot(demo.home.clone().lerp(chairAt, 0.5), demo.heading, 5.5, 2.6),
      run: (s, time, delta) => {
        demo.frame(time, delta);
        demo.activate(s);
        cue(tUmbrella, 'muelle', { rate: 0.8 });
        cue(tUmbrella + 0.25, 'muelle', { rate: 1.1, gain: 0.7 });
        cue(tSit, 'atrapar', { gain: 0.5 });
        cue(tSip + 0.3, 'chapoteo', { rate: 2, gain: 0.3 });

        for (let snore = tSleep + 0.2; snore < tDie + 1.5; snore += 1.7) {
          cue(snore, 'ronquido');
        }

        cue(tDie, 'magia');

        const fade = 1 - smooth(phase(s, period - 0.6, period));
        const pop = (at: number) => Math.max(0.001, spring(s - at, 5, 9) * fade);
        umbrella.scale.setScalar(pop(tUmbrella));
        umbrella.visible = s > tUmbrella;
        chair.scale.setScalar(pop(tUmbrella + 0.25));
        chair.visible = s > tUmbrella + 0.25;
        // Zzz que suben mientras duerme.
        zees.forEach((sprite, index) => {
          const t = (s - tSleep - index * 0.6) % 1.8;
          sprite.visible = s > tSleep + index * 0.6 && fade > 0.5;
          sprite.position.copy(seatAt).add(new T.Vector3(0.2 + t * 0.15, 1.05 + t * 0.6, 0)).addScaledVector(inward, -0.1);
          sprite.scale.setScalar(0.2 + t * 0.12);
          (sprite.material as ThreeModule.SpriteMaterial).opacity = Math.min(1, t * 4) * (1 - t / 1.8);
        });
        // Dado extra: aparece dando vueltas encima mientras sigue durmiendo.
        bonus.visible = s > tDie;
        bonus.position.copy(seatAt).add(up(1.9 + Math.sin(s * 2.5) * 0.08));
        bonus.rotation.set(s * 1.5, s * 2.2, 0);
        bonus.scale.setScalar(pop(tDie));
        plus.visible = s > tDie + 0.2;
        plus.position.copy(bonus.position).addScaledVector(sideOf(demo.heading), -0.45).add(up(0.1));
        plus.scale.setScalar(0.45 * pop(tDie + 0.2));
        bonusSparkle.show(s > tDie ? (s - tDie) % 1.1 : -1, bonus.position, { life: 1.1, spread: 0.6, rise: 0.5, size: 0.3, opacity: 0.9 });

        const right = sideOf(facingPath);
        const sipping = s > tSip && s < tSleep ? Math.max(0, Math.sin((s - tSip) * 2.4)) : 0;
        drink.visible = s > tSit && fade > 0.01;
        drink.position.copy(seatAt).addScaledVector(right, 0.24).addScaledVector(forwardOf(facingPath), 0.16 - sipping * 0.08).add(up(0.62 + sipping * 0.22));

        if (demo.arrive(s, period)) {
          drink.visible = false;
          return;
        }

        if (s < tWalk) {
          demo.show({ position: demo.home, heading: demo.heading + phase(s, tUmbrella, tWalk) * angleDiff(demo.heading, Math.atan2(inward.x, inward.z)), face: 'happy' });
          return;
        }

        if (s < tSit) {
          const point = walk.at(phase(s, tWalk, tSit) * walk.length);
          demo.show({ position: point.position, heading: point.heading, mood: 'walk', face: 'happy' });
          return;
        }

        // Tumbado en la tumbona: bebe y se queda dormido.
        const asleep = smooth(phase(s, tSleep - 0.3, tSleep + 0.3));
        demo.show({
          position: seatAt,
          heading: facingPath,
          pose: 'sit',
          face: asleep > 0.5 ? 'tired' : 'happy',
          scale: appearing(s, period),
          override: (parts: MiiParts) => {
            parts.body.rotation.x = -0.45 - asleep * 0.15;
            parts.head.rotation.x = -0.2 - asleep * 0.25 + Math.sin(s * 1.6) * 0.04 * asleep;
            parts.armRight.rotation.set(-0.9 - sipping * 1.2, 0, 0.25);
            parts.armLeft.rotation.set(-2.6 * asleep, 0, -0.5 * asleep);
          },
        });
      },
    });
  }

  return kit.runner;
}

