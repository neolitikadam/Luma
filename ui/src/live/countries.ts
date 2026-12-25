/** Turkish names for the country codes providers put in front of category names. */
const NAMES: Record<string, string> = {
  TR: 'Türkiye', DE: 'Almanya', FR: 'Fransa', AT: 'Avusturya', GB: 'Birleşik Krallık', US: 'ABD',
  NL: 'Hollanda', BE: 'Belçika', CH: 'İsviçre', IT: 'İtalya', ES: 'İspanya', PT: 'Portekiz',
  PL: 'Polonya', RO: 'Romanya', BG: 'Bulgaristan', GR: 'Yunanistan', AL: 'Arnavutluk', RS: 'Sırbistan',
  HR: 'Hırvatistan', BA: 'Bosna Hersek', MK: 'Kuzey Makedonya', SI: 'Slovenya', ME: 'Karadağ', XK: 'Kosova',
  RU: 'Rusya', UA: 'Ukrayna', AZ: 'Azerbaycan', GE: 'Gürcistan', AM: 'Ermenistan', KZ: 'Kazakistan', UZ: 'Özbekistan',
  IR: 'İran', IQ: 'Irak', SY: 'Suriye', LB: 'Lübnan', IL: 'İsrail', CY: 'Kıbrıs',
  AE: 'Birleşik Arap Emirlikleri', SA: 'Suudi Arabistan', QA: 'Katar', EG: 'Mısır', MA: 'Fas', DZ: 'Cezayir', TN: 'Tunus',
  AR: 'Arapça', SE: 'İsveç', NO: 'Norveç', DK: 'Danimarka', FI: 'Finlandiya', CZ: 'Çekya', SK: 'Slovakya', HU: 'Macaristan',
  IE: 'İrlanda', LU: 'Lüksemburg', CA: 'Kanada', BR: 'Brezilya', MX: 'Meksika', AU: 'Avustralya', IN: 'Hindistan', PK: 'Pakistan',
};

/** Other spellings of the same code. Anything not listed here or above is not taken for a country. */
const ALIASES: Record<string, string> = {
  TUR: 'TR', TURK: 'TR', TURKEY: 'TR', TURKIYE: 'TR', TÜRKİYE: 'TR', TÜRKIYE: 'TR', TÜRK: 'TR',
  GER: 'DE', DEU: 'DE', GERMANY: 'DE', ALMANYA: 'DE', FRA: 'FR', FRANCE: 'FR', FRANSA: 'FR',
  AUT: 'AT', AUSTRIA: 'AT', AVUSTURYA: 'AT', UK: 'GB', ENGLAND: 'GB', USA: 'US',
  NLD: 'NL', BEL: 'BE', ITA: 'IT', ITALY: 'IT', ESP: 'ES', SPAIN: 'ES', POR: 'PT', POL: 'PL',
  ROU: 'RO', BUL: 'BG', GRE: 'GR', ALB: 'AL', SRB: 'RS', CRO: 'HR', BIH: 'BA', RUS: 'RU', UKR: 'UA',
  AZE: 'AZ', AZERBAYCAN: 'AZ', ARAB: 'AR', ARABIC: 'AR', UAE: 'AE', KSA: 'SA',
  SWE: 'SE', NOR: 'NO', DEN: 'DK', FIN: 'FI', CAN: 'CA', BRA: 'BR', MEX: 'MX', AUS: 'AU', IND: 'IN',
};

export function countryOf(prefix: string): { code: string; name: string } | null {
  const code = ALIASES[prefix] ?? prefix;
  const name = NAMES[code];
  return name ? { code, name } : null;
}
