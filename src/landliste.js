// src/landliste.js
// Henter offisiell landliste (~195 land) og bygger start-skjelett for /data/countries.json og /data/land/[ISO3].json

import fs from "node:fs/promises";
import path from "node:path";
import { hentAarstall, lagTomTidslinje } from "./verktoy.js";

const DATA_MAPPE = path.resolve("data");
const LAND_MAPPE = path.join(DATA_MAPPE, "land");

// Alle 19 primærindikatorer + underpunkter (metadata på indikatornivå)
export const PRIMAER_MAL = {
  "1_bnp": { kilde: "World Bank", url: "https://worldbank.org", enhet: "USD (løpende)" },
  "2_folketall": { kilde: "World Bank", url: "https://worldbank.org", enhet: "Personer" },
  "3_tsa": { kilde: "OECD", url: "https://oecd.org", enhet: "USD / % av BNP" },
  "3_tsa_T1": { kilde: "OECD", url: "https://oecd.org", enhet: "USD" },
  "3_tsa_T2": { kilde: "OECD", url: "https://oecd.org", enhet: "USD" },
  "3_tsa_T3": { kilde: "OECD", url: "https://oecd.org", enhet: "USD" },
  "3_tsa_T4": { kilde: "OECD", url: "https://oecd.org", enhet: "USD" },
  "3_tsa_T5": { kilde: "OECD", url: "https://oecd.org", enhet: "Årsverk / Personer" },
  "3_tsa_T6": { kilde: "OECD", url: "https://oecd.org", enhet: "Enheter" },
  "4_ppp": { kilde: "World Bank", url: "https://worldbank.org", enhet: "Int$ (løpende PPP)" },
  "5_husholdningsgjeld": { kilde: "BIS", url: "https://bis.org", enhet: "% av BNP" },
  "6_offentlig_gjeld": { kilde: "BIS", url: "https://bis.org", enhet: "% av BNP" },
  "6a_sentralstatsgjeld": { kilde: "World Bank", url: "https://worldbank.org", enhet: "% av BNP" },
  "6b_subnasjonal_gjeld": { kilde: "IMF / OECD", url: "https://nomics.world", enhet: "% av BNP" },
  "7_budsjettbalanse": { kilde: "World Bank", url: "https://worldbank.org", enhet: "% av BNP" },
  "8_gullreserver": { kilde: "World Bank", url: "https://worldbank.org", enhet: "USD (inkl. gull)" },
  "8b_gullreserver_tonn": { kilde: "IMF IFS / WGC", url: "https://nomics.world", enhet: "Tonn (fint gull)" },
  "9_bufferreserver": { kilde: "World Bank", url: "https://worldbank.org", enhet: "USD (ekskl. gull)" },
  "10_svf": { kilde: "SWFI / Offisielle fond", url: "https://swfinstitute.org", enhet: "USD" },
  "11_levealder": { kilde: "World Bank", url: "https://worldbank.org", enhet: "År" },
  "12_livskvalitet": { kilde: "World Happiness Report", url: "https://worldhappiness.report", enhet: "Poeng (0-10)" },
  "13_arbeidsledighet": { kilde: "World Bank", url: "https://worldbank.org", enhet: "% av arbeidsstyrken" },
  "14_rentebyrde": { kilde: "World Bank", url: "https://worldbank.org", enhet: "% av statsinntekter" },
  "15_sparerate": { kilde: "World Bank / OECD", url: "https://worldbank.org", enhet: "% av BNI" },
  "16_energipris": { kilde: "World Bank Pink Sheet", url: "https://worldbank.org", enhet: "USD / enhet" },
  "17_handelsbalanse": { kilde: "World Bank", url: "https://worldbank.org", enhet: "% av BNP" },
  "18_driftsbalanse": { kilde: "World Bank", url: "https://worldbank.org", enhet: "% av BNP" },
  "19_gini": { kilde: "World Bank", url: "https://worldbank.org", enhet: "Indeks (0-100)" }
};

