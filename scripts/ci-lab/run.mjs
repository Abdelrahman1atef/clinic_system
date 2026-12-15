import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { safePath } from "./core.mjs";

const [mode, shardArg, output, planPath] = process.argv.slice(2);
const shard = Number(shardArg);
if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_REF !== "refs/heads/feat/ci-performance-lab") throw Error("Run only in the dedicated GitHub-hosted lab");
if (!["baseline","candidate"].includes(mode) || !Number.isInteger(shard) || shard < 1 || shard > (mode==="baseline"?3:6) || !output) throw Error("Invalid arguments");
const server = path.resolve("server");
const url = new URL(process.env.TEST_DATABASE_URL);
if (!["localhost","127.0.0.1"].includes(url.hostname) || url.port!=="5434" || !/^\/clinic_078_accounting_lab_[a-z0-9_]+_test$/.test(url.pathname) || process.env.REDIS_HOST!=="127.0.0.1" || process.env.REDIS_PORT!=="6381") throw Error("Lab isolation guard failed");
const raw = path.join(process.env.RUNNER_TEMP, "jest-lab-"+mode+"-"+shard+".json");
fs.mkdirSync(path.dirname(output),{recursive:true});
const args = [path.join(server,"node_modules","jest","bin","jest.js"),"--maxWorkers=1","--workerIdleMemoryLimit=1200MB","--forceExit","--testTimeout=60000","--json","--outputFile="+raw];
if(mode==="baseline") args.push("--shard="+shard+"/3");
else {
  const groups=JSON.parse(fs.readFileSync(planPath,"utf8"));
  const group=groups.find(g=>g.shard===shard);
  if(!group || !group.paths.length || !group.paths.every(safePath) || group.paths.some(p=>!fs.existsSync(path.join(server,p)))) throw Error("Invalid candidate suite list");
  args.push("--runTestsByPath",...group.paths);
}
const startedAt=Date.now();
const child=spawnSync(process.execPath,args,{cwd:server,env:{...process.env,TEST_UPLOAD_DIR:path.join(process.env.RUNNER_TEMP,"ci-lab-uploads-"+mode+"-"+shard)},stdio:"inherit"});
const finishedAt=Date.now();
const exitCode=child.status??1;
try{
  const j=JSON.parse(fs.readFileSync(raw,"utf8"));
  const suites=j.testResults.map(s=>({
    path:path.relative(server,s.name).split(path.sep).join("/"),
    ms:s.endTime-s.startTime,
    tests:s.assertionResults.map(t=>({id:createHash("sha256").update(t.fullName).digest("hex"),status:t.status}))
  }));
  fs.writeFileSync(output,JSON.stringify({mode,shard,startedAt,finishedAt,exitCode,success:j.success===true,suites},null,2));
  console.log("Lab shard "+shard+": "+j.numPassedTests+" passed, "+j.numFailedTests+" failed, "+j.numPendingTests+" pending");
}finally{fs.rmSync(raw,{force:true});}
if(child.error) throw child.error;
process.exitCode=exitCode;
