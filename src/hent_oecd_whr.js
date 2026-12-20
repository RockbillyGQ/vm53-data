// src/hent_oecd_whr.js
// Henter rene primærkilder: OECD (skatt T1-T6) og WHR (livskvalitet)

import fs from "node:fs/promises";
import path from "node:path";
import { vent, flettVerdier, rensTall } from "./verktoy.js";

const LAND_MAPPE = path.resolve("data", "land");
const HEADERS = { "User-Agent": "Mozilla/5.0 vm53-data/1.0", "Accept": "application/json" };

async function hentDbnomicsSerie(provider, dataset, dimsObj) {
  const apiBase = ["https:", "", "api.db.nomics.world", "v22", "series", provider, dataset].join("/");
  const samlet = {};
  let offset = 0;
  let total = 1;

  while (offset < total) {
    const dims = encodeURIComponent(JSON.stringify(dimsObj));
    const url = `${apiBase}?dimensions=${dims}&observations=1&limit=1000&offset=${offset}`;
    const svar = await fetch(url, { headers: HEADERS });
    if (!svar.ok) break;

    const json = await svar.json();
    const serier = json?.series?.docs || [];
    total = json?.series?.num_found || 0;
    if (serier.length === 0) break;

    for (const s of serier) {
      const iso3 = (s.dimensions?.REF_AREA || "").toUpperCase();
      if (iso3.length !== 3) continue;
      if (!samlet[iso3]) samlet[iso3] = {};
      (s.period || []).forEach((p, i) => {
        const val = s.value?.[i];
        samlet[iso3][String(p).slice(0, 4)] = val === "NA" ? null : val;
      });
    }
    offset += serier.length;
    if (offset < total) await vent(1200);
  }
  return samlet;
}

async function hentLivskvalitet() {
  const url = ["https:", "", "ourworldindata.org", "grapher", "happiness-cantril-ladder.csv"].join("/") + "?v=1&csvType=full&useColumnShortNames=true";
  const svar = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 vm53-data/1.0" } });
  if (!svar.ok) return {};
  const linjer = (await svar.text()).trim().split(/\r?\n/).slice(1);
  const samlet = {};
  for (const linje of linjer) {
    const [ , code, year, score ] = linje.split(",");
    const iso3 = (code || "").trim().toUpperCase();
    const val = rensTall(score);
    if (iso3.length === 3 && year && val !== null) {
      if (!samlet[iso3]) samlet[iso3] = {};
      samlet[iso3][year.trim()] = Math.round(val * 100) / 100;
    }
  }
  return samlet;
}

export async function kjorOecdWhr(modus = "oppdater") {
  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));
  const landData = {};
  for (const fil of filer) {
    landData[fil.replace(".json", "")] = JSON.parse(await fs.readFile(path.join(LAND_MAPPE, fil), "utf8"));
  }

  const skattKoder = { "_T": "3_tsa", "T_1000": "3_tsa_T1", "T_2000": "3_tsa_T2", "T_3000": "3_tsa_T3", "T_4000": "3_tsa_T4", "T_5000": "3_tsa_T5", "T_6000": "3_tsa_T6" };
  for (const [kode, nokkel] of Object.entries(skattKoder)) {
    console.log(`Henter OECD ${nokkel}...`);
    const data = await hentDbnomicsSerie("OECD", "DSD_REV_COMP_OECD@DF_RSOECD", { SECTOR: ["S13"], STANDARD_REVENUE: [kode], UNIT_MEASURE: ["PT_B1GQ"], FREQ: ["A"] });
    for (const [iso3, aar] of Object.entries(data)) {
      if (landData[iso3]?.primaer[nokkel]) landData[iso3].primaer[nokkel].aar = flettVerdier(landData[iso3].primaer[nokkel].aar, aar, modus);
    }
    await vent(1200);
  }

  console.log("Henter WHR 12_livskvalitet...");
  const whr = await hentLivskvalitet();
  for (const [iso3, aar] of Object.entries(whr)) {
    if (landData[iso3]?.primaer["12_livskvalitet"]) landData[iso3].primaer["12_livskvalitet"].aar = flettVerdier(landData[iso3].primaer["12_livskvalitet"].aar, aar, modus);
  }

  for (const [iso3, data] of Object.entries(landData)) {
    await fs.writeFile(path.join(LAND_MAPPE, `${iso3}.json`), JSON.stringify(data), "utf8");
  }
  console.log("Ferdig med OECD og WHR!");
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const modus = process.argv.includes("--full") ? "full" : "oppdater";
  kjorOecdWhr(modus).catch((e) => { console.error(e.message); process.exit(1); });
}
