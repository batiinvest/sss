// Execute isolated page fragments with their real repositories in the same VM realm.
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const folder = path.join(__dirname, '../../js/repositories');
const sources = fs.readdirSync(folder).filter(f => f.endsWith('.js')).map(file => {
  const code = fs.readFileSync(path.join(folder,file),'utf8').replace(/^export /gm, '');
  return { file, code, name: code.match(/^const (\w+Repo) =/m)?.[1] };
}).filter(r => r.name);
function runInContext(source, context, options) {
  for (const {file, code, name} of sources) {
    if (source.includes(name) && !source.includes('const '+name+' =') &&
        vm.runInContext('typeof '+name, context) === 'undefined') {
      vm.runInContext(code, context, {filename:file});
    }
  }
  return vm.runInContext(source,context,options);
}
module.exports = {...vm, runInContext,
  runInNewContext(source, sandbox = {}, options) {
    return runInContext(source, vm.createContext(sandbox), options);
  }
};
