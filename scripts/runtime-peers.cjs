const fs=require('node:fs'); const path=require('node:path');
function auditPeerClosure(root) {
  root=path.resolve(root); const missing=[];const seen=new Set();
  function found(dir, peer) {
    let current=dir;
    while(current===root || current.startsWith(root+path.sep)) {
      if(fs.existsSync(path.join(current,'node_modules',peer,'package.json')))return true;
      const parent=path.dirname(current);if(parent===current)break;current=parent;
    }
    return false;
  }
  function list(dir) {
    if(!fs.existsSync(dir))return;
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {
      if(entry.name.startsWith('.'))continue;
      const item=path.join(dir,entry.name);
      if(entry.name.startsWith('@'))list(item);
      else if(fs.existsSync(path.join(item,'package.json')))check(item);
    }
  }
  function check(dir) {
    const real=fs.realpathSync(dir); if(seen.has(real))return;seen.add(real);
    let pkg;try {pkg=JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8'));} catch {throw Error(`无法读取依赖清单：${dir}`);}
    for(const peer of Object.keys(pkg.peerDependencies||{})) if(!pkg.peerDependenciesMeta?.[peer]?.optional&&!found(dir,peer))missing.push({owner:pkg.name,peer});
    list(path.join(dir,'node_modules'));
  }
  list(path.join(root,'node_modules'));
  return missing;
}
module.exports={auditPeerClosure};
