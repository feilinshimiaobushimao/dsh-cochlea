import {options,install} from './models.js'
import {summary} from './manual.js'
import {localRun} from './pipeline.js'
import {validate} from './audio.js'
import {readSource} from './compat.js'
import {parseCommand} from './manual.js'

const [action='status',target,...rest]=process.argv.slice(2)
const stop=new AbortController()
process.once('SIGINT',()=>stop.abort())
const signal=stop.signal
try{
  const config=options()
  if(action==='install'&&target&&!rest.length){
    let last=0
    const ids=await install(target,{},signal,({id,done,total})=>{
      if(Date.now()-last<600&&done!==total)return
      last=Date.now()
      console.log(id,Math.round(done/total*100)+'%')
    })
    console.log('安装并校验完成',ids.join('、'))
  }else if(action==='status'&&!target){
    console.log('模型目录',config.root)
    console.log(await summary({},signal))
  }else if(action==='listen'&&target){
    const args=validate(parseCommand([target,...rest].join(' ')))
    if(args.source!=='file')throw new Error('共听需由 DSH 会话打开面板。')
    const source=await readSource({},{signal},{},args)
    const result=await localRun(source,{...args,image:false},signal)
    console.log(result.symbols)
    if(result.notes)console.log(result.notes)
  }else throw new Error('用法：node manage.js status | install 包名 | listen [选项] 文件名')
}catch(e){
  console.error(signal.aborted?'操作已取消。':e.message)
  process.exitCode=1
}
