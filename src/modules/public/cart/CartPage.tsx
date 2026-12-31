import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import './CartPage.css';
import { AppRoutes } from '../../../core/constants/routes';
import {
  CourierCulqiOrderResponse,
  CourierGeocodeSearchResult,
  CourierQuoteResponse,
  courierPaymentService,
} from '../../../core/services/courierPaymentService';
import { CustomerAddressForm, CustomerAddressRecord, publicCustomerService } from '../../../core/services/publicCustomerService';
import { supabase } from '../../../integrations/supabase/client';
import type { IzipayPaymentData } from '../../../core/payments/izipay';
import { IzipayForm } from '../pay/IzipayForm';
import { GuestCheckoutCard } from './GuestCheckoutCard';
import { FACTURA_VACIA, FacturaCard, facturaCompleta, type DatosFacturaForm } from './FacturaCard';
import { useGoogleRouteMap } from './useGoogleRouteMap';
import { friendlyCheckoutError, useCartAvailability } from './useCartAvailability';
import { hayClaveDeMapas } from '../../../core/utils/googleMaps';
import { IzipaySdkForm } from '../pay/IzipaySdkForm';
import { isIzipaySdkUnknown, type IzipaySdkCheckout, type IzipaySdkResponse } from '../../../core/payments/izipaySdk';
import { MAX_CART_BRANCHES, usePublicStore } from '../store/PublicStoreContext';
import { YapePropioPanel } from './YapePropioPanel';
import { loadCulqiScript } from '../../../core/payments/culqiCheckout';
import { DemandaAviso } from './DemandaAviso';
import type { YapePropioSesion } from '../../../core/payments/yapePropio';

type DeliveryAddressMode = 'saved' | 'new';
type TipOption = 0 | 1 | 2 | 'custom';
type GeoPoint = { lat: number; lng: number };
type CoverageStatus = { status: 'inside' | 'outside' | 'unknown'; label: string; detail: string };
type LeafletApi = any;
type RouteTrace = {
  coordinates: GeoPoint[];
  distanceKm: number | null;
  durationMin: number | null;
  source: 'none' | 'road' | 'direct';
  error?: string | null;
};

declare global {
  interface Window {
    Culqi?: {
      publicKey: string;
      token?: { id: string };
      order?: { id?: string; payment_code?: string; state?: string };
      error?: { user_message?: string; merchant_message?: string };
      settings: (config: Record<string, unknown>) => void;
      options: (config: Record<string, unknown>) => void;
      open: () => void;
      close?: () => void;
    };
    culqi?: () => void;
    L?: LeafletApi;
  }
}

const LEAFLET_SCRIPT_ID = 'leaflet-map';
const LEAFLET_CSS_ID = 'leaflet-map-css';
// Se piden TODOS los metodos de pago: asi el cliente ve todo lo que la cuenta
// de Culqi tenga contratado, sin que este codigo le recorte opciones.
//
// Culqi escribe "Feature is disabled" en consola por cada metodo que la cuenta
// no tiene activado. Es solo informativo: los metodos si contratados se
// muestran igual. Quien quiera silenciar ese aviso puede recortar la lista
// desde Vercel con VITE_CULQI_PAYMENT_METHODS, pero no hace falta.
const CULQI_ALL_METHODS = ['tarjeta', 'yape', 'bancaMovil', 'agente', 'billetera', 'cuotealo'];

const CULQI_METHODS = String(
  import.meta.env.VITE_CULQI_PAYMENT_METHODS || CULQI_ALL_METHODS.join(','),
)
  .split(',')
  .map((method) => method.trim())
  .filter(Boolean);

const MIN_YAPE_CULQI = 25;

// 'culqi' abre su checkout y ahi el cliente elige el medio; 'card' es el formulario de Izipay.
type PaymentChoice = 'yape_directo' | 'culqi' | 'card';

const NOMBRE_YAPE_KEY = 'acme.nombreYape';

function leerNombreYape(): string {
  try {
    return window.localStorage.getItem(NOMBRE_YAPE_KEY) || '';
  } catch {
    return '';
  }
}

/** Yape muestra nombre y apellido del que paga; con menos no se puede reconocer. */
function nombreYapeValido(nombre: string): boolean {
  return nombre.trim().split(/\s+/).filter((parte) => parte.length >= 2).length >= 2;
}

const TIP_PRESETS = [0, 1, 2] as const; // S/0, S/1, S/2
const QUOTE_TTL_MS = 4.5 * 60 * 1000; // 4.5 min (expires_at es 5 min)
const DEFAULT_ROUTING_API_URL = 'https://router.project-osrm.org';
const ROUTING_API_URL = String(import.meta.env.VITE_ROUTING_API_URL || DEFAULT_ROUTING_API_URL).replace(/\/+$/, '');
const HUANCAVELICA_CITY_BOUNDS = {
  minLat: -13.05,
  maxLat: -12.55,
  minLng: -75.25,
  maxLng: -74.65,
};
// Area de cobertura urbana de Huancavelica: 183 vertices, ~17.5 km2.
// Generada del KML "Cobertura Acme Huancavelica" (area-cobertura-final.kml,
// oct 2026), la misma area que valida la API. Si cambia, regenerar desde el
// KML y copiar igual en ACME-CLIENT/lib/shared/utils/coverage_polygon.dart.
const HUANCAVELICA_COVERAGE_POINTS = [
  { code: 'COB_001', label: 'Cobertura 1', lat: -12.788249, lng: -75.039308 },
  { code: 'COB_002', label: 'Cobertura 2', lat: -12.786434, lng: -75.039059 },
  { code: 'COB_003', label: 'Cobertura 3', lat: -12.784797, lng: -75.037708 },
  { code: 'COB_004', label: 'Cobertura 4', lat: -12.783824, lng: -75.03732 },
  { code: 'COB_005', label: 'Cobertura 5', lat: -12.783217, lng: -75.037584 },
  { code: 'COB_006', label: 'Cobertura 6', lat: -12.782761, lng: -75.038465 },
  { code: 'COB_007', label: 'Cobertura 7', lat: -12.782255, lng: -75.038893 },
  { code: 'COB_008', label: 'Cobertura 8', lat: -12.781292, lng: -75.039088 },
  { code: 'COB_009', label: 'Cobertura 9', lat: -12.780512, lng: -75.038898 },
  { code: 'COB_010', label: 'Cobertura 10', lat: -12.7781, lng: -75.036275 },
  { code: 'COB_011', label: 'Cobertura 11', lat: -12.777602, lng: -75.035275 },
  { code: 'COB_012', label: 'Cobertura 12', lat: -12.776422, lng: -75.034381 },
  { code: 'COB_013', label: 'Cobertura 13', lat: -12.775862, lng: -75.033432 },
  { code: 'COB_014', label: 'Cobertura 14', lat: -12.775671, lng: -75.032446 },
  { code: 'COB_015', label: 'Cobertura 15', lat: -12.774916, lng: -75.031416 },
  { code: 'COB_016', label: 'Cobertura 16', lat: -12.773033, lng: -75.030886 },
  { code: 'COB_017', label: 'Cobertura 17', lat: -12.772395, lng: -75.03042 },
  { code: 'COB_018', label: 'Cobertura 18', lat: -12.772117, lng: -75.029699 },
  { code: 'COB_019', label: 'Cobertura 19', lat: -12.772142, lng: -75.027888 },
  { code: 'COB_020', label: 'Cobertura 20', lat: -12.77098, lng: -75.026124 },
  { code: 'COB_021', label: 'Cobertura 21', lat: -12.769973, lng: -75.015252 },
  { code: 'COB_022', label: 'Cobertura 22', lat: -12.769359, lng: -75.014348 },
  { code: 'COB_023', label: 'Cobertura 23', lat: -12.768771, lng: -75.012869 },
  { code: 'COB_024', label: 'Cobertura 24', lat: -12.769416, lng: -75.0107 },
  { code: 'COB_025', label: 'Cobertura 25', lat: -12.769488, lng: -75.006889 },
  { code: 'COB_026', label: 'Cobertura 26', lat: -12.76992, lng: -75.00578 },
  { code: 'COB_027', label: 'Cobertura 27', lat: -12.770702, lng: -75.004792 },
  { code: 'COB_028', label: 'Cobertura 28', lat: -12.770908, lng: -75.003581 },
  { code: 'COB_029', label: 'Cobertura 29', lat: -12.771573, lng: -75.002799 },
  { code: 'COB_030', label: 'Cobertura 30', lat: -12.771997, lng: -75.001816 },
  { code: 'COB_031', label: 'Cobertura 31', lat: -12.771895, lng: -75.001119 },
  { code: 'COB_032', label: 'Cobertura 32', lat: -12.771054, lng: -75.00009 },
  { code: 'COB_033', label: 'Cobertura 33', lat: -12.770995, lng: -74.99911 },
  { code: 'COB_034', label: 'Cobertura 34', lat: -12.7714, lng: -74.998451 },
  { code: 'COB_035', label: 'Cobertura 35', lat: -12.772902, lng: -74.997523 },
  { code: 'COB_036', label: 'Cobertura 36', lat: -12.773287, lng: -74.996908 },
  { code: 'COB_037', label: 'Cobertura 37', lat: -12.773116, lng: -74.994697 },
  { code: 'COB_038', label: 'Cobertura 38', lat: -12.773366, lng: -74.993539 },
  { code: 'COB_039', label: 'Cobertura 39', lat: -12.772549, lng: -74.992336 },
  { code: 'COB_040', label: 'Cobertura 40', lat: -12.772508, lng: -74.991247 },
  { code: 'COB_041', label: 'Cobertura 41', lat: -12.773403, lng: -74.990223 },
  { code: 'COB_042', label: 'Cobertura 42', lat: -12.775132, lng: -74.989916 },
  { code: 'COB_043', label: 'Cobertura 43', lat: -12.77646, lng: -74.98924 },
  { code: 'COB_044', label: 'Cobertura 44', lat: -12.776854, lng: -74.986805 },
  { code: 'COB_045', label: 'Cobertura 45', lat: -12.777679, lng: -74.984836 },
  { code: 'COB_046', label: 'Cobertura 46', lat: -12.77771, lng: -74.983139 },
  { code: 'COB_047', label: 'Cobertura 47', lat: -12.778848, lng: -74.980964 },
  { code: 'COB_048', label: 'Cobertura 48', lat: -12.780801, lng: -74.978295 },
  { code: 'COB_049', label: 'Cobertura 49', lat: -12.781303, lng: -74.976782 },
  { code: 'COB_050', label: 'Cobertura 50', lat: -12.780969, lng: -74.975543 },
  { code: 'COB_051', label: 'Cobertura 51', lat: -12.780166, lng: -74.974585 },
  { code: 'COB_052', label: 'Cobertura 52', lat: -12.779173, lng: -74.974027 },
  { code: 'COB_053', label: 'Cobertura 53', lat: -12.778614, lng: -74.973367 },
  { code: 'COB_054', label: 'Cobertura 54', lat: -12.777518, lng: -74.970716 },
  { code: 'COB_055', label: 'Cobertura 55', lat: -12.777488, lng: -74.969344 },
  { code: 'COB_056', label: 'Cobertura 56', lat: -12.776579, lng: -74.967989 },
  { code: 'COB_057', label: 'Cobertura 57', lat: -12.77644, lng: -74.967129 },
  { code: 'COB_058', label: 'Cobertura 58', lat: -12.77567, lng: -74.9653 },
  { code: 'COB_059', label: 'Cobertura 59', lat: -12.775059, lng: -74.964885 },
  { code: 'COB_060', label: 'Cobertura 60', lat: -12.772709, lng: -74.964698 },
  { code: 'COB_061', label: 'Cobertura 61', lat: -12.771542, lng: -74.964392 },
  { code: 'COB_062', label: 'Cobertura 62', lat: -12.770989, lng: -74.963894 },
  { code: 'COB_063', label: 'Cobertura 63', lat: -12.770639, lng: -74.962756 },
  { code: 'COB_064', label: 'Cobertura 64', lat: -12.770642, lng: -74.960956 },
  { code: 'COB_065', label: 'Cobertura 65', lat: -12.771307, lng: -74.960057 },
  { code: 'COB_066', label: 'Cobertura 66', lat: -12.772505, lng: -74.959882 },
  { code: 'COB_067', label: 'Cobertura 67', lat: -12.773562, lng: -74.960121 },
  { code: 'COB_068', label: 'Cobertura 68', lat: -12.775421, lng: -74.959871 },
  { code: 'COB_069', label: 'Cobertura 69', lat: -12.775992, lng: -74.959489 },
  { code: 'COB_070', label: 'Cobertura 70', lat: -12.77623, lng: -74.958941 },
  { code: 'COB_071', label: 'Cobertura 71', lat: -12.776273, lng: -74.95722 },
  { code: 'COB_072', label: 'Cobertura 72', lat: -12.776976, lng: -74.956443 },
  { code: 'COB_073', label: 'Cobertura 73', lat: -12.777469, lng: -74.955038 },
  { code: 'COB_074', label: 'Cobertura 74', lat: -12.778728, lng: -74.95425 },
  { code: 'COB_075', label: 'Cobertura 75', lat: -12.778937, lng: -74.9521 },
  { code: 'COB_076', label: 'Cobertura 76', lat: -12.779426, lng: -74.951483 },
  { code: 'COB_077', label: 'Cobertura 77', lat: -12.780169, lng: -74.951007 },
  { code: 'COB_078', label: 'Cobertura 78', lat: -12.780823, lng: -74.949988 },
  { code: 'COB_079', label: 'Cobertura 79', lat: -12.780228, lng: -74.948136 },
  { code: 'COB_080', label: 'Cobertura 80', lat: -12.780691, lng: -74.946676 },
  { code: 'COB_081', label: 'Cobertura 81', lat: -12.779881, lng: -74.945428 },
  { code: 'COB_082', label: 'Cobertura 82', lat: -12.779686, lng: -74.944656 },
  { code: 'COB_083', label: 'Cobertura 83', lat: -12.781127, lng: -74.9414 },
  { code: 'COB_084', label: 'Cobertura 84', lat: -12.78097, lng: -74.940482 },
  { code: 'COB_085', label: 'Cobertura 85', lat: -12.779954, lng: -74.94 },
  { code: 'COB_086', label: 'Cobertura 86', lat: -12.772006, lng: -74.939991 },
  { code: 'COB_087', label: 'Cobertura 87', lat: -12.769911, lng: -74.931124 },
  { code: 'COB_088', label: 'Cobertura 88', lat: -12.770075, lng: -74.930078 },
  { code: 'COB_089', label: 'Cobertura 89', lat: -12.77069, lng: -74.929107 },
  { code: 'COB_090', label: 'Cobertura 90', lat: -12.772128, lng: -74.928174 },
  { code: 'COB_091', label: 'Cobertura 91', lat: -12.773129, lng: -74.927991 },
  { code: 'COB_092', label: 'Cobertura 92', lat: -12.774436, lng: -74.928316 },
  { code: 'COB_093', label: 'Cobertura 93', lat: -12.79783, lng: -74.939967 },
  { code: 'COB_094', label: 'Cobertura 94', lat: -12.798556, lng: -74.939997 },
  { code: 'COB_095', label: 'Cobertura 95', lat: -12.799605, lng: -74.939324 },
  { code: 'COB_096', label: 'Cobertura 96', lat: -12.800553, lng: -74.939434 },
  { code: 'COB_097', label: 'Cobertura 97', lat: -12.801313, lng: -74.940131 },
  { code: 'COB_098', label: 'Cobertura 98', lat: -12.802439, lng: -74.942976 },
  { code: 'COB_099', label: 'Cobertura 99', lat: -12.80238, lng: -74.944155 },
  { code: 'COB_100', label: 'Cobertura 100', lat: -12.801728, lng: -74.944965 },
  { code: 'COB_101', label: 'Cobertura 101', lat: -12.8008, lng: -74.945304 },
  { code: 'COB_102', label: 'Cobertura 102', lat: -12.79856, lng: -74.945209 },
  { code: 'COB_103', label: 'Cobertura 103', lat: -12.796829, lng: -74.946189 },
  { code: 'COB_104', label: 'Cobertura 104', lat: -12.795685, lng: -74.946464 },
  { code: 'COB_105', label: 'Cobertura 105', lat: -12.794339, lng: -74.947794 },
  { code: 'COB_106', label: 'Cobertura 106', lat: -12.792937, lng: -74.948492 },
  { code: 'COB_107', label: 'Cobertura 107', lat: -12.791795, lng: -74.950085 },
  { code: 'COB_108', label: 'Cobertura 108', lat: -12.790596, lng: -74.950563 },
  { code: 'COB_109', label: 'Cobertura 109', lat: -12.789597, lng: -74.951461 },
  { code: 'COB_110', label: 'Cobertura 110', lat: -12.789111, lng: -74.952819 },
  { code: 'COB_111', label: 'Cobertura 111', lat: -12.787902, lng: -74.9539 },
  { code: 'COB_112', label: 'Cobertura 112', lat: -12.787587, lng: -74.954451 },
  { code: 'COB_113', label: 'Cobertura 113', lat: -12.787508, lng: -74.954968 },
  { code: 'COB_114', label: 'Cobertura 114', lat: -12.787844, lng: -74.955567 },
  { code: 'COB_115', label: 'Cobertura 115', lat: -12.790091, lng: -74.956056 },
  { code: 'COB_116', label: 'Cobertura 116', lat: -12.790801, lng: -74.956594 },
  { code: 'COB_117', label: 'Cobertura 117', lat: -12.791106, lng: -74.957261 },
  { code: 'COB_118', label: 'Cobertura 118', lat: -12.79114, lng: -74.958034 },
  { code: 'COB_119', label: 'Cobertura 119', lat: -12.79087, lng: -74.958842 },
  { code: 'COB_120', label: 'Cobertura 120', lat: -12.790954, lng: -74.960182 },
  { code: 'COB_121', label: 'Cobertura 121', lat: -12.790547, lng: -74.961191 },
  { code: 'COB_122', label: 'Cobertura 122', lat: -12.790509, lng: -74.962479 },
  { code: 'COB_123', label: 'Cobertura 123', lat: -12.790188, lng: -74.963064 },
  { code: 'COB_124', label: 'Cobertura 124', lat: -12.789342, lng: -74.963759 },
  { code: 'COB_125', label: 'Cobertura 125', lat: -12.789229, lng: -74.964323 },
  { code: 'COB_126', label: 'Cobertura 126', lat: -12.789429, lng: -74.965362 },
  { code: 'COB_127', label: 'Cobertura 127', lat: -12.790777, lng: -74.966432 },
  { code: 'COB_128', label: 'Cobertura 128', lat: -12.791841, lng: -74.968435 },
  { code: 'COB_129', label: 'Cobertura 129', lat: -12.791871, lng: -74.969574 },
  { code: 'COB_130', label: 'Cobertura 130', lat: -12.791377, lng: -74.971035 },
  { code: 'COB_131', label: 'Cobertura 131', lat: -12.79173, lng: -74.973051 },
  { code: 'COB_132', label: 'Cobertura 132', lat: -12.791932, lng: -74.977195 },
  { code: 'COB_133', label: 'Cobertura 133', lat: -12.792445, lng: -74.9781 },
  { code: 'COB_134', label: 'Cobertura 134', lat: -12.793442, lng: -74.97905 },
  { code: 'COB_135', label: 'Cobertura 135', lat: -12.793876, lng: -74.982309 },
  { code: 'COB_136', label: 'Cobertura 136', lat: -12.793536, lng: -74.982976 },
  { code: 'COB_137', label: 'Cobertura 137', lat: -12.792822, lng: -74.983382 },
  { code: 'COB_138', label: 'Cobertura 138', lat: -12.791976, lng: -74.983345 },
  { code: 'COB_139', label: 'Cobertura 139', lat: -12.791072, lng: -74.982886 },
  { code: 'COB_140', label: 'Cobertura 140', lat: -12.790277, lng: -74.983081 },
  { code: 'COB_141', label: 'Cobertura 141', lat: -12.789084, lng: -74.984863 },
  { code: 'COB_142', label: 'Cobertura 142', lat: -12.788763, lng: -74.985876 },
  { code: 'COB_143', label: 'Cobertura 143', lat: -12.788648, lng: -74.987704 },
  { code: 'COB_144', label: 'Cobertura 144', lat: -12.789502, lng: -74.989227 },
  { code: 'COB_145', label: 'Cobertura 145', lat: -12.790384, lng: -74.989877 },
  { code: 'COB_146', label: 'Cobertura 146', lat: -12.790687, lng: -74.990479 },
  { code: 'COB_147', label: 'Cobertura 147', lat: -12.790508, lng: -74.991703 },
  { code: 'COB_148', label: 'Cobertura 148', lat: -12.789331, lng: -74.992568 },
  { code: 'COB_149', label: 'Cobertura 149', lat: -12.789085, lng: -74.993324 },
  { code: 'COB_150', label: 'Cobertura 150', lat: -12.789371, lng: -74.993946 },
  { code: 'COB_151', label: 'Cobertura 151', lat: -12.790306, lng: -74.994476 },
  { code: 'COB_152', label: 'Cobertura 152', lat: -12.790725, lng: -74.994975 },
  { code: 'COB_153', label: 'Cobertura 153', lat: -12.790865, lng: -74.99571 },
  { code: 'COB_154', label: 'Cobertura 154', lat: -12.79064, lng: -74.996371 },
  { code: 'COB_155', label: 'Cobertura 155', lat: -12.789706, lng: -74.997377 },
  { code: 'COB_156', label: 'Cobertura 156', lat: -12.788228, lng: -74.997706 },
  { code: 'COB_157', label: 'Cobertura 157', lat: -12.786519, lng: -74.999278 },
  { code: 'COB_158', label: 'Cobertura 158', lat: -12.785353, lng: -74.999458 },
  { code: 'COB_159', label: 'Cobertura 159', lat: -12.783871, lng: -74.999302 },
  { code: 'COB_160', label: 'Cobertura 160', lat: -12.781873, lng: -75.000695 },
  { code: 'COB_161', label: 'Cobertura 161', lat: -12.781071, lng: -75.000722 },
  { code: 'COB_162', label: 'Cobertura 162', lat: -12.780282, lng: -75.000441 },
  { code: 'COB_163', label: 'Cobertura 163', lat: -12.779605, lng: -75.000669 },
  { code: 'COB_164', label: 'Cobertura 164', lat: -12.779152, lng: -75.001506 },
  { code: 'COB_165', label: 'Cobertura 165', lat: -12.778115, lng: -75.005585 },
  { code: 'COB_166', label: 'Cobertura 166', lat: -12.776919, lng: -75.009044 },
  { code: 'COB_167', label: 'Cobertura 167', lat: -12.777009, lng: -75.010907 },
  { code: 'COB_168', label: 'Cobertura 168', lat: -12.777286, lng: -75.01158 },
  { code: 'COB_169', label: 'Cobertura 169', lat: -12.77788, lng: -75.011953 },
  { code: 'COB_170', label: 'Cobertura 170', lat: -12.779484, lng: -75.012007 },
  { code: 'COB_171', label: 'Cobertura 171', lat: -12.777684, lng: -75.01539 },
  { code: 'COB_172', label: 'Cobertura 172', lat: -12.776644, lng: -75.020854 },
  { code: 'COB_173', label: 'Cobertura 173', lat: -12.77687, lng: -75.022114 },
  { code: 'COB_174', label: 'Cobertura 174', lat: -12.778054, lng: -75.022894 },
  { code: 'COB_175', label: 'Cobertura 175', lat: -12.779312, lng: -75.024419 },
  { code: 'COB_176', label: 'Cobertura 176', lat: -12.793115, lng: -75.036252 },
  { code: 'COB_177', label: 'Cobertura 177', lat: -12.793568, lng: -75.036899 },
  { code: 'COB_178', label: 'Cobertura 178', lat: -12.793845, lng: -75.037824 },
  { code: 'COB_179', label: 'Cobertura 179', lat: -12.79354, lng: -75.039457 },
  { code: 'COB_180', label: 'Cobertura 180', lat: -12.79285, lng: -75.040292 },
  { code: 'COB_181', label: 'Cobertura 181', lat: -12.791972, lng: -75.040762 },
  { code: 'COB_182', label: 'Cobertura 182', lat: -12.7909, lng: -75.040876 },
  { code: 'COB_183', label: 'Cobertura 183', lat: -12.789903, lng: -75.040562 },
] as const;
const HUANCAVELICA_PLAZA: GeoPoint = { lat: -12.7866, lng: -74.9757 };

