// Taxas de parcelamento do CRM (1x a 18x).
//
// O CRM soma a taxa sobre o valor no Pix: total = Pix x (1 + taxa).
// A Cielo (Link de pagamento, Mastercard, parcelado loja) desconta a taxa
// do total cobrado: liquido = total x (1 - taxa Cielo).
// Para receber o liquido exato, a taxa gravada aqui e a equivalente
// convertida: taxa CRM = taxa Cielo / (1 - taxa Cielo).
// Mapeamento Cielo de 30/12/2026: 1x 3,62% ... 12x 10,67% ... 18x 15,37%.
export const MAX_INSTALLMENTS = 18;

export const DEFAULT_INSTALLMENT_RATES = [
  3.76, 5.2, 5.59, 6.04, 6.85, 7.39, 7.64, 8.64, 9.48, 9.85, 10.94, 11.94,
  13.47, 14.38, 15.3, 16.24, 17.19, 18.16,
];

// Completa taxas salvas antigas (ate 12x) com os padroes de 13x a 18x,
// preservando os valores ja configurados e limitando a 18 parcelas.
export function normalizeInstallmentRates(value: unknown): number[] {
  const saved = Array.isArray(value) ? value : [];
  return DEFAULT_INSTALLMENT_RATES.map((fallback, index) => {
    const rate = saved[index];
    return typeof rate === "number" && Number.isFinite(rate) && rate >= 0 && rate <= 100
      ? rate
      : fallback;
  });
}
