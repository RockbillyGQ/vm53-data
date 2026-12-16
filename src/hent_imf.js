// src/hent_imf.js
// Kolonne-henting fra nyeste IMF WEO-utgave via DBnomics API (filtrerer bort fremtidsprognoser > innevaerendeAar)

import fs from "node:fs/promises";
import path from "node:path";
import { vent, flettVerdier } from "./verktoy.js";

const DATA_MAPPE = path.resolve("data");
const LAND_MAPPE = path.join(DATA_MAPPE, "land");

// De 8 IMF WEO-indikatorene fra spesifikasjonen
export const IMF_INDIKATORER = [
  { nokkel: "1_bnp", kode: "NGDPD" },
  { nokkel: "2_folketall", kode: "LP" },
  { nokkel: "3_tsa", kode: "GGR_NGDP" },
  { nokkel: "4_ppp", kode: "PPPGDP" },
  { nokkel: "6_offentlig_gjeld", kode: "GGXWDG_NGDP" },
  { nokkel: "7_budsjettbalanse", kode: "GGXCNL_NGDP" },
  { nokkel: "13_arbeidsledighet", kode: "LUR" },
  { nokkel: "18_driftsbalanse", kode: "BCA_NGDPD" }
];

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) vm53-data/1.0",
  "Accept": "application/json"
};

// Finner automatisk siste WEO-utgave hos DBnomics (f.eks. "WEO:2026-10")
async function finnNyesteWeoDataset() {
  const url = ["https:", "", "api.db.nomics.world", "v22", "datasets", "IMF"].join("/") + "?limit=200";
  const svar = await fetch(url, { headers: HEADERS });
  if (!svar.ok) {
    throw new Error(`Kunne ikke hente IMF-datasettliste fra DBnomics: HTTP ${svar.status}`);
  }
  const json = await svar.json();
  const docs = json?.datasets?.docs || [];
  const weoUtgaver = docs
    .map((d) => d.code)
    .filter((c) => /^WEO:\d{4}-\d{2}$/.test(c))
    .sort();

  if (weoUtgaver.length === 0) {
    throw new Error("Fant ingen WEO:YYYY-MM datasett hos DBnomics");
  }
  return weoUtgaver[weoUtgaver.length - 1];
}

async function hentEnImfIndikator(datasetKode, kode) {
  const apiBase = ["https:", "", "api.db.nomics.world", "v22", "series", "IMF", datasetKode].join("/");
  const samlet = {}; // { [iso3]: { [aar]: verdi } }
  let offset = 0;
  const limit = 1000;
  let total = 1;

  while (offset < total) {
    const dimensjoner = encodeURIComponent(JSON.stringify({ "weo-subject": [kode] }));
    const url = `${apiBase}?dimensions=${dimensjoner}&observations=1&limit=${limit}&offset=${offset}`;

    const svar = await fetch(url, { headers: HEADERS });
    if (!svar.ok) {
      console.warn(`  Advarsel: HTTP ${svar.status} fra DBnomics for ${kode} (offset ${offset})`);
      break;
    }

    const tekst = await svar.text();
    if (tekst.trim().startsWith("<")) {
      console.warn(`  Advarsel: Fikk HTML fra DBnomics for ${kode}`);
      break;
    }

    const json = JSON.parse(tekst);
    const serier = json?.series?.docs || [];
    total = json?.series?.num_found || 0;

    if (serier.length === 0) break;

    for (const serie of serier) {
      const dims = serie.dimensions || {};
      const iso3 = (
        dims["weo-country"] ||
        dims.REF_AREA ||
        dims.country ||
        (serie.series_code ? serie.series_code.split(".")[0] : "")
      ).toUpperCase();

      if (!iso3 || iso3.length !== 3) continue;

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
    if (offset < total) {
      await vent(1200);
    }
  }

  return samlet;
}

export async function kjorImf(modus = "oppdater") {
  const datasetKode = await finnNyesteWeoDataset();
  console.log(`Starter IMF WEO-henting fra ${datasetKode} (modus: ${modus})...`);

  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));
  const landData = {};
  for (const fil of filer) {
    const iso3 = fil.replace(".json", "");
    const innhold = await fs.readFile(path.join(LAND_MAPPE, fil), "utf8");
    landData[iso3] = JSON.parse(innhold);
  }

  for (const ind of IMF_INDIKATORER) {
    console.log(`Henter IMF ${ind.nokkel} (${ind.kode})...`);
    const verdierPerLand = await hentEnImfIndikator(datasetKode, ind.kode);
    const antallLand = Object.keys(verdierPerLand).length;
    console.log(`  -> Mottok tall for ${antallLand} land.`);

    for (const [iso3, aarVerdier] of Object.entries(verdierPerLand)) {
      if (!landData[iso3] || !landData[iso3].imf[ind.nokkel]) continue;
      landData[iso3].imf[ind.nokkel].aar = flettVerdier(
        landData[iso3].imf[ind.nokkel].aar,
        aarVerdier,
        modus
      );
    }

    await vent(1200);
  }

  for (const [iso3, data] of Object.entries(landData)) {
    await fs.writeFile(path.join(LAND_MAPPE, `${iso3}.json`), JSON.stringify(data), "utf8");
  }

  console.log(`IMF WEO ferdig! Oppdaterte ${filer.length} landfiler.`);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const modus = process.argv.includes("--full") ? "full" : "oppdater";
  kjorImf(modus).catch((err) => {
    console.error("Feil:", err.message);
    process.exit(1);
  });
}
