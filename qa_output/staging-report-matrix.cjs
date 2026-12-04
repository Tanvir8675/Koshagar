const {chromium}=require('playwright');const fs=require('fs');
(async()=>{
 let browser;for(const host of ['127.0.0.1','[::1]']){try{browser=await chromium.connectOverCDP(`http://${host}:9225`,{timeout:3000});break;}catch{}}
 if(!browser)throw Error('Staging browser unavailable');
 const page=browser.contexts()[0].pages().find(p=>p.url()==='http://127.0.0.1:4174/');
 const results=await page.evaluate(async()=>{
 if(window.__KOSHAGAR_SUPABASE_URL!=='https://pntsyrtjjpdfdswxbufb.supabase.co')throw Error('Not staging');
 const results=[];const cents=n=>Math.round(Number(n)*100);const one=r=>Array.isArray(r)?r[0]:r;
 for(const shop of ['c6ae3df7-8d34-4291-a28f-5caadebf81be','33609dce-fc4d-4030-9bf6-5d1e3defc6a8']){
  const [anchors,ledger]=await Promise.all([
   KoshApi.selectAll('opening_cash','shop_id=eq.'+shop+'&select=cash_account_id,business_date,amount'),
   KoshApi.selectAll('cash_ledger','shop_id=eq.'+shop+'&select=cash_account_id,business_date,direction,amount')]);
  const beforeAnchor=a=>{
   const previous=anchors.filter(x=>x.cash_account_id===a.cash_account_id&&x.business_date<a.business_date).sort((x,y)=>y.business_date.localeCompare(x.business_date))[0];
   return (previous?cents(previous.amount):0)+ledger.filter(x=>x.cash_account_id===a.cash_account_id&&x.business_date<a.business_date&&(!previous||x.business_date>=previous.business_date)).reduce((n,x)=>n+(x.direction==='in'?1:-1)*cents(x.amount),0);
  };
  for(const [from,to] of [['2026-10-27','2026-10-27'],['2026-10-28','2026-10-28'],['2026-10-29','2026-10-29'],['2026-10-01','2026-10-29'],['2026-01-01','2026-10-29']]){
   const p={p_shop:shop,p_from:from,p_to:to};
   const [summary,breakdown,sales,profitRows,cashRows]=await Promise.all(['purchase_report_summary','purchase_report_breakdown','product_sales_summary','profit_summary','cash_summary'].map(fn=>KoshApi.rpc(fn,p)));
   const profit=one(profitRows),cash=one(cashRows),checks={};
   for(const key of ['products','categories','suppliers'])checks['purchase_'+key]=breakdown[key].reduce((n,r)=>n+cents(r.spend),0)===cents(summary.net_purchase_cost);
   checks.purchase_qty=Math.abs(breakdown.products.reduce((n,r)=>n+Number(r.qty),0)-Number(summary.net_qty))<0.0001;
   checks.sale_revenue=sales.reduce((n,r)=>n+cents(r.revenue),0)===cents(profit.net_revenue);
   const anchorChange=anchors.filter(a=>a.business_date>from&&a.business_date<=to).reduce((n,a)=>n+cents(a.amount)-beforeAnchor(a),0);
   checks.cash_change_with_opening_resets=cents(cash.total_in)-cents(cash.total_out)+anchorChange===cents(cash.net_cash_change);
   checks.cash_closing=cents(cash.opening_cash)+cents(cash.net_cash_change)===cents(cash.cash_in_hand);
   checks.purchase_cash=cents(cash.purchase_goods_out)+cents(cash.purchase_extra_out)+cents(cash.supplier_payment_out)-cents(cash.purchase_return_in)===cents(summary.net_cash_out);
   results.push({shop:shop===ACTIVE_SHOP_ID?'active QA':shop,from,to,checks});
  }
 }
 return results;
 });
 fs.writeFileSync('qa_output/staging-report-matrix-results.json',JSON.stringify(results,null,2));
 const failed=results.flatMap(r=>Object.entries(r.checks).filter(([,ok])=>!ok).map(([check])=>({shop:r.shop,from:r.from,to:r.to,check})));
 console.log(JSON.stringify({ranges:results.length,checks:results.reduce((n,r)=>n+Object.keys(r.checks).length,0),failed}));process.exit(failed.length?1:0);
})().catch(e=>{console.error(e.message);process.exit(1)});
