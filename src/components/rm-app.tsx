"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { dashboardDate, dashboardSeries } from "./dashboard-series";
import { jsPDF } from "jspdf";
import QRCode from "qrcode";
import { parseFlightPrint } from "@/lib/flight-print";
import { parseSmilesDocument, returnFlightIndex } from "@/lib/travel-document";
import { flightDurationMinutes } from "@/lib/flight-duration";
import { registeredAirlines, resolveAirline, registeredAirlineCode, displayAirlineName, airlineMark, airlineLogoUrl, normalizeAirlineName as normalizedAirlineName } from "@/lib/airlines";
import { createEmissionPdf, loadFonts } from "@/lib/emission-pdf";
import CpfControl from "@/components/cpf-control";
import MilesTrading from "@/components/miles-trading";
import { captureEvent } from "@/lib/analytics";
import { DEFAULT_INSTALLMENT_RATES, normalizeInstallmentRates } from "@/lib/installment-rates";

// EvilCharts/Recharts só carrega quando o Financeiro abre (client-side,
// altura reservada para não dar salto de layout).
const FinanceCharts = dynamic(() => import("@/components/finance-charts"), {
  ssr: false,
  loading: () => (
    <div className="grid min-h-[320px] place-content-center rounded-md border border-[#1c3148] bg-[#030b16] p-4 text-sm text-[#9fc8ee]">
      Carregando gráficos…
    </div>
  ),
});

type ViewKey =
  | "dashboard"
  | "quotes"
  | "issues"
  | "clients"
  | "opportunities"
  | "finance"
  | "calendar"
  | "suppliers"
  | "cpf-control"
  | "miles-trading"
  | "tutorials"
  | "billing"
  | "settings"
  | "users";
type UserRole = "super_admin" | "agency_admin" | "agency_user";
type CurrentUser = { id: string; email: string; name: string; role: UserRole; agencyId: string | null; agencyName: string | null; dataAgencyId: string };
type ManagedUser = { id: string; email: string; name: string; role: UserRole; active: boolean; created_at: string; agency_id: string | null; agency_name?: string | null };
type Agency = { id: string; name: string; slug: string; active: boolean; user_count: number };
const isManagerRole = (role: UserRole) => role === "super_admin" || role === "agency_admin";
type QuoteTab = "trip" | "options" | "flights" | "cars" | "hotels" | "cruise" | "photos" | "insurance" | "tours" | "transfer" | "import";
type Status = "cotacao" | "aguardando" | "emitido" | "cancelado";
type Airport = { i: string; c: string; n: string; p: string };
type Passenger = { id: string; name: string; surname: string; ticket: string; checkedBags: number; carryOnBags: number; backpacks: number };
type ImportedFlight = {
  direction?: string;
  flightCode?: string;
  airline?: string;
  cabinClass?: string;
  originIata?: string;
  originCity?: string;
  originCountry?: string;
  destinationIata?: string;
  destinationCity?: string;
  destinationCountry?: string;
  departureDate?: string;
  arrivalDate?: string;
  departureTime?: string;
  arrivalTime?: string;
};
type ImportedFlightData = {
  locator?: string;
  airline?: string;
  passengers?: Array<{ name?: string; surname?: string; ticket?: string }>;
  flights?: ImportedFlight[];
};


let airportCache: Airport[] | null = null;
let airportTimeZoneCache: Record<string, string> | null = null;

type Flight = {
  segmentId?: string;
  code: string;
  airline: string;
  cabinClass?: string;
  from: string;
  to: string;
  departTime: string;
  arriveTime: string;
  date: string;
  arrivalDate?: string;
  adults: number;
  children: number;
  bags: number;
  passengers: Passenger[];
  passengerCount?: number;
  checkedBags: number;
  carryOnBags: number;
  backpacks: number;
  checkedBagWeight: number;
  carryOnWeight: number;
  pets: number;
  refundable: boolean;
};

function flightDateTime(date: string, time: string) {
  if (!date || !/^\d{2}:\d{2}$/.test(time)) return null;
  const value = new Date(`${date}T${time}:00`);
  return Number.isNaN(value.getTime()) ? null : value;
}

function flightArrivalDateTime(flight: Flight) {
  const departure = flightDateTime(flight.date, flight.departTime);
  const arrival = flightDateTime(flight.arrivalDate || flight.date, flight.arriveTime);
  if (!arrival) return null;
  if (!flight.arrivalDate && departure && arrival.getTime() < departure.getTime()) {
    arrival.setDate(arrival.getDate() + 1);
  }
  return arrival;
}

function layoverMinutes(previous: Flight, next: Flight) {
  const arrival = flightArrivalDateTime(previous);
  const departure = flightDateTime(next.date, next.departTime);
  if (arrival && departure) {
    const minutes = Math.round((departure.getTime() - arrival.getTime()) / 60000);
    return minutes >= 0 ? minutes : null;
  }
  if (!previous.arriveTime || !next.departTime) return null;
  const [arrivalHour, arrivalMinute] = previous.arriveTime.split(":").map(Number);
  const [departureHour, departureMinute] = next.departTime.split(":").map(Number);
  let minutes = departureHour * 60 + departureMinute - (arrivalHour * 60 + arrivalMinute);
  if (minutes < 0) minutes += 1440;
  return minutes;
}

function layoverLabel(previous: Flight, next: Flight) {
  const minutes = layoverMinutes(previous, next);
  if (minutes === null) return "Tempo de parada a confirmar";
  return `Parada de ${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}min`;
}
type CarReservation = {
  pickupDate: string;
  returnDate: string;
  pickupTime: string;
  returnTime: string;
  pickupAddress: string;
  returnAddress: string;
  models: string;
  passengers: number;
  doors: number;
  sameLocation: boolean;
  airConditioning: boolean;
  airbag: boolean;
  abs: boolean;
  electricWindows: boolean;
  electricLocks: boolean;
  powerSteering: boolean;
  automatic: boolean;
  refundable: boolean;
  imageUrl?: string;
};
type HotelReservation = {
  name: string;
  address: string;
  checkin: string;
  checkout: string;
  checkinTime: string;
  checkoutTime: string;
  rooms: number;
  guests: number;
  breakfast: boolean;
  refundable: boolean;
  photoNames?: string[];
};
type InsuranceReservation = {
  description?: string;
  provider: string;
  plan: string;
  travelers: number;
  price: number;
};
type TourReservation = {
  name: string;
  provider: string;
  date: string;
  description: string;
  observation: string;
  price: number;
  travelers: number;
  refundable: boolean;
};
type TransferReservation = TourReservation & { outboundOrigin: string; outboundDestination: string; returnOrigin: string; returnDestination: string; category: string };
type IssueAttachment = {
  id: string;
  name: string;
  type: string;
  size: number;
  dataUrl: string;
  createdAt: string;
};
type IssueDetails = {
  locator: string;
  locatorLink: string;
  saleDate: string;
  method: "money" | "consolidator" | "miles" | "concierge";
  provider: string;
  milesSupplier: string;
  pointsAmount: number;
  thousandCost: number;
  fees: number;
  ticket: string;
  paymentStatus: "pending" | "paid";
  paidAt: string;
  dueDate: string;
  paymentMethod: string;
  showLogo: boolean;
  extraNotes: string;
  attachments: IssueAttachment[];
};
type QuoteOption = {
  id: string;
  label: string;
  hotelIndex: number;
  cashPrice: number;
  installments: string;
  paymentOption: string;
  recommended?: boolean;
  manualCount?: number;
  manualValue?: number;
  manualNote?: string;
  pixNote?: string;
  notes?: string;
  flightOut?: Flight;
  flightBack?: Flight;
  flightOutSegments?: Flight[];
  flightBackSegments?: Flight[];
  car?: CarReservation;
  insurance?: InsuranceReservation;
  tours?: TourReservation[];
  transfers?: TransferReservation[];
};
type Quote = {
  cruise?: Cruise;
  id: string;
  ownerId?: string;
  assignedUserId?: string | null;
  createdAt: string;
  isIssue?: boolean;
  isDemo?: boolean;
  name: string;
  client: string;
  destination: string;
  route: string;
  startDate: string;
  endDate: string;
  status: Status;
  cashPrice: number;
  priceNote?: string;
  cost: number;
  notes: string;
  showValues: boolean;
  installments: string;
  paymentOption: string;
  qrCode: boolean;
  qrContent: string;
  qrCaption: string;
  issueType: "flight" | "car" | "hotel";
  issue: IssueDetails;
  flightOut: Flight;
  flightBack: Flight;
  flightOutSegments?: Flight[];
  flightBackSegments?: Flight[];
  flightPrint?: string;
  flightPrints?: string[];
  car: CarReservation;
  hotel: HotelReservation;
  insurance: InsuranceReservation;
  carOptions?: CarReservation[];
  hotelOptions?: HotelReservation[];
  insuranceOptions?: InsuranceReservation[];
  options?: QuoteOption[];
  tours: TourReservation[];
  transfers: TransferReservation[];
  // Fotos manuais do orçamento (URLs dos portais Visual/hotelDO/Azul ou upload
  // em data URL). Ordenadas; a primeira é a capa da galeria compartilhada.
  photos?: string[];
};
type Client = {
  id: string;
  ownerId?: string;
  assignedUserId?: string | null;
  name: string;
  phone: string;
  email: string;
  birthday: string;
  document: string;
  passport: string;
  origin: string;
  surname?: string;
  address?: string;
  city?: string;
  state?: string;
  ibgeCode?: string;
  hasPassport?: boolean;
  passportIssuedAt?: string;
  passportExpiresAt?: string;
  passportCountry?: string;
  createdAt?: string;
};
type Supplier = {
  id: string;
  ownerId?: string;
  assignedUserId?: string | null;
  name: string;
  type: string;
  contact: string;
  notes: string;
  phone?: string;
  document?: string;
  counter?: string;
  createdAt?: string;
};
type CalendarEvent = {
  id: string;
  ownerId?: string;
  assignedUserId?: string | null;
  title: string;
  date: string;
  description: string;
  completed?: boolean;
};
type AppSettings = {
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  companyName: string;
  document: string;
  instagram: string;
  address: string;
  logoDataUrl: string;
  currency: "BRL" | "USD" | "EUR";
  installmentRates: number[];
};
type CRMData = {
  quotes: Quote[];
  clients: Client[];
  suppliers: Supplier[];
  events: CalendarEvent[];
  settings: AppSettings;
};
type SharedQuote = { quote: Quote; settings: AppSettings };

const STORAGE_KEY = "rm-travel-hub-local-v1";
const LEGACY_STORAGE_KEY = `rm-partiu-${"air" + "pass"}-inspired-local-v1`;
const CSRF_HEADERS = { "X-RM-CSRF": "1" } as const;
const JSON_MUTATION_HEADERS = { ...CSRF_HEADERS, "Content-Type": "application/json" } as const;

// O estado inteiro do CRM passou do limite de corpo da Vercel (~4,5 MB) e todo
// save falhava; comprimir o JSON em gzip mantém o envio bem abaixo do limite.
async function putCrmState(serialized: string, extraHeaders: Record<string, string> = {}): Promise<Response> {
  const headers = { ...JSON_MUTATION_HEADERS, ...extraHeaders };
  try {
    if (typeof CompressionStream !== "undefined") {
      const stream = new Blob([serialized]).stream().pipeThrough(new CompressionStream("gzip"));
      const body = await new Response(stream).arrayBuffer();
      return await fetch("/api/crm-state", { method: "PUT", headers: { ...headers, "Content-Encoding": "gzip" }, body });
    }
  } catch {
    // Sem suporte a CompressionStream: segue sem compressão.
  }
  return fetch("/api/crm-state", { method: "PUT", headers, body: serialized });
}
const nav: Array<{ key: ViewKey; label: string; icon: string }> = [
  { key: "dashboard", label: "Dashboard", icon: "⌂" },
  { key: "quotes", label: "Orçamentos", icon: "▣" },
  { key: "issues", label: "Emissões", icon: "▤" },
  { key: "clients", label: "Clientes", icon: "◎" },
  { key: "opportunities", label: "Oportunidades", icon: "✦" },
  { key: "finance", label: "Financeiro", icon: "$" },
  { key: "calendar", label: "Calendário", icon: "□" },
  { key: "suppliers", label: "Fornecedores", icon: "◇" },
  { key: "cpf-control", label: "Controle de CPFs", icon: "▤" },
  { key: "miles-trading", label: "Compra e venda de milhas", icon: "⇄" },
  { key: "tutorials", label: "Tutoriais", icon: "▷" },
];
const statusText: Record<Status, string> = {
  cotacao: "Cotação",
  aguardando: "Aguardando",
  emitido: "Emitido",
  cancelado: "Cancelado",
};

const loyaltyPrograms = [
  "Livelo",
  "Smiles",
  "LATAM Pass",
  "Azul Fidelidade",
  "TAP Miles&Go",
  "Avios Iberia",
  "Avios British",
  "Avios Qatar",
  "Avios Finnair",
  "AA",
  "Flying Blue",
  "United MileagePlus",
  "Air Canada Aeroplan",
  "Miles & More",
  "Delta SkyMiles",
  "Alaska Mileage Plan",
  "Copa ConnectMiles",
  "Emirates Skywards",
  "Singapore Airlines KrisFlyer",
  "Turkish Airlines Miles&Smiles",
];

const importedClients: Client[] = [
  { id: "import-aline-xavier-vieira", name: "ALINE", surname: "XAVIER VIEIRA", document: "44277543847", email: "xavalinne@gmail.com", phone: "5511996064505", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-cacia-nascimento-souza-vilar", name: "CÁCIA", surname: "Nascimento Souza Vilar", document: "18309756844", email: "teste@gmail.com", phone: "5511962807600", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-evelyn-balmont-dos-reis", name: "EVELYN", surname: "BALMONT DOS REIS", document: "49295228898", email: "evelynbalmont@icloud.com", phone: "5511988861377", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-gilberto-dias-oliveira", name: "GILBERTO", surname: "DIAS OLIVEIRA", document: "34126986871", email: "bettodoliveira23@gmail.com", phone: "5511983392963", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-jefferson-gabriel-maciel-da-silva", name: "JEFFERSON", surname: "GABRIEL MACIEL DA SILVA", document: "56586975816", email: "gabrielmacielbiel1@gmail.com", phone: "5511959279570", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-jhuly-mabel-orellana-siles", name: "JHULY", surname: "MABEL ORELLANA SILES", document: "23496152869", email: "mabelsantos292@gmail.com", phone: "5511958322866", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-julia-rodrigues-de-souza", name: "JULIA", surname: "RODRIGUES DE SOUZA", document: "54973423882", email: "rodriguesjuliasouza13@gmail.com", phone: "5511996738341", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-jefferson-leite-de-melo", name: "Jefferson", surname: "Leite de Melo", document: "", email: "", phone: "5511948623869", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-kemilly-dos-santos-cardozo", name: "Kemilly", surname: "dos Santos Cardozo", document: "36888083802", email: "kemillysat2@gmail.com", phone: "55119533407088", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-maria-de-sousa-bernardes", name: "MARIA", surname: "DE SOUSA BERNARDES", document: "49835283850", email: "", phone: "5513981529077", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-mario-loureiro-carriel", name: "MARIO", surname: "LOUREIRO CARRIEL", document: "46416216833", email: "mariogabrielcarriel@gmail.com", phone: "5511962566710", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-noemia-esteves-xavier-de-almeida", name: "Noemia", surname: "Esteves Xavier De Almeida", document: "14205158882", email: "", phone: "5511915763264", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-pedro-agustin-carrasco-rojas", name: "PEDRO", surname: "AGUSTIN CARRASCO ROJAS", document: "12886081876", email: "", phone: "550000000", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-phamela-aparecida-monteiro-da-veiga", name: "Phamela", surname: "Aparecida Monteiro da Veiga", document: "38363161888", email: "phanzinha89@gmail.com", phone: "5515997353806", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-rafael-luis-de-paula-ferreira", name: "Rafael", surname: "LUÍS de Paula Ferreira", document: "11240069740", email: "", phone: "5521995237562", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-ronald-caetano-dos-santos", name: "Ronald", surname: "Caetano dos Santos", document: "38529161866", email: "ronaldcaetano1990@gmail.com", phone: "5511978376824", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-samuel-serrate-ayala", name: "SAMUEL", surname: "SERRATE AYALA", document: "1647258812", email: "", phone: "5511978808307", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-taciana-melo-de-araujo", name: "TACIANA", surname: "MELO DE ARAUJO", document: "43510490819", email: "ronaldomds10@gmail.com", phone: "5511966032098", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-valdeci-dos-santos-souza", name: "VALDECI", surname: "DOS SANTOS SOUZA", document: "62603850563", email: "123@hotmail.com", phone: "5511978600754", birthday: "", passport: "", origin: "Importação de planilha" },
  { id: "import-warley-tiago-goncalves-fernandes", name: "WARLEY", surname: "TIAGO GONÇALVES FERNANDES", document: "12359712608", email: "", phone: "550000000", birthday: "", passport: "", origin: "Importação de planilha" },
].map((client) => ({ ...client, createdAt: "2026-09-07T00:00:00.000Z" }));

function mergeImportedClients(clients: Client[]) {
  const normalized = (value?: string) => value?.trim().toLocaleLowerCase("pt-BR") || "";
  const seenIds = new Set<string>();
  const uniqueClients = clients.filter((client) => {
    if (seenIds.has(client.id)) return false;
    seenIds.add(client.id);
    return true;
  });
  const existingKeys = new Set(
    uniqueClients.flatMap((client) => [
      client.document ? `document:${normalized(client.document)}` : "",
      client.email ? `email:${normalized(client.email)}` : "",
      `name:${normalized(`${client.name} ${client.surname || ""}`)}`,
    ]).filter(Boolean),
  );
  const missing = importedClients.filter((client) => {
    // An edited seed client keeps its ID even when all contact details change.
    if (seenIds.has(client.id)) return false;
    const keys = [
      client.document ? `document:${normalized(client.document)}` : "",
      client.email ? `email:${normalized(client.email)}` : "",
      `name:${normalized(`${client.name} ${client.surname || ""}`)}`,
    ].filter(Boolean);
    return !keys.some((key) => existingKeys.has(key));
  });
  return [...missing, ...uniqueClients];
}

function uid() {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `local-${Date.now()}-${Math.random().toString(16).slice(2)}`
  );
}
function money(value: number) {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
function todayIso(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}
function defaultPassenger(): Passenger {
  return {
    id: uid(),
    name: "",
    surname: "",
    ticket: "",
    checkedBags: 0,
    carryOnBags: 1,
    backpacks: 1,
  };
}
function defaultFlight(partial: Partial<Flight> = {}): Flight {
  return {
    code: "AD4191",
    airline: "Azul",
    from: "GRU - São Paulo/SP",
    to: "FOR - Fortaleza/CE",
    departTime: "08:45",
    arriveTime: "12:10",
    date: todayIso(12),
    adults: 1,
    children: 0,
    bags: 1,
    passengers: [defaultPassenger()],
    checkedBags: 0,
    carryOnBags: 1,
    backpacks: 1,
    checkedBagWeight: 23,
    carryOnWeight: 10,
    pets: 0,
    refundable: false,
    ...partial,
  };
}
function emptyFlight(): Flight {
  return {
    ...defaultFlight(),
    code: "",
    airline: "",
    from: "",
    to: "",
    departTime: "",
    arriveTime: "",
    date: "",
    arrivalDate: "",
    adults: 0,
    children: 0,
    bags: 0,
    passengers: [defaultPassenger()],
    checkedBags: 0,
    carryOnBags: 0,
    backpacks: 0,
    checkedBagWeight: 0,
    carryOnWeight: 0,
    pets: 0,
    refundable: false,
  };
}
function normalizeFlight(flight: Flight): Flight {
  const passengers = flight.passengers.map((passenger, index) => ({
    ...passenger,
    checkedBags: passenger.checkedBags ?? (index === 0 ? flight.checkedBags : 0),
    carryOnBags: passenger.carryOnBags ?? (index === 0 ? flight.carryOnBags : 0),
    backpacks: passenger.backpacks ?? (index === 0 ? flight.backpacks : 0),
  }));
  return syncPassengerBaggage({ ...flight, passengers });
}
function importedAirport(iata = "", city = "", country = "") {
  const code = iata.trim().toUpperCase();
  const place = [city.trim(), country.trim()].filter(Boolean).join("/");
  return [code, place].filter(Boolean).join(" - ");
}
function importedPassengers(passengers: ImportedFlightData["passengers"], fallbackSurname: string): Passenger[] {
  const mapped = (passengers ?? []).filter((passenger) => passenger.name || passenger.surname || passenger.ticket).map((passenger) => ({
    id: uid(),
    name: passenger.name?.trim() ?? "",
    surname: passenger.surname?.trim() || fallbackSurname.trim(),
    ticket: passenger.ticket?.trim() ?? "",
    checkedBags: 0,
    carryOnBags: 0,
    backpacks: 0,
  }));
  return mapped.length ? mapped : [{ ...defaultPassenger(), surname: fallbackSurname.trim() }];
}
function importedFlightToFlight(flight: ImportedFlight, passengers: Passenger[], fallbackAirline: string): Flight {
  return normalizeFlight({
    ...emptyFlight(),
    segmentId: uid(),
    code: flight.flightCode?.trim().toUpperCase() ?? "",
    airline: flight.airline?.trim() || fallbackAirline,
    cabinClass: flight.cabinClass?.trim() || "Econômica",
    from: importedAirport(flight.originIata, flight.originCity, flight.originCountry),
    to: importedAirport(flight.destinationIata, flight.destinationCity, flight.destinationCountry),
    date: flight.departureDate?.slice(0, 10) ?? "",
    arrivalDate: flight.arrivalDate?.slice(0, 10) ?? "",
    departTime: flight.departureTime?.slice(0, 5) ?? "",
    arriveTime: flight.arrivalTime?.slice(0, 5) ?? "",
    adults: passengers.length,
    passengers: passengers.map((passenger) => ({ ...passenger, id: uid() })),
  });
}
function airportRouteLabel(value: string) {
  const trimmed = value.trim();
  const iata = trimmed.match(/^([A-Z0-9]{3})(?:\s|\s*-)/i)?.[1];
  return (iata || trimmed).toUpperCase();
}
function flightRoute(flightOut: Flight, flightBack: Flight, fallback = "") {
  const stops = [flightOut.from, flightOut.to, flightBack.from, flightBack.to]
    .map(airportRouteLabel)
    .filter(Boolean)
    .filter((stop, index, all) => index === 0 || stop !== all[index - 1]);
  return stops.length >= 2 ? stops.join(" → ") : fallback;
}
function installmentCalculation(cashPrice: number, installmentOption: string) {
  const parts = installmentOption.match(/^(\d+)x\s*-\s*([\d,.]+)%$/i);
  if (!parts || cashPrice <= 0) return null;
  const installments = Number(parts[1]);
  const rate = Number(parts[2].replace(".", "").replace(",", "."));
  const total = cashPrice * (1 + rate / 100);
  return { installments, rate, total, installmentValue: total / installments };
}
function installmentPrice(cashPrice: number, installmentOption: string) {
  const calculation = installmentCalculation(cashPrice, installmentOption);
  return calculation ? money(calculation.total) : "";
}
function issueCost(quote: Quote) {
  if (quote.issue.method !== "miles") return Number(quote.cost) || 0;
  const points = Number(quote.issue.pointsAmount) || 0;
  const thousandCost = Number(quote.issue.thousandCost) || 0;
  const fees = Number(quote.issue.fees) || 0;
  return (points / 1000) * thousandCost + fees;
}
function issueDefaultName(issue: Quote) {
  const client = issue.client.trim();
  const origin = airportRouteLabel(issue.flightOut.from);
  const destination = airportRouteLabel(issue.flightOut.to || issue.destination);
  const route = [origin, destination].filter(Boolean).join(" → ");
  return [client, route].filter(Boolean).join(" - ");
}
function syncPassengerBaggage(flight: Flight): Flight {
  return {
    ...flight,
    checkedBags: flight.passengers.reduce((sum, passenger) => sum + passenger.checkedBags, 0),
    carryOnBags: flight.passengers.reduce((sum, passenger) => sum + passenger.carryOnBags, 0),
    backpacks: flight.passengers.reduce((sum, passenger) => sum + passenger.backpacks, 0),
  };
}
function inheritFlightBaggage(flight: Flight, firstFlight: Flight, newPassengerIds = false): Flight {
  return syncPassengerBaggage({
    ...flight,
    adults: firstFlight.adults,
    children: firstFlight.children,
    bags: firstFlight.bags,
    passengers: firstFlight.passengers.map((passenger) => ({ ...passenger, id: newPassengerIds ? uid() : passenger.id })),
    checkedBagWeight: firstFlight.checkedBagWeight,
    carryOnWeight: firstFlight.carryOnWeight,
  });
}
function defaultQuote(): Quote {
  return {
    id: uid(),
    createdAt: todayIso(),
    name: "Novo orçamento",
    client: "Cliente Exemplo",
    destination: "FORTALEZA - CE",
    route: "VCP → BEL → VCP",
    startDate: todayIso(12),
    endDate: todayIso(22),
    status: "cotacao",
    cashPrice: 4624,
    cost: 3830,
    showValues: false,
    installments: "6x - 9,67%",
    paymentOption: "PIX ou entrada + parcelamento",
    qrCode: false,
    qrContent: "",
    qrCaption: "Aponte a câmera para acessar",
    issueType: "flight",
    issue: {
      locator: "",
      locatorLink: "",
      saleDate: todayIso(),
      method: "consolidator",
      provider: "",
      milesSupplier: "",
      pointsAmount: 0,
      thousandCost: 0,
      fees: 0,
      ticket: "",
      paymentStatus: "pending",
      paidAt: "",
      dueDate: todayIso(7),
      paymentMethod: "PIX",
      showLogo: true,
      extraNotes: "",
      attachments: [],
    },
    notes: "Opção 1 - PIX R$ 4.800,00\nOpção 2 - Entrada + parcelamento.",
    flightOut: defaultFlight(),
    flightOutSegments: [],
    flightBack: defaultFlight({
      from: "FOR - Fortaleza/CE",
      to: "GRU - São Paulo/SP",
      departTime: "12:50",
      arriveTime: "16:20",
      date: todayIso(22),
    }),
    flightBackSegments: [],
    car: {
      pickupDate: todayIso(12),
      returnDate: todayIso(22),
      pickupTime: "10:00",
      returnTime: "18:00",
      pickupAddress: "Aeroporto de Fortaleza",
      returnAddress: "Mesmo endereço",
      models: "Econômico, SUV compacto",
      passengers: 4,
      doors: 4,
      sameLocation: true,
      airConditioning: true,
      airbag: true,
      abs: true,
      electricWindows: true,
      electricLocks: true,
      powerSteering: true,
      automatic: false,
      refundable: false,
    },
    hotel: {
      name: "Hotel Beira Mar",
      address: "Fortaleza - CE",
      checkin: todayIso(12),
      checkout: todayIso(22),
      checkinTime: "14:00",
      checkoutTime: "12:00",
      rooms: 1,
      guests: 2,
      breakfast: true,
      refundable: false,
    },
    insurance: {
      provider: "Assist Card",
      plan: "Brasil Essencial",
      travelers: 2,
      price: 180,
    },
    tours: [],
    transfers: [],
    photos: [],
  };
}
function blankQuote(): Quote {
  const quote = defaultQuote();
  return {
    ...quote,
    isIssue: false,
    name: "", client: "", destination: "", route: "",
    startDate: "", endDate: "", cashPrice: 0, cost: 0,
    installments: "", paymentOption: "", notes: "",
    qrContent: "", qrCaption: "",
    flightOut: emptyFlight(),
    flightBack: emptyFlight(),
    car: {
      ...quote.car, pickupDate: "", returnDate: "", pickupTime: "",
      returnTime: "", pickupAddress: "", returnAddress: "", models: "",
      passengers: 0, doors: 0, sameLocation: false, airConditioning: false,
      airbag: false, abs: false, electricWindows: false, electricLocks: false,
      powerSteering: false,
    },
    hotel: {
      ...quote.hotel, name: "", address: "", checkin: "", checkout: "",
      checkinTime: "", checkoutTime: "", rooms: 0, guests: 0,
      breakfast: false,
    },
    insurance: { provider: "", plan: "", travelers: 0, price: 0 },
    tours: [],
    transfers: [],
    issue: {
      ...quote.issue, locator: "", locatorLink: "", provider: "", milesSupplier: "", pointsAmount: 0, thousandCost: 0, fees: 0, ticket: "",
      saleDate: "", paidAt: "", dueDate: "", extraNotes: "",
    },
  };
}

const requestedSuppliers: Supplier[] = [
  {
    id: "supplier-ronaldo-macena",
    name: "Ronaldo Macena",
    type: "Não definido",
    contact: "(11) 98756-9836",
    phone: "(11) 98756-9836",
    document: "456.347.868-78",
    counter: "",
    notes: "",
  },
  {
    id: "supplier-emily-macena",
    name: "EMILY MACENA",
    type: "Não definido",
    contact: "(11) 98252-6815",
    phone: "(11) 98252-6815",
    document: "441.179.848-45",
    counter: "",
    notes: "",
  },
  {
    id: "supplier-tcheco",
    name: "Tcheco",
    type: "Balcão do Dicas",
    contact: "73984957395",
    phone: "73984957395",
    document: "",
    counter: "Balcão do Dicas",
    notes: "",
  },
  {
    id: "supplier-izzy-trip",
    name: "Izzy trip",
    type: "Balcão",
    contact: "(19) 98603-5843",
    phone: "(19) 98603-5843",
    document: "",
    counter: "Balcão",
    notes: "",
  },
];

function defaultData(): CRMData {
  const q1 = defaultQuote();
  q1.isDemo = true;
  const q2 = {
    ...defaultQuote(),
    isDemo: true,
    id: uid(),
    client: "Família Exemplo",
    destination: "RIO DE JANEIRO - RJ",
    route: "GRU → MAO → GRU",
    status: "emitido" as Status,
    cashPrice: 5850,
    cost: 4980,
  };
  const q3 = {
    ...defaultQuote(),
    isDemo: true,
    id: uid(),
    client: "Mariana Exemplo",
    destination: "SÃO PAULO - SP",
    route: "FOR → GRU",
    status: "aguardando" as Status,
    cashPrice: 3290,
    cost: 2740,
  };
  return {
    quotes: [q1, q2, q3],
    clients: [
      ...importedClients,
      {
        id: uid(),
        name: "Cliente Exemplo",
        phone: "(11) 99999-0000",
        email: "cliente@example.com",
        birthday: "1994-09-07",
        document: "000.000.000-00",
        passport: "FA123456",
        origin: "Indicação",
      },
      {
        id: uid(),
        name: "Mariana Exemplo",
        phone: "(85) 98888-0000",
        email: "mariana@example.com",
        birthday: "1988-09-05",
        document: "111.111.111-11",
        passport: "GA987654",
        origin: "Instagram",
      },
    ],
    suppliers: requestedSuppliers,
    events: [
      {
        id: uid(),
        title: "Confirmar check-in",
        date: todayIso(2),
        description: "Revisar documentos e enviar lembrete ao passageiro.",
      },
    ],
    settings: {
      contactName: "Ronaldo Macena",
      contactEmail: "",
      contactPhone: "(11) 98756-9836",
      companyName: "RM Partiu Viagens",
      document: "",
      instagram: "@rmpartiuviagens",
      address: "São Paulo - SP, Brasil",
      logoDataUrl: "",
      currency: "BRL",
      installmentRates: [...DEFAULT_INSTALLMENT_RATES],
    },
  };
}
function normalizeQuote(value: Partial<Quote>): Quote {
  const base = defaultQuote();
  const isKnownDemo =
    value.client === "Família Exemplo" ||
    value.client === "Mariana Exemplo" ||
    (value.client === "Cliente Exemplo" && value.destination === "FORTALEZA - CE");
  const isDemo = Boolean(value.isDemo) || isKnownDemo;
  const placeholderFlightFields: Partial<Flight> = isDemo
    ? {
        checkedBags: 0,
        carryOnBags: 0,
        backpacks: 0,
        checkedBagWeight: 0,
        carryOnWeight: 0,
        pets: 0,
      }
    : {};
  return {
    ...base,
    ...value,
    createdAt: value.createdAt ?? "",
    isIssue: value.isIssue ?? Boolean(value.issue?.locator),
    name: isDemo ? "" : (value.name ?? base.name),
    isDemo,
    issue: {
      ...base.issue,
      ...value.issue,
      attachments: Array.isArray(value.issue?.attachments) ? value.issue.attachments : [],
    },
    flightOut: normalizeFlight({ ...base.flightOut, ...value.flightOut, ...placeholderFlightFields }),
    flightBack: normalizeFlight({ ...base.flightBack, ...value.flightBack, ...placeholderFlightFields }),
    flightOutSegments: (value.flightOutSegments ?? []).map((flight) => normalizeFlight({ ...emptyFlight(), ...flight, segmentId: flight.segmentId ?? uid() })),
    flightBackSegments: (value.flightBackSegments ?? []).map((flight) => normalizeFlight({ ...emptyFlight(), ...flight, segmentId: flight.segmentId ?? uid() })),
    car: { ...base.car, ...value.car },
    hotel: { ...base.hotel, ...value.hotel },
    insurance: { ...base.insurance, ...value.insurance },
    carOptions: value.carOptions ?? [],
    hotelOptions: value.hotelOptions ?? [],
    options: Array.isArray(value.options) ? value.options : [],
    insuranceOptions: value.insuranceOptions ?? [],
    tours: value.tours ?? [],
    transfers: value.transfers ?? [],
    photos: Array.isArray(value.photos) ? value.photos.filter((photo): photo is string => typeof photo === "string" && Boolean(photo.trim())).slice(0, 12) : [],
  };
}
function normalizeData(parsed: Partial<CRMData>, includeSeedRecords = true): CRMData {
    const storedSuppliers = (Array.isArray(parsed.suppliers)
      ? parsed.suppliers
      : defaultData().suppliers
    ).filter(
      (supplier) =>
        !(supplier.name === "Azul Viagens" && supplier.contact === "azul.com.br") &&
        !(supplier.name === "Localiza" && supplier.contact === "Central reservas"),
    );
    const supplierNames = new Set(
      storedSuppliers.map((supplier) => supplier.name.trim().toLocaleLowerCase("pt-BR")),
    );
    const suppliers = [
      ...(includeSeedRecords ? requestedSuppliers : []).filter(
        (supplier) => !supplierNames.has(supplier.name.toLocaleLowerCase("pt-BR")),
      ),
      ...storedSuppliers,
    ];
    return {
      quotes: Array.isArray(parsed.quotes)
        ? parsed.quotes.map(normalizeQuote)
        : defaultData().quotes,
      clients: includeSeedRecords
        ? mergeImportedClients(Array.isArray(parsed.clients) ? parsed.clients : defaultData().clients)
        : (Array.isArray(parsed.clients) ? parsed.clients : []),
      suppliers,
      events: Array.isArray(parsed.events) ? parsed.events : defaultData().events,
      settings: {
        ...defaultData().settings,
        ...parsed.settings,
        installmentRates: normalizeInstallmentRates(parsed.settings?.installmentRates),
      },
    };
}
function readData(): CRMData {
  try {
    const currentData = localStorage.getItem(STORAGE_KEY);
    const legacyData = localStorage.getItem(LEGACY_STORAGE_KEY);
    const raw = currentData ?? legacyData;
    if (!raw) return defaultData();
    if (!currentData && legacyData) {
      localStorage.setItem(STORAGE_KEY, legacyData);
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    }
    return normalizeData(JSON.parse(raw) as Partial<CRMData>);
  } catch {
    return defaultData();
  }
}
function pdfFileName(prefix: string, label: string) {
  const slug = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "documento";
  return `${prefix}-${slug}.pdf`;
}

function presentPdf(pdf: jsPDF, downloadName?: string) {
  if (downloadName) {
    pdf.save(downloadName);
    return;
  }
  const url = URL.createObjectURL(pdf.output("blob"));
  const popup = window.open(url, "_blank");
  if (!popup) {
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.click();
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function trimmedPng(blob: Blob) {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = reject; image.src = objectUrl; });
    const source = document.createElement("canvas");
    source.width = image.naturalWidth; source.height = image.naturalHeight;
    const context = source.getContext("2d", { willReadFrequently: true });
    if (!context) return "";
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, source.width, source.height).data;
    let left = source.width; let right = -1; let top = source.height; let bottom = -1;
    for (let y = 0; y < source.height; y += 1) for (let x = 0; x < source.width; x += 1) {
      if (pixels[(y * source.width + x) * 4 + 3] < 8) continue;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    if (right < left || bottom < top) return source.toDataURL("image/png");
    const output = document.createElement("canvas");
    output.width = right - left + 1; output.height = bottom - top + 1;
    output.getContext("2d")?.drawImage(source, left, top, output.width, output.height, 0, 0, output.width, output.height);
    return output.toDataURL("image/png");
  } catch { return ""; }
  finally { URL.revokeObjectURL(objectUrl); }
}

function addContainedPdfImage(pdf: jsPDF, data: string, x: number, y: number, maxWidth: number, maxHeight: number) {
  try {
    const properties = pdf.getImageProperties(data);
    const scale = Math.min(maxWidth / properties.width, maxHeight / properties.height);
    const width = properties.width * scale; const height = properties.height * scale;
    pdf.addImage(data, "PNG", x + (maxWidth - width) / 2, y + (maxHeight - height) / 2, width, height, undefined, "FAST");
    return true;
  } catch { return false; }
}

function tourSummary(tour: TourReservation) {
  return [
    tour.name,
    [tour.provider, tour.date ? new Date(`${tour.date}T12:00:00`).toLocaleDateString("pt-BR") : ""].filter(Boolean).join(" · "),
    tour.description,
    tour.observation,
    tour.price ? `Valor: ${money(tour.price)}` : "",
  ].filter(Boolean).join("\n");
}

function transferSummary(transfer: TransferReservation) {
  const route = (label: string, origin: string, destination: string) => origin || destination ? `${label}: ${origin || "A confirmar"} → ${destination || "A confirmar"}` : "";
  return [transfer.name, [transfer.provider, transfer.date ? new Date(`${transfer.date}T12:00:00`).toLocaleDateString("pt-BR") : "", transfer.category].filter(Boolean).join(" · "), route("Ida", transfer.outboundOrigin, transfer.outboundDestination), route("Volta", transfer.returnOrigin, transfer.returnDestination), `${transfer.travelers || 0} viajantes`, transfer.description, transfer.observation, transfer.price ? `Valor: ${money(transfer.price)}` : "", `Reembolsável: ${transfer.refundable ? "Sim" : "Não"}`].filter(Boolean).join("\n");
}

function downloadClientsPdf(clients: Client[]) {
  const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  const columns = [
    { label: "Nome", x: 12, width: 58 },
    { label: "CPF/CNPJ", x: 72, width: 42 },
    { label: "E-mail", x: 116, width: 94 },
    { label: "Telefone", x: 212, width: 72 },
  ];
  const renderHeader = () => {
    pdf.setFillColor(9, 25, 43);
    pdf.rect(0, 0, 297, 27, "F");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(16);
    pdf.setTextColor(255, 255, 255);
    pdf.text("Clientes", 12, 13);
    pdf.setFontSize(7);
    pdf.setFont("helvetica", "normal");
    pdf.text(`${clients.length} cliente${clients.length === 1 ? "" : "s"}`, 12, 20);
    pdf.setFillColor(238, 243, 248);
    pdf.rect(10, 31, 277, 10, "F");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(7);
    pdf.setTextColor(15, 23, 42);
    columns.forEach((column) => pdf.text(column.label, column.x, 37.5));
  };
  renderHeader();
  let y = 47;
  clients.forEach((client, index) => {
    const fullName = client.surname && !client.name.toLocaleLowerCase("pt-BR").includes(client.surname.toLocaleLowerCase("pt-BR"))
      ? `${client.name} ${client.surname}`.trim()
      : client.name || "Sem nome";
    const values = [fullName, client.document || "-", client.email || "-", client.phone || "-"];
    const lines = values.map((value, columnIndex) => pdf.splitTextToSize(value, columns[columnIndex].width - 4) as string[]);
    const rowHeight = Math.max(10, Math.max(...lines.map((cell) => cell.length)) * 4 + 4);
    if (y + rowHeight > 198) {
      pdf.addPage();
      renderHeader();
      y = 47;
    }
    if (index % 2 === 1) {
      pdf.setFillColor(249, 251, 253);
      pdf.rect(10, y - 4, 277, rowHeight, "F");
    }
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7);
    pdf.setTextColor(31, 41, 55);
    lines.forEach((cell, columnIndex) => pdf.text(cell, columns[columnIndex].x, y));
    pdf.setDrawColor(225, 231, 239);
    pdf.line(10, y + rowHeight - 4, 287, y + rowHeight - 4);
    y += rowHeight;
  });
  presentPdf(pdf, "clientes-rm-partiu.pdf");
}

function openQuotePdfLegacy(quote: Quote, settings: AppSettings, downloadName?: string) {
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const blue = [36, 92, 235] as const;
  const dark = [15, 23, 42] as const;
  const muted = [88, 105, 128] as const;
  const line = [215, 222, 232] as const;
  const date = (value: string) => value ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" }) : "Data a confirmar";
  const text = (value: string, x: number, y: number, size = 9, color: readonly [number, number, number] = dark, style: "normal" | "bold" = "normal") => {
    pdf.setFont("helvetica", style); pdf.setFontSize(size); pdf.setTextColor(...color); pdf.text(value, x, y);
  };
  const centerText = (value: string, x: number, y: number, size = 9, color: readonly [number, number, number] = dark, style: "normal" | "bold" = "normal", maxWidth?: number) => {
    pdf.setFont("helvetica", style); pdf.setFontSize(size); pdf.setTextColor(...color); pdf.text(value, x, y, { align: "center", maxWidth });
  };
  const card = (x: number, y: number, width: number, height: number) => {
    pdf.setDrawColor(...line); pdf.setFillColor(255, 255, 255); pdf.roundedRect(x, y, width, height, 3, 3, "FD");
  };
  pdf.setFillColor(248, 250, 252); pdf.rect(0, 0, 210, 297, "F");
  centerText(`Sua próxima viagem está aqui, ${quote.client || "viajante"}`, 105, 22, 17, blue, "bold");
  centerText(quote.destination || "Destino a confirmar", 105, 30, 9, dark, "bold");
  centerText(`${date(quote.startDate)} - ${date(quote.endDate)}`, 105, 36, 7, muted);
  card(15, 44, 180, 30);
  text(settings.companyName, 26, 55, 11, dark, "bold");
  text(settings.address || "Agência de viagens", 26, 62, 7, muted);
  text(`Atendente: ${settings.contactName}`, 125, 55, 8, dark, "bold");
  text(settings.contactPhone, 125, 62, 7, muted);
  text(settings.contactEmail, 125, 67, 7, muted);
  let y = 84;
  if (!cruiseRows(quote).length) { text("Voos", 15, y, 12, dark, "bold"); y += 6; }
  const renderFlight = (flight: Flight, title: string) => {
    card(15, y, 180, 55);
    pdf.setFillColor(flight.airline.toLowerCase().includes("gol") ? 250 : 25, flight.airline.toLowerCase().includes("gol") ? 108 : 75, flight.airline.toLowerCase().includes("gol") ? 31 : 155);
    pdf.roundedRect(21, y + 7, 35, 13, 3, 3, "F");
    centerText(flight.airline || "AÉREA", 38.5, y + 16, 12, [255, 255, 255], "bold", 31);
    text(title, 63, y + 10, 8, dark, "bold");
    text(`${flight.from || "Origem a confirmar"}  →  ${flight.to || "Destino a confirmar"}`, 63, y + 16, 7, muted);
    text(date(flight.date), 63, y + 21, 7, muted);
    text(flight.departTime || "--:--", 35, y + 32, 13, dark, "bold");
    centerText(flight.from || "Origem", 35, y + 38, 6, muted, "normal", 38);
    pdf.setDrawColor(...muted); pdf.line(58, y + 32, 151, y + 32); text("✈", 105, y + 34, 8, blue, "bold");
    centerText(flight.arriveTime || "--:--", 174, y + 32, 13, dark, "bold");
    centerText(flight.to || "Destino", 174, y + 38, 6, muted, "normal", 38);
    text(`Passageiros: ${flight.passengers.length}`, 22, y + 48, 7, dark, "bold");
    text(`Despachada: ${flight.checkedBags} (${flight.checkedBagWeight || 0} kg)`, 67, y + 48, 7, dark);
    text(`Mão: ${flight.carryOnBags} (${flight.carryOnWeight || 0} kg)`, 120, y + 48, 7, dark);
    text(`Mochila: ${flight.backpacks}`, 164, y + 48, 7, dark);
    y += 61;
  };
  const renderLegacySequence = (flights: Flight[], direction: "ida" | "volta") => {
    const visible = flights.filter((flight) => flight.from || flight.to || flight.code);
    visible.forEach((flight, index) => {
      if (index) {
        centerText(layoverLabel(visible[index - 1], flight), 105, y - 2, 6.5, muted, "bold");
        y += 5;
      }
      renderFlight(flight, index ? `Viagem de ${direction} · trecho ${index + 1}` : `Viagem de ${direction}`);
    });
  };
  renderLegacySequence([quote.flightOut, ...(quote.flightOutSegments ?? [])], "ida");
  renderLegacySequence([quote.flightBack, ...(quote.flightBackSegments ?? [])], "volta");
  if (quote.showValues) { card(15, y, 180, 20); text("Valor do orçamento", 22, y + 8, 8, muted); text(money(quote.cashPrice), 22, y + 15, 13, [5, 135, 83], "bold"); text(`${quote.installments}  ${quote.paymentOption}`, 90, y + 13, 8, dark); y += 27; }
  const renderLegacyExtra = (title: string, content: string) => {
    if (!content.trim()) return;
    if (y > 245) { pdf.addPage(); pdf.setFillColor(248, 250, 252); pdf.rect(0, 0, 210, 297, "F"); y = 18; }
    text(title, 15, y, 11, dark, "bold"); y += 6;
    const lines = pdf.splitTextToSize(content, 168) as string[];
    for (const noteLine of lines) {
      if (y > 282) { pdf.addPage(); pdf.setFillColor(248, 250, 252); pdf.rect(0, 0, 210, 297, "F"); y = 18; }
      text(noteLine, 21, y, 8, dark); y += 4.5;
    }
  };
  renderLegacyExtra("Cruzeiro", cruiseSummary(quote));
  renderLegacyExtra("Passeios", quote.tours.map(tourSummary).join("\n\n"));
  renderLegacyExtra("Transfer", quote.transfers.map(transferSummary).join("\n\n"));
  renderLegacyExtra("Detalhes do orçamento", quote.notes.trim());
  presentPdf(pdf, downloadName);
}

async function openQuotePdf(quote: Quote, settings: AppSettings, downloadName?: string) {
  const pdf = new jsPDF({ unit: "mm", format: [220.85, 291.2], orientation: "portrait" });
  const fonts = await loadFonts();
  pdf.addFileToVFS("QuoteInter-Regular.ttf", fonts[0]);
  pdf.addFont("QuoteInter-Regular.ttf", "QuoteInter", "normal");
  pdf.addFileToVFS("QuoteInter-SemiBold.ttf", fonts[2]);
  pdf.addFont("QuoteInter-SemiBold.ttf", "QuoteInter", "bold");
  const ink = [15, 23, 42] as const;
  const muted = [82, 96, 115] as const;
  const border = [218, 218, 218] as const;
  const margin = 0.35;
  const contentWidth = 204.75;
  const text = (value: string, x: number, y: number, size = 8, color: readonly [number, number, number] = ink, style: "normal" | "bold" = "normal", options: Record<string, unknown> = {}) => {
    pdf.setFont("QuoteInter", style); pdf.setFontSize(size); pdf.setTextColor(...color); pdf.text(value, x, y, options);
  };
  const center = (value: string, x: number, y: number, size = 8, color: readonly [number, number, number] = ink, style: "normal" | "bold" = "normal", maxWidth?: number) => {
    text(value, x, y, size, color, style, { align: "center", maxWidth });
  };
  const card = (x: number, y: number, width: number, height: number, radius = 4) => {
    pdf.setFillColor(255, 255, 255); pdf.setDrawColor(...border); pdf.setLineWidth(0.35); pdf.roundedRect(x, y, width, height, radius, radius, "FD");
  };
  const fullDate = (value: string) => value ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" }) : "Data a confirmar";
  const dateRange = () => {
    if (!quote.startDate || !quote.endDate) return [fullDate(quote.startDate), fullDate(quote.endDate)].filter((value) => value !== "Data a confirmar").join(" — ") || "Datas a confirmar";
    const start = new Date(`${quote.startDate}T12:00:00`); const end = new Date(`${quote.endDate}T12:00:00`);
    const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear();
    return sameMonth ? `${String(start.getDate()).padStart(2, "0")} — ${fullDate(quote.endDate)}` : `${fullDate(quote.startDate)} — ${fullDate(quote.endDate)}`;
  };
  const airportCode = (value: string) => value.split("-")[0]?.trim().toUpperCase() || "---";
  const airportName = (value: string) => value.split("-").slice(1).join("-").trim() || value || "A confirmar";
  const airportCity = (value: string) => airportName(value).split(/[\/,]/)[0].trim();
  const duration = (flight: Flight, timeZones: Record<string, string> | null) => {
    const fromZone = timeZones?.[airportCode(flight.from)] || "";
    const toZone = timeZones?.[airportCode(flight.to)] || "";
    const actualMinutes = fromZone && toZone ? flightDurationMinutes({
      departureDate: flight.date,
      departureTime: flight.departTime,
      departureTimeZone: fromZone,
      arrivalDate: flight.arrivalDate,
      arrivalTime: flight.arriveTime,
      arrivalTimeZone: toZone,
    }) : null;
    if (actualMinutes !== null) return `${Math.floor(actualMinutes / 60)}h ${actualMinutes % 60}min de voo`;
    if (!/^\d{2}:\d{2}$/.test(flight.departTime) || !/^\d{2}:\d{2}$/.test(flight.arriveTime)) return "A confirmar";
    const [sh, sm] = flight.departTime.split(":").map(Number); const [eh, em] = flight.arriveTime.split(":").map(Number);
    if ([sh, sm, eh, em].some(Number.isNaN)) return "A confirmar";
    let minutes = eh * 60 + em - (sh * 60 + sm); if (minutes < 0) minutes += 1440;
    return `${Math.floor(minutes / 60)}h ${minutes % 60}min de voo`;
  };
  const page = () => { pdf.setFillColor(255, 255, 255); pdf.rect(0, 0, 220.85, 291.2, "F"); pdf.setCurrentTransformationMatrix(pdf.Matrix(1, 0, 0, 1, 7 * 72 / 25.4, 0)); };
  const svgMarkupToPng = async (svg: string, width = 480, height = 160) => {
    try {
      const objectUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      const image = new Image();
      await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = reject; image.src = objectUrl; });
      const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
      canvas.getContext("2d")?.drawImage(image, 0, 0, width, height); URL.revokeObjectURL(objectUrl);
      return canvas.toDataURL("image/png");
    } catch { return ""; }
  };
  const imageUrlToData = async (url: string) => {
    try {
      const response = await fetch(url);
      if (!response.ok) return "";
      return await trimmedPng(await response.blob());
    } catch { return ""; }
  };
  const localAirlineLogos: Record<string, string> = { DM: "/airlines/arajet.png", AD: "/airlines/azul.svg", G3: "/airlines/gol.svg", LA: "/airlines/latam.svg" };
  const airlineLogoData = async (code: string) => {
    const localUrl = localAirlineLogos[code];
    if (localUrl) {
      const localLogo = await imageUrlToData(localUrl);
      if (localLogo) return localLogo;
    }
    return imageUrlToData(`/api/airlines/logo?code=${encodeURIComponent(code)}`);
  };
  const airlineLogos = new Map<string, string>();
  const allFlights = [quote.flightOut, ...(quote.flightOutSegments ?? []), quote.flightBack, ...(quote.flightBackSegments ?? [])];
  await Promise.all(allFlights.map(async (flight) => {
    const label = displayAirlineName(flight.airline, flight.code);
    if (airlineLogos.has(label)) return;
    const code = registeredAirlineCode(flight.airline, flight.code);
    airlineLogos.set(label, code ? await airlineLogoData(code) : "");
  }));
  const timeZones = airportTimeZoneCache ?? await fetch("/airport-timezones.json")
    .then((response) => response.ok ? response.json() as Promise<Record<string, string>> : null)
    .catch(() => null);
  if (timeZones) airportTimeZoneCache = timeZones;
  const planeSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#0f172a" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 4 2 2 4 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/></svg>';
  const takeoffSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#0f172a" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 22h20"/><path d="M6.36 17.4 4 17l-2-4 1.1-.55a2 2 0 0 1 2.79.84L7 15l6.5-3.5-4-7 2-.5 6 5 2.5-1.33a2.53 2.53 0 0 1 3.34.75 2.53 2.53 0 0 1-.97 3.68L8 17.35a2 2 0 0 1-1.64.05z"/></svg>';
  const usersSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#0f172a" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 21a8 8 0 0 0-16 0"/><circle cx="10" cy="8" r="5"/><path d="M22 20c0-3.37-2-6.5-4-8"/><path d="M16 3.13a5 5 0 0 1 0 9.75"/></svg>';
  const instagramSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#475569" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="20" x="2" y="2" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/></svg>';
  const [planePng, takeoffPng, usersPng, instagramPng] = await Promise.all([
    svgMarkupToPng(planeSvg, 128, 128),
    svgMarkupToPng(takeoffSvg, 128, 128),
    svgMarkupToPng(usersSvg, 128, 128),
    svgMarkupToPng(instagramSvg, 128, 128),
  ]);

  const agencyLogo = await imageUrlToData(settings.logoDataUrl || "/emission/rm-partiu.png");
  const landingPng = await svgMarkupToPng('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#0f172a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 22h20M7 10l-4-1-1 2 3 3 14 4a2 2 0 0 0 1-4l-5-1-3-8-2-1v7z"/></svg>', 128, 128);
  const baggagePng = await svgMarkupToPng('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#0f172a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 18H6a2 2 0 0 1-2-2V7a2 2 0 0 0-2-2M17 14V4a2 2 0 0 0-2-2h-1a2 2 0 0 0-2 2v10"/><rect width="13" height="8" x="8" y="6" rx="1"/><circle cx="18" cy="20" r="2"/><circle cx="9" cy="20" r="2"/></svg>', 128, 128);
  page();
  const traveler = (quote.client.trim().split(/\s+/)[0] || "Viajante");
  const heading = `Sua próxima viagem está aqui, ${traveler}`;
  pdf.setFont("QuoteInter", "bold");
  const headingSize = Math.min(23, 23 * 195 / (pdf.setFontSize(23).getTextWidth(heading) || 1));
  pdf.setFontSize(headingSize);
  let headingX = (206.85 - pdf.getTextWidth(heading)) / 2;
  Array.from(heading).forEach((letter, index) => {
    const ratio = index / Math.max(1, heading.length - 1);
    text(letter, headingX, 7.35, headingSize, [Math.round(79 * (1 - ratio)), Math.round(70 + 32 * ratio), Math.round(229 + 26 * ratio)], "bold");
    headingX += pdf.getTextWidth(letter);
  });
  const destination = (quote.destination || "Destino a confirmar");
  pdf.setFont("QuoteInter", "normal"); pdf.setFontSize(11);
  const destinationWidth = pdf.getTextWidth(destination);
  const destinationX = (206.85 - destinationWidth - 8) / 2;
  if (planePng) pdf.addImage(planePng, "PNG", destinationX, 13.5, 4.9, 4.9);
  text(destination, destinationX + 8, 17.15, 11);
  center(dateRange(), 103.425, 23.8, 8.5, muted);

  // Soft shadow is confined to the agency panel, as in the supplied reference.
  const shadow = document.createElement("canvas"); shadow.width = 1260; shadow.height = 420;
  const shadowContext = shadow.getContext("2d");
  if (shadowContext) {
    shadowContext.shadowColor = "rgba(0,0,0,0.12)"; shadowContext.shadowBlur = 65; shadowContext.shadowOffsetY = 26;
    shadowContext.fillStyle = "white"; shadowContext.beginPath(); shadowContext.roundRect(30, 70, 1170, 200, 32); shadowContext.fill();
    pdf.addImage(shadow.toDataURL("image/png"), "PNG", -5.25, 23.1, 220.5, 73.5);
  }
  pdf.setFillColor(255,255,255); pdf.roundedRect(0.35, 35.35, contentWidth, 35, 5.6, 5.6, "F");
  if (agencyLogo) {
    pdf.saveGraphicsState(); pdf.roundedRect(3.85, 39.2, 28, 28, 5, 5, null); pdf.clip(); pdf.discardPath();
    addContainedPdfImage(pdf, agencyLogo, 3.85, 39.2, 28, 28); pdf.restoreGraphicsState();
  }
  text("Somos a", 37.1, 43.75, 8.5, muted);
  text(settings.companyName || "RM Partiu Viagens", 37.1, 49, 11.5, ink, "bold");
  pdf.setFontSize(7.8);
  const agencyAddress = pdf.splitTextToSize(settings.address || "Endereço da agência", 110) as string[];
  agencyAddress.slice(0, 2).forEach((line, index) => text(line, 37.1, 54.6 + index * 4.2, 7.8, muted));
  if (instagramPng && settings.instagram) pdf.addImage(instagramPng, "PNG", 37.1, 61.6, 3.5, 3.5);
  text(settings.instagram || "", 42.35, 64.4, 7.5, muted);
  if (settings.document) text(settings.document, 100, 64.4, 7.2, muted, "normal", { maxWidth: 48 });
  text("Você está sendo atendido por", 155.4, 44.8, 8.5, muted);
  text(settings.contactName || "Seu consultor", 155.4, 49, 10, ink, "normal", { maxWidth: 47 });
  text("Precisa de ajuda?", 155.4, 56, 8.5, muted);
  text(settings.contactPhone || "", 155.4, 60.2, 10, ink);
  text(settings.contactEmail || "", 155.4, 63.7, 7.7, ink, "normal", { maxWidth: 47 });

  const generatedOn = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "numeric", month: "long", year: "numeric" });
  text(generatedOn, 3.85, 87.5, 8.5, muted);
  text("Orçamento da sua viagem", 3.85, 91.7, 9.5, ink);
  if (quote.showValues) {
    text(money(quote.cashPrice), 201.6, 87.5, 16, ink, "bold", { align: "right" });
    const installment = installmentCalculation(quote.cashPrice, quote.installments);
    if (installment) text(`${installment.installments}x de ${money(installment.installmentValue)}`, 201.6, 94.15, 11.5, ink, "bold", { align: "right" });
  }

  let y = 112;
  if (planePng) pdf.addImage(planePng, "PNG", margin, y - 5.3, 7.7, 7.7);
  text("Voos", 11.55, y, 13, ink, "bold"); y = 117.6;
  let keepFlightSequenceTogether = false;
  const ensureSpace = (height: number) => { if (keepFlightSequenceTogether || y + height <= 287) return; pdf.addPage(); page(); y = 12; };
  const renderFlight = (flight: Flight, title: string) => {
    ensureSpace(82.25);
    const isOutbound = title.startsWith("Ida");
    card(margin, y, contentWidth, 82.25, 5);
    const logo = airlineLogos.get(displayAirlineName(flight.airline, flight.code));
    if (!logo || !addContainedPdfImage(pdf, logo, 14, y + 10.5, 28.7, 8.4)) center(displayAirlineName(flight.airline, flight.code).toUpperCase(), 28, y + 18, 12, ink, "bold", 34);
    if (takeoffPng) pdf.addImage(takeoffPng, "PNG", 65.1, y + 8.4, 5.25, 5.25);
    text("Saindo de", 73.5, y + 10.5, 7, muted);
    text(`${airportCity(flight.from)} (${airportCode(flight.from)})`, 73.5, y + 14.7, 9, ink, "normal", { maxWidth: 35 });
    if (landingPng) pdf.addImage(landingPng, "PNG", 109.55, y + 8.4, 5.25, 5.25);
    text("Com destino", 117.95, y + 10.5, 7, muted);
    text(`${airportCity(flight.to)} (${airportCode(flight.to)})`, 117.95, y + 14.7, 9, ink, "normal", { maxWidth: 35 });
    center("Classe", 176.75, y + 9.8, 7.5, muted);
    center(flight.cabinClass || "Econômica", 176.75, y + 13.3, 11.5, muted, "bold", 30);
    if (usersPng) pdf.addImage(usersPng, "PNG", 172.55, y + 17.15, 5.25, 5.25);
    text(String(flight.passengers.length), 179.2, y + 21, 10.5, muted, "bold");
    center(`em ${fullDate(flight.date || (isOutbound ? quote.startDate : quote.endDate))}`, 102.55, y + 20.3, 8.5, muted);
    pdf.setDrawColor(225, 228, 234); pdf.setLineWidth(0.25); pdf.line(7.7, y + 27.3, 198.1, y + 27.3);
    center(flight.departTime || "--:--", 44.8, y + 35.35, 11, ink, "bold");
    center(`${airportCode(flight.from)} em ${airportName(flight.from)}`, 44.8, y + 39.55, 8.5, muted, "normal", 63);
    center("Duração", 102.55, y + 35.35, 7, muted);
    center(duration(flight, timeZones), 102.55, y + 38.85, 7.5, ink, "normal", 39);
    center(flight.arriveTime || "--:--", 160.65, y + 35.35, 11, ink, "bold");
    center(`${airportCode(flight.to)} em ${airportName(flight.to)}`, 160.65, y + 39.55, 8.5, muted, "normal", 63);
    const travelDate = flight.date || (isOutbound ? quote.startDate : quote.endDate);
    const arrivalDate = flight.arrivalDate || flightArrivalDateTime({ ...flight, date: travelDate })?.toLocaleDateString("en-CA") || travelDate;
    const dateAndZone = (date: string, airport: string) => {
      const short = date ? date.slice(8, 10) + "/" + date.slice(5, 7) : "";
      const zone = timeZones?.[airportCode(airport)];
      if (!zone || !date) return short;
      try {
        const offset = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts(new Date(date + "T12:00:00Z")).find(part => part.type === "timeZoneName")?.value;
        return [short, offset].filter(Boolean).join(", ");
      } catch { return short; }
    };
    center(dateAndZone(travelDate, flight.from), 44.8, y + 42.7, 6.3, muted);
    center(dateAndZone(arrivalDate, flight.to), 160.65, y + 42.7, 6.3, muted);
    pdf.line(7.7, y + 48.65, 198.1, y + 48.65);
    text("O que está incluso?", 7.7, y + 60.55, 9.5, ink, "bold");
    if (baggagePng) pdf.addImage(baggagePng, "PNG", 57.75, y + 55.65, 7.7, 7.7);
    text(String(flight.checkedBags), 87.85, y + 62.3, 23, ink, "bold", { align: "right" });
    text(`bagagem\ndespachada (${flight.checkedBagWeight || 0}kg)`, 90.65, y + 58.45, 7.5, ink, "normal", { lineHeightFactor: 1.6 });
    text(String(flight.carryOnBags), 138.25, y + 62.3, 23, ink, "bold", { align: "right" });
    text(`bagagem\nde bordo (${flight.carryOnWeight || 0}kg)`, 141.05, y + 58.45, 7.5, ink, "normal", { lineHeightFactor: 1.6 });
    text(String(flight.backpacks), 183.75, y + 62.3, 23, ink, "bold", { align: "right" });
    text("mochila\nou bolsa", 186.55, y + 58.45, 7.5, ink, "normal", { lineHeightFactor: 1.6 });
    text(`Esta reserva ${flight.refundable ? "é" : "não é"} reembolsável`, 7.7, y + 73.85, 9.5, muted);
    y += 85.4;
  };
  const hasFlight = (flight: Flight) => Boolean(flight.code || flight.from || flight.to || flight.date);
  const outboundFlights = [quote.flightOut, ...(quote.flightOutSegments ?? [])];
  const returnFlights = [quote.flightBack, ...(quote.flightBackSegments ?? [])];
  const renderFlightSequence = (flights: Flight[], direction: "Ida" | "Volta") => {
    const visible = flights.filter(hasFlight);
    const firstFlight = flights[0];
    const startY = y;
    keepFlightSequenceTogether = visible.length === 2;
    const scale = keepFlightSequenceTogether ? Math.min(1, (287 - startY) / (82.25 * 2 + 3.15 + 9)) : 1;
    if (keepFlightSequenceTogether) {
      pdf.saveGraphicsState();
      pdf.setCurrentTransformationMatrix(pdf.Matrix(scale, 0, 0, scale,
        (margin + contentWidth / 2) * (1 - scale) * 72 / 25.4,
        (291.2 - startY) * (1 - scale) * 72 / 25.4));
    }
    visible.forEach((flight, index) => {
      if (index) {
        ensureSpace(12);
        center(layoverLabel(visible[index - 1], flight), 105, y + 2, 5.8, muted, "bold");
        y += 9;
      }
      renderFlight(flight === firstFlight ? syncPassengerBaggage(flight) : inheritFlightBaggage(flight, firstFlight), index ? `${direction} · trecho ${index + 1}` : direction);
    });
    if (keepFlightSequenceTogether) {
      pdf.restoreGraphicsState();
      y = startY + (y - startY) * scale;
      keepFlightSequenceTogether = false;
    }
  };
  renderFlightSequence(outboundFlights, "Ida");
  if (outboundFlights.some(hasFlight) && returnFlights.some(hasFlight)
    && (outboundFlights.filter(hasFlight).length > 1 || returnFlights.filter(hasFlight).length > 1)) {
    pdf.addPage(); page();
    if (planePng) pdf.addImage(planePng, "PNG", margin, 7, 7.7, 7.7);
    text("Voos de volta", 11.55, 12.3, 13, ink, "bold");
    y = 18;
  }
  renderFlightSequence(returnFlights, "Volta");
  if (![...outboundFlights, ...returnFlights].some(hasFlight)) { openQuotePdfLegacy(quote, settings, downloadName); return; }

  const renderExtraSection = (title: string, blocks: string[]) => {
    if (!blocks.length) return;
    ensureSpace(35);
    text("i", margin + 2.5, y + 1, 8, ink, "bold", { align: "center" }); pdf.setDrawColor(...ink); pdf.circle(margin + 2.5, y - 1.5, 3.3);
    text(title, margin + 10, y, 10, ink, "bold"); y += 6;
    const wrapped: string[] = [];
    blocks.forEach((block, index) => { if (index) wrapped.push(""); block.split("\n").forEach((lineValue) => wrapped.push(...(pdf.splitTextToSize(lineValue, 180) as string[]))); });
    for (let offset = 0; offset < wrapped.length;) {
      const count = Math.max(1, Math.floor((287 - y - 12) / 4.4));
      const lines = wrapped.slice(offset, offset + count);
      const boxHeight = Math.max(20, 12 + lines.length * 4.4);
      card(margin, y, contentWidth, boxHeight, 4);
      lines.forEach((lineValue, index) => text(lineValue, margin + 7, y + 9 + index * 4.4, lineValue.startsWith("Passeio ") ? 7.2 : 6.5, ink, lineValue.startsWith("Passeio ") ? "bold" : "normal"));
      y += boxHeight + 8;
      offset += lines.length;
      if (offset < wrapped.length) { pdf.addPage(); page(); y = 12; }
    }
  };
  if (cruiseSummary(quote)) renderExtraSection("Cruzeiro", [cruiseSummary(quote)]);
  renderExtraSection("Passeios", quote.tours.map((tour, index) => `Passeio ${index + 1}\n${tourSummary(tour)}`));
  renderExtraSection("Transfer", quote.transfers.map((transfer, index) => `Transfer ${index + 1}\n${transferSummary(transfer)}`));
  if (quote.notes.trim()) renderExtraSection("Detalhes do orçamento", [quote.notes.trim()]);

  presentPdf(pdf, downloadName);
}

function openIssuePdfLegacy(issue: Quote, settings: AppSettings, downloadName?: string) {
  const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  const companyLogo = settings.logoDataUrl;
  const ink = [14, 25, 46] as const;
  const muted = [91, 107, 132] as const;
  const blue = [23, 91, 211] as const;
  const paleBlue = [243, 247, 255] as const;
  const border = [211, 220, 233] as const;
  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 14;
  const date = (value: string) => value
    ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" })
    : "Data a confirmar";
  const shortAirport = (value: string) => value.split("-")[0]?.trim() || value || "---";
  const text = (value: string, x: number, y: number, size = 8, color: readonly [number, number, number] = ink, style: "normal" | "bold" = "normal", options: Record<string, unknown> = {}) => {
    pdf.setFont("helvetica", style);
    pdf.setFontSize(size);
    pdf.setTextColor(...color);
    pdf.text(value, x, y, options);
  };
  const line = (x1: number, y1: number, x2: number, y2: number, color: readonly [number, number, number] = border) => {
    pdf.setDrawColor(...color);
    pdf.line(x1, y1, x2, y2);
  };
  const pageBackground = () => {
    pdf.setFillColor(255, 255, 255);
    pdf.rect(0, 0, pageWidth, pageHeight, "F");
  };
  const header = () => {
    pageBackground();
    if (issue.issue.showLogo && companyLogo) {
      try {
        pdf.addImage(companyLogo, margin, 12, 20, 20, undefined, "FAST");
      } catch {
        pdf.setFillColor(245, 126, 36);
        pdf.roundedRect(margin, 12, 20, 20, 3, 3, "F");
        text("RM", margin + 10, 25, 10, [255, 255, 255], "bold", { align: "center" });
      }
    } else {
      pdf.setFillColor(245, 126, 36);
      pdf.roundedRect(margin, 12, 20, 20, 3, 3, "F");
      text("RM", margin + 10, 25, 10, [255, 255, 255], "bold", { align: "center" });
    }
    text(settings.companyName || "RM Partiu Viagens", 38, 19, 9, ink, "bold");
    text(settings.contactName || "Sua agência de viagens", 38, 25, 7, muted);
    const locators = [issue.issue.locator, issue.flightBack.code ? issue.issue.ticket : ""].filter(Boolean).join("  |  ");
    text(locators ? `LOCALIZADOR: ${locators}` : "LOCALIZADOR NÃO INFORMADO", pageWidth - margin, 18, 7, ink, "bold", { align: "right" });
    text(issue.client || "Passageiro", pageWidth - margin, 24, 7, muted, "normal", { align: "right" });
    line(margin, 37, pageWidth - margin, 37);
  };
  const ensureSpace = (height: number, currentY: number) => {
    if (currentY + height <= pageHeight - 14) return currentY;
    pdf.addPage();
    header();
    return 45;
  };
  header();
  let y = 46;
  text(issue.name || `Emissão de ${issue.client}`, margin, y, 13, ink, "bold");
  text(`${issue.destination || issue.route || "Viagem"}  •  ${issue.issue.locator || "Sem localizador"}`, margin, y + 6, 7, muted);
  y += 15;

  const renderFlight = (flight: Flight, title: string, fallbackDate: string) => {
    if (!flight.code && !flight.from && !flight.to && !flight.date && !fallbackDate) return;
    const passengers = flight.passengers.length ? flight.passengers : [{ id: "empty", name: issue.client, surname: "", ticket: issue.issue.ticket, checkedBags: flight.checkedBags, carryOnBags: flight.carryOnBags, backpacks: flight.backpacks }];
    const blockHeight = 55 + passengers.length * 17;
    y = ensureSpace(blockHeight, y);
    text(title, margin, y, 10, ink, "bold");
    text(`${date(flight.date || fallbackDate)}  •  ${passengers.length} passageiro${passengers.length === 1 ? "" : "s"}`, pageWidth - margin, y, 7, muted, "normal", { align: "right" });
    y += 5;
    pdf.setFillColor(255, 255, 255);
    pdf.setDrawColor(...border);
    pdf.roundedRect(margin, y, pageWidth - margin * 2, 31, 3, 3, "FD");
    pdf.setFillColor(...paleBlue);
    pdf.roundedRect(margin + 4, y + 4, 40, 23, 2, 2, "F");
    text((flight.airline || issue.issue.provider || "AÉREA").toUpperCase(), margin + 24, y + 12, 9, blue, "bold", { align: "center", maxWidth: 35 });
    if (flight.code) text(flight.code, margin + 24, y + 20, 7, ink, "bold", { align: "center" });
    text(flight.departTime || "--:--", margin + 54, y + 10, 11, ink, "bold");
    text(shortAirport(flight.from), margin + 54, y + 17, 7, ink, "bold");
    text(flight.from || "Origem a confirmar", margin + 54, y + 23, 5.8, muted, "normal", { maxWidth: 42 });
    line(margin + 97, y + 15, margin + 125, y + 15, blue);
    pdf.setFillColor(...blue);
    pdf.circle(margin + 111, y + 15, 1.4, "F");
    text(flight.arriveTime || "--:--", pageWidth - margin - 6, y + 10, 11, ink, "bold", { align: "right" });
    text(shortAirport(flight.to), pageWidth - margin - 6, y + 17, 7, ink, "bold", { align: "right" });
    text(flight.to || "Destino a confirmar", pageWidth - margin - 6, y + 23, 5.8, muted, "normal", { align: "right", maxWidth: 42 });
    y += 38;
    text("PASSAGEIROS", margin, y, 7, muted, "bold");
    y += 4;
    passengers.forEach((passenger) => {
      pdf.setFillColor(...paleBlue);
      pdf.roundedRect(margin, y, pageWidth - margin * 2, 14, 2, 2, "F");
      const passengerName = `${passenger.name || "Passageiro"} ${passenger.surname || ""}`.trim();
      text(passengerName, margin + 5, y + 5, 7.5, ink, "bold");
      text(passenger.ticket ? `E-ticket: ${passenger.ticket}` : "E-ticket não informado", margin + 5, y + 10, 6, muted);
      text(`Despachada: ${passenger.checkedBags || 0}`, margin + 92, y + 5, 6.5, blue, "bold");
      text(`Mão: ${passenger.carryOnBags || 0}`, margin + 126, y + 5, 6.5, blue, "bold");
      text(`Mochila: ${passenger.backpacks || 0}`, pageWidth - margin - 5, y + 5, 6.5, blue, "bold", { align: "right" });
      text(`Limites: ${flight.checkedBagWeight || 0} kg despachada • ${flight.carryOnWeight || 10} kg de mão`, pageWidth - margin - 5, y + 10, 5.8, muted, "normal", { align: "right" });
      y += 17;
    });
    y += 5;
  };

  if (issue.issueType === "flight") {
    const renderIssueSequence = (flights: Flight[], direction: "ida" | "volta", fallbackDate: string) => {
      const visible = flights.filter((flight) => flight.code || flight.from || flight.to || flight.date);
      visible.forEach((flight, index) => {
        if (index) {
          y = ensureSpace(12, y);
          text(layoverLabel(visible[index - 1], flight), pageWidth / 2, y, 6.5, muted, "bold", { align: "center" });
          y += 8;
        }
        renderFlight(flight, `Sua viagem de ${direction} para ${flight.to || issue.destination || "o destino"}`, fallbackDate);
      });
    };
    renderIssueSequence([issue.flightOut, ...(issue.flightOutSegments ?? [])], "ida", issue.startDate);
    renderIssueSequence([issue.flightBack, ...(issue.flightBackSegments ?? [])], "volta", issue.endDate);
  } else {
    y = ensureSpace(60, y);
    text(issue.issueType === "car" ? "Reserva de carro" : "Reserva de hospedagem", margin, y, 11, ink, "bold");
    y += 7;
    pdf.setFillColor(...paleBlue);
    pdf.roundedRect(margin, y, pageWidth - margin * 2, 35, 3, 3, "F");
    if (issue.issueType === "car") {
      text(issue.car.models || "Modelo a confirmar", margin + 6, y + 9, 9, ink, "bold");
      text(`Retirada: ${date(issue.car.pickupDate)} às ${issue.car.pickupTime || "--:--"}`, margin + 6, y + 17, 7, muted);
      text(`Devolução: ${date(issue.car.returnDate)} às ${issue.car.returnTime || "--:--"}`, margin + 6, y + 24, 7, muted);
      text(issue.car.pickupAddress || "Local de retirada a confirmar", margin + 6, y + 31, 6.5, muted);
    } else {
      text(issue.hotel.name || "Hospedagem a confirmar", margin + 6, y + 9, 9, ink, "bold");
      text(`Check-in: ${date(issue.hotel.checkin)} • Check-out: ${date(issue.hotel.checkout)}`, margin + 6, y + 18, 7, muted);
      text(issue.hotel.address || "Endereço a confirmar", margin + 6, y + 27, 7, muted);
    }
  }
  line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);
  text(`${settings.companyName || "RM Partiu Viagens"} • ${settings.contactPhone || settings.contactEmail || ""}`, pageWidth / 2, pageHeight - 7, 6, muted, "normal", { align: "center" });
  presentPdf(pdf, downloadName);
}

async function openCarIssuePdf(issue: Quote, settings: AppSettings, downloadName?: string) {
  const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  const ink = [12, 23, 43] as const;
  const muted = [78, 91, 111] as const;
  const border = [210, 215, 222] as const;
  const text = (value: string, x: number, y: number, size = 8, color: readonly [number, number, number] = ink, style: "normal" | "bold" = "normal", options: Record<string, unknown> = {}) => {
    pdf.setFont("helvetica", style); pdf.setFontSize(size); pdf.setTextColor(...color); pdf.text(value, x, y, options);
  };
  const date = (value: string) => value ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR") : "A confirmar";
  const shortDate = (value: string) => value ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric" }) : "A confirmar";
  const periodLabel = (() => {
    if (!issue.car.pickupDate || !issue.car.returnDate) return `${shortDate(issue.car.pickupDate)} – ${shortDate(issue.car.returnDate)}`;
    const start = new Date(`${issue.car.pickupDate}T12:00:00`);
    const end = new Date(`${issue.car.returnDate}T12:00:00`);
    if (start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()) return `${start.getDate()} — ${end.getDate()} de ${end.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}`;
    return `${shortDate(issue.car.pickupDate)} – ${shortDate(issue.car.returnDate)}`;
  })();
  const days = issue.car.pickupDate && issue.car.returnDate ? Math.max(1, Math.ceil((new Date(`${issue.car.returnDate}T12:00:00`).getTime() - new Date(`${issue.car.pickupDate}T12:00:00`).getTime()) / 86400000)) : 0;
  const carIcon = (x: number, y: number) => { pdf.setDrawColor(...ink); pdf.setLineWidth(0.7); pdf.roundedRect(x, y + 2, 9, 4, 1, 1); pdf.line(x + 2, y + 2, x + 3.5, y); pdf.line(x + 3.5, y, x + 7, y); pdf.line(x + 7, y, x + 8, y + 2); pdf.circle(x + 2, y + 7, 1); pdf.circle(x + 7, y + 7, 1); };
  const pinIcon = (x: number, y: number) => { pdf.setDrawColor(...ink); pdf.setLineWidth(0.55); pdf.circle(x, y, 2); pdf.circle(x, y, 0.65); pdf.line(x - 1.4, y + 1.4, x, y + 3.4); pdf.line(x, y + 3.4, x + 1.4, y + 1.4); };
  const featureIcon = (x: number, y: number, index: number) => { pdf.setDrawColor(...ink); pdf.setLineWidth(0.45); if (index % 3 === 0) { pdf.circle(x, y, 2); pdf.line(x - 2.8, y, x + 2.8, y); pdf.line(x, y - 2.8, x, y + 2.8); } else if (index % 3 === 1) { pdf.roundedRect(x - 2, y - 2, 4, 4, 0.6, 0.6); } else { pdf.circle(x - 1.2, y - 1, 0.8); pdf.circle(x + 1.2, y - 1, 0.8); pdf.line(x - 2.5, y + 2, x - 2, y); pdf.line(x - 2, y, x + 2, y); pdf.line(x + 2, y, x + 2.5, y + 2); } };
  pdf.setFillColor(255, 255, 255); pdf.rect(0, 0, 297, 210, "F");
  let logoRendered = false;
  if (issue.issue.showLogo && settings.logoDataUrl) {
    try { pdf.addImage(settings.logoDataUrl, 10, 10, 36, 36, undefined, "FAST"); logoRendered = true; } catch { logoRendered = false; }
  }
  if (!logoRendered) { pdf.setFillColor(255, 105, 0); pdf.roundedRect(10, 10, 36, 36, 5, 5, "F"); text("RM", 28, 30, 16, [255, 255, 255], "bold", { align: "center" }); text("VIAGENS", 28, 39, 5, [255, 255, 255], "bold", { align: "center" }); }
  const qrValue = issue.qrContent || issue.issue.locatorLink || issue.issue.locator;
  const qrImage = qrValue ? await QRCode.toDataURL(qrValue, { margin: 0, width: 320, errorCorrectionLevel: "M" }) : "";
  text("Seu localizador é", 245, 21, 7, muted, "normal", { align: "right" });
  text(issue.issue.locator || "NÃO INFORMADO", 245, 29, 11, ink, "bold", { align: "right" });
  text("Clique ou escaneie o QR Code", 245, 36, 5.8, muted, "normal", { align: "right" });
  if (qrImage) pdf.addImage(qrImage, "PNG", 252, 15, 24, 24, undefined, "FAST");
  else { pdf.setDrawColor(...border); pdf.rect(252, 15, 24, 24); text("QR", 264, 29, 9, muted, "bold", { align: "center" }); }

  carIcon(10, 58); text("Carros", 24, 66, 14, ink, "bold");
  pdf.setDrawColor(...border); pdf.setFillColor(255, 255, 255); pdf.roundedRect(10, 73, 267, 109, 7, 7, "FD");
  pdf.setFillColor(...ink); pdf.roundedRect(19, 82, 62, 10, 5, 5, "F"); text(periodLabel, 50, 88.7, 7, [255, 255, 255], "normal", { align: "center" });
  pdf.roundedRect(86, 82, 29, 10, 5, 5, "F"); text(days ? `${days} diária${days === 1 ? "" : "s"}` : "Diárias", 100.5, 88.7, 7, [255, 255, 255], "normal", { align: "center" });
  pinIcon(21, 101); text("Retirada", 26, 103, 9, ink, "bold"); pinIcon(147, 101); text("Devolução", 152, 103, 9, ink, "bold");
  text(`${date(issue.car.pickupDate)} • ${issue.car.pickupTime || "--:--"}`, 19, 112, 7.5, ink);
  text(`${date(issue.car.returnDate)} • ${issue.car.returnTime || "--:--"}`, 145, 112, 7.5, ink);
  const pickupLines = pdf.splitTextToSize(issue.car.pickupAddress || "Local de retirada a confirmar", 112) as string[];
  const returnLines = pdf.splitTextToSize(issue.car.returnAddress || issue.car.pickupAddress || "Local de devolução a confirmar", 112) as string[];
  pickupLines.slice(0, 2).forEach((line, index) => text(line, 19, 119 + index * 5, 7, ink));
  returnLines.slice(0, 2).forEach((line, index) => text(line, 145, 119 + index * 5, 7, ink));
  carIcon(19, 133); text("Modelos", 31, 141, 9, ink, "bold"); text(issue.car.models || "Modelo a confirmar", 19, 150, 8.2, muted);
  const features = [
    issue.car.airConditioning && "Ar condicionado", issue.car.airbag && "Air Bag", `${issue.car.passengers || 0} lugares`, `${issue.car.doors || 0} portas`,
    issue.car.powerSteering && "Direção elétrica", issue.car.electricLocks && "Trava elétrica", issue.car.automatic && "Transmissão automática", issue.car.abs && "Freio ABS", issue.car.electricWindows && "Vidros elétricos",
  ].filter(Boolean) as string[];
  features.forEach((feature, index) => { const x = 21 + (index % 5) * 49; const y = 161 + Math.floor(index / 5) * 11; featureIcon(x, y - 1.5, index); text(feature, x + 6, y, 7.6, ink); });
  text(`Esta reserva ${issue.car.refundable ? "é" : "não é"} reembolsável`, 19, 178, 8, muted);
  presentPdf(pdf, downloadName);
}

async function openHotelIssuePdf(issue: Quote, settings: AppSettings, downloadName?: string) {
  const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  const ink = [12, 23, 43] as const;
  const muted = [78, 91, 111] as const;
  const border = [210, 215, 222] as const;
  const pageWidth = 210;
  const margin = 6;
  const contentWidth = pageWidth - margin * 2;
  const text = (value: string, x: number, y: number, size = 8, color: readonly [number, number, number] = ink, style: "normal" | "bold" = "normal", options: Record<string, unknown> = {}) => {
    pdf.setFont("helvetica", style); pdf.setFontSize(size); pdf.setTextColor(...color); pdf.text(value, x, y, options);
  };
  const date = (value: string) => value ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR") : "A confirmar";
  const longDate = (value: string) => value ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric" }) : "Data a confirmar";
  const periodLabel = (hotel: HotelReservation) => {
    if (!hotel.checkin || !hotel.checkout) return `${longDate(hotel.checkin)} — ${longDate(hotel.checkout)}`;
    const start = new Date(`${hotel.checkin}T12:00:00`);
    const end = new Date(`${hotel.checkout}T12:00:00`);
    if (start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()) {
      return `${start.getDate()} — ${end.getDate()} de ${end.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}`;
    }
    return `${longDate(hotel.checkin)} — ${longDate(hotel.checkout)}`;
  };
  const nights = (hotel: HotelReservation) => hotel.checkin && hotel.checkout
    ? Math.max(1, Math.ceil((new Date(`${hotel.checkout}T12:00:00`).getTime() - new Date(`${hotel.checkin}T12:00:00`).getTime()) / 86400000))
    : 0;
  const imageData = async (name: string) => {
    try {
      const response = await fetch(`/api/places/photo?name=${encodeURIComponent(name)}`, { cache: "no-store" });
      if (!response.ok) return "";
      const blob = await response.blob();
      return await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
        reader.onerror = () => resolve("");
        reader.readAsDataURL(blob);
      });
    } catch { return ""; }
  };
  const hotelPhotos = async (hotel: HotelReservation) => {
    let names = hotel.photoNames ?? [];
    if (!names.length && hotel.name) {
      try {
        const response = await fetch("/api/places/search", { method: "POST", cache: "no-store", headers: JSON_MUTATION_HEADERS, body: JSON.stringify({ query: `${hotel.name} ${hotel.address}`.trim() }) });
        const data = await response.json() as { places?: Array<{ photoNames?: string[] }> };
        names = data.places?.[0]?.photoNames ?? [];
      } catch { names = []; }
    }
    return (await Promise.all(names.slice(0, 4).map(imageData))).filter(Boolean);
  };
  const bedIcon = (x: number, y: number, scale = 1) => {
    pdf.setDrawColor(...ink); pdf.setLineWidth(0.65 * scale);
    pdf.line(x, y, x, y + 5 * scale); pdf.line(x + 9 * scale, y + 2 * scale, x + 9 * scale, y + 5 * scale);
    pdf.line(x, y + 3 * scale, x + 9 * scale, y + 3 * scale); pdf.line(x, y + 5 * scale, x + 9 * scale, y + 5 * scale);
    pdf.line(x + 1.4 * scale, y + 1.2 * scale, x + 3.4 * scale, y + 1.2 * scale); pdf.line(x + 1.4 * scale, y + 1.2 * scale, x + 1.4 * scale, y + 3 * scale);
  };
  const hotelIcon = (x: number, y: number) => {
    pdf.setDrawColor(...ink); pdf.setLineWidth(0.55);
    pdf.roundedRect(x, y + 2, 7, 5, 0.7, 0.7); pdf.line(x, y + 4, x + 7, y + 4);
    pdf.line(x + 1.5, y + 2, x + 1.5, y); pdf.line(x + 1.5, y, x + 5.5, y); pdf.line(x + 5.5, y, x + 5.5, y + 2);
    pdf.line(x + 1.2, y + 7, x + 1.2, y + 8); pdf.line(x + 5.8, y + 7, x + 5.8, y + 8);
  };
  const roomIcon = (x: number, y: number) => {
    pdf.setDrawColor(...ink); pdf.setLineWidth(0.45);
    pdf.line(x, y + 5, x + 2.2, y); pdf.line(x + 2.2, y, x + 4.4, y + 5);
    pdf.line(x + 0.8, y + 3.2, x + 3.6, y + 3.2); pdf.line(x + 2.2, y + 1.4, x + 2.2, y + 4.5);
  };
  const arrowIcon = (x: number, y: number, outbound = false) => {
    pdf.setDrawColor(...ink); pdf.setLineWidth(0.45);
    pdf.line(x, y, x + 4, y); pdf.line(x + 4, y, x + 4, y - 3);
    if (outbound) { pdf.line(x, y, x + 1.3, y - 1.3); pdf.line(x, y, x + 1.3, y + 1.3); }
    else { pdf.line(x + 4, y - 3, x + 2.7, y - 1.7); pdf.line(x + 4, y - 3, x + 5.3, y - 1.7); }
  };
  const header = () => {
    pdf.setFillColor(255, 255, 255); pdf.rect(0, 0, 210, 297, "F");
    let logoRendered = false;
    if (issue.issue.showLogo && settings.logoDataUrl) {
      try { pdf.addImage(settings.logoDataUrl, margin, 11, 27, 27, undefined, "FAST"); logoRendered = true; } catch { logoRendered = false; }
    }
    if (!logoRendered) {
      pdf.setFillColor(255, 105, 0); pdf.roundedRect(margin, 11, 27, 27, 4, 4, "F");
      text("RM", margin + 13.5, 25, 13, [255, 255, 255], "bold", { align: "center" });
      text("VIAGENS", margin + 13.5, 32, 4.5, [255, 255, 255], "bold", { align: "center" });
    }
    text("Seu localizador é", pageWidth - margin, 22, 5.2, muted, "normal", { align: "right" });
    text(issue.issue.locator || "NÃO INFORMADO", pageWidth - margin, 29, 10.5, ink, "bold", { align: "right" });
  };
  const pill = (label: string, x: number, y: number, width: number) => {
    pdf.setFillColor(...ink); pdf.roundedRect(x, y, width, 7, 3.5, 3.5, "F");
    text(label, x + width / 2, y + 4.8, 5.5, [255, 255, 255], "normal", { align: "center" });
  };
  const hotels = [issue.hotel, ...(issue.hotelOptions ?? [])].filter((hotel, index) => index === 0 || hotel.name || hotel.address || hotel.checkin || hotel.checkout);
  header();
  let y = 54;
  for (const [index, hotel] of hotels.entries()) {
    const photos = await hotelPhotos(hotel);
    const cardHeight = photos.length ? 142 : 102;
    if (y + cardHeight + 14 > 289) { pdf.addPage(); header(); y = 54; }
    bedIcon(margin, y - 4, 0.75); text(index ? `Hotel ${index + 1}` : "Hotel", margin + 10, y, 10, ink, "bold");
    y += 6;
    pdf.setDrawColor(...border); pdf.setLineWidth(0.35); pdf.roundedRect(margin, y, contentWidth, cardHeight, 5, 5, "S");
    const count = nights(hotel);
    const periodWidth = Math.min(58, Math.max(44, periodLabel(hotel).length * 2.35));
    pill(periodLabel(hotel), margin + 7, y + 7, periodWidth);
    pill(count ? `${count} diária${count === 1 ? "" : "s"}` : "Diárias", margin + 10 + periodWidth, y + 7, 24);
    pill(`${hotel.guests || 0} hóspede${hotel.guests === 1 ? "" : "s"}`, margin + 37 + periodWidth, y + 7, 27);

    hotelIcon(margin + 7, y + 20);
    text((hotel.name || "Hospedagem a confirmar").toUpperCase(), margin + 7, y + 33, 8.5, ink, "bold");
    const addressLines = pdf.splitTextToSize(hotel.address || "Endereço a confirmar", contentWidth - 14) as string[];
    addressLines.slice(0, 2).forEach((line, lineIndex) => text(line, margin + 7, y + 38 + lineIndex * 3.8, 4.8, muted));
    pdf.setDrawColor(225, 228, 234); pdf.line(margin + 7, y + 48, pageWidth - margin - 7, y + 48);

    roomIcon(margin + 8, y + 55); text("Quarto", margin + 14, y + 58, 7, ink, "bold");
    if (hotel.breakfast) text("com café da manhã incluso", margin + 29, y + 58, 5.5, muted);
    text(String(hotel.rooms || 0), margin + 7, y + 66, 7, ink);
    pdf.line(margin + 7, y + 71, pageWidth - margin - 7, y + 71);

    arrowIcon(margin + 8, y + 80, true); text("Check-in", margin + 14, y + 80, 7, ink, "bold");
    text(hotel.checkinTime || "--:--", margin + 7, y + 88, 7.5, ink, "bold"); text(date(hotel.checkin), margin + 7, y + 92, 5.5, ink);
    const checkoutX = margin + contentWidth / 2;
    arrowIcon(checkoutX + 1, y + 80); text("Check-out", checkoutX + 7, y + 80, 7, ink, "bold");
    text(hotel.checkoutTime || "--:--", checkoutX, y + 88, 7.5, ink, "bold"); text(date(hotel.checkout), checkoutX, y + 92, 5.5, ink);
    text(`Esta reserva ${hotel.refundable ? "é" : "não é"} reembolsável`, margin + 7, y + 99, 6.5, muted);
    if (photos.length) {
      const gap = 2;
      const galleryWidth = contentWidth - 14;
      const photoWidth = (galleryWidth - gap * (photos.length - 1)) / photos.length;
      photos.forEach((photo, photoIndex) => {
        try { pdf.addImage(photo, margin + 7 + photoIndex * (photoWidth + gap), y + 104, photoWidth, 31, undefined, "FAST"); } catch { /* mantém o PDF mesmo se uma foto falhar */ }
      });
    }
    y += cardHeight + 14;
  }

  presentPdf(pdf, downloadName);
}

async function openIssuePdf(issue: Quote, settings: AppSettings, downloadName?: string) {
  if (issue.issueType === "car") { await openCarIssuePdf(issue, settings, downloadName); return; }
  if (issue.issueType === "hotel") { await openHotelIssuePdf(issue, settings, downloadName); return; }
  if (issue.issueType !== "flight") { openIssuePdfLegacy(issue, settings, downloadName); return; }
  try {
    presentPdf(await createEmissionPdf(issue, settings), downloadName);
  } catch (error) {
    window.alert(error instanceof Error ? error.message : "N?o foi poss?vel gerar o PDF. Tente novamente.");
  }
}

export function RMApp() {
  const [view, setView] = useState<ViewKey>("dashboard");
  const [menuOpen, setMenuOpen] = useState(false);
  const [data, setData] = useState<CRMData>({
    quotes: [],
    clients: [],
    suppliers: [],
    events: [],
    settings: defaultData().settings,
  });
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState<Quote | null>(null);
  const [quoteTab, setQuoteTab] = useState<QuoteTab>("trip");
  const [toast, setToast] = useState("");
  const [issueClientFilter, setIssueClientFilter] = useState("");
  const [lightTheme, setLightTheme] = useState(false);
  const [sharedQuote, setSharedQuote] = useState<SharedQuote | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [authVersion, setAuthVersion] = useState(0);
  const [remoteEnabled, setRemoteEnabled] = useState(false);
  const [remoteError, setRemoteError] = useState("");
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncedData = useRef("");
  const stateVersion = useRef("");

  useEffect(() => {
    const sharedId = new URLSearchParams(window.location.search).get("share");
    if (sharedId) {
      let active = true;
      const loadSharedQuote = () => void fetch(`/api/shared-quotes/${encodeURIComponent(sharedId)}`, { cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) throw new Error("Orçamento compartilhado indisponível.");
          return response.json() as Promise<SharedQuote>;
        })
        .then((payload) => { if (active) { setSharedQuote({ ...payload, quote: withCruise(payload.quote) }); setRemoteError(""); } })
        .catch(() => { if (active) setRemoteError("Não foi possível abrir este orçamento compartilhado."); })
        .finally(() => { if (active) setReady(true); });
      loadSharedQuote();
      const refreshTimer = window.setInterval(loadSharedQuote, 30_000);
      window.addEventListener("focus", loadSharedQuote);
      return () => {
        active = false;
        window.clearInterval(refreshTimer);
        window.removeEventListener("focus", loadSharedQuote);
      };
    }
    let active = true;
    void (async () => {
      try {
        const response = await fetch("/api/crm-state", { cache: "no-store" });
        if (!active) return;
        if (response.status === 401) {
          setAuthRequired(true);
          setReady(true);
          return;
        }
        if (!response.ok) throw new Error("Banco de dados indisponível.");
        const payload = await response.json() as { data: Partial<CRMData> | null; user: CurrentUser; updatedAt?: string };
        stateVersion.current = payload.updatedAt || "";
        if (payload.data) {
          const normalized = normalizeData(payload.data, isManagerRole(payload.user.role));
          syncedData.current = JSON.stringify(normalized);
          setData(normalized);
        }
        else {
          const localData = readData();
          const initialSave = await putCrmState(JSON.stringify(localData));
          if (!initialSave.ok) throw new Error("Não foi possível importar os dados locais.");
          const saved = await initialSave.json() as { updatedAt?: string };
          stateVersion.current = saved.updatedAt || "";
          const normalized = normalizeData(localData);
          syncedData.current = JSON.stringify(normalized);
          setData(normalized);
        }
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(LEGACY_STORAGE_KEY);
        setCurrentUser(payload.user);
        setAuthRequired(false);
        setRemoteEnabled(true);
        setRemoteError("");
      } catch (error) {
        if (active) setRemoteError(error instanceof Error ? error.message : "Falha de sincronização.");
      } finally {
        if (active) setReady(true);
      }
    })();
    return () => { active = false; };
  }, [authVersion]);
  useEffect(() => {
    if (!ready) return;
    if (!remoteEnabled) return;
    const serialized = JSON.stringify(data);
    if (serialized === syncedData.current) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void putCrmState(serialized, { ...(currentUser && isManagerRole(currentUser.role) && stateVersion.current ? { "If-Match": stateVersion.current } : {}) }).then(async (response) => {
        if (response.status === 401) { setAuthRequired(true); throw new Error("Sessão encerrada."); }
        if (response.status === 409) throw new Error("Dados alterados por outra pessoa. Recarregue a página antes de salvar novamente.");
        if (!response.ok) throw new Error("Falha ao salvar no banco.");
        const result = await response.json() as { updatedAt?: string };
        stateVersion.current = result.updatedAt || stateVersion.current;
        syncedData.current = serialized;
        setRemoteError("");
      }).catch((cause) => setRemoteError(cause instanceof Error ? cause.message : "Falha ao salvar no banco."));
    }, 700);
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current); };
  }, [data, ready, remoteEnabled, currentUser?.role]);

  const totals = useMemo(() => {
    const issued = data.quotes.filter(
      (q) =>
        q.isIssue &&
        !q.isDemo &&
        q.status !== "cancelado",
    );
    const sales = issued.reduce((sum, q) => sum + q.cashPrice, 0);
    const costs = issued.reduce((sum, q) => sum + issueCost(q), 0);
    return {
      sales,
      profit: sales - costs,
      costs,
      quotes: data.quotes.length,
      issues: issued.length,
    };
  }, [data.quotes]);

  function flash(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2600);
  }
  async function saveQuote(next: Quote): Promise<void> {
    const savedQuote = { ...next, createdAt: next.createdAt || new Date().toISOString() };
    let updated = {
      ...data,
      quotes: data.quotes.some((q) => q.id === savedQuote.id)
        ? data.quotes.map((q) => (q.id === savedQuote.id ? savedQuote : q))
        : [savedQuote, ...data.quotes],
    };
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (remoteEnabled) {
      let response = await putCrmState(JSON.stringify(updated), { ...(currentUser && isManagerRole(currentUser.role) && stateVersion.current ? { "If-Match": stateVersion.current } : {}) });
      let result = await response.json().catch(() => ({})) as { updatedAt?: string; error?: string };
      if (response.status === 409) {
        const refresh = await fetch("/api/crm-state", { cache: "no-store" });
        const latestState = await refresh.json().catch(() => ({})) as { data?: Partial<CRMData> | null; updatedAt?: string; error?: string };
        if (!refresh.ok || !latestState.data) throw new Error(latestState.error || "Conflito ao salvar. Recarregue a página e tente novamente.");
        const latest = normalizeData(latestState.data, Boolean(currentUser && isManagerRole(currentUser.role)));
        stateVersion.current = latestState.updatedAt || "";
        updated = {
          ...latest,
          quotes: latest.quotes.some((q) => q.id === savedQuote.id)
            ? latest.quotes.map((q) => (q.id === savedQuote.id ? savedQuote : q))
            : [savedQuote, ...latest.quotes],
        };
        response = await putCrmState(JSON.stringify(updated), { ...(currentUser && isManagerRole(currentUser.role) && stateVersion.current ? { "If-Match": stateVersion.current } : {}) });
        result = await response.json().catch(() => ({})) as { updatedAt?: string; error?: string };
      }
      if (!response.ok) throw new Error(result.error || "Falha ao salvar o orçamento no banco.");
      stateVersion.current = result.updatedAt || stateVersion.current;
      syncedData.current = JSON.stringify(updated);
      setRemoteError("");
    }
    setEditing(savedQuote);
    setData(updated);
  }
  function createQuote() {
    const quote = blankQuote();
    setEditing(quote);
    setQuoteTab("trip");
    setView("quotes");
  }
  function createIssue() {
    const quote = {
      ...blankQuote(),
      id: uid(),
      isIssue: true,
      name: "",
      status: "emitido" as Status,
    };
    return quote;
  }
  function removeQuote(id: string) {
    if (!confirm("Excluir este orçamento localmente?")) return;
    setData((cur) => ({
      ...cur,
      quotes: cur.quotes.filter((q) => q.id !== id),
    }));
    if (editing?.id === id) setEditing(null);
  }
  function exportBackup() {
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "backup-rm-partiu-crm.json";
    a.click();
    URL.revokeObjectURL(url);
  }
  function importBackup(file: File | null) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        setData(JSON.parse(String(reader.result)));
        flash("Backup importado.");
      } catch {
        flash("Arquivo inválido.");
      }
    };
    reader.readAsText(file);
  }

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST", headers: CSRF_HEADERS });
      if (!response.ok) throw new Error();
      if (saveTimer.current) clearTimeout(saveTimer.current);
      setRemoteEnabled(false);
      syncedData.current = "";
      stateVersion.current = "";
      setCurrentUser(null);
      setData({ quotes: [], clients: [], suppliers: [], events: [], settings: defaultData().settings });
      setView("dashboard");
      setMenuOpen(false);
      setAuthRequired(true);
    } catch {
      flash("Não foi possível sair. Tente novamente.");
    } finally {
      setLoggingOut(false);
    }
  }

  if (!ready)
    return <div className="min-h-screen bg-[#000918]" aria-busy="true" aria-label="Carregando aplicação" />;
  if (authRequired) return <LoginState onSuccess={() => setAuthVersion((value) => value + 1)} />;
  if (sharedQuote) return <SharedQuotePage {...sharedQuote} />;
  if (!currentUser) return <div className="grid min-h-screen place-items-center bg-[#000918] p-6 text-white"><div>{remoteError || "Carregando acesso..."}<button className="dark-mini ml-4" onClick={() => setAuthVersion((value) => value + 1)}>Tentar novamente</button></div></div>;
  return (
    <div
      className={`${lightTheme ? "theme-light" : ""} min-h-screen bg-[#000918] text-white lg:grid lg:grid-cols-[200px_1fr]`}
      suppressHydrationWarning
    >
      <aside className="hidden border-r border-[#1c3148] bg-[#0b1726] lg:flex lg:flex-col">
        <Brand />
        <Nav current={view} onChange={setView} role={currentUser.role} />
        <div className="mt-auto grid gap-1 p-3">
          {isManagerRole(currentUser.role) ? <button className="nav-secondary" onClick={() => setView("users")}>{currentUser.role === "super_admin" ? "Agências e usuários" : "Usuários"}</button> : null}
          {isManagerRole(currentUser.role) ? <button className="nav-secondary" onClick={() => setView("billing")}>Minha assinatura</button> : null}
          <button className="nav-secondary" onClick={() => setView("settings")}>
            Configurações
          </button>
          <button className="nav-secondary logout-button" onClick={logout} disabled={loggingOut}>
            <LogoutIcon />
            <span>{loggingOut ? "Saindo..." : "Sair do sistema"}</span>
          </button>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-20 border-b border-[#1c3148] bg-[#0b1726]/95 px-4 py-3 backdrop-blur lg:px-6">
          <div className="flex items-center justify-between gap-3">
            <button
              className="nav-secondary lg:hidden"
              onClick={() => setMenuOpen((o) => !o)}
            >
              Menu
            </button>
            <div className="hidden text-sm font-bold text-[#9fc8ee] lg:block">
              RM Partiu Viagens
            </div>
            <div className="flex items-center gap-2">
              <button className="icon-button" title="Novo orçamento" onClick={createQuote}>
                ✣
              </button>
              <button className="icon-button" title="Perfil" onClick={() => setView("settings")}>
                ◎
              </button>
              <button className="icon-button" title="Tema" onClick={() => setLightTheme((value) => !value)}>
                ☼
              </button>
            </div>
          </div>
          {menuOpen ? (
            <div className="mt-3 rounded-md border border-[#1c3148] bg-[#0b1726] p-2 lg:hidden">
              <Nav
                current={view}
                role={currentUser.role}
                onChange={(next) => {
                  setView(next);
                  setMenuOpen(false);
                }}
              />
              <div className="mobile-menu-footer">
                {isManagerRole(currentUser.role) ? <button className="nav-secondary" onClick={() => { setView("users"); setMenuOpen(false); }}>Usuários</button> : null}
                {isManagerRole(currentUser.role) ? <button className="nav-secondary" onClick={() => { setView("billing"); setMenuOpen(false); }}>
                  Minha assinatura
                </button> : null}
                <button className="nav-secondary" onClick={() => { setView("settings"); setMenuOpen(false); }}>
                  Configurações
                </button>
                <button className="nav-secondary logout-button" onClick={logout} disabled={loggingOut}>
                  <LogoutIcon />
                  <span>{loggingOut ? "Saindo..." : "Sair do sistema"}</span>
                </button>
              </div>
            </div>
          ) : null}
        </header>
        <main className="w-full px-4 py-5 lg:px-5">
          {toast ? (
            <div className="mb-4 rounded-md border border-[#ffc83d]/40 bg-[#271f0b] px-3 py-2 text-sm font-bold text-[#ffe49a]">
              {toast}
            </div>
          ) : null}
          {remoteError ? (
            <div className="mb-4 rounded-md border border-amber-400/40 bg-amber-950/40 px-3 py-2 text-sm text-amber-100" role="status">
              {remoteError}
            </div>
          ) : null}
          {view === "dashboard" ? (
            <Dashboard
              clients={data.clients}
              quotes={data.quotes}
              events={data.events}
              onCreate={createQuote}
              onOpenOpportunities={() => setView("opportunities")}
            />
          ) : null}
          {view === "quotes" ? (
            editing ? (
              <QuoteEditor
                quote={editing}
                quotes={data.quotes}
                settings={data.settings}
                tab={quoteTab}
                onTab={setQuoteTab}
                onBack={() => setEditing(null)}
                onSave={async (q) => {
                  try {
                    await saveQuote(q);
                  } catch (error) {
                    setRemoteError(error instanceof Error ? error.message : "Falha ao salvar o orçamento.");
                    throw error;
                  }
                }}
                onDelete={removeQuote}
              />
            ) : (
              <QuotesGrid
                quotes={data.quotes}
                settings={data.settings}
                onCreate={createQuote}
                onOpen={(q) => {
                  setEditing(q);
                  setQuoteTab("trip");
                }}
                onDelete={removeQuote}
              />
            )
          ) : null}
          {view === "issues" ? (
            <Issues
              quotes={data.quotes}
              clients={data.clients}
              suppliers={data.suppliers}
              settings={data.settings}
              onClientsChange={(clients) => setData((cur) => ({ ...cur, clients }))}
              onSuppliersChange={(suppliers) => setData((cur) => ({ ...cur, suppliers }))}
              onCreate={createIssue}
              onSave={(q) => {
                saveQuote({ ...q, isIssue: true });
              }}
              onDelete={removeQuote}
              initialSearch={issueClientFilter}
              onClearInitialSearch={() => setIssueClientFilter("")}
            />
          ) : null}
          {view === "clients" ? (
            <Clients
              clients={data.clients}
              quotes={data.quotes}
              onChange={(clients) => setData((cur) => ({ ...cur, clients }))}
              onOpenIssues={(clientName) => {
                setIssueClientFilter(clientName);
                setView("issues");
              }}
            />
          ) : null}
          {view === "opportunities" ? <HolidayOpportunities role={currentUser.role} onNotify={flash} /> : null}
          {view === "finance" && isManagerRole(currentUser.role) ? (
            <Finance totals={totals} quotes={data.quotes} />
          ) : null}
          {view === "calendar" ? (
            <Calendar
              quotes={data.quotes}
              clients={data.clients}
              events={data.events}
              onChange={(events) => setData((cur) => ({ ...cur, events }))}
            />
          ) : null}
          {view === "suppliers" ? (
            <Suppliers
              suppliers={data.suppliers}
              quotes={data.quotes}
              onChange={(suppliers) =>
                setData((cur) => ({ ...cur, suppliers }))
              }
            />
          ) : null}
          {view === "cpf-control" ? <CpfControl /> : null}
          {view === "miles-trading" ? <MilesTrading /> : null}
          {view === "tutorials" ? <Tutorials /> : null}
          {view === "billing" && isManagerRole(currentUser.role) ? <Billing /> : null}
          {view === "users" && isManagerRole(currentUser.role) ? <UsersAdmin currentUser={currentUser} onAssignment={async () => {
            if (saveTimer.current) clearTimeout(saveTimer.current);
            const response = await fetch("/api/crm-state", { cache: "no-store" });
            if (response.ok) {
              const payload = await response.json() as { data: CRMData; updatedAt?: string };
              const normalized = normalizeData(payload.data);
              syncedData.current = JSON.stringify(normalized);
              stateVersion.current = payload.updatedAt || "";
              setData(normalized);
            }
          }} /> : null}
          {view === "settings" ? (
            <Settings
              key={currentUser.id}
              settings={data.settings}
              onSave={(settings) => {
                setData((cur) => ({ ...cur, settings }));
              }}
              onExport={exportBackup}
              onImport={importBackup}
              onReset={() => {
                if (confirm("Apagar dados locais e carregar exemplos?"))
                  setData(defaultData());
              }}
              role={currentUser.role}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}

function Brand() {
  return (
    <div className="brand-header border-b border-[#1c3148] p-4">
      <div className="flex items-center gap-3">
        <div className="brand-logo" aria-hidden="true">
          <img src="/rm-travel-hub-logo.png" alt="" />
        </div>
        <strong>RM Travel Hub</strong>
      </div>
    </div>
  );
}

function LogoutIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </svg>
  );
}
const cruiseFields = {
  company: "Companhia marítima", ship: "Navio", cabin: "Cabine e categoria",
  guests: "Passageiros", departure: "Porto de embarque", arrival: "Porto de desembarque",
  embark: "Data de embarque", disembark: "Data de desembarque",
  itinerary: "Roteiro dia a dia", included: "Incluído", excluded: "Não incluído", terms: "Condições da tarifa",
};
type Cruise = Partial<Record<keyof typeof cruiseFields, string>>;
const cruiseKeys = Object.keys(cruiseFields) as (keyof Cruise)[];

// Adapt only the old ship-as-hotel template, leaving genuine pre/post stays intact.
function withCruise(quote: Quote): Quote {
  const hotel = quote.hotel;
  if (quote.cruise || quote.isIssue || !/^Cruzeiro\s/i.test(quote.destination) || hotel.address || hotel.photoNames?.length || quote.options?.length || quote.hotelOptions?.length) return quote;
  const ship = /^Navio\s+(.+?)\s+[—–-]\s+embarque\s+(.+)$/i.exec(hotel.name);
  const parts = /^Cruzeiro\s+(.+?)\s+—\s+(.+?), para (.+?) em cabine (.+?)\. (.+?) Roteiro:\s*(.+?)\. Incluso:\s*(.+?)\. Não incluso:\s*(.+?)\. (.+)$/i.exec(quote.notes);
  if (!ship || !parts || ship[1] !== parts[1] || hotel.checkin !== quote.startDate || hotel.checkout !== quote.endDate) return quote;
  if (parts[2] !== ((Date.parse(hotel.checkout) - Date.parse(hotel.checkin)) / 86400000) + " noites, " + hotel.checkin.slice(8) + " a " + hotel.checkout.split("-").reverse().join("/")) return quote;
  return { ...quote, hotel: blankQuote().hotel, notes: [parts[5], parts[9]].join("\n"),
    cruise: { ship: ship[1], departure: ship[2], guests: parts[3], cabin: parts[4],
      itinerary: parts[6].split(/\s*•\s*/).join("\n"), included: parts[7], excluded: parts[8], embark: hotel.checkin, disembark: hotel.checkout } };
}

function cruiseRows(quote: Quote) {
  const c = quote.cruise;
  if (!c) return [];
  const rows = cruiseKeys.flatMap(key => c[key]?.trim() ? [{ key: String(key), label: cruiseFields[key], value: key === "embark" || key === "disembark" ? c[key]!.split("-").reverse().join("/") : c[key]!.trim() }] : []);
  if (!rows.length) return [];
  const nights = (Date.parse(c.disembark || "") - Date.parse(c.embark || "")) / 86400000;
  if (nights > 0 && Number.isInteger(nights)) rows.push({ key: "duration", label: "Duração", value: nights + (nights === 1 ? " noite" : " noites") });
  return rows;
}

function cruiseSummary(quote: Quote) {
  return cruiseRows(quote).map(row => row.label + ": " + row.value).join("\n");
}

function CruiseForm({ quote, onChange }: { quote: Quote; onChange: (q: Quote) => void }) {
  const c = quote.cruise ?? {};
  return <Panel title="Cruzeiro">
    <p className="mb-4 text-sm">Informe as datas a bordo para calcular as noites. O preço total e o período do pacote ficam em Dados da viagem. Salve antes de compartilhar.</p>
    <div className="form-grid">
      {cruiseKeys.map(key => {
        const multiline = ["itinerary", "included", "excluded", "terms"].includes(key);
        const props = {
          className: "input", value: c[key] ?? "", maxLength: multiline ? 3000 : 240,
          onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
            onChange({ ...quote, cruise: { ...c, [key]: event.target.value } }),
        };
        return <Field key={key} label={cruiseFields[key]} className={multiline ? "trip-notes-field" : ""}>
          {multiline ? <textarea {...props} rows={key === "itinerary" ? 6 : 3} placeholder={key === "itinerary" ? "Uma escala por linha, com data, porto, chegada e saída" : ""} /> : <input {...props} type={key === "embark" || key === "disembark" ? "date" : "text"} min={key === "disembark" ? c.embark : undefined} max={key === "embark" ? c.disembark : undefined} />}
        </Field>;
      })}
    </div>
    {cruiseRows(quote).length > 0 && <button type="button" className="danger-mini" onClick={() => {
      if (window.confirm("Remover os dados do cruzeiro deste orçamento?")) onChange({ ...quote, cruise: undefined });
    }}>Remover cruzeiro</button>}
  </Panel>;
}

function SharedCruise({ quote }: { quote: Quote }) {
  const rows = cruiseRows(quote);
  if (!rows.length) return null;
  return <section className="shared-section">
    <h2>Cruzeiro{quote.cruise?.ship ? " · " + quote.cruise.ship : ""}</h2>
    <dl className="grid gap-4 sm:grid-cols-2" style={{overflowWrap:"anywhere"}}>
      {rows.filter(row => row.key !== "ship").map(row =>
        <div key={row.key} className={["itinerary","terms"].includes(row.key) ? "sm:col-span-2" : ""}>
          <dt className="mb-1 text-sm font-bold text-blue-900">{row.label}</dt>
          <dd className="shared-notes">{row.key === "itinerary" ?
            <ol className="grid gap-2">{row.value.split(/\n+/).filter(Boolean).map((line, i) =>
              <li key={i} className="border-l-4 border-orange-400 bg-slate-50 px-3 py-2">{line}</li>)}</ol> : row.value}</dd>
        </div>)}
    </dl>
  </section>;
}

function SharedQuotePage({ quote, settings }: SharedQuote) {
  const date = (value: string) => value ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" }) : "Data a confirmar";
  const installmentDialogRef = useRef<HTMLDialogElement>(null);
  const viewedRef = useRef(false);
  useEffect(() => {
    // Só orçamento público (?share=); sem nenhum dado do cliente/orçamento.
    if (viewedRef.current) return;
    if (!new URLSearchParams(window.location.search).has("share")) return;
    viewedRef.current = true;
    captureEvent("orcamento_visualizado");
  }, []);
  const [airports, setAirports] = useState<Airport[]>(airportCache ?? []);
  const [airportTimeZones, setAirportTimeZones] = useState<Record<string, string> | null>(airportTimeZoneCache);
  useEffect(() => {
    if (!outboundFlights.length && !returnFlights.length) return;
    let active = true;
    if (airportCache) setAirports(airportCache);
    else fetch("/airports.json")
      .then((response) => response.json())
      .then((items: Airport[]) => { airportCache = items; if (active) setAirports(items); })
      .catch(() => {});
    if (airportTimeZoneCache) setAirportTimeZones(airportTimeZoneCache);
    else fetch("/airport-timezones.json")
      .then((response) => response.json())
      .then((zones: Record<string, string>) => { airportTimeZoneCache = zones; if (active) setAirportTimeZones(zones); })
      .catch(() => { if (active) setAirportTimeZones({}); });
    return () => { active = false; };
  }, []);
  const allHotels = [quote.hotel, ...(quote.hotelOptions ?? [])];
  const sharedOptions = quote.options ?? [];
  const multiOptions = sharedOptions.length > 1;
  const [selectedOptionIndex, setSelectedOptionIndex] = useState(() => {
    const recommendedIndex = sharedOptions.findIndex((option) => option.recommended);
    return recommendedIndex >= 0 ? recommendedIndex : 0;
  });
  const activeOption = multiOptions ? sharedOptions[Math.min(selectedOptionIndex, sharedOptions.length - 1)] : null;
  const ownFlights = activeOption?.flightOut !== undefined;
  const effFlightOut = ownFlights && activeOption?.flightOut ? activeOption.flightOut : quote.flightOut;
  const effFlightOutSegments = ownFlights ? activeOption?.flightOutSegments ?? [] : quote.flightOutSegments ?? [];
  const effFlightBack = ownFlights ? activeOption?.flightBack ?? emptyFlight() : quote.flightBack;
  const effFlightBackSegments = ownFlights ? activeOption?.flightBackSegments ?? [] : quote.flightBackSegments ?? [];
  const effCar = activeOption?.car ?? quote.car;
  const effInsurance = activeOption?.insurance ?? quote.insurance;
  const effTours = activeOption?.tours ?? quote.tours;
  const effTransfers = activeOption?.transfers ?? quote.transfers;
  const outboundFlights = [effFlightOut, ...effFlightOutSegments].filter((flight) => flight.from || flight.to || flight.code);
  const returnFlights = [effFlightBack, ...effFlightBackSegments].filter((flight) => flight.from || flight.to || flight.code);
  const activePrice = activeOption ? activeOption.cashPrice : quote.cashPrice;
  const priceNote = activeOption?.pixNote || quote.priceNote || (/cabine dupla/i.test(quote.notes) ? "por pessoa em cabine dupla" : /valor por pessoa/i.test(quote.notes) ? "por pessoa em apartamento duplo" : "");
  const activeInstallmentText = activeOption ? activeOption.installments : quote.installments;
  const installment = installmentCalculation(activePrice, activeInstallmentText);
  const installmentChoices = installment ? Array.from({ length: installment.installments }, (_, index) => {
    const count = index + 1;
    const rate = count === installment.installments ? installment.rate : settings.installmentRates?.[index];
    return typeof rate === "number" && Number.isFinite(rate) ? { count, value: activePrice * (1 + rate / 100) / count } : null;
  }).filter((choice): choice is { count: number; value: number } => choice !== null) : [];
  const selectedHotelIndex = activeOption && activeOption.hotelIndex >= 0 && activeOption.hotelIndex < allHotels.length ? activeOption.hotelIndex : -1;
  const selectedHotel = selectedHotelIndex >= 0 ? allHotels[selectedHotelIndex] : null;
  const hotels = allHotels
    .map((hotel, index) => ({ hotel, index }))
    .filter(({ hotel }) => hotel.name || hotel.address || hotel.checkin || hotel.checkout)
    .filter(({ index }) => selectedHotelIndex < 0 || index === selectedHotelIndex);
  const sharedId = new URLSearchParams(window.location.search).get("share") ?? "";
  const phone = settings.contactPhone.replace(/\D/g, "");
  const whatsappPhone = phone.startsWith("55") ? phone : `55${phone}`;
  const calendarDate = (value: string) => value.replaceAll("-", "");
  const calendarEnd = quote.endDate
    ? calendarDate(new Date(new Date(`${quote.endDate}T12:00:00`).getTime() + 86400000).toISOString().slice(0, 10))
    : calendarDate(quote.startDate);
  const calendarUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`Viagem para ${quote.destination || "destino"}`)}&dates=${calendarDate(quote.startDate)}/${calendarEnd}&location=${encodeURIComponent(quote.destination)}&details=${encodeURIComponent(`Orçamento: ${window.location.href}`)}`;
  const flightMessage = (flight: Flight, label: string) => [
    `${label}:`,
    [flight.airline, flight.code].filter(Boolean).join(" "),
    `${flight.from || "Origem a confirmar"} → ${flight.to || "Destino a confirmar"}`,
    `${date(flight.date)} · ${flight.departTime || "--:--"} às ${flight.arriveTime || "--:--"}`,
  ].filter(Boolean).join(" ");
  const contactMessage = [
    `Olá, ${settings.contactName || "equipe"}! Tenho interesse neste orçamento.`,
    quote.client ? `Cliente: ${quote.client}` : "",
    `Destino: ${quote.destination || "a confirmar"}`,
    `Período: ${date(quote.startDate)} a ${date(quote.endDate)}`,
    ...outboundFlights.map((flight, index) => flightMessage(flight, `Ida${index ? ` ${index + 1}` : ""}`)),
    ...returnFlights.map((flight, index) => flightMessage(flight, `Volta${index ? ` ${index + 1}` : ""}`)),
    cruiseSummary(quote) ? "Cruzeiro\n" + cruiseSummary(quote) : "",
    ...hotels.map(({ hotel }, index) => `Hospedagem ${index + 1}: ${hotel.name || "Hotel a confirmar"} · ${date(hotel.checkin)} ${hotel.checkinTime || ""} até ${date(hotel.checkout)} ${hotel.checkoutTime || ""}`.trim()),
    effCar.pickupAddress ? `Carro: retirada em ${effCar.pickupAddress}, ${date(effCar.pickupDate)} ${effCar.pickupTime || ""}; devolução em ${effCar.returnAddress || effCar.pickupAddress}, ${date(effCar.returnDate)} ${effCar.returnTime || ""}.` : "",
    effInsurance.description || effInsurance.provider || effInsurance.plan ? `Seguro viagem: ${effInsurance.description || [effInsurance.provider, effInsurance.plan].filter(Boolean).join(" · ")}` : "",
    ...effTours.map((tour, index) => `Passeio ${index + 1}: ${tour.name}${tour.date ? ` · ${date(tour.date)}` : ""}`),
    activeOption ? `Opção selecionada: ${activeOption.label || `Opção ${selectedOptionIndex + 1}`}${selectedHotel?.name ? ` · ${selectedHotel.name}` : ""}` : "",
    quote.showValues ? `Valor no Pix: ${money(activePrice)}${priceNote ? ` ${priceNote}` : ""}${activeOption?.manualCount && activeOption?.manualValue ? ` · Em até ${activeOption.manualCount}x de ${money(activeOption.manualValue)}` : installment ? ` · Em até ${installment.installments}x de ${money(installment.installmentValue)}` : ""}` : "",
    quote.notes ? `Observações: ${quote.notes}` : "",
    `Orçamento: ${window.location.href}`,
    "Gostaria de continuar com a confirmação.",
  ].filter(Boolean).join("\n");
  const contactWhatsAppUrl = phone ? `https://wa.me/${whatsappPhone}?text=${encodeURIComponent(contactMessage)}` : "";
  const shareOnWhatsApp = () => {
    captureEvent("whatsapp_click", { origem: "orcamento", acao: "compartilhar" });
    const period = `${date(quote.startDate)} a ${date(quote.endDate)}`;
    const price = quote.showValues ? ` Valor: ${money(quote.cashPrice)}${priceNote ? ` ${priceNote}` : ""}.` : "";
    const message = `Olá! Confira meu orçamento de viagem para ${quote.destination || "o destino selecionado"}, de ${period}.${price}\n\n${window.location.href}`;
    window.open(`https://api.whatsapp.com/send/?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  };
  return (
    <main className="shared-page">
      <header className="shared-header">
        <div>{settings.logoDataUrl ? <img src={settings.logoDataUrl} alt="" /> : <span>RM</span>}<div><strong>{settings.companyName}</strong><small>Orçamento de viagem</small></div></div>
        <div><strong>{quote.client || "Sua viagem"}</strong><small>{date(quote.startDate)} - {date(quote.endDate)}</small></div>
      </header>
      <div className="shared-content">
        <section className="shared-hero">
          <div><small>{cruiseRows(quote).length ? "Seu roteiro" : "Sua viagem para"}</small><h1>{quote.destination || "Destino especial"}</h1><p>{date(quote.startDate)} - {date(quote.endDate)}</p></div>
          <div><strong>Uma experiência feita para você</strong><p>Confira todos os detalhes preparados para sua viagem.</p></div>
        </section>
        {multiOptions && activeOption ? <section className="shared-section shared-options">
          <h2>Escolha sua opção</h2>
          <p className="shared-options-hint">Toque em uma opção para ver o pacote completo dela abaixo: aéreo, hospedagem, serviços e valores.</p>
          <div className="shared-options-list" id="shared-options-list" role="listbox" aria-label="Opções do orçamento">
            {sharedOptions.map((option, index) => {
              const hotel = allHotels[option.hotelIndex];
              return <button key={option.id || index} type="button" role="option" aria-selected={index === selectedOptionIndex} className={`shared-option-tab${index === selectedOptionIndex ? " shared-option-tab-active" : ""}`} onClick={() => { if (index !== selectedOptionIndex) captureEvent("orcamento_opcao_trocada", { opcao: index + 1 }); setSelectedOptionIndex(index); }}>
                <strong>{option.label || `Opção ${index + 1}`}</strong>
                <span>{hotel?.name || quote.cruise?.ship || "Hospedagem a confirmar"}</span>
                {option.recommended ? <span className="shared-option-tab-badge">Recomendada</span> : null}
                {quote.showValues ? <span className="shared-option-tab-price">{money(option.cashPrice)}</span> : null}
              </button>;
            })}
          </div>
          {quote.showValues ? <article className={`shared-option-card${activeOption.recommended ? " shared-option-recommended" : ""}`}>
            {activeOption.recommended ? <span className="shared-option-badge">Recomendada</span> : null}
            <small>{activeOption.label || `Opção ${selectedOptionIndex + 1}`}</small>
            {selectedHotel?.name ? <h3>{selectedHotel.name}</h3> : null}
            <p className="shared-option-pix"><span>Valor no Pix:</span> <strong>{money(activeOption.cashPrice)}</strong>{activeOption.pixNote ? <small className="shared-option-note">{activeOption.pixNote}</small> : null}</p>
            {activeOption.manualCount && activeOption.manualValue ? <p className="shared-option-installment">ou {activeOption.manualCount}x de {money(activeOption.manualValue)}{activeOption.manualNote ? ` ${activeOption.manualNote}` : ""}</p> : installment ? <p className="shared-option-installment">ou até {installment.installments}x de {money(installment.installmentValue)}</p> : null}
          </article> : null}
          {activeOption.notes ? <article className="shared-option-card shared-option-conditions"><small>Condições desta opção</small><p className="shared-notes">{activeOption.notes}</p></article> : null}
        </section> : null}
        <nav className="shared-actions">
          <button onClick={shareOnWhatsApp}>Compartilhar</button>
          <a href={calendarUrl} target="_blank" rel="noreferrer">Adicionar ao Google Agenda</a>
          {phone ? <a href={`tel:+55${phone}`}>Ligar para atendente</a> : null}
          {phone ? <a href={contactWhatsAppUrl} target="_blank" rel="noreferrer" onClick={() => captureEvent("whatsapp_click", { origem: "orcamento", acao: "contato" })}>WhatsApp</a> : null}
          {settings.instagram ? <a href={`https://instagram.com/${settings.instagram.replace("@", "")}`} target="_blank" rel="noreferrer">Instagram</a> : null}
        </nav>
        {outboundFlights.length || returnFlights.length ? <section className="shared-itinerary" aria-label="Voos"><SharedFlightSequence flights={outboundFlights} direction="ida" airports={airports} timeZones={airportTimeZones} /><SharedFlightSequence flights={returnFlights} direction="volta" airports={airports} timeZones={airportTimeZones} /></section> : null}
        {effCar.pickupAddress ? <section className="shared-section"><h2>Reservas de carro</h2>{effCar.imageUrl ? <img className="shared-car-photo" src={effCar.imageUrl} alt={effCar.models || "Carro reservado"} loading="lazy" decoding="async" /> : null}<p><strong>Retirada:</strong> {effCar.pickupAddress} em {date(effCar.pickupDate)}</p><p><strong>Devolução:</strong> {effCar.returnAddress} em {date(effCar.returnDate)}</p><p>{effCar.models}</p></section> : null}
        <SharedCruise quote={quote} />
        {hotels.length ? <section className="shared-section"><h2>Hospedagem</h2><div className="shared-hotels">{hotels.map(({ hotel, index }, position) => <SharedHotel key={`${hotel.name}-${index}`} hotel={hotel} index={multiOptions ? 0 : index} sharedId={sharedId} date={date} customPhotos={position === 0 ? quote.photos ?? [] : []} />)}</div></section> : (quote.photos ?? []).length ? <section className="shared-section"><h2>Fotos</h2><SharedPhotoGallery photos={quote.photos ?? []} title={quote.destination || "Viagem"} /></section> : null}
        {effTours.length ? <section className="shared-section"><h2>Passeios</h2>{effTours.map((tour, index) => <article key={`${tour.name}-${index}`} className="shared-hotel-copy"><small>Passeio {index + 1}</small><h3>{tour.name}</h3><p>{[tour.provider, tour.date ? date(tour.date) : ""].filter(Boolean).join(" · ")}</p><p className="shared-notes">{tour.description}</p>{tour.observation ? <p className="shared-notes">{tour.observation}</p> : null}</article>)}</section> : null}
        {effTransfers.length ? <section className="shared-section"><h2>Transfer</h2>{effTransfers.map((transfer, index) => <article key={`${transfer.name}-${index}`} className="shared-hotel-copy"><small>Transfer {index + 1}</small><h3>{transfer.name}</h3><p>{[transfer.provider, transfer.date ? date(transfer.date) : "", transfer.category].filter(Boolean).join(" · ")}</p><p>{transfer.outboundOrigin} → {transfer.outboundDestination}</p>{transfer.returnOrigin || transfer.returnDestination ? <p>{transfer.returnOrigin} → {transfer.returnDestination}</p> : null}<p className="shared-notes">{transfer.description}</p>{transfer.observation ? <p className="shared-notes">{transfer.observation}</p> : null}</article>)}</section> : null}
        <section className="shared-section shared-attendant"><h2><SharedIcon kind="person" /> Seu Atendente</h2><p className="shared-attendant-intro">Estamos aqui para ajudar em qualquer dúvida sobre sua viagem</p><div className="shared-attendant-profile"><span className="shared-attendant-avatar" aria-hidden="true">{(settings.contactName || "RM").trim().slice(0, 2).toUpperCase()}</span><div><h3>{settings.contactName || "Equipe de atendimento"}</h3>{settings.contactEmail ? <p><SharedIcon kind="mail" />{settings.contactEmail}</p> : null}{settings.contactPhone ? <p><SharedIcon kind="phone" />{settings.contactPhone}</p> : null}{settings.companyName ? <p><SharedIcon kind="building" />{settings.companyName}</p> : null}</div></div></section>
        {quote.notes ? <section className="shared-section"><h2>Informações adicionais</h2><p className="shared-notes">{quote.notes}</p></section> : null}
        <section className={`shared-cta${quote.showValues ? " shared-cta-with-price" : ""}`}>
          {quote.showValues ? <div className="shared-cta-price">
            {activeOption ? <small className="shared-cta-option">{activeOption.label || `Opção ${selectedOptionIndex + 1}`}{selectedHotel?.name ? ` · ${selectedHotel.name}` : ""}</small> : null}
            <div className="shared-cta-value"><span>Valor no Pix:</span><strong>{money(activePrice)}</strong>{priceNote ? <small className="shared-price-note">{priceNote}</small> : null}</div>
            {activeOption?.manualCount && activeOption?.manualValue ? <p className="shared-option-installment">ou {activeOption.manualCount}x de {money(activeOption.manualValue)}{activeOption.manualNote ? ` ${activeOption.manualNote}` : ""}</p> : installment ? <button type="button" className="shared-cta-installment" onClick={() => installmentDialogRef.current?.showModal()} aria-haspopup="dialog"><svg aria-hidden="true" viewBox="0 0 20 16" width="15" height="12" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="1" y="2" width="18" height="12" rx="2" /><path d="M1 6h18" /></svg>Em até {installment.installments}x de {money(installment.installmentValue)}{priceNote ? ` ${priceNote}` : ""}</button> : null}
          </div> : null}
          <div className="shared-cta-message"><h2>Pronto para confirmar sua viagem?</h2><p>Garanta já sua reserva e prepare-se para uma experiência incrível {quote.destination ? `em ${quote.destination}` : "na sua viagem"}. Nossos atendentes estão prontos para ajudar em cada etapa da sua jornada.</p>{phone ? <a href={contactWhatsAppUrl} target="_blank" rel="noreferrer" onClick={() => captureEvent("whatsapp_click", { origem: "orcamento", acao: "contato" })}>Entre em contato</a> : null}</div>
        </section>
      </div>
      <footer className="shared-footer">{settings.companyName}</footer>
      {installment ? <dialog ref={installmentDialogRef} className="shared-installment-dialog" aria-labelledby="shared-installment-title" onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}><div className="shared-installment-panel"><div className="shared-installment-heading"><h2 id="shared-installment-title">Opções de parcelamento</h2><button type="button" onClick={() => installmentDialogRef.current?.close()} aria-label="Fechar opções de parcelamento">×</button></div><ul>{installmentChoices.map((choice) => <li key={choice.count}>{choice.count}x de {money(choice.value)}</li>)}</ul></div></dialog> : null}
    </main>
  );
}
function SharedPhotoGallery({ photos: rawPhotos, title }: { photos: string[]; title: string }) {
  const [failedPhotos, setFailedPhotos] = useState<string[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const touchStartXRef = useRef<number | null>(null);
  const photos = rawPhotos.slice(0, 12).filter((photo) => !failedPhotos.includes(photo));
  const selectedPhoto = selectedIndex >= 0 ? photos[selectedIndex] ?? "" : "";
  const stepPhoto = (direction: 1 | -1) => {
    setSelectedIndex((current) => current < 0 || !photos.length ? current : (current + direction + photos.length) % photos.length);
  };
  useEffect(() => {
    if (selectedIndex < 0) return;
    const previousOverflow = document.body.style.overflow;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedIndex(-1);
      else if (event.key === "ArrowRight") stepPhoto(1);
      else if (event.key === "ArrowLeft") stepPhoto(-1);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
    // stepPhoto usa o total atual de fotos; reassina quando ele muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndex >= 0, photos.length]);
  if (!photos.length) return null;
  return (
    <>
      <div className={`shared-hotel-gallery shared-hotel-gallery-${Math.min(photos.length, 4)}`}>
        {photos.map((photo, photoIndex) => <button key={`${photo.slice(0, 80)}-${photoIndex}`} type="button" onClick={() => setSelectedIndex(photoIndex)} aria-label={`Ampliar foto ${photoIndex + 1} de ${title}`}>
          <img src={photo} alt={`${title} — foto ${photoIndex + 1}`} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailedPhotos((current) => current.includes(photo) ? current : [...current, photo])} />
          <span>Ampliar</span>
        </button>)}
      </div>
      {selectedPhoto ? <div className="shared-photo-lightbox" role="dialog" aria-modal="true" aria-label={`Foto ${selectedIndex + 1} de ${photos.length} de ${title}`} onClick={() => setSelectedIndex(-1)}>
        <div
          className="shared-photo-lightbox-content"
          onClick={(event) => event.stopPropagation()}
          onTouchStart={(event) => { touchStartXRef.current = event.touches[0]?.clientX ?? null; }}
          onTouchEnd={(event) => {
            const startX = touchStartXRef.current;
            touchStartXRef.current = null;
            if (startX === null || photos.length < 2) return;
            const deltaX = (event.changedTouches[0]?.clientX ?? startX) - startX;
            if (deltaX <= -40) stepPhoto(1);
            else if (deltaX >= 40) stepPhoto(-1);
          }}
        >
          <button className="shared-photo-close" type="button" onClick={() => setSelectedIndex(-1)} aria-label="Fechar foto ampliada">×</button>
          {photos.length > 1 ? <button className="shared-photo-nav shared-photo-nav-prev" type="button" onClick={() => stepPhoto(-1)} aria-label="Foto anterior">‹</button> : null}
          <img key={selectedPhoto} src={selectedPhoto} alt={`${title} — foto ${selectedIndex + 1} de ${photos.length}`} referrerPolicy="no-referrer" />
          {photos.length > 1 ? <button className="shared-photo-nav shared-photo-nav-next" type="button" onClick={() => stepPhoto(1)} aria-label="Próxima foto">›</button> : null}
          <div className="shared-photo-lightbox-footer">
            {photos.length > 1 ? <span className="shared-photo-counter" aria-live="polite">{selectedIndex + 1} / {photos.length}</span> : null}
            {selectedPhoto.startsWith("https://") ? <a href={selectedPhoto} target="_blank" rel="noreferrer">Abrir imagem em outra aba</a> : null}
          </div>
        </div>
      </div> : null}
    </>
  );
}
function SharedHotel({ hotel, index, sharedId, date, customPhotos = [] }: { hotel: HotelReservation; index: number; sharedId: string; date: (value: string) => string; customPhotos?: string[] }) {
  const googlePhotos = sharedId ? (hotel.photoNames ?? []).slice(0, 4).map((name) => `/api/shared-quotes/${encodeURIComponent(sharedId)}/photo?name=${encodeURIComponent(name)}`) : [];
  // Fotos manuais (portais Visual/hotelDO/Azul ou upload) são a galeria principal;
  // sem elas, mantém as fotos automáticas do Google Places.
  const galleryPhotos = customPhotos.length ? customPhotos : googlePhotos;
  return (
    <article className="shared-hotel">
      <div className="shared-hotel-copy">
        <small>Hospedagem {index + 1}</small>
        <h3>{hotel.name || "Hospedagem a confirmar"}</h3>
        <p>{hotel.address || "Endereço a confirmar"}</p>
        <p><strong>Check-in:</strong> {date(hotel.checkin)}{hotel.checkinTime ? ` às ${hotel.checkinTime}` : ""}</p>
        <p><strong>Check-out:</strong> {date(hotel.checkout)}{hotel.checkoutTime ? ` às ${hotel.checkoutTime}` : ""}</p>
        <div className="shared-hotel-features">
          <span>{hotel.rooms || 0} quarto{hotel.rooms === 1 ? "" : "s"}</span>
          <span>{hotel.guests || 0} hóspede{hotel.guests === 1 ? "" : "s"}</span>
          <span>{hotel.breakfast ? "Café da manhã incluso" : "Café da manhã não incluso"}</span>
          <span>{hotel.refundable ? "Reembolsável" : "Não reembolsável"}</span>
        </div>
      </div>
      <SharedPhotoGallery photos={galleryPhotos} title={hotel.name || "Hospedagem"} />
    </article>
  );
}
function AirlineLogo({ flight }: { flight: Flight }) {
  const [failed, setFailed] = useState(false);
  const logo = airlineLogoUrl(flight.airline, flight.code);
  if (!logo || failed) return <span className="shared-airline-mark" aria-hidden="true">{airlineMark(flight.airline, flight.code)}</span>;
  return <img className="shared-airline-logo" src={logo} alt="" onError={() => setFailed(true)} />;
}
type SharedIconKind = "plane" | "lock" | "pin" | "users" | "refresh" | "paw" | "suitcase" | "bag" | "backpack" | "person" | "mail" | "phone" | "building";
function SharedIcon({ kind }: { kind: SharedIconKind }) {
  const paths: Record<SharedIconKind, React.ReactNode> = {
    plane: <><path d="m3 12 7 1 9-8a1.5 1.5 0 0 1 2 2l-8 9 1 5-2 1-3-5-4-2-2 2-2-1 2-4Z" /></>,
    lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
    pin: <><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" /></>,
    users: <><circle cx="9" cy="8" r="3" /><path d="M3 20v-2a6 6 0 0 1 12 0v2M17 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 5v1" /></>,
    refresh: <><path d="M20 11a8 8 0 0 0-14-5L3 9m0-5v5h5M4 13a8 8 0 0 0 14 5l3-3m0 5v-5h-5" /></>,
    paw: <><circle cx="6" cy="8" r="1" /><circle cx="11" cy="5" r="1" /><circle cx="17" cy="6" r="1" /><circle cx="20" cy="11" r="1" /><path d="M12 11c-2 0-3 4-6 5-2 1-1 4 1 4 2 0 3-1 5-1s3 1 5 1c2 0 3-3 1-4-3-1-4-5-6-5Z" /></>,
    suitcase: <><rect x="4" y="7" width="16" height="14" rx="2" /><path d="M9 7V4h6v3M8 7v14M16 7v14" /></>,
    bag: <><rect x="4" y="9" width="16" height="12" rx="2" /><path d="M8 9V7a4 4 0 0 1 8 0v2M4 13h16" /></>,
    backpack: <><rect x="5" y="6" width="14" height="16" rx="3" /><path d="M9 6V4a3 3 0 0 1 6 0v2M5 11H3v7h2m14-7h2v7h-2M9 14h6v4H9z" /></>,
    person: <><circle cx="12" cy="7" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 7 9-7" /></>,
    phone: <><path d="M8 3H5a2 2 0 0 0-2 2c0 9 7 16 16 16a2 2 0 0 0 2-2v-3l-5-2-2 3a13 13 0 0 1-7-7l3-2-2-5Z" /></>,
    building: <><rect x="4" y="3" width="16" height="18" rx="1" /><path d="M8 7h2m4 0h2M8 11h2m4 0h2M8 15h2m4 0h2M10 21v-3h4v3" /></>,
  };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[kind]}</svg>;
}
function sharedAirport(value: string, airports: Airport[]) {
  const match = value.trim().match(/^([A-Z]{3})(?:\s*[-–]\s*(.*))?$/i);
  const iata = match?.[1]?.toUpperCase() ?? "";
  const found = airports.find((item) => item.i === iata);
  const location = match?.[2] || found?.c || value || "A confirmar";
  return { iata: iata || "---", city: found?.c || location.split(",")[0], name: found?.n || (value ? "Aeroporto a confirmar" : "A confirmar"), location: found ? `${found.c}${found.p ? `, ${found.p}` : ""}` : location };
}
function SharedFlight({ flight, title, airports, timeZones, detailsFlight }: { flight: Flight; title: string; airports: Airport[]; timeZones: Record<string, string> | null; detailsFlight?: Flight }) {
  const from = sharedAirport(flight.from, airports);
  const to = sharedAirport(flight.to, airports);
  const shortDate = (value: string) => value ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR", { day: "numeric", month: "long" }) : "Data a confirmar";
  const durationMinutes = timeZones ? flightDurationMinutes({ departureDate: flight.date, departureTime: flight.departTime, departureTimeZone: timeZones[from.iata] || "", arrivalDate: flight.arrivalDate, arrivalTime: flight.arriveTime, arrivalTimeZone: timeZones[to.iata] || "" }) : null;
  const duration = durationMinutes !== null ? `${Math.floor(durationMinutes / 60)}h ${String(durationMinutes % 60).padStart(2, "0")}min de voo` : timeZones ? "Duração a confirmar" : "Calculando duração...";
  const summary = detailsFlight ?? flight;
  const detailRows: Array<{ kind: SharedIconKind; label: string; value: string; weight?: string }> = [
    { kind: "users", label: "Passageiros", value: String(summary.passengers?.length || summary.passengerCount || summary.adults + summary.children || 0) },
    { kind: "refresh", label: "Reembolsável", value: summary.refundable ? "Sim" : "Não" },
    { kind: "paw", label: "Pets", value: String(summary.pets || 0) },
    { kind: "suitcase", label: "Bagagem Despachada", value: String(summary.checkedBags || 0), weight: summary.checkedBagWeight ? `${summary.checkedBagWeight}kg` : undefined },
    { kind: "bag", label: "Bagagem de Mão", value: String(summary.carryOnBags || 0), weight: summary.carryOnWeight ? `${summary.carryOnWeight}kg` : undefined },
    { kind: "backpack", label: "Bolsas e mochilas", value: String(summary.backpacks || 0) },
  ];
  return (
    <div className="shared-flight-group">
      <article className="shared-flight">
        <div className="shared-flight-top"><span className="shared-direction"><SharedIcon kind="plane" /><span>{title}</span></span><span className="shared-cabin"><SharedIcon kind="lock" />{flight.cabinClass || "Econômica"}</span></div>
        <div className="shared-carrier"><AirlineLogo flight={flight} /><strong>{displayAirlineName(flight.airline, flight.code)}</strong>{flight.code ? <small>{flight.code}</small> : null}</div>
        <div className="shared-flight-dates"><span>{shortDate(flight.date)}</span><span>{shortDate(flight.arrivalDate || flight.date)}</span></div>
        <div className="shared-route"><div><strong>{flight.departTime || "--:--"}</strong><b>{from.iata}</b><span>{from.city}</span></div><div className="shared-route-track"><span>{duration}</span><i><SharedIcon kind="plane" /></i><small>Duração do voo</small></div><div><strong>{flight.arriveTime || "--:--"}</strong><b>{to.iata}</b><span>{to.city}</span></div></div>
        <div className="shared-airports"><div><SharedIcon kind="pin" /><p><strong>Aeroporto de Partida</strong><span>{from.name}</span><span>{from.location}</span></p></div><div><SharedIcon kind="pin" /><p><strong>Aeroporto de Destino</strong><span>{to.name}</span><span>{to.location}</span></p></div></div>
      </article>
      {detailsFlight ? <section className="shared-section shared-trip-details"><h2><SharedIcon kind="suitcase" />Detalhes desta Viagem</h2><div className="shared-detail-list">{detailRows.map((row) => <div className={`shared-detail-row shared-detail-${row.kind}`} key={row.label}><span><SharedIcon kind={row.kind} />{row.label}</span><span className="shared-detail-values"><b>{row.value}</b>{row.weight ? <b>{row.weight}</b> : null}</span></div>)}</div></section> : null}
    </div>
  );
}
function SharedFlightSequence({ flights, direction, airports, timeZones }: { flights: Flight[]; direction: "ida" | "volta"; airports: Airport[]; timeZones: Record<string, string> | null }) {
  return flights.map((flight, index) => (
    <div key={flight.segmentId ?? `${direction}-${index}`}>
      {index ? <div className="shared-layover"><span aria-hidden="true">↔</span><strong>{layoverLabel(flights[index - 1], flight)}</strong></div> : null}
      <SharedFlight flight={flight} title={index ? `${direction === "ida" ? "Ida" : "Volta"} · trecho ${index + 1}` : direction === "ida" ? "Ida" : "Volta"} airports={airports} timeZones={timeZones} detailsFlight={index === flights.length - 1 ? flights[0] : undefined} />
    </div>
  ));
}
function Nav({
  current,
  onChange,
  role,
}: {
  current: ViewKey;
  onChange: (view: ViewKey) => void;
  role: UserRole;
}) {
  return (
    <nav className="grid gap-1 p-3">
      {nav.filter((item) => isManagerRole(role) || item.key !== "finance").map((item) => (
        <button
          key={item.key}
          className={`nav-item ${current === item.key ? "nav-active" : ""}`}
          onClick={() => onChange(item.key)}
        >
          <span>{item.icon}</span>
          {item.label}
        </button>
      ))}
    </nav>
  );
}
  type AgendaItem = CalendarEvent & {
    kind: "manual" | "birthday" | "checkin";
    automatic: boolean;
    whatsappPhone?: string;
    whatsappMessage?: string;
  };

function calendarAutomaticItems(clients: Client[], quotes: Quote[], year: number): AgendaItem[] {
  const whatsappPhone = (value?: string) => {
    const digits = value?.replace(/\D/g, "") || "";
    if (digits.length < 10) return "";
    return digits.startsWith("55") ? digits : `55${digits}`;
  };
  const normalizedName = (value: string) => value.trim().toLocaleLowerCase("pt-BR");
    const birthdays = clients.flatMap((client) => {
      const match = client.birthday?.match(/^\d{4}-(\d{2})-(\d{2})$/);
      if (!match) return [];
      const date = `${year}-${match[1]}-${match[2]}`;
      const parsed = new Date(`${date}T12:00:00`);
      if (Number.isNaN(parsed.getTime()) || parsed.getMonth() + 1 !== Number(match[1])) return [];
      const givenName = client.name.trim();
      const surname = client.surname?.trim() || "";
      const fullName = surname && !normalizedName(givenName).endsWith(normalizedName(surname))
        ? `${givenName} ${surname}`
        : givenName;
      return [{
        id: `birthday-${client.id}-${year}`,
        title: `Aniversário de ${fullName}`,
        date,
        description: "Não esqueça de enviar os parabéns!",
        kind: "birthday" as const,
        automatic: true,
        whatsappPhone: whatsappPhone(client.phone),
        whatsappMessage: `Olá, ${client.name}! Feliz aniversário! A RM Partiu Viagens deseja um dia muito especial para você.`,
      }];
    });
    const checkins = quotes.flatMap((quote) => {
      if (!quote.isIssue || quote.isDemo || (quote.status !== "emitido" && quote.status !== "aguardando")) return [];
      const legs = [
        { key: "out", label: "ida", flight: quote.flightOut, fallbackDate: quote.startDate },
        { key: "back", label: "volta", flight: quote.flightBack, fallbackDate: quote.endDate },
      ];
      return legs.flatMap(({ key, label, flight, fallbackDate }) => {
        const departureDate = flight.date || fallbackDate;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(departureDate || "")) return [];
        const checkinDate = new Date(`${departureDate}T12:00:00`);
        if (Number.isNaN(checkinDate.getTime())) return [];
        checkinDate.setDate(checkinDate.getDate() - 2);
        const date = `${checkinDate.getFullYear()}-${String(checkinDate.getMonth() + 1).padStart(2, "0")}-${String(checkinDate.getDate()).padStart(2, "0")}`;
        const route = [flight.from, flight.to].filter(Boolean).join(" → ") || quote.route || quote.destination;
        const locator = quote.issue.locator ? ` Localizador: ${quote.issue.locator}.` : "";
        const departure = departureDate.split("-").reverse().join("/");
        const time = flight.departTime ? ` às ${flight.departTime}` : "";
        const client = clients.find((item) =>
          normalizedName(item.name) === normalizedName(quote.client) ||
          normalizedName(`${item.name} ${item.surname || ""}`) === normalizedName(quote.client),
        );
        return [{
          id: `checkin-${quote.id}-${key}-${departureDate}`,
          title: `Check-in de ${quote.client}${route ? ` · ${route}` : ""}`,
          date,
          description: `Abra o check-in da viagem de ${label}, com embarque em ${departure}${time}.${locator}`,
          kind: "checkin" as const,
          automatic: true,
          whatsappPhone: whatsappPhone(client?.phone),
          whatsappMessage: `Olá, ${quote.client}! O check-in da sua viagem de ${label}${route ? ` (${route})` : ""} já está disponível. Embarque em ${departure}${time}.${locator}`,
        }];
      });
    });
    return [...birthdays, ...checkins];
}

function dashboardAgenda(clients: Client[], quotes: Quote[], events: CalendarEvent[], completedIds: string[], now: Date): AgendaItem[] {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
  const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const startDate = iso(now);
  const endDate = iso(end);
  const automatic = calendarAutomaticItems(clients, quotes, now.getFullYear());
  if (end.getFullYear() !== now.getFullYear()) {
    automatic.push(...calendarAutomaticItems(clients, [], end.getFullYear()));
  }
  return [
    ...automatic,
    ...events.map((event) => ({ ...event, kind: "manual" as const, automatic: false })),
  ].filter((event) => event.date >= startDate && event.date <= endDate &&
    !(event.automatic ? completedIds.includes(event.id) : event.completed))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function upcomingEventLabel(date: string, now: Date): string {
  const [year, month, day] = date.split("-").map(Number);
  const days = Math.round((Date.UTC(year, month - 1, day) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  const relative = days === 0 ? "hoje" : days === 1 ? "amanhã" : days === 2 ? "depois de amanhã" : `em ${days} dias`;
  return `${relative}, ${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}`;
}

const DashboardCharts = dynamic(() => import("./dashboard-charts"), { ssr: false });

function Dashboard({
  clients,
  quotes,
  events,
  onCreate,
  onOpenOpportunities,
}: {
  clients: Client[];
  quotes: Quote[];
  events: CalendarEvent[];
  onCreate: () => void;
  onOpenOpportunities: () => void;
}) {
  const [period, setPeriod] = useState<"today" | "week" | "month" | "year">("today");
  const now = new Date();
  const isDemoRecord = (quote: Quote) =>
    Boolean(quote.isDemo) ||
    quote.client === "Família Exemplo" ||
    quote.client === "Mariana Exemplo" ||
    quote.client === "Cliente Exemplo";
  const inPeriod = (value: string) => {
    if (!value) return false;
    const date = dashboardDate(value);
    if (Number.isNaN(date.getTime())) return false;
    if (period === "today") return date.toDateString() === now.toDateString();
    if (period === "week") {
      const start = new Date(now);
      const mondayOffset = (now.getDay() + 6) % 7;
      start.setDate(now.getDate() - mondayOffset);
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setDate(start.getDate() + 7);
      return date >= start && date < end;
    }
    if (period === "year") return date.getFullYear() === now.getFullYear();
    return date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
  };
  const periodQuotes = quotes.filter((quote) => !isDemoRecord(quote) && !quote.isIssue && inPeriod(quote.createdAt));
  const issued = quotes.filter((quote) => !isDemoRecord(quote) && quote.isIssue && quote.status !== "cancelado" && inPeriod(quote.issue.saleDate || quote.createdAt));
  const sales = issued.reduce((sum, quote) => sum + quote.cashPrice, 0);
  const costs = issued.reduce((sum, quote) => sum + issueCost(quote), 0);
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const upcomingFlights = quotes
    .filter((quote) => {
      if (isDemoRecord(quote) || !quote.isIssue || quote.status === "cancelado") return false;
      const departureDate = quote.flightOut.date || quote.startDate;
      if (!departureDate) return false;
      return new Date(`${departureDate}T${quote.flightOut.departTime || "00:00"}:00`).getTime() >= todayStart;
    })
    .sort((a, b) => `${a.flightOut.date || a.startDate}T${a.flightOut.departTime || "00:00"}`.localeCompare(`${b.flightOut.date || b.startDate}T${b.flightOut.departTime || "00:00"}`))
    .slice(0, 3);
  const [completedAutomaticIds] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      return JSON.parse(localStorage.getItem("rm-travel-hub-calendar-completed-v1") || "[]") as string[];
    } catch {
      return [];
    }
  });
  const upcomingEvents = dashboardAgenda(clients, quotes, events, completedAutomaticIds, now);
  return (
    <div className="grid gap-5">
      <section className="hero-strip">
        <div>
          <span className="hero-pill">Novo • RM Partiu CRM</span>
          <h1>A sua agência vai voar</h1>
          <p>
            Resumo operacional de orçamentos, emissões, próximos voos e eventos.
          </p>
        </div>
        <button className="gold-button" onClick={onCreate}>
          Conhecer o CRM →
        </button>
      </section>
      <div>
        <p className="text-[#9fc8ee]">RM Partiu Viagens</p>
        <h2 className="text-3xl font-black">Seu resumo</h2>
      </div>
      <Segment value={period} onChange={setPeriod} />
      <div className="metric-grid">
        <Metric title="Vendas" value={money(sales)} />
        <Metric title="Lucro" value={money(sales - costs)} />
        <Metric title="Despesas" value={money(costs)} />
        <Metric title="Orçamentos criados" value={String(periodQuotes.length)} />
        <Metric title="Emissões geradas" value={String(issued.length)} />
      </div>
      <DashboardCharts rows={dashboardSeries(
        period,
        now,
        issued.map(q => ({ date: q.issue.saleDate || q.createdAt, sales: q.cashPrice, costs: issueCost(q) })),
        periodQuotes.map(q => q.createdAt),
      )} />
      <HolidayDashboardCard onOpen={onOpenOpportunities} />
      <div className="grid gap-5 xl:grid-cols-[1fr_1.2fr]">
        <Panel title="Seus próximos voos">
          {upcomingFlights.map((q) => (
            <TimelineItem
              key={q.id}
              icon="⌁"
              title={`Voo de ${q.client || "cliente não informado"} - ${flightRoute(q.flightOut, q.flightBack, q.route) || "rota não informada"}`}
              detail={`${q.flightOut.date || q.startDate} · ${q.destination || q.flightOut.to || "destino não informado"}`}
            />
          ))}
        </Panel>
        <Panel title="Seus próximos eventos">
          <div className="grid gap-x-3 sm:grid-cols-2">
            {upcomingEvents.map((event) => (
              <TimelineItem key={event.id} icon={event.kind === "birthday" ? "🎂" : event.kind === "checkin" ? "✈" : "□"} title={event.title} detail={upcomingEventLabel(event.date, now)} />
            ))}
          </div>
          {upcomingEvents.length === 0 ? <p className="text-[#9fc8ee]">Nenhum evento nos próximos 7 dias.</p> : null}
        </Panel>
      </div>
    </div>
  );
}
function QuotesGrid({
  quotes,
  settings,
  onCreate,
  onOpen,
  onDelete,
}: {
  quotes: Quote[];
  settings: AppSettings;
  onCreate: () => void;
  onOpen: (q: Quote) => void;
  onDelete: (id: string) => void;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState({ name: "", destination: "", client: "" });
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const visibleQuotes = quotes.filter(
    (quote) =>
      !quote.isIssue &&
      quote.name.toLowerCase().includes(filters.name.toLowerCase()) &&
      quote.destination.toLowerCase().includes(filters.destination.toLowerCase()) &&
      quote.client.toLowerCase().includes(filters.client.toLowerCase()),
  );
  const pageCount = Math.max(1, Math.ceil(visibleQuotes.length / pageSize));
  const pageQuotes = visibleQuotes.slice((page - 1) * pageSize, page * pageSize);
  useEffect(() => { setPage(1); }, [filters.name, filters.destination, filters.client]);
  useEffect(() => { if (page > pageCount) setPage(pageCount); }, [page, pageCount]);
  const ageLabel = (createdAt: string) => {
    const timestamp = new Date(createdAt).getTime();
    if (!Number.isFinite(timestamp)) return "Criado recentemente";
    const weeks = Math.max(0, Math.floor((Date.now() - timestamp) / 604800000));
    return weeks === 0 ? "Criado nesta semana" : `Há ${weeks} semana${weeks === 1 ? "" : "s"}`;
  };
  const downloadQuote = (quote: Quote) => openQuotePdf(
    withCruise(quote),
    settings,
    pdfFileName("orcamento", quote.destination || quote.name),
  );
  return (
    <div className="quotes-page">
      <button className="quotes-create-button" onClick={onCreate}>Criar novo orçamento</button>
      <button className="quotes-filter-button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}><PlusCircleIcon /> Adicionar filtro</button>
      {filtersOpen ? (
        <div className="quotes-filter-panel">
          <h2>Filtros do orçamento</h2>
          <div className="form-grid">
            <Field label="Nome do orçamento"><input className="input" placeholder="Filtrar por nome" value={filters.name} onChange={(e) => setFilters({ ...filters, name: e.target.value })} /></Field>
            <Field label="Destino"><input className="input" placeholder="Filtrar por destino" value={filters.destination} onChange={(e) => setFilters({ ...filters, destination: e.target.value })} /></Field>
            <Field label="Nome do cliente"><input className="input" placeholder="Filtrar por cliente" value={filters.client} onChange={(e) => setFilters({ ...filters, client: e.target.value })} /></Field>
          </div>
          <button className="dark-mini mt-3" onClick={() => setFilters({ name: "", destination: "", client: "" })}>Limpar filtros</button>
        </div>
      ) : null}
      <div className="quotes-card-grid">
        {pageQuotes.map((q) => (
          <article key={q.id} className="quote-card">
            <div className="quote-card-copy">
              <h3>{(q.destination || q.name || "Novo orçamento").toUpperCase()}</h3>
              <p>{(q.route || q.destination || "Rota a confirmar").toUpperCase()}</p>
              <span>{ageLabel(q.createdAt)}</span>
            </div>
            <div className="quote-card-actions">
              <button
                className="quote-delete"
                aria-label={`Excluir orçamento ${q.name}`}
                title="Excluir orçamento"
                onClick={() => onDelete(q.id)}
              >
                <TrashIcon />
              </button>
              <div>
                <button className="quote-download" title="Baixar orçamento em PDF" aria-label={`Baixar ${q.name} em PDF`} onClick={() => downloadQuote(q)}><DownloadIcon /></button>
                <button className="quote-open" title="Abrir orçamento" aria-label={`Abrir ${q.name}`} onClick={() => onOpen(q)}>
                  <EyeIcon />
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>
      {visibleQuotes.length === 0 ? <div className="quotes-empty"><strong>Nenhum orçamento encontrado</strong><span>Ajuste os filtros ou crie um novo orçamento.</span></div> : null}
      {pageCount > 1 ? <nav className="quotes-pagination" aria-label="Páginas de orçamentos">
        <button disabled={page === 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeftIcon /> Anterior</button>
        {Array.from({ length: pageCount }, (_, index) => index + 1).map((number) => <button key={number} className={number === page ? "active" : ""} aria-current={number === page ? "page" : undefined} onClick={() => setPage(number)}>{number}</button>)}
        <button disabled={page === pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Próximo <ChevronRightIcon /></button>
      </nav> : null}
    </div>
  );
}
function QuoteEditor({
  quote,
  quotes,
  settings,
  tab,
  onTab,
  onBack,
  onSave,
  onDelete,
}: {
  quote: Quote;
  quotes: Quote[];
  settings: AppSettings;
  tab: QuoteTab;
  onTab: (tab: QuoteTab) => void;
  onBack: () => void;
  onSave: (quote: Quote) => void;
  onDelete: (id: string) => void;
}) {
  const [draft, setDraft] = useState(() => withCruise(quote));
  const [importSection, setImportSection] = useState<"cars" | "hotels" | "insurance" | null>(null);
  const [sharePending, setSharePending] = useState(false);
  const [shareError, setShareError] = useState("");
  const [shareLink, setShareLink] = useState("");
  const [shareCopied, setShareCopied] = useState(false);
  const tabs: Array<[QuoteTab, string]> = [
    ["trip", "Dados da viagem"],
    ...((draft.options ?? []).length ? [["options", "Opções"] as [QuoteTab, string]] : []),
    ["flights", "Voos"],
    ["cars", "Carros"],
    ["hotels", "Hospedagens"],
    ["cruise", "Cruzeiros"],
    ["photos", "Fotos"],
    ["insurance", "Seguro Viagem"],
    ["tours", "Passeios"],
    ["transfer", "Transfer"],
    ["import", "Importar"],
  ];
  const importLabels = {
    cars: "carros",
    hotels: "hospedagens",
    insurance: "seguro viagem",
  } as const;
  const importSectionFromQuote = (source: Quote) => {
    if (!importSection) return;
    if (importSection === "cars") {
      setDraft({ ...draft, car: { ...source.car }, carOptions: (source.carOptions ?? []).map((item) => ({ ...item })) });
    } else if (importSection === "hotels") {
      setDraft({ ...draft, hotel: { ...source.hotel }, hotelOptions: (source.hotelOptions ?? []).map((item) => ({ ...item })) });
    } else {
      setDraft({ ...draft, insurance: { ...source.insurance }, insuranceOptions: (source.insuranceOptions ?? []).map((item) => ({ ...item })) });
    }
    setImportSection(null);
  };
  const addQuoteOption = () => {
    const current = draft.options ?? [];
    const hotelOptions = [...(draft.hotelOptions ?? [])];
    const next: QuoteOption[] = [...current];
    if (!next.length) {
      next.push({ id: uid(), label: "Opção 1", hotelIndex: 0, cashPrice: draft.cashPrice, installments: draft.installments, paymentOption: draft.paymentOption });
    }
    hotelOptions.push(blankQuote().hotel);
    next.push({ id: uid(), label: `Opção ${next.length + 1}`, hotelIndex: hotelOptions.length, cashPrice: 0, installments: draft.installments, paymentOption: "" });
    setDraft({ ...draft, hotelOptions, options: next });
    onTab("options");
  };
  const openSharedQuote = async () => {
    if (sharePending) return;
    setSharePending(true);
    setShareError("");
    setShareLink("");
    setShareCopied(false);
    const preview = window.open("about:blank", "_blank");
    if (preview) preview.opener = null;
    try {
      const response = await fetch("/api/shared-quotes", {
        method: "POST",
        headers: JSON_MUTATION_HEADERS,
        body: JSON.stringify({ quoteId: draft.id }),
      });
      const result = await response.json() as { id?: string; error?: string };
      if (!response.ok || !result.id) throw new Error(result.error || "Não foi possível gerar o link.");
      const url = `${window.location.origin}/?share=${encodeURIComponent(result.id)}`;
      setShareLink(url);
      void navigator.clipboard?.writeText(url).then(() => setShareCopied(true)).catch(() => undefined);
      if (preview) preview.location.replace(url);
      else window.location.assign(url);
    } catch (error) {
      preview?.close();
      setShareError(error instanceof Error ? error.message : "Não foi possível gerar o link.");
    } finally {
      setSharePending(false);
    }
  };
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1c3148] pb-3">
        <button className="nav-secondary" onClick={onBack}>
          ← Orçamentos
        </button>
        <input className="input mr-auto max-w-md text-xl font-semibold" aria-label="Nome do orçamento" placeholder="Novo orçamento" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        <button className="quote-delete" aria-label="Excluir orçamento" title="Excluir orçamento" onClick={() => onDelete(draft.id)}>
          <TrashIcon />
        </button>
        <button className="dark-mini" onClick={addQuoteOption}>
          + Adicionar opção
        </button>
        <button className="dark-mini" disabled={sharePending} onClick={openSharedQuote}>
          {sharePending ? "Gerando link..." : "Compartilhar Beta"}
        </button>
        <button className="dark-mini" onClick={() => {
          const hasOptionOverrides = (draft.options ?? []).some((option) => option.flightOut !== undefined || option.car !== undefined || option.insurance !== undefined || option.tours !== undefined || option.transfers !== undefined);
          if (tab !== "hotels" && hasOptionOverrides) {
            setShareError("O PDF mostra apenas o conteúdo comum do orçamento e ainda não suporta conteúdo próprio por opção. Use o link compartilhado para apresentar as opções.");
            return;
          }
          setShareError("");
          tab === "hotels" ? openHotelIssuePdf(draft, settings) : openQuotePdf(draft, settings);
        }}>
          Ver PDF
        </button>
        <SaveButton className="light-mini" onSave={() => onSave(draft)} />
        {shareError ? <p className="w-full text-right text-sm text-red-300" role="alert">{shareError}</p> : null}
        {shareLink ? (
          <div className="flex w-full flex-wrap items-center justify-end gap-2 text-sm" role="status">
            <span className="text-emerald-300">{shareCopied ? "Link copiado para a área de transferência:" : "Link gerado (também aberto em nova aba):"}</span>
            <input className="input max-w-md flex-1 text-right" readOnly value={shareLink} onFocus={(event) => event.currentTarget.select()} aria-label="Link de compartilhamento" />
            <button className="dark-mini" onClick={() => { void navigator.clipboard?.writeText(shareLink).then(() => setShareCopied(true)).catch(() => undefined); }}>
              {shareCopied ? "Copiado!" : "Copiar"}
            </button>
          </div>
        ) : null}
      </div>
      <div className="tabs">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            className={tab === key ? "tab-active" : ""}
            onClick={() => onTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "trip" ? <TripForm quote={draft} settings={settings} onChange={setDraft} /> : null}
      {tab === "options" ? <OptionsForm quote={draft} settings={settings} onChange={setDraft} onAdd={addQuoteOption} /> : null}
      {tab === "flights" ? (
        <FlightsForm quote={draft} onChange={setDraft} onImport={() => onTab("import")} />
      ) : null}
      {tab === "cars" ? <CarsForm quote={draft} onChange={setDraft} onImport={() => setImportSection("cars")} /> : null}
      {tab === "hotels" ? <HotelsForm quote={draft} onChange={setDraft} onImport={() => setImportSection("hotels")} /> : null}
      {tab === "cruise" ? <CruiseForm quote={draft} onChange={setDraft} /> : null}
      {tab === "photos" ? <PhotosForm quote={draft} onChange={setDraft} /> : null}
      {tab === "insurance" ? (
        <InsuranceForm quote={draft} onChange={setDraft} onImport={() => setImportSection("insurance")} />
      ) : null}
      {tab === "tours" ? <ToursForm quote={draft} onChange={setDraft} /> : null}
      {tab === "transfer" ? <TransfersForm quote={draft} onChange={setDraft} /> : null}
      {tab === "import" ? <ExternalQuoteImport quote={draft} onChange={setDraft} /> : null}
      {importSection ? (
        <QuoteImportModal
          quotes={quotes.filter((item) => item.id !== draft.id && !item.isIssue)}
          onClose={() => setImportSection(null)}
          onImport={importSectionFromQuote}
          description={`Selecione um orçamento salvo para importar ${importLabels[importSection]}. Os demais dados deste orçamento serão preservados.`}
          confirmLabel={`Importar ${importLabels[importSection]}`}
        />
      ) : null}
    </div>
  );
}
function TripForm({
  quote,
  settings,
  onChange,
}: {
  quote: Quote;
  settings: AppSettings;
  onChange: (q: Quote) => void;
}) {
  const installmentOptions = settings.installmentRates.map(
    (rate, index) => `${index + 1}x - ${rate.toFixed(2).replace(".", ",")}%`,
  );
  const calculatedPayment = installmentPrice(quote.cashPrice, quote.installments);
  const calculation = installmentCalculation(quote.cashPrice, quote.installments);
  const updatePricing = (cashPrice: number, installments: string) =>
    onChange({
      ...quote,
      cashPrice,
      installments,
      paymentOption: installmentPrice(cashPrice, installments),
    });

  return (
    <div className="grid gap-4">
      <Panel title="Dados da viagem">
        <div className="trip-data-form">
          <Field label="Nome do cliente">
            <input
              className="input"
              placeholder="Opcional"
              value={quote.client}
              onChange={(e) => onChange({ ...quote, client: e.target.value })}
            />
            <small>Dê preferência para o primeiro nome do cliente</small>
          </Field>
          <Field label="Destino">
            <input
              className="input"
              placeholder="Informe o destino do orçamento"
              value={quote.destination}
              onChange={(e) =>
                onChange({ ...quote, destination: e.target.value })
              }
            />
            <small>Destino principal que será exibido no orçamento</small>
          </Field>
          <DateRangePicker
            helper="Selecione as datas de início e fim da viagem"
            start={quote.startDate}
            end={quote.endDate}
            onChange={(startDate, endDate) =>
              onChange({ ...quote, startDate, endDate })
            }
          />
          <div className="trip-values-control">
            <span>
              <b>Mostrar valores</b>
              <small>Exibir os valores dos itens no documento gerado</small>
            </span>
            <label className="switch" aria-label="Mostrar valores no documento">
              <input
                type="checkbox"
                checked={quote.showValues}
                onChange={(e) => onChange({ ...quote, showValues: e.target.checked })}
              />
              <span aria-hidden="true" />
            </label>
          </div>
          <div className="trip-pricing-grid">
            <Field label="Preço à vista">
              <CurrencyInput value={quote.cashPrice} onChange={(cashPrice) => updatePricing(cashPrice, quote.installments)} />
            </Field>
            <Field label="Complemento do preço (ex.: por pessoa em apartamento duplo)">
              <input className="input" maxLength={80} value={quote.priceNote ?? ""} onChange={(e) => onChange({ ...quote, priceNote: e.target.value })} />
            </Field>
            <Field label="Quantidade máxima de parcelas">
              <select className="input" value={quote.installments} onChange={(e) => updatePricing(quote.cashPrice, e.target.value)}>
                <option value="">Selecione as parcelas</option>
                {installmentOptions.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            </Field>
            <Field label="Preço parcelado">
              <input className="input" placeholder="Selecione as parcelas" value={calculatedPayment} readOnly aria-readonly="true" />
              {calculation ? (
                <small>
                  {calculation.installments}x de {money(calculation.installmentValue)} ({calculation.rate.toFixed(2).replace(".", ",")}%)
                </small>
              ) : null}
            </Field>
          </div>
          <Field label="Informações adicionais" className="trip-notes-field">
            <textarea
              className="input trip-notes"
              placeholder="Adicione informações adicionais ao cliente"
              value={quote.notes}
              onChange={(e) => onChange({ ...quote, notes: e.target.value })}
            />
            <small>Opcional</small>
          </Field>
        </div>
      </Panel>
      <Panel title="QR Code">
        <div className="trip-values-control">
          <span><b>Mostrar QR Code</b><small>Adicionar um QR Code ao documento gerado</small></span>
          <label className="switch" aria-label="Mostrar QR Code">
            <input type="checkbox" checked={quote.qrCode} onChange={(e) => onChange({ ...quote, qrCode: e.target.checked })} />
            <span aria-hidden="true" />
          </label>
        </div>
      </Panel>
      {quote.qrCode ? (
        <Panel title="Conteúdo do QR Code">
          <div className="form-grid">
            <Field label="Conteúdo do QR Code">
              <input className="input" placeholder="Texto ou link a ser codificado" value={quote.qrContent} onChange={(e) => onChange({ ...quote, qrContent: e.target.value })} />
            </Field>
            <Field label="Legenda">
              <input className="input" placeholder="Subtítulo do QR Code" value={quote.qrCaption} onChange={(e) => onChange({ ...quote, qrCaption: e.target.value })} />
            </Field>
          </div>
          <div className="qr-box mt-4">QR</div>
          <p className="mt-2 text-sm text-[#9fc8ee]">{quote.qrCaption}</p>
        </Panel>
      ) : null}
    </div>
  );
}
function DateRangePicker({
  label = "Data da viagem",
  helper,
  start,
  end,
  onChange,
}: {
  label?: string;
  helper?: string;
  start: string;
  end: string;
  onChange: (start: string, end: string) => void;
}) {
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  const initial = start ? new Date(`${start}T12:00:00`) : new Date();
  const [cursor, setCursor] = useState(new Date(initial.getFullYear(), initial.getMonth(), 1));
  const iso = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const shortDate = (value: string) =>
    value ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" }) : "";
  const select = (value: string) => {
    if (!start || end || value < start) onChange(value, "");
    else {
      onChange(start, value);
      setOpen(false);
    }
  };
  const month = (offset: number) => {
    const date = new Date(cursor.getFullYear(), cursor.getMonth() + offset, 1);
    const firstDay = date.getDay();
    const count = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    const days = Array.from({ length: 42 }, (_, index) => {
      const day = index - firstDay + 1;
      return day > 0 && day <= count ? day : null;
    });
    return (
      <div className="range-month" key={offset}>
        <strong>{date.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</strong>
        <div className="range-weekdays">{["dom", "seg", "ter", "qua", "qui", "sex", "sáb"].map((day) => <span key={day}>{day}</span>)}</div>
        <div className="range-days">
          {days.map((day, index) => {
            if (!day) return <span key={`empty-${index}`} />;
            const value = iso(new Date(date.getFullYear(), date.getMonth(), day));
            const selected = value === start || value === end;
            const inRange = Boolean(start && end && value > start && value < end);
            return <button type="button" key={value} className={`${selected ? "range-selected" : ""} ${inRange ? "range-between" : ""}`} onClick={() => select(value)} aria-label={new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR")}>{day}</button>;
          })}
        </div>
      </div>
    );
  };
  return (
    <div className="date-range-field" ref={rootRef}>
      <label htmlFor={fieldId}>{label}</label>
      <button id={fieldId} type="button" className="input date-range-trigger" onClick={() => setOpen(true)} aria-expanded={open}>
        <span aria-hidden="true">□</span>
        {start ? `${shortDate(start)}${end ? ` – ${shortDate(end)}` : " – selecione a volta"}` : "Selecione ida e volta"}
      </button>
      {helper ? <small>{helper}</small> : null}
      {open ? (
        <div className="date-range-popover">
          <div className="range-navigation">
            <button type="button" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))} aria-label="Meses anteriores">‹</button>
            <button type="button" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))} aria-label="Próximos meses">›</button>
          </div>
          <div className="range-months">{month(0)}{month(1)}</div>
          <p>{!start || end ? "Selecione a data de ida" : "Agora selecione a data de volta"}</p>
        </div>
      ) : null}
    </div>
  );
}
function SingleDatePicker({ label, value, onChange, manual = false, helper, placeholder = "Selecione uma data" }: { label: string; value: string; onChange: (value: string) => void; manual?: boolean; helper?: string; placeholder?: string }) {
  const fieldId = useId();
  const selected = value ? new Date(`${value}T12:00:00`) : new Date();
  const [open, setOpen] = useState(false);
  const [typedDate, setTypedDate] = useState(value ? selected.toLocaleDateString("pt-BR") : "");
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => setTypedDate(value ? new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR") : ""), [value]);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  const [cursor, setCursor] = useState(new Date(selected.getFullYear(), selected.getMonth(), 1));
  const calendarMonth = (offset: number) => {
    const monthDate = new Date(cursor.getFullYear(), cursor.getMonth() + offset, 1);
    const firstDay = monthDate.getDay();
    const count = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0).getDate();
    const days = Array.from({ length: 42 }, (_, index) => {
      const day = index - firstDay + 1;
      return day > 0 && day <= count ? day : null;
    });
    return (
      <div className="range-month" key={offset}>
        <strong>{monthDate.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</strong>
        <div className="range-weekdays">{["dom", "seg", "ter", "qua", "qui", "sex", "sáb"].map((day) => <span key={day}>{day}</span>)}</div>
        <div className="range-days">
          {days.map((day, index) => {
            if (!day) return <span key={`empty-${index}`} />;
            const isoDay = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
            return <button type="button" key={isoDay} className={isoDay === value ? "range-selected" : ""} onClick={() => { onChange(isoDay); setOpen(false); }}>{day}</button>;
          })}
        </div>
      </div>
    );
  };
  return (
    <div className={`single-date-field ${manual ? "manual-date-field" : ""} ${open ? "date-open" : ""}`} ref={rootRef}>
      <label htmlFor={fieldId}>{label}</label>
      {manual ? <div className="manual-date-control" onClick={() => setOpen(true)}>
        <input id={fieldId} className="input" inputMode="numeric" onFocus={() => setOpen(true)} onClick={() => setOpen(true)} aria-label={label} aria-expanded={open} onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); } }} placeholder={placeholder} value={typedDate} onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, "").slice(0, 8);
          const masked = digits.length > 4 ? `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}` : digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
          setTypedDate(masked);
          if (!digits) onChange("");
          if (digits.length === 8) {
            const day = Number(digits.slice(0, 2)); const month = Number(digits.slice(2, 4)); const year = Number(digits.slice(4));
            const parsed = new Date(year, month - 1, day);
            if (parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day) onChange(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
          }
        }} />
        <button type="button" onClick={(event) => { event.stopPropagation(); setOpen((current) => !current); }} aria-label="Abrir calendário" aria-expanded={open}>□</button>
       </div> : <button id={fieldId} type="button" className="input date-range-trigger" onClick={() => setOpen(true)} aria-expanded={open}>
          <span aria-hidden="true">□</span>
          {value ? selected.toLocaleDateString("pt-BR") : placeholder}
        </button>}
      {helper ? <small>{helper}</small> : null}
      {open ? <div className="date-range-popover single-date-popover standardized-date-popover">
        <div className="range-navigation">
          <button type="button" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))} aria-label="Meses anteriores">‹</button>
          <button type="button" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))} aria-label="Próximos meses">›</button>
        </div>
        <div className="range-months">{calendarMonth(0)}{calendarMonth(1)}</div>
        <p>Selecione uma data</p>
      </div> : null}
    </div>
  );
}
function FlightsForm({
  quote,
  onChange,
  onImport,
}: {
  quote: Quote;
  onChange: (q: Quote) => void;
  onImport?: () => void;
}) {
  const [showReturn, setShowReturn] = useState(() => Boolean(quote.flightBack.code || quote.flightBack.from || quote.flightBack.to || quote.flightBack.date || quote.flightBackSegments?.length));
  return (
    <div className="flight-booking">
      <div className="flight-booking-bar">
        <div className="flight-booking-title"><PlaneSparkIcon /><strong>Reservas de voo</strong></div>
        <div>
          <button className="dark-mini" type="button" onClick={() => {
            if (!showReturn) setShowReturn(true);
            else onChange({ ...quote, flightBackSegments: [...(quote.flightBackSegments ?? []), inheritFlightBaggage({ ...emptyFlight(), segmentId: uid() }, quote.flightBack, true)] });
          }}><PlusIcon /> {showReturn ? "Adicionar conexão" : "Nova viagem de volta"}</button>
          {onImport ? <button className="dark-mini" type="button" onClick={onImport}><DownloadIcon /> Importar</button> : null}
        </div>
      </div>
      <CompactFlightBlock
        title="Viagem de ida"
        flight={quote.flightOut}
        onChange={(flightOut) => onChange({ ...quote, flightOut })}
        segments={quote.flightOutSegments ?? []}
        onSegmentsChange={(flightOutSegments) => onChange({ ...quote, flightOutSegments })}
      />
      {showReturn ? <CompactFlightBlock title="Viagem de volta" flight={quote.flightBack} onChange={(flightBack) => onChange({ ...quote, flightBack })} segments={quote.flightBackSegments ?? []} onSegmentsChange={(flightBackSegments) => onChange({ ...quote, flightBackSegments })} onRemove={() => { onChange({ ...quote, flightBack: emptyFlight(), flightBackSegments: [] }); setShowReturn(false); }} /> : null}
    </div>
  );
}
function CompactFlightBlock({ title, flight, onChange, segments, onSegmentsChange, onRemove, showSummary = true }: { title: string; flight: Flight; onChange: (flight: Flight) => void; segments: Flight[]; onSegmentsChange: (segments: Flight[]) => void; onRemove?: () => void; showSummary?: boolean }) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const changePassengers = (passengers: Passenger[]) => onChange(syncPassengerBaggage({ ...flight, passengers }));
  const searchAirline = () => {
    const code = flight.code.trim().toUpperCase();
    const prefix = code.slice(0, 2);
    const airline = resolveAirline("", code);
    onChange({ ...flight, code, airline: airline?.name || flight.airline });
  };
  return (
    <section className="compact-flight-panel">
      <div className="compact-flight-heading">
        <h2><PlaneSparkIcon /> {title}</h2>
        <div className="compact-flight-heading-actions">
          <button type="button" className="flight-trash" onClick={onRemove || (() => onChange({ ...emptyFlight(), passengers: flight.passengers }))} aria-label={onRemove ? `Remover ${title}` : `Limpar ${title}`} title={onRemove ? "Remover viagem" : "Limpar viagem"}><TrashIcon /></button>
          <button type="button" className="flight-collapse" onClick={() => setExpanded((value) => !value)} aria-label={`${expanded ? "Recolher" : "Expandir"} ${title}`} aria-expanded={expanded}><ChevronIcon expanded={!expanded} /></button>
        </div>
      </div>
      {expanded ? <div className="compact-flight-layout">
        <div className="compact-flight-main">
          <div className="flight-search-row">
            <div className="compact-flight-fields">
              <Field label="Código do voo"><input className="input" placeholder="IATA (ex.: AD4191)" value={flight.code} onChange={(event) => onChange({ ...flight, code: event.target.value.toUpperCase() })} /></Field>
              <SingleDatePicker label="Data de partida" value={flight.date} onChange={(date) => onChange({ ...flight, date })} placeholder="Data de saída do voo" />
            </div>
            <div className="compact-flight-actions">
              <button className="light-mini" type="button" onClick={searchAirline}><SearchIcon /> Pesquisar</button>
              <button className="light-mini" type="button" onClick={() => setDetailsOpen((value) => !value)} aria-expanded={detailsOpen}><PlusIcon /> Adicionar</button>
            </div>
          </div>
          {detailsOpen ? <div className="flight-extra-fields">
              <Field label="Origem"><AirportInput value={flight.from} onChange={(from) => onChange({ ...flight, from })} /></Field>
              <Field label="Destino"><AirportInput value={flight.to} onChange={(to) => onChange({ ...flight, to })} /></Field>
              <Field label="Partida"><TimeInput value={flight.departTime} onChange={(departTime) => onChange({ ...flight, departTime })} /></Field>
              <Field label="Chegada"><TimeInput value={flight.arriveTime} onChange={(arriveTime) => onChange({ ...flight, arriveTime })} /></Field>
            </div> : null}
          {showSummary ? <FlightSummaryCard flight={flight} onChange={onChange} onRemove={() => onChange({ ...emptyFlight(), passengers: flight.passengers })} /> : null}
          {segments.length || detailsOpen ? <div className="flight-segments">
            {segments.map((segment, index) => <div className="flight-connected-segment" key={segment.segmentId ?? index}><div className="flight-route-connector"><span aria-hidden="true">↔</span><strong>{layoverLabel(index ? segments[index - 1] : flight, segment)}</strong></div><FlightSegmentCard segment={segment} index={index + 2} onChange={(next) => onSegmentsChange(segments.map((item, itemIndex) => itemIndex === index ? next : item))} onRemove={() => onSegmentsChange(segments.filter((_, itemIndex) => itemIndex !== index))} /></div>)}
            <button className="light-mini add-flight-segment" type="button" onClick={() => onSegmentsChange([...segments, inheritFlightBaggage({ ...emptyFlight(), segmentId: uid() }, flight, true)])}>＋ Adicionar trecho</button>
          </div> : null}
        </div>
        <div className="compact-passenger-panel">
          <div className="compact-passenger-list">
            {flight.passengers.map((passenger, index) => <div className="compact-passenger" key={passenger.id}>
              <div className="compact-passenger-heading">
                <small>Passageiro {index + 1}</small>
                {index > 0 ? <button type="button" aria-label={`Remover passageiro ${index + 1}`} title="Remover passageiro" onClick={() => changePassengers(flight.passengers.filter((item) => item.id !== passenger.id))}><TrashIcon /></button> : null}
              </div>
              <label><span className="sr-only">Sobrenome</span><input className="compact-passenger-name" aria-label={`Sobrenome do passageiro ${index + 1}`} placeholder="Sobrenome" value={passenger.surname} onChange={(e) => changePassengers(flight.passengers.map((item) => item.id === passenger.id ? { ...item, surname: e.target.value } : item))} /></label>
              <label><span className="sr-only">Nome</span><input className="compact-passenger-name compact-passenger-first" aria-label={`Nome do passageiro ${index + 1}`} placeholder="Nome" value={passenger.name} onChange={(e) => changePassengers(flight.passengers.map((item) => item.id === passenger.id ? { ...item, name: e.target.value } : item))} /></label>
              <div className="passenger-counts">
                <FlightCountInput kind="checked" label={`Bagagens despachadas do passageiro ${index + 1}`} value={passenger.checkedBags} onChange={(checkedBags) => changePassengers(flight.passengers.map((item) => item.id === passenger.id ? { ...item, checkedBags } : item))} />
                <FlightCountInput kind="carry" label={`Bagagens de mão do passageiro ${index + 1}`} value={passenger.carryOnBags} onChange={(carryOnBags) => changePassengers(flight.passengers.map((item) => item.id === passenger.id ? { ...item, carryOnBags } : item))} />
                <FlightCountInput kind="backpack" label={`Mochilas do passageiro ${index + 1}`} value={passenger.backpacks} onChange={(backpacks) => changePassengers(flight.passengers.map((item) => item.id === passenger.id ? { ...item, backpacks } : item))} />
              </div>
            </div>)}
          </div>
          <button className="light-mini add-passenger" type="button" onClick={() => changePassengers([...flight.passengers, defaultPassenger()])}><PlusIcon /> Adicionar passageiro</button>
          <div className="compact-baggage">
            <label className="flight-baggage-row"><span><FlightBagIcon kind="checked" />Bagagens despachadas até</span><span className="flight-weight-field"><input type="number" min="0" aria-label="Peso máximo da bagagem despachada em kg" value={flight.checkedBagWeight} onChange={(e) => onChange({ ...flight, checkedBagWeight: Number(e.target.value) })} /><small>kg</small></span></label>
            <label className="flight-baggage-row"><span><FlightBagIcon kind="carry" />Bagagens de mão até</span><span className="flight-weight-field"><input type="number" min="0" aria-label="Peso máximo da bagagem de mão em kg" value={flight.carryOnWeight} onChange={(e) => onChange({ ...flight, carryOnWeight: Number(e.target.value) })} /><small>kg</small></span></label>
            <label className="flight-baggage-row"><span><FlightBagIcon kind="pet" />Pets</span><input className="flight-small-number" type="number" min="0" aria-label="Quantidade de pets" value={flight.pets} onChange={(e) => onChange({ ...flight, pets: Number(e.target.value) })} /></label>
            <label className="flight-baggage-row"><span><FlightBagIcon kind="refund" />Reembolsável</span><span className="switch flight-refund-switch"><input type="checkbox" checked={flight.refundable} onChange={(e) => onChange({ ...flight, refundable: e.target.checked })} /><span aria-hidden="true" /></span></label>
          </div>
        </div>
      </div> : null}
    </section>
  );
}
type FlightBagKind = "checked" | "carry" | "backpack" | "pet" | "refund";
function FlightBagIcon({ kind }: { kind: FlightBagKind }) {
  const common = { width: 17, height: 17, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true as const };
  if (kind === "pet") return <svg {...common}><circle cx="7" cy="7" r="1" /><circle cx="12" cy="5" r="1" /><circle cx="17" cy="7" r="1" /><path d="M8 16c0-2 2-4 4-4s4 2 4 4c0 2-1 3-2.5 3-.8 0-1-.5-1.5-.5s-.7.5-1.5.5C9 19 8 18 8 16Z" /></svg>;
  if (kind === "refund") return <svg {...common}><path d="M8 7 4 11l4 4M4 11h10a6 6 0 0 1 0 12" /></svg>;
  if (kind === "carry") return <svg {...common}><rect x="4" y="7" width="16" height="13" rx="2" /><path d="M9 7V5a3 3 0 0 1 6 0v2M4 11h16M9 11v9m6-9v9" /></svg>;
  if (kind === "backpack") return <svg {...common}><rect x="5" y="6" width="14" height="15" rx="3" /><path d="M9 6V4a3 3 0 0 1 6 0v2M8 11h8v6H8zM3 10v7m18-7v7" /></svg>;
  return <svg {...common}><rect x="5" y="7" width="14" height="13" rx="2" /><path d="M9 7V5a3 3 0 0 1 6 0v2M8 10v7m4-7v7m4-7v7M7 20v2m10-2v2M2 11v6m20-6v6" /></svg>;
}
function FlightCountInput({ kind, label, value, onChange }: { kind: FlightBagKind; label: string; value: number; onChange: (value: number) => void }) {
  return <label className="flight-count-field" title={label}><FlightBagIcon kind={kind} /><input type="number" min="0" aria-label={label} value={value} onChange={(event) => onChange(Number(event.target.value))} /></label>;
}
function FlightSummaryCard({ flight, onChange, label = "Voo", onRemove }: { flight: Flight; onChange: (flight: Flight) => void; label?: string; onRemove?: () => void }) {
  const durationLabel = (() => {
    if (!flight.departTime || !flight.arriveTime) return "";
    const [startHour, startMinute] = flight.departTime.split(":").map(Number);
    const [endHour, endMinute] = flight.arriveTime.split(":").map(Number);
    let minutes = endHour * 60 + endMinute - (startHour * 60 + startMinute);
    if (minutes < 0) minutes += 1440;
    return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}min`;
  })();
  return <article className="flight-result-card">
    <div className="flight-result-meta">
      <label className="flight-result-code-field"><span>{label}</span><input className="flight-result-code" aria-label={`Código do ${label.toLowerCase()}`} placeholder="Código do Voo" value={flight.code} onChange={(event) => {
        const code = event.target.value.toUpperCase();
        const airline = resolveAirline("", code);
        onChange({ ...flight, code, airline: airline?.name || flight.airline });
      }} /></label>
      <select className="flight-result-class" aria-label={`Classe do ${label.toLowerCase()}`} value={flight.cabinClass || ""} onChange={(event) => onChange({ ...flight, cabinClass: event.target.value })}><option value="">Classe do voo</option><option>Primeira Classe</option><option>Executiva</option><option>Econômica Premium</option><option>Econômica</option></select>
      <select className="flight-result-airline" aria-label={`Companhia aérea do ${label.toLowerCase()}`} value={flight.airline} onChange={(event) => onChange({ ...flight, airline: event.target.value })}><option value="">Companhia aérea</option>{flight.airline && !flightAirlines.includes(flight.airline) ? <option value={flight.airline}>{flight.airline}</option> : null}{flightAirlines.map((airline) => <option key={airline} value={airline}>{airline}</option>)}</select>
      {onRemove ? <button type="button" className="flight-card-remove" aria-label={`Remover ${label}`} title="Remover voo" onClick={onRemove}><TrashIcon /></button> : null}
    </div>
    <div className="flight-result-route">
      <div className="flight-result-edit-column"><label>Saindo</label><TimeInput value={flight.departTime} placeholder="—:—" onChange={(departTime) => onChange({ ...flight, departTime })} /><div className="flight-result-airport"><PlaneSparkIcon /><AirportInput value={flight.from} placeholder="Partida" onChange={(from) => onChange({ ...flight, from })} /></div><SingleDatePicker manual label="Data de saída" placeholder="Selecione uma data" value={flight.date} onChange={(date) => onChange({ ...flight, date })} /></div>
      <div className="flight-result-edit-column"><label>Chegada {durationLabel ? <em>({durationLabel})</em> : null}</label><TimeInput value={flight.arriveTime} placeholder="—:—" onChange={(arriveTime) => onChange({ ...flight, arriveTime })} /><div className="flight-result-airport"><PlaneSparkIcon /><AirportInput value={flight.to} placeholder="Destino" onChange={(to) => onChange({ ...flight, to })} /></div><SingleDatePicker manual label="Data de chegada" placeholder="Selecione uma data" value={flight.arrivalDate || flight.date} onChange={(arrivalDate) => onChange({ ...flight, arrivalDate })} /></div>
    </div>
  </article>;
}
const flightAirlines: string[] = registeredAirlines.map((airline) => airline.name);
function AirlinePicker({ value, onChange }: { value: string; onChange: (airline: string) => void }) {
  const registeredName = flightAirlines.find((name) => normalizedAirlineName(name) === normalizedAirlineName(value));
  const [customMode, setCustomMode] = useState(() => Boolean(value && !registeredName));
  return <div className="airline-picker-field">
    <select className="input" aria-label="Companhia aérea" value={customMode || (value && !registeredName) ? "__custom__" : registeredName || ""} onChange={(event) => {
      if (event.target.value === "__custom__") { setCustomMode(true); onChange(""); }
      else { setCustomMode(false); onChange(event.target.value); }
    }}>
      <option value="">Selecione uma companhia</option>
      {flightAirlines.map((airline) => <option key={airline} value={airline}>{airline}</option>)}
      <option value="__custom__">Outra companhia...</option>
    </select>
    {customMode || (value && !registeredName) ? <input className="input" aria-label="Nome da outra companhia aérea" placeholder="Digite o nome da companhia" value={value} onChange={(event) => onChange(event.target.value)} autoFocus /> : null}
  </div>;
}
function FlightConfigFields({ flight, onChange }: { flight: Flight; onChange: (flight: Flight) => void }) {
  return <div className="flight-segment-grid flight-segment-config">
    <Field label="Código do voo"><input className="input" placeholder="IATA (ex.: AD4191)" value={flight.code} onChange={(event) => onChange({ ...flight, code: event.target.value.toUpperCase() })} /></Field>
    <Field label="Classe do voo"><select className="input" value={flight.cabinClass ?? "Econômica"} onChange={(event) => onChange({ ...flight, cabinClass: event.target.value })}><option>Primeira Classe</option><option>Executiva</option><option>Econômica Premium</option><option>Econômica</option></select></Field>
    <Field label="Companhia aérea"><AirlinePicker value={flight.airline} onChange={(airline) => onChange({ ...flight, airline })} /></Field>
  </div>;
}
function FlightSegmentCard({ segment, index, onChange, onRemove }: { segment: Flight; index: number; onChange: (flight: Flight) => void; onRemove: () => void }) {
  return <div className="flight-segment-card">
    <FlightConfigFields flight={segment} onChange={onChange} />
    <FlightSummaryCard flight={segment} onChange={onChange} label={`Trecho ${index}`} onRemove={onRemove} />
  </div>;
}
function FlightBlock({
  title,
  flight,
  onChange,
}: {
  title: string;
  flight: Flight;
  onChange: (flight: Flight) => void;
}) {
  const changePassengers = (passengers: Passenger[]) => onChange(syncPassengerBaggage({ ...flight, passengers }));
  return (
    <Panel title={title}>
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <div className="form-grid">
          <Field label="Código do voo">
            <input
              className="input"
              placeholder="Ex.: LA3576"
              value={flight.code}
              onChange={(e) => onChange({ ...flight, code: e.target.value })}
            />
          </Field>
          <Field label="Companhia">
            <input
              className="input"
              placeholder="Ex.: LATAM"
              value={flight.airline}
              onChange={(e) => onChange({ ...flight, airline: e.target.value })}
            />
          </Field>
          <Field label="Saindo">
            <AirportInput value={flight.from} onChange={(from) => onChange({ ...flight, from })} />
          </Field>
          <Field label="Chegada">
            <AirportInput value={flight.to} onChange={(to) => onChange({ ...flight, to })} />
          </Field>
          <Field label="Partida">
            <TimeInput value={flight.departTime} onChange={(departTime) => onChange({ ...flight, departTime })} />
          </Field>
          <Field label="Chegada">
            <TimeInput value={flight.arriveTime} onChange={(arriveTime) => onChange({ ...flight, arriveTime })} />
          </Field>
          <div className="flight-search-actions">
            <button className="light-mini" type="button" onClick={() => {
              const airline = resolveAirline(flight.airline, flight.code);
              onChange({ ...flight, airline: airline?.name || flight.airline });
            }}>
              Pesquisar
            </button>
          </div>
        </div>
        <div className="passenger-box grid gap-3">
          {flight.passengers.map((passenger, index) => (
            <div key={passenger.id} className="grid gap-2 border-b border-[#1c3148] pb-3">
              <div className="flex items-center justify-between"><strong>Passageiro {index + 1}</strong>{flight.passengers.length > 1 ? <button className="danger-mini" type="button" onClick={() => changePassengers(flight.passengers.filter((item) => item.id !== passenger.id))}>Remover</button> : null}</div>
              <div className="grid grid-cols-2 gap-2">
                <input aria-label={`Nome do passageiro ${index + 1}`} className="input" placeholder="Nome" value={passenger.name} onChange={(e) => onChange({ ...flight, passengers: flight.passengers.map((item) => item.id === passenger.id ? { ...item, name: e.target.value } : item) })} />
                <input aria-label={`Sobrenome do passageiro ${index + 1}`} className="input" placeholder="Sobrenome" value={passenger.surname} onChange={(e) => onChange({ ...flight, passengers: flight.passengers.map((item) => item.id === passenger.id ? { ...item, surname: e.target.value } : item) })} />
              </div>
              <input aria-label={`E-ticket do passageiro ${index + 1}`} className="input" placeholder="E-ticket (opcional)" value={passenger.ticket} onChange={(e) => onChange({ ...flight, passengers: flight.passengers.map((item) => item.id === passenger.id ? { ...item, ticket: e.target.value } : item) })} />
              <div className="grid grid-cols-3 gap-2">
                <Stepper label="Despachadas" value={passenger.checkedBags} onChange={(checkedBags) => changePassengers(flight.passengers.map((item) => item.id === passenger.id ? { ...item, checkedBags } : item))} />
                <Stepper label="Mão" value={passenger.carryOnBags} onChange={(carryOnBags) => changePassengers(flight.passengers.map((item) => item.id === passenger.id ? { ...item, carryOnBags } : item))} />
                <Stepper label="Mochilas" value={passenger.backpacks} onChange={(backpacks) => changePassengers(flight.passengers.map((item) => item.id === passenger.id ? { ...item, backpacks } : item))} />
              </div>
            </div>
          ))}
          <button className="dark-mini" type="button" onClick={() => changePassengers([...flight.passengers, defaultPassenger()])}>＋ Adicionar passageiro</button>
          <div className="grid grid-cols-2 gap-2">
            <Stepper label="Pets" value={flight.pets} onChange={(pets) => onChange({ ...flight, pets })} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Despachada até (kg)"><input className="input" type="number" placeholder="Ex.: 23" value={flight.checkedBagWeight || ""} onChange={(e) => onChange({ ...flight, checkedBagWeight: Number(e.target.value) })} /></Field>
            <Field label="Mão até (kg)"><input className="input" type="number" placeholder="Ex.: 10" value={flight.carryOnWeight || ""} onChange={(e) => onChange({ ...flight, carryOnWeight: Number(e.target.value) })} /></Field>
          </div>
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={flight.refundable}
              onChange={(e) =>
                onChange({ ...flight, refundable: e.target.checked })
              }
            />{" "}
            Reembolsável
          </label>
        </div>
      </div>
      <FlightTicket flight={flight} />
    </Panel>
  );
}
function CarsForm({
  quote,
  onChange,
  onImport,
}: {
  quote: Quote;
  onChange: (q: Quote) => void;
  onImport?: () => void;
}) {
  const [addressMode, setAddressMode] = useState<"pickup" | "return" | null>(
    null,
  );
  const car = quote.car;
  const saveAddress = (value: string) => {
    onChange({
      ...quote,
      car: {
        ...car,
        [addressMode === "pickup" ? "pickupAddress" : "returnAddress"]: value,
      },
    });
    setAddressMode(null);
  };
  return (
    <SectionBand icon="▱" title="Reservas de carro" action="Novo aluguel de carro" onAdd={() => onChange({ ...quote, carOptions: [...(quote.carOptions ?? []), blankQuote().car] })} onImport={onImport}>
      <Panel title="Locação 1">
        <div className="car-rental-form">
          <div className="car-field-wide"><DateRangePicker label="Datas da locação" start={car.pickupDate} end={car.returnDate} onChange={(pickupDate, returnDate) => onChange({ ...quote, car: { ...car, pickupDate, returnDate } })} /></div>
          <Field label="Horário de retirada">
            <TimeInput value={car.pickupTime} onChange={(pickupTime) => onChange({ ...quote, car: { ...car, pickupTime } })} />
          </Field>
          <Field label="Horário de devolução">
            <TimeInput value={car.returnTime} onChange={(returnTime) => onChange({ ...quote, car: { ...car, returnTime } })} />
          </Field>
          <Field label="Local de retirada">
            <button className="address-button" onClick={() => setAddressMode("pickup")}>{car.pickupAddress || "Adicionar endereço"} ✎</button>
          </Field>
          <Field label="Local de devolução">
            <button className="address-button" onClick={() => setAddressMode("return")}>{car.returnAddress || "Adicionar endereço"} ✎</button>
          </Field>
          <label className="car-switch-row"><span>Devolver o carro no mesmo endereço</span><span className="switch"><input type="checkbox" checked={car.sameLocation} onChange={(e) => onChange({ ...quote, car: { ...car, sameLocation: e.target.checked, returnAddress: e.target.checked ? car.pickupAddress : car.returnAddress } })} /><span /></span></label>
          <label className="car-switch-row"><span>Reembolsável</span><span className="switch"><input type="checkbox" checked={car.refundable} onChange={(e) => onChange({ ...quote, car: { ...car, refundable: e.target.checked } })} /><span /></span></label>
          <div className="car-field-wide"><Field label="Modelos">
            <input
              className="input"
              placeholder="Digite os modelos separados por vírgula"
              value={car.models}
              onChange={(e) =>
                onChange({ ...quote, car: { ...car, models: e.target.value } })
              }
            />
            <small>Informe o nome dos modelos separados por vírgula</small>
          </Field></div>
          <div className="car-field-wide"><Field label="Foto do carro (URL)">
            <input
              className="input"
              placeholder="https://exemplo.com/foto-do-carro.jpg"
              value={car.imageUrl ?? ""}
              onChange={(e) =>
                onChange({ ...quote, car: { ...car, imageUrl: e.target.value } })
              }
            />
            <small>Cole o link de uma foto do modelo; ela aparece no orçamento compartilhado</small>
          </Field></div>
          {car.imageUrl ? <div className="car-field-wide"><img className="car-photo-preview" src={car.imageUrl} alt="Prévia da foto do carro" loading="lazy" onError={(event) => { event.currentTarget.style.display = "none"; }} onLoad={(event) => { event.currentTarget.style.display = "block"; }} /></div> : null}
        </div>
        <div className="car-feature-grid">
          <CarFeatureCard icon="❉" active={car.airConditioning} label={car.airConditioning ? "Com ar condicionado" : "Sem ar condicionado"} onClick={() => onChange({ ...quote, car: { ...car, airConditioning: !car.airConditioning } })} />
          <CarFeatureCard icon="◇" active={car.airbag} label={car.airbag ? "Com airbag" : "Sem airbag"} onClick={() => onChange({ ...quote, car: { ...car, airbag: !car.airbag } })} />
          <CarFeatureCard icon="♙" active label={`${car.passengers || 1} passageiros`} onClick={() => onChange({ ...quote, car: { ...car, passengers: (car.passengers || 1) >= 9 ? 1 : (car.passengers || 1) + 1 } })} />
          <CarFeatureCard icon="▥" active label={`${car.doors || 1} portas`} onClick={() => onChange({ ...quote, car: { ...car, doors: (car.doors || 1) >= 5 ? 1 : (car.doors || 1) + 1 } })} />
          <CarFeatureCard icon="⚙" active={car.powerSteering} label={car.powerSteering ? "Direção elétrica" : "Direção manual"} onClick={() => onChange({ ...quote, car: { ...car, powerSteering: !car.powerSteering } })} />
          <CarFeatureCard icon="≋" active={car.automatic} label={car.automatic ? "Transmissão automática" : "Transmissão manual"} onClick={() => onChange({ ...quote, car: { ...car, automatic: !car.automatic } })} />
          <CarFeatureCard icon="◔" active={car.abs} label={car.abs ? "Com freio ABS" : "Sem freio ABS"} onClick={() => onChange({ ...quote, car: { ...car, abs: !car.abs } })} />
          <CarFeatureCard icon="▤" active={car.electricWindows} label={car.electricWindows ? "Vidros elétricos" : "Vidros manuais"} onClick={() => onChange({ ...quote, car: { ...car, electricWindows: !car.electricWindows } })} />
          <CarFeatureCard icon="♙" active={car.electricLocks} label={car.electricLocks ? "Trava elétrica" : "Trava manual"} onClick={() => onChange({ ...quote, car: { ...car, electricLocks: !car.electricLocks } })} />
        </div>
      </Panel>
      {(quote.carOptions ?? []).map((option, index) => <Panel key={index} title={`Locação ${index + 2}`}>
        <div className="form-grid">
          <DateRangePicker label="Período da locação" start={option.pickupDate} end={option.returnDate} onChange={(pickupDate, returnDate) => { const carOptions = [...(quote.carOptions ?? [])]; carOptions[index] = { ...option, pickupDate, returnDate }; onChange({ ...quote, carOptions }); }} />
          <Field label="Modelos"><input className="input" placeholder="Ex.: Econômico ou SUV compacto" value={option.models} onChange={(e) => { const carOptions = [...(quote.carOptions ?? [])]; carOptions[index] = { ...option, models: e.target.value }; onChange({ ...quote, carOptions }); }} /></Field>
          <Field label="Foto do carro (URL)"><input className="input" placeholder="https://exemplo.com/foto-do-carro.jpg" value={option.imageUrl ?? ""} onChange={(e) => { const carOptions = [...(quote.carOptions ?? [])]; carOptions[index] = { ...option, imageUrl: e.target.value }; onChange({ ...quote, carOptions }); }} /></Field>
          <Field label="Horário de retirada"><TimeInput value={option.pickupTime} onChange={(pickupTime) => { const carOptions = [...(quote.carOptions ?? [])]; carOptions[index] = { ...option, pickupTime }; onChange({ ...quote, carOptions }); }} /></Field>
          <Field label="Horário de devolução"><TimeInput value={option.returnTime} onChange={(returnTime) => { const carOptions = [...(quote.carOptions ?? [])]; carOptions[index] = { ...option, returnTime }; onChange({ ...quote, carOptions }); }} /></Field>
          <button className="danger-mini" type="button" onClick={() => onChange({ ...quote, carOptions: (quote.carOptions ?? []).filter((_, itemIndex) => itemIndex !== index) })}>Excluir opção</button>
        </div>
      </Panel>)}
      {addressMode ? (
        <AddressModal
          initial={
            addressMode === "pickup" ? car.pickupAddress : car.returnAddress
          }
          onClose={() => setAddressMode(null)}
          onSave={saveAddress}
        />
      ) : null}
    </SectionBand>
  );
}
type HotelPlace = { id: string; name: string; address: string; photoNames?: string[] };

function HotelPlaceField({ value, onChange, onSelect }: { value: string; onChange: (value: string) => void; onSelect: (place: HotelPlace) => void }) {
  const [places, setPlaces] = useState<HotelPlace[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const query = value.trim();
    if (query.length < 3) { setPlaces([]); setError(""); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true); setError("");
      try {
        const response = await fetch("/api/places/search", { method: "POST", cache: "no-store", signal: controller.signal, headers: JSON_MUTATION_HEADERS, body: JSON.stringify({ query }) });
        const data = await response.json() as { places?: HotelPlace[]; error?: string };
        if (!response.ok) throw new Error(data.error || "Pesquisa indisponível.");
        setPlaces(data.places ?? []); setOpen(true);
      } catch (requestError) {
        if (!controller.signal.aborted) { setPlaces([]); setError(requestError instanceof Error ? requestError.message : "Pesquisa indisponível."); setOpen(true); }
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }, 400);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [value]);
  return <div className="hotel-place-field">
    <input className="input" autoComplete="off" placeholder="Pesquise pelo nome do hotel" value={value} aria-autocomplete="list" aria-expanded={open} onFocus={() => setOpen(true)} onChange={(event) => { onChange(event.target.value); setOpen(true); }} />
    {loading ? <span className="hotel-place-loading">Pesquisando…</span> : null}
    {open && (places.length > 0 || error) ? <div className="hotel-place-results" role="listbox">
      {error ? <div className="hotel-place-message">{error}</div> : places.map((place) => <button key={place.id} type="button" role="option" className="hotel-place-option" onClick={() => { onSelect(place); setOpen(false); setPlaces([]); }}>
        {place.photoNames?.[0] ? <img src={`/api/places/photo?name=${encodeURIComponent(place.photoNames[0])}`} alt="" loading="lazy" /> : <span className="hotel-place-placeholder">▥</span>}
        <span><strong>{place.name}</strong><small>{place.address}</small></span>
      </button>)}
    </div> : null}
  </div>;
}

function syncPrimaryOption(quote: Quote, options: QuoteOption[]): Quote {
  const first = options[0];
  return first
    ? { ...quote, options, cashPrice: first.cashPrice, installments: first.installments, paymentOption: first.paymentOption }
    : { ...quote, options };
}
function OptionsForm({ quote, settings, onChange, onAdd }: { quote: Quote; settings: AppSettings; onChange: (q: Quote) => void; onAdd: () => void }) {
  const options = quote.options ?? [];
  const hotels = [quote.hotel, ...(quote.hotelOptions ?? [])];
  const installmentOptions = settings.installmentRates.map((rate, index) => `${index + 1}x - ${rate.toFixed(2).replace(".", ",")}%`);
  const update = (index: number, changes: Partial<QuoteOption>) => {
    const next = options.map((item, itemIndex) => {
      if (itemIndex !== index) return changes.recommended ? { ...item, recommended: false } : item;
      const merged = { ...item, ...changes };
      return { ...merged, paymentOption: installmentPrice(merged.cashPrice, merged.installments) };
    });
    onChange(syncPrimaryOption(quote, next));
  };
  const remove = (index: number) => {
    const next = options.filter((_, itemIndex) => itemIndex !== index);
    onChange(syncPrimaryOption(quote, next.length > 1 ? next : []));
  };
  const optionScope = (option: QuoteOption): Quote => ({
    ...quote,
    flightOut: option.flightOut ?? quote.flightOut,
    flightBack: option.flightBack ?? quote.flightBack,
    flightOutSegments: option.flightOutSegments ?? quote.flightOutSegments,
    flightBackSegments: option.flightBackSegments ?? quote.flightBackSegments,
    car: option.car ?? quote.car,
    insurance: option.insurance ?? quote.insurance,
    tours: option.tours ?? quote.tours,
    transfers: option.transfers ?? quote.transfers,
  });
  const setOverride = (index: number, kind: "flights" | "car" | "insurance" | "tours" | "transfers", enabled: boolean) => {
    const changes: Partial<QuoteOption> = enabled
      ? kind === "flights"
        ? { flightOut: { ...quote.flightOut }, flightBack: { ...quote.flightBack }, flightOutSegments: [...(quote.flightOutSegments ?? [])], flightBackSegments: [...(quote.flightBackSegments ?? [])] }
        : kind === "car"
          ? { car: { ...quote.car } }
          : kind === "insurance"
            ? { insurance: { ...quote.insurance } }
            : kind === "tours"
              ? { tours: quote.tours.map((tour) => ({ ...tour })) }
              : { transfers: quote.transfers.map((transfer) => ({ ...transfer })) }
      : kind === "flights"
        ? { flightOut: undefined, flightBack: undefined, flightOutSegments: undefined, flightBackSegments: undefined }
        : kind === "car"
          ? { car: undefined }
          : kind === "insurance"
            ? { insurance: undefined }
            : kind === "tours"
              ? { tours: undefined }
              : { transfers: undefined };
    update(index, changes);
  };
  return (
    <SectionBand icon="▥" title="Opções do orçamento" action="Adicionar opção" onAdd={onAdd}>
      <p className="text-sm text-slate-400">Cada opção tem a sua hospedagem (cadastrada na aba Hospedagens), o seu preço e as suas condições. Voos e demais serviços cadastrados nas outras abas são comuns a todas as opções. No link compartilhado o cliente vê as opções em destaque no topo da página e, ao escolher uma, todos os detalhes abaixo (aéreo, hospedagem, carro, seguro, passeios, transfer e valores) passam a ser os daquela opção.</p>
      {options.map((option, index) => {
        const calculation = installmentCalculation(option.cashPrice, option.installments);
        return (
          <Panel key={option.id} title={option.label || `Opção ${index + 1}`}>
            <div className="trip-pricing-grid">
              <Field label="Nome da opção">
                <input className="input" value={option.label} onChange={(e) => update(index, { label: e.target.value })} />
              </Field>
              <Field label="Hospedagem">
                <select className="input" value={option.hotelIndex} onChange={(e) => update(index, { hotelIndex: Number(e.target.value) })}>
                  {hotels.map((hotel, hotelIndex) => <option key={hotelIndex} value={hotelIndex}>{hotel.name || `Hospedagem ${hotelIndex + 1}`}</option>)}
                </select>
              </Field>
              <Field label="Preço à vista">
                <CurrencyInput value={option.cashPrice} onChange={(cashPrice) => update(index, { cashPrice })} />
              </Field>
              <Field label="Complemento do Pix (ex.: total para 2 adultos)">
                <input className="input" maxLength={60} value={option.pixNote ?? ""} onChange={(e) => update(index, { pixNote: e.target.value })} />
              </Field>
              <Field label="Quantidade máxima de parcelas">
                <select className="input" value={option.installments} onChange={(e) => update(index, { installments: e.target.value })}>
                  <option value="">Selecione as parcelas</option>
                  {installmentOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </Field>
              <Field label="Preço parcelado">
                <input className="input" value={option.paymentOption} readOnly aria-readonly="true" />
                {calculation ? <small>{calculation.installments}x de {money(calculation.installmentValue)}</small> : null}
              </Field>
            </div>
            <div className="trip-pricing-grid">
              <Field label="Parcelamento manual: nº de parcelas (opcional)">
                <input className="input" type="number" min={0} max={24} value={option.manualCount ?? ""} onChange={(e) => update(index, { manualCount: Number(e.target.value) || 0 })} />
              </Field>
              <Field label="Valor de cada parcela (substitui o cálculo)">
                <CurrencyInput value={option.manualValue ?? 0} onChange={(manualValue) => update(index, { manualValue })} />
              </Field>
              <Field label="Complemento (ex.: por pessoa)">
                <input className="input" value={option.manualNote ?? ""} onChange={(e) => update(index, { manualNote: e.target.value })} />
              </Field>
            </div>
            <Field label="Condições desta opção (cancelamento, observações)">
              <textarea className="input" rows={3} maxLength={1000} value={option.notes ?? ""} onChange={(e) => update(index, { notes: e.target.value })} />
            </Field>
            <div className="option-overrides">
              <p className="text-sm text-slate-400">Conteúdo próprio desta opção (opcional). Ao ativar, o conteúdo comum é copiado para a opção e passa a valer só para ela; ao desativar, a opção volta a herdar o conteúdo comum.</p>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={option.flightOut !== undefined} onChange={(e) => setOverride(index, "flights", e.target.checked)} /> Aéreo próprio
              </label>
              {option.flightOut !== undefined ? <FlightsForm quote={optionScope(option)} onChange={(q) => update(index, { flightOut: q.flightOut, flightBack: q.flightBack, flightOutSegments: q.flightOutSegments, flightBackSegments: q.flightBackSegments })} /> : null}
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={option.car !== undefined} onChange={(e) => setOverride(index, "car", e.target.checked)} /> Carro próprio
              </label>
              {option.car !== undefined ? <CarsForm quote={optionScope(option)} onChange={(q) => update(index, { car: q.car })} /> : null}
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={option.insurance !== undefined} onChange={(e) => setOverride(index, "insurance", e.target.checked)} /> Seguro próprio
              </label>
              {option.insurance !== undefined ? <InsuranceForm quote={optionScope(option)} onChange={(q) => update(index, { insurance: q.insurance })} /> : null}
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={option.tours !== undefined} onChange={(e) => setOverride(index, "tours", e.target.checked)} /> Passeios próprios
              </label>
              {option.tours !== undefined ? <ToursForm quote={optionScope(option)} onChange={(q) => update(index, { tours: q.tours })} /> : null}
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={option.transfers !== undefined} onChange={(e) => setOverride(index, "transfers", e.target.checked)} /> Transfers próprios
              </label>
              {option.transfers !== undefined ? <TransfersForm quote={optionScope(option)} onChange={(q) => update(index, { transfers: q.transfers })} /> : null}
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={Boolean(option.recommended)} onChange={(e) => update(index, { recommended: e.target.checked })} /> Recomendada
            </label>
            <button className="danger-mini" type="button" onClick={() => remove(index)}>Excluir opção</button>
          </Panel>
        );
      })}
    </SectionBand>
  );
}
function HotelsForm({
  quote,
  onChange,
  onImport,
}: {
  quote: Quote;
  onChange: (q: Quote) => void;
  onImport?: () => void;
}) {
  const h = quote.hotel;
  const [addressOpen, setAddressOpen] = useState(false);
  const [optionAddressIndex, setOptionAddressIndex] = useState<number | null>(null);
  const updateHotelOption = (index: number, changes: Partial<HotelReservation>) => {
    const hotelOptions = [...(quote.hotelOptions ?? [])];
    hotelOptions[index] = { ...hotelOptions[index], ...changes };
    onChange({ ...quote, hotelOptions });
  };
  return (
    <SectionBand
      icon="▥"
      title="Reservas de hospedagem"
      action="Nova hospedagem"
      onAdd={() => onChange({ ...quote, hotelOptions: [...(quote.hotelOptions ?? []), blankQuote().hotel] })}
      onImport={onImport}
    >
      <Panel title="Hospedagem 1">
        <div className="form-grid">
          <Field label="Hotel">
            <HotelPlaceField value={h.name} onChange={(name) => onChange({ ...quote, hotel: { ...h, name } })} onSelect={(place) => onChange({ ...quote, hotel: { ...h, name: place.name, address: place.address, photoNames: place.photoNames } })} />
          </Field>
          <Field label="Endereço">
            <button className="address-button" type="button" onClick={() => setAddressOpen(true)}>{h.address || "Adicionar endereço"} ✎</button>
          </Field>
          <DateRangePicker label="Período da hospedagem" start={h.checkin} end={h.checkout} onChange={(checkin, checkout) => onChange({ ...quote, hotel: { ...h, checkin, checkout } })} />
          <Field label="Horário de check-in">
            <TimeInput value={h.checkinTime} onChange={(checkinTime) => onChange({ ...quote, hotel: { ...h, checkinTime } })} />
          </Field>
          <Field label="Horário de check-out">
            <TimeInput value={h.checkoutTime} onChange={(checkoutTime) => onChange({ ...quote, hotel: { ...h, checkoutTime } })} />
          </Field>
          <Stepper
            label="Quartos"
            value={h.rooms}
            onChange={(rooms) => onChange({ ...quote, hotel: { ...h, rooms } })}
          />
          <Stepper
            label="Hóspedes"
            value={h.guests}
            onChange={(guests) =>
              onChange({ ...quote, hotel: { ...h, guests } })
            }
          />
          <label className="toggle-row">
            <input type="checkbox" checked={h.refundable} onChange={(e) => onChange({ ...quote, hotel: { ...h, refundable: e.target.checked } })} /> Reembolsável
          </label>
          <label className="toggle-row">
            <input type="checkbox" checked={h.breakfast} onChange={(e) => onChange({ ...quote, hotel: { ...h, breakfast: e.target.checked } })} /> Café da manhã incluso
          </label>
        </div>
      </Panel>
      {(quote.hotelOptions ?? []).map((option, index) => <Panel key={index} title={`Hospedagem ${index + 2}`}>
        <div className="form-grid">
          <Field label="Hotel"><HotelPlaceField value={option.name} onChange={(name) => updateHotelOption(index, { name })} onSelect={(place) => updateHotelOption(index, { name: place.name, address: place.address, photoNames: place.photoNames })} /></Field>
          <Field label="Endereço">
            <button className="address-button" type="button" onClick={() => setOptionAddressIndex(index)}>{option.address || "Adicionar endereço"} ✎</button>
          </Field>
          <DateRangePicker label="Período da hospedagem" start={option.checkin} end={option.checkout} onChange={(checkin, checkout) => updateHotelOption(index, { checkin, checkout })} />
          <Field label="Horário de check-in">
            <TimeInput value={option.checkinTime} onChange={(checkinTime) => updateHotelOption(index, { checkinTime })} />
          </Field>
          <Field label="Horário de check-out">
            <TimeInput value={option.checkoutTime} onChange={(checkoutTime) => updateHotelOption(index, { checkoutTime })} />
          </Field>
          <Stepper label="Quartos" value={option.rooms} onChange={(rooms) => updateHotelOption(index, { rooms })} />
          <Stepper label="Hóspedes" value={option.guests} onChange={(guests) => updateHotelOption(index, { guests })} />
          <label className="toggle-row">
            <input type="checkbox" checked={option.refundable} onChange={(e) => updateHotelOption(index, { refundable: e.target.checked })} /> Reembolsável
          </label>
          <label className="toggle-row">
            <input type="checkbox" checked={option.breakfast} onChange={(e) => updateHotelOption(index, { breakfast: e.target.checked })} /> Café da manhã incluso
          </label>
          <button className="danger-mini" type="button" onClick={() => onChange({ ...quote, hotelOptions: (quote.hotelOptions ?? []).filter((_, itemIndex) => itemIndex !== index) })}>Excluir opção</button>
        </div>
      </Panel>)}
      {addressOpen ? <AddressModal initial={h.address} onClose={() => setAddressOpen(false)} onSave={(address) => { onChange({ ...quote, hotel: { ...h, address } }); setAddressOpen(false); }} /> : null}
      {optionAddressIndex !== null && quote.hotelOptions?.[optionAddressIndex] ? <AddressModal initial={quote.hotelOptions[optionAddressIndex].address} onClose={() => setOptionAddressIndex(null)} onSave={(address) => { updateHotelOption(optionAddressIndex, { address }); setOptionAddressIndex(null); }} /> : null}
    </SectionBand>
  );
}
const MAX_QUOTE_PHOTOS = 12;
function isQuotePhotoUrl(value: string) {
  return value.length <= 2000 && /^https:\/\/[^\s"'<>]+$/i.test(value);
}
async function quotePhotoFileToDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Não foi possível processar a imagem.");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.82);
}
function PhotosForm({ quote, onChange }: { quote: Quote; onChange: (q: Quote) => void }) {
  const photos = quote.photos ?? [];
  const [urlsText, setUrlsText] = useState("");
  const [message, setMessage] = useState("");
  const [uploading, setUploading] = useState(false);
  const setPhotos = (next: string[]) => onChange({ ...quote, photos: next.slice(0, MAX_QUOTE_PHOTOS) });
  const addPhotos = (incoming: string[]) => {
    const merged = [...photos];
    let added = 0;
    for (const photo of incoming) {
      if (merged.length >= MAX_QUOTE_PHOTOS) break;
      if (!merged.includes(photo)) { merged.push(photo); added += 1; }
    }
    setPhotos(merged);
    return added;
  };
  const addUrls = () => {
    const candidates = urlsText.split(/[\s,;]+/).map((item) => item.trim()).filter(Boolean);
    const valid = candidates.filter(isQuotePhotoUrl);
    const added = addPhotos(valid);
    setUrlsText("");
    setMessage(
      added
        ? `${added} foto${added === 1 ? "" : "s"} adicionada${added === 1 ? "" : "s"}. Salve o orçamento para publicar no link compartilhado.`
        : candidates.length
          ? "Nenhuma URL válida nova: cole endereços https de imagem (Visual, hotelDO, Azul Viagens) que ainda não estejam na galeria."
          : "Cole pelo menos uma URL de imagem.",
    );
  };
  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    setMessage("");
    try {
      const dataUrls: string[] = [];
      for (const file of Array.from(files).slice(0, MAX_QUOTE_PHOTOS)) {
        if (!file.type.startsWith("image/")) continue;
        const dataUrl = await quotePhotoFileToDataUrl(file);
        if (dataUrl.length <= 2_000_000) dataUrls.push(dataUrl);
      }
      const added = addPhotos(dataUrls);
      setMessage(added ? `${added} foto${added === 1 ? "" : "s"} enviada${added === 1 ? "" : "s"}. Salve o orçamento para publicar no link compartilhado.` : "Nenhuma imagem válida foi adicionada (limite de 12 fotos por orçamento).");
    } catch {
      setMessage("Não foi possível processar uma das imagens. Tente outro arquivo.");
    } finally {
      setUploading(false);
    }
  };
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= photos.length) return;
    const next = [...photos];
    [next[index], next[target]] = [next[target], next[index]];
    setPhotos(next);
  };
  const makeCover = (index: number) => setPhotos([photos[index], ...photos.filter((_, itemIndex) => itemIndex !== index)]);
  return (
    <div className="grid gap-4">
      <Panel title="Fotos — galeria do link compartilhado">
        <p className="text-sm text-slate-400">
          Cole as URLs das fotos da hospedagem/destino vindas dos portais Visual Turismo, hotelDO ou Azul Viagens (uma por linha, pode colar várias de uma vez) ou envie imagens do computador. A primeira foto é a capa. Com fotos aqui, elas viram a galeria principal do link compartilhado; sem fotos, o link usa as imagens automáticas do Google. Máximo de {MAX_QUOTE_PHOTOS} fotos.
        </p>
        <div className="quote-photos-add">
          <Field label="URLs das fotos (https)">
            <textarea className="input" rows={4} value={urlsText} onChange={(e) => setUrlsText(e.target.value)} placeholder={"https://.../foto-hotel-1.jpg\nhttps://.../foto-hotel-2.jpg"} />
          </Field>
          <div className="quote-photos-actions">
            <button className="dark-mini" type="button" onClick={addUrls}>Adicionar fotos por URL</button>
            <label className="dark-mini quote-photos-upload">
              {uploading ? "Enviando..." : "Enviar imagens"}
              <input type="file" accept="image/*" multiple disabled={uploading} onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
            </label>
          </div>
          {message ? <p className="text-sm text-slate-300" role="status">{message}</p> : null}
        </div>
        {photos.length ? (
          <div className="quote-photos-grid">
            {photos.map((photo, index) => (
              <figure key={`${photo.slice(0, 80)}-${index}`} className="quote-photo-card">
                <img src={photo} alt={`Foto ${index + 1} do orçamento`} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                {index === 0 ? <span className="quote-photo-cover">Capa</span> : null}
                <figcaption>
                  <span>Foto {index + 1}</span>
                  <div className="quote-photo-buttons">
                    <button className="dark-mini" type="button" disabled={index === 0} onClick={() => makeCover(index)}>Definir capa</button>
                    <button className="dark-mini" type="button" disabled={index === 0} aria-label={`Mover foto ${index + 1} para trás`} onClick={() => move(index, -1)}>←</button>
                    <button className="dark-mini" type="button" disabled={index === photos.length - 1} aria-label={`Mover foto ${index + 1} para frente`} onClick={() => move(index, 1)}>→</button>
                    <button className="danger-mini" type="button" onClick={() => setPhotos(photos.filter((_, itemIndex) => itemIndex !== index))}>Remover</button>
                  </div>
                </figcaption>
              </figure>
            ))}
          </div>
        ) : <p className="text-sm text-slate-400">Nenhuma foto manual ainda. O link compartilhado está usando as fotos automáticas da hospedagem.</p>}
      </Panel>
    </div>
  );
}

function InsuranceForm({
  quote,
  onChange,
  onImport,
}: {
  quote: Quote;
  onChange: (q: Quote) => void;
  onImport?: () => void;
}) {
  const s = quote.insurance;
  const [expanded, setExpanded] = useState(true);
  const reservationText = (insurance: InsuranceReservation) => insurance.description !== undefined ? insurance.description : [
    insurance.provider ? `Fornecedor: ${insurance.provider}` : "",
    insurance.plan ? `Plano: ${insurance.plan}` : "",
    insurance.travelers ? `Viajantes: ${insurance.travelers}` : "",
    insurance.price ? `Valor: ${money(insurance.price)}` : "",
  ].filter(Boolean).join("\n");
  const insuranceText = [
    reservationText(s),
    ...(quote.insuranceOptions ?? []).map((option, index) => {
      const content = reservationText(option);
      return content ? `Seguro ${index + 2}\n${content}` : "";
    }),
  ].filter(Boolean).join("\n\n");
  return (
    <section className="insurance-note-section">
      <div className="insurance-note-header">
        <button className="insurance-note-toggle" type="button" aria-expanded={expanded} aria-controls="quote-insurance-content" onClick={() => setExpanded((value) => !value)}>
          <ShieldIcon />
          <strong>Seguro Viagem</strong>
        </button>
        <div className="insurance-note-actions">
          {onImport ? <button className="dark-mini" type="button" onClick={onImport}>⇩ Importar</button> : null}
          <button className="insurance-chevron" type="button" aria-label={expanded ? "Recolher Seguro Viagem" : "Expandir Seguro Viagem"} aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
            <ChevronIcon expanded={expanded} />
          </button>
        </div>
      </div>
      {expanded ? (
        <div className="insurance-note-content" id="quote-insurance-content">
          <label htmlFor="quote-insurance-description">Seguro Viagem</label>
          <textarea
            id="quote-insurance-description"
            className="insurance-note-textarea"
            rows={8}
            placeholder="Descreva as informações a serem incluídas no Seguro Viagem"
            value={insuranceText}
            onChange={(event) => onChange({
              ...quote,
              insurance: { ...s, description: event.target.value },
              insuranceOptions: [],
            })}
          />
          <small>Opcional</small>
        </div>
      ) : null}
    </section>
  );
}

function ToursForm({ quote, onChange }: { quote: Quote; onChange: (quote: Quote) => void }) {
  const updateTour = (index: number, changes: Partial<TourReservation>) => {
    const tours = [...quote.tours];
    tours[index] = { ...tours[index], ...changes };
    onChange({ ...quote, tours });
  };
  const newTour = (): TourReservation => ({ name: "", provider: "", date: "", description: "", observation: "", price: 0, travelers: 0, refundable: false });
  return (
    <SectionBand icon="◇" title="Passeios e serviços" action="Novo passeio" onAdd={() => onChange({ ...quote, tours: [...quote.tours, newTour()] })}>
      {quote.tours.length ? quote.tours.map((tour, index) => (
        <Panel key={index} title={`Passeio ${index + 1}`}>
          <div className="form-grid">
            <Field label="Nome"><input className="input" value={tour.name} onChange={(event) => updateTour(index, { name: event.target.value })} /></Field>
            <Field label="Fornecedor"><input className="input" value={tour.provider} onChange={(event) => updateTour(index, { provider: event.target.value })} /></Field>
            <Field label="Data"><input className="input" type="date" value={tour.date} onChange={(event) => updateTour(index, { date: event.target.value })} /></Field>
            <Stepper label="Viajantes" value={tour.travelers} onChange={(travelers) => updateTour(index, { travelers })} />
            <Field label="Valor"><CurrencyInput value={tour.price} onChange={(price) => updateTour(index, { price })} /></Field>
            <label className="toggle-row"><input type="checkbox" checked={tour.refundable} onChange={(event) => updateTour(index, { refundable: event.target.checked })} /> Reembolsável</label>
            <Field label="Descrição" className="trip-notes-field"><textarea className="input trip-notes" rows={10} value={tour.description} onChange={(event) => updateTour(index, { description: event.target.value })} /></Field>
            <Field label="Observações" className="trip-notes-field"><textarea className="input trip-notes" rows={5} value={tour.observation} onChange={(event) => updateTour(index, { observation: event.target.value })} /></Field>
            <button className="danger-mini" type="button" onClick={() => onChange({ ...quote, tours: quote.tours.filter((_, itemIndex) => itemIndex !== index) })}>Excluir passeio</button>
          </div>
        </Panel>
      )) : <div className="empty-state"><h2>Nenhum passeio</h2><p>Importe um orçamento ou adicione um passeio.</p></div>}
    </SectionBand>
  );
}

function TransfersForm({ quote, onChange }: { quote: Quote; onChange: (quote: Quote) => void }) {
  const update = (index: number, changes: Partial<TransferReservation>) => {
    const transfers = [...quote.transfers];
    transfers[index] = { ...transfers[index], ...changes };
    onChange({ ...quote, transfers });
  };
  const blank = (): TransferReservation => ({ name: "", provider: "", date: "", description: "", observation: "", price: 0, travelers: 0, refundable: false, outboundOrigin: "", outboundDestination: "", returnOrigin: "", returnDestination: "", category: "Regular" });
  return <SectionBand icon="◇" title="Transfer" action="Novo transfer" onAdd={() => onChange({ ...quote, transfers: [...quote.transfers, blank()] })}>
    {quote.transfers.length ? quote.transfers.map((transfer, index) => <Panel key={index} title={`Transfer ${index + 1}`}><div className="form-grid">
      <Field label="Nome"><input className="input" value={transfer.name} onChange={(event) => update(index, { name: event.target.value })} /></Field>
      <Field label="Fornecedor"><input className="input" value={transfer.provider} onChange={(event) => update(index, { provider: event.target.value })} /></Field>
      <Field label="Data"><input className="input" type="date" value={transfer.date} onChange={(event) => update(index, { date: event.target.value })} /></Field>
      <Field label="Tipo"><input className="input" value={transfer.category} onChange={(event) => update(index, { category: event.target.value })} /></Field>
      <Field label="Origem ida"><input className="input" value={transfer.outboundOrigin} onChange={(event) => update(index, { outboundOrigin: event.target.value })} /></Field>
      <Field label="Destino ida"><input className="input" value={transfer.outboundDestination} onChange={(event) => update(index, { outboundDestination: event.target.value })} /></Field>
      <Field label="Origem volta"><input className="input" value={transfer.returnOrigin} onChange={(event) => update(index, { returnOrigin: event.target.value })} /></Field>
      <Field label="Destino volta"><input className="input" value={transfer.returnDestination} onChange={(event) => update(index, { returnDestination: event.target.value })} /></Field>
      <Stepper label="Viajantes" value={transfer.travelers} onChange={(travelers) => update(index, { travelers })} />
      <Field label="Valor"><CurrencyInput value={transfer.price} onChange={(price) => update(index, { price })} /></Field>
      <label className="toggle-row"><input type="checkbox" checked={transfer.refundable} onChange={(event) => update(index, { refundable: event.target.checked })} /> Reembolsável</label>
      <Field label="Descrição" className="trip-notes-field"><textarea className="input trip-notes" rows={6} value={transfer.description} onChange={(event) => update(index, { description: event.target.value })} /></Field>
      <Field label="Observações" className="trip-notes-field"><textarea className="input trip-notes" rows={4} value={transfer.observation} onChange={(event) => update(index, { observation: event.target.value })} /></Field>
      <button className="danger-mini" type="button" onClick={() => onChange({ ...quote, transfers: quote.transfers.filter((_, itemIndex) => itemIndex !== index) })}>Excluir transfer</button>
    </div></Panel>) : <div className="empty-state"><h2>Nenhum transfer</h2><p>Adicione um transfer ou importe os dados na aba Importar.</p></div>}
  </SectionBand>;
}

async function prepareOcrImage(source: string) {
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = reject; image.src = source; });
    const scale = Math.min(2.4, Math.max(1, 1800 / image.naturalWidth, 1200 / image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(3200, Math.round(image.naturalWidth * scale));
    canvas.height = Math.min(4400, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return source;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const frame = context.getImageData(0, 0, canvas.width, canvas.height);
    let brightness = 0;
    for (let index = 0; index < frame.data.length; index += 16) brightness += (frame.data[index] * 0.299) + (frame.data[index + 1] * 0.587) + (frame.data[index + 2] * 0.114);
    const darkBackground = brightness / Math.ceil(frame.data.length / 16) < 125;
    for (let index = 0; index < frame.data.length; index += 4) {
      let gray = (frame.data[index] * 0.299) + (frame.data[index + 1] * 0.587) + (frame.data[index + 2] * 0.114);
      if (darkBackground) gray = 255 - gray;
      gray = Math.max(0, Math.min(255, (gray - 128) * 1.35 + 128));
      frame.data[index] = gray; frame.data[index + 1] = gray; frame.data[index + 2] = gray;
    }
    context.putImageData(frame, 0, 0);
    return canvas.toDataURL("image/jpeg", 0.94);
  } catch { return source; }
}

let flightPrintAirportCodesRequest: Promise<ReadonlySet<string> | undefined> | undefined;
function getFlightPrintAirportCodes() {
  flightPrintAirportCodesRequest ??= fetch("/airports.json", { cache: "force-cache" })
    .then(async (response) => {
      if (!response.ok) return undefined;
      const airports = await response.json() as Array<{ i?: unknown }>;
      return new Set(airports.map((airport) => typeof airport.i === "string" ? airport.i.toUpperCase() : "").filter(Boolean));
    })
    .catch(() => undefined);
  return flightPrintAirportCodesRequest;
}

function ExternalQuoteImport({ quote, onChange }: { quote: Quote; onChange: (quote: Quote) => void }) {
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "success">("idle");
  const [error, setError] = useState("");
  const flightPrints = quote.flightPrints ?? (quote.flightPrint ? [quote.flightPrint] : []);
  const flightPrintsRef = useRef(flightPrints);
  flightPrintsRef.current = flightPrints;
  const applyImport = (data: Partial<Quote>) => {
    const provided = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)) as Partial<Quote>;
    onChange(normalizeQuote({
      ...quote, ...provided,
      ...(data.flightOut && !data.flightBack ? { flightBack: emptyFlight(), flightBackSegments: [] } : {}),
      issue: { ...quote.issue, ...data.issue },
      id: quote.id, createdAt: quote.createdAt, isIssue: false,
    }));
    setStatus("success");
  };
  const readImportResponse = async (response: Response, fallback: string) => {
    const body = await response.text();
    let result: { data?: Partial<Quote>; error?: string } = {};
    if (body) {
      try { result = JSON.parse(body) as typeof result; } catch { /* resposta inválida do servidor */ }
    }
    if (!response.ok || !result.data) throw new Error(result.error || fallback);
    return result.data;
  };
  const importUrl = async () => {
    if (!url.trim() || status === "loading") return;
    setStatus("loading"); setError("");
    try {
      const response = await fetch("/api/quotes/import", { method: "POST", cache: "no-store", headers: JSON_MUTATION_HEADERS, body: JSON.stringify({ url: url.trim() }) });
      applyImport(await readImportResponse(response, "Falha ao importar URL. Tente novamente."));
    } catch (requestError) {
      setStatus("idle"); setError(requestError instanceof Error ? requestError.message : "Falha ao importar URL.");
    }
  };
  const importPdf = async () => {
    if (!file || status === "loading") return;
    setStatus("loading"); setError("");
    try {
      const body = new FormData(); body.append("file", file);
      const response = await fetch("/api/quotes/import", { method: "POST", cache: "no-store", headers: CSRF_HEADERS, body });
      applyImport(await readImportResponse(response, "Falha ao importar PDF. Tente novamente."));
    } catch (requestError) {
      setStatus("idle"); setError(requestError instanceof Error ? requestError.message : "Falha ao importar PDF.");
    }
  };
  const attachFlightPrint = async (image: File | null) => {
    if (!image) return null;
    if (!image.type.startsWith("image/") || image.size > 2 * 1024 * 1024) {
      setError("Selecione uma imagem de até 2 MB.");
      return null;
    }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Não foi possível anexar a imagem."));
        reader.readAsDataURL(image);
      });
      if (flightPrintsRef.current.includes(dataUrl)) {
        setError("Este print já está anexado.");
        return null;
      }
      const nextPrints = [...flightPrintsRef.current, dataUrl];
      if (nextPrints.join("").length > 3 * 1024 * 1024) {
        setError("O conjunto de prints deve ter até 3 MB.");
        return null;
      }
      flightPrintsRef.current = nextPrints;
      onChange({ ...quote, flightPrint: undefined, flightPrints: nextPrints });
      setStatus("idle"); setError("");
      return nextPrints;
    } catch (readError) {
      setError(readError instanceof Error ? readError.message : "Não foi possível anexar a imagem.");
      return null;
    }
  };
  const importFlightPrint = async (images = flightPrintsRef.current) => {
    if (!images.length || status === "loading") return;
    setStatus("loading"); setError("");
    let worker: Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>> | undefined;
    try {
      const { createWorker, PSM } = await import("tesseract.js");
      worker = await createWorker(["por", "eng"]);
      await worker.setParameters({ preserve_interword_spaces: "1" });
      const recognized: string[] = [];
      for (const image of images) {
        const { data } = await worker.recognize(await prepareOcrImage(image));
        recognized.push(data.text);
      }
      const airportCodes = await getFlightPrintAirportCodes();
      for (let index = 0; index < recognized.length; index += 1) {
        if (parseFlightPrint(recognized[index], new Date(), airportCodes).length) continue;
        const image = await prepareOcrImage(images[index]);
        let bestText = recognized[index];
        let bestFlightCount = 0;
        for (const pageSegmentationMode of [PSM.SPARSE_TEXT, PSM.SINGLE_BLOCK]) {
          await worker.setParameters({ preserve_interword_spaces: "1", tessedit_pageseg_mode: pageSegmentationMode });
          const { data } = await worker.recognize(image);
          const flightCount = parseFlightPrint(data.text, new Date(), airportCodes).length;
          if (flightCount > bestFlightCount) {
            bestText = data.text;
            bestFlightCount = flightCount;
          }
        }
        recognized[index] = bestText;
      }
      const structuredResponse = await fetch("/api/quotes/import", {
        method: "POST",
        cache: "no-store",
        headers: JSON_MUTATION_HEADERS,
        body: JSON.stringify({ text: recognized.join("\n\n") }),
      });
      if (structuredResponse.ok) {
        const structured = await readImportResponse(structuredResponse, "Não foi possível interpretar o print.");
        applyImport({ ...structured, flightPrint: undefined, flightPrints: images });
        return;
      }
      const smiles = parseSmilesDocument(recognized.join("\n"));
      if (smiles) {
        const passengers: Passenger[] = Array.from({ length: smiles.passengerCount }, (_, index) => {
          const [name = "", ...surname] = (smiles.passengers[index] || "").split(/\s+/);
          return { id: uid(), name, surname: surname.join(" "), ticket: "", checkedBags: 0, carryOnBags: 0, backpacks: 0 };
        });
        const parsed = smiles.flights.map((item) => normalizeFlight({
          ...emptyFlight(), segmentId: uid(), ...item, adults: smiles.passengerCount,
          passengers: passengers.map((passenger) => ({ ...passenger, id: uid() })),
        }));
        const returnIndex = returnFlightIndex(smiles.flights);
        const outbound = returnIndex < 0 ? parsed : parsed.slice(0, returnIndex);
        const inbound = returnIndex < 0 ? [] : parsed.slice(returnIndex);
        onChange({
          ...quote,
          flightPrint: undefined,
          flightPrints: images,
          name: quote.name || `Bilhete ${smiles.locator || smiles.flights[0].from.split(" - ")[0]}`,
          client: quote.client || smiles.passengers[0] || "",
          destination: quote.destination || outbound[outbound.length - 1].to.split(" - ").slice(1).join(" - "),
          route: quote.route || [smiles.flights[0].from, ...smiles.flights.map((flight) => flight.to)].map((place) => place.split(" - ")[0]).join(" → "),
          startDate: quote.startDate || smiles.flights[0].date,
          endDate: quote.endDate || smiles.flights.at(-1)?.arrivalDate || "",
          flightOut: outbound[0], flightOutSegments: outbound.slice(1),
          flightBack: inbound[0] || emptyFlight(), flightBackSegments: inbound.slice(1),
          issue: { ...quote.issue, locator: smiles.locator || quote.issue.locator },
        });
        setStatus("success");
        return;
      }
      const flights: ReturnType<typeof parseFlightPrint> = [];
      for (const imageText of recognized) {
        const found = parseFlightPrint(imageText, new Date(), airportCodes);
        if (!found.length) {
          continue;
        }
        flights.push(...found);
      }
      if (!flights.length) throw new Error("Não consegui identificar os trechos de voo. Tente enviar prints com horários e aeroportos visíveis.");
      const returnIndex = returnFlightIndex(flights);
      const makeFlight = (flight: typeof flights[number], existing: Flight, tripDate: string) => {
        const passengers = flight.passengerNames?.map((fullName) => {
          const [name = "", ...surname] = fullName.split(/\s+/);
          return { id: uid(), name, surname: surname.join(" "), ticket: "", checkedBags: 0, carryOnBags: 0, backpacks: 0 };
        });
        return normalizeFlight({
          ...existing,
          segmentId: uid(),
          code: flight.code,
          airline: flight.airline,
          cabinClass: flight.cabinClass || existing.cabinClass,
          adults: passengers?.length || flight.passengerCount || existing.adults,
          passengers: passengers || existing.passengers,
          from: flight.from,
          to: flight.to,
          departTime: flight.departTime,
          arriveTime: flight.arriveTime,
          date: flight.date || existing.date || tripDate,
          arrivalDate: flight.date || existing.arrivalDate || tripDate,
        });
      };
      const outbound = (returnIndex < 0 ? flights : flights.slice(0, returnIndex))
        .map((flight, index) => makeFlight(flight, index === 0 ? quote.flightOut : quote.flightOutSegments?.[index - 1] ?? emptyFlight(), quote.startDate));
      const inbound = returnIndex < 0 ? [] : flights.slice(returnIndex)
        .map((flight, index) => makeFlight(flight, index === 0 ? quote.flightBack : quote.flightBackSegments?.[index - 1] ?? emptyFlight(), quote.endDate));
      onChange({
        ...quote,
        flightPrint: undefined,
        flightPrints: images,
        flightOut: outbound[0],
        flightOutSegments: outbound.slice(1),
        ...(inbound.length ? { flightBack: inbound[0], flightBackSegments: inbound.slice(1) } : {}),
        startDate: quote.startDate || outbound[0]?.date || "",
        endDate: quote.endDate || inbound.at(-1)?.date || outbound.at(-1)?.date || "",
        route: quote.route || [outbound[0].from, ...outbound.map((flight) => flight.to)].join(" → "),
        destination: quote.destination || outbound[outbound.length - 1].to,
        client: quote.client || flights[0].passengerNames?.[0] || "",
        issue: { ...quote.issue, locator: flights.find((flight) => flight.locator)?.locator || quote.issue.locator },
      });
      setStatus("success");
    } catch (importError) {
      setStatus("idle");
      setError(importError instanceof Error ? importError.message : "Falha ao ler o print de voos.");
    } finally {
      await worker?.terminate();
    }
  };
  return (
    <div className="grid gap-4">
      <Panel title="Importar por URL">
        <div className="form-grid">
          <Field label="Link do orçamento"><input className="input" type="url" placeholder="Cole o link da InfoTravel" value={url} onChange={(event) => { setUrl(event.target.value); setStatus("idle"); }} /></Field>
          <button className="light-mini" type="button" disabled={!url.trim() || status === "loading"} onClick={importUrl}>{status === "loading" ? "Importando..." : "Importar URL"}</button>
        </div>
      </Panel>
      <Panel title="Importar PDF">
        <div className="form-grid">
          <Field label="Arquivo PDF"><input className="input" type="file" accept="application/pdf,.pdf" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setStatus("idle"); }} /></Field>
          <button className="light-mini" type="button" disabled={!file || status === "loading"} onClick={importPdf}>{status === "loading" ? "Importando..." : "Importar PDF"}</button>
        </div>
      </Panel>
      <Panel title="Print do orçamento">
        <div className="flight-print-import">
          <div className="flight-print-drop" tabIndex={0} role="group" aria-label="Cole o print do orçamento com Ctrl+V"
            onPaste={async (event) => {
              const image = Array.from(event.clipboardData.files).find((item) => item.type.startsWith("image/"));
              if (image) {
                event.preventDefault();
                const images = await attachFlightPrint(image);
                if (images) await importFlightPrint(images);
              }
            }}
            onDragOver={(event) => event.preventDefault()}
            onDrop={async (event) => {
              event.preventDefault();
              const images = await attachFlightPrint(Array.from(event.dataTransfer.files).find((item) => item.type.startsWith("image/")) ?? null);
              if (images) await importFlightPrint(images);
            }}>
            <strong>Cole o print do orçamento aqui com Ctrl+V</strong>
            <span>ou selecione uma imagem do computador</span>
            <input className="input" type="file" accept="image/*" aria-label="Selecionar print do orçamento" onChange={async (event) => {
              const image = event.currentTarget.files?.[0] ?? null;
              event.currentTarget.value = "";
              const images = await attachFlightPrint(image);
              if (images) await importFlightPrint(images);
            }} />
          </div>
          {flightPrints.length ? <div className="flight-print-list">{flightPrints.map((image, index) => (
            <div className="flight-print-item" key={`${index}-${image.length}`}>
              <img className="flight-print-preview" src={image} alt={`Print do orçamento ${index + 1}`} />
              <button className="danger-mini" type="button" disabled={status === "loading"} onClick={() => {
                const nextPrints = flightPrints.filter((_, itemIndex) => itemIndex !== index);
                flightPrintsRef.current = nextPrints;
                onChange({ ...quote, flightPrint: undefined, flightPrints: nextPrints });
                setStatus("idle");
              }}>Remover print {index + 1}</button>
            </div>
          ))}</div> : null}
          <button className="light-mini" type="button" disabled={!flightPrints.length || status === "loading"} onClick={() => void importFlightPrint()}>{status === "loading" ? "Lendo prints..." : `Preencher orçamento (${flightPrints.length} ${flightPrints.length === 1 ? "print" : "prints"})`}</button>
          <small>O OCR identifica voos, passageiros, datas, valores, hotel, carro, seguro e serviços. Revise os campos antes de salvar.</small>
        </div>
      </Panel>
      {status === "success" ? <p className="text-sm text-emerald-300" role="status">Importação concluída. Revise as abas e salve.</p> : null}
      {error ? <p className="text-sm text-red-300" role="alert">{error}</p> : null}
    </div>
  );
}

function Issues({
  quotes,
  clients,
  suppliers,
  settings,
  onClientsChange,
  onSuppliersChange,
  onCreate,
  onSave,
  onDelete,
  initialSearch = "",
  onClearInitialSearch,
}: {
  quotes: Quote[];
  clients: Client[];
  suppliers: Supplier[];
  settings: AppSettings;
  onClientsChange: (clients: Client[]) => void;
  onSuppliersChange: (suppliers: Supplier[]) => void;
  onCreate: () => Quote;
  onSave: (q: Quote) => void;
  onDelete: (id: string) => void;
  initialSearch?: string;
  onClearInitialSearch?: () => void;
}) {
  const [editingIssue, setEditingIssue] = useState<Quote | null>(null);
  const [search, setSearch] = useState(initialSearch);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState({ locator: "", airline: "", client: "", passenger: "" });
  const rows = quotes.filter(
    (q) =>
      q.isIssue &&
      (q.status === "emitido" || q.status === "aguardando") &&
      `${q.client} ${q.route} ${q.destination}`
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      q.issue.locator.toLowerCase().includes(filters.locator.toLowerCase()) &&
      q.flightOut.airline.toLowerCase().includes(filters.airline.toLowerCase()) &&
      q.client.toLowerCase().includes(filters.client.toLowerCase()) &&
      q.flightOut.passengers.some((passenger) => `${passenger.name} ${passenger.surname}`.toLowerCase().includes(filters.passenger.toLowerCase())),
  );
  const issueNumber = (id: string) =>
    String(
      Array.from(id).reduce((sum, char) => sum + char.charCodeAt(0), 49000),
    ).slice(-5);
  const dateTime = (date: string, time: string) =>
    date
      ? `${new Date(`${date}T12:00:00`).toLocaleDateString("pt-BR", {
          day: "2-digit",
          month: "2-digit",
          year: "2-digit",
        })}, ${time || "--:--"}`
      : "Não informado";
  const checkinState = (date: string, time: string) => {
    if (!date) return "Fechado";
    const departure = new Date(`${date}T${time || "23:59"}:00`);
    return !Number.isNaN(departure.getTime()) && departure.getTime() < Date.now()
      ? "Encerrado"
      : "Fechado";
  };
  const downloadIssue = (q: Quote) => openIssuePdf(
    q,
    settings,
    `emissao-${issueNumber(q.id)}.pdf`,
  );
  if (editingIssue)
    return (
      <IssueEditor
        issue={editingIssue}
        clients={clients}
        suppliers={suppliers}
        settings={settings}
        onClientsChange={onClientsChange}
        onSuppliersChange={onSuppliersChange}
        availableQuotes={quotes.filter((quote) => !quote.isIssue)}
        onChange={setEditingIssue}
        onBack={() => setEditingIssue(null)}
        onSave={() => {
          const savedIssue = {
            ...editingIssue,
            name: editingIssue.name.trim() || issueDefaultName(editingIssue),
          };
          onSave(savedIssue);
          setEditingIssue(savedIssue);
        }}
        onDelete={() => {
          onDelete(editingIssue.id);
          setEditingIssue(null);
        }}
      />
    );
  return (
    <div className="grid gap-4">
      <div className="issues-list-toolbar">
        <button
          className="light-mini"
          onClick={() => setEditingIssue(onCreate())}
        >
          Criar nova emissão
        </button>
        <div className="issues-view-controls" aria-label="Modo de visualização">
          <button className="view-toggle view-toggle-active" aria-label="Visualização em tabela" title="Tabela">▦</button>
          <button className="view-toggle" aria-label="Visualização em cartões" title="Cartões">□</button>
        </div>
      </div>
      <button className="filter-button issues-filter-button" onClick={() => setFiltersOpen((open) => !open)}>⊕ Adicionar filtro</button>
      {search ? <div className="flex items-center justify-between gap-3 rounded-md border border-[#1c3148] px-3 py-2"><span>Emissões de <strong>{search}</strong></span><button className="dark-mini" onClick={() => { setSearch(""); onClearInitialSearch?.(); }}>Ver todas as emissões</button></div> : null}
      {filtersOpen ? (
        <Panel title="Filtros da emissão">
          <div className="form-grid">
            <Field label="Localizador"><input className="input" placeholder="Filtrar por localizador" value={filters.locator} onChange={(e) => setFilters({ ...filters, locator: e.target.value })} /></Field>
            <Field label="Companhia aérea"><input className="input" placeholder="Filtrar por companhia" value={filters.airline} onChange={(e) => setFilters({ ...filters, airline: e.target.value })} /></Field>
            <Field label="Nome do cliente"><input className="input" placeholder="Filtrar por cliente" value={filters.client} onChange={(e) => setFilters({ ...filters, client: e.target.value })} /></Field>
            <Field label="Nome do passageiro"><input className="input" placeholder="Filtrar por passageiro" value={filters.passenger} onChange={(e) => setFilters({ ...filters, passenger: e.target.value })} /></Field>
          </div>
          <button className="dark-mini mt-3" onClick={() => setFilters({ locator: "", airline: "", client: "", passenger: "" })}>Limpar filtros</button>
        </Panel>
      ) : null}
      {rows.length ? (
        <div className="issues-table table-wrap">
          <table>
            <thead>
              <tr>
                <th># <span aria-hidden="true">↕</span></th>
                <th>Companhia <span aria-hidden="true">↕</span></th>
                <th>Localizador</th>
                <th>Sobrenome <span aria-hidden="true">↕</span></th>
                <th>Rota <span aria-hidden="true">↕</span></th>
                <th>Check-in <span aria-hidden="true">↕</span></th>
                <th>Data de embarque <span aria-hidden="true">↕</span></th>
                <th aria-label="Ações" />
              </tr>
            </thead>
            <tbody>
              {rows.map((q) => {
                const automaticRoute = flightRoute(q.flightOut, q.flightBack, q.route);
                const routes = automaticRoute
                  .split("→")
                  .map((part) => part.trim())
                  .filter(Boolean);
                const company =
                  q.issueType === "flight"
                    ? q.flightOut.airline || q.issue.provider || "Aérea"
                    : q.issueType === "car"
                      ? "Carro"
                      : "Hotel";
                const airlineLogo =
                  q.issueType === "flight"
                    ? registeredAirlineCode(company, q.flightOut.code) === "DM" ? "arajet" : ({ latam: "latam", azul: "azul", gol: "gol" } as const)[
                        company.toLowerCase() as "latam" | "azul" | "gol"
                      ]
                    : undefined;
                return (
                  <tr key={q.id}>
                    <td>
                      <strong>{issueNumber(q.id)}</strong>
                    </td>
                    <td>
                      <span
                        className={`company-pill company-${company.toLowerCase().replaceAll(" ", "-")}`}
                      >
                        {airlineLogo ? (
                          <img src={`/airlines/${airlineLogo}.${airlineLogo === "arajet" ? "png" : "svg"}`} alt={company} />
                        ) : company}
                      </span>
                    </td>
                    <td>
                      <strong>{q.issue.locator || "Não informado"}</strong>
                    </td>
                    <td>
                      <strong title={q.client}>{q.client}</strong>
                    </td>
                    <td>
                      <div className="route-pills">
                        <span>{routes.slice(0, 2).join(" → ") || automaticRoute}</span>
                        {routes.length > 2 ? (
                          <span>{routes.slice(1).join(" → ")}</span>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      <div className="checkin-pills">
                        <span>
                          {checkinState(
                            q.flightOut.date || q.startDate,
                            q.flightOut.departTime,
                          )}
                        </span>
                        {q.flightBack.date || q.endDate ? (
                          <span>
                            {checkinState(
                              q.flightBack.date || q.endDate,
                              q.flightBack.departTime,
                            )}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      <div className="date-pills">
                        <span>
                          {dateTime(
                            q.flightOut.date || q.startDate,
                            q.flightOut.departTime,
                          )}
                        </span>
                        {q.endDate ? (
                          <span>
                            {dateTime(
                              q.flightBack.date || q.endDate,
                              q.flightBack.departTime,
                            )}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      <div className="issue-actions">
                        <button
                          aria-label={`Abrir emissão de ${q.client}`}
                          onClick={() => setEditingIssue(q)}
                        >
                          ◉
                        </button>
                        <button
                          aria-label={`Baixar emissão de ${q.client} em PDF`}
                          title="Baixar emissão em PDF"
                          onClick={() => downloadIssue(q)}
                        >
                          ⇩
                        </button>
                        <button
                          aria-label={`Mais opções de ${q.client}`}
                          onClick={() => setEditingIssue(q)}
                        >
                          •••
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty-state">
          <h2>Nenhuma emissão encontrada</h2>
          <p>Crie uma emissão ou altere o tipo selecionado.</p>
          <button
            className="gold-button"
            onClick={() => setEditingIssue(onCreate())}
          >
            Nova emissão
          </button>
        </div>
      )}
    </div>
  );
}

function missingIssueDetails(issue: Quote) {
  const missing: string[] = [];
  if (!issue.issue.locator.trim()) missing.push("localizador");
  if (!issue.client.trim()) missing.push("cliente");
  if (!(issue.cashPrice > 0)) missing.push("valor de venda");
  if (!issue.issue.saleDate.trim()) missing.push("data da venda");
  if (!issue.issue.provider.trim()) {
    missing.push({ miles: "programa de fidelidade", money: "site", consolidator: "consolidadora", concierge: "fornecedor" }[issue.issue.method]);
  }
  if (issue.issue.method === "miles") {
    if (!issue.issue.milesSupplier.trim()) missing.push("fornecedor das milhas");
    if (!(issue.issue.pointsAmount > 0)) missing.push("pontos utilizados");
  } else if (!(issue.cost > 0)) {
    missing.push("valor pago na emissão");
  }
  return missing;
}

function IssueEditor({
  issue,
  clients,
  suppliers,
  settings,
  onClientsChange,
  onSuppliersChange,
  availableQuotes,
  onChange,
  onBack,
  onSave,
  onDelete,
}: {
  issue: Quote;
  clients: Client[];
  suppliers: Supplier[];
  settings: AppSettings;
  onClientsChange: (clients: Client[]) => void;
  onSuppliersChange: (suppliers: Supplier[]) => void;
  availableQuotes: Quote[];
  onChange: (q: Quote) => void;
  onBack: () => void;
  onSave: () => void;
  onDelete: () => void;
}) {
  const [tab, setTab] = useState<"details" | "reservation" | "options" | "attachments">(
    "details",
  );
  const [importOpen, setImportOpen] = useState(false);
  const [quoteImportOpen, setQuoteImportOpen] = useState(false);
  const [clientOptionsOpen, setClientOptionsOpen] = useState(false);
  const [loyaltyOptionsOpen, setLoyaltyOptionsOpen] = useState(false);
  const [loyaltyQuery, setLoyaltyQuery] = useState("");
  const [supplierOptionsOpen, setSupplierOptionsOpen] = useState(false);
  const [supplierQuery, setSupplierQuery] = useState("");
  const [newSupplierName, setNewSupplierName] = useState<string | null>(null);
  const [newClient, setNewClient] = useState<Client | null>(null);
  const [saveAttempted, setSaveAttempted] = useState(false);
  const [attachmentError, setAttachmentError] = useState("");
  const missingDetails = missingIssueDetails(issue);
  const saveIssue = () => {
    setSaveAttempted(true);
    if (missingDetails.length) {
      setTab("details");
      throw new Error("Preencha os dados da emissão antes de salvar.");
    }
    onSave();
  };
  const milesCost = (issue.issue.pointsAmount / 1000) * issue.issue.thousandCost + issue.issue.fees;
  const emissionCost = issue.issue.method === "miles" ? milesCost : issue.cost;
  const profit = issue.cashPrice - emissionCost;
  const updateIssue = (next: Partial<IssueDetails>) =>
    onChange({ ...issue, issue: { ...issue.issue, ...next } });
  const addAttachments = async (fileList: FileList | null) => {
    const files = Array.from(fileList ?? []);
    if (!files.length) return;
    const allowed = /\.(pdf|png|jpe?g|webp|docx?|xlsx?)$/i;
    const allowedTypes = new Set(["", "application/octet-stream", "application/pdf", "image/png", "image/jpeg", "image/webp", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
    const invalid = files.find((file) => !allowed.test(file.name) || !allowedTypes.has(file.type));
    if (invalid) { setAttachmentError(`Formato não permitido: ${invalid.name}`); return; }
    const oversized = files.find((file) => file.size > 1.5 * 1024 * 1024);
    if (oversized) { setAttachmentError(`${oversized.name} excede o limite de 1,5 MB.`); return; }
    const currentSize = issue.issue.attachments.reduce((total, attachment) => total + attachment.size, 0);
    const addedSize = files.reduce((total, file) => total + file.size, 0);
    if (currentSize + addedSize > 2 * 1024 * 1024) { setAttachmentError("Os anexos desta emissão devem somar até 2 MB."); return; }
    const nextAttachments = await Promise.all(files.map((file) => new Promise<IssueAttachment>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ id: uid(), name: file.name, type: file.type || "application/octet-stream", size: file.size, dataUrl: String(reader.result), createdAt: new Date().toISOString() });
      reader.onerror = () => reject(new Error(`Não foi possível ler ${file.name}.`));
      reader.readAsDataURL(file);
    }))).catch((error: Error) => { setAttachmentError(error.message); return null; });
    if (!nextAttachments) return;
    updateIssue({ attachments: [...issue.issue.attachments, ...nextAttachments] });
    setAttachmentError("");
  };
  const viewAttachment = (attachment: IssueAttachment) => {
    try {
      const encoded = attachment.dataUrl.slice(attachment.dataUrl.indexOf(",") + 1);
      const binary = atob(encoded);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      const url = URL.createObjectURL(new Blob([bytes], { type: attachment.type }));
      window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setAttachmentError(`Não foi possível visualizar ${attachment.name}.`);
    }
  };
  const updateMiles = (next: Partial<IssueDetails>) => {
    const details = { ...issue.issue, ...next };
    const cost = (details.pointsAmount / 1000) * details.thousandCost + details.fees;
    onChange({ ...issue, cost, issue: details });
  };
  const loyaltySearch = loyaltyQuery.trim().toLocaleLowerCase("pt-BR");
  const loyaltyMatches = loyaltyPrograms.filter((program) =>
    program.toLocaleLowerCase("pt-BR").includes(loyaltySearch),
  );
  const normalizedSupplierQuery = supplierQuery.trim().toLocaleLowerCase("pt-BR");
  const supplierMatches = suppliers.filter((supplier) =>
    `${supplier.name} ${supplier.type} ${supplier.contact}`
      .toLocaleLowerCase("pt-BR")
      .includes(normalizedSupplierQuery),
  );
  const hasExactSupplier = suppliers.some(
    (supplier) => supplier.name.toLocaleLowerCase("pt-BR") === normalizedSupplierQuery,
  );
  return (
    <div className="issue-editor grid gap-4">
      <div className="editor-heading">
        <button className="nav-secondary" onClick={onBack}>
          ← Emissões
        </button>
        <input
          className="issue-title-input"
          aria-label="Nome da emissão"
          value={issue.name}
          onChange={(event) => onChange({ ...issue, name: event.target.value })}
          placeholder="Nome da emissão"
        />
        <div className="editor-actions">
          {issue.client !== "Novo cliente" ? (
            <button className="danger-mini" onClick={onDelete}>
              Excluir
            </button>
          ) : null}
          <button className="dark-mini" onClick={() => openIssuePdf(issue, settings)}>
            Ver PDF
          </button>
          <SaveButton className="light-mini issue-save-button" onSave={saveIssue} />
        </div>
      </div>
      {saveAttempted && missingDetails.length ? (
        <div className="rounded-md border border-amber-400/50 bg-amber-950/40 px-3 py-2 text-sm text-amber-100" role="alert">
          Preencha os Dados da emissão antes de salvar: {missingDetails.join(", ")}.
        </div>
      ) : null}
      <div className="tabs" role="tablist">
        <button
          className={tab === "details" ? "tab-active" : ""}
          onClick={() => setTab("details")}
        >
          Dados da emissão
        </button>
        <button
          className={tab === "reservation" ? "tab-active" : ""}
          onClick={() => setTab("reservation")}
        >
          Dados da reserva
        </button>
        <button
          className={tab === "options" ? "tab-active" : ""}
          onClick={() => setTab("options")}
        >
          Opções
        </button>
        <button
          className={tab === "attachments" ? "tab-active" : ""}
          onClick={() => setTab("attachments")}
        >
          Anexos
        </button>
      </div>
      {tab === "details" ? (
        <div className="grid gap-4">
          <Panel title="Localizador">
            <div className="panel-action">
              <span>Dados de identificação da reserva</span>
              {issue.issueType === "flight" ? (
                <button
                  className="light-mini"
                  onClick={() => setImportOpen(true)}
                >
                  Importar emissão aérea
                </button>
              ) : null}
            </div>
            <div className="form-grid issue-locator-grid">
              <Field label="Localizador">
                <input
                  className="input"
                  value={issue.issue.locator}
                  onChange={(e) =>
                    updateIssue({ locator: e.target.value.toUpperCase() })
                  }
                  placeholder="Ex.: LA9576593UAPY"
                />
              </Field>
              <Field label="Link do localizador">
                <input
                  className="input"
                  type="url"
                  value={issue.issue.locatorLink}
                  onChange={(e) => updateIssue({ locatorLink: e.target.value })}
                  placeholder="https://..."
                />
              </Field>
            </div>
          </Panel>
          <Panel title="Venda">
            <div className="form-grid issue-sale-grid">
              <Field label="Cliente">
                <div className="client-combobox">
                  <input
                    className="input"
                    placeholder="Selecione ou digite o cliente"
                    value={issue.client}
                    onFocus={() => setClientOptionsOpen(true)}
                    onBlur={() => setClientOptionsOpen(false)}
                    onChange={(event) => { onChange({ ...issue, client: event.target.value }); setClientOptionsOpen(true); }}
                  />
                  {clientOptionsOpen && issue.client.trim() ? (
                    <div className="client-options">
                      {clients.filter((client) => client.name.toLowerCase().includes(issue.client.toLowerCase())).slice(0, 6).map((client) => (
                        <button key={client.id} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => { onChange({ ...issue, client: client.name }); setClientOptionsOpen(false); }}>
                          <strong>{client.name}</strong><small>{client.document || client.email || "Cliente cadastrado"}</small>
                        </button>
                      ))}
                      {!clients.some((client) => client.name.toLowerCase() === issue.client.trim().toLowerCase()) ? (
                        <button className="create-client-option" type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => {
                          setClientOptionsOpen(false);
                          setNewClient({ id: uid(), name: issue.client.trim(), surname: "", phone: "", email: "", birthday: "", document: "", passport: "", origin: "Emissão", createdAt: new Date().toISOString() });
                        }}>
                          <span className="create-client-icon" aria-hidden="true">+</span>
                          <span><strong>Cadastrar novo cliente</strong><small>Adicionar “{issue.client.trim()}” ao cadastro</small></span>
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <small>Selecione o cliente que adquiriu a emissão</small>
              </Field>
              <Field label="Valor de venda">
                <CurrencyInput
                  value={issue.cashPrice}
                  onChange={(cashPrice) => onChange({ ...issue, cashPrice })}
                />
                <small>Informe o valor vendido ao cliente</small>
              </Field>
              <SingleDatePicker
                label="Data da venda"
                value={issue.issue.saleDate}
                onChange={(saleDate) => updateIssue({ saleDate })}
                helper="Informe a data em que a venda foi realizada"
              />
            </div>
          </Panel>
          <Panel title="Método de emissão">
            <div className="method-grid">
              {(
                [
                  ["miles", "Emissão com milhas"],
                  ["money", "Emissão com dinheiro"],
                  ["consolidator", "Emissão consolidadora"],
                  ["concierge", "Emissão concierge"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  className={
                    issue.issue.method === value
                      ? "method-active"
                      : "method-option"
                  }
                  onClick={() => updateIssue({ method: value })}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className={`form-grid issue-method-fields mt-4 ${issue.issue.method === "money" ? "issue-money-fields" : issue.issue.method === "consolidator" ? "issue-consolidator-fields" : ""}`}>
              <Field
                label={
                  issue.issue.method === "miles"
                    ? "Programa de fidelidade"
                    : issue.issue.method === "money"
                      ? "Site"
                    : issue.issue.method === "consolidator"
                      ? "Consolidadora"
                    : "Fornecedor"
                }
              >
                {issue.issue.method === "miles" ? (
                  <div
                    className="supplier-picker"
                    onBlur={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                        setLoyaltyOptionsOpen(false);
                      }
                    }}
                  >
                    <div className="supplier-picker-trigger">
                      <input
                        className="input"
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={loyaltyOptionsOpen}
                      aria-controls="loyalty-program-options"
                      value={issue.issue.provider}
                      onFocus={() => {
                        setLoyaltyQuery(issue.issue.provider);
                        setLoyaltyOptionsOpen(true);
                      }}
                      onChange={(event) => {
                        const value = event.target.value;
                        updateIssue({ provider: value });
                        setLoyaltyQuery(value);
                        setLoyaltyOptionsOpen(true);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setLoyaltyOptionsOpen(false);
                      }}
                        placeholder="Selecione ou insira o nome"
                      />
                      <button
                        type="button"
                        aria-label="Mostrar programas de fidelidade"
                        aria-expanded={loyaltyOptionsOpen}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setLoyaltyQuery("");
                          setLoyaltyOptionsOpen((open) => !open);
                        }}
                      >
                        ▾
                      </button>
                    </div>
                    {loyaltyOptionsOpen ? (
                      <div className="supplier-picker-menu">
                        <div className="supplier-picker-options" id="loyalty-program-options" role="listbox">
                        {loyaltyMatches.length ? loyaltyMatches.map((program) => (
                          <button
                            key={program}
                            type="button"
                            role="option"
                            aria-selected={issue.issue.provider === program}
                            onClick={() => {
                              updateIssue({ provider: program });
                              setLoyaltyQuery("");
                              setLoyaltyOptionsOpen(false);
                            }}
                          >
                            {program}
                          </button>
                        )) : (
                          <button
                            type="button"
                            className="loyalty-custom-option"
                            onClick={() => {
                              updateIssue({ provider: loyaltyQuery.trim() });
                              setLoyaltyOptionsOpen(false);
                            }}
                          >
                            Usar “{loyaltyQuery.trim()}”
                          </button>
                        )}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <input
                    className="input"
                    value={issue.issue.provider}
                    onChange={(e) => updateIssue({ provider: e.target.value })}
                    placeholder={
                      issue.issue.method === "money"
                        ? "Site em que foi comprado"
                        : issue.issue.method === "consolidator"
                          ? "Nome da consolidadora"
                          : "Informe o fornecedor"
                    }
                  />
                )}
                {issue.issue.method === "miles" ? (
                  <small>Selecione o programa de pontos utilizado na emissão</small>
                ) : issue.issue.method === "money" ? (
                  <small>Informe o local ou site em que as emissões foram feitas</small>
                ) : issue.issue.method === "consolidator" ? (
                  <small>Informe a empresa que consolidou a compra ou serviço</small>
                ) : (
                  <small>Informe o fornecedor utilizado na emissão</small>
                )}
              </Field>
              {issue.issue.method === "miles" ? (
                <>
                  <Field label="Fornecedor">
                    <div
                      className="supplier-picker"
                      onBlur={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                          setSupplierOptionsOpen(false);
                        }
                      }}
                    >
                      <div className="supplier-picker-trigger">
                        <input
                          className="input"
                          role="combobox"
                          aria-autocomplete="list"
                          aria-expanded={supplierOptionsOpen}
                          aria-controls="miles-supplier-options"
                          value={supplierOptionsOpen ? supplierQuery : issue.issue.milesSupplier}
                          onFocus={() => {
                            setSupplierQuery(issue.issue.milesSupplier);
                            setSupplierOptionsOpen(true);
                          }}
                          onChange={(event) => {
                            setSupplierQuery(event.target.value);
                            setSupplierOptionsOpen(true);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Escape") setSupplierOptionsOpen(false);
                          }}
                          placeholder="Selecione o fornecedor"
                        />
                        <button
                          type="button"
                          aria-label="Mostrar fornecedores"
                          aria-expanded={supplierOptionsOpen}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => {
                            setSupplierQuery("");
                            setSupplierOptionsOpen((open) => !open);
                          }}
                        >
                          ▾
                        </button>
                      </div>
                      {supplierOptionsOpen ? (
                        <div className="supplier-picker-menu">
                          <div className="supplier-picker-options" id="miles-supplier-options" role="listbox">
                            {supplierMatches.map((supplier) => (
                            <button
                              key={supplier.id}
                              type="button"
                              role="option"
                              aria-selected={issue.issue.milesSupplier === supplier.name}
                              onClick={() => {
                                updateMiles({ milesSupplier: supplier.name });
                                setSupplierQuery(supplier.name);
                                setSupplierOptionsOpen(false);
                              }}
                            >
                              <strong>{supplier.name}</strong>
                              <small>{supplier.type || supplier.contact || "Fornecedor cadastrado"}</small>
                            </button>
                            ))}
                            {supplierQuery.trim() && !hasExactSupplier ? (
                            <button
                              type="button"
                              className="supplier-picker-create"
                              onClick={() => {
                                setNewSupplierName(supplierQuery.trim());
                                setSupplierOptionsOpen(false);
                              }}
                            >
                              ＋ Cadastrar novo fornecedor “{supplierQuery.trim()}”
                            </button>
                            ) : null}
                            {!supplierMatches.length && !supplierQuery.trim() ? (
                              <span className="supplier-picker-empty">Nenhum fornecedor cadastrado. Digite um nome para cadastrar.</span>
                            ) : null}
                          </div>
                        </div>
                      ) : null}
                    </div>
                    <small>Selecione o fornecedor das milhas</small>
                  </Field>
                  <div className="miles-cost-grid">
                    <Field label="Pontos">
                      <input
                        className="input"
                        type="number"
                        min="0"
                        step="1000"
                        value={issue.issue.pointsAmount || ""}
                        onChange={(event) => updateMiles({ pointsAmount: Math.max(0, Number(event.target.value)) })}
                        placeholder="10000"
                      />
                      <small>Quantidade de pontos gastos</small>
                    </Field>
                    <Field label="Custo do milheiro">
                      <CurrencyInput
                        value={issue.issue.thousandCost}
                        onChange={(thousandCost) => updateMiles({ thousandCost })}
                      />
                      <small>Custo de cada 1000 pontos comprados</small>
                    </Field>
                    <Field label="Taxas">
                      <CurrencyInput
                        value={issue.issue.fees}
                        onChange={(fees) => updateMiles({ fees })}
                      />
                      <small>Gastos com taxas aeroportuárias</small>
                    </Field>
                  </div>
                </>
              ) : (
                <Field label="Valor">
                  <CurrencyInput
                    value={issue.cost}
                    onChange={(cost) => onChange({ ...issue, cost })}
                  />
                  <small>Valor pago na compra da emissão</small>
                </Field>
              )}
            </div>
            <div className={`issue-profit ${profit < 0 ? "issue-profit-negative" : ""}`}>
              <div>
                <strong>↗ Lucro</strong>
                <span>{money(profit)}</span>
              </div>
              <small>Valor da venda {money(issue.cashPrice)} − custo da emissão {money(emissionCost)}</small>
            </div>
          </Panel>
          <Panel title="Observações">
            <textarea
              className="input min-h-32"
              value={issue.issue.extraNotes}
              onChange={(e) => updateIssue({ extraNotes: e.target.value })}
              placeholder="Adicione informações extras"
            />
          </Panel>
        </div>
      ) : null}
      {tab === "reservation" ? (
        <div className="grid gap-4">
          <div>
            <strong className="issue-service-label">Tipo de emissão</strong>
            <div className="issue-service-grid">
              {(
                [
                  ["flight", "Passagem aérea"],
                  ["car", "Aluguel de carro"],
                  ["hotel", "Hospedagem"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  className={
                    issue.issueType === value
                      ? "issue-service-active"
                      : "issue-service-option"
                  }
                  onClick={() => onChange({ ...issue, issueType: value })}
                >
                  {label}
                </button>
              ))}
            </div>
            <small className="issue-help">
              Cada emissão pode ter apenas um tipo de serviço emitido
            </small>
          </div>
          {issue.issueType === "flight" ? (
            <SectionBand icon="✈" title="Emissões de voo" action="Nova viagem" onImport={() => setQuoteImportOpen(true)}>
              <CompactFlightBlock
                title="Viagem de ida"
                flight={issue.flightOut}
                onChange={(flightOut) => onChange({
                  ...issue,
                  flightOut,
                  route: flightRoute(flightOut, issue.flightBack),
                })}
                segments={issue.flightOutSegments ?? []}
                onSegmentsChange={(flightOutSegments) => onChange({ ...issue, flightOutSegments })}
                showSummary={false}
              />
              <CompactFlightBlock
                title="Viagem de volta"
                flight={issue.flightBack}
                onChange={(flightBack) => onChange({
                  ...issue,
                  flightBack,
                  route: flightRoute(issue.flightOut, flightBack),
                })}
                segments={issue.flightBackSegments ?? []}
                onSegmentsChange={(flightBackSegments) => onChange({ ...issue, flightBackSegments })}
                showSummary={false}
              />
            </SectionBand>
          ) : issue.issueType === "car" ? (
            <CarsForm quote={issue} onChange={onChange} onImport={() => setQuoteImportOpen(true)} />
          ) : (
            <HotelsForm quote={issue} onChange={onChange} onImport={() => setQuoteImportOpen(true)} />
          )}
        </div>
      ) : null}
      {tab === "options" ? (
        <Panel title="Configuração do PDF">
          <label className="toggle-row">
            <input
              type="checkbox"
              checked={issue.issue.showLogo}
              onChange={(e) => updateIssue({ showLogo: e.target.checked })}
            />{" "}
            Mostrar logo e dados da RM Partiu Viagens
          </label>
          <div className="document-preview mt-4">
            {issue.issue.showLogo ? (
              <div className="document-preview-brand">
                {settings.logoDataUrl ? (
                  <img src={settings.logoDataUrl} alt={`Logo de ${settings.companyName || "RM Partiu Viagens"}`} />
                ) : (
                  <span className="document-preview-logo-fallback">RM</span>
                )}
                <strong>{settings.companyName || "RM Partiu Viagens"}</strong>
              </div>
            ) : null}
            <h3>{issue.destination}</h3>
            <p>
              {issue.client} · {flightRoute(issue.flightOut, issue.flightBack, issue.route)}
            </p>
            <p>Localizador: {issue.issue.locator || "Não informado"}</p>
            <p className="document-price">{money(issue.cashPrice)}</p>
          </div>
        </Panel>
      ) : null}
      {tab === "attachments" ? (
        <Panel title="Anexos da emissão">
          <div className="issue-attachment-toolbar">
            <div>
              <strong>Confirmações, vouchers e documentos</strong>
              <small>PDF, JPG, PNG, WEBP, DOC/DOCX e XLS/XLSX. Até 1,5 MB por arquivo e 2 MB no total.</small>
            </div>
            <label className="light-mini issue-attachment-upload">
              ＋ Adicionar anexos
              <input
                className="sr-only"
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx"
                onChange={(event) => { void addAttachments(event.currentTarget.files); event.currentTarget.value = ""; }}
              />
            </label>
          </div>
          {attachmentError ? <p className="issue-attachment-error" role="alert">{attachmentError}</p> : null}
          {issue.issue.attachments.length ? (
            <ul className="issue-attachment-list">
              {issue.issue.attachments.map((attachment) => (
                <li key={attachment.id}>
                  <span className="issue-attachment-icon" aria-hidden="true">▱</span>
                  <div>
                    <strong>{attachment.name}</strong>
                    <small>{Math.max(1, Math.round(attachment.size / 1024)).toLocaleString("pt-BR")} KB</small>
                  </div>
                  <div className="issue-attachment-actions">
                    <button className="dark-mini" type="button" onClick={() => viewAttachment(attachment)}>Visualizar</button>
                    <a className="dark-mini" href={attachment.dataUrl} download={attachment.name}>Baixar</a>
                    <button className="danger-mini" type="button" onClick={() => updateIssue({ attachments: issue.issue.attachments.filter((item) => item.id !== attachment.id) })}>Excluir</button>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="issue-attachment-empty">Nenhum anexo adicionado.</p>}
        </Panel>
      ) : null}
      {importOpen ? (
        <IssueImportModal
          onClose={() => setImportOpen(false)}
          onImport={(data, context) => {
            const passengers = importedPassengers(data.passengers, context.surname);
            const flights = (data.flights ?? []).map((flight) => importedFlightToFlight(flight, passengers, data.airline || context.airline));
            const outbound = flights.filter((flight, index) => {
              const direction = data.flights?.[index]?.direction?.toLocaleLowerCase("pt-BR") ?? "";
              return !direction || direction.includes("out") || direction.includes("ida");
            });
            const returning = flights.filter((flight, index) => {
              const direction = data.flights?.[index]?.direction?.toLocaleLowerCase("pt-BR") ?? "";
              return direction.includes("return") || direction.includes("volta");
            });
            const effectiveOutbound = outbound.length ? outbound : flights.slice(0, 1);
            const lastFlight = flights.at(-1);
            const effectiveReturn = returning.length ? returning : flights.length > 1 && lastFlight?.to === flights[0]?.from ? [lastFlight] : [];
            const flightOut = effectiveOutbound[0] ?? emptyFlight();
            const flightBack = effectiveReturn[0] ?? emptyFlight();
            onChange({
              ...issue,
              client: issue.client === "Novo cliente" && passengers[0] ? `${passengers[0].name} ${passengers[0].surname}`.trim() : issue.client,
              destination: airportRouteLabel(flightOut.to),
              route: flightRoute(flightOut, flightBack),
              startDate: flightOut.date || issue.startDate,
              endDate: flightBack.date || flightOut.arrivalDate || issue.endDate,
              issue: {
                ...issue.issue,
                locator: data.locator?.trim().toUpperCase() || context.locator,
                provider: data.airline?.trim() || context.airline,
                ticket: passengers.find((passenger) => passenger.ticket)?.ticket || issue.issue.ticket,
                extraNotes: "Dados importados pela Thunderbit. Confira horários, datas, passageiros e bagagens antes de salvar.",
              },
              flightOut,
              flightOutSegments: effectiveOutbound.slice(1),
              flightBack,
              flightBackSegments: effectiveReturn.slice(1),
            });
            setImportOpen(false);
            setTab("reservation");
          }}
        />
      ) : null}
      {quoteImportOpen ? (
        <QuoteImportModal
          quotes={availableQuotes}
          description={`Selecione um orçamento para preencher ${issue.issueType === "car" ? "o aluguel de carro" : issue.issueType === "hotel" ? "as hospedagens" : "a passagem aérea"}.`}
          onClose={() => setQuoteImportOpen(false)}
          onImport={(quote) => {
            onChange({
              ...issue,
              client: quote.client,
              destination: quote.destination,
              route: quote.route,
              startDate: quote.startDate,
              endDate: quote.endDate,
              cashPrice: quote.cashPrice,
              ...(issue.issueType === "car" ? {
                car: { ...quote.car },
                carOptions: (quote.carOptions ?? []).map((car) => ({ ...car })),
              } : issue.issueType === "hotel" ? {
                hotel: { ...quote.hotel, photoNames: quote.hotel.photoNames?.slice() },
                hotelOptions: (quote.hotelOptions ?? []).map((hotel) => ({ ...hotel, photoNames: hotel.photoNames?.slice() })),
              } : {
                flightOut: normalizeFlight(quote.flightOut),
                flightBack: normalizeFlight(quote.flightBack),
              }),
            });
            setQuoteImportOpen(false);
          }}
        />
      ) : null}
      {newClient ? (
        <ClientModal
          client={newClient}
          quotes={availableQuotes}
          initialTab="registration"
          onClose={() => setNewClient(null)}
          onDelete={() => setNewClient(null)}
          onSave={(client) => {
            onClientsChange([client, ...clients]);
            onChange({ ...issue, client: client.name });
            setNewClient(null);
          }}
        />
      ) : null}
      {newSupplierName ? (
        <SupplierModal
          newRecord
          initial={{
            id: uid(),
            name: newSupplierName,
            type: "Milhas",
            contact: "",
            notes: "",
            phone: "",
            document: "",
            counter: "",
            createdAt: new Date().toISOString(),
          }}
          onClose={() => setNewSupplierName(null)}
          onSave={(supplier) => {
            onSuppliersChange([supplier, ...suppliers]);
            updateMiles({ milesSupplier: supplier.name });
            setSupplierQuery(supplier.name);
            setNewSupplierName(null);
          }}
        />
      ) : null}
    </div>
  );
}

function QuoteImportModal({
  quotes,
  onClose,
  onImport,
  description = "Selecione um orçamento para preencher a passagem aérea.",
  confirmLabel = "Importar orçamento",
}: {
  quotes: Quote[];
  onClose: () => void;
  onImport: (quote: Quote) => void;
  description?: string;
  confirmLabel?: string;
}) {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const filtered = quotes.filter((quote) => `${quote.name} ${quote.client} ${quote.destination} ${quote.route}`.toLowerCase().includes(search.toLowerCase()));
  const selectedQuote = quotes.find((quote) => quote.id === selectedId);
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-card quote-import-modal">
        <div className="flex items-center justify-between gap-3">
          <div><h2>Importar orçamento</h2><p className="text-sm text-[#9fc8ee]">{description}</p></div>
          <button className="danger-mini" onClick={onClose}>Fechar</button>
        </div>
        <input className="input mt-4" aria-label="Buscar orçamentos" placeholder="Buscar por cliente, destino ou rota" value={search} onChange={(event) => setSearch(event.target.value)} autoFocus />
        <div className="quote-import-list">
          {filtered.length ? filtered.map((quote) => (
            <button key={quote.id} type="button" className={selectedId === quote.id ? "quote-import-selected" : ""} aria-pressed={selectedId === quote.id} onClick={() => setSelectedId(quote.id)}>
              <span><strong>{quote.name || "Orçamento sem nome"}</strong><small>{quote.client || "Cliente não informado"}</small></span>
              <span><b>{quote.destination || "Destino não informado"}</b><small>{quote.route || "Rota não informada"}</small></span>
            </button>
          )) : <div className="empty-state"><strong>Nenhum orçamento disponível</strong><p>Crie e salve um orçamento antes de importar.</p></div>}
        </div>
        <div className="quote-import-footer">
          <span>{selectedQuote ? `Selecionado: ${selectedQuote.name || selectedQuote.client}` : "Selecione um orçamento acima"}</span>
          <button className="light-mini" type="button" disabled={!selectedQuote} onClick={() => selectedQuote && onImport(selectedQuote)}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

function IssueImportModal({
  onClose,
  onImport,
}: {
  onClose: () => void;
  onImport: (data: ImportedFlightData, context: { airline: string; locator: string; surname: string }) => void;
}) {
  const airlineOptions = [
    { name: "Azul", logo: "/airlines/azul.svg" },
    { name: "American Airlines", logo: "/api/airlines/logo?code=AA", showName: true },
    { name: "GOL", logo: "/airlines/gol.svg" },
    { name: "Iberia", logo: "/api/airlines/logo?code=IB", showName: true },
    { name: "LATAM", logo: "/airlines/latam.svg" },
  ];
  const [airline, setAirline] = useState("Azul");
  const [locator, setLocator] = useState("");
  const [surname, setSurname] = useState("");
  const [departureAirport, setDepartureAirport] = useState("");
  const [status, setStatus] = useState<"idle" | "loading">("idle");
  const [error, setError] = useState("");
  const submit = async () => {
    if (status === "loading") return;
    setStatus("loading");
    setError("");
    try {
      const response = await fetch("/api/issues/import-flight", {
        method: "POST",
        cache: "no-store",
        headers: JSON_MUTATION_HEADERS,
        body: JSON.stringify({ airline, locator: locator.trim(), surname: surname.trim(), departureAirport: departureAirport.trim() }),
      });
      const result = await response.json() as { data?: ImportedFlightData; error?: string };
      if (!response.ok || !result.data) throw new Error(result.error || "Não foi possível importar essa emissão.");
      if (!result.data.flights?.length) throw new Error("A página foi consultada, mas nenhum trecho de voo foi encontrado.");
      onImport(result.data, { airline, locator: locator.trim().toUpperCase(), surname: surname.trim() });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Não foi possível importar essa emissão.");
    } finally {
      setStatus("idle");
    }
  };
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="flight-import-title">
      <div className="modal-card flight-import-modal">
        <div className="flight-import-heading">
          <div>
            <h2 id="flight-import-title">Importe sua emissão com o código da reserva</h2>
            <p>
              Agora é possível importar suas emissões diretamente com os dados das companhias aéreas
            </p>
          </div>
          <button className="flight-import-close" type="button" aria-label="Fechar" onClick={onClose} disabled={status === "loading"}>
            ×
          </button>
        </div>
        <div className="flight-import-content">
          <div className="flight-airline-grid" role="radiogroup" aria-label="Companhia aérea">
            {airlineOptions.map((option) => (
              <button
                key={option.name}
                type="button"
                className={airline === option.name ? "flight-airline-active" : "flight-airline-option"}
                aria-pressed={airline === option.name}
                aria-label={option.name}
                onClick={() => { setAirline(option.name); setError(""); }}
              >
                <img src={option.logo} alt={option.name} />
                {option.showName ? <span>{option.name}</span> : null}
              </button>
            ))}
          </div>
          <div className="flight-import-form">
            <Field label="Localizador">
              <input
                className="input"
                value={locator}
                onChange={(e) => setLocator(e.target.value.toUpperCase())}
                placeholder="Código da reserva (IKPL3X)"
                autoFocus
              />
            </Field>
            {airline === "GOL" ? (
              <Field label="Sobrenome">
                <input
                  className="input"
                  value={surname}
                  onChange={(e) => setSurname(e.target.value)}
                  placeholder="Sobrenome do passageiro"
                />
              </Field>
            ) : null}
            <Field label="Aeroporto de partida">
              <div className="flight-airport-input">
                <PlaneSparkIcon />
                <AirportInput value={departureAirport} onChange={(airport) => setDepartureAirport(airport.split(" - ")[0])} placeholder="Aeroporto de partida (IATA)" />
              </div>
            </Field>
            <button
              className="flight-import-submit"
              type="button"
              disabled={!locator.trim() || departureAirport.trim().length !== 3 || (airline === "GOL" && !surname.trim()) || status === "loading"}
              onClick={submit}
            >
              <PlaneSparkIcon />
              {status === "loading" ? "Buscando..." : "Buscar emissão"}
            </button>
          </div>
        </div>
        {error ? <div className="flight-import-error" role="alert">{error}</div> : null}
      </div>
    </div>
  );
}
function Clients({
  clients,
  quotes,
  onChange,
  onOpenIssues,
}: {
  clients: Client[];
  quotes: Quote[];
  onChange: (clients: Client[]) => void;
  onOpenIssues: (clientName: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Client | null>(null);
  const [initialTab, setInitialTab] = useState<ClientTab>("data");
  const [cards, setCards] = useState(false);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const names = (client: Client) => {
    const parts = client.name.trim().split(/\s+/).filter(Boolean);
    return {
      first: parts[0] || "Sem nome",
      last: client.surname || parts.slice(1).join(" ") || "Não definido",
    };
  };
  const rows = Array.from(
    new Map(clients.map((client) => [client.id, client])).values(),
  ).filter((client) =>
    `${client.name} ${client.document} ${client.email} ${client.phone}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const openNew = () => {
    setInitialTab("registration");
    setSelected({
      id: uid(),
      name: "",
      phone: "",
      email: "",
      birthday: "",
      document: "",
      passport: "",
      origin: "Manual",
      createdAt: new Date().toISOString(),
    });
  };
  const save = (client: Client) => {
    onChange(
      clients.some((item) => item.id === client.id)
        ? clients.map((item) => (item.id === client.id ? client : item))
        : [client, ...clients],
    );
    setSelected(null);
  };
  const remove = (client: Client) => {
    if (!confirm(`Excluir ${client.name || "este cliente"}?`)) return;
    onChange(clients.filter((item) => item.id !== client.id));
    setSelected(null);
  };
  const exportClients = () => {
    downloadClientsPdf(clients);
  };
  return (
    <div className="client-page">
      <div className="supplier-toolbar">
        <input
          className="input supplier-search"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          placeholder="Pesquise pelo nome, CPF/CNPJ, email ou celular"
          aria-label="Pesquisar clientes"
        />
        <div className="supplier-actions">
          <button className="client-action client-action-primary" onClick={openNew}>
            <PlusIcon />
            <span>Novo cliente</span>
          </button>
          <button
            className="client-action client-action-secondary"
            onClick={exportClients}
            disabled={!clients.length}
            title={!clients.length ? "Nenhum cliente para exportar" : "Exportar clientes em PDF"}
          >
            <DownloadIcon />
            <span>Exportar PDF</span>
          </button>
          <button
            className={`icon-button ${!cards ? "view-active" : ""}`}
            onClick={() => setCards(false)}
            title="Tabela"
          >
            ▦
          </button>
          <button
            className={`icon-button ${cards ? "view-active" : ""}`}
            onClick={() => setCards(true)}
            title="Cartões"
          >
            □
          </button>
        </div>
      </div>
      {cards ? (
        <div className="client-cards">
          {pageRows.map((client) => (
            <ClientCard
              key={client.id}
              client={client}
              names={names(client)}
              onView={() => {
                setInitialTab("data");
                setSelected(client);
              }}
              onIssues={() => onOpenIssues(client.name)}
            />
          ))}
        </div>
      ) : (
        <div className="client-table table-wrap">
          <table>
            <thead>
              <tr>
                <th>Nome　↕</th>
                <th>Sobrenome　↕</th>
                <th>CPF/CNPJ　↕</th>
                <th>Email　↕</th>
                <th>Telefone　↕</th>
                <th>Criado em</th>
                <th aria-label="Ações" />
              </tr>
            </thead>
            <tbody>
              {pageRows.map((client) => {
                const n = names(client);
                return (
                  <tr key={client.id}>
                    <td>
                      <strong>{n.first}</strong>
                    </td>
                    <td>
                      <strong>{n.last}</strong>
                    </td>
                    <td>{client.document || "Não definido"}</td>
                    <td>{client.email || "Não definido"}</td>
                    <td>{client.phone || "Não definido"}</td>
                    <td>
                      {client.createdAt
                        ? new Date(client.createdAt).toLocaleDateString("pt-BR")
                        : "Há algumas semanas"}
                    </td>
                    <td>
                      <div className="client-row-actions">
                        <button
                          title="Ver dados"
                          aria-label={`Ver dados de ${client.name}`}
                          onClick={() => {
                            setInitialTab("data");
                            setSelected(client);
                          }}
                        >
                          ◉
                        </button>
                        <button
                          title="Ver emissões"
                          aria-label={`Ver emissões de ${client.name}`}
                          onClick={() => onOpenIssues(client.name)}
                        >
                          ▣
                        </button>
                        <button
                          title="Excluir"
                          aria-label={`Excluir ${client.name}`}
                          onClick={() => remove(client)}
                        >
                          •••
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="supplier-pagination">
        <strong>Itens por página</strong>
        <select className="input" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
          <option value={10}>10</option>
          <option value={20}>20</option>
        </select>
        <strong>Página {currentPage} de {totalPages}</strong>
        <button className="icon-button" disabled={currentPage === 1} onClick={() => setPage((value) => Math.max(1, value - 1))} aria-label="Página anterior">‹</button>
        <button className="icon-button" disabled={currentPage === totalPages} onClick={() => setPage((value) => Math.min(totalPages, value + 1))} aria-label="Próxima página">›</button>
      </div>
      {selected ? (
        <ClientModal
          key={`${selected.id}-${initialTab}`}
          client={selected}
          quotes={quotes}
          initialTab={initialTab}
          onClose={() => setSelected(null)}
          onSave={save}
          onDelete={() => remove(selected)}
        />
      ) : null}
    </div>
  );
}

type ClientTab = "data" | "registration" | "passport";

function ClientCard({
  client,
  names,
  onView,
  onIssues,
}: {
  client: Client;
  names: { first: string; last: string };
  onView: () => void;
  onIssues: () => void;
}) {
  return (
    <article className="client-card">
      <div>
        <strong>
          {names.first} {names.last}
        </strong>
        <p>{client.email || "E-mail não definido"}</p>
        <p>{client.phone || "Telefone não definido"}</p>
      </div>
      <div className="client-row-actions">
        <button onClick={onView} title="Ver dados">
          ◉
        </button>
        <button onClick={onIssues} title="Ver emissões">
          ▣
        </button>
      </div>
    </article>
  );
}

function ClientModal({
  client,
  quotes,
  initialTab,
  onClose,
  onSave,
  onDelete,
}: {
  client: Client;
  quotes: Quote[];
  initialTab: ClientTab;
  onClose: () => void;
  onSave: (client: Client) => void;
  onDelete: () => void;
}) {
  const parts = client.name.trim().split(/\s+/).filter(Boolean);
  const [tab, setTab] = useState<ClientTab>(initialTab);
  const [first, setFirst] = useState(parts[0] || "");
  const [last, setLast] = useState(client.surname || parts.slice(1).join(" "));
  const [draft, setDraft] = useState(client);
  const profit = quotes
    .filter((q) => q.client === client.name && q.status === "emitido")
    .reduce((sum, q) => sum + q.cashPrice - q.cost, 0);
  const commit = () =>
    onSave({
      ...draft,
      name: [first, last].filter(Boolean).join(" "),
      surname: last,
    });
  const copy = (value: string) =>
    value && navigator.clipboard?.writeText(value);
  const DataItem = ({
    label,
    value,
    wide = false,
  }: {
    label: string;
    value: string;
    wide?: boolean;
  }) => (
    <div className={`client-data-item ${wide ? "client-data-wide" : ""}`}>
      <div>
        <strong>{label}</strong>
        <p>{value || "Não definido"}</p>
      </div>
      {value ? (
        <button title={`Copiar ${label}`} onClick={() => copy(value)}>
          ▣
        </button>
      ) : null}
    </div>
  );
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Dados do cliente"
    >
      <div className="modal-card client-modal">
        <div className="modal-title">
          <div className="client-tabs">
            <button
              className={tab === "data" ? "active" : ""}
              onClick={() => setTab("data")}
            >
              Dados
            </button>
            <button
              className={tab === "registration" ? "active" : ""}
              onClick={() => setTab("registration")}
            >
              Cadastro
            </button>
            <button
              className={tab === "passport" ? "active" : ""}
              onClick={() => setTab("passport")}
            >
              Passaporte
            </button>
          </div>
          <button className="row-icon" onClick={onClose} aria-label="Fechar">
            ×
          </button>
        </div>
        {tab === "data" ? (
          <div className="client-data-grid">
            <DataItem label="Nome" value={first} wide />
            <DataItem label="Sobrenome" value={last} wide />
            <DataItem label="CPF/CNPJ" value={draft.document} />
            <DataItem label="Data de nascimento" value={draft.birthday} />
            <DataItem label="Email" value={draft.email} />
            <DataItem label="Telefone" value={draft.phone} />
            <DataItem label="Cidade/UF" value={[draft.city, draft.state].filter(Boolean).join(" / ")} />
            <DataItem
              label="Número do passaporte"
              value={draft.passport}
              wide
            />
            <DataItem label="Lucro" value={money(profit)} wide />
          </div>
        ) : null}
        {tab === "registration" ? (
          <div className="form-grid client-form">
            <Field label="Nome">
              <input
                className="input"
                placeholder="Nome"
                value={first}
                onChange={(e) => setFirst(e.target.value)}
              />
            </Field>
            <Field label="Sobrenome">
              <input
                className="input"
                placeholder="Sobrenome"
                value={last}
                onChange={(e) => setLast(e.target.value)}
              />
            </Field>
            <Field label="CPF/CNPJ">
              <input
                className="input"
                value={draft.document}
                onChange={(e) =>
                  setDraft({ ...draft, document: e.target.value })
                }
                placeholder="000.000.000-00"
              />
            </Field>
            <SingleDatePicker manual label="Data de nascimento" value={draft.birthday} onChange={(birthday) => setDraft({ ...draft, birthday })} />
            <Field label="E-mail">
              <input
                className="input"
                type="email"
                placeholder="exemplo@email.com"
                value={draft.email}
                onChange={(e) => setDraft({ ...draft, email: e.target.value })}
              />
            </Field>
            <Field label="Telefone">
              <input
                className="input"
                value={draft.phone}
                onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
                placeholder="+55"
              />
            </Field>
            <Field label="Endereço">
              <input
                className="input client-address"
                value={draft.address || ""}
                onChange={(e) =>
                  setDraft({ ...draft, address: e.target.value })
                }
                placeholder="Adicionar endereço"
              />
            </Field>
            <Field label="Cidade">
              <input className="input" value={draft.city || ""} onChange={(e) => setDraft({ ...draft, city: e.target.value, ibgeCode: undefined })} placeholder="Ex.: São Paulo" />
            </Field>
            <Field label="UF">
              <input className="input" maxLength={2} value={draft.state || ""} onChange={(e) => setDraft({ ...draft, state: e.target.value.toUpperCase(), ibgeCode: undefined })} placeholder="SP" />
            </Field>
          </div>
        ) : null}
        {tab === "passport" ? (
          <div className="passport-form">
            <label className="passport-switch">
              <span>
                <strong>Possui passaporte?</strong>
                <small>Permite adicionar dados do passaporte do cliente</small>
              </span>
              <input
                type="checkbox"
                checked={draft.hasPassport || Boolean(draft.passport)}
                onChange={(e) =>
                  setDraft({ ...draft, hasPassport: e.target.checked })
                }
              />
            </label>
            {draft.hasPassport || draft.passport ? (
              <div className="form-grid">
                <Field label="Número do passaporte">
                  <input
                    className="input"
                    placeholder="Ex.: FA123456"
                    value={draft.passport}
                    onChange={(e) =>
                      setDraft({ ...draft, passport: e.target.value })
                    }
                  />
                </Field>
                <SingleDatePicker label="Data de expedição" value={draft.passportIssuedAt || ""} onChange={(passportIssuedAt) => setDraft({ ...draft, passportIssuedAt })} />
                <SingleDatePicker label="Data de validade" value={draft.passportExpiresAt || ""} onChange={(passportExpiresAt) => setDraft({ ...draft, passportExpiresAt })} />
                <Field label="País">
                  <input
                    className="input"
                    placeholder="Ex.: Brasil"
                    value={draft.passportCountry || ""}
                    onChange={(e) =>
                      setDraft({ ...draft, passportCountry: e.target.value })
                    }
                  />
                </Field>
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="modal-footer">
          <SaveButton className="white-button" onSave={commit} />
          <button className="dark-button delete-button" onClick={onDelete}>
            Excluir
          </button>
        </div>
      </div>
    </div>
  );
}
function Finance({
  quotes,
}: {
  totals: {
    sales: number;
    profit: number;
    costs: number;
    quotes: number;
    issues: number;
  };
  quotes: Quote[];
}) {
  const [period, setPeriod] = useState<"today" | "week" | "month" | "year" | "custom">("month");
  const [range, setRange] = useState({ from: "", to: "" });
  const now = new Date();
  const isInPeriod = (value: string) => {
    if (!value) return false;
    const date = new Date(value.includes("T") ? value : `${value}T12:00:00`);
    if (period === "custom") return (!range.from || date >= new Date(`${range.from}T00:00:00`)) && (!range.to || date <= new Date(`${range.to}T23:59:59`));
    if (period === "today") return date.toDateString() === now.toDateString();
    if (period === "week") {
      const start = new Date(now);
      start.setDate(now.getDate() - ((now.getDay() + 6) % 7));
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setDate(start.getDate() + 7);
      return date >= start && date < end;
    }
    if (period === "year") return date.getFullYear() === now.getFullYear();
    return date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
  };
  const financeRows = quotes.filter((quote) =>
    !quote.isDemo &&
    quote.isIssue &&
    quote.status !== "cancelado" &&
    isInPeriod(quote.issue.saleDate || quote.createdAt),
  );
  const quoteRows = quotes.filter((quote) =>
    !quote.isDemo && !quote.isIssue && isInPeriod(quote.createdAt),
  );
  // Historical Airpass totals supplied for 2026; do not carry them into later years.
  const includeAirpassHistory = period === "year" && now.getFullYear() === 2026;
  const sales = financeRows.reduce((sum, quote) => sum + quote.cashPrice, includeAirpassHistory ? 41212.75 : 0);
  const costs = financeRows.reduce((sum, quote) => sum + issueCost(quote), includeAirpassHistory ? 36519.39 : 0);
  return (
    <div className="grid gap-5">
      <span className="w-max rounded-full border border-[#1c3148] px-4 py-2 text-sm">
        Beta
      </span>
      <div>
        <p className="text-[#9fc8ee]">RM Partiu Viagens</p>
        <h1 className="text-3xl font-black">Financeiro</h1>
      </div>
      <div className="segments">
        {([['today','Hoje'],['week','Esta semana'],['month','Este mês'],['year','Este ano'],['custom','Escolher período']] as const).map(([value,label]) => <button key={value} className={period === value ? "segment-active" : "segment"} onClick={() => setPeriod(value)}>{label}</button>)}
      </div>
      {period === "custom" ? <div className="form-grid"><DateRangePicker label="Período" start={range.from} end={range.to} onChange={(from, to) => setRange({ from, to })} /></div> : null}
      <div className="metric-grid">
        <Metric title="Vendas" value={money(sales)} />
        <Metric title="Lucro" value={money(sales - costs)} />
        <Metric title="Despesas" value={money(costs)} />
        <Metric title="Orçamentos criados" value={String(quoteRows.length)} />
        <Metric title="Emissões geradas" value={String(financeRows.length)} />
      </div>
      <FinanceCharts
        rows={financeRows.map((q) => ({
          date: q.issue.saleDate || q.createdAt,
          destination: q.destination,
          sales: q.cashPrice,
          cost: issueCost(q),
          profit: q.cashPrice - issueCost(q),
        }))}
        sales={sales}
        costs={costs}
        period={period}
        range={range}
        includeAirpassHistory={includeAirpassHistory}
      />
      <Panel title="Movimentações">
        {financeRows.map((q) => (
          <TimelineItem
            key={q.id}
            icon="$"
            title={`${q.client} · ${q.destination}`}
            detail={`${money(q.cashPrice)} · lucro ${money(q.cashPrice - issueCost(q))}`}
          />
        ))}
      </Panel>
    </div>
  );
}
function Calendar({
  quotes,
  clients,
  events,
  onChange,
}: {
  quotes: Quote[];
  clients: Client[];
  events: CalendarEvent[];
  onChange: (events: CalendarEvent[]) => void;
}) {
  const [cursor, setCursor] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(todayIso());
  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState({ title: "", date: todayIso(), description: "" });
  const [completedAutomaticIds, setCompletedAutomaticIds] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      return JSON.parse(localStorage.getItem("rm-travel-hub-calendar-completed-v1") || "[]") as string[];
    } catch {
      return [];
    }
  });
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstWeekday = new Date(year, month, 1).getDay();
  const monthLength = new Date(year, month + 1, 0).getDate();
  const cells = Array.from({ length: 42 }, (_, index) => {
    const day = index - firstWeekday + 1;
    return day > 0 && day <= monthLength ? day : null;
  });
  const monthLabel = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
  }).format(cursor);
  const isoForDay = (day: number) =>
    `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const automaticItems = useMemo(() => calendarAutomaticItems(clients, quotes, year), [clients, quotes, year]);
  const agendaItems: AgendaItem[] = [
    ...automaticItems,
    ...events.map((event) => ({ ...event, kind: "manual" as const, automatic: false })),
  ];
  const selectedItems = agendaItems.filter((event) => event.date === selectedDate);
  const isCompleted = (event: AgendaItem) => event.automatic
    ? completedAutomaticIds.includes(event.id)
    : Boolean(event.completed);
  const toggleCompleted = (event: AgendaItem) => {
    if (event.automatic) {
      setCompletedAutomaticIds((current) => {
        const next = current.includes(event.id)
          ? current.filter((id) => id !== event.id)
          : [...current, event.id];
        localStorage.setItem("rm-travel-hub-calendar-completed-v1", JSON.stringify(next));
        return next;
      });
      return;
    }
    onChange(events.map((item) => item.id === event.id ? { ...item, completed: !item.completed } : item));
  };
  const openCreate = () => {
    setDraft({ title: "", date: selectedDate, description: "" });
    setModalOpen(true);
  };
  return (
    <div className="grid gap-4">
      <Toolbar title="Calendário" action="Adicionar evento" onAction={openCreate} />
      <div className="calendar-shell">
        <Panel title={monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1)}>
          <div className="mb-4 flex flex-wrap gap-2">
            <button className="dark-mini" onClick={() => setCursor(new Date(year, month - 1, 1))}>← Mês anterior</button>
            <button className="dark-mini" onClick={() => setCursor(new Date())}>Hoje</button>
            <button className="dark-mini" onClick={() => setCursor(new Date(year, month + 1, 1))}>Próximo mês →</button>
          </div>
          <div className="calendar-grid">
            {["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"].map((d) => (
              <strong key={d}>{d}</strong>
            ))}
            {cells.map((day, index) => {
              if (!day) return <div key={`empty-${index}`} className="calendar-day calendar-empty" />;
              const date = isoForDay(day);
              const dayItems = agendaItems.filter((item) => item.date === date);
              return (
                <button
                  key={date}
                  className={`calendar-day text-left ${selectedDate === date ? "calendar-selected" : ""}`}
                  onClick={() => setSelectedDate(date)}
                  aria-label={`${day} de ${monthLabel}${dayItems.length ? `, ${dayItems.length} compromisso(s)` : ""}`}
                >
                  <span>{day}</span>
                  {dayItems.slice(0, 2).map((item) => (
                    <em key={item.id} className={`calendar-marker calendar-marker-${item.kind}`} title={item.title}>
                      {item.kind === "birthday" ? "Aniversário" : item.kind === "checkin" ? "Check-in" : item.title}
                    </em>
                  ))}
                  {dayItems.length > 2 ? <small className="calendar-more">+{dayItems.length - 2} compromisso(s)</small> : null}
                </button>
              );
            })}
          </div>
        </Panel>
        <Panel title={`Tarefas de ${selectedDate.split("-").reverse().join("/")}`}>
          {selectedItems.length === 0 ? <p className="text-[#9fc8ee]">Nenhuma tarefa para esta data.</p> : null}
          {selectedItems.map((event) => {
            const completed = isCompleted(event);
            return (
            <div key={event.id} className={`calendar-task calendar-task-${event.kind} ${completed ? "calendar-task-completed" : ""}`}>
              <div className="min-w-0 flex-1">
                <span className="calendar-task-kind">{event.kind === "birthday" ? "Aniversário" : event.kind === "checkin" ? "Check-in" : "Evento"}</span>
                <div className="calendar-task-copy">
                  <strong>{event.title}</strong>
                  <p>{event.description || "Sem descrição"}</p>
                </div>
                {event.whatsappPhone ? (
                  <a
                    className="calendar-whatsapp"
                    href={`https://wa.me/${event.whatsappPhone}?text=${encodeURIComponent(event.whatsappMessage || "Olá!")}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Conversar com ${event.title.replace(/^(Aniversário|Check-in) de /, "")} pelo WhatsApp`}
                    title="Abrir conversa no WhatsApp"
                  >
                    <WhatsAppIcon />
                  </a>
                ) : null}
              </div>
              <div className="calendar-task-actions">
                <button
                  className="calendar-read-button"
                  type="button"
                  aria-pressed={completed}
                  onClick={() => toggleCompleted(event)}
                >
                  {completed ? "Marcar como não lido" : "Marcar como lido"}
                </button>
                {!event.automatic ? <button className="danger-mini" aria-label={`Excluir ${event.title}`} onClick={() => { if (confirm(`Excluir o evento ${event.title}?`)) onChange(events.filter((item) => item.id !== event.id)); }}>Excluir</button> : null}
              </div>
            </div>
          );})}
          <button className="light-mini mt-3" onClick={openCreate}>Novo evento</button>
        </Panel>
      </div>
      {modalOpen ? (
        <div className="modal-backdrop">
          <div className="modal-card" role="dialog" aria-label="Novo evento">
            <div className="flex items-center justify-between gap-3">
              <h2>Novo evento</h2>
              <button className="danger-mini" onClick={() => setModalOpen(false)}>Fechar</button>
            </div>
            <div className="form-grid mt-4">
              <Field label="Nome do evento"><input className="input" placeholder="Ex.: Confirmar check-in" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
              <SingleDatePicker label="Data" value={draft.date} onChange={(date) => setDraft({ ...draft, date })} />
              <Field label="Descrição do evento"><textarea className="input min-h-28" placeholder="Descreva o evento" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></Field>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button className="dark-mini" onClick={() => setModalOpen(false)}>Cancelar</button>
              <SaveButton className="light-mini" disabled={!draft.title.trim()} onSave={() => { onChange([{ id: uid(), ...draft }, ...events]); setSelectedDate(draft.date); setModalOpen(false); }} />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
function Suppliers({
  suppliers,
  quotes,
  onChange,
}: {
  suppliers: Supplier[];
  quotes: Quote[];
  onChange: (s: Supplier[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<"new" | "view" | "edit" | null>(null);
  const [selected, setSelected] = useState<Supplier | null>(null);
  const [display, setDisplay] = useState<"table" | "cards">("table");
  const [menuId, setMenuId] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const milesBySupplier = useMemo(() => {
    const totals = new Map<string, { total: number; origins: Map<string, number> }>();
    quotes.filter((quote) => quote.isIssue && !quote.isDemo && quote.status !== "cancelado" && quote.issue.method === "miles").forEach((quote) => {
      const key = quote.issue.milesSupplier.trim().toLocaleLowerCase("pt-BR");
      if (!key) return;
      const amount = Number(quote.issue.pointsAmount || 0);
      const origin = quote.issue.provider.trim() || "Não informado";
      const current = totals.get(key) || { total: 0, origins: new Map<string, number>() };
      current.total += amount;
      current.origins.set(origin, (current.origins.get(origin) || 0) + amount);
      totals.set(key, current);
    });
    return totals;
  }, [quotes]);
  const formatMiles = (value: number) => new Intl.NumberFormat("pt-BR").format(value);
  const supplierMileage = (supplier: Supplier) => milesBySupplier.get(supplier.name.trim().toLocaleLowerCase("pt-BR"));
  const supplierMiles = (supplier: Supplier) => supplierMileage(supplier)?.total || 0;
  const supplierOrigins = (supplier: Supplier) => {
    const origins = supplierMileage(supplier)?.origins;
    return origins?.size ? Array.from(origins).sort((a, b) => b[1] - a[1]).map(([name, amount]) => `${name}: ${formatMiles(amount)}`).join(" · ") : "—";
  };
  const filtered = suppliers.filter((s) =>
    `${s.name} ${s.phone ?? s.contact} ${s.document ?? ""} ${s.counter ?? ""}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const save = (supplier: Supplier) => {
    onChange(
      modal === "edit"
        ? suppliers.map((item) => (item.id === supplier.id ? supplier : item))
        : [supplier, ...suppliers],
    );
    setModal(null);
    setSelected(null);
  };
  const remove = (supplier: Supplier) => {
    if (!confirm(`Deletar o fornecedor ${supplier.name}?`)) return;
    onChange(suppliers.filter((item) => item.id !== supplier.id));
    setMenuId(null);
  };
  return (
    <div className="supplier-page">
      <div className="supplier-toolbar">
        <input
          className="input supplier-search"
          aria-label="Pesquisar fornecedores"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          placeholder="Pesquisar"
        />
        <div className="supplier-actions">
          <button className="light-mini" onClick={() => setModal("new")}>
            ＋ Novo fornecedor
          </button>
          <button
            className={`view-toggle ${display === "table" ? "view-toggle-active" : ""}`}
            onClick={() => setDisplay("table")}
            aria-label="Visualização em tabela"
          >
            ▦
          </button>
          <button
            className={`view-toggle ${display === "cards" ? "view-toggle-active" : ""}`}
            aria-label="Visualização em cartões"
            onClick={() => setDisplay("cards")}
          >
            □
          </button>
        </div>
      </div>
      {filtered.length && display === "table" ? (
        <div className="supplier-table table-wrap">
          <table>
            <thead>
              <tr>
                <th>Nome　↕</th>
                <th>Telefone　↕</th>
                <th>Balcão　↕</th>
                <th>CPF/CNPJ　↕</th>
                <th>Milhas compradas</th>
                <th>Origem das milhas</th>
                <th>Criado em</th>
                <th aria-label="Ações" />
              </tr>
            </thead>
            <tbody>
              {pageRows.map((s) => (
                <tr key={s.id}>
                  <td>
                    <strong>{s.name}</strong>
                  </td>
                  <td>
                    <strong>{s.phone || s.contact || "Não definido"}</strong>
                  </td>
                  <td>{s.counter || s.type || "Não definido"}</td>
                  <td>{s.document || "Não definido"}</td>
                  <td><strong>{formatMiles(supplierMiles(s))}</strong></td>
                  <td>{supplierOrigins(s)}</td>
                  <td>
                    <strong>
                      {s.createdAt
                        ? `Em ${new Date(s.createdAt).toLocaleDateString("pt-BR")}`
                        : "Há algumas semanas"}
                    </strong>
                  </td>
                  <td>
                    <div className="supplier-row-actions">
                      <button
                        className="row-icon"
                        onClick={() => {
                          setSelected(s);
                          setModal("edit");
                        }}
                      >
                        Editar
                      </button>
                      <button
                        className="row-icon"
                        aria-label={`Ações de ${s.name}`}
                        onClick={() => setMenuId(menuId === s.id ? null : s.id)}
                      >
                        •••
                      </button>
                      {menuId === s.id ? (
                        <div className="supplier-menu">
                          <strong>Ações</strong>
                          <button
                            onClick={() => {
                              setSelected(s);
                              setModal("edit");
                              setMenuId(null);
                            }}
                          >
                            Editar
                          </button>
                          <button
                            className="supplier-delete"
                            onClick={() => remove(s)}
                          >
                            Deletar
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : filtered.length ? (
        <div className="supplier-cards">
          {pageRows.map((s) => (
            <article className="supplier-card" key={s.id}>
              <div>
                <strong>{s.name}</strong>
                <p>{s.phone || s.contact || "Não definido"}</p>
                <p>{s.document || s.counter || s.type || "Não definido"}</p>
                <p><strong>{formatMiles(supplierMiles(s))}</strong> milhas compradas</p>
                <p>Origem: {supplierOrigins(s)}</p>
              </div>
              <div className="supplier-card-actions">
                <button
                  className="dark-mini"
                  onClick={() => {
                    setSelected(s);
                    setModal("edit");
                  }}
                >
                  Editar
                </button>
                <button className="danger-mini" onClick={() => remove(s)}>
                  Deletar
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          <h2>Nenhum fornecedor encontrado</h2>
          <p>Altere a pesquisa ou cadastre um novo fornecedor.</p>
        </div>
      )}
      <div className="supplier-pagination">
        <span>Itens por página</span>
        <select className="input" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
          <option value={10}>10</option>
          <option value={20}>20</option>
        </select>
        <strong>Página {currentPage} de {totalPages}</strong>
        <button className="view-toggle" disabled={currentPage === 1} onClick={() => setPage(1)} aria-label="Primeira página">
          ‹‹
        </button>
        <button className="view-toggle" disabled={currentPage === 1} onClick={() => setPage((value) => Math.max(1, value - 1))} aria-label="Página anterior">
          ‹
        </button>
        <button className="view-toggle" disabled={currentPage === totalPages} onClick={() => setPage((value) => Math.min(totalPages, value + 1))} aria-label="Próxima página">
          ›
        </button>
        <button className="view-toggle" disabled={currentPage === totalPages} onClick={() => setPage(totalPages)} aria-label="Última página">
          ››
        </button>
      </div>
      {modal === "new" ? (
        <SupplierModal onClose={() => setModal(null)} onSave={save} />
      ) : null}
      {modal === "view" && selected ? (
        <SupplierModal
          initial={selected}
          readOnly
          onClose={() => setModal(null)}
          onSave={() => setModal(null)}
        />
      ) : null}
      {modal === "edit" && selected ? (
        <SupplierModal
          initial={selected}
          onClose={() => setModal(null)}
          onSave={save}
        />
      ) : null}
    </div>
  );
}

function SupplierModal({
  initial,
  newRecord = false,
  readOnly = false,
  onClose,
  onSave,
}: {
  initial?: Supplier;
  newRecord?: boolean;
  readOnly?: boolean;
  onClose: () => void;
  onSave: (supplier: Supplier) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? initial?.contact ?? "");
  const [document, setDocument] = useState(initial?.document ?? "");
  const [counter, setCounter] = useState(
    initial?.counter ?? initial?.type ?? "",
  );
  return (
    <div className="modal-backdrop">
      <div
        className="modal-card supplier-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="supplier-modal-title"
      >
        <div className="modal-title">
          <h2 id="supplier-modal-title">
            {readOnly
              ? "Detalhes do fornecedor"
              : initial && !newRecord
                ? "Editar fornecedor"
                : "Novo fornecedor"}
          </h2>
          <button className="row-icon" aria-label="Fechar" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="form-grid mt-4">
          <Field label="Nome">
            <input
              className="input"
              disabled={readOnly}
              autoFocus={!readOnly}
              placeholder="Nome do fornecedor"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Telefone">
            <div className="phone-field">
              <span>🇧🇷</span>
              <input
                className="input"
                type="tel"
                disabled={readOnly}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+55"
              />
            </div>
          </Field>
          <Field label="CPF/CNPJ">
            <input
              className="input"
              disabled={readOnly}
              value={document}
              onChange={(e) => setDocument(e.target.value)}
              placeholder="000.000.000-00"
            />
            <small>Opcional</small>
          </Field>
          <Field label="Balcão">
            <input
              className="input"
              disabled={readOnly}
              value={counter}
              onChange={(e) => setCounter(e.target.value)}
              placeholder="Balcão de vendas"
            />
            <small>Opcional</small>
          </Field>
        </div>
        <div className="modal-footer">
          <button className="dark-mini" onClick={onClose}>
            {readOnly ? "Fechar" : "Cancelar"}
          </button>
          {!readOnly ? (
            <SaveButton
              className="light-mini"
              disabled={!name.trim()}
              onSave={() =>
                onSave({
                  id: initial?.id ?? uid(),
                  name: name.trim(),
                  phone,
                  document,
                  counter,
                  type: counter || "Não definido",
                  contact: phone,
                  notes: initial?.notes ?? "",
                  createdAt: initial?.createdAt ?? new Date().toISOString(),
                })
              }
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
function Tutorials() {
  return (
    <div className="grid gap-4">
      <Toolbar title="Tutoriais" action="Assistir introdução" />
      <div className="grid gap-3 md:grid-cols-3">
        {[
          "Como criar orçamento",
          "Como gerar emissão",
          "Como conferir financeiro",
        ].map((title) => (
          <Panel key={title} title={title}>
            <div className="grid aspect-video place-items-center rounded-md bg-[#203247] text-3xl">
              ▷
            </div>
            <p className="mt-3 text-sm text-[#9fc8ee]">
              Guia rápido para operação da agência.
            </p>
          </Panel>
        ))}
      </div>
    </div>
  );
}
type HolidayOpportunity = {
  id: string; name: string; date: string; type: "NATIONAL" | "STATE" | "MUNICIPAL" | "OPTIONAL";
  state: string | null; city: string | null; ibgeCode: string | null; verificationStatus: "CONFIRMED" | "PROJECTED" | "MANUAL";
  kind: "LONG_WEEKEND" | "POSSIBLE_BRIDGE"; days: number; start: string; end: string; clientCount: number; daysUntil: number; priority: string;
};
type HolidayRow = Omit<HolidayOpportunity, "kind" | "days" | "start" | "end"> & { year: number; opportunity: null | { kind: HolidayOpportunity["kind"]; days: number; start: string; end: string } };
type HolidayPayload = { holidays: HolidayRow[]; opportunities: HolidayOpportunity[]; impactedClients: number; truncated: boolean; locationError?: string; selectedLocation?: { city: string; state: string; ibge_code: string }; stats: { counts: Array<{ year: number; verification_status: string; count: number }>; typeCounts: Array<{ type: HolidayRow["type"]; count: number }>; years: number[]; municipalCities: number; incompleteMunicipal: number; municipalities: number; clientsWithIbge: number; distinctClientCities: number } };

function useHolidayData(query = "") {
  const [data, setData] = useState<HolidayPayload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = () => { setLoading(true); setError(""); void fetch(`/api/holidays${query ? `?${query}` : ""}`, { cache: "no-store" }).then(async (response) => { if (!response.ok) throw new Error(); return response.json(); }).then(setData).catch(() => setError("Não foi possível carregar os feriados.")).finally(() => setLoading(false)); };
  useEffect(load, [query]);
  return { data, error, loading, load };
}

function HolidayDashboardCard({ onOpen }: { onOpen: () => void }) {
  const { data, error } = useHolidayData();
  const next = data?.opportunities[0];
  return <section className="holiday-dashboard-card"><div><span>✈ Oportunidades por Feriados</span><strong>{data ? `${data.opportunities.length} oportunidades futuras` : error || "Carregando..."}</strong><p>{data ? `${data.impactedClients} clientes impactados` : ""}</p>{next ? <small>Próxima oportunidade: {next.date.split("-").reverse().join("/")}</small> : null}</div><button className="gold-button" onClick={onOpen}>Ver oportunidades</button></section>;
}

function HolidayOpportunitiesLegacy({ role }: { role: UserRole }) {
  const { data, error, load } = useHolidayData();
  const [filters, setFilters] = useState({ period: "180", state: "", city: "", type: "", verification: "", kind: "" });
  const [clients, setClients] = useState<Array<{ id: string; name: string; phone: string; city: string; state: string }> | null>(null);
  const today = new Date();
  const visible = (data?.opportunities || []).filter((row) => {
    const date = new Date(`${row.date}T12:00:00`);
    const periodMatch = filters.period === "2026" || filters.period === "2027" ? date.getFullYear() === Number(filters.period) : row.daysUntil <= Number(filters.period);
    return periodMatch && (!filters.state || row.state === filters.state.toUpperCase()) && (!filters.city || (row.city || "").toLocaleLowerCase("pt-BR").includes(filters.city.toLocaleLowerCase("pt-BR"))) && (!filters.type || row.type === filters.type) && (!filters.verification || row.verificationStatus === filters.verification) && (!filters.kind || row.kind === filters.kind);
  });
  const showClients = async (row: HolidayOpportunity) => {
    const params = new URLSearchParams({ type: row.type, state: row.state || "", ibgeCode: row.ibgeCode || "" });
    const response = await fetch(`/api/holidays/clients?${params}`); const body = await response.json(); setClients(body.clients || []);
  };
  const adminAction = async (row: HolidayOpportunity, action: "confirm" | "deactivate" | "edit") => {
    const body: Record<string, unknown> = { action: "save", id: row.id };
    if (action === "confirm") body.verificationStatus = "MANUAL";
    if (action === "deactivate") body.isActive = false;
    if (action === "edit") { body.name = window.prompt("Nome do feriado", row.name) || row.name; body.date = window.prompt("Data (AAAA-MM-DD)", row.date) || row.date; }
    await fetch("/api/holidays", { method: "POST", headers: JSON_MUTATION_HEADERS, body: JSON.stringify(body) }); load();
  };
  const campaign = (row: HolidayOpportunity) => navigator.clipboard?.writeText(`${row.name}: ${row.days} dias para viajar de ${row.start.split("-").reverse().join("/")} a ${row.end.split("-").reverse().join("/")}. Fale com a RM Partiu Viagens!`);
  return <div className="holiday-page"><div><p className="holiday-kicker">Oportunidades / Feriados</p><h1>Feriados e oportunidades de viagem</h1><p className="text-[#9fc8ee]">Planejamento comercial até 31/12/2027. Hoje: {today.toLocaleDateString("pt-BR")}.</p></div>
    <section className="holiday-filters">
      <select className="input" value={filters.period} onChange={(e) => setFilters({ ...filters, period: e.target.value })}><option value="30">Próximos 30 dias</option><option value="60">60 dias</option><option value="90">90 dias</option><option value="180">180 dias</option><option value="2026">2026</option><option value="2027">2027</option></select>
      <input className="input" placeholder="UF" maxLength={2} value={filters.state} onChange={(e) => setFilters({ ...filters, state: e.target.value })} /><input className="input" placeholder="Cidade" value={filters.city} onChange={(e) => setFilters({ ...filters, city: e.target.value })} />
      <select className="input" value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}><option value="">Todos os tipos</option><option value="NATIONAL">Nacional</option><option value="STATE">Estadual</option><option value="MUNICIPAL">Municipal</option><option value="OPTIONAL">Facultativo</option></select>
      <select className="input" value={filters.verification} onChange={(e) => setFilters({ ...filters, verification: e.target.value })}><option value="">Confirmado e projetado</option><option value="CONFIRMED">Confirmado</option><option value="PROJECTED">Projetado</option><option value="MANUAL">Manual</option></select>
      <select className="input" value={filters.kind} onChange={(e) => setFilters({ ...filters, kind: e.target.value })}><option value="">Todas as oportunidades</option><option value="LONG_WEEKEND">Feriadão</option><option value="POSSIBLE_BRIDGE">Possível emenda</option></select>
    </section>
    {error ? <div className="empty-state"><p>{error}</p></div> : null}
    <div className="table-wrap"><table className="holiday-table"><thead><tr><th>Feriado</th><th>Data</th><th>Local</th><th>Tipo</th><th>Status</th><th>Viagem</th><th>Clientes</th><th>Prioridade</th><th>Ações</th></tr></thead><tbody>{visible.map((row) => <tr key={row.id}><td><strong>{row.name}</strong><small>{row.kind === "LONG_WEEKEND" ? "Feriadão" : "Possível emenda"}</small></td><td>{new Date(`${row.date}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" })}<small>{row.daysUntil} dias</small></td><td>{row.city || "Brasil"}{row.state ? ` / ${row.state}` : ""}</td><td>{row.type}</td><td><span className={`holiday-badge ${row.verificationStatus === "PROJECTED" ? "projected" : "confirmed"}`} title={row.verificationStatus === "PROJECTED" ? "Data projetada com base na recorrência do feriado local do ano anterior. Pode sofrer alteração por legislação ou decreto municipal." : "Data confirmada."}>{row.verificationStatus === "PROJECTED" ? "● Projetado" : "✓ Confirmado"}</span></td><td>{row.start.split("-").reverse().join("/")}–{row.end.split("-").reverse().join("/")}<small>{row.days} dias</small></td><td>{row.clientCount}</td><td>{row.priority}</td><td><div className="holiday-actions"><button className="dark-mini" onClick={() => void showClients(row)}>Ver clientes</button><button className="dark-mini" onClick={() => campaign(row)}>Criar campanha</button>{isManagerRole(role) ? <><button className="dark-mini" onClick={() => void adminAction(row, "edit")}>Editar</button>{row.verificationStatus === "PROJECTED" ? <button className="dark-mini" onClick={() => void adminAction(row, "confirm")}>Confirmar</button> : null}<button className="danger-mini" onClick={() => void adminAction(row, "deactivate")}>Desativar</button></> : null}</div></td></tr>)}</tbody></table></div>
    {!error && data && visible.length === 0 ? <div className="empty-state"><h2>Nenhuma oportunidade neste filtro</h2><p>Amplie o período ou limpe os filtros.</p></div> : null}
    {clients ? <div className="modal-backdrop"><div className="modal-card"><div className="modal-title"><h2>Clientes impactados</h2><button className="row-icon" onClick={() => setClients(null)}>×</button></div><div className="table-wrap"><table><thead><tr><th>Nome</th><th>Telefone</th><th>Cidade</th><th>UF</th></tr></thead><tbody>{clients.map((client) => <tr key={client.id}><td>{client.name}</td><td>{client.phone || "—"}</td><td>{client.city || "—"}</td><td>{client.state || "—"}</td></tr>)}</tbody></table></div>{clients.length === 0 ? <p className="text-[#9fc8ee]">Nenhum cliente localizado.</p> : null}</div></div> : null}
  </div>;
}

function HolidayOpportunities({ role, onNotify }: { role: UserRole; onNotify: (message: string) => void }) {
  const [filters, setFilters] = useState({ state: "", city: "", ibgeCode: "", type: "", year: "2026", verification: "" });
  const [applied, setApplied] = useState(filters);
  const query = useMemo(() => {
    const params = new URLSearchParams();
    Object.entries(applied).forEach(([key, value]) => { if (value) params.set(key, value); });
    return params.toString();
  }, [applied]);
  const { data, error, loading, load } = useHolidayData(query);
  const [clients, setClients] = useState<Array<{ id: string; name: string; phone: string; city: string; state: string }> | null>(null);
  const rows = data?.holidays || [];
  const labels: Record<HolidayRow["type"], string> = { NATIONAL: "Nacional", STATE: "Estadual", MUNICIPAL: "Municipal", OPTIONAL: "Ponto facultativo" };
  const count = (type: HolidayRow["type"]) => data?.stats.typeCounts.find((item) => item.type === type)?.count || 0;
  const showClients = async (row: HolidayRow) => {
    try {
      const params = new URLSearchParams({ type: row.type, state: row.state || "", ibgeCode: row.ibgeCode || "" });
      const response = await fetch(`/api/holidays/clients?${params}`);
      const body = await response.json() as { clients?: Array<{ id: string; name: string; phone: string; city: string; state: string }>; error?: string };
      if (!response.ok) throw new Error(body.error || "Não foi possível carregar os clientes.");
      setClients(body.clients || []);
    } catch (cause) { onNotify(cause instanceof Error ? cause.message : "Não foi possível carregar os clientes."); }
  };
  const adminAction = async (row: HolidayRow, action: "confirm" | "deactivate" | "edit") => {
    const body: Record<string, unknown> = { action: "save", id: row.id };
    if (action === "confirm") body.verificationStatus = "MANUAL";
    if (action === "deactivate") { if (!window.confirm(`Desativar ${row.name}?`)) return; body.isActive = false; }
    if (action === "edit") {
      const name = window.prompt("Nome do feriado", row.name); if (name === null) return;
      const date = window.prompt("Data (AAAA-MM-DD)", row.date); if (date === null) return;
      body.name = name; body.date = date;
    }
    try {
      const response = await fetch("/api/holidays", { method: "POST", headers: JSON_MUTATION_HEADERS, body: JSON.stringify(body) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Não foi possível concluir a ação.");
      onNotify(action === "edit" ? "Feriado atualizado." : action === "deactivate" ? "Feriado desativado." : "Feriado confirmado.");
      load();
    } catch (cause) { onNotify(cause instanceof Error ? cause.message : "Não foi possível concluir a ação."); }
  };
  const campaign = (row: HolidayRow) => {
    if (!row.opportunity) return;
    const message = `${row.name}: ${row.opportunity.days} dias para viajar de ${row.opportunity.start.split("-").reverse().join("/")} a ${row.opportunity.end.split("-").reverse().join("/")}. Fale com a RM Partiu Viagens!`;
    window.open(`https://api.whatsapp.com/send/?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
    void navigator.clipboard?.writeText(message).catch(() => undefined);
    onNotify("Campanha aberta no WhatsApp e texto copiado.");
  };
  return <div className="holiday-page">
    <div><p className="holiday-kicker">Oportunidades / Feriados</p><h1>Feriados e oportunidades de viagem</h1><p className="text-[#9fc8ee]">Base nacional, estadual, municipal e facultativa de 2026 e 2027.</p></div>
    <section className="holiday-summary" aria-label="Resumo dos feriados">
      <div><span>Total de feriados</span><strong>{data ? data.stats.typeCounts.reduce((sum, item) => sum + item.count, 0) : "—"}</strong></div>
      <div><span>Nacionais</span><strong>{count("NATIONAL")}</strong></div><div><span>Estaduais</span><strong>{count("STATE")}</strong></div><div><span>Municipais</span><strong>{count("MUNICIPAL")}</strong></div><div><span>Facultativos</span><strong>{count("OPTIONAL")}</strong></div>
    </section>
    <section className="holiday-filters">
      <select className="input" aria-label="Tipo" value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}><option value="">Todos</option><option value="NATIONAL">Nacional</option><option value="STATE">Estadual</option><option value="MUNICIPAL">Municipal</option><option value="OPTIONAL">Ponto facultativo</option></select>
      <input className="input" aria-label="UF" placeholder="UF" maxLength={2} value={filters.state} onChange={(e) => setFilters({ ...filters, state: e.target.value.toUpperCase() })} />
      <input className="input" aria-label="Cidade" placeholder="Cidade" value={filters.city} onChange={(e) => setFilters({ ...filters, city: e.target.value })} />
      <input className="input" aria-label="Código IBGE" inputMode="numeric" placeholder="Código IBGE" value={filters.ibgeCode} onChange={(e) => setFilters({ ...filters, ibgeCode: e.target.value.replace(/\D/g, "") })} />
      <select className="input" aria-label="Ano" value={filters.year} onChange={(e) => setFilters({ ...filters, year: e.target.value })}><option value="">Todos os anos</option><option value="2026">2026</option><option value="2027">2027</option></select>
      <select className="input" aria-label="Confirmação" value={filters.verification} onChange={(e) => setFilters({ ...filters, verification: e.target.value })}><option value="">Confirmado/Projetado</option><option value="CONFIRMED">Confirmado</option><option value="PROJECTED">Projetado</option><option value="MANUAL">Manual</option></select>
      <button className="gold-button" onClick={() => setApplied(filters)}>Aplicar filtros</button>
    </section>
    {data?.selectedLocation ? <p className="holiday-location-result">Localidade: <strong>{data.selectedLocation.city}/{data.selectedLocation.state}</strong> · IBGE {data.selectedLocation.ibge_code}</p> : null}
    {data?.locationError ? <div className="empty-state"><p>{data.locationError}</p></div> : null}
    {error ? <div className="empty-state"><p>{error}</p></div> : null}
    {loading ? <div className="empty-state"><p>Carregando feriados...</p></div> : null}
    {!loading && !error && !data?.locationError ? <div className="table-wrap"><table className="holiday-table"><thead><tr><th>Feriado</th><th>Data</th><th>Local</th><th>Tipo</th><th>Status</th><th>Viagem</th><th>Clientes</th><th>Prioridade</th><th>Ações</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}>
      <td><strong>{row.name}</strong>{row.opportunity ? <small>{row.opportunity.kind === "LONG_WEEKEND" ? "Feriadão" : "Possível emenda"}</small> : null}</td>
      <td>{new Date(`${row.date}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" })}<small>{row.daysUntil >= 0 ? `${row.daysUntil} dias` : "Encerrado"}</small></td>
      <td>{row.city || "Brasil"}{row.state ? ` / ${row.state}` : ""}{row.ibgeCode ? <small>IBGE {row.ibgeCode}</small> : null}</td>
      <td><span className={`holiday-type-badge type-${row.type.toLowerCase()}`}>{labels[row.type]}</span></td>
      <td><span className={`holiday-badge ${row.verificationStatus === "PROJECTED" ? "projected" : "confirmed"}`} title={row.verificationStatus === "PROJECTED" ? "Data projetada com base na recorrência do feriado local do ano anterior. Pode sofrer alteração por legislação ou decreto municipal." : "Data confirmada."}>{row.verificationStatus === "PROJECTED" ? "● Projetado" : "✓ Confirmado"}</span></td>
      <td>{row.opportunity ? <>{row.opportunity.start.split("-").reverse().join("/")}–{row.opportunity.end.split("-").reverse().join("/")}<small>{row.opportunity.days} dias</small></> : "—"}</td><td>{row.clientCount}</td><td>{row.priority}</td>
      <td><div className="holiday-actions"><button className="dark-mini" onClick={() => void showClients(row)}>Ver clientes</button>{row.opportunity ? <button className="dark-mini" onClick={() => campaign(row)}>Criar campanha</button> : null}{isManagerRole(role) ? <><button className="dark-mini" onClick={() => void adminAction(row, "edit")}>Editar</button>{row.verificationStatus === "PROJECTED" ? <button className="dark-mini" onClick={() => void adminAction(row, "confirm")}>Confirmar</button> : null}<button className="danger-mini" onClick={() => void adminAction(row, "deactivate")}>Desativar</button></> : null}</div></td>
    </tr>)}</tbody></table></div> : null}
    {data?.truncated ? <p className="text-[#9fc8ee]">Mostrando os primeiros 750 registros. Refine os filtros.</p> : null}
    {!loading && !error && data && rows.length === 0 && !data.locationError ? <div className="empty-state"><h2>Nenhum feriado encontrado</h2><p>Revise os filtros informados.</p></div> : null}
    {clients ? <div className="modal-backdrop"><div className="modal-card"><div className="modal-title"><h2>Clientes impactados</h2><button className="row-icon" onClick={() => setClients(null)}>×</button></div><div className="table-wrap"><table><thead><tr><th>Nome</th><th>Telefone</th><th>Cidade</th><th>UF</th></tr></thead><tbody>{clients.map((client) => <tr key={client.id}><td>{client.name}</td><td>{client.phone || "—"}</td><td>{client.city || "—"}</td><td>{client.state || "—"}</td></tr>)}</tbody></table></div>{clients.length === 0 ? <p className="text-[#9fc8ee]">Nenhum cliente localizado.</p> : null}</div></div> : null}
  </div>;
}

function HolidaySettings() {
  const { data, error, load } = useHolidayData();
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState(""); const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", date: "", type: "NATIONAL", state: "", city: "" });
  const count = (year: number, status: string) => data?.stats.counts.find((row) => Number(row.year) === year && row.verification_status === status)?.count || 0;
  const action = async (name: string, extra: Record<string, unknown> = {}) => { setBusy(true); const response = await fetch("/api/holidays", { method: "POST", headers: JSON_MUTATION_HEADERS, body: JSON.stringify({ action: name, ...extra }) }); const body = await response.json(); setMessage(body.message || body.error || "Base atualizada."); setBusy(false); load(); };
  return <section className="settings-section holiday-settings"><div><h2>Feriados</h2><p className="settings-section-description">Base gratuita armazenada no CRM.</p></div><div className="holiday-coverage"><div><strong>2026</strong><span>Nacionais, estaduais e municipais ✓</span><small>{count(2026, "CONFIRMED")} confirmados</small></div><div><strong>2027</strong><span>Nacionais ✓ · locais projetados</span><small>{count(2027, "CONFIRMED")} confirmados · {count(2027, "PROJECTED")} projetados</small></div></div><p>{error || message}</p><div className="flex flex-wrap gap-2"><button className="gold-button" disabled={busy} onClick={() => void action("sync")}>Atualizar base</button><button className="dark-button" disabled={busy} onClick={() => void action("recalculate")}>Recalcular 2027</button><button className="dark-button" onClick={() => setAdding(!adding)}>Adicionar feriado</button></div>{adding ? <div className="holiday-add-form"><input className="input" placeholder="Nome" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /><input className="input" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /><select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}><option value="NATIONAL">Nacional</option><option value="STATE">Estadual</option><option value="MUNICIPAL">Municipal</option><option value="OPTIONAL">Facultativo</option></select><input className="input" placeholder="UF" maxLength={2} value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value.toUpperCase() })} /><input className="input" placeholder="Cidade" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /><button className="light-mini" onClick={() => void action("save", form)}>Salvar feriado</button></div> : null}</section>;
}

function Billing() {
  return (
    <div className="grid gap-4">
      <Toolbar title="Minha assinatura" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Plano atual">
          <p className="text-sm text-[#9fc8ee]">Sistema Agência RM</p>
          <h2 className="mt-2 text-2xl font-black">Acesso ativo</h2>
          <p className="mt-3">Ambiente privado da RM Partiu Viagens.</p>
          <span className="mt-4 inline-flex rounded-full border border-[#067647] px-3 py-1 text-[#7ce7b2]">Ativo</span>
        </Panel>
        <Panel title="Cobrança e pagamentos">
          <p className="text-[#9fc8ee]">Nenhuma cobrança configurada nesta versão local.</p>
          <p className="mt-3 text-sm">Quando o sistema for comercializado para outras agências, esta área poderá ser conectada ao provedor de pagamentos escolhido.</p>
        </Panel>
      </div>
      <Panel title="Histórico de faturas">
        <div className="empty-state"><h2>Nenhuma fatura</h2><p>As faturas aparecerão aqui depois da integração de pagamentos.</p></div>
      </Panel>
    </div>
  );
}
function Settings({
  settings,
  onSave,
  role,
}: {
  settings: AppSettings;
  onSave: (settings: AppSettings) => void;
  role: UserRole;
  onExport: () => void;
  onImport: (file: File | null) => void;
  onReset: () => void;
}) {
  const [form, setForm] = useState(settings);
  const loadLogo = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setForm((current) => ({ ...current, logoDataUrl: String(reader.result || "") }));
    reader.readAsDataURL(file);
  };
  return (
    <div className="settings-page">
      <h1>Configurações</h1>

      <section className="settings-section" aria-label="Contato nos orçamentos">
        <Field label="Nome de contato">
          <input className="input" value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} />
          <small>Este nome será exibido como forma de contato nos orçamentos gerados</small>
        </Field>
        <Field label="Email de contato">
          <input className="input" type="email" value={form.contactEmail} onChange={(e) => setForm({ ...form, contactEmail: e.target.value })} />
          <small>Este email será exibido como forma de contato nos orçamentos gerados</small>
        </Field>
        <Field label="Telefone de contato">
          <div className="settings-phone">
            <span className="settings-country" aria-label="Brasil">BR</span>
            <input className="input" type="tel" value={form.contactPhone} onChange={(e) => setForm({ ...form, contactPhone: e.target.value })} />
          </div>
          <small>Este telefone será exibido como forma de contato nos orçamentos gerados</small>
        </Field>
      </section>

      <section className="settings-section">
        <h2>Dados da empresa</h2>
        <Field label="Nome da empresa">
          <input className="input" value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} />
        </Field>
        <Field label="CNPJ">
          <input className="input" inputMode="numeric" placeholder="00.000.000/0000-00" value={form.document} onChange={(e) => setForm({ ...form, document: e.target.value })} />
          <small>Opcional</small>
        </Field>
        <Field label="Instagram da empresa">
          <input className="input" placeholder="rmpartiuvigens" value={form.instagram} onChange={(e) => setForm({ ...form, instagram: e.target.value })} />
          <small>Opcional</small>
        </Field>
        <Field label="Logo da empresa">
          <div className="settings-logo-preview">
            {form.logoDataUrl ? <img src={form.logoDataUrl} alt="Logo atual da empresa" /> : <span>RM</span>}
          </div>
          <label className="settings-file-button">
            <span>Escolher arquivo</span>
            <span>{form.logoDataUrl ? "Imagem selecionada" : "Nenhum arquivo escolhido"}</span>
            <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => loadLogo(e.target.files?.[0] ?? null)} />
          </label>
          <small>A imagem será exibida em um formato quadrado</small>
        </Field>
        <Field label="Endereço da empresa">
          <textarea className="input settings-address" placeholder="Avenida, número, cidade, estado e país" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <small>Este endereço será exibido nos documentos gerados</small>
        </Field>
      </section>

      <section className="settings-section">
        <div>
          <h2>Taxas de parcelamento</h2>
          <p className="settings-section-description">Informe as taxas de juros a serem utilizadas nos seus orçamentos</p>
        </div>
        <div className="settings-rates-grid">
          {form.installmentRates.map((rate, index) => (
            <Field key={index} label={`${index + 1}x`}>
              <div className="settings-rate-input">
                <input className="input" inputMode="decimal" value={rate ? String(rate).replace(".", ",") : ""} onChange={(e) => { const rates = [...form.installmentRates]; rates[index] = Number(e.target.value.replace(",", ".")) || 0; setForm({ ...form, installmentRates: rates }); }} />
                <span>%</span>
              </div>
            </Field>
          ))}
        </div>
      </section>

      <section className="settings-section settings-final-section">
        <Field label="Moeda">
          <select className="input" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value as AppSettings["currency"] })}><option value="BRL">Real (R$)</option><option value="USD">Dólar (US$)</option><option value="EUR">Euro (€)</option></select>
        </Field>
        <SaveButton className="settings-save-button" onSave={() => onSave(form)} />
      </section>
      {isManagerRole(role) ? <HolidaySettings /> : null}
    </div>
  );
}
function PreviewModal({
  mode,
  quote,
  onClose,
}: {
  mode: "share" | "pdf";
  quote: Quote;
  onClose: () => void;
}) {
  const text = `${quote.client} - ${quote.destination} | ${quote.route} | ${money(quote.cashPrice)}`;
  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div className="flex items-center justify-between gap-3">
          <h2>
            {mode === "share" ? "Compartilhar orçamento" : "Preview do PDF"}
          </h2>
          <button className="danger-mini" onClick={onClose}>
            Fechar
          </button>
        </div>
        <div className="document-preview">
          <strong>RM Partiu Viagens</strong>
          <h3>{quote.destination}</h3>
          <p>{text}</p>
          <SharedCruise quote={quote} />
          <p>{quote.notes}</p>
          {quote.showValues ? (
            <p className="document-price">
              {money(quote.cashPrice)} · {quote.installments}
            </p>
          ) : null}
          {quote.qrCode ? <div className="qr-box">PIX</div> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="light-mini" onClick={() => navigator.clipboard?.writeText(text)}>Copiar texto</button>
          {mode === "pdf" ? <button className="dark-mini" onClick={() => window.print()}>Imprimir ou salvar em PDF</button> : null}
        </div>
      </div>
    </div>
  );
}
function AddressModal({
  initial,
  onClose,
  onSave,
}: {
  initial: string;
  onClose: () => void;
  onSave: (value: string) => void;
}) {
  const [street, setStreet] = useState(initial || "");
  const [number, setNumber] = useState("");
  const [complement, setComplement] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [country, setCountry] = useState("");
  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2>Adicionar endereço</h2>
            <p className="text-sm text-[#9fc8ee]">Cadastre um novo endereço</p>
          </div>
          <button className="danger-mini" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="form-grid mt-4">
          <Field label="Rua">
            <input
              className="input"
              placeholder="Ex.: Rua das Palmeiras"
              value={street}
              onChange={(e) => setStreet(e.target.value)}
            />
          </Field>
          <Field label="Número">
            <input
              className="input"
              placeholder="Ex.: 1050"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            />
          </Field>
          <Field label="Cidade">
            <input
              className="input"
              placeholder="Ex.: São Paulo"
              value={city}
              onChange={(e) => setCity(e.target.value)}
            />
          </Field>
          <Field label="Complemento">
            <input className="input" placeholder="Opcional" value={complement} onChange={(e) => setComplement(e.target.value)} />
          </Field>
          <Field label="Estado">
            <input
              className="input"
              placeholder="Ex.: SP"
              value={state}
              onChange={(e) => setState(e.target.value)}
            />
          </Field>
          <Field label="País">
            <input className="input" placeholder="Ex.: Brasil" value={country} onChange={(e) => setCountry(e.target.value)} />
          </Field>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button className="dark-mini" onClick={onClose}>
            Cancelar
          </button>
          <SaveButton
            className="light-mini"
            onSave={() => onSave(`${street}, ${number}${complement ? `, ${complement}` : ""} - ${city}/${state}, ${country}`)}
          />
        </div>
      </div>
    </div>
  );
}
function Toolbar({
  title,
  action,
  onAction,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {action ? <button className={title === "Emissões" ? "gold-button" : "light-mini"} onClick={onAction}>{action}</button> : null}
    </div>
  );
}
function Panel({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-md border border-[#1c3148] bg-[#030b16] p-4">
      <h2 className="mb-4 text-base font-bold">{title}</h2>
      {children}
    </section>
  );
}
function SectionBand({
  icon,
  title,
  action,
  onAdd,
  onImport,
  children,
}: {
  icon: string;
  title: string;
  action: string;
  onAdd?: () => void;
  onImport?: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="section-band grid gap-4">
      <div className="flight-booking-bar">
        <div className="section-band-title">
          <span>{icon}</span>
          <h2>{title}</h2>
        </div>
        <div className="section-band-actions">
          <button className="dark-mini" type="button" onClick={onAdd}>＋ {action}</button>
          <button className="dark-mini" type="button" onClick={onImport} title={onImport ? "Importar orçamento salvo" : "Importação automática depende da integração do fornecedor"}>⇩ Importar</button>
        </div>
      </div>
      {children}
    </div>
  );
}
function Field({
  label,
  children,
  className = "",
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={`grid gap-1 text-sm font-bold text-[#d6eaff] ${className}`}>
      {label}
      {children}
    </label>
  );
}
function ShieldIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}
function ChevronIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={expanded ? "chevron-expanded" : ""}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}
function TrashIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M19 6l-1 15H6L5 6" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  );
}
function PlusIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
function SearchIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></svg>;
}
function WhatsAppIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20.5 11.7a8.5 8.5 0 0 1-12.6 7.4L3.5 20.5l1.4-4.3a8.5 8.5 0 1 1 15.6-4.5Z" />
      <path d="M8.4 7.8c.2-.4.4-.4.7-.4h.5c.2 0 .4.1.5.4l.7 1.7c.1.3.1.5-.1.7l-.6.7c-.2.2-.1.4 0 .6.6 1 1.5 1.9 2.6 2.4.3.1.5.1.7-.1l.8-1c.2-.2.4-.3.7-.2l1.8.8c.3.1.4.3.4.5 0 .3-.1 1.2-.7 1.8-.6.6-1.5.8-2.4.6-1.2-.3-2.8-.9-4.6-2.5-1.5-1.3-2.5-3-2.8-4.2-.3-.9 0-1.4.3-1.8Z" />
    </svg>
  );
}
function DownloadIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </svg>
  );
}
function EyeIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  );
}
function PlusCircleIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v8M8 12h8" />
    </svg>
  );
}
function PlaneSparkIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="m3 11 7.5 2.5L13 21l2-1-1-6 5-2.5c1.5-.75 2-2.2 1.5-3-.5-.8-2-.9-3.5.1l-4.5 3L7 5 5 6l3 7-5-2Z" />
      <path d="M18 2v3M16.5 3.5h3M4 3v2M3 4h2" />
    </svg>
  );
}
function ChevronLeftIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6" /></svg>;
}
function ChevronRightIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>;
}
function AirportInput({ value, onChange, placeholder = "Selecione o aeroporto" }: {
  value: string; onChange: (value: string) => void; placeholder?: string;
}) {
  const [airports, setAirports] = useState<Airport[]>(airportCache ?? []);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const close = () => { setOpen(false); trigger.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    if (airportCache) { setAirports(airportCache); setLoading(false); setError(false); return; }
    let active = true;
    setLoading(true); setError(false);
    fetch("/airports.json")
      .then(response => { if (!response.ok) throw new Error("Airports unavailable"); return response.json() as Promise<Airport[]>; })
      .then(items => { airportCache = items; if (active) setAirports(items); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open]);
  const query = search.trim().toLocaleLowerCase("pt-BR");
  const suggestions = query.length >= 3 ? airports
    .filter(airport => (airport.i + " " + airport.c + " " + airport.n + " " + airport.p).toLocaleLowerCase("pt-BR").includes(query))
    .sort((a, b) => Number(b.i.toLowerCase() === query) - Number(a.i.toLowerCase() === query))
    .slice(0, 8) : [];
  const select = (airport: Airport) => { onChange(airport.i + " - " + airport.c + ", " + airport.p); close(); };
  return <div className="airport-input-wrap" ref={root}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); } }}>
    <button ref={trigger} type="button" className="input airport-select-trigger" aria-expanded={open} aria-haspopup="listbox" aria-controls={open ? listId : undefined}
      onClick={() => { setSearch(""); setOpen(current => !current); }}>{value || placeholder}</button>
    {open ? <div className="airport-suggestions airport-search-popover">
      <div className="airport-search-field"><span aria-hidden="true">⌕</span><input autoFocus autoComplete="off" aria-label="Pesquisar aeroporto por IATA" placeholder="Pesquisar" value={search}
        onChange={event => setSearch(event.target.value)} onKeyDown={event => {
          if (event.key === "Enter") { event.preventDefault(); if (suggestions[0]) select(suggestions[0]); }
          if (event.key === "ArrowDown") { event.preventDefault(); root.current?.querySelector<HTMLButtonElement>('[role="option"]')?.focus(); }
        }} /></div>
      <div role="listbox" id={listId} aria-label="Aeroportos cadastrados">
        {suggestions.map(airport => <button key={airport.i + airport.n} type="button" role="option" aria-selected={value.startsWith(airport.i + " - ") || value === airport.i}
          onClick={() => select(airport)}><strong>{airport.i}</strong><span className="airport-option-copy"><b>{airport.c}, {airport.p}</b><small>{airport.n}</small></span></button>)}
      </div>
      {!suggestions.length ? <p className="airport-search-status" role="status">{query.length < 3 ? "Digite pelo menos 3 letras" : loading ? "Carregando aeroportos..." : error ? "Não foi possível carregar os aeroportos. Feche e tente novamente." : "Nenhum aeroporto encontrado"}</p> : null}
    </div> : null}
  </div>;
}

function CurrencyInput({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <input
      className="input currency-input"
      inputMode="numeric"
      placeholder="R$ 0,00"
      value={value ? money(value) : ""}
      onChange={(event) => {
        const cents = event.target.value.replace(/\D/g, "");
        onChange(cents ? Number(cents) / 100 : 0);
      }}
    />
  );
}
function TimeInput({ value, onChange, placeholder = "HH:mm" }: { value: string; onChange: (value: string) => void; placeholder?: string }) {
  const update = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, 4);
    const formatted = digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits;
    if (digits.length === 4) {
      const hours = Number(digits.slice(0, 2));
      const minutes = Number(digits.slice(2));
      if (hours > 23 || minutes > 59) return;
    }
    onChange(formatted);
  };
  return (
    <div className="time-input-wrap">
      <input
        className="input"
        inputMode="numeric"
        maxLength={5}
        placeholder={placeholder}
        title="Horário em formato 24 horas, GMT-3"
        value={value}
        onChange={(event) => update(event.target.value)}
      />
      <span>GMT-3</span>
    </div>
  );
}
function Metric({ title, value }: { title: string; value: string }) {
  return (
    <div className="rounded-md border border-[#1c3148] bg-[#030b16] p-4">
      <p className="text-sm text-[#9fc8ee]">{title}</p>
      <strong className="mt-2 block text-2xl font-black tabular-nums">
        {value}
      </strong>
    </div>
  );
}
function Segment({ value, onChange }: { value: "today" | "week" | "month" | "year"; onChange: (value: "today" | "week" | "month" | "year") => void }) {
  const items = [["today", "Hoje"], ["week", "Esta semana"], ["month", "Este mês"], ["year", "Este ano"]] as const;
  return (
    <div className="flex flex-wrap gap-2">
      {items.map(([key, label]) => (
        <button key={key} className={value === key ? "segment-active" : "segment"} onClick={() => onChange(key)}>
          {label}
        </button>
      ))}
    </div>
  );
}
function TimelineItem({
  icon,
  title,
  detail,
}: {
  icon: string;
  title: string;
  detail: string;
}) {
  return (
    <div className="mb-2 flex items-center gap-3 rounded-md bg-[#203247] px-3 py-3">
      <span className="text-xl">{icon}</span>
      <div>
        <p className="text-sm text-[#9fc8ee]">{detail}</p>
        <strong className="text-sm">{title}</strong>
      </div>
    </div>
  );
}
function Badge({ status }: { status: Status }) {
  return (
    <span
      className={`rounded-full px-2 py-1 text-xs font-black ${status === "emitido" ? "bg-emerald-500/20 text-emerald-200" : status === "aguardando" ? "bg-amber-400/20 text-amber-100" : "bg-sky-400/20 text-sky-100"}`}
    >
      {statusText[status]}
    </span>
  );
}
function FlightTicket({ flight }: { flight: Flight }) {
  return (
    <div className="mt-4 rounded-md border border-[#1c3148] p-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <p className="text-sm text-[#9fc8ee]">Saindo</p>
          <strong className="text-2xl">{flight.departTime}</strong>
          <p className="mt-2 font-bold">{flight.from}</p>
          <p className="text-sm text-[#9fc8ee]">{flight.date}</p>
        </div>
        <div>
          <p className="text-sm text-[#9fc8ee]">Chegada</p>
          <strong className="text-2xl">{flight.arriveTime}</strong>
          <p className="mt-2 font-bold">{flight.to}</p>
          <p className="text-sm text-[#9fc8ee]">
            {flight.airline} · {flight.code}
          </p>
        </div>
      </div>
    </div>
  );
}
function Stepper({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="grid gap-1 text-xs font-bold text-[#9fc8ee]">
      {label}
      <input
        className="input"
        type="number"
        min="0"
        placeholder="0"
        value={value || ""}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}
function Feature({ text }: { text: string }) {
  return (
    <div className="rounded-md bg-[#203247] p-3 text-sm font-semibold text-[#cfe7ff]">
      {text}
    </div>
  );
}
function CarFeatureCard({ icon, label, active, onClick }: { icon: string; label: string; active: boolean; onClick: () => void }) {
  return <button type="button" className={`car-feature-card ${active ? "car-feature-active" : ""}`} aria-pressed={active} onClick={onClick}>
    <span aria-hidden="true">{icon}</span><strong>{label}</strong>
  </button>;
}
function Table({
  headers,
  rows,
}: {
  headers: string[];
  rows: React.ReactNode[][];
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function SaveButton({
  onSave,
  className,
  disabled = false,
}: {
  onSave: () => void | Promise<void>;
  className: string;
  disabled?: boolean;
}) {
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const save = () => {
    if (status === "saving" || disabled) return;
    if (timer.current) clearTimeout(timer.current);
    setStatus("saving");
    timer.current = setTimeout(() => {
      void Promise.resolve().then(onSave).then(() => {
        if (!mounted.current) return;
        setStatus("saved");
        timer.current = setTimeout(() => mounted.current && setStatus("idle"), 1800);
      }).catch(() => {
        if (!mounted.current) return;
        setStatus("error");
        timer.current = setTimeout(() => mounted.current && setStatus("idle"), 2200);
      });
    }, 250);
  };

  return (
    <button
      className={`${className} save-feedback-button ${status === "saved" ? "save-feedback-success" : status === "error" ? "save-feedback-error" : ""}`}
      type="button"
      onClick={save}
      disabled={disabled || status === "saving"}
      aria-live="polite"
    >
      {status === "saving" ? "Salvando..." : status === "saved" ? "✓ Salvo" : status === "error" ? "Tentar novamente" : "Salvar"}
    </button>
  );
}
type Assignment = { key: "quotes" | "clients" | "suppliers" | "events"; id: string; label: string; ownerId: string; assignedUserId: string };
function UsersAdmin({ currentUser, onAssignment }: { currentUser: CurrentUser; onAssignment: () => Promise<void> }) {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [records, setRecords] = useState<Assignment[]>([]);
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [editingUser, setEditingUser] = useState<ManagedUser | null>(null);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "agency_user" as UserRole, agencyId: currentUser.agencyId || "" });
  const [agencyForm, setAgencyForm] = useState({ name: "", adminName: "", adminEmail: "", adminPassword: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = async () => {
    const [usersResponse, recordsResponse, agenciesResponse] = await Promise.all([
      fetch("/api/admin/users", { cache: "no-store" }),
      fetch("/api/admin/assignments", { cache: "no-store" }),
      currentUser.role === "super_admin" ? fetch("/api/admin/agencies", { cache: "no-store" }) : Promise.resolve(null),
    ]);
    if (!usersResponse.ok || !recordsResponse.ok) throw new Error("Não foi possível carregar usuários e atribuições.");
    setUsers((await usersResponse.json() as { users: ManagedUser[] }).users);
    setRecords((await recordsResponse.json() as { records: Assignment[] }).records);
    if (agenciesResponse?.ok) {
      const rows = (await agenciesResponse.json() as { agencies: Agency[] }).agencies;
      setAgencies(rows);
      setForm((current) => ({ ...current, agencyId: current.agencyId || rows.find((agency) => agency.active)?.id || "" }));
    }
  };
  useEffect(() => { void load().catch((cause) => setError(cause instanceof Error ? cause.message : "Falha ao carregar.")); }, []);
  const create = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/users", { method: "POST", headers: JSON_MUTATION_HEADERS, body: JSON.stringify(form) });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || "Não foi possível criar usuário.");
      setForm((current) => ({ name: "", email: "", password: "", role: "agency_user", agencyId: current.agencyId }));
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha ao criar usuário."); }
    finally { setBusy(false); }
  };
  const saveUser = async () => {
    if (!editingUser) return;
    const original = users.find((user) => user.id === editingUser.id);
    const body = {
      name: editingUser.name,
      email: editingUser.email,
      role: editingUser.role,
      active: editingUser.active,
      ...(currentUser.role === "super_admin" && original?.agency_id !== editingUser.agency_id
        ? { agencyId: editingUser.agency_id || "" }
        : {}),
    };
    const response = await fetch(`/api/admin/users/${encodeURIComponent(editingUser.id)}`, { method: "PATCH", headers: JSON_MUTATION_HEADERS, body: JSON.stringify(body) });
    const result = await response.json() as { error?: string };
    if (!response.ok) { setError(result.error || "Não foi possível editar usuário."); return; }
    setError(""); setEditingUser(null); await load();
  };
  const changePassword = async (user: ManagedUser) => {
    const passwordInput = prompt(`Nova senha para ${user.name} (mín. 12 caracteres)`, "");
    if (passwordInput === null) return;
    const password = passwordInput.trim();
    if (password.length < 12) { setError("A nova senha deve ter pelo menos 12 caracteres."); return; }
    const confirmation = prompt("Repita a nova senha", "");
    if (confirmation === null) return;
    if (password !== confirmation.trim()) { setError("As senhas digitadas não são iguais."); return; }
    const response = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: "PATCH", headers: JSON_MUTATION_HEADERS, body: JSON.stringify({ password }) });
    const result = await response.json() as { error?: string };
    if (!response.ok) { setError(result.error || "Não foi possível alterar a senha."); return; }
    setError("");
    alert("Senha alterada com sucesso.");
  };
  const changeEmail = async (user: ManagedUser) => {
    const email = prompt(`Novo e-mail para ${user.name}`, user.email)?.trim().toLowerCase();
    if (!email) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setError("Informe um e-mail válido."); return; }
    const response = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: "PATCH", headers: JSON_MUTATION_HEADERS, body: JSON.stringify({ email }) });
    const result = await response.json() as { error?: string };
    if (!response.ok) { setError(result.error || "Não foi possível alterar o e-mail."); return; }
    setError(""); await load();
    alert("E-mail alterado com sucesso.");
  };
  const toggle = async (user: ManagedUser) => {
    const response = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: "PATCH", headers: JSON_MUTATION_HEADERS, body: JSON.stringify({ active: !user.active }) });
    const result = await response.json() as { error?: string };
    if (!response.ok) { setError(result.error || "Não foi possível alterar usuário."); return; }
    setError(""); await load();
  };
  const remove = async (user: ManagedUser) => {
    if (!confirm(`Excluir ${user.name}? O e-mail ficará disponível para novo cadastro.`)) return;
    const response = await fetch(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: "DELETE", headers: JSON_MUTATION_HEADERS });
    const result = await response.json() as { error?: string };
    if (!response.ok) { setError(result.error || "Não foi possível excluir o usuário."); return; }
    setError(""); await load(); await onAssignment();
  };
  const assign = async (record: Assignment, assignedUserId: string) => {
    const response = await fetch("/api/admin/assignments", { method: "PATCH", headers: JSON_MUTATION_HEADERS, body: JSON.stringify({ key: record.key, id: record.id, assignedUserId }) });
    const result = await response.json() as { error?: string };
    if (!response.ok) { setError(result.error || "Não foi possível atribuir registro."); return; }
    setRecords((items) => items.map((item) => item.key === record.key && item.id === record.id ? { ...item, assignedUserId } : item));
    await onAssignment();
  };
  const createAgency = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const response = await fetch("/api/admin/agencies", { method: "POST", headers: JSON_MUTATION_HEADERS, body: JSON.stringify(agencyForm) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Não foi possível criar a agência.");
      setAgencyForm({ name: "", adminName: "", adminEmail: "", adminPassword: "" });
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Falha ao criar agência."); }
    finally { setBusy(false); }
  };
  const toggleAgency = async (agency: Agency) => {
    const response = await fetch(`/api/admin/agencies/${agency.id}`, { method: "PATCH", headers: JSON_MUTATION_HEADERS, body: JSON.stringify({ active: !agency.active }) });
    const result = await response.json() as { error?: string };
    if (!response.ok) { setError(result.error || "Não foi possível alterar a agência."); return; }
    await load();
  };
  const roleLabel = (role: UserRole) => role === "super_admin" ? "Superadmin" : role === "agency_admin" ? "Administrador" : "Usuário";
  return <div className="grid gap-5">
    <div><h1 className="text-2xl font-bold">{currentUser.role === "super_admin" ? "Agências e usuários" : "Usuários"}</h1><p className="text-sm text-[#9fc8ee]">Gerencie acessos isolados por agência.</p></div>
    {error ? <p className="rounded border border-red-500 p-3 text-red-300" role="alert">{error}</p> : null}
    {currentUser.role === "super_admin" ? <>
      <form className="grid gap-3 rounded-lg border border-[#1c3148] p-4 md:grid-cols-5" onSubmit={createAgency}>
        <input className="input" placeholder="Nome da agência" value={agencyForm.name} onChange={(event) => setAgencyForm({ ...agencyForm, name: event.target.value })} required />
        <input className="input" placeholder="Nome do administrador" value={agencyForm.adminName} onChange={(event) => setAgencyForm({ ...agencyForm, adminName: event.target.value })} required />
        <input className="input" type="email" placeholder="E-mail do administrador" value={agencyForm.adminEmail} onChange={(event) => setAgencyForm({ ...agencyForm, adminEmail: event.target.value })} required />
        <input className="input" type="password" minLength={12} placeholder="Senha (mín. 12 caracteres)" value={agencyForm.adminPassword} onChange={(event) => setAgencyForm({ ...agencyForm, adminPassword: event.target.value })} required />
        <button className="gold-button" type="submit" disabled={busy}>Criar agência</button>
      </form>
      <div className="table-wrap"><table><thead><tr><th>Agência</th><th>Slug</th><th>Usuários</th><th>Status</th><th>Ações</th></tr></thead><tbody>{agencies.map((agency) => <tr key={agency.id}><td>{agency.name}</td><td>{agency.slug}</td><td>{agency.user_count}</td><td>{agency.active ? "Ativa" : "Inativa"}</td><td><button className="dark-mini" type="button" onClick={() => void toggleAgency(agency)}>{agency.active ? "Desativar" : "Ativar"}</button></td></tr>)}</tbody></table></div>
    </> : null}
    <form className={`grid gap-3 rounded-lg border border-[#1c3148] p-4 ${currentUser.role === "super_admin" ? "md:grid-cols-6" : "md:grid-cols-5"}`} onSubmit={create}>
      <input className="input" aria-label="Nome" placeholder="Nome" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
      <input className="input" aria-label="E-mail" placeholder="E-mail" type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} required />
      <input className="input" aria-label="Senha" placeholder="Senha (mín. 12 caracteres)" type="password" minLength={12} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} required />
      <select className="input" aria-label="Perfil" value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as UserRole })}><option value="agency_user">Usuário</option><option value="agency_admin">Administrador</option></select>
      {currentUser.role === "super_admin" ? <select className="input" aria-label="Agência" value={form.agencyId} onChange={(event) => setForm({ ...form, agencyId: event.target.value })} required><option value="">Agência</option>{agencies.filter((agency) => agency.active).map((agency) => <option key={agency.id} value={agency.id}>{agency.name}</option>)}</select> : null}
      <button className="gold-button" type="submit" disabled={busy}>Criar usuário</button>
    </form>
    <div className="table-wrap"><table><thead><tr><th>Nome</th><th>E-mail</th>{currentUser.role === "super_admin" ? <th>Agência</th> : null}<th>Perfil</th><th>Status</th><th>Ações</th></tr></thead><tbody>{users.map((user) => {
      const draft = editingUser?.id === user.id ? editingUser : null;
      const updateDraft = (changes: Partial<ManagedUser>) => setEditingUser((current) => current?.id === user.id ? { ...current, ...changes } : current);
      return <tr key={user.id}>
        <td>{draft ? <input className="input min-w-36" aria-label={`Nome de ${user.name}`} value={draft.name} onChange={(event) => updateDraft({ name: event.target.value })} /> : user.name}</td>
        <td>{draft ? <input className="input min-w-48" type="email" aria-label={`E-mail de ${user.name}`} value={draft.email} onChange={(event) => updateDraft({ email: event.target.value })} /> : user.email}</td>
        {currentUser.role === "super_admin" ? <td>{draft ? <select className="input min-w-40" aria-label={`Agência de ${user.name}`} value={draft.agency_id || ""} disabled={draft.role === "super_admin"} onChange={(event) => updateDraft({ agency_id: event.target.value || null })}><option value="">Global</option>{agencies.map((agency) => <option key={agency.id} value={agency.id} disabled={!agency.active}>{agency.name}{agency.active ? "" : " (inativa)"}</option>)}</select> : user.agency_name || "Global"}</td> : null}
        <td>{draft ? <select className="input min-w-32" aria-label={`Perfil de ${user.name}`} value={draft.role} disabled={user.id === currentUser.id} onChange={(event) => { const role = event.target.value as UserRole; updateDraft({ role, ...(role === "super_admin" ? { agency_id: null } : !draft.agency_id ? { agency_id: agencies.find((agency) => agency.active)?.id || null } : {}) }); }}><option value="agency_user">Usuário</option><option value="agency_admin">Administrador</option>{currentUser.role === "super_admin" ? <option value="super_admin">Superadmin</option> : null}</select> : roleLabel(user.role)}</td>
        <td>{draft ? <select className="input min-w-24" aria-label={`Status de ${user.name}`} value={draft.active ? "active" : "inactive"} disabled={user.id === currentUser.id || user.id === "admin"} onChange={(event) => updateDraft({ active: event.target.value === "active" })}><option value="active">Ativo</option><option value="inactive">Inativo</option></select> : user.active ? "Ativo" : "Inativo"}</td>
        <td>{draft ? <><button className="gold-button" type="button" onClick={() => void saveUser()}>Salvar</button><button className="dark-mini ml-2" type="button" onClick={() => setEditingUser(null)}>Cancelar</button></> : <><button className="dark-mini" type="button" onClick={() => { setError(""); setEditingUser({ ...user }); }}>Editar</button>{user.id !== "admin" ? <button className="dark-mini ml-2" type="button" onClick={() => void changeEmail(user)}>Alterar e-mail</button> : null}<button className="dark-mini ml-2" type="button" onClick={() => void changePassword(user)}>Alterar senha</button>{user.id !== "admin" && user.id !== currentUser.id ? <><button className="dark-mini ml-2" type="button" onClick={() => void toggle(user)}>{user.active ? "Desativar" : "Ativar"}</button><button className="danger-mini ml-2" type="button" onClick={() => void remove(user)}>Excluir</button></> : null}</>}</td>
      </tr>;
    })}</tbody></table></div>
    <section className="grid gap-3"><h2 className="text-xl font-bold">Atribuir registros</h2><div className="table-wrap"><table><thead><tr><th>Tipo</th><th>Registro</th><th>Responsável</th></tr></thead><tbody>{records.map((record) => <tr key={`${record.key}-${record.id}`}><td>{{ quotes: "Orçamento/Emissão", clients: "Cliente", suppliers: "Fornecedor", events: "Evento" }[record.key]}</td><td>{record.label}</td><td><select className="input" aria-label={`Atribuir ${record.label}`} value={record.assignedUserId} onChange={(event) => void assign(record, event.target.value)}><option value="">Sem atribuição</option>{users.filter((user) => user.role === "agency_user" && user.active && user.agency_id === currentUser.dataAgencyId).map((user) => <option value={user.id} key={user.id}>{user.name}</option>)}</select></td></tr>)}</tbody></table></div></section>
  </div>;
}

function LoginState({ onSuccess }: { onSuccess: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: JSON_MUTATION_HEADERS,
        body: JSON.stringify({ email, password }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Não foi possível entrar.");
      onSuccess();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível entrar.");
    } finally {
      setLoading(false);
    }
  };
  return (
    <main className="grid min-h-screen place-items-center bg-[#020916] px-4 text-white">
      <form className="w-full max-w-sm rounded-xl border border-[#1c3148] bg-[#030b16] p-6 shadow-2xl" onSubmit={submit}>
        <p className="text-sm font-bold uppercase tracking-[0.18em] text-[#ffc83d]">RM Partiu Viagens</p>
        <h1 className="mt-2 text-2xl font-bold">Acessar o CRM</h1>
        <p className="mt-2 text-sm text-[#9fc8ee]">Entre com seu e-mail e senha para acessar os dados da agência.</p>
        <label className="mt-5 block text-sm font-bold" htmlFor="crm-email">E-mail ou usuário</label>
        <input
          id="crm-email"
          className="input mt-2"
          type="text"
          inputMode="email"
          autoComplete="username"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
          autoFocus
        />
        <label className="mt-4 block text-sm font-bold" htmlFor="crm-password">Senha</label>
        <input
          id="crm-password"
          className="input mt-2"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
        {error ? <p className="mt-3 text-sm text-red-300" role="alert">{error}</p> : null}
        <button className="gold-button mt-5 w-full" type="submit" disabled={loading}>
          {loading ? "Entrando..." : "Entrar"}
        </button>
      </form>
    </main>
  );
}