const HUANCAVELICA_COVERAGE_POLYGON: GeoPoint[] = HUANCAVELICA_COVERAGE_POINTS.map((point) => ({
  lat: point.lat,
  lng: point.lng,
}));
let leafletScriptPromise: Promise<void> | null = null;

function formatMoney(value: number, currency = 'PEN') {
  return new Intl.NumberFormat('es-PE', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
  }).format(value);
}

function loadLeafletScript() {
  if (window.L) return Promise.resolve();
  if (leafletScriptPromise) return leafletScriptPromise;

  leafletScriptPromise = new Promise<void>((resolve, reject) => {
    if (!document.getElementById(LEAFLET_CSS_ID)) {
      const link = document.createElement('link');
      link.id = LEAFLET_CSS_ID;
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }

    const existingScript = document.getElementById(LEAFLET_SCRIPT_ID) as HTMLScriptElement | null;
    if (existingScript) {
      existingScript.addEventListener('load', () => resolve(), { once: true });
      existingScript.addEventListener('error', () => reject(new Error('No se pudo cargar el mapa.')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.id = LEAFLET_SCRIPT_ID;
    script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      leafletScriptPromise = null;
      reject(new Error('No se pudo cargar el mapa.'));
    };
    document.body.appendChild(script);
  });

  return leafletScriptPromise;
}

function calculateDistanceKm(origin: GeoPoint, destination: GeoPoint) {
  const earthRadiusKm = 6371;
  const toRadians = (value: number) => (value * Math.PI) / 180;
  const dLat = toRadians(destination.lat - origin.lat);
  const dLng = toRadians(destination.lng - origin.lng);
  const lat1 = toRadians(origin.lat);
  const lat2 = toRadians(destination.lat);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function normalizeCoordinate(value: unknown) {
  // Number(null) es 0 y Number('') tambien, y ambos pasan Number.isFinite.
  // Una sucursal sin coordenadas quedaba entonces en (0, 0), la isla nula
  // del Golfo de Guinea, y el pedido se cotizaba a 8000 km del cliente.
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatCoordinate(point: GeoPoint) {
  return `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;
}

function isOperationalPoint(point: GeoPoint) {
  return (
    Math.abs(point.lat) > 0.01 &&
    Math.abs(point.lng) > 0.01 &&
    point.lat >= HUANCAVELICA_CITY_BOUNDS.minLat &&
    point.lat <= HUANCAVELICA_CITY_BOUNDS.maxLat &&
    point.lng >= HUANCAVELICA_CITY_BOUNDS.minLng &&
    point.lng <= HUANCAVELICA_CITY_BOUNDS.maxLng
  );
}

function isPointInsidePolygon(point: GeoPoint, polygon: GeoPoint[]) {
  if (polygon.length < 3) return false;
  let inside = false;
  let previous = polygon[polygon.length - 1] as GeoPoint;

  for (const current of polygon) {
    const px = point.lng;
    const py = point.lat;
    const ax = current.lng;
    const ay = current.lat;
    const bx = previous.lng;
    const by = previous.lat;
    const cross = (py - ay) * (bx - ax) - (px - ax) * (by - ay);
    const dot = (px - ax) * (bx - ax) + (py - ay) * (by - ay);
    const squaredLen = (bx - ax) ** 2 + (by - ay) ** 2;
    if (Math.abs(cross) <= 1e-10 && dot >= 0 && dot <= squaredLen + 1e-10) {
      return true;
    }

    const intersects = (ay > py) !== (by > py);
    if (intersects) {
      const xIntersection = ((bx - ax) * (py - ay)) / (by - ay) + ax;
      if (px < xIntersection) inside = !inside;
    }
    previous = current;
  }

  return inside;
}

function getCoverageStatus(point: GeoPoint | null): CoverageStatus | null {
  if (!point) return null;
  const inside = isPointInsidePolygon(point, HUANCAVELICA_COVERAGE_POLYGON);
  return inside
    ? {
        status: 'inside',
        label: 'Dentro de cobertura urbana',
        detail: 'Aplica tarifa urbana por zona A/B/C segun distancia, subida y servicio.',
      }
    : {
        status: 'outside',
        label: 'Fuera de cobertura urbana',
        detail: 'No se bloquea la compra; se cotiza como Zona D por kilometraje.',
      };
}

function pointFromAddress(address: CustomerAddressForm | CustomerAddressRecord | null | undefined): GeoPoint | null {
  const lat = normalizeCoordinate(address?.lat);
  const lng = normalizeCoordinate(address?.lng);
  if (lat === null || lng === null) return null;
  const point = { lat, lng };
  return isOperationalPoint(point) ? point : null;
}

function isOperationalSavedAddress(address: CustomerAddressRecord) {
  const text = [address.line1, address.district, address.city, address.region, address.country].join(' ').toLowerCase();
  if (text.includes('huancayo')) return false;
  return text.includes('huancavelica') || Boolean(pointFromAddress(address));
}

function formatAddressLabel(address: CustomerAddressRecord) {
  const partes: string[] = [];
  for (const parte of [address.line1, address.district, address.city]) {
    if (parte && !partes.some((p) => p.toLowerCase().includes(parte.toLowerCase()))) {
      partes.push(parte);
    }
  }
  return partes.join(', ') || 'Dirección registrada';
}

function formatAddressUsage(address: CustomerAddressRecord) {
  const count = Number(address.delivery_use_count ?? 0);
  if (!Number.isFinite(count) || count <= 0) return 'sin envíos';
  return count === 1 ? '1 envío' : `${count} envíos`;
}

function formatAddressOption(address: CustomerAddressRecord) {
  return `${address.label || 'Dirección'} - ${formatAddressLabel(address)} (${formatAddressUsage(address)})`;
}

async function fetchRoadRoute(origin: GeoPoint, destination: GeoPoint, signal?: AbortSignal): Promise<RouteTrace> {
  const url = new URL(
    `${ROUTING_API_URL}/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}`
  );
  url.searchParams.set('overview', 'full');
  url.searchParams.set('geometries', 'geojson');
  url.searchParams.set('steps', 'false');

  const response = await fetch(url.toString(), { signal });
  if (!response.ok) {
    throw new Error(`Router devolvio HTTP ${response.status}`);
  }

  const data = await response.json();
  const route = data?.routes?.[0];
  const rawCoordinates = route?.geometry?.coordinates;
  if (data?.code !== 'Ok' || !route || !Array.isArray(rawCoordinates) || rawCoordinates.length === 0) {
    throw new Error('El router no encontro una ruta vial.');
  }

  return {
    coordinates: rawCoordinates.map((item: [number, number]) => ({ lng: Number(item[0]), lat: Number(item[1]) })),
    distanceKm: Number.isFinite(Number(route.distance)) ? roundTo(Number(route.distance) / 1000, 2) : null,
    durationMin: Number.isFinite(Number(route.duration)) ? Math.max(1, Math.round(Number(route.duration) / 60)) : null,
    source: 'road',
    error: null,
  };
}

function roundTo(value: number, decimals: number) {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

// Pin tipo mapa con un glifo adentro: cubiertos para el local, persona para
// el punto de entrega. Antes eran dos circulos con las letras O y D, que no
// decian cual era cual sin leer la leyenda.
function routeIconSvg(color: string, glyph: string) {
  return `<svg width="34" height="44" viewBox="0 0 36 46" xmlns="http://www.w3.org/2000/svg">
      <path d="M18 0C8.06 0 0 8.06 0 18c0 13.5 18 28 18 28s18-14.5 18-28c0-9.94-8.06-18-18-18z" fill="${color}"/>
      <path d="M18 1.6C8.94 1.6 1.6 8.94 1.6 18c0 12.2 16.4 25.6 16.4 25.6S34.4 30.2 34.4 18c0-9.06-7.34-16.4-16.4-16.4z"
            fill="none" stroke="rgba(0,0,0,0.18)" stroke-width="1.4"/>
      <circle cx="18" cy="18" r="11" fill="#fff"/>
      <g stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" fill="none">${glyph}</g>
    </svg>`;
}

function createRouteIcon(color: string, glyph: string) {
  const L = window.L;
  if (!L) return undefined;

  return L.divIcon({
    className: '',
    html: routeIconSvg(color, glyph),
    iconSize: [34, 44],
    iconAnchor: [17, 44],
  });
}

/** El mismo pin como imagen, para los marcadores de Google Maps. */
function routeIconDataUrl(color: string, glyph: string) {
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(routeIconSvg(color, glyph))}`;
}

// Cubiertos: tenedor de tres puntas y cuchillo.
const GLYPH_RESTAURANT = `
  <path d="M14 12v6.2a1.6 1.6 0 0 0 3.2 0V12"/>
  <path d="M15.6 12v11.8"/>
  <path d="M22.4 12c-1.5 0-2.4 1.5-2.4 3.4s.9 3 2.4 3"/>
  <path d="M22.4 12v11.8"/>`;

// Persona: cabeza y hombros.
const GLYPH_CUSTOMER = `
  <circle cx="18" cy="15" r="3.1"/>
  <path d="M12.4 24.2a5.6 5.6 0 0 1 11.2 0"/>`;

const ORIGIN_ICON_URL = routeIconDataUrl('#ea4335', GLYPH_RESTAURANT);
const DESTINATION_ICON_URL = routeIconDataUrl('#4d148c', GLYPH_CUSTOMER);

// El mapa del carrito es Google Maps (calles y puntos mas exactos). Leaflet +
// OpenStreetMap queda solo de respaldo si un entorno no tiene
// VITE_GOOGLE_MAPS_API_KEY (por ejemplo un clon local sin .env).
const USE_GOOGLE_MAPS = hayClaveDeMapas;

type IconProps = { size?: number };
const svgBase = (size: number) => ({
  width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
  stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
});

const UserIcon = ({ size = 24 }: IconProps) => (
  <svg {...svgBase(size)}>
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </svg>
);

const BagIcon = ({ size = 20 }: IconProps) => (
  <svg {...svgBase(size)}>
    <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
    <line x1="3" y1="6" x2="21" y2="6" /><path d="M16 10a4 4 0 0 1-8 0" />
  </svg>
);
const ArrowLeftIcon = ({ size = 18 }: IconProps) => (
  <svg {...svgBase(size)}><line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" /></svg>
);
const MinusIcon = ({ size = 16 }: IconProps) => (
  <svg {...svgBase(size)}><line x1="5" y1="12" x2="19" y2="12" /></svg>
);
const PlusIcon = ({ size = 16 }: IconProps) => (
  <svg {...svgBase(size)}><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
);
const TrashIcon = ({ size = 15 }: IconProps) => (
  <svg {...svgBase(size)}>
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </svg>
);
const TruckIcon = ({ size = 18 }: IconProps) => (
  <svg {...svgBase(size)}>
    <rect x="1" y="3" width="15" height="13" rx="1" /><path d="M16 8h4l3 5v3h-7V8z" />
    <circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" />
  </svg>
);
const StoreIcon = ({ size = 18 }: IconProps) => (
  <svg {...svgBase(size)}>
    <path d="M3 9 4 3h16l1 6" /><path d="M4 9v11a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9" />
    <path d="M3 9a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0" /><path d="M9 21v-6h6v6" />
  </svg>
);
const PhoneIcon = ({ size = 16 }: IconProps) => (
  <svg {...svgBase(size)}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92Z" /></svg>
);
const MapPinIcon = ({ size = 16 }: IconProps) => (
  <svg {...svgBase(size)}><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></svg>
);
const PencilIcon = ({ size = 16 }: IconProps) => (
  <svg {...svgBase(size)}><path d="M17 3a2.83 2.83 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /></svg>
);
const ReceiptIcon = ({ size = 20 }: IconProps) => (
  <svg {...svgBase(size)}>
    <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1V2l-2 1-2-1-2 1-2-1-2 1-2-1Z" />
    <line x1="8" y1="7" x2="16" y2="7" /><line x1="8" y1="11" x2="16" y2="11" /><line x1="8" y1="15" x2="13" y2="15" />
  </svg>
);
const ImageIcon = ({ size = 26 }: IconProps) => (
  <svg {...svgBase(size)}>
    <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-5-5L5 21" />
  </svg>
);
const ShieldIcon = ({ size = 15 }: IconProps) => (
  <svg {...svgBase(size)}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>
);
const LockIcon = ({ size = 18 }: IconProps) => (
  <svg {...svgBase(size)}><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
);
const ZapIcon = ({ size = 15 }: IconProps) => (
  <svg {...svgBase(size)}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" /></svg>
);

const SpinnerIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
    style={{ animation: 'spin 0.8s linear infinite', display: 'inline-block', verticalAlign: 'middle', marginRight: '6px' }}>
    <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
  </svg>
);

function createEmptyAddress(): CustomerAddressForm {
  return {
    label: 'Casa',
    is_default: true,
    line1: '',
    line2: '',
    reference: '',
    district: '',
    city: 'Huancavelica',
    region: 'Huancavelica',
    country: 'Peru',
    lat: null,
    lng: null,
  };
}

// ─── Línea del resumen ─────────────────────────────────────────────────────────
function SummaryRow({ label, value, highlight, muted, small }: {
  label: string;
  value: string;
  highlight?: boolean;
  muted?: boolean;
  small?: boolean;
}) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
      <span style={{ color: muted ? 'var(--acme-text-muted)' : undefined, fontSize: small ? '13px' : undefined }}>{label}</span>
      <strong style={{ color: highlight ? 'var(--acme-purple)' : undefined, fontSize: highlight ? '1.1rem' : small ? '13px' : undefined }}>
        {value}
      </strong>
    </div>
  );
}

