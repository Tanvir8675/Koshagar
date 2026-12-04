// Staging QA shop only. Negative and over-limit values typed into every money
// or quantity box on the screen. Each must be refused - by the screen or by the
// database - and nothing may be saved: the books must stay at the baseline and
// no new document may appear. Every case is recorded (PASS / FAIL).
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/limits-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
const BASE={qty:5,value:50,cash:141,receivable:29,payable:70};
const results=[];
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(12000);
 const ready=async()=>{await p.waitForFunction(()=>typeof runEngineCommand==='function'&&window.ACTIVE_SHOP_ID&&window.KoshApi&&typeof data!=='undefined'&&Array.isArray(data.transactions),null,{timeout:60000});await p.waitForTimeout(2500);
  assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co','c6ae3df7-8d34-4291-a28f-5caadebf81be']);};
 await p.reload();await ready();
 // Books plus a count of every document kind, so "nothing saved" covers more than money.
 const snap=()=>p.evaluate(async()=>{
  const q='shop_id=eq.'+ACTIVE_SHOP_ID,c2=n=>Math.round(n*100)/100;
  const[s,c,d]=await Promise.all(['v_stock_value','cash_ledger','v_bill_balances'].map(t=>KoshApi.selectAll(t,q)));
  const side=k=>c2(d.filter(x=>x.direction===k).reduce((a,x)=>a+Number(x.balance),0));
  const n=async t=>(await KoshApi.selectAll(t,q+'&select=id')).length;
  return {qty:s.reduce((a,x)=>a+Number(x.qty_in_lots),0),value:c2(s.reduce((a,x)=>a+Number(x.value),0)),cash:c2(c.reduce((a,x)=>a+(x.direction==='in'?1:-1)*Number(x.amount),0)),receivable:side('receivable'),payable:side('payable'),
   docs:[await n('sales'),await n('purchases'),await n('returns'),await n('payments'),await n('expenses'),await n('cash_withdrawals'),await n('capital_movements'),await n('loans'),await n('adjustments')].join('/')};
 });
 const dialog=p.locator('#actionResultDialog');
 const close=async()=>{for(let i=0;i<5&&await dialog.isVisible();i++){await dialog.getByRole('button',{name:'OK',exact:true}).click();await p.waitForTimeout(400);}};
 // Whatever the screen says after the action: boxes, inline errors, or an open funding dialog.
 const outcome=async()=>{await p.waitForTimeout(2500);const texts=[];let kind='';
  for(let i=0;i<5&&await dialog.isVisible();i++){kind=await dialog.getAttribute('data-kind');texts.push((await dialog.innerText()).replace(/\s+/g,' '));await dialog.getByRole('button',{name:'OK',exact:true}).click();await p.waitForTimeout(1500);}
  for(const id of ['pmError','supPmError','pfError','loanPayError'])texts.push(((await p.locator('#'+id).innerText().catch(()=>''))||'').trim());
  return {kind,text:texts.filter(Boolean).join(' || ')};};
 const tidy=async()=>{await close();await p.evaluate(()=>{for(const f of ['closePayModal','closeSupplierPayModal','closeEditPayModal','cancelEditTx','cancelEditExpense','cancelEditWithdrawal','clearEntryBill'])try{window[f]&&window[f]()}catch{}
  try{closePurchaseFundingModal(null)}catch{}try{clearEntryDraft()}catch{}
  // Leave no toggle or typed amount behind for the next case.
  for(const id of ['isCreditSale','isPartialPay']){const el=document.getElementById(id);if(el&&el.checked){el.checked=false;el.dispatchEvent(new Event('change'));}}
  for(const id of ['ePaidAmt','eSupplierPaid','eQty','ePrice'])try{document.getElementById(id).value=''}catch{}});};
 let base;
 const check=async(area,name,act)=>{
  try{await act();const r=await outcome();const s=await snap();const ok=r.kind!=='success'&&JSON.stringify(s)===JSON.stringify(base);
   results.push({area,name,verdict:ok?'PASS':'FAIL',detail:r.text});log(ok?'PASS':'FAIL',area,name,'|',r.text.slice(0,170),ok?'':JSON.stringify(s));}
  catch(e){results.push({area,name,verdict:'FAIL',detail:'script: '+e.message.split('\n')[0]});log('FAIL',area,name,'| script:',e.message.split('\n')[0].slice(0,150));}
  await tidy();
 };
 const dash=async()=>{await close();await p.locator('#nav-dashboard').click();await p.waitForTimeout(500);};
 const entry=async(type)=>{await close();await p.locator('#nav-entry').click();await p.locator(type).click();await p.waitForTimeout(300);};
 const pick=async()=>{await p.locator('#cdInput_eProduct').click();await p.locator('#cdList_eProduct').getByText('QA Test Widget',{exact:true}).click();};
 const customer=async(phone='01700000002')=>{await p.locator('#eSaleCustomer').fill('QA Customer');await p.locator('#eSaleCustomerPhone').fill(phone);await p.locator('#eSaleCustomerPhone').press('Tab');await p.waitForTimeout(300);};

 await close();base=await snap();log('Baseline',JSON.stringify(base));
 assert.deepEqual({...base,docs:undefined},{...BASE,docs:undefined});

 // ---- Entry form: sale ----
 for(const [name,qty,price] of [['sale: negative quantity','-1','10'],['sale: negative price','1','-10'],['sale: quantity 0','0','10'],['sale: more than the stock','6','10']])
  await check('sale',name,async()=>{await entry('#btnSale');await pick();await p.locator('#eQty').fill(qty);await p.locator('#ePrice').fill(price);await customer();await p.locator('#saveBtn').click();});
 await check('sale','credit sale: negative amount received',async()=>{await entry('#btnSale');await pick();await p.locator('#eQty').fill('1');await p.locator('#ePrice').fill('10');await customer();
  await p.locator('label.toggle-switch:has(#isCreditSale)').click();await p.locator('#ePaidAmt').fill('-5');await p.locator('#saveBtn').click();});
 for(const [name,type,val] of [['bill: discount 150%','percent','150'],['bill: negative discount %','percent','-10'],['bill: negative discount amount','amount','-5'],['bill: discount larger than the bill','amount','50']])
  await check('sale',name,async()=>{await entry('#btnSale');await pick();await p.locator('#eQty').fill('1');await p.locator('#ePrice').fill('20');await customer();
   await p.getByRole('button',{name:'➕ Add Item To Bill'}).click();await close();
   await p.locator('#entryBillDiscountType').selectOption(type);await p.locator('#entryBillDiscountValue').fill(val);await p.locator('#entryBillDiscountValue').press('Tab');
   await p.locator('#saveBtn').click();});
 // ---- Entry form: purchase ----
 for(const [name,qty,price] of [['purchase: negative quantity','-1','10'],['purchase: negative price','1','-10']])
  await check('purchase',name,async()=>{await entry('#btnBuy');await pick();await p.locator('#eQty').fill(qty);await p.locator('#ePrice').fill(price);
   await p.locator('#eSupplier').fill('QA Supplier');await p.locator('#eSupplierPhone').fill('01700000001');await p.locator('#eSupplierPhone').press('Tab');await p.locator('#saveBtn').click();});
 await check('purchase','purchase: negative amount paid now',async()=>{await entry('#btnBuy');await pick();await p.locator('#eQty').fill('1');await p.locator('#ePrice').fill('10');
  await p.locator('#eSupplier').fill('QA Supplier');await p.locator('#eSupplierPhone').fill('01700000001');await p.locator('#eSupplierPhone').press('Tab');
  await p.locator('label.toggle-switch:has(#isPartialPay)').click();await p.locator('#eSupplierPaid').fill('-5');await p.locator('#saveBtn').click();});
 // ---- Returns against the QA Customer's sale (5 sold) ----
 const qaSale=await p.evaluate(()=>data.transactions.find(t=>t.type==='sale'&&t.customerPhone==='01700000002'));
 for(const [name,qty] of [['return: negative quantity','-1'],['return: more than was sold','6'],['return: quantity 0','0']])
  await check('return',name,async()=>{await entry('#btnSaleReturn');await p.locator('#linkedTxSearch').fill(qaSale.billId);await p.locator('#linkedTxResults > div').first().click();
   await p.locator('#eQty').fill(qty);await p.locator('#saveBtn').click();});
 // ---- Edit form on that sale line ----
 for(const [name,qty,price] of [['edit: negative quantity','-1','20'],['edit: negative price','5','-20']])
  await check('edit',name,async()=>{await close();await p.evaluate(id=>{editTx(id);},qaSale.id);await p.waitForTimeout(800);
   await p.locator('#etxQty').fill(qty);await p.locator('#etxPrice').fill(price);await p.getByRole('button',{name:'✅ Save Changes'}).click();
   try{await p.locator('#appConfirmOkBtn').waitFor({state:'visible',timeout:2500});await p.locator('#appConfirmOkBtn').click();}catch{}});
 // ---- Dashboard cash boxes ----
 await check('expense','expense: negative amount',async()=>{await dash();await p.locator('#expenseAmount').fill('-30');await p.locator('#expenseNote').fill('QA limits');await p.locator('#expenseSaveBtn').click();});
 await check('withdrawal','withdrawal: negative amount',async()=>{await dash();await p.locator('#withdrawalAmount').fill('-10');await p.locator('#withdrawalReason').fill('QA limits');await p.locator('#withdrawalSaveBtn').click();});
 await check('investment','investment: negative amount',async()=>{await dash();await p.locator('#dashInvestInput').fill('-50');await p.locator('button[onclick*="dashInvestInput"]').first().click();});
 // ---- Payments ----
 const cid=await p.evaluate(()=>(data.credits||[]).find(c=>c.customerPhone==='01700000002'&&getCreditDue(c)>0.001)?.id);
 await check('payment','customer payment: negative amount',async()=>{await close();await p.locator('#nav-credit').click();await p.locator('#creditModeCustomer').click();
  await p.locator(`button[onclick="openPayModal('${cid}')"]`).first().click();await p.locator('#pmAmount').fill('-9');await p.locator('#payModal button[onclick="savePayment()"]').click();});
 const sid=await p.evaluate(()=>(data.supplierCredits||[]).find(c=>!c.isLoan&&c.supplierPhone==='01700000001'&&getSupplierDue(c)>0.001)?.id);
 await check('payment','supplier payment: negative amount',async()=>{await close();await p.locator('#nav-credit').click();await p.locator('#creditModeSupplier').click();
  await p.locator(`button[onclick="openSupplierPayModal('${sid}')"]`).first().click();await p.locator('#supPmAmount').fill('-20');await p.locator('#supPayModal button[onclick="saveSupplierPayment()"]').click();});
 // ---- Funding dialog ----
 await check('funding','funding: less than the shortage',async()=>{await dash();await p.locator('#expenseAmount').fill('200');await p.locator('#expenseNote').fill('QA limits');await p.locator('#expenseSaveBtn').click();
  await expect(p.locator('#purchaseFundingModal')).toBeVisible();await p.locator('#pfAmount').fill('10');await p.getByRole('button',{name:'✅ Continue Save'}).click();});
 await check('funding','funding: negative amount',async()=>{await dash();await p.locator('#expenseAmount').fill('200');await p.locator('#expenseNote').fill('QA limits');await p.locator('#expenseSaveBtn').click();
  await expect(p.locator('#purchaseFundingModal')).toBeVisible();await p.locator('#pfAmount').fill('-59');await p.getByRole('button',{name:'✅ Continue Save'}).click();});
 // ---- Stock adjustment ----
 await check('adjustment','adjustment: negative quantity',async()=>{await close();await p.locator('#nav-stock').click();await p.waitForTimeout(500);
  if(!(await p.locator('#adjSaveBtn').isVisible())){if(await p.locator('#stockManagementToggle').isVisible())await p.locator('#stockManagementToggle').click();if(!(await p.locator('#adjSaveBtn').isVisible()))await p.locator('#toggleAdjFormBtn').click();}
  await p.locator('#cdInput_adjProduct').click();await p.locator('#cdList_adjProduct').getByText('QA Test Widget',{exact:true}).click();
  await p.locator('#adjType').selectOption('damage');await p.locator('#adjQty').fill('-2');await p.locator('#adjSaveBtn').click();});

 const end=await snap();log('End',JSON.stringify(end));
 const n=k=>results.filter(r=>r.verdict===k).length;
 log(`SUMMARY: ${n('PASS')} pass, ${n('FAIL')} fail; books ${JSON.stringify(end)===JSON.stringify(base)?'unchanged':'CHANGED'}`);
 fs.writeFileSync('qa_output/limits-ui-results.json',JSON.stringify(results,null,1));
 process.exit(n('FAIL')?1:0);
})().catch(e=>{console.error(e.stack);process.exit(2);});
