// src/hent_world.js
// Bygger /data/WORLD.json med global referanse (WLD), valutakurser per 31.12 mot USD og spotpris gull (XAU/USD)

import fs from "node:fs/promises";
import path from "node:path";
import { vent, hentAarstall, flettVerdier, rensTall, lagTomTidslinje } from "./verktoy.js";

const DATA_MAPPE = path.resolve("data");
const WORLD_FIL = path.join(DATA_MAPPE, "WORLD.json");

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) vm53-data/1.0",
  "Accept": "application/json"
};

// Henter en global World Bank-indikator for kode WLD
async function hentWbGlobal(kode, datoFilter) {
  const apiBase = ["https:", "", "api.worldbank.org", "v2", "country", "WLD", "indicator", kode].join("/");
  const url = `${apiBase}?format=json&per_page=500&date=${datoFilter}`;
  const svar = await fetch(url, { headers: HEADERS });
  if (!svar.ok) return {};

  const json = await svar.json();
  const rader = Array.isArray(json) && Array.isArray(json[1]) ? json[1] : [];
  const res = {};
  for (const rad of rader) {
    if (rad.date) res[rad.date] = rad.value;
  }
  return res;
}

// Henter valutakurser mot USD (WB PA.NUS.FCRF) for alle ~195 land
async function hentValutakurserWb(datoFilter) {
  const apiBase = ["https:", "", "api.worldbank.org", "v2", "country", "all", "indicator", "PA.NUS.FCRF"].join("/");
  const samlet = {};
  let side = 1;
  let totalSider = 1;

  while (side <= totalSider) {
    const url = `${apiBase}?format=json&per_page=10000&date=${datoFilter}&page=${side}`;
    const svar = await fetch(url, { headers: HEADERS });
    if (!svar.ok) break;

    const json = await svar.json();
    if (!Array.isArray(json) || !Array.isArray(json[1])) break;
    totalSider = json[0].pages || 1;

    for (const rad of json[1]) {
      const iso3 = rad.countryiso3code;
      const aar = rad.date;
      if (!iso3 || iso3.length !== 3 || !aar) continue;
      if (!samlet[iso3]) samlet[iso3] = {};
      samlet[iso3][aar] = rad.value;
    }

    side++;
    if (side <= totalSider) await vent(1200);
  }

  return samlet;
}

// Henter sluttpris på gull (XAU/USD) per 31.12 (siste registrerte dag i året) fra FreeGoldAPI JSON
async function hentGullSpotPer31Des(modus) {
  const { innevaerendeAar, laaseGrense } = hentAarstall();
  const url = ["https:", "", "freegoldapi.com", "data", "latest.json"].join("/");
  const gullAar = {};

  try {
    const svar = await fetch(url, { headers: HEADERS });
    if (!svar.ok) {
      console.warn(`  Advarsel: Kunne ikke hente XAU/USD (HTTP ${svar.status})`);
      return gullAar;
    }

    const rader = await svar.json();
    if (!Array.isArray(rader)) return gullAar;

    // Finn siste tilgjengelige observasjon i hvert år (desember / årsslutt)
    const sisteDagPerAar = {}; // { [aar]: { dato: "YYYY-MM-DD", pris: tall } }

    for (const rad of rader) {
      const dato = String(rad.date || "").trim();
      const pris = rensTall(rad.price);
      if (!dato || pris === null) continue;

      const aarStr = dato.slice(0, 4);
      const aarNum = Number(aarStr);
      if (aarNum < 1960 || aarNum > innevaerendeAar) continue;
      if (modus !== "full" && aarNum <= laaseGrense) continue;

      if (!sisteDagPerAar[aarStr] || dato > sisteDagPerAar[aarStr].dato) {
        sisteDagPerAar[aarStr] = { dato, pris };
      }
    }

    for (const [aarStr, info] of Object.entries(sisteDagPerAar)) {
      gullAar[aarStr] = info.pris;
    }
  } catch (err) {
    console.warn(`  Advarsel ved henting av gullspot XAU/USD: ${err.message}`);
  }

  return gullAar;
}

