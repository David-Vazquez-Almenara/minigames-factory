import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { IslTile } from '../../../core/services/socket.service';
import { TILE_STYLE } from './island-layout';
import { MAX_X, MAX_Z, MIN_X, MIN_Z, terrainHeight } from './island-terrain';
import { tileSlots } from './island-tiles';

/*
 * Minimapa de La isla (abajo a la izquierda): la isla vista desde arriba con su forma de verdad (costa, montes, el rio
 * del desfiladero), el camino principal y el de abajo, las casillas especiales con su color y una ficha por jugador en
 * su casilla (la del turno late y la mia lleva borde blanco). Orientado como la camara al empezar (el norte arriba).
 */

export interface MinimapPlayer {
  playerId: string;
  name: string;
  position: number;
  color: string;
  mine: boolean;
  turn: boolean;
}

interface Dot {
  index: number;
  x: number;
  y: number;
  color: string;
  title: string;
  big: boolean;
}

/** Margen alrededor del mapa (en metros del mundo). */
const PAD = 2;
const WIDTH = MAX_X - MIN_X;
const HEIGHT = MAX_Z - MIN_Z;

let landImage: string | null = null;

/** La isla pintada desde arriba (se calcula una vez): agua transparente, arena, hierba y roca segun la altura. */
function islandImage(): string {
  if (landImage !== null) {
    return landImage;
  }

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * scale;
  canvas.height = HEIGHT * scale;
  const context = canvas.getContext('2d');

  if (!context) {
    landImage = '';
    return landImage;
  }

  const image = context.createImageData(canvas.width, canvas.height);
  const paint = (offset: number, r: number, g: number, b: number, a = 255) => {
    image.data[offset] = r;
    image.data[offset + 1] = g;
    image.data[offset + 2] = b;
    image.data[offset + 3] = a;
  };

  for (let row = 0; row < canvas.height; row += 1) {
    for (let column = 0; column < canvas.width; column += 1) {
      const x = MIN_X + (column + 0.5) / scale;
      const z = MIN_Z + (row + 0.5) / scale;
      const height = terrainHeight(x, z);
      const offset = (row * canvas.width + column) * 4;

      if (height < -0.05) {
        // Agua: mas clara cerca de la orilla.
        const shallow = Math.max(0, Math.min(1, 1 + height / 2.5));
        paint(offset, 40 + shallow * 60, 140 + shallow * 50, 200 + shallow * 30, Math.round(90 + shallow * 110));
      } else if (height < 0.9) {
        paint(offset, 242, 217, 160);
      } else if (height < 7) {
        const dark = (height - 0.9) / 6.1;
        paint(offset, 124 - dark * 45, 195 - dark * 55, 90 - dark * 32);
      } else {
        const light = Math.min(1, (height - 7) / 8);
        paint(offset, 120 + light * 60, 112 + light * 60, 98 + light * 60);
      }
    }
  }

  context.putImageData(image, 0, 0);
  landImage = canvas.toDataURL();
  return landImage;
}

/** Casillas en el mapa (x, z del mundo) y los dos caminos como lineas. */
function buildMap(tiles: IslTile[]): { dots: Dot[]; main: string; detour: string; at: Map<number, { x: number; y: number }> } {
  const slots = tileSlots();
  const at = new Map<number, { x: number; y: number }>();
  const dots: Dot[] = [];
  const main: string[] = [];
  const detour: string[] = [];

  for (const tile of tiles) {
    const slot = slots[tile.index];

    if (!slot) {
      continue;
    }

    const point = { x: slot.x, y: slot.z };
    at.set(tile.index, point);
    (slot.route === 'main' ? main : detour).push(`${point.x.toFixed(2)},${point.y.toFixed(2)}`);

    if (!['blank', 'plank'].includes(tile.kind) || slot.challenge) {
      const style = TILE_STYLE[tile.kind] || TILE_STYLE['blank'];
      dots.push({
        index: tile.index,
        ...point,
        color: style.color,
        title: `${style.name}${tile.detour ? ' (camino de abajo)' : ''}`,
        big: tile.kind === 'start' || tile.kind === 'goal' || tile.kind === 'evil' || !!slot.challenge,
      });
    }
  }

  // El camino de abajo sale del puente y vuelve al otro lado (se dibuja de una punta a la otra).
  const bridge = slots.find((slot) => slot.challenge === 'bridge');
  const exit = bridge ? slots[bridge.number + 1] : undefined;

  if (bridge && exit && detour.length) {
    detour.unshift(`${bridge.x.toFixed(2)},${bridge.z.toFixed(2)}`);
    detour.push(`${exit.x.toFixed(2)},${exit.z.toFixed(2)}`);
  }

  return { dots, main: main.join(' '), detour: detour.join(' '), at };
}

