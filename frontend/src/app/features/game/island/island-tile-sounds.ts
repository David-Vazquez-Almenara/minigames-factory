import { AudioService } from '../../../core/services/audio.service';
import { IslTurn } from '../../../core/services/socket.service';

/*
 * Sonidos de las casillas nuevas: tirolina, mono ladron, iman, dado de la fortuna y casilla dado. Van con los mismos
 * tiempos que el servidor y las animaciones (todo cuelga de las marcas de tiempo del turno): en cada fotograma se mira
 * que momentos acaban de pasar y cada sonido suena una sola vez. Si se llega tarde (al volver a la pestaña), no suena.
 */

/** Tirolina: fracciones del movimiento en que se agarra al cable y en que se suelta (iguales que en island-scene). */
const ZIP_UP = 0.12;
const ZIP_DOWN = 0.88;
/** Mono ladron (ms desde anim.at, iguales que en island-anims). */
const M = { steal: 1500, hopOff: 1900, run: 4900, sit: 5400, give: 6700, leave: 7100 };
/** Iman (ms desde anim.at, iguales que en island-anims). */
const G = { raise: 600, pull: 2200, fly: 3600 };
/** Lo que tarda en pararse un dado (ISL_DICE_SETTLE_MS en el servidor). */
const DIE_SETTLE_MS = 2350;
/** Cada cuanto cambia de cara el dado de los rivales (como en el componente). */
const FACE_MS = 140;
/** Margen para que suene un momento que acaba de pasar (si se pasa de largo, ya no). */
const LATE_MS = 400;

type Bus = NonNullable<ReturnType<AudioService['effectsBus']>>;

export class IslandTileSounds {
  private readonly played = new Set<string>();

  constructor(private readonly audio: AudioService) {}

  /** Llamar en cada fotograma con la hora del servidor y el turno actual. */
  update(now: number, turn: IslTurn | null | undefined): void {
    if (!turn) {
      return;
    }

    if (this.played.size > 300) {
      this.played.clear();
    }

    const cue = (key: string, at: number, play: () => void) => {
      if (now < at || now > at + LATE_MS || this.played.has(key)) {
        return;
      }

      this.played.add(key);

      try {
        play();
      } catch {
        // El audio es decorativo: un fallo nunca debe afectar a la partida.
      }
    };

    this.faceDie(turn, cue);
    this.zipline(turn, cue);
    this.anim(turn, cue);

    const fortune = turn.fortune;

    if (fortune) {
      // Dado verde: rueda y, al pararse, acierto, fallo o nada.
      cue(`fortune:${fortune.at}`, fortune.at, () => this.audio.playSfx('bola-rodar', { gain: 0.8, rate: 1.15 }));
      cue(`fortune:${fortune.at}:settle`, fortune.at + DIE_SETTLE_MS, () => {
        this.audio.playSfx('clic', { gain: 0.6, rate: 0.8 });
        this.audio.playSfx(fortune.value > 0 ? 'acierto' : fortune.value < 0 ? 'error' : 'trombon-triste', { gain: 0.8 });
      });
    }

    const gift = turn.gift;

    if (gift) {
      // Casilla dado: aparece el dado especial con brillo.
      cue(`gift:${gift.at}`, gift.at, () => {
        this.audio.playSfx('magia', { gain: 0.9 });
        this.withBus((bus, at) => this.sparkle(bus, at));
      });
      cue(`gift:${gift.at}:reveal`, gift.at + 650, () => this.audio.playEffect('reveal'));
    }
  }

  /** Dado con las caras de los rivales del mono y del iman: un tic por cara y un golpe al pararse. */
  private faceDie(turn: IslTurn, cue: (key: string, at: number, play: () => void) => void): void {
    const swap = turn.stage === 'swap' ? turn.swap : null;

    if (!swap || (swap.kind !== 'monkey' && swap.kind !== 'magnet')) {
      return;
    }

    const faces = Math.floor(swap.spinMs / FACE_MS);

    for (let index = 1; index < faces; index += 1) {
      cue(`face:${swap.at}:${index}`, swap.at + index * FACE_MS, () => this.audio.playSfx('tic', { gain: 0.45, rate: 0.9 + (index / faces) * 0.4 }));
    }

    cue(`face:${swap.at}:done`, swap.at + swap.spinMs, () => {
      this.audio.playEffect('reveal');

      if (swap.kind === 'monkey') {
        this.withBus((bus, at) => this.chatter(bus, at, 5));
      } else {
        this.audio.playSfx('palanca', { gain: 0.6 });
      }
    });
  }

