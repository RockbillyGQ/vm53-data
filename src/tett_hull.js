// src/tett_hull.js
// Tetter de tre siste primærhullene: 6b_subnasjonal_gjeld, 15_sparerate og 16_energipris

import fs from "node:fs/promises";
import path from "node:path";
import { vent, hentAarstall, flettVerdier } from "./verktoy.js";

const LAND_MAPPE = path.resolve("data", "land");
const HEADERS = { "User-Agent": "Mozilla/5.0 vm53-data/1.0", "Accept": "application/json" };

async function hentSparerate(modus) {
  const { innevaerendeAar, aapneAar } = hentAarstall();
  const dato = modus === "full" ? `1960:${innevaerendeAar}` : `${aapneAar[0]}:${innevaerendeAar}`;
  const url = ["https:", "", "api.worldbank.org", "v2", "country", "all", "indicator", "NY.GNS.ICTR.ZS"].join("/") + `?format=json&per_page=10000&date=${dato}`;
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

async function hentSubnasjonalGjeld() {
  const apiBase = ["https:", "", "api.db.nomics.world", "v22", "series", "OECD", "DSD_DASHBOARD@DEBT"].join("/");
  const samlet = {};
  for (const sektor of ["S1313", "S13M"]) {
    const dims = encodeURIComponent(JSON.stringify({ SECTOR: [sektor], UNIT_MEASURE: ["PT_B1GQ"] }));
    const svar = await fetch(`${apiBase}?dimensions=${dims}&observations=1&limit=1000`, { headers: HEADERS });
    if (!svar.ok) continue;
    const json = await svar.json();
    for (const s of json?.series?.docs || []) {
      const iso3 = (s.dimensions?.REF_AREA || "").toUpperCase();
      if (iso3.length !== 3) continue;
      if (!samlet[iso3]) samlet[iso3] = {};
      (s.period || []).forEach((p, i) => {
        const aar = String(p).slice(0, 4);
        const val = s.value?.[i];
        if (val !== "NA" && val !== null && samlet[iso3][aar] === undefined) {
          samlet[iso3][aar] = val;
        }
      });
    }
    await vent(1200);
  }
  return samlet;
}

async function hentEnergipris() {
  const apiBase = ["https:", "", "api.db.nomics.world", "v22", "series", "WB", "commodity_prices"].join("/");
  const dims = encodeURIComponent(JSON.stringify({ indicator: ["IENERGY-1M"] }));
  const svar = await fetch(`${apiBase}?dimensions=${dims}&observations=1&limit=10`, { headers: HEADERS });
  if (!svar.ok) return {};
  const serie = (await svar.json())?.series?.docs?.[0];
  const mnd = {};
  (serie?.period || []).forEach((p, i) => {
    const val = Number(serie.value?.[i]);
    if (Number.isFinite(val)) (mnd[String(p).slice(0, 4)] ??= []).push(val);
  });
  const perAar = {};
  for (const [aar, liste] of Object.entries(mnd)) {
    if (liste.length === 12) {
      perAar[aar] = Math.round((liste.reduce((a, b) => a + b, 0) / 12) * 100) / 100;
    }
  }
  return perAar;
}

export async function kjorTettHull(modus = "oppdater") {
  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));
  const landData = {};
  for (const fil of filer) {
    landData[fil.replace(".json", "")] = JSON.parse(await fs.readFile(path.join(LAND_MAPPE, fil), "utf8"));
  }

  console.log("Henter 15_sparerate (World Bank NY.GNS.ICTR.ZS)...");
  const spare = await hentSparerate(modus);
  console.log(`  -> Fant sparerate for ${Object.keys(spare).length} land.`);
  for (const [iso3, aar] of Object.entries(spare)) {
    if (landData[iso3]?.primaer["15_sparerate"]) {
      landData[iso3].primaer["15_sparerate"].enhet = "% av BNP";
      landData[iso3].primaer["15_sparerate"].aar = flettVerdier(landData[iso3].primaer["15_sparerate"].aar, aar, modus);
    }
  }
  await vent(1200);

  console.log("Henter 6b_subnasjonal_gjeld (OECD)...");
  const sub = await hentSubnasjonalGjeld();
  console.log(`  -> Fant subnasjonal gjeld for ${Object.keys(sub).length} OECD-land.`);
  for (const [iso3, aar] of Object.entries(sub)) {
    if (landData[iso3]?.primaer["6b_subnasjonal_gjeld"]) {
      landData[iso3].primaer["6b_subnasjonal_gjeld"].aar = flettVerdier(landData[iso3].primaer["6b_subnasjonal_gjeld"].aar, aar, modus);
    }
  }
  await vent(1200);

  console.log("Henter 16_energipris (WB Pink Sheet IENERGY-1M)...");
  const energi = await hentEnergipris();
  console.log(`  -> Fant energiprisindeks for ${Object.keys(energi).length} år.`);
  for (const data of Object.values(landData)) {
    if (data.primaer["16_energipris"]) {
      data.primaer["16_energipris"].aar = flettVerdier(data.primaer["16_energipris"].aar, energi, modus);
    }
  }

  for (const [iso3, data] of Object.entries(landData)) {
    await fs.writeFile(path.join(LAND_MAPPE, `${iso3}.json`), JSON.stringify(data), "utf8");
  }
  console.log("Ferdig med tett_hull.js!");
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const modus = process.argv.includes("--full") ? "full" : "oppdater";
  kjorTettHull(modus).catch((e) => { console.error(e.message); process.exit(1); });
}
