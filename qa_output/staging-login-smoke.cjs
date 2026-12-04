const {chromium}=require('@playwright/test');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:'C:\\Users\\tanvi\\AppData\\Local\\ms-playwright\\chromium_headless_shell-1228\\chrome-headless-shell-win64\\chrome-headless-shell.exe'});
 try {
  const page=await browser.newPage();
  const errors=[];const liveRequests=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url().includes('sgkzccuaeshfjpjisxoh'))liveRequests.push(r.url().split('?')[0]);});
  const response=await page.goto('http://127.0.0.1:4174/',{waitUntil:'networkidle'});
  const config=await page.evaluate(()=>({url:window.__KOSHAGAR_SUPABASE_URL,keyType:window.__KOSHAGAR_SUPABASE_KEY?.startsWith('sb_publishable_')}));
  const body=await page.locator('body').innerText();
  const result={status:response.status(),config,stagingBanner:body.includes('STAGING TEST'),loginVisible:/sign in|log in/i.test(body),liveRequestCount:liveRequests.length,errors};
  console.log(JSON.stringify(result,null,2));
  if(config.url!=='https://pntsyrtjjpdfdswxbufb.supabase.co'||liveRequests.length||errors.length||!result.loginVisible)process.exitCode=1;
 }finally{await browser.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
