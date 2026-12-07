import { AudioService } from '../../../core/services/audio.service';
import { CinematicCue } from './island-cinematic';

/*
 * Sonidos de la cinematica del bombardeo: alarma de la torre, telefono, radio con estatica, voces (sintesis de voz del
 * navegador, con subtitulos en pantalla), motor del caza con el postquemador, pasada del caza, silbido de las bombas y
 * explosiones. Todo va con el volumen de efectos; si estan silenciados no suena nada (tampoco las voces).
 */

const VOICES: Partial<Record<CinematicCue, { text: string; pitch: number; rate: number }>> = {
  'voice-call': { text: '¡Torre a Halcón Uno! ¡Lo tenemos! ¡Está en la isla!', pitch: 1.15, rate: 1.2 },
  'voice-order': { text: 'Halcón Uno, objetivo confirmado en la isla. ¡Autorizado, ataque!', pitch: 0.75, rate: 1.12 },
  'voice-reply': { text: '¡Recibido! ¡Allá voy!', pitch: 0.9, rate: 1.15 },
  // Crack bursatil.
  'crash-call': { text: '¡Atención a todas las unidades! ¡Nos han robado dos aviones!', pitch: 1.1, rate: 1.15 },
  'crash-call2': { text: '¡Repito: dos aviones robados! ¡Van directos a la ciudad!', pitch: 1.1, rate: 1.18 },
  'crash-worker': { text: '¿¡Pero qué...!? ¡Viene hacia aquí!', pitch: 1.3, rate: 1.25 },
};

type Bus = NonNullable<ReturnType<AudioService['effectsBus']>>;

export class CinematicAudio {
  private readonly sources = new Set<AudioScheduledSourceNode>();
  /** Frases en cola o hablando (se guardan para que el navegador no las pierda antes de acabar). */
  private readonly utterances = new Set<SpeechSynthesisUtterance>();
  /** Voz que esta sonando ahora mismo (los subtitulos de esa frase no se quitan hasta que acaba). */
  private talking: CinematicCue | null = null;

  constructor(private readonly audio: AudioService) {}

