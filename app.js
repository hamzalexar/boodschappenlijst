import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  getDoc,
  getDocs,
  writeBatch,
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { bepaalLijstCode } from "./lijst-code.js";
import { herkenCategorie } from "./product-categorieen.js";
import { CATEGORIE_VOLGORDE } from "./categorieen.js";
import { prijsverloopPerWinkel } from "./prijzen.js";
import { winkelsRef, instellingenRef, combineerWinkels } from "./winkel-instellingen.js";

// --- DOM-elementen ---
const addForm = document.getElementById("add-form");
const naamInput = document.getElementById("item-naam");
const hoeveelheidInput = document.getElementById("item-hoeveelheid");
const categorieSelect = document.getElementById("item-categorie");
const listContainer = document.getElementById("list-container");
const emptyState = document.getElementById("empty-state");
const counterEl = document.getElementById("counter");
const totaalEl = document.getElementById("totaal");
const clearCheckedButton = document.getElementById("clear-checked-button");
const statusIndicator = document.getElementById("status-indicator");
const statusLabel = statusIndicator.querySelector(".status__label");
const categoryTemplate = document.getElementById("category-group-template");
const itemTemplate = document.getElementById("item-template");
const statsLink = document.getElementById("stats-link");
const winkelsLink = document.getElementById("winkels-link");
const winkelDatalist = document.getElementById("winkel-suggesties");
const productDatalist = document.getElementById("product-suggesties");
const vasteButton = document.getElementById("vaste-button");
const deelButton = document.getElementById("deel-button");
const voortgangBalk = document.getElementById("voortgang-balk");
const toastUndo = document.getElementById("toast-undo");
const prijsMelding = document.getElementById("prijs-melding");
const prijsMeldingTekst = document.getElementById("prijs-melding-tekst");
const prijsMeldingSluiten = document.getElementById("prijs-melding-sluiten");

const PRIJS_FORMAT = new Intl.NumberFormat("nl-BE", { style: "currency", currency: "EUR" });
const PRIJSVERSCHIL_DREMPEL = 0.3;

let prijsMeldingTimeout = null;
function toonPrijsMelding(tekst) {
  toastUndo.hidden = true;
  prijsMeldingTekst.textContent = tekst;
  prijsMelding.hidden = false;
  clearTimeout(prijsMeldingTimeout);
  prijsMeldingTimeout = setTimeout(() => {
    prijsMelding.hidden = true;
  }, 7000);
}
prijsMeldingSluiten.addEventListener("click", () => {
  prijsMelding.hidden = true;
  clearTimeout(prijsMeldingTimeout);
});

// Kijkt in de koopgeschiedenis van deze lijst of hetzelfde product ooit
// duidelijk goedkoper (>= drempel) bij een andere winkel is gekocht, en
// toont dan een melding. Puur ter info: er wordt niets aangepast.
async function controleerPrijsVergelijking(item, prijs, winkel) {
  if (typeof prijs !== "number" || !winkel) return;
  try {
    const snapshot = await getDocs(query(geschiedenisRef, orderBy("gekocht", "desc"), limit(500)));
    const sleutel = item.naam.trim().toLowerCase();
    const aankopenVanProduct = snapshot.docs
      .map((d) => d.data())
      .filter((a) => a.naam && a.naam.trim().toLowerCase() === sleutel);

    // Vergelijk met de laatst betaalde prijs per andere winkel, zodat een
    // oude (misschien inmiddels gestegen) prijs niet blijft meetellen.
    let goedkoopsteAndereWinkel = null;
    for (const [andereWinkel, punten] of prijsverloopPerWinkel(aankopenVanProduct)) {
      if (andereWinkel === winkel) continue;
      const laatstePrijs = punten[punten.length - 1].prijs;
      if (!goedkoopsteAndereWinkel || laatstePrijs < goedkoopsteAndereWinkel.prijs) {
        goedkoopsteAndereWinkel = { winkel: andereWinkel, prijs: laatstePrijs };
      }
    }

    if (
      goedkoopsteAndereWinkel &&
      prijs - goedkoopsteAndereWinkel.prijs >= PRIJSVERSCHIL_DREMPEL - 0.001
    ) {
      const verschil = PRIJS_FORMAT.format(prijs - goedkoopsteAndereWinkel.prijs);
      toonPrijsMelding(
        `💡 ${item.naam} kostte laatst bij ${goedkoopsteAndereWinkel.winkel} ${verschil} minder: ${PRIJS_FORMAT.format(goedkoopsteAndereWinkel.prijs)} in plaats van ${PRIJS_FORMAT.format(prijs)} bij ${winkel}.`
      );
    }
  } catch (err) {
    console.warn("Kon prijsvergelijking niet uitvoeren:", err);
  }
}

