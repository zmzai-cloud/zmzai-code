const { contextBridge, ipcRenderer } = require('electron');
if (process.isMainFrame && location.protocol==='file:') {
  const request=(method,value)=>ipcRenderer.invoke('yunzai:request',method,value).then(result=>{
    if (result?.error) throw Error(result.error);
    return result?.data;
  });
  contextBridge.exposeInMainWorld('yunzai',{
    get:()=>request('get'),
    sprite:id=>request('sprite',id),
    act:action=>request('act',action),
    ask:input=>request('ask',input),
    cancelAsk:()=>request('cancel'),
    draft:input=>request('draft',input),
    composePet:text=>request('composePet',text),
    takePetDraft:id=>request('takePetDraft',id),
    onChange(fn){
      const handle=(_event,value)=>fn(value);
      ipcRenderer.on('yunzai:update',handle);
      return ()=>ipcRenderer.removeListener('yunzai:update',handle);
    },
    pointer:active=>ipcRenderer.send('yunzai:pointer',active),
    hold:active=>ipcRenderer.send('yunzai:hold',active),
    drag:(phase,x,y)=>ipcRenderer.send('yunzai:drag',phase,x,y),
  });
}