  play(cue: CinematicCue, gain = 1): void {
    try {
      const voice = VOICES[cue];

      if (voice) {
        this.speak(cue, voice.text, voice.pitch, voice.rate);

        if (cue === 'voice-reply') {
          this.withBus((bus, at) => this.squelch(bus, at));
        }

        return;
      }

      switch (cue) {
        case 'alarm':
          this.withBus((bus, at) => this.alarm(bus, at, 7.4));
          break;
        case 'phone':
          this.withBus((bus, at) => {
            this.noise(bus, at, 0.05, { type: 'highpass', frequency: 1500 }, 0.5);
            this.tone(bus, at + 0.02, 'square', 320, 320, 0.06, 0.12);
          });
          break;
        case 'radio':
          this.withBus((bus, at) => {
            this.squelch(bus, at);
            // Estatica de fondo mientras habla la torre (con chasquidos) y el corte al acabar.
            this.noise(bus, at + 0.1, 4.9, { type: 'bandpass', frequency: 1700, q: 0.7 }, 0.06, true);
            this.squelch(bus, at + 4.95);
          });
          break;
        case 'engine':
          this.withBus((bus, at) => this.engine(bus, at));
          break;
        case 'flyby':
          this.audio.playEffect('whoosh');
          break;
        case 'jet-pass':
          this.withBus((bus, at) => this.jetPass(bus, at, 4.8));
          break;
        case 'whistle':
          this.withBus((bus, at) => this.tone(bus, at, 'sine', 2300, 520, 1.15, 0.06 * gain));
          break;
        case 'boom':
          this.audio.playSfx('explosion', { rate: 0.7 + Math.random() * 0.35, gain: 0.8 * gain });
          this.withBus((bus, at) => this.tone(bus, at, 'sine', 90, 28, 0.7, 0.5 * gain));
          break;
        case 'blast':
          this.audio.playSfx('explosion', { rate: 0.6, gain: 1 });
          this.audio.playSfx('grito-caida', { gain: 0.9 });
          break;
        case 'dice-lost':
          // Los dados especiales salen disparados del aturdido.
          this.audio.playEffect('pop');
          this.audio.playSfx('muelle', { gain: 0.7, rate: 1.4 });
          this.withBus((bus, at) => [0, 0.08, 0.16].forEach((delay) => this.tone(bus, at + delay, 'sine', 900 + delay * 2000, 2200, 0.25, 0.06)));
          break;
        // ------------------------------ Crack bursatil ------------------------------
        case 'crash-radio':
          this.withBus((bus, at) => {
            this.squelch(bus, at);
            this.noise(bus, at + 0.1, 3.2, { type: 'bandpass', frequency: 1700, q: 0.7 }, 0.06, true);
            this.squelch(bus, at + 3.3);
          });
          break;
        case 'office':
          // Tecleo tranquilo en la oficina.
          this.withBus((bus, at) => {
            for (let time = 0; time < 2.9; time += 0.09 + Math.random() * 0.13) {
              this.noise(bus, at + time, 0.025, { type: 'highpass', frequency: 3000 + Math.random() * 1500 }, 0.07 + Math.random() * 0.05);
            }
          });
          break;
        case 'rumble':
          this.audio.playSfx('retumbar', { gain: 0.5, rate: 0.8 });
          this.withBus((bus, at) => this.noise(bus, at, 3.4, { type: 'lowpass', frequency: 140 }, 0.35));
          break;
        case 'jets-approach':
          this.withBus((bus, at) => this.approach(bus, at, 5.4));
          break;
        case 'sonic-boom':
          this.audio.playSfx('explosion', { rate: 0.55, gain: 1 });
          this.withBus((bus, at) => {
            this.tone(bus, at, 'sine', 70, 24, 1.4, 0.7);
            this.noise(bus, at, 1.6, { type: 'lowpass', frequency: 900 }, 0.6);
          });
          break;
        case 'glass':
          this.audio.playSfx('cristal', { gain: 1 });
          this.audio.playSfx('cristal', { gain: 0.7, rate: 0.8 });
          break;
        case 'city-jets':
          this.withBus((bus, at) => this.jetPass(bus, at, 4.2));
          break;
        case 'shockwave':
          this.audio.playSfx('explosion', { rate: 0.5, gain: 1 });
          this.audio.playSfx('cristal', { gain: 0.8, rate: 0.7 });
          this.withBus((bus, at) => this.tone(bus, at, 'sine', 60, 22, 1.8, 0.6));
          break;
        case 'screens':
          // Pitidos de alarma de las pantallas de la Bolsa.
          this.withBus((bus, at) => [0, 0.35, 0.7, 1.05, 1.4].forEach((delay) => this.tone(bus, at + delay, 'square', 980, 980, 0.18, 0.05)));
          break;
        case 'bull-creak':
          this.audio.playSfx('madera-crujido', { gain: 0.9, rate: 0.6 });
          break;
        case 'bull-fall':
          this.audio.playSfx('golpe-tierra', { gain: 1, rate: 0.7 });
          this.audio.playSfx('retumbar', { gain: 0.8 });
          this.withBus((bus, at) => this.tone(bus, at, 'sine', 80, 30, 0.9, 0.5));
          break;
        case 'whiteout':
          this.withBus((bus, at) => this.tone(bus, at, 'sine', 400, 2400, 0.8, 0.05));
          break;
        case 'rule':
          // Aviso del cartel: campanilla de notificacion y el trombon triste.
          this.withBus((bus, at) => {
            this.tone(bus, at, 'sine', 1318, 1318, 0.35, 0.12);
            this.tone(bus, at + 0.14, 'sine', 1046, 1046, 0.5, 0.12);
          });
          setTimeout(() => this.audio.playSfx('trombon-triste', { gain: 0.8 }), 650);
          break;
      }
    } catch {
      // El audio es decorativo: un fallo nunca debe afectar a la partida.
    }
  }

  /** Voz que esta hablando ahora (null si ninguna). */
  speaking(): CinematicCue | null {
    return this.talking;
  }

