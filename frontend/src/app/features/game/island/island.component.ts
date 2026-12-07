import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { environment } from '../../../../environments/environment';
import { AudioService } from '../../../core/services/audio.service';
import { InterfaceVisibilityService } from '../../../core/services/interface-visibility.service';
import { MatchService } from '../../../core/services/match.service';
import { IslFx, IslSpecialDie, IslandPublicState } from '../../../core/services/socket.service';
import { PlayerAvatarComponent } from '../../../shared/components/player-avatar/player-avatar.component';
import { getPlayerColor } from '../../../shared/player-colors';
import { CINEMATIC_MS } from './island-cinematic-crash';
import { CinematicAudio } from './island-cinematic-audio';
import { IslandTileSounds } from './island-tile-sounds';
import { SPECIAL_DICE } from './island-dice';
import { TILE_STYLE } from './island-layout';
import { IslandMinimapComponent, MinimapPlayer } from './island-minimap.component';
import { CHAIN_S, DICE_SETTLE_S, IslandScene } from './island-scene';

/** Duracion de los textos que suben sobre la cabeza (+4, −3, ¡Atajo!…). */
const FX_MS = 2000;

@Component({
  selector: 'app-island',
  imports: [PlayerAvatarComponent, IslandMinimapComponent],
  templateUrl: './island.component.html',
  styleUrl: './island.component.scss',
})
export class IslandComponent implements AfterViewInit, OnDestroy {
  private readonly matchService = inject(MatchService);
  private readonly audioService = inject(AudioService);
  private readonly zone = inject(NgZone);
  /** Interfaz de la partida: se oculta en la cinematica de la casilla de maldad (y con cualquier otro motivo). */
  private readonly ui = inject(InterfaceVisibilityService);
  readonly interfaceHidden = this.ui.hidden;
  private readonly hostRef = viewChild.required<ElementRef<HTMLElement>>('sceneHost');
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly fxLayerRef = viewChild.required<ElementRef<HTMLElement>>('fxLayer');
  private readonly counterRef = viewChild.required<ElementRef<HTMLElement>>('stepCounter');
  /** Ultimo numero que se ha puesto en el contador y cuando cambio (para el saltito). */
  private counterShown = -1;
  private counterChangedAt = 0;
  private scene?: IslandScene;
  private frameHandle = 0;
  private tickHandle = 0;
  private destroyed = false;
  private lastFxSeq = -1;
  private lastRollSeq = -1;
  private lastMoveSeq = -1;
  private announcedEnd = false;
  private floats: Array<{ fx: IslFx; startedAt: number; element: HTMLElement | null }> = [];
  private readonly cineAudio = new CinematicAudio(this.audioService);
  private readonly tileSounds = new IslandTileSounds(this.audioService);

  readonly currentPlayerId = this.matchService.currentPlayerId;
  readonly state = computed(() => this.matchService.match()?.island || null);
  readonly now = signal(this.matchService.serverNow());
  readonly sending = signal(false);
  readonly showLegend = signal(false);
  readonly legend = Object.entries(TILE_STYLE)
    .filter(([kind]) => !['plank', 'start'].includes(kind))
    .map(([kind, style]) => ({ kind, ...style }));

