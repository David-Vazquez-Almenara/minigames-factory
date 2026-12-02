import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { AudioService } from '../../../core/services/audio.service';
import { MatchService } from '../../../core/services/match.service';
import { BingoPlayerState } from '../../../core/services/socket.service';
import { MiiStageComponent, MiiStagePlayer } from '../../../shared/components/mii-stage/mii-stage.component';
import { PlayerAvatarComponent } from '../../../shared/components/player-avatar/player-avatar.component';
import { getPlayerColor } from '../../../shared/player-colors';
import { BingoScene, SPIN_MS } from './bingo-scene';

/** Posicion de un carton en pantalla (centro y ancho, en px). */
interface BoardSlot {
  x: number;
  y: number;
  width: number;
}

// Alto del carton respecto a su ancho (cabecera con el nombre + 4x4).
const BOARD_RATIO = 1.24;
// Espacio arriba para el marcador de la bola y los avisos.
const TOP_SPACE = 64;

@Component({
  selector: 'app-bingo',
  imports: [MiiStageComponent, PlayerAvatarComponent],
  templateUrl: './bingo.component.html',
  styleUrl: './bingo.component.scss',
})
export class BingoComponent implements AfterViewInit, OnDestroy {
  private readonly matchService = inject(MatchService);
  private readonly audioService = inject(AudioService);
  private readonly zone = inject(NgZone);
  private readonly rootRef = viewChild.required<ElementRef<HTMLElement>>('root');
  private readonly sceneHostRef = viewChild.required<ElementRef<HTMLElement>>('sceneHost');
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private scene?: BingoScene;
  private frameHandle = 0;
  private tickHandle = 0;
  private resizeObserver?: ResizeObserver;
  private destroyed = false;
  private lastSpinSeq = -1;
  private lastRevealSeq = -1;
  private lastLines = new Map<string, number>();
  private announcedEnd = false;
  private toastTimer = 0;

  readonly currentPlayerId = this.matchService.currentPlayerId;
  readonly state = computed(() => this.matchService.match()?.bingo || null);
  /** Reloj comun (en decimas, para la interfaz). */
  readonly now = signal(this.matchService.serverNow());
  readonly size = signal({ width: 1280, height: 720 });
  readonly sending = signal(false);
  /** Casilla que acabo de tocar (se ve tachada al momento, antes de que llegue el estado). */
  readonly pendingIndex = signal<number | null>(null);
  readonly toast = signal<string | null>(null);

  readonly me = computed(() => this.state()?.players.find((player) => player.playerId === this.currentPlayerId) || null);
  readonly draw = computed(() => this.state()?.draw || null);
  readonly revealed = computed(() => {
    const draw = this.draw();
    return Boolean(draw) && this.now() >= draw!.revealAt;
  });
  /** Numero que acaba de salir (ya a la vista). */
  readonly currentNumber = computed(() => {
    const draw = this.draw();
    return draw?.kind === 'number' && this.revealed() ? draw.number : null;
  });
  readonly spinning = computed(() => {
    const draw = this.draw();
    return Boolean(draw) && this.now() >= draw!.startsAt && !this.revealed();
  });
  /** Me toca tachar: el numero esta en mi carton, sin tachar, y aun hay tiempo. */
  readonly mustMark = computed(() => {
    const me = this.me();
    const number = this.currentNumber();
    const draw = this.draw();

    if (!me?.card || number === null || !draw || this.state()?.stage !== 'drawing' || this.now() >= draw.markUntil) {
      return false;
    }

    const index = me.card.indexOf(number);
    return index >= 0 && !me.marked[index] && this.pendingIndex() !== index;
  });
  readonly mustPick = computed(() => this.state()?.stage === 'picking' && (this.me()?.picks || 0) > 0);
  readonly focused = computed(() => this.mustMark() || this.mustPick());
  readonly markSeconds = computed(() => Math.max(0, Math.ceil(((this.draw()?.markUntil || 0) - this.now()) / 1000)));
  readonly choiceSeconds = computed(() => Math.max(0, Math.ceil(((this.state()?.choiceEndsAt || 0) - this.now()) / 1000)));
  readonly pickSeconds = computed(() => Math.max(0, Math.ceil(((this.state()?.pickEndsAt || 0) - this.now()) / 1000)));
  readonly drawnCount = computed(() => this.state()?.drawn.length || 0);
  /** Numeros anteriores (sin el ultimo: ese ya se ve en la base del bombo). */
  readonly lastDrawn = computed(() => (this.state()?.drawn || []).slice(0, -1).slice(-8).reverse());

