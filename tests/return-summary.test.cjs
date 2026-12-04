const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const s={escapeHtml:x=>String(x).replaceAll('<','&lt;').replaceAll('>','&gt;'),fmt:n=>n.toFixed(2)};
vm.createContext(s);vm.runInContext(fs.readFileSync('frontend/ui/tx-render.js','utf8'),s);
test('return comment uses database cents and fractional quantities, not net display values',()=>{
 const tx={id:'line',type:'purchase',qty:1,total:999,returnSummary:{line_id:'line',kind:'purchase',returned_qty:'0.125',returned_amount:'33.33',remaining_qty:'0.875',remaining_amount:'66.66'}};
 const text=s.returnSummaryLabel(tx,99,99,'<PCS>');
 // One short line: what went back and what is left, each with its amount.
 assert.match(text,/Returned 0.125 &lt;PCS&gt; \(33.33\)/);assert.match(text,/Left 0.875 &lt;PCS&gt; \(66.66\)/);assert.doesNotMatch(text,/999/);
 tx.returnSummary.remaining_amount='0';assert.match(s.returnSummaryLabel(tx,1,0,'PCS'),/Left 0.875 PCS \(0.00\)/);
});
test('absent, invalid or wrong-line summaries never invent a remaining amount',()=>{
 for(const summary of [null,{line_id:'other',kind:'sale'},{line_id:'line',kind:'sale',returned_qty:1,returned_amount:20,remaining_qty:1,remaining_amount:null}]){
  const text=s.returnSummaryLabel({id:'line',type:'sale',total:100,returnSummary:summary},1,1,'PCS');
  assert.match(text,/amounts unavailable/);assert.doesNotMatch(text,/100.00/);
 }
});
test('the bill line adds up the database figures: returned in all, and the bill now',()=>{
 // Bill of 1000 after discount: 600 + 400. Returned 200 of the first, 50 of the second.
 const lines=[{returnSummary:{eligible_amount:'600',returned_amount:'200'}},{returnSummary:{eligible_amount:'400',returned_amount:'50'}}];
 assert.equal(s.billReturnFooter(lines),'↩️ Returned on this bill 250.00 · Bill now 750.00 (was 1000.00)');
 // Nothing returned, or a line without database figures: no line at all, never a guess.
 assert.equal(s.billReturnFooter([{returnSummary:{eligible_amount:'600',returned_amount:'0'}}]),'');
 assert.equal(s.billReturnFooter([lines[0],{returnSummary:null}]),'');
 // Bengali when the app is in Bengali.
 s.currentLang='bn';assert.equal(s.billReturnFooter(lines),'↩️ এই বিলে মোট ফেরত 250.00 · এখনকার বিল 750.00 (আসল 1000.00)');s.currentLang='en';
});