function SummaryNote({ children }: { children: ReactNode }) {
  return (
    <div style={{ fontSize: '12px', color: 'var(--acme-text-muted)', lineHeight: 1.4, marginTop: '-8px' }}>{children}</div>
  );
}

function DeliveryRouteMap({
  origin,
  originLabel,
  destination,
  routeTrace,
  routeLoading,
  reverseLoading,
  locationLoading,
  onUseCurrentLocation,
  onDestinationChange,
  interactive,
}: {
  origin: GeoPoint | null;
  originLabel: string;
  destination: GeoPoint | null;
  routeTrace: RouteTrace;
  routeLoading: boolean;
  reverseLoading: boolean;
  locationLoading: boolean;
  onUseCurrentLocation: () => void;
  onDestinationChange: (point: GeoPoint) => void;
  /** Solo al elegir otra ubicacion se puede mover el punto de entrega.
   *  Con una direccion ya registrada el mapa es de lectura. */
  interactive: boolean;
}) {
  const mapElementRef = useRef<HTMLDivElement | null>(null);
  const leafletMapRef = useRef<LeafletApi | null>(null);
  const originMarkerRef = useRef<LeafletApi | null>(null);
  const destinationMarkerRef = useRef<LeafletApi | null>(null);
  const routeLineRef = useRef<LeafletApi | null>(null);
  const coveragePolygonRef = useRef<LeafletApi | null>(null);
  const hasAutoFittedMapRef = useRef(false);
  const fittedOriginKeyRef = useRef('');
  const onDestinationChangeRef = useRef(onDestinationChange);
  const interactiveRef = useRef(interactive);
  const [mapError, setMapError] = useState<string | null>(null);
  const coverageStatus = getCoverageStatus(destination);

  const googleMap = useGoogleRouteMap({
    enabled: USE_GOOGLE_MAPS,
    mapElementRef,
    coverage: HUANCAVELICA_COVERAGE_POLYGON,
    origin,
    originLabel,
    destination,
    route: routeTrace.coordinates,
    routeSource: routeTrace.source,
    interactive,
    onDestinationChange,
    originIconUrl: ORIGIN_ICON_URL,
    destinationIconUrl: DESTINATION_ICON_URL,
    fallbackCenter: HUANCAVELICA_PLAZA,
  });
  const shownMapError = USE_GOOGLE_MAPS ? googleMap.error : mapError;

  useEffect(() => {
    onDestinationChangeRef.current = onDestinationChange;
  }, [onDestinationChange]);

  useEffect(() => {
    interactiveRef.current = interactive;
    const marker = destinationMarkerRef.current;
    if (!marker?.dragging) return;
    if (interactive) marker.dragging.enable();
    else marker.dragging.disable();
  }, [interactive]);

  const syncMap = useCallback(() => {
    const L = window.L;
    const map = leafletMapRef.current;
    if (!L || !map) return;

    // Sin punto del local el mapa igual se dibuja: el cliente necesita
    // marcar su entrega, que no depende de donde este la tienda.
    const originLatLng: [number, number] | null = origin ? [origin.lat, origin.lng] : null;
    const originKey = origin ? `${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}` : 'sin-origen';
    if (fittedOriginKeyRef.current !== originKey) {
      fittedOriginKeyRef.current = originKey;
      hasAutoFittedMapRef.current = false;
    }

    const coverageLatLngs: [number, number][] = HUANCAVELICA_COVERAGE_POLYGON.map((point) => [point.lat, point.lng]);
    const routeLatLngs: [number, number][] =
      routeTrace.coordinates.length > 1
        ? routeTrace.coordinates.map((point) => [point.lat, point.lng])
        : destination && originLatLng
          ? [originLatLng, [destination.lat, destination.lng]]
          : [];

    if (!coveragePolygonRef.current) {
      coveragePolygonRef.current = L.polygon(coverageLatLngs, {
        color: '#4d148c',
        fillColor: '#4d148c',
        fillOpacity: 0.07,
        weight: 1,
        opacity: 0.45,
        interactive: false,
        bubblingMouseEvents: false,
      }).addTo(map);
    } else {
      coveragePolygonRef.current.setLatLngs(coverageLatLngs);
    }

    if (!originLatLng) {
      originMarkerRef.current?.remove();
      originMarkerRef.current = null;
    } else {
      if (!originMarkerRef.current) {
        originMarkerRef.current = L.marker(originLatLng, {
          icon: createRouteIcon('#ea4335', GLYPH_RESTAURANT),
          interactive: false,
        }).addTo(map);
      } else {
        originMarkerRef.current.setLatLng(originLatLng);
      }
      originMarkerRef.current.bindTooltip(originLabel || 'Tienda', {
        direction: 'top',
        offset: [0, -12],
        opacity: 0.95,
      });
    }

    if (!destination) {
      destinationMarkerRef.current?.remove();
      destinationMarkerRef.current = null;
      routeLineRef.current?.remove();
      routeLineRef.current = null;
      if (!hasAutoFittedMapRef.current) {
        // El area es larga de este a oeste: verla entera la deja muy lejos en
        // el celular. Se abre centrada en el local (o la plaza) a zoom 14, que en celular
        // muestra la ciudad y en computadora casi toda el area.
        const focus: [number, number] = originLatLng ?? [HUANCAVELICA_PLAZA.lat, HUANCAVELICA_PLAZA.lng];
        map.setView(focus, 14, { animate: false });
        hasAutoFittedMapRef.current = true;
      }
      return;
    }

    const destinationLatLng: [number, number] = [destination.lat, destination.lng];
    if (!destinationMarkerRef.current) {
      const marker = L.marker(destinationLatLng, {
        draggable: interactiveRef.current,
        autoPan: true,
        riseOnHover: true,
        zIndexOffset: 1000,
        icon: createRouteIcon('#4d148c', GLYPH_CUSTOMER),
      }).addTo(map);
      marker.on('dragend', () => {
        const next = marker.getLatLng();
        onDestinationChangeRef.current({ lat: next.lat, lng: next.lng });
      });
      destinationMarkerRef.current = marker;
    } else {
      destinationMarkerRef.current.setLatLng(destinationLatLng);
    }
    destinationMarkerRef.current.bindTooltip('Destino', {
      direction: 'top',
      offset: [0, -12],
      opacity: 0.95,
    });

    if (!routeLineRef.current) {
      routeLineRef.current = L.polyline(routeLatLngs, {
        color: routeTrace.source === 'road' ? '#4d148c' : '#f59e0b',
        weight: routeTrace.source === 'road' ? 6 : 4,
        opacity: routeTrace.source === 'road' ? 0.9 : 0.72,
        dashArray: routeTrace.source === 'road' ? undefined : '10 8',
      }).addTo(map);
    } else {
      routeLineRef.current.setLatLngs(routeLatLngs);
      routeLineRef.current.setStyle({
        color: routeTrace.source === 'road' ? '#4d148c' : '#f59e0b',
        weight: routeTrace.source === 'road' ? 6 : 4,
        opacity: routeTrace.source === 'road' ? 0.9 : 0.72,
        dashArray: routeTrace.source === 'road' ? undefined : '10 8',
      });
    }

    if (!hasAutoFittedMapRef.current) {
      const bounds = L.latLngBounds([...coverageLatLngs, ...(routeLatLngs.length > 0 ? routeLatLngs : originLatLng ? [originLatLng, destinationLatLng] : [destinationLatLng])]).pad(0.22);
      map.fitBounds(bounds, { maxZoom: 16, animate: false });
      hasAutoFittedMapRef.current = true;
    }
  }, [destination, origin?.lat, origin?.lng, originLabel, routeTrace.coordinates, routeTrace.source]);

  useEffect(() => {
    if (USE_GOOGLE_MAPS) return;
    let cancelled = false;

    void loadLeafletScript()
      .then(() => {
        if (cancelled || !mapElementRef.current || !window.L) return;

        const L = window.L;
        if (!leafletMapRef.current) {
          const map = L.map(mapElementRef.current, {
            zoomControl: false,
            scrollWheelZoom: true,
          }).setView(origin ? [origin.lat, origin.lng] : [HUANCAVELICA_PLAZA.lat, HUANCAVELICA_PLAZA.lng], 14);

          // Se conserva el credito de OpenStreetMap, que su licencia exige, y
          // se quita el prefijo "Leaflet | " que agrega la libreria.
          map.attributionControl?.setPrefix(false);

          // OpenStreetMap: libre y sin API key. CARTO se dejo de usar porque
          // ahora exige clave y estampa "API KEY REQUIRED" sobre los tiles.
          L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            detectRetina: true,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
          }).addTo(map);
          L.control.zoom({ position: 'bottomright' }).addTo(map);
          map.on('click', (event: LeafletApi) => {
            if (!interactiveRef.current) return;
            onDestinationChangeRef.current({
              lat: event.latlng.lat,
              lng: event.latlng.lng,
            });
          });
          leafletMapRef.current = map;
        }

        leafletMapRef.current.invalidateSize();
        syncMap();
      })
      .catch((err) => {
        if (!cancelled) {
          setMapError(err instanceof Error ? err.message : 'No se pudo cargar el mapa.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [origin?.lat, origin?.lng, syncMap]);

  useEffect(() => {
    return () => {
      leafletMapRef.current?.remove();
      leafletMapRef.current = null;
    };
  }, []);

  return (
    <div style={{ display: 'grid', gap: '10px' }}>
      <div style={{ position: 'relative' }}>
        <div
          ref={mapElementRef}
          className="cart-map"
          style={{
            width: '100%',
            minHeight: '380px',
            borderRadius: '20px',
            overflow: 'hidden',
            background: '#f5f7fa',
            border: '1px solid #e6ebf2',
            boxShadow: '0 14px 34px rgba(29,22,48,.10)',
          }}
        />
        <div style={{ position: 'absolute', top: '12px', left: '12px', display: interactive ? 'flex' : 'none', gap: '8px', flexWrap: 'wrap', zIndex: 500 }}>
          <button
            type="button"
            onClick={onUseCurrentLocation}
            disabled={locationLoading}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              border: '1px solid #e6ebf2',
              background: '#fff',
              color: '#1d1630',
              borderRadius: '12px',
              padding: '10px 14px',
              fontSize: '12.5px',
              fontWeight: 800,
              cursor: locationLoading ? 'wait' : 'pointer',
              boxShadow: '0 8px 20px rgba(29,22,48,.14)',
            }}
          >
            <MapPinIcon size={15} />
            {locationLoading ? 'Ubicando...' : 'Mi ubicación'}
          </button>
        </div>
        <div
          style={{
            position: 'absolute',
            right: '12px',
            bottom: '12px',
            zIndex: 500,
            display: 'inline-flex',
            alignItems: 'center',
            gap: '7px',
            border: '1px solid #a7f3d0',
            background: 'rgba(255,255,255,.94)',
            color: '#047857',
            borderRadius: '999px',
            padding: '8px 11px',
            fontSize: '12px',
            fontWeight: 900,
            boxShadow: '0 10px 22px rgba(17,24,39,.12)',
          }}
        >
          <span style={{ width: '10px', height: '10px', borderRadius: '999px', background: '#10b981', display: 'inline-block' }} />
          Cobertura urbana
        </div>
      </div>
      <div className="account-alert account-alert--warning">
        Se cobra el tramo real desde el local hasta tu punto de entrega. La tarifa combina ruta por calles, zona urbana, subida/acceso, peso y tipo de servicio.
      </div>
      {coverageStatus && (
        <div
          className="account-alert account-alert--warning"
          style={{
            borderColor: coverageStatus.status === 'inside' ? '#bbf7d0' : '#fed7aa',
            background: coverageStatus.status === 'inside' ? '#ecfdf5' : '#fff7ed',
            color: coverageStatus.status === 'inside' ? '#065f46' : '#9a3412',
          }}
        >
          <strong>{coverageStatus.label}.</strong> {coverageStatus.detail}
        </div>
      )}
      <div style={{ color: '#6b7280', fontSize: '12px', lineHeight: 1.5 }}>
        {interactive
          ? <>Usa <strong>Mi ubicacion</strong>, haz click en el mapa o arrastra el marcador morado hasta la puerta o referencia mas cercana.</>
          : <>El pin rojo es el local y el morado tu direccion de entrega. Para moverlo, elige <strong>Otra ubicacion</strong>.</>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' }}>
        <div style={{ border: '1px solid #e5e7eb', borderRadius: '12px', padding: '10px 12px', display: 'grid', gap: '3px', minWidth: 0 }}>
          <span style={{ color: '#6b7280', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase' }}>Origen</span>
          <strong style={{ fontSize: '12px', color: '#111827', overflowWrap: 'anywhere' }}>{originLabel || 'Tienda'}</strong>
        </div>
        <div style={{ border: '1px solid #e5e7eb', borderRadius: '12px', padding: '10px 12px', display: 'grid', gap: '3px', minWidth: 0 }}>
          <span style={{ color: '#6b7280', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase' }}>Destino</span>
          <strong style={{ fontSize: '12px', color: destination ? '#111827' : '#b45309', overflowWrap: 'anywhere' }}>
            {destination ? formatCoordinate(destination) : 'Pendiente'}
          </strong>
        </div>
        <div style={{ border: '1px solid #e5e7eb', borderRadius: '12px', padding: '10px 12px', display: 'grid', gap: '3px', minWidth: 0 }}>
          <span style={{ color: '#6b7280', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase' }}>Distancia</span>
          <strong style={{ fontSize: '12px', color: '#111827' }}>
            {routeTrace.distanceKm !== null ? `${routeTrace.distanceKm.toFixed(2)} km` : 'Sin punto'}
          </strong>
        </div>
        <div style={{ border: '1px solid #e5e7eb', borderRadius: '12px', padding: '10px 12px', display: 'grid', gap: '3px', minWidth: 0 }}>
          <span style={{ color: '#6b7280', fontSize: '11px', fontWeight: 800, textTransform: 'uppercase' }}>Ruta</span>
          <strong style={{ fontSize: '12px', color: '#111827' }}>
            {routeLoading
              ? 'Trazando...'
              : routeTrace.source === 'road'
                ? `Por calles${routeTrace.durationMin ? ` · ${routeTrace.durationMin} min` : ''}`
                : routeTrace.source === 'direct'
                  ? 'Directa'
                  : 'Pendiente'}
          </strong>
        </div>
      </div>
      {reverseLoading && <div className="account-alert account-alert--warning">Buscando direccion del punto...</div>}
      {routeTrace.error && <div className="account-alert account-alert--warning">{routeTrace.error}</div>}
      {shownMapError && <div className="account-alert account-alert--warning">{shownMapError}</div>}
    </div>
  );
}

export function CartPage() {
  const navigate = useNavigate();
  const publicStore = usePublicStore();

  // Entrega
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [addressForm, setAddressForm] = useState<CustomerAddressForm>(createEmptyAddress());
  const [deliveryAddressMode, setDeliveryAddressMode] = useState<DeliveryAddressMode>('new');
  const [savedAddresses, setSavedAddresses] = useState<CustomerAddressRecord[]>([]);
  const [selectedSavedAddressId, setSelectedSavedAddressId] = useState('');
  const [savedAddressesLoading, setSavedAddressesLoading] = useState(false);
  const [savedAddressesError, setSavedAddressesError] = useState<string | null>(null);
  const [addressDeleteLoading, setAddressDeleteLoading] = useState(false);
  const [currentLocationDistanceKm, setCurrentLocationDistanceKm] = useState<number | null>(null);
  const [locationDistanceWarningDismissed, setLocationDistanceWarningDismissed] = useState(false);
  const [saveNewDeliveryAddress, setSaveNewDeliveryAddress] = useState(true);
  const [branchPoint, setBranchPoint] = useState<GeoPoint | null>(null);
  const [branchLabel, setBranchLabel] = useState('');
  const [branchLocationLoading, setBranchLocationLoading] = useState(false);
  const [branchLocationError, setBranchLocationError] = useState<string | null>(null);
  const [destinationPoint, setDestinationPoint] = useState<GeoPoint | null>(null);
  const [routeTrace, setRouteTrace] = useState<RouteTrace>({
    coordinates: [],
    distanceKm: null,
    durationMin: null,
    source: 'none',
    error: null,
  });
  const [routeLoading, setRouteLoading] = useState(false);
  const [reverseLoading, setReverseLoading] = useState(false);
  const [geolocationLoading, setGeolocationLoading] = useState(false);
  const [geolocationError, setGeolocationError] = useState<string | null>(null);
  const [addressSearch, setAddressSearch] = useState('');
  const [addressSearchResults, setAddressSearchResults] = useState<CourierGeocodeSearchResult[]>([]);
  const [addressSearchLoading, setAddressSearchLoading] = useState(false);
  const [addressSearchError, setAddressSearchError] = useState<string | null>(null);
  const selectedAddressLabelRef = useRef('');

  // Propina
  const [tipOption, setTipOption] = useState<TipOption>(0);
  const [customTip, setCustomTip] = useState('');
  const tipAmount = tipOption === 'custom' ? Math.max(0, parseFloat(customTip) || 0) : tipOption;

  // Cotización
  const [quote, setQuote] = useState<CourierQuoteResponse | null>(null);
  // Cada cotizacion lleva un numero: si el cliente cambia algo (por ejemplo el
  // medio de pago) mientras otra esta en camino, la respuesta vieja se descarta.
  const quoteSeq = useRef(0);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteExpiredAt, setQuoteExpiredAt] = useState<number | null>(null);

  // Pago
  const [submitting, setSubmitting] = useState(false);
  // Interruptor del admin: con los pagos pausados no se puede pagar ni crear pedidos.
  const [pagosPausados, setPagosPausados] = useState<string | null>(null);
  // Factura con RUC: solo si el admin las prendio.
  const [facturasDisponibles, setFacturasDisponibles] = useState(false);
  const [quiereFactura, setQuiereFactura] = useState(false);
  const [datosFactura, setDatosFactura] = useState<DatosFacturaForm>(FACTURA_VACIA);
  const llevaFactura = facturasDisponibles && quiereFactura;
  const faltanDatosFactura = llevaFactura && !facturaCompleta(datosFactura);
  useEffect(() => {
    let activo = true;
    const revisar = () => {
      courierPaymentService
        .getCheckoutStatus()
        .then((estado) => {
          if (!activo) return;
          setPagosPausados(estado.pausado ? estado.mensaje : null);
          setFacturasDisponibles(estado.facturas);
        })
        .catch(() => { /* si no responde, el servidor igual bloquea al crear el pedido */ });
    };
    revisar();
    const timer = window.setInterval(revisar, 60_000);
    return () => { activo = false; window.clearInterval(timer); };
  }, []);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);
  // Medio de pago elegido antes de cotizar: la comision de la pasarela del
  // total depende de el (tarjeta por Izipay, Yape por Culqi).
  const [payMethod, setPayMethod] = useState<PaymentChoice>('yape_directo');
  // Con Yape directo: el nombre que sale en el Yape del cliente.
  const [nombreYape, setNombreYape] = useState(leerNombreYape);
  const [paymentStatus, setPaymentStatus] = useState<string | null>(null);
  // Formulario de Izipay abierto para un pedido ya creado.
  // Con el formulario incrustado llegan formToken y publicKey; con el SDK
  // (tarjeta, Yape, Plin, QR), la configuracion del checkout en sdk.
  const [izipayCheckout, setIzipayCheckout] = useState<{
    orderId: string;
    formToken?: string;
    publicKey?: string;
    sdk?: IzipaySdkCheckout;
    amount: number;
    mode?: string | null;
  } | null>(null);
  // Yape propio: sesion con QR, numero y monto exacto, abierta para un pedido.
  const [yapePropio, setYapePropio] = useState<{
    orderId: string;
    sesion: YapePropioSesion;
    apiUrl: string;
    token: string;
  } | null>(null);

  const isAccountValidated = Boolean(publicStore.sessionUser?.email_confirmed_at);
  const customerEmail = (publicStore.sessionUser?.email || publicStore.profile?.email || '').trim() || undefined;
  const culqiPublicKey = String(import.meta.env.VITE_CULQI_PUBLIC_KEY || '').trim();
  const firstItem = publicStore.cartItems[0];
  const cartBranchIds = useMemo(
    () => Array.from(new Set(publicStore.cartItems.map((item) => item.branch_id).filter(Boolean))),
    [publicStore.cartItems]
  );
  // Productos que el local ya desactivo: se avisa y se bloquea el pago.
  const { unavailableItems } = useCartAvailability(publicStore.cartItems);
  const isWithinBranchLimit = cartBranchIds.length <= MAX_CART_BRANCHES;
  const selectedSavedAddress = useMemo(
    () => savedAddresses.find((address) => address.address_id === selectedSavedAddressId) ?? savedAddresses.find((address) => address.is_default) ?? savedAddresses[0] ?? null,
    [savedAddresses, selectedSavedAddressId]
  );
  const destinationCoverageStatus = useMemo(
    () => getCoverageStatus(destinationPoint),
    [destinationPoint?.lat, destinationPoint?.lng]
  );
  const autoOutOfCity = destinationCoverageStatus?.status === 'outside';

  // Pre-fill recipient from profile
  useEffect(() => {
    if (publicStore.profile) {
      setRecipientName((c) => c || publicStore.profile?.full_name || '');
      setRecipientPhone((c) => c || publicStore.profile?.phone || '');
    }
  }, [publicStore.profile]);

  // Cleanup Culqi on unmount
  useEffect(() => {
    return () => { window.culqi = undefined; };
  }, []);

  // Cargar script de Culqi en background
  useEffect(() => {
    if (!culqiPublicKey || publicStore.cartItems.length === 0) return;
    void loadCulqiScript().catch(() => undefined);
  }, [culqiPublicKey, publicStore.cartItems.length]);

  // Auto-expirar cotización
  useEffect(() => {
    if (!quoteExpiredAt) return;
    // Con el Yape abierto el pedido ya existe y puede estar por pagarse: si se
    // soltara aqui, el siguiente intento crearia un pedido duplicado.
    if (yapePropio) return;
    const remaining = quoteExpiredAt - Date.now();
    if (remaining <= 0) { invalidateQuote(); return; }
    // Al expirar solo se descarta: el efecto de cotizacion automatica pide una
    // nueva enseguida, sin que el cliente tenga que hacer nada.
    const timer = setTimeout(() => { invalidateQuote(); }, remaining);
    return () => clearTimeout(timer);
  }, [quoteExpiredAt, yapePropio]);

  const invalidateQuote = useCallback(() => {
    quoteSeq.current += 1;
    setQuoteLoading(false);
    setQuote(null);
    setQuoteExpiredAt(null);
    setPendingOrderId(null);
    setPaymentMessage(null);
    setCheckoutError(null);
    // Limpiar tambien el error deja que la cotizacion automatica vuelva a
    // intentarlo cuando el cliente corrige lo que estaba mal.
    setQuoteError(null);
  }, []);

  const applySavedAddress = useCallback((address: CustomerAddressRecord) => {
    invalidateQuote();
    setSelectedSavedAddressId(address.address_id);
    setDeliveryAddressMode('saved');
    setAddressForm({
      ...createEmptyAddress(),
      ...address,
      label: address.label || 'Casa',
      is_default: address.is_default,
    });
    selectedAddressLabelRef.current = address.line1;
    setAddressSearch(address.line1);
    setAddressSearchResults([]);
    setAddressSearchError(null);
    setLocationDistanceWarningDismissed(false);

    const point = pointFromAddress(address);
    setDestinationPoint(point);
  }, [invalidateQuote]);

  const startNewDeliveryAddress = useCallback(() => {
    invalidateQuote();
    setDeliveryAddressMode('new');
    setSelectedSavedAddressId('');
    setAddressForm(createEmptyAddress());
    setDestinationPoint(null);
    setAddressSearch('');
    selectedAddressLabelRef.current = '';
    setAddressSearchResults([]);
    setAddressSearchError(null);
    setCurrentLocationDistanceKm(null);
    setLocationDistanceWarningDismissed(false);
    setSaveNewDeliveryAddress(true);
  }, [invalidateQuote]);

  const handleDeleteSelectedAddress = useCallback(async () => {
    if (!publicStore.sessionUser || !selectedSavedAddress) return;
    const confirmed = window.confirm('¿Eliminar esta ubicación guardada? No se eliminarán tus pedidos anteriores.');
    if (!confirmed) return;

    setAddressDeleteLoading(true);
    setSavedAddressesError(null);
    const relationIds =
      selectedSavedAddress.duplicate_relation_ids && selectedSavedAddress.duplicate_relation_ids.length > 0
        ? selectedSavedAddress.duplicate_relation_ids
        : [selectedSavedAddress.relation_id];
    const result = await publicCustomerService.deleteAddress(publicStore.sessionUser.id, relationIds);
    setAddressDeleteLoading(false);

    if (result.error) {
      setSavedAddressesError(result.error.message);
      return;
    }

    const nextAddresses = savedAddresses.filter((address) => !relationIds.includes(address.relation_id));
    setSavedAddresses(nextAddresses);
    const nextAddress = nextAddresses.find((address) => address.is_default) ?? nextAddresses[0];
    if (nextAddress) {
      applySavedAddress(nextAddress);
    } else {
      startNewDeliveryAddress();
    }
  }, [applySavedAddress, publicStore.sessionUser, savedAddresses, selectedSavedAddress, startNewDeliveryAddress]);

  useEffect(() => {
    if (!publicStore.sessionUser) {
      setSavedAddresses([]);
      setSelectedSavedAddressId('');
      setDeliveryAddressMode('new');
      return;
    }

    let cancelled = false;
    setSavedAddressesLoading(true);
    setSavedAddressesError(null);

    void publicCustomerService.fetchCustomerAddresses(publicStore.sessionUser.id)
      .then((result) => {
        if (cancelled) return;
        if (result.error) {
          setSavedAddressesError(result.error.message);
          setSavedAddresses([]);
          return;
        }

        const addresses = (result.data ?? []).filter(isOperationalSavedAddress);
        setSavedAddresses(addresses);
        const preferred = addresses.find((address) => address.is_default) ?? addresses[0];
        if (preferred && !addressForm.line1.trim()) {
          applySavedAddress(preferred);
        } else if (!preferred) {
          setDeliveryAddressMode('new');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSavedAddressesError(err instanceof Error ? err.message : 'No se pudieron leer tus direcciones.');
          setSavedAddresses([]);
        }
      })
      .finally(() => {
        if (!cancelled) setSavedAddressesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [publicStore.sessionUser?.id]);

  useEffect(() => {
    let cancelled = false;

    setBranchPoint(null);
    setDestinationPoint(null);
    setRouteTrace({ coordinates: [], distanceKm: null, durationMin: null, source: 'none', error: null });
    setBranchLocationError(null);
    setBranchLabel(firstItem?.branch_name || '');

    if (!firstItem?.branch_id) {
      setBranchLocationLoading(false);
      return () => {
        cancelled = true;
      };
    }

    setBranchLocationLoading(true);
    void (async () => {
      try {
        const { data, error } = await supabase
          .from('merchant_branches')
          .select('id, name, lat, lng, address:addresses(lat, lng)')
          .eq('id', firstItem.branch_id)
          .maybeSingle();

        if (cancelled) return;
        if (error) {
          setBranchLocationError('No se pudo leer la ubicacion del local.');
          return;
        }

        // El punto vive en merchant_branches, pero las sucursales guardadas
        // antes de que el editor lo escribiera ahi solo lo tienen en su
        // direccion. Se usa como respaldo para no perderlas.
        const row = data as { lat?: unknown; lng?: unknown; address?: { lat?: unknown; lng?: unknown } | null } | null;
        const lat = normalizeCoordinate(row?.lat) ?? normalizeCoordinate(row?.address?.lat);
        const lng = normalizeCoordinate(row?.lng) ?? normalizeCoordinate(row?.address?.lng);
        const name = String((data as { name?: unknown } | null)?.name || firstItem.branch_name || 'Sucursal');
        setBranchLabel(name);

        if (lat === null || lng === null) {
          setBranchLocationError('Este local todavia no tiene coordenadas.');
          return;
        }

        setBranchPoint({ lat, lng });
      } catch {
        if (!cancelled) setBranchLocationError('No se pudo leer la ubicacion del local.');
      } finally {
        if (!cancelled) setBranchLocationLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [firstItem?.branch_id, firstItem?.branch_name]);

  const handleDestinationChange = useCallback((point: GeoPoint) => {
    invalidateQuote();
    setGeolocationError(null);
    if (deliveryAddressMode === 'saved') {
      setDeliveryAddressMode('new');
      setSelectedSavedAddressId('');
      setLocationDistanceWarningDismissed(true);
    }
    setAddressForm((current) => ({
      ...current,
      lat: point.lat,
      lng: point.lng,
    }));
    setDestinationPoint(point);
  }, [deliveryAddressMode, invalidateQuote]);

  const handleUseCurrentLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setGeolocationError('Tu navegador no permite obtener ubicacion.');
      return;
    }

    setGeolocationLoading(true);
    setGeolocationError(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (deliveryAddressMode === 'saved') {
          setDeliveryAddressMode('new');
          setSelectedSavedAddressId('');
          setLocationDistanceWarningDismissed(true);
        }
        handleDestinationChange({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        });
        setGeolocationLoading(false);
      },
      () => {
        setGeolocationError('No se pudo obtener tu ubicacion. Revisa permisos del navegador.');
        setGeolocationLoading(false);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 }
    );
  }, [deliveryAddressMode, handleDestinationChange]);

  const applyAddressCandidate = useCallback((candidate: CourierGeocodeSearchResult) => {
    invalidateQuote();
    setDeliveryAddressMode('new');
    setSelectedSavedAddressId('');
    setLocationDistanceWarningDismissed(true);
    selectedAddressLabelRef.current = candidate.label;
    setAddressSearch(candidate.label);
    setAddressSearchResults([]);
    setAddressSearchError(null);
    setDestinationPoint({ lat: candidate.lat, lng: candidate.lng });
    setAddressForm((current) => ({
      ...current,
      line1: candidate.line1 || current.line1,
      district: candidate.district || current.district,
      city: candidate.city || current.city || 'Huancavelica',
      region: candidate.region || current.region || 'Huancavelica',
      country: candidate.country || current.country || 'Peru',
      lat: candidate.lat,
      lng: candidate.lng,
    }));
  }, [invalidateQuote]);

  useEffect(() => {
    const query = addressSearch.trim();
    if (query.length < 3 || query === selectedAddressLabelRef.current) {
      setAddressSearchResults([]);
      setAddressSearchLoading(false);
      setAddressSearchError(null);
      return;
    }

    let active = true;
    const timer = window.setTimeout(() => {
      setAddressSearchLoading(true);
      setAddressSearchError(null);
      void courierPaymentService.searchAddresses(query)
        .then((results) => {
          if (!active) return;
          setAddressSearchResults(results);
          setAddressSearchError(results.length === 0 ? 'No encontramos coincidencias en Huancavelica.' : null);
        })
        .catch((err) => {
          if (!active) return;
          setAddressSearchResults([]);
          setAddressSearchError(err instanceof Error ? err.message : 'No se pudo buscar la direccion.');
        })
        .finally(() => {
          if (active) setAddressSearchLoading(false);
        });
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [addressSearch]);

  useEffect(() => {
    if (!branchPoint || !destinationPoint) {
      setRouteTrace({ coordinates: [], distanceKm: null, durationMin: null, source: 'none', error: null });
      setRouteLoading(false);
      return;
    }

    const directDistanceKm = roundTo(calculateDistanceKm(branchPoint, destinationPoint), 2);
    const fallbackRoute: RouteTrace = {
      coordinates: [branchPoint, destinationPoint],
      distanceKm: directDistanceKm,
      durationMin: null,
      source: 'direct',
      error: 'No se pudo trazar ruta por calles; se muestra distancia directa de respaldo.',
    };
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 9000);

    setRouteLoading(true);
    setRouteTrace({ ...fallbackRoute, error: null });

    void fetchRoadRoute(branchPoint, destinationPoint, controller.signal)
      .then((trace) => {
        setRouteTrace(trace);
      })
      .catch(() => {
        setRouteTrace(fallbackRoute);
      })
      .finally(() => {
        window.clearTimeout(timeout);
        setRouteLoading(false);
      });

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [branchPoint, destinationPoint]);

  useEffect(() => {
    if (!destinationPoint) {
      setReverseLoading(false);
      return;
    }

    let active = true;
    const timeout = window.setTimeout(() => {
      setReverseLoading(true);
      void courierPaymentService.reverseGeocode(destinationPoint.lat, destinationPoint.lng)
        .then((result) => {
          if (!active) return;
          if (!result) return;
          setAddressForm((current) => ({
            ...current,
            line1: result.line1 || current.line1,
            district: result.district || current.district,
            city: result.city || current.city || 'Huancavelica',
            region: result.region || current.region || 'Huancavelica',
            country: result.country || current.country || 'Peru',
            lat: destinationPoint.lat,
            lng: destinationPoint.lng,
          }));
        })
        .catch(() => undefined)
        .finally(() => {
          if (active) setReverseLoading(false);
        });
    }, 650);

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [destinationPoint]);

  useEffect(() => {
    if (
      deliveryAddressMode !== 'saved' ||
      !destinationPoint ||
      locationDistanceWarningDismissed ||
      !navigator.geolocation
    ) {
      setCurrentLocationDistanceKm(null);
      return;
    }

    let cancelled = false;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (cancelled) return;
        const currentPoint = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        };
        const distanceKm = roundTo(calculateDistanceKm(currentPoint, destinationPoint), 2);
        setCurrentLocationDistanceKm(distanceKm >= 0.35 ? distanceKm : null);
      },
      () => undefined,
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );

    return () => {
      cancelled = true;
    };
  }, [
    deliveryAddressMode,
    destinationPoint?.lat,
    destinationPoint?.lng,
    locationDistanceWarningDismissed,
  ]);

  const hasDeliveryAddress = Boolean(addressForm.line1.trim() && addressForm.city.trim());
  const hasRoutePoint = !branchLocationLoading && (!branchPoint || Boolean(destinationPoint));

  const canRequestQuote =
    publicStore.cartItems.length > 0 &&
    unavailableItems.length === 0 &&
    publicStore.sessionUser &&
    isAccountValidated &&
    recipientName.trim() &&
    recipientPhone.trim() &&
    hasDeliveryAddress &&
    hasRoutePoint &&
    isWithinBranchLimit;

  // Explica en pantalla qué falta para poder cotizar, en vez de dejar el botón
  // deshabilitado sin ninguna pista (motivo de confusión frecuente).
  const missingQuoteRequirements: string[] = [];
  if (publicStore.sessionUser) {
    if (!isAccountValidated) missingQuoteRequirements.push('Confirma tu correo electrónico');
    if (!recipientName.trim()) missingQuoteRequirements.push('Nombre de quien recibe');
    if (!recipientPhone.trim()) missingQuoteRequirements.push('Teléfono de contacto');
    if (!hasDeliveryAddress) missingQuoteRequirements.push('Dirección de entrega (calle y ciudad)');
    if (hasDeliveryAddress && !hasRoutePoint) {
      missingQuoteRequirements.push(
        branchLocationLoading ? 'Ubicando el local (espera un momento)' : 'Marca el punto de entrega en el mapa'
      );
    }
  }

  // Lo que se cobraria sin comision de pasarela: decide si se ofrece Yape directo.
  const montoSinComision = quote
    ? quote.total - (quote.payment_processing_fee ?? 0) - (quote.yape_directo_fee ?? 0)
    : publicStore.cartSubtotal + tipAmount;
  const yapeDirectoDisponible = montoSinComision > 0;
  // Yape por Culqi solo desde S/ 25 en productos (sin bebidas ACME): su comision
  // minima dejaria perdida. El servidor tambien lo rechaza.
  const yapeCulqiPermitido =
    publicStore.cartItems.reduce((sum, item) => (item.exempt ? sum : sum + publicStore.cartLineTotal(item)), 0) >= MIN_YAPE_CULQI;
  const opcionesPago: PaymentChoice[] = [
    ...(yapeDirectoDisponible ? (['yape_directo'] as PaymentChoice[]) : []),
    ...(culqiPublicKey ? (['culqi'] as PaymentChoice[]) : []),
    'card',
  ];
  const faltaNombreYape = payMethod === 'yape_directo' && !nombreYapeValido(nombreYape);
  const canCheckout = canRequestQuote && quote !== null && !faltaNombreYape;

  // ─── Solicitar cotización al backend ────────────────────────────────────────
  const handleRequestQuote = useCallback(async () => {
    if (!publicStore.sessionUser || publicStore.cartItems.length === 0) return;
    if (!isWithinBranchLimit) {
      setQuoteError(`Un pedido puede juntar productos de hasta ${MAX_CART_BRANCHES} locales. Retira productos de algún local para continuar.`);
      return;
    }
    if (branchPoint && !destinationPoint) {
      setQuoteError('Marca el punto de entrega en el mapa para calcular la ruta.');
      return;
    }

    const seq = ++quoteSeq.current;
    setQuoteLoading(true);
    setQuoteError(null);
    setQuote(null);
    setPendingOrderId(null);
    setPaymentMessage(null);
    setCheckoutError(null);

    try {
      const result = await courierPaymentService.createQuote({
        branch_id: firstItem.branch_id,
        payment_method: payMethod,
        tip_amount: tipAmount,
        latitude: destinationPoint?.lat ?? null,
        longitude: destinationPoint?.lng ?? null,
        fulfillment_type: 'delivery',
        is_out_of_city: autoOutOfCity,
        items: publicStore.cartItems.map((item) => ({
          product_id: item.product_id,
          quantity: item.quantity,
          modifier_ids: item.modifiers.map((m) => m.option_id),
          branch_id: item.branch_id,
        })),
      });
      if (seq !== quoteSeq.current) return;

      if (payMethod === 'yape_directo' && result.payment_processing_provider !== 'yape_propio') {
        // La pasarela propia esta apagada: se pasa a Culqi y se recotiza.
        setPayMethod('culqi');
        setPaymentMessage('Yape directo no está disponible ahora. Elige otro medio de pago.');
        return;
      }

      setQuote(result);
      setQuoteExpiredAt(Date.now() + QUOTE_TTL_MS);
    } catch (err) {
      if (seq !== quoteSeq.current) return;
      const message = err instanceof Error ? err.message : 'No se pudo obtener la cotización.';
      if (payMethod === 'yape_directo') {
        // Si el servidor no puede cobrar Yape directo, se pasa a Culqi y se
        // recotiza sola en vez de dejar el carrito con un error.
        setPayMethod('culqi');
        setPaymentMessage(message);
      } else {
        setQuoteError(message);
      }
    } finally {
      if (seq === quoteSeq.current) setQuoteLoading(false);
    }
  }, [
    publicStore.sessionUser,
    publicStore.cartItems,
    isWithinBranchLimit,
    branchPoint,
    destinationPoint,
    firstItem,
    tipAmount,
    autoOutOfCity,
    payMethod,
  ]);

  // El precio se calcula solo en cuanto están los datos mínimos. Antes había
  // que pulsar "Calcular precio final" y casi nadie lo veía, así que el
  // checkout parecía roto. Se reintenta con un respiro para no disparar una
  // petición por cada tecla mientras se escribe la dirección.
  useEffect(() => {
    if (!canRequestQuote) return;
    if (quote || quoteLoading || pendingOrderId) return;
    // Si el ultimo intento fallo, no reintentar en bucle: se espera a que el
    // cliente cambie algo, lo que limpia el error via invalidateQuote().
    if (quoteError) return;
    const timer = setTimeout(() => { void handleRequestQuote(); }, 700);
    return () => clearTimeout(timer);
  }, [canRequestQuote, quote, quoteLoading, pendingOrderId, quoteError, handleRequestQuote]);

  // ─── Callback de Culqi ──────────────────────────────────────────────────────
  const handleCulqiCallback = async (orderId: string, culqiOrder: CourierCulqiOrderResponse) => {
    const currentCulqi = window.Culqi;

    if (currentCulqi?.token?.id) {
      const token = currentCulqi.token.id;
      currentCulqi.close?.();
      setSubmitting(true);
      setCheckoutError(null);
      setPaymentMessage('Validando pago con Culqi...');

      try {
        const result = await courierPaymentService.charge({
          order_id: orderId,
          payment_id: culqiOrder.payment_id,
          token,
          email_cliente: customerEmail,
          nombre_cliente: recipientName,
        });

        if (!result.exito) {
          setCheckoutError(result.mensaje || 'Culqi no confirmó el pago.');
          setPaymentMessage(`Pedido #${orderId.slice(-6)} creado con pago pendiente.`);
          setPaymentStatus('failed');
          return;
        }

        // Pago exitoso — limpiar carrito y redirigir
        setPaymentStatus('paid');
        finishCheckout(orderId);
      } catch (err) {
        setCheckoutError(err instanceof Error ? err.message : 'No se pudo confirmar el pago con Culqi.');
        setPaymentMessage(`Pedido creado con pago pendiente.`);
        setPaymentStatus('pending');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (currentCulqi?.order) {
      // PagoEfectivo, banca movil, agentes o billeteras: Culqi genero el codigo
      // de pago y el cliente paga despues. El pedido queda esperando pago y la
      // pagina del pedido lo confirma sola cuando Culqi registra el pago.
      const culqiOrder = currentCulqi.order as { payment_code?: string; cip?: string } | undefined;
      const code = culqiOrder?.payment_code || culqiOrder?.cip;
      try {
        if (code) window.sessionStorage.setItem(`acme-cip-${orderId}`, String(code));
      } catch {
        // Sin sessionStorage solo se pierde mostrar el codigo en la pagina del pedido.
      }
      setPaymentStatus('pending');
      finishCheckout(orderId);
      return;
    }

    const message =
      currentCulqi?.error?.user_message ||
      currentCulqi?.error?.merchant_message ||
      'Culqi no generó una respuesta de pago.';
    currentCulqi?.close?.();
    setCheckoutError(message);
    setPaymentMessage(`Pedido creado con pago pendiente.`);
    setPaymentStatus('pending');
    setSubmitting(false);
  };

  const finishCheckout = (orderId: string) => {
    window.Culqi?.close?.();
    window.culqi = undefined;
    publicStore.clearCart();
    // Tras pagar se confirma el pedido, no se lanza al cliente al historial.
    navigate(`/pedido/${orderId}`);
  };

  // ─── Izipay: respuesta del formulario ─────────────────────────────────────────
  const handleIzipayPaid = async (orderId: string, data: IzipayPaymentData) => {
    setIzipayCheckout(null);
    setSubmitting(true);
    setCheckoutError(null);
    setPaymentMessage('Confirmando tu pago...');
    try {
      const result = await courierPaymentService.confirmIzipay({
        order_id: orderId,
        kr_answer: data.rawClientAnswer,
        kr_hash: data.hash,
        kr_hash_key: data.hashKey,
      });
      if (result.payment_status === 'failed') {
        setCheckoutError(result.mensaje || 'Izipay no aprobó el pago.');
        setPaymentMessage('Pedido creado con pago pendiente.');
        setPaymentStatus('failed');
        return;
      }
      setPaymentStatus(result.payment_status === 'paid' ? 'paid' : 'pending');
      finishCheckout(orderId);
    } catch {
      // Izipay ya cobro y avisara al backend por la IPN; la pagina del pedido
      // consulta el estado y lo libera en cuanto se confirme.
      setPaymentStatus('pending');
      finishCheckout(orderId);
    } finally {
      setSubmitting(false);
    }
  };

  const handleIzipaySdkResponse = async (orderId: string, response: IzipaySdkResponse) => {
    setIzipayCheckout(null);
    setSubmitting(true);
    setCheckoutError(null);
    setPaymentMessage('Confirmando tu pago...');
    try {
      if (isIzipaySdkUnknown(response)) {
        // Izipay no pudo confirmar el resultado; la pagina del pedido lo
        // consulta y lo libera si se cobro.
        setPaymentStatus('pending');
        finishCheckout(orderId);
        return;
      }
      const result = await courierPaymentService.confirmIzipaySdk({
        order_id: orderId,
        payload_http: response.payloadHttp as string,
        signature: response.signature as string,
      });
      if (result.payment_status === 'failed') {
        setCheckoutError(result.mensaje || 'Izipay no aprobó el pago.');
        setPaymentMessage('Pedido creado con pago pendiente.');
        setPaymentStatus('failed');
        return;
      }
      setPaymentStatus(result.payment_status === 'paid' ? 'paid' : 'pending');
      finishCheckout(orderId);
    } catch {
      setPaymentStatus('pending');
      finishCheckout(orderId);
    } finally {
      setSubmitting(false);
    }
  };

  const handleYapePropioPaid = (orderId: string) => {
    setYapePropio(null);
    setPaymentStatus('paid');
    finishCheckout(orderId);
  };

  const closeYapePropio = () => {
    setYapePropio(null);
    setPaymentMessage('Pedido creado con pago pendiente. Si ya yapeaste, lo confirmaremos en tu pedido.');
    setPaymentStatus('pending');
  };

  const closeIzipayCheckout = () => {
    setIzipayCheckout(null);
    setPaymentMessage('Pedido creado con pago pendiente. Puedes reintentar el pago.');
  };

  // ─── Abrir la pasarela para un pedido ya creado ──────────────────────────────
  const openPaymentForOrder = async (orderId: string, method: PaymentChoice = 'culqi') => {
    if (!customerEmail) {
      setCheckoutError('Tu cuenta no tiene un email válido para pagar en línea.');
      return;
    }
    if (!quote) {
      setCheckoutError('No hay cotización vigente. Solicita una nueva.');
      return;
    }

    setSubmitting(true);
    setCheckoutError(null);
    setPaymentMessage('Abriendo el pago seguro...');

    try {
      // El backend decide la pasarela (Izipay o Culqi) y el monto, que sale
      // del total guardado del pedido.
      const checkoutOrder = await courierPaymentService.createCheckoutOrder({
        order_id: orderId,
        email_cliente: customerEmail,
        nombre_cliente: recipientName,
        telefono_cliente: recipientPhone,
        descripcion: `Pedido ACME #${orderId.slice(-6)}`,
        payment_method: method,
        nombre_pagador_yape: method === 'yape_directo' ? nombreYape.trim() : undefined,
      });

      if (checkoutOrder.provider === 'yape_propio') {
        const sesion = checkoutOrder.yape_propio;
        if (!sesion?.token || !sesion.api_url) {
          throw new Error('No se pudo abrir el pago con Yape.');
        }
        if (sesion.estado === 'pagada') {
          // Su saldo a favor de Yape directo cubrio el pedido.
          handleYapePropioPaid(orderId);
          return;
        }
        setYapePropio({ orderId, sesion, apiUrl: sesion.api_url, token: sesion.token });
        setPaymentMessage('Yapea el monto exacto al número de ACME.');
        return;
      }

      if (checkoutOrder.provider === 'izipay_sdk') {
        if (!checkoutOrder.izipay_checkout) {
          throw new Error('Izipay no devolvió el checkout de pago.');
        }
        setIzipayCheckout({
          orderId,
          sdk: checkoutOrder.izipay_checkout,
          amount: checkoutOrder.monto_centimos,
          mode: checkoutOrder.mode,
        });
        setPaymentMessage('Paga con tarjeta, Yape o Plin en el checkout seguro de Izipay.');
        return;
      }

      if (checkoutOrder.provider === 'izipay') {
        if (!checkoutOrder.form_token || !checkoutOrder.public_key) {
          throw new Error('Izipay no devolvió el formulario de pago.');
        }
        setIzipayCheckout({
          orderId,
          formToken: checkoutOrder.form_token,
          publicKey: checkoutOrder.public_key,
          amount: checkoutOrder.monto_centimos,
          mode: checkoutOrder.mode,
        });
        setPaymentMessage('Completa el pago en el formulario seguro de Izipay.');
        return;
      }

      await openCulqiCheckout(orderId, checkoutOrder, method);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'No se pudo abrir el pago.');
      setPaymentMessage(null);
    } finally {
      setSubmitting(false);
    }
  };

  // ─── Culqi (respaldo) ────────────────────────────────────────────────────────
  const openCulqiCheckout = async (orderId: string, culqiOrder: CourierCulqiOrderResponse, method: PaymentChoice = 'culqi') => {
    const culqiRsaId = String(import.meta.env.VITE_CULQI_RSA_ID || '').trim();
    const culqiRsaPublicKey = String(import.meta.env.VITE_CULQI_RSA_PUBLIC_KEY || '').replace(/\\n/g, '\n').trim();
    const canUseCardPayment = Boolean(culqiRsaId && culqiRsaPublicKey);

    if (!culqiPublicKey) {
      throw new Error('Falta VITE_CULQI_PUBLIC_KEY en el frontend.');
    }

    await loadCulqiScript();
    const culqi = window.Culqi;
    if (!culqi) throw new Error('Culqi Checkout no está disponible.');

    window.culqi = () => {
      void handleCulqiCallback(orderId, culqiOrder);
    };

    culqi.publicKey = culqiPublicKey;
    const culqiSettings: Record<string, unknown> = {
      title: 'ACME Pedidos',
      currency: 'PEN',
      amount: culqiOrder.monto_centimos, // Viene del backend — orders.total * 100
      order: culqiOrder.order_id,
    };
    if (canUseCardPayment) {
      culqiSettings.xculqirsaid = culqiRsaId;
      culqiSettings.rsapublickey = culqiRsaPublicKey;
    }

    culqi.settings(culqiSettings);
    culqi.options({
      lang: 'es',
      installments: false,
      paymentMethods: {
        tarjeta: canUseCardPayment && CULQI_METHODS.includes('tarjeta'),
        // Yape (y las billeteras, que pagan con su QR) solo desde el minimo.
        yape: yapeCulqiPermitido && CULQI_METHODS.includes('yape'),
        bancaMovil: CULQI_METHODS.includes('bancaMovil'),
        agente: CULQI_METHODS.includes('agente'),
        billetera: yapeCulqiPermitido && CULQI_METHODS.includes('billetera'),
        cuotealo: CULQI_METHODS.includes('cuotealo'),
      },
      style: {
        buttonBackground: '#ff6200',
        buttonText: 'Pagar',
        buttonTextColor: '#ffffff',
        priceColor: '#111827',
      },
    });
    culqi.open();
    setPaymentMessage(
      canUseCardPayment
          ? 'Checkout Culqi abierto. Completa el pago en la ventana segura.'
          : 'Checkout abierto. Elige el medio de pago en la ventana.'
    );
  };

  // ─── Flujo principal de checkout ────────────────────────────────────────────
  const handleCheckout = async (method: PaymentChoice = 'culqi') => {
    if (!publicStore.sessionUser || !quote) return;
    if (pagosPausados) {
      setCheckoutError(pagosPausados);
      return;
    }

    // Si ya hay un pedido pendiente, reintentar el pago
    if (pendingOrderId) {
      await openPaymentForOrder(pendingOrderId, method);
      return;
    }

    setSubmitting(true);
    setCheckoutError(null);
    setPaymentMessage('Creando tu pedido...');

    try {
      let usedAddressRelationId =
        deliveryAddressMode === 'saved'
          ? selectedSavedAddress?.relation_id || addressForm.relation_id
          : undefined;

      if (
        deliveryAddressMode === 'new' &&
        saveNewDeliveryAddress &&
        addressForm.line1.trim()
      ) {
        const savedAddress = await publicCustomerService.saveAddress(publicStore.sessionUser.id, {
          ...addressForm,
          label: addressForm.label || 'Entrega',
          is_default: savedAddresses.length === 0,
          lat: destinationPoint?.lat ?? addressForm.lat ?? null,
          lng: destinationPoint?.lng ?? addressForm.lng ?? null,
        });
        if (savedAddress.error) {
          throw new Error(`No se pudo guardar la nueva ubicación: ${savedAddress.error.message}`);
        }
        usedAddressRelationId = String((savedAddress.data as { id?: unknown } | null)?.id || '') || undefined;
      }

      // FASE 2: Crear pedido en el backend a partir del quote_id
      const orderResult = await courierPaymentService.createOrder({
        quote_id: quote.quote_id,
        fulfillment_type: 'delivery',
        recipient_name: recipientName || undefined,
        recipient_phone: recipientPhone || undefined,
        address: {
          line1: addressForm.line1,
          line2: addressForm.line2 || undefined,
          reference: addressForm.reference || undefined,
          district: addressForm.district || undefined,
          city: addressForm.city || undefined,
          region: addressForm.region || undefined,
          country: addressForm.country || 'Peru',
          lat: destinationPoint?.lat ?? undefined,
          lng: destinationPoint?.lng ?? undefined,
        },
        factura: llevaFactura
          ? {
              ruc: datosFactura.ruc,
              razon_social: datosFactura.razonSocial.trim(),
              direccion: datosFactura.direccion.trim() || undefined,
            }
          : undefined,
      });

      const orderId = orderResult.order_id;
      if (usedAddressRelationId) {
        const usageResult = await publicCustomerService.markAddressUsed(publicStore.sessionUser.id, usedAddressRelationId);
        if (!usageResult.error) {
          setSavedAddresses((current) =>
            current.map((address) =>
              address.relation_id === usedAddressRelationId
                ? {
                    ...address,
                    delivery_use_count: Number(address.delivery_use_count ?? 0) + 1,
                    last_used_at: new Date().toISOString(),
                  }
                : address
            )
          );
        }
      }
      setPendingOrderId(orderId);
      setSubmitting(false);

      // FASE 3: Abrir la pasarela con el total que viene del backend
      await openPaymentForOrder(orderId, method);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'No se pudo crear el pedido.');
      setPaymentMessage(null);
      setSubmitting(false);
    }
  };

  // ─── UI ─────────────────────────────────────────────────────────────────────

  // Resumen de la cotización activa (o subtotal referencial del carrito)
  const cartSubtotal = publicStore.cartSubtotal;
  const activeQuote = quote;
  // Con Yape directo la comision de BCP llega dentro de service_fee (el APK de la
  // app pide payment_processing_fee en cero) y aparte en yape_directo_fee: aqui
  // se separa para mostrarla como comision de pago.
  const yapeDirectoFee = activeQuote?.yape_directo_fee ?? 0;
  const tarifaServicio = activeQuote ? Math.round((activeQuote.service_fee - yapeDirectoFee) * 100) / 100 : 0;
  const comisionPago = activeQuote ? Math.round(((activeQuote.payment_processing_fee ?? 0) + yapeDirectoFee) * 100) / 100 : 0;
  const addressSearchQuery = addressSearch.trim();
  const addressSearchStatus = addressSearchLoading
    ? 'Buscando...'
    : addressSearchQuery.length >= 3 && addressSearchQuery !== selectedAddressLabelRef.current
      ? addressSearchResults.length > 0
        ? `${addressSearchResults.length} resultados`
        : 'Activo'
      : 'Activo';

  return (
    <section className="cart-page">
      <div className="cart-shell">
        <section className="cart-head">
          <div>
            <div className="cart-head__eyebrow"><BagIcon size={14} /> Confirmación de Pedido</div>
            <h1 className="cart-head__title">Tu carrito</h1>
            <p className="cart-head__sub">
              Revisa tus productos, elige la propina y confirma los datos de entrega. El precio final lo calcula nuestro sistema.
            </p>
          </div>
          <Link to={AppRoutes.public.marketplace} className="cart-back-btn">
            <ArrowLeftIcon /> Seguir comprando
          </Link>
        </section>

        {publicStore.cartItems.length === 0 ? (
          <div className="cart-empty">
            <div className="cart-empty__icon"><BagIcon size={40} /></div>
            <strong style={{ fontSize: '1.25rem' }}>Tu carrito está vacío</strong>
            <span style={{ color: '#6b7280' }}>Explora locales y elige tus productos favoritos.</span>
            <div style={{ marginTop: '6px' }}>
              <Link to={AppRoutes.public.marketplace} className="btn-primary" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                <StoreIcon size={18} /> Ver negocios
              </Link>
            </div>
          </div>
        ) : (
          <div className="cart-grid-layout">
            {/* ─── Columna izquierda ─── */}
            <div className="cart-col">

              {/* Productos */}
              <section className="account-card" style={{ padding: '24px' }}>
                <h2 className="cart-card-title">
                  <span className="cart-card-title__icon"><BagIcon size={20} /></span>
                  Productos en el carrito
                  <span className="cart-card-title__count">{publicStore.cartItems.length} {publicStore.cartItems.length === 1 ? 'ítem' : 'ítems'}</span>
                </h2>
                {!isWithinBranchLimit ? (
                  <div className="account-alert account-alert--warning" style={{ marginBottom: '16px' }}>
                    Un pedido puede juntar productos de hasta {MAX_CART_BRANCHES} locales. Retira productos de algún local para calcular y pagar.
                  </div>
                ) : cartBranchIds.length > 1 ? (
                  <div className="account-alert" style={{ marginBottom: '16px' }}>
                    Tu pedido junta {cartBranchIds.length} locales. Cada local prepara lo suyo y el envío sube por cada local extra.
                  </div>
                ) : null}
                {unavailableItems.length > 0 && (
                  <div className="account-alert account-alert--error" role="alert" style={{ marginBottom: '16px', display: 'grid', gap: '10px' }}>
                    <span>
                      {unavailableItems.length === 1 ? 'Este producto ya no está disponible: ' : 'Estos productos ya no están disponibles: '}
                      <strong>{Array.from(new Set(unavailableItems.map((item) => item.product_name))).join(', ')}</strong>. {unavailableItems.length === 1 ? 'Quítalo' : 'Quítalos'} para continuar con tu pedido.
                    </span>
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ justifySelf: 'start' }}
                      onClick={() => unavailableItems.forEach((item) => publicStore.removeItem(item.id))}
                    >
                      Quitar no disponibles
                    </button>
                  </div>
                )}
                <div style={{ display: 'grid', gap: '16px' }}>
                  {publicStore.cartItems.map((item) => (
                    <div key={item.id} className="cart-item">
                      {item.image_url ? (
                        <img className="cart-item__thumb" src={item.image_url} alt={item.product_name} loading="lazy"
                          onError={(e) => { const el = e.currentTarget; el.style.display = 'none'; const ph = el.nextElementSibling as HTMLElement | null; if (ph) ph.style.display = 'flex'; }}
                        />
                      ) : null}
                      <div className="cart-item__thumb cart-item__thumb--ph" style={{ display: item.image_url ? 'none' : 'flex' }}>
                        <ImageIcon />
                      </div>
                      <div className="cart-item__main">
                        <div className="cart-item__top">
                          <div style={{ minWidth: 0 }}>
                            <div className="cart-item__name">{item.product_name}</div>
                            <div className="cart-item__meta"><StoreIcon size={13} /> {item.merchant_name} · {item.branch_name}</div>
                            {item.modifiers.length > 0 && (
                              <div className="cart-item__mods">{item.modifiers.map((m) => m.name).join(', ')}</div>
                            )}
                          </div>
                          <strong className="cart-item__price">
                            {formatMoney(publicStore.cartLineTotal(item))}
                          </strong>
                        </div>
                        <div className="cart-item__controls">
                          <div className="cart-stepper">
                            <button type="button" aria-label="Quitar uno" onClick={() => { invalidateQuote(); publicStore.updateItemQuantity(item.id, Math.max(1, item.quantity - 1)); }}><MinusIcon /></button>
                            <span className="cart-stepper__count">{item.quantity}</span>
                            <button type="button" aria-label="Agregar uno" onClick={() => { invalidateQuote(); publicStore.updateItemQuantity(item.id, item.quantity + 1); }}><PlusIcon /></button>
                          </div>
                          <div className="cart-note-wrap">
                            <PencilIcon size={15} />
                            <input
                              className="account-input"
                              value={item.notes}
                              onChange={(e) => publicStore.updateItemNotes(item.id, e.target.value)}
                              placeholder="Notas especiales"
                            />
                          </div>
                          <button type="button" className="cart-remove-btn" onClick={() => { invalidateQuote(); publicStore.removeItem(item.id); }}>
                            <TrashIcon /> Borrar
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Datos de entrega */}
              {publicStore.sessionUser ? (
                <section className="account-card" style={{ padding: '24px' }}>
                  <h2 className="cart-card-title">
                    <span className="cart-card-title__icon cart-card-title__icon--orange"><TruckIcon size={20} /></span>
                    Entrega y contacto
                  </h2>
                  {!isAccountValidated && (
                    <div className="account-alert account-alert--warning" style={{ marginBottom: '20px' }}>
                      Debes validar tu correo electrónico antes de poder confirmar tu primer pedido.
                    </div>
                  )}
                  <div className="account-form">
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                      <div className="account-field">
                        <label className="account-label cart-label"><UserIcon size={15} /> Nombre de quien recibe</label>
                        <input id="input-recipient-name" className="account-input" value={recipientName} onChange={(e) => setRecipientName(e.target.value)} placeholder="Juan Pérez" style={{ paddingLeft: '16px' }} />
                      </div>
                      <div className="account-field">
                        <label className="account-label cart-label"><PhoneIcon size={15} /> Teléfono</label>
                        <input id="input-recipient-phone" className="account-input" value={recipientPhone} onChange={(e) => setRecipientPhone(e.target.value)} placeholder="987 654 321" style={{ paddingLeft: '16px' }} />
                      </div>
                    </div>

                      <div style={{ display: 'grid', gap: '16px' }}>
                        {savedAddresses.length > 0 && (
                          <div style={{ display: 'grid', gap: '12px', border: '1px solid #e5e7eb', borderRadius: '16px', padding: '14px' }}>
                            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className={`account-tab-btn ${deliveryAddressMode === 'saved' ? 'account-tab-btn--active' : ''}`}
                                onClick={() => {
                                  const address = selectedSavedAddress ?? savedAddresses.find((item) => item.is_default) ?? savedAddresses[0];
                                  if (address) applySavedAddress(address);
                                }}
                              >
                                Dirección registrada
                              </button>
                              <button
                                type="button"
                                className={`account-tab-btn ${deliveryAddressMode === 'new' ? 'account-tab-btn--active' : ''}`}
                                onClick={startNewDeliveryAddress}
                              >
                                Otra ubicación
                              </button>
                            </div>

                            {deliveryAddressMode === 'saved' && (
                              <div style={{ display: 'grid', gap: '10px' }}>
                                <div className="account-field">
                                  <label className="account-label">Enviar a</label>
                                  <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '8px', alignItems: 'center' }}>
                                    <select
                                      className="account-input"
                                      value={selectedSavedAddress?.address_id || ''}
                                      onChange={(event) => {
                                        const address = savedAddresses.find((item) => item.address_id === event.target.value);
                                        if (address) applySavedAddress(address);
                                      }}
                                      style={{ paddingLeft: '16px' }}
                                    >
                                      {savedAddresses.map((address) => (
                                        <option key={address.address_id} value={address.address_id}>
                                          {formatAddressOption(address)}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      className="btn-secondary"
                                      onClick={handleDeleteSelectedAddress}
                                      disabled={addressDeleteLoading || !selectedSavedAddress}
                                      style={{ padding: '12px 14px', fontSize: '12px', whiteSpace: 'nowrap' }}
                                    >
                                      {addressDeleteLoading ? 'Eliminando...' : 'Eliminar'}
                                    </button>
                                  </div>
                                </div>
                                {selectedSavedAddress && (
                                  <div style={{ color: '#6b7280', fontSize: '13px', lineHeight: 1.5 }}>
                                    {formatAddressLabel(selectedSavedAddress)}
                                    {selectedSavedAddress.reference ? ` · ${selectedSavedAddress.reference}` : ''} · {formatAddressUsage(selectedSavedAddress)}
                                  </div>
                                )}
                                {selectedSavedAddress && !pointFromAddress(selectedSavedAddress) && (
                                  <div className="account-alert account-alert--warning">
                                    Esta dirección registrada no tiene punto en mapa. Elige otra ubicación o marca el punto de entrega abajo.
                                  </div>
                                )}
                                {currentLocationDistanceKm !== null && (
                                  <div className="account-alert account-alert--warning" style={{ display: 'grid', gap: '10px' }}>
                                    <span>
                                      Tu ubicación actual está a {currentLocationDistanceKm.toFixed(2)} km de la dirección registrada.
                                    </span>
                                    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                                      <button
                                        type="button"
                                        className="btn-secondary"
                                        onClick={() => setLocationDistanceWarningDismissed(true)}
                                        style={{ padding: '8px 12px', fontSize: '12px' }}
                                      >
                                        Lo recibirá otra persona
                                      </button>
                                      <button
                                        type="button"
                                        className="btn-primary"
                                        onClick={startNewDeliveryAddress}
                                        style={{ padding: '8px 12px', fontSize: '12px' }}
                                      >
                                        Agregar otra ubicación
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {savedAddressesLoading && <div className="account-alert account-alert--warning">Cargando tus direcciones...</div>}
                        {savedAddressesError && <div className="account-alert account-alert--warning">{savedAddressesError}</div>}

                        {(deliveryAddressMode === 'new' || savedAddresses.length === 0) && (
                          <>
                        <div className="account-field" style={{ position: 'relative' }}>
                          <label className="account-label">Busca tu dirección</label>
                          <input
                            id="input-address-search"
                            className="account-input"
                            value={addressSearch}
                            onChange={(event) => {
                              selectedAddressLabelRef.current = '';
                              setAddressSearch(event.target.value);
                            }}
                            placeholder="Escribe calle, avenida, barrio o lugar cercano"
                            autoComplete="off"
                            style={{ paddingLeft: '16px', paddingRight: '112px' }}
                          />
                          <span
                            aria-live="polite"
                            style={{
                              position: 'absolute',
                              right: '10px',
                              top: '34px',
                              color: addressSearchLoading ? 'var(--acme-purple)' : '#047857',
                              background: addressSearchLoading ? 'rgba(77,20,140,.08)' : '#ecfdf5',
                              border: `1px solid ${addressSearchLoading ? 'rgba(77,20,140,.18)' : '#bbf7d0'}`,
                              borderRadius: '999px',
                              padding: '4px 9px',
                              fontSize: '11px',
                              fontWeight: 900,
                              pointerEvents: 'none',
                            }}
                          >
                            {addressSearchStatus}
                          </span>
                          {addressSearchResults.length > 0 && (
                            <div
                              style={{
                                position: 'absolute',
                                top: '72px',
                                left: 0,
                                right: 0,
                                zIndex: 700,
                                background: '#fff',
                                border: '1px solid #dbe4ef',
                                borderRadius: '14px',
                                boxShadow: '0 18px 38px rgba(17,24,39,.14)',
                                overflow: 'hidden',
                              }}
                            >
                              {addressSearchResults.map((candidate) => (
                                <button
                                  key={`${candidate.lat}-${candidate.lng}-${candidate.label}`}
                                  type="button"
                                  onClick={() => applyAddressCandidate(candidate)}
                                  style={{
                                    width: '100%',
                                    border: 'none',
                                    borderBottom: '1px solid #eef2f7',
                                    background: '#fff',
                                    padding: '12px 14px',
                                    textAlign: 'left',
                                    cursor: 'pointer',
                                    display: 'grid',
                                    gap: '3px',
                                  }}
                                >
                                  <strong style={{ color: '#111827', fontSize: '13px' }}>{candidate.label}</strong>
                                  <span style={{ color: '#6b7280', fontSize: '12px', lineHeight: 1.4 }}>
                                    {candidate.display_name || formatCoordinate({ lat: candidate.lat, lng: candidate.lng })}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                          {addressSearchError && <div className="account-alert account-alert--warning">{addressSearchError}</div>}
                        </div>
                        <div className="account-field">
                          <label className="account-label">Dirección de entrega</label>
                          <input
                            id="input-address-line1"
                            className="account-input"
                            value={addressForm.line1}
                            onChange={(e) => { invalidateQuote(); setAddressForm({ ...addressForm, line1: e.target.value }); }}
                            placeholder="Calle y número, manzana/lote o nombre del lugar"
                            style={{ paddingLeft: '16px' }}
                          />
                        </div>
                        <div className="account-field">
                          <label className="account-label">Referencia para el repartidor</label>
                          <input
                            id="input-address-reference"
                            className="account-input"
                            value={addressForm.reference}
                            onChange={(e) => setAddressForm({ ...addressForm, reference: e.target.value })}
                            placeholder="Ej. puerta negra, segundo piso, frente a una botica"
                            style={{ paddingLeft: '16px' }}
                          />
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '16px' }}>
                          <div className="account-field">
                            <label className="account-label">Distrito</label>
                            <input id="input-address-district" className="account-input" value={addressForm.district} onChange={(e) => setAddressForm({ ...addressForm, district: e.target.value })} style={{ paddingLeft: '16px' }} />
                          </div>
                          <div className="account-field">
                            <label className="account-label">Ciudad</label>
                            <input id="input-address-city" className="account-input" value={addressForm.city} onChange={(e) => setAddressForm({ ...addressForm, city: e.target.value })} style={{ paddingLeft: '16px' }} />
                          </div>
                          <div className="account-field">
                            <label className="account-label">Región</label>
                            <input id="input-address-region" className="account-input" value={addressForm.region} onChange={(e) => setAddressForm({ ...addressForm, region: e.target.value })} style={{ paddingLeft: '16px' }} />
                          </div>
                        </div>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', color: '#374151', fontSize: '13px', fontWeight: 800 }}>
                          <input
                            type="checkbox"
                            checked={saveNewDeliveryAddress}
                            onChange={(event) => setSaveNewDeliveryAddress(event.target.checked)}
                          />
                          Guardar esta ubicación en mi perfil
                        </label>
                          </>
                        )}
                        <div className="account-field">
                          <label className="account-label">Ruta desde el local</label>
                          {branchLocationLoading ? (
                            <div className="account-alert account-alert--warning">Cargando ubicacion del local...</div>
                          ) : (
                            <DeliveryRouteMap
                              origin={branchPoint}
                              originLabel={branchLabel || firstItem.branch_name}
                              destination={destinationPoint}
                              routeTrace={routeTrace}
                              routeLoading={routeLoading}
                              reverseLoading={reverseLoading}
                              locationLoading={geolocationLoading}
                              onUseCurrentLocation={handleUseCurrentLocation}
                              onDestinationChange={handleDestinationChange}
                              interactive={deliveryAddressMode === 'new'}
                            />
                          )}
                          {!branchLocationLoading && !branchPoint && (
                            <div className="account-alert account-alert--warning">
                              {branchLocationError || 'Este local no tiene ubicacion georreferenciada.'}
                              {' '}Puedes marcar tu punto de entrega igual; no se podra calcular la ruta desde el local.
                            </div>
                          )}
                          {geolocationError && <div className="account-alert account-alert--warning">{geolocationError}</div>}
                        </div>
                      </div>
                  </div>
                </section>
              ) : (
                <GuestCheckoutCard
                  onStarted={({ nombre, telefono }) => {
                    setRecipientName((current) => current || nombre);
                    setRecipientPhone((current) => current || telefono);
                  }}
                />
              )}
            </div>

            {/* ─── Columna derecha: resumen y cotización ─── */}
            <aside className="cart-summary-aside">

              {/* Alta demanda y tiempo aproximado */}
              <DemandaAviso
                branchId={firstItem?.branch_id}
                lat={destinationPoint?.lat}
                lng={destinationPoint?.lng}
              />

              {/* Propina */}
              {publicStore.sessionUser && isAccountValidated && (
                <section className="account-card" style={{ padding: '20px' }}>
                  <h2 className="cart-card-title" style={{ fontSize: '1rem', marginBottom: '14px' }}>
                    <span className="cart-card-title__icon cart-card-title__icon--orange"><ZapIcon size={18} /></span>
                    Propina para el repartidor
                  </h2>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: tipOption === 'custom' ? '12px' : 0 }}>
                    {TIP_PRESETS.map((t) => (
                      <button
                        key={t}
                        type="button"
                        id={`btn-tip-${t}`}
                        onClick={() => { setTipOption(t); invalidateQuote(); }}
                        style={{
                          flex: 1,
                          padding: '8px 4px',
                          borderRadius: '12px',
                          border: `2px solid ${tipOption === t ? 'var(--acme-purple)' : '#e5e7eb'}`,
                          background: tipOption === t ? 'rgba(77,20,140,0.07)' : '#fff',
                          fontWeight: 700,
                          fontSize: '13px',
                          cursor: 'pointer',
                          color: tipOption === t ? 'var(--acme-purple)' : '#374151',
                          transition: 'all 0.15s',
                        }}
                      >
                        {t === 0 ? 'Sin propina' : `S/ ${t}.00`}
                      </button>
                    ))}
                    <button
                      type="button"
                      id="btn-tip-custom"
                      onClick={() => { setTipOption('custom'); invalidateQuote(); }}
                      style={{
                        flex: 1,
                        padding: '8px 4px',
                        borderRadius: '12px',
                        border: `2px solid ${tipOption === 'custom' ? 'var(--acme-purple)' : '#e5e7eb'}`,
                        background: tipOption === 'custom' ? 'rgba(77,20,140,0.07)' : '#fff',
                        fontWeight: 700,
                        fontSize: '13px',
                        cursor: 'pointer',
                        color: tipOption === 'custom' ? 'var(--acme-purple)' : '#374151',
                        transition: 'all 0.15s',
                      }}
                    >
                      Otro monto
                    </button>
                  </div>
                  {tipOption === 'custom' && (
                    <input
                      id="input-custom-tip"
                      type="number"
                      min="0"
                      step="0.50"
                      className="account-input"
                      value={customTip}
                      onChange={(e) => { setCustomTip(e.target.value); invalidateQuote(); }}
                      placeholder="S/ 0.00"
                      style={{ paddingLeft: '16px', width: '100%' }}
                    />
                  )}
                </section>
              )}

              {/* El RUC viaja al crear el pedido: si ya habia uno sin pagar, se crea otro. */}
              {publicStore.sessionUser && isAccountValidated && facturasDisponibles && (
                <FacturaCard
                  activa={quiereFactura}
                  datos={datosFactura}
                  disabled={submitting}
                  onActiva={(v) => { setQuiereFactura(v); if (pendingOrderId) invalidateQuote(); }}
                  onDatos={(d) => { setDatosFactura(d); if (pendingOrderId) invalidateQuote(); }}
                />
              )}

              {/* Resumen de precio */}
              <section className="account-card" style={{ padding: '24px' }}>
                <h2 className="cart-card-title">
                  <span className="cart-card-title__icon"><ReceiptIcon size={20} /></span>
                  Resumen
                </h2>
                <div style={{ display: 'grid', gap: '10px' }}>
                  {activeQuote && activeQuote.client_groups && activeQuote.client_groups.length > 0 ? (
                    /* Solo 3 líneas para el cliente: producto, envío y comisión. El
                       desglose interno lo ve el gerente en Admin > Cobros. */
                    <>
                      {activeQuote.client_groups.map((g) => (
                        <div key={g.key}>
                          <SummaryRow label={g.label} value={formatMoney(g.amount)} />
                          {g.key === 'envio' && g.amount > 0 ? (() => {
                            const detail = [
                              activeQuote.distance_km !== null && activeQuote.distance_km !== undefined
                                ? `${Number(activeQuote.distance_km).toFixed(1)} km`
                                : null,
                              (activeQuote.branch_count ?? 1) > 1 ? `${activeQuote.branch_count} locales` : null,
                            ].filter(Boolean).join(' · ');
                            return detail ? <SummaryNote>{detail}</SummaryNote> : null;
                          })() : null}
                        </div>
                      ))}
                      {activeQuote.tip_amount > 0 && (
                        <SummaryRow label="Propina para el repartidor" value={formatMoney(activeQuote.tip_amount)} />
                      )}
                      <div style={{ borderTop: '1px solid var(--acme-border)', paddingTop: '12px', marginTop: '4px' }}>
                        <SummaryRow label="Total" value={formatMoney(activeQuote.total)} highlight />
                      </div>
                      <div style={{ fontSize: '11px', color: '#9ca3af', marginTop: '4px', lineHeight: 1.5 }}>
                        Los montos incluyen impuestos. La boleta de los productos la emite el local.
                      </div>
                    </>
                  ) : activeQuote ? (
                    /* Desglose completo de la cotización (backend sin client_groups) */
                    <>
                      {/* Cada fila con monto suma al total; lo gris de debajo solo explica esa fila. */}
                      <SummaryRow label="Productos" value={formatMoney(activeQuote.subtotal)} />
                      {activeQuote.discount > 0 && (
                        <SummaryRow label="Descuento" value={`-${formatMoney(activeQuote.discount)}`} />
                      )}

                      <SummaryRow label="Envío" value={formatMoney(activeQuote.delivery_fee - (activeQuote.multi_store_surcharge ?? 0))} />
                      {(() => {
                        const detail = [
                          activeQuote.distance_km !== null && activeQuote.distance_km !== undefined
                            ? `${Number(activeQuote.distance_km).toFixed(1)} km`
                            : null,
                          activeQuote.delivery_zone_label || null,
                          (activeQuote.delivery_surcharges_total ?? 0) > 0
                            ? `incluye recargos de ${formatMoney(activeQuote.delivery_surcharges_total ?? 0)}`
                            : null,
                        ].filter(Boolean).join(' · ');
                        return detail ? <SummaryNote>{detail}</SummaryNote> : null;
                      })()}
                      {(activeQuote.multi_store_surcharge ?? 0) > 0 && (
                        <SummaryRow
                          label={`Recargo por ${activeQuote.branch_count ?? cartBranchIds.length} locales`}
                          value={formatMoney(activeQuote.multi_store_surcharge ?? 0)}
                        />
                      )}

                      <SummaryRow label="Tarifa de servicio" value={formatMoney(tarifaServicio)} />
                      {tarifaServicio > 0 && !activeQuote.igv_added && (
                        <SummaryNote>
                          {/* El IGV va incluido en la tarifa: se separa con la misma formula del backend. */}
                          {`Incluye IGV de ${formatMoney(
                            tarifaServicio -
                              Math.round((tarifaServicio / (1 + (activeQuote.igv_rate ?? 0.18))) * 100) / 100,
                          )}`}
                        </SummaryNote>
                      )}
                      {activeQuote.igv_added && (activeQuote.igv_amount ?? 0) > 0 && (
                        <>
                          <SummaryRow label="IGV (18%)" value={formatMoney(activeQuote.igv_amount ?? 0)} />
                          <SummaryNote>Del envío y la tarifa de servicio.</SummaryNote>
                        </>
                      )}

                      {activeQuote.tip_amount > 0 && (
                        <SummaryRow label="Propina para el repartidor" value={formatMoney(activeQuote.tip_amount)} />
                      )}

                      {comisionPago > 0 && (
                        <>
                          <SummaryRow label="Comisión de pago" value={formatMoney(comisionPago)} />
                          <SummaryNote>
                            {activeQuote.payment_processing_note
                              ? activeQuote.payment_processing_note
                              : activeQuote.payment_processing_provider === 'yape_propio'
                              ? `Comisión de BCP (Yape empresa) y de la pasarela Accuracy Nexus: ${((activeQuote.payment_processing_rate ?? 0.035) * 100).toLocaleString('es-PE', { maximumFractionDigits: 2 })}% en total por pagar con Yape directo.`
                              : `La cobra ${(activeQuote.payment_processing_provider ?? '').toLowerCase().startsWith('culqi') ? 'Culqi' : 'Izipay'} por pagar con ${payMethod === 'culqi' ? 'Culqi' : 'tarjeta'}.`}
                          </SummaryNote>
                        </>
                      )}


                      <div style={{ borderTop: '1px solid var(--acme-border)', paddingTop: '12px', marginTop: '4px' }}>
                        <SummaryRow label="Total" value={formatMoney(activeQuote.total)} highlight />
                      </div>
                      <div style={{ fontSize: '11px', color: '#9ca3af', marginTop: '4px', lineHeight: 1.5 }}>
                        {activeQuote.igv_added
                          ? 'La boleta de los productos la emite el local.'
                          : `${(activeQuote.multi_store_surcharge ?? 0) > 0 ? 'El envío, el recargo' : 'El envío'} y la tarifa de servicio incluyen IGV (${formatMoney(activeQuote.igv_amount ?? 0)}). La boleta de los productos la emite el local.`}
                      </div>
                    </>
                  ) : (
                    /* Sin cotización: mostrar subtotal referencial */
                    <>
                      <SummaryRow label="Subtotal" value={formatMoney(cartSubtotal)} muted />
                      {tipAmount > 0 && <SummaryRow label="Propina" value={formatMoney(tipAmount)} muted small />}
                      <div style={{ borderTop: '1px solid var(--acme-border)', paddingTop: '12px', marginTop: '4px' }}>
                        <SummaryRow
                          label="Total"
                          value={quoteLoading ? 'Calculando…' : 'Completa tus datos'}
                          highlight={false}
                        />
                      </div>
                      <div style={{ fontSize: '11px', color: '#9ca3af', marginTop: '4px' }}>
                        El envío y el total se calculan solos al completar la entrega.
                      </div>
                    </>
                  )}
                </div>

                {/* Alertas */}
                {quoteError && <div className="account-alert account-alert--error" style={{ marginTop: '16px' }}>{quoteError}</div>}
                {checkoutError && <div className="account-alert account-alert--error" style={{ marginTop: '16px' }}>{friendlyCheckoutError(checkoutError)}</div>}
                {paymentMessage && (
                  <div className={`account-alert ${paymentStatus === 'paid' ? 'account-alert--success' : 'account-alert--warning'}`} style={{ marginTop: '16px' }}>
                    {paymentMessage}
                  </div>
                )}

                {/* Botones de acción */}
                {publicStore.sessionUser && (
                  <div style={{ display: 'grid', gap: '10px', marginTop: '20px' }}>
                    {/* Qué falta para poder pagar. El precio se calcula solo. */}
                    {!pendingOrderId && !canRequestQuote && missingQuoteRequirements.length > 0 && (
                      <div className="cart-missing">
                        <strong className="cart-missing__title">Para continuar falta:</strong>
                        <ul className="cart-missing__list">
                          {missingQuoteRequirements.map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {!pendingOrderId && canRequestQuote && quoteLoading && (
                      <div className="cart-calculating">
                        <SpinnerIcon />Calculando el precio final…
                      </div>
                    )}

                    {/* Medio de pago: cambia la comision de pasarela, asi que recotiza */}
                    {opcionesPago.length > 1 && (
                      <div className="cart-pay-method">
                        <span className="cart-pay-method__label">¿Cómo pagas?</span>
                        <div className="cart-pay-method__options" role="radiogroup" aria-label="Medio de pago">
                          {opcionesPago.map((m) => (
                            <button
                              key={m}
                              type="button"
                              role="radio"
                              aria-checked={payMethod === m}
                              className={`cart-pay-method__option${payMethod === m ? ' is-active' : ''}`}
                              // Mientras se calcula el precio no se cambia: el total depende del medio.
                              disabled={submitting || quoteLoading}
                              aria-busy={quoteLoading}
                              onClick={() => { if (payMethod !== m && !quoteLoading) { setPayMethod(m); invalidateQuote(); } }}
                            >
                              {m === 'yape_directo' ? 'Yape directo' : m === 'culqi' ? 'Pago con Culqi' : 'Izipay'}
                            </button>
                          ))}
                        </div>
                        {payMethod === 'yape_directo' ? (
                          <>
                            <p className="cart-pay-method__hint">
                              Pago autoatendido: yapeas al número de ACME y se confirma solo. Tienes 3 minutos para yapear el monto exacto. Pago verificado por Accuracy Nexus.
                            </p>
                            <label className="cart-pay-method__nombre">
                              <span>¿A nombre de quién está tu Yape?</span>
                              <input
                                type="text"
                                value={nombreYape}
                                maxLength={120}
                                autoComplete="name"
                                placeholder="Nombre y apellido, como sale en Yape"
                                disabled={submitting}
                                onChange={(e) => {
                                  setNombreYape(e.target.value);
                                  try {
                                    window.localStorage.setItem(NOMBRE_YAPE_KEY, e.target.value);
                                  } catch {
                                    // Sin almacenamiento solo no se recuerda para la proxima compra.
                                  }
                                }}
                              />
                              <small>
                                {faltaNombreYape
                                  ? 'Escribe nombre y apellido, tal como aparecen en tu Yape.'
                                  : 'Lo usamos para identificar al titular que realiza el pago.'}
                              </small>
                            </label>
                          </>
                        ) : (
                          <p className="cart-pay-method__hint">
                            {payMethod === 'card'
                              ? 'Pagas con tu tarjeta en el formulario seguro de Izipay.'
                              : yapeCulqiPermitido
                              ? 'Se abre Culqi y ahí eliges cómo pagar.'
                              : `Se abre Culqi y ahí eliges cómo pagar. Yape en Culqi desde S/ ${MIN_YAPE_CULQI} en productos.`}
                          </p>
                        )}
                      </div>
                    )}

                    {pagosPausados && (
                      <div className="cart-paused" role="status">
                        <strong>Pagos pausados temporalmente</strong>
                        <span>{pagosPausados}</span>
                      </div>
                    )}

                    {faltanDatosFactura && (
                      <div className="cart-missing">
                        <strong className="cart-missing__title">Completa el RUC y la razón social de tu factura.</strong>
                      </div>
                    )}

                    {/* Con las compras pausadas el boton Pagar no se muestra. */}
                    {!pagosPausados && (
                    <button
                      id="btn-checkout"
                      type="button"
                      className={`cart-pay-btn${payMethod === 'yape_directo' ? ' cart-pay-btn--yape' : ''}`}
                      disabled={!canCheckout || submitting || faltanDatosFactura}
                      onClick={() => handleCheckout(payMethod)}
                    >
                      {submitting
                        ? <><SpinnerIcon />Procesando...</>
                        : payMethod === 'yape_directo'
                          ? <><ZapIcon />Pagar con Yape directo</>
                          : payMethod === 'culqi'
                          ? <><LockIcon size={18} />Pagar con Culqi</>
                          : <><LockIcon size={18} />Pagar con tarjeta</>}
                    </button>
                    )}

                    <div className="cart-trust">
                      <span className="cart-trust__item"><ShieldIcon /> Pago seguro</span>
                      <span className="cart-trust__item"><LockIcon size={15} /> Datos cifrados</span>
                      <span className="cart-trust__item"><ZapIcon /> Yape y tarjetas</span>
                    </div>
                  </div>
                )}
              </section>

            </aside>
          </div>
        )}
      </div>
      {yapePropio && (
        <div className="izipay-modal" role="dialog" aria-modal="true" aria-label="Pagar con Yape">
          <div className="izipay-modal__card">
            <div className="izipay-modal__head">
              <div>
                <div className="izipay-modal__title">Pagar con Yape</div>
                <div className="izipay-modal__amount">{formatMoney(yapePropio.sesion.monto_centimos / 100)}</div>
              </div>
              <button type="button" className="izipay-modal__close" onClick={closeYapePropio} aria-label="Cerrar">
                ×
              </button>
            </div>
            <YapePropioPanel
              key={yapePropio.sesion.sesion_id}
              sesion={yapePropio.sesion}
              apiUrl={yapePropio.apiUrl}
              token={yapePropio.token}
              onPaid={() => handleYapePropioPaid(yapePropio.orderId)}
              onRetry={() => {
                const orderId = yapePropio.orderId;
                setYapePropio(null);
                void openPaymentForOrder(orderId, 'yape_directo');
              }}
            />
          </div>
        </div>
      )}
      {izipayCheckout && (
        <div className="izipay-modal" role="dialog" aria-modal="true" aria-label="Pagar pedido">
          <div className="izipay-modal__card">
            <div className="izipay-modal__head">
              <div>
                <div className="izipay-modal__title">Pagar pedido</div>
                <div className="izipay-modal__amount">{formatMoney(izipayCheckout.amount / 100)}</div>
              </div>
              <button type="button" className="izipay-modal__close" onClick={closeIzipayCheckout} aria-label="Cancelar pago">
                ×
              </button>
            </div>
            {izipayCheckout.sdk ? (
              <IzipaySdkForm
                checkout={izipayCheckout.sdk}
                onResponse={(response) => void handleIzipaySdkResponse(izipayCheckout.orderId, response)}
              />
            ) : (
              <IzipayForm
                formToken={izipayCheckout.formToken || ''}
                publicKey={izipayCheckout.publicKey || ''}
                onPaid={(data) => void handleIzipayPaid(izipayCheckout.orderId, data)}
              />
            )}
            <p className="izipay-modal__secure">Pago procesado por Izipay. ACME no ve ni guarda los datos de tu tarjeta.</p>
          </div>
        </div>
      )}
    </section>
  );
}
