import "server-only";

type AnyRecord = Record<string, unknown>;

const object = (value: unknown): AnyRecord => value && typeof value === "object" && !Array.isArray(value) ? value as AnyRecord : {};
const string = (value: unknown, max = 500) => typeof value === "string" ? value.slice(0, max) : "";
const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0;
const boolean = (value: unknown) => value === true;
const array = (value: unknown) => Array.isArray(value) ? value : [];

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isShareId = (value: string) => uuidPattern.test(value);

// Regra permanente: o cliente nunca vê acréscimo, fee, markup ou composição interna
// de tarifa nas páginas públicas de cotação. Frases internas ficam só no CRM.
const internalMarkupPattern = /(acréscimo|acrescimo|markup|taxa de serviço|taxa de servico|fee de|comissão interna)/i;
export function sanitizePublicText(value: unknown, max = 500) {
  const raw = string(value, max);
  if (!raw) return "";
  // Preserva as quebras de linha (uma informação por linha, linha em branco
  // entre blocos): a página pública renderiza com white-space: pre-wrap.
  const lines = raw.replace(/\r\n?/g, "\n").split("\n").map((line) => {
    const sentences = line.split(/(?<=[.!?])\s+/);
    const kept = sentences.filter((sentence) => !internalMarkupPattern.test(sentence) && !/^\s*tarifa (consultada|de r\$)/i.test(sentence));
    return kept.join(" ").replace(/[ \t]{2,}/g, " ").trim();
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function publicFlight(value: unknown) {
  const flight = object(value);
  return {
    segmentId: string(flight.segmentId, 100), code: string(flight.code, 40), airline: string(flight.airline, 120), cabinClass: string(flight.cabinClass, 80),
    from: string(flight.from, 180), to: string(flight.to, 180), departTime: string(flight.departTime, 10), arriveTime: string(flight.arriveTime, 10),
    date: string(flight.date, 10), arrivalDate: string(flight.arrivalDate, 10), adults: number(flight.adults), children: number(flight.children), bags: number(flight.bags),
    passengerCount: array(flight.passengers).length || number(flight.passengerCount) || number(flight.adults) + number(flight.children),
    passengers: [], checkedBags: number(flight.checkedBags), carryOnBags: number(flight.carryOnBags), backpacks: number(flight.backpacks),
    checkedBagWeight: number(flight.checkedBagWeight), carryOnWeight: number(flight.carryOnWeight), pets: number(flight.pets), refundable: boolean(flight.refundable),
  };
}

function publicCar(value: unknown) {
  const car = object(value);
  const imageUrl = string(car.imageUrl, 500);
  return {
    pickupDate: string(car.pickupDate, 10), returnDate: string(car.returnDate, 10), pickupTime: string(car.pickupTime, 10), returnTime: string(car.returnTime, 10),
    pickupAddress: string(car.pickupAddress), returnAddress: string(car.returnAddress), models: string(car.models, 300), passengers: number(car.passengers), doors: number(car.doors),
    sameLocation: boolean(car.sameLocation), airConditioning: boolean(car.airConditioning), airbag: boolean(car.airbag), abs: boolean(car.abs), electricWindows: boolean(car.electricWindows),
    electricLocks: boolean(car.electricLocks), powerSteering: boolean(car.powerSteering), automatic: boolean(car.automatic), refundable: boolean(car.refundable),
    imageUrl: imageUrl.startsWith("https://") ? imageUrl : "",
  };
}

function publicHotel(value: unknown) {
  const hotel = object(value);
  return {
    name: string(hotel.name, 200), address: string(hotel.address), checkin: string(hotel.checkin, 10), checkout: string(hotel.checkout, 10),
    checkinTime: string(hotel.checkinTime, 10), checkoutTime: string(hotel.checkoutTime, 10), rooms: number(hotel.rooms), guests: number(hotel.guests),
    breakfast: boolean(hotel.breakfast), refundable: boolean(hotel.refundable),
    photoNames: array(hotel.photoNames).filter((item): item is string => typeof item === "string" && /^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/.test(item)).slice(0, 5),
  };
}

// Fotos manuais do orçamento (URLs dos portais Visual/hotelDO/Azul ou upload).
// Primeira foto = capa. Só https ou data URL de imagem, com limites de tamanho/quantidade.
export function publicQuotePhotos(value: unknown) {
  const seen = new Set<string>();
  const photos: string[] = [];
  for (const item of array(value)) {
    if (typeof item !== "string") continue;
    const photo = item.trim();
    const isHttps = photo.length <= 2_000 && /^https:\/\/[^\s"'<>]+$/i.test(photo);
    const isDataImage = photo.length <= 2_000_000 && /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(photo);
    if ((!isHttps && !isDataImage) || seen.has(photo)) continue;
    seen.add(photo);
    photos.push(photo);
    if (photos.length >= 12) break;
  }
  return photos;
}

function publicInsurance(value: unknown) {
  const insurance = object(value);
  return { description: string(insurance.description, 1_500), provider: string(insurance.provider, 160), plan: string(insurance.plan, 160), travelers: number(insurance.travelers), price: 0 };
}

function publicTour(value: unknown) {
  const tour = object(value);
  return {
    name: string(tour.name, 200), provider: string(tour.provider, 160), date: string(tour.date, 10), description: string(tour.description, 2_000),
    observation: string(tour.observation, 1_000), price: 0, travelers: number(tour.travelers), refundable: boolean(tour.refundable),
  };
}

function publicTransfer(value: unknown) {
  const transfer = object(value);
  return {
    ...publicTour(transfer), outboundOrigin: string(transfer.outboundOrigin, 200), outboundDestination: string(transfer.outboundDestination, 200),
    returnOrigin: string(transfer.returnOrigin, 200), returnDestination: string(transfer.returnDestination, 200), category: string(transfer.category, 80),
  };
}

function publicOption(value: unknown) {
  const option = object(value);
  return {
    id: string(option.id, 100), label: string(option.label, 80), hotelIndex: Math.max(0, Math.min(8, Math.floor(number(option.hotelIndex)))),
    cashPrice: number(option.cashPrice), installments: string(option.installments, 40), paymentOption: string(option.paymentOption, 200), recommended: boolean(option.recommended),
    manualCount: Math.max(0, Math.min(24, Math.floor(number(option.manualCount)))), manualValue: number(option.manualValue), manualNote: sanitizePublicText(option.manualNote, 40), pixNote: sanitizePublicText(option.pixNote, 60),
    notes: sanitizePublicText(option.notes, 1_000),
    ...(option.flightOut !== undefined ? {
      flightOut: publicFlight(option.flightOut), flightBack: publicFlight(option.flightBack),
      flightOutSegments: array(option.flightOutSegments).slice(0, 8).map(publicFlight), flightBackSegments: array(option.flightBackSegments).slice(0, 8).map(publicFlight),
    } : {}),
    ...(option.car !== undefined ? { car: publicCar(option.car) } : {}),
    ...(option.insurance !== undefined ? { insurance: publicInsurance(option.insurance) } : {}),
    ...(option.tours !== undefined ? { tours: array(option.tours).slice(0, 30).map(publicTour) } : {}),
    ...(option.transfers !== undefined ? { transfers: array(option.transfers).slice(0, 30).map(publicTransfer) } : {}),
  };
}

function publicCruise(value: unknown) {
  const cruise = object(value);
  const entries = ["company", "ship", "cabin", "guests", "departure", "arrival", "embark", "disembark", "itinerary", "included", "excluded", "terms"].flatMap(key => {
    const max = ["itinerary", "included", "excluded", "terms"].includes(key) ? 3000 : 240;
    const clean = string(cruise[key], max).split(/\r?\n/).map(line => sanitizePublicText(line, max)).filter(Boolean).join("\n");
    return clean ? [[key, clean]] : [];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

export function publicQuoteDto(value: unknown) {
  const quote = object(value);
  return {
    cruise: publicCruise(quote.cruise),
    id: string(quote.id, 100), createdAt: string(quote.createdAt, 40), name: string(quote.name, 200), client: string(quote.client, 200), destination: string(quote.destination, 300),
    route: string(quote.route, 300), startDate: string(quote.startDate, 10), endDate: string(quote.endDate, 10), status: string(quote.status, 30), cashPrice: number(quote.cashPrice), priceNote: sanitizePublicText(quote.priceNote, 80),
    notes: sanitizePublicText(quote.notes, 3_000), showValues: boolean(quote.showValues), installments: string(quote.installments, 40), paymentOption: string(quote.paymentOption, 200),
    flightOut: publicFlight(quote.flightOut), flightBack: publicFlight(quote.flightBack), flightOutSegments: array(quote.flightOutSegments).slice(0, 8).map(publicFlight),
    flightBackSegments: array(quote.flightBackSegments).slice(0, 8).map(publicFlight), car: publicCar(quote.car), hotel: publicHotel(quote.hotel),
    hotelOptions: array(quote.hotelOptions).slice(0, 8).map(publicHotel), options: array(quote.options).slice(0, 8).map(publicOption), insurance: publicInsurance(quote.insurance), tours: array(quote.tours).slice(0, 30).map(publicTour),
    transfers: array(quote.transfers).slice(0, 30).map(publicTransfer), photos: publicQuotePhotos(quote.photos),
  };
}

export function publicSettingsDto(value: unknown) {
  const settings = object(value);
  const rawLogo = string(settings.logoDataUrl, 2_000_000);
  const logoDataUrl = /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(rawLogo) ? rawLogo : "";
  const instagram = string(settings.instagram, 40).replace(/^@/, "");
  const rates = array(settings.installmentRates).slice(0, 24).map(number).filter((rate) => rate >= 0 && rate <= 100);
  return {
    contactName: string(settings.contactName, 120), contactEmail: string(settings.contactEmail, 254), contactPhone: string(settings.contactPhone, 40),
    companyName: string(settings.companyName, 160), document: "", instagram: /^[A-Za-z0-9._]{1,30}$/.test(instagram) ? instagram : "", address: "",
    logoDataUrl, currency: ["BRL", "USD", "EUR"].includes(String(settings.currency)) ? settings.currency : "BRL", installmentRates: rates,
  };
}
