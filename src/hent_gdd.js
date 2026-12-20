// src/hent_gdd.js
// Henter IMF Global Debt Database (GG_DEBT_GDP og CG_DEBT_GDP) til imf-fallback og merker beregnet restpost 6b eksplisitt

import fs from "node:fs/promises";
import path from "node:path";
import { vent, hentAarstall, flettVerdier, lagTomTidslinje, rensTall } from "./verktoy.js";

const LAND_MAPPE = path.resolve("data", "land");
const HEADERS = { "User-Agent": "Mozilla/5.0 vm53-data/1.0", "Accept": "application/json" };

async function hentImfDataMapper(indikator) {
  const url = ["https:", "", "www.imf.org", "external", "datamapper", "api", "v1", indikator].join("/");
  const svar = await fetch(url, { headers: HEADERS });
  if (!svar.ok) throw new Error(`IMF DataMapper HTTP ${svar.status} for ${indikator}`);
  const json = await svar.json();
  return json?.values?.[indikator] || {};
}

export async function kjorImfGdd(modus = "oppdater") {
  console.log(`Henter IMF Global Debt Database med status-merking (modus: ${modus})...`);
  const { alleAar } = hentAarstall();

  const ggPerLand = await hentImfDataMapper("GG_DEBT_GDP");
  await vent(1200);
  const cgPerLand = await hentImfDataMapper("CG_DEBT_GDP");

  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));
  let oppdatertAntall = 0;

  for (const fil of filer) {
    const iso3 = fil.replace(".json", "");
    const sti = path.join(LAND_MAPPE, fil);
    const data = JSON.parse(await fs.readFile(sti, "utf8"));
    if (!data.imf) continue;

    // Merk alle primær-indikatorer og vanlige IMF-indikatorer som "faktisk"
    for (const ind of Object.values(data.primaer || {})) {
      ind.status = "faktisk";
    }
    for (const [nokkel, ind] of Object.entries(data.imf || {})) {
      if (nokkel !== "6b_subnasjonal_gjeld") ind.status = "faktisk";
    }

    const ggRa = ggPerLand[iso3] || {};
    const cgRa = cgPerLand[iso3] || {};

    if (!data.imf["6a_sentralstatsgjeld"]) {
      data.imf["6a_sentralstatsgjeld"] = {
        kode: "CG_DEBT_GDP",
        kilde: "IMF GDD",
        url: "https://imf.org",
        enhet: "% av BNP",
        status: "faktisk",
        aar: lagTomTidslinje(alleAar)
      };
    } else {
      data.imf["6a_sentralstatsgjeld"].status = "faktisk";
    }

    if (!data.imf["6b_subnasjonal_gjeld"]) {
      data.imf["6b_subnasjonal_gjeld"] = {
        kode: "GG_DEBT_GDP - CG_DEBT_GDP",
        kilde: "IMF GDD (restpost 6 - 6a)",
        url: "https://imf.org",
        enhet: "% av BNP",
        status: "beregnet_restpost",
        aar: lagTomTidslinje(alleAar)
      };
    } else {
      data.imf["6b_subnasjonal_gjeld"].status = "beregnet_restpost";
      delete data.imf["6b_subnasjonal_gjeld"].type;
    }

    if (Object.keys(ggRa).length > 0 || Object.keys(cgRa).length > 0) {
      data.imf["6a_sentralstatsgjeld"].aar = flettVerdier(data.imf["6a_sentralstatsgjeld"].aar, cgRa, modus);

      const restpostAar = {};
      for (const aar of alleAar) {
        const gg = rensTall(ggRa[aar]);
        const cg = rensTall(cgRa[aar]);
        if (gg !== null && cg !== null && gg >= cg) {
          restpostAar[aar] = Math.round((gg - cg) * 100) / 100;
        } else {
          restpostAar[aar] = null;
        }
      }
      data.imf["6b_subnasjonal_gjeld"].aar = flettVerdier(data.imf["6b_subnasjonal_gjeld"].aar, restpostAar, modus);
      oppdatertAntall++;
    }

    await fs.writeFile(sti, JSON.stringify(data), "utf8");
  }

  console.log(`Ferdig! Status-merking og IMF GDD oppdatert for ${oppdatertAntall} land.`);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const modus = process.argv.includes("--full") ? "full" : "oppdater";
  kjorImfGdd(modus).catch((e) => {
    console.error("Feil:", e.message);
    process.exit(1);
  });
}
