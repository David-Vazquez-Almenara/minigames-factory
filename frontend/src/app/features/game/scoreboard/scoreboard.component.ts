import { Component, OnDestroy, computed, effect, inject, signal } from '@angular/core';
import { AudioService } from '../../../core/services/audio.service';
import { MatchService } from '../../../core/services/match.service';
import { MiiStageComponent, MiiStagePlayer } from '../../../shared/components/mii-stage/mii-stage.component';
import { PlayerAvatarComponent } from '../../../shared/components/player-avatar/player-avatar.component';
import { PaintSubmissionPayload, ScoreboardEntry } from '../../../core/services/socket.service';

interface AnimatedScoreboardEntry extends ScoreboardEntry {
  displayScore: number;
  scoreDelta: number;
  previousPosition: number;
  scoreIncreased: boolean;
  moving: boolean;
}

interface MinigameWinner {
  playerId: string;
  playerName: string;
  metricLabel: string;
  imageDataUrl?: string;
}

@Component({
  selector: 'app-scoreboard',
  imports: [MiiStageComponent, PlayerAvatarComponent],
  templateUrl: './scoreboard.component.html',
  styleUrl: './scoreboard.component.scss',
})
export class ScoreboardComponent implements OnDestroy {
  private readonly matchService = inject(MatchService);
  private readonly audioService = inject(AudioService);
  private animationTimers: Array<ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>> = [];
  private loadedScoreboardKey = '';

  readonly match = this.matchService.match;
  readonly scoreboard = this.matchService.scoreboard;
  readonly isHost = this.matchService.isHost;
  readonly isLastRound = computed(() => Boolean(this.match() && this.match()!.roundNumber >= this.match()!.totalRounds));
  readonly rows = signal<AnimatedScoreboardEntry[]>([]);
  readonly positionsSettled = signal(false);
  readonly scoreAnimationStarted = signal(false);
  readonly showWinner = signal(false);
  readonly winnerLeaving = signal(false);
  readonly winners = signal<MinigameWinner[]>([]);
  readonly noWinnerMessage = signal('');
  readonly loading = signal(false);
  readonly errorMessage = signal('');

  readonly canContinue = computed(() =>
    Boolean(this.isHost() && this.scoreboard() && this.positionsSettled() && !this.showWinner() && !this.loading()),
  );
  readonly winnerTitle = computed(() => (this.noWinnerMessage() ? 'Sin ganador' : this.winners().length > 1 ? 'Ganadores' : 'Ganador'));
  readonly winnerNames = computed(() => this.noWinnerMessage() || this.winners().map((winner) => winner.playerName).join(', '));
  readonly playerColor = (playerId: string) => this.matchService.playerColor(playerId);
  readonly playerAvatar = (playerId: string) => this.matchService.playerAvatar(playerId);
  // Los Mii van en el orden del lobby (estable) mientras la tabla de abajo se reordena por puntos.
  readonly scoreMiis = computed<MiiStagePlayer[]>(() => {
    const rows = new Map(this.rows().map((row) => [row.playerId, row]));
    const revealed = this.scoreAnimationStarted();
    // Si nadie ha perdido puntos, los que se han quedado a 0 son los que peor han acabado: tambien se entristecen.
    const anyNegative = [...rows.values()].some((row) => row.scoreDelta < 0);

    return (this.matchService.lobby()?.players || [])
      .filter((player) => rows.has(player.id))
      .map((player) => {
        const delta = rows.get(player.id)!.scoreDelta;
        const tone = delta > 0 ? 'positive' : delta < 0 ? 'negative' : 'neutral';

        return {
          id: player.id,
          name: player.name,
          avatarUrl: player.avatarUrl,
          color: player.color,
          mood: revealed ? (delta > 0 ? 'happy' : delta < 0 || !anyNegative ? 'sad' : 'neutral') : 'idle',
          label: revealed ? (delta > 0 ? `+${delta}` : delta < 0 ? `−${Math.abs(delta)}` : '0') : player.name,
          labelTone: revealed ? tone : 'name',
        } satisfies MiiStagePlayer;
      });
  });
  readonly winnerHasImages = computed(() => this.winners().some((winner) => Boolean(winner.imageDataUrl)));

  constructor() {
    effect(() => {
      const scoreboard = this.scoreboard();

      if (!scoreboard) {
        this.loadedScoreboardKey = '';
        this.clearAnimationTimers();
        this.rows.set([]);
        this.positionsSettled.set(false);
        return;
      }

      const scoreboardKey = `${scoreboard.lobbyId}:${scoreboard.roundNumber}:${scoreboard.scores
        .map((score) => `${score.playerId}-${score.score}-${score.position}`)
        .join('|')}`;

      if (scoreboardKey === this.loadedScoreboardKey) {
        return;
      }

      this.loadedScoreboardKey = scoreboardKey;
      this.playScoreboardAnimation(scoreboard.scores);
    });
  }

