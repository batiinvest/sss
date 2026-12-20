const fs=require('node:fs');
const path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
// Follow the document's actual script order for source and VM regression tests.
module.exports=file=>read(file).replace(/<script src="(js\/(?:app|portfolio|presentation)-[\w-]+\.js)\?v=\w+"><\/script>/g,
  (_,script)=>'<script>'+read(script)+'</script>');
