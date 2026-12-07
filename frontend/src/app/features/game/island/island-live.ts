import type * as ThreeModule from 'three';
import { IslShow } from '../../../core/services/socket.service';
import { DemoName, LiveLook, LiveRun, LiveSetup, PlaySound, Shot, Three, V3, buildEventDemos, clamp01 } from './island-events';
import { TileDemoName, buildTileDemos } from './island-tile-events';
import { tileSlots } from './island-tiles';
import { IslandWorld } from './island-world';

/*
 * Animaciones de los eventos en la partida: las mismas que se prepararon con bots (puente, cancela, geiser, cofres,
 * rocas, gaviota y casillas), con los muñecos vestidos como los jugadores de verdad.
 *
 * El servidor manda `turn.show` (que animacion, cuando empieza, cuanto dura y quien sale) y ya deja a cada uno en su
 * casilla de llegada. Mientras dura, la escena esconde las fichas de los que salen y la camara la lleva la animacion.
 * El tiempo se ajusta a la duracion del servidor (por si no cuadra al milisegundo): todos ven lo mismo a la vez.
 */

const CHALLENGES: DemoName[] = ['bridge', 'gate', 'chests', 'geyser', 'boulders', 'gull'];

interface Playing {
  seq: number;
  root: ThreeModule.Group;
  run: LiveRun;
  show: IslShow;
  previous: number;
}

export class IslandLive {
  private current: Playing | null = null;
  /** Efectos de sonido (los pone el componente con el servicio de audio). */
  play: PlaySound | null = null;

  constructor(
    private readonly T: Three,
    private readonly scene: ThreeModule.Scene,
    private readonly world: IslandWorld,
    /** Camiseta y cara de cada jugador (las de su ficha). */
    private readonly look: (playerId: string) => LiveLook | null,
    /** Al acabar: la escena vuelve a dejar el decorado como diga la partida (puente roto, cancela abierta…). */
    private readonly restore: () => void,
  ) {}

  /** Si la animacion de ahora tapa a ese jugador (su ficha no se ve). */
  hides(playerId: string, now: number, show: IslShow | null | undefined): boolean {
    return !!show && now < show.at + show.ms && show.cast.includes(playerId);
  }

  /** Donde esta el muñeco de ese jugador en la animacion (para los textos de encima de la cabeza). */
  position(playerId: string): V3 | null {
    const current = this.current;

    if (!current) {
      return null;
    }

    const role = current.show.cast.indexOf(playerId);
    return role >= 0 ? current.run.actor(role) : null;
  }

  /** Plano de camara de la animacion en marcha. */
  shot(): Shot | null {
    return this.current ? this.current.run.shot() : null;
  }

  get active(): boolean {
    return !!this.current;
  }

  update(now: number, time: number, delta: number, show: IslShow | null | undefined): void {
    const running = show && now < show.at + show.ms ? show : null;

    if (this.current && (!running || running.seq !== this.current.seq)) {
      this.finish();
    }

    if (running && !this.current) {
      this.current = this.build(running);
    }

    const current = this.current;

    if (!current) {
      return;
    }

    // Del principio al final de la animacion en lo que dura en el servidor.
    const { run } = current;
    const u = clamp01((now - running!.at) / running!.ms);
    const s = run.start + u * (run.period - run.start);

    try {
      run.run(s, current.previous, time, delta);
    } catch {
      // Una animacion nunca debe parar la partida: si falla, se quita y se ven las fichas.
      this.finish();
      return;
    }

    current.previous = s;
  }

  dispose(): void {
    this.finish();
  }

  private build(show: IslShow): Playing | null {
    const T = this.T;
    const root = new T.Group();
    this.scene.add(root);
    // Las animaciones meten sus cosas en "la escena": aqui, un grupo que se quita entero al acabar.
    const stage = root as unknown as ThreeModule.Scene;
    const setup: LiveSetup = {
      cast: show.cast.map((playerId) => (playerId ? this.look(playerId) : null)),
      variant: show.variant,
      path: show.path,
      spot: show.spot,
      stops: show.stops,
      from: show.from,
    };
    let run: LiveRun | null;

    try {
      if (CHALLENGES.includes(show.kind as DemoName)) {
        const kind = show.kind as DemoName;
        run = buildEventDemos(T, stage, this.world, this.play, { ...setup, only: kind }).live(kind);
      } else {
        const kind = show.kind as TileDemoName;
        const slot = tileSlots()[show.tile];
        run = buildTileDemos(T, stage, new Map([[kind, slot]]), this.play, setup).live(kind);
      }
    } catch {
      run = null;
    }

    if (!run) {
      this.scene.remove(root);
      this.release(root, show);
      return null;
    }

    // Que suenen tambien los efectos del primer instante.
    return { seq: show.seq, root, run, show, previous: run.start - 0.001 };
  }

  private finish(): void {
    const current = this.current;
    this.current = null;

    if (!current) {
      return;
    }

    this.scene.remove(current.root);
    this.release(current.root, current.show);
    // El geiser y la gaviota vuelven a moverse solos; el puente y la cancela, como digan la partida.
    this.world.rigs.geyser.busy = false;
    this.world.rigs.geyser.jet.visible = false;
    this.world.rigs.gull.busy = false;
    this.restore();
  }

  /** Libera lo que ha creado la animacion (menos las caras de los jugadores, que son de sus fichas). */
  private release(root: ThreeModule.Object3D, show: IslShow): void {
    const keep = new Set<ThreeModule.Texture>();

    for (const playerId of show.cast) {
      const face = playerId ? this.look(playerId)?.face : null;

      if (face) {
        keep.add(face);
      }
    }

    root.traverse((object) => {
      const mesh = object as ThreeModule.Mesh;
      mesh.geometry?.dispose();
      const material = mesh.material as ThreeModule.Material | ThreeModule.Material[] | undefined;
      (Array.isArray(material) ? material : material ? [material] : []).forEach((item) => {
        const map = (item as ThreeModule.MeshStandardMaterial).map;

        if (map && !keep.has(map)) {
          map.dispose();
        }

        item.dispose();
      });
    });
  }
}
