function fail(message){throw new Error(message)}

function requireInt(n,label){if(!Number.isSafeInteger(n)||n<1)fail("Invalid "+label)}

function safePath(p){return typeof p==="string"&&/^tests\/[A-Za-z0-9_.\/-]+\.test\.ts$/.test(p)&&!p.split("/").some(x=>x===".."||x==="."||x==="")}

function checkedSuites(reports,expected){
  if(!Array.isArray(reports)||reports.length!==expected)fail("Missing or extra shard reports");
  const ids=new Set(),paths=new Set(),all=[];
  for(const r of reports){
    requireInt(r.shard,"shard");
    if(r.shard>expected||ids.has(r.shard)||r.exitCode!==0||r.success!==true||!Array.isArray(r.suites)||!r.suites.length)fail("Invalid, duplicate or unsuccessful shard "+r.shard);
    if(!Number.isFinite(r.startedAt)||!Number.isFinite(r.finishedAt)||r.finishedAt<=r.startedAt)fail("Invalid run timestamps");
    ids.add(r.shard);
    for(const s of r.suites){
      if(!safePath(s.path)||paths.has(s.path)||!Number.isFinite(s.ms)||s.ms<=0||!Array.isArray(s.tests)||!s.tests.length)fail("Invalid or duplicate suite "+s.path);
      if(s.tests.some(t=>typeof t.id!=="string"||!t.id||!["passed","pending","skipped","todo","disabled"].includes(t.status)))fail("Invalid test status in "+s.path);
      paths.add(s.path);all.push(s);
    }
  }
  return all;
}

function balance(reports,baselineCount,candidateCount){
  requireInt(candidateCount,"candidate count");
  const suites=checkedSuites(reports,baselineCount);
  if(suites.length<candidateCount)fail("Not enough suites");
  const groups=Array.from({length:candidateCount},(_,i)=>({shard:i+1,estimatedMs:0,paths:[]}));
  for(const s of [...suites].sort((a,b)=>b.ms-a.ms||a.path.localeCompare(b.path))){
    const g=[...groups].sort((a,b)=>a.estimatedMs-b.estimatedMs||a.shard-b.shard)[0];g.paths.push(s.path);g.estimatedMs+=s.ms;
  }
  return groups;
}

function compare(baseline,candidate,baselineCount,candidateCount){
  const a=checkedSuites(baseline,baselineCount),b=checkedSuites(candidate,candidateCount);
  const signature=suites=>JSON.stringify(suites.map(s=>[s.path,s.tests.map(t=>t.id+":"+t.status).sort()]).sort((x,y)=>x[0].localeCompare(y[0])));
  if(signature(a)!==signature(b))fail("Test identity or outcome parity failed");
  const metric=rs=>({makespanMs:Math.max(...rs.map(r=>r.finishedAt))-Math.min(...rs.map(r=>r.startedAt)),sumMs:rs.reduce((n,r)=>n+r.finishedAt-r.startedAt,0),maxShardMs:Math.max(...rs.map(r=>r.finishedAt-r.startedAt))});
  const x=metric(baseline),y=metric(candidate);
  const counts={};for(const s of a)for(const t of s.tests)counts[t.status]=(counts[t.status]??0)+1;
  const improvement=1-y.makespanMs/x.makespanMs,costRatio=y.sumMs/x.sumMs;
  return {suites:a.length,counts,baseline:x,candidate:y,improvement,costRatio,meetsProposedTarget:improvement>=0.25&&costRatio<=1.25};
}

function classify(changes){
  // Advisory only: no required job is skipped on this result.
  if(!Array.isArray(changes)||changes.length===0)return "full";
  return changes.every(c=>c&&["A","M"].includes(c.status)&&typeof c.path==="string"&&/^specs\/079-hybrid-local-first\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.md$/.test(c.path)&&!c.path.split("/").some(x=>x===".."||x==="."))?"planning-docs-candidate":"full";
}

export { safePath, checkedSuites, balance, compare, classify };
