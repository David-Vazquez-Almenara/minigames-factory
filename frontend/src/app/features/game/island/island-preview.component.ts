import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, inject, viewChild } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { IslTile, IslTileKind, IslandPublicState } from '../../../core/services/socket.service';
import { IslandScene } from './island-scene';

/*
 * Vista previa del mapa de La isla (solo para diseñarlo): /dev/isla  (?casillas=0 sin casillas, ?numeros=1 con el
 * numero de cada casilla). Sin partida. Raton: arrastrar para girar, rueda para acercar, boton derecho para desplazar.
 */

function previewTiles(): IslTile[] {
  const tiles: IslTile[] = [];

  // Mismas casillas que el tablero del servidor: 77 del principal y 14 del camino de abajo.
  for (let index = 0; index < 77; index += 1) {
    const kind: IslTileKind = index === 0 ? 'start' : index === 76 ? 'goal' : 'blank';
    tiles.push({ index, kind, value: null, target: null, next: index < 76 ? index + 1 : null, prev: index > 0 ? index - 1 : null, progress: index, detour: false });
  }

  for (let step = 0; step < 14; step += 1) {
    tiles.push({ index: 77 + step, kind: 'blank', value: null, target: null, next: null, prev: null, progress: 34 + step / 15, detour: true });
  }

  return tiles;
}

@Component({
  selector: 'app-island-preview',
  standalone: true,
  template: `
    <div class="host" #host><canvas #canvas></canvas></div>
    <p class="hint">Arrastra para girar · rueda para acercar · botón derecho para desplazar</p>
  `,
  styles: [
    `
      :host { position: fixed; inset: 0; display: block; z-index: 5; }
      .host { position: relative; width: 100%; height: 100%; }
      canvas { width: 100%; height: 100%; display: block; touch-action: none; }
      .hint {
        position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); margin: 0;
        padding: 6px 14px; border-radius: 999px; background: rgba(0, 0, 0, 0.45); color: #fff;
        font: 600 13px system-ui, sans-serif; pointer-events: none;
      }
    `,
  ],
})
export class IslandPreviewComponent implements AfterViewInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly zone = inject(NgZone);
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly hostRef = viewChild.required<ElementRef<HTMLElement>>('host');
  private scene: IslandScene | null = null;
  private controls: { update(): void; dispose(): void } | null = null;
  private frame = 0;
  private destroyed = false;

  async ngAfterViewInit(): Promise<void> {
    const params = this.route.snapshot.queryParamMap;
    const state: IslandPublicState = {
      tiles: previewTiles(),
      gateOpen: false,
      order: [],
      stage: 'turns',
      stageEndsAt: null,
      round: 1,
      players: [],
      orderRolls: [],
      turn: null,
      fx: [],
      pick: null,
      lastMinigame: null,
      winnerId: null,
      results: null,
      goal: 76,
      gateTarget: 2,
      farBehind: 10,
    };
    const [T, { OrbitControls }] = await Promise.all([import('three'), import('three/examples/jsm/controls/OrbitControls.js')]);

    if (this.destroyed) {
      return;
    }

    const canvas = this.canvasRef().nativeElement;
    this.scene = new IslandScene(T, canvas, this.hostRef().nativeElement, state, [], '', {
      showSlots: params.get('casillas') !== '0',
      numbers: params.get('numeros') === '1',
    });
    const camera = this.scene.cameraObject;
    camera.position.set(0, 62, 98);
    const controls = new OrbitControls(camera, canvas);
    controls.target.set(0, 4, 0);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2.05;
    controls.minDistance = 6;
    controls.maxDistance = 260;
    controls.update();
    this.controls = controls;

    this.zone.runOutsideAngular(() => {
      const loop = () => {
        if (this.destroyed) {
          return;
        }

        this.frame = requestAnimationFrame(loop);
        this.controls?.update();
        this.scene?.render(Date.now());
      };
      loop();
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.frame);
    this.controls?.dispose();
    this.scene?.dispose();
  }
}
