import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp,readFile,rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { searchWithBudget } from "../scripts/bar-search.mjs";
import { collectSavedSearch } from "../scripts/bar-collect.mjs";
import { startPipeline,continuePipeline } from "../scripts/bar-pipeline.mjs";
const target="https://our-site.test/car";
const text="Прокат автомобилей включает выбор машины, сравнение условий аренды, проверку документов, оформление договора, страховку, получение транспорта и возврат автомобиля. Клиент выбирает модель, даты поездки, место получения, доступные варианты оплаты и дополнительные услуги. Стоимость зависит от периода, категории автомобиля и условий договора. Путешественники сравнивают доступные предложения, проверяют размер залога, уточняют условия отмены бронирования и требования к водителям.";
const fragment='<a href="#catalog">Выбрать автомобиль</a>';
const html='<html lang="ru"><head><title>Прокат машин</title></head><body><h1>Прокат машин</h1><h2>Условия</h2><p>'+text+'</p>'+fragment+'</body></html>';
const spec={format:"bar-site-pipeline-v1",inputMode:"xmlriver",sourceHtml:html,
 searchInput:{query:"аренда автомобилей",engine:"yandex",region:"213",count:3,language:"ru",ownUrl:target},
 collection:{queries:["аренда автомобилей"],language:"ru",ownPage:{url:target}},
 policy:{target,intent:"Выбор машины",commercialMatrix:"Каталог сохранить",semanticPlan:"Условия",evidence:"Synthetic only",protectedFragments:[fragment],exclusions:[],maxIterations:2}};
const stop=request=>({format:"bar-chat-response-v1",taskId:request.taskId,requestId:request.requestId,round:request.round,currentSha256:request.currentSha256,action:"stop",rationale:"Synthetic editor"});
const read=async path=>JSON.parse(await readFile(path,"utf8"));
test("one pipeline uses mocked XMLRiver once, collects HTML, freezes corpus and reaches editor",async()=>{
  const temp=await mkdtemp(join(tmpdir(),"bar-pipeline-")),root=join(temp,"job");
  let paid=0,direct=0,edit=0;
  process.env.XMLRIVER_USER="synthetic-user";process.env.XMLRIVER_KEY="synthetic-key";
  try{
    const deps={
      search:(input,budget)=>searchWithBudget(input,budget,async()=>{
        paid++;return new Response("<response><results><grouping>"+[1,2,3].map(i=>"<doc><url>https://site-"+i+".test/car</url><title>Car "+i+"</title></doc>").join("")+"</grouping></results></response>",{headers:{"content-type":"application/xml"}});
      }),
      collect:(search,config)=>collectSavedSearch(search,config,async resource=>{
        direct++;
        const hostname=new URL(resource).hostname;
        assert.match(hostname,/^(our-site|site-[123])\.test$/);
        const body=hostname==="our-site.test"?html:html.replace("</p>"," Аренда автомобилей на неделю. Условия договора, стоимость страховки.</p>");
        return new Response(body,{headers:{"content-type":"text/html; charset=utf-8"}});
      })
    };
    const result=await startPipeline(root,spec,{allowDirectHttp:true,xmlriverRequests:1},request=>{edit++;return stop(request);},deps);
    assert.equal(result.state,"completed");
    assert.equal(result.publicationAuthorized,false);
    assert.equal(paid,1);assert.equal(direct,4);assert.equal(edit,1);
    const base=await read(join(root,"baseline","report.json"));
    const final=await read(join(result.reportDirectory,"report.json"));
    assert.equal(base.snapshot.id,final.snapshot.id);
    assert.deepEqual(base.snapshot.competitors,final.snapshot.competitors);
    const archive=await read(join(root,"html-archive","manifest.json"));
    assert.equal(archive.snapshotId,base.snapshot.id);
    assert.equal(archive.completeCompetitors,true);
    assert.equal(archive.entries.filter(x=>x.role==="competitor").length,3);
    assert.match(await readFile(join(root,"html-archive",archive.entries[0].file),"utf8"),/Аренда автомобилей на неделю/);
    assert.equal((await continuePipeline(root,()=>assert.fail("do not call editor again"))).state,"completed");
    assert.equal(paid,1);assert.equal(direct,4);
  }finally{delete process.env.XMLRIVER_USER;delete process.env.XMLRIVER_KEY;await rm(temp,{recursive:true,force:true});}
});
test("initial pipeline refuses missing permission and never retries interrupted paid search",async()=>{
  const temp=await mkdtemp(join(tmpdir(),"bar-pipeline-")),root=join(temp,"job");
  let calls=0;
  try{
    const never=()=>assert.fail("unexpected external call");
    await assert.rejects(()=>startPipeline(root,spec,{},never,{search:never}),/direct HTTP/);
    await assert.rejects(()=>startPipeline(root,spec,{allowDirectHttp:true},never,{search:never}),/budget/);
    const result=await startPipeline(root,spec,{allowDirectHttp:true,xmlriverRequests:1},never,{search:()=>{calls++;throw new Error("timeout");}});
    assert.equal(result.state,"search-interrupted");
    assert.equal((await continuePipeline(root,never)).state,"initial-stage-not-complete");
    await assert.rejects(()=>startPipeline(root,spec,{allowDirectHttp:true,xmlriverRequests:1},never,{search:never}),/EEXIST/);
    assert.equal(calls,1);
  }finally{await rm(temp,{recursive:true,force:true});}
});

