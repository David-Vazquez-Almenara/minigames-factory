import type * as ThreeModule from 'three';
import {
  BRIDGE_OFFSET,
  CELL,
  COLUMNS,
  GORGE_INNER,
  GORGE_OUTER,
  ISLAND_SPOTS,
  MIN_X,
  MIN_Z,
  PathSample,
  ROWS,
  SEA_FLOOR,
  bridgeDeckY,
  clearance,
  coastDistance,
  fbm,
  gorgeCenter,
  islandTerrain,
  nearestOnMain,
  pathDirection,
  smoothstep,
  terrainHeight,
  terrainSlope,
  naturalHeight,
  zoneAt,
} from './island-terrain';
import { tileSlots } from './island-tiles';

/*
 * Todo lo que no se mueve de La isla: terreno, mar, cielo, el camino, los puentes del desfiladero, la cascada,
 * el cortijo, la caldera, la pedrera, el faro, el muelle, el naufragio, el arco de roca, la vegetacion y las nubes.
 * Estilo colorido y suave (tipo juego de fiesta).
 */

type Three = typeof ThreeModule;

export interface IslandWorld {
  /** Animaciones del decorado (olas, cascada, vapor, geiser, nubes, barco). */
  update(time: number): void;
  /** Deja el puente roto (o entero). */
  setBridgeBroken(broken: boolean): void;
  /** Hojas de la cancela del cortijo (se ocultan cuando alguien la abre). */
  gate: ThreeModule.Group;
  /** La roca grande de la pedrera (la que baja rodando). */
  boulder: ThreeModule.Mesh;
  /** Donde esta la gaviota (en su nido, junto al faro). */
  gullSpot: ThreeModule.Vector3;
  /** Piezas del decorado que se mueven en los eventos (puentes, cofres, cancela, geiser y rocas). */
  rigs: IslandRigs;
}

/** Media pasarela de un puente: cuelga de su cabeza (`pivot`) y se extiende hacia el centro (`tipDir`). */
export interface BridgeHalf {
  group: ThreeModule.Group;
  pivot: ThreeModule.Vector3;
  tipDir: ThreeModule.Vector3;
  /** Tablas (posicion y giro de reposo en `userData.base`, relativos a la cabeza). */
  planks: ThreeModule.Mesh[];
}

export interface BridgeRig {
  /** Lado del camino (ahora solo hay uno, encima del camino). */
  side: -1 | 1;
  halves: [BridgeHalf, BridgeHalf];
  /** Centro de cada tabla de oeste a este (en reposo). */
  deck: ThreeModule.Vector3[];
}

export interface ChestRig {
  group: ThreeModule.Group;
  /** Tapa con la bisagra detras (rotation.x negativo = abrir). */
  lid: ThreeModule.Group;
}

export interface GeyserRig {
  jet: ThreeModule.Mesh;
  mound: ThreeModule.Mesh;
  x: number;
  z: number;
  /** Altura del suelo en el geiser. */
  base: number;
  /** Mientras es true, el chorro lo mueve un evento (no el ciclo normal). */
  busy: boolean;
}

export interface IslandRigs {
  bridges: BridgeRig[];
  chests: ChestRig[];
  /** Las dos hojas de la cancela (bisagra en su origen; local +X hacia el centro). */
  gateLeaves: ThreeModule.Group[];
  geyser: GeyserRig;
  /** Rocas de la pedrera (la 0 es la grande que rueda; `userData.home`). */
  rocks: ThreeModule.Mesh[];
  gull: GullRig;
}

export interface GullRig {
  group: ThreeModule.Group;
  head: ThreeModule.Object3D;
  /** Alas (izquierda, derecha): rotation.z = lado * angulo para abrirlas. */
  wings: ThreeModule.Group[];
  /** Posicion en el nido. */
  home: ThreeModule.Vector3;
  /** Mientras es true, la mueve un evento (no respira ni gira la cabeza sola). */
  busy: boolean;
}