  /** Corta todo lo que este sonando (al cerrar la partida). */
  stop(): void {
    this.talking = null;
    this.utterances.clear();
    this.sources.forEach((source) => {
      try {
        source.stop();
      } catch {
        // Ya parado.
      }
    });
    this.sources.clear();

    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  private withBus(play: (bus: Bus, at: number) => void): void {
    const bus = this.audio.effectsBus();

    if (bus) {
      play(bus, bus.context.currentTime + 0.01);
    }
  }

  private track<T extends AudioScheduledSourceNode>(source: T): T {
    this.sources.add(source);
    source.onended = () => this.sources.delete(source);
    return source;
  }

  /** Las frases no se cortan entre si: si aun habla la anterior, la siguiente espera a que acabe. */
  private speak(cue: CinematicCue, text: string, pitch: number, rate: number): void {
    const volume = this.audio.effectsVolume();

    if (volume <= 0 || !('speechSynthesis' in window)) {
      return;
    }

    const synth = window.speechSynthesis;
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = synth.getVoices().find((entry) => entry.lang.toLowerCase().startsWith('es'));

    if (voice) {
      utterance.voice = voice;
    }

    utterance.lang = voice?.lang || 'es-ES';
    utterance.pitch = pitch;
    utterance.rate = rate;
    utterance.volume = Math.min(1, volume);
    const done = () => {
      this.utterances.delete(utterance);

      if (this.talking === cue) {
        this.talking = null;
      }
    };
    utterance.onstart = () => (this.talking = cue);
    utterance.onend = done;
    utterance.onerror = done;
    this.utterances.add(utterance);
    synth.speak(utterance);
  }

  private tone(bus: Bus, at: number, type: OscillatorType, from: number, to: number, duration: number, gain: number): void {
    const { context, output } = bus;
    const oscillator = this.track(context.createOscillator());
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, to), at + duration);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), at + Math.min(0.03, duration / 3));
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.05);
  }

  private noise(bus: Bus, at: number, duration: number, filter: { type: BiquadFilterType; frequency: number; q?: number }, gain: number, crackle = false): void {
    const { context, output, noise } = bus;
    const source = this.track(context.createBufferSource());
    const shape = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    source.loop = true;
    shape.type = filter.type;
    shape.frequency.value = filter.frequency;
    shape.Q.value = filter.q ?? 1;
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(gain, at + Math.min(0.03, duration / 4));

    if (crackle) {
      for (let time = at + 0.1; time < at + duration - 0.1; time += 0.07 + Math.random() * 0.12) {
        envelope.gain.setValueAtTime(gain * (0.4 + Math.random() * 1.6), time);
      }
    }

    envelope.gain.setValueAtTime(gain, at + duration - 0.05);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(shape).connect(envelope).connect(output);
    source.start(at);
    source.stop(at + duration + 0.05);
  }

  /** Chasquido de la radio al abrir o cerrar. */
  private squelch(bus: Bus, at: number): void {
    this.noise(bus, at, 0.16, { type: 'bandpass', frequency: 2100, q: 0.8 }, 0.35);
    this.tone(bus, at + 0.02, 'sine', 1250, 1250, 0.09, 0.08);
  }

  /** Sirena de dos tonos de la torre (mas suave a partir de los dos primeros segundos). */
  private alarm(bus: Bus, at: number, duration: number): void {
    const { context, output } = bus;
    const oscillator = this.track(context.createOscillator());
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    oscillator.type = 'square';
    filter.type = 'lowpass';
    filter.frequency.value = 2200;

    for (let time = 0; time < duration; time += 0.5) {
      oscillator.frequency.setValueAtTime(760, at + time);
      oscillator.frequency.setValueAtTime(560, at + time + 0.25);
    }

    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(0.14, at + 0.04);
    envelope.gain.setValueAtTime(0.14, at + 2);
    envelope.gain.exponentialRampToValueAtTime(0.06, at + 2.6);
    envelope.gain.setValueAtTime(0.06, at + duration - 0.3);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(filter).connect(envelope).connect(output);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.05);
  }

  /** Motor del caza: zumbido grave y soplido; a los 6,5 s el postquemador (sube todo) y a los 7,5 s pasa de largo. */
  private engine(bus: Bus, at: number): void {
    const { context, output, noise } = bus;
    const boost = at + 6.5;
    const pass = at + 7.5;
    const end = at + 8.8;
    const master = context.createGain();
    master.gain.setValueAtTime(0.0001, at);
    master.gain.exponentialRampToValueAtTime(0.5, at + 0.4);
    master.gain.setValueAtTime(0.5, boost);
    master.gain.linearRampToValueAtTime(1, boost + 0.5);
    master.gain.setValueAtTime(1, pass);
    master.gain.linearRampToValueAtTime(1.3, pass + 0.35);
    master.gain.exponentialRampToValueAtTime(0.0001, end);
    master.connect(output);

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(650, at);
    filter.frequency.setValueAtTime(650, boost);
    filter.frequency.exponentialRampToValueAtTime(2600, boost + 0.6);
    filter.connect(master);

    for (const detune of [0, 3]) {
      const hum = this.track(context.createOscillator());
      const level = context.createGain();
      hum.type = 'sawtooth';
      hum.frequency.setValueAtTime(72 + detune, at);
      hum.frequency.setValueAtTime(72 + detune, boost);
      hum.frequency.exponentialRampToValueAtTime(150 + detune, boost + 0.6);
      hum.frequency.setValueAtTime(150 + detune, pass);
      hum.frequency.exponentialRampToValueAtTime(80 + detune, pass + 0.9);
      level.gain.value = 0.12;
      hum.connect(level).connect(filter);
      hum.start(at);
      hum.stop(end + 0.05);
    }

    const air = this.track(context.createBufferSource());
    const airFilter = context.createBiquadFilter();
    const airLevel = context.createGain();
    air.buffer = noise;
    air.loop = true;
    airFilter.type = 'lowpass';
    airFilter.frequency.setValueAtTime(900, at);
    airFilter.frequency.setValueAtTime(900, boost);
    airFilter.frequency.exponentialRampToValueAtTime(4200, boost + 0.5);
    airLevel.gain.value = 0.35;
    air.connect(airFilter).connect(airLevel).connect(master);
    air.start(at);
    air.stop(end + 0.05);
  }

  /** Los aviones de pasajeros acercandose de frente: rugido que crece cada vez mas agudo. */
  private approach(bus: Bus, at: number, duration: number): void {
    const { context, output, noise } = bus;
    const source = this.track(context.createBufferSource());
    const filter = context.createBiquadFilter();
    const level = context.createGain();
    source.buffer = noise;
    source.loop = true;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(250, at);
    filter.frequency.exponentialRampToValueAtTime(3000, at + duration);
    level.gain.setValueAtTime(0.0001, at);
    level.gain.exponentialRampToValueAtTime(0.8, at + duration);
    level.gain.exponentialRampToValueAtTime(0.0001, at + duration + 0.25);
    source.connect(filter).connect(level).connect(output);
    source.start(at);
    source.stop(at + duration + 0.3);
    const whine = this.track(context.createOscillator());
    const whineLevel = context.createGain();
    whine.type = 'sawtooth';
    whine.frequency.setValueAtTime(180, at);
    whine.frequency.exponentialRampToValueAtTime(420, at + duration);
    whineLevel.gain.setValueAtTime(0.0001, at);
    whineLevel.gain.exponentialRampToValueAtTime(0.05, at + duration);
    whineLevel.gain.exponentialRampToValueAtTime(0.0001, at + duration + 0.25);
    whine.connect(whineLevel).connect(output);
    whine.start(at);
    whine.stop(at + duration + 0.3);
  }

  /** El caza cruzando la isla de izquierda a derecha (lejos, con el sonido de un lado al otro). */
  private jetPass(bus: Bus, at: number, duration: number): void {
    const { context, output, noise } = bus;
    const source = this.track(context.createBufferSource());
    const filter = context.createBiquadFilter();
    const level = context.createGain();
    const pan = context.createStereoPanner();
    source.buffer = noise;
    source.loop = true;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(500, at);
    filter.frequency.exponentialRampToValueAtTime(1600, at + duration * 0.5);
    filter.frequency.exponentialRampToValueAtTime(400, at + duration);
    level.gain.setValueAtTime(0.0001, at);
    level.gain.exponentialRampToValueAtTime(0.5, at + duration * 0.45);
    level.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    pan.pan.setValueAtTime(-1, at);
    pan.pan.linearRampToValueAtTime(1, at + duration);
    source.connect(filter).connect(level).connect(pan).connect(output);
    source.start(at);
    source.stop(at + duration + 0.05);
  }
}
