// Gedeeld tussen statistieken.js en producten.js: laadt de volledige
// aankoopgeschiedenis in pagina's van 1000, zodat oude aankopen niet
// stilletjes uit de cijfers vallen zodra er meer dan 1000 records zijn.
import {
  query,
  orderBy,
  limit,
  startAfter,
  getDocs,
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

const PAGINA_GROOTTE = 1000;

export async function laadVolledigeGeschiedenis(geschiedenisRef) {
  const aankopen = [];
  let laatsteDoc = null;
  for (;;) {
    const q = laatsteDoc
      ? query(geschiedenisRef, orderBy("gekocht", "desc"), startAfter(laatsteDoc), limit(PAGINA_GROOTTE))
      : query(geschiedenisRef, orderBy("gekocht", "desc"), limit(PAGINA_GROOTTE));
    const snapshot = await getDocs(q);
    for (const d of snapshot.docs) aankopen.push({ id: d.id, ...d.data() });
    if (snapshot.docs.length < PAGINA_GROOTTE) break;
    laatsteDoc = snapshot.docs[snapshot.docs.length - 1];
  }
  return aankopen;
}
