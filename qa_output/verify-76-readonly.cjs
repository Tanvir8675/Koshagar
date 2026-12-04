const {chromium}=require('playwright');
(async()=>{
 let browser;for(const host of ['127.0.0.1','[::1]']){try{browser=await chromium.connectOverCDP(`http://${host}:9225`,{timeout:3000});break;}catch{}}
 const page=browser.contexts()[0].pages().find(p=>p.url()==='http://127.0.0.1:4174/');
 const result=await page.evaluate(async()=>{
 if(window.__KOSHAGAR_SUPABASE_URL!=='https://pntsyrtjjpdfdswxbufb.supabase.co')throw Error('Not staging');
 const payload={p_shop:ACTIVE_SHOP_ID,p_from:'2026-10-28',p_to:'2026-10-28'};
 const [summary,breakdown]=await Promise.all([KoshApi.rpc('purchase_report_summary',payload),KoshApi.rpc('purchase_report_breakdown',payload)]);
 return {cost:Number(summary.net_purchase_cost),totals:Object.fromEntries(['products','categories','suppliers'].map(key=>[key,breakdown[key].reduce((sum,row)=>sum+Math.round(Number(row.spend)*100),0)/100]))};
 });
 if(Object.values(result.totals).some(n=>n!==result.cost))throw Error('Breakdown mismatch');
 console.log(JSON.stringify(result));process.exit(0);
})().catch(e=>{console.error(e.message);process.exit(1)});
