const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require(process.env.XFP_PLAYWRIGHT || 'playwright');
const S = require(process.cwd()+'/secretary.js');
(async()=>{
  const browser = await chromium.launch({headless:true,chromiumSandbox:true});
  try {
    const page = await browser.newPage({viewport:{width:320,height:560}});
    page.setDefaultTimeout(7500);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    let storage={};
    const service=S.createService({get:async()=>storage,set:async d=>{storage=d;}});
    await service({action:'save',operationId:'example-operation',expectedRevision:0,title:'An easy walk',url:'https://x.com/me/status/12',scheduleKind:'review'});
    await page.exposeFunction('send',msg=>service(msg));
    await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:fs.readFileSync('popup.html','utf8').replace(/<script[^>]*><\/script>/g,'')}));
    await page.goto('https://fixture.invalid/popup.html');
    await page.evaluate(()=>{
      const values={xfpLaterEnabled:false};
      const listeners=[];
      window.chrome={runtime:{sendMessage:window.send},storage:{
        local:{get:async()=>values,set:async v=>{Object.assign(values,v);listeners.forEach(fn=>fn({xfpLaterEnabled:{newValue:v.xfpLaterEnabled}},'local'));}},
        onChanged:{addListener:fn=>listeners.push(fn)}
      }};
      for(let p=document.querySelector('#xfpLaterEnabled');p;p=p.parentElement) if (getComputedStyle(p).display==='none') p.style.display='block';
    });
    for(const file of ['secretary.js','secretary-ui.js']) await page.addScriptTag({content:fs.readFileSync(file,'utf8')});
    const toggle=page.locator('#xfpLaterEnabled');
    await page.waitForFunction(()=>!document.querySelector('#xfpLaterEnabled').disabled);
    assert.equal(await toggle.isChecked(),false);
    assert.equal(await page.locator('#cue').count(),0);
    await toggle.check();
    await page.getByRole('link',{name:'An easy walk'}).waitFor();
    await toggle.uncheck();
    assert.equal(await page.locator('[data-xfp-secretary]').count(),0);
    assert.equal(storage[S.KEY].items['x:12'].revision,1);
    assert.equal(await page.evaluate(async()=>(await chrome.storage.local.get()).xfpLaterEnabled),false);
    await toggle.check();
    await page.getByRole('link',{name:'An easy walk'}).scrollIntoViewIfNeeded();
    if(process.env.XFP_EVIDENCE) await page.screenshot({path:process.env.XFP_EVIDENCE+'/popup.png'});
    assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
    assert.deepEqual(errors,[]);
    console.log('PASS: off at startup, toggle, queue retained, popup at 320px');
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
