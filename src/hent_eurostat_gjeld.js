// src/hent_eurostat_gjeld.js
// Henter ekte, målt bruttogjeld (% av BNP) for 6 (S13), 6a (S1311) og 6b (S1312/S1313) fra Eurostat (gov_10dd_ggd) og OECD

import fs from "node:fs/promises";
import path from "node:path";
import { vent, flettVerdier, rensTall } from "./verktoy.js";

const DATA_MAPPE = path.resolve("data");
const LAND_MAPPE = path.join(DATA_MAPPE, "land");
const HEADERS = { "User-Agent": "Mozilla/5.0 vm53-data/1.0", "Accept": "application/json" };

// Eurostat bruker UK og EL i stedet for GB og GR
const EUROSTAT_ISO2_ALIAS = { UK: "GBR", EL: "GRC" };

async function hentIso2TilIso3Kart() {
  const liste = JSON.parse(await fs.readFile(path.join(DATA_MAPPE, "countries.json"), "utf8"));
  const kart = { ...EUROSTAT_ISO2_ALIAS };
  for (const land of liste) {
    if (land.iso2 && land.iso3) {
      kart[land.iso2.toUpperCase()] = land.iso3.toUpperCase();
    }
  }
  return kart;
}

// Dekoder JSON-stat 2.0 svar fra Eurostat API
function lesEurostatJsonStat(json, iso2TilIso3) {
  const ids = json?.id || [];
  const sizes = json?.size || [];
  const dims = json?.dimension || {};
  const values = json?.value || {};

  const sectorIdxPos = ids.indexOf("sector");
  const geoIdxPos = ids.indexOf("geo");
  const timeIdxPos = ids.indexOf("time");

  if (sectorIdxPos < 0 || geoIdxPos < 0 || timeIdxPos < 0) return {};

  // Lag omvendte indekskart (posisjon -> kode)
  const lagKodeListe = (dimId) => {
    const idxObj = dims[dimId]?.category?.index || {};
    const arr = [];
    for (const [kode, pos] of Object.entries(idxObj)) {
      arr[pos] = kode;
    }
    return arr;
  };

  const sectorKoder = lagKodeListe("sector");
  const geoKoder = lagKodeListe("geo");
  const timeKoder = lagKodeListe("time");

  // Beregn steglengder (strides) for flat indeks
  const strides = new Array(sizes.length).fill(1);
  for (let i = sizes.length - 2; i >= 0; i--) {
    strides[i] = strides[i + 1] * sizes[i + 1];
  }

  // resultat: { [iso3]: { S13: { [aar]: tall }, S1311: {...}, S1312: {...}, S1313: {...} } }
  const resultat = {};

  for (const [flatIdxStr, raaVerdi] of Object.entries(values)) {
    const val = rensTall(raaVerdi);
    if (val === null) continue;

    let rem = Number(flatIdxStr);
    const coords = new Array(sizes.length);
    for (let i = 0; i < sizes.length; i++) {
      coords[i] = Math.floor(rem / strides[i]);
      rem %= strides[i];
    }

    const sektor = sectorKoder[coords[sectorIdxPos]];
    const geo = (geoKoder[coords[geoIdxPos]] || "").toUpperCase();
    const aar = String(timeKoder[coords[timeIdxPos]] || "").slice(0, 4);
    const iso3 = iso2TilIso3[geo];

    if (!iso3 || !sektor || !aar) continue;
    if (!resultat[iso3]) resultat[iso3] = {};
    if (!resultat[iso3][sektor]) resultat[iso3][sektor] = {};
    resultat[iso3][sektor][aar] = val;
  }

  return resultat;
}

// 1. Eurostat gov_10dd_ggd (GD = Government consolidated gross debt, % av BNP)
async function hentEurostatGjeld(iso2TilIso3) {
  const base = ["https:", "", "ec.europa.eu", "eurostat", "api", "dissemination", "statistics", "1.0", "data", "gov_10dd_ggd"].join("/");
  const url = `${base}?format=JSON&lang=EN&na_item=GD&unit=PC_GDP&sector=S13&sector=S1311&sector=S1312&sector=S1313`;

  const svar = await fetch(url, { headers: HEADERS });
  if (!svar.ok) {
    console.warn(`  Advarsel: Eurostat HTTP ${svar.status}`);
    return {};
  }

  const json = await svar.json();
  return lesEurostatJsonStat(json, iso2TilIso3);
}

// 2. OECD General Government Gross Debt (S13) for ikke-europeiske OECD-land via DBnomics
async function hentOecdBruttoGjeld() {
  const apiBase = ["https:", "", "api.db.nomics.world", "v22", "series", "OECD", "DSD_NAAG@DF_NAAG_VI"].join("/");
  const dims = encodeURIComponent(JSON.stringify({ MEASURE: ["GD"], UNIT_MEASURE: ["PT_B1GQ"] }));
  const url = `${apiBase}?dimensions=${dims}&observations=1&limit=1000`;

  const svar = await fetch(url, { headers: HEADERS });
  if (!svar.ok) return {};

  const json = await svar.json();
  const samlet = {};
  for (const s of json?.series?.docs || []) {
    const iso3 = (s.dimensions?.REF_AREA || "").toUpperCase();
    if (iso3.length !== 3) continue;
    if (!samlet[iso3]) samlet[iso3] = {};
    (s.period || []).forEach((p, i) => {
      const aar = String(p).slice(0, 4);
      const val = s.value?.[i];
      if (val !== "NA" && val !== null) samlet[iso3][aar] = val;
    });
  }
  return samlet;
}

