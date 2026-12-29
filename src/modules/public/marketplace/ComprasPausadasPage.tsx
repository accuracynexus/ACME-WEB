import { Link } from 'react-router-dom';
import { AppRoutes } from '../../../core/constants/routes';

/** Se muestra en /pedir y /carrito mientras las compras web estan pausadas. */
export function ComprasPausadasPage() {
  return (
    <section style={{ maxWidth: 560, margin: '0 auto', padding: '80px 20px', textAlign: 'center' }}>
      <h1 style={{ fontFamily: "'Poppins', sans-serif", fontSize: '1.6rem', color: '#1a0a2e', marginBottom: 12 }}>
        Pedidos pausados temporalmente
      </h1>
      <p style={{ color: '#5b5470', lineHeight: 1.6, marginBottom: 28 }}>
        Por ahora no estamos recibiendo pedidos desde la web. Volveremos muy pronto.
      </p>
      <Link to={AppRoutes.public.home} className="btn-primary" style={{ textDecoration: 'none', display: 'inline-block' }}>
        Volver al inicio
      </Link>
    </section>
  );
}
