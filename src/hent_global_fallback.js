// src/hent_global_fallback.js
// Utvider imf-seksjonen (Global Fallback) for alle 217 land uten å røre primaer

import fs from "node:fs/promises";
import path from "node:path";
import { vent, hentAarstall, flettVerdier, lagTomTidslinje } from "./verktoy.js";

const LAND_MAPPE = path.resolve("data", "land");
const HEADERS = { "User-Agent": "Mozilla/5.0 vm53-data/1.0", "Accept": "application/json" };

// 1. IMF DataMapper (HH_LS = Household debt % of GDP)
async function hentImfDataMapper(indikator) {
  const url = ["https:", "", "www.imf.org", "external", "datamapper", "api", "v1", indikator].join("/");
  const svar = await fetch(url, { headers: HEADERS });
  if (!svar.ok) return {};
  const json = await svar.json();
  return json?.values?.[indikator] || {};
}

// 2. World Bank kolonne-henting (for ren skatteprosent GC.TAX.TOTL.GD.ZS uten oljeinntekter)
async function hentWbKolonne(kode, modus) {
  const { innevaerendeAar, aapneAar } = hentAarstall();
  const dato = modus === "full" ? `1960:${innevaerendeAar}` : `${aapneAar[0]}:${innevaerendeAar}`;
  const apiBase = ["https:", "", "api.worldbank.org", "v2", "country", "all", "indicator", kode].join("/");
  const samlet = {};
  let side = 1;
  let totalSider = 1;

  while (side <= totalSider) {
    const svar = await fetch(`${apiBase}?format=json&per_page=10000&date=${dato}&page=${side}`, { headers: HEADERS });
    if (!svar.ok) break;
    const json = await svar.json();
    if (!Array.isArray(json) || !Array.isArray(json[1])) break;
    totalSider = json[0].pages || 1;

    for (const rad of json[1]) {
      const iso3 = rad.countryiso3code;
      if (iso3?.length === 3 && rad.date) {
        if (!samlet[iso3]) samlet[iso3] = {};
        samlet[iso3][rad.date] = rad.value;
      }
    }
    side++;
    if (side <= totalSider) await vent(1200);
  }
  return samlet;
}

// 3. IMF WEO (NGSD_NGDP = Gross national savings % of GDP) via DBnomics
async function hentImfWeoSparing() {
  const listUrl = ["https:", "", "api.db.nomics.world", "v22", "datasets", "IMF"].join("/") + "?limit=200";
  const listSvar = await fetch(listUrl, { headers: HEADERS });
  if (!listSvar.ok) return {};
  const docs = (await listSvar.json())?.datasets?.docs || [];
  const weo = docs.map((d) => d.code).filter((c) => /^WEO:\d{4}-\d{2}$/.test(c)).sort();
  if (weo.length === 0) return {};
  const nyesteWeo = weo[weo.length - 1];

  const apiBase = ["https:", "", "api.db.nomics.world", "v22", "series", "IMF", nyesteWeo].join("/");
  const samlet = {};
  let offset = 0;
  let total = 1;

  while (offset < total) {
    const dims = encodeURIComponent(JSON.stringify({ "weo-subject": ["NGSD_NGDP"] }));
    const svar = await fetch(`${apiBase}?dimensions=${dims}&observations=1&limit=1000&offset=${offset}`, { headers: HEADERS });
    if (!svar.ok) break;
    const json = await svar.json();
    const serier = json?.series?.docs || [];
    total = json?.series?.num_found || 0;
    if (serier.length === 0) break;

    for (const s of serier) {
      const iso3 = (s.dimensions?.["weo-country"] || s.series_code?.split(".")[0] || "").toUpperCase();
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

export async function kjorGlobalFallback(modus = "oppdater") {
  console.log(`Utvider Global Fallback (imf-seksjonen) for alle 217 land (modus: ${modus})...`);
  const { alleAar } = hentAarstall();

  console.log("Henter IMF GDD husholdningsgjeld (HH_LS)...");
  const hhGjeld = await hentImfDataMapper("HH_LS");
  console.log(`  -> Fant HH_LS for ${Object.keys(hhGjeld).length} land.`);
  await vent(1200);

  console.log("Henter World Bank skatteinntekter uten olje/ressursinntekter (GC.TAX.TOTL.GD.ZS)...");
  const wbSkatt = await hentWbKolonne("GC.TAX.TOTL.GD.ZS", modus);
  console.log(`  -> Fant ren skatteprosent for ${Object.keys(wbSkatt).length} land.`);
  await vent(1200);

  console.log("Henter IMF WEO bruttosparing (NGSD_NGDP)...");
  const imfSparing = await hentImfWeoSparing();
  console.log(`  -> Fant IMF bruttosparing for ${Object.keys(imfSparing).length} land.`);

  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));

  for (const fil of filer) {
    const iso3 = fil.replace(".json", "");
    const sti = path.join(LAND_MAPPE, fil);
    const data = JSON.parse(await fs.readFile(sti, "utf8"));
    if (!data.imf) continue;

    // 1. Husholdningsgjeld (imf["5_husholdningsgjeld"])
    if (!data.imf["5_husholdningsgjeld"]) {
      data.imf["5_husholdningsgjeld"] = {
        kode: "HH_LS",
        kilde: "IMF GDD",
        url: "https://imf.org",
        enhet: "% av BNP",
        status: "faktisk",
        aar: lagTomTidslinje(alleAar)
      };
    }
    if (hhGjeld[iso3]) {
      data.imf["5_husholdningsgjeld"].aar = flettVerdier(data.imf["5_husholdningsgjeld"].aar, hhGjeld[iso3], modus);
    }

    // 2. Skattetrykk uten olje/ressursinntekter (imf["3_tsa"] erstatter GGR_NGDP)
    if (data.imf["3_tsa"]) {
      data.imf["3_tsa"].kode = "GC.TAX.TOTL.GD.ZS";
      data.imf["3_tsa"].kilde = "World Bank (Skatt uten olje/ressurs)";
      data.imf["3_tsa"].url = "https://worldbank.org";
      data.imf["3_tsa"].enhet = "% av BNP";
      data.imf["3_tsa"].status = "faktisk";
      // Nullstill gammel GGR_NGDP-serie før fletting av ren skatteprosent
      for (const aar of Object.keys(data.imf["3_tsa"].aar)) {
        data.imf["3_tsa"].aar[aar] = null;
      }
      if (wbSkatt[iso3]) {
        data.imf["3_tsa"].aar = flettVerdier(data.imf["3_tsa"].aar, wbSkatt[iso3], "full");
      }
    }

    // 3. Bruttosparing (imf["15_sparerate"])
    if (!data.imf["15_sparerate"]) {
      data.imf["15_sparerate"] = {
        kode: "NGSD_NGDP",
        kilde: "IMF WEO (DBnomics)",
        url: "https://nomics.world",
        enhet: "% av BNP",
        status: "faktisk",
        aar: lagTomTidslinje(alleAar)
      };
    }
    if (imfSparing[iso3]) {
      data.imf["15_sparerate"].aar = flettVerdier(data.imf["15_sparerate"].aar, imfSparing[iso3], modus);
    }

    await fs.writeFile(sti, JSON.stringify(data), "utf8");
  }

  console.log("Ferdig med Global Fallback (imf-seksjonen)!");
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const modus = process.argv.includes("--full") ? "full" : "oppdater";
  kjorGlobalFallback(modus).catch((e) => {
    console.error("Feil:", e.message);
    process.exit(1);
  });
}
