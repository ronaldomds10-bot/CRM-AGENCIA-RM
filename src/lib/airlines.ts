// Registro de companhias aéreas reconhecidas pelo CRM.
//
// Regra do Ronaldo (19/12/2026): sempre que um orçamento mostrar companhia
// "a confirmar" por falta de reconhecimento, procurar a companhia e o logo
// dela e cadastrar aqui — nome, código IATA e aliases — para nunca mais cair
// no placeholder. O logo é servido por /api/airlines/logo?code=XX (CDN Kiwi,
// mesmo padrão já usado), com fallback visual gracioso se indisponível.

export type Airline = {
  name: string;
  code: string;
  aliases?: string[];
};

export const registeredAirlines: Airline[] = [
  // Brasil / América do Sul
  { name: "Azul", code: "AD", aliases: ["azul linhas aereas", "azul brazilian"] },
  { name: "GOL", code: "G3", aliases: ["gol linhas aereas", "gol transportes aereos"] },
  { name: "LATAM", code: "LA", aliases: ["latam airlines", "latam chile", "latam peru"] },
  { name: "LATAM Brasil", code: "JJ", aliases: ["tam linhas aereas"] },
  { name: "VoePass", code: "2Z", aliases: ["voepass linhas aereas", "passaredo"] },
  { name: "Aerolíneas Argentinas", code: "AR", aliases: ["aerolineas argentinas"] },
  { name: "Flybondi", code: "FO" },
  { name: "JetSmart", code: "JA", aliases: ["jetsmart airlines"] },
  { name: "Sky Airline", code: "H2", aliases: ["sky"] },
  { name: "Paranair", code: "ZP" },
  { name: "Boliviana de Aviación", code: "OB", aliases: ["boa", "boliviana"] },
  { name: "Avianca", code: "AV", aliases: ["avianca colombia"] },
  { name: "Wingo", code: "P5" },
  { name: "Copa Airlines", code: "CM", aliases: ["copa"] },
  { name: "Arajet", code: "DM" },
  { name: "Aeroméxico", code: "AM", aliases: ["aeromexico"] },
  { name: "Volaris", code: "Y4" },
  { name: "Viva Aerobus", code: "VB", aliases: ["viva"] },
  // América do Norte
  { name: "American Airlines", code: "AA", aliases: ["american"] },
  { name: "United Airlines", code: "UA", aliases: ["united"] },
  { name: "Delta Air Lines", code: "DL", aliases: ["delta"] },
  { name: "Alaska Airlines", code: "AS", aliases: ["alaska"] },
  { name: "JetBlue", code: "B6", aliases: ["jetblue airways"] },
  { name: "Spirit Airlines", code: "NK", aliases: ["spirit"] },
  { name: "Frontier Airlines", code: "F9", aliases: ["frontier"] },
  { name: "Air Canada", code: "AC" },
  { name: "WestJet", code: "WS" },
  // Europa
  { name: "TAP Air Portugal", code: "TP", aliases: ["tap", "tap portugal"] },
  { name: "Iberia", code: "IB" },
  { name: "Air Europa", code: "UX" },
  { name: "Air France", code: "AF" },
  { name: "KLM", code: "KL", aliases: ["klm royal dutch"] },
  { name: "Lufthansa", code: "LH" },
  { name: "Swiss", code: "LX", aliases: ["swiss international"] },
  { name: "Austrian Airlines", code: "OS", aliases: ["austrian"] },
  { name: "Brussels Airlines", code: "SN" },
  { name: "British Airways", code: "BA", aliases: ["british"] },
  { name: "ITA Airways", code: "AZ", aliases: ["ita", "alitalia"] },
  { name: "Turkish Airlines", code: "TK", aliases: ["turkish"] },
  { name: "SAS", code: "SK", aliases: ["scandinavian airlines"] },
  { name: "Finnair", code: "AY" },
  { name: "LOT Polish Airlines", code: "LO", aliases: ["lot"] },
  { name: "Aegean Airlines", code: "A3", aliases: ["aegean"] },
  { name: "Croatia Airlines", code: "OU" },
  { name: "Czech Airlines", code: "OK", aliases: ["csa"] },
  // Oriente Médio / África / Ásia / Oceania (rotas que aparecem nos orçamentos)
  { name: "Emirates", code: "EK" },
  { name: "Qatar Airways", code: "QR", aliases: ["qatar"] },
  { name: "Etihad Airways", code: "EY", aliases: ["etihad"] },
  { name: "Royal Air Maroc", code: "AT" },
  { name: "Ethiopian Airlines", code: "ET", aliases: ["ethiopian"] },
  { name: "South African Airways", code: "SA", aliases: ["saa", "south african"] },
  { name: "Kenya Airways", code: "KQ" },
  { name: "TAAG Angola Airlines", code: "DT", aliases: ["taag"] },
  { name: "EgyptAir", code: "MS" },
  { name: "Royal Jordanian", code: "RJ" },
  { name: "Gulf Air", code: "GF" },
  { name: "Oman Air", code: "WY" },
  { name: "Kuwait Airways", code: "KU" },
  { name: "Saudia", code: "SV", aliases: ["saudi arabian"] },
  { name: "Air India", code: "AI" },
  { name: "Air China", code: "CA" },
  { name: "Cathay Pacific", code: "CX", aliases: ["cathay"] },
  { name: "Singapore Airlines", code: "SQ", aliases: ["singapore"] },
  { name: "ANA", code: "NH", aliases: ["all nippon airways"] },
  { name: "Japan Airlines", code: "JL", aliases: ["jal"] },
  { name: "Korean Air", code: "KE" },
  { name: "Asiana Airlines", code: "OZ", aliases: ["asiana"] },
  { name: "EVA Air", code: "BR" },
  { name: "China Airlines", code: "CI" },
  { name: "Malaysia Airlines", code: "MH" },
  { name: "Garuda Indonesia", code: "GA", aliases: ["garuda"] },
  { name: "Vietnam Airlines", code: "VN" },
  { name: "Thai Airways", code: "TG", aliases: ["thai"] },
  { name: "Philippine Airlines", code: "PR" },
  { name: "SriLankan Airlines", code: "UL", aliases: ["srilankan"] },
];

