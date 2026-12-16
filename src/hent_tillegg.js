// src/hent_tillegg.js
// Kolonne-henting direkte fra BIS SDMX API (gjeld) og IMF IFS via DBnomics (gullreserver)

import fs from "node:fs/promises";
import path from "node:path";
import { vent, flettVerdier } from "./verktoy.js";

const DATA_MAPPE = path.resolve("data");
const LAND_MAPPE = path.join(DATA_MAPPE, "land");

async function hentIso2TilIso3Kart() {
  const fil = path.join(DATA_MAPPE, "countries.json");
  const liste = JSON.parse(await fs.readFile(fil, "utf8"));
  const kart = {};
  for (const land of liste) {
    if (land.iso2 && land.iso3) {
      kart[land.iso2.toUpperCase()] = land.iso3.toUpperCase();
    }
  }
  return kart;
}

async function hentBisGjeld(sektorKode, iso2TilIso3) {
  const maske = `Q..${sektorKode}.A.M.770.A`;
  const url = ["https:", "", "stats.bis.org", "api", "v1", "data", "WS_TC", maske].join("/") + "?startPeriod=1960&format=sdmx-json";

  const svar = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) vm53-data/1.0",
      "Accept": "application/json"
    }
  });

  if (!svar.ok) {
    console.warn(`  Advarsel: BIS HTTP ${svar.status} for sektor ${sektorKode}`);
    return {};
  }

  const json = await svar.json();
  // SDMX-JSON pakker data inn under json.data eller direkte på rot
  const rot = json?.data ? json.data : json;
  const dataSet = rot?.dataSets?.[0];
  const strukturer = rot?.structure?.dimensions?.series || json?.structure?.dimensions?.series || [];
  const obsDim = rot?.structure?.dimensions?.observation?.[0]?.values || json?.structure?.dimensions?.observation?.[0]?.values || [];

  if (!dataSet || !dataSet.series) return {};

  const landDimIdx = strukturer.findIndex((d) => d.id === "BORROWERS_CTY");
  const landVerdier = landDimIdx >= 0 ? strukturer[landDimIdx].values : [];

  const samlet = {};

  for (const [serieNokkel, serieObj] of Object.entries(dataSet.series)) {
    const deler = serieNokkel.split(":");
    const landIdx = Number(deler[landDimIdx]);
    const iso2 = (landVerdier[landIdx]?.id || "").toUpperCase();
    const iso3 = iso2TilIso3[iso2];
    if (!iso3) continue;

    if (!samlet[iso3]) samlet[iso3] = {};
    const obs = serieObj.observations || {};

    for (const [obsIdxStr, valArr] of Object.entries(obs)) {
      const periode = obsDim[Number(obsIdxStr)]?.id || "";
      if (!periode.endsWith("-Q4")) continue;
      const aar = periode.slice(0, 4);
      const val = Array.isArray(valArr) ? valArr[0] : valArr;
      samlet[iso3][aar] = val;
    }
  }

  return samlet;
}

async function hentImfGull(iso2TilIso3) {
  const apiBase = ["https:", "", "api.db.nomics.world", "v22", "series", "IMF", "IFS"].join("/");
  const samlet = {};
  let offset = 0;
  const limit = 1000;
  let total = 1;

  while (offset < total) {
    const dimensjoner = encodeURIComponent(JSON.stringify({
      FREQ: ["A"],
      INDICATOR: ["RAFAGOLDV_OZT"]
    }));

    const url = `${apiBase}?dimensions=${dimensjoner}&observations=1&limit=${limit}&offset=${offset}`;
    const svar = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) vm53-data/1.0",
        "Accept": "application/json"
      }
    });
    if (!svar.ok) {
      console.warn(`  Advarsel: IMF IFS HTTP ${svar.status}`);
      break;
    }

    const json = await svar.json();
    const serier = json?.series?.docs || [];
    total = json?.series?.num_found || 0;
    if (serier.length === 0) break;

    for (const serie of serier) {
      const dims = serie.dimensions || {};
      const ref = (dims.REF_AREA || "").toUpperCase();
      const iso3 = ref.length === 3 ? ref : iso2TilIso3[ref];
      if (!iso3) continue;

      const perioder = serie.period || [];
      const verdier = serie.value || [];
      if (!samlet[iso3]) samlet[iso3] = {};

      for (let i = 0; i < perioder.length; i++) {
        const aar = String(perioder[i]).slice(0, 4);
        const val = verdier[i];
        samlet[iso3][aar] = val === "NA" ? null : val;
      }
    }

    offset += serier.length;
    if (offset < total) await vent(1200);
  }

  return samlet;
}

export async function kjorTillegg(modus = "oppdater") {
  console.log(`Starter tilleggshenting fra BIS og IMF IFS (modus: ${modus})...`);
  const iso2TilIso3 = await hentIso2TilIso3Kart();

  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));
  const landData = {};
  for (const fil of filer) {
    const iso3 = fil.replace(".json", "");
    landData[iso3] = JSON.parse(await fs.readFile(path.join(LAND_MAPPE, fil), "utf8"));
  }

  console.log("Henter BIS 5_husholdningsgjeld (sektor H)...");
  const bisH = await hentBisGjeld("H", iso2TilIso3);
  console.log(`  -> Mottok BIS husholdningsgjeld for ${Object.keys(bisH).length} land.`);
  for (const [iso3, aarVerdier] of Object.entries(bisH)) {
    if (landData[iso3]?.primaer["5_husholdningsgjeld"]) {
      landData[iso3].primaer["5_husholdningsgjeld"].aar = flettVerdier(
        landData[iso3].primaer["5_husholdningsgjeld"].aar,
        aarVerdier,
        modus
      );
    }
  }
  await vent(1200);

  console.log("Henter BIS 6_offentlig_gjeld (sektor G)...");
  const bisG = await hentBisGjeld("G", iso2TilIso3);
  console.log(`  -> Mottok BIS offentlig gjeld for ${Object.keys(bisG).length} land.`);
  for (const [iso3, aarVerdier] of Object.entries(bisG)) {
    if (landData[iso3]?.primaer["6_offentlig_gjeld"]) {
      landData[iso3].primaer["6_offentlig_gjeld"].aar = flettVerdier(
        landData[iso3].primaer["6_offentlig_gjeld"].aar,
        aarVerdier,
        modus
      );
    }
  }
  await vent(1200);

  console.log("Henter IMF IFS fysiske gullreserver (RAFAGOLDV_OZT)...");
  const gullData = await hentImfGull(iso2TilIso3);
  console.log(`  -> Mottok gullvolum for ${Object.keys(gullData).length} land.`);
  for (const [iso3, aarVerdier] of Object.entries(gullData)) {
    if (landData[iso3]?.primaer["8b_gullreserver_tonn"]) {
      landData[iso3].primaer["8b_gullreserver_tonn"].enhet = "Millioner Fine Troy Ounces (IMF IFS rådata)";
      landData[iso3].primaer["8b_gullreserver_tonn"].aar = flettVerdier(
        landData[iso3].primaer["8b_gullreserver_tonn"].aar,
        aarVerdier,
        modus
      );
    }
  }

  for (const [iso3, data] of Object.entries(landData)) {
    await fs.writeFile(path.join(LAND_MAPPE, `${iso3}.json`), JSON.stringify(data), "utf8");
  }

  console.log("Tilleggshenting ferdig!");
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const modus = process.argv.includes("--full") ? "full" : "oppdater";
  kjorTillegg(modus).catch((err) => {
    console.error("Feil:", err.message);
    process.exit(1);
  });
}
