const r = require("./firebase.rules.json");
console.log(Object.keys(r.rules).join(", "));
const posts = r.rules.posts;
console.log("POSTS KEYS:", Object.keys(posts));
console.log(JSON.stringify(posts, null, 2).slice(0, 6000));
