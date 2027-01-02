// Optional Playwright integration test. All sources are test-only oscillator data.
// Does not start real display capture, file playback, or an actual microphone.
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {controller} from '../live.js'
import {tool} from '../index.js'
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright')
const dir=await mkdtemp(join(tmpdir(),'cochlea-panel-smoke-'))
const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH||undefined,args:['--mute-audio','--use-fake-device-for-media-stream']})
const agent={session:{id:'panel fixture'}},cfg={modelDir:dir,offline:true}
const panels=controller(cfg)
const listen=tool({},cfg,undefined,panels)
try{
  const page=await browser.newPage({viewport:{width:1360,height:925}})
  const errors=[]
  let uploads=0
  page.on('request',req=>{if(new URL(req.url()).pathname==='/pcm')uploads++})
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(()=>{
    let shared
    async function fake(video){
      const context=new AudioContext()
      const sink=context.createMediaStreamDestination()
      const osc=context.createOscillator()
      osc.frequency.value=216
      osc.connect(sink);osc.start()
      await context.resume()
      const stream=sink.stream
      if(video){
        const canvas=document.createElement('canvas')
        canvas.width=2;canvas.height=2
        stream.addTrack(canvas.captureStream(1).getVideoTracks()[0])
      }
      shared=stream
      globalThis.testStreams=()=>shared.getTracks().map(t=>[t.kind,t.enabled,t.readyState])
      return stream
    }
    // Fake both selectors before the application is initialized.
    Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:()=>fake(true)})
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>fake(false)})
  })
  const url=await panels.open(agent)
  await page.goto(url)
  await page.waitForSelector('#connection.ok',{timeout:9000})
  const shot=async name=>{
    if(process.env.COCHLEA_SCREENSHOTS)await page.screenshot({path:join(process.env.COCHLEA_SCREENSHOTS,name+'.png'),fullPage:true})
  }
  await shot('cochlea-panel')
  assert(!page.url().includes('#'))
  assert(await page.isDisabled('#share'))
  assert(await page.isDisabled('#mic'))
  await page.click('#modelsTab')
  await page.waitForSelector('#list .line')
  assert.equal(await page.locator('#list .line').count(),11)
  assert(await page.locator('[data-pack]').first().isDisabled())
  await page.click('#hearTab')
  await page.setViewportSize({width:375,height:810})
  await page.selectOption('#followMode','song')
  await page.selectOption('#recognizer','kiki')
  await page.selectOption('#language','en')
  assert(await page.isVisible('#language'))
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await shot('cochlea-mobile')
  await page.selectOption('#followMode','music')
  assert(await page.isHidden('#language'))
  await page.setViewportSize({width:1360,height:925})
  for(const which of ['share','mic']){
    await page.check('#agree')
    await page.setChecked('#follow',which==='share')
    if(which==='share')await page.selectOption('#followMode','speech')
    await page.click('#'+which)
    await page.waitForSelector('#preview:enabled',{timeout:12000})
    const summary=await page.evaluate(()=>globalThis.testStreams())
    if(which==='share')await shot('cochlea-active')
    if(which==='share')assert(summary.some(([kind,on])=>kind==='video'&&!on))
    assert(summary.some(([kind,on])=>kind==='audio'&&on))
    await page.click('#pause')
    await page.waitForFunction(()=>document.querySelector('#pause.resume:enabled'))
    assert(await page.evaluate(()=>globalThis.testStreams().every(row=>row[2]==='ended')))
    const held=panels.describe(agent)
    assert(held.paused&&held.active)
    const frozen=uploads
    if(which==='share')await shot('cochlea-paused')
    await page.waitForTimeout(which==='share'?8250:750)
    assert.equal(uploads,frozen)
    assert.equal(panels.describe(agent).seconds,held.seconds)
    await page.selectOption('#mode','speech')
    await page.click('#preview')
    await page.waitForSelector('#result:visible',{timeout:15000})
    assert.match(await page.innerText('#cues'),/语音检测不可用|未找到本机/)
    assert(await page.evaluate(()=>document.getElementById('ribbon').src.startsWith('data:image/png;base64,')))
    const r=await listen.execute({source:'live',mode:'speech',seconds:4},{agent})
    assert.equal(r.channel,'symbols')
    assert(r.end>r.start)
    if(which==='share'){
      await page.click('#recall')
      await page.waitForSelector('#result:visible',{timeout:15000})
      assert.match(await page.innerText('#cues'),/连续跟听/)
      const followed=await listen.execute({source:'follow'},{agent})
      assert.match(followed.notes,/连续跟听/)
    }else await assert.rejects(listen.execute({source:'follow'},{agent}),/连续跟听/)
    await page.click('#pause')
    await page.waitForFunction(()=>document.querySelector('#pause:enabled:not(.resume)'))
    await page.waitForFunction(()=>globalThis.testStreams().some(row=>row[2]==='live'))
    await page.waitForTimeout(900)
    assert(uploads>frozen)
    assert(panels.describe(agent).seconds>held.seconds)
    await page.click('#stop')
    await page.waitForFunction(()=>globalThis.testStreams().every(row=>row[2]==='ended'))
    assert(await page.isHidden('#result'))
    await assert.rejects(listen.execute({source:'live'},{agent}),/共享/)
    await assert.rejects(listen.execute({source:'follow'},{agent}),/连续跟听/)
  }
  await page.reload()
  await page.waitForSelector('#fatal:visible',{timeout:6000})
  assert(!panels.describe(agent).paired)
  assert.deepEqual(errors,[])
  console.log('PASS Chromium · simulated tab + microphone / pause / zero PCM / resume / preview / tool / release / stale link / mobile')
}finally{
  panels.dispose()
  await browser.close()
  await rm(dir,{recursive:true,force:true})
}
