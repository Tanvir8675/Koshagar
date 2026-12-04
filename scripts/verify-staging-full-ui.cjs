// Staging QA shop only. Screen-side test of the features not covered by the
// earlier staging scripts: expenses, withdrawals, customer and supplier
// payments (add / edit / delete), stock adjustments, products, invoice, the
// dashboard figures, and invalid input on the entry form. Each case checks the
// database after the screen action, against hand-worked figures. Every case is
// recorded (PASS / FAIL / INFO) instead of stopping. Everything is undone
// through the screen and the books must end at the baseline.
// Baseline (hand): stock 5 / 50, cash 141, receivable 29 (QA Customer),
// payable 70 (QA Supplier).
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const LOG='qa_output/full-ui.log';
const log=(...x)=>{console.log(...x);fs.appendFileSync(LOG,new Date().toISOString()+' '+x.join(' ')+'\n');};
const BASE={qty:5,value:50,cash:141,receivable:29,payable:70};
const results=[];
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 const ready=async()=>{await p.waitForFunction(()=>typeof runEngineCommand==='function'&&window.ACTIVE_SHOP_ID&&window.KoshApi&&typeof data!=='undefined'&&Array.isArray(data.transactions),null,{timeout:60000});await p.waitForTimeout(2500);
  assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co','c6ae3df7-8d34-4291-a28f-5caadebf81be']);};
 await p.reload();await ready();
 const snap=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID,c2=n=>Math.round(n*100)/100;
  const[s,c,d]=await Promise.all(['v_stock_value','cash_ledger','v_bill_balances'].map(t=>KoshApi.selectAll(t,q)));
  const side=k=>c2(d.filter(x=>x.direction===k).reduce((a,x)=>a+Number(x.balance),0));
  return {qty:s.reduce((a,x)=>a+Number(x.qty_in_lots),0),value:c2(s.reduce((a,x)=>a+Number(x.value),0)),cash:c2(c.reduce((a,x)=>a+(x.direction==='in'?1:-1)*Number(x.amount),0)),receivable:side('receivable'),payable:side('payable')};
 });
 const dialog=p.locator('#actionResultDialog');
 // Messages can arrive one after another (a warning, then the database's answer); close them all.
 const close=async()=>{for(let i=0;i<5&&await dialog.isVisible();i++){await dialog.getByRole('button',{name:'OK',exact:true}).click();await p.waitForTimeout(500);}};
 // Every box that follows an action; kind is the LAST one (the final answer).
 const box=async(ms=45000)=>{await expect(dialog).toBeVisible({timeout:ms});const texts=[];let kind='';
  for(let i=0;i<5;i++){if(!(await dialog.isVisible()))break;kind=await dialog.getAttribute('data-kind');texts.push((await dialog.innerText()).replace(/\s+/g,' '));
   await dialog.getByRole('button',{name:'OK',exact:true}).click();await p.waitForTimeout(2500);}
  return {kind,text:texts.join(' || ')};};
 const confirmIfAsked=async()=>{const ok=p.locator('#appConfirmOkBtn');try{await ok.waitFor({state:'visible',timeout:3000});await ok.click();}catch{}};
 const record=(area,kind,name,ok,detail='')=>{results.push({area,kind,name,verdict:ok===null?'INFO':ok?'PASS':'FAIL',detail});log(ok===null?'INFO':ok?'PASS':'FAIL',area,kind,name,detail);};
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const plus=(o,d)=>{const r={...o};for(const k in d)r[k]=Math.round((r[k]+d[k])*100)/100;return r;};
 const run=async(area,kind,name,fn)=>{try{await fn();}catch(e){record(area,kind,name,false,'script error: '+String(e.message).split('\n')[0].slice(0,160));await close().catch(()=>{});}};
 // The funding dialog appears with the right shortage; it is then cancelled.
 const fundingAsked=async shortage=>{const m=p.locator('#purchaseFundingModal');await expect(m).toBeVisible();
  const t=(await m.innerText()).replace(/\s+/g,' ').slice(0,120);assert.equal(await p.locator('#pfShortage').innerText(),'৳'+shortage);
  await m.getByRole('button',{name:/Cancel/}).click();await expect(m).toBeHidden();await p.waitForTimeout(1500);return t+' | shortage ৳'+shortage;};
 const dash=async()=>{await close();await p.locator('#nav-dashboard').click();await p.waitForTimeout(600);};
 const today=await p.evaluate(()=>todayStr());

 await close();
 const base=await snap();log('Baseline',JSON.stringify(base));
 assert.deepEqual(base,BASE,'start from the QA baseline');

 // ============================== EXPENSES ==============================
 const expIds=()=>p.evaluate(()=>(data.extraExpenses||[]).map(e=>String(e.id)));
 let before=await expIds(), expId=null;
 await run('expense','normal','add 30: cash -30',async()=>{
  await dash();await p.locator('#expenseAmount').fill('30');await p.locator('#expenseNote').fill('QA UI expense');
  await p.locator('#expenseSaveBtn').click();const r=await box();
  const s=await snap();expId=(await expIds()).find(id=>!before.includes(id));
  record('expense','normal','add 30: cash -30',r.kind==='success'&&same(s,plus(base,{cash:-30}))&&!!expId,`${r.text} | ${JSON.stringify(s)}`);
  const shown=await p.locator('#dashExpensesList').innerText();
  record('expense','normal','the new expense is listed on the dashboard',/QA UI expense/.test(shown)&&/30/.test(shown));
 });
 await run('expense','normal','edit 30 to 40: cash -40',async()=>{
  await p.evaluate(id=>{startEditExpense(id);},expId);await p.waitForTimeout(800);
  await p.locator('#expenseAmount').fill('40');await p.locator('#expenseSaveBtn').click();const r=await box();
  const s=await snap();record('expense','normal','edit 30 to 40: cash -40',r.kind==='success'&&same(s,plus(base,{cash:-40})),`${r.text} | ${JSON.stringify(s)}`);
  expId=(await expIds()).find(id=>!before.includes(id));
 });
 await run('expense','normal','delete: cash back to baseline',async()=>{
  await dash();await p.locator(`button[onclick="deleteExtraExpense('${expId}')"]`).first().click();await confirmIfAsked();const r=await box();
  const s=await snap();record('expense','normal','delete: cash back to baseline',r.kind==='success'&&same(s,base),`${r.text} | ${JSON.stringify(s)}`);
 });
 await run('expense','invalid','empty amount is refused, nothing saved',async()=>{
  await dash();await p.locator('#expenseAmount').fill('');await p.locator('#expenseNote').fill('QA empty');await p.locator('#expenseSaveBtn').click();
  const r=await box(8000);const s=await snap();record('expense','invalid','empty amount is refused, nothing saved',r.kind!=='success'&&same(s,base),r.text);
 });
 await run('expense','critical','an expense larger than the drawer is refused',async()=>{
  await dash();await p.locator('#expenseAmount').fill('500');await p.locator('#expenseNote').fill('QA too big');await p.locator('#expenseSaveBtn').click();
  // User rule: the drawer cannot pay what it does not hold - the app asks where the
  // rest comes from (shortage 500 - 141 = 359). Cancelling saves nothing.
  const t=await fundingAsked(359);const s=await snap();record('expense','critical','an expense larger than the drawer asks where the money comes from; Cancel saves nothing',same(s,base),t);
 });

 // ============================= WITHDRAWALS =============================
 const wdIds=()=>p.evaluate(()=>(data.cashWithdrawals||[]).map(e=>String(e.id)));
 before=await wdIds();let wdId=null;
 await run('withdrawal','normal','withdraw 10: cash -10',async()=>{
  await dash();await p.locator('#withdrawalAmount').fill('10');await p.locator('#withdrawalReason').fill('QA UI withdrawal');
  await p.locator('#withdrawalSaveBtn').click();const r=await box();
  const s=await snap();wdId=(await wdIds()).find(id=>!before.includes(id));
  record('withdrawal','normal','withdraw 10: cash -10',r.kind==='success'&&same(s,plus(base,{cash:-10}))&&!!wdId,`${r.text} | ${JSON.stringify(s)}`);
 });
 await run('withdrawal','normal','edit 10 to 15: cash -15',async()=>{
  await p.evaluate(id=>{startEditWithdrawal(id);},wdId);await p.waitForTimeout(800);
  await p.locator('#withdrawalAmount').fill('15');await p.locator('#withdrawalSaveBtn').click();const r=await box();
  const s=await snap();record('withdrawal','normal','edit 10 to 15: cash -15',r.kind==='success'&&same(s,plus(base,{cash:-15})),`${r.text} | ${JSON.stringify(s)}`);
  wdId=(await wdIds()).find(id=>!before.includes(id));
 });
 await run('withdrawal','normal','delete: cash back to baseline',async()=>{
  await dash();await p.locator(`button[onclick="deleteCashWithdrawal('${wdId}')"]`).first().click();await confirmIfAsked();const r=await box();
  const s=await snap();record('withdrawal','normal','delete: cash back to baseline',r.kind==='success'&&same(s,base),`${r.text} | ${JSON.stringify(s)}`);
 });
 await run('withdrawal','critical','withdrawing more than the drawer is refused',async()=>{
  await dash();await p.locator('#withdrawalAmount').fill('142');await p.locator('#withdrawalReason').fill('QA too big');await p.locator('#withdrawalSaveBtn').click();
  const t=await fundingAsked(1);const s=await snap();record('withdrawal','critical','withdrawing more than the drawer asks where the money comes from; Cancel saves nothing',same(s,base),t);
 });

 // ========================== CUSTOMER PAYMENTS ==========================
 const custCredit=()=>p.evaluate(()=>(data.credits||[]).find(c=>c.customerPhone==='01700000002'&&getCreditDue(c)>0.001)?.id);
 const payIds=()=>p.evaluate(()=>(data.payments||[]).map(x=>String(x.id)));
 before=await payIds();let payId=null;
 const openCust=async()=>{await close();await p.locator('#nav-credit').click();await p.locator('#creditModeCustomer').click();await p.waitForTimeout(600);};
 await run('payment','normal','customer pays 9 of 29: owes 20, cash +9',async()=>{
  await openCust();const cid=await custCredit();await p.locator(`button[onclick="openPayModal('${cid}')"]`).first().click();
  await p.locator('#pmAmount').fill('9');await p.locator('#pmNote').fill('QA UI payment');await p.locator('#payModal button[onclick="savePayment()"]').click();
  const r=await box();const s=await snap();payId=(await payIds()).find(id=>!before.includes(id));
  record('payment','normal','customer pays 9 of 29: owes 20, cash +9',r.kind==='success'&&same(s,plus(base,{cash:9,receivable:-9}))&&!!payId,`${r.text} | ${JSON.stringify(s)}`);
 });
 await run('payment','normal','edit the payment 9 to 4: owes 25, cash +4',async()=>{
  await openCust();await p.evaluate(id=>{editPaymentEntry(id,'customer');},payId);await p.locator('#editPmAmount').fill('4');
  await p.locator('#editPayModal button[onclick="saveEditPayment()"]').click();const r=await box();const s=await snap();
  record('payment','normal','edit the payment 9 to 4: owes 25, cash +4',r.kind==='success'&&same(s,plus(base,{cash:4,receivable:-4})),`${r.text} | ${JSON.stringify(s)}`);
  payId=(await payIds()).find(id=>!before.includes(id));
 });
 await run('payment','normal','delete the payment: back to baseline',async()=>{
  await openCust();await p.evaluate(id=>{deletePaymentEntry(id,'customer');},payId);await confirmIfAsked();const r=await box();const s=await snap();
  record('payment','normal','delete the payment: back to baseline',r.kind==='success'&&same(s,base),`${r.text} | ${JSON.stringify(s)}`);
 });
 await run('payment','invalid','paying 30 against 29 owed is refused',async()=>{
  await openCust();const cid=await custCredit();await p.locator(`button[onclick="openPayModal('${cid}')"]`).first().click();
  await p.locator('#pmAmount').fill('30');await p.locator('#payModal button[onclick="savePayment()"]').click();
  const err=(await p.locator('#pmError').innerText().catch(()=>'')).trim();let r={kind:'',text:''};if(await dialog.isVisible())r=await box();
  const s=await snap();record('payment','invalid','paying 30 against 29 owed is refused',r.kind!=='success'&&same(s,base),err||r.text);
  await p.evaluate(()=>closePayModal());
 });
 await run('payment','invalid','paying 0 is refused',async()=>{
  await openCust();const cid=await custCredit();await p.locator(`button[onclick="openPayModal('${cid}')"]`).first().click();
  await p.locator('#pmAmount').fill('0');await p.locator('#payModal button[onclick="savePayment()"]').click();
  const err=(await p.locator('#pmError').innerText().catch(()=>'')).trim();let r={kind:'',text:''};if(await dialog.isVisible())r=await box();
  const s=await snap();record('payment','invalid','paying 0 is refused',r.kind!=='success'&&same(s,base),err||r.text);
  await p.evaluate(()=>closePayModal());
 });

 // ========================== SUPPLIER PAYMENTS ==========================
 const suppCredit=()=>p.evaluate(()=>(data.supplierCredits||[]).find(c=>!c.isLoan&&c.supplierPhone==='01700000001'&&getSupplierDue(c)>0.001)?.id);
 const spIds=()=>p.evaluate(()=>(data.supplierPayments||[]).map(x=>String(x.id)));
 before=await spIds();let spId=null;
 const openSupp=async()=>{await close();await p.locator('#nav-credit').click();await p.locator('#creditModeSupplier').click();await p.waitForTimeout(600);};
 await run('payment','normal','pay the supplier 20 of 70: owed 50, cash -20',async()=>{
  await openSupp();const sid=await suppCredit();await p.locator(`button[onclick="openSupplierPayModal('${sid}')"]`).first().click();
  await p.locator('#supPmAmount').fill('20');await p.locator('#supPayModal button[onclick="saveSupplierPayment()"]').click();
  const r=await box();const s=await snap();spId=(await spIds()).find(id=>!before.includes(id));
  record('payment','normal','pay the supplier 20 of 70: owed 50, cash -20',r.kind==='success'&&same(s,plus(base,{cash:-20,payable:-20}))&&!!spId,`${r.text} | ${JSON.stringify(s)}`);
 });
 await run('payment','normal','delete the supplier payment: back to baseline',async()=>{
  await openSupp();await p.evaluate(id=>{deletePaymentEntry(id,'supplier');},spId);await confirmIfAsked();const r=await box();const s=await snap();
  record('payment','normal','delete the supplier payment: back to baseline',r.kind==='success'&&same(s,base),`${r.text} | ${JSON.stringify(s)}`);
 });
 await run('payment','invalid','paying the supplier 71 against 70 owed is refused',async()=>{
  await openSupp();const sid=await suppCredit();await p.locator(`button[onclick="openSupplierPayModal('${sid}')"]`).first().click();
  await p.locator('#supPmAmount').fill('71');await p.locator('#supPayModal button[onclick="saveSupplierPayment()"]').click();
  let r={kind:'',text:''};await p.waitForTimeout(1500);if(await dialog.isVisible())r=await box();
  const err=(await p.locator('#supPayModal .pay-error').innerText().catch(()=>'')).trim();
  const s=await snap();record('payment','invalid','paying the supplier 71 against 70 owed is refused',r.kind!=='success'&&same(s,base),err||r.text);
  await p.evaluate(()=>closeSupplierPayModal());
 });

 // =========================== STOCK ADJUSTMENTS ===========================
 const adjIds=()=>p.evaluate(()=>data.transactions.filter(t=>t.type==='adjustment').map(t=>String(t.id)));
 const openAdj=async()=>{await close();await p.locator('#nav-stock').click();await p.waitForTimeout(600);
  if(!(await p.locator('#adjSaveBtn').isVisible())){if(await p.locator('#stockManagementToggle').isVisible())await p.locator('#stockManagementToggle').click();
   if(!(await p.locator('#adjSaveBtn').isVisible()))await p.locator('#toggleAdjFormBtn').click();}};
 const fillAdj=async(type,qty,value)=>{await openAdj();await p.locator('#cdInput_adjProduct').click();await p.locator('#cdList_adjProduct').getByText('QA Test Widget',{exact:true}).click();
  await p.locator('#adjType').selectOption(type);await p.locator('#adjQty').fill(qty);if(value!=null)await p.locator('#adjValue').fill(value);await p.locator('#adjNote').fill('QA UI adjustment');
  await p.locator('#adjSaveBtn').click();};
 before=await adjIds();
 await run('adjustment','normal','damage 1: stock 4, value 40',async()=>{
  await fillAdj('damage','1');const r=await box();const s=await snap();
  record('adjustment','normal','damage 1: stock 4, value 40',r.kind==='success'&&same(s,plus(base,{qty:-1,value:-10})),`${r.text} | ${JSON.stringify(s)}`);
 });
 await run('adjustment','normal','delete the damage: back to baseline',async()=>{
  const id=(await adjIds()).find(x=>!before.includes(x));await openAdj();await p.evaluate(id=>{deleteStockAdjustment(id);},id);await confirmIfAsked();const r=await box();const s=await snap();
  record('adjustment','normal','delete the damage: back to baseline',r.kind==='success'&&same(s,base),`${r.text} | ${JSON.stringify(s)}`);
 });
 await run('adjustment','normal','found 2 at 10: stock 7, value 70',async()=>{
  before=await adjIds();await fillAdj('correction_in','2','10');const r=await box();const s=await snap();
  record('adjustment','normal','found 2 at 10: stock 7, value 70',r.kind==='success'&&same(s,plus(base,{qty:2,value:20})),`${r.text} | ${JSON.stringify(s)}`);
  const id=(await adjIds()).find(x=>!before.includes(x));await openAdj();await p.evaluate(id=>{deleteStockAdjustment(id);},id);await confirmIfAsked();const r2=await box();
  record('adjustment','normal','delete the found stock: back to baseline',r2.kind==='success'&&same(await snap(),base),r2.text);
 });
 await run('adjustment','invalid','damaging more than the stock is refused',async()=>{
  await fillAdj('damage','99');const r=await box();const s=await snap();
  record('adjustment','invalid','damaging more than the stock is refused',r.kind!=='success'&&same(s,base),r.text);
 });

 // =============================== PRODUCTS ===============================
 const pname='QA UI Product '+Date.now().toString().slice(-6);
 const openProducts=async()=>{await close();await p.locator('#nav-products').click();await p.waitForTimeout(600);};
 await run('product','normal','add a product',async()=>{
  await openProducts();await p.locator('#cdInput_pName').fill(pname);await p.keyboard.press('Escape');await p.locator('h2,h1,.page-title').first().click().catch(()=>{});
  await p.locator('button[onclick="addProduct()"]').first().click();const r=await box();
  const rows=await p.evaluate(async n=>KoshApi.select('products','shop_id=eq.'+ACTIVE_SHOP_ID+'&name=eq.'+encodeURIComponent(n)+'&select=id'),pname);
  record('product','normal','add a product',r.kind==='success'&&rows.length===1,r.text);
 });
 await run('product','invalid','the same name again is refused',async()=>{
  await openProducts();await p.locator('#cdInput_pName').fill(pname);await p.keyboard.press('Escape');await p.locator('h2,h1,.page-title').first().click().catch(()=>{});
  await p.locator('button[onclick="addProduct()"]').first().click();const r=await box();
  const rows=await p.evaluate(async n=>KoshApi.select('products','shop_id=eq.'+ACTIVE_SHOP_ID+'&name=eq.'+encodeURIComponent(n)+'&select=id'),pname);
  record('product','invalid','the same name again is refused',r.kind!=='success'&&rows.length===1,r.text);
 });
 await run('product','invalid','an empty name is refused',async()=>{
  await openProducts();await p.locator('#cdInput_pName').fill('');await p.keyboard.press('Escape');await p.locator('h2,h1,.page-title').first().click().catch(()=>{});await p.locator('button[onclick="addProduct()"]').first().click();const r=await box();
  record('product','invalid','an empty name is refused',r.kind!=='success',r.text);
 });
 await run('product','normal','delete the new product',async()=>{
  const id=await p.evaluate(n=>(data.products.find(x=>x.name===n)||{}).id,pname);await openProducts();
  await p.evaluate(id=>{deleteProduct(id);},id);await confirmIfAsked();const r=await box();
  const rows=await p.evaluate(async n=>KoshApi.select('products','shop_id=eq.'+ACTIVE_SHOP_ID+'&name=eq.'+encodeURIComponent(n)+'&select=id,is_active'),pname);
  record('product','normal','delete the new product',r.kind==='success'&&(rows.length===0||rows[0].is_active===false),`${r.text} | ${JSON.stringify(rows)}`);
 });

 // ====================== ENTRY FORM: INVALID INPUT ======================
 const posted=()=>p.evaluate(async()=>(await KoshApi.selectAll('sales','shop_id=eq.'+ACTIVE_SHOP_ID+'&status=eq.posted&select=id')).length);
 const sales0=await posted();
 const saleForm=async(qty,price,phone)=>{await close();await p.locator('#nav-entry').click();await p.locator('#btnSale').click();
  await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();
  await p.locator('#eQty').fill(qty);await p.locator('#ePrice').fill(price);await p.locator('#eSaleCustomer').fill('QA Customer');await p.locator('#eSaleCustomerPhone').fill(phone);await p.locator('#eSaleCustomerPhone').press('Tab');await p.waitForTimeout(400);};
 for(const [name,qty,price,credit,phone] of [
   ['a sale with no quantity is refused','','10',false,'01700000002'],
   ['a sale with no price is refused','1','',false,'01700000002'],
   ['selling more than the stock is refused','6','10',false,'01700000002'],
   ['a credit sale without a phone is refused','1','10',true,''],
   ['receiving more than the bill is refused','1','10',true,'01700000002']]){
  await run('entry','invalid',name,async()=>{
   await saleForm(qty,price,phone);
   if(credit){await p.locator('label.toggle-switch:has(#isCreditSale)').click();if(name.startsWith('receiving'))await p.locator('#ePaidAmt').fill('15');}
   await p.locator('#saveBtn').click();const r=await box();const s=await snap();
   record('entry','invalid',name,r.kind!=='success'&&same(s,base)&&(await posted())===sales0,r.text);
   if(credit)await p.locator('label.toggle-switch:has(#isCreditSale)').click();
  });
 }

 // ======================= SCREEN FIGURES = DATABASE ======================
 await run('screen','critical','dashboard cash in hand = the database (141)',async()=>{
  await dash();const t=(await p.locator('#page-dashboard').innerText()).replace(/\s+/g,' ');
  record('screen','critical','dashboard cash in hand = the database (141)',/Cash in Hand[^৳]{0,40}৳\s?141\b/i.test(t),t.match(/Cash in Hand.{0,60}/i)?.[0]||'not found');
 });
 await run('screen','critical','credit page customer due = the database (29)',async()=>{
  await openCust();const t=(await p.locator('#page-credit').innerText()).replace(/\s+/g,' ');
  record('screen','critical','credit page customer due = the database (29)',/৳\s?29\b/.test(t),t.slice(0,160));
 });
 await run('screen','critical','credit page supplier due = the database (70)',async()=>{
  await openSupp();const t=(await p.locator('#page-credit').innerText()).replace(/\s+/g,' ');
  record('screen','critical','credit page supplier due = the database (70)',/৳\s?70\b/.test(t),t.slice(0,160));
 });
 await run('screen','critical','stock page shows 5 QA Test Widget',async()=>{
  await close();await p.reload();await ready();await close();await p.locator('#nav-stock').click();await p.waitForTimeout(1500);const t=(await p.locator('#page-stock').innerText()).replace(/\s+/g,' ');
  const m=t.match(/QA Test Widget.{0,80}/);record('screen','critical','stock page shows 5 QA Test Widget',!!m&&/\b5\b/.test(m[0]),m?.[0]||'not found');
 });
 await run('invoice','critical','an invoice shows the database settlement',async()=>{
  const tx=await p.evaluate(()=>data.transactions.find(t=>t.type==='sale'&&t.customerPhone==='01700000002'));
  if(!tx){record('invoice','critical','an invoice shows the database settlement',null,'no QA Customer sale on record');return;}
  const st=await p.evaluate(async b=>KoshApi.rpc('invoice_settlement',{p_shop:ACTIVE_SHOP_ID,p_kind:'sale',p_number:b}),tx.billId);
  await p.evaluate(t=>{openInvoiceFromTx(t);},tx.id);await p.waitForTimeout(2500);
  const t=(await p.locator('body').innerText()).replace(/\s+/g,' ');
  const due=Number(st.due).toLocaleString('en-US',{maximumFractionDigits:2});
  record('invoice','critical','an invoice shows the database settlement',t.includes(String(st.total))||t.includes(due),`db ${JSON.stringify(st)}`);
  await p.evaluate(()=>{try{closeInvoiceModal()}catch{}});
 });

 // ================================ END ================================
 await close();const end=await snap();log('End',JSON.stringify(end));
 record('books','critical','everything undone: books equal the baseline',same(end,base),JSON.stringify(end));
 const n=k=>results.filter(r=>r.verdict===k).length;
 log(`SUMMARY: ${n('PASS')} pass, ${n('FAIL')} fail, ${n('INFO')} info`);
 fs.writeFileSync('qa_output/full-ui-results.json',JSON.stringify(results,null,1));
 process.exit(n('FAIL')?1:0);
})().catch(e=>{console.error(e.stack);process.exit(2);});
