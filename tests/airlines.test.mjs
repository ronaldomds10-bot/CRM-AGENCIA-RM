import assert from "node:assert/strict";
import { resolveAirline, displayAirlineName, airlineMark, airlineLogoUrl } from "../src/lib/airlines.ts";

// Caso Ronaldo 19/12/2026: Copa Airlines CM744/CM701 aparecia "a confirmar" com selo "AR"
assert.equal(resolveAirline("", "CM744")?.name, "Copa Airlines");
assert.equal(resolveAirline("Copa Airlines", "")?.code, "CM");
assert.equal(resolveAirline("copa", "")?.code, "CM");
assert.equal(displayAirlineName("", "CM701"), "Copa Airlines");
assert.equal(airlineMark("", "CM744"), "CM");
assert.equal(airlineLogoUrl("", "CM744"), "/api/airlines/logo?code=CM");
// Reconhecimento tolerante
assert.equal(resolveAirline("Aerolineas Argentinas")?.code, "AR");
assert.equal(resolveAirline("LATAM Brasil")?.code, "JJ");
assert.equal(resolveAirline("", "UX 1234")?.name, "Air Europa");
assert.equal(resolveAirline("", "ja310")?.name, "JetSmart");
assert.equal(resolveAirline("TAP")?.code, "TP");
// Fallback preserva informação, nunca inventa código de outra companhia
assert.equal(displayAirlineName("Companhia Xyz", "ZZ100"), "Companhia Xyz");
assert.equal(displayAirlineName("", "ZZ100"), "ZZ");
assert.equal(airlineMark("", "ZZ100"), "ZZ");
assert.equal(displayAirlineName("", ""), "Companhia a confirmar");
console.log("airlines.test.mjs OK");
