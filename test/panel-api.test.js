import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {controller} from '../live.js'
import {endpoint,registerPanel,path} from '../panel-api.js'
import {apply} from '../index.js'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

test('authenticated DSH panel is restricted to the owner in an existing top-level session',async t=>{
  const panels=controller({offline:true})
  const agents=new Map([['main',{session:{id:'main'}}],['child',{session:{id:'child',header:{origin:'subagent'}}}]])
  let identity='owner'
  const service={agents,connection:{admit:()=>identity?{peer:{principal:{kind:identity}}}:{rejection:403}}}
  const http=createServer(endpoint(service,panels))
  t.after(()=>{panels.dispose();http.close();http.closeAllConnections()})
  http.listen(0,'127.0.0.1')
  await once(http,'listening')
  const url='http://127.0.0.1:'+http.address().port+path
  function post(action,sessionId='main',extra={},headers={}){
    return fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-DSH-Cochlea':'1',...headers},
      body:JSON.stringify({action,sessionId,...extra})})
  }
  assert.equal((await post('open','main',{}, {'X-DSH-Cochlea':'0'})).status,403)
  identity='guest'
  assert.equal((await post('open')).status,403)
  identity=null
  assert.equal((await post('status')).status,403)
  identity='owner'
  for(const id of ['missing','child'])assert.equal((await post('open',id)).status,409)
  assert.equal((await post('install')).status,400)
  assert.equal((await post('start')).status,400)
  assert.equal((await post('open','main',{mode:'bogus'})).status,400)
  assert.equal((await post('review')).status,409)
  const {url:ticket}=await (await post('open','main',{mode:'song',page:'models'})).json()
  const {origin,hash}=new URL(ticket)
  const info=await (await post('status')).json()
  assert(!info.paired&&!info.active&&!info.url)
  const link=await fetch(origin+'/pair',{method:'POST',headers:{origin,'X-Cochlea':hash.slice(1)}})
  const state=await link.json()
  assert.equal(state.mode,'song');assert.equal(state.page,'models')
  assert.equal((await post('open')).status,409)
  assert.equal((await post('close')).status,200)
  await assert.rejects(fetch(origin))
})
test('native client ships a conversation slot and cleanly degrades without optional services',async()=>{
  const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')
  const pkg=JSON.parse(read('package.json'))
  assert.equal(pkg.exports['./client'],'./client.js')
  assert.equal(pkg.dsh.client.platform,'web')
  let mod,slot
  vm.runInNewContext(read('client.js'),{window:{__ModuleLoader__:{load:x=>mod=x}}})
  assert.equal(mod.id,pkg.name)
  const entry=mod.factory(()=>({}))
  entry.apply({})
  entry.apply({slots:{inject:(_n,f)=>f(),register:o=>{slot=o}}})
  assert.equal(slot.name,'conversation.input.right')
  assert.equal(slot.label(),'耳蜗')
  let def
  apply({inject(){throw Error('absent')},tools:{register:t=>{def=t}}})
  assert.equal(def.name,'cochlea_listen')
  for(const auth of [null,'connection.authentication','connection:authentication']){
    let record,unloaded=false
    const scope={connection:{admit(){}},webServer:{register(x){record=x;return ()=>{unloaded=true}}},
      agents:{get(){}},get:id=>id===auth?{}:null,inject:(_deps,fn)=>fn(scope),effect:f=>{const dispose=f();dispose()}}
    registerPanel(scope,{})
    assert.equal(record.path,path)
    assert(unloaded)
  }
})
