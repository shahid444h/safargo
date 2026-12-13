import { haversineKm } from './tracking';

export interface CityEntry {
  name: string;
  area: string;
  city: string;
  state: string;
  country: string;
  lat: number;
  lng: number;
  defaultTerminal: string;
  isCityLevel?: boolean;
  source?: 'directory' | 'photon' | 'osm' | 'openmeteo';
}

export const CITY_ALIASES: Record<string, string> = {
  bangalore: 'Bengaluru',
  blr: 'Bengaluru',
  bengalooru: 'Bengaluru',
  hyd: 'Hyderabad',
  secunderabad: 'Hyderabad',
  cyberabad: 'Hyderabad',
  bombay: 'Mumbai',
  bom: 'Mumbai',
  madras: 'Chennai',
  maa: 'Chennai',
  calcutta: 'Kolkata',
  vizag: 'Visakhapatnam',
  waltair: 'Visakhapatnam',
  bezawada: 'Vijayawada',
  trivandrum: 'Thiruvananthapuram',
  cochin: 'Kochi',
  mysore: 'Mysuru',
  mangalore: 'Mangaluru',
  poona: 'Pune',
  baroda: 'Vadodara',
  benaras: 'Varanasi',
  kashi: 'Varanasi',
  delhi: 'New Delhi',
  ncr: 'New Delhi',
  mecca: 'Makkah',
  medina: 'Madinah',
  dammam: 'Dammam',
  jeddah: 'Jeddah',
  riyadh: 'Riyadh',
};

export function resolveCityCanonical(raw: string): string {
  const cleaned = (raw || '')
    .replace(/\s*-\s*All Stops$/i, '')
    .split('-')[0]
    .split(',')[0]
    .trim();
  const lower = cleaned.toLowerCase();
  return CITY_ALIASES[lower] || cleaned;
}

