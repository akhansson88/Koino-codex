/**
 * Curated Swedish concepts for topic matching and search suggestions.
 *
 * The search index carries 6 752 English topic labels. Translating all of them
 * mechanically would add noise and theological drift; this list covers the
 * pastoral, narrative and doctrinal vocabulary people actually type. The value
 * is the canonical English topic label used by the index.
 */
export const swedishTopicAliases: Readonly<Record<string, string>> = {
  "ångest": "anxiety", oro: "anxiety", orolig: "anxiety",
  "rädsla": "fear", "rädd": "fear", fruktan: "fear",
  frid: "peace", sinnesro: "peace of mind", lugn: "peace",
  hopp: "hope", "hopplöshet": "hopelessness", "förtvivlan": "despair",
  sorg: "grief", "sörjer": "grief", "sörjande": "grief", ledsen: "grief", "gråt": "grief", "tröst": "comfort",
  ensamhet: "loneliness", ensam: "loneliness", "övergivenhet": "abandonment",
  gemenskap: "community", "vänskap": "friendship", "vän": "friend",
  "kärlek": "love", "kärleken": "love", "älskar": "love",
  "äktenskap": "marriage", make: "husband", maka: "wife", gift: "marriage", "skilsmässa": "divorce",
  familj: "family", barn: "children", "förälder": "parenting", "föräldraskap": "parenting",
  "förlåtelse": "forgiveness", "förlåta": "forgiveness", "försoning": "reconciliation",
  skuld: "guilt", skam: "shame", synd: "sin", "omvändelse": "repentance",
  "frälsning": "salvation", "nåd": "grace", tro: "faith", tvivel: "doubt",
  "bön": "prayer", be: "prayer", bibelstudium: "bible study", bibeln: "bible",
  "gudstjänst": "worship", "tillbedjan": "worship", "lovsång": "praise", kyrka: "church", "församling": "church",
  dop: "baptism", nattvard: "communion", faste: "fasting", tionde: "tithe", offer: "offering",
  "helig ande": "holy spirit", "den helige ande": "holy spirit", jesus: "jesus", gud: "god",
  "ängel": "angels", "änglar": "angels", demon: "demons", satan: "satan",
  profet: "prophet", apostel: "apostle", "lärjunge": "disciple", "lärjungaskap": "discipleship",
  liknelse: "parable", psalm: "psalm", "ordspråk": "proverb",
  vishet: "wisdom", "tålamod": "patience", "vänlighet": "kindness", godhet: "goodness",
  trohet: "faithfulness", "självkontroll": "self-control", "glädje": "joy", tacksamhet: "gratitude",
  generositet: "generosity", girighet: "greed", pengar: "money", rikedom: "wealth", fattigdom: "poverty",
  arbete: "work", jobb: "work", vila: "rest", sabbat: "sabbath",
  lidande: "suffering", sjukdom: "sickness", helande: "healing",
  "död": "death", begravning: "funeral", "uppståndelse": "resurrection", himmel: "heaven", helvete: "hell",
  "förbund": "covenant", "löfte": "promise", lydnad: "obedience", tillit: "trust", mod: "courage",
  "rättvisa": "justice", "barmhärtighet": "mercy", "medkänsla": "compassion", "människovärde": "human dignity",
  identitet: "identity", mening: "purpose", syfte: "purpose", mission: "mission", evangelisation: "evangelism",
  beroende: "addiction", depression: "depression", "utbrändhet": "burnout", stress: "stress",
  frestelse: "temptation", stolthet: "pride", "ödmjukhet": "humility", avundsjuka: "jealousy", ilska: "anger", vrede: "anger",
  "förvaltarskap": "stewardship", "förnyelse": "renewal",
  "bröllop": "wedding", herde: "shepherd", "får": "sheep", lejon: "lion", fisk: "fish",
  "bröd": "bread", vatten: "water", vin: "wine", olja: "oil", "järn": "iron",
  "änka": "widow", "föräldralös": "orphan", "främling": "stranger", samarier: "samaritan",
  lamm: "lamb", kors: "cross", "korsfästelse": "crucifixion", "påsk": "passover", pingst: "pentecost",
  skörd: "harvest", "säde": "seed", "träd": "tree", berg: "mountain", "öken": "wilderness",
  storm: "storm", hav: "sea", flod: "river", brunn: "well", "väg": "way",
  abort: "abortion", alkohol: "alcohol", dom: "judgment", evangelium: "gospel",
  faderskap: "fatherhood", frihet: "freedom", "förbannelse": "curse", "förnekelse": "denial",
  "försörjning": "provision", "förtröstan": "trust", "gästfrihet": "hospitality",
  gudsfruktan: "fear of god", hem: "home", "hjärta": "heart", "hädelse": "blasphemy",
  invigning: "dedication", jungfru: "virgin", "kungadöme": "kingdom", lag: "law",
  ledarskap: "leadership", ljus: "light", "längtan": "longing", makt: "power",
  mirakel: "miracle", "motgång": "adversity", "mörker": "darkness", ord: "word",
  "prövning": "trial", renhet: "purity", salighet: "blessedness", samvetet: "conscience",
  sanning: "truth", "själ": "soul", "sång": "song", under: "miracle", vittne: "witness",
  "välsignelse": "blessing", "värld": "world", "ärlighet": "honesty", "överflöd": "abundance",
};

export const swedishTopicSuggestionNames = Object.freeze(Object.keys(swedishTopicAliases));