  ngOnDestroy(): void {
    this.clearAnimationTimers();
  }

  async continueToNextBatch(): Promise<void> {
    const lobbyId = this.match()?.lobbyId;

    if (!lobbyId || !this.canContinue()) {
      return;
    }

    this.loading.set(true);
    const response = await this.matchService.continueFromScoreboard(lobbyId);
    this.loading.set(false);

    if (!response.ok) {
      this.errorMessage.set(response.reason || 'No se pudo continuar a la siguiente tanda.');
    }
  }

  private playScoreboardAnimation(nextRows: ScoreboardEntry[]): void {
    const scoreboard = this.scoreboard();

    if (!scoreboard) {
      return;
    }

    this.clearAnimationTimers();
    this.positionsSettled.set(false);
    this.scoreAnimationStarted.set(false);
    this.showWinner.set(false);
    this.winnerLeaving.set(false);
    this.winners.set([]);
    this.noWinnerMessage.set('');
    this.errorMessage.set('');

    const previousScores = new Map((scoreboard.previousScores || []).map((score) => [score.playerId, score]));
    const initialRows = nextRows
      .map((row) => {
        const previous = previousScores.get(row.playerId);

        return {
          ...row,
          position: previous?.position || row.position,
          previousPosition: previous?.position || row.position,
          displayScore: previous?.score || 0,
          scoreDelta: row.score - (previous?.score || 0),
          scoreIncreased: row.score !== (previous?.score || 0),
          moving: false,
        };
      })
      .sort((firstRow, secondRow) => firstRow.previousPosition - secondRow.previousPosition);

    this.rows.set(initialRows);

    if (!nextRows.length) {
      return;
    }

    const noWinnerMessage = this.getMinigameNoWinnerMessage();
    const winners = this.getMinigameWinners();

    if (noWinnerMessage || winners.length) {
      this.winners.set(winners);
      this.noWinnerMessage.set(noWinnerMessage);
      this.showWinner.set(true);

      const exitTimer = setTimeout(() => this.winnerLeaving.set(true), 3200);
      const scoreboardTimer = setTimeout(() => {
        this.showWinner.set(false);
        this.winnerLeaving.set(false);
        this.startScoreDelay(nextRows, 250);
      }, 3900);

      this.animationTimers.push(exitTimer, scoreboardTimer);
      return;
    }

    this.startScoreDelay(nextRows, 1500);
  }

  /** Efecto de ganar si el jugador local suma puntos; de perder si se queda igual o resta. */
  private playPersonalResult(): void {
    const myRow = this.rows().find((row) => row.playerId === this.matchService.currentPlayerId);

    if (myRow) {
      this.audioService.playFileEffect(myRow.scoreDelta > 0 ? 'win' : 'lose');
    }
  }

  private startScoreDelay(nextRows: ScoreboardEntry[], delayMs: number): void {
    const scoreDelayTimer = setTimeout(() => {
      this.scoreAnimationStarted.set(true);
      this.playPersonalResult();
      this.animateScores(nextRows);
    }, delayMs);
    this.animationTimers.push(scoreDelayTimer);
  }

  private animateScores(nextRows: ScoreboardEntry[]): void {
    const start = Date.now();
    const durationMs = 850;
    const targetScores = new Map(nextRows.map((row) => [row.playerId, row.score]));

    const scoreTimer = setInterval(() => {
      const progress = Math.min(1, (Date.now() - start) / durationMs);

      this.rows.update((currentRows) =>
        currentRows.map((row) => {
          const targetScore = targetScores.get(row.playerId) || 0;
          const scoreDelta = targetScore - row.displayScore;

          return {
            ...row,
            displayScore: progress >= 1 ? targetScore : Math.round(row.displayScore + scoreDelta * progress),
          };
        }),
      );

      if (progress >= 1) {
        clearInterval(scoreTimer);
        this.animationTimers = this.animationTimers.filter((timer) => timer !== scoreTimer);
        this.finishPositionAnimation(nextRows);
      }
    }, 30);

    this.animationTimers.push(scoreTimer);
  }

