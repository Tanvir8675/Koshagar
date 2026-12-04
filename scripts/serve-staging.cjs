// Local-only frontend for the reviewed staging project. Production config is not edited.
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../frontend');
const stage='https://pntsyrtjjpdfdswxbufb.supabase.co';
const key='sb_publishable_40wZaWjJ3t2KhN7LRz7joQ_LE66TgMV';
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.woff2':'font/woff2','.wasm':'application/wasm'};
http.createServer((req,res)=>{
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 // Enforced by the browser even if a future app change accidentally uses a live URL.
 res.setHeader('Content-Security-Policy',`connect-src 'self' ${stage} wss://pntsyrtjjpdfdswxbufb.supabase.co; form-action 'self'; base-uri 'self'; frame-ancestors 'none'`);
 if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);return res.end();}
 let pathname;
 try {pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);}catch{res.writeHead(400);return res.end();}
 if(pathname==='/config.js'){
  res.setHeader('Content-Type',mime['.js']);
  return res.end(`window.KoshAgarConfig={supabaseUrl:${JSON.stringify(stage)},supabaseKey:${JSON.stringify(key)},legacy:{localSqlite:false,firestoreSync:false,ownBackendSync:false}};
window.KOSH_LEGACY=window.KoshAgarConfig.legacy;
window.__KOSHAGAR_SUPABASE_URL=window.KoshAgarConfig.supabaseUrl;
window.__KOSHAGAR_SUPABASE_KEY=window.KoshAgarConfig.supabaseKey;`);
 }
 if(pathname==='/service-worker.js'){
  res.setHeader('Content-Type',mime['.js']);
  return res.end(`self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',event=>event.waitUntil(self.registration.unregister()));`);
 }
 const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
 const rel=path.relative(root,file);
 if(rel.startsWith('..')||path.isAbsolute(rel)||rel.split(path.sep).some(p=>p.startsWith('.'))||!mime[path.extname(file)]){res.writeHead(404);return res.end();}
 try {
  if(!fs.statSync(file).isFile())throw Error('not a file');
  let body=fs.readFileSync(file);
  res.setHeader('Content-Type',mime[path.extname(file)]);
  if(path.extname(file)==='.html'){
   body=Buffer.from(body.toString().replace(/<body([^>]*)>/i,`<body$1><div style="position:sticky;top:0;z-index:2147483647;background:#78350f;color:white;text-align:center;padding:8px;font:14px sans-serif">STAGING TEST — changes affect the staging copy only</div>`));
  }
  res.end(req.method==='HEAD'?undefined:body);
 }catch{res.writeHead(404);res.end('Not found');}
}).listen(4174,'127.0.0.1',()=>console.log('Staging frontend ready: http://127.0.0.1:4174 — project pntsyrtjjpdfdswxbufb'));
