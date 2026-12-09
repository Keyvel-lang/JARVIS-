import {
  parsePhoneNumberFromString,
  type CountryCode,
  type NumberType,
  type PhoneNumber,
} from "libphonenumber-js/max";
import type {
  DetailedLocationBreakdown,
  PhoneTrackingReport,
} from "../types.ts";

export interface CountrySelectorOption {
  iso: CountryCode;
  name: string;
  dial: string;
}

export interface AmbiguousCountryAlternative {
  iso: CountryCode;
  name: string;
  dial: string;
  e164: string;
  internationalFormat: string;
}

export const COUNTRY_SELECTOR_OPTIONS: CountrySelectorOption[] = [
  { iso: "MX", name: "México", dial: "+52" },
  { iso: "US", name: "Estados Unidos", dial: "+1" },
  { iso: "CO", name: "Colombia", dial: "+57" },
  { iso: "PE", name: "Perú", dial: "+51" },
  { iso: "VE", name: "Venezuela", dial: "+58" },
  { iso: "CU", name: "Cuba", dial: "+53" },
  { iso: "DO", name: "República Dominicana", dial: "+1" },
  { iso: "PR", name: "Puerto Rico", dial: "+1" },
  { iso: "ES", name: "España", dial: "+34" },
  { iso: "AR", name: "Argentina", dial: "+54" },
  { iso: "CL", name: "Chile", dial: "+56" },
  { iso: "EC", name: "Ecuador", dial: "+593" },
  { iso: "GT", name: "Guatemala", dial: "+502" },
  { iso: "SV", name: "El Salvador", dial: "+503" },
  { iso: "HN", name: "Honduras", dial: "+504" },
  { iso: "NI", name: "Nicaragua", dial: "+505" },
  { iso: "CR", name: "Costa Rica", dial: "+506" },
  { iso: "PA", name: "Panamá", dial: "+507" },
  { iso: "BO", name: "Bolivia", dial: "+591" },
  { iso: "PY", name: "Paraguay", dial: "+595" },
  { iso: "UY", name: "Uruguay", dial: "+598" },
  { iso: "BR", name: "Brasil", dial: "+55" },
  { iso: "CA", name: "Canadá", dial: "+1" },
  { iso: "GB", name: "Reino Unido", dial: "+44" },
  { iso: "FR", name: "Francia", dial: "+33" },
  { iso: "DE", name: "Alemania", dial: "+49" },
  { iso: "IT", name: "Italia", dial: "+39" },
];

const TIMEZONE_TO_COUNTRY_MAP: Record<string, CountryCode> = {
  // México
  "America/Mexico_City": "MX",
  "America/Monterrey": "MX",
  "America/Tijuana": "MX",
  "America/Mexicali": "MX",
  "America/Santa_Isabel": "MX",
  "America/Ensenada": "MX",
  "America/Hermosillo": "MX",
  "America/Mazatlan": "MX",
  "America/Chihuahua": "MX",
  "America/Ciudad_Juarez": "MX",
  "America/Ojinaga": "MX",
  "America/Matamoros": "MX",
  "America/Bahia_Banderas": "MX",
  "America/Merida": "MX",
  "America/Cancun": "MX",
  // Estados Unidos
  "America/New_York": "US",
  "America/Detroit": "US",
  "America/Chicago": "US",
  "America/Denver": "US",
  "America/Boise": "US",
  "America/Phoenix": "US",
  "America/Los_Angeles": "US",
  "America/Anchorage": "US",
  "America/Juneau": "US",
  "Pacific/Honolulu": "US",
  // Canadá
  "America/Toronto": "CA",
  "America/Vancouver": "CA",
  "America/Edmonton": "CA",
  "America/Winnipeg": "CA",
  "America/Halifax": "CA",
  "America/St_Johns": "CA",
  // Caribe y Centroamérica
  "America/Santo_Domingo": "DO",
  "America/Puerto_Rico": "PR",
  "America/Havana": "CU",
  "America/Guatemala": "GT",
  "America/El_Salvador": "SV",
  "America/Tegucigalpa": "HN",
  "America/Managua": "NI",
  "America/Costa_Rica": "CR",
  "America/Panama": "PA",
  "America/Jamaica": "JM",
  // Sudamérica
  "America/Bogota": "CO",
  "America/Lima": "PE",
  "America/Caracas": "VE",
  "America/Guayaquil": "EC",
  "Pacific/Galapagos": "EC",
  "America/Santiago": "CL",
  "America/Punta_Arenas": "CL",
  "America/La_Paz": "BO",
  "America/Asuncion": "PY",
  "America/Montevideo": "UY",
  "America/Buenos_Aires": "AR",
  "America/Argentina/Buenos_Aires": "AR",
  "America/Argentina/Cordoba": "AR",
  "America/Argentina/Mendoza": "AR",
  "America/Argentina/Salta": "AR",
  "America/Argentina/Tucuman": "AR",
  "America/Sao_Paulo": "BR",
  "America/Manaus": "BR",
  "America/Fortaleza": "BR",
  "America/Recife": "BR",
  "America/Bahia": "BR",
  "America/Belem": "BR",
  "America/Cuiaba": "BR",
  // Europa
  "Europe/Madrid": "ES",
  "Atlantic/Canary": "ES",
  "Europe/London": "GB",
  "Europe/Paris": "FR",
  "Europe/Berlin": "DE",
  "Europe/Rome": "IT",
};

export function detectUserDefaultCountry(
  timezoneOverride?: string,
  localeOverride?: string
): CountryCode {
  try {
    const tz =
      timezoneOverride ||
      (typeof Intl !== "undefined"
        ? Intl.DateTimeFormat().resolvedOptions().timeZone
        : "");

    if (tz && !/^(?:UTC|GMT|Etc\/)/i.test(tz)) {
      if (TIMEZONE_TO_COUNTRY_MAP[tz]) {
        return TIMEZONE_TO_COUNTRY_MAP[tz];
      }
      if (tz.startsWith("America/Argentina/")) return "AR";
      if (
        tz.startsWith("America/Indiana/") ||
        tz.startsWith("America/Kentucky/") ||
        tz.startsWith("America/North_Dakota/")
      ) {
        return "US";
      }
    }

    const rawLocale =
      localeOverride ||
      (typeof navigator !== "undefined"
        ? navigator.languages?.[0] || navigator.language || ""
        : "");
    const regionMatch = rawLocale.match(/[-_]([A-Za-z]{2})\b/);
    const localeCountry = regionMatch?.[1]
      ? (regionMatch[1].toUpperCase() as CountryCode)
      : undefined;
    const isValidLocaleCountry = Boolean(
      localeCountry && COUNTRY_SELECTOR_OPTIONS.some((c) => c.iso === localeCountry)
    );

    if (isValidLocaleCountry && localeCountry) {
      return localeCountry;
    }
  } catch {
    // Fallback below
  }
  return "MX";
}

interface GeoHub {
  regionName: string;
  lat: number;
  lng: number;
  timezone: string;
  zoom: number;
}

// National overview coordinates use major populated capitals/telecom hubs (at zoom 5) rather than uninhabited jungles/deserts
const COUNTRY_DEFAULT_GEO: Record<
  string,
  GeoHub & { regulator: string; mobileCarriers: string }
> = {
  PE: { regionName: "Perú", lat: -12.0464, lng: -77.0428, timezone: "America/Lima", zoom: 5, regulator: "PE", mobileCarriers: "" },
  MX: { regionName: "México", lat: 19.4326, lng: -99.1332, timezone: "America/Mexico_City", zoom: 5, regulator: "MX", mobileCarriers: "" },
  CO: { regionName: "Colombia", lat: 4.711, lng: -74.0721, timezone: "America/Bogota", zoom: 5, regulator: "CO", mobileCarriers: "" },
  ES: { regionName: "España", lat: 40.4168, lng: -3.7038, timezone: "Europe/Madrid", zoom: 5, regulator: "ES", mobileCarriers: "" },
  AR: { regionName: "Argentina", lat: -34.6037, lng: -58.3816, timezone: "America/Argentina/Buenos_Aires", zoom: 5, regulator: "AR", mobileCarriers: "" },
  CL: { regionName: "Chile", lat: -33.4489, lng: -70.6693, timezone: "America/Santiago", zoom: 5, regulator: "CL", mobileCarriers: "" },
  US: { regionName: "Estados Unidos", lat: 38.9072, lng: -77.0369, timezone: "America/New_York", zoom: 4, regulator: "US", mobileCarriers: "" },
  CA: { regionName: "Canadá", lat: 45.4215, lng: -75.6972, timezone: "America/Toronto", zoom: 4, regulator: "CA", mobileCarriers: "" },
  EC: { regionName: "Ecuador", lat: -0.1807, lng: -78.4678, timezone: "America/Guayaquil", zoom: 6, regulator: "EC", mobileCarriers: "" },
  VE: { regionName: "Venezuela", lat: 10.4806, lng: -66.9036, timezone: "America/Caracas", zoom: 6, regulator: "VE", mobileCarriers: "" },
  CU: { regionName: "Cuba", lat: 23.1136, lng: -82.3666, timezone: "America/Havana", zoom: 6, regulator: "CU", mobileCarriers: "" },
  BO: { regionName: "Bolivia", lat: -16.4897, lng: -68.1193, timezone: "America/La_Paz", zoom: 6, regulator: "BO", mobileCarriers: "" },
  UY: { regionName: "Uruguay", lat: -34.9011, lng: -56.1645, timezone: "America/Montevideo", zoom: 7, regulator: "UY", mobileCarriers: "" },
  PY: { regionName: "Paraguay", lat: -25.2637, lng: -57.5759, timezone: "America/Asuncion", zoom: 6, regulator: "PY", mobileCarriers: "" },
  CR: { regionName: "Costa Rica", lat: 9.9281, lng: -84.0907, timezone: "America/Costa_Rica", zoom: 7, regulator: "CR", mobileCarriers: "" },
  PA: { regionName: "Panamá", lat: 8.9824, lng: -79.5199, timezone: "America/Panama", zoom: 7, regulator: "PA", mobileCarriers: "" },
  GT: { regionName: "Guatemala", lat: 14.6349, lng: -90.5069, timezone: "America/Guatemala", zoom: 7, regulator: "GT", mobileCarriers: "" },
  DO: { regionName: "República Dominicana", lat: 18.4861, lng: -69.9312, timezone: "America/Santo_Domingo", zoom: 7, regulator: "DO", mobileCarriers: "" },
  SV: { regionName: "El Salvador", lat: 13.6929, lng: -89.2182, timezone: "America/El_Salvador", zoom: 8, regulator: "SV", mobileCarriers: "" },
  HN: { regionName: "Honduras", lat: 14.0723, lng: -87.1921, timezone: "America/Tegucigalpa", zoom: 7, regulator: "HN", mobileCarriers: "" },
  NI: { regionName: "Nicaragua", lat: 12.115, lng: -86.2362, timezone: "America/Managua", zoom: 7, regulator: "NI", mobileCarriers: "" },
  PR: { regionName: "Puerto Rico", lat: 18.4655, lng: -66.1057, timezone: "America/Puerto_Rico", zoom: 8, regulator: "PR", mobileCarriers: "" },
  BR: { regionName: "Brasil", lat: -23.5505, lng: -46.6333, timezone: "America/Sao_Paulo", zoom: 4, regulator: "BR", mobileCarriers: "" },
  GB: { regionName: "Reino Unido", lat: 51.5072, lng: -0.1276, timezone: "Europe/London", zoom: 6, regulator: "GB", mobileCarriers: "" },
  FR: { regionName: "Francia", lat: 48.8566, lng: 2.3522, timezone: "Europe/Paris", zoom: 6, regulator: "FR", mobileCarriers: "" },
  DE: { regionName: "Alemania", lat: 52.52, lng: 13.405, timezone: "Europe/Berlin", zoom: 6, regulator: "DE", mobileCarriers: "" },
  IT: { regionName: "Italia", lat: 41.9028, lng: 12.4964, timezone: "Europe/Rome", zoom: 6, regulator: "IT", mobileCarriers: "" },
};

const PERU_FIXED_PREFIXES: Record<string, GeoHub> = {
  "1": { regionName: "Lima Metropolitana y Callao, Perú", lat: -12.0464, lng: -77.0428, timezone: "America/Lima", zoom: 11 },
  "41": { regionName: "Chachapoyas, Amazonas, Perú", lat: -6.2317, lng: -77.869, timezone: "America/Lima", zoom: 12 },
  "42": { regionName: "Tarapoto / Moyobamba, San Martín, Perú", lat: -6.4825, lng: -76.3727, timezone: "America/Lima", zoom: 11 },
  "43": { regionName: "Huaraz / Chimbote, Áncash, Perú", lat: -9.0753, lng: -78.5936, timezone: "America/Lima", zoom: 11 },
  "44": { regionName: "Trujillo, La Libertad, Perú", lat: -8.1116, lng: -79.0288, timezone: "America/Lima", zoom: 12 },
  "51": { regionName: "Puno / Juliaca, Puno, Perú", lat: -15.8402, lng: -70.0219, timezone: "America/Lima", zoom: 11 },
  "52": { regionName: "Tacna, Perú", lat: -18.0066, lng: -70.2463, timezone: "America/Lima", zoom: 12 },
  "53": { regionName: "Moquegua / Ilo, Perú", lat: -17.1927, lng: -70.9328, timezone: "America/Lima", zoom: 11 },
  "54": { regionName: "Arequipa, Perú", lat: -16.409, lng: -71.5375, timezone: "America/Lima", zoom: 12 },
  "56": { regionName: "Ica / Chincha / Pisco, Ica, Perú", lat: -14.0678, lng: -75.7286, timezone: "America/Lima", zoom: 11 },
  "61": { regionName: "Pucallpa, Ucayali, Perú", lat: -8.3791, lng: -74.5539, timezone: "America/Lima", zoom: 12 },
  "62": { regionName: "Huánuco / Tingo María, Huánuco, Perú", lat: -9.9306, lng: -76.2422, timezone: "America/Lima", zoom: 12 },
  "63": { regionName: "Cerro de Pasco / Oxapampa, Pasco, Perú", lat: -10.6675, lng: -76.2567, timezone: "America/Lima", zoom: 12 },
  "64": { regionName: "Huancayo / La Merced, Junín, Perú", lat: -12.0651, lng: -75.2049, timezone: "America/Lima", zoom: 12 },
  "65": { regionName: "Iquitos, Loreto, Perú", lat: -3.7437, lng: -73.2516, timezone: "America/Lima", zoom: 12 },
  "66": { regionName: "Ayacucho, Perú", lat: -13.1631, lng: -74.2236, timezone: "America/Lima", zoom: 12 },
  "67": { regionName: "Huancavelica, Perú", lat: -12.7862, lng: -74.9764, timezone: "America/Lima", zoom: 12 },
  "72": { regionName: "Tumbes, Perú", lat: -3.5669, lng: -80.4515, timezone: "America/Lima", zoom: 12 },
  "73": { regionName: "Piura / Sullana / Talara, Piura, Perú", lat: -5.1945, lng: -80.6328, timezone: "America/Lima", zoom: 12 },
  "74": { regionName: "Chiclayo / Lambayeque, Perú", lat: -6.7714, lng: -79.8409, timezone: "America/Lima", zoom: 12 },
  "76": { regionName: "Cajamarca / Jaén, Cajamarca, Perú", lat: -7.1617, lng: -78.5128, timezone: "America/Lima", zoom: 12 },
  "82": { regionName: "Puerto Maldonado, Madre de Dios, Perú", lat: -12.5933, lng: -69.1891, timezone: "America/Lima", zoom: 12 },
  "83": { regionName: "Abancay / Andahuaylas, Apurímac, Perú", lat: -13.6339, lng: -72.8814, timezone: "America/Lima", zoom: 11 },
  "84": { regionName: "Cusco, Perú", lat: -13.532, lng: -71.9675, timezone: "America/Lima", zoom: 12 },
};

const PERU_MOBILE_REGIONAL_SERIES: Record<string, GeoHub> = {
  "941": PERU_FIXED_PREFIXES["41"],
  "942": PERU_FIXED_PREFIXES["42"],
  "943": PERU_FIXED_PREFIXES["43"],
  "944": PERU_FIXED_PREFIXES["44"],
  "948": PERU_FIXED_PREFIXES["44"],
  "949": PERU_FIXED_PREFIXES["44"],
  "951": PERU_FIXED_PREFIXES["51"],
  "952": PERU_FIXED_PREFIXES["52"],
  "953": PERU_FIXED_PREFIXES["53"],
  "954": PERU_FIXED_PREFIXES["54"],
  "958": PERU_FIXED_PREFIXES["54"],
  "959": PERU_FIXED_PREFIXES["54"],
  "956": PERU_FIXED_PREFIXES["56"],
  "961": PERU_FIXED_PREFIXES["61"],
  "962": PERU_FIXED_PREFIXES["62"],
  "963": PERU_FIXED_PREFIXES["63"],
  "964": PERU_FIXED_PREFIXES["64"],
  "965": PERU_FIXED_PREFIXES["65"],
  "966": PERU_FIXED_PREFIXES["66"],
  "967": PERU_FIXED_PREFIXES["67"],
  "972": PERU_FIXED_PREFIXES["72"],
  "973": PERU_FIXED_PREFIXES["73"],
  "968": PERU_FIXED_PREFIXES["73"],
  "969": PERU_FIXED_PREFIXES["73"],
  "974": PERU_FIXED_PREFIXES["74"],
  "978": PERU_FIXED_PREFIXES["74"],
  "979": PERU_FIXED_PREFIXES["74"],
  "976": PERU_FIXED_PREFIXES["76"],
  "982": PERU_FIXED_PREFIXES["82"],
  "983": PERU_FIXED_PREFIXES["83"],
  "984": PERU_FIXED_PREFIXES["84"],
};

const CUBA_HAVANA_MUNICIPAL_PREFIXES: Record<string, GeoHub> = {
  "720": { regionName: "Miramar, Playa, La Habana, Cuba", lat: 23.1182, lng: -82.4314, timezone: "America/Havana", zoom: 14 },
  "721": { regionName: "Siboney / Cubanacán, Playa, La Habana, Cuba", lat: 23.0894, lng: -82.4597, timezone: "America/Havana", zoom: 14 },
  "726": { regionName: "Marianao, La Habana, Cuba", lat: 23.0792, lng: -82.4278, timezone: "America/Havana", zoom: 14 },
  "727": { regionName: "La Lisa, La Habana, Cuba", lat: 23.0558, lng: -82.4631, timezone: "America/Havana", zoom: 14 },
  "760": { regionName: "El Cerro, La Habana, Cuba", lat: 23.1086, lng: -82.3894, timezone: "America/Havana", zoom: 14 },
  "764": { regionName: "Santos Suárez / Lawton, Diez de Octubre, La Habana, Cuba", lat: 23.0928, lng: -82.3714, timezone: "America/Havana", zoom: 14 },
  "768": { regionName: "Santiago de las Vegas / Altahabana, Boyeros, La Habana, Cuba", lat: 23.0419, lng: -82.3936, timezone: "America/Havana", zoom: 13 },
  "769": { regionName: "Arroyo Naranjo, La Habana, Cuba", lat: 23.0339, lng: -82.3586, timezone: "America/Havana", zoom: 13 },
  "776": { regionName: "Alamar, Habana del Este, La Habana, Cuba", lat: 23.1628, lng: -82.2764, timezone: "America/Havana", zoom: 14 },
  "779": { regionName: "Guanabacoa / Regla, La Habana, Cuba", lat: 23.1244, lng: -82.3008, timezone: "America/Havana", zoom: 14 },
  "783": { regionName: "El Vedado, Plaza de la Revolución, La Habana, Cuba", lat: 23.1339, lng: -82.3964, timezone: "America/Havana", zoom: 14 },
  "786": { regionName: "Centro Habana / La Habana Vieja, La Habana, Cuba", lat: 23.1389, lng: -82.3589, timezone: "America/Havana", zoom: 14 },
  "787": { regionName: "Centro Habana / Plaza de la Revolución, La Habana, Cuba", lat: 23.1306, lng: -82.3781, timezone: "America/Havana", zoom: 14 },
};

const CUBA_FIXED_PREFIXES: Record<string, GeoHub> = {
  "7": { regionName: "La Habana, Cuba", lat: 23.1136, lng: -82.3666, timezone: "America/Havana", zoom: 12 },
  "48": { regionName: "Pinar del Río, Cuba", lat: 22.4175, lng: -83.6981, timezone: "America/Havana", zoom: 12 },
  "47": { regionName: "Artemisa / Mayabeque, Cuba", lat: 22.8136, lng: -82.7619, timezone: "America/Havana", zoom: 11 },
  "46": { regionName: "Nueva Gerona (Isla de la Juventud), Cuba", lat: 21.8833, lng: -82.8, timezone: "America/Havana", zoom: 12 },
  "45": { regionName: "Matanzas / Varadero / Cárdenas, Cuba", lat: 23.0411, lng: -81.5775, timezone: "America/Havana", zoom: 11 },
  "43": { regionName: "Cienfuegos, Cuba", lat: 22.1461, lng: -80.4356, timezone: "America/Havana", zoom: 12 },
  "42": { regionName: "Santa Clara, Villa Clara, Cuba", lat: 22.4069, lng: -79.9647, timezone: "America/Havana", zoom: 12 },
  "41": { regionName: "Sancti Spíritus / Trinidad, Cuba", lat: 21.9297, lng: -79.4425, timezone: "America/Havana", zoom: 12 },
  "33": { regionName: "Ciego de Ávila / Morón, Cuba", lat: 21.84, lng: -78.7619, timezone: "America/Havana", zoom: 12 },
  "32": { regionName: "Camagüey, Cuba", lat: 21.3808, lng: -77.9169, timezone: "America/Havana", zoom: 12 },
  "31": { regionName: "Las Tunas, Cuba", lat: 20.9617, lng: -76.9511, timezone: "America/Havana", zoom: 12 },
  "24": { regionName: "Holguín / Moa / Banes, Cuba", lat: 20.8872, lng: -76.2631, timezone: "America/Havana", zoom: 12 },
  "23": { regionName: "Bayamo / Manzanillo, Granma, Cuba", lat: 20.3792, lng: -76.6433, timezone: "America/Havana", zoom: 12 },
  "22": { regionName: "Santiago de Cuba, Cuba", lat: 20.0247, lng: -75.8219, timezone: "America/Havana", zoom: 12 },
  "21": { regionName: "Guantánamo / Baracoa, Cuba", lat: 20.1444, lng: -75.2092, timezone: "America/Havana", zoom: 12 },
};

