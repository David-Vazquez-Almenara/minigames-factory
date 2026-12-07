import type * as ThreeModule from 'three';
import { IslSpecialDie } from '../../../core/services/socket.service';

/*
 * Dados especiales de La isla (los mismos que en el servidor) y el dado verde de la fortuna: nombre, colores y caras.
 * Las caras son las que se ven en el dado 3D; el de 12 y el de elegir solo pintan algunas (al pararse se pone el
 * numero que ha salido en la cara de delante).
 */

export interface DieLook {
  name: string;
  /** Para el panel: que hace. */
  help: string;
  color: string;
  ink: string;
  faces: string[];
}

export const SPECIAL_DICE: Record<IslSpecialDie, DieLook> = {
  alto: { name: 'Dado alto', help: '4, 5 o 6', color: '#ef6c00', ink: '#ffffff', faces: ['4', '4', '5', '5', '6', '6'] },
  lento: { name: 'Dado lento', help: '1, 2 o 3: para caer justo donde quieres', color: '#42a5f5', ink: '#ffffff', faces: ['1', '1', '2', '2', '3', '3'] },
  doce: { name: 'Dado de 12', help: 'del 1 al 12', color: '#7e57c2', ink: '#ffffff', faces: ['2', '4', '6', '8', '10', '12'] },
  todo: { name: 'Todo o nada', help: '0 o 10', color: '#263238', ink: '#ffd54f', faces: ['0', '0', '0', '10', '10', '10'] },
  espejo: { name: 'Dado espejo', help: 'saca lo mismo que el normal: siempre dobles', color: '#b0bec5', ink: '#263238', faces: ['=', '=', '=', '=', '=', '='] },
  elegir: { name: 'Dado a elegir', help: 'tú eliges el número', color: '#ffd54f', ink: '#5d4037', faces: ['?', '?', '?', '?', '?', '?'] },
  pirata: { name: 'Dado pirata', help: '−3, −2, −1, 8, 9 o 10', color: '#5d4037', ink: '#ffe0b2', faces: ['−3', '−2', '−1', '8', '9', '10'] },
  ladron: { name: 'Dado del ladrón', help: 'del 1 al 6, y el que va primero retrocede lo mismo', color: '#c62828', ink: '#ffffff', faces: ['1', '2', '3', '4', '5', '6'] },
};

export const FORTUNE_DIE: DieLook = { name: 'Dado de la fortuna', help: '', color: '#43a047', ink: '#ffffff', faces: ['−5', '−5', '0', '6', '6', '10'] };

/** Como se escribe un valor en una cara (los negativos con el signo menos de verdad). */
export function faceLabel(value: number): string {
  return value < 0 ? `−${-value}` : String(value);
}

/** Textura de una cara: el color del dado con el numero grande. */
export function faceTexture(T: typeof ThreeModule, look: DieLook, label: string): ThreeModule.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  context.fillStyle = look.color;
  context.beginPath();
  context.roundRect(0, 0, 128, 128, 18);
  context.fill();
  context.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  context.lineWidth = 6;
  context.beginPath();
  context.roundRect(8, 8, 112, 112, 14);
  context.stroke();
  context.font = `900 ${label.length > 2 ? 46 : label.length > 1 ? 58 : 72}px system-ui, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineWidth = 8;
  context.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  context.strokeText(label, 64, 68);
  context.fillStyle = look.ink;
  context.fillText(label, 64, 68);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}