  readonly stage = computed(() => this.state()?.stage || 'order');
  /** Cinematica de la casilla de maldad en marcha: se esconde la interfaz para que se vea entera. */
  readonly cinematicOn = computed(() => {
    const cinematic = this.turn()?.cinematic;
    return !!cinematic && this.now() >= cinematic.at && this.now() < cinematic.at + CINEMATIC_MS[cinematic.kind] - 600;
  });
  /** Crack bursatil en marcha: rondas que quedan (contando la actual). */
  readonly marketCrash = computed(() => {
    const state = this.state();
    const crash = state?.marketCrash;
    return crash && state.round <= crash.untilRound ? { rounds: crash.untilRound - state.round + 1 } : null;
  });
  readonly turn = computed(() => this.state()?.turn || null);
  readonly isMyTurn = computed(() => this.turn()?.playerId === this.currentPlayerId && !this.state()?.winnerId);
  readonly turnName = computed(() => this.playerName(this.turn()?.playerId));
  readonly canRoll = computed(() => this.stage() === 'turns' && this.isMyTurn() && this.turn()?.stage === 'roll');
  readonly secondsLeft = computed(() => Math.max(0, Math.ceil(((this.turn()?.deadline || 0) - this.now()) / 1000)));
  readonly stageSeconds = computed(() => Math.max(0, Math.ceil(((this.state()?.stageEndsAt || 0) - this.now()) / 1000)));
  readonly choiceSeconds = computed(() => Math.max(0, Math.ceil(((this.turn()?.choice?.deadline || 0) - this.now()) / 1000)));
  readonly me = computed(() => this.state()?.players.find((player) => player.playerId === this.currentPlayerId) || null);
  readonly myOrderRoll = computed(() => this.state()?.orderRolls.find((roll) => roll.playerId === this.currentPlayerId) || null);
  /** Estoy en la cancela cerrada (mi tirada es para abrirla) o en el faro (contra la gaviota). */
  readonly myTile = computed(() => {
    const me = this.me();
    return me ? this.state()?.tiles[me.position] || null : null;
  });

  /** Jugadores en orden de juego, con lo que hace falta para el panel. */
  readonly players = computed(() => {
    const state = this.state();

    if (!state) {
      return [];
    }

    const ids = state.order.length ? state.order : state.players.map((player) => player.playerId);
    return ids
      .map((playerId) => state.players.find((player) => player.playerId === playerId))
      .filter((player) => !!player)
      .map((player) => {
        const colorId = this.matchService.playerColor(player.playerId);
        return {
          ...player,
          name: this.playerName(player.playerId),
          avatarUrl: this.matchService.playerAvatar(player.playerId),
          colorId,
          shirt: getPlayerColor(colorId).body,
          mine: player.playerId === this.currentPlayerId,
          turn: player.playerId === state.turn?.playerId,
          tile: Math.floor(state.tiles[player.position]?.progress || 0),
          detour: Boolean(state.tiles[player.position]?.detour),
          dice: (player.singleNext ? 1 : player.diceNext) + player.bonusDice,
          specials: (player.specialDice || []).map((kind) => SPECIAL_DICE[kind]),
          progress: state.tiles[player.position]?.progress || 0,
        };
      });
  });

  /**
   * Clasificacion del panel derecho: por lo lejos que va cada uno (empatados, en orden de juego), con su puesto, la
   * barra de progreso hasta el faro y quien tira despues del del turno.
   */
  readonly ranking = computed(() => {
    const state = this.state();
    const players = this.players();

    if (!state) {
      return [];
    }

    const order = players.map((player) => player.playerId);
    const turnIndex = state.turn ? order.indexOf(state.turn.playerId) : -1;
    const nextId = turnIndex >= 0 && order.length > 1 && state.stage === 'turns' ? order[(turnIndex + 1) % order.length] : null;
    const goal = Math.max(1, state.goal);
    return [...players]
      .sort((a, b) => b.progress - a.progress || order.indexOf(a.playerId) - order.indexOf(b.playerId))
      .map((player, index, sorted) => ({
        ...player,
        // Mismo puesto si van en la misma casilla.
        place: index > 0 && sorted[index - 1].progress === player.progress ? sorted.findIndex((other) => other.progress === player.progress) + 1 : index + 1,
        percent: Math.round(Math.min(1, player.progress / goal) * 100),
        next: player.playerId === nextId,
        turnNumber: order.indexOf(player.playerId) + 1,
      }));
  });

  /** Fichas del minimapa. */
  readonly minimapPlayers = computed<MinimapPlayer[]>(() =>
    this.players().map((player) => ({ playerId: player.playerId, name: player.name, position: player.position, color: player.shirt, mine: player.mine, turn: player.turn })),
  );