const MEXICO_AREA_PREFIXES: Record<string, GeoHub> = {
  // 2-digit Metro NIRs
  "55": { regionName: "Ciudad de México (CDMX), México", lat: 19.4326, lng: -99.1332, timezone: "America/Mexico_City", zoom: 11 },
  "56": { regionName: "Ciudad de México y Zona Metropolitana, México", lat: 19.4326, lng: -99.1332, timezone: "America/Mexico_City", zoom: 11 },
  "33": { regionName: "Guadalajara / Zapopan, Jalisco, México", lat: 20.6597, lng: -103.3496, timezone: "America/Mexico_City", zoom: 11 },
  "81": { regionName: "Monterrey y Zona Metropolitana, Nuevo León, México", lat: 25.6866, lng: -100.3161, timezone: "America/Monterrey", zoom: 11 },
  // Baja California y Baja California Sur
  "664": { regionName: "Tijuana, Baja California, México", lat: 32.5149, lng: -117.0382, timezone: "America/Tijuana", zoom: 12 },
  "686": { regionName: "Mexicali, Baja California, México", lat: 32.6245, lng: -115.4523, timezone: "America/Tijuana", zoom: 12 },
  "646": { regionName: "Ensenada, Baja California, México", lat: 31.8667, lng: -116.5964, timezone: "America/Tijuana", zoom: 12 },
  "661": { regionName: "Playas de Rosarito, Baja California, México", lat: 32.3661, lng: -117.0618, timezone: "America/Tijuana", zoom: 12 },
  "665": { regionName: "Tecate, Baja California, México", lat: 32.5772, lng: -116.6253, timezone: "America/Tijuana", zoom: 12 },
  "616": { regionName: "San Quintín, Baja California, México", lat: 30.5603, lng: -115.9447, timezone: "America/Tijuana", zoom: 12 },
  "658": { regionName: "San Felipe / Valle de Mexicali, Baja California, México", lat: 32.65, lng: -114.8, timezone: "America/Tijuana", zoom: 11 },
  "612": { regionName: "La Paz, Baja California Sur, México", lat: 24.1426, lng: -110.3128, timezone: "America/Mazatlan", zoom: 12 },
  "624": { regionName: "Los Cabos (Cabo San Lucas / San José del Cabo), BCS, México", lat: 22.8905, lng: -109.9167, timezone: "America/Mazatlan", zoom: 12 },
  "613": { regionName: "Ciudad Constitución / Loreto, BCS, México", lat: 25.0322, lng: -111.6703, timezone: "America/Mazatlan", zoom: 11 },
  "615": { regionName: "Guerrero Negro / Mulegé, BCS, México", lat: 27.9711, lng: -114.0372, timezone: "America/Mazatlan", zoom: 12 },
  // Sonora y Sinaloa
  "662": { regionName: "Hermosillo, Sonora, México", lat: 29.0729, lng: -110.9559, timezone: "America/Hermosillo", zoom: 12 },
  "631": { regionName: "Heroica Nogales, Sonora, México", lat: 31.3086, lng: -110.9458, timezone: "America/Hermosillo", zoom: 12 },
  "644": { regionName: "Ciudad Obregón (Cajeme), Sonora, México", lat: 27.4828, lng: -109.9304, timezone: "America/Hermosillo", zoom: 12 },
  "622": { regionName: "Guaymas / San Carlos, Sonora, México", lat: 27.9192, lng: -110.8975, timezone: "America/Hermosillo", zoom: 12 },
  "642": { regionName: "Navojoa, Sonora, México", lat: 27.0706, lng: -109.4437, timezone: "America/Hermosillo", zoom: 12 },
  "653": { regionName: "San Luis Río Colorado, Sonora, México", lat: 32.4561, lng: -114.7719, timezone: "America/Hermosillo", zoom: 12 },
  "638": { regionName: "Puerto Peñasco, Sonora, México", lat: 31.3168, lng: -113.5365, timezone: "America/Hermosillo", zoom: 12 },
  "637": { regionName: "Heroica Caborca, Sonora, México", lat: 30.7161, lng: -112.1558, timezone: "America/Hermosillo", zoom: 12 },
  "633": { regionName: "Agua Prieta, Sonora, México", lat: 31.3278, lng: -109.5489, timezone: "America/Hermosillo", zoom: 12 },
  "645": { regionName: "Cananea, Sonora, México", lat: 30.9853, lng: -110.2897, timezone: "America/Hermosillo", zoom: 12 },
  "632": { regionName: "Magdalena de Kino, Sonora, México", lat: 30.6281, lng: -110.9639, timezone: "America/Hermosillo", zoom: 12 },
  "641": { regionName: "Santa Ana / Benjamín Hill, Sonora, México", lat: 30.5419, lng: -111.1194, timezone: "America/Hermosillo", zoom: 12 },
  "647": { regionName: "Huatabampo / Álamos, Sonora, México", lat: 26.8272, lng: -109.6422, timezone: "America/Hermosillo", zoom: 12 },
  "667": { regionName: "Culiacán, Sinaloa, México", lat: 24.8091, lng: -107.394, timezone: "America/Mazatlan", zoom: 12 },
  "669": { regionName: "Mazatlán, Sinaloa, México", lat: 23.2494, lng: -106.4111, timezone: "America/Mazatlan", zoom: 12 },
  "668": { regionName: "Los Mochis (Ahome), Sinaloa, México", lat: 25.7905, lng: -108.993, timezone: "America/Mazatlan", zoom: 12 },
  "687": { regionName: "Guasave, Sinaloa, México", lat: 25.5675, lng: -108.4678, timezone: "America/Mazatlan", zoom: 12 },
  "673": { regionName: "Guamúchil, Sinaloa, México", lat: 25.4586, lng: -108.0772, timezone: "America/Mazatlan", zoom: 12 },
  "694": { regionName: "El Rosario, Sinaloa, México", lat: 22.9922, lng: -105.8586, timezone: "America/Mazatlan", zoom: 12 },
  "695": { regionName: "Escuinapa, Sinaloa, México", lat: 22.8339, lng: -105.7783, timezone: "America/Mazatlan", zoom: 12 },
  // Chihuahua, Durango, Coahuila, Nuevo León y Tamaulipas
  "656": { regionName: "Ciudad Juárez, Chihuahua, México", lat: 31.6904, lng: -106.4245, timezone: "America/Ciudad_Juarez", zoom: 12 },
  "614": { regionName: "Chihuahua Capital, Chihuahua, México", lat: 28.6353, lng: -106.0889, timezone: "America/Chihuahua", zoom: 12 },
  "625": { regionName: "Ciudad Cuauhtémoc, Chihuahua, México", lat: 28.405, lng: -106.866, timezone: "America/Chihuahua", zoom: 12 },
  "639": { regionName: "Delicias, Chihuahua, México", lat: 28.1901, lng: -105.4701, timezone: "America/Chihuahua", zoom: 12 },
  "627": { regionName: "Hidalgo del Parral, Chihuahua, México", lat: 26.9322, lng: -105.6664, timezone: "America/Chihuahua", zoom: 12 },
  "636": { regionName: "Nuevo Casas Grandes, Chihuahua, México", lat: 30.4158, lng: -107.9122, timezone: "America/Chihuahua", zoom: 12 },
  "648": { regionName: "Ciudad Camargo, Chihuahua, México", lat: 27.6858, lng: -105.1714, timezone: "America/Chihuahua", zoom: 12 },
  "626": { regionName: "Ojinaga, Chihuahua, México", lat: 29.5644, lng: -104.4164, timezone: "America/Ojinaga", zoom: 12 },
  "618": { regionName: "Victoria de Durango, Durango, México", lat: 24.0277, lng: -104.6532, timezone: "America/Monterrey", zoom: 12 },
  "674": { regionName: "Santiago Papasquiaro, Durango, México", lat: 25.0442, lng: -105.4192, timezone: "America/Monterrey", zoom: 12 },
  "871": { regionName: "Torreón / Gómez Palacio (La Laguna), Coahuila-Durango, México", lat: 25.5428, lng: -103.4068, timezone: "America/Monterrey", zoom: 12 },
  "844": { regionName: "Saltillo / Ramos Arizpe, Coahuila, México", lat: 25.4232, lng: -101.0053, timezone: "America/Monterrey", zoom: 12 },
  "866": { regionName: "Monclova / Frontera, Coahuila, México", lat: 26.9069, lng: -101.4206, timezone: "America/Monterrey", zoom: 12 },
  "878": { regionName: "Piedras Negras, Coahuila, México", lat: 28.7001, lng: -100.5235, timezone: "America/Matamoros", zoom: 12 },
  "877": { regionName: "Ciudad Acuña, Coahuila, México", lat: 29.3242, lng: -100.9522, timezone: "America/Matamoros", zoom: 12 },
  "861": { regionName: "Sabinas / Nueva Rosita, Coahuila, México", lat: 27.855, lng: -101.1194, timezone: "America/Monterrey", zoom: 12 },
  "862": { regionName: "Allende / Nava, Coahuila, México", lat: 28.3444, lng: -100.8542, timezone: "America/Matamoros", zoom: 12 },
  "821": { regionName: "Linares, Nuevo León, México", lat: 24.8583, lng: -99.5667, timezone: "America/Monterrey", zoom: 12 },
  "826": { regionName: "Montemorelos / Allende, Nuevo León, México", lat: 25.1872, lng: -99.8267, timezone: "America/Monterrey", zoom: 12 },
  "828": { regionName: "Cadereyta Jiménez, Nuevo León, México", lat: 25.5889, lng: -99.9944, timezone: "America/Monterrey", zoom: 12 },
  "867": { regionName: "Nuevo Laredo, Tamaulipas, México", lat: 27.4763, lng: -99.5164, timezone: "America/Matamoros", zoom: 12 },
  "899": { regionName: "Reynosa, Tamaulipas, México", lat: 26.0806, lng: -98.2884, timezone: "America/Matamoros", zoom: 12 },
  "868": { regionName: "Heroica Matamoros, Tamaulipas, México", lat: 25.869, lng: -97.5027, timezone: "America/Matamoros", zoom: 12 },
  "834": { regionName: "Ciudad Victoria, Tamaulipas, México", lat: 23.7369, lng: -99.1411, timezone: "America/Monterrey", zoom: 12 },
  "833": { regionName: "Tampico / Ciudad Madero / Altamira, Tamaulipas, México", lat: 22.2331, lng: -97.8611, timezone: "America/Monterrey", zoom: 12 },
  "831": { regionName: "Ciudad Mante, Tamaulipas, México", lat: 22.7425, lng: -98.9722, timezone: "America/Monterrey", zoom: 12 },
  "894": { regionName: "Valle Hermoso, Tamaulipas, México", lat: 25.6722, lng: -97.8131, timezone: "America/Matamoros", zoom: 12 },
  // Occidente y Bajío
  "322": { regionName: "Puerto Vallarta / Bahía de Banderas, Jalisco-Nayarit, México", lat: 20.6534, lng: -105.2253, timezone: "America/Mexico_City", zoom: 12 },
  "341": { regionName: "Ciudad Guzmán (Zapotlán el Grande), Jalisco, México", lat: 19.7047, lng: -103.4617, timezone: "America/Mexico_City", zoom: 12 },
  "378": { regionName: "Tepatitlán de Morelos, Jalisco, México", lat: 20.8169, lng: -102.7639, timezone: "America/Mexico_City", zoom: 12 },
  "392": { regionName: "Ocotlán, Jalisco, México", lat: 20.3556, lng: -102.7736, timezone: "America/Mexico_City", zoom: 12 },
  "474": { regionName: "Lagos de Moreno, Jalisco, México", lat: 21.3569, lng: -101.9328, timezone: "America/Mexico_City", zoom: 12 },
  "348": { regionName: "Arandas, Jalisco, México", lat: 20.7053, lng: -102.3464, timezone: "America/Mexico_City", zoom: 12 },
  "317": { regionName: "Autlán de Navarro, Jalisco, México", lat: 19.7722, lng: -104.3664, timezone: "America/Mexico_City", zoom: 12 },
  "311": { regionName: "Tepic, Nayarit, México", lat: 21.5042, lng: -104.8946, timezone: "America/Mazatlan", zoom: 12 },
  "323": { regionName: "Santiago Ixcuintla / Tuxpan, Nayarit, México", lat: 21.8125, lng: -105.2083, timezone: "America/Mazatlan", zoom: 12 },
  "312": { regionName: "Colima / Villa de Álvarez, Colima, México", lat: 19.2433, lng: -103.725, timezone: "America/Mexico_City", zoom: 12 },
  "314": { regionName: "Manzanillo, Colima, México", lat: 19.0544, lng: -104.3188, timezone: "America/Mexico_City", zoom: 12 },
  "313": { regionName: "Tecomán, Colima, México", lat: 18.9142, lng: -103.8753, timezone: "America/Mexico_City", zoom: 12 },
  "443": { regionName: "Morelia, Michoacán, México", lat: 19.706, lng: -101.195, timezone: "America/Mexico_City", zoom: 12 },
  "452": { regionName: "Uruapan, Michoacán, México", lat: 19.4208, lng: -102.0628, timezone: "America/Mexico_City", zoom: 12 },
  "351": { regionName: "Zamora / Jacona, Michoacán, México", lat: 19.9855, lng: -102.2839, timezone: "America/Mexico_City", zoom: 12 },
  "753": { regionName: "Ciudad Lázaro Cárdenas, Michoacán, México", lat: 17.9583, lng: -102.1931, timezone: "America/Mexico_City", zoom: 12 },
  "453": { regionName: "Apatzingán, Michoacán, México", lat: 19.0886, lng: -102.3508, timezone: "America/Mexico_City", zoom: 12 },
  "352": { regionName: "La Piedad, Michoacán, México", lat: 20.3422, lng: -102.0211, timezone: "America/Mexico_City", zoom: 12 },
  "353": { regionName: "Sahuayo / Jiquilpan, Michoacán, México", lat: 20.0583, lng: -102.7167, timezone: "America/Mexico_City", zoom: 12 },
  "715": { regionName: "Heroica Zitácuaro, Michoacán, México", lat: 19.4361, lng: -100.3572, timezone: "America/Mexico_City", zoom: 12 },
  "434": { regionName: "Pátzcuaro, Michoacán, México", lat: 19.5158, lng: -101.6089, timezone: "America/Mexico_City", zoom: 12 },
  "477": { regionName: "León, Guanajuato, México", lat: 21.125, lng: -101.686, timezone: "America/Mexico_City", zoom: 12 },
  "462": { regionName: "Irapuato, Guanajuato, México", lat: 20.6767, lng: -101.3563, timezone: "America/Mexico_City", zoom: 12 },
  "461": { regionName: "Celaya, Guanajuato, México", lat: 20.5235, lng: -100.8157, timezone: "America/Mexico_City", zoom: 12 },
  "464": { regionName: "Salamanca, Guanajuato, México", lat: 20.5739, lng: -101.1958, timezone: "America/Mexico_City", zoom: 12 },
  "472": { regionName: "Silao, Guanajuato, México", lat: 20.9439, lng: -101.4269, timezone: "America/Mexico_City", zoom: 12 },
  "473": { regionName: "Guanajuato Capital, Guanajuato, México", lat: 21.019, lng: -101.2574, timezone: "America/Mexico_City", zoom: 12 },
  "415": { regionName: "San Miguel de Allende, Guanajuato, México", lat: 20.9144, lng: -100.7452, timezone: "America/Mexico_City", zoom: 12 },
  "418": { regionName: "Dolores Hidalgo, Guanajuato, México", lat: 21.1561, lng: -100.9314, timezone: "America/Mexico_City", zoom: 12 },
  "469": { regionName: "Pénjamo, Guanajuato, México", lat: 20.4314, lng: -101.7222, timezone: "America/Mexico_City", zoom: 12 },
  "449": { regionName: "Aguascalientes, Aguascalientes, México", lat: 21.8853, lng: -102.2916, timezone: "America/Mexico_City", zoom: 12 },
  "492": { regionName: "Zacatecas / Guadalupe, Zacatecas, México", lat: 22.7709, lng: -102.5832, timezone: "America/Mexico_City", zoom: 12 },
  "493": { regionName: "Fresnillo, Zacatecas, México", lat: 23.175, lng: -102.8686, timezone: "America/Mexico_City", zoom: 12 },
  "444": { regionName: "San Luis Potosí, SLP, México", lat: 22.1565, lng: -100.9855, timezone: "America/Mexico_City", zoom: 12 },
  "481": { regionName: "Ciudad Valles, San Luis Potosí, México", lat: 21.9869, lng: -99.0139, timezone: "America/Mexico_City", zoom: 12 },
  "487": { regionName: "Rioverde, San Luis Potosí, México", lat: 21.9308, lng: -99.9919, timezone: "America/Mexico_City", zoom: 12 },
  "488": { regionName: "Matehuala, San Luis Potosí, México", lat: 23.6486, lng: -100.6436, timezone: "America/Mexico_City", zoom: 12 },
  "442": { regionName: "Santiago de Querétaro, Querétaro, México", lat: 20.5888, lng: -100.3899, timezone: "America/Mexico_City", zoom: 12 },
  "427": { regionName: "San Juan del Río, Querétaro, México", lat: 20.3889, lng: -99.9961, timezone: "America/Mexico_City", zoom: 12 },
  // Centro, Sur y Sureste
  "722": { regionName: "Toluca / Metepec, Estado de México, México", lat: 19.2826, lng: -99.6557, timezone: "America/Mexico_City", zoom: 12 },
  "595": { regionName: "Texcoco, Estado de México, México", lat: 19.5119, lng: -98.8825, timezone: "America/Mexico_City", zoom: 12 },
  "594": { regionName: "Teotihuacán / Otumba, Estado de México, México", lat: 19.6861, lng: -98.8717, timezone: "America/Mexico_City", zoom: 12 },
  "591": { regionName: "Zumpango, Estado de México, México", lat: 19.7969, lng: -99.0994, timezone: "America/Mexico_City", zoom: 12 },
  "712": { regionName: "Atlacomulco, Estado de México, México", lat: 19.7994, lng: -99.8736, timezone: "America/Mexico_City", zoom: 12 },
  "726": { regionName: "Valle de Bravo, Estado de México, México", lat: 19.195, lng: -100.1319, timezone: "America/Mexico_City", zoom: 12 },
  "771": { regionName: "Pachuca de Soto, Hidalgo, México", lat: 20.1011, lng: -98.7591, timezone: "America/Mexico_City", zoom: 12 },
  "775": { regionName: "Tulancingo, Hidalgo, México", lat: 20.0836, lng: -98.3631, timezone: "America/Mexico_City", zoom: 12 },
  "773": { regionName: "Tula de Allende, Hidalgo, México", lat: 20.0528, lng: -99.3422, timezone: "America/Mexico_City", zoom: 12 },
  "779": { regionName: "Tizayuca, Hidalgo, México", lat: 19.8406, lng: -98.9803, timezone: "America/Mexico_City", zoom: 12 },
  "777": { regionName: "Cuernavaca / Jiutepec, Morelos, México", lat: 18.9242, lng: -99.2216, timezone: "America/Mexico_City", zoom: 12 },
  "735": { regionName: "Cuautla, Morelos, México", lat: 18.8122, lng: -98.9558, timezone: "America/Mexico_City", zoom: 12 },
  "734": { regionName: "Jojutla / Zacatepec, Morelos, México", lat: 18.615, lng: -99.1806, timezone: "America/Mexico_City", zoom: 12 },
  "222": { regionName: "Heroica Puebla de Zaragoza / Cholula, Puebla, México", lat: 19.0414, lng: -98.2063, timezone: "America/Mexico_City", zoom: 12 },
  "238": { regionName: "Tehuacán, Puebla, México", lat: 18.4629, lng: -97.3929, timezone: "America/Mexico_City", zoom: 12 },
  "244": { regionName: "Atlixco, Puebla, México", lat: 18.9086, lng: -98.4319, timezone: "America/Mexico_City", zoom: 12 },
  "248": { regionName: "San Martín Texmelucan, Puebla, México", lat: 19.2842, lng: -98.4344, timezone: "America/Mexico_City", zoom: 12 },
  "231": { regionName: "Teziutlán, Puebla, México", lat: 19.8175, lng: -97.3597, timezone: "America/Mexico_City", zoom: 12 },
  "764": { regionName: "Huauchinango / Xicotepec, Puebla, México", lat: 20.1753, lng: -98.0539, timezone: "America/Mexico_City", zoom: 12 },
  "246": { regionName: "Tlaxcala / Chiautempan, Tlaxcala, México", lat: 19.3139, lng: -98.2404, timezone: "America/Mexico_City", zoom: 12 },
  "241": { regionName: "Apizaco, Tlaxcala, México", lat: 19.415, lng: -98.1408, timezone: "America/Mexico_City", zoom: 12 },
  "228": { regionName: "Xalapa, Veracruz, México", lat: 19.5438, lng: -96.9102, timezone: "America/Mexico_City", zoom: 12 },
  "229": { regionName: "Veracruz / Boca del Río, Veracruz, México", lat: 19.1738, lng: -96.1342, timezone: "America/Mexico_City", zoom: 12 },
  "921": { regionName: "Coatzacoalcos, Veracruz, México", lat: 18.1449, lng: -94.4395, timezone: "America/Mexico_City", zoom: 12 },
  "922": { regionName: "Minatitlán, Veracruz, México", lat: 17.9939, lng: -94.5467, timezone: "America/Mexico_City", zoom: 12 },
  "782": { regionName: "Poza Rica, Veracruz, México", lat: 20.5333, lng: -97.45, timezone: "America/Mexico_City", zoom: 12 },
  "783": { regionName: "Tuxpan, Veracruz, México", lat: 20.9578, lng: -97.4081, timezone: "America/Mexico_City", zoom: 12 },
  "271": { regionName: "Córdoba, Veracruz, México", lat: 18.8842, lng: -96.9256, timezone: "America/Mexico_City", zoom: 12 },
  "272": { regionName: "Orizaba, Veracruz, México", lat: 18.8505, lng: -97.1036, timezone: "America/Mexico_City", zoom: 12 },
  "294": { regionName: "San Andrés Tuxtla, Veracruz, México", lat: 18.4486, lng: -95.2128, timezone: "America/Mexico_City", zoom: 12 },
  "232": { regionName: "Martínez de la Torre, Veracruz, México", lat: 20.0642, lng: -97.0619, timezone: "America/Mexico_City", zoom: 12 },
  "744": { regionName: "Acapulco de Juárez, Guerrero, México", lat: 16.8531, lng: -99.8237, timezone: "America/Mexico_City", zoom: 12 },
  "747": { regionName: "Chilpancingo, Guerrero, México", lat: 17.5515, lng: -99.5006, timezone: "America/Mexico_City", zoom: 12 },
  "755": { regionName: "Ixtapa-Zihuatanejo, Guerrero, México", lat: 17.6417, lng: -101.5515, timezone: "America/Mexico_City", zoom: 12 },
  "733": { regionName: "Iguala de la Independencia, Guerrero, México", lat: 18.3444, lng: -99.5397, timezone: "America/Mexico_City", zoom: 12 },
  "762": { regionName: "Taxco de Alarcón, Guerrero, México", lat: 18.5564, lng: -99.605, timezone: "America/Mexico_City", zoom: 12 },
  "951": { regionName: "Oaxaca de Juárez, Oaxaca, México", lat: 17.0732, lng: -96.7266, timezone: "America/Mexico_City", zoom: 12 },
  "287": { regionName: "San Juan Bautista Tuxtepec, Oaxaca, México", lat: 18.0858, lng: -96.1244, timezone: "America/Mexico_City", zoom: 12 },
  "971": { regionName: "Salina Cruz / Juchitán / Tehuantepec, Oaxaca, México", lat: 16.1825, lng: -95.1958, timezone: "America/Mexico_City", zoom: 11 },
  "954": { regionName: "Puerto Escondido, Oaxaca, México", lat: 15.8719, lng: -97.0767, timezone: "America/Mexico_City", zoom: 12 },
  "958": { regionName: "Bahías de Huatulco, Oaxaca, México", lat: 15.7689, lng: -96.1353, timezone: "America/Mexico_City", zoom: 12 },
  "953": { regionName: "Heroica Ciudad de Huajuapan de León, Oaxaca, México", lat: 17.8069, lng: -97.7764, timezone: "America/Mexico_City", zoom: 12 },
  "961": { regionName: "Tuxtla Gutiérrez, Chiapas, México", lat: 16.7516, lng: -93.1029, timezone: "America/Mexico_City", zoom: 12 },
  "962": { regionName: "Tapachula, Chiapas, México", lat: 14.9044, lng: -92.2608, timezone: "America/Mexico_City", zoom: 12 },
  "967": { regionName: "San Cristóbal de las Casas, Chiapas, México", lat: 16.737, lng: -92.6376, timezone: "America/Mexico_City", zoom: 12 },
  "963": { regionName: "Comitán de Domínguez, Chiapas, México", lat: 16.2511, lng: -92.1342, timezone: "America/Mexico_City", zoom: 12 },
  "916": { regionName: "Palenque, Chiapas, México", lat: 17.5092, lng: -91.9825, timezone: "America/Mexico_City", zoom: 12 },
  "993": { regionName: "Villahermosa, Tabasco, México", lat: 17.9892, lng: -92.9475, timezone: "America/Mexico_City", zoom: 12 },
  "933": { regionName: "Comalcalco / Paraíso, Tabasco, México", lat: 18.2636, lng: -93.2239, timezone: "America/Mexico_City", zoom: 12 },
  "937": { regionName: "Heroica Cárdenas, Tabasco, México", lat: 17.9897, lng: -93.3753, timezone: "America/Mexico_City", zoom: 12 },
  "981": { regionName: "San Francisco de Campeche, Campeche, México", lat: 19.8301, lng: -90.5349, timezone: "America/Merida", zoom: 12 },
  "938": { regionName: "Ciudad del Carmen, Campeche, México", lat: 18.6514, lng: -91.832, timezone: "America/Merida", zoom: 12 },
  "999": { regionName: "Mérida, Yucatán, México", lat: 20.9674, lng: -89.5926, timezone: "America/Merida", zoom: 12 },
  "985": { regionName: "Valladolid, Yucatán, México", lat: 20.6896, lng: -88.2022, timezone: "America/Merida", zoom: 12 },
  "986": { regionName: "Tizimín, Yucatán, México", lat: 21.1425, lng: -88.1511, timezone: "America/Merida", zoom: 12 },
  "998": { regionName: "Cancún, Quintana Roo, México", lat: 21.1619, lng: -86.8515, timezone: "America/Cancun", zoom: 12 },
  "984": { regionName: "Playa del Carmen / Tulum (Riviera Maya), Quintana Roo, México", lat: 20.6296, lng: -87.0739, timezone: "America/Cancun", zoom: 12 },
  "987": { regionName: "Cozumel, Quintana Roo, México", lat: 20.5083, lng: -86.9458, timezone: "America/Cancun", zoom: 12 },
  "983": { regionName: "Chetumal, Quintana Roo, México", lat: 18.5002, lng: -88.2961, timezone: "America/Cancun", zoom: 12 },
};

