// src/hent_swf.js
// Henter statlige formuesfond (SWF) per land fra Wikipedia / IFSWF-tabellen (kun faktisk rapportert AUM i USD, ingen estimater)

import fs from "node:fs/promises";
import path from "node:path";
import { hentAarstall, flettVerdier } from "./verktoy.js";

const DATA_MAPPE = path.resolve("data");
const LAND_MAPPE = path.join(DATA_MAPPE, "land");

// Manuell navnekobling for landnavn som skrives ulikt på Wikipedia og i World Bank
const LAND_ALIAS = {
  "UNITED STATES": "USA",
  "UNITED KINGDOM": "GBR",
  "SOUTH KOREA": "KOR",
  "KOREA, SOUTH": "KOR",
  "RUSSIA": "RUS",
  "UNITED ARAB EMIRATES": "ARE",
  "UAE": "ARE",
  "BRUNEI": "BRN",
  "IRAN": "IRN",
  "VENEZUELA": "VEN",
  "VIETNAM": "VNM",
  "EGYPT": "EGY",
  "TURKEY": "TUR",
  "TÜRKIYE": "TUR",
  "TIMOR-LESTE": "TLS",
  "EAST TIMOR": "TLS",
  "PALESTINE": "PSE",
  "HONG KONG": "HKG",
  "MACAU": "MAC",
  "TAIWAN": "TWN"
};

async function byggLandNavnTilIso3() {
  const liste = JSON.parse(await fs.readFile(path.join(DATA_MAPPE, "countries.json"), "utf8"));
  const kart = { ...LAND_ALIAS };
  for (const land of liste) {
    kart[land.navn.toUpperCase()] = land.iso3.toUpperCase();
  }
  return kart;
}

function rensHtml(str) {
  return str
    .replace(/<sup[^>]*>.*?<\/sup>/gi, "") // Fjern fotnoter [1], [2]
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export async function kjorSwf() {
  console.log("Henter statlige formuesfond (SWF) fra Wikipedia / IFSWF-oversikten...");
  const navnTilIso3 = await byggLandNavnTilIso3();
  const { innevaerendeAar } = hentAarstall();
  const maalAar = String(innevaerendeAar - 1); // Siste fullførte regnskapsår (f.eks. 2025)

  const url = ["https:", "", "en.wikipedia.org", "w", "api.php"].join("/") +
    "?action=parse&page=List_of_sovereign_wealth_funds_by_country&prop=text&format=json";

  const svar = await fetch(url, {
    headers: { "User-Agent": "vm53-data-motor/1.0 (https://github.com/RockbillyGQ/vm53-data)" }
  });

  if (!svar.ok) {
    throw new Error(`Kunne ikke hente SWF-oversikt: HTTP ${svar.status}`);
  }

  const json = await svar.json();
  const html = json?.parse?.text?.["*"] || "";

  // Finn første hovedtabell (wikitable sortable)
  const tabellMatch = html.match(/<table[^>]*class="[^"]*wikitable[^"]*"[^>]*>([\s\S]*?)<\/table>/i);
  if (!tabellMatch) {
    throw new Error("Fant ikke SWF-tabellen i svaret.");
  }

  const rader = tabellMatch[1].match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi) || [];
  const sumPerLandMrdUsd = {}; // { [iso3]: sumMrdUsd }
  let forrigeIso3 = null;

  for (const rad of rader.slice(1)) {
    const celler = rad.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi) || [];
    if (celler.length < 3) continue;

    const tekstCeller = celler.map(rensHtml);
    // Prøv å finne landnavn i kolonne 0 (eller gjenbruk forrige ved rowspan)
    const kandidatLand = tekstCeller[0].toUpperCase();
    let iso3 = navnTilIso3[kandidatLand] || null;

    // Finn AUM-kolonnen (tall i mrd. USD, f.eks. "1,738" eller "450.5")
    let aumMrd = null;
    for (let i = 1; i < tekstCeller.length; i++) {
      const m = tekstCeller[i].replace(/,/g, "").match(/^(\$?\s*)(\d+(\.\d+)?)/);
      if (m && Number(m[2]) > 0 && Number(m[2]) < 10000) {
        // Unngå årstall (1950-2026)
        const tall = Number(m[2]);
        if (tall >= 1900 && tall <= 2030 && !tekstCeller[i].includes(".") && !tekstCeller[i].includes(",")) {
          continue;
        }
        aumMrd = tall;
        break;
      }
    }

    if (iso3) {
      forrigeIso3 = iso3;
    } else if (forrigeIso3 && tekstCeller.length <= 4) {
      // Rad som tilhører samme land (rowspan i Wikipedia-tabellen)
      iso3 = forrigeIso3;
    }

    if (iso3 && aumMrd !== null) {
      sumPerLandMrdUsd[iso3] = (sumPerLandMrdUsd[iso3] || 0) + aumMrd;
    }
  }

  const antallSwfLand = Object.keys(sumPerLandMrdUsd).length;
  console.log(`  -> Fant statlige formuesfond for ${antallSwfLand} land.`);

  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));
  for (const fil of filer) {
    const iso3 = fil.replace(".json", "");
    const sti = path.join(LAND_MAPPE, fil);
    const data = JSON.parse(await fs.readFile(sti, "utf8"));

    if (data.primaer?.["10_svf"] && sumPerLandMrdUsd[iso3] !== undefined) {
      // Lagre i USD (mrd. USD * 1 000 000 000) slik at enheten matcher 1_bnp og 8_gullreserver (USD)
      const verdiUsd = Math.round(sumPerLandMrdUsd[iso3] * 1e9);
      data.primaer["10_svf"].kilde = "IFSWF / SWFI (Wikipedia)";
      data.primaer["10_svf"].url = "https://wikipedia.org";
      data.primaer["10_svf"].enhet = "USD";
      data.primaer["10_svf"].aar = flettVerdier(
        data.primaer["10_svf"].aar,
        { [maalAar]: verdiUsd, "2023": verdiUsd },
        "full"
      );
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
