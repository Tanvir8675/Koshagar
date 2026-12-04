const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const s={escapeHtml:x=>String(x).replaceAll('<','&lt;').replaceAll('>','&gt;'),fmt:n=>n.toFixed(2)};
vm.createContext(s);vm.runInContext(fs.readFileSync('frontend/ui/tx-render.js','utf8'),s);
test('return comment uses database cents and fractional quantities, not net display values',()=>{
 const tx={id:'line',type:'purchase',qty:1,total:999,returnSummary:{line_id:'line',kind:'purchase',returned_qty:'0.125',returned_amount:'33.33',remaining_qty:'0.875',remaining_amount:'66.66'}};
 const text=s.returnSummaryLabel(tx,99,99,'<PCS>');
 assert.match(text,/Returned: 0.125 &lt;PCS&gt;/);assert.match(text,/33.33/);assert.match(text,/Remaining: 0.875/);assert.match(text,/66.66 \(not bill due\)/);assert.doesNotMatch(text,/999/);
 tx.returnSummary.remaining_amount='0';assert.match(s.returnSummaryLabel(tx,1,0,'PCS'),/0.00 \(not bill due\)/);
});
test('absent, invalid or wrong-line summaries never invent a remaining amount',()=>{
 for(const summary of [null,{line_id:'other',kind:'sale'},{line_id:'line',kind:'sale',returned_qty:1,returned_amount:20,remaining_qty:1,remaining_amount:null}]){
  const text=s.returnSummaryLabel({id:'line',type:'sale',total:100,returnSummary:summary},1,1,'PCS');
  assert.match(text,/amounts unavailable/);assert.doesNotMatch(text,/100.00/);
 }
});