// IMF WEO indikatorer via DBnomics
export const IMF_MAL = {
  "1_bnp": { kode: "NGDPD", kilde: "IMF WEO (DBnomics)", url: "https://nomics.world", enhet: "Mrd. USD (løpende)" },
  "2_folketall": { kode: "LP", kilde: "IMF WEO (DBnomics)", url: "https://nomics.world", enhet: "Millioner personer" },
  "3_tsa": { kode: "GGR_NGDP", kilde: "IMF WEO (DBnomics)", url: "https://nomics.world", enhet: "% av BNP" },
  "4_ppp": { kode: "PPPGDP", kilde: "IMF WEO (DBnomics)", url: "https://nomics.world", enhet: "Mrd. Int$ (PPP)" },
  "6_offentlig_gjeld": { kode: "GGXWDG_NGDP", kilde: "IMF WEO (DBnomics)", url: "https://nomics.world", enhet: "% av BNP" },
  "7_budsjettbalanse": { kode: "GGXCNL_NGDP", kilde: "IMF WEO (DBnomics)", url: "https://nomics.world", enhet: "% av BNP" },
  "13_arbeidsledighet": { kode: "LUR", kilde: "IMF WEO (DBnomics)", url: "https://nomics.world", enhet: "% av arbeidsstyrken" },
  "18_driftsbalanse": { kode: "BCA_NGDPD", kilde: "IMF WEO (DBnomics)", url: "https://nomics.world", enhet: "% av BNP" }
};

export function byggTomLandObjekt(landMeta, alleAar) {
  const primaer = {};
  for (const [nokkel, info] of Object.entries(PRIMAER_MAL)) {
    primaer[nokkel] = {
      kilde: info.kilde,
      url: info.url,
      enhet: info.enhet,
      aar: lagTomTidslinje(alleAar)
    };
  }

  const imf = {};
  for (const [nokkel, info] of Object.entries(IMF_MAL)) {
    imf[nokkel] = {
      kode: info.kode,
      kilde: info.kilde,
      url: info.url,
      enhet: info.enhet,
      aar: lagTomTidslinje(alleAar)
    };
  }

  return {
    meta: {
      iso3: landMeta.iso3,
      iso2: landMeta.iso2,
      navn: landMeta.navn,
      region: landMeta.region,
      inntektsgruppe: landMeta.inntektsgruppe
    },
    primaer,
    imf
  };
}

async function kjorLandliste() {
  const apiBase = ["https:", "", "api.worldbank.org", "v2", "country"].join("/");
  const url = `${apiBase}?format=json&per_page=400`;
  console.log("Henter offisiell landliste fra World Bank...");

  const svar = await fetch(url, {
    headers: { "User-Agent": "vm53-data-motor/1.0" }
  });
  if (!svar.ok) {
    throw new Error(`Feil ved henting av landliste: HTTP ${svar.status}`);
  }

  const json = await svar.json();
  const raaListe = json[1] || [];

  // Filtrer ut aggregater/regioner (de har region.id === "NA")
  const landListe = raaListe
    .filter((item) => item.region && item.region.id !== "NA" && item.id && item.id.length === 3)
    .map((item) => ({
      iso3: item.id,
      iso2: item.iso2Code,
      navn: item.name,
      region: item.region.value,
      inntektsgruppe: item.incomeLevel ? item.incomeLevel.value : null
    }))
    .sort((a, b) => a.navn.localeCompare(b.navn, "en"));

  await fs.mkdir(LAND_MAPPE, { recursive: true });

  // Lagre /data/countries.json
  const countriesFil = path.join(DATA_MAPPE, "countries.json");
  await fs.writeFile(countriesFil, JSON.stringify(landListe, null, 2), "utf8");

  // Opprett eller bevar eksisterende [ISO3].json-filer
  const { alleAar } = hentAarstall();
  let opprettet = 0;

  for (const land of landListe) {
    const landFil = path.join(LAND_MAPPE, `${land.iso3}.json`);
    try {
      await fs.access(landFil);
      // Filen finnes allerede – rør den ikke
    } catch {
      const tomMal = byggTomLandObjekt(land, alleAar);
      await fs.writeFile(landFil, JSON.stringify(tomMal), "utf8");
      opprettet++;
    }
  }

  console.log(`Ferdig! Totalt ${landListe.length} land lagret i data/countries.json.`);
  console.log(`Opprettet ${opprettet} nye landfiler i data/land/.`);
}

// Kjør direkte hvis filen kalles fra terminalen
if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  kjorLandliste().catch((err) => {
    console.error("Feil:", err.message);
    process.exit(1);
  });
}
