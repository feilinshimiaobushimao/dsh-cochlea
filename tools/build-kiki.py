"""Rebuild the two weight-free CPU graphs for the pinned Echora Kiki checkpoint.

Offline build tool only. Use Python with onnx==1.19.1 and numpy. The model
itself stays in the user's optional model folder. No remote Python is loaded.
"""
from pathlib import Path
import json, sys, hashlib, math
import numpy as np
from onnx import TensorProto as T, helper as h, numpy_helper, save_model

root=Path(sys.argv[1])
dest=Path(sys.argv[2]) if len(sys.argv)>2 else root
file=root/'model.safetensors'
with file.open('rb') as f:
    if hashlib.file_digest(f,'sha256').hexdigest()!='bdcf28331fb02438c4408dc8e7d47158ebd1b1b42d957f24ab3edf97894d4a53':
        raise ValueError('Unexpected checkpoint')
    f.seek(0)
    offset=int.from_bytes(f.read(8),'little')+8
    info=json.loads(f.read(offset-8))
def vi(name,dims,t=T.FLOAT):
    return h.make_tensor_value_info(name,t,dims)
def write(filename):
    graph=h.make_graph(nodes,filename,inputs,outputs,initializer=params)
    model=h.make_model(graph,producer_name='Cochlea',ir_version=10,opset_imports=[h.make_opsetid('',20)])
    save_model(model,dest/(filename+'.onnx'))
    print(filename,len(nodes),len(params))
def op(name,*args,label=None,**attrs):
    y=label or 'o'+str(len(nodes))
    nodes.append(h.make_node(name,list(args),[y],**attrs))
    return y
def const(x,dtype=np.int64):
    name='p'+str(len(params))
    params.append(numpy_helper.from_array(np.array(x,dtype=dtype),name=name))
    return name
def weight(key):
    if key in emitted:return emitted[key]
    row=info[key]
    assert row['dtype']=='BF16'
    a,b=row['data_offsets']
    p=T(name=key,data_type=T.BFLOAT16,dims=row['shape'],data_location=T.EXTERNAL)
    for k,v in dict(location='model.safetensors',offset=offset+a,length=b-a).items():
        p.external_data.add(key=k,value=str(v))
    params.append(p)
    y=op('Cast',key,to=T.FLOAT)
    emitted[key]=y
    return y
def reshape(x,*dims):
    return op('Reshape',x,const(dims))
def tr(x,*perm):
    return op('Transpose',x,perm=list(perm))
def bias(x,key):
    return op('Add',x,weight(key+'.bias')) if key+'.bias' in info else x
def proj(x,key):
    y=op('MatMul',x,tr(weight(key+'.weight'),1,0))
    return bias(y,key)
def norm(x,key,eps=1e-5):
    return op('LayerNormalization',x,weight(key+'.weight'),weight(key+'.bias'),epsilon=eps,axis=-1)
def silu(x):
    return op('Mul',op('Sigmoid',x),x)
def attention(q,k,v,size,mask=None):
    scores=op('MatMul',op('Mul',q,const(size**-.5,np.float32)),tr(k,0,1,3,2))
    if mask:scores=op('Add',scores,mask)
    return op('MatMul',op('Softmax',scores,axis=-1),v)

# Whisper Medium acoustic encoder, one 30 s tile. Keep the time axis fixed,
# including padding, to match the checkpoint's positional embeddings.
params,nodes,emitted=[],[],{}
inputs=[vi('mel',[1,80,3000])]
outputs=[vi('audio',[375,1024])]
x='mel'
wh='model.whisper_encoder.'
for i in (1,2):
    prefix=wh+'conv'+str(i)
    x=op('Gelu',op('Conv',x,weight(prefix+'.weight'),weight(prefix+'.bias'),strides=[i],pads=[1,1]))
x=op('Add',tr(x,0,2,1),weight(wh+'embed_positions.weight'))
for i in range(24):
    key=wh+'layers.'+str(i)+'.'
    y=norm(x,key+'self_attn_layer_norm')
    q,k,v=[tr(reshape(proj(y,key+'self_attn.'+s+'_proj'),1,1500,16,64),0,2,1,3) for s in 'qkv']
    a=reshape(tr(attention(q,k,v,64),0,2,1,3),1,1500,1024)
    x=op('Add',x,proj(a,key+'self_attn.out_proj'))
    y=norm(x,key+'final_layer_norm')
    x=op('Add',x,proj(op('Gelu',proj(y,key+'fc1')),key+'fc2'))
x=reshape(norm(x,wh+'layer_norm'),375,4096)
a='model.vq_adaptor.layers.'
x=norm(proj(silu(proj(x,a+'0')),a+'2'),a+'3',1e-6)
op('Identity',x,label='audio')
write('kiki-encoder')

# Qwen3 causal decoder. Frontend supplies the time markers, causal mask,
# and rotary features common to all layers. K/V tensors stay inside ORT.
params,nodes,emitted=[],[],{}
inputs=[vi('ids',['n'],T.INT64),vi('audio',['n',1024]),vi('cos',['n',128]),vi('sin',['n',128]),vi('mask',['n','total'])]
outputs=[vi('logits',[151936])]
prefix='model.language_model.'
embed=weight(prefix+'embed_tokens.weight')
index=op('Equal','ids',const(151671))
x=op('Where',op('Unsqueeze',index,const([1])),'audio',op('Gather',embed,'ids',axis=0))
mapping=const([i//2 for i in range(16)])
def rms(x,key):
    m=op('ReduceMean',op('Mul',x,x),const([-1]),keepdims=1)
    return op('Mul',op('Div',x,op('Sqrt',op('Add',m,const(1e-6,np.float32)))),weight(key+'.weight'))
def rotary(x):
    lo=op('Slice',x,const([0]),const([64]),const([3]))
    hi=op('Slice',x,const([64]),const([128]),const([3]))
    turn=op('Concat',op('Neg',hi),lo,axis=3)
    return op('Add',op('Mul',x,'cos'),op('Mul',turn,'sin'))
def cache(name,x):
    inputs.append(vi('past_'+name,[1,8,'past',128]))
    outputs.append(vi('next_'+name,[1,8,'total',128]))
    both=op('Concat','past_'+name,x,label='next_'+name,axis=2)
    return op('Gather',both,mapping,axis=1)
for i in range(28):
    layer=prefix+'layers.'+str(i)+'.'
    key=layer+'self_attn.'
    y=rms(x,layer+'input_layernorm')
    q,k,v=[tr(reshape(proj(y,key+s+'_proj'),1,-1,heads,128),0,2,1,3) for s,heads in zip('qkv',[16,8,8])]
    q=rotary(rms(q,key+'q_norm'))
    k=cache('k'+str(i),rotary(rms(k,key+'k_norm')))
    v=cache('v'+str(i),v)
    a=reshape(tr(attention(q,k,v,128,'mask'),0,2,1,3),-1,2048)
    x=op('Add',x,proj(a,key+'o_proj'))
    y=rms(x,layer+'post_attention_layernorm')
    key=layer+'mlp.'
    x=op('Add',x,proj(op('Mul',silu(proj(y,key+'gate_proj')),proj(y,key+'up_proj')),key+'down_proj'))
y=rms(op('Gather',x,const(-1),axis=0),prefix+'norm')
op('MatMul',y,tr(embed,1,0),label='logits')
write('kiki-decoder')
