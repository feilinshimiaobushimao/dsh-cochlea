// Opt-in integration test. Only a private Chromium instance, a uniquely
// named loopback tab and synthetic test signals. No microphone or website.
import {createRequire} from 'node:module'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {writeFile} from 'node:fs/promises'
import {strict as assert} from 'node:assert'
import {controller} from '../live.js'
import {tool} from '../index.js'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright')
const name='cochlea-signal-'+randomUUID()
const duration=Number(process.argv[2]||420)
const srv=createServer((_req,res)=>{
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
  res.end('<title>'+name+'</title><button>Start signal</button><script>'+
    'document.querySelector("button").onclick=async()=>{const c=new AudioContext();window.c=c;await c.resume();'+
    'const x=c.createOscillator();x.type="triangle";x.frequency.value=217;const gain=c.createGain();'+
    'gain.gain.value=.035;gain.gain.setValueAtTime(.22,c.currentTime+100);gain.gain.setValueAtTime(.07,c.currentTime+300);'+
    'x.connect(gain).connect(c.destination);x.start()}</script>')
})
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined,
  ignoreDefaultArgs:['--mute-audio'],args:['--disable-audio-output','--auto-select-tab-capture-source-by-title='+name]})
const user={session:{id:'tab-isolated'}}
const panels=controller({offline:true})
const listen=tool({},{offline:true},undefined,panels)
try{
  srv.listen(0,'127.0.0.1')
  await once(srv,'listening')
  const c=await browser.newContext()
  const s=await c.newPage()
  await s.goto('http://127.0.0.1:'+srv.address().port)
  assert.equal(await s.title(),name)
  const p=await c.newPage()
  let sends=0
  p.on('request',r=>{if(new URL(r.url()).pathname==='/pcm')sends++})
  p.on('pageerror',e=>{throw e})
  await p.goto(await panels.open(user))
  await p.waitForSelector('#connection.ok',{timeout:8000})
  await p.check('#agree')
  await p.check('#follow')
  await p.click('#share')
  await p.waitForSelector('#state.active',{timeout:13000})
  await s.click('button')
  await p.bringToFront()
  const until=async target=>{
    const limit=Date.now()+(target-panels.describe(user).seconds+28)*1000
    while(panels.describe(user).seconds<target){
      assert(panels.describe(user).active&&Date.now()<limit,'test tab did not provide audio')
      await p.waitForTimeout(400)
    }
    const info=panels.describe(user)
    assert(!info.follow.gap&&!info.follow.error)
    console.log('captured',info.seconds.toFixed(2),'processed',info.follow.end,'parts',info.follow.parts)
  }
  await until(Math.min(50,duration/2))
  await p.click('#pause')
  await p.waitForSelector('#pause.resume:enabled')
  const frozen=panels.describe(user).seconds,before=sends
  await p.waitForTimeout(8500)
  assert.equal(sends,before)
  assert.equal(panels.describe(user).seconds,frozen)
  await p.click('#pause')
  await p.waitForSelector('#state.active',{timeout:13000})
  for(let t=100;t<duration;t+=70)await until(t)
  await until(duration)
  await p.click('#pause')
  await p.waitForSelector('#pause.resume:enabled')
  const now=panels.describe(user).seconds
  const result=await listen.execute({source:'follow',detail:'full'},{agent:user})
  assert.equal(result.start,0)
  assert(Math.abs(result.end-now)<.01)
  assert(!result.notes.includes('缺口'))
  assert.match(result.symbols,/🟨|🟩|🟦|🟪|🟥|🟧/)
  assert(panels.snapshot(user,90).data.length<=90*48000)
  if(process.env.COCHLEA_TEST_REPORT)await writeFile(process.env.COCHLEA_TEST_REPORT,JSON.stringify(result))
  await p.click('#recall')
  await p.waitForSelector('#result:visible',{timeout:12000})
  assert.match(await p.innerText('#range'),/0\.0–/)
  await p.click('#stop')
  await assert.rejects(listen.execute({source:'follow'},{agent:user}),/连续跟听/)
  console.log('PASS actual isolated tab',now,'seconds, pause, resume, whole review and clear')
}finally{
  panels.dispose()
  await browser.close()
  srv.closeAllConnections()
  srv.close()
}
