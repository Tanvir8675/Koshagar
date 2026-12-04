// Staging QA shop only. Undo the QA Lender loan from Credit > Loan with the real
// button. The USER types the admin PIN when the dialog appears; this script only
// waits for them, then confirms and reads the success text.
const {chromium}=require('../qa_output/node_modules/playwright');
const {expect}=require('../qa_output/node_modules/@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const log=(...x)=>{console.log(...x);fs.appendFileSync('qa_output/loan-party-ui.log',new Date().toISOString()+' '+x.join(' ')+'\n');};
(async()=>{
 const b=await chromium.connectOverCDP(process.env.STAGING_CDP_URL||'http://127.0.0.1:9225');
 const p=b.contexts()[0].pages().find(x=>x.url().startsWith('http://127.0.0.1:4174'));p.setDefaultTimeout(15000);
 await p.reload();await p.waitForFunction(()=>typeof runEngineCommand==='function'&&window.ACTIVE_SHOP_ID&&typeof data!=='undefined'&&Array.isArray(data.transactions),null,{timeout:60000});await p.waitForTimeout(2500);
 assert.deepEqual(await p.evaluate(()=>[__KOSHAGAR_SUPABASE_URL,ACTIVE_SHOP_ID]),['https://pntsyrtjjpdfdswxbufb.supabase.co','c6ae3df7-8d34-4291-a28f-5caadebf81be']);
 const loan=await p.evaluate(()=>data.transactions.find(t=>t.capitalSource==='loan'&&t.loanName==='QA Lender'));
 assert.ok(loan,'QA Lender loan not found');
 await p.locator('#nav-credit').click();await p.locator('#creditModeLoan').click();
 await p.locator(`#creditList button[onclick="undoInvestmentTx('${loan.id}')"]`).click();
 const pin=p.locator('#monthOverridePanel');await expect(pin).toBeVisible();
 log('PIN dialog shown - waiting for the user to enter the PIN');
 await expect(pin).toBeHidden({timeout:600000});
 await p.locator('#appConfirmOkBtn').click();
 const d=p.locator('#actionResultDialog');await expect(d).toBeVisible({timeout:60000});await expect(d).toHaveAttribute('data-kind','success');
 const text=(await d.innerText()).replace(/\s+/g,' ');log('Undo box on screen:',JSON.stringify(text));
 assert.match(text,/Loan entry undone/);
 log('PASS: the screen said "Loan entry undone" (box left open for the user to see)');
 process.exit(0);
})().catch(e=>{console.error(e.stack);process.exit(1);});