const COLOMBIA_FIXED_PREFIXES: Record<string, GeoHub> = {
  "601": { regionName: "Bogotá D.C. y Cundinamarca, Colombia", lat: 4.711, lng: -74.0721, timezone: "America/Bogota", zoom: 11 },
  "602": { regionName: "Cali, Valle del Cauca, Cauca y Nariño, Colombia", lat: 3.4516, lng: -76.532, timezone: "America/Bogota", zoom: 11 },
  "604": { regionName: "Medellín y Antioquia, Colombia", lat: 6.2442, lng: -75.5812, timezone: "America/Bogota", zoom: 11 },
  "605": { regionName: "Barranquilla, Cartagena y Región Caribe, Colombia", lat: 10.9685, lng: -74.7813, timezone: "America/Bogota", zoom: 10 },
  "606": { regionName: "Pereira, Manizales y Armenia (Eje Cafetero), Colombia", lat: 4.8133, lng: -75.6961, timezone: "America/Bogota", zoom: 10 },
  "607": { regionName: "Bucaramanga, Cúcuta y Santanderes, Colombia", lat: 7.1193, lng: -73.1227, timezone: "America/Bogota", zoom: 10 },
  "608": { regionName: "Ibagué, Villavicencio y Neiva, Colombia", lat: 4.4389, lng: -75.2322, timezone: "America/Bogota", zoom: 10 },
};

const VENEZUELA_AREA_PREFIXES: Record<string, GeoHub> = {
  "212": { regionName: "Caracas (Distrito Capital y Miranda), Venezuela", lat: 10.4806, lng: -66.9036, timezone: "America/Caracas", zoom: 12 },
  "234": { regionName: "Guarenas / Guatire / Caucagua, Miranda, Venezuela", lat: 10.4703, lng: -66.6167, timezone: "America/Caracas", zoom: 11 },
  "239": { regionName: "Los Valles del Tuy (Charallave / Cúa / Ocumare), Miranda, Venezuela", lat: 10.2425, lng: -66.8622, timezone: "America/Caracas", zoom: 12 },
  "241": { regionName: "Valencia, Carabobo, Venezuela", lat: 10.162, lng: -68.0077, timezone: "America/Caracas", zoom: 12 },
  "242": { regionName: "Puerto Cabello / Morón, Carabobo, Venezuela", lat: 10.4731, lng: -68.0125, timezone: "America/Caracas", zoom: 12 },
  "243": { regionName: "Maracay, Aragua, Venezuela", lat: 10.2469, lng: -67.5958, timezone: "America/Caracas", zoom: 12 },
  "244": { regionName: "Turmero / Cagua / La Victoria, Aragua, Venezuela", lat: 10.2286, lng: -67.4742, timezone: "America/Caracas", zoom: 12 },
  "245": { regionName: "Guacara / San Joaquín / Mariara, Carabobo, Venezuela", lat: 10.2289, lng: -67.8769, timezone: "America/Caracas", zoom: 12 },
  "246": { regionName: "San Juan de los Morros / Valle de la Pascua, Guárico, Venezuela", lat: 9.9115, lng: -67.3538, timezone: "America/Caracas", zoom: 11 },
  "247": { regionName: "San Fernando de Apure, Apure, Venezuela", lat: 7.8878, lng: -67.4724, timezone: "America/Caracas", zoom: 12 },
  "248": { regionName: "Puerto Ayacucho, Amazonas, Venezuela", lat: 5.6639, lng: -67.6236, timezone: "America/Caracas", zoom: 12 },
  "251": { regionName: "Barquisimeto / Cabudare, Lara, Venezuela", lat: 10.0647, lng: -69.357, timezone: "America/Caracas", zoom: 12 },
  "252": { regionName: "Carora, Lara, Venezuela", lat: 10.1755, lng: -70.0828, timezone: "America/Caracas", zoom: 12 },
  "254": { regionName: "San Felipe, Yaracuy, Venezuela", lat: 10.3399, lng: -68.7425, timezone: "America/Caracas", zoom: 12 },
  "255": { regionName: "Acarigua / Araure, Portuguesa, Venezuela", lat: 9.5547, lng: -69.1956, timezone: "America/Caracas", zoom: 12 },
  "257": { regionName: "Guanare, Portuguesa, Venezuela", lat: 9.0418, lng: -69.7421, timezone: "America/Caracas", zoom: 12 },
  "258": { regionName: "San Carlos / Tinaquillo, Cojedes, Venezuela", lat: 9.6612, lng: -68.5827, timezone: "America/Caracas", zoom: 12 },
  "261": { regionName: "Maracaibo / San Francisco, Zulia, Venezuela", lat: 10.6545, lng: -71.6406, timezone: "America/Caracas", zoom: 12 },
  "264": { regionName: "Cabimas / Santa Rita, Zulia, Venezuela", lat: 10.3983, lng: -71.4461, timezone: "America/Caracas", zoom: 12 },
  "265": { regionName: "Ciudad Ojeda / Lagunillas, Zulia, Venezuela", lat: 10.1964, lng: -71.3083, timezone: "America/Caracas", zoom: 12 },
  "268": { regionName: "Coro, Falcón, Venezuela", lat: 11.4045, lng: -69.6734, timezone: "America/Caracas", zoom: 12 },
  "269": { regionName: "Punto Fijo (Paraguaná), Falcón, Venezuela", lat: 11.6915, lng: -70.1996, timezone: "America/Caracas", zoom: 12 },
  "271": { regionName: "Valera, Trujillo, Venezuela", lat: 9.3178, lng: -70.6036, timezone: "America/Caracas", zoom: 12 },
  "272": { regionName: "Trujillo / Boconó, Trujillo, Venezuela", lat: 9.3667, lng: -70.4333, timezone: "America/Caracas", zoom: 12 },
  "273": { regionName: "Barinas, Barinas, Venezuela", lat: 8.6226, lng: -70.2075, timezone: "America/Caracas", zoom: 12 },
  "274": { regionName: "Mérida, Mérida, Venezuela", lat: 8.5897, lng: -71.1561, timezone: "America/Caracas", zoom: 12 },
  "275": { regionName: "El Vigía, Mérida, Venezuela", lat: 8.6139, lng: -71.6528, timezone: "America/Caracas", zoom: 12 },
  "276": { regionName: "San Cristóbal, Táchira, Venezuela", lat: 7.7669, lng: -72.225, timezone: "America/Caracas", zoom: 12 },
  "281": { regionName: "Barcelona / Puerto La Cruz / Lechería, Anzoátegui, Venezuela", lat: 10.1362, lng: -64.6862, timezone: "America/Caracas", zoom: 12 },
  "282": { regionName: "Anaco / Cantaura, Anzoátegui, Venezuela", lat: 9.4389, lng: -64.4728, timezone: "America/Caracas", zoom: 12 },
  "283": { regionName: "El Tigre / Guanipa, Anzoátegui, Venezuela", lat: 8.8875, lng: -64.2454, timezone: "America/Caracas", zoom: 12 },
  "285": { regionName: "Ciudad Bolívar, Bolívar, Venezuela", lat: 8.1222, lng: -63.5497, timezone: "America/Caracas", zoom: 12 },
  "286": { regionName: "Ciudad Guayana (Puerto Ordaz / San Félix), Bolívar, Venezuela", lat: 8.2882, lng: -62.7351, timezone: "America/Caracas", zoom: 12 },
  "287": { regionName: "Tucupita, Delta Amacuro, Venezuela", lat: 9.0581, lng: -62.05, timezone: "America/Caracas", zoom: 12 },
  "291": { regionName: "Maturín, Monagas, Venezuela", lat: 9.7457, lng: -63.1832, timezone: "America/Caracas", zoom: 12 },
  "293": { regionName: "Cumaná, Sucre, Venezuela", lat: 10.4539, lng: -64.1825, timezone: "America/Caracas", zoom: 12 },
  "294": { regionName: "Carúpano, Sucre, Venezuela", lat: 10.6678, lng: -63.2585, timezone: "America/Caracas", zoom: 12 },
  "295": { regionName: "Isla de Margarita (Porlamar / Pampatar), Nueva Esparta, Venezuela", lat: 10.9577, lng: -63.8697, timezone: "America/Caracas", zoom: 12 },
};

const ECUADOR_FIXED_PREFIXES: Record<string, GeoHub> = {
  "2": { regionName: "Quito y Pichincha, Ecuador", lat: -0.1807, lng: -78.4678, timezone: "America/Guayaquil", zoom: 11 },
  "3": { regionName: "Ambato / Riobamba / Latacunga, Ecuador", lat: -1.2491, lng: -78.6168, timezone: "America/Guayaquil", zoom: 10 },
  "4": { regionName: "Guayaquil y Guayas, Ecuador", lat: -2.1894, lng: -79.8891, timezone: "America/Guayaquil", zoom: 11 },
  "5": { regionName: "Manta / Portoviejo / Galápagos, Ecuador", lat: -0.9677, lng: -80.7089, timezone: "America/Guayaquil", zoom: 10 },
  "6": { regionName: "Ibarra / Esmeraldas / Lago Agrio, Ecuador", lat: 0.3517, lng: -78.1223, timezone: "America/Guayaquil", zoom: 10 },
  "7": { regionName: "Cuenca / Loja / Machala, Ecuador", lat: -2.9001, lng: -79.0059, timezone: "America/Guayaquil", zoom: 11 },
};

const BOLIVIA_FIXED_PREFIXES: Record<string, GeoHub> = {
  "2": { regionName: "La Paz / El Alto / Oruro / Potosí, Bolivia", lat: -16.4897, lng: -68.1193, timezone: "America/La_Paz", zoom: 11 },
  "3": { regionName: "Santa Cruz de la Sierra / Trinidad / Cobija, Bolivia", lat: -17.7833, lng: -63.1821, timezone: "America/La_Paz", zoom: 11 },
  "4": { regionName: "Cochabamba / Sucre / Tarija, Bolivia", lat: -17.3895, lng: -66.1568, timezone: "America/La_Paz", zoom: 11 },
};

const SPAIN_FIXED_PREFIXES: Record<string, GeoHub> = {
  "91": { regionName: "Madrid, Comunidad de Madrid, España", lat: 40.4168, lng: -3.7038, timezone: "Europe/Madrid", zoom: 11 },
  "81": { regionName: "Madrid, Comunidad de Madrid, España", lat: 40.4168, lng: -3.7038, timezone: "Europe/Madrid", zoom: 11 },
  "93": { regionName: "Barcelona, Cataluña, España", lat: 41.3874, lng: 2.1686, timezone: "Europe/Madrid", zoom: 11 },
  "83": { regionName: "Barcelona, Cataluña, España", lat: 41.3874, lng: 2.1686, timezone: "Europe/Madrid", zoom: 11 },
  "954": { regionName: "Sevilla, Andalucía, España", lat: 37.3891, lng: -5.9845, timezone: "Europe/Madrid", zoom: 12 },
  "955": { regionName: "Sevilla, Andalucía, España", lat: 37.3891, lng: -5.9845, timezone: "Europe/Madrid", zoom: 12 },
  "951": { regionName: "Málaga, Andalucía, España", lat: 36.7213, lng: -4.4214, timezone: "Europe/Madrid", zoom: 12 },
  "952": { regionName: "Málaga / Costa del Sol, Andalucía, España", lat: 36.7213, lng: -4.4214, timezone: "Europe/Madrid", zoom: 12 },
  "956": { regionName: "Cádiz / Jerez / Algeciras, Andalucía, España", lat: 36.5271, lng: -6.2886, timezone: "Europe/Madrid", zoom: 11 },
  "957": { regionName: "Córdoba, Andalucía, España", lat: 37.8882, lng: -4.7794, timezone: "Europe/Madrid", zoom: 12 },
  "958": { regionName: "Granada, Andalucía, España", lat: 37.1773, lng: -3.5986, timezone: "Europe/Madrid", zoom: 12 },
  "950": { regionName: "Almería, Andalucía, España", lat: 36.834, lng: -2.4637, timezone: "Europe/Madrid", zoom: 12 },
  "959": { regionName: "Huelva, Andalucía, España", lat: 37.2614, lng: -6.9447, timezone: "Europe/Madrid", zoom: 12 },
  "953": { regionName: "Jaén, Andalucía, España", lat: 37.7796, lng: -3.7849, timezone: "Europe/Madrid", zoom: 12 },
  "961": { regionName: "Valencia, Comunidad Valenciana, España", lat: 39.4699, lng: -0.3763, timezone: "Europe/Madrid", zoom: 12 },
  "962": { regionName: "Valencia, Comunidad Valenciana, España", lat: 39.4699, lng: -0.3763, timezone: "Europe/Madrid", zoom: 12 },
  "963": { regionName: "Valencia Capital, Comunidad Valenciana, España", lat: 39.4699, lng: -0.3763, timezone: "Europe/Madrid", zoom: 12 },
  "965": { regionName: "Alicante / Elche / Benidorm, España", lat: 38.3452, lng: -0.481, timezone: "Europe/Madrid", zoom: 12 },
  "966": { regionName: "Alicante, Comunidad Valenciana, España", lat: 38.3452, lng: -0.481, timezone: "Europe/Madrid", zoom: 12 },
  "964": { regionName: "Castellón de la Plana, España", lat: 39.9864, lng: -0.0513, timezone: "Europe/Madrid", zoom: 12 },
  "968": { regionName: "Murcia / Cartagena, Región de Murcia, España", lat: 37.9922, lng: -1.1307, timezone: "Europe/Madrid", zoom: 12 },
  "971": { regionName: "Palma de Mallorca / Islas Baleares, España", lat: 39.5696, lng: 2.6502, timezone: "Europe/Madrid", zoom: 11 },
  "976": { regionName: "Zaragoza, Aragón, España", lat: 41.6488, lng: -0.8891, timezone: "Europe/Madrid", zoom: 12 },
  "972": { regionName: "Girona, Cataluña, España", lat: 41.9794, lng: 2.8214, timezone: "Europe/Madrid", zoom: 12 },
  "977": { regionName: "Tarragona / Reus, Cataluña, España", lat: 41.1189, lng: 1.2445, timezone: "Europe/Madrid", zoom: 12 },
  "973": { regionName: "Lleida, Cataluña, España", lat: 41.6176, lng: 0.62, timezone: "Europe/Madrid", zoom: 12 },
  "944": { regionName: "Bilbao, Bizkaia, País Vasco, España", lat: 43.263, lng: -2.935, timezone: "Europe/Madrid", zoom: 12 },
  "943": { regionName: "San Sebastián (Donostia), Gipuzkoa, España", lat: 43.3183, lng: -1.9812, timezone: "Europe/Madrid", zoom: 12 },
  "945": { regionName: "Vitoria-Gasteiz, Álava, España", lat: 42.8467, lng: -2.6716, timezone: "Europe/Madrid", zoom: 12 },
  "948": { regionName: "Pamplona, Navarra, España", lat: 42.8125, lng: -1.6458, timezone: "Europe/Madrid", zoom: 12 },
  "942": { regionName: "Santander, Cantabria, España", lat: 43.4623, lng: -3.8099, timezone: "Europe/Madrid", zoom: 12 },
  "941": { regionName: "Logroño, La Rioja, España", lat: 42.4627, lng: -2.445, timezone: "Europe/Madrid", zoom: 12 },
  "981": { regionName: "A Coruña / Santiago de Compostela, Galicia, España", lat: 43.3623, lng: -8.4115, timezone: "Europe/Madrid", zoom: 12 },
  "986": { regionName: "Vigo / Pontevedra, Galicia, España", lat: 42.2406, lng: -8.7207, timezone: "Europe/Madrid", zoom: 12 },
  "985": { regionName: "Oviedo / Gijón, Asturias, España", lat: 43.3614, lng: -5.8593, timezone: "Europe/Madrid", zoom: 11 },
  "983": { regionName: "Valladolid, Castilla y León, España", lat: 41.6523, lng: -4.7245, timezone: "Europe/Madrid", zoom: 12 },
  "987": { regionName: "León, Castilla y León, España", lat: 42.5987, lng: -5.5671, timezone: "Europe/Madrid", zoom: 12 },
  "928": { regionName: "Las Palmas de Gran Canaria, Islas Canarias, España", lat: 28.1235, lng: -15.4363, timezone: "Atlantic/Canary", zoom: 12 },
  "922": { regionName: "Santa Cruz de Tenerife, Islas Canarias, España", lat: 28.4636, lng: -16.2518, timezone: "Atlantic/Canary", zoom: 12 },
  "925": { regionName: "Toledo / Talavera, Castilla-La Mancha, España", lat: 39.8628, lng: -4.0273, timezone: "Europe/Madrid", zoom: 12 },
  "923": { regionName: "Salamanca, Castilla y León, España", lat: 40.9701, lng: -5.6635, timezone: "Europe/Madrid", zoom: 12 },
};