export async function kjorEurostatGjeld(modus = "oppdater") {
  console.log(`Henter ekte bruttogjeld (6, 6a, 6b) fra Eurostat & OECD (modus: ${modus})...`);
  const iso2TilIso3 = await hentIso2TilIso3Kart();

  const euroData = await hentEurostatGjeld(iso2TilIso3);
  const euroLand = Object.keys(euroData);
  console.log(`  -> Mottok Eurostat bruttogjeld (S13/S1311/S1312/S1313) for ${euroLand.length} land.`);
  await vent(1200);

  const oecdS13 = await hentOecdBruttoGjeld();
  console.log(`  -> Mottok OECD bruttogjeld (S13) for ${Object.keys(oecdS13).length} land.`);

  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));

  for (const fil of filer) {
    const iso3 = fil.replace(".json", "");
    const sti = path.join(LAND_MAPPE, fil);
    const data = JSON.parse(await fs.readFile(sti, "utf8"));
    if (!data.primaer) continue;

    let endret = false;

    // A. Eurostat-land (har eksakt tredeling S13, S1311 og S1312/S1313)
    if (euroData[iso3]) {
      const s13 = euroData[iso3]["S13"] || {};
      const s1311 = euroData[iso3]["S1311"] || {};
      const s1312 = euroData[iso3]["S1312"] || {};
      const s1313 = euroData[iso3]["S1313"] || {};

      // 6b: S1312 (delstat) + S1313 (kommune) der begge finnes, ellers S1313 (f.eks. NOR og SWE)
      const subAar = {};
      const alleAarKeys = new Set([...Object.keys(s1312), ...Object.keys(s1313)]);
      for (const aar of alleAarKeys) {
        const v12 = rensTall(s1312[aar]);
        const v13 = rensTall(s1313[aar]);
        if (v12 !== null && v13 !== null) {
          subAar[aar] = Math.round((v12 + v13) * 100) / 100;
        } else if (v13 !== null) {
          subAar[aar] = v13;
        } else if (v12 !== null) {
          subAar[aar] = v12;
        }
      }

      if (Object.keys(s13).length > 0 && data.primaer["6_offentlig_gjeld"]) {
        data.primaer["6_offentlig_gjeld"].kilde = "Eurostat (gov_10dd_ggd S13)";
        data.primaer["6_offentlig_gjeld"].url = "https://europa.eu";
        data.primaer["6_offentlig_gjeld"].enhet = "% av BNP";
        data.primaer["6_offentlig_gjeld"].status = "faktisk";
        data.primaer["6_offentlig_gjeld"].aar = flettVerdier(data.primaer["6_offentlig_gjeld"].aar, s13, modus);
        endret = true;
      }

      if (Object.keys(s1311).length > 0 && data.primaer["6a_sentralstatsgjeld"]) {
        data.primaer["6a_sentralstatsgjeld"].kilde = "Eurostat (gov_10dd_ggd S1311)";
        data.primaer["6a_sentralstatsgjeld"].url = "https://europa.eu";
        data.primaer["6a_sentralstatsgjeld"].enhet = "% av BNP";
        data.primaer["6a_sentralstatsgjeld"].status = "faktisk";
        data.primaer["6a_sentralstatsgjeld"].aar = flettVerdier(data.primaer["6a_sentralstatsgjeld"].aar, s1311, modus);
        endret = true;
      }

      if (Object.keys(subAar).length > 0 && data.primaer["6b_subnasjonal_gjeld"]) {
        data.primaer["6b_subnasjonal_gjeld"].kilde = "Eurostat (gov_10dd_ggd S1312/S1313)";
        data.primaer["6b_subnasjonal_gjeld"].url = "https://europa.eu";
        data.primaer["6b_subnasjonal_gjeld"].enhet = "% av BNP";
        data.primaer["6b_subnasjonal_gjeld"].status = "faktisk";
        data.primaer["6b_subnasjonal_gjeld"].aar = flettVerdier(data.primaer["6b_subnasjonal_gjeld"].aar, subAar, modus);
        endret = true;
      }
    }
    // B. Ikke-europeiske OECD-land (USA, JPN, CAN, AUS osv.) for Post 6 S13
    else if (oecdS13[iso3] && Object.keys(oecdS13[iso3]).length > 0 && data.primaer["6_offentlig_gjeld"]) {
      data.primaer["6_offentlig_gjeld"].kilde = "OECD (S13 Gross Debt)";
      data.primaer["6_offentlig_gjeld"].url = "https://oecd.org";
      data.primaer["6_offentlig_gjeld"].enhet = "% av BNP";
      data.primaer["6_offentlig_gjeld"].status = "faktisk";
      data.primaer["6_offentlig_gjeld"].aar = flettVerdier(data.primaer["6_offentlig_gjeld"].aar, oecdS13[iso3], modus);
      endret = true;
    }

    if (endret) {
      await fs.writeFile(sti, JSON.stringify(data), "utf8");
    }
  }

  console.log("Ferdig med Eurostat & OECD bruttogjeld!");
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const modus = process.argv.includes("--full") ? "full" : "oppdater";
  kjorEurostatGjeld(modus).catch((e) => {
    console.error("Feil:", e.message);
    process.exit(1);
  });
}