  private finishPositionAnimation(nextRows: ScoreboardEntry[]): void {
    const currentRows = this.rows();
    const hasPositionChanges = nextRows.some((row) =>
      currentRows.some((currentRow) => currentRow.playerId === row.playerId && currentRow.previousPosition !== row.position),
    );

    if (!hasPositionChanges) {
      this.rows.set(
        nextRows.map((row) => {
          const currentRow = currentRows.find((entry) => entry.playerId === row.playerId);

          return {
            ...row,
            previousPosition: row.position,
            displayScore: row.score,
            scoreDelta: currentRow?.scoreDelta || 0,
            scoreIncreased: false,
            moving: false,
          };
        }),
      );
      this.positionsSettled.set(true);
      return;
    }

    const positionTimer = setTimeout(() => {
      const currentRows = this.rows();
      this.rows.set(
        nextRows.map((row) => ({
          ...row,
          previousPosition: currentRows.find((currentRow) => currentRow.playerId === row.playerId)?.previousPosition || row.position,
          displayScore: row.score,
          scoreDelta: currentRows.find((currentRow) => currentRow.playerId === row.playerId)?.scoreDelta || 0,
          scoreIncreased: false,
          moving: currentRows.some(
            (currentRow) => currentRow.playerId === row.playerId && currentRow.previousPosition !== row.position,
          ),
        })),
      );

      const settleTimer = setTimeout(() => {
        this.positionsSettled.set(true);
        this.rows.update((currentRows) => currentRows.map((row) => ({ ...row, previousPosition: row.position, moving: false })));
      }, 40);
      this.animationTimers.push(settleTimer);
    }, 420);

    this.animationTimers.push(positionTimer);
  }

  rowOffset(row: AnimatedScoreboardEntry): string {
    if (this.positionsSettled() || row.previousPosition === row.position) {
      return 'translateY(0)';
    }

    // 48px de fila + 8px de hueco (ver .score-row y .score-list).
    return `translateY(${(row.previousPosition - row.position) * 56}px)`;
  }

  rowOpacity(row: AnimatedScoreboardEntry): string {
    return !this.positionsSettled() && row.moving ? '0.35' : '1';
  }

  private clearAnimationTimers(): void {
    for (const timer of this.animationTimers) {
      clearTimeout(timer);
      clearInterval(timer);
    }

    this.animationTimers = [];
  }

  private getMinigameNoWinnerMessage(): string {
    const specialRound = this.match()?.specialRound;

    if (specialRound?.minigameId !== 'math-operations' || !Array.isArray(specialRound.results)) {
      return '';
    }

    const submittedResults = specialRound.results.filter((result) => result.submitted || (result.answeredCount || 0) > 0);
    const maxCorrectCount = submittedResults.length
      ? Math.max(...submittedResults.map((result) => result.correctCount || 0))
      : 0;

    return maxCorrectCount <= 0 ? 'Nadie ha acertado ninguna operacion' : '';
  }

  private getMinigameWinners(): MinigameWinner[] {
    const specialRound = this.match()?.specialRound;

    if (!specialRound || !Array.isArray(specialRound.results)) {
      return [];
    }

    if (specialRound.minigameId === 'paint') {
      return this.getPaintWinners();
    }

    if (specialRound.minigameId === 'math-operations') {
      return this.getMathWinners();
    }

    return [];
  }

  private getPaintWinners(): MinigameWinner[] {
    const specialRound = this.match()?.specialRound;

    if (specialRound?.minigameId !== 'paint' || !Array.isArray(specialRound.results)) {
      return [];
    }

    const submittedResults = specialRound.results.filter(
      (result) => result.submitted && result.votesReceived !== undefined,
    );

    if (!submittedResults.length) {
      return [];
    }

    const maxVotes = Math.max(...submittedResults.map((result) => result.votesReceived || 0));
    const submissionsByPlayer = new Map(
      (specialRound.paintSubmissions || []).map((submission: PaintSubmissionPayload) => [submission.playerId, submission]),
    );

    return submittedResults
      .filter((result) => (result.votesReceived || 0) === maxVotes)
      .map((result) => {
        const submission = submissionsByPlayer.get(result.playerId);

        return {
          playerId: result.playerId,
          playerName: submission?.playerName || result.playerName,
          metricLabel: `${result.votesReceived || 0} votos`,
          imageDataUrl: submission?.imageDataUrl || '',
        };
      })
      .filter((winner) => winner.imageDataUrl);
  }

  private getMathWinners(): MinigameWinner[] {
    const specialRound = this.match()?.specialRound;

    if (specialRound?.minigameId !== 'math-operations' || !Array.isArray(specialRound.results)) {
      return [];
    }

    const submittedResults = specialRound.results.filter((result) => result.submitted || (result.answeredCount || 0) > 0);

    if (!submittedResults.length) {
      return [];
    }

    const maxCorrectCount = Math.max(...submittedResults.map((result) => result.correctCount || 0));

    if (maxCorrectCount <= 0) {
      return [];
    }

    return submittedResults
      .filter((result) => (result.correctCount || 0) === maxCorrectCount)
      .map((result) => ({
        playerId: result.playerId,
        playerName: result.playerName,
        metricLabel: `${result.correctCount || 0} aciertos`,
      }));
  }
}
