import type * as ThreeModule from 'three';
import { BingoDraw } from '../../../core/services/socket.service';

// Linea temporal de cada bola (ms desde draw.startsAt): el bombo gira, la bola cae por el tobogan hasta la base y
// se levanta mirando a la camara. El numero queda a la vista en revealAt (lo decide el servidor).
export const SPIN_MS = 2600;
export const SLIDE_MS = 1700;

const DRUM_CENTER = { x: 0, y: 2.55, z: 0 };
const DRUM_RADIUS = 1.45;
const BALL_RADIUS = 0.2;
const BASE = { x: 2.35, y: 0.45, z: 0.9 };
// Dorado del aro de la base y del tobogan.
const GOLD = 0xffd54f;
// Lo que se queda corto el tobogan antes de llegar a la base (unidades del mundo).
const CHUTE_SHORT_OF_BASE = 0.42;

interface Ball {
  label: number | 'multi';
  mesh: ThreeModule.Mesh;
  /** Posicion relativa al centro del bombo y velocidad (solo mientras esta dentro). */
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
}

/** Color de cada bola segun su decena (como en los bingos de verdad). */
function ballColor(label: number | 'multi'): string {
  if (label === 'multi') {
    return '#ffffff';
  }

  return ['#e53935', '#1e88e5', '#43a047', '#fb8c00'][Math.floor((label - 1) / 10) % 4];
}

