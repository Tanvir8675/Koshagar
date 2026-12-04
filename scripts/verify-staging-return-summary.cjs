// Authenticated staging API -> actual loader -> actual formatter integration.
// Does not switch books, inject transactions, or write business records.
const {chromium}=require('../qa_output/node_modules/playwright');
const assert=require('node:assert/strict');
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));
 const result=await p.evaluate(async()=>{
  if(window.__KOSHAGAR_SUPABASE_URL!=='https://pntsyrtjjpdfdswxbufb.supabase.co')throw Error('Wrong project');
  const shop='33609dce-fc4d-4030-9bf6-5d1e3defc6a8',target={};
  const activeBefore=window.ACTIVE_SHOP_ID;
  await KoshLoad.loadInto(target,shop);
  const summaries=await KoshApi.selectAll('v_return_line_summary','shop_id=eq.'+shop+'&returned_qty=gt.0');
  if(!summaries.length)throw Error('Expected restored return fixtures');
  let partial=0,full=0,sales=0,purchases=0;
  for(const s of summaries){
   const t=target.transactions.find(t=>t.id===s.line_id&&t.type===s.kind);
   if(!t)throw Error('Original transaction missing');
   for(const key of ['shop_id','line_id','kind','returned_qty','returned_amount','remaining_qty','remaining_amount']){
    if(t.returnSummary?.[key]!==s[key])throw Error('Loader summary differs: '+key);
   }
   const label=returnSummaryLabel(t,s.returned_qty,s.remaining_qty,'PCS');
   // The one-line note (user's choice, 2026-12-04): returned and left, each with its database amount.
   if(!label.includes('('+fmt(Number(s.returned_amount))+')')||!label.includes('Left '+Number(s.remaining_qty)+' PCS ('+fmt(Number(s.remaining_amount))+')'))throw Error('Formatter differs from database: '+label);
   if(Number(s.remaining_qty)===0)full++;else partial++;
   if(s.kind==='sale')sales++;else purchases++;
  }
  if(window.ACTIVE_SHOP_ID!==activeBefore)throw Error('Active books changed');
  return {checked:summaries.length,partial,full,sales,purchases,activeBooksUnchanged:true};
 });
 assert.ok(result.partial&&result.full&&result.sales&&result.purchases);
 console.log('PASS staging return-summary loader/formatter integration:',JSON.stringify(result));
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