// --- Automatische categorie-herkenning bij het toevoegen ---
// Zolang de gebruiker de categorie niet zelf heeft aangepast, mag het
// typen van een herkende productnaam de keuze automatisch invullen. Zodra
// iemand zelf een categorie kiest, laten we die staan (ook als daarna nog
// verder wordt getypt in het naam-veld).
let categorieWerdHandmatigGewijzigd = false;

categorieSelect.addEventListener("change", () => {
  categorieWerdHandmatigGewijzigd = true;
});

naamInput.addEventListener("input", () => {
  if (categorieWerdHandmatigGewijzigd) return;
  const categorie = herkenCategorie(naamInput.value);
  if (categorie) {
    categorieSelect.value = categorie;
  }
});

const lijstCode = bepaalLijstCode();
if (statsLink) {
  statsLink.href = `statistieken.html?lijst=${encodeURIComponent(lijstCode)}`;
}
if (winkelsLink) {
  winkelsLink.href = `winkels.html?lijst=${encodeURIComponent(lijstCode)}`;
}

// --- Firebase / Firestore ---
const app = initializeApp(firebaseConfig);

let db;
try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
} catch (err) {
  console.warn("Offline-opslag kon niet worden ingeschakeld, app werkt verder alleen online:", err);
  db = getFirestore(app);
}

const itemsRef = collection(db, "lijsten", lijstCode, "items");
const geschiedenisRef = collection(db, "lijsten", lijstCode, "geschiedenis");

// Vult de datalist met: de Belgische standaardlijst (min. de winkels die
// je op de winkels-beheerpagina hebt verborgen), zelf toegevoegde winkels,
// en winkels die je eerder hebt ingevuld (niet verplicht: vrije tekst
// blijft altijd mogelijk).
Promise.allSettled([
  getDoc(instellingenRef(db, lijstCode)),
  getDocs(winkelsRef(db, lijstCode)),
  getDocs(query(geschiedenisRef, orderBy("gekocht", "desc"), limit(1000))),
]).then(([instellingenRes, eigenWinkelsRes, geschiedenisRes]) => {
  const verborgenBuiltIn =
    instellingenRes.status === "fulfilled" && instellingenRes.value.exists()
      ? instellingenRes.value.data().verborgenBuiltIn || []
      : [];
  const eigenWinkels =
    eigenWinkelsRes.status === "fulfilled"
      ? eigenWinkelsRes.value.docs.map((d) => d.data())
      : [];

  const winkelSuggesties = new Set(combineerWinkels(verborgenBuiltIn, eigenWinkels));

  if (geschiedenisRes.status === "fulfilled") {
    const aankopen = geschiedenisRes.value.docs.map((d) => d.data());
    for (const aankoop of aankopen) {
      if (aankoop.winkel) winkelSuggesties.add(aankoop.winkel);
    }
    vulProductSuggesties(aankopen);
  }

  for (const winkel of winkelSuggesties) {
    const option = document.createElement("option");
    option.value = winkel;
    winkelDatalist.appendChild(option);
  }
});

// --- Product-suggesties en vaste boodschappen ---
// Aggregeert de koopgeschiedenis per product: hoe vaak gekocht, laatste
// categorie en laatst betaalde prijs/winkel. Voedt de suggesties bij het
// typen en de knop "Vaste boodschappen" (producten die minstens 3 keer
// gekocht zijn en nog niet op de lijst staan).
let productGeschiedenis = new Map();

function vulProductSuggesties(aankopen) {
  productGeschiedenis = new Map();
  for (const aankoop of aankopen) {
    if (!aankoop.naam) continue;
    const sleutel = aankoop.naam.trim().toLowerCase();
    let product = productGeschiedenis.get(sleutel);
    if (!product) {
      product = { naam: aankoop.naam, categorie: aankoop.categorie || "Overig", aantalKeer: 0, laatstePrijs: null, laatsteWinkel: null, laatsteGekocht: 0 };
      productGeschiedenis.set(sleutel, product);
    }
    product.aantalKeer += 1;
    if (aankoop.gekocht >= product.laatsteGekocht) {
      product.laatsteGekocht = aankoop.gekocht;
      product.naam = aankoop.naam;
      product.categorie = aankoop.categorie || product.categorie;
      if (typeof aankoop.prijs === "number") {
        product.laatstePrijs = aankoop.prijs;
        product.laatsteWinkel = aankoop.winkel || null;
      }
    }
  }

  const gesorteerd = Array.from(productGeschiedenis.values()).sort((a, b) => b.aantalKeer - a.aantalKeer);
  for (const product of gesorteerd) {
    const option = document.createElement("option");
    option.value = product.naam;
    const prijsTekst = product.laatstePrijs !== null
      ? ` · laatst ${product.laatsteWinkel ? product.laatsteWinkel + " " : ""}${PRIJS_FORMAT.format(product.laatstePrijs)}`
      : "";
    option.label = `${product.aantalKeer}× gekocht${prijsTekst}`;
    productDatalist.appendChild(option);
  }
}