  /** Quien tiene el numero que acaba de salir (bailan). */
  readonly holderIds = computed(() => {
    const number = this.currentNumber();
    return new Set(number === null ? [] : (this.state()?.players || []).filter((player) => player.card?.includes(number)).map((player) => player.playerId));
  });

  /** Movil (pantalla estrecha): bombo arriba a todo el ancho, cartones en cuadricula abajo y sin personajes. */
  readonly mobile = computed(() => this.size().width < 720);
  /** En movil, donde acaba la zona del bombo (y de los ultimos numeros) y empiezan los cartones. */
  readonly mobileSceneBottom = computed(() => Math.round(Math.max(230, this.size().height * 0.4)));

  /** Ancho de la columna central (bombo y personajes): lo que queda a los lados es para los cartones. */
  readonly centerWidth = computed(() => {
    const width = this.size().width;
    return this.mobile() ? width : Math.min(640, Math.max(320, width * 0.38));
  });

  /** Cartones en pantalla: esquinas, laterales y, si hay muchos, mas columnas hacia el centro. */
  readonly slots = computed<BoardSlot[]>(() => {
    const players = this.state()?.players || [];
    const { width, height } = this.size();
    const count = Math.max(1, players.length);

    // Movil: cuadricula bajo el bombo, con las columnas que hagan los cartones mas grandes posible.
    if (this.mobile()) {
      const top = this.mobileSceneBottom() + 6;
      const areaWidth = width - 12;
      const areaHeight = height - top - 8;
      let best = { columns: 1, size: 0 };

      for (let columns = 1; columns <= Math.min(count, 5); columns += 1) {
        const rows = Math.ceil(count / columns);
        const size = Math.min(areaWidth / columns - 8, (areaHeight / rows - 8) / BOARD_RATIO, 300);

        if (size > best.size) {
          best = { columns, size };
        }
      }

      const rows = Math.ceil(count / best.columns);
      const cellWidth = areaWidth / best.columns;
      const cellHeight = Math.min(areaHeight / rows, best.size * BOARD_RATIO + 8);
      return players.map((_player, index) => ({
        x: 6 + (index % best.columns + 0.5) * cellWidth,
        y: top + (Math.floor(index / best.columns) + 0.5) * cellHeight,
        width: best.size,
      }));
    }
    const side = (width - this.centerWidth()) / 2;
    const perSide = Math.ceil(count / 2);
    const columns = Math.ceil(perSide / 3);
    const rows = Math.ceil(perSide / columns);
    const area = height - TOP_SPACE - 10;
    const columnWidth = side / columns;
    const rowHeight = area / rows;
    const boardWidth = Math.min(columnWidth * 0.92, (rowHeight * 0.92) / BOARD_RATIO, 300);
    // Primero las esquinas (arriba y abajo) y despues los huecos del medio.
    const rowOrder: number[] = [];

    for (let low = 0, high = rows - 1; low <= high; low += 1, high -= 1) {
      rowOrder.push(low);

      if (high !== low) {
        rowOrder.push(high);
      }
    }

    return players.map((_player, index) => {
      const onRight = index % 2 === 1;
      const inSide = Math.floor(index / 2);
      const column = Math.floor(inSide / rows);
      const row = rowOrder[inSide % rows];
      const x = (column + 0.5) * columnWidth;
      return { x: onRight ? width - x : x, y: TOP_SPACE + (row + 0.5) * rowHeight, width: boardWidth };
    });
  });
  /** Mi carton en grande, en el centro (para tachar o elegir). */
  readonly focusSlot = computed<BoardSlot>(() => {
    const { width, height } = this.size();
    return { x: width / 2, y: height / 2 + 10, width: Math.min(width * 0.86, (height - 110) / BOARD_RATIO, 460) };
  });

