// Staging QA shop only. Runs every staging screen script that needs no admin
// PIN, one after another, and checks after each that the books are back at the
// QA baseline. Stops at the first script that leaves the books changed, so a
// later script never starts from a wrong position. Results: qa_output/run-all.json
const {spawnSync}=require('node:child_process');
const {chromium}=require('../qa_output/node_modules/playwright');
const fs=require('node:fs');
const BASE={qty:5,value:50,cash:141,receivable:29,payable:70};
const PIN_SCRIPTS=['verify-staging-cash-funding.cjs','verify-staging-loan-party.cjs','verify-staging-loan-undo.cjs'];
const only=process.argv.slice(2);
const scripts=fs.readdirSync(__dirname).filter(f=>/^verify-staging-.*\.cjs$/.test(f)&&!PIN_SCRIPTS.includes(f)&&(!only.length||only.includes(f))).sort();
const books=async()=>{const b=await chromium.connectOverCDP('http://127.0.0.1:9225');const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));
 const r=await p.evaluate(async()=>{const q='shop_id=eq.'+ACTIVE_SHOP_ID,c2=n=>Math.round(n*100)/100;const[s,c,d]=await Promise.all(['v_stock_value','cash_ledger','v_bill_balances'].map(t=>KoshApi.selectAll(t,q)));
  const side=k=>c2(d.filter(x=>x.direction===k).reduce((a,x)=>a+Number(x.balance),0));
  return {qty:s.reduce((a,x)=>a+Number(x.qty_in_lots),0),value:c2(s.reduce((a,x)=>a+Number(x.value),0)),cash:c2(c.reduce((a,x)=>a+(x.direction==='in'?1:-1)*Number(x.amount),0)),receivable:side('receivable'),payable:side('payable')};});
 await b.close().catch(()=>{});return r;};
// Each script starts on a clean screen: no cart, no draft, no open dialog, so a
// script that stopped half-way cannot hand the next one a leftover bill.
const resetScreen=async()=>{const b=await chromium.connectOverCDP('http://127.0.0.1:9225');const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));
 await p.evaluate(()=>{try{clearEntryBill();clearEntryDraft();}catch{}});await p.reload();await p.waitForFunction(()=>typeof data!=='undefined'&&Array.isArray(data.transactions),null,{timeout:60000});await p.waitForTimeout(2000);await b.close().catch(()=>{});};
(async()=>{
 const results=[];
 for(const f of scripts){
  await resetScreen();
  const t0=Date.now();
  const run=spawnSync(process.execPath,[`scripts/${f}`],{cwd:require('node:path').join(__dirname,'..'),encoding:'utf8',timeout:600000});
  const out=((run.stdout||'')+(run.stderr||'')).split('\n').filter(l=>l.trim()&&!/^\s+at /.test(l));
  const after=await books();const atBase=JSON.stringify(after)===JSON.stringify(BASE);
  const r={script:f,exit:run.status,seconds:Math.round((Date.now()-t0)/1000),booksAtBaseline:atBase,books:after,tail:out.slice(-4).map(l=>l.slice(0,220))};
  results.push(r);console.log(`${run.status===0?'PASS':'FAIL'} ${f} (${r.seconds}s) books ${atBase?'at baseline':'CHANGED '+JSON.stringify(after)}`);
  if(run.status!==0)console.log('   '+r.tail.join('\n   '));
  fs.writeFileSync('qa_output/run-all.json',JSON.stringify(results,null,1));
  if(!atBase){console.log('STOPPED: books are not at the baseline after '+f);break;}
 }
 const pass=results.filter(r=>r.exit===0).length;
 console.log(`SUMMARY: ${pass}/${results.length} scripts passed`);
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