test("integrated classification compiles policy before optimization and resumes without search",async()=>{
  const temp=await mkdtemp(join(tmpdir(),"bar-auto-pipeline-")),root=join(temp,"job");
  let collectionCalls=0,classificationCalls=0,edit=0;
  const {policy,...rest}=spec;
  const auto={...rest,inputMode:"saved-search",search:{format:"bar-search-v1",complete:true,input:spec.searchInput,
    competitors:[1,2,3].map(position=>({name:"Competitor "+position,url:"https://site-"+position+".test/car",position}))},
    editorial:{target,intent:policy.intent,evidence:[{fact:"Synthetic",source:"fixture"}],protectedFragments:[fragment],maxIterations:2,batchSize:25}};
  const classifier=batch=>{
    classificationCalls++;
    assert.equal(batch.context.competitorContext.scanned,3);
    assert.equal(batch.context.competitorContext.complete,true);
    return {commercialMatrix:batch.commercialMatrix.map(x=>({id:x.id,state:"unverified",action:"Check",evidenceRefs:[]})),
      decisions:batch.semanticRows.map(x=>({id:x.id,decision:"apply",priority:"P2",reason:"Synthetic",block:"Условия",target:x.min}))};
  };
  const provider=request=>{edit++;return stop(request);};
  try{
    let result=await startPipeline(root,auto,{allowDirectHttp:true},provider,{classifier,maxClassificationCalls:1,
      collect:(search,config)=>{collectionCalls++;return collectSavedSearch(search,config,async resource=>new Response(new URL(resource).hostname==="our-site.test"?html:html.replace("</p>"," Аренда автомобилей на неделю. Условия договора, стоимость страховки.</p>"),{headers:{"content-type":"text/html"}}));}});
    for(let i=0;i<100&&result.state==="classification-invocation-limit";i++)result=await continuePipeline(root,provider,{classifier,maxClassificationCalls:5});
    assert.equal(result.state,"completed");
    assert.equal(collectionCalls,1);assert.ok(classificationCalls>=1);assert.equal(edit,1);
    const policyFile=await read(join(root,"classification","policy.json"));assert.equal(policyFile.target,target);
    assert.ok(JSON.parse(policyFile.commercialMatrix).observations.length>0);
    const commercial=await read(join(root,"commercial-analysis.json"));assert.equal(commercial.scanned,3);
    const archive=await read(join(root,"html-archive","manifest.json"));assert.equal(archive.completeCompetitors,true);
    const done=await continuePipeline(root,()=>assert.fail("already completed"),{classifier:()=>assert.fail("classification already completed")});
    assert.equal(done.state,"completed");assert.equal(collectionCalls,1);
  }finally{await rm(temp,{recursive:true,force:true});}
});
