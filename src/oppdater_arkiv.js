// src/oppdater_arkiv.js
// Hovedmotor for VM 5.3 fjernarkiv: styrer fullt bygg, rullerende vedlikehold og årsskifte (28. des)

import fs from "node:fs/promises";
import path from "node:path";
import { hentAarstall } from "./verktoy.js";
import { kjorWorldBank } from "./hent_wb.js";
import { kjorImf } from "./hent_imf.js";
import { kjorImfGdd } from "./hent_gdd.js";
import { kjorGlobalFallback } from "./hent_global_fallback.js";
import { kjorTillegg } from "./hent_tillegg.js";
import { kjorEurostatGjeld } from "./hent_eurostat_gjeld.js";
import { kjorOecdWhr } from "./hent_oecd_whr.js";
import { kjorTettHull } from "./tett_hull.js";
import { kjorSwf } from "./hent_swf.js";
import { kjorWorld } from "./hent_world.js";

const DATA_MAPPE = path.resolve("data");
const LAND_MAPPE = path.join(DATA_MAPPE, "land");
const KVITTERING_FIL = path.join(DATA_MAPPE, "sist_oppdatert.json");

async function klargjorNesteAar() {
  const { innevaerendeAar } = hentAarstall();
  const nesteAar = String(innevaerendeAar + 1);
  console.log(`Klargjør nytt år (${nesteAar}: null) i alle landfiler og WORLD.json...`);

  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));
  for (const fil of filer) {
    const sti = path.join(LAND_MAPPE, fil);
    const data = JSON.parse(await fs.readFile(sti, "utf8"));

    for (const ind of Object.values(data.primaer || {})) {
      if (ind.aar && !(nesteAar in ind.aar)) ind.aar[nesteAar] = null;
    }
    for (const ind of Object.values(data.imf || {})) {
      if (ind.aar && !(nesteAar in ind.aar)) ind.aar[nesteAar] = null;
    }

    await fs.writeFile(sti, JSON.stringify(data), "utf8");
  }

  const worldSti = path.join(DATA_MAPPE, "WORLD.json");
  const worldData = JSON.parse(await fs.readFile(worldSti, "utf8"));
  for (const ind of Object.values(worldData.globalt || {})) {
    if (ind.aar && !(nesteAar in ind.aar)) ind.aar[nesteAar] = null;
  }
  if (worldData.gull_spot_xau_usd?.aar && !(nesteAar in worldData.gull_spot_xau_usd.aar)) {
    worldData.gull_spot_xau_usd.aar[nesteAar] = null;
  }
  for (const landAar of Object.values(worldData.valuta_mot_usd?.land || {})) {
    if (!(nesteAar in landAar)) landAar[nesteAar] = null;
  }
  await fs.writeFile(worldSti, JSON.stringify(worldData, null, 2), "utf8");

  return nesteAar;
}

async function skrivKvittering(modus, status, detaljer = {}) {
  const { innevaerendeAar, laaseGrense, aapneAar } = hentAarstall();
  const filer = (await fs.readdir(LAND_MAPPE)).filter((f) => f.endsWith(".json"));

  const kvittering = {
    sist_oppdatert_utc: new Date().toISOString(),
    modus,
    status,
    innevaerende_aar: innevaerendeAar,
    laasegrense_til_og_med: laaseGrense,
    aapne_aar_vindu: aapneAar,
    antall_landfiler: filer.length,
    ...detaljer
  };

  await fs.writeFile(KVITTERING_FIL, JSON.stringify(kvittering, null, 2), "utf8");
  console.log("Kvittering lagret i data/sist_oppdatert.json");
}

async function main() {
  const argumenter = process.argv.slice(2);
  const modus = argumenter.includes("--nytt-aar")
    ? "nytt-aar"
    : argumenter.includes("--kun-world")
      ? "kun-world"
      : argumenter.includes("--full")
        ? "full"
        : "oppdater";

  console.log(`=== VM 5.3 Fjernarkiv kjøring startet (modus: ${modus}) ===`);

  if (modus === "nytt-aar") {
    const nesteAar = await klargjorNesteAar();
    await skrivKvittering(modus, "OK", { klargjort_aar: nesteAar });
    return;
  }

  if (modus === "kun-world") {
    await kjorWorld("oppdater");
    await skrivKvittering(modus, "OK", { beskrivelse: "Oppdatert WORLD.json (gull og valuta)" });
    return;
  }

  await kjorWorldBank(modus);
  await kjorImf(modus);
  await kjorImfGdd(modus);
  await kjorGlobalFallback(modus);
  await kjorTillegg(modus);
  await kjorOecdWhr(modus);
  await kjorTettHull(modus);
  await kjorEurostatGjeld(modus);
  await kjorSwf();
  await kjorWorld(modus);

  await skrivKvittering(modus, "OK");
  console.log("=== Alle steg fullført uten feil! ===");
}

main().catch(async (err) => {
  console.error("Kritisk feil i oppdater_arkiv.js:", err.message);
  try {
    await skrivKvittering("feilet", "FEIL", { feilmelding: err.message });
  } catch {}
  process.exit(1);
});