// Kiest de gebruiker een bekend product uit de suggesties, neem dan de
// categorie uit de geschiedenis over (tenzij handmatig gewijzigd).
naamInput.addEventListener("change", () => {
  if (categorieWerdHandmatigGewijzigd) return;
  const product = productGeschiedenis.get(naamInput.value.trim().toLowerCase());
  if (product) categorieSelect.value = product.categorie;
});

vasteButton.addEventListener("click", async () => {
  const opLijst = new Set(huidigeItems.map((i) => i.naam.trim().toLowerCase()));
  const vaste = Array.from(productGeschiedenis.values())
    .filter((p) => p.aantalKeer >= 3 && !opLijst.has(p.naam.trim().toLowerCase()))
    .sort((a, b) => b.aantalKeer - a.aantalKeer);
  if (vaste.length === 0) {
    toonPrijsMelding("⭐ Geen vaste boodschappen om toe te voegen — alles staat al op de lijst, of er is nog te weinig geschiedenis.");
    return;
  }
  vasteButton.disabled = true;
  try {
    const batch = writeBatch(db);
    for (const product of vaste) {
      batch.set(doc(itemsRef), {
        naam: product.naam,
        hoeveelheid: null,
        categorie: product.categorie,
        afgevinkt: false,
        aantal: 1,
        aangemaakt: Date.now(),
      });
    }
    await batch.commit();
    toonPrijsMelding(`⭐ ${vaste.length} vaste boodschappen toegevoegd aan de lijst.`);
  } catch (err) {
    console.error("Kon vaste boodschappen niet toevoegen:", err);
  } finally {
    vasteButton.disabled = false;
  }
});

// --- Sessie-winkel ---
// De eerste winkel die je tijdens dit bezoek invult, wordt onthouden
// (per tabblad/sessie, niet blijvend) en automatisch toegepast op alle
// items die je daarna afvinkt — zodat je "Lidl" maar één keer hoeft te
// typen voor een hele boodschappentrip. Een handmatige wijziging bij één
// item verandert deze sessie-winkel niet voor de rest van de lijst.
const SESSIE_WINKEL_KEY = `boodschappenlijst:sessiewinkel:${lijstCode}`;

function leesSessieWinkel() {
  try {
    return sessionStorage.getItem(SESSIE_WINKEL_KEY);
  } catch {
    return null;
  }
}

function stelSessieWinkelInAlsNogNiets(winkel) {
  if (!winkel || leesSessieWinkel()) return;
  try {
    sessionStorage.setItem(SESSIE_WINKEL_KEY, winkel);
  } catch {
    return;
  }

  // Vul ook met terugwerkende kracht de winkel in bij al-afgevinkte items
  // in deze lijst die nog geen winkel hebben.
  const teVullen = huidigeItems.filter((i) => i.afgevinkt && !i.winkel);
  if (teVullen.length === 0) return;
  const batch = writeBatch(db);
  for (const i of teVullen) {
    batch.update(doc(itemsRef, i.id), { winkel });
  }
  batch.commit().catch((err) => console.warn("Kon winkel niet met terugwerkende kracht invullen:", err));
}

let huidigeItems = [];
// Onthoudt welk item net is afgevinkt, zodat we na het herbouwen van de
// lijst automatisch het prijsveld van dát item kunnen focussen — een
// zachte aansporing om de prijs meteen in te vullen.
let itemDatVersGevinktIs = null;

const itemsQuery = query(itemsRef, orderBy("aangemaakt", "asc"));
onSnapshot(
  itemsQuery,
  (snapshot) => {
    huidigeItems = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
    render(huidigeItems);
  },
  (error) => {
    console.error("Fout bij ontvangen van de lijst:", error);
    statusLabel.textContent = "Verbindingsfout";
  }
);

