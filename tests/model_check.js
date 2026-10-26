const fs=require('fs'),path=require('path');
const E=require('../js/engine.js'),M=require('../js/model.js');
const raw=JSON.parse(fs.readFileSync(path.join(__dirname,'synthetic.json'),'utf8'));
const r=E.run(raw,{windowMin:5,smooth:true});
const y=r.wins.map(w=>w.label==='OCCUPIED'?1:0), X=r.wins.map(w=>E.FEATURES.map(c=>w.feats[c]));
console.log('prior model on labelled windows:',JSON.stringify(Object.fromEntries(Object.entries(r.metrics).map(([k,v])=>[k,+(+v).toFixed(3)]))));
let t=Date.now(); const cv=M.crossValidate(X,y,{rounds:120,depth:4},4,42); console.log('JS GBT 4-fold CV:',JSON.stringify(Object.fromEntries(Object.entries(cv).map(([k,v])=>[k,+v.toFixed(3)]))),(Date.now()-t)+'ms');
if(process.argv[2]){ // verify exported xgboost json scores like python
  const m=JSON.parse(fs.readFileSync(process.argv[2],'utf8')); const p=X.map(x=>M.predict(m,x));
  const mm=M.metricsOf(y,p); console.log('xgboost json via JS (train set):',JSON.stringify(Object.fromEntries(Object.entries(mm).map(([k,v])=>[k,+v.toFixed(3)]))));
  fs.writeFileSync(process.argv[2]+'.probs.json',JSON.stringify(p.slice(0,5)));
  console.log('first probs',p.slice(0,5).map(v=>v.toFixed(5)).join(' '));
}