  /** Tirolina: salto al cable, la polea zumbando mientras baja, el grito de alegria y el frenazo al soltarse. */
  private zipline(turn: IslTurn, cue: (key: string, at: number, play: () => void) => void): void {
    for (const move of turn.moves || []) {
      if (move.kind !== 'zip') {
        continue;
      }

      const total = move.stepMs * Math.max(1, move.path.length - 1);
      const grab = move.startsAt + total * ZIP_UP;
      const release = move.startsAt + total * ZIP_DOWN;
      const key = `zip:${move.seq}`;
      cue(`${key}:jump`, move.startsAt, () => this.audio.playSfx('muelle', { gain: 0.7, rate: 1.2 }));
      cue(`${key}:grab`, grab, () => {
        this.audio.playSfx('clic', { gain: 0.8, rate: 0.7 });
        this.withBus((bus, at) => this.zipWhine(bus, at, (release - grab) / 1000));
      });
      cue(`${key}:yuju`, grab + 350, () => this.audio.playSfx('yuju', { gain: 0.9 }));
      cue(`${key}:release`, release, () => this.audio.playSfx('cuerda-freno', { gain: 0.7 }));
      cue(`${key}:land`, move.startsAt + total, () => this.audio.playSfx('golpe-tierra', { gain: 0.5, rate: 1.3 }));
    }
  }

  /** Mono ladron e iman (animaciones de turn.anim). */
  private anim(turn: IslTurn, cue: (key: string, at: number, play: () => void) => void): void {
    const anim = turn.anim;

    if (!anim) {
      return;
    }

    const at = anim.at;
    const key = `${anim.kind}:${at}`;

    if (anim.kind === 'monkey') {
      // Aparece chillando, salta a la espalda y le quita el dado, corre a saltitos y se lo da al del turno.
      cue(`${key}:appear`, at, () => this.withBus((bus, time) => this.chatter(bus, time, 6)));
      cue(`${key}:steal`, at + M.steal, () => {
        this.audio.playEffect('pop');
        this.audio.playSfx('atrapar', { gain: 0.7 });
      });
      cue(`${key}:hop`, at + M.hopOff, () => {
        this.audio.playSfx('muelle', { gain: 0.6, rate: 1.6 });
        this.withBus((bus, time) => this.chatter(bus, time, 4));
      });

      for (let step = M.hopOff + 250; step < M.run; step += 260) {
        cue(`${key}:run:${step}`, at + step, () => this.withBus((bus, time) => this.patter(bus, time)));
      }

      cue(`${key}:sit`, at + M.sit, () => this.withBus((bus, time) => this.chatter(bus, time, 3)));
      cue(`${key}:give`, at + M.give, () => this.audio.playSfx('magia', { gain: 0.8 }));
      cue(`${key}:leave`, at + M.leave, () => this.withBus((bus, time) => this.chatter(bus, time, 4, 1.25)));
      return;
    }

    // Iman: zumbido que crece mientras atrae, golpe de aire al despegar y choque al llegar (mareado, con pajaritos).
    cue(`${key}:raise`, at + G.raise, () => {
      this.audio.playSfx('palanca', { gain: 0.6, rate: 0.8 });
      this.withBus((bus, time) => this.magnetHum(bus, time, (G.fly - G.raise) / 1000));
    });
    cue(`${key}:pull`, at + G.pull, () => {
      this.audio.playEffect('whoosh');
      this.audio.playSfx('viento', { gain: 0.5, rate: 1.4 });
    });
    cue(`${key}:hit`, at + G.fly, () => {
      this.audio.playSfx('golpe-tierra', { gain: 0.8 });
      this.audio.playSfx('atrapar', { gain: 0.6, rate: 0.8 });
    });
    cue(`${key}:dizzy`, at + G.fly + 250, () => this.withBus((bus, time) => this.tweets(bus, time)));
  }

