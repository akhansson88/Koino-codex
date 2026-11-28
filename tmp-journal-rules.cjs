const r = require("./firebase.legacy.rules.json");
const j = r.rules.journalEntries.$uid.$entryId;
console.log(Object.keys(j));
console.log(JSON.stringify(j[".validate"], null, 2).slice(0,3000));
console.log("sharedPostId rule:", JSON.stringify(j.sharedPostId));
console.log("other:", JSON.stringify(j.$other));