/** Aleatorio con semilla: el decorado sale igual en todos los navegadores. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function buildIslandWorld(T: Three, scene: ThreeModule.Scene): IslandWorld {
  const random = seeded(20261207);
  const animations: Array<(time: number) => void> = [];
  const terrain = islandTerrain();
  const materials = new Map<string, ThreeModule.MeshStandardMaterial>();

  /** Material liso de un color (compartido). */
  const paint = (color: string, options: { flat?: boolean; rough?: number; emissive?: string } = {}) => {
    const key = `${color}|${options.flat ? 1 : 0}|${options.rough ?? 0.85}|${options.emissive || ''}`;
    let material = materials.get(key);

    if (!material) {
      material = new T.MeshStandardMaterial({
        color,
        flatShading: Boolean(options.flat),
        roughness: options.rough ?? 0.85,
        emissive: options.emissive || '#000000',
        emissiveIntensity: options.emissive ? 0.5 : 0,
      });
      materials.set(key, material);
    }

    return material;
  };

  const mesh = (geometry: ThreeModule.BufferGeometry, material: ThreeModule.Material, shadows = true) => {
    const result = new T.Mesh(geometry, material);
    result.castShadow = shadows;
    result.receiveShadow = true;
    return result;
  };

  const ground = (x: number, z: number) => terrainHeight(x, z);

  /** Roca con forma irregular (icosaedro deformado con ruido). */
  const rockGeometry = (seed: number, detail = 1, roughness = 0.28) => {
    const geometry = new T.IcosahedronGeometry(1, detail);
    const position = geometry.attributes['position'] as ThreeModule.BufferAttribute;

    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const y = position.getY(index);
      const z = position.getZ(index);
      const scale = 1 + fbm(x * 1.7 + seed, z * 1.7 + y * 1.3, seed, 3) * roughness * 2;
      position.setXYZ(index, x * scale, y * scale, z * scale);
    }

    geometry.computeVertexNormals();
    return geometry;
  };

  /**
   * Repite un modelo (grupo de mallas) muchas veces con pocas llamadas de dibujo: una malla instanciada por pieza.
   * Las piezas con `userData.palette` reciben un color distinto por copia.
   */
  const instances = (template: ThreeModule.Object3D, transforms: ThreeModule.Matrix4[], shadows = true) => {
    if (!transforms.length) {
      return;
    }

    template.updateMatrixWorld(true);
    const color = new T.Color();
    const matrix = new T.Matrix4();
    template.traverse((child) => {
      const part = child as ThreeModule.Mesh;

      if (!part.isMesh) {
        return;
      }

      const palette = part.userData['palette'] as string[] | undefined;
      const instanced = new T.InstancedMesh(part.geometry, part.material, transforms.length);
      instanced.castShadow = shadows;
      instanced.receiveShadow = true;
      transforms.forEach((transform, index) => {
        matrix.multiplyMatrices(transform, part.matrixWorld);
        instanced.setMatrixAt(index, matrix);

        if (palette) {
          instanced.setColorAt(index, color.set(palette[Math.floor(seeded(index * 7919 + palette.length)() * palette.length)]));
        }
      });
      scene.add(instanced);
    });
  };

  const place = (x: number, y: number, z: number, rotation = 0, scale = 1, scaleY = scale) =>
    new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(0, rotation, 0)), new T.Vector3(scale, scaleY, scale));

  /* ------------------------------ Cielo y mar ------------------------------ */

  const skyGeometry = new T.SphereGeometry(420, 32, 16);
  const skyColors: number[] = [];
  const skyTop = new T.Color('#4fb1f2');
  const skyLow = new T.Color('#d6f1ff');
  const skyPosition = skyGeometry.attributes['position'];

  for (let index = 0; index < skyPosition.count; index += 1) {
    const mix = skyLow.clone().lerp(skyTop, smoothstep(0, 220, skyPosition.getY(index)));
    skyColors.push(mix.r, mix.g, mix.b);
  }

  skyGeometry.setAttribute('color', new T.Float32BufferAttribute(skyColors, 3));
  const sky = new T.Mesh(skyGeometry, new T.MeshBasicMaterial({ vertexColors: true, side: T.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -1;
  scene.add(sky);

  const seaGeometry = new T.PlaneGeometry(700, 700, 140, 140);
  seaGeometry.rotateX(-Math.PI / 2);
  const sea = new T.Mesh(
    seaGeometry,
    new T.MeshStandardMaterial({ color: '#2fc0ec', transparent: true, opacity: 0.8, roughness: 0.12, metalness: 0.1 }),
  );
  sea.receiveShadow = true;
  const seaBase = Float32Array.from(seaGeometry.attributes['position'].array as Float32Array);
  scene.add(sea);
  animations.push((time) => {
    const attribute = seaGeometry.attributes['position'] as ThreeModule.BufferAttribute;
    const array = attribute.array as Float32Array;

    for (let index = 0; index < array.length; index += 3) {
      const x = seaBase[index];
      const z = seaBase[index + 2];
      array[index + 1] = Math.sin(x * 0.16 + time * 0.9) * 0.07 + Math.cos(z * 0.2 + time * 0.75) * 0.06;
    }

    attribute.needsUpdate = true;
    seaGeometry.computeVertexNormals();
  });

  const seaFloor = new T.Mesh(new T.PlaneGeometry(900, 900), new T.MeshBasicMaterial({ color: '#147fb0' }));
  seaFloor.rotation.x = -Math.PI / 2;
  seaFloor.position.y = SEA_FLOOR - 0.05;
  scene.add(seaFloor);

  /* -------------------------------- Terreno -------------------------------- */

  const C = (hex: string) => new T.Color(hex);
  const palette = {
    seabed: C('#e6d39a'),
    deep: C('#2b93b4'),
    foam: C('#fff8e6'),
    sand: C('#f7e2a2'),
    wetSand: C('#ecd08e'),
    jungle: C('#46b83e'),
    jungleDark: C('#2f9a36'),
    beachGrass: C('#8fd14f'),
    meadow: C('#9fd85b'),
    meadowDry: C('#cfd86b'),
    ash: C('#7b6a62'),
    burnt: C('#a7a85c'),
    scree: C('#aaa59b'),
    capeGrass: C('#72cf58'),
    sandstone: C('#d89b63'),
    sandstoneDark: C('#b97c4d'),
    granite: C('#9d978d'),
    dirt: C('#d9b57a'),
  };

  const vertexColor = (target: ThreeModule.Color, x: number, z: number, h: number, slope: number, pathDistance: number) => {
    const noise = fbm(x * 0.3, z * 0.3, 41, 3);
    const zone = zoneAt(x, z);

    if (h < 0.05) {
      target.copy(palette.seabed).lerp(palette.deep, smoothstep(0.1, 3, -h));
      // Espuma en la orilla.
      target.lerp(palette.foam, (1 - smoothstep(0, 0.35, Math.abs(h + 0.12))) * 0.6);
      return;
    }

    let grass: ThreeModule.Color;

    switch (zone) {
      case 'jungle':
        grass = palette.jungle.clone().lerp(palette.jungleDark, smoothstep(-0.1, 0.4, noise));
        break;
      case 'beach':
        grass = palette.beachGrass.clone().lerp(palette.jungle, smoothstep(0, 0.5, noise));
        break;
      case 'cortijo':
        grass = palette.meadow.clone().lerp(palette.meadowDry, smoothstep(0.05, 0.45, noise));
        break;
      case 'caldera': {
        const inner = 1 - smoothstep(4.5, 7, Math.hypot(x - ISLAND_SPOTS.caldera.x, z - ISLAND_SPOTS.caldera.z));
        grass = palette.burnt.clone().lerp(palette.ash, Math.max(inner, smoothstep(0.1, 0.5, noise) * 0.5));
        break;
      }
      case 'pedrera':
        grass = palette.capeGrass.clone().lerp(palette.scree, smoothstep(-0.2, 0.3, noise) * 0.8);
        break;
      default:
        grass = palette.capeGrass.clone().lerp(palette.meadow, smoothstep(0, 0.5, noise));
    }

    // Roca en las pendientes (arenisca con vetas; granito en la pedrera y en la caldera).
    const strata = 0.92 + Math.sin(h * 2.4 + noise * 2) * 0.08;
    const rock = (zone === 'pedrera' || zone === 'caldera' ? palette.granite : palette.sandstone.clone().lerp(palette.sandstoneDark, smoothstep(0, 0.5, noise))).clone().multiplyScalar(strata);
    const coast = coastDistance(x, z);
    const sandAmount = (1 - smoothstep(0.7, 1.4, h)) * (1 - smoothstep(4, 7, coast));
    target.copy(grass).lerp(palette.sand, sandAmount).lerp(palette.wetSand, (1 - smoothstep(0.05, 0.4, h)) * 0.6);
    target.lerp(rock, smoothstep(0.75, 1.15, slope));
    // Tierra pisada alrededor del camino (la cinta del camino va encima).
    target.lerp(palette.dirt, (1 - smoothstep(1.3, 2.6, pathDistance)) * 0.75);
  };

  {
    const stride = COLUMNS + 1;
    const count = (ROWS + 1) * stride;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const color = new T.Color();
    const heights = terrain.heights;
    const at = (row: number, column: number) => heights[Math.min(ROWS, Math.max(0, row)) * stride + Math.min(COLUMNS, Math.max(0, column))];

    for (let row = 0; row <= ROWS; row += 1) {
      for (let column = 0; column <= COLUMNS; column += 1) {
        const index = row * stride + column;
        const x = MIN_X + column * CELL;
        const z = MIN_Z + row * CELL;
        const h = heights[index];
        const slope = Math.hypot(at(row, column + 1) - at(row, column - 1), at(row + 1, column) - at(row - 1, column)) / (2 * CELL);
        positions[index * 3] = x;
        positions[index * 3 + 1] = h;
        positions[index * 3 + 2] = z;
        vertexColor(color, x, z, h, slope, terrain.pathDistance[index]);
        colors[index * 3] = color.r;
        colors[index * 3 + 1] = color.g;
        colors[index * 3 + 2] = color.b;
      }
    }

    const indices: number[] = [];

    for (let row = 0; row < ROWS; row += 1) {
      for (let column = 0; column < COLUMNS; column += 1) {
        const a = row * stride + column;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;

        // El fondo del mar lejos de la costa lo pone el plano del fondo.
        if (Math.max(heights[a], heights[b], heights[c], heights[d]) <= SEA_FLOOR + 0.02) {
          continue;
        }

        indices.push(a, c, b, b, c, d);
      }
    }

    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const land = new T.Mesh(geometry, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
    land.receiveShadow = true;
    land.castShadow = true;
    scene.add(land);
  }

  /* -------------------------------- Camino --------------------------------- */

  const pathTexture = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256;
    const context = canvas.getContext('2d')!;
    const gradient = context.createLinearGradient(0, 0, 128, 0);
    gradient.addColorStop(0, '#c99c62');
    gradient.addColorStop(0.12, '#e2bf86');
    gradient.addColorStop(0.5, '#ecd09a');
    gradient.addColorStop(0.88, '#e2bf86');
    gradient.addColorStop(1, '#c99c62');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 256);
    const dots = seeded(77);

    for (let index = 0; index < 260; index += 1) {
      const x = 8 + dots() * 112;
      const y = dots() * 256;
      const radius = 1 + dots() * 3.2;
      context.fillStyle = dots() < 0.5 ? 'rgba(170,125,75,0.45)' : 'rgba(255,240,205,0.6)';
      context.beginPath();
      context.ellipse(x, y, radius, radius * 0.75, dots() * 3, 0, Math.PI * 2);
      context.fill();
    }

    const texture = new T.CanvasTexture(canvas);
    texture.colorSpace = T.SRGBColorSpace;
    texture.wrapT = T.RepeatWrapping;
    texture.anisotropy = 8;
    return texture;
  })();
  const pathMaterial = new T.MeshStandardMaterial({ map: pathTexture, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

  /** Cinta lisa que sigue un camino (salta los tramos que no van por el suelo). */
  const ribbon = (points: PathSample[], halfWidth: number, skip: (point: PathSample) => boolean) => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let run = -1;
    let distance = 0;

    points.forEach((point, index) => {
      if (skip(point)) {
        run = -1;
        return;
      }

      const direction = pathDirection(points, index);
      const nx = -direction.z;
      const nz = direction.x;
      const vertex = positions.length / 3;

      if (index > 0) {
        distance += Math.hypot(point.x - points[index - 1].x, point.z - points[index - 1].z);
      }

      for (const side of [-1, 1]) {
        const x = point.x + nx * halfWidth * side;
        const z = point.z + nz * halfWidth * side;
        positions.push(x, Math.max(point.y + 0.03, ground(x, z) + 0.02), z);
        uvs.push(side < 0 ? 0 : 1, distance / (halfWidth * 2));
      }

      if (run >= 0) {
        indices.push(vertex - 2, vertex, vertex - 1, vertex - 1, vertex, vertex + 1);
      }

      run = vertex;
    });

    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const strip = new T.Mesh(geometry, pathMaterial);
    strip.receiveShadow = true;
    scene.add(strip);
  };

  ribbon(terrain.main, 1.2, (point) => point.bridge);
  ribbon(terrain.detour, 0.82, (point) => point.stones);

  // Piedrecitas a los lados del camino principal.
  {
    const pebble = new T.Mesh(rockGeometry(3, 0, 0.2), paint('#ffffff', { flat: true }));
    pebble.userData['palette'] = ['#c9c2b4', '#b5ad9e', '#ddd5c4', '#a99f8f'];
    const transforms: ThreeModule.Matrix4[] = [];

    for (let index = 0; index < terrain.main.length; index += 5) {
      const point = terrain.main[index];

      // Ni en los puentes ni junto a sus cabezas.
      const nearHead = Math.min(Math.abs(index - terrain.bridge.westIndex), Math.abs(index - terrain.bridge.eastIndex)) < 24;

      if (point.bridge || nearHead || random() < 0.35) {
        continue;
      }

      const direction = pathDirection(terrain.main, index);
      const side = random() < 0.5 ? -1 : 1;
      const offset = 1.35 + random() * 0.35;
      const x = point.x - direction.z * offset * side;
      const z = point.z + direction.x * offset * side;
      const scale = 0.12 + random() * 0.14;
      transforms.push(place(x, ground(x, z) + scale * 0.3, z, random() * 6, scale, scale * 0.7));
    }

    instances(pebble, transforms, false);
  }

  /* ----------------------------- El Desfiladero ---------------------------- */

  const bridge = terrain.bridge;
  const westHead = bridge.west;
  const eastHead = bridge.east;
  const spanLength = bridge.length;
  const span = { x: eastHead.x - westHead.x, z: eastHead.z - westHead.z };
  const across = bridge.north;
  const wood = paint('#b07a45');
  const woodDark = paint('#7d5230');
  const rope = paint('#e8cf98');
  /** Si (x, z) esta en los puentes o a menos de `margin` de ellos (para no poner nada que estorbe). */
  const nearBridge = (x: number, z: number, margin: number) => {
    const t = (x - westHead.x) * bridge.along.x + (z - westHead.z) * bridge.along.z;
    const side = Math.abs((x - westHead.x) * across.x + (z - westHead.z) * across.z);
    return t > -margin && t < spanLength + margin && side < BRIDGE_OFFSET + 0.8 + margin;
  };

  // Un puente colgante sobre el camino (en la partida puede romperse al cruzarlo). Son dos mitades que cuelgan de su
  // cabeza (para poder partirlo por el centro y que caigan).
  const bridgeRigs: BridgeRig[] = [];
  const plankGeometry = new T.BoxGeometry(1.5, 0.09, 0.27);
  const plankColors = ['#b07a45', '#a06c3b', '#bf8a52'];
  const up = new T.Vector3(0, 1, 0);

  for (const sideSign of [-1, 1] as const) {
    const steps = Math.round(spanLength / 0.34);

    // Antes habia dos puentes: el primero ya no se hace, pero se gastan sus numeros al azar para que el resto del
    // decorado (arboles, rocas...) siga saliendo igual.
    if (sideSign < 0) {
      for (let step = 0; step <= steps; step += 1) {
        random();
      }

      continue;
    }

    const offset = 0;
    const deck: ThreeModule.Vector3[] = [];

    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps;
      deck.push(new T.Vector3(westHead.x + span.x * t + across.x * offset, bridgeDeckY(bridge, t), westHead.z + span.z * t + across.z * offset));
    }

    const spanDirection = new T.Vector3(span.x, 0, span.z).normalize();
    const halves = [deck[0], deck[deck.length - 1]].map((end, half) => {
      const group = new T.Group();
      group.position.copy(end);
      scene.add(group);
      return { group, pivot: end.clone(), tipDir: spanDirection.clone().multiplyScalar(half === 0 ? 1 : -1), planks: [] as ThreeModule.Mesh[] };
    }) as [BridgeHalf, BridgeHalf];
    const halfOf = (index: number) => (index < deck.length / 2 ? 0 : 1);

    deck.forEach((point, index) => {
      const next = deck[Math.min(deck.length - 1, index + 1)];
      const previous = deck[Math.max(0, index - 1)];
      const matrix = new T.Matrix4().lookAt(previous, next, up);
      matrix.setPosition(point);
      matrix.multiply(new T.Matrix4().makeRotationY((random() - 0.5) * 0.08));
      const plank = mesh(plankGeometry, paint(plankColors[Math.floor(seeded(index * 7919 + 3)() * 3)]));
      matrix.decompose(plank.position, plank.quaternion, plank.scale);
      const half = halves[halfOf(index)];
      plank.position.sub(half.pivot);
      plank.userData['base'] = { position: plank.position.clone(), quaternion: plank.quaternion.clone() };
      half.group.add(plank);
      half.planks.push(plank);
    });

    for (const railSide of [-1, 1]) {
      const rail = deck.map((point) => new T.Vector3(point.x + across.x * 0.78 * railSide, point.y + 0.95, point.z + across.z * 0.78 * railSide));
      // La cuerda de arriba cuelga menos que la pasarela.
      rail.forEach((point, index) => (point.y += Math.sin((index / (rail.length - 1)) * Math.PI) * 0.35));

      // Una cuerda por mitad (de la cabeza al centro), para que cada una caiga con su mitad.
      halves.forEach((half, halfIndex) => {
        const points = rail.filter((_point, index) => halfOf(index) === halfIndex).map((point) => point.clone().sub(half.pivot));
        half.group.add(mesh(new T.TubeGeometry(new T.CatmullRomCurve3(points), 30, 0.045, 5), rope));
      });

      for (let index = 0; index < deck.length; index += 4) {
        const bottom = deck[index].clone().add(new T.Vector3(across.x * 0.78 * railSide, 0, across.z * 0.78 * railSide));
        const height = rail[index].y - bottom.y;
        const hanger = mesh(new T.CylinderGeometry(0.02, 0.02, height, 4), rope, false);
        const half = halves[halfOf(index)];
        hanger.position.set(bottom.x, bottom.y + height / 2, bottom.z).sub(half.pivot);
        half.group.add(hanger);
      }

      for (const end of [deck[0], deck[deck.length - 1]]) {
        const post = mesh(new T.CylinderGeometry(0.13, 0.16, 1.9, 7), woodDark);
        post.position.set(end.x + across.x * 0.8 * railSide, end.y + 0.55, end.z + across.z * 0.8 * railSide);
        scene.add(post);
      }
    }

    bridgeRigs.push({ side: sideSign, halves, deck });
  }

  // Piedras para cruzar el agua (camino de abajo).
  {
    const stone = new T.Mesh(new T.CylinderGeometry(0.5, 0.62, 3, 9), paint('#ffffff', { rough: 0.9 }));
    stone.userData['palette'] = ['#b8afa0', '#a59c8c', '#c7bfb0'];
    const transforms: ThreeModule.Matrix4[] = [];
    let last = -Infinity;
    let walked = 0;

    terrain.detour.forEach((point, index) => {
      if (index > 0) {
        walked += Math.hypot(point.x - terrain.detour[index - 1].x, point.z - terrain.detour[index - 1].z);
      }

      if (point.stones && walked - last > 0.95) {
        last = walked;
        transforms.push(place(point.x, 0.3 - 1.5, point.z, random() * 6, 0.9 + random() * 0.2, 1));
      }
    });

    instances(stone, transforms);
  }

  // Barandilla de cuerda en la repisa del camino de abajo (del lado del precipicio).
  {
    const posts: ThreeModule.Matrix4[] = [];
    let railPoints: ThreeModule.Vector3[] = [];
    const flush = () => {
      if (railPoints.length > 2) {
        scene.add(mesh(new T.TubeGeometry(new T.CatmullRomCurve3(railPoints), railPoints.length * 4, 0.035, 4), rope, false));
      }

      railPoints = [];
    };

    for (let index = 6; index < terrain.detour.length - 6; index += 6) {
      const point = terrain.detour[index];

      // Solo en la repisa de la pared (ni arriba en la meseta ni cerca de los puentes).
      const onWall = Math.abs(point.x - gorgeCenter(point.z)) < GORGE_OUTER - 0.3;

      if (point.stones || point.y < 0.9 || !onWall || nearBridge(point.x, point.z, 2.5)) {
        flush();
        continue;
      }

      const direction = pathDirection(terrain.detour, index);
      let nx = -direction.z;
      let nz = direction.x;

      // Del lado del centro del desfiladero.
      if ((gorgeCenter(point.z) - point.x) * nx < 0) {
        nx = -nx;
        nz = -nz;
      }

      const x = point.x + nx * 0.85;
      const z = point.z + nz * 0.85;

      if (index % 12 === 0) {
        posts.push(place(x, point.y + 0.4, z));
      }

      railPoints.push(new T.Vector3(x, point.y + 0.75, z));
    }

    flush();
    instances(mesh(new T.CylinderGeometry(0.06, 0.07, 0.9, 5), woodDark), posts);
  }

  // Rocas grandes pegadas a las paredes del desfiladero (para que se vean como acantilados).
  {
    const boulder = new T.Mesh(rockGeometry(11, 1, 0.3), paint('#ffffff', { flat: true }));
    boulder.userData['palette'] = ['#d39a62', '#c58955', '#dfae7a', '#b67a4a'];
    const transforms: ThreeModule.Matrix4[] = [];

    for (let z = -26; z <= 26; z += 1.6) {
      for (const sideSign of [-1, 1]) {
        const top = terrainHeight(gorgeCenter(z) + (GORGE_OUTER + 1) * sideSign, z);
        const y = random() * Math.max(0.5, top - 0.8);
        // Donde la pared llega a esa altura (para que la roca quede incrustada, no flotando).
        let x = gorgeCenter(z) + GORGE_INNER * sideSign;

        for (let side = GORGE_INNER; side <= GORGE_OUTER + 1; side += 0.15) {
          x = gorgeCenter(z) + side * sideSign;

          if (terrainHeight(x, z) >= y) {
            break;
          }
        }

        if (top < 1.5 || clearance(x, z) < 1.8 || nearBridge(x, z, 4.5)) {
          continue;
        }

        const scale = 0.9 + random() * 1.1;
        transforms.push(
          new T.Matrix4().compose(
            new T.Vector3(x, y, z),
            new T.Quaternion().setFromEuler(new T.Euler(random() * 3, random() * 3, random() * 3)),
            new T.Vector3(scale * 0.8, scale * 1.3, scale),
          ),
        );
      }
    }

    instances(boulder, transforms);
  }

  // Cascada: cae desde la meseta oeste al agua del desfiladero.
  {
    const z = 9;
    const center = gorgeCenter(z);
    const topX = center - GORGE_OUTER - 0.4;
    const topY = terrainHeight(topX - 1, z) + 0.05;
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 128;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#7fdcff';
    context.fillRect(0, 0, 64, 128);
    const streaks = seeded(5);

    for (let index = 0; index < 40; index += 1) {
      context.fillStyle = `rgba(255,255,255,${0.35 + streaks() * 0.5})`;
      context.fillRect(streaks() * 64, streaks() * 128, 2 + streaks() * 4, 12 + streaks() * 30);
    }

    const texture = new T.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = T.RepeatWrapping;
    texture.colorSpace = T.SRGBColorSpace;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const segments = 18;

    for (let step = 0; step <= segments; step += 1) {
      const t = step / segments;
      const x = topX + 0.2 + Math.sin(t * Math.PI * 0.5) * 2.2;
      const y = lerp(topY, -0.1, t * t * 0.6 + t * 0.4);

      for (const side of [-1, 1]) {
        positions.push(x, y, z + side * (1 + t * 0.35));
        uvs.push(side < 0 ? 0 : 1, t * 2);
      }

      if (step > 0) {
        const base = step * 2;
        indices.push(base - 2, base - 1, base, base - 1, base + 1, base);
      }
    }

    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const fall = new T.Mesh(
      geometry,
      new T.MeshStandardMaterial({ map: texture, transparent: true, opacity: 0.92, side: T.DoubleSide, emissive: '#2a9ccc', emissiveIntensity: 0.35, roughness: 0.2 }),
    );
    scene.add(fall);
    // Roca que tapa donde nace el agua (sale de debajo de ella).
    const source = mesh(rockGeometry(13, 1, 0.25), paint('#d39a62', { flat: true }));
    source.position.set(topX + 0.1, topY + 0.35, z);
    source.scale.set(1.5, 1.1, 1.9);
    source.rotation.set(0.3, 0.8, 0.1);
    scene.add(source);
    const foam: ThreeModule.Mesh[] = [];

    for (let index = 0; index < 4; index += 1) {
      const puff = new T.Mesh(new T.SphereGeometry(0.6, 10, 8), new T.MeshStandardMaterial({ color: '#ffffff', transparent: true, opacity: 0.85 }));
      puff.position.set(topX + 2.2 + (random() - 0.5) * 1.4, 0.05, z + (random() - 0.5) * 2);
      puff.scale.set(1.2, 0.4, 1.2);
      scene.add(puff);
      foam.push(puff);
    }

    animations.push((time) => {
      texture.offset.y = -time * 1.6;
      foam.forEach((puff, index) => puff.scale.setScalar(0.9 + Math.sin(time * 4 + index * 1.7) * 0.25).setY(0.35));
    });
  }

  /* ---------------------------- Playa del Muelle --------------------------- */

  const start = terrain.main[0];
  {
    const pier = new T.Group();
    const length = 13;

    for (let index = 0; index < length / 0.4; index += 1) {
      const board = mesh(new T.BoxGeometry(2.2, 0.12, 0.36), index % 3 ? wood : paint('#a06c3b'));
      board.position.set(0, 0.62, index * 0.4);
      pier.add(board);
    }

    for (let index = 0; index <= length; index += 2.2) {
      for (const x of [-1, 1]) {
        const post = mesh(new T.CylinderGeometry(0.12, 0.12, 4, 6), woodDark);
        post.position.set(x, -1, index);
        pier.add(post);
      }
    }

    pier.position.set(start.x, 0, start.z + 1.2);
    scene.add(pier);

    // Velero amarrado (se mece con las olas).
    const boat = new T.Group();
    const hullGeometry = new T.BoxGeometry(1.6, 0.8, 4, 1, 1, 4);
    const hullPosition = hullGeometry.attributes['position'] as ThreeModule.BufferAttribute;

    for (let index = 0; index < hullPosition.count; index += 1) {
      const z = hullPosition.getZ(index);
      const y = hullPosition.getY(index);
      const taper = z > 0.6 ? 1 - (z - 0.6) / 1.5 : 1;
      hullPosition.setX(index, hullPosition.getX(index) * Math.max(0.05, taper) * (y < 0 ? 0.65 : 1));
    }

    hullGeometry.computeVertexNormals();
    const hull = mesh(hullGeometry, paint('#ffffff'));
    hull.position.y = 0.25;
    boat.add(hull);
    const stripe = mesh(new T.BoxGeometry(1.62, 0.14, 2.6), paint('#e53935'));
    stripe.position.set(0, 0.45, -0.6);
    boat.add(stripe);
    const mast = mesh(new T.CylinderGeometry(0.06, 0.06, 4, 6), woodDark);
    mast.position.y = 2.4;
    boat.add(mast);
    const sailGeometry = new T.BufferGeometry();
    sailGeometry.setAttribute('position', new T.Float32BufferAttribute([0, 0.8, -1.5, 0, 4.2, 0, 0, 0.8, 0.1], 3));
    sailGeometry.computeVertexNormals();
    const sail = mesh(sailGeometry, new T.MeshStandardMaterial({ color: '#fffaf0', side: T.DoubleSide }));
    boat.add(sail);
    const holder = new T.Group();
    holder.add(boat);
    holder.position.set(start.x + 2.8, 0, start.z + 12);
    holder.rotation.y = 0.15;
    scene.add(holder);
    animations.push((time) => {
      boat.position.y = Math.sin(time * 1.3) * 0.08;
      boat.rotation.z = Math.sin(time * 1.1) * 0.06;
      boat.rotation.x = Math.sin(time * 0.8) * 0.03;
    });

    // Chiringuito con techo de paja, mostrador y taburetes.
    const bar = new T.Group();
    const counter = mesh(new T.BoxGeometry(3, 1, 1.2), paint('#9c6a3a'));
    counter.position.y = 0.5;
    bar.add(counter);
    const top = mesh(new T.BoxGeometry(3.3, 0.12, 1.5), paint('#6e4424'));
    top.position.y = 1.05;
    bar.add(top);
    const thatch = mesh(new T.ConeGeometry(2.6, 1.3, 8), paint('#e7bd5a'));
    thatch.position.y = 3.1;
    bar.add(thatch);

    for (const x of [-1.3, 1.3]) {
      for (const z of [-0.9, 0.9]) {
        const pole = mesh(new T.CylinderGeometry(0.08, 0.08, 2.6, 6), woodDark);
        pole.position.set(x, 1.3, z);
        bar.add(pole);
      }
    }

    for (const x of [-0.9, 0, 0.9]) {
      const stool = mesh(new T.CylinderGeometry(0.22, 0.22, 0.1, 10), paint('#e53935'));
      stool.position.set(x, 0.7, 1.1);
      bar.add(stool);
      const leg = mesh(new T.CylinderGeometry(0.04, 0.04, 0.7, 5), paint('#eeeeee'));
      leg.position.set(x, 0.35, 1.1);
      bar.add(leg);
    }

    const sign = mesh(new T.BoxGeometry(2, 0.5, 0.08), paint('#29b6f6'));
    sign.position.set(0, 2.2, 1);
    bar.add(sign);
    const barX = start.x + 8.5;
    const barZ = start.z + 1.5;
    bar.position.set(barX, ground(barX, barZ), barZ);
    scene.add(bar);

    // Sombrillas y toallas por la playa.
    [
      [start.x - 6, start.z + 3.5, '#ef5350'],
      [start.x + 13, start.z + 3, '#42a5f5'],
      [start.x + 16.5, start.z + 2, '#ffca28'],
      [start.x - 10, start.z + 1.5, '#ab47bc'],
    ].forEach(([x, z, color]) => {
      const ux = x as number;
      const uz = z as number;
      const height = ground(ux, uz);

      if (height < 0.15) {
        return;
      }

      const umbrella = new T.Group();
      const canopy = mesh(new T.ConeGeometry(1.2, 0.45, 10), paint(color as string));
      canopy.position.y = 1.9;
      umbrella.add(canopy);
      const stick = mesh(new T.CylinderGeometry(0.035, 0.035, 2, 5), paint('#ffffff'));
      stick.position.y = 1;
      umbrella.add(stick);
      const towel = mesh(new T.BoxGeometry(0.8, 0.03, 1.6), paint(color as string), false);
      towel.position.set(0.9, 0.02, 0.4);
      towel.rotation.y = 0.3;
      umbrella.add(towel);
      umbrella.position.set(ux, height, uz);
      umbrella.rotation.z = 0.08;
      scene.add(umbrella);
    });
  }

  /* -------------------------- Cala del Naufragio --------------------------- */

  const chestRigs: ChestRig[] = [];
  {
    // (El barco ya no esta: solo quedan los cofres en la arena.)
    const spot = ISLAND_SPOTS.wreck;

    // Los tres cofres en la arena, delante del barco.
    const chestPoint = nearestOnMain(spot.x, spot.z).point;
    [-2, 0, 2].forEach((offset, index) => {
      const chest = new T.Group();
      const box = mesh(new T.BoxGeometry(0.9, 0.55, 0.6), paint(['#8b5a2b', '#7a4a22', '#94622f'][index]));
      box.position.y = 0.28;
      chest.add(box);
      // Tapa con la bisagra en el borde de atras.
      const hinge = new T.Group();
      hinge.position.set(0, 0.55, -0.3);
      chest.add(hinge);
      const lid = mesh(new T.CylinderGeometry(0.3, 0.3, 0.9, 10, 1, false, 0, Math.PI), paint(['#8b5a2b', '#7a4a22', '#94622f'][index]));
      lid.rotation.z = Math.PI / 2;
      lid.position.z = 0.3;
      hinge.add(lid);
      // Por dentro: madera oscura y los dos laterales (al abrirla no se ve hueca).
      const lidInside = mesh(new T.CylinderGeometry(0.29, 0.29, 0.89, 10, 1, true, 0, Math.PI), new T.MeshStandardMaterial({ color: '#4a2c14', roughness: 0.9, side: T.BackSide }), false);
      lidInside.rotation.z = Math.PI / 2;
      lidInside.position.z = 0.3;
      hinge.add(lidInside);

      for (const x of [-0.443, 0.443]) {
        const cap = mesh(new T.CircleGeometry(0.295, 10, 0, Math.PI), new T.MeshStandardMaterial({ color: ['#8b5a2b', '#7a4a22', '#94622f'][index], roughness: 0.85, side: T.DoubleSide }), false);
        cap.rotation.y = Math.PI / 2;
        cap.position.set(x, 0, 0.3);
        hinge.add(cap);
      }
      // Bandas doradas tambien en la tapa (se abren con ella).
      for (const x of [-0.3, 0.3]) {
        const lidBand = mesh(new T.CylinderGeometry(0.315, 0.315, 0.08, 10, 1, false, 0, Math.PI), paint('#f5c242', { rough: 0.4 }));
        lidBand.rotation.z = Math.PI / 2;
        lidBand.position.set(x, 0, 0.3);
        hinge.add(lidBand);
      }

      // Interior oscuro (se ve al abrir).
      const inside = mesh(new T.PlaneGeometry(0.8, 0.5), paint('#2b1a0c'), false);
      inside.rotation.x = -Math.PI / 2;
      inside.position.y = 0.558;
      chest.add(inside);
      chestRigs.push({ group: chest, lid: hinge });

      for (const x of [-0.3, 0.3]) {
        const band = mesh(new T.BoxGeometry(0.08, 0.6, 0.62), paint('#f5c242', { rough: 0.4 }));
        band.position.set(x, 0.3, 0);
        chest.add(band);
      }

      const lock = mesh(new T.BoxGeometry(0.16, 0.18, 0.05), paint('#f5c242', { rough: 0.4 }));
      lock.position.set(0, 0.5, 0.32);
      chest.add(lock);
      const x = lerp(chestPoint.x, spot.x, 0.45) + offset;
      const z = lerp(chestPoint.z, spot.z, 0.45);
      chest.position.set(x, ground(x, z), z);
      chest.rotation.y = Math.PI + (random() - 0.5) * 0.4;
      scene.add(chest);
    });
  }

  /* ------------------------------ Arco de roca ----------------------------- */

  {
    const spot = ISLAND_SPOTS.arch;
    const { point, index } = nearestOnMain(spot.x, spot.z);
    const direction = pathDirection(terrain.main, index);
    const nx = -direction.z;
    const nz = direction.x;
    const curve: ThreeModule.Vector3[] = [];

    for (let step = 0; step <= 16; step += 1) {
      const angle = (step / 16) * Math.PI;
      const sideways = -Math.cos(angle) * 3.6;
      const x = point.x + nx * sideways;
      const z = point.z + nz * sideways;
      const base = Math.min(ground(x, z), point.y) - 1.5;
      const top = point.y + 6.4;
      curve.push(new T.Vector3(x, step === 0 || step === 16 ? base : lerp(base, top, Math.pow(Math.sin(angle), 0.55)), z));
    }

    const geometry = new T.TubeGeometry(new T.CatmullRomCurve3(curve), 64, 1.45, 12);
    const position = geometry.attributes['position'] as ThreeModule.BufferAttribute;
    const colors: number[] = [];
    const color = new T.Color();

    for (let vertex = 0; vertex < position.count; vertex += 1) {
      const x = position.getX(vertex);
      const y = position.getY(vertex);
      const z = position.getZ(vertex);
      const bump = fbm(x * 0.6, z * 0.6 + y * 0.5, 61, 3) * 0.55;
      position.setXYZ(vertex, x + bump * nx, y + bump * 0.6, z + bump * nz);
      color.copy(palette.sandstone).lerp(palette.sandstoneDark, 0.5 + Math.sin(y * 2.2) * 0.5).multiplyScalar(0.95 + bump * 0.2);
      colors.push(color.r, color.g, color.b);
    }

    geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    scene.add(mesh(geometry, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })));
  }

  // Farallones en el mar (columnas de roca con hierba arriba).
  {
    const stacks: Array<[number, number, number]> = [
      [-23, 26, 7],
      [-17.5, 24.5, 4.5],
      [-30, 28, 5.5],
      [77, 9, 9],
      [75, -12, 6],
      [52, -20, 5],
    ];
    stacks.forEach(([x, z, height], index) => {
      if (coastDistance(x, z) > -1.5) {
        return;
      }

      const geometry = new T.CylinderGeometry(1.4, 2.2, height + 3, 10, 6);
      const position = geometry.attributes['position'] as ThreeModule.BufferAttribute;

      for (let vertex = 0; vertex < position.count; vertex += 1) {
        const vx = position.getX(vertex);
        const vy = position.getY(vertex);
        const vz = position.getZ(vertex);
        const scale = 1 + fbm(vx * 0.8 + index, vy * 0.6 + vz * 0.8, 71, 3) * 0.45;
        position.setXYZ(vertex, vx * scale, vy, vz * scale);
      }

      geometry.computeVertexNormals();
      const stack = mesh(geometry, paint(index % 2 ? '#c98b57' : '#d79c66', { flat: true }));
      stack.position.set(x, (height + 3) / 2 - 3, z);
      scene.add(stack);
      const cap = mesh(new T.SphereGeometry(1.5, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), paint('#5cc24a'));
      cap.position.set(x, height, z);
      cap.scale.set(1, 0.45, 1);
      scene.add(cap);
    });
  }

  /* ------------------------------- El Cortijo ------------------------------ */

  const roofGeometry = (width: number, height: number, length: number) => {
    const shape = new T.Shape();
    shape.moveTo(-width / 2, 0);
    shape.lineTo(width / 2, 0);
    shape.lineTo(0, height);
    shape.lineTo(-width / 2, 0);
    const geometry = new T.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false });
    geometry.translate(0, 0, -length / 2);
    return geometry;
  };

  {
    const spot = ISLAND_SPOTS.cortijo;
    const house = new T.Group();
    const white = paint('#fbf6ec');
    const terracotta = paint('#d8643a');
    const blue = paint('#2f6fd6');
    const body = mesh(new T.BoxGeometry(4.6, 3, 7.5), white);
    body.position.y = 1.5;
    house.add(body);
    const roof = mesh(roofGeometry(5.4, 1.7, 8.2), terracotta);
    roof.position.y = 3;
    house.add(roof);
    const wing = mesh(new T.BoxGeometry(4, 2.3, 3.6), white);
    wing.position.set(3.6, 1.15, -1.6);
    house.add(wing);
    const wingRoof = mesh(roofGeometry(4.6, 1.2, 4.1), terracotta);
    wingRoof.rotation.y = Math.PI / 2;
    wingRoof.position.set(3.6, 2.3, -1.6);
    house.add(wingRoof);
    const chimney = mesh(new T.BoxGeometry(0.6, 1.6, 0.6), white);
    chimney.position.set(0.9, 4.2, -2.4);
    house.add(chimney);
    const chimneyCap = mesh(new T.BoxGeometry(0.8, 0.15, 0.8), terracotta);
    chimneyCap.position.set(0.9, 5.05, -2.4);
    house.add(chimneyCap);
    const plinth = mesh(new T.BoxGeometry(4.7, 0.45, 7.6), paint('#e8d6b5'));
    plinth.position.y = 0.2;
    house.add(plinth);
    // Fachada que mira al camino (+X local): puerta, ventanas con rejas y macetas.
    const door = mesh(new T.BoxGeometry(0.1, 1.9, 1.1), blue);
    door.position.set(2.32, 0.95, 0.4);
    house.add(door);

    for (const z of [-2.2, 2.6]) {
      const window = mesh(new T.BoxGeometry(0.1, 0.9, 0.8), paint('#5aa0f0'));
      window.position.set(2.32, 1.8, z);
      house.add(window);
      const frame = mesh(new T.BoxGeometry(0.14, 1.05, 0.95), blue);
      frame.position.set(2.3, 1.8, z);
      house.add(frame);

      for (const offset of [-0.25, 0, 0.25]) {
        const pot = mesh(new T.CylinderGeometry(0.1, 0.08, 0.18, 6), terracotta, false);
        pot.position.set(2.45, 1.28, z + offset);
        house.add(pot);
        const flower = mesh(new T.SphereGeometry(0.11, 6, 5), paint(offset === 0 ? '#ff4f8b' : '#ff3b3b'), false);
        flower.position.set(2.45, 1.45, z + offset);
        house.add(flower);
      }
    }

    const toPath = nearestOnMain(spot.x, spot.z).point;
    house.position.set(spot.x, ground(spot.x, spot.z) - 0.1, spot.z);
    house.rotation.y = Math.atan2(toPath.z - spot.z, toPath.x - spot.x) * -1;
    scene.add(house);

    // Pozo.
    const well = new T.Group();
    const ring = mesh(new T.CylinderGeometry(0.75, 0.8, 0.8, 14, 1, true), paint('#f2ece0'));
    ring.material = paint('#f2ece0');
    (ring.material as ThreeModule.MeshStandardMaterial).side = T.DoubleSide;
    ring.position.y = 0.4;
    well.add(ring);
    const water = mesh(new T.CircleGeometry(0.7, 14), paint('#3aa7d8'), false);
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.55;
    well.add(water);

    for (const x of [-0.7, 0.7]) {
      const post = mesh(new T.BoxGeometry(0.12, 1.6, 0.12), woodDark);
      post.position.set(x, 1.2, 0);
      well.add(post);
    }

    const wellRoof = mesh(roofGeometry(1.9, 0.6, 1.2), terracotta);
    wellRoof.rotation.y = Math.PI / 2;
    wellRoof.position.y = 2;
    well.add(wellRoof);
    const wellSpot = ISLAND_SPOTS.well;
    well.position.set(wellSpot.x, ground(wellSpot.x, wellSpot.z), wellSpot.z);
    scene.add(well);

    // Pacas de paja.
    [
      [spot.x - 4, spot.z + 5],
      [spot.x - 2.6, spot.z + 6.2],
      [spot.x + 7, spot.z - 2],
    ].forEach(([x, z]) => {
      const bale = mesh(new T.CylinderGeometry(0.6, 0.6, 1, 14), paint('#f0c64e'));
      bale.rotation.z = Math.PI / 2;
      bale.rotation.y = random() * 3;
      bale.position.set(x, ground(x, z) + 0.58, z);
      scene.add(bale);
    });
  }

  // La cancela: muros de piedra a los dos lados del camino y la puerta en medio.
  const gate = new T.Group();
  {
    const { point, index } = nearestOnMain(ISLAND_SPOTS.gate.x, ISLAND_SPOTS.gate.z);
    const direction = pathDirection(terrain.main, index);
    const nx = -direction.z;
    const nz = direction.x;
    const angle = Math.atan2(nx, nz);
    const stone = new T.Mesh(new T.BoxGeometry(0.85, 0.5, 0.65), paint('#ffffff', { flat: true }));
    stone.userData['palette'] = ['#cfc6b6', '#b9b0a0', '#ddd4c2', '#a89f8f'];
    const stones: ThreeModule.Matrix4[] = [];

    for (const sideSign of [-1, 1]) {
      for (let offset = 2.15; offset < 10; offset += 0.82) {
        const x = point.x + nx * offset * sideSign;
        const z = point.z + nz * offset * sideSign;
        const base = ground(x, z);

        // El muro se acaba donde el terreno empieza a caer (no baja por la ladera).
        if (base < 0.4 || terrainSlope(x, z) > 0.45 || Math.abs(base - point.y) > 1 || (offset > 2.5 && clearance(x, z) < 1.5)) {
          break;
        }

        for (let course = 0; course < 2; course += 1) {
          // La fila de arriba, desplazada hacia fuera (nunca hacia la cancela).
          const shift = course ? 0.4 * sideSign : 0;
          stones.push(
            new T.Matrix4().compose(
              new T.Vector3(x + nx * shift, base + 0.22 + course * 0.48, z + nz * shift),
              new T.Quaternion().setFromEuler(new T.Euler((random() - 0.5) * 0.15, angle + Math.PI / 2 + (random() - 0.5) * 0.2, 0)),
              new T.Vector3(1, 0.9 + random() * 0.3, 1),
            ),
          );
        }
      }

      const pillar = mesh(new T.BoxGeometry(0.6, 1.9, 0.6), paint('#fbf6ec'));
      pillar.position.set(point.x + nx * 1.4 * sideSign, point.y + 0.95, point.z + nz * 1.4 * sideSign);
      pillar.rotation.y = angle;
      scene.add(pillar);
      const cap = mesh(new T.ConeGeometry(0.5, 0.4, 4), paint('#d8643a'));
      cap.position.set(pillar.position.x, point.y + 2.1, pillar.position.z);
      cap.rotation.y = angle + Math.PI / 4;
      scene.add(cap);
    }

    instances(stone, stones);

    for (const sideSign of [-1, 1]) {
      const leaf = new T.Group();

      for (const y of [0.35, 0.85, 1.3]) {
        const bar = mesh(new T.BoxGeometry(1.15, 0.14, 0.08), paint('#2e7d32'));
        bar.position.set(0.6, y, 0);
        leaf.add(bar);
      }

      for (const x of [0.08, 1.12]) {
        const upright = mesh(new T.BoxGeometry(0.12, 1.3, 0.1), paint('#1b5e20'));
        upright.position.set(x, 0.8, 0);
        leaf.add(upright);
      }

      const brace = mesh(new T.BoxGeometry(1.4, 0.1, 0.08), paint('#2e7d32'));
      brace.position.set(0.6, 0.8, 0);
      brace.rotation.z = 0.7 * sideSign;
      leaf.add(brace);
      leaf.position.set(point.x + nx * 1.1 * sideSign, point.y, point.z + nz * 1.1 * sideSign);
      leaf.rotation.y = angle + (sideSign < 0 ? -Math.PI / 2 : Math.PI / 2);
      gate.add(leaf);
    }

    scene.add(gate);
  }

  /* ------------------------------- La Caldera ------------------------------ */

  let geyserRig: GeyserRig;
  {
    const center = ISLAND_SPOTS.caldera;
    // Agua caliente: tres azules.
    const poolColors = ['#2fd0f0', '#4fdcf2', '#22b8e8'];
    const pools = ISLAND_SPOTS.pools.map((pool, index) => [pool.x, pool.z, poolColors[index % poolColors.length], pool.radius] as [number, number, string, number]);
    const steam: Array<{ sprite: ThreeModule.Sprite; x: number; z: number; base: number; phase: number }> = [];
    const steamTexture = (() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const context = canvas.getContext('2d')!;
      const gradient = context.createRadialGradient(32, 32, 2, 32, 32, 32);
      gradient.addColorStop(0, 'rgba(255,255,255,0.9)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      context.fillStyle = gradient;
      context.fillRect(0, 0, 64, 64);
      return new T.CanvasTexture(canvas);
    })();

    pools.forEach(([x, z, color, radius]) => {
      // Borde de piedra hundido en el suelo (el suelo alrededor esta allanado).
      const base = ground(x, z);
      const rim = mesh(new T.CylinderGeometry(radius + 0.35, radius + 0.6, 0.7, 20), paint('#efe0c0'), false);
      rim.position.set(x, base - 0.1, z);
      scene.add(rim);
      const water = mesh(new T.CircleGeometry(radius, 18), paint(color, { rough: 0.15, emissive: color }), false);
      water.rotation.x = -Math.PI / 2;
      // Por encima de la tapa del borde (que llega a base + 0.25).
      water.position.set(x, base + 0.27, z);
      scene.add(water);

      for (let index = 0; index < 3; index += 1) {
        const sprite = new T.Sprite(new T.SpriteMaterial({ map: steamTexture, transparent: true, depthWrite: false }));
        sprite.scale.setScalar(1.6);
        scene.add(sprite);
        steam.push({ sprite, x, z, base: base + 0.3, phase: random() * 3 + index });
      }
    });

    // El geiser: monticulo con boca y un chorro que sale cada pocos segundos.
    const spot = ISLAND_SPOTS.geyser;
    const geyserBase = ground(spot.x, spot.z);
    const mound = mesh(new T.CylinderGeometry(0.6, 1.5, 0.8, 14), paint('#d9cdb0'));
    mound.position.set(spot.x, geyserBase + 0.3, spot.z);
    scene.add(mound);
    const mouth = mesh(new T.CircleGeometry(0.5, 12), paint('#4fd6f0', { emissive: '#4fd6f0' }), false);
    mouth.rotation.x = -Math.PI / 2;
    mouth.position.set(spot.x, geyserBase + 0.72, spot.z);
    scene.add(mouth);
    const jet = mesh(
      new T.CylinderGeometry(0.22, 0.45, 1, 10, 1, true),
      new T.MeshStandardMaterial({ color: '#dff7ff', transparent: true, opacity: 0.8, emissive: '#9be7ff', emissiveIntensity: 0.4 }),
      false,
    );
    scene.add(jet);
    geyserRig = { jet, mound, x: spot.x, z: spot.z, base: geyserBase, busy: false };
    steam.push({ sprite: new T.Sprite(new T.SpriteMaterial({ map: steamTexture, transparent: true, depthWrite: false })), x: spot.x, z: spot.z, base: geyserBase + 0.8, phase: 0 });
    scene.add(steam[steam.length - 1].sprite);

    // Rocas oscuras alrededor.
    const dark = new T.Mesh(rockGeometry(21, 0, 0.3), paint('#ffffff', { flat: true }));
    dark.userData['palette'] = ['#5e504a', '#6d5f57', '#4d423d'];
    const darkRocks: ThreeModule.Matrix4[] = [];

    for (let index = 0; index < 40; index += 1) {
      const angle = random() * Math.PI * 2;
      const distance = 2 + random() * 8;
      const x = center.x + Math.cos(angle) * distance;
      const z = center.z + Math.sin(angle) * distance;

      // Lejos del camino, de las pozas y del geiser (que no los tapen).
      const free = [...ISLAND_SPOTS.pools, { ...ISLAND_SPOTS.geyser, radius: 1.5 }].every((pool) => Math.hypot(pool.x - x, pool.z - z) > pool.radius + 1.8);

      if (clearance(x, z) > 1.8 && free) {
        const scale = 0.25 + random() * 0.6;
        darkRocks.push(place(x, ground(x, z) + scale * 0.2, z, random() * 6, scale, scale * 0.8));
      }
    }

    instances(dark, darkRocks);

    animations.push((time) => {
      const cycle = time % 7;
      const height = cycle < 2.4 ? Math.sin((cycle / 2.4) * Math.PI) * 6 : 0.05;

      if (!geyserRig.busy) {
        jet.visible = height > 0.1;
        jet.scale.set(1, height, 1);
        jet.position.set(spot.x, geyserBase + 0.7 + height / 2, spot.z);
      }

      steam.forEach((puff) => {
        const t = (time * 0.35 + puff.phase) % 1;
        puff.sprite.position.set(puff.x + Math.sin(time + puff.phase) * 0.3, puff.base + t * 3.2, puff.z);
        puff.sprite.scale.setScalar(1 + t * 2);
        (puff.sprite.material as ThreeModule.SpriteMaterial).opacity = Math.sin(t * Math.PI) * 0.55;
      });
    });
  }

  /* ------------------------------- La Pedrera ------------------------------ */

  let boulder: ThreeModule.Mesh;
  let pedreraRocks: ThreeModule.Mesh[] = [];
  {
    const spot = ISLAND_SPOTS.boulders;
    const base = ground(spot.x, spot.z);
    const gray = paint('#9e978c', { flat: true });
    const sizes = [1.25, 0.9, 1, 0.75, 0.85];
    // Las rocas en la repisa llana, la grande delante (la que rueda) y el resto detras.
    const toPath = nearestOnMain(spot.x, spot.z).point;
    const facing = Math.atan2(toPath.z - spot.z, toPath.x - spot.x);
    const local = (forward: number, sideways: number) => ({
      x: spot.x + Math.cos(facing) * forward - Math.sin(facing) * sideways,
      z: spot.z + Math.sin(facing) * forward + Math.cos(facing) * sideways,
    });
    const layout: Array<[number, number]> = [
      [0.9, 0],
      [-0.6, 1.7],
      [-0.7, -1.6],
      [-1.9, 0.3],
      [0.4, -1.9],
    ];
    const rocks = sizes.map((size, index) => {
      const at = local(layout[index][0], layout[index][1]);
      const rock = mesh(rockGeometry(31 + index, 1, 0.22), gray);
      rock.scale.setScalar(size);
      rock.position.set(at.x, base + size * 0.75, at.z);
      rock.rotation.set(index, index * 2, 0);
      scene.add(rock);
      return rock;
    });
    boulder = rocks[0];
    rocks.forEach((rock) => {
      rock.userData['home'] = rock.position.clone();
      rock.userData['homeRotation'] = rock.rotation.clone();
    });
    pedreraRocks = rocks;

    // Valla de troncos en arco delante de las rocas (por el lado del camino), siguiendo el suelo.
    const posts: ThreeModule.Vector3[] = [];

    for (let index = -3; index <= 3; index += 1) {
      const angle = facing + index * 0.27;
      const x = spot.x + Math.cos(angle) * (spot.radius - 0.2);
      const z = spot.z + Math.sin(angle) * (spot.radius - 0.2);
      posts.push(new T.Vector3(x, ground(x, z), z));
    }

    const up = new T.Vector3(0, 1, 0);

    posts.forEach((foot, index) => {
      const post = mesh(new T.CylinderGeometry(0.1, 0.13, 1.5, 7), woodDark);
      post.position.set(foot.x, foot.y + 0.55, foot.z);
      scene.add(post);
      const next = posts[index + 1];

      if (!next) {
        return;
      }

      for (const height of [0.45, 0.95]) {
        const from = foot.clone().setY(foot.y + height);
        const to = next.clone().setY(next.y + height);
        const length = from.distanceTo(to);
        const log = mesh(new T.CylinderGeometry(0.08, 0.08, length + 0.2, 6), wood);
        log.position.copy(from).add(to).multiplyScalar(0.5);
        log.quaternion.setFromUnitVectors(up, to.clone().sub(from).normalize());
        scene.add(log);
      }
    });
  }

  /* ------------------------------ Cabo del Faro ---------------------------- */

  /** Gaviota gigante (mira hacia +Z). La cabeza va en un grupo aparte para que pueda girarla. */
  const buildGull = () => {
    const gull = new T.Group();
    const white = paint('#ffffff', { rough: 0.7 });
    const gray = paint('#a9b8c3', { rough: 0.7 });
    const black = paint('#2a2f35', { rough: 0.6 });
    const orange = paint('#ff9f1c', { rough: 0.6 });
    const add = (parent: ThreeModule.Object3D, geometry: ThreeModule.BufferGeometry, material: ThreeModule.Material, position: [number, number, number], scale: [number, number, number] = [1, 1, 1], rotation: [number, number, number] = [0, 0, 0]) => {
      const part = mesh(geometry, material);
      part.position.set(...position);
      part.scale.set(...scale);
      part.rotation.set(...rotation);
      parent.add(part);
      return part;
    };
    const ball = (radius: number) => new T.SphereGeometry(radius, 28, 20);

    // Cuerpo, pecho y cola.
    add(gull, ball(0.85), white, [0, 1.02, 0], [1, 0.92, 1.3]);
    add(gull, ball(0.6), white, [0, 1.05, 0.55]);
    add(gull, new T.ConeGeometry(0.38, 0.9, 16), gray, [0, 1.15, -1.25], [1.3, 1, 0.35], [-Math.PI / 2 + 0.25, 0, 0]);
    add(gull, new T.ConeGeometry(0.22, 0.45, 16), black, [0, 1.06, -1.68], [1.3, 1, 0.35], [-Math.PI / 2 + 0.25, 0, 0]);

    // Alas plegadas con las puntas negras (y un puntito blanco). Cada una cuelga de su hombro (para batirlas).
    const wings: ThreeModule.Group[] = [];

    for (const side of [-1, 1]) {
      const wing = new T.Group();
      wing.position.set(side * 0.62, 1.5, -0.2);
      gull.add(wing);
      wings.push(wing);
      add(wing, ball(0.62), gray, [side * 0.16, -0.35, 0], [0.22, 0.55, 1.2], [0.15, 0, side * 0.12]);
      add(wing, ball(0.38), black, [side * 0.18, -0.3, -0.9], [0.2, 0.32, 0.8], [0.2, 0, side * 0.1]);
      add(wing, ball(0.07), white, [side * 0.25, -0.26, -1.08]);
      // Patas y pies palmeados.
      add(gull, new T.CylinderGeometry(0.06, 0.06, 0.5, 8), orange, [side * 0.28, 0.27, 0.1]);
      add(gull, new T.ConeGeometry(0.2, 0.45, 3), orange, [side * 0.28, 0.04, 0.32], [1, 1, 0.3], [Math.PI / 2, 0, 0]);
    }

    // Cabeza: pico ganchudo con la mancha roja, ojos grandes y cejas de enfado.
    const head = new T.Group();
    head.position.set(0, 1.95, 0.75);
    gull.add(head);
    add(head, ball(0.55), white, [0, 0, 0]);
    add(head, ball(0.46), white, [0, -0.4, -0.15]);
    add(head, new T.ConeGeometry(0.17, 0.75, 16), paint('#ffc21a', { rough: 0.5 }), [0, -0.08, 0.75], [1, 1, 1], [Math.PI / 2 + 0.15, 0, 0]);
    add(head, new T.ConeGeometry(0.12, 0.5, 16), paint('#ffae00', { rough: 0.5 }), [0, -0.2, 0.64], [1, 1, 1], [Math.PI / 2 - 0.1, 0, 0]);
    add(head, ball(0.06), paint('#e53935'), [0, -0.23, 0.8]);

    for (const side of [-1, 1]) {
      add(head, ball(0.16), white, [side * 0.24, 0.1, 0.43]);
      add(head, ball(0.085), black, [side * 0.25, 0.1, 0.57]);
      add(head, ball(0.03), white, [side * 0.22, 0.14, 0.64]);
      add(head, new T.BoxGeometry(0.28, 0.07, 0.07), paint('#37474f'), [side * 0.24, 0.31, 0.47], [1, 1, 1], [0, 0, side * 0.35]);
    }

    gull.userData['head'] = head;
    gull.userData['wings'] = wings;
    return gull;
  };

  const goal = terrain.main[terrain.main.length - 1];
  const lighthouseSpot = ISLAND_SPOTS.lighthouse;
  const gullSpot = new T.Vector3(lerp(goal.x, lighthouseSpot.x, 0.45), 0, lerp(goal.z, lighthouseSpot.z, 0.45) + 2.2);
  gullSpot.y = ground(gullSpot.x, gullSpot.z);
  let gullRig: GullRig;
  {
    const lighthouse = new T.Group();
    const plinth = mesh(new T.CylinderGeometry(2, 2.3, 0.7, 14), paint('#d6d0c4'));
    plinth.position.y = 0.35;
    lighthouse.add(plinth);
    const rings = 6;

    for (let index = 0; index < rings; index += 1) {
      const radiusBottom = 1.35 - index * 0.1;
      const ring = mesh(new T.CylinderGeometry(radiusBottom - 0.1, radiusBottom, 1.1, 18), paint(index % 2 ? '#e53935' : '#ffffff'));
      ring.position.y = 1.25 + index * 1.1;
      lighthouse.add(ring);
    }

    const balcony = mesh(new T.CylinderGeometry(1.15, 1.15, 0.16, 18), paint('#37474f'));
    balcony.position.y = 7.4;
    lighthouse.add(balcony);
    const railing = mesh(new T.TorusGeometry(1.1, 0.04, 6, 24), paint('#37474f'));
    railing.rotation.x = Math.PI / 2;
    railing.position.y = 7.9;
    lighthouse.add(railing);
    const lantern = mesh(new T.CylinderGeometry(0.7, 0.7, 1, 12), new T.MeshStandardMaterial({ color: '#fff59d', emissive: '#ffeb3b', emissiveIntensity: 1 }));
    lantern.position.y = 8;
    lighthouse.add(lantern);
    const roof = mesh(new T.ConeGeometry(0.95, 1.1, 12), paint('#c62828'));
    roof.position.y = 9.05;
    lighthouse.add(roof);
    const ball = mesh(new T.SphereGeometry(0.15, 8, 6), paint('#ffd54f'));
    ball.position.y = 9.7;
    lighthouse.add(ball);
    lighthouse.position.set(lighthouseSpot.x, ground(lighthouseSpot.x, lighthouseSpot.z) - 0.15, lighthouseSpot.z);
    scene.add(lighthouse);
    // Nido y gaviota gigante.
    const nest = mesh(new T.TorusGeometry(1.25, 0.42, 8, 20), paint('#9a6b3c', { flat: true }));
    nest.rotation.x = Math.PI / 2;
    nest.position.set(gullSpot.x, gullSpot.y + 0.3, gullSpot.z);
    scene.add(nest);
    const gull = buildGull();
    gull.position.set(gullSpot.x, gullSpot.y + 0.2, gullSpot.z);
    gull.rotation.y = Math.atan2(goal.x - gullSpot.x, goal.z - gullSpot.z);
    scene.add(gull);
    gullRig = { group: gull, head: gull.userData['head'], wings: gull.userData['wings'], home: gull.position.clone(), busy: false };
    animations.push((time) => {
      if (gullRig.busy) {
        return;
      }

      // Respira y mira a un lado y a otro.
      gull.scale.set(1.3, 1.3 + Math.sin(time * 2) * 0.02, 1.3);
      (gull.userData['head'] as ThreeModule.Object3D).rotation.y = Math.sin(time * 0.7) * 0.35;
    });
  }

  /* ------------------------- Casa de la playa (referencia) ------------------------- */

  // En chiquitito, en la playa de debajo del geiser: el templete de rayas azules y blancas con la cupula dorada y la
  // puerta de madera en arco, su plataforma blanca con escalones y bancos, y el patio con cuadrados rosas.
  {
    const spot = ISLAND_SPOTS.villa;
    const base = spot.y;
    const group = new T.Group();
    group.position.set(spot.x, base, spot.z);
    scene.add(group);
    const white = paint('#f4f1ea', { rough: 0.7 });

    const stripes = document.createElement('canvas');
    stripes.width = 64;
    stripes.height = 256;
    const stripesContext = stripes.getContext('2d')!;

    for (let band = 0; band < 10; band += 1) {
      stripesContext.fillStyle = band % 2 === 0 ? '#1f4fa3' : '#f5f7fa';
      stripesContext.fillRect(0, band * 25.6, 64, 25.6);
    }

    const stripeMap = new T.CanvasTexture(stripes);
    stripeMap.colorSpace = T.SRGBColorSpace;
    const striped = new T.MeshStandardMaterial({ map: stripeMap, roughness: 0.65 });

    // Plataforma con escalones hacia el patio y bancos.
    const platform = mesh(new T.BoxGeometry(5.2, 0.4, 4), white);
    platform.position.set(0, 0.2, -0.4);
    group.add(platform);

    for (let step = 0; step < 3; step += 1) {
      const stair = mesh(new T.BoxGeometry(2.4, 0.4 - step * 0.13, 0.32), white);
      stair.position.set(0, (0.4 - step * 0.13) / 2, 1.76 + step * 0.32);
      group.add(stair);
    }

    for (const x of [-1.95, 1.95]) {
      const bench = mesh(new T.BoxGeometry(1, 0.22, 0.4), white);
      bench.position.set(x, 0.62, 1.15);
      group.add(bench);
    }

    // El templete: cubo de rayas, cornisa, tambor y cupula dorada.
    const walls = mesh(new T.BoxGeometry(2.3, 2.1, 2.3), striped);
    walls.position.set(0, 0.4 + 1.05, -0.8);
    group.add(walls);
    const cornice = mesh(new T.BoxGeometry(2.55, 0.14, 2.55), white);
    cornice.position.set(0, 2.57, -0.8);
    group.add(cornice);
    const drum = mesh(new T.CylinderGeometry(0.85, 0.9, 0.3, 24), white);
    drum.position.set(0, 2.79, -0.8);
    group.add(drum);
    const dome = mesh(new T.SphereGeometry(0.85, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), new T.MeshStandardMaterial({ color: '#d4a017', metalness: 0.75, roughness: 0.28 }));
    dome.position.set(0, 2.94, -0.8);
    group.add(dome);
    const finial = mesh(new T.SphereGeometry(0.1, 10, 8), dome.material as ThreeModule.Material);
    finial.position.set(0, 3.83, -0.8);
    group.add(finial);

    // Puerta de madera en arco con las dovelas de rayas alrededor.
    const door = document.createElement('canvas');
    door.width = 128;
    door.height = 192;
    const doorContext = door.getContext('2d')!;
    const arch = (radius: number) => {
      doorContext.beginPath();
      doorContext.moveTo(64 - radius, 192);
      doorContext.lineTo(64 - radius, 64);
      doorContext.arc(64, 64, radius, Math.PI, 0);
      doorContext.lineTo(64 + radius, 192);
      doorContext.closePath();
    };

    for (let ring = 0; ring < 14; ring += 1) {
      doorContext.save();
      arch(62);
      doorContext.clip();
      doorContext.fillStyle = ring % 2 === 0 ? '#1f4fa3' : '#f5f7fa';
      doorContext.beginPath();
      doorContext.moveTo(64, 64);
      doorContext.arc(64, 64, 80, Math.PI + (ring / 14) * Math.PI, Math.PI + ((ring + 1) / 14) * Math.PI);
      doorContext.fill();
      doorContext.restore();
    }

    doorContext.fillStyle = '#8a5a2b';
    arch(44);
    doorContext.fill();
    doorContext.strokeStyle = '#5d3b1a';
    doorContext.lineWidth = 4;

    for (let x = 30; x <= 98; x += 17) {
      doorContext.beginPath();
      doorContext.moveTo(x, 40);
      doorContext.lineTo(x, 192);
      doorContext.stroke();
    }

    doorContext.fillStyle = '#e0c068';
    doorContext.beginPath();
    doorContext.arc(78, 130, 5, 0, Math.PI * 2);
    doorContext.fill();
    const doorMap = new T.CanvasTexture(door);
    doorMap.colorSpace = T.SRGBColorSpace;
    const doorway = new T.Mesh(new T.PlaneGeometry(1.05, 1.58), new T.MeshStandardMaterial({ map: doorMap, transparent: true, alphaTest: 0.5, roughness: 0.7 }));
    doorway.position.set(0, 0.4 + 0.79, 0.36);
    group.add(doorway);

    // Patio: cuadrados concentricos rosas sobre blanco, a ras de la arena.
    const patio = document.createElement('canvas');
    patio.width = 256;
    patio.height = 256;
    const patioContext = patio.getContext('2d')!;
    patioContext.fillStyle = '#f4efe6';
    patioContext.fillRect(0, 0, 256, 256);
    patioContext.strokeStyle = '#d2697a';
    patioContext.lineWidth = 9;

    for (let inset = 14; inset < 120; inset += 22) {
      patioContext.strokeRect(inset, inset, 256 - inset * 2, 256 - inset * 2);
    }

    const patioMap = new T.CanvasTexture(patio);
    patioMap.colorSpace = T.SRGBColorSpace;
    const floor = new T.Mesh(
      new T.PlaneGeometry(4.4, 3.2).rotateX(-Math.PI / 2),
      new T.MeshStandardMaterial({ map: patioMap, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    );
    floor.receiveShadow = true;
    floor.position.set(0, 0.03, 3.4);
    group.add(floor);
  }

  /* ------------------------------ Vegetacion ------------------------------- */
  {
    const palms: ThreeModule.Matrix4[] = [];
    const trees: ThreeModule.Matrix4[] = [];
    const olives: ThreeModule.Matrix4[] = [];
    const bushes: ThreeModule.Matrix4[] = [];
    const flowers: ThreeModule.Matrix4[] = [];
    const tufts: ThreeModule.Matrix4[] = [];
    const rocks: ThreeModule.Matrix4[] = [];
    // Sitios donde no se planta nada (con su radio): edificios, desafios y los alrededores de los puentes (para que
    // no tapen la camara).
    const reserved: Array<[{ x: number; z: number }, number]> = [
      [ISLAND_SPOTS.cortijo, 11],
      [ISLAND_SPOTS.well, 4],
      [ISLAND_SPOTS.wreck, 6],
      [ISLAND_SPOTS.lighthouse, 5],
      [ISLAND_SPOTS.boulders, 6],
      [ISLAND_SPOTS.dock, 5],
      [ISLAND_SPOTS.geyser, 3],
      [gullSpot, 4],
      [{ x: start.x + 8.5, z: start.z + 1.5 }, 4],
      ...ISLAND_SPOTS.pools.map((pool) => [pool, pool.radius + 2] as [{ x: number; z: number }, number]),
    ];
    const slots = tileSlots();
    const busy = (x: number, z: number) => reserved.some(([spot, room]) => Math.hypot(spot.x - x, spot.z - z) < room) || nearBridge(x, z, 8);

    for (let attempt = 0; attempt < 26000; attempt += 1) {
      const x = MIN_X + 6 + random() * (-MIN_X * 2 - 12);
      const z = MIN_Z + 14 + random() * (-MIN_Z * 2 - 28);
      // Con la altura de antes de la explanada de la casa de la playa: asi el resto de la isla sale igual que antes.
      const y = naturalHeight(x, z);

      if (y < 0.3) {
        continue;
      }

      const free = clearance(x, z);
      const slope = Math.hypot(naturalHeight(x + 0.6, z) - naturalHeight(x - 0.6, z), naturalHeight(x, z + 0.6) - naturalHeight(x, z - 0.6)) / 1.2;
      const zone = zoneAt(x, z);
      const coast = coastDistance(x, z);
      const roll = random();

      // Nada (ni una mata de hierba) encima o al borde de una casilla.
      const onSlot = slots.some((slot) => Math.abs(slot.x - x) < 2.4 && Math.abs(slot.z - z) < 2.4 && Math.hypot(slot.x - x, slot.z - z) < 2.4);

      if (free < 1.6 || onSlot || busy(x, z) || zone === 'gorge') {
        continue;
      }

      if (coast < 5.5 && y < 2.2 && slope < 0.5 && free > 2.4 && palms.length < 110 && roll < 0.08) {
        palms.push(place(x, y - 0.1, z, random() * 6, 0.85 + random() * 0.45));
      } else if (zone === 'jungle' && slope < 0.85 && free > 2.6 && trees.length < 420 && roll < 0.35) {
        trees.push(place(x, y - 0.1, z, random() * 6, 0.75 + random() * 0.6));
      } else if (zone === 'beach' && y > 1.6 && slope < 0.7 && free > 2.6 && trees.length < 420 && roll < 0.12) {
        trees.push(place(x, y - 0.1, z, random() * 6, 0.7 + random() * 0.4));
      } else if (zone === 'cortijo' && slope < 0.6 && free > 2.8 && olives.length < 46 && roll < 0.05) {
        olives.push(place(x, y - 0.05, z, random() * 6, 0.8 + random() * 0.35));
      } else if ((zone === 'cape' || zone === 'pedrera') && slope < 0.6 && free > 2.6 && trees.length < 420 && roll < 0.025) {
        trees.push(place(x, y - 0.1, z, random() * 6, 0.6 + random() * 0.3));
      }

      if (zone !== 'caldera' && slope < 0.8 && free > 1.8 && roll > 0.6 && roll < 0.66 && bushes.length < 360) {
        bushes.push(place(x, y, z, random() * 6, 0.35 + random() * 0.4, 0.25 + random() * 0.25));
      }

      if ((zone === 'cortijo' || zone === 'cape' || zone === 'jungle') && slope < 0.6 && roll > 0.7 && roll < 0.79 && flowers.length < 900) {
        flowers.push(place(x, y + 0.12, z, 0, 0.08 + random() * 0.05));
      }

      if (zone !== 'caldera' && y > 1 && slope < 0.7 && roll > 0.8 && roll < 0.9 && tufts.length < 1200) {
        tufts.push(place(x, y, z, random() * 6, 0.25 + random() * 0.25));
      }

      if ((zone === 'pedrera' ? roll > 0.88 : roll > 0.985) && rocks.length < 320) {
        const scale = zone === 'pedrera' ? 0.2 + random() * 0.6 : 0.3 + random() * 0.7;
        rocks.push(
          new T.Matrix4().compose(
            new T.Vector3(x, y + scale * 0.15, z),
            new T.Quaternion().setFromEuler(new T.Euler(random() * 3, random() * 3, random() * 3)),
            new T.Vector3(scale, scale * 0.65, scale),
          ),
        );
      }
    }

    // Claro delante de los cofres (del lado de la camara): ni arboles ni palmeras que la tapen. Se quitan despues de
    // plantar para no cambiar el resto de la vegetacion.
    {
      const chestSlot = slots.find((slot) => slot.challenge === 'chests')!;
      const clearings = [-4.5, 0, 4.5].map((offset) => ({ x: chestSlot.x + offset, z: chestSlot.z - 4.5 }));
      const inClearing = (matrix: ThreeModule.Matrix4) => clearings.some((spot) => Math.hypot(matrix.elements[12] - spot.x, matrix.elements[14] - spot.z) < 5);
      // Y nada pegado a las casillas: al mover la camara por el camino, los arboles de al lado la tapaban.
      const nearSlot = (matrix: ThreeModule.Matrix4, distance: number) =>
        slots.some((slot) => Math.hypot(matrix.elements[12] - slot.x, matrix.elements[14] - slot.z) < distance);

      for (const [list, distance] of [
        [trees, 5],
        [palms, 3.5],
      ] as const) {
        for (let index = list.length - 1; index >= 0; index -= 1) {
          if (inClearing(list[index]) || nearSlot(list[index], distance)) {
            list.splice(index, 1);
          }
        }
      }
    }

    // Sin arboles cerca del borde sur (el frente de la isla, del lado de la camara) ni en la subida al puente: tapaban
    // la camara. Las matas, flores y piedras se quedan (son bajas).
    {
      const southEdge = (x: number, z: number) => {
        for (let step = 1; step <= 12; step += 1) {
          if (coastDistance(x, z + step) < 0) {
            return true;
          }
        }

        return false;
      };
      const climb = slots.filter((slot) => slot.route === 'main' && slot.number >= 22 && slot.number <= 34);
      const blocks = (matrix: ThreeModule.Matrix4) => {
        const x = matrix.elements[12];
        const z = matrix.elements[14];
        return southEdge(x, z) || climb.some((slot) => Math.hypot(x - slot.x, z - slot.z) < 9);
      };

      for (const list of [palms, trees, olives]) {
        for (let index = list.length - 1; index >= 0; index -= 1) {
          if (blocks(list[index])) {
            list.splice(index, 1);
          }
        }
      }
    }

    // Nada en la explanada de la casa de la playa, salvo sus palmeras (detras y a los lados, como en la foto).
    {
      const villa = ISLAND_SPOTS.villa;
      const inVilla = (matrix: ThreeModule.Matrix4) => Math.hypot(matrix.elements[12] - villa.x, matrix.elements[14] - villa.z) < villa.radius + 2.5;

      for (const list of [palms, trees, olives, bushes, flowers, tufts, rocks]) {
        for (let index = list.length - 1; index >= 0; index -= 1) {
          if (inVilla(list[index])) {
            list.splice(index, 1);
          }
        }
      }

      for (const [dx, dz, turn, size] of [
        [-2.6, -2.2, 0.4, 1.05],
        [2.7, -1.6, 2.1, 0.95],
        [-3.1, 1.2, 4.2, 0.85],
      ]) {
        palms.push(place(villa.x + dx, ground(villa.x + dx, villa.z + dz) - 0.1, villa.z + dz, turn, size));
      }
    }

    // Palmera: tronco curvado por anillos y hojas caidas.
    const palm = new T.Group();
    const trunkMaterial = paint('#a27a55');
    let topX = 0;
    let topY = 0;

    for (let segment = 0; segment < 6; segment += 1) {
      const tilt = 0.05 + segment * 0.07;
      const piece = mesh(new T.CylinderGeometry(0.11 - segment * 0.006, 0.14 - segment * 0.006, 0.62, 8), trunkMaterial);
      piece.position.set(topX + Math.sin(tilt) * 0.3, topY + Math.cos(tilt) * 0.3, 0);
      piece.rotation.z = -tilt;
      palm.add(piece);
      topX += Math.sin(tilt) * 0.58;
      topY += Math.cos(tilt) * 0.58;
    }

    const frond = new T.PlaneGeometry(0.55, 2, 2, 6);
    const frondPosition = frond.attributes['position'] as ThreeModule.BufferAttribute;

    for (let index = 0; index < frondPosition.count; index += 1) {
      const y = frondPosition.getY(index) + 1;
      const x = frondPosition.getX(index) * (1 - y / 2.2);
      frondPosition.setXYZ(index, x, y, -y * y * 0.22 + Math.abs(x) * 0.4);
    }

    frond.computeVertexNormals();
    frond.rotateX(-Math.PI / 2);

    for (let index = 0; index < 8; index += 1) {
      const leaf = mesh(frond, new T.MeshStandardMaterial({ color: '#ffffff', side: T.DoubleSide, roughness: 0.8 }));
      leaf.userData['palette'] = ['#3fae3c', '#4cc046', '#34a03a'];
      leaf.position.set(topX, topY, 0);
      leaf.rotation.set(0, (index / 8) * Math.PI * 2, 0);
      palm.add(leaf);
    }

    for (const [x, z] of [
      [0.12, 0.1],
      [-0.1, 0.12],
      [0, -0.13],
    ]) {
      const coconut = mesh(new T.SphereGeometry(0.11, 8, 6), paint('#6d4c2f'));
      coconut.position.set(topX + x, topY - 0.12, z);
      palm.add(coconut);
    }

    instances(palm, palms);

    // Arbol de la selva: tronco y copa redonda en dos bolas.
    const tree = new T.Group();
    const trunk = mesh(new T.CylinderGeometry(0.16, 0.24, 1.5, 7), paint('#8a5d3b'));
    trunk.position.y = 0.75;
    tree.add(trunk);
    const crownGeometry = new T.IcosahedronGeometry(1, 2);

    for (const [x, y, z, size] of [
      [0, 2.1, 0, 1.05],
      [0.55, 1.75, 0.3, 0.7],
      [-0.45, 1.8, -0.25, 0.72],
    ]) {
      const crown = mesh(crownGeometry, paint('#ffffff'));
      crown.userData['palette'] = ['#3cb043', '#2f9e3a', '#52c54a', '#45b83f', '#6fcf4a'];
      crown.position.set(x, y, z);
      crown.scale.setScalar(size);
      tree.add(crown);
    }

    instances(tree, trees);

    // Olivo: tronco retorcido y copa gris verdosa.
    const olive = new T.Group();
    const oliveTrunk = mesh(new T.CylinderGeometry(0.14, 0.24, 1.1, 6), paint('#6e5a48'));
    oliveTrunk.position.y = 0.55;
    oliveTrunk.rotation.z = 0.15;
    olive.add(oliveTrunk);

    for (const [x, y, z, size] of [
      [0.2, 1.4, 0, 0.75],
      [-0.4, 1.25, 0.25, 0.55],
      [0.1, 1.3, -0.45, 0.55],
    ]) {
      const crown = mesh(crownGeometry, paint('#8fae5a'));
      crown.position.set(x, y, z);
      crown.scale.set(size * 1.2, size * 0.75, size * 1.2);
      olive.add(crown);
    }

    instances(olive, olives);

    const bush = mesh(crownGeometry, paint('#ffffff'));
    bush.userData['palette'] = ['#3fae3c', '#55c44a', '#2f9a36', '#7ccf4a'];
    instances(bush, bushes);

    const flower = mesh(new T.IcosahedronGeometry(1, 0), paint('#ffffff', { emissive: '#222222' }), false);
    flower.userData['palette'] = ['#ff4f6d', '#ffd23f', '#ffffff', '#ff8ad8', '#b06cff', '#ff7a2f'];
    instances(flower, flowers, false);

    const tuft = new T.Group();

    for (let index = 0; index < 3; index += 1) {
      const blade = mesh(new T.ConeGeometry(0.12, 0.7, 4), paint('#ffffff'), false);
      blade.userData['palette'] = ['#5cc24a', '#7fd35a', '#4cb43f'];
      blade.position.set(Math.cos(index * 2.1) * 0.1, 0.3, Math.sin(index * 2.1) * 0.1);
      blade.rotation.set(Math.sin(index * 2.1) * 0.3, 0, Math.cos(index * 2.1) * 0.3);
      tuft.add(blade);
    }

    instances(tuft, tufts, false);

    const rock = mesh(rockGeometry(51, 0, 0.25), paint('#ffffff', { flat: true }));
    rock.userData['palette'] = ['#a9a397', '#bdb6aa', '#949086'];
    instances(rock, rocks);
  }

  /* --------------------------------- Nubes --------------------------------- */

  {
    const clouds: ThreeModule.Group[] = [];
    const cloudMaterial = new T.MeshStandardMaterial({ color: '#ffffff', emissive: '#ffffff', emissiveIntensity: 0.35, roughness: 1 });

    for (let index = 0; index < 12; index += 1) {
      const cloud = new T.Group();
      const puffs = 4 + Math.floor(random() * 3);

      for (let puff = 0; puff < puffs; puff += 1) {
        const ball = new T.Mesh(new T.SphereGeometry(1, 14, 10), cloudMaterial);
        const size = 2.2 + random() * 2.2;
        ball.scale.set(size, size * 0.7, size);
        ball.position.set((puff - puffs / 2) * 2.6, random() * 1.2, (random() - 0.5) * 2.5);
        cloud.add(ball);
      }

      cloud.position.set(-160 + random() * 320, 38 + random() * 16, -120 + random() * 110);
      scene.add(cloud);
      clouds.push(cloud);
    }

    animations.push((time) => clouds.forEach((cloud, index) => (cloud.position.x = ((cloud.position.x + 160 + 0.01 * (1 + (index % 3))) % 320) - 160)));
    void lerp;
  }

  // Puente roto (en la partida): las dos mitades cuelgan de su cabeza y faltan las tablas del centro.
  const setBridgeBroken = (broken: boolean) => {
    bridgeRigs.forEach((rig) =>
      rig.halves.forEach((half, halfIndex) => {
        const axis = new T.Vector3().crossVectors(half.tipDir, up).normalize();
        half.group.quaternion.setFromAxisAngle(axis, broken ? -1.32 : 0);
        const loose = halfIndex === 0 ? half.planks.slice(-2) : half.planks.slice(0, 2);
        loose.forEach((plank) => (plank.visible = !broken));
      }),
    );
  };

  return {
    update: (time) => animations.forEach((animation) => animation(time)),
    setBridgeBroken,
    gate,
    boulder,
    gullSpot,
    rigs: {
      bridges: bridgeRigs,
      chests: chestRigs,
      gateLeaves: gate.children as ThreeModule.Group[],
      geyser: geyserRig!,
      rocks: pedreraRocks,
      gull: gullRig!,
    },
  };
}