const ARGENTINA_PREFIXES: Record<string, GeoHub> = {
  "11": { regionName: "Buenos Aires (CABA y Gran Buenos Aires), Argentina", lat: -34.6037, lng: -58.3816, timezone: "America/Argentina/Buenos_Aires", zoom: 11 },
  "221": { regionName: "La Plata, Buenos Aires, Argentina", lat: -34.9205, lng: -57.9536, timezone: "America/Argentina/Buenos_Aires", zoom: 12 },
  "223": { regionName: "Mar del Plata, Buenos Aires, Argentina", lat: -38.0055, lng: -57.5426, timezone: "America/Argentina/Buenos_Aires", zoom: 12 },
  "230": { regionName: "Pilar, Buenos Aires, Argentina", lat: -34.4587, lng: -58.9142, timezone: "America/Argentina/Buenos_Aires", zoom: 12 },
  "236": { regionName: "Junín, Buenos Aires, Argentina", lat: -34.585, lng: -60.9589, timezone: "America/Argentina/Buenos_Aires", zoom: 12 },
  "237": { regionName: "Moreno / General Rodríguez, Buenos Aires, Argentina", lat: -34.634, lng: -58.7914, timezone: "America/Argentina/Buenos_Aires", zoom: 12 },
  "249": { regionName: "Tandil, Buenos Aires, Argentina", lat: -37.3217, lng: -59.1332, timezone: "America/Argentina/Buenos_Aires", zoom: 12 },
  "260": { regionName: "San Rafael, Mendoza, Argentina", lat: -34.6177, lng: -68.3301, timezone: "America/Argentina/Mendoza", zoom: 12 },
  "261": { regionName: "Mendoza, Mendoza, Argentina", lat: -32.8895, lng: -68.8458, timezone: "America/Argentina/Mendoza", zoom: 12 },
  "263": { regionName: "San Martín, Mendoza, Argentina", lat: -33.081, lng: -68.4681, timezone: "America/Argentina/Mendoza", zoom: 12 },
  "264": { regionName: "San Juan, San Juan, Argentina", lat: -31.5375, lng: -68.5364, timezone: "America/Argentina/San_Juan", zoom: 12 },
  "266": { regionName: "San Luis Capital, San Luis, Argentina", lat: -33.3017, lng: -66.3378, timezone: "America/Argentina/San_Luis", zoom: 12 },
  "280": { regionName: "Trelew / Puerto Madryn / Rawson, Chubut, Argentina", lat: -43.249, lng: -65.3051, timezone: "America/Argentina/Catamarca", zoom: 11 },
  "291": { regionName: "Bahía Blanca, Buenos Aires, Argentina", lat: -38.7183, lng: -62.2663, timezone: "America/Argentina/Buenos_Aires", zoom: 12 },
  "294": { regionName: "San Carlos de Bariloche, Río Negro, Argentina", lat: -41.1335, lng: -71.3103, timezone: "America/Argentina/Salta", zoom: 12 },
  "297": { regionName: "Comodoro Rivadavia, Chubut, Argentina", lat: -45.8641, lng: -67.4966, timezone: "America/Argentina/Catamarca", zoom: 12 },
  "298": { regionName: "General Roca, Río Negro, Argentina", lat: -39.0333, lng: -67.5833, timezone: "America/Argentina/Salta", zoom: 12 },
  "299": { regionName: "Neuquén / Cipolletti, Neuquén, Argentina", lat: -38.9516, lng: -68.0591, timezone: "America/Argentina/Salta", zoom: 12 },
  "336": { regionName: "San Nicolás de los Arroyos, Buenos Aires, Argentina", lat: -33.3358, lng: -60.2252, timezone: "America/Argentina/Buenos_Aires", zoom: 12 },
  "341": { regionName: "Rosario, Santa Fe, Argentina", lat: -32.9442, lng: -60.6505, timezone: "America/Argentina/Cordoba", zoom: 12 },
  "342": { regionName: "Santa Fe Capital, Santa Fe, Argentina", lat: -31.6107, lng: -60.6973, timezone: "America/Argentina/Cordoba", zoom: 12 },
  "343": { regionName: "Paraná, Entre Ríos, Argentina", lat: -31.7413, lng: -60.5115, timezone: "America/Argentina/Cordoba", zoom: 12 },
  "345": { regionName: "Concordia, Entre Ríos, Argentina", lat: -31.393, lng: -58.0209, timezone: "America/Argentina/Cordoba", zoom: 12 },
  "348": { regionName: "Escobar / Campana, Buenos Aires, Argentina", lat: -34.3493, lng: -58.7931, timezone: "America/Argentina/Buenos_Aires", zoom: 12 },
  "351": { regionName: "Córdoba Capital, Córdoba, Argentina", lat: -31.4201, lng: -64.1888, timezone: "America/Argentina/Cordoba", zoom: 12 },
  "353": { regionName: "Villa María, Córdoba, Argentina", lat: -32.4075, lng: -63.2402, timezone: "America/Argentina/Cordoba", zoom: 12 },
  "358": { regionName: "Río Cuarto, Córdoba, Argentina", lat: -33.1307, lng: -64.3499, timezone: "America/Argentina/Cordoba", zoom: 12 },
  "362": { regionName: "Resistencia, Chaco, Argentina", lat: -27.4514, lng: -58.9867, timezone: "America/Argentina/Cordoba", zoom: 12 },
  "370": { regionName: "Formosa Capital, Formosa, Argentina", lat: -26.1849, lng: -58.1731, timezone: "America/Argentina/Cordoba", zoom: 12 },
  "376": { regionName: "Posadas, Misiones, Argentina", lat: -27.3671, lng: -55.8961, timezone: "America/Argentina/Cordoba", zoom: 12 },
  "379": { regionName: "Corrientes Capital, Corrientes, Argentina", lat: -27.4692, lng: -58.8306, timezone: "America/Argentina/Cordoba", zoom: 12 },
  "380": { regionName: "La Rioja Capital, La Rioja, Argentina", lat: -29.4131, lng: -66.8558, timezone: "America/Argentina/La_Rioja", zoom: 12 },
  "381": { regionName: "San Miguel de Tucumán, Tucumán, Argentina", lat: -26.8083, lng: -65.2176, timezone: "America/Argentina/Tucuman", zoom: 12 },
  "383": { regionName: "San Fernando del Valle de Catamarca, Argentina", lat: -28.4696, lng: -65.7852, timezone: "America/Argentina/Catamarca", zoom: 12 },
  "385": { regionName: "Santiago del Estero, Argentina", lat: -27.7834, lng: -64.2642, timezone: "America/Argentina/Cordoba", zoom: 12 },
  "387": { regionName: "Salta Capital, Salta, Argentina", lat: -24.7821, lng: -65.4232, timezone: "America/Argentina/Salta", zoom: 12 },
  "388": { regionName: "San Salvador de Jujuy, Jujuy, Argentina", lat: -24.1858, lng: -65.2995, timezone: "America/Argentina/Jujuy", zoom: 12 },
  "2901": { regionName: "Ushuaia, Tierra del Fuego, Argentina", lat: -54.8019, lng: -68.303, timezone: "America/Argentina/Ushuaia", zoom: 12 },
  "2966": { regionName: "Río Gallegos, Santa Cruz, Argentina", lat: -51.6226, lng: -69.2181, timezone: "America/Argentina/Rio_Gallegos", zoom: 12 },
};

const CHILE_FIXED_PREFIXES: Record<string, GeoHub> = {
  "2": { regionName: "Santiago (Región Metropolitana), Chile", lat: -33.4489, lng: -70.6693, timezone: "America/Santiago", zoom: 11 },
  "32": { regionName: "Valparaíso / Viña del Mar, Chile", lat: -33.0472, lng: -71.6127, timezone: "America/Santiago", zoom: 12 },
  "33": { regionName: "Quillota / La Calera, Valparaíso, Chile", lat: -32.8833, lng: -71.25, timezone: "America/Santiago", zoom: 12 },
  "34": { regionName: "San Felipe / Los Andes, Valparaíso, Chile", lat: -32.75, lng: -70.725, timezone: "America/Santiago", zoom: 12 },
  "35": { regionName: "San Antonio / Melipilla, Chile", lat: -33.5933, lng: -71.6075, timezone: "America/Santiago", zoom: 12 },
  "41": { regionName: "Concepción / Talcahuano, Biobío, Chile", lat: -36.8201, lng: -73.0444, timezone: "America/Santiago", zoom: 12 },
  "42": { regionName: "Chillán, Ñuble, Chile", lat: -36.6063, lng: -72.1034, timezone: "America/Santiago", zoom: 12 },
  "43": { regionName: "Los Ángeles, Biobío, Chile", lat: -37.4697, lng: -72.3537, timezone: "America/Santiago", zoom: 12 },
  "45": { regionName: "Temuco, La Araucanía, Chile", lat: -38.7359, lng: -72.5904, timezone: "America/Santiago", zoom: 12 },
  "51": { regionName: "La Serena / Coquimbo, Chile", lat: -29.9027, lng: -71.2519, timezone: "America/Santiago", zoom: 12 },
  "52": { regionName: "Copiapó, Atacama, Chile", lat: -27.3668, lng: -70.3322, timezone: "America/Santiago", zoom: 12 },
  "53": { regionName: "Ovalle, Coquimbo, Chile", lat: -30.5983, lng: -71.2003, timezone: "America/Santiago", zoom: 12 },
  "55": { regionName: "Antofagasta / Calama, Chile", lat: -23.6509, lng: -70.3975, timezone: "America/Santiago", zoom: 12 },
  "57": { regionName: "Iquique / Alto Hospicio, Tarapacá, Chile", lat: -20.2307, lng: -70.1357, timezone: "America/Santiago", zoom: 12 },
  "58": { regionName: "Arica, Chile", lat: -18.4783, lng: -70.3126, timezone: "America/Santiago", zoom: 12 },
  "61": { regionName: "Punta Arenas, Magallanes, Chile", lat: -53.1638, lng: -70.9171, timezone: "America/Punta_Arenas", zoom: 12 },
  "63": { regionName: "Valdivia, Los Ríos, Chile", lat: -39.8196, lng: -73.2452, timezone: "America/Santiago", zoom: 12 },
  "64": { regionName: "Osorno, Los Lagos, Chile", lat: -40.5739, lng: -73.1335, timezone: "America/Santiago", zoom: 12 },
  "65": { regionName: "Puerto Montt / Chiloé, Los Lagos, Chile", lat: -41.4693, lng: -72.9424, timezone: "America/Santiago", zoom: 12 },
  "67": { regionName: "Coyhaique, Aysén, Chile", lat: -45.5752, lng: -72.0662, timezone: "America/Santiago", zoom: 12 },
  "71": { regionName: "Talca, Maule, Chile", lat: -35.4264, lng: -71.6554, timezone: "America/Santiago", zoom: 12 },
  "72": { regionName: "Rancagua, O'Higgins, Chile", lat: -34.1708, lng: -70.7444, timezone: "America/Santiago", zoom: 12 },
  "73": { regionName: "Linares / Cauquenes, Maule, Chile", lat: -35.8467, lng: -71.5931, timezone: "America/Santiago", zoom: 12 },
  "75": { regionName: "Curicó, Maule, Chile", lat: -34.9828, lng: -71.2394, timezone: "America/Santiago", zoom: 12 },
};

const BRAZIL_DDD_PREFIXES: Record<string, GeoHub> = {
  "11": { regionName: "São Paulo, SP, Brasil", lat: -23.5505, lng: -46.6333, timezone: "America/Sao_Paulo", zoom: 11 },
  "12": { regionName: "São José dos Campos / Vale do Paraíba, SP, Brasil", lat: -23.1791, lng: -45.8872, timezone: "America/Sao_Paulo", zoom: 11 },
  "13": { regionName: "Santos / Baixada Santista, SP, Brasil", lat: -23.9608, lng: -46.3336, timezone: "America/Sao_Paulo", zoom: 12 },
  "14": { regionName: "Bauru / Marília, SP, Brasil", lat: -22.3145, lng: -49.0587, timezone: "America/Sao_Paulo", zoom: 11 },
  "15": { regionName: "Sorocaba, SP, Brasil", lat: -23.5015, lng: -47.4526, timezone: "America/Sao_Paulo", zoom: 12 },
  "16": { regionName: "Ribeirão Preto, SP, Brasil", lat: -21.1775, lng: -47.8103, timezone: "America/Sao_Paulo", zoom: 12 },
  "17": { regionName: "São José do Rio Preto, SP, Brasil", lat: -20.8113, lng: -49.3758, timezone: "America/Sao_Paulo", zoom: 12 },
  "18": { regionName: "Presidente Prudente / Araçatuba, SP, Brasil", lat: -22.1256, lng: -51.3889, timezone: "America/Sao_Paulo", zoom: 11 },
  "19": { regionName: "Campinas / Piracicaba, SP, Brasil", lat: -22.9099, lng: -47.0626, timezone: "America/Sao_Paulo", zoom: 12 },
  "21": { regionName: "Río de Janeiro, RJ, Brasil", lat: -22.9068, lng: -43.1729, timezone: "America/Sao_Paulo", zoom: 11 },
  "22": { regionName: "Campos dos Goytacazes / Cabo Frio, RJ, Brasil", lat: -21.7545, lng: -41.3244, timezone: "America/Sao_Paulo", zoom: 11 },
  "24": { regionName: "Petrópolis / Volta Redonda, RJ, Brasil", lat: -22.5046, lng: -43.1823, timezone: "America/Sao_Paulo", zoom: 11 },
  "27": { regionName: "Vitória / Vila Velha, ES, Brasil", lat: -20.3155, lng: -40.3128, timezone: "America/Sao_Paulo", zoom: 12 },
  "28": { regionName: "Cachoeiro de Itapemirim, ES, Brasil", lat: -20.8489, lng: -41.1128, timezone: "America/Sao_Paulo", zoom: 12 },
  "31": { regionName: "Belo Horizonte, MG, Brasil", lat: -19.9167, lng: -43.9345, timezone: "America/Sao_Paulo", zoom: 12 },
  "32": { regionName: "Juiz de Fora, MG, Brasil", lat: -21.7642, lng: -43.3503, timezone: "America/Sao_Paulo", zoom: 12 },
  "33": { regionName: "Governador Valadares, MG, Brasil", lat: -18.8511, lng: -41.9494, timezone: "America/Sao_Paulo", zoom: 12 },
  "34": { regionName: "Uberlândia / Uberaba, MG, Brasil", lat: -18.9186, lng: -48.2772, timezone: "America/Sao_Paulo", zoom: 12 },
  "35": { regionName: "Poços de Caldas / Pouso Alegre, MG, Brasil", lat: -21.7878, lng: -46.5614, timezone: "America/Sao_Paulo", zoom: 11 },
  "37": { regionName: "Divinópolis, MG, Brasil", lat: -20.1389, lng: -44.8839, timezone: "America/Sao_Paulo", zoom: 12 },
  "38": { regionName: "Montes Claros, MG, Brasil", lat: -16.735, lng: -43.8617, timezone: "America/Sao_Paulo", zoom: 12 },
  "41": { regionName: "Curitiba, PR, Brasil", lat: -25.4284, lng: -49.2733, timezone: "America/Sao_Paulo", zoom: 12 },
  "42": { regionName: "Ponta Grossa, PR, Brasil", lat: -25.0945, lng: -50.1633, timezone: "America/Sao_Paulo", zoom: 12 },
  "43": { regionName: "Londrina, PR, Brasil", lat: -23.3045, lng: -51.1696, timezone: "America/Sao_Paulo", zoom: 12 },
  "44": { regionName: "Maringá, PR, Brasil", lat: -23.4205, lng: -51.9331, timezone: "America/Sao_Paulo", zoom: 12 },
  "45": { regionName: "Foz do Iguaçu / Cascavel, PR, Brasil", lat: -25.5163, lng: -54.5854, timezone: "America/Sao_Paulo", zoom: 12 },
  "47": { regionName: "Joinville / Blumenau, SC, Brasil", lat: -26.3044, lng: -48.8487, timezone: "America/Sao_Paulo", zoom: 11 },
  "48": { regionName: "Florianópolis, SC, Brasil", lat: -27.5954, lng: -48.548, timezone: "America/Sao_Paulo", zoom: 12 },
  "49": { regionName: "Chapecó / Lages, SC, Brasil", lat: -27.1004, lng: -52.6152, timezone: "America/Sao_Paulo", zoom: 11 },
  "51": { regionName: "Porto Alegre, RS, Brasil", lat: -30.0346, lng: -51.2177, timezone: "America/Sao_Paulo", zoom: 12 },
  "53": { regionName: "Pelotas / Rio Grande, RS, Brasil", lat: -31.7654, lng: -52.3376, timezone: "America/Sao_Paulo", zoom: 12 },
  "54": { regionName: "Caxias do Sul / Passo Fundo, RS, Brasil", lat: -29.1678, lng: -51.1794, timezone: "America/Sao_Paulo", zoom: 12 },
  "55": { regionName: "Santa Maria / Uruguaiana, RS, Brasil", lat: -29.6842, lng: -53.8069, timezone: "America/Sao_Paulo", zoom: 11 },
  "61": { regionName: "Brasilia, DF, Brasil", lat: -15.7975, lng: -47.8919, timezone: "America/Sao_Paulo", zoom: 12 },
  "62": { regionName: "Goiânia, GO, Brasil", lat: -16.6869, lng: -49.2648, timezone: "America/Sao_Paulo", zoom: 12 },
  "63": { regionName: "Palmas, TO, Brasil", lat: -10.184, lng: -48.3336, timezone: "America/Araguaina", zoom: 12 },
  "65": { regionName: "Cuiabá, MT, Brasil", lat: -15.6014, lng: -56.0979, timezone: "America/Cuiaba", zoom: 12 },
  "67": { regionName: "Campo Grande, MS, Brasil", lat: -20.4697, lng: -54.6201, timezone: "America/Campo_Grande", zoom: 12 },
  "68": { regionName: "Rio Branco, AC, Brasil", lat: -9.9754, lng: -67.8249, timezone: "America/Rio_Branco", zoom: 12 },
  "69": { regionName: "Porto Velho, RO, Brasil", lat: -8.7612, lng: -63.9004, timezone: "America/Porto_Velho", zoom: 12 },
  "71": { regionName: "Salvador, BA, Brasil", lat: -12.9777, lng: -38.5016, timezone: "America/Bahia", zoom: 12 },
  "73": { regionName: "Ilhéus / Itabuna / Porto Seguro, BA, Brasil", lat: -14.7935, lng: -39.0464, timezone: "America/Bahia", zoom: 11 },
  "75": { regionName: "Feira de Santana, BA, Brasil", lat: -12.2664, lng: -38.9663, timezone: "America/Bahia", zoom: 12 },
  "79": { regionName: "Aracaju, SE, Brasil", lat: -10.9472, lng: -37.0731, timezone: "America/Maceio", zoom: 12 },
  "81": { regionName: "Recife, PE, Brasil", lat: -8.0476, lng: -34.877, timezone: "America/Recife", zoom: 12 },
  "82": { regionName: "Maceió, AL, Brasil", lat: -9.6658, lng: -35.7353, timezone: "America/Maceio", zoom: 12 },
  "83": { regionName: "João Pessoa / Campina Grande, PB, Brasil", lat: -7.1195, lng: -34.845, timezone: "America/Fortaleza", zoom: 12 },
  "84": { regionName: "Natal, RN, Brasil", lat: -5.7945, lng: -35.211, timezone: "America/Fortaleza", zoom: 12 },
  "85": { regionName: "Fortaleza, CE, Brasil", lat: -3.7319, lng: -38.5267, timezone: "America/Fortaleza", zoom: 12 },
  "86": { regionName: "Teresina, PI, Brasil", lat: -5.0892, lng: -42.8019, timezone: "America/Fortaleza", zoom: 12 },
  "91": { regionName: "Belém, PA, Brasil", lat: -1.4558, lng: -48.4902, timezone: "America/Belem", zoom: 12 },
  "92": { regionName: "Manaus, AM, Brasil", lat: -3.119, lng: -60.0217, timezone: "America/Manaus", zoom: 12 },
  "95": { regionName: "Boa Vista, RR, Brasil", lat: 2.8235, lng: -60.6758, timezone: "America/Boa_Vista", zoom: 12 },
  "96": { regionName: "Macapá, AP, Brasil", lat: 0.0349, lng: -51.0694, timezone: "America/Belem", zoom: 12 },
  "98": { regionName: "São Luís, MA, Brasil", lat: -2.5307, lng: -44.3068, timezone: "America/Fortaleza", zoom: 12 },
};