export async function kjorWorld(modus = "oppdater") {
  const { innevaerendeAar, aapneAar, alleAar } = hentAarstall();
  const datoFilter = modus === "full"
    ? `1960:${innevaerendeAar}`
    : `${aapneAar[0]}:${innevaerendeAar}`;

  console.log(`Starter bygging av data/WORLD.json (modus: ${modus})...`);

  let worldData = {
    meta: {
      kode: "WLD",
      navn: "World (Global referanse)",
      beskrivelse: "Globale nøkkeltall, spotpris gull (XAU/USD) og valutakurser mot USD per 31.12"
    },
    globalt: {
      "1_bnp": { kilde: "World Bank (WLD)", url: "https://worldbank.org", enhet: "USD (løpende)", aar: lagTomTidslinje(alleAar) },
      "2_folketall": { kilde: "World Bank (WLD)", url: "https://worldbank.org", enhet: "Personer", aar: lagTomTidslinje(alleAar) },
      "4_ppp": { kilde: "World Bank (WLD)", url: "https://worldbank.org", enhet: "Int$ (løpende PPP)", aar: lagTomTidslinje(alleAar) }
    },
    gull_spot_xau_usd: {
      kilde: "FreeGoldAPI (World Bank Pink Sheet / LBMA sluttpris per 31.12)",
      url: "https://freegoldapi.com",
      enhet: "USD per troy ounce",
      aar: lagTomTidslinje(alleAar)
    },
    valuta_mot_usd: {
      kilde: "World Bank (PA.NUS.FCRF)",
      url: "https://worldbank.org",
      enhet: "Lokal valuta per 1 USD",
      land: {}
    }
  };

  try {
    const eksisterende = JSON.parse(await fs.readFile(WORLD_FIL, "utf8"));
    worldData = { ...worldData, ...eksisterende };
    worldData.gull_spot_xau_usd.kilde = "FreeGoldAPI (World Bank Pink Sheet / LBMA sluttpris per 31.12)";
    worldData.gull_spot_xau_usd.url = "https://freegoldapi.com";
  } catch {
    // Første gang WORLD.json opprettes
  }

  console.log("Henter globale nøkkeltall (WLD)...");
  const wldBnp = await hentWbGlobal("NY.GDP.MKTP.CD", datoFilter);
  worldData.globalt["1_bnp"].aar = flettVerdier(worldData.globalt["1_bnp"].aar, wldBnp, modus);
  await vent(1200);

  const wldPop = await hentWbGlobal("SP.POP.TOTL", datoFilter);
  worldData.globalt["2_folketall"].aar = flettVerdier(worldData.globalt["2_folketall"].aar, wldPop, modus);
  await vent(1200);

  const wldPpp = await hentWbGlobal("NY.GDP.MKTP.PP.CD", datoFilter);
  worldData.globalt["4_ppp"].aar = flettVerdier(worldData.globalt["4_ppp"].aar, wldPpp, modus);
  await vent(1200);

  console.log("Henter spotpris gull (XAU/USD) per 31.12...");
  const gullSpot = await hentGullSpotPer31Des(modus);
  console.log(`  -> Fant sluttkurs for gull i ${Object.keys(gullSpot).length} år.`);
  worldData.gull_spot_xau_usd.aar = flettVerdier(worldData.gull_spot_xau_usd.aar, gullSpot, modus);
  await vent(1200);

  console.log("Henter valutakurser mot USD (PA.NUS.FCRF) for alle land...");
  const valutaPerLand = await hentValutakurserWb(datoFilter);
  console.log(`  -> Mottok valutakurser for ${Object.keys(valutaPerLand).length} land.`);

  for (const [iso3, aarVerdier] of Object.entries(valutaPerLand)) {
    const eksisterendeLandAar = worldData.valuta_mot_usd.land[iso3] || lagTomTidslinje(alleAar);
    worldData.valuta_mot_usd.land[iso3] = flettVerdier(eksisterendeLandAar, aarVerdier, modus);
  }

  const usaKurs = {};
  for (const aar of alleAar) usaKurs[aar] = 1;
  worldData.valuta_mot_usd.land["USA"] = flettVerdier(
    worldData.valuta_mot_usd.land["USA"] || lagTomTidslinje(alleAar),
    usaKurs,
    modus
  );

  await fs.writeFile(WORLD_FIL, JSON.stringify(worldData, null, 2), "utf8");
  console.log("data/WORLD.json ferdig lagret!");
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const modus = process.argv.includes("--full") ? "full" : "oppdater";
  kjorWorld(modus).catch((err) => {
    console.error("Feil:", err.message);
    process.exit(1);
  });
}
