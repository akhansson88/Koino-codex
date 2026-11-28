import type { AppLanguage } from "@/ui/localization";

export const swedishBibleBookNames: Readonly<Record<string, string>> = {
  Genesis: "Första Moseboken",
  Exodus: "Andra Moseboken",
  Leviticus: "Tredje Moseboken",
  Numbers: "Fjärde Moseboken",
  Deuteronomy: "Femte Moseboken",
  Joshua: "Josua",
  Judges: "Domarboken",
  Ruth: "Rut",
  "1 Samuel": "Första Samuelsboken",
  "2 Samuel": "Andra Samuelsboken",
  "1 Kings": "Första Kungaboken",
  "2 Kings": "Andra Kungaboken",
  "1 Chronicles": "Första Krönikeboken",
  "2 Chronicles": "Andra Krönikeboken",
  Ezra: "Esra",
  Nehemiah: "Nehemja",
  Esther: "Ester",
  Job: "Job",
  Psalms: "Psaltaren",
  Proverbs: "Ordspråksboken",
  Ecclesiastes: "Predikaren",
  "Solomon's Song": "Höga Visan",
  Isaiah: "Jesaja",
  Jeremiah: "Jeremia",
  Lamentations: "Klagovisorna",
  Ezekiel: "Hesekiel",
  Daniel: "Daniel",
  Hosea: "Hosea",
  Joel: "Joel",
  Amos: "Amos",
  Obadiah: "Obadja",
  Jonah: "Jona",
  Micah: "Mika",
  Nahum: "Nahum",
  Habakkuk: "Habackuk",
  Zephaniah: "Sefanja",
  Haggai: "Haggai",
  Zechariah: "Sakarja",
  Malachi: "Malaki",
  Matthew: "Matteusevangeliet",
  Mark: "Markusevangeliet",
  Luke: "Lukasevangeliet",
  John: "Johannesevangeliet",
  Acts: "Apostlagärningarna",
  Romans: "Romarbrevet",
  "1 Corinthians": "Första Korinthierbrevet",
  "2 Corinthians": "Andra Korinthierbrevet",
  Galatians: "Galaterbrevet",
  Ephesians: "Efesierbrevet",
  Philippians: "Filipperbrevet",
  Colossians: "Kolosserbrevet",
  "1 Thessalonians": "Första Thessalonikerbrevet",
  "2 Thessalonians": "Andra Thessalonikerbrevet",
  "1 Timothy": "Första Timotheosbrevet",
  "2 Timothy": "Andra Timotheosbrevet",
  Titus: "Titusbrevet",
  Philemon: "Filemonbrevet",
  Hebrews: "Hebreerbrevet",
  James: "Jakobsbrevet",
  "1 Peter": "Första Petrusbrevet",
  "2 Peter": "Andra Petrusbrevet",
  "1 John": "Första Johannesbrevet",
  "2 John": "Andra Johannesbrevet",
  "3 John": "Tredje Johannesbrevet",
  Jude: "Judasbrevet",
  Revelation: "Uppenbarelseboken",
};

