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

/** Nombre de cada grupo de color en el menu de construir. */
const GROUP_NAMES: Record<string, string> = {
  brown: 'Marrones',
  lightblue: 'Celestes',
  pink: 'Rosas',
  orange: 'Naranjas',
  red: 'Rojas',
  yellow: 'Amarillas',
  green: 'Verdes',
  darkblue: 'Azules',
};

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
  private readonly moneyLayerRef = viewChild.required<ElementRef<HTMLElement>>('moneyLayer');
  /** Dinero ganado o perdido flotando sobre la cabeza (at: hora del servidor en que aparece). */
  private moneyFloats: Array<{ playerId: string; amount: number; at: number; startedAt: number; element: HTMLElement | null }> = [];
  private lastMoney = new Map<string, number>();
  /** Turno en curso: dinero y propiedades al empezar, para saber si la jugada ha salido bien o mal. */
  private turnStart: { seq: number; playerId: string; money: number; owned: number; reacted: boolean } | null = null;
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
  /** Mis cartas agrupadas por color (en el orden del tablero); despues los emblematicos y los servicios. */
  readonly myCells = computed(() => {
    const cells = this.state()?.cells || [];
    const groupStart = new Map<string, number>();
    cells.forEach((cell) => cell.group && !groupStart.has(cell.group) && groupStart.set(cell.group, cell.index));
    const key = (cell: EspCell) =>
      cell.kind === 'property' ? (groupStart.get(cell.group || '') ?? 0) * 100 + cell.index : (cell.kind === 'station' ? 100000 : 200000) + cell.index;
    return cells.filter((cell) => cell.ownerId === this.currentPlayerId).sort((a, b) => key(a) - key(b));
  });
  readonly rivals = computed(() => this.players().filter((player) => !player.mine && !player.bankrupt));
  /** Con el menu de negociar o de construir abierto el tiempo del turno esta parado (el servidor no da plazo). */
  readonly timePaused = computed(() => this.turn()?.stage === 'roll' && this.turn()?.deadline === null);

  /* Menu de construir: grupos de color completos que tengo y casas en cualquiera de sus calles. */
  readonly building = signal(false);
  readonly buildGroupId = signal<string | null>(null);
  /** Mis grupos completos (todas las calles del color son mias), en el orden del tablero. */
  readonly myGroups = computed(() => {
    const cells = this.state()?.cells || [];
    const groups = new Map<string, EspCell[]>();
    cells.forEach((cell) => cell.kind === 'property' && cell.group && groups.set(cell.group, [...(groups.get(cell.group) || []), cell]));
    return [...groups.entries()]
      .filter(([, group]) => group.every((cell) => cell.ownerId === this.currentPlayerId))
      .map(([id, group]) => ({
        id,
        name: GROUP_NAMES[id] || id,
        color: cellColor(group[0]),
        cells: group,
        houseCost: group[0].houseCost || 0,
        houses: group.reduce((sum, cell) => sum + cell.houses, 0),
        full: group.every((cell) => cell.houses >= 5),
      }));
  });
  readonly buildGroup = computed(() => this.myGroups().find((group) => group.id === this.buildGroupId()) || null);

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
          this.trackMoney(state);
          this.trackReaction(state);
        });
      }
    });

    // Si se acaba el tiempo (tira solo) o ya no es mi turno, se cierra el menu de negociar.
    effect(() => {
      if (this.composing() && !(this.isMyTurn() && this.turn()?.stage === 'roll')) {
        untracked(() => this.resetTrade());
      }
    });

    // Igual con el menu de construir; tambien si el servidor lo cierra (a los 2 minutos abierto).
    effect(() => {
      const turn = this.turn();

      if (this.building() && !(this.isMyTurn() && turn?.stage === 'roll' && turn.building)) {
        untracked(() => this.resetBuild());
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
        this.drawMoneyFloats();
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
    if (event.code === 'Space' && this.canRoll() && !this.composing() && !this.building() && !(event.target instanceof HTMLInputElement)) {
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

  /* ------------------------------- Construir ------------------------------- */

  /** Abre el menu de construir (el tiempo se para). Con un solo grupo completo entra directamente en el. */
  async openBuild(): Promise<void> {
    const groups = this.myGroups();
    this.buildGroupId.set(groups.length === 1 ? groups[0].id : null);

    if (await this.act('build-open')) {
      this.building.set(true);
    }
  }

  /** Cierra el menu: vuelven a correr los 25 s para tirar. */
  closeBuild(): void {
    this.resetBuild();
    void this.act('build-close');
  }

  resetBuild(): void {
    this.building.set(false);
    this.buildGroupId.set(null);
  }

  build(cell: EspCell): void {
    void this.act('build', { cellIndex: cell.index });
  }

  /**
   * Por que no se puede poner casa en esa calle ahora (vacio si se puede). Las mismas reglas que el servidor: grupo sin
   * hipotecas, maximo un hotel por calle y dinero suficiente (no hace falta construir parejo).
   */
  buildBlock(cell: EspCell): string {
    const group = (this.state()?.cells || []).filter((other) => other.group === cell.group);

    if (cell.houses >= 5) {
      return 'Ya tiene hotel';
    }

    if (group.some((other) => other.mortgaged)) {
      return 'Hay calles hipotecadas';
    }

    if ((this.me()?.money || 0) < (cell.houseCost || 0)) {
      return 'No te llega el dinero';
    }

    return '';
  }

  /* -------------------------- Vender e hipotecar ---------------------------- */

  canSellHouse(cell: EspCell): boolean {
    // Sin construccion pareja: se vende de cualquier calle con casas.
    return this.canManage() && cell.ownerId === this.currentPlayerId && cell.houses > 0;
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
    // Inclinacion suave (antes 22°/26° y en las esquinas se doblaba demasiado).
    element.style.setProperty('--tilt-x', `${(-y * 11).toFixed(2)}deg`);
    element.style.setProperty('--tilt-y', `${(x * 13).toFixed(2)}deg`);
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

    const shirts = new Map(scene.tokenPositions().map((token) => [token.playerId, token.shirt]));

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

      // Punto con el color del dueño encima de la casilla.
      if (cell.ownerId) {
        context.beginPath();
        context.arc(center.x, center.y, Math.max(2.5, Math.min(width, height) * 0.28), 0, Math.PI * 2);
        context.fillStyle = shirts.get(cell.ownerId) || '#fff';
        context.fill();
        context.lineWidth = 1;
        context.strokeStyle = '#000';
        context.stroke();
      }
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

  /* ------------------------- Dinero y reacciones ---------------------------- */

  /**
   * Cada cambio de dinero de un jugador sale flotando sobre su cabeza. El cobro de la Salida se apunta al empezar a
   * andar, asi que se enseña cuando la ficha pasa por la Salida (no al salir).
   */
  private trackMoney(state: EspanoladaPublicState): void {
    const move = state.turn?.move;
    const firstState = this.lastMoney.size === 0;

    for (const player of state.players) {
      const before = this.lastMoney.get(player.playerId);
      this.lastMoney.set(player.playerId, player.money);

      if (firstState || before === undefined || before === player.money) {
        continue;
      }

      const amount = player.money - before;
      let at = this.matchService.serverNow();
      const goStep = move && move.playerId === player.playerId && state.turn?.stage === 'moving' ? move.path.indexOf(0, 1) : -1;

      if (amount > 0 && goStep > 0) {
        at = Math.max(at, move!.startsAt + goStep * move!.stepMs);
      }

      this.moneyFloats.push({ playerId: player.playerId, amount, at, startedAt: 0, element: null });
    }
  }

  /**
   * Al acabar su jugada (compra o construye, o termina el turno), el jugador baila si le ha ido bien (gana dinero o
   * se queda una propiedad) o se pone triste si ha perdido dinero.
   */
  private trackReaction(state: EspanoladaPublicState): void {
    const turn = state.turn;

    if (!turn) {
      return;
    }

    const player = state.players.find((entry) => entry.playerId === turn.playerId);
    const owned = state.cells.filter((cell) => cell.ownerId === turn.playerId).length;

    if (!this.turnStart || this.turnStart.seq !== turn.seq) {
      this.turnStart = { seq: turn.seq, playerId: turn.playerId, money: player?.money || 0, owned, reacted: false };
      return;
    }

    if (this.turnStart.reacted || (turn.stage !== 'built' && turn.stage !== 'done')) {
      return;
    }

    this.turnStart.reacted = true;
    const gotSomething = turn.stage === 'built' || owned > this.turnStart.owned;
    const balance = (player?.money || 0) - this.turnStart.money;

    if (gotSomething || balance > 0) {
      this.scene?.react(turn.playerId, 'dance-big');
    } else if (balance < 0) {
      this.scene?.react(turn.playerId, 'sad');
    }
  }

  /** Numeros de dinero: suben desde la cabeza y se desvanecen al final (siguen al jugador si se mueve). */
  private drawMoneyFloats(): void {
    if (!this.moneyFloats.length || !this.scene) {
      return;
    }

    const now = this.matchService.serverNow();
    const layer = this.moneyLayerRef().nativeElement;
    const duration = 1900;

    this.moneyFloats = this.moneyFloats.filter((float) => {
      if (now < float.at) {
        return true;
      }

      if (!float.element) {
        float.startedAt = now;
        float.element = document.createElement('span');
        float.element.className = `money-float ${float.amount > 0 ? 'up' : 'down'}`;
        float.element.textContent = `${float.amount > 0 ? '+' : '−'}${Math.abs(float.amount).toLocaleString('es-ES')} €`;
        layer.appendChild(float.element);
        this.audioService.playEffect(float.amount > 0 ? 'money-up' : 'money-down');
      }

      const progress = (now - float.startedAt) / duration;

      if (progress >= 1) {
        float.element.remove();
        return false;
      }

      const head = this.scene!.headScreen(float.playerId);
      // Sube de abajo arriba; casi al final se desvanece.
      const rise = (1 - Math.pow(1 - progress, 2)) * 70;
      float.element.style.opacity = head.visible ? String(progress < 0.7 ? Math.min(1, progress * 8) : 1 - (progress - 0.7) / 0.3) : '0';
      float.element.style.transform = `translate(${head.x}px, ${head.y - rise}px) translate(-50%, -50%)`;
      return true;
    });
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
