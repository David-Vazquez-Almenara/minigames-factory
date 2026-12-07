import { Injectable, computed, effect, signal } from '@angular/core';

/**
 * Ocultar y volver a mostrar la interfaz de la partida (p. ej. durante una cinematica). Los controles de volumen no se
 * ocultan nunca.
 *
 * Cada parte que la oculta lo hace con un motivo ('island-cinematic', 'manual'...): la interfaz vuelve cuando ya no
 * queda ningun motivo. Mientras esta oculta, el body lleva la clase `ui-hidden`: cualquier elemento con la clase
 * `hideable-ui` desaparece (y los componentes pueden mirar `hidden()` para ocultar lo suyo).
 */
@Injectable({ providedIn: 'root' })
export class InterfaceVisibilityService {
  private readonly reasons = signal<ReadonlySet<string>>(new Set());
  readonly hidden = computed(() => this.reasons().size > 0);

  constructor() {
    effect(() => document.body.classList.toggle('ui-hidden', this.hidden()));
  }

  hide(reason = 'manual'): void {
    this.set(true, reason);
  }

  show(reason = 'manual'): void {
    this.set(false, reason);
  }

  toggle(reason = 'manual'): void {
    this.set(!this.reasons().has(reason), reason);
  }

  set(hidden: boolean, reason = 'manual'): void {
    const current = this.reasons();

    if (current.has(reason) === hidden) {
      return;
    }

    const next = new Set(current);

    if (hidden) {
      next.add(reason);
    } else {
      next.delete(reason);
    }

    this.reasons.set(next);
  }
}
