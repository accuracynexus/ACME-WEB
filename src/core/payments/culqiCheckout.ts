/** Carga una sola vez el script de Culqi Checkout v4 (window.Culqi). */

const CULQI_SCRIPT_ID = 'culqi-checkout-v4';
let culqiScriptPromise: Promise<void> | null = null;

export function loadCulqiScript(): Promise<void> {
  if (window.Culqi) return Promise.resolve();
  if (culqiScriptPromise) return culqiScriptPromise;

  culqiScriptPromise = new Promise<void>((resolve, reject) => {
    const existingScript = document.getElementById(CULQI_SCRIPT_ID) as HTMLScriptElement | null;
    if (existingScript) {
      existingScript.addEventListener('load', () => resolve(), { once: true });
      existingScript.addEventListener('error', () => reject(new Error('No se pudo cargar Culqi Checkout.')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.id = CULQI_SCRIPT_ID;
    script.src = 'https://checkout.culqi.com/js/v4';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      culqiScriptPromise = null;
      reject(new Error('No se pudo cargar Culqi Checkout.'));
    };
    document.body.appendChild(script);
  });

  return culqiScriptPromise;
}