@Component({
  selector: 'app-island-minimap',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let map = layout();
    <svg [attr.viewBox]="viewBox" role="img" aria-label="Minimapa de la isla">
      <rect class="sea" [attr.x]="minX - pad" [attr.y]="minZ - pad" [attr.width]="width + pad * 2" [attr.height]="height + pad * 2" rx="6" />
      @if (land) {
      <image [attr.href]="land" [attr.x]="minX" [attr.y]="minZ" [attr.width]="width" [attr.height]="height" preserveAspectRatio="none" />
      }
      <polyline class="road detour" [attr.points]="map.detour" />
      <polyline class="road" [attr.points]="map.main" />
      @for (dot of map.dots; track dot.index) {
      <circle class="dot" [class.big]="dot.big" [attr.cx]="dot.x" [attr.cy]="dot.y" [attr.r]="dot.big ? 2.4 : 1.5" [attr.fill]="dot.color">
        <title>{{ dot.title }}</title>
      </circle>
      }
      @if (round()) {
      <text class="round" [attr.x]="minX + 3" [attr.y]="minZ + 9">Ronda {{ round() }}</text>
      }
      @for (token of tokens(); track token.playerId) {
      <circle class="token" [class.mine]="token.mine" [class.turn]="token.turn" [attr.cx]="token.x" [attr.cy]="token.y" r="3.4" [attr.fill]="token.color">
        <title>{{ token.name }}</title>
      </circle>
      }
    </svg>
  `,
  styles: [
    `
      :host { display: block; }
      svg { display: block; width: 100%; height: auto; overflow: visible; }
      .sea { fill: #3aa0d0; stroke: #000; stroke-width: 1.2; }
      .road { fill: none; stroke: #6d4c41; stroke-width: 1.1; stroke-linejoin: round; stroke-linecap: round; opacity: 0.85; }
      .road.detour { stroke-dasharray: 2 1.6; }
      .dot { stroke: #000; stroke-width: 0.5; }
      .round { font: 900 7px system-ui, sans-serif; fill: #fff; stroke: #000; stroke-width: 1.6px; paint-order: stroke; }
      .token { stroke: #000; stroke-width: 0.9; transition: cx 400ms ease, cy 400ms ease; }
      .token.mine { stroke: #fff; stroke-width: 1.4; }
      .token.turn { animation: pulse 900ms ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
      @keyframes pulse { 50% { transform: scale(1.4); } }
    `,
  ],
})
export class IslandMinimapComponent {
  readonly tiles = input.required<IslTile[]>();
  readonly players = input.required<MinimapPlayer[]>();
  readonly round = input<number | null>(null);

  readonly pad = PAD;
  readonly minX = MIN_X;
  readonly minZ = MIN_Z;
  readonly width = WIDTH;
  readonly height = HEIGHT;
  readonly viewBox = `${MIN_X - PAD} ${MIN_Z - PAD} ${WIDTH + PAD * 2} ${HEIGHT + PAD * 2}`;
  readonly land = islandImage();
  readonly layout = computed(() => buildMap(this.tiles()));

  /** Fichas de los jugadores; si hay varios en la misma casilla se reparten alrededor de ella. */
  readonly tokens = computed(() => {
    const at = this.layout().at;
    const groups = new Map<number, MinimapPlayer[]>();

    for (const player of this.players()) {
      groups.set(player.position, [...(groups.get(player.position) || []), player]);
    }

    const tokens: Array<MinimapPlayer & { x: number; y: number }> = [];

    for (const [position, group] of groups) {
      const point = at.get(position);

      if (!point) {
        continue;
      }

      // El del turno, el ultimo (encima de los demas).
      const ordered = [...group].sort((a, b) => Number(a.turn) - Number(b.turn));
      ordered.forEach((player, index) => {
        const angle = (index / ordered.length) * Math.PI * 2 - Math.PI / 2;
        const spread = ordered.length > 1 ? 2.6 : 0;
        tokens.push({ ...player, x: point.x + Math.cos(angle) * spread, y: point.y + Math.sin(angle) * spread });
      });
    }

    return tokens.sort((a, b) => Number(a.turn) - Number(b.turn));
  });
}
