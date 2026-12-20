// src/hent_swf.js
// Henter statlige formuesfond (SWF) per land fra Wikidata SPARQL API (kun faktisk rapportert AUM i USD)

import fs from "node:fs/promises";
import path from "node:path";
import { hentAarstall, flettVerdier, rensTall } from "./verktoy.js";

const DATA_MAPPE = path.resolve("data");
const LAND_MAPPE = path.join(DATA_MAPPE, "land");

// Valutakoder til USD fra WORLD.json for fond som rapporterer i lokal valuta (f.eks. NOK/SEK)
async function hentValutaKart(rapportAar) {
  try {
    const world = JSON.parse(await fs.readFile(path.join(DATA_MAPPE, "WORLD.json"), "utf8"));
    const kart = { USD: 1 };
    // Enkel kobling for hovedvalutaer via ISO3 i WORLD.json
    const isoTilValuta = { NOR: "NOK", SWE: "SEK", DNK: "DKK", GBR: "GBP", EUR: "EUR", CHN: "CNY", JPN: "JPY", SGP: "SGD", AUD: "AUD", CAN: "CAD", CHE: "CHF", KOR: "KRW", ARE: "AED", SAU: "SAR", KWT: "KWD", QAT: "QAR" };
    for (const [iso3, valKode] of Object.entries(isoTilValuta)) {
      const aarObj = world.valuta_mot_usd?.land?.[iso3] || {};
      // Finn nyeste tilgjengelige kurs (2025, 2024 eller 2023)
      const kurs = aarObj[rapportAar] ?? aarObj[String(Number(rapportAar) - 1)] ?? aarObj["2024"] ?? aarObj["2023"];
      if (kurs && kurs > 0) kart[valKode] = kurs;
    }
    return kart;
  } catch {
    return { USD: 1 };
  }
}

export async function kjorSwf() {
  console.log("Henter statlige formuesfond (SWF) fra Wikidata...");
  const { innevaerendeAar } = hentAarstall();
  const rapportAar = String(innevaerendeAar);
  const valutaKart = await hentValutaKart(rapportAar);

  const sparql = `
    SELECT DISTINCT ?iso3 ?fundLabel ?aum ?unitLabel WHERE {
      ?fund wdt:P31/wdt:P279* wd:Q1061670 .
      ?fund wdt:P17 ?country .
      ?country wdt:P298 ?iso3 .
      ?fund p:P2403 ?stmt .
      ?stmt psn:P2403 ?norm .
      ?norm wikibase:quantityAmount ?aum .
      ?norm wikibase:quantityUnit ?unit .
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
    }
  `;

  const url = ["https:", "", "query.wikidata.org", "sparql"].join("/") +
    `?format=json&query=${encodeURIComponent(sparql)}`;

  const svar = await fetch(url, {
    headers: {
      "User-Agent": "vm53-data-motor/1.0 (https://github.com/RockbillyGQ/vm53-data)",
      "Accept": "application/sparql-results+json"
    }
  });

  if (!svar.ok) throw new Error(`Wikidata HTTP ${svar.status}`);
  const json = await svar.json();
  const rader = json?.results?.bindings || [];

  // Ta høyeste/nyeste rapporterte verdi per unikt fond, og summer per land (ISO3)
  const perFond = {}; // { [fundLabel]: { iso3, usd } }
  for (const r of rader) {
    const iso3 = (r.iso3?.value || "").toUpperCase();
    const navn = r.fundLabel?.value || "";
    const belop = rensTall(r.aum?.value);
    const enhet = (r.unitLabel?.value || "").toUpperCase();
    if (!iso3 || !navn || belop === null || belop <= 0) continue;

    // Wikidata psn:P2403 normaliserer normalt til USD, ellers bruk valutakart
    let usd = belop;
    if (!enhet.includes("DOLLAR") && !enhet.includes("USD")) {
      const m = enhet.match(/\b([A-Z]{3})\b/);
      if (m && valutaKart[m[1]]) usd = belop / valutaKart[m[1]];
      else continue;
    }

    if (!perFond[navn] || usd > perFond[navn].usd) {
      perFond[navn] = { iso3, usd };
    }
  }

  const sumPerLandUsd = {};
  for (const { iso3, usd } of Object.values(perFond)) {
    sumPerLandUsd[iso3] = (sumPerLandUsd[iso3] || 0) + usd;
  }

  console.log(`  -> Fant statlige formuesfond for ${Object.keys(sumPerLandUsd).length} land.`);
  if (sumPerLandUsd["NOR"]) console.log(`  -> Norge (NOR): ${(sumPerLandUsd["NOR"] / 1e9).toFixed(1)} mrd. USD`);
  if (sumPerLandUsd["SWE"]) console.log(`  -> Sverige (SWE): ${(sumPerLandUsd["SWE"] / 1e9).toFixed(1)} mrd. USD`);

  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));
  for (const fil of filer) {
    const iso3 = fil.replace(".json", "");
    const sti = path.join(LAND_MAPPE, fil);
    const data = JSON.parse(await fs.readFile(sti, "utf8"));

    if (data.primaer?.["10_svf"]) {
      for (const aar of Object.keys(data.primaer["10_svf"].aar)) {
        data.primaer["10_svf"].aar[aar] = null;
      }

      if (sumPerLandUsd[iso3] !== undefined) {
        const verdiUsd = Math.round(sumPerLandUsd[iso3]);
        data.primaer["10_svf"].kilde = "Wikidata / Offisielle SWF-rapporter";
        data.primaer["10_svf"].url = "https://wikidata.org";
        data.primaer["10_svf"].enhet = "USD";
        data.primaer["10_svf"].aar = flettVerdier(
          data.primaer["10_svf"].aar,
          { [rapportAar]: verdiUsd },
          "full"
        );
      }
      await fs.writeFile(sti, JSON.stringify(data), "utf8");
    }
  }

  console.log("Ferdig med SWF (10_svf)!");
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  kjorSwf().catch((e) => {
    console.error("Feil:", e.message);
    process.exit(1);
  });
}