  readonly boards = computed(() => {
    const state = this.state();
    const slots = this.slots();
    const focusMine = this.focused();
    const number = this.currentNumber();
    const pending = this.pendingIndex();

    return (state?.players || []).map((player, index) => {
      const mine = player.playerId === this.currentPlayerId;
      const marked = player.marked.map((value, cell) => value || (mine && cell === pending));
      const shirt = this.shirtColor(player.playerId);
      return {
        ...player,
        mine,
        marked,
        color: shirt,
        dark: this.isDark(shirt),
        slot: mine && focusMine ? this.focusSlot() : slots[index],
        focused: mine && focusMine,
        name: this.playerName(player.playerId),
        avatarUrl: this.matchService.playerAvatar(player.playerId),
        avatarColor: this.matchService.playerColor(player.playerId),
        remaining: marked.filter((value) => !value).length,
        // Casilla del numero que acaba de salir (se ilumina).
        hot: number === null || !player.card ? -1 : player.card.indexOf(number),
      };
    });
  });

  readonly miis = computed<MiiStagePlayer[]>(() => {
    const state = this.state();
    const holders = this.holderIds();

    return (state?.players || []).map((player) => {
      const won = state?.stage === 'finished' && state.winnerIds.includes(player.playerId);
      const picking = state?.stage === 'picking' && player.picks > 0;
      return {
        id: player.playerId,
        name: this.playerName(player.playerId),
        avatarUrl: this.matchService.playerAvatar(player.playerId),
        color: this.matchService.playerColor(player.playerId),
        mood: won || holders.has(player.playerId) ? 'dance-big' : picking ? 'dance-small' : 'idle',
        label: this.playerName(player.playerId),
        labelTone: 'name',
      };
    });
  });

  readonly results = computed(() =>
    [...(this.state()?.results || [])]
      .sort((first, second) => second.points - first.points)
      .map((row) => ({ ...row, avatarUrl: this.matchService.playerAvatar(row.playerId), color: this.matchService.playerColor(row.playerId), mine: row.playerId === this.currentPlayerId })),
  );

  constructor() {
    effect(() => {
      // Sonidos de cada bola: bombo girando y bola a la vista.
      const draw = this.draw();
      const spinning = this.spinning();
      const revealed = this.revealed();

      untracked(() => {
        if (draw && spinning && this.lastSpinSeq !== draw.seq) {
          this.lastSpinSeq = draw.seq;
          this.audioService.playSfx('bola-rodar', { gain: 0.7 });
        }

        if (draw && revealed && this.lastRevealSeq !== draw.seq && this.now() - draw.revealAt < 2000) {
          this.lastRevealSeq = draw.seq;
          this.pendingIndex.set(null);

          if (draw.kind === 'minigame') {
            this.audioService.playSfx('yuju');
          } else {
            this.audioService.playSfx(this.holderIds().has(this.currentPlayerId) ? 'acierto' : 'voto', { gain: 0.8 });
          }
        }
      });
    });

    effect(() => {
      // Lineas nuevas: aviso grande y sonido. Bingo: musica de victoria.
      const state = this.state();

      untracked(() => {
        for (const player of state?.players || []) {
          const before = this.lastLines.get(player.playerId);

          if (before !== undefined && player.lines > before && state?.stage !== 'finished') {
            this.showToast(`¡${player.lines - before > 1 ? 'Líneas' : 'Línea'} de ${this.playerName(player.playerId)}! (${player.lines})`);
            this.audioService.playSfx('acierto');
          }

          this.lastLines.set(player.playerId, player.lines);
        }

        if (state?.stage === 'finished' && !this.announcedEnd) {
          this.announcedEnd = true;
          this.audioService.playFileEffect(state.winnerIds.includes(this.currentPlayerId) ? 'win' : 'lose');
        }
      });
    });
  }