/** Textura de la bola: color de fondo y el numero en un circulo blanco (dos veces, para verlo desde mas lados). */
function ballTexture(T: typeof ThreeModule, label: number | 'multi'): ThreeModule.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const context = canvas.getContext('2d')!;

  if (label === 'multi') {
    const gradient = context.createLinearGradient(0, 0, 512, 0);
    ['#ff1744', '#ff9100', '#ffea00', '#00e676', '#00b0ff', '#d500f9', '#ff1744'].forEach((color, index, list) => gradient.addColorStop(index / (list.length - 1), color));
    context.fillStyle = gradient;
    context.fillRect(0, 0, 512, 256);

    for (let stripe = 0; stripe < 6; stripe += 1) {
      context.fillStyle = stripe % 2 ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.08)';
      context.fillRect(0, stripe * 43, 512, 22);
    }
  } else {
    context.fillStyle = ballColor(label);
    context.fillRect(0, 0, 512, 256);
  }

  for (const centerX of [256, 0, 512]) {
    context.fillStyle = '#ffffff';
    context.beginPath();
    context.ellipse(centerX, 128, 62, 80, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#111111';
    context.font = `900 ${label === 'multi' ? 92 : 84}px "Trebuchet MS", Arial, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(label === 'multi' ? '★' : String(label), centerX, 134);
  }

  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

/**
 * Bombo de bingo en 3D: jaula de aros que gira sobre su eje, bolas rebotando dentro, tobogan hasta una base y la bola
 * elegida levantandose para ensenar el numero. Todo depende del reloj comun: cualquier pantalla ve lo mismo a la vez.
 */
export class BingoScene {
  private renderer: ThreeModule.WebGLRenderer;
  private scene: ThreeModule.Scene;
  private camera: ThreeModule.PerspectiveCamera;
  private cage: ThreeModule.Group;
  private chute: ThreeModule.CatmullRomCurve3;
  private balls: Ball[] = [];
  private seq = -1;
  private lastTime = 0;
  private resizeObserver: ResizeObserver;

  constructor(
    private readonly T: typeof ThreeModule,
    canvas: HTMLCanvasElement,
    private readonly host: HTMLElement,
  ) {
    this.renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(34, 1, 0.1, 100);
    this.camera.position.set(0.9, 2.5, 8.2);
    this.camera.lookAt(0.7, 1.75, 0);

    this.scene.add(new T.HemisphereLight(0xffffff, 0xd9c2ff, 1.5));
    const key = new T.DirectionalLight(0xffffff, 1.8);
    key.position.set(3, 6, 6);
    const rim = new T.DirectionalLight(0xfff0c8, 0.6);
    rim.position.set(-4, 3, -3);
    this.scene.add(key, rim);

    this.cage = this.buildDrum();
    this.chute = this.buildChute();
    this.buildBase();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    this.clearBalls();
    this.scene.traverse((object) => {
      const mesh = object as ThreeModule.Mesh;
      mesh.geometry?.dispose();
      const material = mesh.material as ThreeModule.Material | ThreeModule.Material[] | undefined;
      (Array.isArray(material) ? material : material ? [material] : []).forEach((item) => item.dispose());
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  /* ------------------------------- Escenario ------------------------------- */

  private buildDrum(): ThreeModule.Group {
    const T = this.T;
    const metal = new T.MeshStandardMaterial({ color: 0xffd54f, metalness: 0.7, roughness: 0.3 });
    const dark = new T.MeshStandardMaterial({ color: 0x5d4037, roughness: 0.6 });

    // Patas y eje.
    for (const side of [-1, 1]) {
      const leg = new T.Mesh(new T.CylinderGeometry(0.09, 0.12, DRUM_CENTER.y + 0.1, 16), metal);
      leg.position.set(side * (DRUM_RADIUS + 0.25), (DRUM_CENTER.y - 0.1) / 2, 0);
      this.scene.add(leg);
      const hub = new T.Mesh(new T.CylinderGeometry(0.16, 0.16, 0.16, 20), dark);
      hub.rotation.z = Math.PI / 2;
      hub.position.set(side * (DRUM_RADIUS + 0.17), DRUM_CENTER.y, 0);
      this.scene.add(hub);
    }

    const floor = new T.Mesh(new T.BoxGeometry(DRUM_RADIUS * 2 + 1.2, 0.18, 1.6), dark);
    floor.position.set(0, 0.09, 0);
    this.scene.add(floor);

    // Jaula: aros que giran alrededor del eje horizontal y una esfera de cristal.
    const cage = new T.Group();
    cage.position.set(DRUM_CENTER.x, DRUM_CENTER.y, DRUM_CENTER.z);

    for (let index = 0; index < 6; index += 1) {
      const ring = new T.Mesh(new T.TorusGeometry(DRUM_RADIUS, 0.035, 10, 64), metal);
      ring.rotation.x = (index / 6) * Math.PI;
      cage.add(ring);
    }

    const equator = new T.Mesh(new T.TorusGeometry(DRUM_RADIUS, 0.05, 10, 64), metal);
    equator.rotation.y = Math.PI / 2;
    cage.add(equator);
    const glass = new T.Mesh(
      new T.SphereGeometry(DRUM_RADIUS, 32, 20),
      new T.MeshStandardMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.16, roughness: 0.1, depthWrite: false }),
    );
    cage.add(glass);
    this.scene.add(cage);
    return cage;
  }

  /**
   * Tobogan dorado desde la boca de abajo del bombo hasta la base: media cana (la mitad de abajo de un tubo y un poco
   * mas por los lados), opaca. La curva es el camino del centro de la bola, que va apoyada en el fondo de la cana.
   */
  private buildChute(): ThreeModule.CatmullRomCurve3 {
    const T = this.T;
    const start = new T.Vector3(0.35, DRUM_CENTER.y - DRUM_RADIUS + 0.05, 0.2);
    const curve = new T.CatmullRomCurve3([
      start,
      new T.Vector3(0.75, 0.95, 0.45),
      new T.Vector3(1.45, 0.62, 0.7),
      new T.Vector3(BASE.x, BASE.y + BALL_RADIUS + 0.05, BASE.z),
    ]);
    const radius = BALL_RADIUS + 0.07;
    // Un poco mas que media circunferencia: de algo por encima de un lado a algo por encima del otro.
    const extra = 0.22;
    const segments = 64;
    const around = 18;
    const positions: number[] = [];
    const indices: number[] = [];
    const worldUp = new T.Vector3(0, 1, 0);
    // Se corta antes de la base para que no se quede encima de ella (la bola sigue el resto del camino sola).
    const end = Math.max(0.5, 1 - CHUTE_SHORT_OF_BASE / curve.getLength());

    for (let step = 0; step <= segments; step += 1) {
      const t = (step / segments) * end;
      const tangent = curve.getTangentAt(t);
      const side = new T.Vector3().crossVectors(tangent, worldUp).normalize();
      const up = new T.Vector3().crossVectors(side, tangent).normalize();
      // El eje de la cana queda por encima del centro de la bola: la bola toca el fondo.
      const axis = curve.getPointAt(t).addScaledVector(up, radius - BALL_RADIUS);

      for (let k = 0; k <= around; k += 1) {
        const angle = Math.PI - extra + ((Math.PI + extra * 2) * k) / around;
        const point = axis.clone().addScaledVector(side, Math.cos(angle) * radius).addScaledVector(up, Math.sin(angle) * radius);
        positions.push(point.x, point.y, point.z);
      }
    }

    for (let step = 0; step < segments; step += 1) {
      for (let k = 0; k < around; k += 1) {
        const a = step * (around + 1) + k;
        const b = a + around + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }

    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    // El mismo dorado que el aro de la base.
    const chute = new T.Mesh(geometry, new T.MeshStandardMaterial({ color: GOLD, metalness: 0.7, roughness: 0.3, side: T.DoubleSide }));
    this.scene.add(chute);
    return curve;
  }

  private buildBase(): void {
    const T = this.T;
    const base = new T.Mesh(
      new T.CylinderGeometry(0.42, 0.5, BASE.y, 28),
      new T.MeshStandardMaterial({ color: 0xab47bc, metalness: 0.3, roughness: 0.4 }),
    );
    base.position.set(BASE.x, BASE.y / 2, BASE.z);
    const cup = new T.Mesh(new T.TorusGeometry(0.24, 0.05, 10, 32), new T.MeshStandardMaterial({ color: GOLD, metalness: 0.7, roughness: 0.3 }));
    cup.rotation.x = Math.PI / 2;
    cup.position.set(BASE.x, BASE.y + 0.03, BASE.z);
    this.scene.add(base, cup);
  }

  /* -------------------------------- Bolas --------------------------------- */

  private clearBalls(): void {
    for (const ball of this.balls) {
      this.scene.remove(ball.mesh);
      ball.mesh.geometry.dispose();
      const material = ball.mesh.material as ThreeModule.MeshStandardMaterial;
      material.map?.dispose();
      material.dispose();
    }

    this.balls = [];
  }

  /** Bolas nuevas para esta ronda (las del bombo cambian en cada bola). */
  private resetBalls(labels: Array<number | 'multi'>): void {
    const T = this.T;
    this.clearBalls();
    const geometry = new T.SphereGeometry(BALL_RADIUS, 28, 18);

    labels.forEach((label, index) => {
      const material = new T.MeshStandardMaterial({ map: ballTexture(T, label), roughness: 0.35, metalness: 0.05 });
      const mesh = new T.Mesh(index ? geometry.clone() : geometry, material);
      const angle = (index / labels.length) * Math.PI * 2;
      const ball: Ball = {
        label,
        mesh,
        px: Math.cos(angle) * 0.7,
        py: -DRUM_RADIUS + BALL_RADIUS + 0.1 + (index % 3) * 0.25,
        pz: Math.sin(angle) * 0.7,
        vx: 0,
        vy: 0,
        vz: 0,
      };
      mesh.rotation.set(Math.random() * 6, Math.random() * 6, 0);
      this.scene.add(mesh);
      this.balls.push(ball);
    });
  }

  /** Bolas dentro del bombo: gravedad, rebote en la jaula y, mientras gira, remolino. */
  private stepInside(ball: Ball, dt: number, spinning: boolean): void {
    const limit = DRUM_RADIUS - BALL_RADIUS - 0.04;
    ball.vy -= 6 * dt;

    if (spinning) {
      // Empuje en el sentido del giro (alrededor del eje x) y algo de azar.
      ball.vy += -ball.pz * 9 * dt + (Math.random() - 0.5) * 6 * dt;
      ball.vz += ball.py * 9 * dt + (Math.random() - 0.5) * 6 * dt;
      ball.vx += (Math.random() - 0.5) * 8 * dt;
    }

    const damping = Math.pow(spinning ? 0.6 : 0.25, dt);
    ball.vx *= damping;
    ball.vy *= damping;
    ball.vz *= damping;
    ball.px += ball.vx * dt;
    ball.py += ball.vy * dt;
    ball.pz += ball.vz * dt;
    const distance = Math.hypot(ball.px, ball.py, ball.pz);

    if (distance > limit) {
      const nx = ball.px / distance;
      const ny = ball.py / distance;
      const nz = ball.pz / distance;
      ball.px = nx * limit;
      ball.py = ny * limit;
      ball.pz = nz * limit;
      const along = ball.vx * nx + ball.vy * ny + ball.vz * nz;

      if (along > 0) {
        ball.vx -= 1.6 * along * nx;
        ball.vy -= 1.6 * along * ny;
        ball.vz -= 1.6 * along * nz;
      }
    }

    ball.mesh.position.set(DRUM_CENTER.x + ball.px, DRUM_CENTER.y + ball.py, DRUM_CENTER.z + ball.pz);
    ball.mesh.rotation.x += ball.vz * dt * 3;
    ball.mesh.rotation.z -= ball.vx * dt * 3;
  }

  /**
   * Choques entre bolas: se separan las que se solapan y se intercambian la velocidad en la direccion del choque
   * (rebote algo blando). Despues se vuelven a colocar las mallas.
   */
  private collide(balls: Ball[]): void {
    const minimum = BALL_RADIUS * 2;
    const restitution = 0.75;

    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < balls.length; i += 1) {
        for (let j = i + 1; j < balls.length; j += 1) {
          const a = balls[i];
          const b = balls[j];
          let dx = b.px - a.px;
          let dy = b.py - a.py;
          let dz = b.pz - a.pz;
          let distance = Math.hypot(dx, dy, dz);

          if (distance >= minimum) {
            continue;
          }

          if (distance < 1e-5) {
            dx = Math.random() - 0.5;
            dy = Math.random() - 0.5;
            dz = Math.random() - 0.5;
            distance = Math.hypot(dx, dy, dz);
          }

          const nx = dx / distance;
          const ny = dy / distance;
          const nz = dz / distance;
          const push = (minimum - distance) / 2;
          a.px -= nx * push;
          a.py -= ny * push;
          a.pz -= nz * push;
          b.px += nx * push;
          b.py += ny * push;
          b.pz += nz * push;
          // Solo si se acercan: misma masa, se reparten el impulso a lo largo de la normal.
          const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny + (a.vz - b.vz) * nz;

          if (closing > 0) {
            const impulse = ((1 + restitution) * closing) / 2;
            a.vx -= impulse * nx;
            a.vy -= impulse * ny;
            a.vz -= impulse * nz;
            b.vx += impulse * nx;
            b.vy += impulse * ny;
            b.vz += impulse * nz;
          }
        }
      }
    }

    for (const ball of balls) {
      ball.mesh.position.set(DRUM_CENTER.x + ball.px, DRUM_CENTER.y + ball.py, DRUM_CENTER.z + ball.pz);
    }
  }

  /* -------------------------------- Dibujo -------------------------------- */

  /** Un fotograma en el instante `now` (reloj del servidor) de la bola en curso. */
  render(now: number, draw: BingoDraw | null): void {
    const dt = Math.min(0.05, this.lastTime ? (performance.now() - this.lastTime) / 1000 : 0.016);
    this.lastTime = performance.now();

    if (draw && draw.seq !== this.seq) {
      this.seq = draw.seq;
      this.resetBalls(draw.balls);
    }

    const elapsed = draw ? now - draw.startsAt : Infinity;
    const spinning = elapsed >= 0 && elapsed < SPIN_MS;
    this.cage.rotation.x += (spinning ? 5.5 : 0.25) * dt;
    const chosen = draw ? this.balls.find((ball) => ball.label === (draw.kind === 'minigame' ? 'multi' : draw.number)) : undefined;

    const inside = this.balls.filter((ball) => ball !== chosen || elapsed < SPIN_MS);

    for (const ball of inside) {
      this.stepInside(ball, dt, spinning);
    }

    this.collide(inside);

    if (chosen && draw && elapsed >= SPIN_MS) {
      this.placeChosen(chosen, now, draw);
    }

    this.renderer.render(this.scene, this.camera);
  }

  /** La bola elegida: por el tobogan hasta la base y luego arriba, grande y mirando a la camara. */
  private placeChosen(ball: Ball, now: number, draw: BingoDraw): void {
    const slideStart = draw.startsAt + SPIN_MS;
    const slide = Math.min(1, Math.max(0, (now - slideStart) / SLIDE_MS));
    const mesh = ball.mesh;

    if (slide < 1) {
      // Acelera al bajar y frena al llegar.
      const eased = slide < 0.5 ? 2 * slide * slide : 1 - Math.pow(-2 * slide + 2, 2) / 2;
      const point = this.chute.getPointAt(eased);
      mesh.position.copy(point);
      mesh.rotation.z -= 0.25;
      mesh.scale.setScalar(1);
      return;
    }

    // Se levanta en la base: sube, crece y gira hasta ensenar el numero de frente.
    const liftStart = slideStart + SLIDE_MS;
    const lift = Math.min(1, Math.max(0, (now - liftStart) / Math.max(1, draw.revealAt - liftStart)));
    const eased = 1 - Math.pow(1 - lift, 3);
    const bob = lift >= 1 ? Math.sin(now / 380) * 0.05 : 0;
    mesh.position.set(BASE.x - eased * 0.15, BASE.y + BALL_RADIUS + 0.05 + eased * 1.05 + bob, BASE.z + eased * 0.9);
    mesh.scale.setScalar(1 + eased * 1.6);
    // El numero esta pintado en u = 0.5 (eje +x de la esfera): -90 grados en y lo pone mirando a la camara.
    mesh.rotation.set(0, -Math.PI / 2 + (1 - eased) * Math.PI * 3, 0);
  }

  private resize(): void {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    // Que el bombo y la base quepan siempre (en pantallas estrechas se aleja la camara).
    this.camera.position.z = 8.2 * Math.max(1, 1.05 / this.camera.aspect);
    this.camera.updateProjectionMatrix();
  }
}
