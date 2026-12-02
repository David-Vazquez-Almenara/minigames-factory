import { NgTemplateOutlet } from '@angular/common';
import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { environment } from '../../../../environments/environment';
import { AudioService } from '../../../core/services/audio.service';
import { MatchService } from '../../../core/services/match.service';
import { EspCell, EspanoladaPublicState } from '../../../core/services/socket.service';
import { PlayerAvatarComponent } from '../../../shared/components/player-avatar/player-avatar.component';
import { getPlayerColor } from '../../../shared/player-colors';
import { DICE_SETTLE_S, DICE_VISIBLE_S, EspanoladaScene } from './espanolada-scene';

/** Color de la tarjeta en miniatura: el de su grupo, negro los emblematicos y gris los servicios. */
function cellColor(cell: EspCell): string {
  return cell.kind === 'property' ? cell.color || '#999' : cell.kind === 'station' ? '#1b1b1b' : '#9e9e9e';
}

@Component({
  selector: 'app-espanolada',
  imports: [NgTemplateOutlet, PlayerAvatarComponent],
  templateUrl: './espanolada.component.html',
  styleUrl: './espanolada.component.scss',
})
export class EspanoladaComponent implements AfterViewInit, OnDestroy {
  private readonly matchService = inject(MatchService);
  private readonly audioService = inject(AudioService);
  private readonly zone = inject(NgZone);
  private readonly hostRef = viewChild.required<ElementRef<HTMLElement>>('sceneHost');
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly diceARef = viewChild.required<ElementRef<HTMLElement>>('diceA');
  private readonly diceBRef = viewChild.required<ElementRef<HTMLElement>>('diceB');
  private readonly diceSumRef = viewChild.required<ElementRef<HTMLElement>>('diceSum');
  private readonly minimapRef = viewChild.required<ElementRef<HTMLCanvasElement>>('minimap');
  private scene?: EspanoladaScene;
  private frameHandle = 0;
  private frameCount = 0;
  private tickHandle = 0;
  private destroyed = false;
  private lastMoveSeq = -1;
  private lastRollSeq = -1;
  private lastCardSeq = -1;
  private announcedEnd = false;

  readonly currentPlayerId = this.matchService.currentPlayerId;
  readonly state = computed(() => this.matchService.match()?.espanolada || null);
  readonly now = signal(this.matchService.serverNow());
  readonly sending = signal(false);
  readonly selectedPlayerId = signal<string | null>(null);
  readonly zoomedCell = signal<number | null>(null);
  readonly showJailCards = signal(false);

  readonly turn = computed(() => this.state()?.turn || null);
  readonly me = computed(() => this.state()?.players.find((player) => player.playerId === this.currentPlayerId) || null);
  readonly isMyTurn = computed(() => this.turn()?.playerId === this.currentPlayerId && !this.state()?.winnerId);
  readonly turnName = computed(() => this.playerName(this.turn()?.playerId));
  readonly secondsLeft = computed(() => Math.max(0, Math.ceil(((this.turn()?.deadline || 0) - this.now()) / 1000)));
  readonly tradeSeconds = computed(() => Math.max(0, Math.ceil(((this.state()?.trade?.deadline || 0) - this.now()) / 1000)));
  readonly trade = computed(() => this.state()?.trade || null);
  readonly tradePending = computed(() => this.trade()?.status === 'pending');
  readonly canRoll = computed(() => this.isMyTurn() && this.turn()?.stage === 'roll' && !this.tradePending());
  /** Antes de tirar (o en deuda) puedo vender casas e hipotecar desde la carta en grande. */
  readonly canManage = computed(() => this.isMyTurn() && !this.tradePending() && (this.turn()?.stage === 'roll' || this.turn()?.stage === 'debt'));
  readonly inDebt = computed(() => (this.isMyTurn() && this.turn()?.stage === 'debt' ? this.turn()!.debt : null));
  readonly offerCell = computed(() => {
    const turn = this.turn();
    return turn?.stage === 'buy' && turn.offer !== null ? this.state()!.cells[turn.offer] : null;
  });
  /** Ha caido en una calle suya con el grupo completo: ¿pone casa? */
  readonly houseCell = computed(() => {
    const turn = this.turn();
    return turn?.stage === 'house' && turn.offer !== null ? this.state()!.cells[turn.offer] : null;
  });
  readonly cardShown = computed(() => (this.turn()?.stage === 'card' ? this.turn()!.card : null));
  readonly jailCardList = computed(() => Array.from({ length: this.me()?.jailCards || 0 }, (_value, index) => index));
  readonly myCells = computed(() => (this.state()?.cells || []).filter((cell) => cell.ownerId === this.currentPlayerId));
  readonly rivals = computed(() => this.players().filter((player) => !player.mine && !player.bankrupt));

