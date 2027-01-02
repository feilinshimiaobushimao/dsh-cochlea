// Resolve proxy settings only for an explicitly requested model download.
// Do not change DSH's global dispatcher, run PAC scripts or read browser data.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join,isAbsolute} from 'node:path'

const query=promisify(execFile)
const settings='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
async function value(name){
  const root=process.env.SystemRoot
  if(!root||!isAbsolute(root))return ''
  try{
    const {stdout}=await query(join(root,'System32','reg.exe'),['query',settings,'/v',name],
      {windowsHide:true,shell:false,timeout:2500,maxBuffer:65536})
    return stdout.match(/\bREG_(?:DWORD|SZ)\s+([^\r\n]+)/i)?.[1].trim()??''
  }catch{return ''}
}
export function windowsProxy(server){
  const address=server.includes('=')?server.split(';').map(s=>s.trim())
    .find(x=>/^https=/i.test(x))?.slice(6):server
  if(!address||!/^(?:https?:\/\/)?(?:\[[\da-f:]+\]|[\w.-]+):\d{1,5}$/i.test(address))return
  try{
    const url=new URL(address.includes('://')?address:'http://'+address)
    if(url.port!=='0')return url.href
  }catch{}
}
export async function modelDispatcher(env=process.env,platform=process.platform,read=value){
  const explicit=env.https_proxy??env.HTTPS_PROXY??env.http_proxy??env.HTTP_PROXY
  let proxy=explicit
  let noProxy=env.no_proxy??env.NO_PROXY??''
  if(explicit==null&&platform==='win32'&&env.DSH_COCHLEA_SYSTEM_PROXY!=='0'&&Number(await read('ProxyEnable'))===1){
    proxy=windowsProxy(await read('ProxyServer'))
    if(proxy){
      const bypass=(await read('ProxyOverride')).split(';').map(s=>s.trim()).filter(s=>s&&s!=='<local>')
      if(bypass.includes('*')||noProxy==='*')return
      noProxy=[noProxy,...bypass].filter(Boolean).join(',')
    }
  }
  if(!proxy)return
  const {EnvHttpProxyAgent}=await import('undici')
  return new EnvHttpProxyAgent({httpsProxy:proxy,httpProxy:'',noProxy})
}