  /** Mis dados especiales guardados, agrupados por tipo (cada uno se tira en lugar de uno de los normales). */
  readonly mySpecials = computed(() => {
    const counts = new Map<IslSpecialDie, number>();

    for (const kind of this.me()?.specialDice || []) {
      counts.set(kind, (counts.get(kind) || 0) + 1);
    }

    return [...counts.entries()].map(([kind, count]) => ({ kind, count, ...SPECIAL_DICE[kind] }));
  });

  /** Tirada del orden: cada uno con sus dados (y, al acabar, en orden). */
  readonly orderRows = computed(() => {
    const state = this.state();

    if (!state) {
      return [];
    }

    const rolls = new Map(state.orderRolls.map((roll) => [roll.playerId, roll]));
    const ids = state.stage === 'order-show' ? state.order : state.players.map((player) => player.playerId);
    return ids.map((playerId) => {
      const roll = rolls.get(playerId);
      const settled = roll && this.now() - roll.at >= DICE_SETTLE_S * 1000;
      return {
        playerId,
        name: this.playerName(playerId),
        avatarUrl: this.matchService.playerAvatar(playerId),
        colorId: this.matchService.playerColor(playerId),
        text: !roll ? '…' : settled ? `${roll.dice[0]} + ${roll.dice[1]} = ${roll.dice[0] + roll.dice[1]}` : '🎲🎲',
      };
    });
  });

  /** Resultado de la tirada del turno ("3 + 3 + 5 = 11 · ¡Dobles!") cuando ya se ve. */
  readonly rollText = computed(() => {
    const roll = this.turn()?.roll;

    // Con contador de pasos, el total sale en el contador (no hace falta el texto).
    if (!roll || this.turn()?.counter) {
      return null;
    }

    const elapsed = (this.now() - roll.at) / 1000;
    const shown = roll.dice.filter((_value, index) => elapsed >= (index < roll.base ? DICE_SETTLE_S : DICE_SETTLE_S + (index - roll.base) * CHAIN_S + 0.9));

    if (!shown.length || elapsed > DICE_SETTLE_S + roll.chained * CHAIN_S + 4) {
      return null;
    }

    const total = shown.reduce((sum, value) => sum + value, 0);
    // Crack bursatil: con todos los dados a la vista sale lo que se anda de verdad (la mitad).
    const halved = roll.halved !== undefined && shown.length === roll.dice.length ? ` → 📉 ÷2 = ${roll.halved}` : '';
    return { text: `${shown.join(' + ')}${shown.length > 1 ? ' = ' + total : ''}${halved}`, doubles: roll.chained > 0, chain: roll.chained };
  });

  /** Pelea con la gaviota: su tirada contra la del jugador. */
  readonly gullText = computed(() => {
    const turn = this.turn();
    const gull = turn?.gull;

    if (!gull?.mine || !gull.dice || gull.at === null || this.now() < gull.at + DICE_SETTLE_S * 1000) {
      return null;
    }

    const mine = gull.mine.reduce((sum, value) => sum + value, 0);
    const theirs = gull.dice[0] + gull.dice[1];
    return { text: `${this.turnName()} ${mine} · 🐦 ${theirs}`, win: gull.win };
  });

  /** Animacion de un evento en marcha (puente, cancela, geiser, casillas…): se quitan los carteles del centro para verla. */
  readonly showing = computed(() => {
    const show = this.turn()?.show;
    return !!show && this.now() < show.at + show.ms;
  });
  /** Me toca tirar el dado de la cancela. */
  readonly canGateRoll = computed(() => this.stage() === 'turns' && this.isMyTurn() && this.turn()?.stage === 'gate');
  /** Me toca tirar contra la gaviota. */
  readonly canGullRoll = computed(() => this.stage() === 'turns' && this.isMyTurn() && this.turn()?.stage === 'gull-roll');

  readonly choice = computed(() => {
    const turn = this.turn();
    return turn?.stage === 'choice' || (turn?.choice && turn.choice.picked !== null && ['choice', 'effect', 'moving', 'minigame'].includes(turn.stage))
      ? turn!.choice
      : null;
  });
  readonly chestContents = computed(() => (this.choice()?.kind === 'chests' ? (this.choice()!.result as string[] | null) : null));
  readonly geyserDie = computed(() => {
    const result = this.choice()?.kind === 'geyser' ? (this.choice()!.result as { die: number; at: number } | null) : null;
    return result && this.now() >= result.at + DICE_SETTLE_S * 1000 ? result.die : null;
  });
  readonly rivals = computed(() => this.players().filter((player) => !player.mine));