  /* Negociacion que estoy preparando (solo en mi pantalla hasta que la envio). */
  readonly composing = signal(false);
  readonly tradeTargetId = signal<string | null>(null);
  readonly tradeGive = signal<number[]>([]);
  readonly tradeGet = signal<number[]>([]);
  readonly giveMoney = signal(0);
  readonly getMoney = signal(0);
  readonly giveJail = signal(0);
  readonly getJail = signal(0);
  readonly errorText = signal('');
  readonly tradeTarget = computed(() => this.players().find((player) => player.playerId === this.tradeTargetId()) || null);
  readonly tradeTargetCells = computed(() => (this.state()?.cells || []).filter((cell) => cell.ownerId === this.tradeTargetId()));
  readonly tradeEmpty = computed(
    () => !this.tradeGive().length && !this.tradeGet().length && !this.giveMoney() && !this.getMoney() && !this.giveJail() && !this.getJail(),
  );

  readonly players = computed(() =>
    (this.state()?.players || []).map((player) => ({
      ...player,
      name: this.playerName(player.playerId),
      avatarUrl: this.matchService.playerAvatar(player.playerId),
      colorId: this.matchService.playerColor(player.playerId),
      shirt: getPlayerColor(this.matchService.playerColor(player.playerId)).body,
      mine: player.playerId === this.currentPlayerId,
      turn: player.playerId === this.turn()?.playerId,
      cards: (this.state()?.cells || [])
        .filter((cell) => cell.ownerId === player.playerId)
        .map((cell) => ({ index: cell.index, color: cellColor(cell), name: cell.name, houses: cell.houses, mortgaged: cell.mortgaged, rent: this.currentRent(cell) })),
    })),
  );
  readonly selectedPlayer = computed(() => this.players().find((player) => player.playerId === this.selectedPlayerId()) || null);
  readonly zoomed = computed(() => {
    const index = this.zoomedCell();
    return index === null ? null : this.state()?.cells[index] || null;
  });
  readonly results = computed(() =>
    (this.state()?.results || []).map((row) => ({ ...row, avatarUrl: this.matchService.playerAvatar(row.playerId), colorId: this.matchService.playerColor(row.playerId), mine: row.playerId === this.currentPlayerId })),
  );

  constructor() {
    effect(() => {
      const state = this.state();

      if (state) {
        untracked(() => {
          this.scene?.sync(state);
          this.playStateSounds(state);
        });
      }
    });

    // Si se acaba el tiempo (tira solo) o ya no es mi turno, se cierra el menu de negociar.
    effect(() => {
      if (this.composing() && !(this.isMyTurn() && this.turn()?.stage === 'roll')) {
        untracked(() => this.resetTrade());
      }
    });
  }

