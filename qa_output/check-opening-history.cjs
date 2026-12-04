const {chromium}=require('playwright');
(async()=>{
 let b;for(const host of ['127.0.0.1','[::1]'])try{b=await chromium.connectOverCDP(`http://${host}:9225`,{timeout:3000});break;}catch{}
 const p=b.contexts()[0].pages().find(p=>p.url()==='http://127.0.0.1:4174/');
 const r=await p.evaluate(async()=>{
 if(window.__KOSHAGAR_SUPABASE_URL!=='https://pntsyrtjjpdfdswxbufb.supabase.co')throw Error('Not staging');
 const shop='33609dce-fc4d-4030-9bf6-5d1e3defc6a8';
 const rows=await KoshApi.selectAll('opening_cash','shop_id=eq.'+shop+'&select=cash_account_id,business_date,amount&order=business_date.asc');
 return {openingEntries:rows,firstLedger:await KoshApi.select('cash_ledger','shop_id=eq.'+shop+'&select=business_date&order=business_date.asc&limit=1')};
 });console.log(JSON.stringify(r));process.exit(0);
})().catch(e=>{console.error(e.message);process.exit(1)});
