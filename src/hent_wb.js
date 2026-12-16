// src/hent_wb.js
// Kolonne-henting fra World Bank API for alle land samtidig

import fs from "node:fs/promises";
import path from "node:path";
import { vent, hentAarstall, flettVerdier } from "./verktoy.js";

const DATA_MAPPE = path.resolve("data");
const LAND_MAPPE = path.join(DATA_MAPPE, "land");

// Alle World Bank-indikatorer fra spesifikasjonen
export const WB_INDIKATORER = [
  { nokkel: "1_bnp", kode: "NY.GDP.MKTP.CD" },
  { nokkel: "2_folketall", kode: "SP.POP.TOTL" },
  { nokkel: "4_ppp", kode: "NY.GDP.MKTP.PP.CD" },
  { nokkel: "6a_sentralstatsgjeld", kode: "GC.DOD.TOTL.GD.ZS" },
  { nokkel: "7_budsjettbalanse", kode: "GC.NLD.TOTL.GD.ZS" },
  { nokkel: "8_gullreserver", kode: "FI.RES.TOTL.CD" },
  { nokkel: "9_bufferreserver", kode: "FI.RES.XGLD.CD" },
  { nokkel: "11_levealder", kode: "SP.DYN.LE00.IN" },
  { nokkel: "13_arbeidsledighet", kode: "SL.UEM.TOTL.ZS" },
  { nokkel: "14_rentebyrde", kode: "GC.XPN.INTP.RV.ZS" },
  { nokkel: "15_sparerate", kode: "NY.ADJ.NNAT.GN.ZS" },
  { nokkel: "17_handelsbalanse", kode: "NE.RSB.GNFS.ZS" },
  { nokkel: "18_driftsbalanse", kode: "BN.CAB.XOKA.GD.ZS" },
  { nokkel: "19_gini", kode: "SI.POV.GINI" }
];

async function hentEnWbIndikator(kode, datoFilter) {
  const apiBase = ["https:", "", "api.worldbank.org", "v2", "country", "all", "indicator", kode].join("/");
  const samlet = {}; // { [iso3]: { [aar]: verdi } }
  let side = 1;
  let totalSider = 1;

  while (side <= totalSider) {
    const url = `${apiBase}?format=json&per_page=10000&date=${datoFilter}&page=${side}`;
    const svar = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) vm53-data/1.0",
        "Accept": "application/json"
      }
    });

    if (!svar.ok) {
      console.warn(`  Advarsel: HTTP ${svar.status} for ${kode} (side ${side})`);
      break;
    }

    const tekst = await svar.text();
    if (tekst.trim().startsWith("<")) {
      console.warn(`  Advarsel: Fikk HTML i stedet for JSON for ${kode} (side ${side})`);
      break;
    }

    const json = JSON.parse(tekst);
    if (!Array.isArray(json) || json.length < 2 || !Array.isArray(json[1])) {
      break;
    }

    totalSider = json[0].pages || 1;
    const rader = json[1];

    for (const rad of rader) {
      const iso3 = rad.countryiso3code;
      const aar = rad.date;
      if (!iso3 || iso3.length !== 3 || !aar) continue;

      if (!samlet[iso3]) samlet[iso3] = {};
      samlet[iso3][aar] = rad.value;
    }

    side++;
    if (side <= totalSider) {
      await vent(1200);
    }
  }

  return samlet;
}

export async function kjorWorldBank(modus = "oppdater") {
  const { innevaerendeAar, aapneAar } = hentAarstall();
  const datoFilter = modus === "full"
    ? `1960:${innevaerendeAar}`
    : `${aapneAar[0]}:${innevaerendeAar}`;

  console.log(`Starter World Bank-henting (modus: ${modus}, periode: ${datoFilter})...`);

  // Les inn alle eksisterende landfiler i minnet for rask fordeling
  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));
  const landData = {};
  for (const fil of filer) {
    const iso3 = fil.replace(".json", "");
    const innhold = await fs.readFile(path.join(LAND_MAPPE, fil), "utf8");
    landData[iso3] = JSON.parse(innhold);
  }

  for (const ind of WB_INDIKATORER) {
    console.log(`Henter ${ind.nokkel} (${ind.kode})...`);
    const verdierPerLand = await hentEnWbIndikator(ind.kode, datoFilter);

    for (const [iso3, aarVerdier] of Object.entries(verdierPerLand)) {
      if (!landData[iso3] || !landData[iso3].primaer[ind.nokkel]) continue;
      landData[iso3].primaer[ind.nokkel].aar = flettVerdier(
        landData[iso3].primaer[ind.nokkel].aar,
        aarVerdier,
        modus
      );
    }

    await vent(1200);
  }

  // Skriv oppdaterte filer tilbake til disk
  for (const [iso3, data] of Object.entries(landData)) {
    await fs.writeFile(path.join(LAND_MAPPE, `${iso3}.json`), JSON.stringify(data), "utf8");
  }

  console.log(`World Bank ferdig! Oppdaterte ${filer.length} landfiler.`);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const modus = process.argv.includes("--full") ? "full" : "oppdater";
  kjorWorldBank(modus).catch((err) => {
    console.error("Feil:", err.message);
    process.exit(1);
  });
}
