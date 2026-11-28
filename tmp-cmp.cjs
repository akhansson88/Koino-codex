const a=require("./firebase.rules.json"), b=require("./firebase.encryption.deploy.json");
console.log("equal:", JSON.stringify(a)===JSON.stringify(b));