  /** Cangrejo cambiazo, mono ladron e iman: el dado de caras va pasando y se para en el elegido. */
  readonly swapFace = computed(() => {
    const swap = this.turn()?.stage === 'swap' ? this.turn()!.swap : null;

    if (!swap) {
      return null;
    }

    const elapsed = this.now() - swap.at;
    const done = elapsed >= swap.spinMs;
    const playerId = done ? swap.targetId : swap.candidates[Math.floor(elapsed / 140) % swap.candidates.length];
    return { kind: swap.kind || 'swap', playerId, name: this.playerName(playerId), avatarUrl: this.matchService.playerAvatar(playerId), colorId: this.matchService.playerColor(playerId), done };
  });

  readonly lastMinigame = computed(() => {
    const last = this.state()?.lastMinigame;

    if (!last) {
      return null;
    }

    return {
      ...last,
      rows: last.ranking.map((row, index) => ({
        ...row,
        position: index + 1,
        name: this.playerName(row.playerId),
        avatarUrl: this.matchService.playerAvatar(row.playerId),
        colorId: this.matchService.playerColor(row.playerId),
        oneDie: last.oneDie?.includes(row.playerId) || false,
        gift: (() => {
          const kind = last.gifts?.find((gift) => gift.playerId === row.playerId)?.kind;
          return kind ? SPECIAL_DICE[kind] : null;
        })(),
      })),
    };
  });

  readonly results = computed(() =>
    (this.state()?.results || []).map((row) => ({
      ...row,
      avatarUrl: this.matchService.playerAvatar(row.playerId),
      colorId: this.matchService.playerColor(row.playerId),
      mine: row.playerId === this.currentPlayerId,
    })),
  );

  constructor() {
    effect(() => this.ui.set(this.cinematicOn(), 'island-cinematic'));

    effect(() => {
      const state = this.state();

      if (state) {
        untracked(() => {
          this.scene?.sync(state);
          this.trackFx(state);
          this.playSounds(state);
        });
      }
    });
  }

