import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import {assert,validate} from './audio.js'
import {install,status,components} from './models.js'
import {Follow} from './follow.js'

const token=()=>randomBytes(32).toString('base64url')
const fileTypes=new Map([['/','text/html'],['/app.js','text/javascript'],['/meter.js','text/javascript'],['/style.css','text/css']])
export class Ring {
  constructor(rate=48000,limit=90,stereo=false){
    assert([16000,22050,24000,32000,44100,48000,88200,96000].includes(rate),'浏览器音频采样率不受支持。')
    this.rate=rate
    this.data=new Int16Array(rate*limit)
    if(stereo)this.side=new Int16Array(this.data.length)
    this.count=0
  }
  push(bytes){
    assert(bytes.length>0&&!(bytes.length%2)&&bytes.length<=65536,'共听数据块大小异常。')
    const stride=this.side?4:2
    assert(bytes.length%stride===0,'共听声道数据不完整。')
    for(let i=0;i<bytes.length;i+=stride){
      const j=this.count++%this.data.length
      this.data[j]=bytes.readInt16LE(i)
      if(this.side)this.side[j]=bytes.readInt16LE(i+2)
    }
  }
  snapshot(seconds){
    const n=Math.min(this.count,this.data.length,Math.round(this.rate*seconds))
    return this.piece((this.count-n)/this.rate,this.count/this.rate,false)
  }
  piece(start,end,allowQuiet,tail=false){
    const first=Math.round(start*this.rate),last=Math.round(end*this.rate),n=last-first
    assert(first>=Math.max(0,this.count-this.data.length)&&last<=this.count,'该段声音已移出缓冲。')
    assert(tail?n>0:n>=this.rate*2,'共听数据不足两秒，请稍后再试。')
    const data=new Float32Array(n)
    const side=this.side?new Float32Array(n):undefined
    let peak=0
    for(let i=0;i<n;i++){
      data[i]=this.data[(first+i)%this.data.length]/32768
      if(side)side[i]=this.side[(first+i)%this.data.length]/32768
      peak=Math.max(peak,Math.abs(data[i]))
    }
    assert(allowQuiet||peak>.00032,'共享片段近静音。请确认勾选了共享音频。若来源禁止捕获，请停止共享。')
    return {data,side,rate:this.rate,start:first/this.rate}
  }
  clear(){this.data.fill(0);this.side?.fill(0);this.count=0}
}
function owner(agent){
  // Distinct agents and profiles never use a global "most recent" microphone.
  return agent?.session?.id||agent?.session||agent
}
function safeError(e){
  return /^[\u4e00-\u9fff]/.test(e?.message)?e.message:'操作没有完成，请重新打开本机面板。'
}
async function body(req,limit){
  assert(!req.headers['content-encoding']&&Number(req.headers['content-length'])<=limit,'请求过大。')
  let length=0
  const blocks=[]
  for await(const block of req){
    length+=block.length
    assert(length<=limit,'请求过大。')
    blocks.push(block)
  }
  return Buffer.concat(blocks)
}
export function controller(config={}){
  const panels=new Map()
  const shutdown=new AbortController()
  let preview,busy
  const ready=s=>s?.ring&&(s.paused||Date.now()-s.lastAudio<7000)
  async function history(agent,options){
    const state=panels.get(owner(agent))
    assert(state?.follow&&ready(state),'当前会话没有连续跟听。请由用户在面板勾选连续跟听后开始共享。')
    const result=await state.follow.read(options)
    result.signal.throwIfAborted()
    assert(ready(state),'共享已中断。')
    return result
  }
  function snapshot(agent,seconds){
    const state=panels.get(owner(agent))
    assert(ready(state),
      '当前会话还没有正在共享的声音。请由用户运行 /cochlea --panel，选择允许分享的音源。')
    return {...state.ring.snapshot(seconds),signal:state.active.signal}
  }
  async function open(agent,prefs={}){
    const identity=owner(agent)
    assert(identity,'该 DSH 未提供会话标识，无法安全开启共听。')
    const previous=panels.get(identity)
    if(previous)previous.close()
    assert(!shutdown.signal.aborted&&panels.size<4,'共听面板已关闭或数量已达上限。')
    let ticket=token(),credential,host,origin,watch,closed=false
    let lastSeen=Date.now(),inventory,progress,download,processing=false,epoch
    const lifetime=new AbortController()
    const state={ring:null,lastAudio:0,active:null,paused:false,close}
    const server=createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:8000},handle)
    function stop(){
      state.active?.abort(new Error('共享已停止，本次聆听已取消。'))
      state.ring?.clear()
      state.ring=null
      state.follow=null
      state.active=null
      state.paused=false
      epoch=null
    }
    function close(){
      if(closed)return
      closed=true
      clearInterval(watch)
      lifetime.abort()
      stop()
      credential=ticket=null
      if(panels.get(identity)===state)panels.delete(identity)
      server.close()
      server.closeAllConnections()
    }
    async function handle(req,res){
      res.setHeader('Cache-Control','no-store')
      res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; img-src 'self' data:; connect-src 'self'")
      res.setHeader('Permissions-Policy','display-capture=(self), microphone=(self), camera=(), geolocation=()')
      res.setHeader('Referrer-Policy','no-referrer')
      res.setHeader('X-Content-Type-Options','nosniff')
      res.setHeader('X-Frame-Options','DENY')
      const respond=(data,code=200)=>{
        if(!res.destroyed){
          res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'})
          res.end(JSON.stringify(data))
        }
      }
      const path=req.url
      try{
        if(closed||req.headers.host!==host||req.socket.remoteAddress!=='127.0.0.1')return respond({},403)
        if(req.method==='GET'&&fileTypes.has(path)){
          const file=path==='/'?'index.html':path.slice(1)
          const bytes=await readFile(new URL('./panel/'+file,import.meta.url))
          res.writeHead(200,{'Content-Type':fileTypes.get(path)+'; charset=utf-8'})
          res.end(bytes)
          return
        }
        if(req.method!=='POST'||req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site')
          return respond({},403)
        const key=req.headers['x-cochlea']
        if(path==='/pair'&&ticket&&key===ticket&&Date.now()-lastSeen<180000){
          ticket=null
          credential=token()
          state.paired=true
          lastSeen=Date.now()
          return respond({credential,live:config.live!==false,...prefs})
        }
        if(!credential||key!==credential)return respond({},403)
        lastSeen=Date.now()
        if(path==='/pcm'){
          const id=req.headers['x-share']
          if(!state.ring||state.paused||id!==epoch)return respond({},409)
          const bytes=await body(req,65536)
          if(!state.ring||state.paused||id!==epoch)return respond({},409)
          state.ring.push(bytes)
          state.lastAudio=Date.now()
          state.follow?.pump()
          return respond({seconds:state.ring.count/state.ring.rate})
        }
        if(path==='/heartbeat')return respond({active:!!state.ring,paused:state.paused,follow:state.follow?.status(),progress})
        if(path==='/leave'){
          // Unlike a stop-and-restart in the same page, a departed page
          // cannot resume. The DSH launcher can immediately issue a new link.
          stop()
          credential=null
          state.paired=false
          state.departed=true
          return respond({ok:true})
        }
        if(path==='/pause'){
          if(!state.ring||req.headers['x-share']!==epoch)return respond({},409)
          state.paused=true
          return respond({paused:true,seconds:state.ring.count/state.ring.rate})
        }
        if(path==='/stop'){
          if(req.headers['x-share']===epoch)stop()
          return respond({ok:true})
        }
        if(path==='/status'){
          inventory??=status(config,lifetime.signal).finally(()=>{inventory=undefined})
          return respond(await inventory)
        }
        if(path==='/cancel'){
          download?.abort()
          return respond({ok:true})
        }
        const args=JSON.parse((await body(req,2048)).toString()||'{}')
        if(closed||!credential||key!==credential)return respond({},403)
        if(path==='/install'){
          assert(!download,'已有下载正在进行。')
          components(args.key)
          const task=download=new AbortController()
          progress={id:args.key,done:0,total:0}
          const downloadConfig={...config}
          if(!config.mirror&&!process.env.DSH_COCHLEA_MIRROR&&typeof args.mirror==='string')downloadConfig.mirror=args.mirror
          install(args.key,downloadConfig,AbortSignal.any([task.signal,lifetime.signal]),p=>{progress=p})
            .then(()=>{progress={finished:true}},e=>{progress={error:task.signal.aborted?'下载已取消。':safeError(e)}})
            .finally(()=>{download=null})
          return respond({ok:true})
        }
        if(path==='/resume'){
          if(!state.paused||!state.ring||req.headers['x-share']!==epoch)return respond({},409)
          assert(config.live!==false&&args.confirm===true&&args.kind===state.kind&&args.rate===state.ring.rate,
            '恢复需要重新确认同种音源和采样率。')
          state.paused=false
          state.lastAudio=Date.now()
          epoch=token()
          return respond({epoch,seconds:state.ring.count/state.ring.rate})
        }
        if(path==='/start'){
          assert(!closed&&config.live!==false&&args.confirm===true,'共听未启用或尚未确认分享权限。')
          assert(['tab','mic'].includes(args.kind),'请选择音源。')
          const settings={language:args.language,asr:args.asr}
          if(args.follow!==undefined)validate({...settings,mode:args.follow})
          stop()
          state.kind=args.kind
          state.ring=new Ring(args.rate,90,args.stereo===true)
          state.lastAudio=Date.now()
          state.active=new AbortController()
          if(args.follow!==undefined){
            assert(preview,'当前宿主未连接本地分析。')
            state.follow=new Follow(state.ring,args.follow,state.active.signal,preview,busy,settings)
          }
          epoch=token()
          return respond({epoch})
        }
        if(path==='/preview'){
          assert(!processing&&preview,'正在分析，请稍候。')
          const follow=args.source==='follow'
          const options=validate({mode:args.mode,source:follow?'follow':'live',seconds:args.seconds,language:args.language,asr:args.asr,detail:'full'})
          processing=true
          try{
            const source=follow?null:snapshot(agent,options.seconds)
            const result=follow?await history(agent,{image:true,detail:'full'}):
              await preview(source,{...options,image:true,start:source.start},source.signal)
            if(follow)return respond({symbols:result.symbols,notes:result.notes,start:result.start,duration:result.duration,
              png:result.png?Buffer.from(result.png).toString('base64'):undefined})
            source.signal.throwIfAborted()
            return respond({symbols:result.symbols,notes:result.notes,start:source.start,duration:result.duration,
              png:result.png?Buffer.from(result.png).toString('base64'):undefined})
          }finally{processing=false}
        }
        respond({},404)
      }catch(e){respond({error:safeError(e)},400)}
    }
    panels.set(identity,state)
    try{
      server.listen(0,'127.0.0.1')
      await once(server,'listening')
      assert(!closed,'面板已关闭。')
      host='127.0.0.1:'+server.address().port
      origin='http://'+host
      server.unref()
      watch=setInterval(()=>{
        const now=Date.now()
        if(state.ring&&!state.paused&&now-state.lastAudio>=7000)stop()
        if(!download&&now-lastSeen>(state.departed?5000:credential?120000:180000))close()
      },1500)
      watch.unref()
      return origin+'/#'+ticket
    }catch(e){close();throw e}
  }
  function describe(agent){
    const state=panels.get(owner(agent))
    return {paired:!!state?.paired,active:!!ready(state),paused:!!state?.paused,live:config.live!==false,
      seconds:state?.ring?state.ring.count/state.ring.rate:0,follow:state?.follow?.status()}
  }
  return {snapshot,history,open,describe,setPreview(fn,isBusy){preview=fn;busy=isBusy},
    close(agent){panels.get(owner(agent))?.close()},
    signal:shutdown.signal,
    dispose(){shutdown.abort(new Error('耳蜗已卸载。'));for(const state of panels.values())state.close()}}
}