  async ngAfterViewInit(): Promise<void> {
    this.zone.runOutsideAngular(() => {
      this.tickHandle = window.setInterval(() => this.now.set(Math.floor(this.matchService.serverNow() / 200) * 200), 200);
      window.addEventListener('keydown', this.onKeydown);
    });

    const state = this.state();

    if (!state) {
      return;
    }

    try {
      const T = await import('three');

      if (this.destroyed) {
        return;
      }

      const views = state.players.map((player) => ({
        playerId: player.playerId,
        name: this.playerName(player.playerId),
        avatarUrl: this.matchService.playerAvatar(player.playerId),
        shirt: getPlayerColor(this.matchService.playerColor(player.playerId)).body,
      }));
      this.scene = new EspanoladaScene(T, this.canvasRef().nativeElement, this.hostRef().nativeElement, state, views, environment.apiUrl);
      this.scene.onConstruction = () => this.audioService.playSfx('martillo', { gain: 0.9 });
    } catch {
      return;
    }

    this.zone.runOutsideAngular(() => {
      const loop = () => {
        if (this.destroyed) {
          return;
        }

        this.frameHandle = requestAnimationFrame(loop);
        this.scene?.render(this.matchService.serverNow());
        this.drawDiceNumbers();
        this.frameCount += 1;

        if (this.frameCount % 3 === 0) {
          this.drawMinimap();
        }
      };
      loop();
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.frameHandle);
    clearInterval(this.tickHandle);
    clearTimeout(this.errorTimer);
    window.removeEventListener('keydown', this.onKeydown);
    this.scene?.dispose();
  }

  /* -------------------------------- Acciones ------------------------------- */

  private readonly onKeydown = (event: KeyboardEvent): void => {
    if (event.code === 'Space' && this.canRoll() && !this.composing() && !(event.target instanceof HTMLInputElement)) {
      event.preventDefault();
      this.zone.run(() => void this.act('roll'));
    }
  };

  async act(action: string, extra: Record<string, unknown> = {}): Promise<boolean> {
    const lobbyId = this.matchService.match()?.lobbyId;

    if (!lobbyId || this.sending()) {
      return false;
    }

    this.sending.set(true);
    const response = await this.matchService.espAction(lobbyId, action, extra);
    this.sending.set(false);

    if (!response?.ok && response?.reason) {
      this.showError(response.reason);
    }

    return Boolean(response?.ok);
  }

  /** Vender casa, hipotecar o levantar la hipoteca de una de mis calles (desde la carta en grande). */
  manage(action: 'sell-house' | 'mortgage' | 'unmortgage', cellIndex: number, event?: Event): void {
    event?.stopPropagation();
    void this.act(action, { cellIndex });
  }

  private errorTimer = 0;

  private showError(text: string): void {
    this.errorText.set(text);
    clearTimeout(this.errorTimer);
    this.errorTimer = window.setTimeout(() => this.errorText.set(''), 3500);
  }

  /* ------------------------------- Negociar -------------------------------- */

  async openTrade(): Promise<void> {
    this.resetTrade();
    this.composing.set(true);
    const rivals = this.rivals();

    // Con un solo rival no hace falta elegir.
    if (rivals.length === 1) {
      this.tradeTargetId.set(rivals[0].playerId);
    }

    await this.act('trade-open');
  }

  closeTrade(): void {
    this.resetTrade();
    void this.act('trade-close');
  }

  resetTrade(): void {
    this.composing.set(false);
    this.tradeTargetId.set(null);
    this.tradeGive.set([]);
    this.tradeGet.set([]);
    this.giveMoney.set(0);
    this.getMoney.set(0);
    this.giveJail.set(0);
    this.getJail.set(0);
  }

  chooseTarget(playerId: string): void {
    this.tradeTargetId.set(playerId);
    this.tradeGet.set([]);
    this.getMoney.set(0);
    this.getJail.set(0);
  }

  /** Calle con casas en su grupo: solo se puede meter con el grupo entero. */
  groupHasHouses(cell: EspCell): boolean {
    return cell.kind === 'property' && (this.state()?.cells || []).some((other) => other.group === cell.group && other.houses > 0);
  }

  /**
   * Meter o sacar una calle de la oferta. Las que tienen casas en su grupo van todas juntas: al pulsar una se meten
   * (o se sacan) todas las del grupo.
   */
  toggleTradeCell(side: 'give' | 'get', cell: EspCell): void {
    const list = side === 'give' ? this.tradeGive : this.tradeGet;
    const indexes = this.groupHasHouses(cell)
      ? (this.state()?.cells || []).filter((other) => other.group === cell.group).map((other) => other.index)
      : [cell.index];
    const selected = list().includes(cell.index);
    list.set(selected ? list().filter((index) => !indexes.includes(index)) : [...new Set([...list(), ...indexes])]);
  }

  /** Bloqueada (oscurecida): tiene casas en su grupo y el grupo no esta entero en la oferta. */
  tradeCellLocked(side: 'give' | 'get', cell: EspCell): boolean {
    return this.groupHasHouses(cell) && !(side === 'give' ? this.tradeGive() : this.tradeGet()).includes(cell.index);
  }

  stepMoney(side: 'give' | 'get', delta: number): void {
    const signal = side === 'give' ? this.giveMoney : this.getMoney;
    const max = side === 'give' ? this.me()?.money || 0 : this.tradeTarget()?.money || 0;
    signal.set(Math.min(max, Math.max(0, signal() + delta)));
  }

  setMoney(side: 'give' | 'get', value: string): void {
    const signal = side === 'give' ? this.giveMoney : this.getMoney;
    const max = side === 'give' ? this.me()?.money || 0 : this.tradeTarget()?.money || 0;
    signal.set(Math.min(max, Math.max(0, Math.floor(Number(value) || 0))));
  }

  stepJail(side: 'give' | 'get', delta: number): void {
    const signal = side === 'give' ? this.giveJail : this.getJail;
    const max = side === 'give' ? this.me()?.jailCards || 0 : this.tradeTarget()?.jailCards || 0;
    signal.set(Math.min(max, Math.max(0, signal() + delta)));
  }

  async sendTrade(): Promise<void> {
    const toId = this.tradeTargetId();

    if (!toId || this.tradeEmpty()) {
      return;
    }

    const ok = await this.act('trade-propose', {
      toId,
      give: { cells: this.tradeGive(), money: this.giveMoney(), jailCards: this.giveJail() },
      get: { cells: this.tradeGet(), money: this.getMoney(), jailCards: this.getJail() },
    });

    if (ok) {
      this.resetTrade();
    }
  }

  cellsOf(indexes: number[]): EspCell[] {
    const cells = this.state()?.cells || [];
    return indexes.map((index) => cells[index]).filter(Boolean);
  }

  tradeStatusText(status: string): string {
    return (
      { accepted: '🤝 ¡Trato hecho!', rejected: '❌ Rechazado', cancelled: 'Cancelado', expired: '⌛ Sin respuesta', failed: 'Ya no se puede hacer' }[status] ||
      ''
    );
  }

  /* -------------------------- Vender e hipotecar ---------------------------- */

  canSellHouse(cell: EspCell): boolean {
    if (!this.canManage() || cell.ownerId !== this.currentPlayerId || !cell.houses) {
      return false;
    }

    return cell.houses >= Math.max(...(this.state()?.cells || []).filter((other) => other.group === cell.group).map((other) => other.houses));
  }

  canMortgage(cell: EspCell): boolean {
    if (!this.canManage() || cell.ownerId !== this.currentPlayerId || cell.mortgaged) {
      return false;
    }

    return cell.kind !== 'property' || !this.groupHasHouses(cell);
  }

  canUnmortgage(cell: EspCell): boolean {
    return this.canManage() && this.turn()?.stage === 'roll' && cell.ownerId === this.currentPlayerId && cell.mortgaged;
  }

  mortgageValue(cell: EspCell): number {
    return Math.floor((cell.price || 0) / 2);
  }

  unmortgageCost(cell: EspCell): number {
    return Math.ceil(this.mortgageValue(cell) * 1.1);
  }

  openPlayer(playerId: string): void {
    this.selectedPlayerId.set(playerId);
  }

  closePlayer(): void {
    this.selectedPlayerId.set(null);
  }

  zoom(cellIndex: number): void {
    this.zoomedCell.set(cellIndex);
  }

  closeZoom(): void {
    this.zoomedCell.set(null);
  }

  /**
   * Carta en grande: se inclina siguiendo al raton (sin filtros, solo transformaciones). Se escucha en todo el fondo,
   * asi que sigue doblandose aunque el raton salga de la carta (hasta el maximo a una carta de distancia).
   */
  tilt(event: MouseEvent, element: HTMLElement): void {
    const rect = element.getBoundingClientRect();
    // Dentro de la carta igual que antes (±0,5 en el borde); fuera sigue hasta ±0,75 y ahi se queda.
    const clamp = (value: number) => Math.max(-0.75, Math.min(0.75, value));
    const x = clamp((event.clientX - rect.left) / rect.width - 0.5);
    const y = clamp((event.clientY - rect.top) / rect.height - 0.5);
    element.style.setProperty('--tilt-x', `${(-y * 22).toFixed(2)}deg`);
    element.style.setProperty('--tilt-y', `${(x * 26).toFixed(2)}deg`);
    element.style.setProperty('--glare-x', `${((x + 0.5) * 100).toFixed(1)}%`);
    element.style.setProperty('--glare-y', `${((y + 0.5) * 100).toFixed(1)}%`);
  }

  /* ------------------------------- Utilidades ------------------------------ */

  playerName(playerId: string | null | undefined): string {
    return this.matchService.playerName(playerId);
  }

  cellColor(cell: EspCell): string {
    return cellColor(cell);
  }

  /** Filas de alquiler de la tarjeta (como la escritura del Monopoly). */
  rentRows(cell: EspCell): Array<{ label: string; value: string; current: boolean }> {
    const state = this.state();

    if (cell.kind === 'property' && cell.rents) {
      return [
        { label: 'Alquiler', value: `${cell.rents[0]} €`, current: cell.houses === 0 },
        ...[1, 2, 3, 4].map((houses) => ({ label: `Con ${houses} ${houses === 1 ? 'casa' : 'casas'}`, value: `${cell.rents![houses]} €`, current: cell.houses === houses })),
        { label: 'Con hotel', value: `${cell.rents[5]} €`, current: cell.houses === 5 },
      ];
    }

    if (cell.kind === 'station') {
      return (state?.stationRents || []).map((rent, index) => ({ label: `Con ${index + 1} emblemático${index ? 's' : ''}`, value: `${rent} €`, current: false }));
    }

    return [
      { label: 'Con 1 servicio', value: '4 × dados', current: false },
      { label: 'Con los 2', value: '10 × dados', current: false },
    ];
  }

  /**
   * Lo que cobra ahora mismo si alguien cae (con sus casas, el grupo completo, cuantos emblematicos o servicios tiene
   * el dueño). Vacio si no tiene dueño.
   */
  currentRent(cell: EspCell): string {
    const state = this.state();

    if (!state || !cell.ownerId) {
      return '';
    }

    if (cell.mortgaged) {
      return '0 € (hipotecada)';
    }

    const owned = state.cells.filter((other) => other.ownerId === cell.ownerId);

    if (cell.kind === 'station') {
      const count = owned.filter((other) => other.kind === 'station').length;
      return `${state.stationRents[Math.max(0, count - 1)]} €`;
    }

    if (cell.kind === 'utility') {
      return owned.filter((other) => other.kind === 'utility').length >= 2 ? '10 × dados' : '4 × dados';
    }

    if (!cell.rents) {
      return '';
    }

    const fullGroup = state.cells.filter((other) => other.group === cell.group).every((other) => other.ownerId === cell.ownerId);
    return `${cell.houses > 0 ? cell.rents[cell.houses] : cell.rents[0] * (fullGroup ? 2 : 1)} €`;
  }

  houseLabel(houses: number): string {
    return houses === 5 ? '🏨 Hotel' : houses ? '🏠'.repeat(houses) : '';
  }

  /** Abanico de cartas en la mano: cada una un poco girada respecto al centro. */
  fanAngle(index: number, count: number): number {
    return (index - (count - 1) / 2) * Math.min(6, 40 / Math.max(1, count));
  }

  /* ------------------------------ Dados y sonido ---------------------------- */

  /** Numeros de los dados encima de cada uno y, despues, juntandose en la suma (se pinta en cada fotograma). */
  private drawDiceNumbers(): void {
    const overlay = this.scene?.diceOverlay();
    const a = this.diceARef().nativeElement;
    const b = this.diceBRef().nativeElement;
    const sum = this.diceSumRef().nativeElement;

    if (!overlay?.visible) {
      a.style.opacity = '0';
      b.style.opacity = '0';
      sum.style.opacity = '0';
      return;
    }

    const local = overlay.t - DICE_SETTLE_S;
    const merge = Math.min(1, Math.max(0, (local - 0.55) / 0.4));
    const eased = merge * merge * (3 - 2 * merge);
    const middle = { x: (overlay.a.x + overlay.b.x) / 2, y: Math.min(overlay.a.y, overlay.b.y) - 20 };
    const place = (element: HTMLElement, from: { x: number; y: number }, value: number) => {
      const x = from.x + (middle.x - from.x) * eased;
      const y = from.y - 26 + (middle.y - from.y + 26) * eased;
      element.textContent = String(value);
      element.style.opacity = merge >= 1 ? '0' : String(Math.min(1, local / 0.2));
      element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${1 - eased * 0.3})`;
    };

    place(a, overlay.a, overlay.values[0]);
    place(b, overlay.b, overlay.values[1]);
    const pop = Math.min(1, Math.max(0, (local - 0.95) / 0.25));
    sum.textContent = String(overlay.values[0] + overlay.values[1]);
    sum.style.opacity = local > 0.95 && overlay.t < DICE_VISIBLE_S - 0.1 ? '1' : '0';
    sum.style.transform = `translate(${middle.x}px, ${middle.y}px) translate(-50%, -50%) scale(${0.4 + pop * 0.8 - Math.max(0, pop - 0.8) * 0.5})`;
  }

  /**
   * Minimapa: el anillo de casillas visto desde arriba (calles con el color de su grupo, emblematicos en negro,
   * servicios en gris y el resto en un color neutro) y un punto por jugador; el del turno, con aro blanco.
   */
  private drawMinimap(): void {
    const scene = this.scene;
    const state = this.state();
    const canvas = this.minimapRef().nativeElement;

    if (!scene || !state) {
      return;
    }

    const ratio = window.devicePixelRatio || 1;
    const size = canvas.clientWidth;

    if (canvas.width !== Math.round(size * ratio)) {
      canvas.width = Math.round(size * ratio);
      canvas.height = Math.round(size * ratio);
    }

    const context = canvas.getContext('2d')!;
    const layout = scene.boardLayout();
    const scale = (size - 8) / layout.size;
    const toMap = (x: number, z: number) => ({ x: 4 + (x + layout.size / 2) * scale, y: 4 + (z + layout.size / 2) * scale });
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size, size);
    context.fillStyle = 'rgba(207, 232, 214, 0.9)';
    context.fillRect(4, 4, layout.size * scale, layout.size * scale);

    for (const cellLayout of layout.cells) {
      const cell = state.cells[cellLayout.index];
      const across = cellLayout.side % 2 === 0;
      const width = (across ? cellLayout.width : cellLayout.depth) * scale;
      const height = (across ? cellLayout.depth : cellLayout.width) * scale;
      const center = toMap(cellLayout.center.x, cellLayout.center.z);
      context.fillStyle = cellLayout.corner || !['property', 'station', 'utility'].includes(cell.kind) ? '#e8e2d0' : cellColor(cell);
      context.fillRect(center.x - width / 2, center.y - height / 2, width, height);
      context.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      context.lineWidth = 1;
      context.strokeRect(center.x - width / 2, center.y - height / 2, width, height);
    }

    const turnPlayerId = state.turn?.playerId;

    for (const token of scene.tokenPositions()) {
      if (!token.visible) {
        continue;
      }

      const point = toMap(token.x, token.z);
      const active = token.playerId === turnPlayerId;
      context.beginPath();
      context.arc(point.x, point.y, active ? 6 : 4.5, 0, Math.PI * 2);
      context.fillStyle = token.shirt;
      context.fill();
      context.lineWidth = active ? 2.5 : 1.5;
      context.strokeStyle = active ? '#fff' : '#000';
      context.stroke();
    }
  }

  private playStateSounds(state: EspanoladaPublicState): void {
    const turn = state.turn;

    if (turn?.rollSeq && turn.rollSeq !== this.lastRollSeq) {
      this.lastRollSeq = turn.rollSeq;
      this.audioService.playSfx('bola-rodar', { gain: 0.8, rate: 1.3 });
    }

    if (turn?.move && turn.move.seq !== this.lastMoveSeq) {
      this.lastMoveSeq = turn.move.seq;
      this.audioService.playSfx('pasos', { gain: 0.6 });
    }

    if (turn?.card && turn.card.seq !== this.lastCardSeq) {
      this.lastCardSeq = turn.card.seq;
      this.audioService.playSfx('carta-voltear');
    }

    if (state.winnerId && !this.announcedEnd) {
      this.announcedEnd = true;
      this.audioService.playFileEffect(state.winnerId === this.currentPlayerId ? 'win' : 'lose');
    }
  }
}
