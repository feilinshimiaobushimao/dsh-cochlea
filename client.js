window.__ModuleLoader__.load({
  id:'dsh-cochlea',
  factory(require){
    const {createElement:h,useRef,useState,useEffect}=require('react')
    const {createPortal}=require('react-dom')
    const css=`
.co-entry,.co-dialog{font:13px/1.55 system-ui,"Microsoft YaHei",sans-serif;color:inherit}
.co-entry{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;background:none;border:none;border-radius:8px;padding:4px 7px;cursor:pointer}
.co-entry:hover{background:#8b9aab22}
.co-entry svg{height:17px;width:17px}
.co-dialog{--bg:#fffefa;--ink:#192f31;--muted:#586866;--line:#dfe2d9;--green:#076a5e;--tint:#e4f2e9;--soft:#f6f6f0;--bad:#9b3529;position:fixed;inset:0;margin:auto;box-sizing:border-box;padding:0;width:min(500px,94vw);max-height:92dvh;overflow:auto;overscroll-behavior:contain;white-space:normal;text-align:left;border-radius:21px;border:1px solid var(--line);background:var(--bg);color:var(--ink);box-shadow:0 20px 80px #001a2138}
.co-dialog::backdrop{background:#05181959}
@media(prefers-color-scheme:dark){.co-dialog{color-scheme:dark;--bg:#192729;--ink:#ebf6ee;--muted:#b2c5c5;--line:#384a49;--green:#7cdebd;--tint:#194339;--soft:#213234;--bad:#ffb398}}
.co-dialog *{box-sizing:border-box}
.co-dialog button,.co-dialog a{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;text-decoration:none;font:inherit;color:inherit;border-radius:10px;padding:9px 12px;border:1px solid var(--line);background:transparent}
.co-dialog button:disabled{cursor:default;opacity:.5}
.co-entry:focus-visible,.co-dialog :focus-visible{outline:2px solid #f19560;outline-offset:2px}
.co-dialog :is(button:enabled,a):hover{border-color:var(--green)}
.co-dialog .co-head,.co-dialog .co-actions,.co-dialog .co-line{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.co-dialog .co-head{padding:16px 22px;justify-content:space-between;border-bottom:1px solid var(--line)}
.co-head svg{color:var(--green);width:27px;height:27px}
.co-dialog strong{font-weight:650;font-size:17px}
.co-dialog small{display:block;color:var(--muted);font-size:12px;line-height:1.6}
.co-dialog .co-x{padding:2px 9px;font-size:20px;border:0}
.co-dialog .co-inside{padding:20px 22px}
.co-dialog .co-monitor{position:relative;color:white;isolation:isolate;overflow:hidden;background:radial-gradient(circle at 85% 40%,#24514d,transparent 70%),#132f32;border-radius:14px;padding:19px 17px;min-height:92px}
.co-dialog .co-monitor small{color:#c1d9d4;padding-top:5px}
.co-monitor svg{position:absolute;right:12px;bottom:10px;width:38%;height:74px;z-index:-1}
.co-dialog .co-grid{display:grid;grid-template-columns:1fr 1fr;gap:9px}
.co-dialog .co-grid button{display:block;text-align:left;line-height:1.6;padding:10px 13px;font-size:14px}
.co-dialog .co-grid button:last-child{grid-column:1/-1}
.co-dialog .co-grid button[aria-pressed=true]{border-color:var(--green);color:var(--green);background:var(--tint)}
.co-dialog .co-grid button[aria-pressed=true]::before{content:'✓';float:right;font-size:13px}
.co-dialog .co-label{font-weight:650;margin:16px 0 9px}
.co-dialog .co-actions{margin:16px 0 10px}
.co-dialog .co-actions button{flex:auto}
.co-dialog .co-primary{background:#076a5e;color:#fff;border-color:#076a5e;font-weight:600}
.co-dialog .co-stop,.co-dialog .co-err{color:var(--bad)}
.co-dialog .co-tip,.co-dialog .co-err{margin:12px 0;padding:12px;border-radius:10px;background:var(--soft);overflow-wrap:anywhere}
.co-dialog .co-tip a,.co-dialog .co-tip button{margin:6px 6px 0 0;padding:5px 9px}
.co-dialog .co-text{margin:10px 0;font-size:12px;line-height:1.75;white-space:pre-wrap;max-height:190px;overflow:auto;overflow-wrap:anywhere;user-select:text}
.co-dialog img{max-width:100%;border-radius:10px;margin-top:12px}
.co-dialog .co-foot{padding:14px 22px;background:var(--soft);border-top:1px solid var(--line)}
@media(max-width:420px){.co-dialog .co-inside{padding:14px}.co-monitor svg{width:27%}.co-dialog .co-grid button{padding:8px 10px}.co-dialog .co-grid small{font-size:11px}}
`
    const logo=()=>h('svg',{viewBox:'0 0 48 48','aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:3.6,strokeLinecap:'round'},
      h('path',{d:'M22 42C9 42 4 33 4 23 4 12 12 5 23 5c13 0 21 8 21 19 0 10-7 16-16 16-9 0-16-6-16-15 0-8 5-13 12-13 8 0 13 5 13 12s-5 10-10 10-8-4-8-9c0-4 3-6 6-6 4 0 6 2 6 5s-2 4-4 4'}))
    const wave=()=>h('svg',{viewBox:'0 0 150 80','aria-hidden':true},
      Array.from({length:37},(_,i)=>{
        const a=(3+29*Math.sin((i+1)*Math.PI/38)**.7*(.57+.42*Math.cos(i*1.42))*(.65+.35*Math.sin(.4*i)))
        return h('path',{key:i,d:'M'+(3+i*4)+' '+(40-a)+'v'+2*a,stroke:i<14?'#85d7bd':i<25?'#e5dc9a':'#ffab7f',strokeWidth:2.5,strokeLinecap:'round'})
      }))
    const choices=[['music','音乐起伏','感受整首的变化'],['song','歌曲与唱词','人声、合唱与伴奏'],['speech','语音与语气','听写和表达方式'],['environment','环境声','识别声音事件'],['all','综合聆听','音乐、人声和声景']]
    const time=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(Math.floor(n%60)).padStart(2,'0')
    const div=(name,...children)=>h('div',{className:'co-'+name},...children)
    const btn=(text,onClick,disabled=false,style='')=>h('button',{type:'button',onClick,disabled,className:style},text)
    async function request(sessionId,action,extra={}){
      const r=await fetch('/cochlea/panel/v1',{method:'POST',cache:'no-store',credentials:'same-origin',
        headers:{'Content-Type':'application/json','X-DSH-Cochlea':'1'},body:JSON.stringify({sessionId,action,...extra}),
        signal:AbortSignal.timeout(action==='review'?900000:10000)})
      const data=await r.json().catch(()=>({}))
      if(!r.ok||typeof data.active!=='boolean'&&action==='status')throw Error(data.error||'当前 DSH 未提供图形接口，可用 /cochlea --panel。')
      return data
    }
    function Panel({sessionId,close}){
      const dialog=useRef(null),[state,set]=useState(null),[mode,choose]=useState('music')
      const [error,fail]=useState(''),[link,offer]=useState(''),[wait,lock]=useState(''),[review,show]=useState()
      const [confirm,ask]=useState(false),[copied,copy]=useState(false)
      const current=useRef(true)
      useEffect(()=>{
        current.current=true
        dialog.current?.showModal()
        let timer
        async function refresh(){
          try{
            const info=await request(sessionId,'status')
            if(!current.current)return
            set(info)
            if(info.paired)offer('')
            if(!info.active)show(null)
          }catch(e){if(current.current)fail(e.message)}
          if(current.current)timer=setTimeout(refresh,1800)
        }
        refresh()
        return ()=>{current.current=false;clearTimeout(timer)}
      },[sessionId])
      async function act(action,page='hear'){
        if(wait)return
        fail('');lock(action);ask(false);copy(false)
        try{
          const r=await request(sessionId,action,{mode,page})
          if(!current.current)return
          if(action==='open'){
            if(!/^http:\/\/127\.0\.0\.1:\d{1,5}\/#[\w-]{43}$/.test(r.url))throw Error('本机面板地址无效。')
            offer(r.url)
            window.open(r.url,'_blank','noopener,noreferrer')
          }else if(action==='review')show(r)
          else{offer('');show(null);set(r)}
        }catch(e){if(current.current)fail(e.message)}
        finally{if(current.current)lock('')}
      }
      const opening=!!wait||!state,active=state?.active,paired=state?.paired
      const headline=state?.paused?'已暂停采集':active?'正在同听':paired?'同听页已打开':state?'选择聆听方式':'正在连接耳蜗…'
      const status=active?'已采集 '+time(state.seconds)+(state.follow?' · 已串联 '+state.follow.parts+' 段':''):paired?'请在同听页确认音源':'当前会话 · 本机分析'
      return h('dialog',{ref:dialog,'aria-label':'耳蜗同听面板',className:'co-dialog',onClose:close,
        onClick:e=>{if(e.target===dialog.current){const r=e.target.getBoundingClientRect()
          if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()}}},
        div('head',div('line',logo(),h('strong',null,'耳蜗'),h('small',null,'2.1')),h('button',{type:'button',className:'co-x','aria-label':'关闭面板',onClick:close},'×')),
        div('inside',
          div('monitor',wave(),h('strong',null,headline),h('small',null,status)),
          !paired&&state?.live!==false&&h('div',null,div('label','这次想听什么？'),
            div('grid',...choices.map(([k,title,desc])=>h('button',{type:'button',key:k,'aria-pressed':mode===k,onClick:()=>choose(k),disabled:!!wait},
              title,h('small',null,desc))))),
          !paired?div('actions',
            state?.live!==false&&btn(wait==='open'?'正在打开…':'打开同听页 ↗',()=>act('open'),opening,'co-primary'),
            btn('模型管理 ↗',()=>act('open','models'),opening)):
            div('actions',state.follow&&btn(wait==='review'?'分析中…':'回顾整段听感',()=>act('review'),opening||state.seconds<2,'co-primary'),
              btn(confirm?'确认结束并清空':'关闭同听页',()=>confirm?act('close'):ask(true),wait==='close','co-stop'),
              confirm&&btn('取消',()=>ask(false))),
          link&&!paired&&div('tip','若浏览器没有打开，请在本机使用此一次性链接。3 分钟有效，请勿转发。',
            h('div',null,h('a',{href:link,target:'_blank',rel:'noopener noreferrer'} ,'手动打开'),
              btn(copied?'已复制':'复制链接',async()=>{try{await navigator.clipboard.writeText(link);copy(true)}catch{fail('无法复制，请使用手动打开。')}}))),
          error&&h('div',{role:'alert',className:'co-err'},error),
          state?.follow?.gap&&div('err','部分声音因延迟未能处理，回顾中会标出缺口。'),
          review&&h('div',null,h('img',{alt:'本次跟听的听感图',src:'data:image/png;base64,'+review.image}),h('div',{className:'co-text'},review.notes)),
          h('small',null,paired?'暂停或继续请回到同听页。关闭这个对话框不影响采集。':'请在本机浏览器选择音源并授权。原声保留最近 90 秒，连续跟听可回顾全程。')),
        div('foot',h('small',null,active?'回到当前对话说「用耳蜗回顾这次跟听」。预览不会自动发给模型。':'本地歌曲可直接附在对话里，说「用耳蜗听完整首歌」。')))
    }
    function Entry({sessionId}){
      const [open,toggle]=useState(false)
      if(!sessionId)return null
      return h('span',null,h('style',null,css),
        h('button',{type:'button',className:'co-entry',title:'耳蜗 · 同听和模型管理','aria-haspopup':'dialog',
          'aria-expanded':open,onClick:()=>toggle(true)},logo(),'耳蜗'),
        open&&createPortal(h(Panel,{sessionId,close:()=>toggle(false)}),document.body))
    }
    return {inject:['slots'],apply(ctx){
      if(typeof ctx.slots?.inject!=='function'||typeof ctx.slots?.register!=='function')return
      ctx.slots.inject('conversation.input.right',()=>ctx.slots.register({
        name:'conversation.input.right',id:'dsh-cochlea',order:32,label:()=> '耳蜗'
      },props=>h(Entry,{sessionId:props.sessionId,key:props.sessionId})))
    }}
  }
})