  async ngAfterViewInit(): Promise<void> {
    this.zone.runOutsideAngular(() => {
      this.tickHandle = window.setInterval(() => this.now.set(Math.floor(this.matchService.serverNow() / 100) * 100), 100);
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
      this.scene = new IslandScene(T, this.canvasRef().nativeElement, this.hostRef().nativeElement, this.state() || state, views, environment.apiUrl);
      this.scene.onCinematicCue = (cue, gain) => this.cineAudio.play(cue, gain);
      this.scene.cinematicVoice = () => this.cineAudio.speaking();
      this.scene.eventSound = (name, options) => this.audioService.playSfx(name, options);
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
        this.tileSounds.update(this.matchService.serverNow(), this.state()?.turn);
        this.drawFloats();
        this.drawCounter();
      };
      loop();
    });
  }

  ngOnDestroy(): void {
    this.ui.show('island-cinematic');
    this.destroyed = true;
    cancelAnimationFrame(this.frameHandle);
    clearInterval(this.tickHandle);
    window.removeEventListener('keydown', this.onKeydown);
    this.floats.forEach((float) => float.element?.remove());
    this.cineAudio.stop();
    this.scene?.dispose();
  }

  /* -------------------------------- Acciones ------------------------------- */

  private readonly onKeydown = (event: KeyboardEvent): void => {
    if (event.code !== 'Space' || event.target instanceof HTMLInputElement) {
      return;
    }

    if (this.canRoll()) {
      event.preventDefault();
      this.zone.run(() => void this.act('roll'));
    } else if (this.canGateRoll()) {
      event.preventDefault();
      this.zone.run(() => void this.act('gate-roll'));
    } else if (this.canGullRoll()) {
      event.preventDefault();
      this.zone.run(() => void this.act('gull-roll'));
    } else if (this.stage() === 'order' && !this.myOrderRoll()) {
      event.preventDefault();
      this.zone.run(() => void this.act('order-roll'));
    }
  };

  async act(action: string, value: string | number | null = null): Promise<void> {
    const lobbyId = this.matchService.match()?.lobbyId;

    if (!lobbyId || this.sending()) {
      return;
    }

    this.sending.set(true);
    await this.matchService.islandAction(lobbyId, action, value);
    this.sending.set(false);
  }

  /* ------------------------------- Utilidades ------------------------------ */

  playerName(playerId: string | null | undefined): string {
    return this.matchService.playerName(playerId);
  }

  playerAvatar(playerId: string): string {
    return this.matchService.playerAvatar(playerId);
  }

  playerColor(playerId: string): string {
    return this.matchService.playerColor(playerId);
  }

  diceIcons(count: number): string {
    return '🎲'.repeat(Math.max(1, Math.min(6, count)));
  }

  /** Textos nuevos sobre la cabeza: se ponen en cola para su momento y el muñeco reacciona. */
  private trackFx(state: IslandPublicState): void {
    const fresh = state.fx.filter((fx) => fx.seq > this.lastFxSeq);

    if (this.lastFxSeq < 0) {
      // Al entrar (o volver del minijuego) no se repiten los textos viejos.
      this.lastFxSeq = Math.max(0, ...state.fx.map((fx) => fx.seq));
      fresh.splice(0, fresh.length, ...fresh.filter((fx) => fx.at > this.matchService.serverNow() - 500));
    }

    for (const fx of fresh) {
      this.lastFxSeq = Math.max(this.lastFxSeq, fx.seq);
      this.floats.push({ fx, startedAt: 0, element: null });
    }
  }

  private drawFloats(): void {
    if (!this.floats.length || !this.scene) {
      return;
    }

    const now = this.matchService.serverNow();
    const layer = this.fxLayerRef().nativeElement;

    this.floats = this.floats.filter((float) => {
      if (now < float.fx.at) {
        return true;
      }

      if (!float.element) {
        float.startedAt = now;
        float.element = document.createElement('span');
        float.element.className = `fx-float ${float.fx.tone}`;
        float.element.textContent = float.fx.text;
        layer.appendChild(float.element);

        if (float.fx.tone !== 'info') {
          this.audioService.playEffect(float.fx.tone === 'up' ? 'money-up' : 'money-down');
          this.scene!.react(float.fx.playerId, float.fx.tone === 'up' ? 'dance-big' : 'sad');
        }
      }

      const progress = (now - float.startedAt) / FX_MS;

      if (progress >= 1) {
        float.element.remove();
        return false;
      }

      const head = this.scene!.headScreen(float.fx.playerId);
      const rise = (1 - Math.pow(1 - progress, 2)) * 70;
      float.element.style.opacity = head.visible ? String(progress < 0.7 ? Math.min(1, progress * 8) : 1 - (progress - 0.7) / 0.3) : '0';
      float.element.style.transform = `translate(${head.x}px, ${head.y - rise}px) translate(-50%, -50%)`;
      return true;
    });
  }

  /**
   * Contador de la tirada: al pararse los dados el total sale encima de la cabeza, sube arriba de la pantalla y va
   * bajando con cada casilla que anda (la cancela de salida cuenta como la primera).
   */
  private drawCounter(): void {
    const element = this.counterRef().nativeElement;
    const turn = this.state()?.turn;
    const counter = turn?.counter;
    const roll = turn?.roll;
    const now = this.matchService.serverNow();
    const hide = () => {
      element.style.opacity = '0';
      this.counterShown = -1;
    };

    if (!turn || !counter || !roll || !this.scene) {
      hide();
      return;
    }

    const settled = roll.at + (DICE_SETTLE_S + roll.chained * CHAIN_S) * 1000;
    const visibleStage =
      turn.stage === 'rolled' || turn.stage === 'moving' || (turn.stage === 'choice' && turn.choice?.kind === 'bridge') || (turn.stage === 'effect' && !!turn.gate);

    if (now < settled || !visibleStage) {
      hide();
      return;
    }

    // Pasos gastados: los del ultimo movimiento con dados que ya ha empezado (y los de antes, que lleva apuntados).
    const moves = turn.moves.filter((move) => move.playerId === turn.playerId && move.dice !== undefined).sort((a, b) => a.seq - b.seq);
    const current = [...moves].reverse().find((move) => move.startsAt <= now);
    const used = current
      ? (current.before || 0) + Math.max(0, Math.min(current.dice!, Math.floor((now - current.startsAt) / current.stepMs) - (current.free || 0)))
      : now >= counter.at
        ? counter.spent
        : 0;
    const remaining = Math.max(0, counter.total - used);
    const last = moves[moves.length - 1];
    const lastEnd = last ? last.startsAt + (last.path.length - 1) * last.stepMs : counter.at;

    // Ya ha andado todo: se queda un momento en 0 y se va.
    if (remaining === 0 && now > Math.max(lastEnd, counter.at) + 900) {
      hide();
      return;
    }

    if (remaining !== this.counterShown) {
      // Cada casilla que se gasta suena un tic (un poco mas agudo cuanto menos quedan).
      if (this.counterShown > 0 && remaining < this.counterShown) {
        this.audioService.playSfx('tic', { rate: Math.min(1.6, 1 + (counter.total - remaining) * 0.04), gain: 0.7 });
      }

      this.counterShown = remaining;
      this.counterChangedAt = now;
      element.querySelector('b')!.textContent = String(remaining);
      element.querySelector('small')!.textContent = (roll.halved !== undefined ? '📉 ÷2 · ' : '') + (roll.chained > 0 ? '¡Dobles! · casillas' : remaining === 1 ? 'casilla' : 'casillas');
      element.classList.toggle('doubles', roll.chained > 0);
      element.classList.toggle('done', remaining === 0);
    }

    // 1) Aparece encima de la cabeza; 2) sube hasta arriba; 3) se queda ahi con un saltito cada vez que baja.
    const host = this.hostRef().nativeElement;
    const top = { x: host.clientWidth / 2, y: 100 };
    const head = this.scene.headScreen(turn.playerId);
    const t = now - settled;
    const pop = Math.min(1, t / 250);
    const flight = Math.max(0, Math.min(1, (t - 450) / 550));
    const eased = flight < 0.5 ? 2 * flight * flight : 1 - Math.pow(-2 * flight + 2, 2) / 2;
    const from = { x: head.x, y: head.y - 34 };
    const x = from.x + (top.x - from.x) * eased;
    const y = from.y + (top.y - from.y) * eased - Math.sin(flight * Math.PI) * 40;
    const bump = Math.max(0, 1 - (now - this.counterChangedAt) / 260) * (flight >= 1 ? 0.25 : 0);
    const scale = (flight < 1 ? 0.6 + pop * 0.7 - eased * 0.3 : 1) + bump;
    element.style.opacity = String(pop);
    element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${scale})`;
  }

  private playSounds(state: IslandPublicState): void {
    const turn = state.turn;
    const rollSeq = Math.max(turn?.roll?.seq || 0, ...state.orderRolls.map((roll) => roll.seq));

    if (rollSeq > this.lastRollSeq) {
      if (this.lastRollSeq >= 0) {
        this.audioService.playSfx('bola-rodar', { gain: 0.8, rate: 1.3 });
      }

      this.lastRollSeq = rollSeq;
    }

    const moveSeq = Math.max(0, ...(turn?.moves || []).map((move) => move.seq));

    if (moveSeq > this.lastMoveSeq) {
      if (this.lastMoveSeq >= 0) {
        this.audioService.playSfx('pasos', { gain: 0.6 });
      }

      this.lastMoveSeq = moveSeq;
    }

    if (state.winnerId && !this.announcedEnd) {
      this.announcedEnd = true;
      this.audioService.playFileEffect(state.winnerId === this.currentPlayerId ? 'win' : 'lose');
    }
  }
}