export const kinyarwandaBibleBookNames: Readonly<Record<string, string>> = {
  Genesis: "Itangiriro",
  Exodus: "Kuva",
  Leviticus: "Abalewi",
  Numbers: "Kubara",
  Deuteronomy: "Gutegeka kwa Kabiri",
  Joshua: "Yosuwa",
  Judges: "Abacamanza",
  Ruth: "Rusi",
  "1 Samuel": "1 Samweli",
  "2 Samuel": "2 Samweli",
  "1 Kings": "1 Abami",
  "2 Kings": "2 Abami",
  "1 Chronicles": "1 Ngoma",
  "2 Chronicles": "2 Ngoma",
  Ezra: "Ezira",
  Nehemiah: "Nehemiya",
  Esther: "Esiteri",
  Job: "Yobu",
  Psalms: "Zaburi",
  Proverbs: "Imigani",
  Ecclesiastes: "Umubwiriza",
  "Solomon's Song": "Indirimbo Ya Salomo",
  Isaiah: "Yesaya",
  Jeremiah: "Yeremiya",
  Lamentations: "Amaganya Ya Yeremiya",
  Ezekiel: "Ezekeiyeli",
  Daniel: "Daniyeli",
  Hosea: "Hoseya",
  Joel: "Yoweli",
  Amos: "Amosi",
  Obadiah: "Obadiya",
  Jonah: "Yona",
  Micah: "Mika",
  Nahum: "Nahumu",
  Habakkuk: "Habakuki",
  Zephaniah: "Zefaniya",
  Haggai: "Hagayi",
  Zechariah: "Zekariya",
  Malachi: "Malaki",
  Matthew: "Matayo",
  Mark: "Mariko",
  Luke: "Luka",
  John: "Yohana",
  Acts: "Ibyakozwe n'Intumwa",
  Romans: "Abaroma",
  "1 Corinthians": "1 Abakorinto",
  "2 Corinthians": "2 Abakorinto",
  Galatians: "Abagalatiya",
  Ephesians: "Abefeso",
  Philippians: "Abafilipi",
  Colossians: "Abakolosayi",
  "1 Thessalonians": "1 Abatesalonike",
  "2 Thessalonians": "2 Abatesalonike",
  "1 Timothy": "1 Timoteyo",
  "2 Timothy": "2 Timoteyo",
  Titus: "Tito",
  Philemon: "Filemoni",
  Hebrews: "Abaheburayo",
  James: "Yakobo",
  "1 Peter": "1 Petero",
  "2 Peter": "2 Petero",
  "1 John": "1 Yohana",
  "2 John": "2 Yohana",
  "3 John": "3 Yohana",
  Jude: "Yuda",
  Revelation: "Ibyahisuwe",
};

export type BibleBookLanguage = AppLanguage | "rw";

export function bibleBookLanguage(language: AppLanguage, version?: string): BibleBookLanguage {
  const normalized = version?.toLowerCase();
  if (normalized === "bibiliyayera" || normalized?.startsWith("bibiliya")) return "rw";
  return normalized === "sfb15" || normalized?.startsWith("reformationsbibeln") ? "sv" : language;
}

export function displayBibleBookName(bookName: string, language: BibleBookLanguage, version?: string) {
  const bookLanguage = bibleBookLanguage(language as AppLanguage, version);
  if (bookLanguage === "rw") return kinyarwandaBibleBookNames[bookName] ?? bookName;
  return bookLanguage === "sv" ? swedishBibleBookNames[bookName] ?? bookName : bookName;
}

// Replace every book in a reference, including both ends of cross-book ranges.
export function displayBibleReference(reference: string, language: BibleBookLanguage, version?: string) {
  const bookLanguage = bibleBookLanguage(language as AppLanguage, version);
  if (bookLanguage === "rw") {
    return reference.replace(kinyarwandaBibleReferenceBookPattern, (_, prefix: string, book: string) => prefix + kinyarwandaBibleBookNames[book]);
  }
  if (bookLanguage !== "sv") return reference;
  return reference.replace(bibleReferenceBookPattern, (_, prefix: string, book: string) => prefix + swedishBibleBookNames[book]);
}

const bibleReferenceBookPattern = new RegExp(
  `(^|[^\\p{L}\\p{N}])(${Object.keys(swedishBibleBookNames).sort((a, b) => b.length - a.length).join("|")})(?=\\s+\\d|$)`,
  "gu",
);

const kinyarwandaBibleReferenceBookPattern = new RegExp(
  `(^|[^\\p{L}\\p{N}])(${Object.keys(kinyarwandaBibleBookNames).sort((a, b) => b.length - a.length).join("|")})(?=\\s+\\d|$)`,
  "gu",
);
