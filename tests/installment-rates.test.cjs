const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../src/lib/installment-rates.ts"), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const exportsObject = {};
new Function("exports", outputText)(exportsObject);
const { DEFAULT_INSTALLMENT_RATES, MAX_INSTALLMENTS, normalizeInstallmentRates } = exportsObject;

// Taxas Cielo (Link de pagamento, Mastercard, parcelado loja) de 30/12/2026.
const CIELO_RATES = [3.62, 4.94, 5.29, 5.7, 6.41, 6.88, 7.1, 7.95, 8.66, 8.97, 9.86, 10.67, 11.87, 12.57, 13.27, 13.97, 14.67, 15.37];

test("padroes cobrem 1x a 18x convertidos para o calculo do CRM", () => {
  assert.equal(MAX_INSTALLMENTS, 18);
  assert.equal(DEFAULT_INSTALLMENT_RATES.length, 18);
  const liquid = 1834.93;
  DEFAULT_INSTALLMENT_RATES.forEach((crmRate, index) => {
    const total = liquid * (1 + crmRate / 100);
    const received = total * (1 - CIELO_RATES[index] / 100);
    assert.ok(Math.abs(received - liquid) < 0.15, `${index + 1}x recebeu ${received}`);
  });
});

test("taxas salvas ate 12x ganham 13x a 18x sem perder os valores atuais", () => {
  const saved = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const rates = normalizeInstallmentRates(saved);
  assert.equal(rates.length, 18);
  assert.deepEqual(rates.slice(0, 12), saved);
  assert.deepEqual(rates.slice(12), DEFAULT_INSTALLMENT_RATES.slice(12));
});

test("valores invalidos ou ausentes caem para o padrao", () => {
  assert.deepEqual(normalizeInstallmentRates(undefined), DEFAULT_INSTALLMENT_RATES);
  assert.deepEqual(normalizeInstallmentRates([null, "x", -1, 200]), DEFAULT_INSTALLMENT_RATES);
  assert.equal(normalizeInstallmentRates(Array(30).fill(1)).length, 18);
});
