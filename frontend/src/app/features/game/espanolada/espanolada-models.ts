import type * as ThreeModule from 'three';

type Three = typeof ThreeModule;
type Group = ThreeModule.Group;

// Modelos 3D de la Españolada hechos con piezas sencillas. Todos miran hacia +z (hacia la casilla, donde esta la
// camara) y caben en una parcela de ~0.9 de ancho (x) por ~1.15 de fondo (z). Los 4 emblematicos son mas altos.

/** Fabrica de piezas con materiales compartidos por color. */
class Kit {
  private readonly materials = new Map<string, ThreeModule.MeshStandardMaterial>();

  constructor(readonly T: Three) {}

  material(color: string, options: { metal?: number; emissive?: string; rough?: number } = {}): ThreeModule.MeshStandardMaterial {
    const key = `${color}|${options.metal || 0}|${options.emissive || ''}|${options.rough ?? 0.6}`;
    let material = this.materials.get(key);

    if (!material) {
      material = new this.T.MeshStandardMaterial({
        color,
        metalness: options.metal || 0,
        roughness: options.rough ?? 0.6,
        emissive: options.emissive || '#000000',
        emissiveIntensity: options.emissive ? 0.8 : 0,
      });
      this.materials.set(key, material);
    }

    return material;
  }

  box(parent: Group, size: [number, number, number], position: [number, number, number], color: string, options = {}): ThreeModule.Mesh {
    const mesh = new this.T.Mesh(new this.T.BoxGeometry(...size), this.material(color, options));
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  cylinder(parent: Group, top: number, bottom: number, height: number, position: [number, number, number], color: string, segments = 16, options = {}): ThreeModule.Mesh {
    const mesh = new this.T.Mesh(new this.T.CylinderGeometry(top, bottom, height, segments), this.material(color, options));
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  sphere(parent: Group, radius: number, position: [number, number, number], color: string, options = {}): ThreeModule.Mesh {
    const mesh = new this.T.Mesh(new this.T.SphereGeometry(radius, 16, 12), this.material(color, options));
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  /** Tejado a dos aguas (prisma) a lo largo de x. */
  roof(parent: Group, width: number, depth: number, height: number, position: [number, number, number], color: string): ThreeModule.Mesh {
    const shape = new this.T.Shape();
    shape.moveTo(-depth / 2, 0);
    shape.lineTo(depth / 2, 0);
    shape.lineTo(0, height);
    shape.closePath();
    const geometry = new this.T.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
    geometry.translate(0, 0, -width / 2);
    const mesh = new this.T.Mesh(geometry, this.material(color));
    mesh.rotation.y = Math.PI / 2;
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  /** Filas de ventanas en la fachada (+z) de una caja. */
  windows(parent: Group, width: number, height: number, frontZ: number, baseY: number, rows: number, columns: number, color = '#9fd8ff'): void {
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        this.box(
          parent,
          [(width / columns) * 0.55, (height / rows) * 0.5, 0.02],
          [-width / 2 + (column + 0.5) * (width / columns), baseY + (row + 0.5) * (height / rows), frontZ + 0.01],
          color,
        );
      }
    }
  }

  tree(parent: Group, x: number, z: number, scale = 1): void {
    this.cylinder(parent, 0.025 * scale, 0.03 * scale, 0.16 * scale, [x, 0.08 * scale, z], '#6d4c2f', 8);
    this.cylinder(parent, 0, 0.12 * scale, 0.3 * scale, [x, 0.3 * scale, z], '#2e7d32', 10);
  }
}

/* ------------------------------ Edificios -------------------------------- */

type Builder = (kit: Kit, group: Group) => void;

const BUILDERS: Record<string, Builder> = {
  tienda(kit, g) {
    kit.box(g, [0.8, 0.42, 0.6], [0, 0.21, 0], '#f3e5c4');
    kit.windows(g, 0.8, 0.2, 0.3, 0.04, 1, 3, '#cdeffd');
    kit.box(g, [0.84, 0.03, 0.22], [0, 0.32, 0.4], '#e53935');
    kit.box(g, [0.84, 0.025, 0.22], [0, 0.34, 0.4], '#ffffff');
    kit.box(g, [0.5, 0.1, 0.02], [0, 0.48, 0.3], '#1565c0');
  },
  bar(kit, g) {
    kit.box(g, [0.7, 0.36, 0.5], [0, 0.18, -0.2], '#fff8e1');
    kit.box(g, [0.72, 0.05, 0.52], [0, 0.39, -0.2], '#a1887f');
    kit.windows(g, 0.7, 0.18, 0.05, 0.06, 1, 2, '#ffe082');

    for (const x of [-0.22, 0.22]) {
      kit.cylinder(g, 0.01, 0.01, 0.3, [x, 0.15, 0.3], '#555', 6);
      kit.cylinder(g, 0, 0.16, 0.07, [x, 0.32, 0.3], x < 0 ? '#e53935' : '#fdd835', 12);
      kit.cylinder(g, 0.08, 0.08, 0.02, [x, 0.12, 0.3], '#795548', 12);
    }
  },
  kebab(kit, g) {
    kit.box(g, [0.78, 0.4, 0.62], [0, 0.2, 0], '#ffcc80');
    kit.box(g, [0.82, 0.12, 0.04], [0, 0.46, 0.32], '#c62828');
    kit.windows(g, 0.78, 0.2, 0.31, 0.05, 1, 2, '#fff3e0');
    // El cono de carne girando en el tejado.
    kit.cylinder(g, 0.01, 0.01, 0.5, [0, 0.65, 0], '#9e9e9e', 6);
    kit.cylinder(g, 0.08, 0.14, 0.32, [0, 0.62, 0], '#a0522d', 12);
  },
  discoteca(kit, g) {
    kit.box(g, [0.86, 0.5, 0.8], [0, 0.25, 0], '#212121');
    kit.box(g, [0.86, 0.04, 0.02], [0, 0.42, 0.41], '#ff2bd6', { emissive: '#ff2bd6' });
    kit.box(g, [0.86, 0.04, 0.02], [0, 0.32, 0.41], '#00e5ff', { emissive: '#00e5ff' });
    kit.box(g, [0.2, 0.22, 0.02], [0, 0.11, 0.41], '#4a148c');
    kit.sphere(g, 0.1, [0, 0.62, 0], '#e0e0e0', { metal: 1, rough: 0.15 });
  },
  instituto(kit, g) {
    kit.box(g, [0.88, 0.5, 0.7], [0, 0.25, -0.05], '#ef9a6a');
    kit.windows(g, 0.88, 0.42, 0.3, 0.04, 2, 4);
    kit.box(g, [0.2, 0.2, 0.06], [0, 0.1, 0.32], '#5d4037');
    kit.cylinder(g, 0.08, 0.08, 0.02, [0, 0.42, 0.31], '#ffffff', 16).rotation.x = Math.PI / 2;
    kit.cylinder(g, 0.008, 0.008, 0.5, [0.38, 0.75, 0.25], '#9e9e9e', 6);
    kit.box(g, [0.14, 0.09, 0.005], [0.31, 0.95, 0.25], '#c62828');
  },
  ayuntamiento(kit, g) {
    kit.box(g, [0.86, 0.46, 0.66], [0, 0.23, -0.05], '#f5e6c8');
    kit.box(g, [0.9, 0.04, 0.7], [0, 0.48, -0.05], '#d7c29a');

    for (let index = 0; index < 5; index += 1) {
      kit.cylinder(g, 0.025, 0.025, 0.42, [-0.32 + index * 0.16, 0.21, 0.32], '#ffffff', 10);
    }

    kit.roof(g, 0.86, 0.2, 0.12, [0, 0.5, 0.25], '#d7c29a');
    kit.cylinder(g, 0.11, 0.13, 0.16, [0, 0.58, -0.1], '#f5e6c8', 16);
    kit.sphere(g, 0.12, [0, 0.68, -0.1], '#90a4ae');
    kit.box(g, [0.006, 0.12, 0.08], [0, 0.85, -0.1], '#c62828');
  },
  palacio(kit, g) {
    kit.box(g, [0.9, 0.38, 0.6], [0, 0.19, -0.05], '#f0d9b5');
    kit.windows(g, 0.9, 0.3, 0.25, 0.04, 2, 6, '#7aa7c7');

    for (const x of [-0.4, 0.4]) {
      kit.box(g, [0.18, 0.62, 0.18], [x, 0.31, 0.18], '#e2c194');
      kit.cylinder(g, 0, 0.12, 0.2, [x, 0.72, 0.18], '#b0472b', 4);
    }

    kit.sphere(g, 0.14, [0, 0.42, -0.05], '#c9a227', { metal: 0.6 });
  },
  iglesia(kit, g) {
    kit.box(g, [0.5, 0.42, 0.85], [-0.12, 0.21, -0.05], '#efe3cf');
    kit.roof(g, 0.86, 0.5, 0.2, [-0.12, 0.42, -0.05], '#a1887f');
    kit.box(g, [0.24, 0.9, 0.24], [0.3, 0.45, 0.2], '#e6d5b8');
    kit.cylinder(g, 0, 0.17, 0.3, [0.3, 1.05, 0.2], '#8d6e63', 4);
    kit.box(g, [0.015, 0.12, 0.015], [0.3, 1.26, 0.2], '#c9a227');
    kit.box(g, [0.07, 0.015, 0.015], [0.3, 1.28, 0.2], '#c9a227');
  },
  torre(kit, g) {
    kit.cylinder(g, 0.26, 0.28, 0.55, [0, 0.275, 0], '#e8b96b', 12);
    kit.cylinder(g, 0.17, 0.19, 0.32, [0, 0.71, 0], '#e3b062', 12);
    kit.sphere(g, 0.14, [0, 0.9, 0], '#d4a017', { metal: 0.7, rough: 0.3 });
    kit.box(g, [0.9, 0.02, 1.1], [0, 0.01, 0], '#4fa3d1');
  },
  castillo(kit, g) {
    kit.box(g, [0.7, 0.38, 0.7], [0, 0.19, 0], '#cdb48e');

    for (const [x, z] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) {
      kit.cylinder(g, 0.11, 0.12, 0.55, [x, 0.275, z], '#bfa47b', 10);

      for (let k = 0; k < 4; k += 1) {
        const angle = (k / 4) * Math.PI * 2;
        kit.box(g, [0.05, 0.06, 0.05], [x + Math.cos(angle) * 0.09, 0.58, z + Math.sin(angle) * 0.09], '#bfa47b');
      }
    }

    kit.box(g, [0.18, 0.22, 0.02], [0, 0.11, 0.36], '#4e342e');
  },
  estadio(kit, g) {
    const ring = new kit.T.Mesh(new kit.T.TorusGeometry(0.36, 0.1, 10, 28), kit.material('#eceff1'));
    ring.rotation.x = Math.PI / 2;
    ring.scale.set(1.15, 1.45, 1);
    ring.position.y = 0.16;
    g.add(ring);
    kit.box(g, [0.5, 0.02, 0.8], [0, 0.04, 0], '#43a047');
    kit.box(g, [0.006, 0.021, 0.8], [0, 0.045, 0], '#ffffff');

    for (const x of [-0.45, 0.45]) {
      kit.cylinder(g, 0.01, 0.01, 0.55, [x, 0.27, 0.5], '#9e9e9e', 6);
      kit.box(g, [0.1, 0.06, 0.02], [x, 0.55, 0.5], '#fffde7', { emissive: '#fff59d' });
    }
  },
  estacion(kit, g) {
    kit.box(g, [0.86, 0.26, 0.7], [0, 0.13, 0], '#d7ccc8');
    const arch = new kit.T.Mesh(new kit.T.CylinderGeometry(0.42, 0.42, 0.72, 20, 1, false, 0, Math.PI), kit.material('#78909c', { metal: 0.5 }));
    arch.rotation.z = Math.PI / 2;
    arch.rotation.y = Math.PI / 2;
    arch.position.y = 0.26;
    g.add(arch);
    kit.box(g, [0.4, 0.08, 0.02], [0, 0.2, 0.36], '#1565c0');
  },
  moderno(kit, g) {
    // Setas / Gaudi: columnas y tapas onduladas.
    for (const [x, z, h] of [[-0.25, -0.2, 0.5], [0.22, -0.15, 0.62], [0, 0.25, 0.42]] as Array<[number, number, number]>) {
      kit.cylinder(g, 0.06, 0.09, h, [x, h / 2, z], '#e0c79b', 10);
      const top = kit.cylinder(g, 0.26, 0.2, 0.08, [x, h + 0.02, z], '#d7b98a', 14);
      top.scale.set(1, 1, 0.8);
    }
  },
  oficinas(kit, g) {
    kit.box(g, [0.36, 1.05, 0.36], [-0.18, 0.525, -0.1], '#4f83cc', { metal: 0.5, rough: 0.2 });
    kit.windows(g, 0.36, 0.9, 0.08, 0.08, 6, 3, '#bbdefb');
    kit.box(g, [0.3, 0.72, 0.3], [0.24, 0.36, 0.1], '#78a6d9', { metal: 0.5, rough: 0.2 });
  },
  mercado(kit, g) {
    kit.box(g, [0.86, 0.32, 0.7], [0, 0.16, 0], '#d84315');
    kit.roof(g, 0.9, 0.74, 0.22, [0, 0.32, 0], '#795548');
    kit.windows(g, 0.86, 0.2, 0.35, 0.05, 1, 3, '#fff9c4');

    for (const x of [-0.3, 0, 0.3]) {
      kit.box(g, [0.14, 0.08, 0.1], [x, 0.04, 0.45], x === 0 ? '#ff7043' : '#9ccc65');
    }
  },
  parque(kit, g) {
    kit.box(g, [0.9, 0.02, 1.1], [0, 0.01, 0], '#7cb342');
    const pond = kit.cylinder(g, 0.2, 0.2, 0.02, [0.12, 0.025, 0.1], '#4fc3f7', 20);
    pond.scale.set(1.2, 1, 0.8);

    for (const [x, z] of [[-0.3, -0.35], [0.3, -0.35], [-0.32, 0.2], [0.1, -0.1], [-0.05, 0.42]]) {
      kit.tree(g, x, z, 1.1);
    }
  },
  plaza(kit, g) {
    kit.box(g, [0.9, 0.02, 1.1], [0, 0.01, 0], '#e0d7c6');
    kit.cylinder(g, 0.16, 0.18, 0.08, [0, 0.05, 0], '#b0bec5', 16);
    kit.cylinder(g, 0.03, 0.04, 0.22, [0, 0.15, 0], '#90a4ae', 10);
    kit.sphere(g, 0.05, [0, 0.27, 0], '#4fc3f7');

    for (const z of [-0.42, 0.42]) {
      kit.box(g, [0.86, 0.26, 0.16], [0, 0.13, z], '#d7a86e');
    }
  },
  bodega(kit, g) {
    kit.box(g, [0.86, 0.34, 0.6], [0, 0.17, -0.18], '#fafafa');
    kit.roof(g, 0.88, 0.64, 0.16, [0, 0.34, -0.18], '#c0703a');

    for (const x of [-0.3, -0.1, 0.1, 0.3]) {
      const barrel = kit.cylinder(g, 0.07, 0.07, 0.16, [x, 0.07, 0.3], '#6d4c2f', 12);
      barrel.rotation.z = Math.PI / 2;
    }
  },
  caseta(kit, g) {
    kit.box(g, [0.8, 0.32, 0.7], [0, 0.16, 0], '#ffffff');

    for (let index = 0; index < 4; index += 1) {
      kit.box(g, [0.1, 0.32, 0.71], [-0.3 + index * 0.2, 0.16, 0], '#e53935');
    }

    kit.roof(g, 0.82, 0.72, 0.18, [0, 0.32, 0], '#e53935');

    for (const x of [-0.25, 0, 0.25]) {
      kit.sphere(g, 0.035, [x, 0.3, 0.38], '#fff59d', { emissive: '#ffeb3b' });
    }
  },
  circuito(kit, g) {
    kit.box(g, [0.9, 0.02, 1.1], [0, 0.01, 0], '#7cb342');
    const track = new kit.T.Mesh(new kit.T.TorusGeometry(0.33, 0.06, 6, 28), kit.material('#424242'));
    track.rotation.x = Math.PI / 2;
    track.scale.set(1.1, 1.5, 0.3);
    track.position.y = 0.03;
    g.add(track);
    kit.box(g, [0.5, 0.18, 0.12], [0, 0.09, -0.12], '#eceff1');
    kit.box(g, [0.09, 0.04, 0.05], [0.36, 0.06, 0.2], '#e53935');
  },
  puente(kit, g) {
    kit.box(g, [0.9, 0.02, 1.1], [0, 0.01, 0], '#4fa3d1');

    for (const x of [-0.42, 0.42]) {
      kit.box(g, [0.06, 0.2, 1.0], [x, 0.1, 0], '#b0bec5');
    }

    kit.box(g, [0.84, 0.05, 0.36], [0, 0.22, 0], '#9e9e9e');

    for (const x of [-0.25, 0, 0.25]) {
      const arch = new kit.T.Mesh(new kit.T.TorusGeometry(0.11, 0.02, 6, 16, Math.PI), kit.material('#607d8b'));
      arch.position.set(x, 0.1, 0.18);
      g.add(arch);
    }
  },
  puerta(kit, g) {
    for (const x of [-0.3, 0.3]) {
      kit.box(g, [0.18, 0.5, 0.22], [x, 0.25, 0], '#c96b4a');
    }

    kit.box(g, [0.82, 0.16, 0.24], [0, 0.58, 0], '#c96b4a');
    const arch = new kit.T.Mesh(new kit.T.TorusGeometry(0.21, 0.04, 8, 18, Math.PI), kit.material('#b75a3a'));
    arch.position.set(0, 0.5, 0.11);
    g.add(arch);
  },
  electrica(kit, g) {
    kit.box(g, [0.4, 0.3, 0.4], [-0.2, 0.15, 0.1], '#9e9e9e');
    kit.box(g, [0.1, 0.08, 0.02], [-0.2, 0.2, 0.31], '#fdd835');

    for (const z of [-0.3, 0.3]) {
      kit.cylinder(g, 0.015, 0.03, 0.95, [0.28, 0.475, z], '#616161', 6);
      kit.box(g, [0.3, 0.02, 0.02], [0.28, 0.85, z], '#616161');
    }
  },
  depuradora(kit, g) {
    for (const [x, z] of [[-0.22, -0.2], [0.22, -0.2], [0, 0.25]]) {
      kit.cylinder(g, 0.18, 0.18, 0.18, [x, 0.09, z], '#cfd8dc', 18);
      kit.cylinder(g, 0.15, 0.15, 0.02, [x, 0.18, z], '#4fc3f7', 18);
    }
  },
};

/* ----------------------------- Emblematicos ------------------------------ */

const EMBLEMS: Record<string, Builder> = {
  // La Giralda: torre cuadrada de ladrillo, cuerpo de campanas, remates y el Giraldillo dorado arriba.
  giralda(kit, g) {
    const brick = '#d9a066';
    kit.box(g, [0.9, 0.06, 1.1], [0, 0.03, 0], '#e9dcc4');
    kit.box(g, [0.38, 1.45, 0.38], [0, 0.78, 0], brick);

    for (let row = 0; row < 4; row += 1) {
      for (const x of [-0.09, 0.09]) {
        kit.box(g, [0.07, 0.14, 0.01], [x, 0.4 + row * 0.28, 0.195], '#7a4a24');
      }
    }

    kit.box(g, [0.33, 0.3, 0.33], [0, 1.65, 0], '#f2e2c4');
    kit.box(g, [0.1, 0.18, 0.34], [0, 1.64, 0], '#5d4037');
    kit.box(g, [0.34, 0.18, 0.1], [0, 1.64, 0], '#5d4037');
    kit.box(g, [0.25, 0.18, 0.25], [0, 1.89, 0], '#f2e2c4');
    kit.box(g, [0.17, 0.14, 0.17], [0, 2.05, 0], '#e8d3b0');
    kit.sphere(g, 0.07, [0, 2.17, 0], '#d4a017', { metal: 0.8, rough: 0.3 });
    kit.cylinder(g, 0.01, 0.01, 0.16, [0, 2.3, 0], '#d4a017', 6, { metal: 0.8 });
    // El Giraldillo (figura con escudo).
    kit.cylinder(g, 0.02, 0.035, 0.1, [0, 2.42, 0], '#d4a017', 8, { metal: 0.8 });
    kit.box(g, [0.06, 0.07, 0.01], [0.04, 2.43, 0], '#d4a017', { metal: 0.8 });
  },
  // Sagrada Familia: nave de piedra y torres-campanario agujereadas con remates de colores.
  'sagrada-familia'(kit, g) {
    const stone = '#cbb896';
    kit.box(g, [0.86, 0.4, 0.6], [0, 0.2, -0.15], stone);
    kit.box(g, [0.86, 0.06, 0.62], [0, 0.42, -0.15], '#b8a37f');
    const towers: Array<[number, number, number, string]> = [
      [-0.33, 0.25, 1.2, '#e53935'],
      [-0.12, 0.3, 1.45, '#fdd835'],
      [0.12, 0.3, 1.45, '#43a047'],
      [0.33, 0.25, 1.2, '#1e88e5'],
      [0, -0.25, 2.0, '#ffffff'],
    ];

    for (const [x, z, height, tip] of towers) {
      const tower = kit.cylinder(g, 0.035, 0.09, height, [x, height / 2, z], stone, 10);
      tower.scale.set(1, 1, 0.9);

      // Anillos que dan textura de "panal".
      for (let ring = 1; ring < 6; ring += 1) {
        kit.cylinder(g, 0.09 - ring * 0.009, 0.09 - ring * 0.009, 0.015, [x, (height * ring) / 6, z], '#9c8662', 10);
      }

      kit.sphere(g, 0.05, [x, height + 0.03, z], tip);
    }

    kit.box(g, [0.015, 0.14, 0.015], [0, 2.18, -0.25], '#ffffff');
    kit.box(g, [0.08, 0.015, 0.015], [0, 2.2, -0.25], '#ffffff');
  },
  // Puerta de Alcala: puerta de granito con tres arcos, dos vanos rectos y frontón arriba.
  'puerta-alcala'(kit, g) {
    const granite = '#e7dfd0';
    kit.box(g, [0.9, 0.06, 1.1], [0, 0.03, 0], '#9ccc65');
    const pillars = [-0.42, -0.26, -0.1, 0.1, 0.26, 0.42];

    for (const x of pillars) {
      kit.box(g, [0.07, 0.62, 0.22], [x, 0.37, 0], granite);
    }

    for (const x of [-0.18, 0, 0.18]) {
      const arch = new kit.T.Mesh(new kit.T.TorusGeometry(0.065, 0.02, 6, 14, Math.PI), kit.material(granite));
      arch.position.set(x, 0.56, 0.11);
      g.add(arch);
    }

    kit.box(g, [0.92, 0.12, 0.24], [0, 0.74, 0], '#d8cdb8');
    kit.box(g, [0.38, 0.14, 0.2], [0, 0.87, 0], granite);
    kit.roof(g, 0.24, 0.4, 0.14, [0, 0.94, 0], '#d8cdb8');

    for (const x of [-0.36, 0.36]) {
      kit.sphere(g, 0.05, [x, 0.85, 0], '#bdb5a5');
    }

    kit.box(g, [0.1, 0.08, 0.04], [0, 1.12, 0], '#9e9e9e');
  },
  // Tio Pepe: bodega encalada y, encima, el cartel de la botella con sombrero, chaquetilla roja y guitarra.
  'tio-pepe'(kit, g) {
    kit.box(g, [0.86, 0.34, 0.6], [0, 0.17, -0.2], '#fafafa');
    kit.roof(g, 0.88, 0.64, 0.14, [0, 0.34, -0.2], '#c0703a');

    for (const x of [-0.3, -0.1, 0.1, 0.3]) {
      const barrel = kit.cylinder(g, 0.07, 0.07, 0.16, [x, 0.07, 0.28], '#6d4c2f', 12);
      barrel.rotation.z = Math.PI / 2;
    }

    // Estructura del cartel.
    for (const x of [-0.25, 0.25]) {
      kit.box(g, [0.03, 1.05, 0.03], [x, 0.85, -0.2], '#424242');
    }

    kit.box(g, [0.56, 0.03, 0.03], [0, 1.35, -0.2], '#424242');
    // Botella.
    kit.cylinder(g, 0.11, 0.11, 0.5, [0, 1.05, -0.12], '#1b5e20', 16, { rough: 0.25 });
    kit.cylinder(g, 0.04, 0.09, 0.12, [0, 1.36, -0.12], '#1b5e20', 12, { rough: 0.25 });
    // Chaquetilla roja y etiqueta.
    kit.cylinder(g, 0.118, 0.118, 0.18, [0, 1.12, -0.12], '#c62828', 16);
    kit.box(g, [0.12, 0.1, 0.01], [0, 0.93, -0.005], '#fff8e1');
    // Sombrero cordobes.
    kit.cylinder(g, 0.13, 0.13, 0.015, [0, 1.43, -0.12], '#111111', 18);
    kit.cylinder(g, 0.055, 0.06, 0.07, [0, 1.47, -0.12], '#111111', 14);
    // Guitarra.
    const body = kit.sphere(g, 0.06, [0.13, 1.0, -0.02], '#b5651d');
    body.scale.set(1, 1.2, 0.4);
    kit.box(g, [0.02, 0.18, 0.02], [0.17, 1.13, -0.02], '#5d4037').rotation.z = -0.4;
    // Rotulo.
    kit.box(g, [0.5, 0.1, 0.02], [0, 0.7, -0.19], '#c62828');
  },
};

/** Edificio de una parcela (o emblematico) por su tipo; si no existe, una tienda. */
export function buildModel(T: Three, kit: Kit, kind: string): Group {
  const group = new T.Group();
  (EMBLEMS[kind] || BUILDERS[kind] || BUILDERS['tienda'])(kit, group);
  return group;
}

/** Altura aproximada de un modelo (para la animacion de salir del suelo). */
export function modelHeight(kind: string): number {
  return EMBLEMS[kind] ? 2.3 : kind === 'oficinas' || kind === 'iglesia' || kind === 'electrica' ? 1.3 : 0.9;
}

export function createKit(T: Three): Kit {
  return new Kit(T);
}

export type { Kit };

/** Descampado con hierbajos y cartel de "SE VENDE". */
export function buildLot(T: Three, kit: Kit, saleTexture: ThreeModule.Texture): Group {
  const group = new T.Group();
  kit.box(group, [0.94, 0.03, 1.2], [0, 0.015, 0], '#a1785a');

  for (let index = 0; index < 7; index += 1) {
    const x = ((index * 37) % 80) / 100 - 0.4;
    const z = ((index * 53) % 100) / 100 - 0.5;
    kit.cylinder(group, 0, 0.035, 0.08, [x, 0.06, z], '#7cb342', 5);
  }

  kit.box(group, [0.03, 0.42, 0.03], [0.18, 0.21, 0.2], '#6d4c2f');
  const sign = new T.Mesh(new T.PlaneGeometry(0.42, 0.21), new T.MeshStandardMaterial({ map: saleTexture, side: T.DoubleSide }));
  sign.position.set(0.18, 0.42, 0.22);
  group.add(sign);
  return group;
}

/** Monumento decorativo de las parcelas que no se compran (Suerte, Caja B, impuestos). */
export function buildFeature(T: Three, kit: Kit, kind: string): Group {
  const group = new T.Group();
  kit.box(group, [0.94, 0.02, 1.2], [0, 0.01, 0], '#cfd8dc');

  if (kind === 'chance') {
    // Interrogacion: un tubo que sigue la forma del "?" (gancho arriba, baja curvandose al centro y acaba en un palo
    // corto), mas el punto de abajo y un pedestal.
    const points = [
      [-0.14, 0.63],
      [-0.12, 0.71],
      [-0.06, 0.77],
      [0.02, 0.785],
      [0.1, 0.76],
      [0.145, 0.69],
      [0.135, 0.61],
      [0.08, 0.55],
      [0.02, 0.5],
      [0, 0.44],
      [0, 0.36],
    ].map(([x, y]) => new T.Vector3(x, y, 0));
    const path = new T.CatmullRomCurve3(points);
    const orange = kit.material('#ff9800');
    group.add(new T.Mesh(new T.TubeGeometry(path, 48, 0.048, 12, false), orange));
    // Puntas redondeadas.
    kit.sphere(group, 0.048, [points[0].x, points[0].y, 0], '#ff9800');
    kit.sphere(group, 0.048, [0, 0.36, 0], '#ff9800');
    // El punto.
    kit.sphere(group, 0.065, [0, 0.21, 0], '#ff9800');
    kit.cylinder(group, 0.16, 0.2, 0.08, [0, 0.06, 0], '#5d4037', 16);
  } else if (kind === 'community') {
    kit.box(group, [0.5, 0.3, 0.3], [0, 0.17, 0], '#5d4037');
    kit.box(group, [0.14, 0.06, 0.04], [0, 0.35, 0], '#3e2723');
    kit.box(group, [0.5, 0.04, 0.31], [0, 0.2, 0], '#c9a227', { metal: 0.6 });
  } else {
    // Hacienda: oficina gris con un euro enorme.
    kit.box(group, [0.6, 0.44, 0.5], [0, 0.22, -0.1], '#90a4ae');
    const euro = new T.Mesh(new T.TorusGeometry(0.12, 0.035, 8, 20, Math.PI * 1.5), kit.material('#c9a227', { metal: 0.7 }));
    euro.position.set(0, 0.7, -0.1);
    euro.rotation.z = Math.PI * 0.25;
    group.add(euro);
  }

  return group;
}

/** Casita verde (casa) o roja mas grande (hotel) para la franja de color. */
export function buildHouseMarker(T: Three, kit: Kit, hotel: boolean): Group {
  const group = new T.Group();
  const color = hotel ? '#d32f2f' : '#2e9e44';
  const width = hotel ? 0.26 : 0.13;
  kit.box(group, [width, 0.08, 0.13], [0, 0.04, 0], color);
  kit.roof(group, width, 0.13, 0.06, [0, 0.08, 0], hotel ? '#8e1b1b' : '#1b6b2c');
  return group;
}

/** Banderita del dueño en la esquina de la parcela. */
export function buildFlag(T: Three, kit: Kit, color: string): Group {
  const group = new T.Group();
  kit.cylinder(group, 0.008, 0.008, 0.36, [0, 0.18, 0], '#424242', 6);
  kit.box(group, [0.14, 0.09, 0.005], [0.07, 0.31, 0], color);
  return group;
}