export const CITY_DIRECTORY: CityEntry[] = [
  // India — Hyderabad & Telangana Corridors (Default First)
  { name: 'Hyderabad - MGBS (Imlibun)', area: 'MGBS Imlibun', city: 'Hyderabad', state: 'Telangana', country: 'India', lat: 17.3782, lng: 78.4813, defaultTerminal: 'Mahatma Gandhi Bus Station (MGBS)' },
  { name: 'Hyderabad - Gachibowli', area: 'Gachibowli ORR', city: 'Hyderabad', state: 'Telangana', country: 'India', lat: 17.4401, lng: 78.3489, defaultTerminal: 'Gachibowli ORR Circle' },
  { name: 'Hyderabad - Kukatpally (KPHB)', area: 'KPHB Colony', city: 'Hyderabad', state: 'Telangana', country: 'India', lat: 17.4948, lng: 78.3996, defaultTerminal: 'KPHB Metro Bus Bay' },
  { name: 'Hyderabad - Miyapur Cross', area: 'Miyapur', city: 'Hyderabad', state: 'Telangana', country: 'India', lat: 17.4968, lng: 78.3614, defaultTerminal: 'Miyapur X Road Hub' },
  { name: 'Hyderabad - Ameerpet', area: 'Ameerpet', city: 'Hyderabad', state: 'Telangana', country: 'India', lat: 17.4375, lng: 78.4482, defaultTerminal: 'Ameerpet SR Nagar Point' },
  { name: 'Hyderabad - LB Nagar', area: 'LB Nagar', city: 'Hyderabad', state: 'Telangana', country: 'India', lat: 17.3457, lng: 78.5522, defaultTerminal: 'LB Nagar Ring Road Hub' },
  { name: 'Hyderabad - Paradise / Secunderabad', area: 'Secunderabad', city: 'Hyderabad', state: 'Telangana', country: 'India', lat: 17.4436, lng: 78.4983, defaultTerminal: 'Secunderabad Jubilee Bus Station (JBS)' },
  { name: 'Hyderabad - Shamshabad Airport (HYD)', area: 'RGIA Shamshabad', city: 'Hyderabad', state: 'Telangana', country: 'India', lat: 17.2403, lng: 78.4294, defaultTerminal: 'RGIA Express Bus Bay' },
  { name: 'Hyderabad - Alwal / Kompally', area: 'Alwal', city: 'Hyderabad', state: 'Telangana', country: 'India', lat: 17.5144, lng: 78.4981, defaultTerminal: 'Alwal Lothkunta Express Stop' },
  { name: 'Warangal - Hanamkonda', area: 'Hanamkonda', city: 'Warangal', state: 'Telangana', country: 'India', lat: 17.9999, lng: 79.5603, defaultTerminal: 'Hanamkonda Bus Station' },

  // Bengaluru, Vijayawada, Chennai, Mumbai, Pune, Delhi & Major Indian Hubs
  { name: 'Bengaluru - Majestic', area: 'Majestic', city: 'Bengaluru', state: 'Karnataka', country: 'India', lat: 12.9767, lng: 77.5713, defaultTerminal: 'Kempegowda Bus Station (Majestic)' },
  { name: 'Bengaluru - Electronic City', area: 'Electronic City', city: 'Bengaluru', state: 'Karnataka', country: 'India', lat: 12.8452, lng: 77.6602, defaultTerminal: 'Electronic City Toll Plaza Stop' },
  { name: 'Bengaluru - Madiwala / Silk Board', area: 'Madiwala', city: 'Bengaluru', state: 'Karnataka', country: 'India', lat: 12.9212, lng: 77.618, defaultTerminal: 'Madiwala Intercity Bus Hub' },
  { name: 'Bengaluru - Hebbal', area: 'Hebbal', city: 'Bengaluru', state: 'Karnataka', country: 'India', lat: 13.0358, lng: 77.597, defaultTerminal: 'Hebbal Flyover NH-44 Bay' },
  { name: 'Vijayawada - PNBS Central', area: 'Pandit Nehru Bus Station', city: 'Vijayawada', state: 'Andhra Pradesh', country: 'India', lat: 16.5062, lng: 80.6197, defaultTerminal: 'Pandit Nehru Bus Station (PNBS)' },
  { name: 'Visakhapatnam - RTC Complex', area: 'Dwaraka Nagar', city: 'Visakhapatnam', state: 'Andhra Pradesh', country: 'India', lat: 17.7282, lng: 83.3065, defaultTerminal: 'Dwaraka Bus Station (RTC Complex)' },
  { name: 'Tirupati - Central Bus Stand', area: 'Tirupati', city: 'Tirupati', state: 'Andhra Pradesh', country: 'India', lat: 13.6288, lng: 79.4192, defaultTerminal: 'Tirupati APSRTC Central Terminal' },
  { name: 'Chennai - CMBT Koyambedu', area: 'Koyambedu', city: 'Chennai', state: 'Tamil Nadu', country: 'India', lat: 13.0694, lng: 80.2054, defaultTerminal: 'Koyambedu CMBT Express Terminal' },
  { name: 'Chennai - Kilambakkam (KCBT)', area: 'Kilambakkam', city: 'Chennai', state: 'Tamil Nadu', country: 'India', lat: 12.8726, lng: 80.0686, defaultTerminal: 'Kalaignar Centenary Bus Terminus' },
  { name: 'Mumbai - Dadar Central', area: 'Dadar East', city: 'Mumbai', state: 'Maharashtra', country: 'India', lat: 19.0178, lng: 72.8478, defaultTerminal: 'Dadar TT / Swami Narayan Chowk Hub' },
  { name: 'Mumbai - Borivali West', area: 'Borivali', city: 'Mumbai', state: 'Maharashtra', country: 'India', lat: 19.2307, lng: 72.8567, defaultTerminal: 'Borivali National Park Gate' },
  { name: 'Pune - Wakad / Hinjewadi', area: 'Wakad', city: 'Pune', state: 'Maharashtra', country: 'India', lat: 18.5987, lng: 73.7688, defaultTerminal: 'Wakad Bridge Express Plaza' },
  { name: 'Pune - Swargate Terminal', area: 'Swargate', city: 'Pune', state: 'Maharashtra', country: 'India', lat: 18.5018, lng: 73.8636, defaultTerminal: 'Swargate MSRTC Express Bay' },
  { name: 'New Delhi - Kashmiri Gate ISBT', area: 'Kashmiri Gate', city: 'Delhi', state: 'Delhi NCR', country: 'India', lat: 28.6675, lng: 77.2282, defaultTerminal: 'Maharana Pratap ISBT' },
  { name: 'Jaipur - Sindhi Camp', area: 'Sindhi Camp', city: 'Jaipur', state: 'Rajasthan', country: 'India', lat: 26.9221, lng: 75.7995, defaultTerminal: 'Sindhi Camp Central Bus Stand' },
  { name: 'Ahmedabad - Paldi / Gita Mandir', area: 'Paldi', city: 'Ahmedabad', state: 'Gujarat', country: 'India', lat: 23.0124, lng: 72.5673, defaultTerminal: 'Gita Mandir Central Terminal' },
  { name: 'Kochi - Vyttila Mobility Hub', area: 'Vyttila', city: 'Kochi', state: 'Kerala', country: 'India', lat: 9.9672, lng: 76.3182, defaultTerminal: 'Vyttila Mobility Hub' },
  { name: 'Goa - Panaji / Mapusa', area: 'Panaji', city: 'Panaji', state: 'Goa', country: 'India', lat: 15.4909, lng: 73.8278, defaultTerminal: 'Kadamba Panaji Bus Stand' },

  // Riyadh Districts, Metro Hubs & Landmarks
  { name: 'Riyadh - Al Aziziyah (Central)', area: 'Al Aziziyah', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.6001, lng: 46.7523, defaultTerminal: 'SAPTCO Al Aziziyah Central Terminal' },
  { name: 'Riyadh - Al Olaya', area: 'Al Olaya', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.6949, lng: 46.685, defaultTerminal: 'Al Olaya Metro & Bus Hub' },
  { name: 'Riyadh - Al Batha', area: 'Al Batha', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.6333, lng: 46.7167, defaultTerminal: 'Al Batha Downtown Station' },
  { name: 'Riyadh - Al Malaz', area: 'Al Malaz', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.6667, lng: 46.7369, defaultTerminal: 'Al Malaz King Abdulaziz Rd' },
  { name: 'Riyadh - Al Suwaidi', area: 'Al Suwaidi', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.585, lng: 46.647, defaultTerminal: 'Al Suwaidi West Hub' },
  { name: 'Riyadh - Al Naseem', area: 'Al Naseem', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.718, lng: 46.835, defaultTerminal: 'Al Naseem East Terminal' },
  { name: 'Riyadh - Al Rawdah', area: 'Al Rawdah', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.7422, lng: 46.7833, defaultTerminal: 'Al Rawdah Khurais Rd Stop' },
  { name: 'Riyadh - Al Sulaimaniyah', area: 'Al Sulaimaniyah', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.7008, lng: 46.7019, defaultTerminal: 'Al Sulaimaniyah Prince Sultan Rd' },
  { name: 'Riyadh - Al Murabba', area: 'Al Murabba', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.6478, lng: 46.7089, defaultTerminal: 'Al Murabba National Museum Stop' },
  { name: 'Riyadh - Al Yasmin', area: 'Al Yasmin', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.8239, lng: 46.6442, defaultTerminal: 'Al Yasmin Anas Ibn Malik Rd' },
  { name: 'Riyadh - Al Narjis', area: 'Al Narjis', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.848, lng: 46.632, defaultTerminal: 'Al Narjis North Hub' },
  { name: 'Riyadh - Al Nakheel', area: 'Al Nakheel', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.745, lng: 46.625, defaultTerminal: 'Al Nakheel King Saud Univ Gate' },
  { name: 'Riyadh - Diplomatic Quarter', area: 'Al Safarat', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.6844, lng: 46.6283, defaultTerminal: 'DQ Main Gate Plaza' },
  { name: 'Riyadh - KAFD (Al Aqeeq)', area: 'KAFD', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.7648, lng: 46.6416, defaultTerminal: 'KAFD Transit Hub' },
  { name: 'Riyadh - Diriyah', area: 'Diriyah', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.7341, lng: 46.5772, defaultTerminal: 'Diriyah Gate Hub' },
  { name: 'Riyadh - King Khalid Airport (RUH)', area: 'RUH Airport', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.9576, lng: 46.6988, defaultTerminal: 'RUH Airport Bus Bay' },
  { name: 'Riyadh - Second Industrial City', area: 'Industrial City 2', city: 'Riyadh', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.5392, lng: 46.885, defaultTerminal: 'Al Kharj Rd Industrial Gate' },

  // Jeddah Districts & Hubs
  { name: 'Jeddah - Al Balad Central', area: 'Al Balad', city: 'Jeddah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.4858, lng: 39.1862, defaultTerminal: 'Jeddah Central Al Balad Station' },
  { name: 'Jeddah - King Abdulaziz Airport (JED)', area: 'JED Airport', city: 'Jeddah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.6796, lng: 39.1565, defaultTerminal: 'KAIA Terminal 1 Bus Plaza' },
  { name: 'Jeddah - Al Hamra', area: 'Al Hamra', city: 'Jeddah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.5226, lng: 39.162, defaultTerminal: 'Al Hamra Corniche Stop' },
  { name: 'Jeddah - Al Rawdah', area: 'Al Rawdah', city: 'Jeddah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.5612, lng: 39.1489, defaultTerminal: 'Al Rawdah Tahlia Intersection' },
  { name: 'Jeddah - Al Rehab', area: 'Al Rehab', city: 'Jeddah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.5478, lng: 39.2186, defaultTerminal: 'Al Rehab Haramain Station' },
  { name: 'Jeddah - Al Aziziyah', area: 'Al Aziziyah', city: 'Jeddah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.552, lng: 39.205, defaultTerminal: 'Jeddah Al Aziziyah Stop' },
  { name: 'Jeddah - Al Safa', area: 'Al Safa', city: 'Jeddah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.576, lng: 39.214, defaultTerminal: 'Al Safa Prince Majid Rd' },
  { name: 'Jeddah - Al Salamah', area: 'Al Salamah', city: 'Jeddah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.588, lng: 39.155, defaultTerminal: 'Al Salamah Madinah Rd' },
  { name: 'Jeddah - Obhur', area: 'Obhur', city: 'Jeddah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.724, lng: 39.108, defaultTerminal: 'Obhur Corniche Hub' },
  { name: 'Jeddah - South Terminal (Kilo 14)', area: 'South Jeddah', city: 'Jeddah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.435, lng: 39.265, defaultTerminal: 'South Jeddah Express Hub' },

  // Makkah & Madinah
  { name: 'Makkah - Al Haram (Jabal Omar)', area: 'Al Haram', city: 'Makkah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.4225, lng: 39.8262, defaultTerminal: 'Jabal Omar / Haram Central Bus Hub' },
  { name: 'Makkah - Al Aziziyah', area: 'Al Aziziyah', city: 'Makkah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.404, lng: 39.874, defaultTerminal: 'Makkah Al Aziziyah Bus Stand' },
  { name: 'Makkah - Kudai Hub', area: 'Kudai', city: 'Makkah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.394, lng: 39.822, defaultTerminal: 'Kudai Parking & Shuttle Terminal' },
  { name: 'Makkah - Al Awali', area: 'Al Awali', city: 'Makkah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.358, lng: 39.898, defaultTerminal: 'Al Awali Ibrahim Al Khalil Rd' },
  { name: 'Makkah - Al Sharai', area: 'Al Sharai', city: 'Makkah', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.469, lng: 39.963, defaultTerminal: 'Al Sharai East Terminal' },
  { name: 'Madinah - Al Haram Central', area: 'Al Haram', city: 'Madinah', state: 'Madinah Region', country: 'Saudi Arabia', lat: 24.4672, lng: 39.6111, defaultTerminal: 'Al Masjid an-Nabawi Bus Station' },
  { name: 'Madinah - Quba', area: 'Quba', city: 'Madinah', state: 'Madinah Region', country: 'Saudi Arabia', lat: 24.4392, lng: 39.6173, defaultTerminal: 'Quba Mosque Express Stop' },
  { name: 'Madinah - Al Aziziyah', area: 'Al Aziziyah', city: 'Madinah', state: 'Madinah Region', country: 'Saudi Arabia', lat: 24.452, lng: 39.555, defaultTerminal: 'Madinah Al Aziziyah Terminal' },
  { name: 'Madinah - Airport (MED)', area: 'MED Airport', city: 'Madinah', state: 'Madinah Region', country: 'Saudi Arabia', lat: 24.5534, lng: 39.7051, defaultTerminal: 'Prince Mohammad Airport Bus Bay' },

  // Eastern Province
  { name: 'Dammam - Central Hub', area: 'Central Dammam', city: 'Dammam', state: 'Eastern Province', country: 'Saudi Arabia', lat: 26.4207, lng: 50.0888, defaultTerminal: 'Dammam SAPTCO Central Terminal' },
  { name: 'Dammam - Al Shati (Corniche)', area: 'Al Shati', city: 'Dammam', state: 'Eastern Province', country: 'Saudi Arabia', lat: 26.462, lng: 50.119, defaultTerminal: 'Dammam Corniche Plaza' },
  { name: 'Dammam - Al Faisaliyah', area: 'Al Faisaliyah', city: 'Dammam', state: 'Eastern Province', country: 'Saudi Arabia', lat: 26.398, lng: 50.044, defaultTerminal: 'Al Faisaliyah King Fahd Rd' },
  { name: 'Dammam - King Fahd Airport (DMM)', area: 'DMM Airport', city: 'Dammam', state: 'Eastern Province', country: 'Saudi Arabia', lat: 26.4712, lng: 49.7979, defaultTerminal: 'KFIA Terminal Arrivals Bus Bay' },
  { name: 'Al Khobar - Corniche', area: 'Corniche', city: 'Al Khobar', state: 'Eastern Province', country: 'Saudi Arabia', lat: 26.2886, lng: 50.2111, defaultTerminal: 'Al Khobar Corniche Bus Hub' },
  { name: 'Al Khobar - Al Thuqbah', area: 'Al Thuqbah', city: 'Al Khobar', state: 'Eastern Province', country: 'Saudi Arabia', lat: 26.265, lng: 50.188, defaultTerminal: 'Al Thuqbah Central Stand' },
  { name: 'Al Khobar - Al Rakah', area: 'Al Rakah', city: 'Al Khobar', state: 'Eastern Province', country: 'Saudi Arabia', lat: 26.342, lng: 50.194, defaultTerminal: 'Al Rakah Coastal Rd' },
  { name: 'Dhahran - KFUPM Gate', area: 'Dhahran', city: 'Dhahran', state: 'Eastern Province', country: 'Saudi Arabia', lat: 26.3071, lng: 50.1459, defaultTerminal: 'Dhahran Mall / KFUPM Gate' },
  { name: 'Al Jubail - Industrial Hub', area: 'Jubail', city: 'Al Jubail', state: 'Eastern Province', country: 'Saudi Arabia', lat: 27.0174, lng: 49.6225, defaultTerminal: 'Jubail Central Terminal' },
  { name: 'Al Ahsa (Hofuf) - Central', area: 'Hofuf', city: 'Al Ahsa', state: 'Eastern Province', country: 'Saudi Arabia', lat: 25.3836, lng: 49.5865, defaultTerminal: 'Al Ahsa Central Bus Station' },
  { name: 'Hafr Al Batin - Central', area: 'Hafr Al Batin', city: 'Hafr Al Batin', state: 'Eastern Province', country: 'Saudi Arabia', lat: 28.4342, lng: 45.9636, defaultTerminal: 'Hafr Al Batin Express Hub' },

  // Other Saudi Cities
  { name: 'Taif - Central Terminal', area: 'Taif', city: 'Taif', state: 'Makkah Region', country: 'Saudi Arabia', lat: 21.2703, lng: 40.4158, defaultTerminal: 'Taif Al Hada / Central Hub' },
  { name: 'Abha - Central', area: 'Abha', city: 'Abha', state: 'Asir Region', country: 'Saudi Arabia', lat: 18.2164, lng: 42.5053, defaultTerminal: 'Abha Central Bus Station' },
  { name: 'Khamis Mushait', area: 'Khamis Mushait', city: 'Khamis Mushait', state: 'Asir Region', country: 'Saudi Arabia', lat: 18.3093, lng: 42.7662, defaultTerminal: 'Khamis Mushait Express Hub' },
  { name: 'Tabuk - Central', area: 'Tabuk', city: 'Tabuk', state: 'Tabuk Region', country: 'Saudi Arabia', lat: 28.3835, lng: 36.5662, defaultTerminal: 'Tabuk Central Bus Terminal' },
  { name: 'NEOM / Sharma Hub', area: 'NEOM', city: 'NEOM', state: 'Tabuk Region', country: 'Saudi Arabia', lat: 28.095, lng: 35.166, defaultTerminal: 'NEOM Sharma Transit Hub' },
  { name: 'AlUla - Central', area: 'AlUla', city: 'AlUla', state: 'Madinah Region', country: 'Saudi Arabia', lat: 26.6085, lng: 37.9232, defaultTerminal: 'AlUla Old Town Bus Hub' },
  { name: 'Buraidah (Al Qassim)', area: 'Buraidah', city: 'Buraidah', state: 'Qassim Region', country: 'Saudi Arabia', lat: 26.326, lng: 43.975, defaultTerminal: 'Qassim Central Bus Hub' },
  { name: 'Unaizah (Al Qassim)', area: 'Unaizah', city: 'Unaizah', state: 'Qassim Region', country: 'Saudi Arabia', lat: 26.084, lng: 43.9935, defaultTerminal: 'Unaizah Central Stand' },
  { name: 'Hail - Central', area: 'Hail', city: 'Hail', state: 'Hail Region', country: 'Saudi Arabia', lat: 27.5114, lng: 41.7208, defaultTerminal: 'Hail Central Bus Stand' },
  { name: 'Yanbu - Commercial Port', area: 'Yanbu', city: 'Yanbu', state: 'Madinah Region', country: 'Saudi Arabia', lat: 24.0895, lng: 38.0618, defaultTerminal: 'Yanbu Central Bus Hub' },
  { name: 'Jazan - Central', area: 'Jazan', city: 'Jazan', state: 'Jazan Region', country: 'Saudi Arabia', lat: 16.8894, lng: 42.5706, defaultTerminal: 'Jazan Corniche Terminal' },
  { name: 'Najran - Central', area: 'Najran', city: 'Najran', state: 'Najran Region', country: 'Saudi Arabia', lat: 17.5656, lng: 44.2289, defaultTerminal: 'Najran Central Bus Terminal' },
  { name: 'Al Bahah - Central', area: 'Al Bahah', city: 'Al Bahah', state: 'Al Bahah Region', country: 'Saudi Arabia', lat: 20.0129, lng: 41.4677, defaultTerminal: 'Al Bahah Bus Hub' },
  { name: 'Sakaka (Al Jouf)', area: 'Sakaka', city: 'Sakaka', state: 'Al Jouf Region', country: 'Saudi Arabia', lat: 29.9697, lng: 40.2064, defaultTerminal: 'Sakaka Central Terminal' },
  { name: 'Al Kharj', area: 'Al Kharj', city: 'Al Kharj', state: 'Riyadh Region', country: 'Saudi Arabia', lat: 24.1556, lng: 47.312, defaultTerminal: 'Al Kharj Central Station' },

  // Additional Hyderabad / India hubs retained above
];

const areaSearchCache = new Map<string, { expiresAt: number; data: CityEntry[] }>();

export function findCityEntry(name: string): CityEntry | undefined {
  const raw = name.trim().toLowerCase();
  const canonical = resolveCityCanonical(name).toLowerCase();
  return (
    CITY_DIRECTORY.find(
      (c) =>
        c.name.toLowerCase() === raw ||
        c.area.toLowerCase() === raw ||
        c.city.toLowerCase() === raw
    ) ||
    CITY_DIRECTORY.find(
      (c) => c.city.toLowerCase() === canonical || c.area.toLowerCase() === canonical
    )
  );
}

export function buildCityLevelSummaries(query: string): CityEntry[] {
  const q = query.trim().toLowerCase();
  const canonical = resolveCityCanonical(query).toLowerCase();
  const cityMap = new Map<string, CityEntry>();
  for (const entry of CITY_DIRECTORY) {
    if (!cityMap.has(entry.city.toLowerCase())) {
      cityMap.set(entry.city.toLowerCase(), {
        name: `${entry.city} - All Stops`,
        area: 'All Boarding Points',
        city: entry.city,
        state: entry.state,
        country: entry.country,
        lat: entry.lat,
        lng: entry.lng,
        defaultTerminal: `All ${entry.city} Stops`,
        isCityLevel: true,
        source: 'directory',
      });
    }
  }
  const allCities = Array.from(cityMap.values());
  if (!q) return allCities;
  return allCities.filter(
    (c) =>
      c.city.toLowerCase().includes(q) ||
      c.city.toLowerCase().includes(canonical) ||
      c.state.toLowerCase().includes(q) ||
      c.country.toLowerCase().includes(q)
  );
}

export function searchCitiesLocal(query: string): CityEntry[] {
  const q = query.trim().toLowerCase();
  const canonical = resolveCityCanonical(query).toLowerCase();
  const citySummaries = buildCityLevelSummaries(query);
  if (!q) {
    return [...citySummaries.slice(0, 12), ...CITY_DIRECTORY.slice(0, 15)];
  }
  const specificMatches = CITY_DIRECTORY.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.area.toLowerCase().includes(q) ||
      c.city.toLowerCase().includes(q) ||
      c.city.toLowerCase().includes(canonical) ||
      c.state.toLowerCase().includes(q) ||
      c.country.toLowerCase().includes(q) ||
      c.defaultTerminal.toLowerCase().includes(q)
  ).map((c) => ({ ...c, source: 'directory' as const }));

  return [...citySummaries, ...specificMatches];
}

async function queryPhoton(q: string): Promise<CityEntry[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 950);
  try {
    // Global Photon search (fast OSM autocomplete)
    const res = await fetch(
      `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=12`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const json = (await res.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: {
          name?: string;
          city?: string;
          district?: string;
          locality?: string;
          county?: string;
          state?: string;
          country?: string;
          street?: string;
        };
      }>;
    };
    const results: CityEntry[] = [];
    for (const f of json.features ?? []) {
      const coords = f.geometry?.coordinates;
      const p = f.properties ?? {};
      if (!coords || coords.length < 2) continue;
      const lng = Number(coords[0].toFixed(6));
      const lat = Number(coords[1].toFixed(6));
      const place = p.name || p.district || p.locality || p.street || p.city;
      const city = p.city || p.county || p.state || place || 'Location';
      if (!place) continue;
      const label =
        place.toLowerCase() !== city.toLowerCase() ? `${city} - ${place}` : place;
      results.push({
        name: label,
        area: place,
        city,
        state: p.state || '',
        country: p.country || '',
        lat,
        lng,
        defaultTerminal: `${place} Stop`,
        source: 'photon',
      });
    }
    return results;
  } catch {
    clearTimeout(timer);
    return [];
  }
}

async function queryNominatim(q: string): Promise<CityEntry[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 850);
  try {
    // Worldwide OpenStreetMap Nominatim search (all countries, towns, villages, districts, streets)
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=12&addressdetails=1&q=${encodeURIComponent(q)}`,
      {
        headers: { 'User-Agent': 'SafarGo-BusPlatform/2.0' },
        signal: controller.signal,
      }
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{
      display_name: string;
      lat: string;
      lon: string;
      address?: {
        suburb?: string;
        neighbourhood?: string;
        hamlet?: string;
        road?: string;
        city?: string;
        town?: string;
        village?: string;
        county?: string;
        state?: string;
        country?: string;
      };
    }>;

    return rows.map((row) => {
      const addr = row.address ?? {};
      const areaName =
        addr.suburb ||
        addr.neighbourhood ||
        addr.hamlet ||
        addr.road ||
        addr.village ||
        addr.town ||
        addr.city ||
        row.display_name.split(',')[0];
      const cityName =
        addr.city || addr.town || addr.village || addr.county || addr.state || areaName;
      const label =
        areaName.toLowerCase() !== cityName.toLowerCase()
          ? `${cityName} - ${areaName}`
          : areaName;
      return {
        name: label,
        area: areaName,
        city: cityName,
        state: addr.state || '',
        country: addr.country || '',
        lat: Number(Number(row.lat).toFixed(6)),
        lng: Number(Number(row.lon).toFixed(6)),
        defaultTerminal: `${areaName} Bus Point`,
        source: 'osm',
      };
    });
  } catch {
    clearTimeout(timer);
    return [];
  }
}

async function queryOpenMeteo(q: string): Promise<CityEntry[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 850);
  try {
    const res = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=10&language=en&format=json`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const json = (await res.json()) as {
      results?: Array<{
        name: string;
        latitude: number;
        longitude: number;
        country?: string;
        admin1?: string;
        admin2?: string;
      }>;
    };
    return (json.results ?? []).map((r) => ({
      name: r.admin1 && r.admin1 !== r.name ? `${r.name}, ${r.admin1}` : r.name,
      area: r.name,
      city: r.name,
      state: r.admin1 || r.admin2 || '',
      country: r.country || '',
      lat: Number(r.latitude.toFixed(6)),
      lng: Number(r.longitude.toFixed(6)),
      defaultTerminal: `${r.name} Central Bus Point`,
      source: 'openmeteo',
    }));
  } catch {
    clearTimeout(timer);
    return [];
  }
}

export async function searchAllAreas(query: string): Promise<CityEntry[]> {
  const q = query.trim();
  const localMatches = searchCitiesLocal(q);
  if (q.length < 2) {
    return localMatches.slice(0, 25);
  }

  const cacheKey = q.toLowerCase();
  const cached = areaSearchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  // Always query Photon + Nominatim + Open-Meteo in parallel for complete worldwide coverage
  const [photonRes, osmRes, meteoRes] = await Promise.allSettled([
    queryPhoton(q),
    queryNominatim(q),
    queryOpenMeteo(q),
  ]);

  const seen = new Set(localMatches.map((m) => `${m.name.toLowerCase()}|${m.country.toLowerCase()}`));
  const merged: CityEntry[] = [...localMatches];

  const appendUnique = (list: CityEntry[]) => {
    for (const item of list) {
      const key = `${item.name.toLowerCase()}|${item.country.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(item);
      }
    }
  };

  if (photonRes.status === 'fulfilled') appendUnique(photonRes.value);
  if (osmRes.status === 'fulfilled') appendUnique(osmRes.value);
  if (meteoRes.status === 'fulfilled') appendUnique(meteoRes.value);

  const finalList = merged.slice(0, 30);
  areaSearchCache.set(cacheKey, {
    expiresAt: Date.now() + 10 * 60_000,
    data: finalList,
  });
  return finalList;
}

const cityOnlyCache = new Map<string, { expiresAt: number; data: CityEntry[] }>();

/**
 * Returns ONLY city-level "<City> - All Stops" suggestions for customer city search.
 * Individual neighborhood/terminal stops remain excluded here and are served later
 * during Boarding & Dropping Point selection.
 */
function foldAscii(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function searchCitiesOnly(query: string): Promise<CityEntry[]> {
  const q = foldAscii(query);
  const qCanon = foldAscii(resolveCityCanonical(q)).toLowerCase();
  const localCities = buildCityLevelSummaries(q);
  if (q.length < 2) {
    return localCities.slice(0, 20);
  }

  // If our curated city directory already has an exact canonical city match
  // (e.g. "Hyderabad", "Bangalore"->"Bengaluru", "Riyadh", "Jeddah", "Dammam"),
  // return ONLY those clean city-level "<City> - All Stops" entries!
  const exactDirHits = localCities.filter(
    (c) =>
      foldAscii(c.city).toLowerCase() === qCanon ||
      foldAscii(c.city).toLowerCase().startsWith(q.toLowerCase())
  );
  if (exactDirHits.length > 0 && exactDirHits.some((c) => foldAscii(c.city).toLowerCase() === qCanon || foldAscii(c.city).toLowerCase() === q.toLowerCase())) {
    return exactDirHits;
  }

  const cacheKey = q.toLowerCase();
  const cached = cityOnlyCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const seenCities = new Set(
    localCities.map((c) => foldAscii(resolveCityCanonical(c.city)).toLowerCase())
  );
  const merged: CityEntry[] = [...localCities];

  // Fetch global settlement cities (OpenMeteo), filtering out sub-city colonies/lines/wards
  const meteoRes = await queryOpenMeteo(q);
  for (const item of meteoRes) {
    const rawCity = foldAscii(item.city || item.area || item.name);
    if (/\b(colony|lines|ward|sector|block|phase|township|extension)\b/i.test(rawCity)) {
      continue;
    }
    const cleanCity = foldAscii(resolveCityCanonical(rawCity));
    const key = cleanCity.toLowerCase();
    if (!cleanCity || seenCities.has(key)) continue;
    seenCities.add(key);
    merged.push({
      name: `${cleanCity} - All Stops`,
      area: 'All Boarding Points',
      city: cleanCity,
      state: item.state,
      country: item.country,
      lat: item.lat,
      lng: item.lng,
      defaultTerminal: `All ${cleanCity} Stops`,
      isCityLevel: true,
      source: item.source,
    });
  }

  const finalList = merged.slice(0, 20);
  cityOnlyCache.set(cacheKey, {
    expiresAt: Date.now() + 10 * 60_000,
    data: finalList,
  });
  return finalList;
}

export function estimateRouteMetrics(params: {
  origin: string;
  destination: string;
  originLat?: number;
  originLng?: number;
  destLat?: number;
  destLng?: number;
}) {
  const origCity = findCityEntry(params.origin);
  const destCity = findCityEntry(params.destination);

  const oLat = params.originLat ?? origCity?.lat;
  const oLng = params.originLng ?? origCity?.lng;
  const dLat = params.destLat ?? destCity?.lat;
  const dLng = params.destLng ?? destCity?.lng;

  let distanceKm = 380;
  if (
    oLat !== undefined &&
    oLng !== undefined &&
    dLat !== undefined &&
    dLng !== undefined
  ) {
    const airKm = haversineKm({ lat: oLat, lng: oLng }, { lat: dLat, lng: dLng });
    distanceKm = Math.max(2, Math.round(airKm * 1.15));
  }

  const estimatedMinutes = Math.max(10, Math.round((distanceKm / 72) * 60 + 15));
  const suggestedPrice = Math.max(50, Math.round((distanceKm * 1.8) / 10) * 10);

  return {
    origin: origCity?.name ?? params.origin.trim(),
    destination: destCity?.name ?? params.destination.trim(),
    originTerminal:
      origCity?.defaultTerminal ?? `${params.origin.trim()} Bus Hub`,
    destinationTerminal:
      destCity?.defaultTerminal ?? `${params.destination.trim()} Bus Hub`,
    originLat: oLat,
    originLng: oLng,
    destLat: dLat,
    destLng: dLng,
    distanceKm,
    estimatedMinutes,
    suggestedPrice,
  };
}