const US_NANPA_AREA_PREFIXES: Record<string, GeoHub> = {
  // California
  "209": { regionName: "Stockton / Modesto, California, EE.UU.", lat: 37.9577, lng: -121.2908, timezone: "America/Los_Angeles", zoom: 11 },
  "213": { regionName: "Los Ángeles, California, EE.UU.", lat: 34.0522, lng: -118.2437, timezone: "America/Los_Angeles", zoom: 12 },
  "279": { regionName: "Sacramento, California, EE.UU.", lat: 38.5816, lng: -121.4944, timezone: "America/Los_Angeles", zoom: 12 },
  "310": { regionName: "Oeste de Los Ángeles / Santa Mónica, California, EE.UU.", lat: 34.0195, lng: -118.4912, timezone: "America/Los_Angeles", zoom: 12 },
  "323": { regionName: "Los Ángeles, California, EE.UU.", lat: 34.0522, lng: -118.2437, timezone: "America/Los_Angeles", zoom: 12 },
  "341": { regionName: "Oakland / Bahía Este, California, EE.UU.", lat: 37.8044, lng: -122.2712, timezone: "America/Los_Angeles", zoom: 12 },
  "350": { regionName: "Stockton / Modesto, California, EE.UU.", lat: 37.9577, lng: -121.2908, timezone: "America/Los_Angeles", zoom: 11 },
  "369": { regionName: "Santa Rosa / Vallejo, California, EE.UU.", lat: 38.4404, lng: -122.7141, timezone: "America/Los_Angeles", zoom: 11 },
  "408": { regionName: "San José / Silicon Valley, California, EE.UU.", lat: 37.3382, lng: -121.8863, timezone: "America/Los_Angeles", zoom: 12 },
  "415": { regionName: "San Francisco / Marin, California, EE.UU.", lat: 37.7749, lng: -122.4194, timezone: "America/Los_Angeles", zoom: 12 },
  "424": { regionName: "Oeste de Los Ángeles / South Bay, California, EE.UU.", lat: 33.985, lng: -118.4695, timezone: "America/Los_Angeles", zoom: 12 },
  "442": { regionName: "Oceanside / Palm Springs / Escondido, California, EE.UU.", lat: 33.1959, lng: -117.3795, timezone: "America/Los_Angeles", zoom: 11 },
  "510": { regionName: "Oakland / Fremont / Berkeley, California, EE.UU.", lat: 37.8044, lng: -122.2712, timezone: "America/Los_Angeles", zoom: 12 },
  "530": { regionName: "Redding / Chico / Davis, California, EE.UU.", lat: 40.5865, lng: -122.3917, timezone: "America/Los_Angeles", zoom: 10 },
  "559": { regionName: "Fresno / Visalia, California, EE.UU.", lat: 36.7378, lng: -119.7871, timezone: "America/Los_Angeles", zoom: 12 },
  "562": { regionName: "Long Beach / Whittier, California, EE.UU.", lat: 33.7701, lng: -118.1937, timezone: "America/Los_Angeles", zoom: 12 },
  "619": { regionName: "San Diego / Chula Vista, California, EE.UU.", lat: 32.7157, lng: -117.1611, timezone: "America/Los_Angeles", zoom: 12 },
  "626": { regionName: "Pasadena / Valle de San Gabriel, California, EE.UU.", lat: 34.1478, lng: -118.1445, timezone: "America/Los_Angeles", zoom: 12 },
  "628": { regionName: "San Francisco, California, EE.UU.", lat: 37.7749, lng: -122.4194, timezone: "America/Los_Angeles", zoom: 12 },
  "650": { regionName: "San Mateo / Palo Alto / Redwood City, California, EE.UU.", lat: 37.4419, lng: -122.143, timezone: "America/Los_Angeles", zoom: 12 },
  "657": { regionName: "Anaheim / Condado de Orange, California, EE.UU.", lat: 33.8366, lng: -117.9143, timezone: "America/Los_Angeles", zoom: 12 },
  "661": { regionName: "Bakersfield / Santa Clarita, California, EE.UU.", lat: 35.3733, lng: -119.0187, timezone: "America/Los_Angeles", zoom: 11 },
  "669": { regionName: "San José, California, EE.UU.", lat: 37.3382, lng: -121.8863, timezone: "America/Los_Angeles", zoom: 12 },
  "689": { regionName: "Orlando, Florida, EE.UU.", lat: 28.5383, lng: -81.3792, timezone: "America/New_York", zoom: 12 },
  "707": { regionName: "Santa Rosa / Napa / Vallejo, California, EE.UU.", lat: 38.4404, lng: -122.7141, timezone: "America/Los_Angeles", zoom: 11 },
  "714": { regionName: "Santa Ana / Anaheim (Orange County), California, EE.UU.", lat: 33.7455, lng: -117.8677, timezone: "America/Los_Angeles", zoom: 12 },
  "738": { regionName: "Los Ángeles, California, EE.UU.", lat: 34.0522, lng: -118.2437, timezone: "America/Los_Angeles", zoom: 12 },
  "747": { regionName: "Valle de San Fernando (Los Ángeles), California, EE.UU.", lat: 34.1867, lng: -118.4489, timezone: "America/Los_Angeles", zoom: 12 },
  "760": { regionName: "Oceanside / Palm Springs / Valle Imperial, California, EE.UU.", lat: 33.1959, lng: -117.3795, timezone: "America/Los_Angeles", zoom: 10 },
  "805": { regionName: "Oxnard / Ventura / Santa Bárbara, California, EE.UU.", lat: 34.1975, lng: -119.1771, timezone: "America/Los_Angeles", zoom: 11 },
  "818": { regionName: "Valle de San Fernando / Burbank / Glendale, California, EE.UU.", lat: 34.1808, lng: -118.309, timezone: "America/Los_Angeles", zoom: 12 },
  "820": { regionName: "Ventura / Santa Bárbara, California, EE.UU.", lat: 34.1975, lng: -119.1771, timezone: "America/Los_Angeles", zoom: 11 },
  "831": { regionName: "Salinas / Santa Cruz / Monterey, California, EE.UU.", lat: 36.6777, lng: -121.6555, timezone: "America/Los_Angeles", zoom: 11 },
  "840": { regionName: "San Bernardino / Ontario, California, EE.UU.", lat: 34.1083, lng: -117.2898, timezone: "America/Los_Angeles", zoom: 11 },
  "858": { regionName: "Norte de San Diego / La Jolla, California, EE.UU.", lat: 32.8328, lng: -117.2713, timezone: "America/Los_Angeles", zoom: 12 },
  "909": { regionName: "San Bernardino / Ontario / Pomona, California, EE.UU.", lat: 34.1083, lng: -117.2898, timezone: "America/Los_Angeles", zoom: 11 },
  "916": { regionName: "Sacramento, California, EE.UU.", lat: 38.5816, lng: -121.4944, timezone: "America/Los_Angeles", zoom: 12 },
  "925": { regionName: "Concord / Walnut Creek / Livermore, California, EE.UU.", lat: 37.978, lng: -122.0311, timezone: "America/Los_Angeles", zoom: 12 },
  "949": { regionName: "Irvine / Costa Mesa (Sur de Orange County), California, EE.UU.", lat: 33.6846, lng: -117.8265, timezone: "America/Los_Angeles", zoom: 12 },
  "951": { regionName: "Riverside / Corona / Moreno Valley, California, EE.UU.", lat: 33.9806, lng: -117.3755, timezone: "America/Los_Angeles", zoom: 11 },
  // Arizona, Nevada, Oregon, Washington, Mountain West
  "480": { regionName: "Mesa / Scottsdale / Chandler, Arizona, EE.UU.", lat: 33.4152, lng: -111.8315, timezone: "America/Phoenix", zoom: 12 },
  "520": { regionName: "Tucson, Arizona, EE.UU.", lat: 32.2226, lng: -110.9747, timezone: "America/Phoenix", zoom: 12 },
  "602": { regionName: "Phoenix, Arizona, EE.UU.", lat: 33.4484, lng: -112.074, timezone: "America/Phoenix", zoom: 12 },
  "623": { regionName: "Glendale / Peoria (Phoenix Oeste), Arizona, EE.UU.", lat: 33.5387, lng: -112.186, timezone: "America/Phoenix", zoom: 12 },
  "928": { regionName: "Yuma / Flagstaff / Prescott, Arizona, EE.UU.", lat: 32.6927, lng: -114.6277, timezone: "America/Phoenix", zoom: 10 },
  "702": { regionName: "Las Vegas / Henderson, Nevada, EE.UU.", lat: 36.1699, lng: -115.1398, timezone: "America/Los_Angeles", zoom: 12 },
  "725": { regionName: "Las Vegas, Nevada, EE.UU.", lat: 36.1699, lng: -115.1398, timezone: "America/Los_Angeles", zoom: 12 },
  "775": { regionName: "Reno / Carson City, Nevada, EE.UU.", lat: 39.5296, lng: -119.8138, timezone: "America/Los_Angeles", zoom: 12 },
  "503": { regionName: "Portland / Salem, Oregón, EE.UU.", lat: 45.5152, lng: -122.6784, timezone: "America/Los_Angeles", zoom: 12 },
  "971": { regionName: "Portland, Oregón, EE.UU.", lat: 45.5152, lng: -122.6784, timezone: "America/Los_Angeles", zoom: 12 },
  "458": { regionName: "Eugene / Bend / Medford, Oregón, EE.UU.", lat: 44.0521, lng: -123.0868, timezone: "America/Los_Angeles", zoom: 11 },
  "541": { regionName: "Eugene / Bend / Medford, Oregón, EE.UU.", lat: 44.0521, lng: -123.0868, timezone: "America/Los_Angeles", zoom: 11 },
  "206": { regionName: "Seattle, Washington, EE.UU.", lat: 47.6062, lng: -122.3321, timezone: "America/Los_Angeles", zoom: 12 },
  "253": { regionName: "Tacoma, Washington, EE.UU.", lat: 47.2529, lng: -122.4443, timezone: "America/Los_Angeles", zoom: 12 },
  "425": { regionName: "Bellevue / Everett / Redmond, Washington, EE.UU.", lat: 47.6101, lng: -122.2015, timezone: "America/Los_Angeles", zoom: 12 },
  "360": { regionName: "Vancouver / Olympia / Bellingham, Washington, EE.UU.", lat: 45.6387, lng: -122.6615, timezone: "America/Los_Angeles", zoom: 11 },
  "564": { regionName: "Oeste de Washington (Olympia / Vancouver), EE.UU.", lat: 47.0379, lng: -122.9007, timezone: "America/Los_Angeles", zoom: 11 },
  "509": { regionName: "Spokane / Yakima / Tri-Cities, Washington, EE.UU.", lat: 47.6588, lng: -117.426, timezone: "America/Los_Angeles", zoom: 11 },
  "385": { regionName: "Salt Lake City / Provo, Utah, EE.UU.", lat: 40.7608, lng: -111.891, timezone: "America/Denver", zoom: 12 },
  "801": { regionName: "Salt Lake City / Ogden / Provo, Utah, EE.UU.", lat: 40.7608, lng: -111.891, timezone: "America/Denver", zoom: 12 },
  "435": { regionName: "St. George / Logan, Utah, EE.UU.", lat: 37.0965, lng: -113.5684, timezone: "America/Denver", zoom: 11 },
  "208": { regionName: "Boise / Idaho Falls, Idaho, EE.UU.", lat: 43.615, lng: -116.2023, timezone: "America/Boise", zoom: 12 },
  "986": { regionName: "Boise, Idaho, EE.UU.", lat: 43.615, lng: -116.2023, timezone: "America/Boise", zoom: 12 },
  "406": { regionName: "Billings / Missoula / Bozeman, Montana, EE.UU.", lat: 45.7833, lng: -108.5007, timezone: "America/Denver", zoom: 10 },
  "307": { regionName: "Cheyenne / Casper, Wyoming, EE.UU.", lat: 41.14, lng: -104.8202, timezone: "America/Denver", zoom: 11 },
  "303": { regionName: "Denver / Boulder / Aurora, Colorado, EE.UU.", lat: 39.7392, lng: -104.9903, timezone: "America/Denver", zoom: 12 },
  "720": { regionName: "Denver, Colorado, EE.UU.", lat: 39.7392, lng: -104.9903, timezone: "America/Denver", zoom: 12 },
  "983": { regionName: "Denver, Colorado, EE.UU.", lat: 39.7392, lng: -104.9903, timezone: "America/Denver", zoom: 12 },
  "719": { regionName: "Colorado Springs / Pueblo, Colorado, EE.UU.", lat: 38.8339, lng: -104.8214, timezone: "America/Denver", zoom: 12 },
  "970": { regionName: "Fort Collins / Greeley / Grand Junction, Colorado, EE.UU.", lat: 40.5853, lng: -105.0844, timezone: "America/Denver", zoom: 11 },
  "505": { regionName: "Albuquerque / Santa Fe, Nuevo México, EE.UU.", lat: 35.0844, lng: -106.6504, timezone: "America/Denver", zoom: 12 },
  "575": { regionName: "Las Cruces / Roswell, Nuevo México, EE.UU.", lat: 32.3199, lng: -106.7637, timezone: "America/Denver", zoom: 11 },
  // Texas
  "210": { regionName: "San Antonio, Texas, EE.UU.", lat: 29.4241, lng: -98.4936, timezone: "America/Chicago", zoom: 12 },
  "726": { regionName: "San Antonio, Texas, EE.UU.", lat: 29.4241, lng: -98.4936, timezone: "America/Chicago", zoom: 12 },
  "214": { regionName: "Dallas, Texas, EE.UU.", lat: 32.7767, lng: -96.797, timezone: "America/Chicago", zoom: 12 },
  "469": { regionName: "Dallas / Plano / Irving, Texas, EE.UU.", lat: 32.7767, lng: -96.797, timezone: "America/Chicago", zoom: 11 },
  "972": { regionName: "Dallas / Garland / Carrollton, Texas, EE.UU.", lat: 32.9126, lng: -96.6389, timezone: "America/Chicago", zoom: 11 },
  "945": { regionName: "Dallas / Plano, Texas, EE.UU.", lat: 32.7767, lng: -96.797, timezone: "America/Chicago", zoom: 11 },
  "817": { regionName: "Fort Worth / Arlington, Texas, EE.UU.", lat: 32.7555, lng: -97.3308, timezone: "America/Chicago", zoom: 12 },
  "682": { regionName: "Fort Worth / Arlington, Texas, EE.UU.", lat: 32.7555, lng: -97.3308, timezone: "America/Chicago", zoom: 12 },
  "281": { regionName: "Área Metropolitana de Houston, Texas, EE.UU.", lat: 29.7604, lng: -95.3698, timezone: "America/Chicago", zoom: 11 },
  "346": { regionName: "Houston, Texas, EE.UU.", lat: 29.7604, lng: -95.3698, timezone: "America/Chicago", zoom: 12 },
  "713": { regionName: "Houston, Texas, EE.UU.", lat: 29.7604, lng: -95.3698, timezone: "America/Chicago", zoom: 12 },
  "832": { regionName: "Houston, Texas, EE.UU.", lat: 29.7604, lng: -95.3698, timezone: "America/Chicago", zoom: 12 },
  "512": { regionName: "Austin, Texas, EE.UU.", lat: 30.2672, lng: -97.7431, timezone: "America/Chicago", zoom: 12 },
  "737": { regionName: "Austin, Texas, EE.UU.", lat: 30.2672, lng: -97.7431, timezone: "America/Chicago", zoom: 12 },
  "915": { regionName: "El Paso, Texas, EE.UU.", lat: 31.7619, lng: -106.485, timezone: "America/Denver", zoom: 12 },
  "956": { regionName: "McAllen / Brownsville / Laredo, Texas, EE.UU.", lat: 26.2034, lng: -98.23, timezone: "America/Chicago", zoom: 11 },
  "361": { regionName: "Corpus Christi, Texas, EE.UU.", lat: 27.8006, lng: -97.3964, timezone: "America/Chicago", zoom: 12 },
  "806": { regionName: "Lubbock / Amarillo, Texas, EE.UU.", lat: 33.5779, lng: -101.8552, timezone: "America/Chicago", zoom: 11 },
  "254": { regionName: "Waco / Killeen, Texas, EE.UU.", lat: 31.5493, lng: -97.1467, timezone: "America/Chicago", zoom: 11 },
  "325": { regionName: "Abilene / San Angelo, Texas, EE.UU.", lat: 32.4487, lng: -99.7331, timezone: "America/Chicago", zoom: 11 },
  "409": { regionName: "Beaumont / Galveston, Texas, EE.UU.", lat: 30.0802, lng: -94.1266, timezone: "America/Chicago", zoom: 11 },
  "430": { regionName: "Tyler / Longview, Texas, EE.UU.", lat: 32.3513, lng: -95.3011, timezone: "America/Chicago", zoom: 11 },
  "903": { regionName: "Tyler / Longview / Texarkana, Texas, EE.UU.", lat: 32.3513, lng: -95.3011, timezone: "America/Chicago", zoom: 11 },
  "432": { regionName: "Midland / Odessa, Texas, EE.UU.", lat: 31.9973, lng: -102.0779, timezone: "America/Chicago", zoom: 12 },
  "830": { regionName: "New Braunfels / Del Rio / Eagle Pass, Texas, EE.UU.", lat: 29.703, lng: -98.1245, timezone: "America/Chicago", zoom: 11 },
  "936": { regionName: "Conroe / Nacogdoches, Texas, EE.UU.", lat: 30.3119, lng: -95.4561, timezone: "America/Chicago", zoom: 11 },
  "940": { regionName: "Denton / Wichita Falls, Texas, EE.UU.", lat: 33.2148, lng: -97.1331, timezone: "America/Chicago", zoom: 11 },
  "979": { regionName: "Bryan / College Station, Texas, EE.UU.", lat: 30.628, lng: -96.3344, timezone: "America/Chicago", zoom: 12 },
  // Florida
  "305": { regionName: "Miami y los Cayos, Florida, EE.UU.", lat: 25.7617, lng: -80.1918, timezone: "America/New_York", zoom: 12 },
  "786": { regionName: "Miami-Dade, Florida, EE.UU.", lat: 25.7617, lng: -80.1918, timezone: "America/New_York", zoom: 12 },
  "645": { regionName: "Miami, Florida, EE.UU.", lat: 25.7617, lng: -80.1918, timezone: "America/New_York", zoom: 12 },
  "954": { regionName: "Fort Lauderdale / Hollywood (Broward), Florida, EE.UU.", lat: 26.1224, lng: -80.1373, timezone: "America/New_York", zoom: 12 },
  "754": { regionName: "Fort Lauderdale (Broward), Florida, EE.UU.", lat: 26.1224, lng: -80.1373, timezone: "America/New_York", zoom: 12 },
  "561": { regionName: "West Palm Beach / Boca Ratón, Florida, EE.UU.", lat: 26.7153, lng: -80.0534, timezone: "America/New_York", zoom: 12 },
  "728": { regionName: "West Palm Beach, Florida, EE.UU.", lat: 26.7153, lng: -80.0534, timezone: "America/New_York", zoom: 12 },
  "407": { regionName: "Orlando / Kissimmee, Florida, EE.UU.", lat: 28.5383, lng: -81.3792, timezone: "America/New_York", zoom: 12 },
  "321": { regionName: "Orlando / Melbourne / Cabo Cañaveral, Florida, EE.UU.", lat: 28.3922, lng: -80.6077, timezone: "America/New_York", zoom: 11 },
  "813": { regionName: "Tampa, Florida, EE.UU.", lat: 27.9506, lng: -82.4572, timezone: "America/New_York", zoom: 12 },
  "656": { regionName: "Tampa, Florida, EE.UU.", lat: 27.9506, lng: -82.4572, timezone: "America/New_York", zoom: 12 },
  "727": { regionName: "St. Petersburg / Clearwater, Florida, EE.UU.", lat: 27.7676, lng: -82.6403, timezone: "America/New_York", zoom: 12 },
  "239": { regionName: "Fort Myers / Cape Coral / Naples, Florida, EE.UU.", lat: 26.6406, lng: -81.8723, timezone: "America/New_York", zoom: 12 },
  "904": { regionName: "Jacksonville, Florida, EE.UU.", lat: 30.3322, lng: -81.6557, timezone: "America/New_York", zoom: 12 },
  "324": { regionName: "Jacksonville, Florida, EE.UU.", lat: 30.3322, lng: -81.6557, timezone: "America/New_York", zoom: 12 },
  "850": { regionName: "Tallahassee / Pensacola / Panama City, Florida, EE.UU.", lat: 30.4383, lng: -84.2807, timezone: "America/New_York", zoom: 11 },
  "448": { regionName: "Tallahassee / Pensacola, Florida, EE.UU.", lat: 30.4383, lng: -84.2807, timezone: "America/New_York", zoom: 11 },
  "352": { regionName: "Gainesville / Ocala, Florida, EE.UU.", lat: 29.6516, lng: -82.3248, timezone: "America/New_York", zoom: 11 },
  "386": { regionName: "Daytona Beach / Deltona, Florida, EE.UU.", lat: 29.2108, lng: -81.0228, timezone: "America/New_York", zoom: 12 },
  "772": { regionName: "Port St. Lucie / Vero Beach, Florida, EE.UU.", lat: 27.273, lng: -80.3582, timezone: "America/New_York", zoom: 12 },
  "863": { regionName: "Lakeland / Winter Haven, Florida, EE.UU.", lat: 28.0395, lng: -81.9498, timezone: "America/New_York", zoom: 12 },
  "941": { regionName: "Sarasota / Bradenton, Florida, EE.UU.", lat: 27.3364, lng: -82.5307, timezone: "America/New_York", zoom: 12 },
  // New York, New Jersey, Northeast
  "212": { regionName: "Manhattan, Nueva York, EE.UU.", lat: 40.7831, lng: -73.9712, timezone: "America/New_York", zoom: 13 },
  "332": { regionName: "Manhattan, Nueva York, EE.UU.", lat: 40.7831, lng: -73.9712, timezone: "America/New_York", zoom: 13 },
  "646": { regionName: "Manhattan, Nueva York, EE.UU.", lat: 40.758, lng: -73.9855, timezone: "America/New_York", zoom: 12 },
  "718": { regionName: "Brooklyn / Queens / Bronx / Staten Island (NYC), EE.UU.", lat: 40.6782, lng: -73.9442, timezone: "America/New_York", zoom: 12 },
  "347": { regionName: "Brooklyn / Queens / Bronx (NYC), EE.UU.", lat: 40.7282, lng: -73.7949, timezone: "America/New_York", zoom: 12 },
  "917": { regionName: "Ciudad de Nueva York (NYC), EE.UU.", lat: 40.7128, lng: -74.006, timezone: "America/New_York", zoom: 12 },
  "929": { regionName: "Queens / Brooklyn / Bronx (NYC), EE.UU.", lat: 40.7282, lng: -73.7949, timezone: "America/New_York", zoom: 12 },
  "516": { regionName: "Condado de Nassau (Long Island), Nueva York, EE.UU.", lat: 40.7407, lng: -73.5894, timezone: "America/New_York", zoom: 12 },
  "363": { regionName: "Condado de Nassau (Long Island), Nueva York, EE.UU.", lat: 40.7407, lng: -73.5894, timezone: "America/New_York", zoom: 12 },
  "631": { regionName: "Condado de Suffolk (Long Island), Nueva York, EE.UU.", lat: 40.8257, lng: -73.0462, timezone: "America/New_York", zoom: 11 },
  "934": { regionName: "Condado de Suffolk (Long Island), Nueva York, EE.UU.", lat: 40.8257, lng: -73.0462, timezone: "America/New_York", zoom: 11 },
  "914": { regionName: "Condado de Westchester / Yonkers, Nueva York, EE.UU.", lat: 41.122, lng: -73.7949, timezone: "America/New_York", zoom: 12 },
  "845": { regionName: "Hudson Valley (Poughkeepsie / New City), Nueva York, EE.UU.", lat: 41.7004, lng: -73.921, timezone: "America/New_York", zoom: 11 },
  "518": { regionName: "Albany / Schenectady, Nueva York, EE.UU.", lat: 42.6526, lng: -73.7562, timezone: "America/New_York", zoom: 12 },
  "838": { regionName: "Albany, Nueva York, EE.UU.", lat: 42.6526, lng: -73.7562, timezone: "America/New_York", zoom: 12 },
  "315": { regionName: "Syracuse / Utica, Nueva York, EE.UU.", lat: 43.0481, lng: -76.1474, timezone: "America/New_York", zoom: 12 },
  "680": { regionName: "Syracuse, Nueva York, EE.UU.", lat: 43.0481, lng: -76.1474, timezone: "America/New_York", zoom: 12 },
  "585": { regionName: "Rochester, Nueva York, EE.UU.", lat: 43.1566, lng: -77.6088, timezone: "America/New_York", zoom: 12 },
  "716": { regionName: "Buffalo / Niagara Falls, Nueva York, EE.UU.", lat: 42.8864, lng: -78.8784, timezone: "America/New_York", zoom: 12 },
  "607": { regionName: "Binghamton / Ithaca, Nueva York, EE.UU.", lat: 42.0987, lng: -75.918, timezone: "America/New_York", zoom: 12 },
  "201": { regionName: "Jersey City / Hackensack, Nueva Jersey, EE.UU.", lat: 40.7178, lng: -74.0431, timezone: "America/New_York", zoom: 12 },
  "551": { regionName: "Jersey City / Bergen, Nueva Jersey, EE.UU.", lat: 40.7178, lng: -74.0431, timezone: "America/New_York", zoom: 12 },
  "973": { regionName: "Newark / Paterson, Nueva Jersey, EE.UU.", lat: 40.7357, lng: -74.1724, timezone: "America/New_York", zoom: 12 },
  "862": { regionName: "Newark / Paterson, Nueva Jersey, EE.UU.", lat: 40.7357, lng: -74.1724, timezone: "America/New_York", zoom: 12 },
  "732": { regionName: "Edison / New Brunswick / Toms River, Nueva Jersey, EE.UU.", lat: 40.5187, lng: -74.4121, timezone: "America/New_York", zoom: 12 },
  "848": { regionName: "Edison / New Brunswick, Nueva Jersey, EE.UU.", lat: 40.5187, lng: -74.4121, timezone: "America/New_York", zoom: 12 },
  "908": { regionName: "Elizabeth / Union, Nueva Jersey, EE.UU.", lat: 40.664, lng: -74.2107, timezone: "America/New_York", zoom: 12 },
  "609": { regionName: "Trenton / Atlantic City, Nueva Jersey, EE.UU.", lat: 40.2171, lng: -74.7429, timezone: "America/New_York", zoom: 11 },
  "640": { regionName: "Trenton / Atlantic City, Nueva Jersey, EE.UU.", lat: 40.2171, lng: -74.7429, timezone: "America/New_York", zoom: 11 },
  "856": { regionName: "Camden / Cherry Hill, Nueva Jersey, EE.UU.", lat: 39.9259, lng: -75.1196, timezone: "America/New_York", zoom: 12 },
  "203": { regionName: "Bridgeport / New Haven / Stamford, Connecticut, EE.UU.", lat: 41.3083, lng: -72.9279, timezone: "America/New_York", zoom: 11 },
  "475": { regionName: "Bridgeport / New Haven, Connecticut, EE.UU.", lat: 41.3083, lng: -72.9279, timezone: "America/New_York", zoom: 11 },
  "860": { regionName: "Hartford, Connecticut, EE.UU.", lat: 41.7658, lng: -72.6734, timezone: "America/New_York", zoom: 12 },
  "959": { regionName: "Hartford, Connecticut, EE.UU.", lat: 41.7658, lng: -72.6734, timezone: "America/New_York", zoom: 12 },
  "401": { regionName: "Providence, Rhode Island, EE.UU.", lat: 41.824, lng: -71.4128, timezone: "America/New_York", zoom: 12 },
  "617": { regionName: "Boston / Cambridge, Massachusetts, EE.UU.", lat: 42.3601, lng: -71.0589, timezone: "America/New_York", zoom: 12 },
  "857": { regionName: "Boston, Massachusetts, EE.UU.", lat: 42.3601, lng: -71.0589, timezone: "America/New_York", zoom: 12 },
  "508": { regionName: "Worcester / Framingham / Cape Cod, Massachusetts, EE.UU.", lat: 42.2626, lng: -71.8023, timezone: "America/New_York", zoom: 11 },
  "774": { regionName: "Worcester / Framingham, Massachusetts, EE.UU.", lat: 42.2626, lng: -71.8023, timezone: "America/New_York", zoom: 11 },
  "781": { regionName: "Suburbios de Boston (Lynn / Waltham), Massachusetts, EE.UU.", lat: 42.3765, lng: -71.2356, timezone: "America/New_York", zoom: 12 },
  "339": { regionName: "Suburbios de Boston, Massachusetts, EE.UU.", lat: 42.3765, lng: -71.2356, timezone: "America/New_York", zoom: 12 },
  "978": { regionName: "Lowell / Lawrence, Massachusetts, EE.UU.", lat: 42.6334, lng: -71.3162, timezone: "America/New_York", zoom: 12 },
  "351": { regionName: "Lowell / Lawrence, Massachusetts, EE.UU.", lat: 42.6334, lng: -71.3162, timezone: "America/New_York", zoom: 12 },
  "413": { regionName: "Springfield, Massachusetts, EE.UU.", lat: 42.1015, lng: -72.5898, timezone: "America/New_York", zoom: 12 },
  "603": { regionName: "Manchester / Nashua, Nuevo Hampshire, EE.UU.", lat: 42.9956, lng: -71.4548, timezone: "America/New_York", zoom: 12 },
  "802": { regionName: "Burlington, Vermont, EE.UU.", lat: 44.4759, lng: -73.2121, timezone: "America/New_York", zoom: 12 },
  "207": { regionName: "Portland, Maine, EE.UU.", lat: 43.6591, lng: -70.2568, timezone: "America/New_York", zoom: 12 },
  "215": { regionName: "Filadelfia, Pensilvania, EE.UU.", lat: 39.9526, lng: -75.1652, timezone: "America/New_York", zoom: 12 },
  "267": { regionName: "Filadelfia, Pensilvania, EE.UU.", lat: 39.9526, lng: -75.1652, timezone: "America/New_York", zoom: 12 },
  "445": { regionName: "Filadelfia, Pensilvania, EE.UU.", lat: 39.9526, lng: -75.1652, timezone: "America/New_York", zoom: 12 },
  "610": { regionName: "Allentown / Reading, Pensilvania, EE.UU.", lat: 40.6084, lng: -75.4902, timezone: "America/New_York", zoom: 11 },
  "484": { regionName: "Allentown / Reading, Pensilvania, EE.UU.", lat: 40.6084, lng: -75.4902, timezone: "America/New_York", zoom: 11 },
  "717": { regionName: "Harrisburg / Lancaster / York, Pensilvania, EE.UU.", lat: 40.2732, lng: -76.8867, timezone: "America/New_York", zoom: 11 },
  "570": { regionName: "Scranton / Wilkes-Barre, Pensilvania, EE.UU.", lat: 41.409, lng: -75.6624, timezone: "America/New_York", zoom: 12 },
  "412": { regionName: "Pittsburgh, Pensilvania, EE.UU.", lat: 40.4406, lng: -79.9959, timezone: "America/New_York", zoom: 12 },
  "724": { regionName: "Suburbios de Pittsburgh, Pensilvania, EE.UU.", lat: 40.4406, lng: -79.9959, timezone: "America/New_York", zoom: 11 },
  "878": { regionName: "Pittsburgh, Pensilvania, EE.UU.", lat: 40.4406, lng: -79.9959, timezone: "America/New_York", zoom: 12 },
  "814": { regionName: "Erie / State College, Pensilvania, EE.UU.", lat: 42.1292, lng: -80.0851, timezone: "America/New_York", zoom: 11 },
  "302": { regionName: "Wilmington / Dover, Delaware, EE.UU.", lat: 39.7391, lng: -75.5398, timezone: "America/New_York", zoom: 12 },
  // Mid-Atlantic & Southeast
  "202": { regionName: "Washington D.C., EE.UU.", lat: 38.9072, lng: -77.0369, timezone: "America/New_York", zoom: 12 },
  "301": { regionName: "Silver Spring / Rockville, Maryland, EE.UU.", lat: 38.9907, lng: -77.0261, timezone: "America/New_York", zoom: 12 },
  "240": { regionName: "Silver Spring / Frederick, Maryland, EE.UU.", lat: 39.084, lng: -77.1528, timezone: "America/New_York", zoom: 12 },
  "410": { regionName: "Baltimore / Annapolis, Maryland, EE.UU.", lat: 39.2904, lng: -76.6122, timezone: "America/New_York", zoom: 12 },
  "443": { regionName: "Baltimore, Maryland, EE.UU.", lat: 39.2904, lng: -76.6122, timezone: "America/New_York", zoom: 12 },
  "667": { regionName: "Baltimore, Maryland, EE.UU.", lat: 39.2904, lng: -76.6122, timezone: "America/New_York", zoom: 12 },
  "703": { regionName: "Arlington / Alexandria / Norte de Virginia, EE.UU.", lat: 38.8816, lng: -77.091, timezone: "America/New_York", zoom: 12 },
  "571": { regionName: "Arlington / Fairfax (Norte de Virginia), EE.UU.", lat: 38.8462, lng: -77.3064, timezone: "America/New_York", zoom: 12 },
  "757": { regionName: "Virginia Beach / Norfolk, Virginia, EE.UU.", lat: 36.8529, lng: -75.978, timezone: "America/New_York", zoom: 12 },
  "804": { regionName: "Richmond, Virginia, EE.UU.", lat: 37.5407, lng: -77.436, timezone: "America/New_York", zoom: 12 },
  "540": { regionName: "Roanoke / Fredericksburg, Virginia, EE.UU.", lat: 37.271, lng: -79.9414, timezone: "America/New_York", zoom: 11 },
  "434": { regionName: "Charlottesville / Lynchburg, Virginia, EE.UU.", lat: 38.0293, lng: -78.4767, timezone: "America/New_York", zoom: 12 },
  "304": { regionName: "Charleston / Morgantown, Virginia Occidental, EE.UU.", lat: 38.3498, lng: -81.6326, timezone: "America/New_York", zoom: 11 },
  "704": { regionName: "Charlotte, Carolina del Norte, EE.UU.", lat: 35.2271, lng: -80.8431, timezone: "America/New_York", zoom: 12 },
  "980": { regionName: "Charlotte, Carolina del Norte, EE.UU.", lat: 35.2271, lng: -80.8431, timezone: "America/New_York", zoom: 12 },
  "919": { regionName: "Raleigh / Durham, Carolina del Norte, EE.UU.", lat: 35.7796, lng: -78.6382, timezone: "America/New_York", zoom: 12 },
  "984": { regionName: "Raleigh / Durham, Carolina del Norte, EE.UU.", lat: 35.7796, lng: -78.6382, timezone: "America/New_York", zoom: 12 },
  "336": { regionName: "Greensboro / Winston-Salem, Carolina del Norte, EE.UU.", lat: 36.0726, lng: -79.792, timezone: "America/New_York", zoom: 12 },
  "910": { regionName: "Fayetteville / Wilmington, Carolina del Norte, EE.UU.", lat: 34.2104, lng: -77.8868, timezone: "America/New_York", zoom: 11 },
  "828": { regionName: "Asheville, Carolina del Norte, EE.UU.", lat: 35.5951, lng: -82.5515, timezone: "America/New_York", zoom: 12 },
  "252": { regionName: "Greenville / Rocky Mount, Carolina del Norte, EE.UU.", lat: 35.6127, lng: -77.3664, timezone: "America/New_York", zoom: 11 },
  "803": { regionName: "Columbia, Carolina del Sur, EE.UU.", lat: 34.0007, lng: -81.0348, timezone: "America/New_York", zoom: 12 },
  "843": { regionName: "Charleston / Myrtle Beach, Carolina del Sur, EE.UU.", lat: 32.7765, lng: -79.9311, timezone: "America/New_York", zoom: 12 },
  "864": { regionName: "Greenville / Spartanburg, Carolina del Sur, EE.UU.", lat: 34.8526, lng: -82.394, timezone: "America/New_York", zoom: 12 },
  "404": { regionName: "Atlanta, Georgia, EE.UU.", lat: 33.749, lng: -84.388, timezone: "America/New_York", zoom: 12 },
  "678": { regionName: "Área Metropolitana de Atlanta, Georgia, EE.UU.", lat: 33.749, lng: -84.388, timezone: "America/New_York", zoom: 11 },
  "470": { regionName: "Atlanta, Georgia, EE.UU.", lat: 33.749, lng: -84.388, timezone: "America/New_York", zoom: 12 },
  "770": { regionName: "Suburbios de Atlanta / Marietta, Georgia, EE.UU.", lat: 33.9526, lng: -84.5499, timezone: "America/New_York", zoom: 11 },
  "912": { regionName: "Savannah, Georgia, EE.UU.", lat: 32.0809, lng: -81.0912, timezone: "America/New_York", zoom: 12 },
  "706": { regionName: "Augusta / Columbus / Athens, Georgia, EE.UU.", lat: 33.4735, lng: -82.0105, timezone: "America/New_York", zoom: 11 },
  "478": { regionName: "Macon, Georgia, EE.UU.", lat: 32.8407, lng: -83.6324, timezone: "America/New_York", zoom: 12 },
  "229": { regionName: "Albany / Valdosta, Georgia, EE.UU.", lat: 31.5785, lng: -84.1557, timezone: "America/New_York", zoom: 11 },
  "205": { regionName: "Birmingham / Tuscaloosa, Alabama, EE.UU.", lat: 33.5186, lng: -86.8104, timezone: "America/Chicago", zoom: 12 },
  "256": { regionName: "Huntsville, Alabama, EE.UU.", lat: 34.7304, lng: -86.5861, timezone: "America/Chicago", zoom: 12 },
  "334": { regionName: "Montgomery / Auburn, Alabama, EE.UU.", lat: 32.3792, lng: -86.3077, timezone: "America/Chicago", zoom: 12 },
  "251": { regionName: "Mobile, Alabama, EE.UU.", lat: 30.6954, lng: -88.0399, timezone: "America/Chicago", zoom: 12 },
  "615": { regionName: "Nashville, Tennessee, EE.UU.", lat: 36.1627, lng: -86.7816, timezone: "America/Chicago", zoom: 12 },
  "629": { regionName: "Nashville, Tennessee, EE.UU.", lat: 36.1627, lng: -86.7816, timezone: "America/Chicago", zoom: 12 },
  "901": { regionName: "Memphis, Tennessee, EE.UU.", lat: 35.1495, lng: -90.049, timezone: "America/Chicago", zoom: 12 },
  "865": { regionName: "Knoxville, Tennessee, EE.UU.", lat: 35.9606, lng: -83.9207, timezone: "America/New_York", zoom: 12 },
  "423": { regionName: "Chattanooga, Tennessee, EE.UU.", lat: 35.0456, lng: -85.3097, timezone: "America/New_York", zoom: 12 },
  "502": { regionName: "Louisville, Kentucky, EE.UU.", lat: 38.2527, lng: -85.7585, timezone: "America/Kentucky/Louisville", zoom: 12 },
  "859": { regionName: "Lexington, Kentucky, EE.UU.", lat: 38.0406, lng: -84.5037, timezone: "America/New_York", zoom: 12 },
  "601": { regionName: "Jackson, Misisipi, EE.UU.", lat: 32.2988, lng: -90.1848, timezone: "America/Chicago", zoom: 12 },
  "228": { regionName: "Gulfport / Biloxi, Misisipi, EE.UU.", lat: 30.3674, lng: -89.0928, timezone: "America/Chicago", zoom: 12 },
  "504": { regionName: "Nueva Orleans, Luisiana, EE.UU.", lat: 29.9511, lng: -90.0715, timezone: "America/Chicago", zoom: 12 },
  "225": { regionName: "Baton Rouge, Luisiana, EE.UU.", lat: 30.4515, lng: -91.1871, timezone: "America/Chicago", zoom: 12 },
  "337": { regionName: "Lafayette / Lake Charles, Luisiana, EE.UU.", lat: 30.2241, lng: -92.0198, timezone: "America/Chicago", zoom: 12 },
  "318": { regionName: "Shreveport / Monroe, Luisiana, EE.UU.", lat: 32.5252, lng: -93.7502, timezone: "America/Chicago", zoom: 12 },
  "501": { regionName: "Little Rock, Arkansas, EE.UU.", lat: 34.7465, lng: -92.2896, timezone: "America/Chicago", zoom: 12 },
  "479": { regionName: "Fayetteville / Bentonville, Arkansas, EE.UU.", lat: 36.0626, lng: -94.1574, timezone: "America/Chicago", zoom: 12 },
  // Midwest & Plains
  "312": { regionName: "Chicago (Centro), Illinois, EE.UU.", lat: 41.8781, lng: -87.6298, timezone: "America/Chicago", zoom: 12 },
  "773": { regionName: "Chicago, Illinois, EE.UU.", lat: 41.8781, lng: -87.6298, timezone: "America/Chicago", zoom: 12 },
  "872": { regionName: "Chicago, Illinois, EE.UU.", lat: 41.8781, lng: -87.6298, timezone: "America/Chicago", zoom: 12 },
  "630": { regionName: "Aurora / Naperville, Illinois, EE.UU.", lat: 41.7508, lng: -88.1535, timezone: "America/Chicago", zoom: 12 },
  "331": { regionName: "Aurora / Naperville, Illinois, EE.UU.", lat: 41.7508, lng: -88.1535, timezone: "America/Chicago", zoom: 12 },
  "847": { regionName: "Evanston / Schaumburg (Norte de Chicago), Illinois, EE.UU.", lat: 42.0451, lng: -87.6877, timezone: "America/Chicago", zoom: 12 },
  "224": { regionName: "Evanston / Schaumburg / Waukegan, Illinois, EE.UU.", lat: 42.0451, lng: -87.6877, timezone: "America/Chicago", zoom: 12 },
  "708": { regionName: "Cicero / Oak Lawn (Sur de Chicago), Illinois, EE.UU.", lat: 41.8456, lng: -87.7539, timezone: "America/Chicago", zoom: 12 },
  "815": { regionName: "Joliet / Rockford, Illinois, EE.UU.", lat: 41.525, lng: -88.0817, timezone: "America/Chicago", zoom: 11 },
  "217": { regionName: "Springfield / Champaign, Illinois, EE.UU.", lat: 39.7817, lng: -89.6501, timezone: "America/Chicago", zoom: 11 },
  "309": { regionName: "Peoria / Bloomington, Illinois, EE.UU.", lat: 40.6936, lng: -89.589, timezone: "America/Chicago", zoom: 12 },
  "313": { regionName: "Detroit, Míchigan, EE.UU.", lat: 42.3314, lng: -83.0458, timezone: "America/Detroit", zoom: 12 },
  "248": { regionName: "Troy / Pontiac (Oakland County), Míchigan, EE.UU.", lat: 42.6064, lng: -83.1498, timezone: "America/Detroit", zoom: 12 },
  "586": { regionName: "Warren / Sterling Heights, Míchigan, EE.UU.", lat: 42.5145, lng: -83.0147, timezone: "America/Detroit", zoom: 12 },
  "734": { regionName: "Ann Arbor / Canton, Míchigan, EE.UU.", lat: 42.2808, lng: -83.743, timezone: "America/Detroit", zoom: 12 },
  "616": { regionName: "Grand Rapids, Míchigan, EE.UU.", lat: 42.9634, lng: -85.6681, timezone: "America/Detroit", zoom: 12 },
  "517": { regionName: "Lansing, Míchigan, EE.UU.", lat: 42.7325, lng: -84.5555, timezone: "America/Detroit", zoom: 12 },
  "810": { regionName: "Flint, Míchigan, EE.UU.", lat: 43.0125, lng: -83.6875, timezone: "America/Detroit", zoom: 12 },
  "216": { regionName: "Cleveland, Ohio, EE.UU.", lat: 41.4993, lng: -81.6944, timezone: "America/New_York", zoom: 12 },
  "440": { regionName: "Suburbios de Cleveland, Ohio, EE.UU.", lat: 41.4993, lng: -81.6944, timezone: "America/New_York", zoom: 11 },
  "330": { regionName: "Akron / Canton / Youngstown, Ohio, EE.UU.", lat: 41.0814, lng: -81.519, timezone: "America/New_York", zoom: 11 },
  "614": { regionName: "Columbus, Ohio, EE.UU.", lat: 39.9612, lng: -82.9988, timezone: "America/New_York", zoom: 12 },
  "380": { regionName: "Columbus, Ohio, EE.UU.", lat: 39.9612, lng: -82.9988, timezone: "America/New_York", zoom: 12 },
  "513": { regionName: "Cincinnati, Ohio, EE.UU.", lat: 39.1031, lng: -84.512, timezone: "America/New_York", zoom: 12 },
  "937": { regionName: "Dayton, Ohio, EE.UU.", lat: 39.7589, lng: -84.1916, timezone: "America/New_York", zoom: 12 },
  "419": { regionName: "Toledo, Ohio, EE.UU.", lat: 41.6528, lng: -83.5379, timezone: "America/New_York", zoom: 12 },
  "317": { regionName: "Indianápolis, Indiana, EE.UU.", lat: 39.7684, lng: -86.1581, timezone: "America/Indiana/Indianapolis", zoom: 12 },
  "463": { regionName: "Indianápolis, Indiana, EE.UU.", lat: 39.7684, lng: -86.1581, timezone: "America/Indiana/Indianapolis", zoom: 12 },
  "219": { regionName: "Gary / Hammond, Indiana, EE.UU.", lat: 41.5934, lng: -87.3464, timezone: "America/Chicago", zoom: 12 },
  "260": { regionName: "Fort Wayne, Indiana, EE.UU.", lat: 41.0793, lng: -85.1394, timezone: "America/Indiana/Indianapolis", zoom: 12 },
  "574": { regionName: "South Bend / Elkhart, Indiana, EE.UU.", lat: 41.6764, lng: -86.252, timezone: "America/Indiana/Indianapolis", zoom: 12 },
  "414": { regionName: "Milwaukee, Wisconsin, EE.UU.", lat: 43.0389, lng: -87.9065, timezone: "America/Chicago", zoom: 12 },
  "262": { regionName: "Kenosha / Racine / Waukesha, Wisconsin, EE.UU.", lat: 43.0117, lng: -88.2315, timezone: "America/Chicago", zoom: 11 },
  "608": { regionName: "Madison, Wisconsin, EE.UU.", lat: 43.0731, lng: -89.4012, timezone: "America/Chicago", zoom: 12 },
  "920": { regionName: "Green Bay / Appleton, Wisconsin, EE.UU.", lat: 44.5133, lng: -88.0133, timezone: "America/Chicago", zoom: 12 },
  "612": { regionName: "Mineápolis, Minnesota, EE.UU.", lat: 44.9778, lng: -93.265, timezone: "America/Chicago", zoom: 12 },
  "651": { regionName: "Saint Paul, Minnesota, EE.UU.", lat: 44.9537, lng: -93.09, timezone: "America/Chicago", zoom: 12 },
  "763": { regionName: "Suburbios Norte de Mineápolis, Minnesota, EE.UU.", lat: 45.0941, lng: -93.3563, timezone: "America/Chicago", zoom: 12 },
  "952": { regionName: "Bloomington / Edina, Minnesota, EE.UU.", lat: 44.8408, lng: -93.2983, timezone: "America/Chicago", zoom: 12 },
  "515": { regionName: "Des Moines, Iowa, EE.UU.", lat: 41.5868, lng: -93.625, timezone: "America/Chicago", zoom: 12 },
  "319": { regionName: "Cedar Rapids / Iowa City, Iowa, EE.UU.", lat: 41.9779, lng: -91.6656, timezone: "America/Chicago", zoom: 12 },
  "314": { regionName: "San Luis (St. Louis), Misuri, EE.UU.", lat: 38.627, lng: -90.1994, timezone: "America/Chicago", zoom: 12 },
  "636": { regionName: "Suburbios Oeste de St. Louis, Misuri, EE.UU.", lat: 38.7881, lng: -90.4974, timezone: "America/Chicago", zoom: 12 },
  "816": { regionName: "Kansas City, Misuri, EE.UU.", lat: 39.0997, lng: -94.5786, timezone: "America/Chicago", zoom: 12 },
  "417": { regionName: "Springfield / Branson, Misuri, EE.UU.", lat: 37.209, lng: -93.2923, timezone: "America/Chicago", zoom: 12 },
  "913": { regionName: "Overland Park / Kansas City, Kansas, EE.UU.", lat: 38.9822, lng: -94.6708, timezone: "America/Chicago", zoom: 12 },
  "316": { regionName: "Wichita, Kansas, EE.UU.", lat: 37.6872, lng: -97.3301, timezone: "America/Chicago", zoom: 12 },
  "402": { regionName: "Omaha / Lincoln, Nebraska, EE.UU.", lat: 41.2565, lng: -95.9345, timezone: "America/Chicago", zoom: 12 },
  "531": { regionName: "Omaha / Lincoln, Nebraska, EE.UU.", lat: 41.2565, lng: -95.9345, timezone: "America/Chicago", zoom: 12 },
  "605": { regionName: "Sioux Falls, Dakota del Sur, EE.UU.", lat: 43.5446, lng: -96.7311, timezone: "America/Chicago", zoom: 12 },
  "701": { regionName: "Fargo / Bismarck, Dakota del Norte, EE.UU.", lat: 46.8772, lng: -96.7898, timezone: "America/Chicago", zoom: 11 },
  "405": { regionName: "Oklahoma City, Oklahoma, EE.UU.", lat: 35.4676, lng: -97.5164, timezone: "America/Chicago", zoom: 12 },
  "918": { regionName: "Tulsa, Oklahoma, EE.UU.", lat: 36.154, lng: -95.9928, timezone: "America/Chicago", zoom: 12 },
  "539": { regionName: "Tulsa, Oklahoma, EE.UU.", lat: 36.154, lng: -95.9928, timezone: "America/Chicago", zoom: 12 },
  "808": { regionName: "Honolulu / Hawái, EE.UU.", lat: 21.3069, lng: -157.8583, timezone: "Pacific/Honolulu", zoom: 10 },
  "907": { regionName: "Anchorage / Alaska, EE.UU.", lat: 61.2181, lng: -149.9003, timezone: "America/Anchorage", zoom: 9 },
  // Canadá
  "416": { regionName: "Toronto, Ontario, Canadá", lat: 43.6532, lng: -79.3832, timezone: "America/Toronto", zoom: 12 },
  "647": { regionName: "Toronto, Ontario, Canadá", lat: 43.6532, lng: -79.3832, timezone: "America/Toronto", zoom: 12 },
  "437": { regionName: "Toronto, Ontario, Canadá", lat: 43.6532, lng: -79.3832, timezone: "America/Toronto", zoom: 12 },
  "905": { regionName: "Mississauga / Brampton / Hamilton, Ontario, Canadá", lat: 43.589, lng: -79.6441, timezone: "America/Toronto", zoom: 11 },
  "289": { regionName: "Mississauga / Hamilton, Ontario, Canadá", lat: 43.589, lng: -79.6441, timezone: "America/Toronto", zoom: 11 },
  "365": { regionName: "Mississauga / Hamilton, Ontario, Canadá", lat: 43.589, lng: -79.6441, timezone: "America/Toronto", zoom: 11 },
  "613": { regionName: "Ottawa, Ontario, Canadá", lat: 45.4215, lng: -75.6972, timezone: "America/Toronto", zoom: 12 },
  "519": { regionName: "London / Kitchener / Windsor, Ontario, Canadá", lat: 42.9849, lng: -81.2453, timezone: "America/Toronto", zoom: 11 },
  "514": { regionName: "Montreal, Quebec, Canadá", lat: 45.5017, lng: -73.5673, timezone: "America/Toronto", zoom: 12 },
  "438": { regionName: "Montreal, Quebec, Canadá", lat: 45.5017, lng: -73.5673, timezone: "America/Toronto", zoom: 12 },
  "450": { regionName: "Laval / Longueuil, Quebec, Canadá", lat: 45.5758, lng: -73.692, timezone: "America/Toronto", zoom: 11 },
  "418": { regionName: "Ciudad de Quebec, Quebec, Canadá", lat: 46.8139, lng: -71.208, timezone: "America/Toronto", zoom: 12 },
  "604": { regionName: "Vancouver, Columbia Británica, Canadá", lat: 49.2827, lng: -123.1207, timezone: "America/Vancouver", zoom: 12 },
  "778": { regionName: "Vancouver / Surrey, Columbia Británica, Canadá", lat: 49.2827, lng: -123.1207, timezone: "America/Vancouver", zoom: 11 },
  "236": { regionName: "Vancouver, Columbia Británica, Canadá", lat: 49.2827, lng: -123.1207, timezone: "America/Vancouver", zoom: 12 },
  "250": { regionName: "Victoria / Kelowna, Columbia Británica, Canadá", lat: 48.4284, lng: -123.3656, timezone: "America/Vancouver", zoom: 11 },
  "403": { regionName: "Calgary, Alberta, Canadá", lat: 51.0447, lng: -114.0719, timezone: "America/Edmonton", zoom: 12 },
  "587": { regionName: "Calgary / Edmonton, Alberta, Canadá", lat: 51.0447, lng: -114.0719, timezone: "America/Edmonton", zoom: 11 },
  "780": { regionName: "Edmonton, Alberta, Canadá", lat: 53.5461, lng: -113.4938, timezone: "America/Edmonton", zoom: 12 },
  "204": { regionName: "Winnipeg, Manitoba, Canadá", lat: 49.8951, lng: -97.1384, timezone: "America/Winnipeg", zoom: 12 },
  "306": { regionName: "Saskatoon / Regina, Saskatchewan, Canadá", lat: 52.1332, lng: -106.67, timezone: "America/Regina", zoom: 11 },
  "902": { regionName: "Halifax, Nueva Escocia, Canadá", lat: 44.6488, lng: -63.5752, timezone: "America/Halifax", zoom: 12 },
  // Caribe NANPA
  "787": { regionName: "San Juan / Puerto Rico", lat: 18.4655, lng: -66.1057, timezone: "America/Puerto_Rico", zoom: 11 },
  "939": { regionName: "San Juan / Puerto Rico", lat: 18.4655, lng: -66.1057, timezone: "America/Puerto_Rico", zoom: 11 },
  "809": { regionName: "Santo Domingo / República Dominicana", lat: 18.4861, lng: -69.9312, timezone: "America/Santo_Domingo", zoom: 10 },
  "829": { regionName: "Santo Domingo / República Dominicana", lat: 18.4861, lng: -69.9312, timezone: "America/Santo_Domingo", zoom: 10 },
  "849": { regionName: "Santo Domingo / República Dominicana", lat: 18.4861, lng: -69.9312, timezone: "America/Santo_Domingo", zoom: 10 },
  "876": { regionName: "Kingston / Montego Bay, Jamaica", lat: 17.9714, lng: -76.7936, timezone: "America/Jamaica", zoom: 10 },
  "658": { regionName: "Kingston, Jamaica", lat: 17.9714, lng: -76.7936, timezone: "America/Jamaica", zoom: 10 },
  "242": { regionName: "Nasáu, Bahamas", lat: 25.0443, lng: -77.3504, timezone: "America/Nassau", zoom: 11 },
  "246": { regionName: "Bridgetown, Barbados", lat: 13.0969, lng: -59.6145, timezone: "America/Barbados", zoom: 11 },
  "868": { regionName: "Puerto España, Trinidad y Tobago", lat: 10.6549, lng: -61.5019, timezone: "America/Port_of_Spain", zoom: 11 },
  "345": { regionName: "George Town, Islas Caimán", lat: 19.2869, lng: -81.3674, timezone: "America/Cayman", zoom: 11 },
  "340": { regionName: "Charlotte Amalie, Islas Vírgenes de EE.UU.", lat: 18.3381, lng: -64.8941, timezone: "America/St_Thomas", zoom: 11 },
};

