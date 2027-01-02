const $=id=>document.getElementById(id)
let credential=location.hash.slice(1)
history.replaceState(null,'',location.pathname)
let connected=false,capture,starting=false,busy=false,downloading=false,offline=false,checking=false
let liveEnabled=false,selectedMirror
let generation=0
function message(id,text,bad=false){
  $(id).textContent=text
  $(id).classList.toggle('bad',bad)
}
async function post(path,data={},epoch,keepalive=false){
  const isAudio=path==='/pcm'
  const response=await fetch(path,{method:'POST',cache:'no-store',credentials:'omit',
    headers:{'X-Cochlea':credential,...(epoch?{'X-Share':epoch}:{}),
      'Content-Type':isAudio?'application/octet-stream':'application/json'},
    body:isAudio?data:JSON.stringify(data),keepalive,
    signal:AbortSignal.timeout(path==='/preview'?900000:path==='/status'?90000:5000)})
  const result=await response.json()
  if(!response.ok)throw new Error(result.error||'面板已失效，请从 DSH 输入栏的「耳蜗」重新打开。')
  return result
}
function update(){
  const active=!!capture
  $('share').disabled=$('mic').disabled=!connected||!liveEnabled||starting||!$('agree').checked
  $('agree').disabled=$('follow').disabled=$('followMode').disabled=!liveEnabled||active||starting
  $('followOptions').hidden=!$('follow').checked
  const paused=!!capture?.paused
  $('voiceOptions').hidden=!$('follow').checked||!['song','all'].includes($('followMode').value)
  $('language').disabled=$('recognizer').disabled=active||starting
  $('pause').hidden=!active
  $('pause').disabled=!!capture?.changing||starting
  $('pause').classList.toggle('resume',paused)
  $('pause').textContent=paused?'继续采集':'暂停采集'
  $('recall').hidden=!capture?.follow
  $('recall').disabled=!active||busy||capture.seconds<2
  $('mirror').disabled=downloading||offline
  $('share').hidden=$('mic').hidden=active
  $('stop').hidden=!active
  $('preview').disabled=!connected||!active||busy||capture.seconds<2
  $('preview').textContent=busy?'分析中…':'本机试听'
  $('state').classList.toggle('active',active&&!paused)
  $('state').classList.toggle('paused',paused)
  $('state').textContent=paused?'采集已暂停':active?(capture.kind==='mic'?'麦克风共享中':'系统或标签页共享中'):starting?'正在连接音源':'等待选择音源'
  $('refresh').disabled=!connected||checking
  for(const b of document.querySelectorAll('[data-pack]'))b.disabled=!connected||downloading||offline||b.dataset.unsupported==='true'
}
function disconnect(reason){
  connected=false
  halt()
  $('connection').textContent='未连接'
  $('connection').className='status bad'
  $('fatal').hidden=false
  message('fatal',reason||'连接已关闭，请从 DSH 的「耳蜗」重新打开。',true)
  update()
}
function releaseMedia(c){
  if(!c)return
  if(c.node){c.node.port.onmessage=null;c.node.disconnect()}
  c.input?.disconnect()
  c.stream?.getTracks().forEach(t=>t.stop())
  if(c.context&&c.context.state!=='closed')c.context.close().catch(()=>{})
  c.node=c.stream=c.input=c.context=null
}
function release(c){
  if(!c)return
  releaseMedia(c)
  if(c.epoch)post('/stop',{},c.epoch,true).catch(()=>{})
}
function halt(text='',bad=false){
  generation++
  const last=capture
  capture=null
  release(last)
  starting=false
  busy=false
  $('time').textContent='00:00'
  $('level').textContent='没有正在共享的声音'
  $('result').hidden=true
  $('ribbon').removeAttribute('src')
  $('cues').textContent=''
  $('agree').checked=false
  message('prompt',text,bad)
  message('followProgress','')
  message('progress','')
  update()
  draw()
}
function pad(n){return String(n).padStart(2,'0')}
function clock(seconds){return pad(Math.floor(seconds/60))+':'+pad(Math.floor(seconds%60))}
function enqueue(c,block){
  if(c!==capture||c.paused)return
  if(++c.pending>12){halt('本机处理没有跟上，已停止共享。请关闭占用过高的应用后重试。',true);return}
  let power=0
  for(const value of block)power+=(value/32768)**2
  const db=Math.max(-90,10*Math.log10(power/block.length))
  if(db> -65)c.lastSound=Date.now()
  c.levels.push(Math.min(1,Math.max(.01,(db+65)/60)))
  c.levels.shift()
  $('level').textContent=Date.now()-c.lastSound>4000?'近静音，请检查共享音频':Math.round(db)+' dBFS'
  draw()
  c.chain=c.chain.then(async()=>{
    if(c!==capture||c.paused)return
    const data=await post('/pcm',block,c.epoch)
    if(c!==capture||c.paused)return
    c.seconds=data.seconds
    $('time').textContent=clock(data.seconds)
    update()
  }).catch(()=>{if(c===capture&&!c.paused)halt('共享已断开，已停止捕获。',true)}).finally(()=>{c.pending--})
}
async function pause(){
  const c=capture
  if(!c||starting||c.changing)return
  if(c.paused)return start(c.kind,c)
  // End the real device tracks before the first await. Queued callbacks
  // see c.paused, including those already waiting on a previous POST.
  c.paused=true
  c.changing=true
  releaseMedia(c)
  $('level').textContent='未在采集声音'
  message('followProgress','')
  message('prompt','已释放音源，之前的听感仍可回顾。继续时需重新选择音源。')
  update()
  try{
    const r=await post('/pause',{},c.epoch)
    if(c!==capture)return
    c.seconds=r.seconds
    $('time').textContent=clock(c.seconds)
    if(c.follow&&c.seconds>=2)message('followProgress','点「回顾整段跟听」可补齐尾段。')
    c.changing=false
    update()
  }catch{if(c===capture)halt('暂停未获确认，已结束共享。',true)}
}
async function start(kind,previous){
  if(!connected||!liveEnabled||starting||(capture&&capture!==previous)||!$('agree').checked)return
  const turn=previous?generation:++generation
  starting=true
  message('prompt','请在浏览器中确认音源。')
  const c={kind,pending:0,chain:Promise.resolve(),lastSound:Date.now(),seconds:previous?.seconds??0,levels:previous?.levels??Array(98).fill(.01),
    follow:$('follow').checked?$('followMode').value:undefined}
  update()
  try{
    const media=navigator.mediaDevices
    if(kind==='tab'&&!media?.getDisplayMedia)throw Error('浏览器不支持屏幕共享，请在本机 Chrome 或 Edge 打开。')
    if(kind==='mic'&&!media?.getUserMedia)throw Error('浏览器不支持麦克风。')
    // Keep the user activation. No video frames are attached to a DOM element.
    c.context=new AudioContext({sampleRate:48000})
    const waking=c.context.resume()
    c.stream=await (kind==='tab'?media.getDisplayMedia({
      video:true,audio:{suppressLocalAudioPlayback:false},systemAudio:'include',
      windowAudio:'window',selfBrowserSurface:'exclude'
    }):media.getUserMedia({video:false,audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}}))
    if(turn!==generation){release(c);return}
    for(const video of c.stream.getVideoTracks())video.enabled=false
    const tracks=c.stream.getAudioTracks()
    if(!tracks.length)throw Error('所选音源没有共享声音。请选支持音频的标签页，并勾选共享音频。')
    for(const track of c.stream.getTracks())track.addEventListener('ended',()=>{
      if(turn===generation&&capture===c&&!c.paused)halt('浏览器已结束共享。')
    },{once:true})
    await waking
    await c.context.audioWorklet.addModule('/meter.js')
    c.node=new AudioWorkletNode(c.context,'cochlea-capture',{numberOfOutputs:1,outputChannelCount:[1]})
    if(turn!==generation){release(c);return}
    const result=await post(previous?'/resume':'/start',{kind,rate:c.context.sampleRate,confirm:true,follow:c.follow,
      stereo:true,language:$('voiceOptions').hidden?'auto':$('language').value,
      asr:$('voiceOptions').hidden?'auto':$('recognizer').value},previous?.epoch)
    c.epoch=result.epoch
    if(turn!==generation){release(c);return}
    if(tracks[0].readyState!=='live')throw Error('音源已关闭，请重新选择。')
    c.input=c.context.createMediaStreamSource(new MediaStream(tracks))
    c.node.port.onmessage=e=>enqueue(c,e.data)
    capture=c
    c.input.connect(c.node).connect(c.context.destination)
    message('prompt',c.follow?'整曲跟听中。听完后点「暂停采集」，即可回顾。':'已连接，可以回到 DSH 请模型同听。')
  }catch(e){
    release(c)
    if(turn===generation){
      if(previous&&!c.epoch){message('prompt','仍在暂停。继续采集需要重新授权音源。',true);return}
      capture=null
      message('prompt',e.name==='NotAllowedError'?'未取得许可，没有开始共享。':
        e.name==='NotFoundError'?'找不到音频设备。':e.message,true)
    }
  }finally{if(turn===generation){starting=false;update()}}
}
function draw(){
  const canvas=$('wave'),ctx=canvas.getContext('2d'),scale=Math.min(2,devicePixelRatio||1)
  const width=canvas.clientWidth,height=canvas.clientHeight
  if(!width||!height)return
  canvas.width=width*scale;canvas.height=height*scale
  ctx.scale(scale,scale)
  const gradient=ctx.createLinearGradient(0,0,width,0)
  gradient.addColorStop(0,'#60c9b5');gradient.addColorStop(.43,'#d0e9bc')
  gradient.addColorStop(.73,'#ffba81');gradient.addColorStop(1,'#f28a72')
  ctx.strokeStyle=gradient
  ctx.lineCap='round'
  const count=capture?capture.levels.length:116
  ctx.lineWidth=Math.max(1,width/count*.52)
  for(let i=0;i<count;i++){
    const t=i/count
    const demo=.04+.84*Math.sin(t*Math.PI)**.65*(.21+.79*Math.abs(Math.sin(t*10+1)))*(.43+.57*Math.cos(t*66)**2)
    const h=(capture?capture.levels[i]:demo)*height*.47
    const x=(i+.5)*width/count
    ctx.beginPath();ctx.moveTo(x,height/2-h);ctx.lineTo(x,height/2+h);ctx.stroke()
  }
}
async function preview(follow=false){
  if(!capture||busy)return
  const turn=generation
  busy=true;update()
  message('progress','正在本机分析，长片段和人声分离需要更多时间。')
  $('result').hidden=true
  try{
    const mode=$('mode').value
    const asr=!$('voiceOptions').hidden&&['song','all'].includes(mode)?$('recognizer').value:'auto'
    const language=!$('voiceOptions').hidden&&['song','all'].includes(mode)?$('language').value:'auto'
    const r=await post('/preview',follow?{source:'follow'}:{mode,asr,language,seconds:Number($('duration').value)})
    if(turn!==generation)return
    $('range').textContent='本次共享 '+r.start.toFixed(1)+'–'+(r.start+r.duration).toFixed(1)+' 秒 · 图和符号是间接线索，符号仍是文本 token。'
    $('ribbon').src='data:image/png;base64,'+r.png
    $('cues').textContent=r.symbols+(r.notes?'\n\n'+r.notes:'')
    $('result').hidden=false
    message('progress','分析完成，结果仅显示在本机面板。')
  }catch(e){if(turn===generation)message('progress',e.message,true)}
  finally{if(turn===generation){busy=false;update()}}
}
$('preview').onclick=()=>preview()
$('recall').onclick=()=>preview(true)
$('copy').onclick=async()=>{
  try{await navigator.clipboard.writeText($('cues').textContent);message('progress','已复制到剪贴板。')}
  catch{message('progress','浏览器未授予剪贴板权限，请手动选择文字。',true)}
}
function node(tag,text,style=''){
  const el=document.createElement(tag)
  el.textContent=text;el.className=style
  return el
}
function mib(bytes){return (bytes/1048576).toFixed(1)+' MiB'}
const label={vocals:'逐句唱词增强',recheck:'多路复听',speech:'语音',song:'歌曲',speakers:'匿名分人',environment:'环境声',recommended:'推荐组合',all:'全部模型'}
function installButton(id,text,style='outline',unsupported=false){
  const b=node('button',text,style)
  b.dataset.pack=id
  if(unsupported){
    b.dataset.unsupported='true'
    b.textContent+=' · 需 x64 CPU 后端'
  }
  b.onclick=async()=>{
    if(offline||downloading)return
    try{
      downloading=true;update()
      message('modelMessage','正在连接模型站点…')
      await post('/install',{key:id,mirror:$('mirror').value})
    }catch(e){downloading=false;message('modelMessage',e.message,true);update()}
  }
  return b
}
async function refresh(){
  if(checking)return
  checking=true;update()
  try{
    const r=await post('/status')
    offline=r.offline
    $('sourceBox').hidden=offline||r.fixedMirror
    $('mirror').value=selectedMirror??r.mirror
    $('backend').textContent=(offline?'已开启离线模式':r.fixedMirror?'下载来源 '+r.mirror:'按需安装，下载完成后自动校验')+' · '+(r.runtimes.cpu?'CPU 后端优先':'WASM 后端')+' · '+(r.runtimes.speech?'已检测到语音运行库':'缺少本地语音运行库，请检查可选依赖')
    $('bundles').replaceChildren()
    for(const g of r.groups)if(g.bytes){
      const element=installButton(g.id,label[g.id]+' · '+mib(g.bytes),g.id==='recommended'?'primary':'outline',
        !r.runtimes.cpu&&g.ids.includes('kiki'))
      element.title=g.ids.join(' + ')
      $('bundles').append(element)
    }
    $('list').replaceChildren()
    for(const m of r.models){
      const line=node('div','','line'),info=node('div',m.title)
      info.append(node('small',m.id+' · '+mib(m.bytes)))
      line.append(info,m.installed?node('span','已校验 ✓','good'):installButton(m.id,'安装','outline',
        m.id==='kiki'&&!r.runtimes.cpu))
      $('list').append(line)
    }
  }catch(e){message('modelMessage',e.message,true)}
  finally{checking=false;update()}
}
async function heartbeat(){
  if(!connected)return
  try{
    const shared=capture
    const {progress:p,active,follow}=await post('/heartbeat')
    if(shared&&shared===capture&&!active)halt('声音中断，共享已自动停止。',true)
    if(follow&&shared&&shared===capture){
      const finished=follow.parts?'已串联 '+follow.parts+' 段 · '+clock(follow.start)+'–'+clock(follow.end):''
      const tail=follow.computing?'正在分析':shared.paused?
        shared.seconds<2?'采集不足两秒，继续后可回顾':follow.tail>0?'点「回顾整段跟听」补齐尾段':'':
        !follow.parts?'正在积累第一段听感':''
      message('followProgress',follow.error||[finished,tail,follow.gap?'部分片段因延迟未保留':''].filter(Boolean).join(' · '),
        !!follow.error||follow.gap)
    }
    if(p?.finished||p?.error){
      if(downloading){
        downloading=false
        $('download').hidden=true
        message('modelMessage',p.error||'下载完成，文件校验通过。',!!p.error)
        await refresh()
      }
    }else if(p){
      downloading=true
      $('download').hidden=false
      $('meter').value=p.total?p.done/p.total:0
      $('downloadText').textContent=p.id+' · '+mib(p.done)+' / '+mib(p.total)
      message('modelMessage','')
    }
    update()
    setTimeout(heartbeat,1600)
  }catch{disconnect()}
}
function tab(models){
  $('models').hidden=!models;$('hear').hidden=models
  $('modelsTab').setAttribute('aria-pressed',String(models))
  $('hearTab').setAttribute('aria-pressed',String(!models))
  if(models&&connected)refresh()
  if(!models)draw()
}
$('hearTab').onclick=()=>tab(false)
$('modelsTab').onclick=()=>tab(true)
$('refresh').onclick=refresh
$('mirror').onchange=()=>{selectedMirror=$('mirror').value}
$('cancel').onclick=()=>post('/cancel').catch(()=>disconnect())
$('agree').onchange=update
$('follow').onchange=update
$('followMode').onchange=update
$('pause').onclick=pause
$('share').onclick=()=>start('tab')
$('mic').onclick=()=>start('mic')
$('stop').onclick=()=>halt('已停止共享，缓冲已清空。')
window.addEventListener('pagehide',()=>{
  if(connected){
    // End the device synchronously. The authenticated departure also
    // clears paused sessions which have no active audio heartbeat.
    if(capture)capture.epoch=null
    connected=false
    halt()
    post('/leave',{},undefined,true).catch(()=>{})
  }
})
window.addEventListener('pageshow',e=>{
  if(e.persisted&&!connected)disconnect('上一次共享已经关闭。请从 DSH 的「耳蜗」重新打开。')
})
window.addEventListener('resize',draw)
draw();update()
try{
  const result=await post('/pair')
  credential=result.credential
  liveEnabled=result.live
  if(result.mode){$('mode').value=result.mode;$('followMode').value=result.mode}
  connected=true
  if(result.page==='models')tab(true)
  if(!liveEnabled){
    message('prompt','当前配置已禁用同听。')
    tab(true)
  }
  $('connection').textContent='本机已连接'
  $('connection').className='status ok'
  update()
  heartbeat()
}catch{disconnect('本机链接已使用或过期。请从 DSH 的「耳蜗」重新打开。')}
