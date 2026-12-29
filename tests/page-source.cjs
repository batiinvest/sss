const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
// Follow the document's actual script order for source and VM regression tests.
const scriptBody = file => read(file).replace(/^import .+ from .+;$/gm,'');
module.exports=file=>read(file)
  .replace(/<link rel="stylesheet" href="(css\/(?:home|schedule-calendar|schedule-order)\.css)\?v=\w+">/g,
    (_,css)=>'<style>'+read(css)+'</style>')
  .replace(/<script (?:type="module" )?src="(js\/(?:pages\/[a-z-]+|(?:app|portfolio|presentation|calendar|order|home)-[\w-]+)\.js)\?v=\w+"><\/script>/g,
    (_,script)=>'<script>'+scriptBody(script)+'</script><!--module-->')
  .replace(/<\/script><!--module-->\s*<script>/g,'\n')
  .replaceAll('<!--module-->','');
