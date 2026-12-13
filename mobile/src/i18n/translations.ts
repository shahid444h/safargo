export type LanguageCode = 'en' | 'hi' | 'ur' | 'ar' | 'es' | 'fr' | 'zh';

export interface LanguageOption {
  code: LanguageCode;
  label: string;
  nativeLabel: string;
  rtl: boolean;
}

export const LANGUAGES: LanguageOption[] = [
  { code: 'en', label: 'English', nativeLabel: 'English', rtl: false },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', rtl: false },
  { code: 'ur', label: 'Urdu', nativeLabel: 'اردو', rtl: true },
  { code: 'ar', label: 'Arabic', nativeLabel: 'العربية', rtl: true },
  { code: 'es', label: 'Spanish', nativeLabel: 'Español', rtl: false },
  { code: 'fr', label: 'French', nativeLabel: 'Français', rtl: false },
  { code: 'zh', label: 'Chinese', nativeLabel: '中文', rtl: false },
];

type TranslationDict = {
  tagline: string;
  tabExplore: string;
  tabTrips: string;
  tabRewards: string;
  tabSupport: string;
  oneWay: string;
  roundTrip: string;
  from: string;
  to: string;
  date: string;
  returnDate: string;
  searchBuses: string;
  filters: string;
  clearFilters: string;
  priceRange: string;
  departureTime: string;
  arrivalTime: string;
  sortBy: string;
  morning: string;
  afternoon: string;
  evening: string;
  night: string;
  seatsLeft: string;
  selectSeats: string;
  selectReturnBus: string;
  holdBanner: string;
  checkout: string;
  confirmPay: string;
  passengerDetails: string;
  fullName: string;
  phone: string;
  email: string;
  promoCode: string;
  apply: string;
  redeemPoints: string;
  paymentMethod: string;
  qrTicket: string;
  scanInstruction: string;
  simulateCaptainScan: string;
  checkedIn: string;
  upcoming: string;
  completed: string;
  cancelled: string;
  cancelBooking: string;
  rateTrip: string;
  loyaltyTitle: string;
  availablePoints: string;
  claimReward: string;
  reviewsTitle: string;
  writeReview: string;
  supportTitle: string;
  submitTicket: string;
  notifications: string;
  markAllRead: string;
  language: string;
  liveSynced: string;
};

const EN: TranslationDict = {
  tagline: 'Simply, Tap. Book. Go.',
  tabExplore: 'Explore',
  tabTrips: 'My Trips',
  tabRewards: 'Rewards',
  tabSupport: 'Support',
  oneWay: 'One-Way',
  roundTrip: 'Round-Trip',
  from: 'From',
  to: 'To',
  date: 'Departure',
  returnDate: 'Return',
  searchBuses: 'Search Live Buses',
  filters: 'Filters',
  clearFilters: 'Reset',
  priceRange: 'Price Range',
  departureTime: 'Departure Timing',
  arrivalTime: 'Arrival Timing',
  sortBy: 'Sort By',
  night: '12 AM – 6 AM',
  morning: '6 AM – 12 PM',
  afternoon: '12 PM – 6 PM',
  evening: '6 PM – 12 AM',
  seatsLeft: 'seats left',
  selectSeats: 'Select Seats',
  selectReturnBus: 'Choose Return Bus',
  holdBanner: 'Seats held for 5 min',
  checkout: 'Checkout & Pay',
  confirmPay: 'Pay & Confirm Ticket',
  passengerDetails: 'Passenger Details',
  fullName: 'Full Name',
  phone: 'Mobile Number',
  email: 'Email Address',
  promoCode: 'Promo / Voucher Code',
  apply: 'Apply',
  redeemPoints: 'Redeem SafarGo Points',
  paymentMethod: 'Payment Method',
  qrTicket: 'QR Boarding Pass',
  scanInstruction: 'Show this QR code to the bus captain/driver when boarding.',
  simulateCaptainScan: 'Captain Check-In (Verify QR)',
  checkedIn: 'Boarded / Checked In',
  upcoming: 'Upcoming',
  completed: 'Completed',
  cancelled: 'Cancelled',
  cancelBooking: 'Cancel & Refund',
  rateTrip: 'Rate Trip',
  loyaltyTitle: 'SafarGo Rewards',
  availablePoints: 'Available Points',
  claimReward: 'Claim',
  reviewsTitle: 'Passenger Reviews & Ratings',
  writeReview: 'Write a Review',
  supportTitle: '24/7 Customer Support',
  submitTicket: 'Submit Support Ticket',
  notifications: 'Notifications',
  markAllRead: 'Mark all read',
  language: 'Language',
  liveSynced: 'Live Synced',
};