function resolveCountryDisplayName(iso?: string): string {
  if (!iso) return "Internacional / Desconocido";
  try {
    const dn = new Intl.DisplayNames(["es-419", "es"], { type: "region" });
    return dn.of(iso.toUpperCase()) || iso;
  } catch {
    return iso;
  }
}

function translateLineType(type?: NumberType): {
  code: string;
  label: string;
} {
  switch (type) {
    case "MOBILE":
      return { code: "MOBILE", label: "" };
    case "FIXED_LINE":
      return { code: "FIXED_LINE", label: "" };
    case "FIXED_LINE_OR_MOBILE":
      return { code: "FIXED_LINE_OR_MOBILE", label: "" };
    case "VOIP":
      return { code: "VOIP", label: "" };
    default:
      return { code: "STANDARD", label: "" };
  }
}

const OLC_ALPHABET = "23456789CFGHJMPQRVWX";

export function encodeOpenLocationCode(lat: number, lng: number): string {
  const clampedLat = Math.min(89.999999, Math.max(-90, lat));
  let normLng = lng;
  while (normLng < -180) normLng += 360;
  while (normLng >= 180) normLng -= 360;

  let latVal = Math.floor(Math.round((clampedLat + 90) * 8000));
  let lngVal = Math.floor(Math.round((normLng + 180) * 8000));

  const digits: string[] = [];
  for (let i = 0; i < 5; i++) {
    const lngDigit = lngVal % 20;
    const latDigit = latVal % 20;
    digits.unshift(OLC_ALPHABET[latDigit] + OLC_ALPHABET[lngDigit]);
    latVal = Math.floor(latVal / 20);
    lngVal = Math.floor(lngVal / 20);
  }

  const joined = digits.join("");
  return `${joined.slice(0, 8)}+${joined.slice(8)}`;
}