  async ngAfterViewInit(): Promise<void> {
    const root = this.rootRef().nativeElement;
    this.resizeObserver = new ResizeObserver(() => this.size.set({ width: root.clientWidth, height: root.clientHeight }));
    this.resizeObserver.observe(root);
    this.size.set({ width: root.clientWidth, height: root.clientHeight });

    // Reloj de la interfaz (10 veces por segundo) y bucle del bombo, fuera de Angular.
    this.zone.runOutsideAngular(() => {
      this.tickHandle = window.setInterval(() => this.now.set(Math.floor(this.matchService.serverNow() / 100) * 100), 100);
    });

    try {
      const T = await import('three');

      if (this.destroyed) {
        return;
      }

      this.scene = new BingoScene(T, this.canvasRef().nativeElement, this.sceneHostRef().nativeElement);
    } catch {
      return;
    }

    this.zone.runOutsideAngular(() => {
      const loop = () => {
        if (this.destroyed) {
          return;
        }

        this.frameHandle = requestAnimationFrame(loop);
        this.scene?.render(this.matchService.serverNow(), this.state()?.draw || null);
      };
      loop();
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.frameHandle);
    clearInterval(this.tickHandle);
    clearTimeout(this.toastTimer);
    this.resizeObserver?.disconnect();
    this.scene?.dispose();
  }

  playerName(playerId: string | null | undefined): string {
    return this.matchService.playerName(playerId);
  }

  /**
   * Fondo del carton: el color de la camiseta del jugador. Mientras esta pantalla no sepa quien es, blanco (y en
   * cuanto llegan los datos del jugador se pone su color solo, porque se recalcula).
   */
  shirtColor(playerId: string | null | undefined): string {
    return playerId && this.matchService.playersById().has(playerId) ? getPlayerColor(this.matchService.playerColor(playerId)).body : '#ffffff';
  }

  /** Camisetas oscuras: el nombre y las lineas del carton van en blanco para que se lean. */
  isDark(hex: string): boolean {
    const value = parseInt(hex.slice(1), 16);
    const luminance = (0.299 * ((value >> 16) & 255) + 0.587 * ((value >> 8) & 255) + 0.114 * (value & 255)) / 255;
    return luminance < 0.55;
  }

  cellLabel(player: BingoPlayerState, index: number): string {
    return String(player.card?.[index] ?? '');
  }

  async choose(option: number): Promise<void> {
    const lobbyId = this.matchService.match()?.lobbyId;

    if (!lobbyId || this.sending() || this.me()?.card) {
      return;
    }

    this.sending.set(true);
    this.audioService.playSfx('voto');
    await this.matchService.bingoChoose(lobbyId, option);
    this.sending.set(false);
  }

  /** Toque en una casilla de mi carton: tachar el numero que ha salido o elegir uno (premio del minijuego). */
  async tapCell(index: number): Promise<void> {
    const lobbyId = this.matchService.match()?.lobbyId;
    const me = this.me();

    if (!lobbyId || !me?.card || this.sending() || me.marked[index]) {
      return;
    }

    if (this.mustMark() && me.card[index] === this.currentNumber()) {
      this.pendingIndex.set(index);
      this.sending.set(true);
      this.audioService.playSfx('martillo', { gain: 0.8 });
      const response = await this.matchService.bingoMark(lobbyId, index);
      this.sending.set(false);

      if (!response.ok) {
        this.pendingIndex.set(null);
      }

      return;
    }

    if (this.mustPick()) {
      this.pendingIndex.set(index);
      this.sending.set(true);
      this.audioService.playSfx('martillo', { gain: 0.8 });
      const response = await this.matchService.bingoPick(lobbyId, index);
      this.sending.set(false);

      if (!response.ok) {
        this.pendingIndex.set(null);
      }
    }
  }

  private showToast(text: string): void {
    clearTimeout(this.toastTimer);
    this.toast.set(text);
    this.toastTimer = window.setTimeout(() => this.toast.set(null), 2600);
  }

  protected readonly spinMs = SPIN_MS;
}
