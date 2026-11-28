const fs = require("fs"), path = require("path");
const roots = ["app","features","state","ui","scripts","functions/src"];
const terms = ["reflection","praise","scripture","prayer_moment","prayer_request","encourag","postReaction","PostReaction"];
function walk(dir, out=[]) { for (const e of fs.readdirSync(dir,{withFileTypes:true})) { if (e.name==="node_modules"||e.name===".git") continue; const p=path.join(dir,e.name); if(e.isDirectory()) walk(p,out); else if(/\.(ts|tsx|js|mjs|cjs)$/.test(e.name)) out.push(p);} return out; }
const files = roots.flatMap(r=>walk(r));
const rows=[];
for (const f of files) { const s=fs.readFileSync(f,"utf8"); const counts={}; let total=0; for(const t of terms){const m=s.match(new RegExp(t,"g")); if(m){counts[t]=m.length; total+=m.length;}} if(total) rows.push({file:f, total, counts}); }
rows.sort((a,b)=>b.total-a.total);
for(const r of rows.slice(0,60)) console.log(String(r.total).padStart(4)+"  "+r.file+"  "+JSON.stringify(r.counts));
console.log("files:", rows.length);