function toSingleDms(
  coord: number,
  posHemisphere: string,
  negHemisphere: string
): string {
  const abs = Math.abs(coord);
  const deg = Math.floor(abs);
  const minFloat = (abs - deg) * 60;
  const min = Math.floor(minFloat);
  const sec = ((minFloat - min) * 60).toFixed(1);
  const hem = coord >= 0 ? posHemisphere : negHemisphere;
  return `${deg}°${String(min).padStart(2, "0")}'${String(sec).padStart(4, "0")}"${hem}`;
}

export function formatDmsCoordinates(lat: number, lng: number): string {
  return `${toSingleDms(lat, "N", "S")} ${toSingleDms(lng, "E", "O")}`;
}

export function buildOsmEmbedUrl(lat: number, lng: number, zoom: number): string {
  const span =
    zoom >= 18
      ? 0.0016
      : zoom >= 17
        ? 0.0028
        : zoom >= 15
          ? 0.0075
          : zoom >= 13
            ? 0.025
            : zoom >= 11
              ? 0.085
              : zoom >= 9
                ? 0.28
                : zoom >= 6
                  ? 2.2
                  : 5.5;
  const minLon = (lng - span).toFixed(6);
  const minLat = (lat - span * 0.72).toFixed(6);
  const maxLon = (lng + span).toFixed(6);
  const maxLat = (lat + span * 0.72).toFixed(6);
  return `https://www.openstreetmap.org/export/embed.html?bbox=${minLon}%2C${minLat}%2C${maxLon}%2C${maxLat}&layer=mapnik&marker=${lat.toFixed(6)}%2C${lng.toFixed(6)}`;
}

