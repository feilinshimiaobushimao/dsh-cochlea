import {commandUpload} from './compat.js'
import {supports} from './audio.js'

// A person can run this from the composer even if the selected model cannot
// initiate function calls. No automatic model turn or session injection.
export function manualCommand(definition){
  const usage='在支持命令附件的界面随 /cochlea 附上一段 WAV、MP3 或 FLAC。也可以输入 /cochlea 文件名.wav，读取耳蜗收件目录中的单个文件。'
  return {
    name:'cochlea',
    description:'耳蜗 · 本地生成可复制的听感符号，供不能调用工具的模型使用。',
    input:{hint:'文件名，或随命令附加一段音频',attachments:true},
    recordInput:false,
    async handler({rawInput='',attachments=[],signal}){
      const file=rawInput.trim()
      if(!attachments.length&&(!file||file==='--help'))return {kind:'success',text:usage}
      const block=attachments[0]
      if(attachments.length&&(file||attachments.length!==1||block?.type!=='file'||!supports(block.attachment?.name)))
        return {kind:'error',text:usage}
      try{
        const result=await definition.execute({...(file?{file}:{}),channel:'symbols'},
          {signal,[commandUpload]:block?.attachment})
        const text=[
          '耳蜗 · 符号兼容模式 · '+result.start+'–'+result.end+' 秒',
          '本命令只在本地生成符号，未向模型发起提问。可复制下方符号给模型。它们仍是文本 token，可能丢失细节或被误读。',
          '从左向右，蓝绿偏静，紫偏幽暗，红偏紧张，黄橙偏明亮。! 紧张，+ 活跃，~ 柔和，○ 平顺，⬛· 极弱。每格形状越多，力度越强。',
          '',result.symbols
        ].join('\n')
        return {kind:'success',text}
      }catch(e){
        if(signal?.aborted)return {kind:'error',text:'聆听已取消。'}
        return {kind:'error',text:/^[\u4e00-\u9fa5]/.test(e?.message)?e.message:'无法处理这一段录音。'}
      }
    }
  }
}
