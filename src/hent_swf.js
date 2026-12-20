// src/hent_swf.js
// Henter statlige formuesfond (SWF) per land fra Wikipedia / IFSWF-tabellen med full rowspan-støtte

import fs from "node:fs/promises";
import path from "node:path";
import { hentAarstall, flettVerdier } from "./verktoy.js";

const DATA_MAPPE = path.resolve("data");
const LAND_MAPPE = path.join(DATA_MAPPE, "land");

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
    .replace(/<sup[^>]*>.*?<\/sup>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function finnIso3ITekst(tekst, navnTilIso3) {
  const ren = tekst.toUpperCase().replace(/\(.*?\)/g, "").trim();
  if (navnTilIso3[ren]) return navnTilIso3[ren];
  const foersteDel = ren.split(/[-–—,:]/)[0].trim();
  if (navnTilIso3[foersteDel]) return navnTilIso3[foersteDel];
  return null;
}

export async function kjorSwf() {
  console.log("Henter statlige formuesfond (SWF) fra Wikipedia / IFSWF-oversikten...");
  const navnTilIso3 = await byggLandNavnTilIso3();
  const { innevaerendeAar } = hentAarstall();
  const rapportAar = String(innevaerendeAar);

  const url = ["https:", "", "en.wikipedia.org", "w", "api.php"].join("/") +
    "?action=parse&page=List_of_sovereign_wealth_funds_by_country&prop=text&format=json";

  const svar = await fetch(url, {
    headers: { "User-Agent": "vm53-data-motor/1.0 (https://github.com/RockbillyGQ/vm53-data)" }
  });
  if (!svar.ok) throw new Error(`HTTP ${svar.status}`);

  const json = await svar.json();
  const html = json?.parse?.text?.["*"] || "";

  // Slå sammen alle wikitable-tabeller på siden i tilfelle listen er delt i flere tabeller
  const tabeller = html.match(/<table[^>]*class="[^"]*wikitable[^"]*"[^>]*>[\s\S]*?<\/table>/gi) || [];
  const alleRader = tabeller.flatMap((t) => (t.match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi) || []).slice(1));

  const sumPerLandMrdUsd = {};
  let aktivIso3 = null;
  let gjenstaaendeRowspan = 0;

  for (const rad of alleRader) {
    const celler = rad.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi) || [];
    if (celler.length < 2) continue;

    // Sjekk om første celle har rowspan (typisk land-kolonnen på Wikipedia)
    const foersteCelleHtml = celler[0];
    const rsMatch = foersteCelleHtml.match(/rowspan=["']?(\d+)["']?/i);

    const tekstCeller = celler.map(rensHtml);
    let iso3 = null;
    let landKolonne = -1;

    for (let c = 0; c < tekstCeller.length; c++) {
      const treff = finnIso3ITekst(tekstCeller[c], navnTilIso3);
      if (treff) {
        iso3 = treff;
        landKolonne = c;
        break;
      }
    }

    if (iso3) {
      aktivIso3 = iso3;
      gjenstaaendeRowspan = rsMatch ? Number(rsMatch[1]) - 1 : 0;
    } else if (gjenstaaendeRowspan > 0 && aktivIso3) {
      iso3 = aktivIso3;
      gjenstaaendeRowspan--;
    } else {
      aktivIso3 = null;
      continue;
    }

    // Finn AUM-kolonnen (tall i mrd. USD, ignorer årstall)
    let aumMrd = null;
    for (let i = 0; i < tekstCeller.length; i++) {
      if (i === landKolonne) continue;
      const ren = tekstCeller[i].replace(/,/g, "");
      const m = ren.match(/^(\$?\s*)(\d+(\.\d+)?)/);
      if (!m) continue;
      const tall = Number(m[2]);
      if (tall <= 0 || tall >= 10000) continue;
      if (tall >= 1900 && tall <= 2030 && !tekstCeller[i].includes(".") && !tekstCeller[i].includes(",")) continue;
      aumMrd = tall;
      break;
    }

    if (iso3 && aumMrd !== null) {
      sumPerLandMrdUsd[iso3] = (sumPerLandMrdUsd[iso3] || 0) + aumMrd;
    }
  }

  console.log(`  -> Fant statlige formuesfond for ${Object.keys(sumPerLandMrdUsd).length} land.`);
  if (sumPerLandMrdUsd["NOR"]) console.log(`  -> Norge (NOR): ${sumPerLandMrdUsd["NOR"].toFixed(1)} mrd. USD`);
  if (sumPerLandMrdUsd["SWE"]) console.log(`  -> Sverige (SWE): ${sumPerLandMrdUsd["SWE"].toFixed(1)} mrd. USD`);

  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));
  for (const fil of filer) {
    const iso3 = fil.replace(".json", "");
    const sti = path.join(LAND_MAPPE, fil);
    const data = JSON.parse(await fs.readFile(sti, "utf8"));

    if (data.primaer?.["10_svf"]) {
      for (const aar of Object.keys(data.primaer["10_svf"].aar)) {
        data.primaer["10_svf"].aar[aar] = null;
      }

      if (sumPerLandMrdUsd[iso3] !== undefined) {
        const verdiUsd = Math.round(sumPerLandMrdUsd[iso3] * 1e9);
        data.primaer["10_svf"].kilde = "IFSWF / SWFI (Wikipedia)";
        data.primaer["10_svf"].url = "https://wikipedia.org";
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
