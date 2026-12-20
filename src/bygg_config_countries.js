// src/bygg_config_countries.js
// Oppretter config/countries.json med norske landnavn og aktiv-status basert på filer i data/land/

import fs from "node:fs/promises";
import path from "node:path";

const DATA_COUNTRIES = path.resolve("data", "countries.json");
const LAND_MAPPE = path.resolve("data", "land");
const CONFIG_MAPPE = path.resolve("config");
const CONFIG_FIL = path.join(CONFIG_MAPPE, "countries.json");

async function main() {
  const raaListe = JSON.parse(await fs.readFile(DATA_COUNTRIES, "utf8"));
  const eksisterendeFiler = new Set(
    (await fs.readdir(LAND_MAPPE))
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.replace(".json", "").toUpperCase())
  );

  const norskNavn = new Intl.DisplayNames(["nb-NO"], { type: "region" });

  const configListe = raaListe
    .map((land) => {
      const iso3 = land.iso3.toUpperCase();
      const iso2 = (land.iso2 || "").toUpperCase();
      let navnNo = land.navn;
      try {
        if (iso2.length === 2) {
          navnNo = norskNavn.of(iso2) || land.navn;
        }
      } catch {
        navnNo = land.navn;
      }

      return {
        kode: iso3,
        iso2,
        navn: navnNo,
        navn_en: land.navn,
        region: land.region,
        aktiv: eksisterendeFiler.has(iso3)
      };
    })
    .sort((a, b) => a.kode.localeCompare(b.kode, "en"));

  await fs.mkdir(CONFIG_MAPPE, { recursive: true });
  await fs.writeFile(CONFIG_FIL, JSON.stringify(configListe, null, 2), "utf8");

  const aktive = configListe.filter((l) => l.aktiv).length;
  console.log(`Ferdig! Opprettet config/countries.json med ${configListe.length} land (${aktive} aktive), sortert alfabetisk etter landkode.`);
}

main().catch((e) => {
  console.error("Feil:", e.message);
  process.exit(1);
});
