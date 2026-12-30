import {Worker} from 'node:worker_threads'
import {assert,validate} from './audio.js'
import {service,canSee,readSource,save} from './compat.js'
import {manualCommand} from './manual.js'

export const name='cochlea'
export const inject=['tools']
const description=[
  '经用户要求感受音乐时使用。仅支持本会话的音频附件或指定收件目录内的 WAV、MP3、FLAC。默认听前 300 秒。一次最多 360 秒。长曲按顺序用 start 续听。',
  '本地冻结模型把音乐译成无字图；文字路由和未知路由会收到符号（仍是文本 token）。这是一种间接感知，不能声称直接听到原声或有身体体验。',
  '从左向右，换行接续。蓝绿偏静，紫偏幽暗，红偏紧张，黄橙偏明亮。图像亮度和厚度随力度起伏，尖角偏紧，圆弧偏柔。符号中 🟥! 紧张，🟧+ 活跃，🟦~ 柔和，○ 平顺，⬛· 极弱。每格内标点越多，力度越强。',
  '每对 ⟦ ⟧ 是一段独立选区。比较时逐段看主色、尖锐符号的集中程度和起伏，信号完全相同才算相同。回应时说明收到的是听感图或符号，顺着起伏谈期待、转折与余韵。区分音乐的表达和自己的模拟反应，不必逐项念图。不要凭空判断歌词、乐器、人物、曲名和精确事件。'
].join('')
export async function localRun(source,options,signal){
  signal?.throwIfAborted()
  const worker=new Worker(new URL('./worker.js',import.meta.url),{
    execArgv:[],workerData:{...source,...options},transferList:[source.data.buffer]})
  let timer,abort
  try{
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason||new Error('聆听已取消。'))
      signal?.addEventListener('abort',abort,{once:true})
      if(signal?.aborted)abort()
      timer=setTimeout(()=>reject(new Error('聆听超时，请缩短选区。')),110000)
      worker.once('message',r=>r.error?reject(new Error(r.error)):resolve(r))
      worker.once('exit',()=>reject(new Error('本地推理提前结束。')))
      worker.once('error',()=>reject(new Error('无法启动本地推理。请确认已安装插件依赖，并使用支持 Worker 的 DSH。')))
    })
  }finally{
    clearTimeout(timer)
    signal?.removeEventListener('abort',abort)
    await worker.terminate()
  }
}
export function tool(ctx,config={},run=localRun) {
  const mode=config.channel??'auto'
  assert(['auto','image','symbols'].includes(mode),'channel 可设为 auto、image、symbols。')
  let busy=false
  return {
    name:'cochlea_listen',description,timeoutMs:125000,
    parameters:{type:'object',additionalProperties:false,properties:{
      file:{type:'string',description:'可省略，使用本轮唯一音频附件。多文件或本地收件目录时填具体文件名，禁止路径。'},
      start:{type:'number',description:'起始秒数，默认 0，上限 3600。'},
      seconds:{type:'number',description:'一次读取 3–360 秒，默认 300。'},
      channel:{type:'string',enum:['auto','image','symbols'],description:'默认 auto。仅在用户指定时选 image 严格图片或 symbols 符号。受插件配置约束。'},
      rhythm:{type:'boolean',description:'符号模式下按需开启起音提示。默认 false。尾部 • 越密表示起音越频繁，圆点不计入力度。'}
    }},
    presentCall(args){
      return {card:'generic',title:'耳蜗 · 正在本地感知音乐',kind:'read',rawInput:args}
    },
    presentResult(_args,result){
      if(result.isError)return {card:'generic',title:'耳蜗 · 未能完成聆听'}
      const meta=result.meta
      const range=Number.isFinite(meta?.end)?' · '+meta.start+'–'+meta.end+' 秒':''
      const image=result.content?.some(p=>p.type==='image')
      return {card:'generic',title:(image?'耳蜗 · 无字听感图':'耳蜗 · 符号兼容模式')+range,
        content:[{type:'text',text:image?'模型通过图像间接感知音乐。':'模型收到的是文本 token，保留了部分起伏，可能误判。模型没有直接听到原声。'},...result.content]}
    },
    output:{
      schema:{type:'object',properties:{channel:{type:'string',enum:['symbols','image']},symbols:{type:'string'},
        type:{type:'string',enum:['image']},attachment:{type:'object'},start:{type:'number'},end:{type:'number'}},required:['channel','start','end'],additionalProperties:false},
      presentationMeta(_args,value){return {start:value.start,end:value.end,channel:value.channel}},
      render(_args,value){
        if(value.channel==='image'&&value.attachment)return [{type:'image',attachment:value.attachment}]
        return [{type:'text',text:value.symbols}]
      }
    },
    async execute(args,exec={}){
      const input=validate(args??{}), signal=exec.signal
      assert(!busy,'本机已有一个聆听任务。请等待完成。')
      busy=true
      try{
        assert(mode==='auto'||input.channel==='auto'||mode===input.channel,'请求的输出方式与插件的固定设置冲突。')
        const route=mode==='auto'?input.channel:mode
        const image=route!=='symbols'&&await canSee(ctx,exec)
        assert(route!=='image'||image,'当前路由未声明图像输入，严格图片模式已停止。')
        const source=await readSource(ctx,exec,config,input)
        const {symbols,png,duration}=await run(source,{image,start:input.start,seconds:input.seconds,rhythm:input.rhythm},signal)
        signal?.throwIfAborted()
        const common={start:input.start,end:+(input.start+duration).toFixed(3)}
        if(image&&png){
          try{
            const attachment=await save(ctx,png)
            signal?.throwIfAborted()
            return {...common,channel:'image',type:'image',attachment}
          }catch{
            signal?.throwIfAborted()
            if(route==='image')throw new Error('图片存储失败，严格图片模式未改用符号。')
          }
        }
        assert(route!=='image','没有可用图片。')
        return {...common,channel:'symbols',symbols}
      }finally{busy=false}
    }
  }
}
export function apply(ctx,config={}){
  const tools=service(ctx,'tools')
  assert(typeof tools?.register==='function','此 DSH 缺少支持的 tools.register 接口。')
  const definition=tool(ctx,config)
  tools.register(definition)
  const commands=service(ctx,'commands')
  if(config.channel!=='image'&&typeof commands?.register==='function'){
    try{commands.register(manualCommand(definition))}
    catch{ctx.logger?.warn?.('耳蜗的可选 /cochlea 命令未能注册。cochlea_listen 工具仍可用。')}
  }
}
