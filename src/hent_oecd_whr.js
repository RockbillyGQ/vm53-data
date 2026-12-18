// src/hent_oecd_whr.js
// Henter manglende rene primærkilder: OECD (skatt T1-T6 + subnasjonal gjeld), WHR (livskvalitet), WB (sparerate + Pink Sheet energipris)

import fs from "node:fs/promises";
import path from "node:path";
import { vent, hentAarstall, flettVerdier, rensTall } from "./verktoy.js";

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

async function hentWbSparerate(modus) {
  const { innevaerendeAar, aapneAar } = hentAarstall();
  const dato = modus === "full" ? `1960:${innevaerendeAar}` : `${aapneAar[0]}:${innevaerendeAar}`;
  const url = ["https:", "", "api.worldbank.org", "v2", "country", "all", "indicator", "NY.GNS.ICTR.GN.ZS"].join("/") + `?format=json&per_page=10000&date=${dato}`;
  const svar = await fetch(url, { headers: HEADERS });
  if (!svar.ok) return {};
  const json = await svar.json();
  const samlet = {};
  for (const rad of json?.[1] || []) {
    const iso3 = rad.countryiso3code;
    if (iso3?.length === 3 && rad.date) {
      if (!samlet[iso3]) samlet[iso3] = {};
      samlet[iso3][rad.date] = rad.value;
    }
  }
  return samlet;
}

async function hentEnergipris() {
  const apiBase = ["https:", "", "api.db.nomics.world", "v22", "series", "WB", "commodity_prices"].join("/");
  const dims = encodeURIComponent(JSON.stringify({ FREQUENCY: ["M"], COMMODITY: ["IENERGY"] }));
  const svar = await fetch(`${apiBase}?dimensions=${dims}&observations=1&limit=5`, { headers: HEADERS });
  if (!svar.ok) return {};
  const serie = (await svar.json())?.series?.docs?.[0];
  const mnd = {};
  (serie?.period || []).forEach((p, i) => {
    const aar = String(p).slice(0, 4);
    const val = Number(serie.value?.[i]);
    if (Number.isFinite(val)) (mnd[aar] ??= []).push(val);
  });
  const perAar = {};
  for (const [aar, liste] of Object.entries(mnd)) {
    if (liste.length === 12) perAar[aar] = Math.round((liste.reduce((a, b) => a + b, 0) / 12) * 100) / 100;
  }
  return perAar;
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

  console.log("Henter OECD 6b_subnasjonal_gjeld...");
  const sub = await hentDbnomicsSerie("OECD", "DSD_DASHBOARD@DEBT", { SECTOR: ["S1312_S1313"], UNIT_MEASURE: ["PT_B1GQ"], FREQ: ["A"] });
  for (const [iso3, aar] of Object.entries(sub)) {
    if (landData[iso3]?.primaer["6b_subnasjonal_gjeld"]) landData[iso3].primaer["6b_subnasjonal_gjeld"].aar = flettVerdier(landData[iso3].primaer["6b_subnasjonal_gjeld"].aar, aar, modus);
  }
  await vent(1200);

  console.log("Henter WHR 12_livskvalitet...");
  const whr = await hentLivskvalitet();
  for (const [iso3, aar] of Object.entries(whr)) {
    if (landData[iso3]?.primaer["12_livskvalitet"]) landData[iso3].primaer["12_livskvalitet"].aar = flettVerdier(landData[iso3].primaer["12_livskvalitet"].aar, aar, modus);
  }
  await vent(1200);

  console.log("Henter WB 15_sparerate...");
  const spare = await hentWbSparerate(modus);
  for (const [iso3, aar] of Object.entries(spare)) {
    if (landData[iso3]?.primaer["15_sparerate"]) landData[iso3].primaer["15_sparerate"].aar = flettVerdier(landData[iso3].primaer["15_sparerate"].aar, aar, modus);
  }
  await vent(1200);

  console.log("Henter WB Pink Sheet 16_energipris...");
  const energi = await hentEnergipris();
  for (const data of Object.values(landData)) {
    if (data.primaer["16_energipris"]) data.primaer["16_energipris"].aar = flettVerdier(data.primaer["16_energipris"].aar, energi, modus);
  }

  for (const [iso3, data] of Object.entries(landData)) {
    await fs.writeFile(path.join(LAND_MAPPE, `${iso3}.json`), JSON.stringify(data), "utf8");
  }
  console.log("Ferdig med OECD, WHR, sparerate og energipris!");
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const modus = process.argv.includes("--full") ? "full" : "oppdater";
  kjorOecdWhr(modus).catch((e) => { console.error(e.message); process.exit(1); });
}
