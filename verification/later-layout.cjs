// Isolated rendering check. All page and storage data are synthetic.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require(process.env.XFP_PLAYWRIGHT || 'playwright');
const S = require('../secretary');
(async () => {
  const browser = await chromium.launch({headless:true, chromiumSandbox:true});
  try {
    for (const width of [390, 600, 320]) {
      let storage = {};
      const service = S.createService({get:async()=>structuredClone(storage),set:async d=>Object.assign(storage,structuredClone(d))});
      const page = await browser.newPage({viewport:{width,height:620},colorScheme:width===600?'dark':'light',hasTouch:width===320});
      page.setDefaultTimeout(4000);
      const errors = [];
      page.on('pageerror',e=>errors.push(e.message));
      const card=(id,author,body)=>`<article data-testid="tweet"><section><a href="/person/status/${id}">${author}</a> <small> · 2h</small><div data-testid="tweetText">${body}</div></section></article>`;
      const html=`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>
      :root{color-scheme:light dark}body{margin:0;font:15px/1.45 Arial;color:light-dark(#15202b,#e7e9ea);background:light-dark(white,#101820)}
      article{border-bottom:1px solid #8a979b44;display:flex;flex-direction:column}section{padding:16px 16px 4px}a{font-weight:bold;color:inherit;text-decoration:none}small{opacity:.7}section div{margin-top:6px}
      </style><main>${card(123,'Mira Chen','A field guide to birdsong, recorded one block at a time. This is the kind of project I want to spend a Saturday morning exploring.')}${card(456,'Ravi Shah','The new walking trail opens next week.')}</main>`;
      await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:html}));
      await page.goto('https://x.com/home');
      await page.exposeFunction('queue',async msg=>service(msg));
      await page.evaluate(()=>{
        const original=Element.prototype.attachShadow;
        Element.prototype.attachShadow=function(o){return original.call(this,{...o,mode:'open'})};
        window.chrome={runtime:{sendMessage:window.queue},storage:{local:{get:async()=>({})},onChanged:{addListener(fn){window.changed=fn;}}}};
      });
      for(const f of ['styles.css','secretary.css']) await page.addStyleTag({content:fs.readFileSync(f,'utf8')});
      for(const f of ['secretary.js','secretary-ui.js']) await page.addScriptTag({content:fs.readFileSync(f,'utf8')});
      const row=page.locator('.xfps-row').first();
      const primary=row.getByRole('button',{name:'Later',exact:true});
      await primary.waitFor();
      const coords=()=>page.evaluate(()=>[...document.querySelectorAll('article')].map(a=>{
        const b=(a.querySelector('.xfps-main') || a.querySelector('.xfps-row button')).getBoundingClientRect();
        return [b.x,b.y,a.getBoundingClientRect().height];
      }));
      const capture=step=>process.env.XFP_EVIDENCE && page.screenshot({path:process.env.XFP_EVIDENCE+'/'+width+'-'+step+'.png'});
      const before=await coords(); await capture('plain');
      await primary.evaluate(b=>{window.originalButton=b;});
      await primary.click();
      await row.getByRole('button',{name:process.env.XFP_BASELINE?'Undo':'Saved',exact:true}).waitFor();
      const after=await coords(); await capture('saved');
      console.log(width,JSON.stringify({before,after}));
      if (!process.env.XFP_BASELINE) {
        assert.deepEqual(after,before);
        assert.ok(after[0][0]>0 && after[0][1]>0);
        assert.equal(await page.evaluate(()=>window.originalButton===document.querySelector('.xfps-main')),true);
        assert.equal(await page.evaluate(()=>window.originalButton===document.activeElement),true);
        assert.equal(await page.evaluate(()=>document.querySelector('.xfps-main').getBoundingClientRect().height),width===320 ? 44 : 28);
        assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
        await row.getByRole('button',{name:'Saved',exact:true}).click();
        await page.getByRole('button',{name:'Lists',exact:true}).first().click();
        await page.getByPlaceholder('New list').fill('Inspiration');
        await page.getByRole('button',{name:'Create',exact:true}).click();
        await page.getByRole('checkbox',{name:'Inspiration'}).waitFor();
        await capture('lists');
        await page.getByRole('button',{name:'Done',exact:true}).first().click();
        assert.deepEqual(storage[S.KEY].items['x:123'].lists,['Inspiration']);
        assert.deepEqual(await coords(),before);
        await page.locator('#cue').click();
        await page.getByRole('combobox',{name:'Filter by list'}).selectOption('Inspiration');
        await page.getByRole('link',{name:/field guide/}).waitFor();
        await page.getByRole('button',{name:'Options',exact:true}).click();
        await page.getByRole('button',{name:'Lists',exact:true}).click();
        assert.equal(await page.getByRole('checkbox',{name:'Inspiration'}).isChecked(),true);
        await page.keyboard.press('Escape');
        await page.evaluate(()=>window.changed({xfpLaterEnabled:{newValue:false}},'local'));
        await page.waitForFunction(()=>!document.querySelector('[data-xfp-secretary]'));
        assert.equal(await page.locator('article section:visible').count(),2);
        await page.evaluate(()=>window.changed({xfpLaterEnabled:{newValue:true}},'local'));
        await row.getByRole('button',{name:process.env.XFP_BASELINE?'Undo':'Saved',exact:true}).waitFor();
        assert.deepEqual(storage[S.KEY].items['x:123'].lists,['Inspiration']);
        await row.getByRole('button',{name:'Show now'}).waitFor();
        await page.evaluate(()=>window.changed({xfpLaterEnabled:{newValue:false}},'local'));
        assert.equal(await page.locator('article section:visible').count(),2);
        assert.deepEqual(errors,[]);
      }
      await page.close();
    }
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
