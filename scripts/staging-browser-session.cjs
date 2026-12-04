// Explicitly authorized local Playwright test browser. No credentials are logged.
const {chromium}=require('../qa_output/node_modules/playwright');
(async()=>{
 const browser=await chromium.launch({headless:false,
  executablePath:'C:/Users/tanvi/AppData/Local/ms-playwright/chromium-1228/chrome-win64/chrome.exe',
  args:['--remote-debugging-port=9225','--remote-debugging-address=127.0.0.1']});
 const context=await browser.newContext();
 const page=await context.newPage();
 await page.goto('http://127.0.0.1:4174/');
 await page.evaluate(()=>{document.title='STAGING AUTOMATED TEST — KoshAgar';});
 console.log('Staging test browser ready; local automation port 9225. Login in this window only.');
 await new Promise(resolve=>browser.on('disconnected',resolve));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
