// src/verktoy.js
// Felles regler og datavask for VM 5.3 fjernarkiv

export function vent(ms = 1200) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function hentAarstall() {
  const naa = new Date();
  const innevaerendeAar = naa.getFullYear();
  const laaseGrense = Math.max(2023, innevaerendeAar - 3);
  const aapneAar = [innevaerendeAar - 2, innevaerendeAar - 1, innevaerendeAar];

  const alleAar = [];
  for (let aar = 1960; aar <= innevaerendeAar; aar++) {
    alleAar.push(String(aar));
  }

  return {
    innevaerendeAar,
    laaseGrense,
    aapneAar: aapneAar.map(String),
    alleAar,
  };
}

// Streng validering: 0 er gyldig tall, alt annet ugyldig blir null
export function rensTall(verdi) {
  if (verdi === null || verdi === undefined || verdi === "") return null;
  if (typeof verdi === "number") {
    return Number.isFinite(verdi) ? verdi : null;
  }
  const renset = String(verdi).trim();
  if (renset === "" || renset.toLowerCase() === "null" || renset === "..") {
    return null;
  }
  const tall = Number(renset);
  return Number.isFinite(tall) ? tall : null;
}

// Oppretter tom tidslinje 1960..innevaerendeAar fylt med null
export function lagTomTidslinje(alleAar) {
  const aarObj = {};
  for (const aar of alleAar) {
    aarObj[aar] = null;
  }
  return aarObj;
}

// Oppdaterer kun åpne år og overskriver aldri et eksisterende gyldig tall med null
export function flettVerdier(eksisterendeAarObj, nyeVerdier, modus = "oppdater") {
  const { innevaerendeAar, laaseGrense, alleAar } = hentAarstall();
  const resultat = { ...lagTomTidslinje(alleAar), ...(eksisterendeAarObj || {}) };

  for (const [aarStr, raaVerdi] of Object.entries(nyeVerdier || {})) {
    const aarNum = Number(aarStr);
    // Ignorer ugyldige år og alle fremtidsprognoser (> inneværende år)
    if (!Number.isInteger(aarNum) || aarNum < 1960 || aarNum > innevaerendeAar) {
      continue;
    }

    // Ved vanlig vedlikehold er historiske år <= laaseGrense låst
    if (modus !== "full" && aarNum <= laaseGrense) {
      continue;
    }

    const renVerdi = rensTall(raaVerdi);
    // Overskriv aldri et eksisterende gyldig tall (inkludert 0) med null ved API-feil
    if (renVerdi === null && resultat[aarStr] !== null && resultat[aarStr] !== undefined) {
      continue;
    }

    resultat[aarStr] = renVerdi;
  }

  return resultat;
}