// --- Renderen ---
// De lijst wordt bij elke Firestore-update volledig opnieuw opgebouwd. Omdat
// het invullen van prijs/winkel zelf ook een update veroorzaakt (bij het
// verlaten van het prijsveld), zou de focus anders midden in het invullen
// verspringen. Daarom onthouden we welk veld actief was en zetten de focus
// (en cursorpositie) terug na het herbouwen.
function render(items) {
  const focusInfo = bewaarFocus();

  updateTeller(items);
  listContainer.innerHTML = "";

  if (items.length === 0) {
    emptyState.hidden = false;
    return;
  }
  emptyState.hidden = true;

  for (const categorie of CATEGORIE_VOLGORDE) {
    const itemsInCategorie = items
      .filter((item) => (item.categorie || "Overig") === categorie)
      .sort((a, b) => Number(Boolean(a.afgevinkt)) - Number(Boolean(b.afgevinkt)));

    if (itemsInCategorie.length === 0) continue;

    const groupFragment = categoryTemplate.content.cloneNode(true);
    groupFragment.querySelector(".category-group__title").textContent = categorie;
    const ul = groupFragment.querySelector(".item-list");
    for (const item of itemsInCategorie) {
      ul.appendChild(buildItemNode(item));
    }
    listContainer.appendChild(groupFragment);
  }

  herstelFocus(focusInfo);
  focusPrijsVanNetAfgevinktItem();
}

function focusPrijsVanNetAfgevinktItem() {
  if (!itemDatVersGevinktIs) return;
  const id = itemDatVersGevinktIs;
  itemDatVersGevinktIs = null;
  const prijsVeld = listContainer.querySelector(
    `.item__prijs-input[data-item-id="${CSS.escape(id)}"]`
  );
  if (prijsVeld) prijsVeld.focus();
}

function bewaarFocus() {
  const actief = document.activeElement;
  if (!actief || !listContainer.contains(actief) || !actief.dataset.itemId) return null;
  let veld = null;
  if (actief.classList.contains("item__prijs-input")) veld = "prijs";
  else if (actief.classList.contains("item__winkel-input")) veld = "winkel";
  else if (actief.classList.contains("item__aantal-input")) veld = "aantal";
  if (!veld) return null;

  // type="number"-velden (prijs, aantal) ondersteunen geen selectiepositie
  // en gooien een fout bij het uitlezen ervan in sommige browsers.
  let selectionStart = null;
  let selectionEnd = null;
  try {
    selectionStart = actief.selectionStart;
    selectionEnd = actief.selectionEnd;
  } catch {
    // negeren — dan herstellen we straks alleen focus + waarde, geen cursor.
  }

  return {
    itemId: actief.dataset.itemId,
    veld,
    waarde: actief.value,
    selectionStart,
    selectionEnd,
  };
}

function herstelFocus(focusInfo) {
  if (!focusInfo) return;
  const selector = `.item__${focusInfo.veld}-input[data-item-id="${CSS.escape(focusInfo.itemId)}"]`;
  const nieuwElement = listContainer.querySelector(selector);
  if (!nieuwElement) return;
  // Niet-opgeslagen tekst die nog in dit veld stond (bijv. terwijl de
  // update van het andere veld net binnenkwam) blijft staan in plaats van
  // te worden overschreven door de waarde uit Firestore.
  nieuwElement.value = focusInfo.waarde;
  nieuwElement.focus();
  if (typeof focusInfo.selectionStart === "number") {
    try {
      nieuwElement.setSelectionRange(focusInfo.selectionStart, focusInfo.selectionEnd);
    } catch {
      // negeren — niet elk inputtype ondersteunt dit.
    }
  }
}

