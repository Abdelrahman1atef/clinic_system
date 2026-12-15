import fs from "node:fs";
import path from "node:path";
import { balance, compare } from "./core.mjs";

const [mode,dir,other]=process.argv.slice(2);
function readReports(folder){
  return fs.readdirSync(folder,{recursive:true,withFileTypes:true}).filter(d=>d.isFile()&&d.name.endsWith(".json")).map(d=>JSON.parse(fs.readFileSync(path.join(d.parentPath??d.path,d.name),"utf8")));
}
if(mode==="plan"){
  const plan=balance(readReports(dir),3,6);
  fs.mkdirSync(path.dirname(other),{recursive:true});
  fs.writeFileSync(other,JSON.stringify(plan,null,2));
  console.log(plan.map(g=>({shard:g.shard,suites:g.paths.length,estimatedMs:g.estimatedMs})));
}else if(mode==="compare"){
  const result=compare(readReports(dir),readReports(other),3,6);
  const report=JSON.stringify(result,null,2);
  console.log(report);
  fs.writeFileSync("ci-lab-comparison.json",report);
  if(process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,"## CI lab comparison\n\n```json\n"+report+"\n```\n");
  // A performance miss is an explicit failed experiment, not a false green.
  if(!result.meetsProposedTarget)process.exitCode=1;
}else throw Error("Unknown mode");
