import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {readSchedules,readForecastIndex,readForecast} from '../../../../2026-11-17/2026-11-3-5-1-api/outputs/company-viewer-calendar/lib/earnings-calendar-store';
import {latestForecast,latestReference,relevantVersions,isNormalForecast} from '../../../../2026-11-17/2026-11-3-5-1-api/outputs/company-viewer-calendar/lib/earnings-calendar';
async function main(){
 const root=path.resolve(process.argv[2]);const audit=JSON.parse(await fs.readFile(path.join(root,'release-audit.json'),'utf8'));
 const [schedules,index]=await Promise.all([readSchedules(),readForecastIndex()]);const results=[];
 for(const item of audit.companies){
  const schedule=schedules.find(s=>s.code===item.code&&s.date===item.date);assert.ok(schedule);assert.deepEqual(schedule.target,item.target);
  const versions=relevantVersions(index,item.code,item.date,item.target);const normal=latestForecast(versions);const reference=latestReference(versions);const selected=normal??reference;
  assert.equal(selected?.id,item.versionId,'New reviewed version must be selected');
  const detail=await readForecast(item.versionId);assert.ok(detail);assert.equal(detail.revenue,item.revenue);assert.equal(detail.operatingProfit,item.operatingProfit);assert.equal(detail.reviewExecuted,true);assert.equal(isNormalForecast(detail),item.normal);assert.ok(detail.markdown.length>1000);
  results.push({...item,selectedVersionId:selected?.id,normalDefault:normal?.id??null,dateStatus:schedule.status,classificationVerified:item.normal?'通常予想':'条件付き参考試算',preAnnouncementVerified:detail.preAnnouncement,method:'Authenticated deployed-file bytes plus production server selection functions; no GUI'});
 }
 await fs.writeFile(path.join(root,'calendar-selection-proof.json'),JSON.stringify(results,null,2));console.log(JSON.stringify(results));
}
main().catch(e=>{console.error(e);process.exitCode=1});