function buildItemNode(item) {
  const fragment = itemTemplate.content.cloneNode(true);
  const li = fragment.querySelector(".item");
  li.classList.toggle("is-afgevinkt", Boolean(item.afgevinkt));

  const checkbox = li.querySelector(".item__checkbox");
  checkbox.checked = Boolean(item.afgevinkt);
  checkbox.setAttribute("aria-label", `${item.naam} afvinken`);
  checkbox.addEventListener("change", () => {
    const afgevinkt = checkbox.checked;
    toggleAfgevinkt(item, afgevinkt);
    if (afgevinkt) {
      const sessieWinkel = leesSessieWinkel();
      if (sessieWinkel && !item.winkel) {
        updateDoc(doc(itemsRef, item.id), { winkel: sessieWinkel }).catch((err) =>
          console.error("Kon winkel niet automatisch invullen:", err)
        );
      }
      itemDatVersGevinktIs = item.id;
    }
  });

  li.querySelector(".item__naam").textContent = item.naam;
  li.querySelector(".item__hoeveelheid").textContent = item.hoeveelheid ? `· ${item.hoeveelheid}` : "";

  const aantalInput = li.querySelector(".item__aantal-input");
  aantalInput.value = typeof item.aantal === "number" && item.aantal > 0 ? item.aantal : 1;
  aantalInput.setAttribute("aria-label", `Aantal voor ${item.naam}`);
  aantalInput.dataset.itemId = item.id;
  aantalInput.addEventListener("blur", () => {
    const aantal = Math.max(1, Math.round(parseFloat(aantalInput.value)) || 1);
    updateDoc(doc(itemsRef, item.id), { aantal }).catch((err) =>
      console.error("Kon aantal niet opslaan:", err)
    );
  });

  const deleteButton = li.querySelector(".item__delete");
  deleteButton.setAttribute("aria-label", `${item.naam} verwijderen`);
  deleteButton.addEventListener("click", () => verwijderItem(item));

  const prijsRij = li.querySelector(".item__prijs-rij");
  const prijsInput = li.querySelector(".item__prijs-input");
  const winkelInput = li.querySelector(".item__winkel-input");
  prijsRij.hidden = !item.afgevinkt;
  prijsInput.value = item.prijs != null ? item.prijs : "";
  winkelInput.value = item.winkel || "";
  prijsInput.dataset.itemId = item.id;
  winkelInput.dataset.itemId = item.id;

  prijsInput.addEventListener("blur", () => {
    const ruw = prijsInput.value.trim().replace(",", ".");
    const prijs = ruw === "" ? null : Math.round(parseFloat(ruw) * 100) / 100;
    const prijsGeldig = Number.isFinite(prijs) ? prijs : null;
    const oudePrijs = item.prijs != null ? item.prijs : null;
    updateDoc(doc(itemsRef, item.id), { prijs: prijsGeldig }).catch((err) =>
      console.error("Kon prijs niet opslaan:", err)
    );
    if (prijsGeldig !== oudePrijs) {
      controleerPrijsVergelijking(item, prijsGeldig, winkelInput.value.trim() || null);
    }
  });

  winkelInput.addEventListener("blur", () => {
    const winkel = winkelInput.value.trim() || null;
    const oudeWinkel = item.winkel || null;
    updateDoc(doc(itemsRef, item.id), { winkel }).catch((err) =>
      console.error("Kon winkel niet opslaan:", err)
    );
    stelSessieWinkelInAlsNogNiets(winkel);
    if (winkel !== oudeWinkel) {
      const ruw = prijsInput.value.trim().replace(",", ".");
      const prijs = ruw === "" ? null : Math.round(parseFloat(ruw) * 100) / 100;
      controleerPrijsVergelijking(item, Number.isFinite(prijs) ? prijs : null, winkel);
    }
  });

  return li;
}

function updateTeller(items) {
  const aantalItems = items.length;
  const afgevinkt = items.filter((item) => item.afgevinkt).length;
  counterEl.textContent = `${afgevinkt} van ${aantalItems} items afgevinkt`;
  voortgangBalk.style.width = aantalItems === 0 ? "0" : `${Math.round((afgevinkt / aantalItems) * 100)}%`;
  clearCheckedButton.hidden = afgevinkt === 0;

  const totaalPrijs = items.reduce((som, item) => {
    if (!item.afgevinkt || typeof item.prijs !== "number") return som;
    const aantal = typeof item.aantal === "number" && item.aantal > 0 ? item.aantal : 1;
    return som + item.prijs * aantal;
  }, 0);

  if (totaalPrijs > 0) {
    totaalEl.textContent = `Totaal: ${PRIJS_FORMAT.format(totaalPrijs)}`;
    totaalEl.hidden = false;
  } else {
    totaalEl.hidden = true;
  }
}

// --- Firestore-acties ---
function toggleAfgevinkt(item, afgevinkt) {
  updateDoc(doc(itemsRef, item.id), { afgevinkt }).catch((err) =>
    console.error("Kon item niet bijwerken:", err)
  );
}