export const TRANSLATIONS: Record<LanguageCode, TranslationDict> = {
  en: EN,
  hi: {
    ...EN,
    tagline: 'बस टैप करें, बुक करें, चलें।',
    tabExplore: 'खोजें',
    tabTrips: 'मेरी यात्राएं',
    tabRewards: 'रिवार्ड्स',
    tabSupport: 'सहायता',
    oneWay: 'एक तरफा',
    roundTrip: 'आना-जाना',
    from: 'कहाँ से',
    to: 'कहाँ तक',
    date: 'प्रस्थान',
    returnDate: 'वापसी',
    searchBuses: 'लाइव बसें खोजें',
    filters: 'फ़िल्टर',
    clearFilters: 'रीसेट',
    priceRange: 'कीमत सीमा',
    departureTime: 'प्रस्थान समय',
    arrivalTime: 'आगमन समय',
    sortBy: 'क्रमबद्ध करें',
    seatsLeft: 'सीटें बाकी',
    selectSeats: 'सीट चुनें',
    selectReturnBus: 'वापसी बस चुनें',
    holdBanner: 'सीटें 5 मिनट के लिए लॉक हैं',
    checkout: 'चेकआउट और भुगतान',
    confirmPay: 'भुगतान करें और टिकट पाएं',
    qrTicket: 'QR बोर्डिंग पास',
    scanInstruction: 'बोर्डिंग के समय बस कैप्टन/ड्राइवर को यह QR कोड दिखाएं।',
    upcoming: 'आगामी',
    completed: 'पूर्ण',
    cancelled: 'रद्द',
    cancelBooking: 'रद्द करें और रिफंड पाएं',
    loyaltyTitle: 'SafarGo रिवार्ड्स',
    supportTitle: '24/7 ग्राहक सहायता',
    language: 'भाषा',
  },
  ur: {
    ...EN,
    tagline: 'بس ٹیپ کریں، بک کریں، روانہ ہوں۔',
    tabExplore: 'تلاش',
    tabTrips: 'میرے سفر',
    tabRewards: 'انعامات',
    tabSupport: 'مدد',
    oneWay: 'یک طرفہ',
    roundTrip: 'واپسی کا سفر',
    from: 'کہاں سے',
    to: 'کہاں تک',
    date: 'روانگی',
    returnDate: 'واپسی',
    searchBuses: 'لائیو بسیں تلاش کریں',
    filters: 'فلٹرز',
    clearFilters: 'ری سیٹ',
    priceRange: 'کرایہ کی حد',
    departureTime: 'روانگی کا وقت',
    arrivalTime: 'آمد کا وقت',
    seatsLeft: 'نشستیں باقی',
    selectSeats: 'سیٹ منتخب کریں',
    selectReturnBus: 'واپسی کی بس منتخب کریں',
    holdBanner: 'نشستیں 5 منٹ کے لیے محفوظ ہیں',
    checkout: 'ادائیگی اور تصدیق',
    confirmPay: 'ادائیگی کریں',
    qrTicket: 'QR بورڈنگ پاس',
    scanInstruction: 'سوار ہوتے وقت یہ QR کوڈ بس کیپٹن/ڈرائیور کو دکھائیں۔',
    upcoming: 'آنے والے',
    completed: 'مکمل',
    cancelled: 'منسوخ',
    cancelBooking: 'منسوخ اور ریفنڈ',
    loyaltyTitle: 'SafarGo انعامات',
    supportTitle: 'کسٹمر سپورٹ',
    language: 'زبان',
  },
  ar: {
    ...EN,
    tagline: 'ببساطة، اضغط. احجز. انطلق.',
    tabExplore: 'استكشاف',
    tabTrips: 'رحلاتي',
    tabRewards: 'المكافآت',
    tabSupport: 'الدعم',
    oneWay: 'ذهاب فقط',
    roundTrip: 'ذهاب وعودة',
    from: 'من',
    to: 'إلى',
    date: 'المغادرة',
    returnDate: 'العودة',
    searchBuses: 'ابحث عن الحافلات',
    filters: 'الفلاتر',
    clearFilters: 'إعادة تعيين',
    priceRange: 'نطاق السعر',
    departureTime: 'وقت المغادرة',
    arrivalTime: 'وقت الوصول',
    seatsLeft: 'مقاعد متاحة',
    selectSeats: 'اختر المقاعد',
    selectReturnBus: 'اختر حافلة العودة',
    holdBanner: 'المقاعد محجوزة لمدة 5 دقائق',
    checkout: 'الدفع والتأكيد',
    confirmPay: 'ادفع وأكد التذكرة',
    qrTicket: 'تذكرة صعود QR',
    scanInstruction: 'أظهر رمز QR هذا لقائد الحافلة عند الصعود.',
    upcoming: 'القادمة',
    completed: 'المكتملة',
    cancelled: 'الملغاة',
    cancelBooking: 'إلغاء واسترداد',
    loyaltyTitle: 'مكافآت SafarGo',
    supportTitle: 'دعم العملاء',
    language: 'اللغة',
  },
  es: {
    ...EN,
    tagline: 'Simplemente, Toca. Reserva. Viaja.',
    tabExplore: 'Explorar',
    tabTrips: 'Mis Viajes',
    tabRewards: 'Puntos',
    tabSupport: 'Soporte',
    oneWay: 'Solo ida',
    roundTrip: 'Ida y vuelta',
    from: 'Origen',
    to: 'Destino',
    date: 'Salida',
    returnDate: 'Regreso',
    searchBuses: 'Buscar Buses en Vivo',
    filters: 'Filtros',
    clearFilters: 'Reiniciar',
    priceRange: 'Rango de precio',
    departureTime: 'Horario de salida',
    arrivalTime: 'Horario de llegada',
    seatsLeft: 'asientos disp.',
    selectSeats: 'Elegir Asientos',
    holdBanner: 'Asientos reservados por 5 min',
    checkout: 'Pago y Confirmación',
    confirmPay: 'Pagar y Confirmar',
    qrTicket: 'Pase QR',
    scanInstruction: 'Muestra este código QR al conductor al abordar.',
    upcoming: 'Próximos',
    completed: 'Completados',
    cancelled: 'Cancelados',
    cancelBooking: 'Cancelar y Reembolsar',
    loyaltyTitle: 'Recompensas SafarGo',
    supportTitle: 'Soporte 24/7',
    language: 'Idioma',
  },
  fr: {
    ...EN,
    tagline: 'Simplement, Touchez. Réservez. Partez.',
    tabExplore: 'Explorer',
    tabTrips: 'Mes Trajets',
    tabRewards: 'Fidélité',
    tabSupport: 'Support',
    oneWay: 'Aller simple',
    roundTrip: 'Aller-retour',
    from: 'Départ',
    to: 'Arrivée',
    date: 'Aller',
    returnDate: 'Retour',
    searchBuses: 'Rechercher des bus',
    filters: 'Filtres',
    clearFilters: 'Réinitialiser',
    priceRange: 'Fourchette de prix',
    departureTime: 'Heure de départ',
    arrivalTime: "Heure d'arrivée",
    seatsLeft: 'places libres',
    selectSeats: 'Choisir des places',
    holdBanner: 'Places bloquées 5 min',
    checkout: 'Paiement',
    confirmPay: 'Payer et Confirmer',
    qrTicket: 'Billet QR',
    scanInstruction: 'Présentez ce code QR au chauffeur lors de l’embarquement.',
    upcoming: 'À venir',
    completed: 'Terminés',
    cancelled: 'Annulés',
    cancelBooking: 'Annuler et Rembourser',
    loyaltyTitle: 'Fidélité SafarGo',
    supportTitle: 'Service Client 24/7',
    language: 'Langue',
  },
  zh: {
    ...EN,
    tagline: '轻点预订，即刻出发。',
    tabExplore: '探索',
    tabTrips: '我的行程',
    tabRewards: '积分奖励',
    tabSupport: '客服支持',
    oneWay: '单程',
    roundTrip: '往返',
    from: '出发地',
    to: '目的地',
    date: '出发日期',
    returnDate: '返程日期',
    searchBuses: '搜索实时班次',
    filters: '筛选',
    clearFilters: '重置',
    priceRange: '价格区间',
    departureTime: '出发时段',
    arrivalTime: '到达时段',
    seatsLeft: '余票',
    selectSeats: '选择座位',
    holdBanner: '座位已为您锁定 5 分钟',
    checkout: '确认并支付',
    confirmPay: '立即支付出票',
    qrTicket: '二维码电子票',
    scanInstruction: '乘车时请向巴士司机出示此二维码扫码检票。',
    upcoming: '即将出行',
    completed: '已完成',
    cancelled: '已取消',
    cancelBooking: '退票退款',
    loyaltyTitle: 'SafarGo 积分奖励',
    supportTitle: '24/7 客户支持',
    language: '语言',
  },
};
