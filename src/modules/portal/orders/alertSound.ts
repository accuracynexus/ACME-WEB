/**
 * Alarma del aviso de pedido nuevo.
 *
 * Se sintetiza con Web Audio en vez de cargar un archivo: no hay que servir un
 * mp3 ni esperar a que descargue, y suena igual en el primer pedido del día que
 * en el número cincuenta.
 *
 * Los navegadores no dejan sonar nada hasta que la persona interactúa con la
 * página. Por eso el contexto se crea perezoso y se reanuda al primer clic;
 * mientras tanto `bloqueado` deja avisar en pantalla que hace falta activarlo.
 */

let ctx: AudioContext | null = null;

function obtenerContexto(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  return ctx;
}

/** True si el navegador todavía no nos deja sonar. */
export function sonidoBloqueado(): boolean {
  const c = obtenerContexto();
  return !c || c.state === 'suspended';
}

/** Se llama desde un clic real: es lo único que desbloquea el audio. */
export async function desbloquearSonido(): Promise<void> {
  const c = obtenerContexto();
  if (c && c.state === 'suspended') {
    try {
      await c.resume();
    } catch {
      // Si el navegador se niega, el aviso visual sigue estando.
    }
  }
}

/** Lo que dura una alarma completa, en segundos. */
const ALARMA_S = 2.4;
/** Por debajo de 1 para no distorsionar; es casi todo lo que da el parlante. */
const VOLUMEN_ALARMA = 0.9;

/**
 * Alarma de dos tonos alternados, como la de un despertador. Usa onda cuadrada y
 * tonos agudos (1,5 y 2,1 kHz) porque es donde mejor oye el oído y donde rinden
 * los parlantes chicos de laptop y celular: la campana suave anterior no se
 * escuchaba en el local.
 */
export function programarAlarma(c: BaseAudioContext, inicio: number): void {
  const paso = 0.15;
  const osc = c.createOscillator();
  const vol = c.createGain();
  osc.type = 'square';
  vol.gain.setValueAtTime(0, inicio);

  for (let i = 0; i * paso < ALARMA_S - 0.001; i += 1) {
    const t = inicio + i * paso;
    osc.frequency.setValueAtTime(i % 2 === 0 ? 1500 : 2100, t);
    // Cuatro toques y una pausa: insistente, sin ser un pitido continuo.
    const suena = i % 5 !== 4;
    vol.gain.setTargetAtTime(suena ? VOLUMEN_ALARMA : 0, t, 0.004);
  }
  vol.gain.setTargetAtTime(0, inicio + ALARMA_S, 0.004);

  osc.connect(vol).connect(c.destination);
  osc.start(inicio);
  osc.stop(inicio + ALARMA_S + 0.05);
}

let alarmaHasta = 0;

/** Si ya hay una sonando no se encima otra: dos juntas a este volumen distorsionan. */
export function sonarAlarma(): void {
  const c = obtenerContexto();
  if (!c || c.state !== 'running' || c.currentTime < alarmaHasta) return;
  alarmaHasta = c.currentTime + ALARMA_S;
  programarAlarma(c, c.currentTime);
}

/** Mensaje nuevo: tres toques cortos, para no confundirlo con un pedido. */
export function sonarMensaje(): void {
  const c = obtenerContexto();
  if (!c || c.state !== 'running') return;

  [1568, 1175, 1568].forEach((hz, i) => {
    const osc = c.createOscillator();
    const vol = c.createGain();
    const inicio = c.currentTime + i * 0.12;
    osc.type = 'triangle';
    osc.frequency.value = hz;
    vol.gain.setValueAtTime(0.0001, inicio);
    vol.gain.exponentialRampToValueAtTime(0.25, inicio + 0.015);
    vol.gain.exponentialRampToValueAtTime(0.0001, inicio + 0.11);
    osc.connect(vol).connect(c.destination);
    osc.start(inicio);
    osc.stop(inicio + 0.13);
  });
}
