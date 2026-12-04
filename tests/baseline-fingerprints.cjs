// Disposable baseline inventory; no production URL or credentials.
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
(async () => {
  const db = new PGlite({extensions:{pgcrypto}});
  try {
    const harness = fs.readFileSync(path.join(__dirname,'postgres.test.cjs'),'utf8');
    const start = harness.indexOf('await db.exec(`') + 'await db.exec(`'.length;
    await db.exec(harness.slice(start,harness.indexOf('`);',start)));
    const dir = path.join(__dirname,'../db/postgres');
    for(const name of fs.readdirSync(dir).filter(n => /^\d\d_/.test(n) && Number(n.slice(0,2))<=68).sort())
      await db.exec(fs.readFileSync(path.join(dir,name),'utf8'));
    console.log(JSON.stringify((await db.query(`select p.oid::regprocedure::text as signature,
      md5(pg_get_functiondef(p.oid)) as raw_hash,
      md5(replace(pg_get_functiondef(p.oid),chr(13),'')) as lf_hash
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname in ('export_shop_data','restore_shop_data',
      'is_backend_session','post_return','record_payment','settle_return_bill') order by 1`)).rows,null,2));
  } finally { await db.close(); }
})().catch(e => {console.error(e);process.exitCode=1;});
