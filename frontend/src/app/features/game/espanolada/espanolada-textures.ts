import type * as ThreeModule from 'three';
import { EspCell } from '../../../core/services/socket.service';

type Three = typeof ThreeModule;

// Pixeles por unidad del mundo en las texturas de las casillas.
const PX = 256;

/** Colores de fondo (sin foto) de cada ciudad. */
const CITY_BACKGROUND: Record<string, [string, string]> = {
  jerez: ['#6d4c2f', '#2e1f12'],
  sevilla: ['#9c2d6b', '#3e1129'],
  barcelona: ['#a8322a', '#3d1210'],
  madrid: ['#1f7a45', '#0b2e19'],
};

const CORNER_STYLE: Record<string, { icon: string; background: string }> = {
  go: { icon: '➡️', background: '#f6e7a1' },
  jail: { icon: '🚔', background: '#f2c9a1' },
  parking: { icon: '🚗', background: '#cfe8d6' },
  goToJail: { icon: '👮', background: '#c9ddf2' },
};

/** Texto blanco con borde negro, partido en lineas que quepan en `width`. */
function outlinedText(context: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, size: number, maxLines = 3): number {
  context.font = `900 ${size}px "Trebuchet MS", Arial, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const words = text.split(' ');
  const lines: string[] = [];
  let line = '';

  for (const word of words) {
    const next = line ? `${line} ${word}` : word;

    if (context.measureText(next).width > width && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }

  if (line) {
    lines.push(line);
  }

  const shown = lines.slice(0, maxLines);
  const start = y - ((shown.length - 1) * size * 1.05) / 2;
  context.lineJoin = 'round';
  context.lineWidth = Math.max(4, size * 0.22);
  context.strokeStyle = '#000';
  context.fillStyle = '#fff';

  shown.forEach((text, index) => {
    context.strokeText(text, x, start + index * size * 1.05);
    context.fillText(text, x, start + index * size * 1.05);
  });

  return shown.length;
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image.naturalWidth ? image : null);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/** Simbolo de la casilla cuando no hay foto (o de las casillas especiales). */
function cellIcon(cell: EspCell): string {
  switch (cell.kind) {
    case 'chance':
      return '❓';
    case 'community':
      return '💼';
    case 'incomeTax':
      return '💸';
    case 'luxuryTax':
      return '✈️';
    case 'utility':
      return cell.utility === 'electric' ? '⚡' : '💧';
    case 'station':
      return '🏛️';
    default:
      return '';
  }
}

/** Pinta una casilla: foto (o fondo de su ciudad), franja de color arriba, nombre y precio con borde negro. */
function paintCell(canvas: HTMLCanvasElement, cell: EspCell, photo: HTMLImageElement | null, ownerColor: string | null = null): void {
  const context = canvas.getContext('2d')!;
  const width = canvas.width;
  const height = canvas.height;
  const [top, bottom] = CITY_BACKGROUND[cell.city || ''] || ['#4d5b6b', '#1f262e'];
  const special = cell.kind !== 'property' && cell.kind !== 'station';
  const gradient = context.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, special ? '#f4efe1' : top);
  gradient.addColorStop(1, special ? '#d9d2bd' : bottom);
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);

  if (photo) {
    const scale = Math.max(width / photo.naturalWidth, height / photo.naturalHeight);
    context.drawImage(photo, (width - photo.naturalWidth * scale) / 2, (height - photo.naturalHeight * scale) / 2, photo.naturalWidth * scale, photo.naturalHeight * scale);
    // Oscurece un poco para que se lean las letras.
    context.fillStyle = 'rgba(0, 0, 0, 0.25)';
    context.fillRect(0, 0, width, height);
  } else {
    const icon = cellIcon(cell);

    if (icon) {
      context.font = `${width * 0.42}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(icon, width / 2, height * 0.58);
    }
  }

  // Franja de color (calles) o banda negra (emblematicos).
  const band = height * 0.2;

  if (cell.kind === 'property') {
    context.fillStyle = cell.color || '#999';
    context.fillRect(0, 0, width, band);
    context.fillStyle = 'rgba(0, 0, 0, 0.85)';
    context.fillRect(0, band - 4, width, 4);
  } else if (cell.kind === 'station') {
    context.fillStyle = '#1b1b1b';
    context.fillRect(0, 0, width, band);
    context.font = `900 ${band * 0.38}px "Trebuchet MS", Arial, sans-serif`;
    context.fillStyle = '#ffd54f';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText('EMBLEMÁTICO', width / 2, band / 2);
  }

  outlinedText(context, cell.name, width / 2, cell.kind === 'property' || cell.kind === 'station' ? height * 0.42 : height * 0.22, width * 0.9, width * 0.13);

  if (cell.price) {
    outlinedText(context, `${cell.price} €`, width / 2, height * 0.87, width * 0.9, width * 0.15, 1);
  } else if (cell.subtitle) {
    outlinedText(context, cell.subtitle, width / 2, height * 0.86, width * 0.9, width * 0.085, 2);
  }

  // Borde de la casilla: negro sin dueño; con dueño, del color de su camiseta (mas grueso, con un filo negro fuera).
  if (ownerColor) {
    context.strokeStyle = ownerColor;
    context.lineWidth = 14;
    context.strokeRect(9, 9, width - 18, height - 18);
    context.strokeStyle = '#000';
    context.lineWidth = 4;
    context.strokeRect(2, 2, width - 4, height - 4);
  } else {
    context.strokeStyle = '#000';
    context.lineWidth = 6;
    context.strokeRect(3, 3, width - 6, height - 6);
  }
}