export const normalizeAirlineName = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const flightCodePrefix = (flightCode: string) => {
  const match = flightCode.trim().toUpperCase().match(/^([A-Z0-9]{2})\s?\d/);
  return match ? match[1] : "";
};

/**
 * Reconhece a companhia pelo nome (com aliases, sem acento/caixa) ou pelo
 * prefixo IATA do código do voo (ex.: "CM744" -> Copa Airlines).
 */
export function resolveAirline(airlineName = "", flightCode = ""): Airline | null {
  const normalized = normalizeAirlineName(airlineName);
  if (normalized) {
    const exact = registeredAirlines.find(
      (item) =>
        normalizeAirlineName(item.name) === normalized ||
        (item.aliases ?? []).some((alias) => normalizeAirlineName(alias) === normalized),
    );
    if (exact) return exact;
    // Nome contido ("Copa Airlines S.A.", "Operado por Azul..."): prefere o
    // casamento mais longo para "latam brasil" não cair em "latam" genérico.
    const contained = registeredAirlines
      .flatMap((item) => [item.name, ...(item.aliases ?? [])].map((label) => ({ item, label: normalizeAirlineName(label) })))
      .filter(({ label }) => label.length >= 3 && ` ${normalized} `.includes(` ${label} `))
      .sort((a, b) => b.label.length - a.label.length)[0];
    if (contained) return contained.item;
  }
  const prefix = flightCodePrefix(flightCode);
  if (prefix) {
    const byCode = registeredAirlines.find((item) => item.code === prefix);
    if (byCode) return byCode;
  }
  return null;
}

export const registeredAirlineCode = (airlineName = "", flightCode = "") =>
  resolveAirline(airlineName, flightCode)?.code ?? "";

/**
 * Nome para exibição: companhia reconhecida, senão o nome como veio no
 * orçamento, senão o prefixo do voo. Só cai em "Companhia a confirmar"
 * quando não há nenhuma informação.
 */
export function displayAirlineName(airlineName = "", flightCode = ""): string {
  const resolved = resolveAirline(airlineName, flightCode);
  if (resolved) return resolved.name;
  const raw = airlineName.trim();
  if (raw) return raw;
  const prefix = flightCodePrefix(flightCode);
  if (prefix) return prefix;
  return "Companhia a confirmar";
}

/** Selo curto do fallback visual (nunca um código errado de outra companhia). */
export function airlineMark(airlineName = "", flightCode = ""): string {
  const code = registeredAirlineCode(airlineName, flightCode);
  if (code) return code;
  const prefix = flightCodePrefix(flightCode);
  if (prefix) return prefix;
  const initials = airlineName.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("");
  return (initials || "✈").toUpperCase();
}

export const airlineLogoUrl = (airlineName = "", flightCode = "") => {
  const code = registeredAirlineCode(airlineName, flightCode);
  if (!code) return "";
  if (code === "DM") return "/airlines/arajet.png";
  return `/api/airlines/logo?code=${encodeURIComponent(code)}`;
};

export const PUBLIC_AIRLINE_CODES = new Set(registeredAirlines.map((item) => item.code));
