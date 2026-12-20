// No keys in argv or logs. A watcher only lives while its parent process runs.
import {spawn} from 'node:child_process';
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
  ['PATH','HOME','LANG','SYSTEMROOT'].includes(k)||/^STEPNAV_\w+_KEY$/.test(k)));
const job=spawn(process.platform==='win32'?'python':'python3',['-m','scripts.directory',...process.argv.slice(2)],
  {env,stdio:'inherit'});
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>job.kill(signal));
job.on('exit',code=>{process.exitCode=code??1;});
