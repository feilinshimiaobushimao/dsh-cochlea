import {service} from './compat.js'
import {modes} from './audio.js'
export const path='/cochlea/panel/v1'

function json(res,status,data){
  if(res.destroyed||res.writableEnded)return
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'})
  res.end(JSON.stringify(data))
}
// This route is UI-only. It never goes through an LLM tool, command log,
// or chat message. It cannot start a device or authorize a model download.
export function endpoint(ctx,panels){
  return async(req,res)=>{
    try{
      const admission=ctx.connection.admit(req)
      if(admission?.rejection||admission?.peer?.principal?.kind!=='owner'||
        req.headers['x-dsh-cochlea']!=='1'||req.headers['sec-fetch-site']==='cross-site')
        return json(res,403,{error:'仅限已登录的 DSH 所有者在当前应用操作。'})
      if(req.method!=='POST')return json(res,405,{error:'此操作需要 POST。'})
      if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??''))return json(res,415,{})
      const blocks=[]
      let n=0
      for await(const b of req){
        n+=Buffer.byteLength(b)
        if(n>2048)return json(res,413,{error:'请求过长。'})
        blocks.push(Buffer.from(b))
      }
      let data
      try{data=JSON.parse(Buffer.concat(blocks).toString('utf8'))}catch{return json(res,400,{})}
      const {sessionId,action,mode='music',page='hear'}=data??{}
      if(typeof sessionId!=='string'||!sessionId||sessionId.length>512||!['status','open','close','review'].includes(action)||
        !modes.includes(mode)||!['hear','models'].includes(page))return json(res,400,{error:'无法识别面板请求。'})
      const agent=ctx.agents.get(sessionId)
      if(!agent||agent.session?.header?.origin==='subagent'||agent.options?.subagentDepth>0||
        agent.session?.id&&agent.session.id!==sessionId)
        return json(res,409,{error:'请先打开当前对话，等待 DSH 会话就绪。'})
      const state=panels.describe(agent)
      if(action==='status')return json(res,200,state)
      if(action==='close'){panels.close(agent);return json(res,200,panels.describe(agent))}
      if(action==='review'){
        if(!state.follow||!state.active)return json(res,409,{error:'请先开启连续跟听。'})
        const r=await panels.history(agent,{image:true,detail:'full'})
        r.signal.throwIfAborted()
        return json(res,200,{image:Buffer.from(r.png).toString('base64'),notes:r.notes,start:r.start,end:r.start+r.duration})
      }
      if(state.active||state.paired)return json(res,409,{error:'已有同听页，请回到原页面。'})
      return json(res,200,{url:await panels.open(agent,{mode,page})})
    }catch(e){
      json(res,400,{error:/^[\u4e00-\u9fff]/.test(e?.message)?e.message:'操作没有完成，请稍后重试。'})
    }
  }
}
export function registerPanel(ctx,panels){
  if(typeof ctx.inject!=='function')return
  const warn=()=>ctx.logger?.warn?.('耳蜗界面扩展暂不可用，可使用 /cochlea --panel。')
  try{
    ctx.inject(['webServer','connection','agents'],scope=>{
      const mount=s=>{
        try{
          if(typeof s.webServer?.register!=='function'||typeof s.connection?.admit!=='function'||
            typeof s.agents?.get!=='function')return
          s.effect(()=>s.webServer.register({kind:'exact',path,handler:endpoint(s,panels)}))
        }catch{warn()}
      }
      // The authentication service was split out and renamed between
      // releases. Early hosts provide admission on connection itself.
      const auth=['connection:authentication','connection.authentication'].find(key=>service(scope,key))
      if(auth)scope.inject([auth],mount)
      else mount(scope)
    })
  }catch{warn()}
}