  /* ------------------------------ Sintesis ------------------------------ */

  private withBus(play: (bus: Bus, at: number) => void): void {
    const bus = this.audio.effectsBus();

    if (bus) {
      play(bus, bus.context.currentTime + 0.01);
    }
  }

  private tone(bus: Bus, at: number, type: OscillatorType, from: number, to: number, duration: number, gain: number): void {
    const { context, output } = bus;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, to), at + duration);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), at + Math.min(0.02, duration / 3));
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.05);
  }

  /** Chillidos de mono: "uh-uh-ah-ah" (subidas de tono rapidas). */
  private chatter(bus: Bus, at: number, count: number, pitch = 1): void {
    for (let index = 0; index < count; index += 1) {
      const time = at + index * 0.11 + Math.random() * 0.03;
      const base = (index < count / 2 ? 520 : 760) * pitch * (0.92 + Math.random() * 0.16);
      this.tone(bus, time, 'triangle', base, base * 1.9, 0.09, 0.16);
      this.tone(bus, time, 'sine', base * 2, base * 3.4, 0.08, 0.05);
    }
  }

  /** Pasitos rapidos del mono corriendo. */
  private patter(bus: Bus, at: number): void {
    for (let index = 0; index < 2; index += 1) {
      this.tone(bus, at + index * 0.12, 'sine', 210 + Math.random() * 40, 90, 0.06, 0.18);
    }
  }

  /** Polea bajando por el cable: silbido metalico que sube de tono y un zumbido grave del cable. */
  private zipWhine(bus: Bus, at: number, duration: number): void {
    const { context, output, noise } = bus;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    source.loop = true;
    filter.type = 'bandpass';
    filter.Q.value = 7;
    filter.frequency.setValueAtTime(900, at);
    filter.frequency.exponentialRampToValueAtTime(2600, at + duration * 0.7);
    filter.frequency.exponentialRampToValueAtTime(1600, at + duration);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(0.32, at + 0.25);
    envelope.gain.setValueAtTime(0.32, at + duration * 0.8);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(filter).connect(envelope).connect(output);
    source.start(at);
    source.stop(at + duration + 0.05);
    this.tone(bus, at, 'sawtooth', 70, 120, duration, 0.035);
  }

  /** Zumbido electrico del iman: crece y tiembla cada vez mas rapido. */
  private magnetHum(bus: Bus, at: number, duration: number): void {
    const { context, output } = bus;
    const oscillator = context.createOscillator();
    const wobble = context.createOscillator();
    const wobbleDepth = context.createGain();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    oscillator.type = 'square';
    oscillator.frequency.setValueAtTime(95, at);
    oscillator.frequency.exponentialRampToValueAtTime(190, at + duration);
    wobble.frequency.setValueAtTime(5, at);
    wobble.frequency.exponentialRampToValueAtTime(22, at + duration);
    wobbleDepth.gain.value = 12;
    wobble.connect(wobbleDepth).connect(oscillator.frequency);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(500, at);
    filter.frequency.exponentialRampToValueAtTime(1800, at + duration);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(0.06, at + 0.3);
    envelope.gain.exponentialRampToValueAtTime(0.13, at + duration * 0.9);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(filter).connect(envelope).connect(output);
    oscillator.start(at);
    wobble.start(at);
    oscillator.stop(at + duration + 0.05);
    wobble.stop(at + duration + 0.05);
  }

  /** Pajaritos del mareo. */
  private tweets(bus: Bus, at: number): void {
    for (let index = 0; index < 6; index += 1) {
      const time = at + index * 0.18;
      const base = 2400 + (index % 2) * 500;
      this.tone(bus, time, 'sine', base, base * 1.35, 0.07, 0.07);
      this.tone(bus, time + 0.075, 'sine', base * 1.3, base, 0.06, 0.05);
    }
  }

  /** Brillo de campanitas al aparecer el dado. */
  private sparkle(bus: Bus, at: number): void {
    [1568, 2093, 2637, 3136].forEach((frequency, index) => this.tone(bus, at + index * 0.07, 'sine', frequency, frequency, 0.35, 0.07));
  }
}
