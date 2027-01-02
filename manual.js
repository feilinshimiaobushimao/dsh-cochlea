import {commandUpload} from './compat.js'
import {supports,assert} from './audio.js'
import {status,install} from './models.js'

export const commandAgent=Symbol('cochlea panel owner')
const usage=[
  '耳蜗 2.1 · 附上 WAV、MP3、FLAC、Ogg Opus/Vorbis 或 AMR，或指定收件目录中的文件名。',
  '/cochlea 文件名.wav   自动分段听完整首，返回听感符号',
  '/cochlea --full 文件名.wav   实际时间刻度和分段变化',
  '/cochlea --speech 对话.wav   语音和语气',
  '/cochlea --song --zh --lrc 新歌.flac   人声与同名本地 LRC',
  '/cochlea --all --start 30 --seconds 20 演出.mp3   综合聆听',
  '/cochlea --env   声景，随命令附加音频',
  '/cochlea --panel   打开本机模型管理和授权同听入口',
  '/cochlea --live --speech --seconds 15   听本次共享的最近 15 秒',
  '/cochlea --follow   回顾用户已开启的连续跟听，从开始到当前',
  '/cochlea --stop   结束面板与共享，清空共听缓冲',
  '/cochlea --status   本地模型状态',
  '/cochlea --install speech   按需下载，可选 song、vocals、recheck、environment、speakers、recommended 或单项名称',
  '可加 --full、--language zh、--asr sensevoice 或 --speakers 2。命令不会主动向模型发消息。'
].join('\n')
export async function summary(config,signal){
  const state=await status(config,signal)
  return ['耳蜗 2.1 · 内置音乐听感可用',
    '语音运行库'+(state.runtimes.speech?'已检测到':'不可用')+' · 推理后端 '+(state.runtimes.cpu?'CPU 优先':'WASM')+' · '+(state.offline?'离线':state.mirror),
    ...state.models.map(m=>(m.installed?'✓ ':'○ ')+m.id+' · '+m.title+' · '+(m.bytes/1048576).toFixed(1)+' MiB'),
    '点击会话输入栏「耳蜗」进入模型管理，或用 /cochlea --panel。'
  ].join('\n')
}
export function parseCommand(raw){
  const args={}
  let left=raw.trim()
  while(left.startsWith('--')){
    const flag=left.match(/^--(\S*)\s*/)[0]
    const key=flag.trim().slice(2)
    left=left.slice(flag.length)
    if(key==='')break
    if(['speech','song','all','music','environment','env'].includes(key))args.mode=key==='env'?'environment':key
    else if(key==='lrc')args.reference=true
    else if(key==='live')args.source='live'
    else if(key==='follow')args.source='follow'
    else if(key==='full')args.detail='full'
    else if(key==='zh')args.language='zh'
    else if(key==='rhythm')args.rhythm=true
    else if(['language','asr','start','seconds','speakers'].includes(key)){
      const token=left.split(/\s+/)[0]
      assert(token,'缺少命令参数。')
      args[key]=['language','asr'].includes(key)?token:Number(token)
      left=left.slice(token.length).trimStart()
    }else throw Error('未知选项，请看 /cochlea --help。')
  }
  if(left)args.file=left.replace(/^"(.+)"$/,'$1')
  return args
}
export function manualCommand(definition,panels,config={}){
  return {
    name:'cochlea',
    description:'耳蜗 · 本地聆听、语音语气、歌曲、声景和共听面板。',
    input:{hint:'附音频、填文件名，或输入 --panel / --help',attachments:true},
    recordInput:false,
    async handler({rawInput='',attachments=[],signal,agent}){
      const line=rawInput.trim()
      if(!attachments.length&&(!line||line==='--help'))return {kind:'success',text:usage}
      const success=text=>({kind:'success',text})
      try{
        if(!attachments.length){
          if(line==='--status')return success(await summary(config,signal))
          if(line==='--panel')return success('仅在 DSH 所在电脑的浏览器打开，有效期三分钟，限本次会话使用。请勿转发。\n'+await panels.open(agent)+'\n共享仅在你确认后开始。用 /cochlea --stop 关闭面板。')
          if(line==='--stop'){panels.close(agent);return success('本会话的面板和共享已关闭，滚动缓冲已清空。')}
          if(line.startsWith('--install ')){
            const key=line.slice(10).trim()
            const stop=panels?.signal&&signal?AbortSignal.any([panels.signal,signal]):signal??panels?.signal
            const ids=await install(key,config,stop)
            return success('已校验并安装 '+ids.join('、')+'。')
          }
        }
        const input=parseCommand(line),block=attachments[0]
        if(attachments.length&&(input.file||input.source||attachments.length!==1||block?.type!=='file'||!supports(block.attachment?.name)))
          return {kind:'error',text:usage}
        const result=await definition.execute({...input,channel:'symbols'},
          {signal,[commandUpload]:block?.attachment,[commandAgent]:agent})
        const text=[
          '耳蜗 · 符号兼容模式 · '+result.start+'–'+result.end+' 秒',
          '本命令仅在本地分析，未向模型发起提问。符号仍是文本 token，可能丢失细节或被误读。',
          input.source==='follow'?'符号从左向右表示跟听时的起伏。语音和环境声模式只看力度，忽略配色。':
            ['speech','environment'].includes(input.mode)?'符号从左向右表示力度变化。':'从左向右，蓝绿偏静，紫偏幽暗，红偏紧张，黄橙偏明亮。! 紧张，+ 活跃，~ 柔和，○ 平顺，⬛· 极弱。每格形状越多，力度越强。',
          '',result.symbols,...(result.notes?['',result.notes]:[])
        ].join('\n')
        return success(text)
      }catch(e){
        if(signal?.aborted)return {kind:'error',text:'聆听已取消。'}
        return {kind:'error',text:/^[\u4e00-\u9fff]/.test(e?.message)?e.message:'无法处理这一段录音。'}
      }
    }
  }
}
