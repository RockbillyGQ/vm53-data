// src/hent_swf.js
// Henter statlige formuesfond (SWF) per land fra Wikipedia / IFSWF / Global SWF-oversikten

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
    .replace(/&#160;|&nbsp;/gi, " ")
    .replace(/&#91;\s*\d+\s*&#93;|\[.*?\]/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export async function kjorSwf() {
  console.log("Henter statlige formuesfond (SWF) fra Wikipedia / Global SWF / SWFI...");
  const navnTilIso3 = await byggLandNavnTilIso3();
  const { innevaerendeAar } = hentAarstall();
  const rapportAar = String(innevaerendeAar);

  const url = ["https:", "", "en.wikipedia.org", "w", "api.php"].join("/") +
    "?action=parse&page=List_of_sovereign_wealth_funds_by_country&prop=text&format=json";

  const svar = await fetch(url, {
    headers: { "User-Agent": "vm53-data-motor/1.0 (https://github.com)" }
  });
  if (!svar.ok) throw new Error(`HTTP ${svar.status}`);

  const json = await svar.json();
  const html = json?.parse?.text?.["*"] || "";

  const tabellMatch = html.match(/<table[^>]*class="[^"]*wikitable[^"]*"[^>]*>([\s\S]*?)<\/table>/i);
  if (!tabellMatch) throw new Error("Fant ikke SWF-tabellen.");

  const rader = (tabellMatch[1].match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi) || []).slice(1);
  const perLandMrdUsd = {};

  for (const rad of rader) {
    const celler = rad.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi) || [];
    if (celler.length < 3) continue;

    const landTekst = rensHtml(celler[0]).toUpperCase();
    const assetsTekst = rensHtml(celler[2]).replace(/,/g, "");

    const iso3 = navnTilIso3[landTekst] || navnTilIso3[landTekst.split(/[-–—,:]/)[0].trim()] || null;
    if (!iso3) continue;

    // Trekk ut første tall i Assets-kolonnen (f.eks. "2327-2499" -> 2327, eller "2013" -> 2013)
    const m = assetsTekst.match(/(\d+(\.\d+)?)/);
    if (!m) continue;

    const aumMrd = Number(m[1]);
    if (aumMrd > 0) {
      perLandMrdUsd[iso3] = aumMrd;
    }
  }

  console.log(`  -> Fant statlige formuesfond for ${Object.keys(perLandMrdUsd).length} land.`);
  if (perLandMrdUsd["NOR"]) console.log(`  -> Norge (NOR): ${perLandMrdUsd["NOR"]} mrd. USD`);
  if (perLandMrdUsd["SWE"]) console.log(`  -> Sverige (SWE): ${perLandMrdUsd["SWE"]} mrd. USD`);

  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));
  for (const fil of filer) {
    const iso3 = fil.replace(".json", "");
    const sti = path.join(LAND_MAPPE, fil);
    const data = JSON.parse(await fs.readFile(sti, "utf8"));

    if (data.primaer?.["10_svf"]) {
      for (const aar of Object.keys(data.primaer["10_svf"].aar)) {
        data.primaer["10_svf"].aar[aar] = null;
      }

      if (perLandMrdUsd[iso3] !== undefined) {
        const verdiUsd = Math.round(perLandMrdUsd[iso3] * 1e9);
        data.primaer["10_svf"].kilde = "Global SWF / SWFI";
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