// Bouwt het geschiedenis-record dat bewaard blijft nadat een afgevinkt item
// wordt verwijderd (prijs/winkel zijn optioneel en kunnen leeg zijn).
function bouwGeschiedenisRecord(item) {
  return {
    naam: item.naam,
    categorie: item.categorie || "Overig",
    hoeveelheid: item.hoeveelheid || null,
    aantal: typeof item.aantal === "number" && item.aantal > 0 ? item.aantal : 1,
    prijs: typeof item.prijs === "number" ? item.prijs : null,
    winkel: item.winkel || null,
    gekocht: Date.now(),
  };
}

async function verwijderItem(item) {
  try {
    // Alleen loggen als het item was afgevinkt (= daadwerkelijk gekocht).
    // Het geschiedenis-document krijgt bewust dezelfde ID als het item:
    // wissen twee gezinsleden tegelijk, of wordt dit herhaald, dan
    // overschrijft de tweede schrijfactie dezelfde aankoop in plaats van
    // een duplicaat in de statistieken te zetten.
    if (item.afgevinkt) {
      await setDoc(doc(geschiedenisRef, item.id), bouwGeschiedenisRecord(item));
    }
    await deleteDoc(doc(itemsRef, item.id));
    toonUndo(item);
  } catch (err) {
    console.error("Kon item niet verwijderen:", err);
  }
}

// Toont een melding met "Ongedaan maken" na het verwijderen van één item.
// Ongedaan maken zet het item terug (zelfde ID) en verwijdert het
// geschiedenis-record dat bij het verwijderen was aangemaakt.
function toonUndo(item) {
  toonPrijsMelding(`🗑️ ${item.naam} verwijderd.`);
  toastUndo.hidden = false;
  toastUndo.onclick = async () => {
    toastUndo.hidden = true;
    prijsMelding.hidden = true;
    try {
      const { id, ...data } = item;
      await setDoc(doc(itemsRef, id), data);
      if (item.afgevinkt) await deleteDoc(doc(geschiedenisRef, id));
    } catch (err) {
      console.error("Kon verwijderen niet ongedaan maken:", err);
    }
  };
}

// Deel de lijst-link via het deelmenu van de telefoon; valt terug op
// kopiëren naar het klembord als delen niet beschikbaar is.
deelButton.addEventListener("click", async () => {
  const url = window.location.href;
  try {
    if (navigator.share) {
      await navigator.share({ title: "Boodschappenlijst", text: "Onze gedeelde boodschappenlijst:", url });
    } else {
      await navigator.clipboard.writeText(url);
      toonPrijsMelding("🔗 Link gekopieerd — plak hem in een bericht aan je gezinsleden.");
    }
  } catch {
    // Gebruiker annuleerde het deelmenu; niets doen.
  }
});

addForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const naam = naamInput.value.trim();
  if (!naam) return;

  const hoeveelheid = hoeveelheidInput.value.trim();
  const categorie = categorieSelect.value;
  const submitButton = addForm.querySelector("button[type=submit]");

  submitButton.disabled = true;
  try {
    await addDoc(itemsRef, {
      naam,
      hoeveelheid: hoeveelheid || null,
      categorie,
      afgevinkt: false,
      aantal: 1,
      aangemaakt: Date.now(),
    });
    naamInput.value = "";
    hoeveelheidInput.value = "";
    categorieSelect.value = "";
    categorieWerdHandmatigGewijzigd = false;
    naamInput.focus();
  } catch (err) {
    console.error("Kon item niet toevoegen:", err);
  } finally {
    submitButton.disabled = false;
  }
});

clearCheckedButton.addEventListener("click", async () => {
  const teVerwijderen = huidigeItems.filter((item) => item.afgevinkt);
  if (teVerwijderen.length === 0) return;

  const batch = writeBatch(db);
  for (const item of teVerwijderen) {
    // Vaste document-ID (= item-ID) voorkomt duplicaten als twee
    // gezinsleden tegelijk wissen; zie verwijderItem.
    batch.set(doc(geschiedenisRef, item.id), bouwGeschiedenisRecord(item));
    batch.delete(doc(itemsRef, item.id));
  }
  try {
    await batch.commit();
  } catch (err) {
    console.error("Kon afgevinkte items niet wissen:", err);
  }
});

// --- Online/offline status ---
function updateStatus() {
  const online = navigator.onLine;
  statusIndicator.classList.toggle("is-offline", !online);
  statusLabel.textContent = online ? "Online" : "Offline · wijzigingen bewaard";
}
window.addEventListener("online", updateStatus);
window.addEventListener("offline", updateStatus);
updateStatus();

// --- PWA service worker ---
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("service-worker.js")
      .catch((err) => console.warn("Service worker registratie mislukt:", err));
  });
}