export function formatDestinationLocalTime(timezone: string): string {
  try {
    return new Intl.DateTimeFormat("es-ES", {
      timeZone: timezone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZoneName: "short",
    }).format(new Date());
  } catch {
    return new Date().toLocaleTimeString("es-ES", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }
}

function resolveCarrierAndRegionalGeo(
  countryIso: string,
  nationalDigits: string,
  lineType?: NumberType
): {
  geo: GeoHub;
  precision: "area_code" | "country_level";
  carrierHint: string;
  portabilityNote: string;
} {
  const fallback = COUNTRY_DEFAULT_GEO[countryIso] || {
    regionName: resolveCountryDisplayName(countryIso),
    lat: 20.0,
    lng: 0.0,
    timezone: "UTC",
    zoom: 11,
    regulator: "UIT-T E.164",
    mobileCarriers: "",
  };

  if (countryIso === "PE") {
    if (nationalDigits.startsWith("9") && nationalDigits.length === 9) {
      const three = nationalDigits.slice(0, 3);
      if (PERU_MOBILE_REGIONAL_SERIES[three]) {
        return {
          geo: PERU_MOBILE_REGIONAL_SERIES[three],
          precision: "area_code",
          carrierHint: "",
          portabilityNote: "",
        };
      }
      return {
        geo: COUNTRY_DEFAULT_GEO.PE,
        precision: "country_level",
        carrierHint: "",
        portabilityNote: "",
      };
    }
    const twoDigit = nationalDigits.slice(0, 2);
    if (nationalDigits.startsWith("1") && nationalDigits.length >= 7) {
      return { geo: PERU_FIXED_PREFIXES["1"], precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
    if (PERU_FIXED_PREFIXES[twoDigit]) {
      return { geo: PERU_FIXED_PREFIXES[twoDigit], precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
  }

  if (countryIso === "CU") {
    if (nationalDigits.startsWith("7") && nationalDigits.length === 8) {
      const three = nationalDigits.slice(0, 3);
      const muni = CUBA_HAVANA_MUNICIPAL_PREFIXES[three] || CUBA_FIXED_PREFIXES["7"];
      return { geo: muni, precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
    const two = nationalDigits.slice(0, 2);
    if (!nationalDigits.startsWith("5") && !nationalDigits.startsWith("63") && CUBA_FIXED_PREFIXES[two]) {
      return { geo: CUBA_FIXED_PREFIXES[two], precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
    return {
      geo: COUNTRY_DEFAULT_GEO.CU,
      precision: "country_level",
      carrierHint: "",
      portabilityNote: "",
    };
  }

  if (countryIso === "MX") {
    const cleanMx =
      nationalDigits.length === 11 && nationalDigits.startsWith("1")
        ? nationalDigits.slice(1)
        : nationalDigits;
    const two = cleanMx.slice(0, 2);
    const three = cleanMx.slice(0, 3);
    const matched =
      (two === "55" || two === "56" || two === "33" || two === "81"
        ? MEXICO_AREA_PREFIXES[two]
        : undefined) || MEXICO_AREA_PREFIXES[three];
    if (matched) {
      return { geo: matched, precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
  }

  if (countryIso === "CO") {
    const three = nationalDigits.slice(0, 3);
    if (COLOMBIA_FIXED_PREFIXES[three]) {
      return { geo: COLOMBIA_FIXED_PREFIXES[three], precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
    return {
      geo: COUNTRY_DEFAULT_GEO.CO,
      precision: "country_level",
      carrierHint: "",
      portabilityNote: "",
    };
  }

  if (countryIso === "VE") {
    const three = nationalDigits.slice(0, 3);
    if (VENEZUELA_AREA_PREFIXES[three]) {
      return { geo: VENEZUELA_AREA_PREFIXES[three], precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
    return {
      geo: COUNTRY_DEFAULT_GEO.VE,
      precision: "country_level",
      carrierHint: "",
      portabilityNote: "",
    };
  }

  if (countryIso === "EC") {
    const one = nationalDigits.slice(0, 1);
    if (!nationalDigits.startsWith("9") && ECUADOR_FIXED_PREFIXES[one]) {
      return { geo: ECUADOR_FIXED_PREFIXES[one], precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
    return {
      geo: COUNTRY_DEFAULT_GEO.EC,
      precision: "country_level",
      carrierHint: "",
      portabilityNote: "",
    };
  }

  if (countryIso === "BO") {
    const one = nationalDigits.slice(0, 1);
    if (!nationalDigits.startsWith("6") && !nationalDigits.startsWith("7") && BOLIVIA_FIXED_PREFIXES[one]) {
      return { geo: BOLIVIA_FIXED_PREFIXES[one], precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
    return {
      geo: COUNTRY_DEFAULT_GEO.BO,
      precision: "country_level",
      carrierHint: "",
      portabilityNote: "",
    };
  }

  if (countryIso === "ES") {
    const three = nationalDigits.slice(0, 3);
    const two = nationalDigits.slice(0, 2);
    if (SPAIN_FIXED_PREFIXES[three]) {
      return { geo: SPAIN_FIXED_PREFIXES[three], precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
    if (SPAIN_FIXED_PREFIXES[two]) {
      return { geo: SPAIN_FIXED_PREFIXES[two], precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
    return {
      geo: COUNTRY_DEFAULT_GEO.ES,
      precision: "country_level",
      carrierHint: "",
      portabilityNote: "",
    };
  }

  if (countryIso === "AR") {
    const cleanAr = nationalDigits.startsWith("9")
      ? nationalDigits.slice(1)
      : nationalDigits;
    const two = cleanAr.slice(0, 2);
    const three = cleanAr.slice(0, 3);
    const four = cleanAr.slice(0, 4);
    const matched =
      (two === "11" ? ARGENTINA_PREFIXES["11"] : undefined) ||
      ARGENTINA_PREFIXES[three] ||
      ARGENTINA_PREFIXES[four];
    if (matched) {
      return { geo: matched, precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
  }

  if (countryIso === "CL") {
    if (nationalDigits.startsWith("9") && nationalDigits.length === 9) {
      return {
        geo: COUNTRY_DEFAULT_GEO.CL,
        precision: "country_level",
        carrierHint: "",
        portabilityNote: "",
      };
    }
    const two = nationalDigits.slice(0, 2);
    if (nationalDigits.startsWith("2") && nationalDigits.length === 9) {
      return { geo: CHILE_FIXED_PREFIXES["2"], precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
    if (CHILE_FIXED_PREFIXES[two]) {
      return { geo: CHILE_FIXED_PREFIXES[two], precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
  }

  if (countryIso === "BR") {
    const ddd = nationalDigits.slice(0, 2);
    if (BRAZIL_DDD_PREFIXES[ddd]) {
      return { geo: BRAZIL_DDD_PREFIXES[ddd], precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
  }

  if (
    countryIso === "US" ||
    countryIso === "CA" ||
    countryIso === "DO" ||
    countryIso === "PR" ||
    countryIso === "JM" ||
    countryIso === "BS" ||
    countryIso === "BB" ||
    countryIso === "TT"
  ) {
    const npa = nationalDigits.slice(0, 3);
    if (US_NANPA_AREA_PREFIXES[npa]) {
      return { geo: US_NANPA_AREA_PREFIXES[npa], precision: "area_code", carrierHint: "", portabilityNote: "" };
    }
  }

  return {
    geo: fallback,
    precision: "country_level",
    carrierHint: lineType ? String(lineType) : "",
    portabilityNote: "",
  };
}

function convertSpanishSpokenNumberWords(raw: string): string {
  let s = raw
    .replace(/á/gi, "a")
    .replace(/é/gi, "e")
    .replace(/í/gi, "i")
    .replace(/ó/gi, "o")
    .replace(/ú/gi, "u");

  const tensMap: Record<string, number> = {
    treinta: 30,
    cuarenta: 40,
    cincuenta: 50,
    sesenta: 60,
    setenta: 70,
    ochenta: 80,
    noventa: 90,
  };
  const unitsMap: Record<string, number> = {
    cero: 0,
    uno: 1,
    un: 1,
    dos: 2,
    tres: 3,
    cuatro: 4,
    cinco: 5,
    seis: 6,
    siete: 7,
    ocho: 8,
    nueve: 9,
  };

  // 31..99 ("cincuenta y dos" -> "52")
  s = s.replace(
    /\b(treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)\s+y\s+(uno|un|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b/gi,
    (_, t: string, u: string) =>
      String(tensMap[t.toLowerCase()] + unitsMap[u.toLowerCase()])
  );

  // 10..29 + exact tens
  const exactWords: Array<[RegExp, string]> = [
    [/\bveintiun(?:o)?\b/gi, "21"],
    [/\bveintidos\b/gi, "22"],
    [/\bveintitres\b/gi, "23"],
    [/\bveinticuatro\b/gi, "24"],
    [/\bveinticinco\b/gi, "25"],
    [/\bveintiseis\b/gi, "26"],
    [/\bveintisiete\b/gi, "27"],
    [/\bveintiocho\b/gi, "28"],
    [/\bveintinueve\b/gi, "29"],
    [/\bdieciseis\b/gi, "16"],
    [/\bdiecisiete\b/gi, "17"],
    [/\bdieciocho\b/gi, "18"],
    [/\bdiecinueve\b/gi, "19"],
    [/\bveinte\b/gi, "20"],
    [/\bquince\b/gi, "15"],
    [/\bcatorce\b/gi, "14"],
    [/\btrece\b/gi, "13"],
    [/\bdoce\b/gi, "12"],
    [/\bonce\b/gi, "11"],
    [/\bdiez\b/gi, "10"],
    [/\btreinta\b/gi, "30"],
    [/\bcuarenta\b/gi, "40"],
    [/\bcincuenta\b/gi, "50"],
    [/\bsesenta\b/gi, "60"],
    [/\bsetenta\b/gi, "70"],
    [/\bochenta\b/gi, "80"],
    [/\bnoventa\b/gi, "90"],
    [/\bcero\b/gi, "0"],
    [/\buno\b/gi, "1"],
    [/\bdos\b/gi, "2"],
    [/\btres\b/gi, "3"],
    [/\bcuatro\b/gi, "4"],
    [/\bcinco\b/gi, "5"],
    [/\bseis\b/gi, "6"],
    [/\bsiete\b/gi, "7"],
    [/\bocho\b/gi, "8"],
    [/\bnueve\b/gi, "9"],
  ];

  for (const [rx, val] of exactWords) {
    s = s.replace(rx, val);
  }

  // Convert "+ un 809..." ("mas un 809...") without touching "rastrea un numero"
  s = s.replace(/\bmas\s+un\s+(?=\d)/gi, "+1 ");
  s = s.replace(/\bmas\s*(?=\d)/gi, "+");
  return s;
}

export function normalizeSpokenPhoneInput(raw: string): string {
  const text = convertSpanishSpokenNumberWords(raw.trim());
  const extracted = text.match(/\+?\d[\d\s().-]{5,28}\d/);
  if (extracted) {
    return extracted[0].trim();
  }
  return text.replace(/[^\d+\s()-]/g, "").trim();
}

/**
 * Recognizes ONLY genuine international calling-code + complete-national-length
 * patterns when the user omitted the leading '+' sign, preventing 8/9/10-digit
 * local numbers from colliding with European/Asian country codes (+66 Thailand,
 * +81 Japan, +98 Iran, +44 UK, +33 France, +49 Germany, +55 Brazil).
 */
function tryExplicitIntlDigitsWithoutPlus(digits: string): PhoneNumber | undefined {
  if (digits.length < 11 || digits.length > 15) return undefined;

  // 11-digit full E.164 without '+'
  if (digits.length === 11) {
    // +1 (NANPA: US/CA/DO/PR/JM)
    if (digits.startsWith("1")) {
      const nanpa = parsePhoneNumberFromString(`+${digits}`);
      if (nanpa?.isValid()) return nanpa;
    }
    // +51 Perú (51 + 9 digits), +56 Chile (56 + 9 digits), +34 España (34 + 9 digits)
    if (digits.startsWith("51") || digits.startsWith("56") || digits.startsWith("34")) {
      const p = parsePhoneNumberFromString(`+${digits}`);
      if (p?.isValid()) return p;
    }
    // +502..507 Centroamérica, +591 Bolivia, +598 Uruguay (3-digit CC + 8 digits)
    if (/^(?:50[2-7]|591|598)/.test(digits)) {
      const p = parsePhoneNumberFromString(`+${digits}`);
      if (p?.isValid()) return p;
    }
  }

  // 12-13 digit full E.164 without '+' (+52 MX, +57 CO, +58 VE, +54 AR, +55 BR, +593 EC, +595 PY, +44 GB, +33 FR, +49 DE, +39 IT)
  if (digits.length >= 12) {
    const p = parsePhoneNumberFromString(`+${digits}`);
    if (p?.isValid()) return p;
  }

  return undefined;
}

// Prevents libphonenumber-js from falsely claiming non-existent Mexican NIRs (like 300, 301, 304, 305, 310, 318, 320, 321, 350, 412, 414, 424) that are actually Colombian or Venezuelan numbers.
const NON_EXISTENT_MEXICO_NIRS = new Set([
  "300", "301", "302", "303", "304", "305", "306", "307", "308", "309",
  "310", "315", "316", "318", "319", "320", "321", "324", "325", "350",
  "412", "414", "416", "424", "426",
]);

function isPlausibleDomesticCandidate(digits: string, country: CountryCode): boolean {
  if (country === "MX" && digits.length === 10) {
    const two = digits.slice(0, 2);
    if (two === "55" || two === "56" || two === "33" || two === "81") return true;
    const three = digits.slice(0, 3);
    if (NON_EXISTENT_MEXICO_NIRS.has(three)) return false;
  }
  // In Peru, domestic 8-digit numbers without '0' are only Lima landlines starting with '1' (not 5XXXXXXX which is Cuban/Central American mobile)
  if (country === "PE" && digits.length === 8 && !digits.startsWith("1")) {
    return false;
  }
  return true;
}

function smartParsePhoneNumber(
  rawInput: string,
  defaultCountry: CountryCode
): PhoneNumber | undefined {
  const normalizedCandidate = normalizeSpokenPhoneInput(rawInput);
  const compact = normalizedCandidate.replace(/[\s().-]+/g, "");
  if (!compact) return undefined;

  let candidate = compact.startsWith("00") ? `+${compact.slice(2)}` : compact;

  // Normalize legacy Mexican mobile format +52 1 XXXXXXXXXX -> +52 XXXXXXXXXX
  if (/^\+521(\d{10})$/.test(candidate)) {
    candidate = `+52${candidate.slice(4)}`;
  } else if (/^521(\d{10})$/.test(candidate)) {
    candidate = `+52${candidate.slice(3)}`;
  }

  if (candidate.startsWith("+")) {
    const intlParsed = parsePhoneNumberFromString(candidate);
    if (intlParsed) return intlParsed;
  }

  const digits = candidate.replace(/\D/g, "");

  // Domestic leading-0 trunk patterns (unambiguous across Americas)
  if (digits.length === 11 && /^0(?:412|414|424|416|426|2\d{2})\d{7}$/.test(digits)) {
    const veParsed = parsePhoneNumberFromString(digits, "VE");
    if (veParsed?.isValid()) return veParsed;
  }
  if (digits.length === 10 && /^09[5-9]\d{7}$/.test(digits)) {
    const ecOrPy =
      defaultCountry === "PY"
        ? parsePhoneNumberFromString(digits, "PY")
        : parsePhoneNumberFromString(digits, "EC");
    if (ecOrPy?.isValid()) return ecOrPy;
  }
  if (digits.length === 9 && /^09[1-9]\d{6}$/.test(digits)) {
    const uyParsed = parsePhoneNumberFromString(digits, "UY");
    if (uyParsed?.isValid()) return uyParsed;
  }

  // Unambiguous 10-digit Caribbean NANPA area codes even when entered without +1
  if (digits.length === 10) {
    const npa = digits.slice(0, 3);
    if (npa === "809" || npa === "829" || npa === "849") {
      const doParsed = parsePhoneNumberFromString(`+1${digits}`);
      if (doParsed?.isValid()) return doParsed;
    }
    if (npa === "787" || npa === "939") {
      const prParsed = parsePhoneNumberFromString(`+1${digits}`);
      if (prParsed?.isValid()) return prParsed;
    }
  }

  // Check explicit full international digits without '+' (11-15 digits)
  const explicitIntl = tryExplicitIntlDigitsWithoutPlus(digits);
  if (explicitIntl) {
    return explicitIntl;
  }

  // Try user's detected / selected country first (prevents 10-digit US/MX 530/534/539 numbers from hijacking to +53 Cuba)
  if (isPlausibleDomesticCandidate(digits, defaultCountry)) {
    const localParsed = parsePhoneNumberFromString(digits, defaultCountry);
    if (
      localParsed?.isValid() &&
      (localParsed.country === defaultCountry ||
        (defaultCountry === "US" &&
          (localParsed.country === "CA" ||
            localParsed.country === "PR" ||
            localParsed.country === "DO")))
    ) {
      return localParsed;
    }
  }

  // 10-digit Cuba (+53 + 8 digits starting with 5, 63, 7, 2, 3, 4) when not valid in user's defaultCountry
  if (digits.length === 10 && /^53(?:5\d{7}|63\d{6}|7\d{7}|[234]\d{7})$/.test(digits)) {
    const cu = parsePhoneNumberFromString(`+${digits}`);
    if (cu?.isValid() && cu.country === "CU") return cu;
  }

  // Fallback across major Hispanic & North American countries BEFORE any generic '+' guess!
  const fallbackCountries: CountryCode[] = [
    defaultCountry,
    "MX",
    "US",
    "CO",
    "PE",
    "VE",
    "CU",
    "ES",
    "CL",
    "EC",
    "AR",
    "GT",
    "HN",
    "SV",
    "NI",
    "CR",
    "PA",
    "BO",
    "PY",
    "UY",
    "BR",
  ];
  for (const fb of fallbackCountries) {
    if (!isPlausibleDomesticCandidate(digits, fb)) continue;
    const attempt = parsePhoneNumberFromString(digits, fb);
    if (attempt?.isValid() && attempt.country === fb) {
      return attempt;
    }
  }

  return parsePhoneNumberFromString(digits, defaultCountry) || parsePhoneNumberFromString(`+${digits}`);
}

/**
 * When a user types a domestic phone number WITHOUT '+' (e.g. "614 123 4567" or "987 654 321"),
 * returns valid alternative countries so the UI can offer instant 1-tap disambiguation.
 */
export function getAmbiguousCountryAlternatives(
  rawInput: string,
  resolvedCountryIso?: string
): AmbiguousCountryAlternative[] {
  const normalized = normalizeSpokenPhoneInput(rawInput).replace(/[\s().-]+/g, "");
  if (!normalized || normalized.startsWith("+") || normalized.startsWith("00")) {
    return [];
  }
  const digits = normalized.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 10) return [];

  const candidateCountries: Array<{ iso: CountryCode; name: string; dial: string }> = [
    { iso: "MX", name: "México", dial: "+52" },
    { iso: "US", name: "EE.UU.", dial: "+1" },
    { iso: "CO", name: "Colombia", dial: "+57" },
    { iso: "PE", name: "Perú", dial: "+51" },
    { iso: "VE", name: "Venezuela", dial: "+58" },
    { iso: "CU", name: "Cuba", dial: "+53" },
    { iso: "ES", name: "España", dial: "+34" },
    { iso: "CL", name: "Chile", dial: "+56" },
    { iso: "EC", name: "Ecuador", dial: "+593" },
    { iso: "AR", name: "Argentina", dial: "+54" },
    { iso: "GT", name: "Guatemala", dial: "+502" },
    { iso: "SV", name: "El Salvador", dial: "+503" },
    { iso: "HN", name: "Honduras", dial: "+504" },
    { iso: "CR", name: "Costa Rica", dial: "+506" },
    { iso: "PA", name: "Panamá", dial: "+507" },
    { iso: "BO", name: "Bolivia", dial: "+591" },
  ];

  const results: AmbiguousCountryAlternative[] = [];
  for (const cand of candidateCountries) {
    if (cand.iso === resolvedCountryIso) continue;
    const parsed = parsePhoneNumberFromString(digits, cand.iso);
    if (parsed?.isValid() && parsed.country === cand.iso) {
      results.push({
        iso: cand.iso,
        name: cand.name,
        dial: cand.dial,
        e164: parsed.number,
        internationalFormat: parsed.formatInternational(),
      });
    }
    if (results.length >= 4) break;
  }
  return results;
}

export function analyzePhoneNumberDeterministically(
  rawInput: string,
  defaultCountry?: CountryCode
): PhoneTrackingReport {
  const effectiveDefaultCountry = defaultCountry || detectUserDefaultCountry();
  const parsed = smartParsePhoneNumber(rawInput, effectiveDefaultCountry);

  if (!parsed) {
    return {
      id: `phone-${Date.now()}`,
      rawInput: rawInput.trim(),
      isValid: false,
      isPossible: false,
      e164: rawInput.trim(),
      internationalFormat: rawInput.trim(),
      nationalFormat: rawInput.trim(),
      countryIso: "",
      countryName: "No identificado",
      callingCode: "",
      regionName: "Formato telefónico incompleto o inválido",
      regionPrecision: "country_level",
      lineTypeCode: "UNKNOWN",
      lineTypeLabel: "",
      carrierHint: "",
      portabilityNote: "",
      timezone: "UTC",
      localTimeFormatted: "--:--",
      latitude: 0,
      longitude: 0,
      mapZoom: 2,
      osmEmbedUrl: "",
      googleMapsAreaUrl: "",
      telUri: "",
      whatsappNativeUri: "",
      whatsappWebCheckUrl: "",
      reputationStatus: "invalid_format",
      publicIdentity: "",
      osintSummary: "",
      spokenSummary:
        "Señor, la secuencia proporcionada no corresponde a un número telefónico válido. Por favor verifique los dígitos o incluya el prefijo del país.",
      sources: [],
      analyzedAt: Date.now(),
    };
  }

  const countryIso = parsed.country || effectiveDefaultCountry;
  const countryName = resolveCountryDisplayName(countryIso);
  const callingCode = `+${parsed.countryCallingCode}`;
  const numberType = parsed.getType();
  const { code: lineTypeCode, label: lineTypeLabel } =
    translateLineType(numberType);
  const nationalDigits = String(parsed.nationalNumber || "");
  const isValid = parsed.isValid();
  const isPossible = parsed.isPossible();

  const { geo, precision, carrierHint, portabilityNote } =
    resolveCarrierAndRegionalGeo(countryIso, nationalDigits, numberType);

  const digitsOnlyE164 = parsed.number.replace(/\D/g, "");
  const intlFmt = parsed.formatInternational();
  const natFmt = parsed.formatNational();
  const localTimeFormatted = formatDestinationLocalTime(geo.timezone);
  const mapZoom =
    precision === "country_level"
      ? Math.min(7, Math.max(5, geo.zoom))
      : Math.max(12, geo.zoom);
  const osmEmbedUrl = buildOsmEmbedUrl(geo.lat, geo.lng, mapZoom);
  const googleMapsAreaUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${geo.lat.toFixed(6)},${geo.lng.toFixed(6)}`
  )}`;
  const googleStreetViewUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${geo.lat.toFixed(
    6
  )},${geo.lng.toFixed(6)}`;

  const parts = geo.regionName
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const cityPart = parts[0] || countryName;
  const statePart = parts[1] || cityPart;
  const plusCode = encodeOpenLocationCode(geo.lat, geo.lng);
  const dmsCoordinates = formatDmsCoordinates(geo.lat, geo.lng);

  const initialLocationDetails: DetailedLocationBreakdown =
    precision === "country_level"
      ? {
          streetOrVenue: `Cobertura móvil nacional (${countryName})`,
          neighborhood: "Sin barrio o ciudad fija en el prefijo",
          districtOrLocality: `Red nacional — ${countryName}`,
          cityOrProvince: `Alcance nacional (${countryName})`,
          stateOrRegion: countryName,
          postalCode: `Nacional (${callingCode})`,
          country: countryName,
          plusCode,
          dmsCoordinates,
        }
      : {
          streetOrVenue: `Central local de ${cityPart}`,
          neighborhood: `Casco urbano de ${cityPart}`,
          districtOrLocality: cityPart,
          cityOrProvince: cityPart,
          stateOrRegion: statePart,
          postalCode: `Zona postal de ${cityPart}`,
          country: countryName,
          plusCode,
          dmsCoordinates,
        };

  const displayAddress =
    precision === "country_level"
      ? `${countryName} — Numeración de alcance nacional (${callingCode})`
      : geo.regionName;

  const spokenSummary = isValid
    ? precision === "country_level"
      ? `Señor, el número ${intlFmt} pertenece a la numeración nacional de ${countryName}. El prefijo móvil es de alcance nacional y no asigna una ciudad fija única.`
      : `Señor, el número ${intlFmt} corresponde a ${geo.regionName}. Coordenadas: latitud ${geo.lat.toFixed(
          5
        )}, longitud ${geo.lng.toFixed(5)}.`
    : `Señor, el número ${intlFmt} no presenta un formato válido para localizar su ubicación.`;

  return {
    id: `phone-${Date.now()}`,
    rawInput: rawInput.trim(),
    isValid,
    isPossible,
    e164: parsed.number,
    internationalFormat: intlFmt,
    nationalFormat: natFmt,
    countryIso,
    countryName,
    callingCode,
    regionName: displayAddress,
    regionPrecision: precision,
    exactAddress: displayAddress,
    locationDetails: initialLocationDetails,
    lineTypeCode,
    lineTypeLabel,
    carrierHint,
    portabilityNote,
    timezone: geo.timezone,
    localTimeFormatted,
    latitude: geo.lat,
    longitude: geo.lng,
    mapZoom,
    osmEmbedUrl,
    googleMapsAreaUrl,
    googleStreetViewUrl,
    telUri: `tel:${parsed.number}`,
    whatsappNativeUri: `whatsapp://send?phone=${digitsOnlyE164}`,
    whatsappWebCheckUrl: `https://wa.me/${digitsOnlyE164}`,
    reputationStatus: isValid ? "clean_unlisted" : "invalid_format",
    publicIdentity: "",
    osintSummary: "",
    spokenSummary,
    sources: [],
    analyzedAt: Date.now(),
  };
}

export type PhoneIntentMatch =
  | { kind: "none" }
  | { kind: "open_tracker_ui" }
  | { kind: "locate_self_gps" }
  | { kind: "track_number"; phoneCandidate: string };

export function extractPhoneTrackingIntent(rawText: string): PhoneIntentMatch {
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.length > 260) return { kind: "none" };

  const cleanAscii = trimmed
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[¡!¿?.,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (
    /\b(?:mi\s+ubicacion(?:\s+exacta|\s+actual)?|donde\s+estoy(?:\s+exactamente|\s+ahora)?|ubica(?:me)?\s+por\s+gps|rastrea\s+mi\s+(?:ubicacion|posicion|telefono|celular|movil)|localiza\s+mi\s+(?:ubicacion|telefono|celular|movil)|dame\s+mi\s+ubicacion)\b/.test(
      cleanAscii
    )
  ) {
    return { kind: "locate_self_gps" };
  }

  // Exclude explicit messaging/calling/payment commands unless user also asked to locate/track
  if (
    /\b(?:manda|mandale|envia|enviale|escribe|escribele|llama|llamar|marca|marcar|yapea|deposita|transfiere)\b/.test(
      cleanAscii
    ) &&
    !/\b(?:rastrea|rastrear|rastreame|localiza|localizar|ubica|ubicar|ubicacion|donde\s+esta|donde\s+se\s+encuentra|donde\s+queda|investiga|quien\s+me\s+llamo|de\s+donde\s+es)\b/.test(
      cleanAscii
    )
  ) {
    return { kind: "none" };
  }

  // Exclude obvious math expressions (e.g. "cuanto es 12345678 + 5")
  if (/\b(?:cuanto\s+es|calcula|suma|resta|multiplica|divide)\b/.test(cleanAscii)) {
    return { kind: "none" };
  }

  const hasTrackVerb =
    /\b(?:rastrea|rastrear|rastreame|rastreo|localiza|localizar|localizame|ubica|ubicar|ubicame|ubicacion|direccion|donde\s+esta|donde\s+se\s+encuentra|donde\s+queda|en\s+que\s+(?:parte|lugar|ciudad|calle|pais)|busca|buscar|buscame|checa|revisa|investiga|investigar|averigua|analiza|analizar|identifica|identificar|verificar|verifica)\b/.test(
      cleanAscii
    );
  const hasPhoneNoun =
    /\b(?:numero|telefono|celular|movil|linea|llamada|chip)\b/.test(cleanAscii);
  const hasWhoCalledQuestion =
    /\b(?:de\s+donde\s+es|quien\s+(?:me\s+)?(?:llamo|llama)|a\s+quien\s+pertenece)\b/.test(
      cleanAscii
    );

  const spokenNormalized = convertSpanishSpokenNumberWords(trimmed);
  const phoneRegex = /(?:\+|00)?\d(?:[\d\s().-]{5,28}\d)/g;
  const matches = spokenNormalized.match(phoneRegex) || [];
  const validDigitCandidate = matches.find((cand) => {
    const digitCount = cand.replace(/\D/g, "").length;
    return digitCount >= 8 && digitCount <= 15;
  });

  // Treat short conversational messages containing a valid 8-15 digit phone number (e.g. "no, es +58...", "prueba con 786...") as direct phone tracking!
  const isDirectPhoneFollowUp =
    Boolean(validDigitCandidate) && cleanAscii.length <= 120;

  if (
    validDigitCandidate &&
    (hasTrackVerb || hasPhoneNoun || hasWhoCalledQuestion || isDirectPhoneFollowUp)
  ) {
    return {
      kind: "track_number",
      phoneCandidate: validDigitCandidate.trim(),
    };
  }

  if (
    hasTrackVerb &&
    hasPhoneNoun &&
    !validDigitCandidate &&
    cleanAscii.length <= 120
  ) {
    return { kind: "open_tracker_ui" };
  }

  return { kind: "none" };
}