/** Lo que hace falta para repintar una casilla (foto ya cargada y color del dueño actual). */
interface CellPaint {
  canvas: HTMLCanvasElement;
  cell: EspCell;
  photo: HTMLImageElement | null;
  ownerColor: string | null;
}

/** Textura de una casilla (se repinta con la foto cuando carga). */
export function cellTexture(T: Three, cell: EspCell): ThreeModule.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = PX;
  canvas.height = Math.round(PX * 1.5);
  paintCell(canvas, cell, null);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  const paint: CellPaint = { canvas, cell, photo: null, ownerColor: null };
  texture.userData['paint'] = paint;

  if (cell.image) {
    void loadImage(cell.image).then((photo) => {
      if (photo) {
        paint.photo = photo;
        paintCell(canvas, cell, photo, paint.ownerColor);
        texture.needsUpdate = true;
      }
    });
  }

  return texture;
}

/** Cambia el color del marco de una casilla (null = sin dueño, marco negro). */
export function setCellOwnerColor(texture: ThreeModule.CanvasTexture, ownerColor: string | null): void {
  const paint = texture.userData['paint'] as CellPaint | undefined;

  if (!paint || paint.ownerColor === ownerColor) {
    return;
  }

  paint.ownerColor = ownerColor;
  paintCell(paint.canvas, paint.cell, paint.photo, ownerColor);
  texture.needsUpdate = true;
}

/** Textura de una esquina: Salida, Soto del Real, aparcar y "te pilla Hacienda". */
export function cornerTexture(T: Three, cell: EspCell): ThreeModule.CanvasTexture {
  const size = PX * 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d')!;
  const style = CORNER_STYLE[cell.kind] || CORNER_STYLE['parking'];
  context.fillStyle = style.background;
  context.fillRect(0, 0, size, size);
  context.font = `${size * 0.3}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(style.icon, size / 2, size * 0.5);
  outlinedText(context, cell.name.toUpperCase(), size / 2, size * 0.2, size * 0.86, size * 0.1, 2);

  if (cell.subtitle) {
    outlinedText(context, cell.subtitle, size / 2, size * 0.82, size * 0.86, size * 0.055, 2);
  }

  context.strokeStyle = '#000';
  context.lineWidth = 8;
  context.strokeRect(4, 4, size - 8, size - 8);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** El centro del tablero: el letrero rojo de ESPAÑOLADA cruzado, como el del Monopoly. */
export function centerTexture(T: Three): ThreeModule.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#cfe8d6';
  context.fillRect(0, 0, size, size);
  context.save();
  context.translate(size / 2, size / 2);
  context.rotate(-Math.PI / 5);
  context.fillStyle = '#000';
  context.fillRect(-size * 0.47, -size * 0.11, size * 0.94, size * 0.22);
  context.fillStyle = '#e31b23';
  context.fillRect(-size * 0.46, -size * 0.1, size * 0.92, size * 0.2);
  context.strokeStyle = '#fff';
  context.lineWidth = 8;
  context.strokeRect(-size * 0.44, -size * 0.085, size * 0.88, size * 0.17);
  context.font = `900 ${size * 0.11}px "Trebuchet MS", Arial, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineWidth = 14;
  context.strokeStyle = '#000';
  context.strokeText('ESPAÑOLADA', 0, 4);
  context.fillStyle = '#fff';
  context.fillText('ESPAÑOLADA', 0, 4);
  context.font = `800 ${size * 0.03}px "Trebuchet MS", Arial, sans-serif`;
  context.fillStyle = '#000';
  context.fillText('Edición "aquí no ha pasado nada"', 0, size * 0.15);
  context.restore();
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Cara de un dado con sus puntos. */
export function diceFaceTexture(T: Three, value: number): ThreeModule.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fdfdfd';
  context.fillRect(0, 0, size, size);
  context.strokeStyle = '#d0d0d0';
  context.lineWidth = 6;
  context.strokeRect(3, 3, size - 6, size - 6);
  const spots: Record<number, Array<[number, number]>> = {
    1: [[0.5, 0.5]],
    2: [[0.27, 0.27], [0.73, 0.73]],
    3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
    4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
    5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
    6: [[0.27, 0.25], [0.73, 0.25], [0.27, 0.5], [0.73, 0.5], [0.27, 0.75], [0.73, 0.75]],
  };
  context.fillStyle = value === 1 ? '#d32f2f' : '#111';

  for (const [x, y] of spots[value]) {
    context.beginPath();
    context.arc(x * size, y * size, size * (value === 1 ? 0.13 : 0.09), 0, Math.PI * 2);
    context.fill();
  }

  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

/** Cartel de "SE VENDE" de los descampados. */
export function forSaleTexture(T: Three): ThreeModule.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#ffd600';
  context.fillRect(0, 0, 256, 128);
  context.strokeStyle = '#000';
  context.lineWidth = 10;
  context.strokeRect(5, 5, 246, 118);
  context.fillStyle = '#c62828';
  context.font = '900 58px "Trebuchet MS", Arial, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText('SE VENDE', 128, 68);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}
